import { faBars, faRightFromBracket } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext.jsx';
import AvatarCircle from './AvatarCircle.jsx';

export default function Header({ onToggleSidebar }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    const isAdmin = user?.role === 'ADMIN';
    await logout();
    navigate(isAdmin ? '/admin/login' : '/login', { replace: true });
  };

  const displayName =
    user?.role === 'ADMIN'
      ? 'Admin'
      : user
        ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email
        : '';

  return (
    <header className="shrink-0 border-b border-[#E9D9CA]/12 bg-[#4A5C7B]/65 backdrop-blur-sm">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-3.5 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Open navigation menu"
            className="dcp-btn-icon inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-sm lg:hidden"
          >
            <FontAwesomeIcon icon={faBars} />
          </button>

          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#F4721E] shadow-[0_0_10px_rgba(244,114,30,0.85)]" />
            <span className="text-xs font-bold tracking-[0.16em] text-[#E9D9CA]/80 uppercase">
              {user?.role || 'DCP'} Workspace
            </span>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2.5 sm:gap-3">
          {user && (
            <>
              <div className="dcp-surface-recessed hidden items-center gap-2.5 rounded-full py-1 pl-1 pr-3.5 sm:flex">
                <AvatarCircle
                  name={displayName}
                  size="xs"
                  toneIndex={
                    user.role === 'ADMIN' ? 1 : user.role === 'WORKER' ? 2 : 0
                  }
                  ringClass="ring-2 ring-[#E9D9CA]/45"
                />
                <span className="max-w-[140px] truncate text-xs font-bold text-[#F6EDE4]">
                  {user.role === 'ADMIN'
                    ? 'Admin'
                    : user.firstName || displayName}
                </span>
              </div>

              <button
                type="button"
                onClick={handleLogout}
                className="dcp-btn-icon inline-flex shrink-0 items-center gap-2 rounded-2xl px-3.5 py-2 text-xs font-bold text-[#E9D9CA]"
              >
                <FontAwesomeIcon icon={faRightFromBracket} />
                <span>Logout</span>
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
