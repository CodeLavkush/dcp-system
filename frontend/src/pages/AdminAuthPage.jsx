import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import gsap from 'gsap';
import { ArrowLeft, ArrowRight, KeyRound } from 'lucide-react';
import { authApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import BrandLogo from '../components/BrandLogo.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { ROLE_HOME_ROUTES } from '../utils/constants.js';
import { getApiErrorMessage } from '../utils/formatters.js';

export default function AdminAuthPage() {
  const [secretCode, setSecretCode] = useState('');
  const [adminId, setAdminId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const pageRef = useRef(null);

  const { user, establishSession } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (user) return undefined;
    const ctx = gsap.context(() => {
      animateEntrance(pageRef.current, '.gsap-admin-auth', {
        y: 26,
        stagger: 0.09,
        duration: 0.65,
      });
    }, pageRef);
    return () => ctx.revert();
  }, [user]);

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
    <div
      ref={pageRef}
      className="flex min-h-screen items-center justify-center px-3 py-6 sm:px-6 md:py-10"
    >
      <section className="gsap-admin-auth flex w-full max-w-md flex-col justify-between rounded-[36px] bg-gradient-to-b from-[#54698C] via-[#4D6080] to-[#3E4F6B] p-6 text-[#F6EDE4] shadow-[0_34px_70px_-20px_rgba(24,34,51,0.52)] ring-1 ring-[#E9D9CA]/18 sm:p-7">
        <div>
          <div className="mb-5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#F4721E] shadow-[0_0_10px_rgba(244,114,30,0.85)]" />
                <span className="text-[11px] font-bold tracking-[0.18em] text-[#E9D9CA]/75 uppercase">
                  DCP Portal
                </span>
              </div>
              <p className="mt-1 text-xs font-semibold text-[#E9D9CA]/75">
                Authorized Administrative Access
              </p>
            </div>

            <BrandLogo size="md" />
          </div>

          <div
            className="dcp-card-sand relative mb-6 overflow-hidden rounded-[28px] p-5 text-center"
            style={{ '--notch-bg': '#4D6080' }}
          >
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#4D6080] px-4 py-1 text-[11px] font-bold text-[#E9D9CA]">
              <KeyRound className="h-3.5 w-3.5 text-[#F4721E]" />
              Admin Credentials
            </span>

            <div className="dcp-ticket-divider my-3.5">
              <span className="dcp-ticket-notch-left" />
              <span className="dcp-ticket-notch-right" />
            </div>

            <h1 className="text-2xl font-extrabold text-[#1F2A3C]">
              Admin Portal Sign In
            </h1>
            <p className="mt-1 text-xs font-medium text-[#4D6080]">
              Authorized institutional administrators only
            </p>
          </div>

          <div className="mb-4">
            <AlertBanner message={error} onDismiss={() => setError('')} />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="admin-secret-code"
                className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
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
                className="dcp-input"
                placeholder="Enter admin secret code"
              />
            </div>

            <div>
              <label
                htmlFor="admin-id"
                className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
              >
                Admin ID{' '}
                <span className="font-normal text-[#E9D9CA]/55">
                  (optional)
                </span>
              </label>
              <input
                id="admin-id"
                type="text"
                autoComplete="off"
                value={adminId}
                onChange={(e) => setAdminId(e.target.value)}
                className="dcp-input"
                placeholder="UUID if multiple admins exist"
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="dcp-btn-flame inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3.5 text-sm font-extrabold disabled:opacity-60"
              >
                {submitting ? 'Please wait...' : 'Sign In as ADMIN'}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </div>
          </form>
        </div>

        <div className="mt-6 text-center">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E9D9CA]/75 transition hover:text-[#F6EDE4]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Student &amp; Worker Login
          </Link>
        </div>
      </section>
    </div>
  );
}
