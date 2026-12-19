import {
  faClock,
  faDoorOpen,
  faRotateRight,
  faTriangleExclamation,
  faWrench,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { workerApi } from '../api/endpoints.js';
import {
  IssueActionButtons,
  IssueActionForm,
  IssueDeleteConfirmModal,
} from '../components/ComplaintActions.jsx';
import IssueCard from '../components/IssueCard.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCardsGrid from '../components/StatCardsGrid.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { useToast } from '../store/ToastContext.jsx';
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
        user.email,
        user.workerRole,
      ]
        .filter(Boolean)
        .join(' • ')
    : 'Summary of assigned complaints, response timers, and room coverage.';

  const getOverdueHint = (s) => {
    if (!s || s.overdue === 0) return 'Past response deadline';
    const pendingEsc = Math.max(0, s.overdue - (s.escalatedOpen || 0));
    if ((s.escalatedOpen || 0) > 0 && pendingEsc > 0) {
      return `${s.escalatedOpen} formally escalated • ${pendingEsc} past deadline only`;
    }
    if ((s.escalatedOpen || 0) > 0) {
      return `${s.escalatedOpen} formally escalated`;
    }
    return 'Deadline elapsed • not formally escalated yet';
  };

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
    <div className="space-y-5">
      <PageHeader
        title="Worker Overview"
        subtitle={workerSummary}
        actions={
          <>
            <Link
              to="/worker/complaints"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FontAwesomeIcon icon={faWrench} />
              <span>Assigned Complaints</span>
            </Link>
            <button
              type="button"
              onClick={loadOverview}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <FontAwesomeIcon icon={faRotateRight} />
              <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          </>
        }
      />

      {stats && (
        <StatCardsGrid
          items={[
            { label: 'Total Assigned', value: stats.totalAssigned },
            { label: 'Open', value: stats.open },
            {
              label: 'Within Deadline',
              value: stats.withinDeadline,
              hint:
                stats.withoutDeadline > 0
                  ? `${stats.withoutDeadline} open without timer`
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
      )}

      {!loading && responseWindowSeconds !== null && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
          <div className="inline-flex min-w-0 flex-1 items-start gap-2">
            <FontAwesomeIcon icon={faClock} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">
              <span className="font-semibold text-slate-800">
                Response Window:
              </span>{' '}
              {formatDurationSeconds(responseWindowSeconds)} per assigned
              complaint. Overdue marks elapsed response deadlines; formal
              escalation occurs when escalation notices are dispatched.
            </span>
          </div>
          <Link
            to="/worker/complaints"
            className="shrink-0 font-medium text-slate-900 hover:underline"
          >
            View All Complaints
          </Link>
        </section>
      )}

      {!loading && responseWindowSeconds === null && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <span className="inline-flex min-w-0 flex-1 items-start gap-2">
            <FontAwesomeIcon
              icon={faTriangleExclamation}
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 break-words">
              Response duration window has not been configured by an
              administrator yet.
            </span>
          </span>
        </div>
      )}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-900">
              <FontAwesomeIcon icon={faDoorOpen} className="text-slate-500" />
              <span>Assigned Rooms ({assignedRooms.length})</span>
            </h2>
            <p className="text-xs text-slate-500">
              Campus rooms currently mapped to your maintenance account.
            </p>
          </div>
        </div>

        {loading ? (
          <p className="py-4 text-center text-xs text-slate-500">
            Loading assigned rooms...
          </p>
        ) : assignedRooms.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-sm text-slate-500">
            No rooms are currently assigned to you.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {assignedRooms.map((room) => (
              <div
                key={room.id}
                className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs"
              >
                <p className="break-words font-medium text-slate-900">
                  {formatRoomLabel(room)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {room.workerCount} assigned worker
                  {room.workerCount === 1 ? '' : 's'}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              Urgent Assigned Complaints
            </h2>
            <p className="text-xs text-slate-500">
              Open complaints prioritized by overdue status and nearest deadline.
            </p>
          </div>
          <Link
            to="/worker/complaints"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline"
          >
            <FontAwesomeIcon icon={faWrench} />
            <span>View Assigned Complaints</span>
          </Link>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">
            Loading overview data...
          </p>
        ) : urgentComplaints.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
            No open complaints currently assigned to you.
          </p>
        ) : (
          <div className="space-y-3">
            {urgentComplaints.map(renderComplaintCard)}
          </div>
        )}
      </section>

      {!loading && recentAssignedComplaints.length > 0 && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900">
                Recently Assigned Complaints
              </h2>
              <p className="text-xs text-slate-500">
                Newly assigned open complaints not already listed in urgent
                items above.
              </p>
            </div>
            <Link
              to="/worker/complaints"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline"
            >
              <FontAwesomeIcon icon={faWrench} />
              <span>View Assigned Complaints</span>
            </Link>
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
