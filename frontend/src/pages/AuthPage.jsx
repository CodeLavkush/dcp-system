import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import gsap from 'gsap';
import { ArrowRight } from 'lucide-react';
import { authApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { animateEntrance, prefersReducedMotion } from '../utils/animations.js';
import {
  COURSES,
  DEPARTMENTS,
  ROLE_HOME_ROUTES,
} from '../utils/constants.js';
import { getApiErrorMessage } from '../utils/formatters.js';

export default function AuthPage() {
  const [roleTab, setRoleTab] = useState('STUDENT');
  const [studentMode, setStudentMode] = useState('login');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Login fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Registration fields
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [rollNo, setRollNo] = useState('');
  const [department, setDepartment] = useState('');
  const [course, setCourse] = useState('');

  const pageRef = useRef(null);
  const formRef = useRef(null);

  const { user, establishSession } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (user) return undefined;
    const ctx = gsap.context(() => {
      animateEntrance(pageRef.current, '.gsap-auth', {
        y: 26,
        stagger: 0.08,
        duration: 0.65,
      });
    }, pageRef);

    return () => ctx.revert();
  }, [user]);

  useEffect(() => {
    if (!formRef.current || prefersReducedMotion()) return;
    gsap.fromTo(
      formRef.current,
      { opacity: 0.35, y: 10 },
      {
        opacity: 1,
        y: 0,
        duration: 0.28,
        ease: 'power2.out',
        clearProps: 'transform',
      }
    );
  }, [roleTab, studentMode]);

  if (user) {
    return <Navigate to={ROLE_HOME_ROUTES[user.role] || '/'} replace />;
  }

  const resetFormFields = () => {
    setEmail('');
    setPassword('');
    setFirstName('');
    setLastName('');
    setRollNo('');
    setDepartment('');
    setCourse('');
  };

  const handleRoleChange = (nextRole) => {
    setRoleTab(nextRole);
    setStudentMode('login');
    resetFormFields();
    setError('');
  };

  const handleStudentModeChange = (nextMode) => {
    setStudentMode(nextMode);
    setPassword('');
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Email is required.');
      return;
    }

    if (roleTab === 'STUDENT' && studentMode === 'register') {
      if (!firstName.trim() || !lastName.trim()) {
        setError('First name and last name are required.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
    }

    setSubmitting(true);

    try {
      let result;
      if (roleTab === 'STUDENT') {
        if (studentMode === 'register') {
          result = await authApi.studentRegister({
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: trimmedEmail,
            password,
            ...(rollNo !== '' ? { rollNo: Number(rollNo) } : {}),
            ...(department ? { department } : {}),
            ...(course ? { course } : {}),
          });
        } else {
          result = await authApi.studentLogin({
            email: trimmedEmail,
            password,
          });
        }
      } else {
        result = await authApi.workerLogin({
          email: trimmedEmail,
          password,
        });
      }

      if (!result?.user?.role) {
        throw new Error('Unexpected authentication response from server.');
      }

      establishSession(result);
      navigate(ROLE_HOME_ROUTES[result.user.role] || '/', { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Authentication failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      ref={pageRef}
      className="flex min-h-screen items-center justify-center px-3 py-6 sm:px-6 md:py-10"
    >
      <section className="gsap-auth flex w-full max-w-md flex-col justify-between rounded-[36px] bg-gradient-to-b from-[#54698C] via-[#4D6080] to-[#3E4F6B] p-5 text-[#F6EDE4] shadow-[0_34px_70px_-20px_rgba(24,34,51,0.52)] ring-1 ring-[#E9D9CA]/18 sm:p-7">
        <div>
          <div className="mb-5 flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-[#F4721E] shadow-[0_0_10px_rgba(244,114,30,0.85)]" />
                <span className="text-[11px] font-bold tracking-[0.18em] text-[#E9D9CA]/75 uppercase">
                  DCP Portal
                </span>
              </div>
              <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-[#F6EDE4] sm:text-3xl">
                {roleTab === 'STUDENT' && studentMode === 'register'
                  ? 'Create Account'
                  : 'Sign In'}
              </h1>
            </div>

            <span className="dcp-card-sand inline-flex h-12 w-12 items-center justify-center rounded-2xl text-sm font-extrabold text-[#1F2A3C]">
              DCP
            </span>
          </div>

          <div
            className="dcp-card-sand relative mb-5 overflow-hidden rounded-[26px] px-5 py-4"
            style={{ '--notch-bg': '#4D6080' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-[#4D6080] px-3.5 py-1 text-[11px] font-bold text-[#E9D9CA]">
                Access Pass
              </span>
              <span className="text-xs font-bold text-[#4D6080]">
                {roleTab}
              </span>
            </div>

            <div className="dcp-ticket-divider my-3">
              <span className="dcp-ticket-notch-left" />
              <span className="dcp-ticket-notch-right" />
            </div>

            <div className="grid grid-cols-2 gap-1.5 rounded-full bg-[#4D6080] p-1.5 shadow-inner">
              {['STUDENT', 'WORKER'].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => handleRoleChange(tab)}
                  className={`rounded-full py-2 text-xs font-bold transition ${
                    roleTab === tab
                      ? 'bg-[#F4721E] text-[#1B2433] shadow-sm'
                      : 'text-[#E9D9CA]/80 hover:text-white'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {roleTab === 'STUDENT' && (
            <div className="dcp-surface-recessed mb-4 grid grid-cols-2 gap-1 rounded-full p-1">
              <button
                type="button"
                onClick={() => handleStudentModeChange('login')}
                className={`rounded-full py-2 text-xs font-bold transition ${
                  studentMode === 'login'
                    ? 'bg-[#E9D9CA] text-[#1F2A3C] shadow-sm'
                    : 'text-[#E9D9CA]/75 hover:text-[#F6EDE4]'
                }`}
              >
                Student Login
              </button>
              <button
                type="button"
                onClick={() => handleStudentModeChange('register')}
                className={`rounded-full py-2 text-xs font-bold transition ${
                  studentMode === 'register'
                    ? 'bg-[#E9D9CA] text-[#1F2A3C] shadow-sm'
                    : 'text-[#E9D9CA]/75 hover:text-[#F6EDE4]'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          <div className="mb-4">
            <AlertBanner message={error} onDismiss={() => setError('')} />
          </div>

          <form ref={formRef} onSubmit={handleSubmit} className="space-y-3.5">
            {roleTab === 'STUDENT' && studentMode === 'register' && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="auth-first-name"
                      className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
                    >
                      First Name
                    </label>
                    <input
                      id="auth-first-name"
                      type="text"
                      required
                      autoComplete="given-name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className="dcp-input"
                      placeholder="Aarav"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="auth-last-name"
                      className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
                    >
                      Last Name
                    </label>
                    <input
                      id="auth-last-name"
                      type="text"
                      required
                      autoComplete="family-name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className="dcp-input"
                      placeholder="Sharma"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="auth-roll-no"
                      className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
                    >
                      Roll No
                    </label>
                    <input
                      id="auth-roll-no"
                      type="number"
                      min="0"
                      value={rollNo}
                      onChange={(e) => setRollNo(e.target.value)}
                      className="dcp-input"
                      placeholder="101"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="auth-department"
                      className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
                    >
                      Dept
                    </label>
                    <select
                      id="auth-department"
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="dcp-input"
                    >
                      <option value="">None</option>
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="auth-course"
                      className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
                    >
                      Course
                    </label>
                    <select
                      id="auth-course"
                      value={course}
                      onChange={(e) => setCourse(e.target.value)}
                      className="dcp-input"
                    >
                      <option value="">None</option>
                      {COURSES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
              >
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="dcp-input"
                placeholder={
                  roleTab === 'WORKER'
                    ? 'electrician@dcp.local'
                    : 'student@dcp.local'
                }
              />
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1 block text-xs font-semibold text-[#E9D9CA]/85"
              >
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                autoComplete={
                  roleTab === 'STUDENT' && studentMode === 'register'
                    ? 'new-password'
                    : 'current-password'
                }
                minLength={studentMode === 'register' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="dcp-input"
                placeholder="••••••••"
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="dcp-btn-flame inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3.5 text-sm font-extrabold disabled:opacity-60"
              >
                {submitting
                  ? 'Please wait...'
                  : roleTab === 'STUDENT' && studentMode === 'register'
                    ? 'Register & Continue'
                    : `Sign In as ${roleTab}`}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </div>
          </form>
        </div>

        <p className="mt-6 text-center text-[11px] font-medium text-[#E9D9CA]/55">
          Institutional Maintenance &amp; Escalation Platform
        </p>
      </section>
    </div>
  );
}
