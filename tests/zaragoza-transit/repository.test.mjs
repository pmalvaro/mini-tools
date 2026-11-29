import assert from 'node:assert/strict';
import test from 'node:test';
import { TransitError } from '../../apps/zaragoza-transit/data/http.mjs';
import { createTransitRepository } from '../../apps/zaragoza-transit/data/repository.mjs';
import { createStorage } from '../../apps/zaragoza-transit/data/storage.mjs';

const source = '2026-11-29T17:00:00.000Z';
const stop = {
  id: '101',
  title: 'Avenida de la Academia',
  lastUpdated: source,
  destinos: [{ linea: 'L1', destino: 'Mago de Oz', minutos: 8 }],
  mensajes: ['Aviso de prueba'],
};
const catalog = { start: 0, totalCount: 1, rows: 1, result: [stop] };

function setup(initialResponse) {
  let time = Date.parse(source);
  let calls = 0;
  let reply = initialResponse;
  const entries = new Map();
  const backend = {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
  const storage = createStorage({ getStorage: () => backend });
  const repository = createTransitRepository({
    now: () => time,
    http: {
      async getJson() {
        calls += 1;
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
    storage,
  });
  return {
    repository,
    entries,
    backend,
    tick(ms) { time += ms; },
    respond(next) { reply = next; },
    calls: () => calls,
  };
}

test('preserves the last successful snapshot after network and incomplete updates', async () => {
  const env = setup(stop);
  const { repository } = env;
  assert.equal(repository.getStopSnapshot('tram', '101').origin, 'none');
  const first = await repository.refreshStopSnapshot('tram', '101');
  assert.equal(first.origin, 'network');
  assert.equal(first.value.arrivals[0].estimatedAt, '2026-11-29T17:08:00.000Z');
  env.tick(180_000);

  const networkError = new TransitError('unavailable', 'HTTP 503', { status: 503 });
  env.respond(networkError);
  const fallback = await repository.refreshStopSnapshot('tram', '101');
  assert.equal(fallback.origin, 'local');
  assert.equal(fallback.freshness, 'stale');
  assert.equal(fallback.error, networkError);
  assert.deepEqual(fallback.value, first.value);

  env.respond({ ...stop, lastUpdated: null, mensajes: ['Nuevo aviso'] });
  const partial = await repository.refreshStopSnapshot('tram', '101');
  assert.deepEqual(partial.value, first.value);
  assert.equal(partial.error.kind, 'invalid-response');
  assert.equal(partial.latestPartial.notices[0].text, 'Nuevo aviso');
  assert.deepEqual(repository.getStopSnapshot('tram', '101').value, first.value);

  env.tick(420_000);
  assert.equal(repository.getStopSnapshot('tram', '101').freshness, 'expired');
  assert.equal(repository.assessArrival(first.value.arrivals[0]).remainingMinutes, null);
});

test('keeps newer source data and accepts an explicit empty arrivals array with a valid timestamp', async () => {
  const env = setup(stop);
  const { repository } = env;
  await repository.refreshStopSnapshot('tram', '101');

  env.respond({ ...stop, lastUpdated: '2026-11-29T16:59:00Z', destinos: [] });
  assert.equal((await repository.refreshStopSnapshot('tram', '101')).value.arrivals.length, 1);

  env.tick(60_000);
  env.respond({ ...stop, lastUpdated: '2026-11-29T17:01:00Z', destinos: [] });
  const updated = await repository.refreshStopSnapshot('tram', '101');
  assert.equal(updated.origin, 'network');
  assert.deepEqual(updated.value.arrivals, []);
  assert.deepEqual(repository.getStopSnapshot('tram', '101').value, updated.value);
});

test('refreshes static resources on demand and discards entries beyond their retention', async () => {
  const env = setup(catalog);
  const { repository } = env;
  assert.equal((await repository.refreshCatalog('tram')).origin, 'network');
  assert.equal((await repository.refreshCatalog('tram')).origin, 'local');
  assert.equal(env.calls(), 1);
  assert.equal(repository.getCatalog('tram').value.stops[0].title, stop.title);

  env.tick(86_400_000);
  env.respond(new TransitError('network', 'Offline'));
  const stale = await repository.refreshCatalog('tram');
  assert.equal(stale.freshness, 'stale');
  assert.equal(stale.error.kind, 'network');

  env.tick(29 * 86_400_000);
  assert.equal(repository.getCatalog('tram').origin, 'none');
  assert.equal(env.entries.has('zaragoza-transit:catalog:tram'), false);
});

test('handles corrupt and unsupported cached data, quota errors and selective deletion', async () => {
  const env = setup(stop);
  const { repository, entries, backend } = env;
  entries.set('zaragoza-transit:favorites', '{"version":2,"value":[]}');
  assert.equal(repository.getFavorites().storageError.kind, 'invalid-data');
  entries.set('zaragoza-transit:favorites', '{broken');
  assert.equal(repository.getFavorites().storageError.kind, 'invalid-data');
  const favorites = [{ transport: 'tram', id: '101' }];
  assert.throws(() => repository.saveFavorites([...favorites, ...favorites]), TypeError);
  assert.equal(repository.saveFavorites(favorites), null);
  assert.equal(repository.savePreferences({ refreshIntervalMs: 90_000 }), null);

  backend.setItem = () => { throw new Error('Quota exceeded'); };
  const fresh = await repository.refreshStopSnapshot('tram', '101');
  assert.equal(fresh.origin, 'network');
  assert.equal(fresh.storageError.kind, 'write');
  assert.deepEqual(repository.getStopSnapshot('tram', '101').value, fresh.value);
  assert.equal(repository.removeFavorites(), null);
  assert.equal(repository.getFavorites().value, null);
  assert.deepEqual(repository.getPreferences().value, { refreshIntervalMs: 90_000 });

  backend.getItem = () => { throw new Error('Access denied'); };
  assert.equal(repository.getPreferences().storageError.kind, 'read');
  backend.removeItem = () => { throw new Error('Access denied'); };
  assert.equal(repository.removeStopSnapshot('tram', '101').kind, 'remove');
  assert.equal(repository.getStopSnapshot('tram', '101').value, null);
});
