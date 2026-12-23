import {
  faClipboardList,
  faRotateRight,
  faSliders,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { Building2, ShieldAlert, Sliders, Users } from 'lucide-react';
import { adminApi } from '../api/endpoints.js';
import AnimatedCounter from '../components/AnimatedCounter.jsx';
import {
  IssueActionButtons,
  IssueActionForm,
  IssueDeleteConfirmModal,
} from '../components/ComplaintActions.jsx';
import DottedProgressBar from '../components/DottedProgressBar.jsx';
import IssueCard from '../components/IssueCard.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import StatCardsGrid from '../components/StatCardsGrid.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance, animateFloat } from '../utils/animations.js';
import { formatDurationSeconds } from '../utils/formatters.js';
import { useIssueActions } from '../utils/useIssueActions.js';

export default function AdminOverviewPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [stats, setStats] = useState(null);
  const [escalationConfig, setEscalationConfig] = useState(null);
  const [escalatedIssues, setEscalatedIssues] = useState([]);
  const [recentOpenIssues, setRecentOpenIssues] = useState([]);
  const [loading, setLoading] = useState(true);

  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const pageRef = useRef(null);
  const floatPillRef = useRef(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const dashData = await adminApi.getDashboard();
      setStats(dashData.stats || null);
      setEscalationConfig(dashData.escalationConfig || null);
      setEscalatedIssues(dashData.escalatedIssues || []);
      setRecentOpenIssues(dashData.recentOpenIssues || []);
    } catch (err) {
      toast.apiError(err, 'Failed to load admin overview');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const ctx = gsap.context(() => {
      animateEntrance(pageRef.current, '.gsap-stagger', { stagger: 0.065 });
      animateFloat(floatPillRef.current, -7, 3);
    }, pageRef);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    let active = true;
    adminApi
      .getDashboard()
      .then((dashData) => {
        if (!active) return;
        setStats(dashData.stats || null);
        setEscalationConfig(dashData.escalationConfig || null);
        setEscalatedIssues(dashData.escalatedIssues || []);
        setRecentOpenIssues(dashData.recentOpenIssues || []);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load admin overview');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const issueActions = useIssueActions({
    role: 'ADMIN',
    onSuccess: loadOverview,
    onDelete: async (deletedIssueId) => {
      setEscalatedIssues((prev) =>
        prev.filter((item) => item.id !== deletedIssueId)
      );
      setRecentOpenIssues((prev) =>
        prev.filter((item) => item.id !== deletedIssueId)
      );
      setDetailIssue((prev) => (prev?.id === deletedIssueId ? null : prev));
      await loadOverview();
    },
  });

  const openDetail = async (issueId) => {
    setDetailLoading(true);
    setDetailIssue(null);
    try {
      const detail = await adminApi.getIssueById(issueId);
      setDetailIssue(detail);
    } catch (err) {
      toast.apiError(err, 'Failed to load complaint details');
    } finally {
      setDetailLoading(false);
    }
  };

  const renderIssueCard = (issue) => (
    <IssueCard
      key={issue.id}
      issue={issue}
      viewerRole={user?.role}
      showTimer
      showProgress
      onOpenDetail={openDetail}
      footerActions={
        <IssueActionButtons
          issue={issue}
          role={user?.role}
          controller={issueActions}
        />
      }
      belowFooter={
        <IssueActionForm
          issue={issue}
          role={user?.role}
          controller={issueActions}
        />
      }
    />
  );

  const resolvedPct =
    stats && stats.totalIssues > 0
      ? Math.round((stats.resolvedIssues / stats.totalIssues) * 100)
      : 0;
  const escalatedPct =
    stats && stats.openIssues > 0
      ? Math.round((stats.escalatedOpen / stats.openIssues) * 100)
      : 0;

  return (
    <div ref={pageRef} className="space-y-5">
      {/* Hero Sand Card + Overlapping Quick Nav Pill + Live Dotted Health */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="gsap-stagger relative pr-5 sm:pr-7 lg:col-span-5">
          <div className="dcp-card-sand flex h-full flex-col justify-between rounded-[32px] p-6 pr-20 sm:p-7 sm:pr-24">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#4D6080] uppercase">
                Admin Overview
              </p>
              <p className="mt-1 text-4xl font-extrabold text-[#1F2A3C] sm:text-5xl">
                <AnimatedCounter value={stats?.totalIssues ?? 0} />
              </p>
              <p className="mt-1.5 text-xs font-bold text-[#4D6080]">
                {stats?.escalatedOpen ?? 0} escalated •{' '}
                {stats?.routedToAdminOpen ?? 0} in admin queue
              </p>
            </div>

            <div className="mt-6 flex flex-wrap gap-2">
              <Link
                to="/admin/escalation"
                className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-bold"
              >
                <Sliders className="h-3.5 w-3.5 text-[#F4721E]" />
                SLA Policy
              </Link>
              <button
                type="button"
                onClick={loadOverview}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-white/60 px-3.5 py-2.5 text-xs font-bold text-[#1F2A3C] hover:bg-white/90 disabled:opacity-60"
              >
                <FontAwesomeIcon icon={faRotateRight} />
                <span>{loading ? '...' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          <div
            ref={floatPillRef}
            className="dcp-floating-pill absolute right-0 top-1/2 flex -translate-y-1/2 flex-col items-center gap-2 rounded-full px-2.5 py-3"
          >
            <span className="text-[10px] font-bold text-[#4D6080]">Jump</span>
            <Link
              to="/admin/complaints"
              title="All Complaints"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F4721E] text-[#1B2433] shadow-sm transition hover:scale-105"
            >
              <ShieldAlert className="h-4 w-4" />
            </Link>
            <Link
              to="/admin/workers"
              title="Workers"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#4D6080]/15 text-[#4D6080] transition hover:bg-[#4D6080]/25"
            >
              <Users className="h-4 w-4" />
            </Link>
            <Link
              to="/admin/rooms"
              title="Rooms"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#4D6080]/15 text-[#4D6080] transition hover:bg-[#4D6080]/25"
            >
              <Building2 className="h-4 w-4" />
            </Link>
          </div>
        </div>

        <div className="gsap-stagger dcp-card-slate flex flex-col justify-between gap-5 rounded-[32px] p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#E9D9CA]/65 uppercase">
                Institutional Health
              </p>
              <h2 className="mt-0.5 text-xl font-extrabold text-[#F6EDE4]">
                Resolution &amp; Escalation Metrics
              </h2>
            </div>
            {escalationConfig && (
              <span className="rounded-full bg-[#36455E] px-3 py-1 text-[11px] font-bold text-[#E9D9CA]">
                Interval: {formatDurationSeconds(escalationConfig.issueDuration)}
              </span>
            )}
          </div>

          <DottedProgressBar
            label="Overall Resolution Rate"
            valueLabel={`${resolvedPct}%`}
            percent={resolvedPct || 10}
            color="sand"
          />

          <DottedProgressBar
            label="Open Escalated Share"
            valueLabel={`${stats?.escalatedOpen ?? 0} escalated`}
            percent={escalatedPct || 10}
            color="flame"
          />
        </div>
      </div>

      {!loading && !escalationConfig && (
        <div className="gsap-stagger flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-[#F4721E]/55 bg-[#F4721E]/16 px-4 py-3 text-xs font-semibold text-[#FFD6B9]">
          <span className="inline-flex min-w-0 flex-1 items-start gap-2">
            <FontAwesomeIcon
              icon={faTriangleExclamation}
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 break-words">
              Escalation configuration is not set yet. Automatic timers and
              escalation emails require saved settings.
            </span>
          </span>
          <Link
            to="/admin/escalation"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#F4721E] px-3.5 py-1.5 font-extrabold text-[#1B2433]"
          >
            <FontAwesomeIcon icon={faSliders} />
            <span>Configure</span>
          </Link>
        </div>
      )}

      {stats && (
        <div className="gsap-stagger">
          <StatCardsGrid
            items={[
              { label: 'Total Issues', value: stats.totalIssues },
              { label: 'Open (Review)', value: stats.openIssues },
              { label: 'Routed to Admin', value: stats.routedToAdminOpen },
              { label: 'Escalated Open', value: stats.escalatedOpen },
              { label: 'Resolved', value: stats.resolvedIssues },
              {
                label: 'Rooms / Workers',
                value: `${stats.totalRooms} / ${stats.totalWorkers}`,
              },
            ]}
          />
        </div>
      )}

      {escalationConfig && (
        <section className="gsap-stagger dcp-surface-recessed flex flex-wrap items-center justify-between gap-3 rounded-[22px] px-4 py-3 text-xs text-[#E9D9CA]/82">
          <div className="min-w-0 flex-1 break-words">
            <strong className="text-[#F6EDE4]">
              Active Escalation Policy:
            </strong>{' '}
            Stage 1 ({escalationConfig.middleLevel}) → Stage 2 (
            {escalationConfig.topLevel}) • Interval:{' '}
            {formatDurationSeconds(escalationConfig.issueDuration)}
          </div>
          <Link
            to="/admin/escalation"
            className="font-bold text-[#F4721E] hover:underline"
          >
            Manage Settings
          </Link>
        </section>
      )}

      <section className="gsap-stagger dcp-card-slate space-y-4 rounded-[32px] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold text-[#F6EDE4]">
            Escalated Open Complaints
          </h2>
          <Link
            to="/admin/complaints"
            className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold"
          >
            <FontAwesomeIcon icon={faClipboardList} />
            <span>View All</span>
          </Link>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-[#E9D9CA]/65">
            Loading overview data...
          </p>
        ) : escalatedIssues.length === 0 ? (
          <p className="dcp-surface-recessed rounded-2xl py-8 text-center text-sm text-[#E9D9CA]/65">
            No escalated open complaints right now.
          </p>
        ) : (
          <div className="space-y-3">{escalatedIssues.map(renderIssueCard)}</div>
        )}
      </section>

      <section className="gsap-stagger dcp-card-slate space-y-4 rounded-[32px] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold text-[#F6EDE4]">
              Recent Open Complaints
            </h2>
            <p className="text-xs text-[#E9D9CA]/65">
              Newly submitted and Admin-routed open complaints not yet
              escalated.
            </p>
          </div>
          <Link
            to="/admin/complaints"
            className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold"
          >
            <FontAwesomeIcon icon={faClipboardList} />
            <span>View All</span>
          </Link>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-[#E9D9CA]/65">
            Loading overview data...
          </p>
        ) : recentOpenIssues.length === 0 ? (
          <p className="dcp-surface-recessed rounded-2xl py-8 text-center text-sm text-[#E9D9CA]/65">
            No pending non-escalated complaints right now.
          </p>
        ) : (
          <div className="space-y-3">
            {recentOpenIssues.map(renderIssueCard)}
          </div>
        )}
      </section>

      <IssueDetailModal
        issue={detailIssue}
        loading={detailLoading}
        viewerRole={user?.role}
        onClose={() => {
          setDetailIssue(null);
          setDetailLoading(false);
        }}
      />

      <IssueDeleteConfirmModal controller={issueActions} />
    </div>
  );
}
