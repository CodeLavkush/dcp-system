import {
  faPenToSquare,
  faRotateRight,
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
import ConfirmModal from '../components/ConfirmModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { WORKER_ROLES } from '../utils/constants.js';

export default function AdminWorkersPage() {
  const { toast } = useToast();
  const pageRef = useRef(null);

  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState('');
  const [busyKey, setBusyKey] = useState('');

  const [workerForm, setWorkerForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    role: 'ELECTRICIAN',
  });
  const [editingWorkerId, setEditingWorkerId] = useState('');
  const [editWorkerForm, setEditWorkerForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    role: 'ELECTRICIAN',
  });
  const [pendingDeleteWorker, setPendingDeleteWorker] = useState(null);
  const deletingWorkerRef = useRef(false);

  const loadWorkers = useCallback(async () => {
    setLoading(true);
    try {
      const workersData = await adminApi.listWorkers();
      setWorkers(workersData.workers || []);
    } catch (err) {
      toast.apiError(err, 'Failed to load workers');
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
    adminApi
      .listWorkers()
      .then((workersData) => {
        if (!active) return;
        setWorkers(workersData.workers || []);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load workers');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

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
      });
      setWorkerForm({
        firstName: '',
        lastName: '',
        email: '',
        password: '',
        role: 'ELECTRICIAN',
      });
      toast.success('Worker added successfully.');
      await loadWorkers();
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
        ...(editWorkerForm.password
          ? { password: editWorkerForm.password }
          : {}),
      });
      setEditingWorkerId('');
      toast.success('Worker updated successfully.');
      await loadWorkers();
    } catch (err) {
      toast.apiError(err, 'Failed to update worker');
    } finally {
      setBusyKey('');
    }
  };

  const handleDeleteWorker = (worker) => {
    if (deletingWorkerRef.current || busyKey) return;
    setFormError('');
    setPendingDeleteWorker(worker);
  };

  const cancelDeleteWorker = useCallback(() => {
    if (deletingWorkerRef.current) return;
    setPendingDeleteWorker(null);
  }, []);

  const confirmDeleteWorker = useCallback(async () => {
    const worker = pendingDeleteWorker;
    if (!worker?.id || deletingWorkerRef.current || busyKey) {
      return;
    }

    deletingWorkerRef.current = true;
    setFormError('');
    setBusyKey(`worker-${worker.id}`);
    try {
      await adminApi.deleteWorker(worker.id);
      if (editingWorkerId === worker.id) {
        setEditingWorkerId('');
      }
      setPendingDeleteWorker(null);
      toast.success('Worker removed.');
      await loadWorkers();
    } catch (err) {
      setPendingDeleteWorker(null);
      toast.apiError(err, 'Failed to remove worker');
    } finally {
      deletingWorkerRef.current = false;
      setBusyKey('');
    }
  }, [busyKey, editingWorkerId, loadWorkers, pendingDeleteWorker, toast]);

  return (
    <div ref={pageRef} className="space-y-5">
      <div className="gsap-stagger">
        <PageHeader
          title="Manage Workers"
          subtitle="Create, update, or remove maintenance staff accounts."
          actions={
            <button
              type="button"
              onClick={loadWorkers}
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
                          <p className="break-all text-[#E9D9CA]/65">{w.email}</p>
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
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        >
                          <option value="">None</option>
                          {WORKER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="dcp-btn-flame rounded-xl px-3 py-1.5 font-extrabold disabled:opacity-60"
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

      <ConfirmModal
        open={Boolean(pendingDeleteWorker)}
        title="Remove Worker"
        message="Are you sure you want to remove this worker? Any open assigned complaints will be routed to Admin."
        subject={
          pendingDeleteWorker
            ? `${pendingDeleteWorker.firstName} ${pendingDeleteWorker.lastName}${
                pendingDeleteWorker.role ? ` (${pendingDeleteWorker.role})` : ''
              }`
            : ''
        }
        subjectLabel="Worker"
        cancelLabel="Cancel"
        confirmLabel="Remove Worker"
        loadingLabel="Removing..."
        loading={
          Boolean(pendingDeleteWorker?.id) &&
          busyKey === `worker-${pendingDeleteWorker.id}`
        }
        onCancel={cancelDeleteWorker}
        onConfirm={confirmDeleteWorker}
      />
    </div>
  );
}
