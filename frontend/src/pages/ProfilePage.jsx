import { faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { authApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { getApiErrorMessage } from '../utils/formatters.js';

function getInitials(profile) {
  if (!profile) return 'U';
  if (profile.role === 'ADMIN') return 'AD';
  const first = profile.firstName?.[0] || '';
  const last = profile.lastName?.[0] || '';
  const initials = `${first}${last}`.toUpperCase();
  return initials || profile.email?.[0]?.toUpperCase() || 'U';
}

function ProfileField({ label, value, mono = false }) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p
        className={`mt-0.5 break-all text-sm text-slate-900 ${
          mono ? 'font-mono text-xs' : ''
        }`}
      >
        {value ?? '—'}
      </p>
    </div>
  );
}

export default function ProfilePage() {
  const { user } = useAuth();
  const [profile, setProfile] = useState(user);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    authApi
      .me()
      .then((data) => {
        if (!active) return;
        if (data?.user) {
          setProfile(data.user);
        }
      })
      .catch((err) => {
        if (active) {
          setError(getApiErrorMessage(err, 'Failed to refresh profile'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleRefresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await authApi.me();
      if (data?.user) {
        setProfile(data.user);
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to refresh profile'));
    } finally {
      setLoading(false);
    }
  }, []);

  const currentProfile = profile || user;
  const role = currentProfile?.role || '';
  const fullName =
    role === 'ADMIN'
      ? 'Institutional Administrator'
      : [currentProfile?.firstName, currentProfile?.lastName]
          .filter(Boolean)
          .join(' ') ||
        currentProfile?.email ||
        'User Profile';

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Profile"
        subtitle="View your authenticated account information and role details."
        actions={
          <button
            type="button"
            disabled={loading}
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faRotateRight} />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        }
      />

      <AlertBanner
        type="error"
        message={error}
        onDismiss={() => setError('')}
      />

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:gap-3.5 sm:p-4">
          <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white">
            {getInitials(currentProfile)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-semibold text-slate-900">
              {fullName}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-slate-700">
                {role}
              </span>
              {currentProfile?.workerRole && (
                <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-sky-700">
                  {currentProfile.workerRole}
                </span>
              )}
            </div>
          </div>
        </div>

        {role === 'STUDENT' && currentProfile && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ProfileField label="First Name" value={currentProfile.firstName} />
            <ProfileField label="Last Name" value={currentProfile.lastName} />
            <ProfileField label="Email" value={currentProfile.email} />
            <ProfileField
              label="Roll Number"
              value={
                currentProfile.rollNo !== null &&
                currentProfile.rollNo !== undefined &&
                currentProfile.rollNo > 0
                  ? String(currentProfile.rollNo)
                  : 'Not set'
              }
            />
            <ProfileField
              label="Department"
              value={currentProfile.department || 'Not specified'}
            />
            <ProfileField
              label="Course"
              value={currentProfile.course || 'Not specified'}
            />
            <div className="min-w-0 sm:col-span-2">
              <ProfileField label="Student ID" value={currentProfile.id} mono />
            </div>
          </div>
        )}

        {role === 'WORKER' && currentProfile && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ProfileField label="First Name" value={currentProfile.firstName} />
            <ProfileField label="Last Name" value={currentProfile.lastName} />
            <ProfileField label="Email" value={currentProfile.email} />
            <ProfileField
              label="Specialty / Role"
              value={currentProfile.workerRole || 'Staff'}
            />
            <div className="min-w-0 sm:col-span-2">
              <ProfileField label="Worker ID" value={currentProfile.id} mono />
            </div>
            {currentProfile.adminId && (
              <div className="min-w-0 sm:col-span-2">
                <ProfileField
                  label="Assigned Admin ID"
                  value={currentProfile.adminId}
                  mono
                />
              </div>
            )}
          </div>
        )}

        {role === 'ADMIN' && currentProfile && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ProfileField label="Account Role" value={currentProfile.role} />
              <ProfileField label="Admin ID" value={currentProfile.id} mono />
            </div>
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Admin accounts authenticate with an institutional secret code and
              do not store separate name or email fields.
            </p>
          </div>
        )}

        <p className="text-[11px] text-slate-400">
          Read-only account summary from{' '}
          <span className="font-mono">/auth/me</span>
        </p>
      </section>
    </div>
  );
}
