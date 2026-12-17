import { faArrowLeft, faArrowRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';

export default function PaginationBar({
  pagination,
  loading = false,
  onPageChange,
}) {
  if (!pagination || pagination.total === 0) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
      <span>
        Page {pagination.page} of {pagination.totalPages} ({pagination.total}{' '}
        total)
      </span>

      {pagination.totalPages > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || !pagination.hasPrevPage}
            onClick={() => onPageChange(pagination.page - 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faArrowLeft} />
            <span>Previous</span>
          </button>
          <button
            type="button"
            disabled={loading || !pagination.hasNextPage}
            onClick={() => onPageChange(pagination.page + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <span>Next</span>
            <FontAwesomeIcon icon={faArrowRight} />
          </button>
        </div>
      )}
    </div>
  );
}
