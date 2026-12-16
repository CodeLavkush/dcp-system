import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext.jsx';

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const backendUrl =
    import.meta.env.VITE_BACKEND_URL !== undefined
      ? import.meta.env.VITE_BACKEND_URL
      : 'http://localhost:5000';

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const displayName =
    user?.role === 'ADMIN'
      ? `Admin (${user.id.slice(0, 8)})`
      : user
        ? `${user.firstName} ${user.lastName}`
        : '';

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
            DCP
          </span>
          <div>
            <p className="text-sm font-semibold text-slate-900">
              Digital Complaint &amp; Escalation Portal
            </p>
            <p className="text-xs text-slate-500">
              Institutional Maintenance Management
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <a
            href={`${backendUrl}/api-docs`}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            API Docs
          </a>

          {user && (
            <>
              <div className="hidden text-right sm:block">
                <p className="text-xs font-medium text-slate-800">
                  {displayName}
                </p>
                <p className="text-[11px] uppercase tracking-wide text-slate-500">
                  {user.role}
                  {user.workerRole ? ` • ${user.workerRole}` : ''}
                </p>
              </div>
              <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700 sm:hidden">
                {user.role}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Logout
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
