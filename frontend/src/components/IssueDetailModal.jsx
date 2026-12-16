import { formatDateTime, formatRoomLabel } from '../utils/formatters.js';
import StatusBadge from './StatusBadge.jsx';

export default function IssueDetailModal({ issue, loading, onClose }) {
  if (!issue && !loading) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h3 className="text-base font-semibold text-slate-900">
            Complaint Details
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            Close
          </button>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-500">
            Loading complaint details...
          </div>
        ) : (
          <div className="space-y-5 p-5 text-sm">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-lg font-semibold text-slate-900">
                  {issue.title}
                </h4>
                <StatusBadge
                  status={issue.status}
                  workflowState={issue.workflowState}
                  escalation={issue.escalation}
                />
              </div>
              <p className="text-xs text-slate-400">ID: {issue.id}</p>
              {issue.description && (
                <p className="rounded-lg bg-slate-50 p-3 text-slate-700">
                  {issue.description}
                </p>
              )}
            </div>

            <div className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
              <div>
                <p className="text-xs font-medium text-slate-500">Room</p>
                <p className="text-slate-800">{formatRoomLabel(issue.room)}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Current Routing
                </p>
                <p className="text-slate-800">
                  {issue.worker
                    ? `${issue.worker.firstName} ${issue.worker.lastName} (${issue.worker.role || 'Worker'})`
                    : 'Routed to Admin'}
                </p>
              </div>
              {issue.student && (
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Reported By
                  </p>
                  <p className="text-slate-800">
                    {issue.student.firstName} {issue.student.lastName} (
                    {issue.student.email})
                  </p>
                </div>
              )}
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Escalation Status
                </p>
                <p className="text-slate-800">
                  Middle: {issue.escalation?.middleSent ? 'Sent' : 'Not sent'} |{' '}
                  Top: {issue.escalation?.topSent ? 'Sent' : 'Not sent'}
                </p>
              </div>
            </div>

            {issue.rejectionReason && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-semibold text-amber-800">
                  Worker Rejection Reason
                </p>
                <p className="text-amber-900">{issue.rejectionReason}</p>
              </div>
            )}

            {issue.adminRejectionReason && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
                <p className="text-xs font-semibold text-rose-800">
                  Admin Closure Reason
                </p>
                <p className="text-rose-900">{issue.adminRejectionReason}</p>
              </div>
            )}

            {issue.progressNote && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-700">
                  Latest Progress Note
                </p>
                <p className="text-slate-800">{issue.progressNote}</p>
              </div>
            )}

            {issue.resolutionNote && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-xs font-semibold text-emerald-800">
                  Resolution Note
                </p>
                <p className="text-emerald-900">{issue.resolutionNote}</p>
              </div>
            )}

            {issue.image?.url && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-500">
                  Attached Image
                </p>
                <img
                  src={issue.image.url}
                  alt="Complaint attachment"
                  className="max-h-64 rounded-lg border border-slate-200 object-contain"
                />
              </div>
            )}

            <div>
              <h5 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Complaint History
              </h5>
              {Array.isArray(issue.history) && issue.history.length > 0 ? (
                <ol className="space-y-2 border-l-2 border-slate-200 pl-4">
                  {issue.history.map((event) => (
                    <li key={event.id} className="relative">
                      <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-slate-400" />
                      <p className="font-medium text-slate-800">
                        {event.message || event.type}
                      </p>
                      <p className="text-xs text-slate-500">
                        {event.actorRole} • {formatDateTime(event.createdAt)}
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-slate-500">No history events yet.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
