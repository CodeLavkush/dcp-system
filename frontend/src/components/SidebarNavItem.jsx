import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { NavLink } from 'react-router-dom';

export default function SidebarNavItem({
  to,
  label,
  icon,
  end = false,
  collapsed = false,
  onClick,
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      aria-label={label}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        `group flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-semibold transition ${
          collapsed ? 'lg:justify-center lg:px-2' : ''
        } ${
          isActive
            ? 'dcp-btn-flame font-bold text-[#1B2433]'
            : 'text-[#E9D9CA]/78 hover:bg-[#4D6080]/70 hover:text-[#FFFFFF]'
        }`
      }
    >
      {icon && <FontAwesomeIcon icon={icon} className="w-4 shrink-0" />}
      <span className={collapsed ? 'lg:sr-only' : 'truncate'}>{label}</span>
    </NavLink>
  );
}
