import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import Navbar from '../components/Navbar.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import {
  BUILDING_TYPES,
  ISSUE_STATUSES,
  ROOM_TYPES,
  WORKER_ROLES,
} from '../utils/constants.js';
import {
  formatDurationSeconds,
  formatRoomLabel,
  getApiErrorMessage,
} from '../utils/formatters.js';

export default function AdminDashboard() {
  const [activeTab, setActiveTab] = useState('complaints');
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  // Overview & Complaints
  const [stats, setStats] = useState(null);
  const [issues, setIssues] = useState([]);
  const [loadingIssues, setLoadingIssues] = useState(true);
  const [issueStatus, setIssueStatus] = useState('');
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [escalatedOnly, setEscalatedOnly] = useState(false);
  const [rejectingIssueId, setRejectingIssueId] = useState('');
  const [adminRejectReason, setAdminRejectReason] = useState('');
  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Workers & Rooms
  const [workers, setWorkers] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [workerForm, setWorkerForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    role: 'ELECTRICIAN',
  });
  const [roomForm, setRoomForm] = useState({
    roomNo: '',
    roomType: 'CLASSROOM',
    floorNo: '1',
    buildingType: 'NEW',
  });
  const [editingRoomWorkersId, setEditingRoomWorkersId] = useState('');
  const [selectedRoomWorkerIds, setSelectedRoomWorkerIds] = useState([]);

  // Escalation Config
  const [escForm, setEscForm] = useState({
    middleLevel: '',
    topLevel: '',
    issueDuration: '86400',
  });

  const loadDashboardAndIssues = useCallback(async () => {
    setLoadingIssues(true);
    try {
      const [dashData, issuesData] = await Promise.all([
        adminApi.getDashboard(),
        adminApi.listIssues({
          ...(issueStatus ? { status: issueStatus } : {}),
          ...(unassignedOnly ? { unassignedOnly: true } : {}),
          ...(escalatedOnly ? { escalatedOnly: true } : {}),
          limit: 50,
        }),
      ]);
      setStats(dashData.stats);
      setIssues(issuesData.items || []);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load admin dashboard'),
      });
    } finally {
      setLoadingIssues(false);
    }
  }, [issueStatus, unassignedOnly, escalatedOnly]);

  const loadWorkersAndRooms = useCallback(async () => {
    try {
      const [workersData, roomsData] = await Promise.all([
        adminApi.listWorkers(),
        adminApi.listRooms(),
      ]);
      setWorkers(workersData.workers || []);
      setRooms(roomsData.rooms || []);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load workers and rooms'),
      });
    }
  }, []);

  const loadEscalationConfig = useCallback(async () => {
    try {
      const data = await adminApi.getEscalationConfig();
      if (data.config) {
        setEscForm({
          middleLevel: data.config.middleLevel || '',
          topLevel: data.config.topLevel || '',
          issueDuration: data.config.issueDuration
            ? String(data.config.issueDuration)
            : '86400',
        });
      }
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(
          err,
          'Failed to load escalation configuration'
        ),
      });
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      adminApi.getDashboard(),
      adminApi.listIssues({
        ...(issueStatus ? { status: issueStatus } : {}),
        ...(unassignedOnly ? { unassignedOnly: true } : {}),
        ...(escalatedOnly ? { escalatedOnly: true } : {}),
        limit: 50,
      }),
    ])
      .then(([dashData, issuesData]) => {
        if (!active) return;
        setStats(dashData.stats);
        setIssues(issuesData.items || []);
      })
      .catch((err) => {
        if (active) {
          setBanner({
            type: 'error',
            message: getApiErrorMessage(err, 'Failed to load admin dashboard'),
          });
        }
      })
      .finally(() => {
        if (active) setLoadingIssues(false);
      });

    return () => {
      active = false;
    };
  }, [issueStatus, unassignedOnly, escalatedOnly]);

  useEffect(() => {
    let active = true;
    if (activeTab === 'resources') {
      Promise.all([adminApi.listWorkers(), adminApi.listRooms()])
        .then(([workersData, roomsData]) => {
          if (!active) return;
          setWorkers(workersData.workers || []);
          setRooms(roomsData.rooms || []);
        })
        .catch((err) => {
          if (active) {
            setBanner({
              type: 'error',
              message: getApiErrorMessage(
                err,
                'Failed to load workers and rooms'
              ),
            });
          }
        });
    } else if (activeTab === 'escalation') {
      adminApi
        .getEscalationConfig()
        .then((data) => {
          if (!active || !data.config) return;
          setEscForm({
            middleLevel: data.config.middleLevel || '',
            topLevel: data.config.topLevel || '',
            issueDuration: data.config.issueDuration
              ? String(data.config.issueDuration)
              : '86400',
          });
        })
        .catch((err) => {
          if (active) {
            setBanner({
              type: 'error',
              message: getApiErrorMessage(
                err,
                'Failed to load escalation configuration'
              ),
            });
          }
        });
    }

    return () => {
      active = false;
    };
  }, [activeTab]);

  const handleResolveIssue = async (issueId) => {
    setBanner({ type: 'error', message: '' });
    try {
      await adminApi.resolveIssue(issueId);
      setBanner({ type: 'success', message: 'Complaint marked as resolved.' });
      loadDashboardAndIssues();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to resolve complaint'),
      });
    }
  };

  const handleRejectIssue = async (e, issueId) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });
    try {
      await adminApi.rejectIssue(issueId, { reason: adminRejectReason.trim() });
      setRejectingIssueId('');
      setAdminRejectReason('');
      setBanner({ type: 'success', message: 'Complaint closed as rejected.' });
      loadDashboardAndIssues();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to reject complaint'),
      });
    }
  };

  const handleCreateWorker = async (e) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });
    try {
      await adminApi.createWorker(workerForm);
      setWorkerForm({
        firstName: '',
        lastName: '',
        email: '',
        password: '',
        role: 'ELECTRICIAN',
      });
      setBanner({ type: 'success', message: 'Worker added successfully.' });
      loadWorkersAndRooms();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to add worker'),
      });
    }
  };

  const handleDeleteWorker = async (workerId) => {
    setBanner({ type: 'error', message: '' });
    try {
      await adminApi.deleteWorker(workerId);
      setBanner({ type: 'success', message: 'Worker removed.' });
      loadWorkersAndRooms();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to remove worker'),
      });
    }
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });
    try {
      await adminApi.createRoom({
        ...(roomForm.roomNo !== '' ? { roomNo: Number(roomForm.roomNo) } : {}),
        roomType: roomForm.roomType,
        floorNo: Number(roomForm.floorNo),
        buildingType: roomForm.buildingType || null,
      });
      setRoomForm({
        roomNo: '',
        roomType: 'CLASSROOM',
        floorNo: '1',
        buildingType: 'NEW',
      });
      setBanner({ type: 'success', message: 'Room created successfully.' });
      loadWorkersAndRooms();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to create room'),
      });
    }
  };

  const handleDeleteRoom = async (roomId) => {
    setBanner({ type: 'error', message: '' });
    try {
      await adminApi.deleteRoom(roomId);
      setBanner({ type: 'success', message: 'Room deleted.' });
      loadWorkersAndRooms();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to delete room'),
      });
    }
  };

  const toggleWorkerForRoom = (workerId) => {
    setSelectedRoomWorkerIds((prev) =>
      prev.includes(workerId)
        ? prev.filter((id) => id !== workerId)
        : [...prev, workerId]
    );
  };

  const saveRoomWorkers = async (roomId) => {
    setBanner({ type: 'error', message: '' });
    try {
      await adminApi.setRoomWorkers(roomId, selectedRoomWorkerIds);
      setEditingRoomWorkersId('');
      setBanner({
        type: 'success',
        message: 'Room worker assignments updated.',
      });
      loadWorkersAndRooms();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to update room workers'),
      });
    }
  };

  const handleSaveEscalationConfig = async (e) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });
    try {
      await adminApi.upsertEscalationConfig({
        middleLevel: escForm.middleLevel.trim(),
        topLevel: escForm.topLevel.trim(),
        issueDuration: Number(escForm.issueDuration),
      });
      setBanner({
        type: 'success',
        message: 'Escalation configuration saved.',
      });
      loadDashboardAndIssues();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to save escalation config'),
      });
    }
  };

  const openDetail = async (issueId) => {
    setDetailLoading(true);
    setDetailIssue(null);
    try {
      const detail = await adminApi.getIssueById(issueId);
      setDetailIssue(detail);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load complaint details'),
      });
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
        <AlertBanner
          type={banner.type}
          message={banner.message}
          onDismiss={() => setBanner({ type: 'error', message: '' })}
        />

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
            {[
              { id: 'complaints', label: 'Complaints & Overview' },
              { id: 'resources', label: 'Rooms & Workers' },
              { id: 'escalation', label: 'Escalation Settings' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              loadDashboardAndIssues();
              if (activeTab === 'resources') loadWorkersAndRooms();
              if (activeTab === 'escalation') loadEscalationConfig();
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Refresh
          </button>
        </div>

        {/* Tab 1: Complaints & Overview */}
        {activeTab === 'complaints' && (
          <div className="space-y-5">
            {stats && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: 'Total Issues', value: stats.totalIssues },
                  { label: 'Open (Review)', value: stats.openIssues },
                  { label: 'Routed to Admin', value: stats.routedToAdminOpen },
                  { label: 'Escalated Open', value: stats.escalatedOpen },
                  { label: 'Resolved', value: stats.resolvedIssues },
                  { label: 'Rooms / Workers', value: `${stats.totalRooms} / ${stats.totalWorkers}` },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl border border-slate-200 bg-white p-3.5"
                  >
                    <p className="text-[11px] font-medium text-slate-500">
                      {stat.label}
                    </p>
                    <p className="mt-1 text-xl font-semibold text-slate-900">
                      {stat.value}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">
                  All Institutional Complaints
                </h2>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={unassignedOnly}
                      onChange={(e) => setUnassignedOnly(e.target.checked)}
                    />
                    Routed to Admin
                  </label>

                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={escalatedOnly}
                      onChange={(e) => setEscalatedOnly(e.target.checked)}
                    />
                    Escalated Only
                  </label>

                  <select
                    value={issueStatus}
                    onChange={(e) => setIssueStatus(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="">All Statuses</option>
                    {ISSUE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                {loadingIssues ? (
                  <p className="py-6 text-center text-sm text-slate-500">
                    Loading complaints...
                  </p>
                ) : issues.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
                    No matching complaints.
                  </p>
                ) : (
                  issues.map((issue) => (
                    <article
                      key={issue.id}
                      className="rounded-lg border border-slate-200 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            {issue.title}
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {formatRoomLabel(issue.room)} •{' '}
                            {issue.student
                              ? `${issue.student.firstName} ${issue.student.lastName}`
                              : 'Student'}{' '}
                            •{' '}
                            {issue.worker
                              ? `Assigned: ${issue.worker.firstName} ${issue.worker.lastName}`
                              : 'Unassigned (Admin queue)'}
                          </p>
                        </div>
                        <StatusBadge
                          status={issue.status}
                          workflowState={issue.workflowState}
                          escalation={issue.escalation}
                        />
                      </div>

                      {issue.rejectionReason && (
                        <p className="mt-2 rounded bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
                          <strong>Worker Rejection:</strong>{' '}
                          {issue.rejectionReason}
                        </p>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openDetail(issue.id)}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Details &amp; History
                        </button>

                        {issue.status === 'REVIEW' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleResolveIssue(issue.id)}
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                            >
                              Resolve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setRejectingIssueId(
                                  rejectingIssueId === issue.id ? '' : issue.id
                                )
                              }
                              className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                            >
                              Close / Reject
                            </button>
                          </>
                        )}
                      </div>

                      {rejectingIssueId === issue.id && (
                        <form
                          onSubmit={(e) => handleRejectIssue(e, issue.id)}
                          className="mt-3 flex flex-wrap items-end gap-2 rounded-lg bg-rose-50 p-3"
                        >
                          <input
                            type="text"
                            required
                            minLength={3}
                            value={adminRejectReason}
                            onChange={(e) =>
                              setAdminRejectReason(e.target.value)
                            }
                            placeholder="Reason for closing/rejecting complaint..."
                            className="min-w-[220px] flex-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="submit"
                            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                          >
                            Confirm Close
                          </button>
                        </form>
                      )}
                    </article>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Rooms & Workers */}
        {activeTab === 'resources' && (
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Workers */}
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-semibold text-slate-900">
                Manage Workers
              </h2>

              <form
                onSubmit={handleCreateWorker}
                className="grid gap-2.5 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  placeholder="First name"
                  value={workerForm.firstName}
                  onChange={(e) =>
                    setWorkerForm({ ...workerForm, firstName: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Last name"
                  value={workerForm.lastName}
                  onChange={(e) =>
                    setWorkerForm({ ...workerForm, lastName: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="email"
                  required
                  placeholder="Email"
                  value={workerForm.email}
                  onChange={(e) =>
                    setWorkerForm({ ...workerForm, email: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  placeholder="Password (min 8 chars)"
                  value={workerForm.password}
                  onChange={(e) =>
                    setWorkerForm({ ...workerForm, password: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <select
                  value={workerForm.role}
                  onChange={(e) =>
                    setWorkerForm({ ...workerForm, role: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  {WORKER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  + Add Worker
                </button>
              </form>

              <div className="space-y-2">
                {workers.map((w) => (
                  <div
                    key={w.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-xs"
                  >
                    <div>
                      <p className="font-medium text-slate-900">
                        {w.firstName} {w.lastName}{' '}
                        <span className="text-slate-500">
                          ({w.role || 'Staff'})
                        </span>
                      </p>
                      <p className="text-slate-500">{w.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteWorker(w.id)}
                      className="text-rose-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                {workers.length === 0 && (
                  <p className="text-xs text-slate-500">No workers added yet.</p>
                )}
              </div>
            </section>

            {/* Rooms & Assignments */}
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-semibold text-slate-900">
                Manage Rooms &amp; Worker Assignments
              </h2>

              <form
                onSubmit={handleCreateRoom}
                className="grid gap-2.5 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
              >
                <input
                  type="number"
                  min="0"
                  placeholder="Room No (e.g. 101)"
                  value={roomForm.roomNo}
                  onChange={(e) =>
                    setRoomForm({ ...roomForm, roomNo: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  required
                  placeholder="Floor No"
                  value={roomForm.floorNo}
                  onChange={(e) =>
                    setRoomForm({ ...roomForm, floorNo: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <select
                  value={roomForm.roomType}
                  onChange={(e) =>
                    setRoomForm({ ...roomForm, roomType: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  {ROOM_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ))}
                </select>
                <select
                  value={roomForm.buildingType}
                  onChange={(e) =>
                    setRoomForm({ ...roomForm, buildingType: e.target.value })
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  {BUILDING_TYPES.map((bt) => (
                    <option key={bt} value={bt}>
                      {bt} Building
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 sm:col-span-2"
                >
                  + Create Room
                </button>
              </form>

              <div className="space-y-2.5">
                {rooms.map((room) => (
                  <div
                    key={room.id}
                    className="rounded-lg border border-slate-200 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-slate-900">
                          {formatRoomLabel(room)}
                        </p>
                        <p className="text-slate-500">
                          Workers:{' '}
                          {room.workers?.length > 0
                            ? room.workers
                                .map((w) => `${w.firstName} ${w.lastName}`)
                                .join(', ')
                            : 'None assigned'}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (editingRoomWorkersId === room.id) {
                              setEditingRoomWorkersId('');
                            } else {
                              setEditingRoomWorkersId(room.id);
                              setSelectedRoomWorkerIds(room.workerIds || []);
                            }
                          }}
                          className="font-medium text-slate-800 hover:underline"
                        >
                          Assign Workers
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRoom(room.id)}
                          className="text-rose-600 hover:underline"
                        >
                          Delete
                        </button>
                      </div>
                    </div>

                    {editingRoomWorkersId === room.id && (
                      <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5">
                        {workers.length === 0 ? (
                          <p className="text-slate-500">
                            Add workers first before assigning them to rooms.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {workers.map((w) => (
                              <label
                                key={w.id}
                                className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1"
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedRoomWorkerIds.includes(w.id)}
                                  onChange={() => toggleWorkerForRoom(w.id)}
                                />
                                {w.firstName} {w.lastName}
                              </label>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => saveRoomWorkers(room.id)}
                          className="rounded bg-slate-900 px-2.5 py-1 font-medium text-white"
                        >
                          Save Assignments
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {rooms.length === 0 && (
                  <p className="text-xs text-slate-500">No rooms added yet.</p>
                )}
              </div>
            </section>
          </div>
        )}

        {/* Tab 3: Escalation Config */}
        {activeTab === 'escalation' && (
          <section className="max-w-xl rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-semibold text-slate-900">
              Sequential Escalation Configuration
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Uses one common duration for both stages: after the first
              interval, middle-level authority is notified; after another equal
              interval, top-level authority is notified if still unresolved.
            </p>

            <form
              onSubmit={handleSaveEscalationConfig}
              className="mt-4 space-y-3.5"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Middle-Level Authority Email *
                </label>
                <input
                  type="email"
                  required
                  value={escForm.middleLevel}
                  onChange={(e) =>
                    setEscForm({ ...escForm, middleLevel: e.target.value })
                  }
                  placeholder="hod@example.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Top-Level Authority Email *
                </label>
                <input
                  type="email"
                  required
                  value={escForm.topLevel}
                  onChange={(e) =>
                    setEscForm({ ...escForm, topLevel: e.target.value })
                  }
                  placeholder="principal@example.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Escalation Duration (seconds) *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={escForm.issueDuration}
                  onChange={(e) =>
                    setEscForm({ ...escForm, issueDuration: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500">
                    Current: {formatDurationSeconds(escForm.issueDuration)}
                  </span>
                  {[
                    { label: '1 min', val: '60' },
                    { label: '1 hour', val: '3600' },
                    { label: '24 hours', val: '86400' },
                  ].map((preset) => (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() =>
                        setEscForm({ ...escForm, issueDuration: preset.val })
                      }
                      className="rounded border border-slate-300 px-2 py-0.5 text-slate-600 hover:bg-slate-50"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                Save Configuration
              </button>
            </form>
          </section>
        )}
      </main>

      <IssueDetailModal
        issue={detailIssue}
        loading={detailLoading}
        onClose={() => {
          setDetailIssue(null);
          setDetailLoading(false);
        }}
      />
    </div>
  );
}
