import { useCallback, useEffect, useState } from 'react';
import { workerApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import Navbar from '../components/Navbar.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import {
  ISSUE_STATUSES,
  WORKER_PROGRESS_STATES,
} from '../utils/constants.js';
import {
  formatRoomLabel,
  getApiErrorMessage,
} from '../utils/formatters.js';

export default function WorkerDashboard() {
  const [issues, setIssues] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyIssueId, setBusyIssueId] = useState('');

  const [rejectingId, setRejectingId] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  const [progressId, setProgressId] = useState('');
  const [progressState, setProgressState] = useState('IN_PROGRESS');
  const [progressNote, setProgressNote] = useState('');

  const [banner, setBanner] = useState({ type: 'error', message: '' });
  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const fetchAssignedIssues = useCallback(async () => {
    setLoading(true);
    try {
      const data = await workerApi.listIssues({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: 50,
      });
      setIssues(data.items || []);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load assigned complaints'),
      });
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    let active = true;
    workerApi
      .listIssues({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: 50,
      })
      .then((data) => {
        if (active) setIssues(data.items || []);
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
  }, [statusFilter]);

  const runAction = async (issueId, actionFn, successMessage) => {
    setBusyIssueId(issueId);
    setBanner({ type: 'error', message: '' });
    try {
      await actionFn();
      setBanner({ type: 'success', message: successMessage });
      await fetchAssignedIssues();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Action failed'),
      });
    } finally {
      setBusyIssueId('');
    }
  };

  const handleRejectSubmit = async (e, issueId) => {
    e.preventDefault();
    await runAction(
      issueId,
      () => workerApi.rejectIssue(issueId, { reason: rejectReason.trim() }),
      'Complaint rejected and routed to Admin.'
    );
    setRejectingId('');
    setRejectReason('');
  };

  const handleProgressSubmit = async (e, issueId) => {
    e.preventDefault();
    await runAction(
      issueId,
      () =>
        workerApi.updateIssueStatus(issueId, {
          status: progressState,
          ...(progressNote.trim() ? { note: progressNote.trim() } : {}),
        }),
      'Complaint progress updated.'
    );
    setProgressId('');
    setProgressNote('');
  };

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

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
        <AlertBanner
          type={banner.type}
          message={banner.message}
          onDismiss={() => setBanner({ type: 'error', message: '' })}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              Worker Assigned Complaints
            </h1>
            <p className="text-xs text-slate-500">
              Accept, update progress, reject with a reason, or resolve issues.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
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
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Refresh
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading assigned complaints...
            </div>
          ) : issues.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              No complaints currently assigned to you.
            </div>
          ) : (
            issues.map((issue) => {
              const isBusy = busyIssueId === issue.id;
              return (
                <article
                  key={issue.id}
                  className="rounded-xl border border-slate-200 bg-white p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        {issue.title}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {formatRoomLabel(issue.room)}
                        {issue.student
                          ? ` • Student: ${issue.student.firstName} ${issue.student.lastName}`
                          : ''}
                      </p>
                    </div>

                    <StatusBadge
                      status={issue.status}
                      workflowState={issue.workflowState}
                      escalation={issue.escalation}
                    />
                  </div>

                  {issue.description && (
                    <p className="mt-3 text-sm text-slate-700">
                      {issue.description}
                    </p>
                  )}

                  {issue.image?.url && (
                    <div className="mt-3">
                      <img
                        src={issue.image.url}
                        alt="Issue attachment"
                        className="h-28 rounded-lg border border-slate-200 object-cover"
                      />
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() => openDetail(issue.id)}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Details &amp; History
                    </button>

                    {issue.status === 'REVIEW' && (
                      <>
                        {issue.workflowState !== 'ACCEPTED' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              runAction(
                                issue.id,
                                () => workerApi.acceptIssue(issue.id),
                                'Complaint accepted.'
                              )
                            }
                            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                          >
                            Accept
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setProgressId(
                              progressId === issue.id ? '' : issue.id
                            );
                            setRejectingId('');
                          }}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Update Progress
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            runAction(
                              issue.id,
                              () => workerApi.resolveIssue(issue.id),
                              'Complaint marked as resolved.'
                            )
                          }
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          Resolve
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRejectingId(
                              rejectingId === issue.id ? '' : issue.id
                            );
                            setProgressId('');
                          }}
                          className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                        >
                          Reject
                        </button>
                      </>
                    )}
                  </div>

                  {progressId === issue.id && (
                    <form
                      onSubmit={(e) => handleProgressSubmit(e, issue.id)}
                      className="mt-3 flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3"
                    >
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          State
                        </label>
                        <select
                          value={progressState}
                          onChange={(e) => setProgressState(e.target.value)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {WORKER_PROGRESS_STATES.map((state) => (
                            <option key={state} value={state}>
                              {state.replaceAll('_', ' ')}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="min-w-[200px] flex-1">
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          Note (optional)
                        </label>
                        <input
                          type="text"
                          value={progressNote}
                          onChange={(e) => setProgressNote(e.target.value)}
                          placeholder="Work update note..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={isBusy}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        Save
                      </button>
                    </form>
                  )}

                  {rejectingId === issue.id && (
                    <form
                      onSubmit={(e) => handleRejectSubmit(e, issue.id)}
                      className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3"
                    >
                      <div className="min-w-[220px] flex-1">
                        <label className="mb-1 block text-xs font-medium text-rose-800">
                          Rejection Reason *
                        </label>
                        <input
                          type="text"
                          required
                          minLength={3}
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="e.g. Requires an electrician"
                          className="w-full rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={isBusy}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                      >
                        Confirm Reject
                      </button>
                    </form>
                  )}
                </article>
              );
            })
          )}
        </div>
      </main>

      <IssueDetailModal
        issue={detailIssue}
        loading={detailLoading}
        onClose={() => {
          setDetailIssue(null);
          setDetailLoading(false);
        }}
      />
    </div>
  );
}
