import {
  faClock,
  faDoorOpen,
  faRotateRight,
  faTriangleExclamation,
  faWrench,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { ArrowRight, CheckCircle2, Clock } from 'lucide-react';
import { workerApi } from '../api/endpoints.js';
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
import {
  formatDurationSeconds,
  formatRoomLabel,
} from '../utils/formatters.js';
import { useIssueActions } from '../utils/useIssueActions.js';

export default function WorkerOverviewPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [stats, setStats] = useState(null);
  const [responseWindowSeconds, setResponseWindowSeconds] = useState(null);
  const [assignedRooms, setAssignedRooms] = useState([]);
  const [urgentComplaints, setUrgentComplaints] = useState([]);
  const [recentAssignedComplaints, setRecentAssignedComplaints] = useState([]);
  const [loading, setLoading] = useState(true);

  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const pageRef = useRef(null);
  const floatPillRef = useRef(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const dashData = await workerApi.getDashboard();
      setStats(dashData.stats || null);
      setResponseWindowSeconds(dashData.responseWindowSeconds ?? null);
      setAssignedRooms(dashData.assignedRooms || []);
      setUrgentComplaints(dashData.urgentComplaints || []);
      setRecentAssignedComplaints(dashData.recentAssignedComplaints || []);
    } catch (err) {
      toast.apiError(err, 'Failed to load worker overview');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const ctx = gsap.context(() => {
      animateEntrance(pageRef.current, '.gsap-stagger', { stagger: 0.065 });
      animateFloat(floatPillRef.current, -7, 2.9);
    }, pageRef);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    let active = true;
    workerApi
      .getDashboard()
      .then((dashData) => {
        if (!active) return;
        setStats(dashData.stats || null);
        setResponseWindowSeconds(dashData.responseWindowSeconds ?? null);
        setAssignedRooms(dashData.assignedRooms || []);
        setUrgentComplaints(dashData.urgentComplaints || []);
        setRecentAssignedComplaints(dashData.recentAssignedComplaints || []);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load worker overview');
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
    role: 'WORKER',
    onSuccess: loadOverview,
    onDelete: async (deletedIssueId) => {
      setUrgentComplaints((prev) =>
        prev.filter((item) => item.id !== deletedIssueId)
      );
      setRecentAssignedComplaints((prev) =>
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
      const detail = await workerApi.getIssueById(issueId);
      setDetailIssue(detail);
    } catch (err) {
      toast.apiError(err, 'Failed to load complaint details');
    } finally {
      setDetailLoading(false);
    }
  };

  const workerSummary = user
    ? [
        [user.firstName, user.lastName].filter(Boolean).join(' '),
        user.workerRole,
      ]
        .filter(Boolean)
        .join(' • ')
    : 'Assigned complaints and live response timers.';

  const getOverdueHint = (s) => {
    if (!s || s.overdue === 0) return 'Past response deadline';
    const pendingEsc = Math.max(0, s.overdue - (s.escalatedOpen || 0));
    if ((s.escalatedOpen || 0) > 0 && pendingEsc > 0) {
      return `${s.escalatedOpen} formally escalated • ${pendingEsc} past deadline`;
    }
    if ((s.escalatedOpen || 0) > 0) {
      return `${s.escalatedOpen} formally escalated`;
    }
    return 'Deadline elapsed';
  };

  const completionPct =
    stats && stats.totalAssigned > 0
      ? Math.round((stats.resolved / stats.totalAssigned) * 100)
      : 0;
  const overduePct =
    stats && stats.open > 0
      ? Math.round((stats.overdue / stats.open) * 100)
      : 0;

  const renderComplaintCard = (issue) => (
    <IssueCard
      key={issue.id}
      issue={issue}
      viewerRole={user?.role}
      showTimer
      showDescription
      showProgress
      showImage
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

  return (
    <div ref={pageRef} className="space-y-5">
      {/* Hero Card + Dotted Progress Card */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="gsap-stagger relative pr-5 sm:pr-7 lg:col-span-5">
          <div className="dcp-card-sand flex h-full flex-col justify-between rounded-[32px] p-6 pr-20 sm:p-7 sm:pr-24">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#4D6080] uppercase">
                Worker Overview
              </p>
              <p className="mt-1 text-4xl font-extrabold text-[#1F2A3C] sm:text-5xl">
                <AnimatedCounter value={stats?.open ?? 0} />
              </p>
              <p className="mt-1 text-xs font-bold text-[#4D6080]">
                open assigned complaints
              </p>
              <p className="mt-2 text-xs font-medium text-[#4D6080]/85">
                {workerSummary}
              </p>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <Link
                to="/worker/complaints"
                className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-bold"
              >
                <FontAwesomeIcon icon={faWrench} />
                <span>Queue</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                onClick={loadOverview}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-white/60 px-3.5 py-2.5 text-xs font-bold text-[#1F2A3C] hover:bg-white/90 disabled:opacity-60"
              >
                <FontAwesomeIcon icon={faRotateRight} />
                <span>Sync</span>
              </button>
            </div>
          </div>

          <div
            ref={floatPillRef}
            className="dcp-floating-pill absolute right-0 top-1/2 flex -translate-y-1/2 flex-col items-center gap-2.5 rounded-full px-2.5 py-3"
          >
            <span className="text-[10px] font-bold text-[#4D6080]">SLA</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#4D6080] text-xs font-bold text-[#E9D9CA]">
              {stats?.withinDeadline ?? 0}
            </span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F4721E] text-xs font-extrabold text-[#1B2433]">
              {stats?.overdue ?? 0}
            </span>
          </div>
        </div>

        <div className="gsap-stagger dcp-card-slate flex flex-col justify-between gap-5 rounded-[32px] p-6 lg:col-span-7">
          <div>
            <p className="text-xs font-bold tracking-wider text-[#E9D9CA]/65 uppercase">
              Performance Track
            </p>
            <h2 className="mt-0.5 text-xl font-extrabold text-[#F6EDE4]">
              Resolution &amp; Deadline Health
            </h2>
          </div>

          <DottedProgressBar
            label="Completed Tasks"
            valueLabel={`${completionPct}%`}
            percent={completionPct || 10}
            color="sand"
            avatar={
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#E9D9CA] text-[#1F2A3C]">
                <CheckCircle2 className="h-4 w-4" />
              </span>
            }
          />

          <DottedProgressBar
            label="Overdue Ratio"
            valueLabel={`${stats?.overdue ?? 0} overdue`}
            percent={overduePct || 10}
            color="flame"
            avatar={
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#F4721E]/22 text-[#F4721E]">
                <Clock className="h-4 w-4" />
              </span>
            }
          />
        </div>
      </div>

      {stats && (
        <div className="gsap-stagger">
          <StatCardsGrid
            items={[
              { label: 'Total Assigned', value: stats.totalAssigned },
              { label: 'Open', value: stats.open },
              {
                label: 'Within Deadline',
                value: stats.withinDeadline,
                hint:
                  stats.withoutDeadline > 0
                    ? `${stats.withoutDeadline} without timer`
                    : undefined,
              },
              {
                label: 'Overdue',
                value: stats.overdue,
                hint: getOverdueHint(stats),
              },
              { label: 'Resolved', value: stats.resolved },
              { label: 'Assigned Rooms', value: stats.assignedRooms },
            ]}
          />
        </div>
      )}

      {!loading && responseWindowSeconds !== null && (
        <section className="gsap-stagger dcp-surface-recessed flex flex-wrap items-center justify-between gap-3 rounded-[22px] px-4 py-3 text-xs text-[#E9D9CA]/82">
          <div className="inline-flex min-w-0 flex-1 items-start gap-2">
            <FontAwesomeIcon
              icon={faClock}
              className="mt-0.5 shrink-0 text-[#F4721E]"
            />
            <span className="min-w-0 break-words">
              <strong className="text-[#F6EDE4]">Response Window:</strong>{' '}
              {formatDurationSeconds(responseWindowSeconds)} per assigned
              complaint.
            </span>
          </div>
          <Link
            to="/worker/complaints"
            className="shrink-0 font-bold text-[#F4721E] hover:underline"
          >
            View All
          </Link>
        </section>
      )}

      {!loading && responseWindowSeconds === null && (
        <div className="gsap-stagger flex items-start gap-2.5 rounded-[22px] border border-[#F4721E]/45 bg-[#F4721E]/14 px-4 py-3 text-xs font-semibold text-[#FFD6B9]">
          <FontAwesomeIcon
            icon={faTriangleExclamation}
            className="mt-0.5 shrink-0"
          />
          <span>
            Response duration window has not been configured by an administrator
            yet.
          </span>
        </div>
      )}

      {/* Assigned Rooms Pill Grid */}
      <section className="gsap-stagger dcp-card-slate space-y-3 rounded-[32px] p-5 sm:p-6">
        <h2 className="inline-flex items-center gap-2 text-base font-extrabold text-[#F6EDE4]">
          <FontAwesomeIcon icon={faDoorOpen} className="text-[#F4721E]" />
          <span>Assigned Rooms ({assignedRooms.length})</span>
        </h2>

        {loading ? (
          <p className="py-4 text-center text-xs text-[#E9D9CA]/65">
            Loading assigned rooms...
          </p>
        ) : assignedRooms.length === 0 ? (
          <p className="dcp-surface-recessed rounded-2xl py-6 text-center text-sm text-[#E9D9CA]/65">
            No rooms are currently assigned to you.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {assignedRooms.map((room) => (
              <div
                key={room.id}
                className="dcp-surface-recessed rounded-2xl px-4 py-3 text-xs"
              >
                <p className="break-words font-bold text-[#F6EDE4]">
                  {formatRoomLabel(room)}
                </p>
                <p className="mt-0.5 text-[11px] text-[#E9D9CA]/60">
                  {room.workerCount} assigned worker
                  {room.workerCount === 1 ? '' : 's'}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="gsap-stagger dcp-card-slate space-y-4 rounded-[32px] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-extrabold text-[#F6EDE4]">
              Urgent Assigned Complaints
            </h2>
            <p className="text-xs text-[#E9D9CA]/65">
              Prioritized by overdue status and nearest deadline.
            </p>
          </div>
          <Link
            to="/worker/complaints"
            className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold"
          >
            <FontAwesomeIcon icon={faWrench} />
            <span>View Queue</span>
          </Link>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-[#E9D9CA]/65">
            Loading overview data...
          </p>
        ) : urgentComplaints.length === 0 ? (
          <p className="dcp-surface-recessed rounded-2xl py-8 text-center text-sm text-[#E9D9CA]/65">
            No open complaints currently assigned to you.
          </p>
        ) : (
          <div className="space-y-3">
            {urgentComplaints.map(renderComplaintCard)}
          </div>
        )}
      </section>

      {!loading && recentAssignedComplaints.length > 0 && (
        <section className="gsap-stagger dcp-card-slate space-y-4 rounded-[32px] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold text-[#F6EDE4]">
                Recently Assigned Complaints
              </h2>
              <p className="text-xs text-[#E9D9CA]/65">
                Newly assigned open tickets.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {recentAssignedComplaints.map(renderComplaintCard)}
          </div>
        </section>
      )}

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
