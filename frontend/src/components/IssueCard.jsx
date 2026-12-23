import { faEye } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { formatRoomLabel } from '../utils/formatters.js';
import AvatarCircle from './AvatarCircle.jsx';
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
  detailLabel = 'View Receipt',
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
    <article className="gsap-card dcp-surface-recessed rounded-[24px] p-4 transition duration-200 hover:-translate-y-0.5 hover:border-[#F4721E]/40 hover:bg-[#3A4A66] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <AvatarCircle
            name={issue.title}
            size="md"
            ringClass="ring-2 ring-[#E9D9CA]/28"
          />
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-sm font-extrabold text-[#F6EDE4] sm:text-base">
              {issue.title}
            </h3>
            <p className="mt-0.5 break-words text-xs font-medium text-[#E9D9CA]/66">
              {subtitleParts.join(' • ')}
            </p>
          </div>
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
        <p className="mt-3 break-words rounded-2xl bg-[#2E3C52]/70 px-3.5 py-2.5 text-xs leading-relaxed text-[#E9D9CA]/88 sm:text-sm">
          {issue.description}
        </p>
      )}

      {showProgress && issue.resolutionNote && (
        <p className="mt-2.5 break-words rounded-2xl border border-[#E9D9CA]/35 bg-[#E9D9CA]/14 px-3 py-2 text-xs text-[#F6EDE4]">
          <strong className="text-[#E9D9CA]">Resolution Note:</strong>{' '}
          {issue.resolutionNote}
        </p>
      )}

      {showProgress && !issue.resolutionNote && issue.adminRejectionReason && (
        <p className="mt-2.5 break-words rounded-2xl border border-[#F4721E]/45 bg-[#F4721E]/14 px-3 py-2 text-xs text-[#FFD6B9]">
          <strong>Closure Reason:</strong> {issue.adminRejectionReason}
        </p>
      )}

      {showProgress &&
        !issue.resolutionNote &&
        !issue.adminRejectionReason &&
        issue.progressNote && (
          <p className="mt-2.5 break-words rounded-2xl border border-[#E9D9CA]/18 bg-[#4D6080]/45 px-3 py-2 text-xs text-[#F6EDE4]">
            <strong className="text-[#E9D9CA]">Latest Progress:</strong>{' '}
            {issue.progressNote}
          </p>
        )}

      {!isStudent && issue.rejectionReason && (
        <p className="mt-2.5 break-words rounded-2xl border border-[#F4721E]/45 bg-[#F4721E]/16 px-3 py-2 text-xs text-[#FFD6B9]">
          <strong>Worker Rejection:</strong> {issue.rejectionReason}
        </p>
      )}

      {showImage && issue.image?.url && isSafeImageUrl(issue.image.url) && (
        <div className="mt-3">
          <img
            src={issue.image.url}
            alt="Issue attachment"
            className="h-32 max-w-full rounded-2xl border border-[#E9D9CA]/15 object-cover"
          />
        </div>
      )}

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E9D9CA]/10 pt-3">
        {showId ? (
          <span className="font-mono text-[11px] font-medium text-[#E9D9CA]/48">
            #{issue.id.slice(0, 8).toUpperCase()}
          </span>
        ) : (
          <span />
        )}

        <div className="flex max-w-full flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenDetail(issue.id)}
            className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold"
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
