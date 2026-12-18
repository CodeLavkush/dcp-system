import { faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { workerApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import {
  IssueActionButtons,
  IssueActionForm,
} from '../components/ComplaintActions.jsx';
import IssueCard from '../components/IssueCard.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import PaginationBar from '../components/PaginationBar.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { ISSUE_STATUSES } from '../utils/constants.js';
import { getApiErrorMessage } from '../utils/formatters.js';
import { useIssueActions } from '../utils/useIssueActions.js';

const PAGE_LIMIT = 20;

export default function WorkerDashboard() {
  const { user } = useAuth();

  const [issues, setIssues] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const [banner, setBanner] = useState({ type: 'error', message: '' });
  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const fetchAssignedIssues = useCallback(async () => {
    setLoading(true);
    try {
      const data = await workerApi.listIssues({
        ...(statusFilter ? { status: statusFilter } : {}),
        page,
        limit: PAGE_LIMIT,
      });
      setIssues(data.items || []);
      setPagination(data.pagination || null);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load assigned complaints'),
      });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, page]);

  useEffect(() => {
    let active = true;
    workerApi
      .listIssues({
        ...(statusFilter ? { status: statusFilter } : {}),
        page,
        limit: PAGE_LIMIT,
      })
      .then((data) => {
        if (!active) return;
        setIssues(data.items || []);
        setPagination(data.pagination || null);
      })
      .catch((err) => {
        if (active) {
          setBanner({
            type: 'error',
            message: getApiErrorMessage(
              err,
              'Failed to load assigned complaints'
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
  }, [statusFilter, page]);

  const clearBanner = useCallback(
    () => setBanner({ type: 'error', message: '' }),
    []
  );
  const handleActionSuccess = useCallback(
    async (message) => {
      setBanner({ type: 'success', message });
      await fetchAssignedIssues();
    },
    [fetchAssignedIssues]
  );
  const handleActionError = useCallback(
    (message) => setBanner({ type: 'error', message }),
    []
  );

  const issueActions = useIssueActions({
    role: 'WORKER',
    onSuccess: handleActionSuccess,
    onError: handleActionError,
    onClearBanner: clearBanner,
  });

  const openDetail = async (issueId) => {
    setDetailLoading(true);
    setDetailIssue(null);
    try {
      const detail = await workerApi.getIssueById(issueId);
      setDetailIssue(detail);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load complaint details'),
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleStatusFilterChange = (nextStatus) => {
    setLoading(true);
    setPage(1);
    setStatusFilter(nextStatus);
  };

  const handlePageChange = (nextPage) => {
    setLoading(true);
    setPage(nextPage);
  };

  const workerSummary = user
    ? `${[user.firstName, user.lastName].filter(Boolean).join(' ')}${user.email ? ` • ${user.email}` : ''}${user.workerRole ? ` • ${user.workerRole}` : ''}`
    : 'Track your assigned complaints and live escalation timers.';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Worker Assigned Complaints"
        subtitle={workerSummary}
        actions={
          <>
            <select
              aria-label="Filter assigned complaints by status"
              value={statusFilter}
              onChange={(e) => handleStatusFilterChange(e.target.value)}
              className="max-w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
            >
              <option value="">All Statuses</option>
              {ISSUE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={fetchAssignedIssues}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <FontAwesomeIcon icon={faRotateRight} />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      <AlertBanner
        type={banner.type}
        message={banner.message}
        onDismiss={() => setBanner({ type: 'error', message: '' })}
      />

      <section className="space-y-3">
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500 sm:p-8">
            Loading assigned complaints...
          </div>
        ) : issues.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500 sm:p-8">
            No complaints currently assigned to you.
          </div>
        ) : (
          issues.map((issue) => (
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
          ))
        )}
      </section>

      <PaginationBar
        pagination={pagination}
        loading={loading}
        onPageChange={handlePageChange}
      />

      <IssueDetailModal
        issue={detailIssue}
        loading={detailLoading}
        viewerRole={user?.role}
        onClose={() => {
          setDetailIssue(null);
          setDetailLoading(false);
        }}
      />
    </div>
  );
}
