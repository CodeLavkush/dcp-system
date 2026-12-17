import {
  faPaperPlane,
  faRotateRight,
  faTrash,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { studentApi, uploadApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { formatRoomLabel, getApiErrorMessage } from '../utils/formatters.js';

const MAX_CLIENT_UPLOAD_BYTES = 10 * 1024 * 1024;

export default function StudentReportIssuePage() {
  const fileInputRef = useRef(null);

  const [rooms, setRooms] = useState([]);
  const [roomsTruncated, setRoomsTruncated] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [roomWorkers, setRoomWorkers] = useState([]);
  const [workersLoading, setWorkersLoading] = useState(false);
  const [workersError, setWorkersError] = useState('');
  const [selectedWorkerId, setSelectedWorkerId] = useState('');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [uploadedImage, setUploadedImage] = useState(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const clearFileInput = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  useEffect(() => {
    let active = true;
    studentApi
      .listRooms({ limit: 100 })
      .then((data) => {
        if (!active) return;
        setRooms(data.items || []);
        setRoomsTruncated(Boolean(data.pagination?.hasNextPage));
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

  const loadRoomWorkers = async (roomId) => {
    setSelectedWorkerId('');
    setRoomWorkers([]);
    setWorkersError('');
    if (!roomId) return;

    setWorkersLoading(true);
    try {
      const data = await studentApi.getRoomWorkers(roomId);
      setRoomWorkers(data.workers || []);
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Failed to load room workers');
      setWorkersError(msg);
      setBanner({ type: 'error', message: msg });
    } finally {
      setWorkersLoading(false);
    }
  };

  const handleRoomChange = (roomId) => {
    setSelectedRoomId(roomId);
    loadRoomWorkers(roomId);
  };

  const handleImagePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
      clearFileInput();
      setUploadedImage(null);
      setBanner({
        type: 'error',
        message: 'Image exceeds the 10 MB maximum upload limit.',
      });
      return;
    }

    setUploadingImage(true);
    setBanner({ type: 'error', message: '' });
    try {
      const uploaded = await uploadApi.uploadIssueImage(file);
      setUploadedImage(uploaded);
    } catch (err) {
      setUploadedImage(null);
      clearFileInput();
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Image upload failed'),
      });
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveImage = () => {
    setUploadedImage(null);
    clearFileInput();
  };

  const handleCreateIssue = async (e) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });

    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3) {
      setBanner({
        type: 'error',
        message: 'Complaint title must be at least 3 characters.',
      });
      return;
    }
    if (workersError) {
      setBanner({
        type: 'error',
        message: 'Please retry loading room workers before submitting.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        roomId: selectedRoomId,
        title: trimmedTitle,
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
      setWorkersError('');
      setUploadedImage(null);
      clearFileInput();

      setBanner({
        type: 'success',
        message:
          created.routedTo === 'ADMIN'
            ? 'Complaint submitted and routed directly to Admin (no worker available).'
            : 'Complaint submitted and assigned worker notified.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to submit complaint'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Report a Maintenance Issue"
        subtitle="Select a room and available worker to submit a complaint."
        actions={
          <Link
            to="/student/my-complaints"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            View My Complaints
          </Link>
        }
      />

      <AlertBanner
        type={banner.type}
        message={banner.message}
        onDismiss={() => setBanner({ type: 'error', message: '' })}
      />

      <section className="max-w-2xl rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <form onSubmit={handleCreateIssue} className="space-y-3.5">
          <div>
            <label
              htmlFor="student-room"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Room *
            </label>
            <select
              id="student-room"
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
            {roomsTruncated && (
              <p className="mt-1 text-[11px] text-amber-700">
                Showing the first 100 rooms. Contact an admin if a room is
                missing.
              </p>
            )}
          </div>

          {selectedRoomId && (
            <div>
              <label
                htmlFor="student-worker"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Assigned Worker {roomWorkers.length > 0 ? '*' : ''}
              </label>
              {workersLoading ? (
                <p className="text-xs text-slate-500">
                  Loading room workers...
                </p>
              ) : workersError ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  <span className="min-w-0 flex-1 break-words">
                    Could not load workers for this room.
                  </span>
                  <button
                    type="button"
                    onClick={() => loadRoomWorkers(selectedRoomId)}
                    className="inline-flex shrink-0 items-center gap-1 font-medium underline"
                  >
                    <FontAwesomeIcon icon={faRotateRight} />
                    <span>Retry</span>
                  </button>
                </div>
              ) : roomWorkers.length > 0 ? (
                <select
                  id="student-worker"
                  required
                  value={selectedWorkerId}
                  onChange={(e) => setSelectedWorkerId(e.target.value)}
                  className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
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
            <label
              htmlFor="student-title"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Issue Title *
            </label>
            <input
              id="student-title"
              type="text"
              required
              minLength={3}
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Projector not working"
              className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="student-description"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Description <span className="text-slate-400">(optional)</span>
            </label>
            <textarea
              id="student-description"
              rows={3}
              maxLength={5000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the issue..."
              className="w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="student-photo"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Photo <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="student-photo"
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleImagePick}
              className="block w-full max-w-full min-w-0 overflow-hidden text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-100"
            />
            {uploadingImage && (
              <p className="mt-1 text-xs text-slate-500">Uploading image...</p>
            )}
            {uploadedImage && (
              <div className="mt-2 flex items-center gap-3 rounded-lg border border-slate-200 p-2">
                <img
                  src={uploadedImage.url}
                  alt="Preview"
                  className="h-12 w-12 shrink-0 rounded object-cover"
                />
                <div className="min-w-0 flex-1 text-xs">
                  <p className="truncate font-medium text-slate-700">
                    Image attached
                  </p>
                  <button
                    type="button"
                    onClick={handleRemoveImage}
                    className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                  >
                    <FontAwesomeIcon icon={faTrash} />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={
              submitting ||
              uploadingImage ||
              workersLoading ||
              Boolean(workersError)
            }
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <FontAwesomeIcon icon={faPaperPlane} />
            <span>{submitting ? 'Submitting...' : 'Submit Complaint'}</span>
          </button>
        </form>
      </section>
    </div>
  );
}
