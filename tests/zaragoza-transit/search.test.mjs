import test from 'node:test';
import assert from 'node:assert/strict';
import { describeStop, filterLinesByPrefix, filterStopsByStreet, findLinesByPrefix, findStopsByName, findStopsByNumber, linesForStops } from '../../apps/zaragoza-transit/data/search.mjs';

const stops = [
  { transport: 'bus', id: 'tuZsa-688', title: '(688) P. Reyes De Aragón N.º 24 Líneas: 58, 28, N1' },
  { transport: 'bus', id: 'rural-329', title: '(329) Estación Delicias (Vestíbulo de salidas AVE) Líneas: 501' },
  { transport: 'bus', id: 'tuzsa-128', title: '(128) Paseo Aragón Líneas: 128' },
  { transport: 'tram', id: '688', title: 'P. Reyes de Aragón' },
  { transport: 'tram', id: '101', title: 'Plaza Aragón' },
  { transport: 'tram', id: '102', title: 'Plaza Aragón' },
];

test('describeStop removes catalog markers while retaining the visible stop name', () => {
  assert.deepEqual(describeStop(stops[0]), {
    ...stops[0], name: 'P. Reyes De Aragón N.º 24', number: '688', lines: ['58', '28', 'N1'],
  });
  assert.equal(describeStop(stops[1]).name, 'Estación Delicias (Vestíbulo de salidas AVE)');
  assert.equal(describeStop(stops[4]).number, '101');
});

test('linesForStops returns sorted unique line codes', () => {
  assert.deepEqual(linesForStops(stops), ['28', '58', '128', '501', 'N1']);
  assert.deepEqual(linesForStops([{ transport: 'tram', id: '101', title: 'Plaza Aragón' }]), []);
});

test('line filtering matches only the beginning of a code', () => {
  const lines = ['15', '54', '59', '101', '102', '110', '154', 'L1', 'N5'];
  assert.deepEqual(filterLinesByPrefix(lines, '10'), ['101', '102']);
  assert.deepEqual(filterLinesByPrefix(lines, '5'), ['54', '59']);
  assert.deepEqual(filterLinesByPrefix(lines, ' l '), ['L1']);
  assert.deepEqual(filterLinesByPrefix(lines, ''), lines);
  assert.deepEqual(filterLinesByPrefix(lines, '999'), []);
});

test('TRA in the bus stop catalog is an alias for tram line L1', () => {
  const busLines = linesForStops([
    ...stops,
    { transport: 'bus', id: 'tuzsa-11', title: '(11) Plaza Aragón Líneas: TRA' },
  ]);
  assert.ok(!busLines.includes('TRA'));
  const tram = [{ code: 'L1', transport: 'tram' }];
  assert.deepEqual(findLinesByPrefix(busLines, 'TRA'), tram);
  assert.deepEqual(findLinesByPrefix(busLines, 'L'), tram);
  assert.deepEqual(findLinesByPrefix(busLines, 'L1'), tram);
  assert.deepEqual(findLinesByPrefix(busLines, '5'), [
    { code: '58', transport: 'bus' },
    { code: '501', transport: 'bus' },
  ]);
});

test('findStopsByName supports accent-insensitive token matching, exact line membership and blank queries', () => {
  const found = findStopsByName(stops, 'bus', '28', 'aragon 24');
  assert.deepEqual(found.map(({ id }) => id), ['tuZsa-688']);
  assert.deepEqual(findStopsByName(stops, 'bus', '28', 'reyes').map(({ id }) => id), ['tuZsa-688']);
  assert.deepEqual(findStopsByName(stops, 'bus', '28', 'aragon').map(({ id }) => id), ['tuZsa-688']);
  assert.deepEqual(findStopsByName(stops, 'bus', '28', '').map(({ id }) => id), ['tuZsa-688']);
  assert.deepEqual(findStopsByName(stops, 'tram', 'L1', 'aragon').map(({ id }) => id), ['688', '101', '102']);
  assert.deepEqual(findStopsByName(stops, 'bus', '128', 'aragon').map(({ id }) => id), ['tuzsa-128']);
});

test('findStopsByNumber returns every numeric collision and accepts exact official IDs', () => {
  assert.deepEqual(findStopsByNumber(stops, ' 0688 ').map(({ id }) => id), ['688', 'tuZsa-688']);
  assert.deepEqual(findStopsByNumber(stops, ' TUZSA-688 ').map(({ id }) => id), ['tuZsa-688']);
  assert.deepEqual(findStopsByNumber(stops, 'rUrAl-329').map(({ id }) => id), ['rural-329']);
  assert.deepEqual(findStopsByNumber(stops, '28').map(({ id }) => id), []);
  assert.deepEqual(findStopsByNumber(stops, '  ').map(({ id }) => id), []);
});

test('street filters accept street prefixes and only search the selected line stops', () => {
  const lineStops = findStopsByName(stops, 'bus', '28', '');
  assert.deepEqual(filterStopsByStreet(lineStops, 'Paseo Reyes de Aragón'), lineStops);
  assert.deepEqual(filterStopsByStreet(lineStops, 'delicias'), []);
  assert.deepEqual(filterStopsByStreet(lineStops, ''), lineStops);
  assert.deepEqual(filterStopsByStreet(lineStops, 'C/ Reyes de Aragon'), lineStops);
});

test('street filters ignore case and accents in the query and the catalog', () => {
  const lineStops = [{ name: 'Av. Canal de Izas' }, { name: 'Peine del Viento / Peña Telera' }];

  assert.deepEqual(filterStopsByStreet(lineStops, 'av. canal de izas'), [lineStops[0]]);
  assert.deepEqual(filterStopsByStreet(lineStops, 'AVENIDA CANAL DE ÍZAS'), [lineStops[0]]);
  assert.deepEqual(filterStopsByStreet(lineStops, 'PEÑA TELERA'), [lineStops[1]]);
  assert.deepEqual(filterStopsByStreet(lineStops, 'PENA TELERA'), [lineStops[1]]);
});
