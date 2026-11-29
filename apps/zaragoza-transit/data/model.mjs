const madrid = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Madrid',
  calendar: 'gregory',
  numberingSystem: 'latn',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function identifier(value) {
  if (typeof value === 'string') return value.trim() || null;
  return Number.isSafeInteger(value) ? String(value) : null;
}

function text(value) {
  return typeof value === 'string' ? value.trim() || null : null;
}

export function normalizePoint(geometry) {
  if (geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates)) return null;
  const [longitude, latitude] = geometry.coordinates;
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isFinite(latitude) || Math.abs(latitude) > 90) return null;
  return { longitude, latitude };
}

export function normalizeStop(raw, transport) {
  const id = identifier(raw?.id);
  if (id === null) return null;
  return {
    transport,
    id,
    title: text(raw.title),
    coordinates: normalizePoint(raw.geometry),
    gtfsId: identifier(raw.gtfsId),
  };
}

function madridWallTime(instant) {
  const parts = Object.fromEntries(madrid.formatToParts(instant).map(({ type, value }) => [type, value]));
  return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
}

export function parseSourceDate(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(value.trim());
  if (!match) return null;

  const [, date, hoursAndMinutes, seconds = '00', fraction = '', zone] = match;
  const wallIso = `${date}T${hoursAndMinutes}:${seconds}`;
  const wall = Date.parse(`${wallIso}Z`);
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 19) !== wallIso) return null;

  const milliseconds = fraction ? Number(fraction) * 1000 : 0;
  if (zone) {
    const instant = Date.parse(`${wallIso}${fraction}${zone}`);
    return Number.isFinite(instant) ? new Date(instant).toISOString() : null;
  }

  // The wall clock can occur twice, or not at all, when Madrid changes offset.
  const day = 86_400_000;
  const offsets = new Set([wall - day, wall, wall + day].map((instant) => madridWallTime(instant) - instant));
  const candidates = [...offsets].map((offset) => wall - offset)
    .filter((instant) => Number.isFinite(instant) && madridWallTime(instant) === wall);
  return candidates.length === 1 ? new Date(candidates[0] + milliseconds).toISOString() : null;
}

export function parseMinutes(value) {
  if (typeof value === 'string') {
    const match = /^(\d+)(?:\s+(?:minuto(?:s)?|min))?\.?$/i.exec(value.trim());
    if (!match) return null;
    value = Number(match[1]);
  }
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function makeArrival(stop, line, destination, minutes, sourceUpdatedAt, obtainedAt) {
  line = identifier(line);
  destination = text(destination);
  const source = sourceUpdatedAt === null ? NaN : Date.parse(sourceUpdatedAt);
  if (minutes === null || line === null || destination === null || !Number.isFinite(source)) return null;
  const estimatedAt = new Date(source + minutes * 60_000);
  if (!Number.isFinite(estimatedAt.getTime())) return null;
  return {
    transport: stop.transport,
    stopId: stop.id,
    line,
    destination,
    estimatedAt: estimatedAt.toISOString(),
    sourceUpdatedAt,
    obtainedAt,
  };
}
