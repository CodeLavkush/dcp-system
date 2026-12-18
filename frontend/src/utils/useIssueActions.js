import { useCallback, useEffect, useState } from 'react';
import { adminApi, workerApi } from '../api/endpoints.js';
import { useToast } from '../store/ToastContext.jsx';
import { WORKER_PROGRESS_STATES } from './constants.js';

const MAX_SETTIMEOUT_DELAY_MS = 2_147_483_647;

function getRoleEscalationDeadline(issue, role) {
  if (role === 'ADMIN') return issue?.timer?.topDeadlineAt || '';
  if (role === 'WORKER') return issue?.timer?.middleDeadlineAt || '';
  return '';
}

function hasRoleEscalationFlag(issue, role) {
  if (!issue) return false;
  if (role === 'ADMIN') {
    return Boolean(
      issue.isTopEscalated ||
        issue.escalation?.topSent ||
        issue.timer?.topEscalated
    );
  }
  if (role === 'WORKER') {
    return Boolean(
      issue.isEscalated ||
        issue.escalation?.middleSent ||
        issue.escalation?.topSent ||
        issue.timer?.escalated
    );
  }
  return false;
}

function getIssueTimerKey(issue, role) {
  if (!issue?.id) return '';
  const deadlineIso = getRoleEscalationDeadline(issue, role);
  return `${role}:${issue.id}:${issue.timer?.serverTime || issue.timer?.startedAt || ''}:${deadlineIso}`;
}

export function isIssueEscalatedClient(issue, role = 'WORKER', expiredKey = '') {
  if (!issue) return false;
  if (hasRoleEscalationFlag(issue, role)) return true;
  if (issue.status === 'REVIEW') {
    const issueKey = getIssueTimerKey(issue, role);
    if (issueKey && expiredKey === issueKey) {
      return true;
    }
  }
  return false;
}

export function useIssueEscalationExpired(issue, role = 'WORKER') {
  const [expiredKey, setExpiredKey] = useState('');
  const deadlineIso = getRoleEscalationDeadline(issue, role);
  const issueKey = getIssueTimerKey(issue, role);
  const alreadyEscalated = hasRoleEscalationFlag(issue, role);

  useEffect(() => {
    if (
      !issue ||
      issue.status !== 'REVIEW' ||
      alreadyEscalated ||
      !deadlineIso ||
      !issueKey
    ) {
      return undefined;
    }

    const deadlineMs = Date.parse(deadlineIso);
    if (!Number.isFinite(deadlineMs)) {
      return undefined;
    }

    const localNow = Date.now();
    const serverMs = issue.timer?.serverTime
      ? Date.parse(issue.timer.serverTime)
      : NaN;
    const offsetMs = Number.isFinite(serverMs) ? serverMs - localNow : 0;
    const delayMs = deadlineMs - (localNow + offsetMs);

    if (delayMs > MAX_SETTIMEOUT_DELAY_MS) {
      return undefined;
    }

    const timerId = window.setTimeout(
      () => setExpiredKey(issueKey),
      Math.max(0, delayMs)
    );
    return () => window.clearTimeout(timerId);
  }, [alreadyEscalated, deadlineIso, issue, issueKey]);

  return isIssueEscalatedClient(issue, role, expiredKey);
}

export function useIssueActions({
  role,
  onSuccess,
  onError,
  onClearBanner,
}) {
  const { toast } = useToast();
  const [busyIssueId, setBusyIssueId] = useState('');
  const [activeForm, setActiveForm] = useState({ issueId: '', mode: '' });
  const [progressState, setProgressState] = useState('IN_PROGRESS');
  const [progressNote, setProgressNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  const closeForm = useCallback(() => {
    setActiveForm({ issueId: '', mode: '' });
    setProgressNote('');
    setRejectReason('');
  }, []);

  const toggleForm = useCallback(
    (issue, mode) => {
      onClearBanner?.();
      if (activeForm.issueId === issue.id && activeForm.mode === mode) {
        closeForm();
        return;
      }

      setActiveForm({ issueId: issue.id, mode });
      setProgressState(
        WORKER_PROGRESS_STATES.includes(issue.workflowState)
          ? issue.workflowState
          : 'IN_PROGRESS'
      );
      setProgressNote('');
      setRejectReason('');
    },
    [activeForm.issueId, activeForm.mode, closeForm, onClearBanner]
  );

  const runMutation = useCallback(
    async (issueId, actionFn, successMessage, { resetForm = false } = {}) => {
      setBusyIssueId(issueId);
      onClearBanner?.();
      try {
        await actionFn();
        if (resetForm) {
          closeForm();
        }
        toast.success(successMessage);
        await onSuccess?.(successMessage);
      } catch (err) {
        const errorMessage = toast.apiError(err, 'Action failed');
        if (errorMessage) {
          onError?.(errorMessage);
        }
      } finally {
        setBusyIssueId('');
      }
    },
    [closeForm, onClearBanner, onError, onSuccess, toast]
  );

  const handleAccept = useCallback(
    (issue) => {
      if (role !== 'WORKER') return;
      runMutation(
        issue.id,
        () => workerApi.acceptIssue(issue.id),
        'Complaint accepted.',
        {
          resetForm: activeForm.issueId === issue.id,
        }
      );
    },
    [activeForm.issueId, role, runMutation]
  );

  const handleResolve = useCallback(
    (issue) => {
      if (role === 'WORKER') {
        runMutation(
          issue.id,
          () => workerApi.resolveIssue(issue.id),
          'Complaint marked as resolved.',
          { resetForm: activeForm.issueId === issue.id }
        );
      } else if (role === 'ADMIN') {
        runMutation(
          issue.id,
          () => adminApi.resolveIssue(issue.id),
          'Complaint marked as resolved.',
          { resetForm: activeForm.issueId === issue.id }
        );
      }
    },
    [activeForm.issueId, role, runMutation]
  );

  const handleProgressSubmit = useCallback(
    (e, issue) => {
      e.preventDefault();
      if (role !== 'WORKER') return;
      const trimmedNote = progressNote.trim();
      runMutation(
        issue.id,
        () =>
          workerApi.updateIssueStatus(issue.id, {
            status: progressState,
            ...(trimmedNote ? { note: trimmedNote } : {}),
          }),
        'Complaint progress updated.',
        { resetForm: true }
      );
    },
    [progressNote, progressState, role, runMutation]
  );

  const handleRejectSubmit = useCallback(
    (e, issue) => {
      e.preventDefault();
      const trimmedReason = rejectReason.trim();
      if (trimmedReason.length < 3) {
        const validationMessage = 'Rejection reason must be at least 3 characters.';
        toast.error(validationMessage);
        onError?.(validationMessage);
        return;
      }

      if (role === 'WORKER') {
        runMutation(
          issue.id,
          () => workerApi.rejectIssue(issue.id, { reason: trimmedReason }),
          'Complaint rejected and routed to Admin.',
          { resetForm: true }
        );
      } else if (role === 'ADMIN') {
        runMutation(
          issue.id,
          () => adminApi.rejectIssue(issue.id, { reason: trimmedReason }),
          'Complaint closed as rejected.',
          { resetForm: true }
        );
      }
    },
    [onError, rejectReason, role, runMutation, toast]
  );

  return {
    busyIssueId,
    activeForm,
    progressState,
    setProgressState,
    progressNote,
    setProgressNote,
    rejectReason,
    setRejectReason,
    toggleForm,
    closeForm,
    handleAccept,
    handleResolve,
    handleProgressSubmit,
    handleRejectSubmit,
  };
}
