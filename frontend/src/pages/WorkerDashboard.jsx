import { faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { workerApi } from '../api/endpoints.js';
import {
  IssueActionButtons,
  IssueActionForm,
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

export default function WorkerDashboard() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [issues, setIssues] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const listRef = useRef(null);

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
      toast.apiError(err, 'Failed to load assigned complaints');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, page, toast]);

  useEffect(() => {
    if (loading) return undefined;
    const ctx = gsap.context(() => {
      animateEntrance(listRef.current, '.gsap-card', { y: 14, stagger: 0.05 });
    }, listRef);
    return () => ctx.revert();
  }, [loading, issues.length, page, statusFilter]);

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
          toast.apiError(err, 'Failed to load assigned complaints');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [statusFilter, page, toast]);

  const issueActions = useIssueActions({
    role: 'WORKER',
    onSuccess: fetchAssignedIssues,
    onDelete: async (deletedIssueId) => {
      const shouldStepBack = page > 1 && issues.length <= 1;
      setIssues((prev) => prev.filter((item) => item.id !== deletedIssueId));
      setDetailIssue((prev) => (prev?.id === deletedIssueId ? null : prev));
      if (shouldStepBack) {
        setLoading(true);
        setPage((prev) => Math.max(1, prev - 1));
        return;
      }
      await fetchAssignedIssues();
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
              className="dcp-input-on-sand !w-auto !rounded-full !py-2 !text-xs font-bold"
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
          {loading ? (
            <p className="py-8 text-center text-sm text-[#E9D9CA]/65">
              Loading assigned complaints...
            </p>
          ) : issues.length === 0 ? (
            <p className="dcp-surface-recessed rounded-2xl py-8 text-center text-sm text-[#E9D9CA]/65">
              No complaints currently assigned to you.
            </p>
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
        </div>

        <PaginationBar
          pagination={pagination}
          loading={loading}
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
