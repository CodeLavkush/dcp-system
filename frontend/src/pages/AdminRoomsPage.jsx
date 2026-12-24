import {
  faPenToSquare,
  faPlus,
  faRotateRight,
  faTrash,
  faUsers,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { adminApi } from '../api/endpoints.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance } from '../utils/animations.js';
import { BUILDING_TYPES, ROOM_TYPES } from '../utils/constants.js';
import { formatRoomLabel } from '../utils/formatters.js';

export default function AdminRoomsPage() {
  const { toast } = useToast();
  const pageRef = useRef(null);

  const [rooms, setRooms] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');

  const [roomForm, setRoomForm] = useState({
    roomNo: '',
    roomType: 'CLASSROOM',
    floorNo: '1',
    buildingType: 'NEW',
  });
  const [editingRoomId, setEditingRoomId] = useState('');
  const [editRoomForm, setEditRoomForm] = useState({
    roomNo: '',
    roomType: 'CLASSROOM',
    floorNo: '1',
    buildingType: '',
  });
  const [editingRoomWorkersId, setEditingRoomWorkersId] = useState('');
  const [selectedRoomWorkerIds, setSelectedRoomWorkerIds] = useState([]);
  const [pendingDeleteRoom, setPendingDeleteRoom] = useState(null);
  const deletingRoomRef = useRef(false);

  const loadRoomsAndWorkers = useCallback(async () => {
    setLoading(true);
    try {
      const [roomsData, workersData] = await Promise.all([
        adminApi.listRooms(),
        adminApi.listWorkers(),
      ]);
      setRooms(roomsData.rooms || []);
      setWorkers(workersData.workers || []);
    } catch (err) {
      toast.apiError(err, 'Failed to load rooms and workers');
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
    Promise.all([adminApi.listRooms(), adminApi.listWorkers()])
      .then(([roomsData, workersData]) => {
        if (!active) return;
        setRooms(roomsData.rooms || []);
        setWorkers(workersData.workers || []);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load rooms and workers');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    setBusyKey('create-room');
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
      toast.success('Room created successfully.');
      await loadRoomsAndWorkers();
    } catch (err) {
      toast.apiError(err, 'Failed to create room');
    } finally {
      setBusyKey('');
    }
  };

  const startEditingRoom = (room) => {
    if (editingRoomId === room.id) {
      setEditingRoomId('');
      return;
    }
    setEditingRoomId(room.id);
    setEditingRoomWorkersId('');
    setEditRoomForm({
      roomNo:
        room.roomNo !== null && room.roomNo !== undefined
          ? String(room.roomNo)
          : '',
      roomType: room.roomType || 'CLASSROOM',
      floorNo: String(room.floorNo ?? 1),
      buildingType: room.buildingType || '',
    });
  };

  const handleUpdateRoom = async (e, roomId) => {
    e.preventDefault();
    setBusyKey(`room-${roomId}`);
    try {
      await adminApi.updateRoom(roomId, {
        roomNo: editRoomForm.roomNo !== '' ? Number(editRoomForm.roomNo) : null,
        roomType: editRoomForm.roomType,
        floorNo: Number(editRoomForm.floorNo),
        buildingType: editRoomForm.buildingType || null,
      });
      setEditingRoomId('');
      toast.success('Room updated successfully.');
      await loadRoomsAndWorkers();
    } catch (err) {
      toast.apiError(err, 'Failed to update room');
    } finally {
      setBusyKey('');
    }
  };

  const handleDeleteRoom = (room) => {
    if (deletingRoomRef.current || busyKey) return;
    setPendingDeleteRoom(room);
  };

  const cancelDeleteRoom = useCallback(() => {
    if (deletingRoomRef.current) return;
    setPendingDeleteRoom(null);
  }, []);

  const confirmDeleteRoom = useCallback(async () => {
    const room = pendingDeleteRoom;
    if (!room?.id || deletingRoomRef.current || busyKey) {
      return;
    }

    deletingRoomRef.current = true;
    setBusyKey(`room-${room.id}`);
    try {
      await adminApi.deleteRoom(room.id);
      if (editingRoomId === room.id) {
        setEditingRoomId('');
      }
      if (editingRoomWorkersId === room.id) {
        setEditingRoomWorkersId('');
        setSelectedRoomWorkerIds([]);
      }
      setPendingDeleteRoom(null);
      toast.success('Room deleted.');
      await loadRoomsAndWorkers();
    } catch (err) {
      setPendingDeleteRoom(null);
      toast.apiError(err, 'Failed to delete room');
    } finally {
      deletingRoomRef.current = false;
      setBusyKey('');
    }
  }, [
    busyKey,
    editingRoomId,
    editingRoomWorkersId,
    loadRoomsAndWorkers,
    pendingDeleteRoom,
    toast,
  ]);

  const toggleWorkerForRoom = (workerId) => {
    setSelectedRoomWorkerIds((prev) =>
      prev.includes(workerId)
        ? prev.filter((id) => id !== workerId)
        : [...prev, workerId]
    );
  };

  const saveRoomWorkers = async (roomId) => {
    setBusyKey(`room-workers-${roomId}`);
    try {
      await adminApi.setRoomWorkers(roomId, selectedRoomWorkerIds);
      setEditingRoomWorkersId('');
      toast.success('Room worker assignments updated.');
      await loadRoomsAndWorkers();
    } catch (err) {
      toast.apiError(err, 'Failed to update room workers');
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div ref={pageRef} className="space-y-5">
      <div className="gsap-stagger">
        <PageHeader
          title="Manage Rooms & Worker Assignments"
          subtitle="Create or edit campus rooms and map responsible maintenance staff."
          actions={
            <button
              type="button"
              onClick={loadRoomsAndWorkers}
              disabled={loading}
              className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold disabled:opacity-60"
            >
              <FontAwesomeIcon icon={faRotateRight} />
              <span>Refresh</span>
            </button>
          }
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-12">
        {/* Notched Sand Create Room Card */}
        <section
          className="gsap-stagger dcp-card-sand relative overflow-hidden rounded-[32px] p-5 sm:p-6 xl:col-span-5"
          style={{ '--notch-bg': '#4B5E7E' }}
        >
          <span className="inline-flex rounded-full bg-[#4D6080] px-4 py-1.5 text-xs font-bold text-[#E9D9CA]">
            New Room
          </span>
          <div className="dcp-ticket-divider my-4">
            <span className="dcp-ticket-notch-left" />
            <span className="dcp-ticket-notch-right" />
          </div>

          <form onSubmit={handleCreateRoom} className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="number"
                min="0"
                placeholder="Room No (e.g. 101)"
                value={roomForm.roomNo}
                onChange={(e) =>
                  setRoomForm({ ...roomForm, roomNo: e.target.value })
                }
                className="dcp-input-on-sand"
              />
              <input
                type="number"
                required
                placeholder="Floor No"
                value={roomForm.floorNo}
                onChange={(e) =>
                  setRoomForm({ ...roomForm, floorNo: e.target.value })
                }
                className="dcp-input-on-sand"
              />
            </div>

            <select
              aria-label="Room type"
              value={roomForm.roomType}
              onChange={(e) =>
                setRoomForm({ ...roomForm, roomType: e.target.value })
              }
              className="dcp-input-on-sand"
            >
              {ROOM_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>

            <select
              aria-label="Building type"
              value={roomForm.buildingType}
              onChange={(e) =>
                setRoomForm({ ...roomForm, buildingType: e.target.value })
              }
              className="dcp-input-on-sand"
            >
              <option value="">No Building Specified</option>
              {BUILDING_TYPES.map((bt) => (
                <option key={bt} value={bt}>
                  {bt} Building
                </option>
              ))}
            </select>

            <div className="rounded-full bg-[#4D6080] p-1.5">
              <button
                type="submit"
                disabled={busyKey === 'create-room'}
                className="dcp-btn-flame inline-flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-extrabold disabled:opacity-60"
              >
                <FontAwesomeIcon icon={faPlus} />
                <span>
                  {busyKey === 'create-room' ? 'Creating...' : 'Create Room'}
                </span>
              </button>
            </div>
          </form>
        </section>

        {/* Rooms List */}
        <section className="gsap-stagger dcp-card-slate space-y-3 rounded-[32px] p-5 sm:p-6 xl:col-span-7">
          <h2 className="text-lg font-extrabold text-[#F6EDE4]">
            Campus Rooms ({rooms.length})
          </h2>

          <div className="space-y-3">
            {loading ? (
              <p className="py-8 text-center text-xs text-[#E9D9CA]/65">
                Loading rooms...
              </p>
            ) : rooms.length === 0 ? (
              <p className="dcp-surface-recessed rounded-2xl py-8 text-center text-xs text-[#E9D9CA]/65">
                No rooms added yet.
              </p>
            ) : (
              rooms.map((room) => {
                const isBusy =
                  busyKey === `room-${room.id}` ||
                  busyKey === `room-workers-${room.id}`;
                return (
                  <div
                    key={room.id}
                    className="dcp-surface-recessed rounded-[22px] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-bold text-[#F6EDE4]">
                          {formatRoomLabel(room)}
                        </p>
                        <p className="mt-0.5 break-words text-[#E9D9CA]/65">
                          Workers:{' '}
                          {room.workers?.length > 0
                            ? room.workers
                                .map((w) => `${w.firstName} ${w.lastName}`)
                                .join(', ')
                            : 'None assigned (routes to Admin)'}
                        </p>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => startEditingRoom(room)}
                          className="dcp-btn-slate inline-flex items-center gap-1 rounded-full px-3 py-1.5 font-semibold disabled:opacity-50"
                        >
                          <FontAwesomeIcon
                            icon={
                              editingRoomId === room.id ? faXmark : faPenToSquare
                            }
                          />
                          <span>
                            {editingRoomId === room.id ? 'Cancel' : 'Edit'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (editingRoomWorkersId === room.id) {
                              setEditingRoomWorkersId('');
                            } else {
                              setEditingRoomWorkersId(room.id);
                              setEditingRoomId('');
                              setSelectedRoomWorkerIds(room.workerIds || []);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-[#E9D9CA] px-3 py-1.5 font-bold text-[#1F2A3C] disabled:opacity-50"
                        >
                          <FontAwesomeIcon icon={faUsers} />
                          <span>Assign</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDeleteRoom(room)}
                          className="inline-flex items-center gap-1 rounded-full border border-[#F4721E]/50 px-3 py-1.5 font-semibold text-[#FFBE94] hover:bg-[#F4721E]/18 disabled:opacity-50"
                        >
                          <FontAwesomeIcon icon={faTrash} />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>

                    {editingRoomId === room.id && (
                      <form
                        onSubmit={(e) => handleUpdateRoom(e, room.id)}
                        className="mt-3 grid grid-cols-1 gap-2 border-t border-[#E9D9CA]/12 pt-3 sm:grid-cols-2"
                      >
                        <input
                          type="number"
                          min="0"
                          placeholder="Room No (optional)"
                          value={editRoomForm.roomNo}
                          onChange={(e) =>
                            setEditRoomForm({
                              ...editRoomForm,
                              roomNo: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        />
                        <input
                          type="number"
                          required
                          placeholder="Floor No"
                          value={editRoomForm.floorNo}
                          onChange={(e) =>
                            setEditRoomForm({
                              ...editRoomForm,
                              floorNo: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        />
                        <select
                          aria-label="Edit room type"
                          value={editRoomForm.roomType}
                          onChange={(e) =>
                            setEditRoomForm({
                              ...editRoomForm,
                              roomType: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        >
                          {ROOM_TYPES.map((rt) => (
                            <option key={rt} value={rt}>
                              {rt}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Edit building type"
                          value={editRoomForm.buildingType}
                          onChange={(e) =>
                            setEditRoomForm({
                              ...editRoomForm,
                              buildingType: e.target.value,
                            })
                          }
                          className="dcp-input !rounded-xl !py-1.5 !text-xs"
                        >
                          <option value="">No Building Specified</option>
                          {BUILDING_TYPES.map((bt) => (
                            <option key={bt} value={bt}>
                              {bt} Building
                            </option>
                          ))}
                        </select>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="dcp-btn-flame rounded-xl px-3 py-1.5 font-extrabold disabled:opacity-60 sm:col-span-2"
                        >
                          {isBusy ? 'Saving...' : 'Save Room'}
                        </button>
                      </form>
                    )}

                    {editingRoomWorkersId === room.id && (
                      <div className="mt-3 space-y-2.5 border-t border-[#E9D9CA]/12 pt-3">
                        {workers.length === 0 ? (
                          <p className="text-[#E9D9CA]/60">
                            Add workers first before assigning them to rooms.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {workers.map((w) => {
                              const checked = selectedRoomWorkerIds.includes(
                                w.id
                              );
                              return (
                                <label
                                  key={w.id}
                                  className={`inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 font-semibold transition ${
                                    checked
                                      ? 'border-[#F4721E] bg-[#F4721E]/22 text-white'
                                      : 'border-[#E9D9CA]/18 bg-[#435572] text-[#E9D9CA]/82'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleWorkerForRoom(w.id)}
                                    className="shrink-0 accent-[#F4721E]"
                                  />
                                  <span className="min-w-0 break-words">
                                    {w.firstName} {w.lastName}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => saveRoomWorkers(room.id)}
                          className="dcp-btn-flame rounded-full px-4 py-1.5 font-extrabold disabled:opacity-60"
                        >
                          {isBusy ? 'Saving...' : 'Save Assignments'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      <ConfirmModal
        open={Boolean(pendingDeleteRoom)}
        title="Delete Room"
        message="Are you sure you want to delete this room? Rooms with existing complaints cannot be deleted."
        subject={pendingDeleteRoom ? formatRoomLabel(pendingDeleteRoom) : ''}
        subjectLabel="Room"
        cancelLabel="Cancel"
        confirmLabel="Delete Room"
        loadingLabel="Deleting..."
        loading={
          Boolean(pendingDeleteRoom?.id) &&
          busyKey === `room-${pendingDeleteRoom.id}`
        }
        onCancel={cancelDeleteRoom}
        onConfirm={confirmDeleteRoom}
      />
    </div>
  );
}
