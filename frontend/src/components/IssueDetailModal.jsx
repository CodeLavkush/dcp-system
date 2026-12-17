import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDateTime, formatRoomLabel } from '../utils/formatters.js';
import { lockBodyScroll } from '../utils/scrollLock.js';
import IssueTimer from './IssueTimer.jsx';
import StatusBadge from './StatusBadge.jsx';

function isSafeImageUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  return url.startsWith('/') || /^https?:\/\//i.test(url);
}

export default function IssueDetailModal({
  issue,
  loading,
  viewerRole,
  onClose,
}) {
  const [failedImageUrl, setFailedImageUrl] = useState('');

  const isOpen = Boolean(issue || loading);

  useEffect(() => {
    if (!isOpen) return undefined;
    const unlock = lockBodyScroll();
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      unlock();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isAdmin = viewerRole === 'ADMIN';
  const isWorker = viewerRole === 'WORKER';
  const isStudent = viewerRole === 'STUDENT';

  const visibleHistory = Array.isArray(issue?.history)
    ? issue.history.filter((event) => {
        if (
          !isAdmin &&
          (event.type === 'ESCALATED_MIDDLE' || event.type === 'ESCALATED_TOP')
        ) {
          return false;
        }
        if (isStudent && event.type === 'WORKER_REJECTED') {
          return false;
        }
        return true;
      })
    : [];

  const imageUrl =
    issue?.image?.url && isSafeImageUrl(issue.image.url)
      ? issue.image.url
      : null;
  const imageFailed = Boolean(imageUrl && failedImageUrl === imageUrl);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Complaint Details"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-2xl min-w-0 flex-col overflow-hidden rounded-xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5 sm:py-4">
          <h3 className="text-base font-semibold text-slate-900">
            Complaint Details
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <FontAwesomeIcon icon={faXmark} />
            <span>Close</span>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {loading ? (
            <div className="p-6 text-sm text-slate-500">
              Loading complaint details...
            </div>
          ) : (
            <div className="space-y-4 p-4 text-sm sm:space-y-5 sm:p-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="min-w-0 flex-1 break-words text-lg font-semibold text-slate-900">
                    {issue.title}
                  </h4>
                  <StatusBadge
                    status={issue.status}
                    workflowState={issue.workflowState}
                    escalation={issue.escalation}
                    viewerRole={viewerRole}
                  />
                </div>
                <p className="break-all text-xs text-slate-400">ID: {issue.id}</p>
                {issue.description && (
                  <p className="break-words rounded-lg bg-slate-50 p-3 text-slate-700">
                    {issue.description}
                  </p>
                )}
                <IssueTimer
                  timer={issue.timer}
                  status={issue.status}
                  routedTo={issue.routedTo}
                  escalation={issue.escalation}
                  viewerRole={viewerRole}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Room</p>
                  <p className="break-words text-slate-800">
                    {formatRoomLabel(issue.room)}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">
                    Current Routing
                  </p>
                  <p className="break-words text-slate-800">
                    {issue.worker
                      ? `${issue.worker.firstName} ${issue.worker.lastName} (${issue.worker.role || 'Worker'})`
                      : 'Routed to Admin'}
                  </p>
                </div>
                {!isStudent && issue.student && (
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-500">
                      Reported By
                    </p>
                    <p className="break-words text-slate-800">
                      {issue.student.firstName} {issue.student.lastName}
                      {isAdmin && issue.student.email
                        ? ` (${issue.student.email})`
                        : ''}
                    </p>
                  </div>
                )}
                {isAdmin && (
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-500">
                      Escalation Status
                    </p>
                    <p className="text-slate-800">
                      Middle: {issue.escalation?.middleSent ? 'Sent' : 'Not sent'}{' '}
                      | Top: {issue.escalation?.topSent ? 'Sent' : 'Not sent'}
                    </p>
                  </div>
                )}
              </div>

              {(isAdmin || isWorker) && issue.rejectionReason && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="text-xs font-semibold text-amber-800">
                    Worker Rejection Reason
                  </p>
                  <p className="break-words text-amber-900">
                    {issue.rejectionReason}
                  </p>
                </div>
              )}

              {issue.adminRejectionReason && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
                  <p className="text-xs font-semibold text-rose-800">
                    Admin Closure Reason
                  </p>
                  <p className="break-words text-rose-900">
                    {issue.adminRejectionReason}
                  </p>
                </div>
              )}

              {issue.progressNote && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-700">
                    Latest Progress Note
                  </p>
                  <p className="break-words text-slate-800">
                    {issue.progressNote}
                  </p>
                </div>
              )}

              {issue.resolutionNote && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  <p className="text-xs font-semibold text-emerald-800">
                    Resolution Note
                  </p>
                  <p className="break-words text-emerald-900">
                    {issue.resolutionNote}
                  </p>
                </div>
              )}

              {imageUrl && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-slate-500">
                    Attached Image
                  </p>
                  {imageFailed ? (
                    <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
                      Image could not be loaded.
                    </p>
                  ) : (
                    <img
                      src={imageUrl}
                      alt="Complaint attachment"
                      onError={() => setFailedImageUrl(imageUrl)}
                      className="max-h-64 max-w-full rounded-lg border border-slate-200 object-contain"
                    />
                  )}
                </div>
              )}

              <div>
                <h5 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Complaint History
                </h5>
                {visibleHistory.length > 0 ? (
                  <ol className="space-y-2 border-l-2 border-slate-200 pl-4">
                    {visibleHistory.map((event) => (
                      <li key={event.id} className="relative min-w-0">
                        <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-slate-400" />
                        <p className="break-words font-medium text-slate-800">
                          {event.message || event.type}
                        </p>
                        <p className="text-xs text-slate-500">
                          {event.actorRole} • {formatDateTime(event.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-slate-500">
                    No history events yet.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
