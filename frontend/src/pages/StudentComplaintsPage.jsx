import { faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { studentApi } from '../api/endpoints.js';
import {
  IssueActionButtons,
  IssueDeleteConfirmModal,
} from '../components/ComplaintActions.jsx';
import IssueCard from '../components/IssueCard.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import PaginationBar from '../components/PaginationBar.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { ISSUE_STATUSES } from '../utils/constants.js';
import { useIssueActions } from '../utils/useIssueActions.js';

const PAGE_LIMIT = 20;

export default function StudentComplaintsPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [issues, setIssues] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [loadingIssues, setLoadingIssues] = useState(true);

  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const listRef = useRef(null);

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
      toast.apiError(err, 'Failed to load your complaints');
    } finally {
      setLoadingIssues(false);
    }
  }, [statusFilter, page, toast]);

  useEffect(() => {
    if (loadingIssues) return undefined;
    const ctx = gsap.context(() => {
      animateEntrance(listRef.current, '.gsap-card', { y: 14, stagger: 0.045 });
    }, listRef);
    return () => ctx.revert();
  }, [loadingIssues, issues.length, page, statusFilter]);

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
          toast.apiError(err, 'Failed to load your complaints');
        }
      })
      .finally(() => {
        if (active) setLoadingIssues(false);
      });

    return () => {
      active = false;
    };
  }, [statusFilter, page, toast]);

  const issueActions = useIssueActions({
    role: 'STUDENT',
    onDelete: async (deletedIssueId) => {
      const shouldStepBack = page > 1 && issues.length <= 1;
      setIssues((prev) => prev.filter((item) => item.id !== deletedIssueId));
      setDetailIssue((prev) => (prev?.id === deletedIssueId ? null : prev));
      if (shouldStepBack) {
        setLoadingIssues(true);
        setPage((prev) => Math.max(1, prev - 1));
        return;
      }
      await fetchMyIssues();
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
        subtitle="Track your complaint receipts, worker progress, and live updates."
        actions={
          <>
            <select
              aria-label="Filter complaints by status"
              value={statusFilter}
              onChange={(e) => handleStatusFilterChange(e.target.value)}
              className="dcp-input-on-sand !w-auto !rounded-full !py-2 !text-xs font-bold"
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
              className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold disabled:opacity-60"
            >
              <FontAwesomeIcon icon={faRotateRight} />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      <section className="dcp-card-slate rounded-[32px] p-4 sm:p-6">
        <div ref={listRef} className="space-y-3">
          {loadingIssues ? (
            <p className="py-8 text-center text-sm text-[#E9D9CA]/65">
              Loading your complaints...
            </p>
          ) : issues.length === 0 ? (
            <p className="dcp-surface-recessed rounded-2xl py-8 text-center text-sm text-[#E9D9CA]/65">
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
                detailLabel="View Receipt"
                onOpenDetail={openIssueDetail}
                footerActions={
                  <IssueActionButtons
                    issue={issue}
                    role={user?.role}
                    controller={issueActions}
                  />
                }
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

      <IssueDeleteConfirmModal controller={issueActions} />
    </div>
  );
}
