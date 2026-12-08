import assert from 'node:assert/strict';
import test from 'node:test';
import { createBusAdapter } from '../../apps/zaragoza-transit/data/bus.mjs';
import { createHttpClient } from '../../apps/zaragoza-transit/data/http.mjs';
import { createTramAdapter } from '../../apps/zaragoza-transit/data/tram.mjs';

const origin = 'https://pmalvaro.github.io';
const skip = process.env.ZARAGOZA_TRANSIT_LIVE !== '1' && 'Set ZARAGOZA_TRANSIT_LIVE=1 to query the municipal API.';

for (const [transport, stopId, createAdapter] of [
  ['bus', 'tuzsa-798', createBusAdapter],
  ['tram', '101', createTramAdapter],
]) {
  test(`municipal ${transport} arrivals endpoint responds for stop ${stopId}`, { skip }, async (t) => {
    let response;
    const http = createHttpClient({
      fetchImpl: async (url, options) => {
        response = await fetch(url, { ...options, headers: { ...options.headers, Origin: origin } });
        t.diagnostic(`HTTP ${response.status} ${response.url}`);
        return response;
      },
    });

    const snapshot = await createAdapter(http).getStopSnapshot(stopId);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i);
    assert.ok(['*', origin].includes(response.headers.get('access-control-allow-origin')), 'CORS must allow GitHub Pages.');
    assert.equal(snapshot.stop.id, stopId);
    assert.ok(snapshot.sourceUpdatedAt, 'The response must include a valid update timestamp.');
    assert.ok(snapshot.arrivals.length > 0, 'Expected at least one usable estimate. Run during service hours.');

    t.diagnostic(`${snapshot.stop.title} | updated ${snapshot.sourceUpdatedAt} | ${snapshot.arrivals.length} estimates`);
    for (const arrival of snapshot.arrivals) {
      const minutes = (Date.parse(arrival.estimatedAt) - Date.parse(snapshot.sourceUpdatedAt)) / 60_000;
      t.diagnostic(`${arrival.line} → ${arrival.destination}: ${minutes} min`);
    }
  });
}
