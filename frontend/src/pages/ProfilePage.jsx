import { faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { authApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import AvatarCircle from '../components/AvatarCircle.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { getApiErrorMessage } from '../utils/formatters.js';

function ProfileField({ label, value, mono = false }) {
  return (
    <div className="dcp-surface-recessed min-w-0 rounded-2xl px-4 py-3">
      <p className="text-[11px] font-bold tracking-wider text-[#E9D9CA]/60 uppercase">
        {label}
      </p>
      <p
        className={`mt-1 break-all text-sm font-semibold text-[#F6EDE4] ${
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
  const pageRef = useRef(null);

  useEffect(() => {
    const ctx = gsap.context(() => {
      animateEntrance(pageRef.current, '.gsap-stagger', { stagger: 0.08 });
    }, pageRef);
    return () => ctx.revert();
  }, []);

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
    <div ref={pageRef} className="space-y-5">
      <div className="gsap-stagger">
        <PageHeader
          title="My Profile"
          subtitle="Authenticated account information and institutional role details."
          actions={
            <button
              type="button"
              disabled={loading}
              onClick={handleRefresh}
              className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold disabled:opacity-50"
            >
              <FontAwesomeIcon icon={faRotateRight} />
              <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
            </button>
          }
        />
      </div>

      <AlertBanner
        type="error"
        message={error}
        onDismiss={() => setError('')}
      />

      <section className="gsap-stagger dcp-card-slate space-y-5 rounded-[32px] p-5 sm:p-6">
        <div
          className="dcp-card-sand relative flex flex-wrap items-center gap-4 overflow-hidden rounded-[26px] p-5"
          style={{ '--notch-bg': '#435572' }}
        >
          <AvatarCircle
            name={fullName}
            size="xl"
            toneIndex={role === 'ADMIN' ? 1 : role === 'WORKER' ? 2 : 0}
            ringClass="ring-4 ring-[#4D6080]"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-extrabold text-[#1F2A3C]">
              {fullName}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-full bg-[#4D6080] px-3 py-0.5 text-[11px] font-bold tracking-wide text-[#E9D9CA] uppercase">
                {role}
              </span>
              {currentProfile?.workerRole && (
                <span className="inline-flex items-center rounded-full bg-[#F4721E] px-3 py-0.5 text-[11px] font-bold tracking-wide text-[#1B2433] uppercase">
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
            <p className="dcp-surface-recessed rounded-2xl px-4 py-3 text-xs text-[#E9D9CA]/75">
              Admin accounts authenticate with an institutional secret code and
              do not store separate name or email fields.
            </p>
          </div>
        )}

        <p className="text-[11px] font-medium text-[#E9D9CA]/45">
          Read-only account summary from{' '}
          <span className="font-mono">/auth/me</span>
        </p>
      </section>
    </div>
  );
}
