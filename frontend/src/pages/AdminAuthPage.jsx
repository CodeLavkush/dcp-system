import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { authApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { ROLE_HOME_ROUTES } from '../utils/constants.js';
import { getApiErrorMessage } from '../utils/formatters.js';

export default function AdminAuthPage() {
  const [secretCode, setSecretCode] = useState('');
  const [adminId, setAdminId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const { user, establishSession } = useAuth();
  const navigate = useNavigate();

  if (user) {
    return <Navigate to={ROLE_HOME_ROUTES[user.role] || '/'} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!secretCode.trim()) {
      setError('Admin secret code is required.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await authApi.adminLogin({
        secretCode,
        ...(adminId.trim() ? { adminId: adminId.trim() } : {}),
      });

      if (!result?.user?.role) {
        throw new Error('Unexpected authentication response from server.');
      }

      establishSession(result);
      navigate(ROLE_HOME_ROUTES[result.user.role] || '/admin', {
        replace: true,
      });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Admin authentication failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-2 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
            DCP
          </div>
          <h1 className="text-xl font-semibold text-slate-900">
            Admin Portal Sign In
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Authorized institutional administrators only
          </p>
        </div>

        <div className="mb-4">
          <AlertBanner message={error} onDismiss={() => setError('')} />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="admin-secret-code"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Admin Secret Code
            </label>
            <input
              id="admin-secret-code"
              type="password"
              required
              autoComplete="current-password"
              value={secretCode}
              onChange={(e) => setSecretCode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              placeholder="Enter admin secret code"
            />
          </div>

          <div>
            <label
              htmlFor="admin-id"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Admin ID <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="admin-id"
              type="text"
              autoComplete="off"
              value={adminId}
              onChange={(e) => setAdminId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              placeholder="UUID if multiple admins exist"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {submitting ? 'Please wait...' : 'Sign In as ADMIN'}
          </button>
        </form>

        <div className="mt-4 text-center">
          <Link
            to="/login"
            className="text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            Student &amp; Worker Login
          </Link>
        </div>
      </div>
    </div>
  );
}
