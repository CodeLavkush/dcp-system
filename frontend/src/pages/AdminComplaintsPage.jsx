import { faFilter, faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api/endpoints.js';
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
import { ISSUE_STATUSES } from '../utils/constants.js';
import { useIssueActions } from '../utils/useIssueActions.js';

const PAGE_LIMIT = 20;

export default function AdminComplaintsPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [issues, setIssues] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [loadingIssues, setLoadingIssues] = useState(true);
  const [issueStatus, setIssueStatus] = useState('');
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [escalatedOnly, setEscalatedOnly] = useState(false);

  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadIssues = useCallback(async () => {
    setLoadingIssues(true);
    try {
      const issuesData = await adminApi.listIssues({
        ...(issueStatus ? { status: issueStatus } : {}),
        ...(unassignedOnly ? { unassignedOnly: true } : {}),
        ...(escalatedOnly ? { escalatedOnly: true } : {}),
        page,
        limit: PAGE_LIMIT,
      });
      setIssues(issuesData.items || []);
      setPagination(issuesData.pagination || null);
    } catch (err) {
      toast.apiError(err, 'Failed to load complaints');
    } finally {
      setLoadingIssues(false);
    }
  }, [issueStatus, unassignedOnly, escalatedOnly, page, toast]);

  useEffect(() => {
    let active = true;
    adminApi
      .listIssues({
        ...(issueStatus ? { status: issueStatus } : {}),
        ...(unassignedOnly ? { unassignedOnly: true } : {}),
        ...(escalatedOnly ? { escalatedOnly: true } : {}),
        page,
        limit: PAGE_LIMIT,
      })
      .then((issuesData) => {
        if (!active) return;
        setIssues(issuesData.items || []);
        setPagination(issuesData.pagination || null);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load complaints');
        }
      })
      .finally(() => {
        if (active) setLoadingIssues(false);
      });

    return () => {
      active = false;
    };
  }, [issueStatus, unassignedOnly, escalatedOnly, page, toast]);

  const issueActions = useIssueActions({
    role: 'ADMIN',
    onSuccess: loadIssues,
    onDelete: async (deletedIssueId) => {
      const shouldStepBack = page > 1 && issues.length <= 1;
      setIssues((prev) => prev.filter((item) => item.id !== deletedIssueId));
      setDetailIssue((prev) => (prev?.id === deletedIssueId ? null : prev));
      if (shouldStepBack) {
        setLoadingIssues(true);
        setPage((prev) => Math.max(1, prev - 1));
        return;
      }
      await loadIssues();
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

  const handleFilterChange = (setter) => (value) => {
    setLoadingIssues(true);
    setPage(1);
    setter(value);
  };

  const handlePageChange = (nextPage) => {
    setLoadingIssues(true);
    setPage(nextPage);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="All Institutional Complaints"
        subtitle="Filter complaints by escalation, admin queue routing, or status."
        actions={
          <button
            type="button"
            onClick={loadIssues}
            disabled={loadingIssues}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <FontAwesomeIcon icon={faRotateRight} />
            <span>Refresh</span>
          </button>
        }
      />

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-900">
            <FontAwesomeIcon icon={faFilter} className="text-slate-500" />
            <span>Filters &amp; Records</span>
          </h2>

          <div className="flex max-w-full flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={unassignedOnly}
                onChange={(e) =>
                  handleFilterChange(setUnassignedOnly)(e.target.checked)
                }
              />
              Routed to Admin
            </label>

            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={escalatedOnly}
                onChange={(e) =>
                  handleFilterChange(setEscalatedOnly)(e.target.checked)
                }
              />
              Escalated Only
            </label>

            <select
              aria-label="Filter complaints by status"
              value={issueStatus}
              onChange={(e) =>
                handleFilterChange(setIssueStatus)(e.target.value)
              }
              className="max-w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value="">All Statuses</option>
              {ISSUE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {loadingIssues ? (
            <p className="py-6 text-center text-sm text-slate-500">
              Loading complaints...
            </p>
          ) : issues.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
              No matching complaints.
            </p>
          ) : (
            issues.map((issue) => (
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
