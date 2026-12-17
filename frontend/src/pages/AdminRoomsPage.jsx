import {
  faPenToSquare,
  faPlus,
  faRotateRight,
  faTrash,
  faUsers,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../api/endpoints.js';
import AlertBanner from '../components/AlertBanner.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { BUILDING_TYPES, ROOM_TYPES } from '../utils/constants.js';
import { formatRoomLabel, getApiErrorMessage } from '../utils/formatters.js';

export default function AdminRoomsPage() {
  const [rooms, setRooms] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState({ type: 'error', message: '' });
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
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to load rooms and workers'),
      });
    } finally {
      setLoading(false);
    }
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
          setBanner({
            type: 'error',
            message: getApiErrorMessage(
              err,
              'Failed to load rooms and workers'
            ),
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

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });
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
      setBanner({ type: 'success', message: 'Room created successfully.' });
      await loadRoomsAndWorkers();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to create room'),
      });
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
    setBanner({ type: 'error', message: '' });
    setBusyKey(`room-${roomId}`);
    try {
      await adminApi.updateRoom(roomId, {
        roomNo: editRoomForm.roomNo !== '' ? Number(editRoomForm.roomNo) : null,
        roomType: editRoomForm.roomType,
        floorNo: Number(editRoomForm.floorNo),
        buildingType: editRoomForm.buildingType || null,
      });
      setEditingRoomId('');
      setBanner({ type: 'success', message: 'Room updated successfully.' });
      await loadRoomsAndWorkers();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to update room'),
      });
    } finally {
      setBusyKey('');
    }
  };

  const handleDeleteRoom = async (room) => {
    const confirmed = window.confirm(
      `Delete ${formatRoomLabel(room)}? Rooms with existing complaints cannot be deleted.`
    );
    if (!confirmed) return;

    setBanner({ type: 'error', message: '' });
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
      setBanner({ type: 'success', message: 'Room deleted.' });
      await loadRoomsAndWorkers();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to delete room'),
      });
    } finally {
      setBusyKey('');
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
    setBusyKey(`room-workers-${roomId}`);
    try {
      await adminApi.setRoomWorkers(roomId, selectedRoomWorkerIds);
      setEditingRoomWorkersId('');
      setBanner({
        type: 'success',
        message: 'Room worker assignments updated.',
      });
      await loadRoomsAndWorkers();
    } catch (err) {
      setBanner({
        type: 'error',
        message: getApiErrorMessage(err, 'Failed to update room workers'),
      });
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Manage Rooms & Worker Assignments"
        subtitle="Create or edit campus rooms and assign responsible staff."
        actions={
          <button
            type="button"
            onClick={loadRoomsAndWorkers}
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
          onSubmit={handleCreateRoom}
          className="grid grid-cols-1 gap-2.5 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
        >
          <input
            type="number"
            min="0"
            placeholder="Room No (e.g. 101)"
            value={roomForm.roomNo}
            onChange={(e) =>
              setRoomForm({ ...roomForm, roomNo: e.target.value })
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <input
            type="number"
            required
            placeholder="Floor No"
            value={roomForm.floorNo}
            onChange={(e) =>
              setRoomForm({ ...roomForm, floorNo: e.target.value })
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <select
            aria-label="Room type"
            value={roomForm.roomType}
            onChange={(e) =>
              setRoomForm({ ...roomForm, roomType: e.target.value })
            }
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
            className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
            disabled={busyKey === 'create-room'}
            className="inline-flex w-full min-w-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 sm:col-span-2"
          >
            <FontAwesomeIcon icon={faPlus} />
            <span>
              {busyKey === 'create-room' ? 'Creating...' : 'Create Room'}
            </span>
          </button>
        </form>

        <div className="space-y-2.5">
          {loading ? (
            <p className="py-4 text-center text-xs text-slate-500">
              Loading rooms...
            </p>
          ) : rooms.length === 0 ? (
            <p className="text-xs text-slate-500">No rooms added yet.</p>
          ) : (
            rooms.map((room) => {
              const isBusy =
                busyKey === `room-${room.id}` ||
                busyKey === `room-workers-${room.id}`;
              return (
                <div
                  key={room.id}
                  className="rounded-lg border border-slate-200 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium text-slate-900">
                        {formatRoomLabel(room)}
                      </p>
                      <p className="break-words text-slate-500">
                        Workers:{' '}
                        {room.workers?.length > 0
                          ? room.workers
                              .map((w) => `${w.firstName} ${w.lastName}`)
                              .join(', ')
                          : 'None assigned'}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => startEditingRoom(room)}
                        className="inline-flex items-center gap-1 font-medium text-slate-700 hover:underline disabled:opacity-50"
                      >
                        <FontAwesomeIcon
                          icon={editingRoomId === room.id ? faXmark : faPenToSquare}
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
                        className="inline-flex items-center gap-1 font-medium text-slate-800 hover:underline disabled:opacity-50"
                      >
                        <FontAwesomeIcon icon={faUsers} />
                        <span>Assign Workers</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteRoom(room)}
                        className="inline-flex items-center gap-1 text-rose-600 hover:underline disabled:opacity-50"
                      >
                        <FontAwesomeIcon icon={faTrash} />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>

                  {editingRoomId === room.id && (
                    <form
                      onSubmit={(e) => handleUpdateRoom(e, room.id)}
                      className="mt-2.5 grid grid-cols-1 gap-2 border-t border-slate-100 pt-2.5 sm:grid-cols-2"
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
                        className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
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
                        className="w-full min-w-0 rounded bg-slate-900 px-2.5 py-1 font-medium text-white disabled:opacity-60 sm:col-span-2"
                      >
                        {isBusy ? 'Saving...' : 'Save Room'}
                      </button>
                    </form>
                  )}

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
                              className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1"
                            >
                              <input
                                type="checkbox"
                                checked={selectedRoomWorkerIds.includes(w.id)}
                                onChange={() => toggleWorkerForRoom(w.id)}
                                className="shrink-0"
                              />
                              <span className="min-w-0 break-words">
                                {w.firstName} {w.lastName}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => saveRoomWorkers(room.id)}
                        className="rounded bg-slate-900 px-2.5 py-1 font-medium text-white disabled:opacity-60"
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
  );
}
