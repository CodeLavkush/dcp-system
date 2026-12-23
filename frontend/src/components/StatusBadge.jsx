const STATUS_STYLES = {
  REVIEW: 'bg-[#F4721E]/22 text-[#FFD6B9] border-[#F4721E]/55',
  RESOLVED: 'bg-[#E9D9CA] text-[#1F2A3C] border-[#E9D9CA]',
  REJECTED: 'bg-[#2E384B] text-[#FFB889] border-[#F4721E]/45',
};

const WORKFLOW_STYLES = {
  ASSIGNED_TO_WORKER: 'bg-[#5A7094]/45 text-[#F6EDE4] border-[#E9D9CA]/25',
  ROUTED_TO_ADMIN: 'bg-[#F4721E]/20 text-[#F6EDE4] border-[#F4721E]/45',
  ACCEPTED: 'bg-[#E9D9CA]/20 text-[#E9D9CA] border-[#E9D9CA]/35',
  IN_PROGRESS: 'bg-[#6A83AD]/45 text-white border-[#E9D9CA]/30',
  ON_HOLD: 'bg-[#35445D] text-[#DDD2C9] border-[#E9D9CA]/20',
  RESOLVED: 'bg-[#E9D9CA]/22 text-[#E9D9CA] border-[#E9D9CA]/40',
  REJECTED: 'bg-[#332B33] text-[#FFB889] border-[#F4721E]/35',
};

export function StatusBadge({ status, workflowState, escalation, viewerRole }) {
  const showEscalation = viewerRole === 'ADMIN';

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${
          STATUS_STYLES[status] ||
          'border-[#E9D9CA]/25 bg-[#3D4E69] text-[#E9D9CA]'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            status === 'RESOLVED' ? 'bg-[#4D6080]' : 'bg-[#F4721E]'
          }`}
        />
        {status}
      </span>

      {workflowState && workflowState !== status && (
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
            WORKFLOW_STYLES[workflowState] ||
            'border-[#E9D9CA]/20 bg-[#3D4E69] text-[#E9D9CA]'
          }`}
        >
          {workflowState.replaceAll('_', ' ')}
        </span>
      )}

      {showEscalation && escalation?.middleSent && (
        <span className="inline-flex items-center rounded-full border border-[#F4721E] bg-[#F4721E] px-2.5 py-0.5 text-[11px] font-bold text-[#1B2433]">
          Middle Escalated
        </span>
      )}
      {showEscalation && escalation?.topSent && (
        <span className="inline-flex items-center rounded-full border border-[#E9D9CA] bg-[#F4721E] px-2.5 py-0.5 text-[11px] font-extrabold text-[#1B2433] shadow-sm">
          Top Escalated
        </span>
      )}
    </div>
  );
}

export default StatusBadge;
