import {
  faChartPie,
  faClipboardList,
  faDoorOpen,
  faFileCirclePlus,
  faSliders,
  faUsers,
  faWrench,
} from '@fortawesome/free-solid-svg-icons';

export const ROLE_NAV_ITEMS = {
  ADMIN: [
    {
      label: 'Overview',
      to: '/admin',
      end: true,
      icon: faChartPie,
    },
    {
      label: 'Complaints',
      to: '/admin/complaints',
      icon: faClipboardList,
    },
    {
      label: 'Workers',
      to: '/admin/workers',
      icon: faUsers,
    },
    {
      label: 'Rooms',
      to: '/admin/rooms',
      icon: faDoorOpen,
    },
    {
      label: 'Escalation Settings',
      to: '/admin/escalation',
      icon: faSliders,
    },
  ],
  STUDENT: [
    {
      label: 'Overview',
      to: '/student',
      end: true,
      icon: faChartPie,
    },
    {
      label: 'Report an Issue',
      to: '/student/report-issue',
      icon: faFileCirclePlus,
    },
    {
      label: 'My Complaints',
      to: '/student/my-complaints',
      icon: faClipboardList,
    },
  ],
  WORKER: [
    {
      label: 'Overview',
      to: '/worker',
      end: true,
      icon: faChartPie,
    },
    {
      label: 'Assigned Complaints',
      to: '/worker/complaints',
      icon: faWrench,
    },
  ],
};

export const ROLE_PROFILE_ROUTES = {
  ADMIN: '/admin/profile',
  STUDENT: '/student/profile',
  WORKER: '/worker/profile',
};

export function getNavigationForRole(role) {
  return ROLE_NAV_ITEMS[role] || [];
}

export function getProfileRouteForRole(role) {
  return ROLE_PROFILE_ROUTES[role] || '';
}
