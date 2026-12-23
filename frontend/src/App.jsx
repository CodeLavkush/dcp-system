import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import DashboardLayout from './components/DashboardLayout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import ToastContainer from './components/ToastContainer.jsx';
import { AuthProvider, useAuth } from './store/AuthContext.jsx';
import { ToastProvider } from './store/ToastContext.jsx';
import { ROLE_HOME_ROUTES } from './utils/constants.js';

const AuthPage = lazy(() => import('./pages/AuthPage.jsx'));
const AdminAuthPage = lazy(() => import('./pages/AdminAuthPage.jsx'));

const AdminOverviewPage = lazy(() => import('./pages/AdminOverviewPage.jsx'));
const AdminComplaintsPage = lazy(
  () => import('./pages/AdminComplaintsPage.jsx')
);
const AdminWorkersPage = lazy(() => import('./pages/AdminWorkersPage.jsx'));
const AdminRoomsPage = lazy(() => import('./pages/AdminRoomsPage.jsx'));
const AdminEscalationPage = lazy(
  () => import('./pages/AdminEscalationPage.jsx')
);

const StudentDashboard = lazy(() => import('./pages/StudentDashboard.jsx'));
const StudentReportIssuePage = lazy(
  () => import('./pages/StudentReportIssuePage.jsx')
);
const StudentComplaintsPage = lazy(
  () => import('./pages/StudentComplaintsPage.jsx')
);

const WorkerOverviewPage = lazy(() => import('./pages/WorkerOverviewPage.jsx'));
const WorkerDashboard = lazy(() => import('./pages/WorkerDashboard.jsx'));
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx'));

function PageLoader({ label = 'Loading...' }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4 md:p-5">
      <div className="dcp-shell flex w-full max-w-[1360px] flex-col items-center justify-center gap-3 p-10 text-center">
        <span className="inline-flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl bg-[#E9D9CA] text-sm font-extrabold text-[#1F2A3C]">
          DCP
        </span>
        <p className="text-sm font-medium text-[#E9D9CA]/80">{label}</p>
      </div>
    </div>
  );
}

function RootRedirect() {
  const { user, loading } = useAuth();

  if (loading) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace />;

  return <Navigate to={ROLE_HOME_ROUTES[user.role] || '/login'} replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <ToastContainer />
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/" element={<RootRedirect />} />
              <Route path="/login" element={<AuthPage />} />
              <Route path="/admin/login" element={<AdminAuthPage />} />

              <Route
                path="/student"
                element={
                  <ProtectedRoute allowedRoles={['STUDENT']}>
                    <DashboardLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<StudentDashboard />} />
                <Route path="report-issue" element={<StudentReportIssuePage />} />
                <Route path="my-complaints" element={<StudentComplaintsPage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="*" element={<Navigate to="/student" replace />} />
              </Route>

              <Route
                path="/worker"
                element={
                  <ProtectedRoute allowedRoles={['WORKER']}>
                    <DashboardLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<WorkerOverviewPage />} />
                <Route path="complaints" element={<WorkerDashboard />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="*" element={<Navigate to="/worker" replace />} />
              </Route>

              <Route
                path="/admin"
                element={
                  <ProtectedRoute
                    allowedRoles={['ADMIN']}
                    unauthenticatedRedirect="/admin/login"
                  >
                    <DashboardLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<AdminOverviewPage />} />
                <Route path="complaints" element={<AdminComplaintsPage />} />
                <Route path="workers" element={<AdminWorkersPage />} />
                <Route path="rooms" element={<AdminRoomsPage />} />
                <Route path="escalation" element={<AdminEscalationPage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}