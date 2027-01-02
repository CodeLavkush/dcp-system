import {
  faClock,
  faRotateRight,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { adminApi } from '../api/endpoints.js';
import AvatarCircle from '../components/AvatarCircle.jsx';
import DottedProgressBar from '../components/DottedProgressBar.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { formatDurationSeconds } from '../utils/formatters.js';

const MAX_DURATION_SECONDS = 315360000;

const DURATION_PRESETS = [
  { label: '1 min', days: '0', hours: '0', minutes: '1', seconds: 60 },
  { label: '15 min', days: '0', hours: '0', minutes: '15', seconds: 900 },
  { label: '1 hour', days: '0', hours: '1', minutes: '0', seconds: 3600 },
  { label: '6 hours', days: '0', hours: '6', minutes: '0', seconds: 21600 },
  { label: '12 hours', days: '0', hours: '12', minutes: '0', seconds: 43200 },
  { label: '1 day', days: '1', hours: '0', minutes: '0', seconds: 86400 },
  { label: '3 days', days: '3', hours: '0', minutes: '0', seconds: 259200 },
  { label: '7 days', days: '7', hours: '0', minutes: '0', seconds: 604800 },
];

const DURATION_FIELDS = [
  { key: 'days', id: 'esc-duration-days', label: 'Days' },
  { key: 'hours', id: 'esc-duration-hours', label: 'Hours' },
  { key: 'minutes', id: 'esc-duration-minutes', label: 'Minutes' },
];

function splitSecondsToDuration(totalSeconds) {
  const num = Number(totalSeconds);
  if (!Number.isFinite(num) || num <= 0) {
    return {
      days: '1',
      hours: '0',
      minutes: '0',
      remainderSeconds: 0,
    };
  }

  const total = Math.floor(num);
  return {
    days: String(Math.floor(total / 86400)),
    hours: String(Math.floor((total % 86400) / 3600)),
    minutes: String(Math.floor((total % 3600) / 60)),
    remainderSeconds: total % 60,
  };
}

function parseNonNegativeInt(rawValue) {
  const trimmed = String(rawValue ?? '').trim();
  if (trimmed === '') {
    return { valid: true, value: 0, normalized: '0' };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { valid: false, value: 0, normalized: trimmed };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0) {
    return { valid: false, value: 0, normalized: trimmed };
  }
  return { valid: true, value: num, normalized: String(num) };
}

function computeDurationResult(form) {
  const d = parseNonNegativeInt(form.days);
  const h = parseNonNegativeInt(form.hours);
  const m = parseNonNegativeInt(form.minutes);

  if (!d.valid || !h.valid || !m.valid) {
    return {
      valid: false,
      exceedsMax: false,
      totalSeconds: 0,
      error: 'Days, hours, and minutes must be whole non-negative numbers.',
    };
  }

  const remainder = Number.isFinite(form.remainderSeconds)
    ? Math.max(0, Math.floor(form.remainderSeconds))
    : 0;
  const totalSeconds =
    d.value * 86400 + h.value * 3600 + m.value * 60 + remainder;

  if (!Number.isFinite(totalSeconds) || totalSeconds > MAX_DURATION_SECONDS) {
    return {
      valid: false,
      exceedsMax: true,
      totalSeconds,
      error: 'Escalation duration cannot exceed 3650 days (10 years).',
    };
  }

  if (totalSeconds < 1) {
    return {
      valid: false,
      exceedsMax: false,
      totalSeconds: 0,
      error: 'Please set an escalation duration of at least 1 minute.',
    };
  }

  return {
    valid: true,
    exceedsMax: false,
    totalSeconds,
    error: null,
  };
}

function blockInvalidNumberKeys(e) {
  if (['e', 'E', '+', '-', '.', ','].includes(e.key)) {
    e.preventDefault();
  }
}

export default function AdminEscalationPage() {
  const { toast } = useToast();
  const pageRef = useRef(null);

  const [escConfigured, setEscConfigured] = useState(false);
  const [escForm, setEscForm] = useState({
    middleLevel: '',
    topLevel: '',
    days: '1',
    hours: '0',
    minutes: '0',
    remainderSeconds: 0,
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const applyLoadedConfig = useCallback((data) => {
    if (data.config) {
      setEscConfigured(true);
      setEscForm({
        middleLevel: data.config.middleLevel || '',
        topLevel: data.config.topLevel || '',
        ...splitSecondsToDuration(data.config.issueDuration),
      });
    } else {
      setEscConfigured(false);
    }
  }, []);

  const loadEscalationConfig = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminApi.getEscalationConfig();
      applyLoadedConfig(data);
    } catch (err) {
      toast.apiError(err, 'Failed to load escalation configuration');
    } finally {
      setLoading(false);
    }
  }, [applyLoadedConfig, toast]);

  useEffect(() => {
    const ctx = gsap.context(() => {
      animateEntrance(pageRef.current, '.gsap-stagger', { stagger: 0.08 });
    }, pageRef);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    let active = true;
    adminApi
      .getEscalationConfig()
      .then((data) => {
        if (!active) return;
        applyLoadedConfig(data);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load escalation configuration');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applyLoadedConfig, toast]);

  const durationResult = computeDurationResult(escForm);
  const formattedPreview = durationResult.valid
    ? formatDurationSeconds(durationResult.totalSeconds)
    : durationResult.exceedsMax
      ? 'Exceeds max'
      : 'Not set';
  const formattedTopPreview = durationResult.valid
    ? formatDurationSeconds(durationResult.totalSeconds * 2)
    : formattedPreview;

  const handleDurationFieldChange = (fieldKey, value) => {
    setEscForm((prev) => ({
      ...prev,
      [fieldKey]: value,
      remainderSeconds: 0,
    }));
  };

  const handleDurationFieldBlur = (fieldKey) => {
    setEscForm((prev) => {
      const parsed = parseNonNegativeInt(prev[fieldKey]);
      if (!parsed.valid) return prev;
      return {
        ...prev,
        [fieldKey]: parsed.normalized,
      };
    });
  };

  const handleSelectPreset = (preset) => {
    setEscForm((prev) => ({
      ...prev,
      days: preset.days,
      hours: preset.hours,
      minutes: preset.minutes,
      remainderSeconds: 0,
    }));
  };

  const handleSaveEscalationConfig = async (e) => {
    e.preventDefault();
    if (!durationResult.valid) {
      toast.error(durationResult.error);
      return;
    }

    setEscForm((prev) => ({
      ...prev,
      days: parseNonNegativeInt(prev.days).normalized,
      hours: parseNonNegativeInt(prev.hours).normalized,
      minutes: parseNonNegativeInt(prev.minutes).normalized,
    }));

    setBusy(true);
    try {
      await adminApi.upsertEscalationConfig({
        middleLevel: escForm.middleLevel.trim(),
        topLevel: escForm.topLevel.trim(),
        issueDuration: durationResult.totalSeconds,
      });
      setEscConfigured(true);
      toast.success('Escalation configuration saved.');
    } catch (err) {
      toast.apiError(err, 'Failed to save escalation config');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={pageRef} className="space-y-5">
      <div className="gsap-stagger">
        <PageHeader
          title="Sequential Escalation Configuration"
          subtitle="Configure authority emails and timer interval for automatic two-stage escalation."
          actions={
            <button
              type="button"
              onClick={loadEscalationConfig}
              disabled={loading}
              className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold disabled:opacity-60"
            >
              <FontAwesomeIcon icon={faRotateRight} />
              <span>Refresh</span>
            </button>
          }
        />
      </div>

      {!loading && !escConfigured && (
        <div className="gsap-stagger flex items-start gap-2.5 rounded-[22px] border border-[#F4721E]/55 bg-[#F4721E]/16 px-4 py-3 text-xs font-semibold text-[#FFD6B9]">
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

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Notched Sand SLA Config Ticket */}
        <section
          className="gsap-stagger dcp-card-sand relative overflow-hidden rounded-[32px] p-6 lg:col-span-6"
          style={{ '--notch-bg': '#4B5E7E' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-[#4D6080] px-4 py-1.5 text-xs font-bold text-[#E9D9CA]">
              SLA Settings
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#4D6080]">
              <FontAwesomeIcon icon={faClock} />
              <span>
                {escConfigured ? 'Saved:' : 'Draft:'} {formattedPreview}
              </span>
            </span>
          </div>

          <div className="dcp-ticket-divider my-4">
            <span className="dcp-ticket-notch-left" />
            <span className="dcp-ticket-notch-right" />
          </div>

          <form onSubmit={handleSaveEscalationConfig} className="space-y-4">
            <div>
              <label
                htmlFor="esc-middle-email"
                className="mb-1 block text-xs font-bold text-[#26344B]"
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
                className="dcp-input-on-sand"
              />
            </div>

            <div>
              <label
                htmlFor="esc-top-email"
                className="mb-1 block text-xs font-bold text-[#26344B]"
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
                className="dcp-input-on-sand"
              />
            </div>

            <div role="group" aria-labelledby="esc-duration-label">
              <span
                id="esc-duration-label"
                className="mb-1.5 block text-xs font-bold text-[#26344B]"
              >
                Escalation Duration (Days / Hours / Minutes) *
              </span>

              <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                {DURATION_FIELDS.map((field) => (
                  <div key={field.key} className="min-w-0">
                    <label
                      htmlFor={field.id}
                      className="mb-1 block text-[11px] font-bold text-[#4D6080]"
                    >
                      {field.label}
                    </label>
                    <input
                      id={field.id}
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      value={escForm[field.key]}
                      onKeyDown={blockInvalidNumberKeys}
                      onChange={(e) =>
                        handleDurationFieldChange(field.key, e.target.value)
                      }
                      onBlur={() => handleDurationFieldBlur(field.key)}
                      placeholder="0"
                      className="dcp-input-on-sand"
                    />
                  </div>
                ))}
              </div>

              {!durationResult.valid ? (
                <p className="mt-2 text-[11px] font-bold text-[#9A3412]">
                  {durationResult.error}
                </p>
              ) : (
                <p className="mt-2 text-[11px] font-semibold text-[#4D6080]">
                  Each stage: <strong className="text-[#1F2A3C]">{formattedPreview}</strong>
                  {' • '}Top-level:{' '}
                  <strong className="text-[#1F2A3C]">{formattedTopPreview}</strong>
                  {escForm.remainderSeconds > 0
                    ? ` (includes +${escForm.remainderSeconds}s saved remainder)`
                    : ''}
                </p>
              )}

              <div className="mt-2.5 flex flex-wrap gap-2">
                {DURATION_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                      durationResult.valid &&
                      durationResult.totalSeconds === preset.seconds
                        ? 'bg-[#4D6080] text-[#E9D9CA]'
                        : 'bg-white/60 text-[#26344B] hover:bg-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-full bg-[#4D6080] p-2">
              <button
                type="submit"
                disabled={busy || loading}
                className="dcp-btn-flame w-full rounded-full px-5 py-3 text-sm font-extrabold disabled:opacity-60"
              >
                {busy ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </form>
        </section>

        {/* Reference-style Dotted Visual Escalation Timeline */}
        <section className="gsap-stagger dcp-card-slate flex flex-col justify-center gap-6 rounded-[32px] p-6 lg:col-span-6">
          <div>
            <p className="text-xs font-bold tracking-wider text-[#E9D9CA]/65 uppercase">
              Sequential Preview
            </p>
            <h2 className="mt-1 text-xl font-extrabold text-[#F6EDE4]">
              Automatic Escalation Stages
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#E9D9CA]/70">
              One common duration is reused for both escalation stages.
              Resolving a complaint immediately cancels pending jobs.
            </p>
          </div>

          <DottedProgressBar
            label="Worker / Admin Assigned"
            valueLabel="0s"
            percent={18}
            color="slate"
            avatar={
              <AvatarCircle
                name="W"
                size="sm"
                toneIndex={2}
                ringClass="ring-2 ring-[#E9D9CA]/30"
              />
            }
          />

          <DottedProgressBar
            label={escForm.middleLevel || 'Stage 1: Middle Level'}
            valueLabel={formattedPreview}
            percent={58}
            color="sand"
            avatar={
              <AvatarCircle
                name="M1"
                size="sm"
                toneIndex={0}
                ringClass="ring-2 ring-[#E9D9CA]/45"
              />
            }
          />

          <DottedProgressBar
            label={escForm.topLevel || 'Stage 2: Top Level'}
            valueLabel={formattedTopPreview}
            percent={96}
            color="flame"
            avatar={
              <AvatarCircle
                name="T2"
                size="sm"
                toneIndex={1}
                ringClass="ring-2 ring-[#F4721E]/60"
              />
            }
          />
        </section>
      </div>
    </div>
  );
}
