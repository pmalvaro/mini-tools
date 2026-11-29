import test from 'node:test';
import assert from 'node:assert/strict';
import { createBusAdapter } from '../../apps/zaragoza-transit/data/bus.mjs';
import { createTramAdapter } from '../../apps/zaragoza-transit/data/tram.mjs';

const FIXED_NOW = Date.parse('2026-11-29T10:00:00.000Z');
const point = (id, title, longitude = -0.89, latitude = 41.65) => ({
  id, title, geometry: { type: 'Point', coordinates: [longitude, latitude] }, gtfsId: '17359',
});

function mockHttp(responses) {
  const calls = [];
  return {
    calls,
    getJson: async (path, options = {}) => {
      calls.push({ path, ...options });
      const response = typeof responses === 'function'
        ? await responses(path, options)
        : responses[`${path}?${options.params?.start ?? ''}`] ?? responses[path];
      if (response instanceof Error) throw response;
      if (response === undefined) throw new Error(`Unexpected request: ${path}`);
      return response;
    },
  };
}

test('bus catalog paginates with offsets and normalizes records', async () => {
  const http = mockHttp((path, { params }) => ({
    totalCount: 3,
    start: params.start,
    rows: 500,
    result: params.start === 0 ? [point('688', 'Plaza Aragón'), point('689', 'Paseo Independencia')]
      : [point('690', 'Gran Vía')],
  }));
  const adapter = createBusAdapter(http, { now: () => FIXED_NOW });
  const result = await adapter.listStops();
  assert.deepEqual(http.calls.map(({ params }) => params.start), [0, 2]);
  assert.equal(http.calls[0].params.srsname, 'wgs84');
  assert.equal(result.stops.length, 3);
  assert.deepEqual(result.stops[0], {
    transport: 'bus', id: '688', title: 'Plaza Aragón',
    coordinates: { longitude: -0.89, latitude: 41.65 }, gtfsId: '17359',
  });
  assert.equal(result.obtainedAt, new Date(FIXED_NOW).toISOString());
});

test('tram catalog paginates and forwards abort signal', async () => {
  const signal = { aborted: false };
  const http = mockHttp((path, { params }) => ({
    totalCount: 2, start: params.start, rows: 1,
    result: [point(`T${params.start + 1}`, 'Parada')],
  }));
  const result = await createTramAdapter(http, { now: () => FIXED_NOW }).listStops({ signal });
  assert.deepEqual(http.calls.map((call) => call.params.start), [0, 1]);
  assert.ok(http.calls.every((call) => call.signal === signal));
  assert.ok(result.stops.every((stop) => stop.transport === 'tram'));
});

test('bus snapshot normalizes known arrivals and keeps availability false for partial data', async () => {
  const http = mockHttp({ 'poste-autobus/688': {
    ...point('688', 'Plaza Aragón'),
    lastUpdated: '2026-11-29T09:22:02',
    destinos: [
      { linea: '28', destino: 'Peñaflor', primero: '26 minutos.', segundo: '52 minutos.' },
      { linea: '7', destino: 'Centro', primero: 'Sin servicio', segundo: '11 minutos.' },
    ],
    mensajes: ['  Desvío por obras.  ', '', 42],
  } });
  const signal = { test: true };
  const result = await createBusAdapter(http, { now: () => FIXED_NOW }).getStopSnapshot('688', { signal });
  assert.equal(http.calls[0].path, 'poste-autobus/688');
  assert.equal(http.calls[0].retry, false);
  assert.equal(http.calls[0].signal, signal);
  assert.equal(http.calls[0].params.srsname, 'wgs84');
  assert.equal(result.stop.id, '688');
  assert.equal(result.arrivals.length, 3);
  assert.deepEqual(result.arrivals.map((arrival) => arrival.estimatedAt), [
    '2026-11-29T08:48:02.000Z', '2026-11-29T09:14:02.000Z', '2026-11-29T08:33:02.000Z',
  ]);
  assert.equal(result.arrivalsAvailable, false);
  assert.deepEqual(result.notices.map(({ text }) => text), ['Desvío por obras.']);
  assert.equal(result.obtainedAt, new Date(FIXED_NOW).toISOString());
});

test('tram snapshot parses arrival minutes and notices', async () => {
  const http = mockHttp({ 'parada-tranvia/T01.json': {
    ...point('T01', 'Plaza del Pilar'), lastUpdated: '2026-11-29T09:22:02',
    destinos: [{ linea: 'L1', destino: 'MAGO DE OZ', minutos: 8 }],
    mensajes: ['Servicio normal'],
  } });
  const result = await createTramAdapter(http, { now: () => FIXED_NOW }).getStopSnapshot('T01');
  assert.equal(http.calls[0].path, 'parada-tranvia/T01.json');
  assert.equal(http.calls[0].retry, false);
  assert.equal(result.arrivalsAvailable, true);
  assert.equal(result.arrivals.length, 1);
  assert.equal(result.arrivals[0].line, 'L1');
  assert.equal(result.arrivals[0].destination, 'MAGO DE OZ');
  assert.equal(result.arrivals[0].estimatedAt, '2026-11-29T08:30:02.000Z');
  assert.equal(result.notices[0].transport, 'tram');
});

test('bus line keeps point stops and normalizes multiline geometry', async () => {
  const http = mockHttp({ 'linea-autobus/28.json': {
    title: 'Línea 28', result: [
      point('p1', 'Parada A', -0.9, 41.6),
      { geometry: { type: 'MultiLineString', coordinates: [
        [[-0.9, 41.6], [-0.8, 41.7], ['bad', 10]], [[-0.7, 41.8]],
      ] } },
      { geometry: { type: 'Polygon', coordinates: [] } },
    ],
  } });
  const result = await createBusAdapter(http, { now: () => FIXED_NOW }).getLine('28');
  assert.equal(http.calls[0].path, 'linea-autobus/28.json');
  assert.equal(http.calls[0].params.srsname, 'wgs84');
  assert.equal(result.line.title, 'Línea 28');
  assert.deepEqual(result.line.stops, [{
    title: 'Parada A', coordinates: { longitude: -0.9, latitude: 41.6 },
  }]);
  assert.deepEqual(result.line.paths, [
    [{ longitude: -0.7, latitude: 41.8 }],
  ]);
});

test('empty catalog is valid and catalog rejects repeated IDs across changing pages', async () => {
  const emptyHttp = mockHttp({ 'parada-tranvia.json': { totalCount: 0, start: 0, rows: 0, result: [] } });
  assert.deepEqual((await createTramAdapter(emptyHttp).listStops()).stops, []);

  const repeatedHttp = mockHttp((path, { params }) => ({
    totalCount: 2, start: params.start, rows: 1,
    result: [point('same', params.start === 0 ? 'Antes' : 'Actualizado')],
  }));
  await assert.rejects(createBusAdapter(repeatedHttp).listStops(), (error) => error?.kind === 'invalid-response');
});

test('catalog rejects an invalid page that cannot make progress', async () => {
  const http = mockHttp({ 'parada-tranvia.json': {
    totalCount: 4, start: 0, rows: 0, result: [],
  } });
  await assert.rejects(
    createTramAdapter(http).listStops(),
    (error) => error?.kind === 'invalid-response',
  );
});
