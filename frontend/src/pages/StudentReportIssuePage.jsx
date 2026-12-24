import {
  faPaperPlane,
  faRotateRight,
  faTrash,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { ImagePlus, Search } from 'lucide-react';
import { studentApi, uploadApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import AvatarCircle from '../components/AvatarCircle.jsx';
import PageHeader from '../components/PageHeader.jsx';
import ProtectedImage from '../components/ProtectedImage.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { formatRoomLabel, getApiErrorMessage } from '../utils/formatters.js';

const parsedClientUploadMb = Number(import.meta.env.VITE_MAX_UPLOAD_SIZE_MB);
const MAX_CLIENT_UPLOAD_MB =
  Number.isFinite(parsedClientUploadMb) &&
  parsedClientUploadMb > 0 &&
  parsedClientUploadMb <= 25
    ? parsedClientUploadMb
    : 5;
const MAX_CLIENT_UPLOAD_BYTES = Math.floor(MAX_CLIENT_UPLOAD_MB * 1024 * 1024);
const ALLOWED_CLIENT_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export default function StudentReportIssuePage() {
  const { toast } = useToast();
  const fileInputRef = useRef(null);
  const pageRef = useRef(null);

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
  const [removingImage, setRemovingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [formError, setFormError] = useState('');

  useEffect(() => {
    const ctx = gsap.context(() => {
      animateEntrance(pageRef.current, '.gsap-stagger', { stagger: 0.07 });
    }, pageRef);
    return () => ctx.revert();
  }, []);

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
          toast.apiError(err, 'Failed to load rooms');
        }
      });
    return () => {
      active = false;
    };
  }, [toast]);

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
      toast.apiError(err, 'Failed to load room workers');
    } finally {
      setWorkersLoading(false);
    }
  };

  const handleRoomChange = (roomId) => {
    setSelectedRoomId(roomId);
    loadRoomWorkers(roomId);
  };

  const extractUploadFileName = (uploadObj) => {
    if (!uploadObj) return '';
    if (uploadObj.fileName) return String(uploadObj.fileName);
    if (uploadObj.objectKey) {
      return String(uploadObj.objectKey).split('/').pop() || '';
    }
    if (uploadObj.url) {
      return String(uploadObj.url).split('?')[0].split('/').pop() || '';
    }
    return '';
  };

  const handleImagePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_CLIENT_IMAGE_TYPES.has(file.type)) {
      clearFileInput();
      setFormError(
        'Unsupported image format. Please select a JPEG, PNG, WEBP, or GIF image.'
      );
      return;
    }

    if (file.size <= 0) {
      clearFileInput();
      setFormError('Selected image file is empty.');
      return;
    }

    if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
      clearFileInput();
      setFormError(
        `Image exceeds the ${MAX_CLIENT_UPLOAD_MB} MB maximum upload limit.`
      );
      return;
    }

    const previousUpload = uploadedImage;
    setUploadingImage(true);
    setFormError('');
    try {
      const uploaded = await uploadApi.uploadIssueImage(file);
      setUploadedImage(uploaded);
      clearFileInput();

      const prevFileName = extractUploadFileName(previousUpload);
      const nextFileName = extractUploadFileName(uploaded);
      if (prevFileName && prevFileName !== nextFileName) {
        await uploadApi.deleteIssueImage(prevFileName).catch(() => {});
      }
    } catch (err) {
      clearFileInput();
      toast.apiError(err, 'Image upload failed');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveImage = async () => {
    if (!uploadedImage || removingImage) return;

    const fileName = extractUploadFileName(uploadedImage);
    setRemovingImage(true);
    setFormError('');
    try {
      if (fileName) {
        await uploadApi.deleteIssueImage(fileName);
      }
      setUploadedImage(null);
      clearFileInput();
    } catch (err) {
      if (err?.response?.status === 404) {
        setUploadedImage(null);
        clearFileInput();
      } else {
        toast.apiError(err, 'Failed to remove uploaded image');
      }
    } finally {
      setRemovingImage(false);
    }
  };

  const handleCreateIssue = async (e) => {
    e.preventDefault();
    setFormError('');

    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3) {
      setFormError('Complaint title must be at least 3 characters.');
      return;
    }
    if (workersError) {
      setFormError('Please retry loading room workers before submitting.');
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

      toast.success(
        created.routedTo === 'ADMIN'
          ? 'Complaint submitted and routed directly to Admin (no worker available).'
          : 'Complaint submitted and assigned worker notified.'
      );
    } catch (err) {
      toast.apiError(err, 'Failed to submit complaint');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div ref={pageRef} className="space-y-5">
      <div className="gsap-stagger">
        <PageHeader
          title="Report a Maintenance Issue"
          subtitle="Select a room and available worker to submit your complaint ticket."
          actions={
            <Link
              to="/student/my-complaints"
              className="dcp-btn-slate rounded-full px-4 py-2 text-xs font-bold"
            >
              View My Complaints
            </Link>
          }
        />
      </div>

      <AlertBanner message={formError} onDismiss={() => setFormError('')} />

      <div className="grid gap-6 xl:grid-cols-12">
        {/* Notched Receipt-Style Form */}
        <section
          className="gsap-stagger dcp-card-sand relative overflow-hidden rounded-[32px] p-5 sm:p-6 xl:col-span-7"
          style={{ '--notch-bg': '#4B5E7E' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-[#4D6080] px-4 py-1.5 text-xs font-bold text-[#E9D9CA]">
              New Ticket
            </span>
            <span className="text-xs font-bold text-[#4D6080]">
              {selectedWorkerId
                ? 'Worker Selected'
                : selectedRoomId && roomWorkers.length === 0
                  ? 'Routes to Admin'
                  : 'Required fields marked *'}
            </span>
          </div>

          <div className="dcp-ticket-divider my-4">
            <span className="dcp-ticket-notch-left" />
            <span className="dcp-ticket-notch-right" />
          </div>

          <form onSubmit={handleCreateIssue} className="space-y-4">
            <div>
              <label
                htmlFor="student-room"
                className="mb-1 block text-xs font-bold text-[#26344B]"
              >
                Room *
              </label>
              <select
                id="student-room"
                required
                value={selectedRoomId}
                onChange={(e) => handleRoomChange(e.target.value)}
                className="dcp-input-on-sand"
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
                <p className="mt-1 text-[11px] font-semibold text-[#C85A11]">
                  Showing the first 100 rooms. Contact an admin if a room is
                  missing.
                </p>
              )}
            </div>

            {selectedRoomId && (
              <div>
                <label
                  htmlFor="student-worker"
                  className="mb-1 block text-xs font-bold text-[#26344B]"
                >
                  Assigned Worker {roomWorkers.length > 0 ? '*' : ''}
                </label>
                {workersLoading ? (
                  <p className="text-xs font-medium text-[#4D6080]">
                    Loading room workers...
                  </p>
                ) : workersError ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F4721E]/60 bg-[#F4721E]/18 px-3.5 py-2.5 text-xs font-semibold text-[#1F2A3C]">
                    <span className="min-w-0 flex-1 break-words">
                      Could not load workers for this room.
                    </span>
                    <button
                      type="button"
                      onClick={() => loadRoomWorkers(selectedRoomId)}
                      className="inline-flex shrink-0 items-center gap-1 font-bold underline"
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
                    className="dcp-input-on-sand"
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
                  <div className="rounded-2xl bg-[#4D6080] px-4 py-3 text-xs font-semibold text-[#F6EDE4]">
                    No workers assigned to this room. This complaint will route
                    directly to the Admin.
                  </div>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="student-title"
                className="mb-1 block text-xs font-bold text-[#26344B]"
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
                className="dcp-input-on-sand"
              />
            </div>

            <div>
              <label
                htmlFor="student-description"
                className="mb-1 block text-xs font-bold text-[#26344B]"
              >
                Description{' '}
                <span className="font-normal text-[#4D6080]">(optional)</span>
              </label>
              <textarea
                id="student-description"
                rows={3}
                maxLength={5000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe the issue..."
                className="dcp-input-on-sand"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label
                htmlFor="student-photo"
                className="inline-flex cursor-pointer items-center gap-2 rounded-2xl border border-dashed border-[#4D6080]/45 bg-white/60 px-4 py-2.5 text-xs font-bold text-[#1F2A3C] transition hover:bg-white/90"
              >
                <ImagePlus className="h-4 w-4 text-[#F4721E]" />
                <span>{uploadingImage ? 'Uploading...' : 'Attach Photo'}</span>
                <input
                  id="student-photo"
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  disabled={uploadingImage || removingImage || submitting}
                  onChange={handleImagePick}
                  className="hidden"
                />
              </label>

              {uploadedImage && (
                <div className="flex items-center gap-3 rounded-2xl bg-[#4D6080] py-1.5 pl-1.5 pr-3 text-xs text-[#F6EDE4]">
                  <ProtectedImage
                    src={uploadedImage.url}
                    alt="Preview"
                    className="h-10 w-10 shrink-0 rounded-xl object-cover"
                    loadingClassName="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#2E3C52]/55"
                    fallback={
                      <span className="px-2 text-[11px] font-semibold text-[#FFD6B9]">
                        Preview unavailable
                      </span>
                    }
                  />
                  <span className="font-semibold">Attached</span>
                  <button
                    type="button"
                    disabled={removingImage || uploadingImage || submitting}
                    onClick={handleRemoveImage}
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-[11px] text-[#FFD6B9] hover:bg-[#F4721E]/30 disabled:opacity-50"
                  >
                    <FontAwesomeIcon icon={faTrash} />
                    <span>{removingImage ? 'Removing...' : 'Remove'}</span>
                  </button>
                </div>
              )}
              <p className="w-full text-[11px] font-medium text-[#4D6080]">
                JPEG, PNG, WEBP, or GIF up to {MAX_CLIENT_UPLOAD_MB} MB.
              </p>
            </div>

            <div className="rounded-full bg-[#4D6080] p-2">
              <button
                type="submit"
                disabled={
                  submitting ||
                  uploadingImage ||
                  removingImage ||
                  workersLoading ||
                  Boolean(workersError)
                }
                className="dcp-btn-flame inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-extrabold disabled:opacity-60"
              >
                <FontAwesomeIcon icon={faPaperPlane} />
                <span>{submitting ? 'Submitting...' : 'Submit Complaint'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Reference-style Room Workers Pill Shelf */}
        <aside className="gsap-stagger flex flex-col gap-4 xl:col-span-5">
          <div className="flex items-start gap-3">
            <span className="dcp-card-sand inline-flex h-16 w-16 shrink-0 items-center justify-center rounded-[22px] text-[#1F2A3C]">
              <Search className="h-6 w-6" />
            </span>

            <div className="dcp-card-slate flex-1 rounded-[28px] p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[#F6EDE4]">
                  Room Workers
                </h2>
                <span className="text-[11px] font-semibold text-[#E9D9CA]/65">
                  {selectedRoomId ? `${roomWorkers.length} staff` : 'Select room'}
                </span>
              </div>

              {workersLoading ? (
                <p className="py-4 text-xs text-[#E9D9CA]/65">
                  Fetching available workers...
                </p>
              ) : selectedRoomId && roomWorkers.length > 0 ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {roomWorkers.map((worker, idx) => {
                    const active = selectedWorkerId === worker.id;
                    return (
                      <button
                        key={worker.id}
                        type="button"
                        onClick={() => setSelectedWorkerId(worker.id)}
                        className={`flex flex-col items-center gap-1.5 rounded-full border px-2 py-3 transition ${
                          active
                            ? 'border-[#F4721E] bg-[#4D6080] shadow-md'
                            : 'border-[#E9D9CA]/14 bg-[#36455E] hover:bg-[#445673]'
                        }`}
                      >
                        <AvatarCircle
                          name={`${worker.firstName} ${worker.lastName}`}
                          size="md"
                          toneIndex={idx}
                          ringClass={
                            active
                              ? 'ring-2 ring-[#F4721E]'
                              : 'ring-2 ring-[#E9D9CA]/30'
                          }
                        />
                        <span className="max-w-full truncate text-[11px] font-bold text-[#F6EDE4]">
                          {worker.firstName}
                        </span>
                        <span className="max-w-full truncate text-[9px] font-medium text-[#E9D9CA]/65 uppercase">
                          {worker.role || 'Staff'}
                        </span>
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            active ? 'bg-[#F4721E]' : 'bg-[#E9D9CA]/35'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              ) : selectedRoomId ? (
                <p className="dcp-surface-recessed rounded-2xl p-3.5 text-xs text-[#E9D9CA]/80">
                  No workers mapped to this room — submitting routes straight to
                  Admin.
                </p>
              ) : (
                <p className="py-2 text-xs text-[#E9D9CA]/68">
                  Choose a room in the ticket card to view and tap its assigned
                  maintenance workers directly.
                </p>
              )}
            </div>
          </div>

          <div className="dcp-surface-recessed rounded-[26px] p-5 text-xs leading-relaxed text-[#E9D9CA]/75">
            <p className="font-bold text-[#F6EDE4]">How routing works</p>
            <p className="mt-1.5">
              1. Pick your room and preferred available worker.
              <br />
              2. The worker gets an instant notification email.
              <br />
              3. If no worker is available or a worker rejects the task, it
              routes automatically to the room Admin.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
