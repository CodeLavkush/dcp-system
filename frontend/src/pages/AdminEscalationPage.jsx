import {
  faClock,
  faRotateRight,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import PageHeader from '../components/PageHeader.jsx';
import {
  formatDurationSeconds,
  getApiErrorMessage,
} from '../utils/formatters.js';

export default function AdminEscalationPage() {
  const [escConfigured, setEscConfigured] = useState(false);
  const [escForm, setEscForm] = useState({
    middleLevel: '',
    topLevel: '',
    issueDuration: '86400',
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const loadEscalationConfig = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.getEscalationConfig();
      if (data.config) {
        setEscConfigured(true);
        setEscForm({
          middleLevel: data.config.middleLevel || '',
          topLevel: data.config.topLevel || '',
          issueDuration: data.config.issueDuration
            ? String(data.config.issueDuration)
            : '86400',
        });
      } else {
        setEscConfigured(false);
      }
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(
          err,
          'Failed to load escalation configuration'
        ),
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    adminApi
      .getEscalationConfig()
      .then((data) => {
        if (!active) return;
        if (data.config) {
          setEscConfigured(true);
          setEscForm({
            middleLevel: data.config.middleLevel || '',
            topLevel: data.config.topLevel || '',
            issueDuration: data.config.issueDuration
              ? String(data.config.issueDuration)
              : '86400',
          });
        } else {
          setEscConfigured(false);
        }
      })
      .catch((err) => {
        if (active) {
          setBanner({
            type: 'error',
            message: getApiErrorMessage(
              err,
              'Failed to load escalation configuration'
            ),
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleSaveEscalationConfig = async (e) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });
    setBusy(true);
    try {
      await adminApi.upsertEscalationConfig({
        middleLevel: escForm.middleLevel.trim(),
        topLevel: escForm.topLevel.trim(),
        issueDuration: Number(escForm.issueDuration),
      });
      setEscConfigured(true);
      setBanner({
        type: 'success',
        message: 'Escalation configuration saved.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to save escalation config'),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sequential Escalation Configuration"
        subtitle="Configure authority emails and timer interval for automatic two-stage escalation."
        actions={
          <button
            type="button"
            onClick={loadEscalationConfig}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <FontAwesomeIcon icon={faRotateRight} />
            <span>Refresh</span>
          </button>
        }
      />

      <AlertBanner
        type={banner.type}
        message={banner.message}
        onDismiss={() => setBanner({ type: 'error', message: '' })}
      />

      <section className="max-w-xl rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <p className="text-xs text-slate-500">
          Uses one common duration for both stages: after the first interval
          without resolution, Stage 1 escalates to the Middle-Level Authority
          (Admin) email; after another equal interval without resolution, Stage
          2 escalates to the Top-Level Authority email.
        </p>

        {!loading && !escConfigured && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <FontAwesomeIcon
              icon={faTriangleExclamation}
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 flex-1 break-words">
              No escalation settings are saved yet. Configure authority emails
              and interval below to activate automatic escalations.
            </span>
          </div>
        )}

        <form onSubmit={handleSaveEscalationConfig} className="mt-4 space-y-3.5">
          <div>
            <label
              htmlFor="esc-middle-email"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Middle-Level Authority (Admin) Email *
            </label>
            <input
              id="esc-middle-email"
              type="email"
              required
              value={escForm.middleLevel}
              onChange={(e) =>
                setEscForm({ ...escForm, middleLevel: e.target.value })
              }
              placeholder="hod@example.com"
              className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="esc-top-email"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Top-Level Authority Email *
            </label>
            <input
              id="esc-top-email"
              type="email"
              required
              value={escForm.topLevel}
              onChange={(e) =>
                setEscForm({ ...escForm, topLevel: e.target.value })
              }
              placeholder="principal@example.com"
              className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="esc-duration"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Escalation Duration (seconds) *
            </label>
            <input
              id="esc-duration"
              type="number"
              required
              min={1}
              value={escForm.issueDuration}
              onChange={(e) =>
                setEscForm({ ...escForm, issueDuration: e.target.value })
              }
              className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 text-slate-500">
                <FontAwesomeIcon icon={faClock} />
                <span>
                  {escConfigured ? 'Saved interval:' : 'Draft interval:'}{' '}
                  {formatDurationSeconds(escForm.issueDuration)}
                </span>
              </span>
              {[
                { label: '1 min', val: '60' },
                { label: '1 hour', val: '3600' },
                { label: '24 hours', val: '86400' },
              ].map((preset) => (
                <button
                  key={preset.val}
                  type="button"
                  onClick={() =>
                    setEscForm({ ...escForm, issueDuration: preset.val })
                  }
                  className="rounded border border-slate-300 px-2 py-0.5 text-slate-600 hover:bg-slate-50"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || loading}
            className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 sm:w-auto"
          >
            {busy ? 'Saving...' : 'Save Configuration'}
          </button>
        </form>
      </section>
    </div>
  );
}
