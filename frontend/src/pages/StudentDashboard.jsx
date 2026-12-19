import {
  faClipboardList,
  faFileCirclePlus,
  faRotateRight,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { studentApi } from '../api/endpoints.js';
import {
  IssueActionButtons,
  IssueDeleteConfirmModal,
} from '../components/ComplaintActions.jsx';
import IssueCard from '../components/IssueCard.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCardsGrid from '../components/StatCardsGrid.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { useIssueActions } from '../utils/useIssueActions.js';

export default function StudentDashboard() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [stats, setStats] = useState(null);
  const [recentComplaints, setRecentComplaints] = useState([]);
  const [loading, setLoading] = useState(true);

  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const dashData = await studentApi.getDashboard();
      setStats(dashData.stats || null);
      setRecentComplaints(dashData.recentComplaints || []);
    } catch (err) {
      toast.apiError(err, 'Failed to load student overview');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let active = true;
    studentApi
      .getDashboard()
      .then((dashData) => {
        if (!active) return;
        setStats(dashData.stats || null);
        setRecentComplaints(dashData.recentComplaints || []);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load student overview');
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
    role: 'STUDENT',
    onDelete: async (deletedIssueId) => {
      setRecentComplaints((prev) =>
        prev.filter((item) => item.id !== deletedIssueId)
      );
      setDetailIssue((prev) => (prev?.id === deletedIssueId ? null : prev));
      await loadOverview();
    },
  });

  const openIssueDetail = async (issueId) => {
    setDetailLoading(true);
    setDetailIssue(null);
    try {
      const detail = await studentApi.getIssueById(issueId);
      setDetailIssue(detail);
    } catch (err) {
      toast.apiError(err, 'Failed to load complaint details');
    } finally {
      setDetailLoading(false);
    }
  };

  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  const profileBits = [
    fullName || null,
    user?.email,
    user?.rollNo ? `Roll #${user.rollNo}` : null,
    user?.department,
    user?.course,
  ].filter(Boolean);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Student Overview"
        subtitle={
          profileBits.length > 0
            ? profileBits.join(' • ')
            : 'Summary of your submitted complaints and live status.'
        }
        badge={
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            Student Account
          </span>
        }
        actions={
          <>
            <Link
              to="/student/report-issue"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <FontAwesomeIcon icon={faFileCirclePlus} />
              <span>Report an Issue</span>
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
            { label: 'Total Submitted', value: stats.totalSubmitted },
            { label: 'Under Review', value: stats.underReview },
            { label: 'Assigned to Worker', value: stats.assignedToWorker },
            { label: 'Routed to Admin', value: stats.routedToAdmin },
            { label: 'Resolved', value: stats.resolved },
            { label: 'Rejected', value: stats.rejected },
          ]}
        />
      )}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">
              Recent Complaints
              {stats ? ` (${stats.totalSubmitted})` : ''}
            </h2>
            <p className="text-xs text-slate-500">
              Latest complaints with room, assigned staff, status, and progress
              updates.
            </p>
          </div>
          <Link
            to="/student/my-complaints"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline"
          >
            <FontAwesomeIcon icon={faClipboardList} />
            <span>View My Complaints</span>
          </Link>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">
            Loading overview data...
          </p>
        ) : recentComplaints.length === 0 ? (
          <div className="space-y-2 rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
            <p>No complaints submitted yet.</p>
            <Link
              to="/student/report-issue"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-900 underline"
            >
              <FontAwesomeIcon icon={faFileCirclePlus} />
              <span>Report your first issue</span>
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            {recentComplaints.map((issue) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                viewerRole={user?.role}
                showDescription
                showProgress
                showId
                detailLabel="View Details"
                onOpenDetail={openIssueDetail}
                footerActions={
                  <IssueActionButtons
                    issue={issue}
                    role={user?.role}
                    controller={issueActions}
                  />
                }
              />
            ))}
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
