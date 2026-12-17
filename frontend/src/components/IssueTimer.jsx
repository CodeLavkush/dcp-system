import {
  faCircleCheck,
  faClock,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useState } from 'react';
import { formatCountdown, formatDurationSeconds } from '../utils/formatters.js';

function IssueTimerInner({
  timer,
  status,
  routedTo,
  escalation,
  viewerRole,
}) {
  const [clock, setClock] = useState(() => {
    const localNow = Date.now();
    const serverMs = timer?.serverTime ? Date.parse(timer.serverTime) : NaN;
    const offsetMs = Number.isFinite(serverMs) ? serverMs - localNow : 0;
    return {
      offsetMs,
      nowMs: localNow + offsetMs,
    };
  });

  const isOpen = status === 'REVIEW';

  useEffect(() => {
    if (!isOpen || !timer) return undefined;
    const intervalId = window.setInterval(() => {
      setClock((prev) => ({
        ...prev,
        nowMs: Date.now() + prev.offsetMs,
      }));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [isOpen, timer]);

  if (!timer || !timer.durationSeconds) {
    return null;
  }

  const isAdmin = viewerRole === 'ADMIN';
  const durationLabel = formatDurationSeconds(timer.durationSeconds);

  if (!isOpen) {
    return (
      <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
        <FontAwesomeIcon icon={faCircleCheck} />
        <span>
          Timer stopped ({status === 'RESOLVED' ? 'Resolved' : 'Rejected'})
        </span>
        <span className="text-slate-400">• Limit: {durationLabel}</span>
      </div>
    );
  }

  const nowMs = clock.nowMs;
  const middleMs = Date.parse(timer.middleDeadlineAt);
  const topMs = Date.parse(timer.topDeadlineAt);

  if (isAdmin) {
    const isTopEscalated = Boolean(
      escalation?.topSent ||
        timer.topEscalated ||
        (Number.isFinite(topMs) && nowMs >= topMs)
    );

    if (isTopEscalated) {
      return (
        <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">
          <FontAwesomeIcon icon={faTriangleExclamation} />
          <span>Escalated to Top-Level Authority</span>
          <span className="font-normal text-rose-600">
            (No action within admin timer)
          </span>
        </div>
      );
    }

    const isMiddleEscalated = Boolean(
      escalation?.middleSent ||
        timer.escalated ||
        (Number.isFinite(middleMs) && nowMs >= middleMs)
    );

    if (isMiddleEscalated) {
      const remainingTopSec = Number.isFinite(topMs)
        ? Math.max(0, Math.ceil((topMs - nowMs) / 1000))
        : 0;
      const isUrgent =
        remainingTopSec <= Math.max(15, Math.floor(timer.durationSeconds * 0.25));

      return (
        <div
          className={`mt-2.5 inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
            isUrgent
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-orange-200 bg-orange-50 text-orange-800'
          }`}
        >
          <FontAwesomeIcon icon={faTriangleExclamation} />
          <span>Escalated</span>
          <span>•</span>
          <span className="tabular-nums">
            Top-Level Escalation in {formatCountdown(remainingTopSec)}
          </span>
        </div>
      );
    }

    const remainingMiddleSec = Number.isFinite(middleMs)
      ? Math.max(0, Math.ceil((middleMs - nowMs) / 1000))
      : 0;

    if (routedTo === 'ADMIN') {
      return (
        <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-1 text-xs font-medium text-purple-800">
          <FontAwesomeIcon icon={faClock} />
          <span className="tabular-nums">
            Admin Escalation Timer: {formatCountdown(remainingMiddleSec)}
          </span>
          <span className="text-purple-600">(Set: {durationLabel})</span>
        </div>
      );
    }

    return (
      <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
        <FontAwesomeIcon icon={faClock} />
        <span className="tabular-nums">
          Worker Window: {formatCountdown(remainingMiddleSec)} left
        </span>
        <span className="text-slate-400">• Escalates if unresolved</span>
      </div>
    );
  }

  // Worker View
  const isEscalated = Boolean(
    timer.escalated || (Number.isFinite(middleMs) && nowMs >= middleMs)
  );

  if (isEscalated) {
    return (
      <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">
        <FontAwesomeIcon icon={faTriangleExclamation} />
        <span>Escalated</span>
        <span className="font-normal text-rose-600">
          ({durationLabel} window finished)
        </span>
      </div>
    );
  }

  const remainingSec = Number.isFinite(middleMs)
    ? Math.max(0, Math.ceil((middleMs - nowMs) / 1000))
    : 0;
  const isUrgent =
    remainingSec <= Math.max(15, Math.floor(timer.durationSeconds * 0.25));

  return (
    <div
      className={`mt-2.5 inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
        isUrgent
          ? 'border-amber-200 bg-amber-50 text-amber-800'
          : 'border-indigo-200 bg-indigo-50 text-indigo-800'
      }`}
    >
      <FontAwesomeIcon icon={faClock} />
      <span className="tabular-nums">
        Time Left: {formatCountdown(remainingSec)}
      </span>
      <span className="font-normal opacity-80">(Limit: {durationLabel})</span>
    </div>
  );
}

export default function IssueTimer(props) {
  const { timer, status } = props;
  if (!timer || !timer.durationSeconds) return null;

  return (
    <IssueTimerInner
      key={`${timer.serverTime || timer.startedAt}-${status}-${timer.stoppedAt || ''}`}
      {...props}
    />
  );
}
