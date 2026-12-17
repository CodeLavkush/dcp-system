const STATUS_STYLES = {
  REVIEW: 'bg-amber-100 text-amber-800 border-amber-200',
  RESOLVED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-rose-100 text-rose-800 border-rose-200',
};

const WORKFLOW_STYLES = {
  ASSIGNED_TO_WORKER: 'bg-sky-50 text-sky-700 border-sky-200',
  ROUTED_TO_ADMIN: 'bg-purple-50 text-purple-700 border-purple-200',
  ACCEPTED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  IN_PROGRESS: 'bg-blue-50 text-blue-700 border-blue-200',
  ON_HOLD: 'bg-slate-100 text-slate-700 border-slate-200',
  RESOLVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
};

export function StatusBadge({ status, workflowState, escalation, viewerRole }) {
  const showEscalation = viewerRole === 'ADMIN';

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
          STATUS_STYLES[status] || 'bg-slate-100 text-slate-700 border-slate-200'
        }`}
      >
        {status}
      </span>

      {workflowState && workflowState !== status && (
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            WORKFLOW_STYLES[workflowState] ||
            'bg-slate-100 text-slate-700 border-slate-200'
          }`}
        >
          {workflowState.replaceAll('_', ' ')}
        </span>
      )}

      {showEscalation && escalation?.middleSent && (
        <span className="inline-flex items-center rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 text-xs font-medium text-orange-700">
          Middle Escalated
        </span>
      )}
      {showEscalation && escalation?.topSent && (
        <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">
          Top Escalated
        </span>
      )}
    </div>
  );
}

export default StatusBadge;
