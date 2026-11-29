import { TransitError } from './http.mjs';
import { identifier, makeArrival, normalizeStop, parseMinutes, parseSourceDate } from './model.mjs';
import { fetchPagedCatalog } from './catalog.mjs';

function invalidResponse(message) {
  return new TransitError(message, { kind: 'invalid-response' });
}

function detailRecord(payload) {
  if (Array.isArray(payload)) return payload[0] ?? null;
  if (!payload || typeof payload !== 'object') return null;
  return Array.isArray(payload.result) ? payload.result[0] ?? null : payload;
}

export function createTramAdapter(http, { now = Date.now } = {}) {
  return {
    async listStops({ signal } = {}) {
      const stops = await fetchPagedCatalog(http, 'parada-tranvia.json', 'tram', signal);
      return {
        stops,
        obtainedAt: new Date(now()).toISOString(),
      };
    },

    async getStopSnapshot(id, { signal } = {}) {
      const requestedId = identifier(id);
      if (!requestedId) throw invalidResponse('El identificador de parada de tranvía no es válido.');
      const raw = detailRecord(await http.getJson(`parada-tranvia/${encodeURIComponent(requestedId)}.json`, {
        params: { srsname: 'wgs84' }, signal, retry: false,
      }));
      if (!raw) throw invalidResponse('No se encontró la parada de tranvía solicitada.');
      const stop = normalizeStop(raw, 'tram');
      if (!stop || stop.id !== requestedId) throw invalidResponse('La parada de tranvía recibida no coincide con la solicitada.');
      const obtainedAt = new Date(now()).toISOString();
      const sourceUpdatedAt = parseSourceDate(raw.lastUpdated);
      const arrivals = [];
      let arrivalsAvailable = sourceUpdatedAt !== null && Array.isArray(raw.destinos);
      if (Array.isArray(raw.destinos)) {
        for (const item of raw.destinos) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            arrivalsAvailable = false;
            continue;
          }
          const line = identifier(item.linea);
          const destination = typeof item.destino === 'string' ? item.destino.trim() : '';
          const minutes = parseMinutes(item.minutos);
          const arrival = line && destination && minutes !== null
            ? makeArrival(stop, line, destination, minutes, sourceUpdatedAt, obtainedAt)
            : null;
          if (arrival) arrivals.push(arrival);
          else arrivalsAvailable = false;
        }
      }
      const notices = (Array.isArray(raw.mensajes) ? raw.mensajes : [])
        .filter((text) => typeof text === 'string' && text.trim())
        .map((text) => ({ transport: 'tram', stopId: stop.id, text: text.trim(), sourceUpdatedAt, obtainedAt }));
      return { stop, arrivals, notices, sourceUpdatedAt, obtainedAt, arrivalsAvailable };
    },
  };
}
