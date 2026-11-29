import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createRefreshController } from '../../apps/zaragoza-transit/data/refresh.mjs';

test('starts explicitly, deduplicates stops, avoids overlap and pauses for visibility or connectivity', async (t) => {
  const page = new EventTarget();
  page.hidden = true;
  const events = new EventTarget();
  const connection = { onLine: true };
  const calls = [];
  let pending = 0;
  let maxPending = 0;
  const repository = {
    refreshStopSnapshot(transport, id, { signal }) {
      pending += 1;
      maxPending = Math.max(maxPending, pending);
      return new Promise((resolve) => {
        const complete = () => {
          pending -= 1;
          signal.removeEventListener('abort', complete);
          resolve({});
        };
        calls.push({ transport, id, signal, complete });
        signal.addEventListener('abort', complete, { once: true });
      });
    },
  };
  const controller = createRefreshController(repository, { page, events, connection, intervalMs: 10 });
  t.after(controller.stop);
  const bus = { transport: 'bus', id: 'tuzsa-401' };
  const tram = { transport: 'tram', id: '101' };
  assert.equal(calls.length, 0);
  controller.start([bus, bus, tram]);
  assert.equal(calls.length, 0);

  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(calls.map(({ id }) => id), [bus.id]);
  await delay(30);
  assert.equal(calls.length, 1);
  calls[0].complete();
  await Promise.resolve();
  assert.deepEqual(calls.map(({ id }) => id), [bus.id, tram.id]);

  connection.onLine = false;
  events.dispatchEvent(new Event('offline'));
  assert.equal(calls[1].signal.aborted, true);
  await delay(30);
  assert.equal(calls.length, 2);
  connection.onLine = true;
  events.dispatchEvent(new Event('online'));
  assert.equal(calls.at(-1).id, bus.id);

  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  assert.equal(calls.at(-1).signal.aborted, true);
  controller.stop();
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  await delay(30);
  assert.equal(calls.length, 3);
  assert.equal(maxPending, 1);
});
