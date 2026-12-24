import { Navigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext.jsx';
import { ROLE_HOME_ROUTES } from '../utils/constants.js';
import BrandLogo from './BrandLogo.jsx';

export default function ProtectedRoute({
  allowedRoles,
  unauthenticatedRedirect = '/login',
  children,
}) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4 md:p-5">
        <div className="dcp-shell flex w-full max-w-[1360px] flex-col items-center justify-center gap-3 p-10 text-center">
          <BrandLogo size="md" className="animate-pulse" />
          <p className="text-sm font-medium text-[#E9D9CA]/80">
            Loading session...
          </p>
        </div>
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
