import {
  faClipboardList,
  faRotateRight,
  faSliders,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi } from '../api/endpoints.js';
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

  return (
    <div className="space-y-5">
      <PageHeader
        title="Admin Overview"
        subtitle="Institutional KPI metrics and currently escalated open complaints."
        actions={
          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <FontAwesomeIcon icon={faRotateRight} />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        }
      />

      {!loading && !escalationConfig && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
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
            className="inline-flex items-center gap-1.5 font-semibold underline"
          >
            <FontAwesomeIcon icon={faSliders} />
            <span>Configure Escalation</span>
          </Link>
        </div>
      )}

      {stats && (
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
      )}

      {escalationConfig && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
          <div className="min-w-0 flex-1 break-words">
            <span className="font-semibold text-slate-800">
              Active Escalation Policy:
            </span>{' '}
            Stage 1 ({escalationConfig.middleLevel}) → Stage 2 (
            {escalationConfig.topLevel}) • Interval:{' '}
            {formatDurationSeconds(escalationConfig.issueDuration)}
          </div>
          <Link
            to="/admin/escalation"
            className="font-medium text-slate-900 hover:underline"
          >
            Manage Settings
          </Link>
        </section>
      )}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">
            Escalated Open Complaints
          </h2>
          <Link
            to="/admin/complaints"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline"
          >
            <FontAwesomeIcon icon={faClipboardList} />
            <span>View All Complaints</span>
          </Link>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">
            Loading overview data...
          </p>
        ) : escalatedIssues.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
            No escalated open complaints right now.
          </p>
        ) : (
          <div className="space-y-3">
            {escalatedIssues.map(renderIssueCard)}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              Recent Open Complaints
            </h2>
            <p className="text-xs text-slate-500">
              Newly submitted and Admin-routed open complaints not yet
              escalated.
            </p>
          </div>
          <Link
            to="/admin/complaints"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline"
          >
            <FontAwesomeIcon icon={faClipboardList} />
            <span>View All Complaints</span>
          </Link>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">
            Loading overview data...
          </p>
        ) : recentOpenIssues.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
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
