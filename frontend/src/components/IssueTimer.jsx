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
      <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-[#E9D9CA]/25 bg-[#4D6080]/55 px-3 py-1.5 text-xs font-semibold text-[#E9D9CA] sm:rounded-full sm:py-1">
        <FontAwesomeIcon icon={faCircleCheck} />
        <span>
          Timer stopped ({status === 'RESOLVED' ? 'Resolved' : 'Rejected'})
        </span>
        <span className="opacity-70">• Limit: {durationLabel}</span>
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
        <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-[#E9D9CA]/40 bg-[#F4721E] px-3 py-1.5 text-xs font-extrabold text-[#1B2433] shadow-sm sm:rounded-full sm:py-1">
          <FontAwesomeIcon icon={faTriangleExclamation} />
          <span>Escalated to Top-Level Authority</span>
          <span className="font-semibold opacity-80">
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
          className={`mt-2.5 inline-flex max-w-full flex-wrap items-center gap-2 rounded-2xl border px-3 py-1.5 text-xs font-bold sm:rounded-full sm:py-1 ${
            isUrgent
              ? 'border-[#F4721E] bg-[#F4721E] text-[#1B2433]'
              : 'border-[#F4721E]/60 bg-[#F4721E]/22 text-[#FFD6B9]'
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
        <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-2 rounded-2xl border border-[#F4721E]/45 bg-[#F4721E]/18 px-3 py-1.5 text-xs font-bold text-[#FFD6B9] sm:rounded-full sm:py-1">
          <FontAwesomeIcon icon={faClock} />
          <span className="tabular-nums">
            Admin Escalation Timer: {formatCountdown(remainingMiddleSec)}
          </span>
          <span className="font-medium opacity-75">(Set: {durationLabel})</span>
        </div>
      );
    }

    return (
      <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-[#E9D9CA]/25 bg-[#4D6080]/55 px-3 py-1.5 text-xs font-semibold text-[#E9D9CA] sm:rounded-full sm:py-1">
        <FontAwesomeIcon icon={faClock} />
        <span className="tabular-nums">
          Worker Window: {formatCountdown(remainingMiddleSec)} left
        </span>
        <span className="opacity-65">• Escalates if unresolved</span>
      </div>
    );
  }

  // Worker View
  const isEscalated = Boolean(
    timer.escalated || (Number.isFinite(middleMs) && nowMs >= middleMs)
  );

  if (isEscalated) {
    return (
      <div className="mt-2.5 inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-[#E9D9CA]/35 bg-[#F4721E] px-3 py-1.5 text-xs font-extrabold text-[#1B2433] sm:rounded-full sm:py-1">
        <FontAwesomeIcon icon={faTriangleExclamation} />
        <span>Escalated</span>
        <span className="font-semibold opacity-80">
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
      className={`mt-2.5 inline-flex max-w-full flex-wrap items-center gap-2 rounded-2xl border px-3 py-1.5 text-xs font-bold sm:rounded-full sm:py-1 ${
        isUrgent
          ? 'border-[#F4721E]/70 bg-[#F4721E]/24 text-[#FFD6B9]'
          : 'border-[#E9D9CA]/35 bg-[#E9D9CA]/16 text-[#F6EDE4]'
      }`}
    >
      <FontAwesomeIcon icon={faClock} />
      <span className="tabular-nums">
        Time Left: {formatCountdown(remainingSec)}
      </span>
      <span className="font-medium opacity-75">(Limit: {durationLabel})</span>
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
