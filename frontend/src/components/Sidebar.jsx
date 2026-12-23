import {
  faChevronLeft,
  faChevronRight,
  faUser,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useAuth } from '../store/AuthContext.jsx';
import {
  getNavigationForRole,
  getProfileRouteForRole,
} from '../utils/navigation.js';
import SidebarNavItem from './SidebarNavItem.jsx';

export default function Sidebar({
  open = false,
  onClose,
  collapsed = false,
  onToggleCollapse,
}) {
  const { user } = useAuth();
  const navItems = getNavigationForRole(user?.role);
  const profileRoute = getProfileRouteForRole(user?.role);

  const roleSubtitle =
    user?.role === 'ADMIN'
      ? 'Administrator Desk'
      : user?.role === 'WORKER'
        ? 'Worker Bench'
        : user?.role === 'STUDENT'
          ? 'Student Portal'
          : 'Maintenance Portal';

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-[#1B2433]/65 backdrop-blur-xs lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Dashboard Sidebar"
        className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-64 max-w-[85vw] shrink-0 flex-col border-r border-[#E9D9CA]/12 bg-gradient-to-b from-[#3F506C] to-[#36455E] transition-all duration-200 lg:static lg:h-full lg:max-w-none lg:translate-x-0 ${
          open ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        } ${collapsed ? 'lg:w-[76px]' : 'lg:w-64'}`}
      >
        <div
          className={`flex shrink-0 items-center justify-between border-b border-[#E9D9CA]/12 px-3.5 py-4 ${
            collapsed ? 'lg:flex-col lg:gap-2.5 lg:px-2' : ''
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="dcp-card-sand inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-xs font-extrabold tracking-tight text-[#1F2A3C]">
              DCP
            </span>
            <div className={`min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
              <p className="truncate text-sm font-extrabold text-[#F6EDE4]">
                DCP Portal
              </p>
              <p className="truncate text-[11px] font-medium text-[#E9D9CA]/65">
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
                className="dcp-btn-icon hidden h-8 w-8 items-center justify-center rounded-xl text-xs lg:inline-flex"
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
              className="dcp-btn-icon inline-flex h-8 w-8 items-center justify-center rounded-xl text-xs lg:hidden"
            >
              <FontAwesomeIcon icon={faXmark} />
            </button>
          </div>
        </div>

        <nav
          aria-label="Role Navigation"
          className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain p-3"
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

        {user && profileRoute && (
          <div className="shrink-0 border-t border-[#E9D9CA]/12 p-3">
            <SidebarNavItem
              to={profileRoute}
              label="Profile"
              icon={faUser}
              collapsed={collapsed}
              onClick={onClose}
            />
          </div>
        )}
      </aside>
    </>
  );
}
