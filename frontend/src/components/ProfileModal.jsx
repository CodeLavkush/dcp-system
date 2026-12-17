import { faRotateRight, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { authApi } from '../api/endpoints.js';
import { getApiErrorMessage } from '../utils/formatters.js';
import { lockBodyScroll } from '../utils/scrollLock.js';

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

export default function ProfileModal({ initialUser, onClose }) {
  const [profile, setProfile] = useState(initialUser);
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

  useEffect(() => {
    const unlock = lockBodyScroll();
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      unlock();
    };
  }, [onClose]);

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

  const role = profile?.role || '';
  const fullName =
    role === 'ADMIN'
      ? 'Institutional Administrator'
      : [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') ||
        profile?.email ||
        'User Profile';

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="User Profile"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-lg min-w-0 flex-col overflow-hidden rounded-xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5 sm:py-4">
          <h2 className="text-base font-semibold text-slate-900">My Profile</h2>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <FontAwesomeIcon icon={faRotateRight} />
              <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <FontAwesomeIcon icon={faXmark} />
              <span>Close</span>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
            >
              {error}
            </div>
          )}

          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:gap-3.5 sm:p-4">
            <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white">
              {getInitials(profile)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-semibold text-slate-900">
                {fullName}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-slate-700">
                  {role}
                </span>
                {profile?.workerRole && (
                  <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-sky-700">
                    {profile.workerRole}
                  </span>
                )}
              </div>
            </div>
          </div>

          {role === 'STUDENT' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ProfileField label="First Name" value={profile.firstName} />
              <ProfileField label="Last Name" value={profile.lastName} />
              <ProfileField label="Email" value={profile.email} />
              <ProfileField
                label="Roll Number"
                value={
                  profile.rollNo !== null &&
                  profile.rollNo !== undefined &&
                  profile.rollNo > 0
                    ? String(profile.rollNo)
                    : 'Not set'
                }
              />
              <ProfileField
                label="Department"
                value={profile.department || 'Not specified'}
              />
              <ProfileField
                label="Course"
                value={profile.course || 'Not specified'}
              />
              <div className="min-w-0 sm:col-span-2">
                <ProfileField label="Student ID" value={profile.id} mono />
              </div>
            </div>
          )}

          {role === 'WORKER' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ProfileField label="First Name" value={profile.firstName} />
              <ProfileField label="Last Name" value={profile.lastName} />
              <ProfileField label="Email" value={profile.email} />
              <ProfileField
                label="Specialty / Role"
                value={profile.workerRole || 'Staff'}
              />
              <div className="min-w-0 sm:col-span-2">
                <ProfileField label="Worker ID" value={profile.id} mono />
              </div>
              {profile.adminId && (
                <div className="min-w-0 sm:col-span-2">
                  <ProfileField
                    label="Assigned Admin ID"
                    value={profile.adminId}
                    mono
                  />
                </div>
              )}
            </div>
          )}

          {role === 'ADMIN' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <ProfileField label="Account Role" value={profile.role} />
                <ProfileField label="Admin ID" value={profile.id} mono />
              </div>
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                Admin accounts authenticate with an institutional secret code
                and do not store separate name or email fields.
              </p>
            </div>
          )}

          <p className="text-[11px] text-slate-400">
            Read-only account summary from{' '}
            <span className="font-mono">/auth/me</span>
          </p>
        </div>
      </div>
    </div>,
    document.body
  );
}
