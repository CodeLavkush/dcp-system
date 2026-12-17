import { faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { studentApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import IssueCard from '../components/IssueCard.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import PaginationBar from '../components/PaginationBar.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { ISSUE_STATUSES } from '../utils/constants.js';
import { getApiErrorMessage } from '../utils/formatters.js';

const PAGE_LIMIT = 20;

export default function StudentComplaintsPage() {
  const { user } = useAuth();

  const [issues, setIssues] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [loadingIssues, setLoadingIssues] = useState(true);

  const [banner, setBanner] = useState({ type: 'error', message: '' });
  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const fetchMyIssues = useCallback(async () => {
    setLoadingIssues(true);
    try {
      const data = await studentApi.listMyIssues({
        ...(statusFilter ? { status: statusFilter } : {}),
        page,
        limit: PAGE_LIMIT,
      });
      setIssues(data.items || []);
      setPagination(data.pagination || null);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load your complaints'),
      });
    } finally {
      setLoadingIssues(false);
    }
  }, [statusFilter, page]);

  useEffect(() => {
    let active = true;
    studentApi
      .listMyIssues({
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
            message: getApiErrorMessage(err, 'Failed to load your complaints'),
          });
        }
      })
      .finally(() => {
        if (active) setLoadingIssues(false);
      });

    return () => {
      active = false;
    };
  }, [statusFilter, page]);

  const openIssueDetail = async (issueId) => {
    setDetailLoading(true);
    setDetailIssue(null);
    try {
      const detail = await studentApi.getIssueById(issueId);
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
    setLoadingIssues(true);
    setPage(1);
    setStatusFilter(nextStatus);
  };

  const handlePageChange = (nextPage) => {
    setLoadingIssues(true);
    setPage(nextPage);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Complaints"
        subtitle="Track your complaint status and updates."
        actions={
          <>
            <select
              aria-label="Filter complaints by status"
              value={statusFilter}
              onChange={(e) => handleStatusFilterChange(e.target.value)}
              className="max-w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
            >
              <option value="">All Statuses</option>
              {ISSUE_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={fetchMyIssues}
              disabled={loadingIssues}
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

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="space-y-3">
          {loadingIssues ? (
            <p className="py-6 text-center text-sm text-slate-500">
              Loading your complaints...
            </p>
          ) : issues.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
              No complaints found.
            </p>
          ) : (
            issues.map((issue) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                viewerRole={user?.role}
                showDescription
                showId
                detailLabel="View Details & History"
                onOpenDetail={openIssueDetail}
              />
            ))
          )}
        </div>

        <PaginationBar
          pagination={pagination}
          loading={loadingIssues}
          onPageChange={handlePageChange}
        />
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
    </div>
  );
}
