export function formatRoomLabel(room) {
  if (!room) return 'Unknown Room';
  const roomNumber =
    room.roomNo !== null && room.roomNo !== undefined ? ` #${room.roomNo}` : '';
  const building = room.buildingType ? ` • ${room.buildingType}` : '';
  return `${room.roomType}${roomNumber} (Floor ${room.floorNo}${building})`;
}

export function formatDurationSeconds(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num <= 0) return 'Not set';
  if (num % 86400 === 0) {
    const days = num / 86400;
    return `${days}d (${num}s)`;
  }
  if (num % 3600 === 0) {
    const hours = num / 3600;
    return `${hours}h (${num}s)`;
  }
  if (num % 60 === 0) {
    const mins = num / 60;
    return `${mins}m (${num}s)`;
  }
  return `${num}s`;
}

export function formatDateTime(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString();
}

export function getApiErrorMessage(err, fallback = 'Something went wrong') {
  const data = err?.response?.data;
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    return data.errors
      .map((item) => (item.field ? `${item.field}: ${item.message}` : item.message))
      .join(', ');
  }
  if (data?.message) {
    return data.message;
  }
  if (err?.message) {
    return err.message;
  }
  return fallback;
}
