import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { authApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import { useAuth } from '../store/AuthContext.jsx';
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

  const { user, establishSession } = useAuth();
  const navigate = useNavigate();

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
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-2 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
            DCP
          </div>
          <h1 className="text-xl font-semibold text-slate-900">
            Digital Complaint Portal
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Sign in as Student or Worker
          </p>
        </div>

        <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
          {['STUDENT', 'WORKER'].map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => handleRoleChange(tab)}
              className={`rounded-md py-1.5 text-xs font-medium transition ${
                roleTab === tab
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {roleTab === 'STUDENT' && (
          <div className="mb-4 flex justify-center gap-4 text-xs">
            <button
              type="button"
              onClick={() => handleStudentModeChange('login')}
              className={`border-b-2 pb-1 font-medium ${
                studentMode === 'login'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500'
              }`}
            >
              Student Login
            </button>
            <button
              type="button"
              onClick={() => handleStudentModeChange('register')}
              className={`border-b-2 pb-1 font-medium ${
                studentMode === 'register'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500'
              }`}
            >
              Create Account
            </button>
          </div>
        )}

        <div className="mb-4">
          <AlertBanner message={error} onDismiss={() => setError('')} />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {roleTab === 'STUDENT' && studentMode === 'register' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="auth-first-name"
                    className="mb-1 block text-xs font-medium text-slate-700"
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
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                    placeholder="Aarav"
                  />
                </div>
                <div>
                  <label
                    htmlFor="auth-last-name"
                    className="mb-1 block text-xs font-medium text-slate-700"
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
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                    placeholder="Sharma"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label
                    htmlFor="auth-roll-no"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Roll No
                  </label>
                  <input
                    id="auth-roll-no"
                    type="number"
                    min="0"
                    value={rollNo}
                    onChange={(e) => setRollNo(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                    placeholder="101"
                  />
                </div>
                <div>
                  <label
                    htmlFor="auth-department"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Dept
                  </label>
                  <select
                    id="auth-department"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm focus:border-slate-900 focus:outline-none"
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
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Course
                  </label>
                  <select
                    id="auth-course"
                    value={course}
                    onChange={(e) => setCourse(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm focus:border-slate-900 focus:outline-none"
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
              className="mb-1 block text-xs font-medium text-slate-700"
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
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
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
              className="mb-1 block text-xs font-medium text-slate-700"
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
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {submitting
              ? 'Please wait...'
              : roleTab === 'STUDENT' && studentMode === 'register'
                ? 'Register & Continue'
                : `Sign In as ${roleTab}`}
          </button>
        </form>
      </div>
    </div>
  );
}
