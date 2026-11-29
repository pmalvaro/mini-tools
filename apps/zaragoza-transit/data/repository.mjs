import { createHttpClient, TransitError } from './http.mjs';
import { createBusAdapter } from './bus.mjs';
import { createTramAdapter } from './tram.mjs';
import { createStorage } from './storage.mjs';
import { createFreshnessPolicy } from './freshness.mjs';
import { identifier } from './model.mjs';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const isNullableText = (value) => value === null || isText(value);
const isTime = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const isNullableTime = (value) => value === null || isTime(value);
const isTransport = (value) => value === 'bus' || value === 'tram';
const isPosition = (value) => isRecord(value) &&
  Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180 &&
  Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90;
const isCoordinates = (value) => value === null || isPosition(value);

function isStop(stop, transport) {
  return isRecord(stop) && stop.transport === transport && isText(stop.id) &&
    isNullableText(stop.title) && isCoordinates(stop.coordinates) && isNullableText(stop.gtfsId);
}

function isCatalog(value, transport) {
  return isRecord(value) && isTime(value.obtainedAt) && Array.isArray(value.stops) &&
    value.stops.every((stop) => isStop(stop, transport));
}

function isLine(value, id) {
  const line = value?.line;
  return isTime(value?.obtainedAt) && isRecord(line) && line.transport === 'bus' &&
    line.id === id && isNullableText(line.title) && Array.isArray(line.stops) &&
    line.stops.every((stop) => isRecord(stop) && isNullableText(stop.title) && isCoordinates(stop.coordinates)) &&
    (line.paths === undefined || (Array.isArray(line.paths) &&
      line.paths.every((path) => Array.isArray(path) && path.every(isPosition))));
}

function isSnapshot(value, transport, id) {
  if (!isRecord(value) || !isStop(value.stop, transport) || value.stop.id !== id ||
      !isTime(value.obtainedAt) || !isNullableTime(value.sourceUpdatedAt) ||
      typeof value.arrivalsAvailable !== 'boolean' || !Array.isArray(value.arrivals) ||
      !Array.isArray(value.notices)) return false;
  const matchesSnapshot = (item) => isRecord(item) && item.transport === transport &&
    item.stopId === id && item.sourceUpdatedAt === value.sourceUpdatedAt && item.obtainedAt === value.obtainedAt;
  return value.arrivals.every((item) => matchesSnapshot(item) && isText(item.line) &&
    isText(item.destination) && isTime(item.sourceUpdatedAt) && isTime(item.estimatedAt) &&
    Date.parse(item.estimatedAt) >= Date.parse(item.sourceUpdatedAt)) &&
    value.notices.every((item) => matchesSnapshot(item) && isText(item.text));
}

function isPreferences(value) {
  return isRecord(value) && Object.keys(value).every((key) => key === 'refreshIntervalMs') &&
    (value.refreshIntervalMs === undefined ||
      (Number.isSafeInteger(value.refreshIntervalMs) && value.refreshIntervalMs > 0 &&
       value.refreshIntervalMs <= 2_147_483_647));
}

function isFavorites(value) {
  return Array.isArray(value) && value.every((item) => isRecord(item) &&
    Object.keys(item).length === 2 && isTransport(item.transport) && isText(item.id)) &&
    new Set(value.map(({ transport, id }) => `${transport}:${id}`)).size === value.length;
}

function resourceId(id) {
  const normalized = identifier(id);
  if (normalized === null) throw new TypeError('A stop or line ID is required.');
  return normalized;
}

export function createTransitRepository({
  http = createHttpClient(),
  now = Date.now,
  storage = createStorage(),
  policy = createFreshnessPolicy(),
} = {}) {
  const adapters = { bus: createBusAdapter(http, { now }), tram: createTramAdapter(http, { now }) };

  function adapter(transport) {
    if (!isTransport(transport)) throw new TypeError('Expected bus or tram.');
    return adapters[transport];
  }

  function catalog(transport) {
    const provider = adapter(transport);
    return {
      key: `catalog:${transport}`,
      validate: (value) => isCatalog(value, transport),
      acquire: (options) => provider.listStops(options),
    };
  }

  function line(id) {
    id = resourceId(id);
    return {
      key: `line:bus:${id}`,
      validate: (value) => isLine(value, id),
      acquire: (options) => adapters.bus.getLine(id, options),
    };
  }

  function snapshot(transport, id) {
    const provider = adapter(transport);
    id = resourceId(id);
    return {
      key: `snapshot:${transport}:${id}`,
      validate: (value) => isSnapshot(value, transport, id),
      acquire: (options) => provider.getStopSnapshot(id, options),
      dynamic: true,
    };
  }

  function result(resource, value, origin, error = null, storageError = null) {
    let freshness = null;
    if (value !== null) {
      freshness = resource.dynamic
        ? policy.dynamicStatus(value.sourceUpdatedAt, now())
        : policy.staticStatus(value.obtainedAt, now());
    }
    return { value, origin, freshness, error, storageError };
  }

  function read(resource) {
    const { value, storageError } = storage.read(resource.key, resource.validate);
    const cached = result(resource, value, value === null ? 'none' : 'local', null, storageError);
    if (cached.freshness === 'expired' && !resource.dynamic) {
      return result(resource, null, 'none', null, storage.remove(resource.key) ?? storageError);
    }
    return cached;
  }

  async function refresh(resource, { signal, force = false } = {}) {
    const before = read(resource);
    if (!resource.dynamic && !force && before.freshness === 'fresh') return before;

    let incoming;
    try {
      incoming = await resource.acquire({ signal });
      if (!resource.validate(incoming)) {
        throw new TransitError('invalid-response', 'The normalized resource is incomplete or invalid.');
      }
    } catch (error) {
      return { ...read(resource), error };
    }

    const latest = read(resource);
    if (resource.dynamic) {
      if (!incoming.arrivalsAvailable) {
        const error = new TransitError('invalid-response', 'The source did not provide a complete arrivals update.');
        // Valid notices may still be useful even when the arrivals payload is missing.
        return latest.value && ['fresh', 'stale'].includes(latest.freshness)
          ? { ...latest, error, latestPartial: incoming }
          : result(resource, incoming, 'network', error, latest.storageError);
      }
      if (latest.value?.sourceUpdatedAt > incoming.sourceUpdatedAt) return latest;
    } else if (latest.value?.obtainedAt > incoming.obtainedAt) {
      return latest;
    }

    const storageError = storage.write(resource.key, incoming, resource.validate);
    return result(resource, incoming, 'network', null, storageError);
  }

  return {
    getCatalog: (transport) => read(catalog(transport)),
    refreshCatalog: (transport, options) => refresh(catalog(transport), options),
    removeCatalog: (transport) => storage.remove(catalog(transport).key),
    getLine: (id) => read(line(id)),
    refreshLine: (id, options) => refresh(line(id), options),
    removeLine: (id) => storage.remove(line(id).key),
    getStopSnapshot: (transport, id) => read(snapshot(transport, id)),
    refreshStopSnapshot: (transport, id, options) => refresh(snapshot(transport, id), options),
    removeStopSnapshot: (transport, id) => storage.remove(snapshot(transport, id).key),
    getPreferences: () => storage.read('preferences', isPreferences),
    savePreferences: (preferences) => storage.write('preferences', preferences, isPreferences),
    removePreferences: () => storage.remove('preferences'),
    getFavorites: () => storage.read('favorites', isFavorites),
    saveFavorites: (favorites) => storage.write('favorites', favorites, isFavorites),
    removeFavorites: () => storage.remove('favorites'),
    assessSnapshot: (snapshot) => policy.dynamicStatus(snapshot.sourceUpdatedAt, now()),
    assessArrival: (arrival) => policy.assessArrival(arrival, now()),
  };
}
