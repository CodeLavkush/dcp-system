import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronLeft,
  Clock,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { animatePopIn } from '../utils/animations.js';
import { formatDateTime, formatRoomLabel } from '../utils/formatters.js';
import { lockBodyScroll } from '../utils/scrollLock.js';
import AvatarCircle from './AvatarCircle.jsx';
import DottedProgressBar from './DottedProgressBar.jsx';
import IssueTimer from './IssueTimer.jsx';
import StatusBadge from './StatusBadge.jsx';

function isSafeImageUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  return url.startsWith('/') || /^https?:\/\//i.test(url);
}

function computeLifecycleProgress(issue) {
  if (!issue) return { percent: 15, label: 'New' };
  if (issue.status === 'RESOLVED') return { percent: 100, label: 'Resolved' };
  if (issue.status === 'REJECTED') return { percent: 100, label: 'Closed' };
  switch (issue.workflowState) {
    case 'IN_PROGRESS':
      return { percent: 72, label: 'In Progress' };
    case 'ACCEPTED':
      return { percent: 52, label: 'Accepted' };
    case 'ON_HOLD':
      return { percent: 44, label: 'On Hold' };
    case 'ROUTED_TO_ADMIN':
      return { percent: 38, label: 'Admin Queue' };
    default:
      return { percent: 26, label: 'In Review' };
  }
}

function computeEscalationProgress(issue) {
  if (!issue) return { percent: 14, label: 'Normal' };
  if (issue.escalation?.topSent) return { percent: 100, label: 'Top Level' };
  if (issue.escalation?.middleSent) return { percent: 62, label: 'Middle Level' };
  if (issue.status === 'RESOLVED') return { percent: 12, label: 'Stopped' };
  return { percent: 22, label: 'Monitoring' };
}

export default function IssueDetailModal({
  issue,
  loading,
  viewerRole,
  onClose,
}) {
  const [failedImageUrl, setFailedImageUrl] = useState('');
  const cardRef = useRef(null);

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

  useEffect(() => {
    if (isOpen) {
      animatePopIn(cardRef.current);
    }
  }, [isOpen, issue?.id]);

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

  const lifecycle = computeLifecycleProgress(issue);
  const escalation = computeEscalationProgress(issue);

  const workerName = issue?.worker
    ? `${issue.worker.firstName} ${issue.worker.lastName}`
    : 'Admin Queue';
  const studentName = issue?.student
    ? `${issue.student.firstName} ${issue.student.lastName}`
    : 'Student';

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E2839]/74 p-2.5 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Complaint Details"
      onClick={onClose}
    >
      <div
        ref={cardRef}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-2xl min-w-0 flex-col overflow-hidden rounded-[32px] bg-gradient-to-b from-[#54698C] via-[#4D6080] to-[#3D4E69] text-[#F6EDE4] shadow-[0_32px_70px_-14px_rgba(16,24,37,0.78)] ring-1 ring-[#E9D9CA]/22"
      >
        {/* Top bar echoing the reference right screen */}
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="dcp-btn-icon inline-flex h-10 w-10 items-center justify-center rounded-2xl sm:h-11 sm:w-11"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0 text-center">
            <h3 className="truncate text-base font-extrabold tracking-tight sm:text-lg">
              Complaint Receipt
            </h3>
            {issue && (
              <p className="text-[11px] font-medium text-[#E9D9CA]/65">
                #{issue.id.slice(0, 8).toUpperCase()}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="dcp-btn-icon inline-flex h-10 w-10 items-center justify-center rounded-2xl sm:h-11 sm:w-11"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 pb-5 sm:px-6 sm:pb-6">
          {loading ? (
            <div className="dcp-card-sand rounded-[28px] p-10 text-center text-sm font-semibold text-[#1F2A3C]">
              Loading complaint details...
            </div>
          ) : (
            <>
              {/* Notched Receipt Ticket Card */}
              <div
                className="dcp-card-sand relative overflow-hidden rounded-[28px] p-5 sm:p-6"
                style={{ '--notch-bg': '#4B5E7E' }}
              >
                <div className="mb-3 flex justify-center">
                  <span className="rounded-full bg-[#4D6080] px-5 py-1.5 text-xs font-bold tracking-wide text-[#E9D9CA] shadow-inner">
                    Receipt #{issue.id.slice(0, 6).toUpperCase()}
                  </span>
                </div>

                <div className="dcp-ticket-divider my-4">
                  <span className="dcp-ticket-notch-left" />
                  <span className="dcp-ticket-notch-right" />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold tracking-wider text-[#4D6080] uppercase">
                      Title
                    </p>
                    <h4 className="mt-0.5 break-words text-lg font-extrabold leading-snug text-[#1F2A3C]">
                      {issue.title}
                    </h4>
                  </div>
                  <div className="min-w-0 sm:text-right">
                    <p className="text-[11px] font-bold tracking-wider text-[#4D6080] uppercase">
                      Room
                    </p>
                    <p className="mt-0.5 break-words text-sm font-extrabold text-[#1F2A3C]">
                      {formatRoomLabel(issue.room)}
                    </p>
                  </div>
                </div>

                {issue.description && (
                  <p className="mt-3 break-words rounded-2xl bg-white/50 px-3.5 py-2.5 text-sm leading-relaxed text-[#26344B]">
                    {issue.description}
                  </p>
                )}

                {/* Recessed inner dark slate pill */}
                <div className="mt-4 flex flex-col items-center gap-2.5 rounded-[22px] bg-[#4D6080] px-4 py-3.5 text-center shadow-inner">
                  <div className="flex items-center -space-x-2">
                    {!isStudent && issue.student && (
                      <AvatarCircle
                        name={studentName}
                        size="sm"
                        toneIndex={0}
                        ringClass="ring-2 ring-[#4D6080]"
                      />
                    )}
                    <AvatarCircle
                      name={workerName}
                      size="sm"
                      toneIndex={issue.worker ? 2 : 1}
                      ringClass="ring-2 ring-[#4D6080]"
                    />
                  </div>
                  <p className="text-xs font-semibold text-[#F6EDE4]">
                    {issue.worker
                      ? `Assigned: ${workerName}${issue.worker.role ? ` (${issue.worker.role})` : ''}`
                      : 'Routed to Admin'}
                    {!isStudent && issue.student
                      ? ` • By ${studentName}${isAdmin && issue.student.email ? ` (${issue.student.email})` : ''}`
                      : ''}
                  </p>
                  <StatusBadge
                    status={issue.status}
                    workflowState={issue.workflowState}
                    escalation={issue.escalation}
                    viewerRole={viewerRole}
                  />
                </div>
              </div>

              {(isAdmin || isWorker) && issue.timer && (
                <div className="flex justify-center">
                  <IssueTimer
                    timer={issue.timer}
                    status={issue.status}
                    routedTo={issue.routedTo}
                    escalation={issue.escalation}
                    viewerRole={viewerRole}
                  />
                </div>
              )}

              {/* Dotted Progress Sliders */}
              <div className="space-y-5 px-1">
                <DottedProgressBar
                  label="Resolution Progress"
                  valueLabel={lifecycle.label}
                  percent={lifecycle.percent}
                  color={issue.status === 'RESOLVED' ? 'sand' : 'slate'}
                  avatar={
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#3A4A64] text-[#E9D9CA] ring-1 ring-[#E9D9CA]/25">
                      <Wrench className="h-4 w-4" />
                    </span>
                  }
                />

                {isAdmin && (
                  <DottedProgressBar
                    label="Escalation Status"
                    valueLabel={escalation.label}
                    percent={escalation.percent}
                    color="flame"
                    avatar={
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#F4721E]/22 text-[#F4721E] ring-1 ring-[#F4721E]/45">
                        <ShieldAlert className="h-4 w-4" />
                      </span>
                    }
                  />
                )}
              </div>

              {/* Role-guarded notes */}
              <div className="space-y-2.5 text-sm">
                {(isAdmin || isWorker) && issue.rejectionReason && (
                  <div className="rounded-2xl border border-[#F4721E]/45 bg-[#F4721E]/14 p-3.5">
                    <p className="text-[11px] font-bold tracking-wider text-[#FFD4B4] uppercase">
                      Worker Rejection Reason
                    </p>
                    <p className="mt-1 break-words text-[#F6EDE4]">
                      {issue.rejectionReason}
                    </p>
                  </div>
                )}

                {issue.adminRejectionReason && (
                  <div className="rounded-2xl border border-[#F4721E]/50 bg-[#322B34]/85 p-3.5">
                    <p className="text-[11px] font-bold tracking-wider text-[#FFB889] uppercase">
                      Admin Closure Reason
                    </p>
                    <p className="mt-1 break-words text-[#F6EDE4]">
                      {issue.adminRejectionReason}
                    </p>
                  </div>
                )}

                {issue.progressNote && (
                  <div className="dcp-surface-recessed rounded-2xl p-3.5">
                    <p className="text-[11px] font-bold tracking-wider text-[#E9D9CA]/75 uppercase">
                      Latest Progress Note
                    </p>
                    <p className="mt-1 break-words text-[#F6EDE4]">
                      {issue.progressNote}
                    </p>
                  </div>
                )}

                {issue.resolutionNote && (
                  <div className="rounded-2xl border border-[#E9D9CA]/45 bg-[#E9D9CA]/16 p-3.5">
                    <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-[#E9D9CA] uppercase">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Resolution Note
                    </p>
                    <p className="mt-1 break-words text-[#F6EDE4]">
                      {issue.resolutionNote}
                    </p>
                  </div>
                )}

                {imageUrl && (
                  <div className="dcp-surface-recessed rounded-2xl p-3">
                    <p className="mb-2 text-[11px] font-bold tracking-wider text-[#E9D9CA]/70 uppercase">
                      Attached Image
                    </p>
                    {imageFailed ? (
                      <p className="py-3 text-xs text-[#E9D9CA]/65">
                        Image could not be loaded.
                      </p>
                    ) : (
                      <img
                        src={imageUrl}
                        alt="Complaint attachment"
                        onError={() => setFailedImageUrl(imageUrl)}
                        className="max-h-64 w-full rounded-xl object-contain"
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Complaint History */}
              <div className="dcp-surface-recessed rounded-[24px] p-4 sm:p-5">
                <h5 className="mb-3 flex items-center gap-2 text-xs font-bold tracking-wider text-[#E9D9CA] uppercase">
                  <Clock className="h-3.5 w-3.5 text-[#F4721E]" />
                  Complaint History
                </h5>
                {visibleHistory.length > 0 ? (
                  <ol className="space-y-3 border-l-2 border-[#E9D9CA]/20 pl-4">
                    {visibleHistory.map((event) => (
                      <li key={event.id} className="relative min-w-0 text-sm">
                        <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-[#F4721E] ring-4 ring-[#36455E]" />
                        <p className="break-words font-semibold text-[#F6EDE4]">
                          {event.message || event.type}
                        </p>
                        <p className="text-xs text-[#E9D9CA]/60">
                          {event.actorRole} • {formatDateTime(event.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-[#E9D9CA]/60">
                    No history events yet.
                  </p>
                )}
              </div>

              {/* Bottom Pill Action Bar */}
              <div className="dcp-surface-recessed flex items-center justify-between gap-2 rounded-full p-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="dcp-btn-slate flex-1 rounded-full px-5 py-2.5 text-sm font-bold"
                >
                  Done
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-full px-5 py-2.5 text-sm font-semibold text-[#E9D9CA]/80 hover:text-white"
                >
                  Close
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
