import { faEye } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { formatRoomLabel } from '../utils/formatters.js';
import IssueTimer from './IssueTimer.jsx';
import StatusBadge from './StatusBadge.jsx';

function isSafeImageUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  return url.startsWith('/') || /^https?:\/\//i.test(url);
}

export default function IssueCard({
  issue,
  viewerRole,
  onOpenDetail,
  footerActions = null,
  belowFooter = null,
  showTimer = false,
  showDescription = false,
  showProgress = false,
  showImage = false,
  showId = false,
  detailLabel = 'Details & History',
}) {
  const isAdmin = viewerRole === 'ADMIN';
  const isWorker = viewerRole === 'WORKER';
  const isStudent = viewerRole === 'STUDENT';

  const subtitleParts = [formatRoomLabel(issue.room)];
  if (isStudent) {
    subtitleParts.push(
      issue.worker
        ? `Worker: ${issue.worker.firstName} ${issue.worker.lastName}${issue.worker.role ? ` (${issue.worker.role})` : ''}`
        : 'Routed to Admin'
    );
  } else if (isWorker) {
    if (issue.student) {
      subtitleParts.push(
        `Student: ${issue.student.firstName} ${issue.student.lastName}`
      );
    }
  } else if (isAdmin) {
    subtitleParts.push(
      issue.student
        ? `${issue.student.firstName} ${issue.student.lastName}`
        : 'Student'
    );
    subtitleParts.push(
      issue.worker
        ? `Assigned: ${issue.worker.firstName} ${issue.worker.lastName}`
        : 'Unassigned (Admin queue)'
    );
  }

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-sm font-semibold text-slate-900">
            {issue.title}
          </h3>
          <p className="mt-0.5 break-words text-xs text-slate-500">
            {subtitleParts.join(' • ')}
          </p>
        </div>

        <StatusBadge
          status={issue.status}
          workflowState={issue.workflowState}
          escalation={issue.escalation}
          viewerRole={viewerRole}
        />
      </div>

      {showTimer && (
        <IssueTimer
          timer={issue.timer}
          status={issue.status}
          routedTo={issue.routedTo}
          escalation={issue.escalation}
          viewerRole={viewerRole}
        />
      )}

      {showDescription && issue.description && (
        <p className="mt-2.5 break-words text-sm text-slate-700">
          {issue.description}
        </p>
      )}

      {showProgress && issue.resolutionNote && (
        <p className="mt-2 break-words rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-900">
          <strong>Resolution Note:</strong> {issue.resolutionNote}
        </p>
      )}

      {showProgress && !issue.resolutionNote && issue.adminRejectionReason && (
        <p className="mt-2 break-words rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-900">
          <strong>Closure Reason:</strong> {issue.adminRejectionReason}
        </p>
      )}

      {showProgress &&
        !issue.resolutionNote &&
        !issue.adminRejectionReason &&
        issue.progressNote && (
          <p className="mt-2 break-words rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800">
            <strong>Latest Progress:</strong> {issue.progressNote}
          </p>
        )}

      {!isStudent && issue.rejectionReason && (
        <p className="mt-2 break-words rounded bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
          <strong>Worker Rejection:</strong> {issue.rejectionReason}
        </p>
      )}

      {showImage && issue.image?.url && isSafeImageUrl(issue.image.url) && (
        <div className="mt-3">
          <img
            src={issue.image.url}
            alt="Issue attachment"
            className="h-28 max-w-full rounded-lg border border-slate-200 object-cover"
          />
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        {showId ? (
          <span className="text-[11px] text-slate-400">
            ID: {issue.id.slice(0, 8)}...
          </span>
        ) : (
          <span />
        )}

        <div className="flex max-w-full flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenDetail(issue.id)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FontAwesomeIcon icon={faEye} />
            <span>{detailLabel}</span>
          </button>
          {footerActions}
        </div>
      </div>

      {belowFooter}
    </article>
  );
}
