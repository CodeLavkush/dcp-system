import {
  faCheck,
  faCircleCheck,
  faPenToSquare,
  faTrash,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { WORKER_PROGRESS_STATES } from '../utils/constants.js';
import { useIssueEscalationExpired } from '../utils/useIssueActions.js';
import ConfirmModal from './ConfirmModal.jsx';

const ACTIVE_WORKER_STATES = ['ACCEPTED', 'IN_PROGRESS', 'ON_HOLD'];

export function IssueActionButtons({ issue, role, controller }) {
  const isEscalated = useIssueEscalationExpired(issue, role);

  if (!issue || !controller) {
    return null;
  }

  const isBusy = controller.busyIssueId === issue.id;
  const canDelete =
    (role === 'STUDENT' || role === 'WORKER' || role === 'ADMIN') &&
    (issue.status === 'RESOLVED' || issue.status === 'REJECTED');

  if (canDelete) {
    return (
      <button
        type="button"
        disabled={isBusy}
        onClick={() => controller.handleDelete(issue)}
        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#F4721E]/55 bg-[#F4721E]/14 px-3.5 py-2 text-xs font-bold text-[#FFD6B9] transition hover:bg-[#F4721E]/28 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0 sm:py-1.5"
      >
        <FontAwesomeIcon icon={faTrash} />
        {isBusy ? 'Removing...' : 'Delete'}
      </button>
    );
  }

  if ((role !== 'WORKER' && role !== 'ADMIN') || issue.status !== 'REVIEW') {
    return null;
  }

  if (role === 'WORKER') {
    if (isEscalated) {
      return null;
    }

    const showAccept = !ACTIVE_WORKER_STATES.includes(issue.workflowState);

    return (
      <>
        {showAccept && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => controller.handleAccept(issue)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#E9D9CA] px-3.5 py-2 text-xs font-bold text-[#1F2A3C] transition hover:brightness-105 disabled:opacity-60 sm:min-h-0 sm:py-1.5"
          >
            <FontAwesomeIcon icon={faCheck} />
            <span>Accept</span>
          </button>
        )}

        <button
          type="button"
          disabled={isBusy}
          onClick={() => controller.toggleForm(issue, 'progress')}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#E9D9CA]/28 bg-[#4D6080]/55 px-3.5 py-2 text-xs font-semibold text-[#F6EDE4] transition hover:bg-[#586D91] disabled:opacity-60 sm:min-h-0 sm:py-1.5"
        >
          <FontAwesomeIcon icon={faPenToSquare} />
          <span>Update Progress</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => controller.handleResolve(issue)}
          className="dcp-btn-flame inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold disabled:opacity-60 sm:min-h-0 sm:py-1.5"
        >
          <FontAwesomeIcon icon={faCircleCheck} />
          <span>Resolve</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => controller.toggleForm(issue, 'workerReject')}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#F4721E]/55 px-3.5 py-2 text-xs font-bold text-[#FFBE94] transition hover:bg-[#F4721E]/18 disabled:opacity-60 sm:min-h-0 sm:py-1.5"
        >
          <FontAwesomeIcon icon={faXmark} />
          <span>Reject</span>
        </button>
      </>
    );
  }

  if (role === 'ADMIN') {
    return (
      <>
        {!isEscalated && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => controller.handleResolve(issue)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#E9D9CA] px-3.5 py-2 text-xs font-bold text-[#1F2A3C] transition hover:brightness-105 disabled:opacity-60 sm:min-h-0 sm:py-1.5"
          >
            <FontAwesomeIcon icon={faCircleCheck} />
            <span>Resolve</span>
          </button>
        )}

        <button
          type="button"
          disabled={isBusy}
          onClick={() => controller.toggleForm(issue, 'adminReject')}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#F4721E]/55 px-3.5 py-2 text-xs font-bold text-[#FFBE94] transition hover:bg-[#F4721E]/18 disabled:opacity-60 sm:min-h-0 sm:py-1.5"
        >
          <FontAwesomeIcon icon={faXmark} />
          <span>Close / Reject</span>
        </button>
      </>
    );
  }

  return null;
}

export function IssueActionForm({ issue, role, controller }) {
  const isEscalated = useIssueEscalationExpired(issue, role);

  if (
    !issue ||
    issue.status !== 'REVIEW' ||
    !controller ||
    controller.activeForm.issueId !== issue.id
  ) {
    return null;
  }

  const isBusy = controller.busyIssueId === issue.id;
  const { mode } = controller.activeForm;
  const allowEscalatedAdminReject =
    role === 'ADMIN' && mode === 'adminReject';

  if (isEscalated && !allowEscalatedAdminReject) {
    return null;
  }

  if (role === 'WORKER' && mode === 'progress') {
    const stateSelectId = `progress-state-${issue.id}`;
    const noteInputId = `progress-note-${issue.id}`;

    return (
      <form
        onSubmit={(e) => controller.handleProgressSubmit(e, issue)}
        className="mt-3 flex flex-col gap-2.5 rounded-2xl border border-[#E9D9CA]/16 bg-[#2F3D53] p-3.5 sm:flex-row sm:flex-wrap sm:items-end"
      >
        <div className="w-full min-w-0 sm:w-auto">
          <label
            htmlFor={stateSelectId}
            className="mb-1 block text-xs font-semibold text-[#E9D9CA]/80"
          >
            State
          </label>
          <select
            id={stateSelectId}
            value={controller.progressState}
            onChange={(e) => controller.setProgressState(e.target.value)}
            className="dcp-input !w-full !rounded-xl !py-1.5 !text-xs sm:!w-auto"
          >
            {WORKER_PROGRESS_STATES.map((state) => (
              <option key={state} value={state}>
                {state.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </div>

        <div className="w-full min-w-0 sm:min-w-[200px] sm:flex-1">
          <label
            htmlFor={noteInputId}
            className="mb-1 block text-xs font-semibold text-[#E9D9CA]/80"
          >
            Note <span className="opacity-60">(optional)</span>
          </label>
          <input
            id={noteInputId}
            type="text"
            maxLength={1000}
            value={controller.progressNote}
            onChange={(e) => controller.setProgressNote(e.target.value)}
            placeholder="Work update note..."
            className="dcp-input !rounded-xl !py-1.5 !text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={isBusy}
            className="dcp-btn-flame min-h-[36px] rounded-full px-4 py-2 text-xs font-bold disabled:opacity-60 sm:min-h-0 sm:py-1.5"
          >
            {isBusy ? 'Saving...' : 'Save'}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={controller.closeForm}
            className="min-h-[36px] rounded-full border border-[#E9D9CA]/25 px-3.5 py-2 text-xs font-semibold text-[#E9D9CA]/80 hover:text-white disabled:opacity-60 sm:min-h-0 sm:py-1.5"
          >
            Cancel
          </button>
        </div>
      </form>
    );
  }

  if (
    (role === 'WORKER' && mode === 'workerReject') ||
    (role === 'ADMIN' && mode === 'adminReject')
  ) {
    const isAdminReject = role === 'ADMIN';
    const reasonInputId = `reject-reason-${issue.id}`;

    return (
      <form
        onSubmit={(e) => controller.handleRejectSubmit(e, issue)}
        className="mt-3 flex flex-col gap-2.5 rounded-2xl border border-[#F4721E]/45 bg-[#F4721E]/14 p-3.5 sm:flex-row sm:flex-wrap sm:items-end"
      >
        <div className="w-full min-w-0 sm:min-w-[220px] sm:flex-1">
          <label
            htmlFor={reasonInputId}
            className="mb-1 block text-xs font-bold text-[#FFD6B9]"
          >
            {isAdminReject
              ? 'Closure / Rejection Reason *'
              : 'Rejection Reason *'}
          </label>
          <input
            id={reasonInputId}
            type="text"
            required
            minLength={3}
            maxLength={1000}
            value={controller.rejectReason}
            onChange={(e) => controller.setRejectReason(e.target.value)}
            placeholder={
              isAdminReject
                ? 'Reason for closing/rejecting complaint...'
                : 'e.g. Requires an electrician'
            }
            className="dcp-input !rounded-xl !py-1.5 !text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={isBusy}
            className="dcp-btn-flame min-h-[36px] rounded-full px-4 py-2 text-xs font-bold disabled:opacity-60 sm:min-h-0 sm:py-1.5"
          >
            {isBusy
              ? 'Submitting...'
              : isAdminReject
                ? 'Confirm Close'
                : 'Confirm Reject'}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={controller.closeForm}
            className="min-h-[36px] rounded-full border border-[#E9D9CA]/25 px-3.5 py-2 text-xs font-semibold text-[#E9D9CA]/80 hover:text-white disabled:opacity-60 sm:min-h-0 sm:py-1.5"
          >
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return null;
}

export function IssueDeleteConfirmModal({ controller }) {
  if (!controller) {
    return null;
  }

  const targetIssue = controller.pendingDeleteIssue;
  const isDeleting =
    Boolean(targetIssue?.id) && controller.busyIssueId === targetIssue.id;

  return (
    <ConfirmModal
      open={Boolean(targetIssue)}
      title="Remove Complaint"
      message="Are you sure you want to remove this complaint?"
      subject={targetIssue?.title}
      cancelLabel="Cancel"
      confirmLabel="Remove Complaint"
      loadingLabel="Removing..."
      loading={isDeleting}
      variant="danger"
      onCancel={controller.cancelDelete}
      onConfirm={controller.confirmDelete}
    />
  );
}
