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

export default function AdminEscalationPage() {
  const { toast } = useToast();
  const pageRef = useRef(null);

  const [escConfigured, setEscConfigured] = useState(false);
  const [escForm, setEscForm] = useState({
    middleLevel: '',
    topLevel: '',
    issueDuration: '86400',
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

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
      toast.apiError(err, 'Failed to load escalation configuration');
    } finally {
      setLoading(false);
    }
  }, [toast]);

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
          toast.apiError(err, 'Failed to load escalation configuration');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const handleSaveEscalationConfig = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.upsertEscalationConfig({
        middleLevel: escForm.middleLevel.trim(),
        topLevel: escForm.topLevel.trim(),
        issueDuration: Number(escForm.issueDuration),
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
                {escConfigured ? 'Saved:' : 'Draft:'}{' '}
                {formatDurationSeconds(escForm.issueDuration)}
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

            <div>
              <label
                htmlFor="esc-duration"
                className="mb-1 block text-xs font-bold text-[#26344B]"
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
                className="dcp-input-on-sand"
              />
              <div className="mt-2.5 flex flex-wrap gap-2">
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
                    className={`rounded-full px-3.5 py-1 text-xs font-bold transition ${
                      String(escForm.issueDuration) === preset.val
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
            valueLabel={formatDurationSeconds(escForm.issueDuration)}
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
            valueLabel={formatDurationSeconds(
              Number(escForm.issueDuration || 0) * 2
            )}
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
