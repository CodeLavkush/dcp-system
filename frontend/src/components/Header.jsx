import { faBars, faRightFromBracket } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext.jsx';

export default function Header({ onToggleSidebar }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    const isAdmin = user?.role === 'ADMIN';
    await logout();
    navigate(isAdmin ? '/admin/login' : '/login', { replace: true });
  };

  const displayName = user
    ? [user.firstName, user.lastName].filter(Boolean).join(' ') ||
      user.email ||
      user.role
    : '';

  return (
    <header className="shrink-0 border-b border-slate-200 bg-white">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4 sm:py-3">
        <div className="flex min-w-[180px] flex-1 items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Open navigation menu"
            className="shrink-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 lg:hidden"
          >
            <FontAwesomeIcon icon={faBars} />
          </button>

          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">
              Digital Complaint &amp; Escalation Portal
            </p>
            <p className="truncate text-[11px] text-slate-500 sm:text-xs">
              Institutional Maintenance Management
            </p>
          </div>
        </div>

        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 sm:gap-3">
          {user && user.role !== 'ADMIN' && (
            <div className="min-w-0 text-right">
              <p className="max-w-[120px] truncate text-xs font-medium text-slate-800 sm:max-w-[220px]">
                {displayName}
              </p>
              <p className="max-w-[140px] truncate text-[11px] uppercase tracking-wide text-slate-500 sm:max-w-[220px]">
                {user.role}
                {user.workerRole ? ` • ${user.workerRole}` : ''}
              </p>
            </div>
          )}

          {user && (
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:px-3"
            >
              <FontAwesomeIcon icon={faRightFromBracket} />
              <span>Logout</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
