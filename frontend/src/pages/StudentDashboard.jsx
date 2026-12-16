import { useCallback, useEffect, useState } from 'react';
import { studentApi, uploadApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import Navbar from '../components/Navbar.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { ISSUE_STATUSES } from '../utils/constants.js';
import {
  formatRoomLabel,
  getApiErrorMessage,
} from '../utils/formatters.js';

export default function StudentDashboard() {
  const [rooms, setRooms] = useState([]);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [roomWorkers, setRoomWorkers] = useState([]);
  const [workersLoading, setWorkersLoading] = useState(false);
  const [selectedWorkerId, setSelectedWorkerId] = useState('');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [uploadedImage, setUploadedImage] = useState(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [issues, setIssues] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loadingIssues, setLoadingIssues] = useState(true);

  const [banner, setBanner] = useState({ type: 'error', message: '' });
  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const fetchMyIssues = useCallback(async () => {
    setLoadingIssues(true);
    try {
      const data = await studentApi.listMyIssues({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: 50,
      });
      setIssues(data.items || []);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load your complaints'),
      });
    } finally {
      setLoadingIssues(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    let active = true;
    studentApi
      .listRooms({ limit: 100 })
      .then((data) => {
        if (active) setRooms(data.items || []);
      })
      .catch((err) => {
        if (active) {
          setBanner({
            type: 'error',
            message: getApiErrorMessage(err, 'Failed to load rooms'),
          });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    studentApi
      .listMyIssues({
        ...(statusFilter ? { status: statusFilter } : {}),
        limit: 50,
      })
      .then((data) => {
        if (active) setIssues(data.items || []);
      })
      .catch((err) => {
        if (active) {
          setBanner({
            type: 'error',
            message: getApiErrorMessage(err, 'Failed to load your complaints'),
          });
        }
      })
      .finally(() => {
        if (active) setLoadingIssues(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter]);

  const handleRoomChange = async (roomId) => {
    setSelectedRoomId(roomId);
    setSelectedWorkerId('');
    setRoomWorkers([]);
    if (!roomId) return;

    setWorkersLoading(true);
    try {
      const data = await studentApi.getRoomWorkers(roomId);
      setRoomWorkers(data.workers || []);
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load room workers'),
      });
    } finally {
      setWorkersLoading(false);
    }
  };

  const handleImagePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingImage(true);
    setBanner({ type: 'error', message: '' });
    try {
      const uploaded = await uploadApi.uploadIssueImage(file);
      setUploadedImage(uploaded);
    } catch (err) {
      setUploadedImage(null);
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Image upload failed'),
      });
    } finally {
      setUploadingImage(false);
    }
  };

  const handleCreateIssue = async (e) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });
    setSubmitting(true);

    try {
      const payload = {
        roomId: selectedRoomId,
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(roomWorkers.length > 0 && selectedWorkerId
          ? { workerId: selectedWorkerId }
          : {}),
        ...(uploadedImage
          ? {
              imageKey: uploadedImage.objectKey,
              imageUrl: uploadedImage.url,
            }
          : {}),
      };

      const created = await studentApi.createIssue(payload);
      setTitle('');
      setDescription('');
      setSelectedRoomId('');
      setSelectedWorkerId('');
      setRoomWorkers([]);
      setUploadedImage(null);

      setBanner({
        type: 'success',
        message:
          created.routedTo === 'ADMIN'
            ? 'Complaint submitted and routed directly to Admin (no worker available).'
            : 'Complaint submitted and assigned worker notified.',
      });
      fetchMyIssues();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to submit complaint'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const openIssueDetail = async (issueId) => {
    setDetailLoading(true);
    setDetailIssue(null);
    try {
      const detail = await studentApi.getIssueById(issueId);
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

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6">
        <AlertBanner
          type={banner.type}
          message={banner.message}
          onDismiss={() => setBanner({ type: 'error', message: '' })}
        />

        <div className="grid gap-6 lg:grid-cols-5">
          {/* Submit Complaint Form */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
            <h2 className="text-base font-semibold text-slate-900">
              Report a Maintenance Issue
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Select a room and available worker to submit a complaint.
            </p>

            <form onSubmit={handleCreateIssue} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Room *
                </label>
                <select
                  required
                  value={selectedRoomId}
                  onChange={(e) => handleRoomChange(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  <option value="">Select a room...</option>
                  {rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {formatRoomLabel(room)} ({room.workerCount} worker
                      {room.workerCount === 1 ? '' : 's'})
                    </option>
                  ))}
                </select>
              </div>

              {selectedRoomId && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Assigned Worker {roomWorkers.length > 0 ? '*' : ''}
                  </label>
                  {workersLoading ? (
                    <p className="text-xs text-slate-500">
                      Loading room workers...
                    </p>
                  ) : roomWorkers.length > 0 ? (
                    <select
                      required
                      value={selectedWorkerId}
                      onChange={(e) => setSelectedWorkerId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                    >
                      <option value="">Choose a worker...</option>
                      {roomWorkers.map((worker) => (
                        <option key={worker.id} value={worker.id}>
                          {worker.firstName} {worker.lastName} (
                          {worker.role || 'Staff'})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      No workers assigned to this room. This complaint will be
                      routed directly to the Admin.
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Title *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={255}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Projector not working"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Description <span className="text-slate-400">(optional)</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={5000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the issue..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Photo <span className="text-slate-400">(optional)</span>
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleImagePick}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-100"
                />
                {uploadingImage && (
                  <p className="mt-1 text-xs text-slate-500">
                    Uploading image...
                  </p>
                )}
                {uploadedImage && (
                  <div className="mt-2 flex items-center gap-3 rounded-lg border border-slate-200 p-2">
                    <img
                      src={uploadedImage.url}
                      alt="Preview"
                      className="h-12 w-12 rounded object-cover"
                    />
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="truncate font-medium text-slate-700">
                        Image attached
                      </p>
                      <button
                        type="button"
                        onClick={() => setUploadedImage(null)}
                        className="text-rose-600 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || uploadingImage}
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : 'Submit Complaint'}
              </button>
            </form>
          </section>

          {/* My Complaints List */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  My Complaints
                </h2>
                <p className="text-xs text-slate-500">
                  Track status, worker progress, and escalation timeline.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
                >
                  <option value="">All Statuses</option>
                  {ISSUE_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={fetchMyIssues}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Refresh
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {loadingIssues ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  Loading your complaints...
                </p>
              ) : issues.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
                  No complaints found.
                </p>
              ) : (
                issues.map((issue) => (
                  <article
                    key={issue.id}
                    className="rounded-lg border border-slate-200 p-4 transition hover:border-slate-300"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          {issue.title}
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {formatRoomLabel(issue.room)} •{' '}
                          {issue.worker
                            ? `Worker: ${issue.worker.firstName} ${issue.worker.lastName}`
                            : 'Routed to Admin'}
                        </p>
                      </div>
                      <StatusBadge
                        status={issue.status}
                        workflowState={issue.workflowState}
                        escalation={issue.escalation}
                      />
                    </div>

                    {issue.description && (
                      <p className="mt-2 line-clamp-2 text-xs text-slate-600">
                        {issue.description}
                      </p>
                    )}

                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-[11px] text-slate-400">
                        ID: {issue.id.slice(0, 8)}...
                      </span>
                      <button
                        type="button"
                        onClick={() => openIssueDetail(issue.id)}
                        className="text-xs font-medium text-slate-900 hover:underline"
                      >
                        View Details &amp; History →
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>
          </section>
        </div>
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
