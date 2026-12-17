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
        `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
          collapsed ? 'lg:justify-center lg:px-2' : ''
        } ${
          isActive
            ? 'bg-slate-900 text-white'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`
      }
    >
      {icon && <FontAwesomeIcon icon={icon} className="w-4 shrink-0" />}
      <span className={collapsed ? 'lg:sr-only' : 'truncate'}>{label}</span>
    </NavLink>
  );
}
