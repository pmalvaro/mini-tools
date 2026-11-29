import { TransitError } from './http.mjs';
import { fetchPagedCatalog } from './catalog.mjs';
import { identifier, makeArrival, normalizePoint, normalizeStop, parseMinutes, parseSourceDate } from './model.mjs';

function invalidResponse(message) {
  return new TransitError('invalid-response', message);
}

function recordsFromDetail(payload) {
  if (Array.isArray(payload)) return payload[0] ?? null;
  if (payload && typeof payload === 'object' && !Array.isArray(payload.result)) return payload;
  if (payload && Array.isArray(payload.result)) return payload.result[0] ?? null;
  return null;
}

function busArrivals(stop, destinos, sourceUpdatedAt, obtainedAt) {
  if (!Array.isArray(destinos)) return { arrivals: [], available: false };
  const arrivals = [];
  let allEntriesValid = true;
  for (const item of destinos) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      allEntriesValid = false;
      continue;
    }
    const line = identifier(item.linea);
    const destination = typeof item.destino === 'string' ? item.destino.trim() : '';
    if (!line || !destination) {
      allEntriesValid = false;
      continue;
    }
    const first = makeArrival(stop, line, destination, parseMinutes(item.primero), sourceUpdatedAt, obtainedAt);
    const second = makeArrival(stop, line, destination, parseMinutes(item.segundo), sourceUpdatedAt, obtainedAt);
    if (first) arrivals.push(first);
    else allEntriesValid = false;
    if (second) arrivals.push(second);
  }
  return { arrivals, available: sourceUpdatedAt !== null && allEntriesValid };
}

export function createBusAdapter(http, { now = Date.now } = {}) {
  return {
    async listStops({ signal } = {}) {
      const stops = await fetchPagedCatalog(http, 'poste-autobus.json', 'bus', signal);
      return {
        stops,
        obtainedAt: new Date(now()).toISOString(),
      };
    },

    async getStopSnapshot(id, { signal } = {}) {
      const requestedId = identifier(id);
      if (!requestedId) throw invalidResponse('El identificador de parada de autobús no es válido.');
      const raw = recordsFromDetail(await http.getJson(`poste-autobus/${encodeURIComponent(requestedId)}`, {
        params: { srsname: 'wgs84' }, signal, retry: false,
      }));
      if (!raw) throw invalidResponse('No se encontró la parada de autobús solicitada.');
      const stop = normalizeStop(raw, 'bus');
      if (!stop || stop.id !== requestedId) throw invalidResponse('La parada de autobús recibida no coincide con la solicitada.');
      const obtainedAt = new Date(now()).toISOString();
      const sourceUpdatedAt = parseSourceDate(raw.lastUpdated);
      const { arrivals, available } = busArrivals(stop, raw.destinos, sourceUpdatedAt, obtainedAt);
      const notices = (Array.isArray(raw.mensajes) ? raw.mensajes : [])
        .filter((text) => typeof text === 'string' && text.trim())
        .map((text) => ({ transport: 'bus', stopId: stop.id, text: text.trim(), sourceUpdatedAt, obtainedAt }));
      return { stop, arrivals, notices, sourceUpdatedAt, obtainedAt, arrivalsAvailable: available };
    },

    async getLine(id, { signal } = {}) {
      const requestedId = identifier(id);
      if (!requestedId) throw invalidResponse('El identificador de línea de autobús no es válido.');
      const payload = await http.getJson(`linea-autobus/${encodeURIComponent(requestedId)}.json`, {
        params: { srsname: 'wgs84' }, signal,
      });
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.result)) {
        throw invalidResponse('La respuesta de línea de autobús no es válida.');
      }
      const points = [];
      const paths = [];
      const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : null;
      for (const item of payload.result) {
        if (!item || typeof item !== 'object') continue;
        const geometry = item.geometry;
        if (geometry?.type === 'Point') {
          const coordinates = normalizePoint(geometry);
          if (coordinates) points.push({
            title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : null,
            coordinates,
          });
        } else if (geometry?.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
          for (const path of geometry.coordinates) {
            if (!Array.isArray(path)) continue;
            const clean = path.map((coord) => normalizePoint({ type: 'Point', coordinates: coord }));
            if (clean.length && clean.every(Boolean)) paths.push(clean);
          }
        }
      }
      return { line: { transport: 'bus', id: requestedId, title, stops: points, ...(paths.length ? { paths } : {}) }, obtainedAt: new Date(now()).toISOString() };
    },
  };
}
