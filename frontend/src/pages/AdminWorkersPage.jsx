import {
  faPenToSquare,
  faPlus,
  faRotateRight,
  faTag,
  faTrash,
  faUserPlus,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { adminApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import AvatarCircle from '../components/AvatarCircle.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { WORKER_ROLES } from '../utils/constants.js';

export default function AdminWorkersPage() {
  const { toast } = useToast();
  const pageRef = useRef(null);

  const [workers, setWorkers] = useState([]);
  const [workTypes, setWorkTypes] = useState([]);
  const [newWorkTypeName, setNewWorkTypeName] = useState('');
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState('');
  const [busyKey, setBusyKey] = useState('');

  const [workerForm, setWorkerForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    role: 'ELECTRICIAN',
    workTypes: [],
  });
  const [editingWorkerId, setEditingWorkerId] = useState('');
  const [editWorkerForm, setEditWorkerForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    role: 'ELECTRICIAN',
    workTypes: [],
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [workersData, workTypesData] = await Promise.all([
        adminApi.listWorkers(),
        adminApi.listWorkTypes(),
      ]);
      setWorkers(workersData.workers || []);
      setWorkTypes(workTypesData.workTypes || []);
    } catch (err) {
      toast.apiError(err, 'Failed to load workers and work types');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const ctx = gsap.context(() => {
      animateEntrance(pageRef.current, '.gsap-stagger', { stagger: 0.065 });
    }, pageRef);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([adminApi.listWorkers(), adminApi.listWorkTypes()])
      .then(([workersData, workTypesData]) => {
        if (!active) return;
        setWorkers(workersData.workers || []);
        setWorkTypes(workTypesData.workTypes || []);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load workers and work types');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const customWorkTypes = workTypes.filter((wt) => !wt.isDefault);

  const handleCreateWorkType = async (e) => {
    e.preventDefault();
    const trimmed = newWorkTypeName.trim();
    if (trimmed.length < 2) {
      setFormError('Work type name must be at least 2 characters.');
      return;
    }

    setFormError('');
    setBusyKey('create-work-type');
    try {
      await adminApi.createWorkType({ name: trimmed });
      setNewWorkTypeName('');
      toast.success(`Work type "${trimmed}" added.`);
      await loadData();
    } catch (err) {
      toast.apiError(err, 'Failed to add work type');
    } finally {
      setBusyKey('');
    }
  };

  const handleDeleteWorkType = async (wt) => {
    setBusyKey(`wt-${wt.id}`);
    try {
      await adminApi.deleteWorkType(wt.id);
      setWorkerForm((prev) => ({
        ...prev,
        workTypes: prev.workTypes.filter((name) => name !== wt.name),
      }));
      toast.success(`Work type "${wt.name}" removed.`);
      await loadData();
    } catch (err) {
      toast.apiError(err, 'Failed to remove work type');
    } finally {
      setBusyKey('');
    }
  };

  const toggleCreateWorkType = (name) => {
    setWorkerForm((prev) => {
      const exists = prev.workTypes.includes(name);
      return {
        ...prev,
        workTypes: exists
          ? prev.workTypes.filter((item) => item !== name)
          : [...prev.workTypes, name],
      };
    });
  };

  const toggleEditWorkType = (name) => {
    setEditWorkerForm((prev) => {
      const exists = prev.workTypes.includes(name);
      return {
        ...prev,
        workTypes: exists
          ? prev.workTypes.filter((item) => item !== name)
          : [...prev.workTypes, name],
      };
    });
  };

  const handleCreateWorker = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!workerForm.firstName.trim() || !workerForm.lastName.trim()) {
      setFormError('Worker first name and last name are required.');
      return;
    }

    setBusyKey('create-worker');
    try {
      await adminApi.createWorker({
        firstName: workerForm.firstName.trim(),
        lastName: workerForm.lastName.trim(),
        email: workerForm.email.trim(),
        password: workerForm.password,
        role: workerForm.role,
        workTypes: workerForm.workTypes,
      });
      setWorkerForm({
        firstName: '',
        lastName: '',
        email: '',
        password: '',
        role: 'ELECTRICIAN',
        workTypes: [],
      });
      toast.success('Worker added successfully.');
      await loadData();
    } catch (err) {
      toast.apiError(err, 'Failed to add worker');
    } finally {
      setBusyKey('');
    }
  };

  const startEditingWorker = (worker) => {
    setFormError('');
    if (editingWorkerId === worker.id) {
      setEditingWorkerId('');
      return;
    }
    setEditingWorkerId(worker.id);
    setEditWorkerForm({
      firstName: worker.firstName || '',
      lastName: worker.lastName || '',
      email: worker.email || '',
      password: '',
      role: worker.role || '',
      workTypes: Array.isArray(worker.workTypes) ? worker.workTypes : [],
    });
  };

  const handleUpdateWorker = async (e, workerId) => {
    e.preventDefault();
    setFormError('');

    if (!editWorkerForm.firstName.trim() || !editWorkerForm.lastName.trim()) {
      setFormError('Worker first name and last name are required.');
      return;
    }

    setBusyKey(`worker-${workerId}`);
    try {
      await adminApi.updateWorker(workerId, {
        firstName: editWorkerForm.firstName.trim(),
        lastName: editWorkerForm.lastName.trim(),
        email: editWorkerForm.email.trim(),
        role: editWorkerForm.role || null,
        workTypes: editWorkerForm.workTypes,
        ...(editWorkerForm.password
          ? { password: editWorkerForm.password }
          : {}),
      });
      setEditingWorkerId('');
      toast.success('Worker updated successfully.');
      await loadData();
    } catch (err) {
      toast.apiError(err, 'Failed to update worker');
    } finally {
      setBusyKey('');
    }
  };

  const handleDeleteWorker = async (worker) => {
    const confirmed = window.confirm(
      `Remove worker ${worker.firstName} ${worker.lastName}? Any open assigned complaints will be routed to Admin.`
    );
    if (!confirmed) return;

    setFormError('');
    setBusyKey(`worker-${worker.id}`);
    try {
      await adminApi.deleteWorker(worker.id);
      if (editingWorkerId === worker.id) {
        setEditingWorkerId('');
      }
      toast.success('Worker removed.');
      await loadData();
    } catch (err) {
      toast.apiError(err, 'Failed to remove worker');
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div ref={pageRef} className="space-y-5">
      <div className="gsap-stagger">
        <PageHeader
          title="Manage Work Types & Workers"
          subtitle="Define maintenance work types and assign roles & work-type checkboxes to staff."
          actions={
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold disabled:opacity-60"
            >
              <FontAwesomeIcon icon={faRotateRight} />
              <span>Refresh</span>
            </button>
          }
        />
      </div>

      <AlertBanner message={formError} onDismiss={() => setFormError('')} />

      {/* Manage Work Types Card */}
      <section className="gsap-stagger dcp-card-slate rounded-[32px] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="inline-flex items-center gap-2 text-base font-extrabold text-[#F6EDE4]">
              <FontAwesomeIcon icon={faTag} className="text-[#F4721E]" />
              <span>Work Types Catalog</span>
            </h2>
            <p className="mt-0.5 text-xs text-[#E9D9CA]/65">
              Add specific issue types (e.g., Lift Fixing, Water Tap Fixing,
              Keyboard Fixing, Projector Fixing). &quot;Others&quot; is always
              available by default and routes to Admin.
            </p>
          </div>
        </div>

        <form
          onSubmit={handleCreateWorkType}
          className="mt-4 flex flex-col gap-2.5 sm:flex-row"
        >
          <input
            type="text"
            required
            minLength={2}
            maxLength={120}
            value={newWorkTypeName}
            onChange={(e) => setNewWorkTypeName(e.target.value)}
            placeholder="e.g. Lift Fixing, Water Tap Fixing, Keyboard Fixing..."
            className="dcp-input flex-1 !rounded-full"
          />
          <button
            type="submit"
            disabled={busyKey === 'create-work-type'}
            className="dcp-btn-flame inline-flex shrink-0 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-xs font-extrabold disabled:opacity-60"
          >
            <FontAwesomeIcon icon={faPlus} />
            <span>
              {busyKey === 'create-work-type' ? 'Adding...' : 'Add Work Type'}
            </span>
          </button>
        </form>

        <div className="mt-4 flex flex-wrap gap-2">
          {customWorkTypes.map((wt) => (
            <span
              key={wt.id}
              className="dcp-surface-recessed inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-bold text-[#F6EDE4]"
            >
              <span>{wt.name}</span>
              <button
                type="button"
                disabled={busyKey === `wt-${wt.id}`}
                onClick={() => handleDeleteWorkType(wt)}
                aria-label={`Delete ${wt.name}`}
                className="rounded-full p-0.5 text-[#FFBE94] transition hover:bg-[#F4721E]/25 disabled:opacity-50"
              >
                <FontAwesomeIcon icon={faXmark} className="text-[11px]" />
              </button>
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E9D9CA]/25 bg-[#4D6080]/55 px-3.5 py-1.5 text-xs font-bold text-[#E9D9CA]">
            <span>Others</span>
            <span className="text-[10px] opacity-70">(Default → Admin)</span>
          </span>
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-12">
        {/* Notched Sand Add Worker Card */}
        <section
          className="gsap-stagger dcp-card-sand relative overflow-hidden rounded-[32px] p-5 sm:p-6 xl:col-span-5"
          style={{ '--notch-bg': '#4B5E7E' }}
        >
          <span className="inline-flex rounded-full bg-[#4D6080] px-4 py-1.5 text-xs font-bold text-[#E9D9CA]">
            Add Staff Member
          </span>
          <div className="dcp-ticket-divider my-4">
            <span className="dcp-ticket-notch-left" />
            <span className="dcp-ticket-notch-right" />
          </div>

          <form onSubmit={handleCreateWorker} className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                required
                autoComplete="off"
                placeholder="First name"
                value={workerForm.firstName}
                onChange={(e) =>
                  setWorkerForm({ ...workerForm, firstName: e.target.value })
                }
                className="dcp-input-on-sand"
              />
              <input
                type="text"
                required
                autoComplete="off"
                placeholder="Last name"
                value={workerForm.lastName}
                onChange={(e) =>
                  setWorkerForm({ ...workerForm, lastName: e.target.value })
                }
                className="dcp-input-on-sand"
              />
            </div>
            <input
              type="email"
              required
              autoComplete="off"
              placeholder="Email address"
              value={workerForm.email}
              onChange={(e) =>
                setWorkerForm({ ...workerForm, email: e.target.value })
              }
              className="dcp-input-on-sand"
            />
            <input
              type="password"
              required
              autoComplete="new-password"
              minLength={8}
              placeholder="Password (min 8 chars)"
              value={workerForm.password}
              onChange={(e) =>
                setWorkerForm({ ...workerForm, password: e.target.value })
              }
              className="dcp-input-on-sand"
            />
            <select
              aria-label="Worker role"
              value={workerForm.role}
              onChange={(e) =>
                setWorkerForm({ ...workerForm, role: e.target.value })
              }
              className="dcp-input-on-sand"
            >
              {WORKER_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            {/* Work Type Checkboxes */}
            <div className="rounded-2xl border border-[#4D6080]/20 bg-white/50 p-3">
              <p className="mb-2 text-xs font-bold text-[#26344B]">
                Assign Work Types
              </p>
              {customWorkTypes.length === 0 ? (
                <p className="text-[11px] font-medium text-[#4D6080]">
                  Add work types above to assign them to this worker.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {customWorkTypes.map((wt) => {
                    const checked = workerForm.workTypes.includes(wt.name);
                    return (
                      <label
                        key={wt.id}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition ${
                          checked
                            ? 'border-[#F4721E] bg-[#4D6080] text-[#F6EDE4]'
                            : 'border-[#4D6080]/25 bg-white/75 text-[#26344B] hover:bg-white'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCreateWorkType(wt.name)}
                          className="accent-[#F4721E]"
                        />
                        <span>{wt.name}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-full bg-[#4D6080] p-1.5">
              <button
                type="submit"
                disabled={busyKey === 'create-worker'}
                className="dcp-btn-flame inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-extrabold disabled:opacity-60"
              >
                <FontAwesomeIcon icon={faUserPlus} />
                <span>
                  {busyKey === 'create-worker' ? 'Adding...' : 'Add Worker'}
                </span>
              </button>
            </div>
          </form>
        </section>

        {/* Workers Roster */}
        <section className="gsap-stagger dcp-card-slate space-y-3 rounded-[32px] p-5 sm:p-6 xl:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-[#F6EDE4]">
              Active Staff Roster ({workers.length})
            </h2>
          </div>

          <div className="space-y-2.5">
            {loading ? (
              <p className="py-8 text-center text-xs text-[#E9D9CA]/65">
                Loading workers...
              </p>
            ) : workers.length === 0 ? (
              <p className="dcp-surface-recessed rounded-2xl py-8 text-center text-xs text-[#E9D9CA]/65">
                No workers added yet.
              </p>
            ) : (
              workers.map((w, idx) => {
                const isBusy = busyKey === `worker-${w.id}`;
                return (
                  <div
                    key={w.id}
                    className="dcp-surface-recessed rounded-[22px] p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <AvatarCircle
                          name={`${w.firstName} ${w.lastName}`}
                          size="md"
                          toneIndex={idx}
                          ringClass="ring-2 ring-[#E9D9CA]/28"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-bold text-[#F6EDE4]">
                            {w.firstName} {w.lastName}{' '}
                            <span className="ml-1 inline-flex rounded-full bg-[#4D6080] px-2 py-0.5 text-[10px] font-bold text-[#E9D9CA]">
                              {w.role || 'Staff'}
                            </span>
                          </p>
                          <p className="break-all text-[#E9D9CA]/65">
                            {w.email}
                          </p>
                          {Array.isArray(w.workTypes) &&
                            w.workTypes.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {w.workTypes.map((wt) => (
                                  <span
                                    key={wt}
                                    className="inline-flex rounded-full border border-[#F4721E]/45 bg-[#F4721E]/18 px-2.5 py-0.5 text-[10px] font-bold text-[#FFD6B9]"
                                  >
                                    {wt}
                                  </span>
                                ))}
                              </div>
                            )}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => startEditingWorker(w)}
                          className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold disabled:opacity-50"
                        >
                          <FontAwesomeIcon
                            icon={
                              editingWorkerId === w.id ? faXmark : faPenToSquare
                            }
                          />
                          <span>
                            {editingWorkerId === w.id ? 'Cancel' : 'Edit'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDeleteWorker(w)}
                          className="inline-flex items-center gap-1 rounded-full border border-[#F4721E]/50 px-3 py-1.5 font-semibold text-[#FFBE94] hover:bg-[#F4721E]/18 disabled:opacity-50"
                        >
                          <FontAwesomeIcon icon={faTrash} />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>

                    {editingWorkerId === w.id && (
                      <form
                        onSubmit={(e) => handleUpdateWorker(e, w.id)}
                        className="mt-3 grid grid-cols-1 gap-2 border-t border-[#E9D9CA]/12 pt-3 sm:grid-cols-2"
                      >
                        <input
                          type="text"
                          required
                          placeholder="First name"
                          value={editWorkerForm.firstName}
                          onChange={(e) =>
                            setEditWorkerForm({
                              ...editWorkerForm,
                              firstName: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        />
                        <input
                          type="text"
                          required
                          placeholder="Last name"
                          value={editWorkerForm.lastName}
                          onChange={(e) =>
                            setEditWorkerForm({
                              ...editWorkerForm,
                              lastName: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        />
                        <input
                          type="email"
                          required
                          placeholder="Email"
                          value={editWorkerForm.email}
                          onChange={(e) =>
                            setEditWorkerForm({
                              ...editWorkerForm,
                              email: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        />
                        <input
                          type="password"
                          autoComplete="new-password"
                          minLength={8}
                          placeholder="New password (optional)"
                          value={editWorkerForm.password}
                          onChange={(e) =>
                            setEditWorkerForm({
                              ...editWorkerForm,
                              password: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        />
                        <select
                          aria-label="Edit worker role"
                          value={editWorkerForm.role}
                          onChange={(e) =>
                            setEditWorkerForm({
                              ...editWorkerForm,
                              role: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs sm:col-span-2"
                        >
                          <option value="">None</option>
                          {WORKER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>

                        {customWorkTypes.length > 0 && (
                          <div className="space-y-1.5 rounded-xl border border-[#E9D9CA]/14 bg-[#2E3C52]/70 p-2.5 sm:col-span-2">
                            <p className="text-[11px] font-bold text-[#E9D9CA]/80">
                              Work Types
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {customWorkTypes.map((wt) => {
                                const checked =
                                  editWorkerForm.workTypes.includes(wt.name);
                                return (
                                  <label
                                    key={wt.id}
                                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                                      checked
                                        ? 'border-[#F4721E] bg-[#F4721E]/22 text-white'
                                        : 'border-[#E9D9CA]/18 bg-[#435572] text-[#E9D9CA]/80'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        toggleEditWorkType(wt.name)
                                      }
                                      className="accent-[#F4721E]"
                                    />
                                    <span>{wt.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={isBusy}
                          className="dcp-btn-flame rounded-xl px-3 py-1.5 font-extrabold disabled:opacity-60 sm:col-span-2"
                        >
                          {isBusy ? 'Saving...' : 'Save Worker'}
                        </button>
                      </form>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
