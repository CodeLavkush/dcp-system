import crypto from 'node:crypto';
import { UnrecoverableError } from 'bullmq';
import defaultEnv, { assertValidMailjetEmailConfig } from '../config/env.js';
import defaultLogger from '../utils/logger.js';

export const MAILJET_SEND_API_URL = 'https://api.mailjet.com/v3.1/send';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hasControlChars(value) {
  return /[\r\n\0]/.test(String(value ?? ''));
}

function sanitizeHeaderText(value) {
  return String(value ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim();
}

function sanitizeCustomId(value) {
  if (!value) return undefined;
  const sanitized = String(value)
    .replace(/[^a-zA-Z0-9:._-]/g, '-')
    .slice(0, 255);
  return sanitized || undefined;
}

function maskEmailForLog(email) {
  const trimmed = sanitizeHeaderText(email);
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) {
    return '***';
  }
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const prefix = local.length > 2 ? local.slice(0, 2) : local.slice(0, 1);
  return `${prefix}***@${domain}`;
}

export function redactMailjetSecrets(text, appEnv = {}) {
  let out = String(text ?? '');
  const apiKey = String(appEnv?.MAILJET_API_KEY ?? '').trim();
  const secretKey = String(appEnv?.MAILJET_SECRET_KEY ?? '').trim();

  if (apiKey && secretKey) {
    const basicToken = Buffer.from(`${apiKey}:${secretKey}`).toString('base64');
    out = out.split(basicToken).join('[REDACTED]');
    out = out.split(`${apiKey}:${secretKey}`).join('[REDACTED]');
  }
  if (secretKey) {
    out = out.split(secretKey).join('[REDACTED]');
  }
  if (apiKey) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  out = out.replace(/Basic\s+[A-Za-z0-9+/=]{6,}/gi, 'Basic [REDACTED]');
  return out;
}

function formatEmailDuration(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num <= 0) return null;

  const days = Math.floor(num / 86400);
  const hours = Math.floor((num % 86400) / 3600);
  const mins = Math.floor((num % 3600) / 60);
  const secs = Math.floor(num % 60);

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (mins > 0) parts.push(`${mins}m`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
  return `${parts.join(' ')} (${num}s)`;
}

function formatRoomLabel(room) {
  if (!room) return 'N/A';
  const parts = [room.room_type];
  if (room.room_no !== null && room.room_no !== undefined) {
    parts.push(`#${room.room_no}`);
  }
  parts.push(`Floor ${room.floor_no}`);
  if (room.building_type) {
    parts.push(`(${room.building_type} building)`);
  }
  return parts.join(' ');
}

function createPermanentEmailError(message, statusCode) {
  const err = new UnrecoverableError(message);
  if (statusCode !== undefined) {
    err.statusCode = statusCode;
  }
  err.provider = 'mailjet';
  err.retryable = false;
  return err;
}

function createRetryableEmailError(message, statusCode) {
  const err = new Error(message);
  if (statusCode !== undefined) {
    err.statusCode = statusCode;
  }
  err.provider = 'mailjet';
  err.retryable = true;
  return err;
}

function isRetryableHttpStatus(status) {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function summarizeMailjetErrors(errors, appEnv) {
  if (!Array.isArray(errors) || errors.length === 0) {
    return { summary: 'Unknown Mailjet API error', hasRetryableCode: false };
  }

  let hasRetryableCode = false;
  const parts = errors.map((entry) => {
    const codeNum = Number(entry?.StatusCode);
    if (Number.isFinite(codeNum) && isRetryableHttpStatus(codeNum)) {
      hasRetryableCode = true;
    }
    const errCode = entry?.ErrorCode ? `[${entry.ErrorCode}] ` : '';
    const related = Array.isArray(entry?.ErrorRelatedTo)
      ? ` (${entry.ErrorRelatedTo.join(', ')})`
      : '';
    const msg = sanitizeHeaderText(
      entry?.ErrorMessage || entry?.ErrorInfo || 'Mailjet rejected message'
    );
    return `${errCode}${msg}${related}`;
  });

  return {
    summary: redactMailjetSecrets(parts.join('; '), appEnv),
    hasRetryableCode,
  };
}

function safeParseJson(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return null;
  }
  try {
    return JSON.parse(rawText);
  } catch {
    return null;
  }
}

export function createEmailService(deps = {}) {
  const appEnv = deps.env || defaultEnv;
  const logger = deps.logger || defaultLogger;
  const fetchImpl = deps.fetchImpl || globalThis.fetch;

  function resolveAdminEmail() {
    return appEnv.ADMIN_EMAIL || null;
  }

  async function sendViaJson({ to, subject, customId }) {
    const messageId = `<json-${crypto.randomUUID()}@dcp.local>`;
    logger.info('Email dispatched', {
      to: maskEmailForLog(to),
      subject,
      messageId,
      provider: 'json',
      ...(customId ? { customId } : {}),
    });
    return { skipped: false, messageId, provider: 'json' };
  }

  async function sendViaMailjet({
    to,
    subject,
    text,
    html,
    customId,
  }) {
    try {
      assertValidMailjetEmailConfig(appEnv);
    } catch (configErr) {
      throw createPermanentEmailError(
        redactMailjetSecrets(configErr.message, appEnv),
        400
      );
    }

    if (typeof fetchImpl !== 'function') {
      throw createPermanentEmailError(
        'Global fetch implementation is unavailable for Mailjet delivery',
        500
      );
    }

    const timeoutMs = Number(appEnv.MAILJET_TIMEOUT_MS || 10000);
    const apiKey = String(appEnv.MAILJET_API_KEY).trim();
    const secretKey = String(appEnv.MAILJET_SECRET_KEY).trim();
    const fromEmail = String(appEnv.EMAIL_FROM).trim();
    const fromName = sanitizeHeaderText(appEnv.EMAIL_FROM_NAME || 'DCP Portal');
    const replyToEmail = String(appEnv.EMAIL_REPLY_TO || '').trim();
    const authToken = Buffer.from(`${apiKey}:${secretKey}`).toString('base64');

    const message = {
      From: {
        Email: fromEmail,
        ...(fromName ? { Name: fromName } : {}),
      },
      To: [{ Email: to }],
      Subject: subject,
      ...(text !== undefined && text !== null && String(text) !== ''
        ? { TextPart: String(text) }
        : {}),
      ...(html !== undefined && html !== null && String(html) !== ''
        ? { HTMLPart: String(html) }
        : {}),
      ...(replyToEmail ? { ReplyTo: { Email: replyToEmail } } : {}),
      ...(customId ? { CustomID: customId } : {}),
    };

    const controller = new AbortController();
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = createRetryableEmailError(
          `Mailjet Send API request timed out after ${timeoutMs}ms`
        );
        controller.abort(timeoutErr);
        reject(timeoutErr);
      }, timeoutMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    });

    let response;
    try {
      response = await Promise.race([
        fetchImpl(MAILJET_SEND_API_URL, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ Messages: [message] }),
          signal: controller.signal,
        }),
        timeoutPromise,
      ]);
    } catch (err) {
      if (err instanceof UnrecoverableError) {
        throw err;
      }
      const messageText = redactMailjetSecrets(
        err?.message || 'Network failure contacting Mailjet Send API',
        appEnv
      );
      throw createRetryableEmailError(
        `Mailjet Send API network/timeout error: ${messageText}`
      );
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }

    const rawText =
      typeof response?.text === 'function' ? await response.text() : '';
    const parsedBody =
      rawText !== ''
        ? safeParseJson(rawText)
        : typeof response?.json === 'function'
          ? await response.json().catch(() => null)
          : null;

    const status = Number(response?.status ?? 0);

    if (!response?.ok) {
      const topSummary = parsedBody?.ErrorMessage
        ? redactMailjetSecrets(
            sanitizeHeaderText(
              `${parsedBody.ErrorInfo ? `${parsedBody.ErrorInfo}: ` : ''}${parsedBody.ErrorMessage}`
            ),
            appEnv
          )
        : parsedBody?.Messages?.[0]?.Errors
          ? summarizeMailjetErrors(parsedBody.Messages[0].Errors, appEnv).summary
          : redactMailjetSecrets(
              sanitizeHeaderText(rawText) || `HTTP ${status}`,
              appEnv
            );

      const errorMessage = `Mailjet Send API failed with HTTP ${status}: ${topSummary}`;
      if (isRetryableHttpStatus(status) || status === 0) {
        throw createRetryableEmailError(errorMessage, status);
      }
      throw createPermanentEmailError(errorMessage, status);
    }

    const firstMessage = Array.isArray(parsedBody?.Messages)
      ? parsedBody.Messages[0]
      : null;

    if (!firstMessage || typeof firstMessage !== 'object') {
      throw createRetryableEmailError(
        'Mailjet Send API returned HTTP 200 without a valid Messages[0] payload',
        status
      );
    }

    const messageStatus = String(firstMessage.Status || '').toLowerCase();
    if (messageStatus !== 'success') {
      const { summary, hasRetryableCode } = summarizeMailjetErrors(
        firstMessage.Errors,
        appEnv
      );
      const errMsg = `Mailjet rejected message delivery (${firstMessage.Status || 'unknown'}): ${summary}`;
      if (hasRetryableCode) {
        throw createRetryableEmailError(errMsg, status);
      }
      throw createPermanentEmailError(errMsg, 400);
    }

    const recipientEntry = Array.isArray(firstMessage.To)
      ? firstMessage.To[0]
      : null;
    const rawMessageId =
      recipientEntry?.MessageUUID ||
      (recipientEntry?.MessageID !== undefined &&
      recipientEntry?.MessageID !== null
        ? String(recipientEntry.MessageID)
        : null);

    if (!rawMessageId) {
      throw createRetryableEmailError(
        'Mailjet Send API returned success without a message identifier',
        status
      );
    }

    logger.info('Email dispatched', {
      to: maskEmailForLog(to),
      subject,
      messageId: rawMessageId,
      provider: 'mailjet',
      ...(customId ? { customId } : {}),
    });

    return {
      skipped: false,
      messageId: rawMessageId,
      provider: 'mailjet',
    };
  }

  async function sendMail({ to, subject, text, html, customId } = {}) {
    if (!to) {
      logger.warn('Email skipped because recipient address is empty', {
        subject: sanitizeHeaderText(subject),
      });
      return { skipped: true, reason: 'NO_RECIPIENT' };
    }

    if (hasControlChars(to)) {
      throw createPermanentEmailError(
        'Recipient email address contains invalid control characters',
        400
      );
    }

    const safeTo = sanitizeHeaderText(to);
    if (!safeTo) {
      logger.warn('Email skipped because recipient address is empty', {
        subject: sanitizeHeaderText(subject),
      });
      return { skipped: true, reason: 'NO_RECIPIENT' };
    }

    const safeSubject = sanitizeHeaderText(subject);
    const safeCustomId = sanitizeCustomId(customId);
    const provider = String(appEnv.EMAIL_PROVIDER || '')
      .trim()
      .toLowerCase();

    if (appEnv.NODE_ENV === 'production' && provider === 'json') {
      throw createPermanentEmailError(
        'EMAIL_PROVIDER=json is forbidden in production',
        500
      );
    }

    if (provider === 'json') {
      return sendViaJson({
        to: safeTo,
        subject: safeSubject,
        customId: safeCustomId,
      });
    }

    if (provider === 'mailjet') {
      return sendViaMailjet({
        to: safeTo,
        subject: safeSubject,
        text,
        html,
        customId: safeCustomId,
      });
    }

    throw createPermanentEmailError(
      `Unsupported EMAIL_PROVIDER "${sanitizeHeaderText(provider)}"`,
      500
    );
  }

  async function sendWorkerAssignedEmail(payload) {
    const {
      workerEmail,
      workerName,
      issueId,
      title,
      description,
      roomLabel,
      studentName,
      durationSeconds,
    } = payload;
    const formattedDuration = formatEmailDuration(durationSeconds);
    const subject = sanitizeHeaderText(
      `[DCP] New Complaint Assigned: ${title}`
    );
    const text = [
      `Hello ${workerName || 'Worker'},`,
      '',
      'A new maintenance complaint has been assigned to you.',
      `Issue ID: ${issueId}`,
      `Title: ${title}`,
      `Description: ${description || 'No description provided'}`,
      `Room: ${roomLabel}`,
      `Reported By: ${studentName || 'Student'}`,
      ...(formattedDuration
        ? [
            `Target Resolution Time: ${formattedDuration} (auto-escalates if unresolved within this time)`,
          ]
        : []),
      '',
      'Please log in to your DCP Worker Dashboard to accept, update, or resolve this complaint.',
    ].join('\n');

    const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>New Complaint Assigned</h2>
      <p>Hello ${escapeHtml(workerName || 'Worker')},</p>
      <p>A new maintenance complaint has been assigned to you:</p>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issueId)}</li>
        <li><strong>Title:</strong> ${escapeHtml(title)}</li>
        <li><strong>Description:</strong> ${escapeHtml(description || 'No description provided')}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Reported By:</strong> ${escapeHtml(studentName || 'Student')}</li>
        ${
          formattedDuration
            ? `<li><strong>Target Resolution Time:</strong> ${escapeHtml(formattedDuration)} (auto-escalates if unresolved)</li>`
            : ''
        }
      </ul>
      <p>Please log in to your DCP Worker Dashboard to accept, update, or resolve this complaint.</p>
    </div>
  `;

    return sendMail({
      to: workerEmail,
      subject,
      text,
      html,
      customId: `dcp:worker-assigned:${issueId}`,
    });
  }

  async function sendAdminNoWorkerEmail(payload) {
    const {
      recipientEmail,
      issueId,
      title,
      description,
      roomLabel,
      studentName,
      durationSeconds,
    } = payload;
    const adminEmail = recipientEmail || resolveAdminEmail();
    if (!adminEmail) {
      logger.warn(
        'Admin notification skipped: neither Escalation_config.middle_level nor ADMIN_EMAIL is configured',
        { issueId }
      );
      return { skipped: true, reason: 'ADMIN_EMAIL_NOT_CONFIGURED' };
    }

    const formattedDuration = formatEmailDuration(durationSeconds);
    const subject = sanitizeHeaderText(
      `[DCP] Action Required (No Worker Available): ${title}`
    );
    const text = [
      'Hello Admin,',
      '',
      'A complaint was submitted for a room with no available workers and has been routed directly to you.',
      `Issue ID: ${issueId}`,
      `Title: ${title}`,
      `Description: ${description || 'No description provided'}`,
      `Room: ${roomLabel}`,
      `Reported By: ${studentName || 'Student'}`,
      ...(formattedDuration
        ? [`Configured Escalation Interval: ${formattedDuration}`]
        : []),
    ].join('\n');

    const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>Complaint Routed to Admin (No Worker Available)</h2>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issueId)}</li>
        <li><strong>Title:</strong> ${escapeHtml(title)}</li>
        <li><strong>Description:</strong> ${escapeHtml(description || 'No description provided')}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Reported By:</strong> ${escapeHtml(studentName || 'Student')}</li>
        ${
          formattedDuration
            ? `<li><strong>Configured Escalation Interval:</strong> ${escapeHtml(formattedDuration)}</li>`
            : ''
        }
      </ul>
    </div>
  `;

    return sendMail({
      to: adminEmail,
      subject,
      text,
      html,
      customId: `dcp:no-worker-admin:${issueId}`,
    });
  }

  async function sendAdminWorkerRejectedEmail(payload) {
    const {
      recipientEmail,
      issueId,
      title,
      description,
      roomLabel,
      workerName,
      workerEmail,
      reason,
      durationSeconds,
    } = payload;
    const adminEmail = recipientEmail || resolveAdminEmail();
    if (!adminEmail) {
      logger.warn(
        'Admin rejection alert skipped: neither Escalation_config.middle_level nor ADMIN_EMAIL is configured',
        { issueId }
      );
      return { skipped: true, reason: 'ADMIN_EMAIL_NOT_CONFIGURED' };
    }

    const formattedDuration = formatEmailDuration(durationSeconds);
    const subject = sanitizeHeaderText(
      `[DCP] Worker Rejected Complaint: ${title}`
    );
    const text = [
      'Hello Admin,',
      '',
      'A worker has rejected an assigned complaint. The complaint remains open and has been routed to you.',
      `Issue ID: ${issueId}`,
      `Title: ${title}`,
      `Description: ${description || 'No description provided'}`,
      `Room: ${roomLabel}`,
      `Worker: ${workerName} (${workerEmail})`,
      `Rejection Reason: ${reason}`,
      ...(formattedDuration
        ? [`Configured Escalation Interval: ${formattedDuration}`]
        : []),
    ].join('\n');

    const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>Worker Rejected Assigned Complaint</h2>
      <p>The complaint remains open and has been routed to the Admin dashboard.</p>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issueId)}</li>
        <li><strong>Title:</strong> ${escapeHtml(title)}</li>
        <li><strong>Description:</strong> ${escapeHtml(description || 'No description provided')}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Worker:</strong> ${escapeHtml(workerName)} (${escapeHtml(workerEmail)})</li>
        <li><strong>Rejection Reason:</strong> ${escapeHtml(reason)}</li>
        ${
          formattedDuration
            ? `<li><strong>Configured Escalation Interval:</strong> ${escapeHtml(formattedDuration)}</li>`
            : ''
        }
      </ul>
    </div>
  `;

    return sendMail({
      to: adminEmail,
      subject,
      text,
      html,
      customId: `dcp:worker-rejected-admin:${issueId}`,
    });
  }

  async function sendEscalationEmail(
    level,
    recipientEmail,
    issue,
    escalationConfig = null
  ) {
    const isTop = level === 'TOP';
    const levelLabel = isTop ? 'Top-Level' : 'Middle-Level / Admin';
    const roomLabel = formatRoomLabel(issue.room);
    const studentName = issue.student
      ? `${issue.student.first_name} ${issue.student.last_name}`.trim()
      : 'Student';
    const workerInfo = issue.worker
      ? `${issue.worker.first_name} ${issue.worker.last_name} (${issue.worker.email})`
      : 'Routed to Admin / Unassigned';
    const rawDuration =
      escalationConfig?.issue_duration ??
      issue.escalationConfig?.issue_duration ??
      issue.room?.admin?.escalation_config?.issue_duration;
    const intervalDuration = formatEmailDuration(rawDuration);
    const elapsedDuration =
      isTop && rawDuration
        ? formatEmailDuration(Number(rawDuration) * 2)
        : intervalDuration;

    const subject = sanitizeHeaderText(
      `[DCP ${levelLabel} Escalation] Unresolved Complaint: ${issue.title}`
    );
    const stageFollowUp = isTop
      ? 'Top-Level Authority review is required as the complaint remained unresolved after Admin escalation.'
      : `This complaint is now active on the Admin Dashboard and will escalate to Top-Level Authority if left unresolved${intervalDuration ? ` within ${intervalDuration}` : ''}.`;

    const text = [
      `Attention ${levelLabel},`,
      '',
      `The following complaint has remained unresolved beyond the configured time${elapsedDuration ? ` (${elapsedDuration})` : ''} and has been escalated:`,
      `Issue ID: ${issue.id}`,
      `Title: ${issue.title}`,
      `Description: ${issue.desc || 'No description provided'}`,
      `Current Status: ${issue.status}`,
      `Room: ${roomLabel}`,
      `Reported By: ${studentName}`,
      `Current Assignment: ${workerInfo}`,
      ...(intervalDuration ? [`Stage Duration: ${intervalDuration}`] : []),
      '',
      stageFollowUp,
    ].join('\n');

    const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>${escapeHtml(levelLabel)} Escalation Notice</h2>
      <p>The following complaint remains unresolved beyond the configured escalation duration${elapsedDuration ? ` (<strong>${escapeHtml(elapsedDuration)}</strong>)` : ''}:</p>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issue.id)}</li>
        <li><strong>Title:</strong> ${escapeHtml(issue.title)}</li>
        <li><strong>Description:</strong> ${escapeHtml(issue.desc || 'No description provided')}</li>
        <li><strong>Status:</strong> ${escapeHtml(issue.status)}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Reported By:</strong> ${escapeHtml(studentName)}</li>
        <li><strong>Current Assignment:</strong> ${escapeHtml(workerInfo)}</li>
        ${
          intervalDuration
            ? `<li><strong>Stage Duration:</strong> ${escapeHtml(intervalDuration)}</li>`
            : ''
        }
      </ul>
      <p>${escapeHtml(stageFollowUp)}</p>
    </div>
  `;

    return sendMail({
      to: recipientEmail,
      subject,
      text,
      html,
      customId: `dcp:escalation-${String(level).toLowerCase()}:${issue.id}`,
    });
  }

  async function sendAdminEscalatedNoticeEmail(
    level,
    issue,
    escalationConfig = null
  ) {
    const adminEmail = resolveAdminEmail();
    if (!adminEmail) {
      return { skipped: true, reason: 'ADMIN_EMAIL_NOT_CONFIGURED' };
    }

    const levelLabel = level === 'TOP' ? 'Top-Level' : 'Middle-Level';
    const roomLabel = formatRoomLabel(issue.room);
    const workerInfo = issue.worker
      ? `${issue.worker.first_name} ${issue.worker.last_name} (${issue.worker.email})`
      : 'Routed to Admin / Unassigned';
    const intervalDuration = formatEmailDuration(
      escalationConfig?.issue_duration ??
        issue.escalationConfig?.issue_duration ??
        issue.room?.admin?.escalation_config?.issue_duration
    );

    const subject = sanitizeHeaderText(
      `[DCP Escalated] Complaint Timed Out (${levelLabel}): ${issue.title}`
    );
    const text = [
      'Hello Admin,',
      '',
      `Complaint escalation (${levelLabel}) has triggered because it remained unresolved within the allocated time.`,
      `Issue ID: ${issue.id}`,
      `Title: ${issue.title}`,
      `Room: ${roomLabel}`,
      `Current Assignment: ${workerInfo}`,
      ...(intervalDuration ? [`Stage Duration: ${intervalDuration}`] : []),
      '',
      level === 'MIDDLE'
        ? 'The escalation timer is now active on the Admin Dashboard until Top-Level escalation if no action (Resolve / Reject) is taken.'
        : 'Top-Level Authority has been notified.',
    ].join('\n');

    const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #1f2937;">
      <h2>Complaint Escalated (${escapeHtml(levelLabel)})</h2>
      <p>This complaint remained unresolved within the configured time window.</p>
      <ul>
        <li><strong>Issue ID:</strong> ${escapeHtml(issue.id)}</li>
        <li><strong>Title:</strong> ${escapeHtml(issue.title)}</li>
        <li><strong>Room:</strong> ${escapeHtml(roomLabel)}</li>
        <li><strong>Current Assignment:</strong> ${escapeHtml(workerInfo)}</li>
        ${
          intervalDuration
            ? `<li><strong>Stage Duration:</strong> ${escapeHtml(intervalDuration)}</li>`
            : ''
        }
      </ul>
      <p>${
        level === 'MIDDLE'
          ? 'The Admin escalation countdown is now active on your Admin Dashboard until Top-Level escalation unless resolved or rejected.'
          : 'Top-Level Authority has been notified.'
      }</p>
    </div>
  `;

    return sendMail({
      to: adminEmail,
      subject,
      text,
      html,
      customId: `dcp:escalation-admin-notice-${String(level).toLowerCase()}:${issue.id}`,
    });
  }

  return {
    resolveAdminEmail,
    sendMail,
    sendWorkerAssignedEmail,
    sendAdminNoWorkerEmail,
    sendAdminWorkerRejectedEmail,
    sendEscalationEmail,
    sendAdminEscalatedNoticeEmail,
  };
}

const defaultEmailService = createEmailService();

export const resolveAdminEmail = defaultEmailService.resolveAdminEmail;
export const sendMail = defaultEmailService.sendMail;
export const sendWorkerAssignedEmail = defaultEmailService.sendWorkerAssignedEmail;
export const sendAdminNoWorkerEmail = defaultEmailService.sendAdminNoWorkerEmail;
export const sendAdminWorkerRejectedEmail =
  defaultEmailService.sendAdminWorkerRejectedEmail;
export const sendEscalationEmail = defaultEmailService.sendEscalationEmail;
export const sendAdminEscalatedNoticeEmail =
  defaultEmailService.sendAdminEscalatedNoticeEmail;
