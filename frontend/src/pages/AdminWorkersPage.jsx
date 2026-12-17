import {
  faPenToSquare,
  faRotateRight,
  faTrash,
  faUserPlus,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { WORKER_ROLES } from '../utils/constants.js';
import { getApiErrorMessage } from '../utils/formatters.js';

export default function AdminWorkersPage() {
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState({ type: 'error', message: '' });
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

  const loadWorkers = useCallback(async () => {
    setLoading(true);
    try {
      const workersData = await adminApi.listWorkers();
      setWorkers(workersData.workers || []);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load workers'),
      });
    } finally {
      setLoading(false);
    }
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
          setBanner({
            type: 'error',
            message: getApiErrorMessage(err, 'Failed to load workers'),
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleCreateWorker = async (e) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });

    if (!workerForm.firstName.trim() || !workerForm.lastName.trim()) {
      setBanner({
        type: 'error',
        message: 'Worker first name and last name are required.',
      });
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
      setBanner({ type: 'success', message: 'Worker added successfully.' });
      await loadWorkers();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to add worker'),
      });
    } finally {
      setBusyKey('');
    }
  };

  const startEditingWorker = (worker) => {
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
    setBanner({ type: 'error', message: '' });

    if (!editWorkerForm.firstName.trim() || !editWorkerForm.lastName.trim()) {
      setBanner({
        type: 'error',
        message: 'Worker first name and last name are required.',
      });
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
      setBanner({ type: 'success', message: 'Worker updated successfully.' });
      await loadWorkers();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to update worker'),
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleDeleteWorker = async (worker) => {
    const confirmed = window.confirm(
      `Remove worker ${worker.firstName} ${worker.lastName}? Any open assigned complaints will be routed to Admin.`
    );
    if (!confirmed) return;

    setBanner({ type: 'error', message: '' });
    setBusyKey(`worker-${worker.id}`);
    try {
      await adminApi.deleteWorker(worker.id);
      if (editingWorkerId === worker.id) {
        setEditingWorkerId('');
      }
      setBanner({ type: 'success', message: 'Worker removed.' });
      await loadWorkers();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to remove worker'),
      });
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Manage Workers"
        subtitle="Create, update, or remove maintenance staff accounts."
        actions={
          <button
            type="button"
            onClick={loadWorkers}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <FontAwesomeIcon icon={faRotateRight} />
            <span>Refresh</span>
          </button>
        }
      />

      <AlertBanner
        type={banner.type}
        message={banner.message}
        onDismiss={() => setBanner({ type: 'error', message: '' })}
      />

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <form
          onSubmit={handleCreateWorker}
          className="grid grid-cols-1 gap-2.5 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
        >
          <input
            type="text"
            required
            autoComplete="off"
            placeholder="First name"
            value={workerForm.firstName}
            onChange={(e) =>
              setWorkerForm({ ...workerForm, firstName: e.target.value })
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <input
            type="email"
            required
            autoComplete="off"
            placeholder="Email"
            value={workerForm.email}
            onChange={(e) =>
              setWorkerForm({ ...workerForm, email: e.target.value })
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <select
            aria-label="Worker role"
            value={workerForm.role}
            onChange={(e) =>
              setWorkerForm({ ...workerForm, role: e.target.value })
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            {WORKER_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={busyKey === 'create-worker'}
            className="inline-flex w-full min-w-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <FontAwesomeIcon icon={faUserPlus} />
            <span>
              {busyKey === 'create-worker' ? 'Adding...' : 'Add Worker'}
            </span>
          </button>
        </form>

        <div className="space-y-2">
          {loading ? (
            <p className="py-4 text-center text-xs text-slate-500">
              Loading workers...
            </p>
          ) : workers.length === 0 ? (
            <p className="text-xs text-slate-500">No workers added yet.</p>
          ) : (
            workers.map((w) => {
              const isBusy = busyKey === `worker-${w.id}`;
              return (
                <div
                  key={w.id}
                  className="rounded-lg border border-slate-200 px-3 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium text-slate-900">
                        {w.firstName} {w.lastName}{' '}
                        <span className="text-slate-500">
                          ({w.role || 'Staff'})
                        </span>
                      </p>
                      <p className="break-all text-slate-500">{w.email}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => startEditingWorker(w)}
                        className="inline-flex items-center gap-1 font-medium text-slate-700 hover:underline disabled:opacity-50"
                      >
                        <FontAwesomeIcon
                          icon={editingWorkerId === w.id ? faXmark : faPenToSquare}
                        />
                        <span>
                          {editingWorkerId === w.id ? 'Cancel' : 'Edit'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteWorker(w)}
                        className="inline-flex items-center gap-1 text-rose-600 hover:underline disabled:opacity-50"
                      >
                        <FontAwesomeIcon icon={faTrash} />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>

                  {editingWorkerId === w.id && (
                    <form
                      onSubmit={(e) => handleUpdateWorker(e, w.id)}
                      className="mt-2.5 grid grid-cols-1 gap-2 border-t border-slate-100 pt-2.5 sm:grid-cols-2"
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
                        className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded bg-slate-900 px-2.5 py-1 font-medium text-white disabled:opacity-60"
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
  );
}
