import { faArrowLeft, faArrowRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';

export default function PaginationBar({
  pagination,
  loading = false,
  onPageChange,
}) {
  if (!pagination || pagination.total === 0) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E9D9CA]/12 pt-3.5 text-xs font-medium text-[#E9D9CA]/75">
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
            className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold disabled:opacity-45"
          >
            <FontAwesomeIcon icon={faArrowLeft} />
            <span>Previous</span>
          </button>
          <button
            type="button"
            disabled={loading || !pagination.hasNextPage}
            onClick={() => onPageChange(pagination.page + 1)}
            className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold disabled:opacity-45"
          >
            <span>Next</span>
            <FontAwesomeIcon icon={faArrowRight} />
          </button>
        </div>
      )}
    </div>
  );
}
