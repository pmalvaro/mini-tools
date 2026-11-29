import { TransitError } from './http.mjs';
import { normalizeStop } from './model.mjs';

const PAGE_SIZE = 500;
const invalidResponse = (message) => new TransitError('invalid-response', message);

function assertPage(page, requestedStart) {
  if (!page || typeof page !== 'object' || Array.isArray(page)
      || !Number.isSafeInteger(page.totalCount) || page.totalCount < 0
      || !Number.isSafeInteger(page.start) || page.start < 0
      || !Number.isSafeInteger(page.rows) || page.rows < 0
      || !Array.isArray(page.result) || page.start !== requestedStart) {
    throw invalidResponse('La respuesta paginada no es válida.');
  }
  if (page.result.length > PAGE_SIZE) {
    throw invalidResponse('La página supera el tamaño solicitado.');
  }
}

export async function fetchPagedCatalog(http, path, transport, signal) {
  const stops = [];
  const seenIds = new Set();
  let start = 0;
  let expectedTotal = null;

  while (expectedTotal === null || start < expectedTotal) {
    const page = await http.getJson(path, { params: { rows: PAGE_SIZE, start, srsname: 'wgs84' }, signal });
    assertPage(page, start);
    if (expectedTotal === null) expectedTotal = page.totalCount;
    if (expectedTotal === 0 && page.result.length === 0) return stops;
    if (page.totalCount !== expectedTotal || page.result.length === 0) {
      throw invalidResponse('La paginación del catálogo no avanzó correctamente.');
    }
    for (const record of page.result) {
      const stop = normalizeStop(record, transport);
      if (!stop || seenIds.has(stop.id)) throw invalidResponse('El catálogo contiene identificadores ausentes o repetidos.');
      seenIds.add(stop.id);
      stops.push(stop);
    }
    // On short pages the API can echo the requested limit in rows.
    const nextStart = start + page.result.length;
    if (!Number.isSafeInteger(nextStart) || nextStart <= start || nextStart > expectedTotal) {
      throw invalidResponse('La paginación del catálogo no avanzó correctamente.');
    }
    start = nextStart;
  }
  return stops;
}
