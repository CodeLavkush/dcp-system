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

  const total = Math.floor(num);
  if (total <= 0) return 'Not set';

  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (mins > 0) parts.push(`${mins}m`);
  if (secs > 0) parts.push(`${secs}s`);

  return parts.join(' ');
}

export function formatCountdown(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  const pad = (val) => String(val).padStart(2, '0');
  if (days > 0) {
    return `${days}d ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  if (hours > 0) {
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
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
