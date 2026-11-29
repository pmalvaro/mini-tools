import { repository } from './app.mjs';
import { filterLinesByPrefix, findStopsByName, findStopsByNumber, linesForStops } from './data/search.mjs';

const element = (id) => document.getElementById(id);
const searchScreen = element('search-screen');
const nameMode = element('name-mode');
const numberMode = element('number-mode');
const nameForm = element('name-form');
const numberForm = element('number-form');
const lineInput = element('line');
const linePopup = element('line-popup');
const lineOptions = element('line-options');
const lineEmpty = element('line-empty');
const lineStatus = element('line-status');
const retryLines = element('retry-lines');
const results = element('results');
const searchStatus = element('search-status');
const stopList = element('stop-list');
const detail = element('detail');
const detailHeading = element('detail-heading');
const detailStatus = element('detail-status');
const refresh = element('refresh');
const arrivals = element('arrivals');
const notices = element('notices');
const noticeList = element('notice-list');
const catalogRequests = new Map();

let searchVersion = 0;
let selected = null;
let arrivalRequest = null;
let arrivalTimer = null;
let renderedArrivals = null;
let busLines = [];
let selectedLine = null;
let lineMatches = [];
let activeLine = -1;

function node(tag, className, text) {
  const child = document.createElement(tag);
  child.className = className;
  if (text !== undefined) child.textContent = text;
  return child;
}

function loadCatalog(transport) {
  if (!catalogRequests.has(transport)) {
    catalogRequests.set(transport, repository.refreshCatalog(transport).finally(() => {
      catalogRequests.delete(transport);
    }));
  }
  return catalogRequests.get(transport);
}

function renderLineOptions() {
  if (linePopup.hidden) return;
  const prefix = selectedLine ? '' : lineInput.value;
  lineMatches = [
    ...filterLinesByPrefix(busLines, prefix).map((code) => ({ code, transport: 'bus' })),
    ...filterLinesByPrefix(['L1'], prefix).map((code) => ({ code, transport: 'tram' })),
  ];
  lineOptions.replaceChildren(...lineMatches.map(({ code, transport }, index) => {
    const option = node('li', 'line-option');
    option.id = `line-option-${index}`;
    option.dataset.index = String(index);
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', 'false');
    option.append(node('span', 'line-code', code), node('span', 'line-transport', transport === 'bus' ? 'Autobús' : 'Tranvía'));
    return option;
  }));
  setActiveLine(-1);
  lineEmpty.hidden = lineMatches.length > 0;
}

function setActiveLine(index) {
  lineOptions.children[activeLine]?.setAttribute('aria-selected', 'false');
  activeLine = index;
  const option = lineOptions.children[index];
  if (option) {
    option.setAttribute('aria-selected', 'true');
    lineInput.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  } else {
    lineInput.removeAttribute('aria-activedescendant');
  }
}

function openLineOptions() {
  if (!linePopup.hidden) return;
  linePopup.hidden = false;
  lineInput.setAttribute('aria-expanded', 'true');
  renderLineOptions();
  linePopup.scrollTop = 0;
}

function closeLineOptions() {
  linePopup.hidden = true;
  lineInput.setAttribute('aria-expanded', 'false');
  setActiveLine(-1);
}

function chooseLine(line) {
  if (selectedLine?.code !== line.code || selectedLine.transport !== line.transport) clearSearch();
  selectedLine = line;
  lineInput.value = line.code;
  lineInput.setCustomValidity('');
  closeLineOptions();
}

function handleLineKeys(event) {
  if (event.isComposing) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    openLineOptions();
    if (lineMatches.length === 0) return;
    const last = lineMatches.length - 1;
    let next = Math.min(activeLine + 1, last);
    if (event.key === 'ArrowUp') next = activeLine < 0 ? last : Math.max(activeLine - 1, 0);
    setActiveLine(next);
  } else if (event.key === 'Escape' && !linePopup.hidden) {
    event.preventDefault();
    closeLineOptions();
  } else if (event.key === 'Enter' && !linePopup.hidden) {
    const query = lineInput.value.trim().toUpperCase();
    const exact = selectedLine ? [] : lineMatches.filter(({ code }) => code.toUpperCase() === query);
    const match = lineMatches[activeLine] ?? (exact.length === 1 ? exact[0] : null);
    if (!match) return;
    event.preventDefault();
    chooseLine(match);
  }
}

async function loadBusLines() {
  retryLines.hidden = true;
  const cached = repository.getCatalog('bus');
  busLines = linesForStops(cached.value?.stops);
  lineStatus.textContent = cached.value ? '' : 'Cargando líneas de autobús…';
  renderLineOptions();
  const result = await loadCatalog('bus');
  busLines = linesForStops(result.value?.stops);
  lineStatus.textContent = result.value ? '' : 'Las líneas de autobús no están disponibles.';
  renderLineOptions();
  retryLines.hidden = Boolean(result.value);
}

function closeDetail() {
  arrivalRequest?.abort();
  clearInterval(arrivalTimer);
  arrivalRequest = null;
  selected = null;
  detail.hidden = true;
  searchScreen.hidden = false;
}

function clearSearch() {
  searchVersion += 1;
  closeDetail();
  results.hidden = true;
  stopList.replaceChildren();
  searchStatus.textContent = '';
}

function setMode(mode) {
  const byName = mode === 'name';
  if (byName ? !nameForm.hidden : !numberForm.hidden) return;
  closeLineOptions();
  clearSearch();
  nameMode.setAttribute('aria-pressed', String(byName));
  numberMode.setAttribute('aria-pressed', String(!byName));
  nameForm.hidden = !byName;
  numberForm.hidden = byName;
}

function stopMetadata(stop, line = null) {
  const transport = stop.transport === 'bus' ? 'Autobús' : 'Tranvía';
  const number = stop.number ? (stop.transport === 'bus' ? `Poste ${stop.number}` : `Parada ${stop.number}`) : '';
  const route = line ? `Línea ${line}` : '';
  return [transport, number, route].filter(Boolean).join(' · ');
}

function showStops(stops, line, message) {
  const items = stops.map((stop) => {
    const row = node('li', '');
    const button = node('button', 'stop-result');
    button.type = 'button';
    const info = node('span', 'stop-info');
    info.append(node('span', 'stop-name', stop.name), node('span', 'stop-meta', stopMetadata(stop)));
    const arrow = node('span', 'stop-arrow', '›');
    arrow.setAttribute('aria-hidden', 'true');
    button.append(info, arrow);
    button.addEventListener('click', () => openDetail(stop, line, button));
    row.append(button);
    return row;
  });
  stopList.replaceChildren(...items);
  const count = stops.length === 1 ? '1 parada' : `${stops.length} paradas`;
  searchStatus.textContent = [stops.length ? count : '', message].filter(Boolean).join('. ');
}

function beginSearch() {
  clearSearch();
  results.hidden = false;
  searchStatus.textContent = 'Buscando paradas…';
  return searchVersion;
}

async function searchByName(event) {
  event.preventDefault();
  if (!selectedLine) return;
  const { transport, code: line } = selectedLine;
  closeLineOptions();
  const query = element('stop-name').value;
  const version = beginSearch();
  const result = await loadCatalog(transport);
  if (version !== searchVersion) return;
  const matches = findStopsByName(result.value?.stops ?? [], transport, line, query);
  const message = !result.value
    ? 'No se pudo cargar el catálogo. Vuelve a intentarlo.'
    : matches.length === 0 ? 'Ninguna parada coincide con el nombre en esta línea.' : '';
  showStops(matches, line, message);
}

async function searchByNumber(event) {
  event.preventDefault();
  const input = element('stop-number');
  const number = input.value.trim();
  if (!/^(?:(?:tuzsa|rural)-)?[0-9]+$/i.test(number)) {
    input.setCustomValidity('Introduce un número de poste válido.');
    input.reportValidity();
    return;
  }
  const version = beginSearch();
  const transports = /^(?:tuzsa|rural)-/i.test(number) ? ['bus'] : ['bus', 'tram'];
  const responses = await Promise.all(transports.map(loadCatalog));
  if (version !== searchVersion) return;
  const matches = findStopsByNumber(responses.flatMap(({ value }) => value?.stops ?? []), number);
  const missing = responses.some(({ value }) => !value);
  const message = missing
    ? 'Algún catálogo no está disponible. Puedes volver a buscar.'
    : matches.length === 0 ? 'No se encontró ninguna parada con ese número.' : '';
  showStops(matches, null, message);
}

function renderArrivals(result, line) {
  const freshness = result.value ? repository.assessSnapshot(result.value) : result.freshness;
  const rows = (result.value?.arrivals ?? [])
    .filter((arrival) => !line || arrival.line.toUpperCase() === line.toUpperCase())
    .map((arrival) => ({ arrival, assessment: repository.assessArrival(arrival) }))
    .filter(({ assessment }) => assessment.remainingMinutes !== null)
    .sort((a, b) => a.arrival.estimatedAt.localeCompare(b.arrival.estimatedAt))
    .map(({ arrival, assessment }) => [arrival.line, arrival.destination, assessment.remainingMinutes]);

  const noticeSource = result.latestPartial ?? result.value;
  const visibleNotices = noticeSource && repository.assessSnapshot(noticeSource) !== 'expired'
    ? noticeSource.notices.map(({ text }) => text)
    : [];

  let message = 'Sin llegadas estimadas en este momento.';
  if (freshness === 'stale' && rows.length) {
    message = 'Estimación basada en datos de hace un minuto o más. Pulsa «Actualizar» para volver a consultar.';
  } else if (rows.length && result.error) {
    message = 'No se pudo actualizar. Se muestra la última estimación disponible.';
  } else if (rows.length) {
    message = 'Llegadas estimadas';
  } else if (result.error || !result.value) {
    message = 'No se pudieron consultar las llegadas. Puedes actualizar para volver a intentarlo.';
  } else if (freshness === 'expired') {
    message = 'La última estimación ha caducado. Actualiza para intentar obtener una nueva.';
  } else if (freshness === 'stale') {
    message = 'Los datos de llegadas tienen un minuto o más. Pulsa «Actualizar» para volver a consultar.';
  }

  const warning = Boolean(result.error) || ['stale', 'expired'].includes(freshness);
  const signature = JSON.stringify([rows, visibleNotices, message, warning]);
  if (renderedArrivals === signature) return;
  renderedArrivals = signature;

  arrivals.replaceChildren(...rows.map(([lineCode, destination, minutes]) => {
    const row = node('li', 'arrival');
    const main = node('div', 'arrival-main');
    main.append(node('span', 'arrival-destination', destination));
    row.append(node('span', 'line-label', lineCode), main, node('span', 'eta', `${minutes} min`));
    return row;
  }));
  noticeList.replaceChildren(...visibleNotices.map((text) => node('li', '', text)));
  notices.hidden = visibleNotices.length === 0;
  detailStatus.classList.toggle('warning', warning);
  if (detailStatus.textContent !== message) detailStatus.textContent = message;
}

async function loadArrivals() {
  const { stop, line } = selected;
  arrivalRequest?.abort();
  clearInterval(arrivalTimer);
  const controller = new AbortController();
  arrivalRequest = controller;
  refresh.disabled = true;
  renderedArrivals = null;
  detailStatus.classList.remove('warning');
  detailStatus.textContent = 'Consultando llegadas…';
  const result = await repository.refreshStopSnapshot(stop.transport, stop.id, { signal: controller.signal });
  if (arrivalRequest !== controller) return;
  renderArrivals(result, line);
  if (result.value) {
    arrivalTimer = setInterval(() => {
      if (!document.hidden) renderArrivals(result, line);
    }, 1000);
  }
  refresh.disabled = false;
}

function openDetail(stop, line, trigger) {
  selected = { stop, line, trigger };
  searchScreen.hidden = true;
  detail.hidden = false;
  detailHeading.textContent = stop.name;
  element('detail-meta').textContent = stopMetadata(stop, line);
  arrivals.replaceChildren();
  notices.hidden = true;
  detailHeading.focus();
  void loadArrivals();
}

nameMode.addEventListener('click', () => setMode('name'));
numberMode.addEventListener('click', () => setMode('number'));
nameForm.addEventListener('submit', searchByName);
numberForm.addEventListener('submit', searchByNumber);
lineInput.addEventListener('focus', () => {
  openLineOptions();
  if (selectedLine) lineInput.select();
});
lineInput.addEventListener('click', openLineOptions);
lineInput.addEventListener('blur', closeLineOptions);
lineInput.addEventListener('keydown', handleLineKeys);
lineInput.addEventListener('input', () => {
  if (selectedLine) clearSearch();
  selectedLine = null;
  lineInput.setCustomValidity(lineInput.value.trim() ? 'Elige una línea de la lista.' : '');
  if (linePopup.hidden) openLineOptions();
  else renderLineOptions();
  linePopup.scrollTop = 0;
});
lineOptions.addEventListener('mousedown', (event) => event.preventDefault());
lineOptions.addEventListener('click', (event) => {
  const option = event.target.closest('[role="option"]');
  if (!option) return;
  chooseLine(lineMatches[Number(option.dataset.index)]);
  lineInput.blur();
});
element('stop-number').addEventListener('input', ({ target }) => target.setCustomValidity(''));
retryLines.addEventListener('click', loadBusLines);
refresh.addEventListener('click', loadArrivals);
element('back').addEventListener('click', () => {
  const trigger = selected.trigger;
  closeDetail();
  trigger.focus();
});

void loadBusLines();
