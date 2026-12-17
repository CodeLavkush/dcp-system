import { Navigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext.jsx';
import { ROLE_HOME_ROUTES } from '../utils/constants.js';

export default function ProtectedRoute({
  allowedRoles,
  unauthenticatedRedirect = '/login',
  children,
}) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading session...
      </div>
    );
  }

  if (!user) {
    return <Navigate to={unauthenticatedRedirect} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to={ROLE_HOME_ROUTES[user.role] || '/login'} replace />;
  }

  return children;
}
