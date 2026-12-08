const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
const tramLineCode = 'L1';
const tramCatalogAlias = 'TRA';

function normalized(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
}

function compareText(a, b) {
  return collator.compare(String(a ?? ''), String(b ?? ''));
}

function sortStops(a, b) {
  return compareText(a.name, b.name) || compareText(a.id, b.id);
}

function extractedLines(title) {
  const match = /\bL[ií]neas?\s*:\s*(.*)$/iu.exec(title ?? '');
  if (!match) return [];
  return [...new Set(match[1].split(',').map((line) => line.trim()).filter(Boolean))];
}

function parsedNumber(stop) {
  const titleMatch = /^\s*\((\d+)\)\s*/.exec(stop.title ?? '');
  let candidate = titleMatch?.[1] ?? null;
  if (!candidate && stop.transport === 'tram' && /^\d+$/.test(stop.id)) candidate = stop.id;
  if (!candidate && stop.transport === 'bus') {
    const suffixMatch = /-(\d+)$/i.exec(stop.id);
    if (suffixMatch) candidate = suffixMatch[1];
  }
  return candidate === null ? null : String(candidate);
}

export function describeStop(stop) {
  const title = typeof stop.title === 'string' ? stop.title.trim() : '';
  const name = title
    .replace(/^\s*\(\d+\)\s*/, '')
    .replace(/\s+L[ií]neas?\s*:\s*.*$/iu, '')
    .trim() || stop.id;
  const lines = stop.transport === 'tram' ? [tramLineCode] : extractedLines(title);
  return { ...stop, name, number: parsedNumber(stop), lines };
}

export function linesForStops(stops) {
  const lines = new Set();
  for (const stop of stops ?? []) {
    if (stop.transport !== 'bus') continue;
    for (const line of describeStop(stop).lines) {
      if (line.toUpperCase() !== tramCatalogAlias) lines.add(line);
    }
  }
  return [...lines].sort(compareText);
}

export function filterLinesByPrefix(lines, query) {
  const prefix = query.trim().toUpperCase();
  return lines.filter((line) => line.toUpperCase().startsWith(prefix));
}

export function findLinesByPrefix(busLines, query) {
  const prefix = query.trim().toUpperCase();
  if (!prefix) return [];
  const matches = filterLinesByPrefix(busLines, prefix).map((code) => ({ code, transport: 'bus' }));
  if (tramLineCode.startsWith(prefix) || tramCatalogAlias.startsWith(prefix)) {
    matches.push({ code: tramLineCode, transport: 'tram' });
  }
  return matches;
}

function filterStopNames(stops, query) {
  const tokens = normalized(query).trim().split(/\s+/).filter(Boolean);
  return stops.filter((stop) => {
    const name = normalized(stop.name);
    return tokens.every((token) => name.includes(token));
  });
}

export function findStopsByName(stops, transport, line, query) {
  const candidates = (stops ?? []).map(describeStop)
    .filter((stop) => stop.transport === transport)
    .filter((stop) => !line || stop.lines.some((candidate) => normalized(candidate) === normalized(line)));
  return filterStopNames(candidates, query).sort(sortStops);
}

export function filterStopsByStreet(stops, query) {
  const street = normalized(query).trim()
    .replace(/^(?:(?:calle|avenida|av(?:da)?\.?|paseo|p\.|plaza|pza\.?)\s+|c\s*\/\s*)/, '');
  return filterStopNames(stops, street);
}

export function findStopsByNumber(stops, query) {
  const value = String(query ?? '').trim();
  if (!value) return [];
  const numericQuery = /^\d+$/.test(value) ? value.replace(/^0+(?=\d)/, '') : null;
  const officialId = normalized(value);
  return (stops ?? []).map(describeStop)
    .filter((stop) => normalized(stop.id) === officialId ||
      (numericQuery !== null && stop.number !== null && stop.number.replace(/^0+(?=\d)/, '') === numericQuery))
    .sort(sortStops);
}
