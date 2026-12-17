import {
  faChevronLeft,
  faChevronRight,
  faUser,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useState } from 'react';
import { useAuth } from '../store/AuthContext.jsx';
import { getNavigationForRole } from '../utils/navigation.js';
import ProfileModal from './ProfileModal.jsx';
import SidebarNavItem from './SidebarNavItem.jsx';

export default function Sidebar({
  open = false,
  onClose,
  collapsed = false,
  onToggleCollapse,
}) {
  const { user } = useAuth();
  const [profileOpen, setProfileOpen] = useState(false);
  const navItems = getNavigationForRole(user?.role);

  const roleSubtitle =
    user?.role === 'ADMIN'
      ? 'Administrator Portal'
      : user?.role === 'WORKER'
        ? 'Worker Portal'
        : user?.role === 'STUDENT'
          ? 'Student Portal'
          : 'Maintenance Portal';

  const handleOpenProfile = () => {
    setProfileOpen(true);
    onClose?.();
  };

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Dashboard Sidebar"
        className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-64 max-w-[85vw] shrink-0 flex-col border-r border-slate-200 bg-white transition-all duration-200 lg:static lg:h-full lg:max-w-none lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'lg:w-16' : 'lg:w-64'}`}
      >
        <div
          className={`flex shrink-0 items-center justify-between border-b border-slate-200 px-3 py-3.5 ${
            collapsed ? 'lg:flex-col lg:gap-2 lg:px-2' : ''
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
              DCP
            </span>
            <div className={`min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
              <p className="truncate text-sm font-semibold text-slate-900">
                DCP Portal
              </p>
              <p className="truncate text-[11px] text-slate-500">
                {roleSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-expanded={!collapsed}
                title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="hidden rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 lg:inline-flex"
              >
                <FontAwesomeIcon
                  icon={collapsed ? faChevronRight : faChevronLeft}
                />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close sidebar"
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 lg:hidden"
            >
              <FontAwesomeIcon icon={faXmark} />
            </button>
          </div>
        </div>

        <nav
          aria-label="Role Navigation"
          className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2.5"
        >
          {navItems.map((item) => (
            <SidebarNavItem
              key={item.to}
              to={item.to}
              label={item.label}
              icon={item.icon}
              end={item.end}
              collapsed={collapsed}
              onClick={onClose}
            />
          ))}
        </nav>

        {user && (
          <div className="shrink-0 border-t border-slate-200 p-2.5">
            <button
              type="button"
              onClick={handleOpenProfile}
              aria-label="Profile"
              title={collapsed ? 'Profile' : undefined}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 ${
                collapsed ? 'lg:justify-center lg:px-2' : ''
              }`}
            >
              <FontAwesomeIcon icon={faUser} className="w-4 shrink-0" />
              <span className={collapsed ? 'lg:sr-only' : 'truncate'}>
                Profile
              </span>
            </button>
          </div>
        )}
      </aside>

      {profileOpen && user && (
        <ProfileModal
          initialUser={user}
          onClose={() => setProfileOpen(false)}
        />
      )}
    </>
  );
}
