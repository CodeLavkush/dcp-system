import { faPaperPlane, faTrash } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { ImagePlus, ShieldAlert, Wrench } from 'lucide-react';
import { studentApi, uploadApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { formatRoomLabel } from '../utils/formatters.js';

const MAX_CLIENT_UPLOAD_MB = 5;
const MAX_CLIENT_UPLOAD_BYTES = MAX_CLIENT_UPLOAD_MB * 1024 * 1024;
const DEFAULT_WORK_TYPE = 'Others';

export default function StudentReportIssuePage() {
  const { toast } = useToast();
  const fileInputRef = useRef(null);
  const pageRef = useRef(null);

  const [rooms, setRooms] = useState([]);
  const [roomsTruncated, setRoomsTruncated] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState('');

  const [workTypes, setWorkTypes] = useState([
    { id: 'others', name: DEFAULT_WORK_TYPE, isDefault: true },
  ]);
  const [selectedWorkType, setSelectedWorkType] = useState(DEFAULT_WORK_TYPE);
  const [workTypesLoading, setWorkTypesLoading] = useState(true);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [uploadedImage, setUploadedImage] = useState(null);
  const [uploadingImage, setUploadingImage] = useState(false);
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
    Promise.all([
      studentApi.listRooms({ limit: 100 }),
      studentApi.listWorkTypes(),
    ])
      .then(([roomsData, workTypesData]) => {
        if (!active) return;
        setRooms(roomsData.items || []);
        setRoomsTruncated(Boolean(roomsData.pagination?.hasNextPage));
        const loadedTypes = workTypesData.workTypes || [];
        if (loadedTypes.length > 0) {
          setWorkTypes(loadedTypes);
        }
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load rooms and work types');
        }
      })
      .finally(() => {
        if (active) setWorkTypesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [toast]);

  const handleImagePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
      clearFileInput();
      setUploadedImage(null);
      setFormError(
        `Image exceeds the ${MAX_CLIENT_UPLOAD_MB} MB maximum upload limit.`
      );
      return;
    }

    setUploadingImage(true);
    setFormError('');
    try {
      const uploaded = await uploadApi.uploadIssueImage(file);
      setUploadedImage(uploaded);
    } catch (err) {
      setUploadedImage(null);
      clearFileInput();
      toast.apiError(err, 'Image upload failed');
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
    setFormError('');

    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3) {
      setFormError('Complaint title must be at least 3 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        roomId: selectedRoomId,
        workType: selectedWorkType || DEFAULT_WORK_TYPE,
        title: trimmedTitle,
        ...(description.trim() ? { description: description.trim() } : {}),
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
      setSelectedWorkType(DEFAULT_WORK_TYPE);
      setUploadedImage(null);
      clearFileInput();

      toast.success(
        created.routedTo === 'ADMIN'
          ? 'Complaint submitted and routed to Admin for review.'
          : 'Complaint submitted and auto-assigned to a matching worker.'
      );
    } catch (err) {
      toast.apiError(err, 'Failed to submit complaint');
    } finally {
      setSubmitting(false);
    }
  };

  const isOthersSelected =
    String(selectedWorkType || DEFAULT_WORK_TYPE).toLowerCase() === 'others';

  return (
    <div ref={pageRef} className="space-y-5">
      <div className="gsap-stagger">
        <PageHeader
          title="Report a Maintenance Issue"
          subtitle="Select a room and work type. Specific work types auto-assign to a matching worker; Others reports directly to Admin."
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
              {isOthersSelected
                ? 'Routes to Admin'
                : `Auto-assigns (${selectedWorkType})`}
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
                onChange={(e) => setSelectedRoomId(e.target.value)}
                className="dcp-input-on-sand"
              >
                <option value="">Select a room...</option>
                {rooms.map((room) => (
                  <option key={room.id} value={room.id}>
                    {formatRoomLabel(room)}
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

            <div>
              <label
                htmlFor="student-work-type"
                className="mb-1 block text-xs font-bold text-[#26344B]"
              >
                Work Type *
              </label>
              <select
                id="student-work-type"
                required
                disabled={workTypesLoading}
                value={selectedWorkType}
                onChange={(e) => setSelectedWorkType(e.target.value)}
                className="dcp-input-on-sand"
              >
                {workTypes.map((wt) => (
                  <option key={wt.id} value={wt.name}>
                    {wt.name}
                    {wt.isDefault ? ' (Default — Report to Admin)' : ''}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] font-semibold text-[#4D6080]">
                {isOthersSelected
                  ? 'Not sure or unlisted? "Others" reports this issue directly to the Admin.'
                  : `Automatically routes to an available worker assigned to "${selectedWorkType}".`}
              </p>
            </div>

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
                placeholder="e.g. Lift stuck on 2nd floor or Projector not working"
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
                  onChange={handleImagePick}
                  className="hidden"
                />
              </label>

              {uploadedImage && (
                <div className="flex items-center gap-3 rounded-2xl bg-[#4D6080] py-1.5 pl-1.5 pr-3 text-xs text-[#F6EDE4]">
                  <img
                    src={uploadedImage.url}
                    alt="Preview"
                    className="h-10 w-10 shrink-0 rounded-xl object-cover"
                  />
                  <span className="font-semibold">Attached</span>
                  <button
                    type="button"
                    onClick={handleRemoveImage}
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-[11px] text-[#FFD6B9] hover:bg-[#F4721E]/30"
                  >
                    <FontAwesomeIcon icon={faTrash} />
                    <span>Remove</span>
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-full bg-[#4D6080] p-2">
              <button
                type="submit"
                disabled={submitting || uploadingImage}
                className="dcp-btn-flame inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-extrabold disabled:opacity-60"
              >
                <FontAwesomeIcon icon={faPaperPlane} />
                <span>{submitting ? 'Submitting...' : 'Submit Complaint'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Quick Work Type Selector Shelf */}
        <aside className="gsap-stagger flex flex-col gap-4 xl:col-span-5">
          <div className="flex items-start gap-3">
            <span className="dcp-card-sand inline-flex h-16 w-16 shrink-0 items-center justify-center rounded-[22px] text-[#1F2A3C]">
              {isOthersSelected ? (
                <ShieldAlert className="h-6 w-6 text-[#F4721E]" />
              ) : (
                <Wrench className="h-6 w-6 text-[#1F2A3C]" />
              )}
            </span>

            <div className="dcp-card-slate flex-1 rounded-[28px] p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[#F6EDE4]">
                  Work Types
                </h2>
                <span className="text-[11px] font-semibold text-[#E9D9CA]/65">
                  {workTypes.length} options
                </span>
              </div>

              {workTypesLoading ? (
                <p className="py-4 text-xs text-[#E9D9CA]/65">
                  Loading work types...
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {workTypes.map((wt) => {
                    const active = selectedWorkType === wt.name;
                    return (
                      <button
                        key={wt.id}
                        type="button"
                        onClick={() => setSelectedWorkType(wt.name)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold transition ${
                          active
                            ? 'border-[#F4721E] bg-[#F4721E] text-[#1B2433] shadow-sm'
                            : 'border-[#E9D9CA]/16 bg-[#36455E] text-[#E9D9CA] hover:bg-[#445673]'
                        }`}
                      >
                        <span>{wt.name}</span>
                        {wt.isDefault && (
                          <span
                            className={`text-[10px] ${
                              active ? 'opacity-80' : 'opacity-60'
                            }`}
                          >
                            (Admin)
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="dcp-surface-recessed rounded-[26px] p-5 text-xs leading-relaxed text-[#E9D9CA]/75">
            <p className="font-bold text-[#F6EDE4]">Automatic routing</p>
            <p className="mt-1.5">
              1. Pick your room and the type of work needed.
              <br />
              2. Specific work types automatically assign to a matching worker
              and notify them immediately.
              <br />
              3. Selecting <strong>Others</strong> (default) reports the
              complaint directly to the Admin.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
