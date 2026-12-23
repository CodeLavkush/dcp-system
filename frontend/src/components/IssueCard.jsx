import { faEye } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useState } from 'react';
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
  const [failedImageUrl, setFailedImageUrl] = useState('');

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

  const imageUrl =
    showImage && issue.image?.url && isSafeImageUrl(issue.image.url)
      ? issue.image.url
      : null;
  const imageFailed = Boolean(imageUrl && failedImageUrl === imageUrl);

  return (
    <article className="gsap-card dcp-surface-recessed rounded-[22px] p-3.5 transition duration-200 hover:-translate-y-0.5 hover:border-[#F4721E]/40 hover:bg-[#3A4A66] sm:rounded-[24px] sm:p-5">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-3">
        <div className="flex w-full max-w-full min-w-0 items-start gap-3 sm:w-auto sm:min-w-[250px] sm:flex-1">
          <AvatarCircle
            name={issue.title}
            size="md"
            ringClass="ring-2 ring-[#E9D9CA]/28"
          />
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-sm font-extrabold leading-snug text-[#F6EDE4] sm:text-base">
              {issue.title}
            </h3>
            <p className="mt-0.5 break-words text-xs font-medium leading-relaxed text-[#E9D9CA]/66">
              {subtitleParts.join(' • ')}
            </p>
          </div>
        </div>

        <div className="w-full max-w-full min-w-0 sm:w-auto">
          <StatusBadge
            status={issue.status}
            workflowState={issue.workflowState}
            escalation={issue.escalation}
            viewerRole={viewerRole}
          />
        </div>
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
        <p className="mt-3 min-w-0 break-words rounded-2xl bg-[#2E3C52]/70 px-3 py-2.5 text-xs leading-relaxed text-[#E9D9CA]/88 sm:px-3.5 sm:text-sm">
          {issue.description}
        </p>
      )}

      {showProgress && issue.resolutionNote && (
        <p className="mt-2.5 min-w-0 break-words rounded-2xl border border-[#E9D9CA]/35 bg-[#E9D9CA]/14 px-3 py-2 text-xs text-[#F6EDE4]">
          <strong className="text-[#E9D9CA]">Resolution Note:</strong>{' '}
          {issue.resolutionNote}
        </p>
      )}

      {showProgress && !issue.resolutionNote && issue.adminRejectionReason && (
        <p className="mt-2.5 min-w-0 break-words rounded-2xl border border-[#F4721E]/45 bg-[#F4721E]/14 px-3 py-2 text-xs text-[#FFD6B9]">
          <strong>Closure Reason:</strong> {issue.adminRejectionReason}
        </p>
      )}

      {showProgress &&
        !issue.resolutionNote &&
        !issue.adminRejectionReason &&
        issue.progressNote && (
          <p className="mt-2.5 min-w-0 break-words rounded-2xl border border-[#E9D9CA]/18 bg-[#4D6080]/45 px-3 py-2 text-xs text-[#F6EDE4]">
            <strong className="text-[#E9D9CA]">Latest Progress:</strong>{' '}
            {issue.progressNote}
          </p>
        )}

      {!isStudent && issue.rejectionReason && (
        <p className="mt-2.5 min-w-0 break-words rounded-2xl border border-[#F4721E]/45 bg-[#F4721E]/16 px-3 py-2 text-xs text-[#FFD6B9]">
          <strong>Worker Rejection:</strong> {issue.rejectionReason}
        </p>
      )}

      {imageUrl && (
        <div className="mt-3">
          {imageFailed ? (
            <p className="rounded-2xl border border-[#E9D9CA]/15 bg-[#2E3C52]/55 px-3 py-2 text-xs text-[#E9D9CA]/65">
              Image could not be loaded.
            </p>
          ) : (
            <img
              src={imageUrl}
              alt="Issue attachment"
              onError={() => setFailedImageUrl(imageUrl)}
              className="block h-auto max-h-36 w-auto max-w-full rounded-2xl border border-[#E9D9CA]/15 object-contain"
            />
          )}
        </div>
      )}

      <div className="mt-3.5 flex flex-col gap-2.5 border-t border-[#E9D9CA]/10 pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
        {showId && (
          <span className="font-mono text-[11px] font-medium text-[#E9D9CA]/48">
            #{issue.id.slice(0, 8).toUpperCase()}
          </span>
        )}

        <div className="flex w-full max-w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:justify-end">
          <button
            type="button"
            onClick={() => onOpenDetail(issue.id)}
            className="dcp-btn-slate inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold sm:min-h-0 sm:py-1.5"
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
