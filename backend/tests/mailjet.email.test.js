import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { UnrecoverableError } from 'bullmq';
import {
  assertValidMailjetEmailConfig,
  getMailjetSenderDomainError,
  isPlaceholderMailjetValue,
  loadEnv,
  validateBackendApiStartupConfig,
  validateEmailStartupConfig,
  validateWorkerStartupConfig,
} from '../src/config/env.js';
import {
  createEmailService,
  MAILJET_SEND_API_URL,
  redactMailjetSecrets,
} from '../src/services/email.service.js';
import { startWorkers } from '../src/workers/index.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(TEST_DIR, '..');
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');

function makeLoggerSpy() {
  const entries = [];
  const push = (level) => (message, meta) => {
    entries.push({ level, message, meta });
  };
  return {
    entries,
    debug: push('debug'),
    info: push('info'),
    warn: push('warn'),
    error: push('error'),
  };
}

function makeMailjetTestEnv(overrides = {}) {
  return loadEnv({
    NODE_ENV: 'production',
    JWT_SECRET: 'strong-production-secret-32-chars-ok',
    POSTGRES_PASSWORD: 'StrongProdDbPass!2026',
    APP_URL: 'https://dcp.example.edu',
    FRONTEND_URL: 'https://portal.example.edu',
    CORS_ORIGIN: 'https://portal.example.edu',
    EMAIL_PROVIDER: 'mailjet',
    MAILJET_API_KEY: 'mj_public_key_test_12345',
    MAILJET_SECRET_KEY: 'mj_private_secret_test_67890',
    EMAIL_FROM: 'noreply@complaints.college.edu',
    EMAIL_FROM_NAME: 'DCP Complaint Portal',
    EMAIL_REPLY_TO: 'support@complaints.college.edu',
    MAILJET_TIMEOUT_MS: '5000',
    ADMIN_EMAIL: 'admin-alerts@complaints.college.edu',
    ...overrides,
  });
}

function mockFetchJson(status, bodyObj, rawOverride = null) {
  return async (url, init) => {
    mockFetchJson.lastCall = { url, init };
    const textBody = rawOverride !== null ? rawOverride : JSON.stringify(bodyObj);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => textBody,
      json: async () => JSON.parse(textBody),
    };
  };
}

describe('Mailjet Email Migration, Validation & Reliability Tests', () => {
  it('supports JSON mode in development/test without making network calls', async () => {
    const devEnv = loadEnv({
      NODE_ENV: 'development',
    });
    assert.equal(devEnv.EMAIL_PROVIDER, 'json');
    assert.equal(devEnv.EMAIL_TRANSPORT, undefined);
    assert.equal(devEnv.SMTP_HOST, undefined);
    assert.doesNotThrow(() => validateEmailStartupConfig(devEnv));

    let fetchCalled = false;
    const logger = makeLoggerSpy();
    const svc = createEmailService({
      env: devEnv,
      logger,
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error('Network should never be called in JSON mode');
      },
    });

    const res = await svc.sendMail({
      to: 'worker@college.edu',
      subject: '[DCP] Test Notification',
      text: 'Plain body secret text',
      html: '<p>HTML secret body</p>',
      customId: 'dcp:test:1',
    });

    assert.equal(fetchCalled, false);
    assert.equal(res.skipped, false);
    assert.equal(res.provider, 'json');
    assert.match(res.messageId, /^<json-[0-9a-f-]+@dcp\.local>$/i);
    assert.equal(logger.entries.length, 1);
    const serializedLog = JSON.stringify(logger.entries);
    assert.equal(serializedLog.includes('Plain body secret text'), false);
    assert.equal(serializedLog.includes('<p>HTML secret body</p>'), false);
  });

  it('sends valid Mailjet Send API v3.1 requests with Basic Auth, From, ReplyTo, Subject, TextPart, HTMLPart, CustomID', async () => {
    const prodEnv = makeMailjetTestEnv();
    assert.doesNotThrow(() => validateEmailStartupConfig(prodEnv));
    assert.doesNotThrow(() => validateWorkerStartupConfig(prodEnv));

    const calls = [];
    const logger = makeLoggerSpy();
    const svc = createEmailService({
      env: prodEnv,
      logger,
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              Messages: [
                {
                  Status: 'success',
                  To: [
                    {
                      Email: 'worker@college.edu',
                      MessageUUID: 'mj-uuid-1234',
                      MessageID: 99887766,
                    },
                  ],
                },
              ],
            }),
        };
      },
    });

    const res = await svc.sendMail({
      to: 'worker@college.edu',
      subject: '[DCP] Assigned Complaint',
      text: 'Plain text content',
      html: '<p>HTML content</p>',
      customId: 'dcp:worker-assigned:issue-1',
    });

    assert.equal(res.skipped, false);
    assert.equal(res.provider, 'mailjet');
    assert.equal(res.messageId, 'mj-uuid-1234');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, MAILJET_SEND_API_URL);
    assert.equal(calls[0].init.method, 'POST');

    const expectedAuth = Buffer.from(
      `${prodEnv.MAILJET_API_KEY}:${prodEnv.MAILJET_SECRET_KEY}`
    ).toString('base64');
    assert.equal(calls[0].init.headers.Authorization, `Basic ${expectedAuth}`);
    assert.equal(calls[0].init.headers['Content-Type'], 'application/json');

    const sentBody = JSON.parse(calls[0].init.body);
    assert.equal(sentBody.Messages.length, 1);
    assert.deepEqual(sentBody.Messages[0].From, {
      Email: 'noreply@complaints.college.edu',
      Name: 'DCP Complaint Portal',
    });
    assert.deepEqual(sentBody.Messages[0].ReplyTo, {
      Email: 'support@complaints.college.edu',
    });
    assert.deepEqual(sentBody.Messages[0].To, [{ Email: 'worker@college.edu' }]);
    assert.equal(sentBody.Messages[0].Subject, '[DCP] Assigned Complaint');
    assert.equal(sentBody.Messages[0].TextPart, 'Plain text content');
    assert.equal(sentBody.Messages[0].HTMLPart, '<p>HTML content</p>');
    assert.equal(sentBody.Messages[0].CustomID, 'dcp:worker-assigned:issue-1');
  });

  it('classifies HTTP 200 message-level error properly (permanent UnrecoverableError vs retryable)', async () => {
    const prodEnv = makeMailjetTestEnv();

    const permSvc = createEmailService({
      env: prodEnv,
      logger: makeLoggerSpy(),
      fetchImpl: mockFetchJson(200, {
        Messages: [
          {
            Status: 'error',
            Errors: [
              {
                ErrorCode: 'mj-0013',
                StatusCode: 400,
                ErrorMessage: 'Invalid recipient syntax',
                ErrorRelatedTo: ['To'],
              },
            ],
          },
        ],
      }),
    });

    await assert.rejects(
      () =>
        permSvc.sendMail({
          to: 'bad-recipient',
          subject: 'Test',
          text: 'Body',
          html: '<p>Body</p>',
        }),
      (err) => err instanceof UnrecoverableError && /mj-0013/.test(err.message)
    );

    const transientSvc = createEmailService({
      env: prodEnv,
      logger: makeLoggerSpy(),
      fetchImpl: mockFetchJson(200, {
        Messages: [
          {
            Status: 'error',
            Errors: [
              {
                ErrorCode: 'mj-0050',
                StatusCode: 503,
                ErrorMessage: 'Temporary backend queue delay',
              },
            ],
          },
        ],
      }),
    });

    await assert.rejects(
      () =>
        transientSvc.sendMail({
          to: 'worker@college.edu',
          subject: 'Test',
          text: 'Body',
          html: '<p>Body</p>',
        }),
      (err) => !(err instanceof UnrecoverableError) && err.retryable === true
    );
  });

  it('throws UnrecoverableError on HTTP 400, 401, and 403 responses', async () => {
    const prodEnv = makeMailjetTestEnv();

    for (const status of [400, 401, 403]) {
      const svc = createEmailService({
        env: prodEnv,
        logger: makeLoggerSpy(),
        fetchImpl: mockFetchJson(status, {
          ErrorCode: `ERR-${status}`,
          ErrorMessage: `Permanent rejection ${status}`,
        }),
      });

      await assert.rejects(
        () =>
          svc.sendMail({
            to: 'worker@college.edu',
            subject: 'Test',
            text: 'Body',
            html: '<p>Body</p>',
          }),
        (err) =>
          err instanceof UnrecoverableError &&
          err.statusCode === status &&
          err.retryable === false
      );
    }
  });

  it('throws retryable Errors (not UnrecoverableError) on HTTP 429, 500, 502, 503, and 504', async () => {
    const prodEnv = makeMailjetTestEnv();

    for (const status of [429, 500, 502, 503, 504]) {
      const svc = createEmailService({
        env: prodEnv,
        logger: makeLoggerSpy(),
        fetchImpl: mockFetchJson(status, {
          ErrorMessage: `Transient HTTP ${status}`,
        }),
      });

      await assert.rejects(
        () =>
          svc.sendMail({
            to: 'worker@college.edu',
            subject: 'Test',
            text: 'Body',
            html: '<p>Body</p>',
          }),
        (err) =>
          !(err instanceof UnrecoverableError) &&
          err.statusCode === status &&
          err.retryable === true
      );
    }
  });

  it('throws retryable Errors on network failures and request timeouts', async () => {
    const prodEnv = makeMailjetTestEnv({ MAILJET_TIMEOUT_MS: '1000' });

    const netFailSvc = createEmailService({
      env: prodEnv,
      logger: makeLoggerSpy(),
      fetchImpl: async () => {
        throw new Error('ECONNRESET while connecting to api.mailjet.com');
      },
    });

    await assert.rejects(
      () =>
        netFailSvc.sendMail({
          to: 'worker@college.edu',
          subject: 'Test',
          text: 'Body',
          html: '<p>Body</p>',
        }),
      (err) => !(err instanceof UnrecoverableError) && err.retryable === true
    );

    let abortedOnTimeout = false;
    const timeoutEnv = makeMailjetTestEnv({ MAILJET_TIMEOUT_MS: '1000' });
    const timeoutSvc = createEmailService({
      env: timeoutEnv,
      logger: makeLoggerSpy(),
      fetchImpl: async (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            abortedOnTimeout = true;
            reject(init.signal.reason || new Error('Aborted'));
          });
        }),
    });

    await assert.rejects(
      () =>
        timeoutSvc.sendMail({
          to: 'worker@college.edu',
          subject: 'Timeout Test',
          text: 'Body',
          html: '<p>Body</p>',
        }),
      (err) =>
        !(err instanceof UnrecoverableError) &&
        err.retryable === true &&
        /timed out/i.test(err.message)
    );
    assert.equal(abortedOnTimeout, true);
  });

  it('enforces strict Mailjet startup/config rules with canonical EMAIL_PROVIDER and rejects bad prod/sender/CR-LF configs', () => {
    // Rejects JSON in production via startup validation without breaking initDb module imports
    const prodJsonEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      POSTGRES_PASSWORD: 'StrongProdDbPass!2026',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://portal.example.edu',
      CORS_ORIGIN: 'https://portal.example.edu',
      ADMIN_SECRET_CODE: 'StrongProdAdmin!2026',
      EMAIL_PROVIDER: 'json',
    });
    assert.throws(
      () => validateEmailStartupConfig(prodJsonEnv),
      /json mode is not allowed in production/i
    );
    assert.throws(
      () => validateWorkerStartupConfig(prodJsonEnv),
      /json mode is not allowed in production/i
    );
    assert.throws(
      () => validateBackendApiStartupConfig(prodJsonEnv),
      /json is not allowed in production/i
    );

    // Rejects unsupported EMAIL_PROVIDER values cleanly
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          POSTGRES_PASSWORD: 'StrongProdDbPass!2026',
          EMAIL_PROVIDER: 'legacy-gateway',
        }),
      /EMAIL_PROVIDER must be "json" or "mailjet"/i
    );
    assert.throws(
      () => loadEnv({ NODE_ENV: 'development', EMAIL_PROVIDER: 'ses' }),
      /EMAIL_PROVIDER must be "json" or "mailjet"/i
    );

    // Leftover legacy env variables in caller environment are ignored harmlessly; EMAIL_PROVIDER is sole canonical setting
    const cleanCanonicalEnv = loadEnv({
      NODE_ENV: 'development',
      EMAIL_PROVIDER: 'mailjet',
      EMAIL_TRANSPORT: 'json',
      SMTP_HOST: 'legacy.mail.local',
      MAILJET_API_KEY: 'mj_public_key_test_12345',
      MAILJET_SECRET_KEY: 'mj_private_secret_test_67890',
      EMAIL_FROM: 'noreply@complaints.college.edu',
    });
    assert.equal(cleanCanonicalEnv.EMAIL_PROVIDER, 'mailjet');
    assert.equal(cleanCanonicalEnv.EMAIL_TRANSPORT, undefined);
    assert.equal(cleanCanonicalEnv.SMTP_HOST, undefined);

    // Production without explicit EMAIL_PROVIDER fails startup validation
    const implicitProdEnv = loadEnv({
      NODE_ENV: 'production',
      JWT_SECRET: 'strong-production-secret-32-chars-ok',
      POSTGRES_PASSWORD: 'StrongProdDbPass!2026',
      APP_URL: 'https://dcp.example.edu',
      FRONTEND_URL: 'https://portal.example.edu',
      CORS_ORIGIN: 'https://portal.example.edu',
      MAILJET_API_KEY: 'mj_public_key_test_12345',
      MAILJET_SECRET_KEY: 'mj_private_secret_test_67890',
      EMAIL_FROM: 'noreply@complaints.college.edu',
    });
    assert.throws(
      () => validateEmailStartupConfig(implicitProdEnv),
      /explicit EMAIL_PROVIDER=mailjet/i
    );

    // Partial & placeholder Mailjet credentials fail
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          MAILJET_API_KEY: 'only-api-key',
        }),
      /both MAILJET_API_KEY and MAILJET_SECRET_KEY/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          MAILJET_API_KEY: 'your_mailjet_api_key',
          MAILJET_SECRET_KEY: 'your_mailjet_secret_key',
        }),
      /placeholder/i
    );

    // Missing credentials when Mailjet selected fail validateEmailStartupConfig
    assert.throws(
      () =>
        validateEmailStartupConfig(
          loadEnv({
            NODE_ENV: 'development',
            EMAIL_PROVIDER: 'mailjet',
          })
        ),
      /missing: MAILJET_API_KEY, MAILJET_SECRET_KEY/i
    );

    // Invalid sender domains (gmail, .local) & missing EMAIL_FROM fail Mailjet validation
    assert.match(
      getMailjetSenderDomainError('admin@gmail.com'),
      /verified custom domain/i
    );
    assert.match(
      getMailjetSenderDomainError('no-reply@dcp.local'),
      /verified custom domain/i
    );
    assert.throws(
      () =>
        assertValidMailjetEmailConfig({
          MAILJET_API_KEY: 'mj_key_valid',
          MAILJET_SECRET_KEY: 'mj_sec_valid',
          EMAIL_FROM: '',
          MAILJET_TIMEOUT_MS: 10000,
        }),
      /EMAIL_FROM is required/i
    );

    // Timeout bounds rejected
    assert.throws(
      () => loadEnv({ NODE_ENV: 'development', MAILJET_TIMEOUT_MS: '500' }),
      /at least 1000/i
    );
    assert.throws(
      () => loadEnv({ NODE_ENV: 'development', MAILJET_TIMEOUT_MS: '120000' }),
      /exceed 60000/i
    );

    // CR/LF header injection rejected in env headers
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          EMAIL_FROM: 'noreply@college.edu\r\nBcc: attacker@evil.com',
        }),
      /CR, LF/i
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'development',
          EMAIL_FROM_NAME: 'DCP\nEvil',
        }),
      /CR, LF/i
    );
    assert.equal(isPlaceholderMailjetValue('change-this-key'), true);
  });

  it('redacts Mailjet secrets from thrown errors and logs, and sanitizes CR/LF headers in sendMail', async () => {
    const prodEnv = makeMailjetTestEnv({
      MAILJET_API_KEY: 'super_pub_key_987654',
      MAILJET_SECRET_KEY: 'super_sec_key_xyz123',
    });
    const rawBasic = Buffer.from(
      `${prodEnv.MAILJET_API_KEY}:${prodEnv.MAILJET_SECRET_KEY}`
    ).toString('base64');

    assert.equal(
      redactMailjetSecrets(
        `Failed Basic ${rawBasic} with super_pub_key_987654 / super_sec_key_xyz123`,
        prodEnv
      ).includes('super_sec_key_xyz123'),
      false
    );

    const logger = makeLoggerSpy();
    const leakEchoSvc = createEmailService({
      env: prodEnv,
      logger,
      fetchImpl: async () => {
        throw new Error(
          `Request rejected Authorization: Basic ${rawBasic} (key=super_pub_key_987654, secret=super_sec_key_xyz123)`
        );
      },
    });

    await assert.rejects(
      () =>
        leakEchoSvc.sendMail({
          to: 'worker@college.edu',
          subject: 'Alert',
          text: 'Body',
          html: '<p>Body</p>',
        }),
      (err) => {
        assert.equal(err.message.includes(prodEnv.MAILJET_API_KEY), false);
        assert.equal(err.message.includes(prodEnv.MAILJET_SECRET_KEY), false);
        assert.equal(err.message.includes(rawBasic), false);
        return true;
      }
    );

    // Reject CR/LF in recipient, sanitize CR/LF in subject
    const sentPayloads = [];
    const okSvc = createEmailService({
      env: prodEnv,
      logger,
      fetchImpl: async (_url, init) => {
        sentPayloads.push(JSON.parse(init.body));
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              Messages: [
                { Status: 'success', To: [{ MessageUUID: 'uuid-sanitized' }] },
              ],
            }),
        };
      },
    });

    await assert.rejects(
      () =>
        okSvc.sendMail({
          to: 'user@college.edu\r\nBcc: spy@evil.com',
          subject: 'Ok',
          text: 'Body',
          html: '<p>Body</p>',
        }),
      (err) => err instanceof UnrecoverableError && /control characters/i.test(err.message)
    );

    await okSvc.sendMail({
      to: 'worker@college.edu',
      subject: 'Broken fan\r\nBcc: evil@attacker.com',
      text: 'Body',
      html: '<p>Body</p>',
    });
    assert.equal(
      /[\r\n]/.test(sentPayloads[0].Messages[0].Subject),
      false
    );
    assert.equal(
      sentPayloads[0].Messages[0].Subject,
      'Broken fan Bcc: evil@attacker.com'
    );
  });

  it('isolates Mailjet secrets in Docker Compose and preserves production db-init startup', async () => {
    const composeRaw = await fs.readFile(
      path.join(REPO_ROOT, 'docker-compose.yml'),
      'utf8'
    );

    const serviceSection = (name, nextName) => {
      const startIdx = composeRaw.indexOf(`  ${name}:`);
      assert.ok(startIdx !== -1, `Missing service ${name} in docker-compose.yml`);
      const endIdx = nextName
        ? composeRaw.indexOf(`  ${nextName}:`, startIdx)
        : composeRaw.length;
      return composeRaw.slice(startIdx, endIdx);
    };

    for (const [svc, nextSvc] of [
      ['postgres', 'redis'],
      ['redis', 'db-init'],
      ['db-init', 'backend'],
    ]) {
      const sec = serviceSection(svc, nextSvc);
      assert.match(sec, /MAILJET_API_KEY:\s*''/);
      assert.match(sec, /MAILJET_SECRET_KEY:\s*''/);
    }

    for (const [svc, nextSvc] of [
      ['backend', 'worker'],
      ['worker', 'frontend'],
    ]) {
      const sec = serviceSection(svc, nextSvc);
      assert.match(sec, /\.\/backend\/\.env/);
      assert.equal(/MAILJET_(?:API|SECRET)_KEY:/.test(sec), false);
    }

    const frontendSec = serviceSection('frontend', null);
    assert.equal(/backend\/\.env/.test(frontendSec), false);
    assert.equal(/MAILJET_/.test(frontendSec), false);

    // Subprocess initDb check in production with Mailjet secrets cleared (simulating db-init container)
    const dbInitRun = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import('./src/scripts/initDb.js').then((m)=>console.log(JSON.stringify(m.resolveInitDbConfig(process.env))))",
      ],
      {
        cwd: BACKEND_ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          POSTGRES_HOST: 'postgres',
          POSTGRES_PORT: '5432',
          POSTGRES_USER: 'dcp_prod',
          POSTGRES_PASSWORD: 'StrongProdDbPass!2026',
          POSTGRES_DB: 'dcp_system',
          DATABASE_URL: '',
          APP_URL: 'https://dcp.example.edu',
          FRONTEND_URL: 'https://portal.example.edu',
          CORS_ORIGIN: 'https://portal.example.edu',
          EMAIL_PROVIDER: 'mailjet',
          EMAIL_FROM: 'noreply@complaints.college.edu',
          MAILJET_API_KEY: '',
          MAILJET_SECRET_KEY: '',
          SEED_ON_EMPTY: 'false',
          ALLOW_PRODUCTION_SEED: 'false',
        },
      }
    );

    assert.equal(dbInitRun.status, 0, dbInitRun.stderr || dbInitRun.stdout);
    const parsedOut = JSON.parse(dbInitRun.stdout.trim());
    assert.equal(parsedOut.shouldSeed, false);
  });

  it('validates worker email configuration before starting BullMQ workers', async () => {
    let startedEmail = false;
    let startedEscalation = false;

    assert.throws(
      () =>
        startWorkers({
          env: {
            NODE_ENV: 'production',
            EMAIL_PROVIDER: 'mailjet',
            HAS_EXPLICIT_EMAIL_PROVIDER: true,
            MAILJET_API_KEY: '',
            MAILJET_SECRET_KEY: '',
            EMAIL_FROM: '',
          },
          startEmailWorker: () => {
            startedEmail = true;
            return { close: async () => {} };
          },
          startEscalationWorker: () => {
            startedEscalation = true;
            return { close: async () => {} };
          },
        }),
      /missing: MAILJET_API_KEY, MAILJET_SECRET_KEY/i
    );

    assert.equal(startedEmail, false);
    assert.equal(startedEscalation, false);

    // Standalone worker process rejects missing Mailjet credentials before connecting DB/Redis
    const badWorkerProc = spawnSync(
      process.execPath,
      ['src/workers/index.js'],
      {
        cwd: BACKEND_ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          JWT_SECRET: 'strong-production-secret-32-chars-ok',
          POSTGRES_PASSWORD: 'StrongProdDbPass!2026',
          APP_URL: 'https://dcp.example.edu',
          FRONTEND_URL: 'https://portal.example.edu',
          CORS_ORIGIN: 'https://portal.example.edu',
          EMAIL_PROVIDER: 'mailjet',
          MAILJET_API_KEY: '',
          MAILJET_SECRET_KEY: '',
          EMAIL_FROM: 'noreply@complaints.college.edu',
        },
      }
    );

    assert.notEqual(badWorkerProc.status, 0);
  });

  it('preserves all five notification templates, subjects, HTML escaping, and fallback logic under Mailjet', async () => {
    const prodEnv = makeMailjetTestEnv();
    const sent = [];
    const logger = makeLoggerSpy();
    const svc = createEmailService({
      env: prodEnv,
      logger,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body);
        sent.push(body.Messages[0]);
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              Messages: [
                {
                  Status: 'success',
                  To: [{ MessageUUID: `uuid-${sent.length}` }],
                },
              ],
            }),
        };
      },
    });

    await svc.sendWorkerAssignedEmail({
      workerEmail: 'worker@college.edu',
      workerName: 'Ramesh <script>alert(1)</script>',
      issueId: 'iss-1',
      title: 'Broken Projector',
      description: 'Will not power on',
      roomLabel: 'LAB #101 Floor 1 (NEW building)',
      studentName: 'Aarav',
      durationSeconds: 3600,
    });
    assert.equal(sent[0].Subject, '[DCP] New Complaint Assigned: Broken Projector');
    assert.equal(sent[0].To[0].Email, 'worker@college.edu');
    assert.match(sent[0].HTMLPart, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(sent[0].TextPart, /Target Resolution Time: 1h \(3600s\)/);
    assert.equal(sent[0].CustomID, 'dcp:worker-assigned:iss-1');

    // No worker fallback to ADMIN_EMAIL when recipientEmail omitted
    await svc.sendAdminNoWorkerEmail({
      recipientEmail: null,
      issueId: 'iss-2',
      title: 'AC Failure',
      description: 'Warm air',
      roomLabel: 'CLASSROOM #202',
      studentName: 'Riya',
      durationSeconds: 1800,
    });
    assert.equal(
      sent[1].Subject,
      '[DCP] Action Required (No Worker Available): AC Failure'
    );
    assert.equal(sent[1].To[0].Email, 'admin-alerts@complaints.college.edu');
    assert.equal(sent[1].CustomID, 'dcp:no-worker-admin:iss-2');

    await svc.sendAdminWorkerRejectedEmail({
      recipientEmail: 'hod@college.edu',
      issueId: 'iss-3',
      title: 'Water Leak',
      description: 'Ceiling drip',
      roomLabel: 'LAB #3',
      workerName: 'Suresh',
      workerEmail: 'suresh@college.edu',
      reason: 'Requires external plumbing contractor',
      durationSeconds: 7200,
    });
    assert.equal(sent[2].Subject, '[DCP] Worker Rejected Complaint: Water Leak');
    assert.equal(sent[2].To[0].Email, 'hod@college.edu');
    assert.match(sent[2].TextPart, /Requires external plumbing contractor/);
    assert.equal(sent[2].CustomID, 'dcp:worker-rejected-admin:iss-3');

    const issueObj = {
      id: 'iss-4',
      title: 'Sparking Socket',
      desc: 'Near podium',
      status: 'REVIEW',
      room: { room_type: 'CLASSROOM', room_no: 105, floor_no: 1, building_type: 'OLD' },
      student: { first_name: 'Neha', last_name: 'Shah' },
      worker: { first_name: 'Ramesh', last_name: 'Verma', email: 'ramesh@college.edu' },
    };
    await svc.sendEscalationEmail('TOP', 'principal@college.edu', issueObj, {
      issue_duration: 1800,
    });
    assert.equal(
      sent[3].Subject,
      '[DCP Top-Level Escalation] Unresolved Complaint: Sparking Socket'
    );
    assert.equal(sent[3].To[0].Email, 'principal@college.edu');
    assert.match(sent[3].HTMLPart, /1h \(3600s\)/);
    assert.equal(sent[3].CustomID, 'dcp:escalation-top:iss-4');

    await svc.sendAdminEscalatedNoticeEmail('MIDDLE', issueObj, {
      issue_duration: 1800,
    });
    assert.equal(
      sent[4].Subject,
      '[DCP Escalated] Complaint Timed Out (Middle-Level): Sparking Socket'
    );
    assert.equal(sent[4].To[0].Email, 'admin-alerts@complaints.college.edu');
    assert.equal(sent[4].CustomID, 'dcp:escalation-admin-notice-middle:iss-4');
  });
});
