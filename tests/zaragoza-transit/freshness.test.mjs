import assert from 'node:assert/strict';
import test from 'node:test';
import { createFreshnessPolicy } from '../../apps/zaragoza-transit/data/freshness.mjs';
import { makeArrival, parseMinutes, parseSourceDate } from '../../apps/zaragoza-transit/data/model.mjs';

test('parses only unambiguous elapsed-minute values', () => {
  for (const [raw, minutes] of [['26 minutos.', 26], ['1 minuto', 1], ['0 min.', 0], [8, 8], ['12', 12]]) {
    assert.equal(parseMinutes(raw), minutes);
  }
  for (const raw of [undefined, null, '', 'En parada', '<1 minuto', '1-2 minutos', '-1', '1.5 minutos', -1, NaN]) {
    assert.equal(parseMinutes(raw), null);
  }
});

test('normalizes Madrid wall time and rejects impossible or ambiguous dates', () => {
  assert.equal(parseSourceDate('2026-11-29T09:22:02'), '2026-11-29T08:22:02.000Z');
  assert.equal(parseSourceDate('2026-07-14T18:00:00.125'), '2026-07-14T16:00:00.125Z');
  assert.equal(parseSourceDate('2026-10-25T02:30:00+02:00'), '2026-10-25T00:30:00.000Z');
  assert.equal(parseSourceDate('2026-10-25T02:30:00+01:00'), '2026-10-25T01:30:00.000Z');
  assert.equal(parseSourceDate('2026-11-29T09:22:02Z'), '2026-11-29T09:22:02.000Z');
  for (const raw of ['2026-10-25T02:30:00', '2026-03-29T02:30:00', '2026-02-30T09:00:00Z', '09:00', null]) {
    assert.equal(parseSourceDate(raw), null);
  }
});

test('anchors the ETA to the source and assesses remaining minutes, expiry and passed estimates', () => {
  const policy = createFreshnessPolicy();
  const source = '2026-11-29T17:00:00.000Z';
  const obtained = '2026-11-29T17:01:04.000Z';
  const stop = { transport: 'tram', id: '101' };
  const arrival = makeArrival(stop, 'L1', 'Destino', 6, source, obtained);
  assert.equal(arrival.estimatedAt, '2026-11-29T17:06:00.000Z');
  assert.equal(arrival.obtainedAt, obtained);
  const assessAt = (minutes, estimate = arrival) => policy.assessArrival(estimate, Date.parse(source) + minutes * 60_000);
  assert.deepEqual(assessAt(0.99), { status: 'fresh', freshness: 'fresh', remainingMinutes: 6 });
  assert.deepEqual(assessAt(1), { status: 'stale', freshness: 'stale', remainingMinutes: 5 });
  assert.deepEqual(assessAt(3), { status: 'stale', freshness: 'stale', remainingMinutes: 3 });
  assert.equal(assessAt(5.5).remainingMinutes, 1);
  assert.deepEqual(assessAt(6), { status: 'stale', freshness: 'stale', remainingMinutes: 0 });
  assert.deepEqual(assessAt(7), { status: 'passed', freshness: 'stale', remainingMinutes: null });
  const later = makeArrival(stop, 'L1', 'Destino', 20, source, obtained);
  assert.deepEqual(assessAt(10, later), { status: 'expired', freshness: 'expired', remainingMinutes: null });
  assert.equal(makeArrival(stop, 'L1', 'Destino', 6, null, obtained), null);
});

test('supports custom freshness thresholds for dynamic and static data', () => {
  const policy = createFreshnessPolicy({ freshMs: 500, expiresMs: 1000, staticRefreshMs: 100, staticExpiresMs: 200 });
  const source = '2026-11-29T17:00:00.000Z';
  const time = Date.parse(source);
  assert.equal(policy.dynamicStatus(null, time), 'unknown');
  assert.equal(policy.dynamicStatus(source, time + 499), 'fresh');
  assert.equal(policy.dynamicStatus(source, time + 500), 'stale');
  assert.equal(policy.dynamicStatus(source, time + 1000), 'expired');
  assert.equal(policy.staticStatus(source, time + 99), 'fresh');
  assert.equal(policy.staticStatus(source, time + 100), 'stale');
  assert.equal(policy.staticStatus(source, time + 200), 'expired');
});
