import { repository } from './app.mjs';
import { getLineColors } from './data/line-colors.mjs';
import { findLinesByPrefix, findStopsByName, findStopsByNumber, linesForStops } from './data/search.mjs';
import { createStorage } from './data/storage.mjs';

const element = (id) => document.getElementById(id);
const searchScreen = element('search-screen');
const searchCard = element('search-card');
const showSearch = element('show-search');
const keypadMode = element('keypad-mode');
const addressMode = element('address-mode');
const keypadPanel = element('keypad-panel');
const addressForm = element('address-form');
const keypad = element('keypad');
const keypadOutput = element('keypad-query');
const keypadStatus = element('keypad-status');
const lineMatches = element('line-matches');
const lineOptions = element('line-options');
const retryLines = element('retry-lines');
const postMatches = element('post-matches');
const postStatus = element('post-status');
const postList = element('post-list');
const results = element('results');
const searchStatus = element('search-status');
const resultsHeading = element('results-heading');
const resultsCount = element('results-count');
const stopList = element('stop-list');
const favorites = element('favorites');
const favoritesHeading = element('favorites-heading');
const favoritesEmpty = element('favorites-empty');
const favoriteList = element('favorite-list');
const favoriteToggle = element('toggle-favorite');
const favoriteStar = element('favorite-star');
const favoriteStatus = element('favorite-status');
const detail = element('detail');
const detailHeading = element('detail-heading');
const detailStatus = element('detail-status');
const refresh = element('refresh');
const arrivals = element('arrivals');
const notices = element('notices');
const noticeList = element('notice-list');
const catalogRequests = new Map();
const storage = createStorage();
const favoritesKey = 'favorites';

let searchVersion = 0;
let selected = null;
let arrivalRequest = null;
let arrivalTimer = null;
let renderedArrivals = null;
let busLines = [];
let selectedLine = null;
let keypadQuery = '';
let busCatalogMessage = '';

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
  const matches = findLinesByPrefix(busLines, keypadQuery);

  lineOptions.replaceChildren(...matches.map((line) => {
    const option = node('button', '', line.code);
    option.type = 'button';
    const colors = getLineColors(line.code);
    if (colors) {
      option.style.setProperty('--line-button-bg', colors.background);
      option.style.setProperty('--line-button-ink', colors.foreground);
    }
    option.setAttribute('aria-label', line.transport === 'bus' ? `Autobús ${line.code}` : `Tranvía ${line.code}`);
    option.setAttribute('aria-pressed', String(selectedLine?.code === line.code && selectedLine.transport === line.transport));
    option.addEventListener('click', () => {
      lineOptions.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      option.setAttribute('aria-pressed', 'true');
      selectedLine = line;
      void searchLineStops(line);
    });
    return option;
  }));
  lineMatches.hidden = matches.length === 0;
  renderKeypadStatus();
}

function renderKeypadStatus() {
  const noMatches = keypadQuery && !/^\d+$/.test(keypadQuery) && lineMatches.hidden;
  keypadStatus.textContent = busCatalogMessage || (noMatches ? 'Ninguna línea coincide.' : '');
  keypadStatus.hidden = !keypadStatus.textContent;
}

async function loadBusLines() {
  retryLines.hidden = true;
  const cached = repository.getCatalog('bus');
  busLines = linesForStops(cached.value?.stops);
  busCatalogMessage = cached.value ? '' : 'Cargando líneas de autobús…';
  renderLineOptions();

  const result = await loadCatalog('bus');
  const updatedLines = linesForStops(result.value?.stops);
  busCatalogMessage = result.value ? '' : 'Las líneas de autobús no están disponibles.';
  retryLines.hidden = Boolean(result.value);
  if (updatedLines.join() !== busLines.join()) {
    busLines = updatedLines;
    renderLineOptions();
  } else {
    renderKeypadStatus();
  }
}

function updateKeypad(query) {
  keypadQuery = query;
  keypadOutput.value = query || '—';
  selectedLine = null;
  renderLineOptions();
  if (/^\d+$/.test(query)) void searchByNumber(query);
  else clearSearch();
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
  resultsCount.textContent = '';
  searchStatus.textContent = '';
  postMatches.hidden = true;
  postList.replaceChildren();
  postStatus.textContent = '';
}

function setMode(byKeypad) {
  if (byKeypad === !keypadPanel.hidden) return;
  clearSearch();
  keypadMode.setAttribute('aria-pressed', String(byKeypad));
  addressMode.setAttribute('aria-pressed', String(!byKeypad));
  keypadPanel.hidden = !byKeypad;
  addressForm.hidden = byKeypad;
  if (byKeypad && selectedLine) void searchLineStops(selectedLine);
  else if (byKeypad && /^\d+$/.test(keypadQuery)) void searchByNumber(keypadQuery);
}

function stopMetadata(stop, line = null) {
  const transport = stop.transport === 'bus' ? 'Autobús' : 'Tranvía';
  const number = stop.number ? (stop.transport === 'bus' ? `Poste ${stop.number}` : `Parada ${stop.number}`) : '';
  const route = line ? `Línea ${line}` : '';
  return [transport, number, route].filter(Boolean).join(' · ');
}

function stopRow(stop, line) {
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
}

function showStops(stops, line, message) {
  stopList.replaceChildren(...stops.map((stop) => stopRow(stop, line)));
  resultsCount.textContent = stops.length ? `${stops.length} ${stops.length === 1 ? 'parada' : 'paradas'}` : '';
  searchStatus.textContent = message;
}

function validFavorites(stops) {
  return Array.isArray(stops) && stops.every((stop) =>
    (stop?.transport === 'bus' || stop?.transport === 'tram') &&
    typeof stop.id === 'string' && stop.id.length > 0 &&
    typeof stop.name === 'string' && stop.name.length > 0 &&
    (stop.number === null || typeof stop.number === 'string'));
}

function readFavorites() {
  return storage.read(favoritesKey, validFavorites).value ?? [];
}

function sameStop(first, second) {
  return first.transport === second.transport && first.id === second.id;
}

function renderFavoriteToggle(saved, stop) {
  const isFavorite = saved.some((favorite) => sameStop(favorite, stop));
  favoriteToggle.setAttribute('aria-pressed', String(isFavorite));
  favoriteStar.textContent = isFavorite ? '★' : '☆';
}

function renderFavorites(saved) {
  favoriteList.replaceChildren(...saved.map((stop) => stopRow(stop, null)));
  favorites.hidden = saved.length === 0;
  favoritesEmpty.hidden = saved.length > 0;
  if (selected) renderFavoriteToggle(saved, selected.stop);
}

function toggleFavorite() {
  const { id, transport, name, number } = selected.stop;
  const stop = { id, transport, name, number };
  const saved = readFavorites();
  const index = saved.findIndex((favorite) => sameStop(favorite, stop));
  if (index === -1) saved.push(stop);
  else saved.splice(index, 1);
  const error = storage.write(favoritesKey, saved, validFavorites);
  favoriteStatus.textContent = error ? 'El cambio solo se conserva mientras esta página siga abierta.' : '';
  renderFavorites(saved);
}

function beginSearch(heading) {
  clearSearch();
  resultsHeading.textContent = heading;
  results.hidden = false;
  searchStatus.textContent = 'Buscando paradas…';
  return searchVersion;
}

async function searchLineStops({ transport, code }) {
  const version = beginSearch(`Paradas de la línea ${code}`);
  const result = await loadCatalog(transport);
  if (version !== searchVersion) return;
  const matches = findStopsByName(result.value?.stops ?? [], transport, code, '');
  const message = !result.value
    ? 'No se pudo cargar el catálogo. Vuelve a tocar la línea para reintentar.'
    : matches.length === 0 ? 'No se encontraron paradas para esta línea.' : '';
  showStops(matches, code, message);
}

async function searchByAddress(event) {
  event.preventDefault();
  const query = element('stop-name').value.trim();
  if (!query) return;
  const version = beginSearch('Paradas');
  const transports = ['bus', 'tram'];
  const responses = await Promise.all(transports.map(loadCatalog));
  if (version !== searchVersion) return;
  const matches = responses.flatMap(({ value }, index) =>
    findStopsByName(value?.stops ?? [], transports[index], null, query));
  const message = responses.some(({ value }) => !value)
    ? 'Algún catálogo no está disponible. Puedes volver a buscar.'
    : matches.length === 0 ? 'Ningún nombre de parada coincide con la búsqueda.' : '';
  showStops(matches, null, message);
}

async function searchByNumber(number) {
  clearSearch();
  const version = searchVersion;
  postMatches.hidden = false;
  postStatus.textContent = 'Buscando paradas…';
  const responses = await Promise.all(['bus', 'tram'].map(loadCatalog));
  if (version !== searchVersion) return;
  const matches = findStopsByNumber(responses.flatMap(({ value }) => value?.stops ?? []), number);
  const missing = responses.some(({ value }) => !value);
  postList.replaceChildren(...matches.map((stop) => stopRow(stop)));
  postStatus.textContent = missing
    ? 'Algún catálogo no está disponible. Puedes borrar el número y volver a introducirlo.'
    : matches.length === 0 ? 'No se encontró ninguna parada con ese número.' : '';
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
  favoriteStatus.textContent = '';
  renderFavoriteToggle(readFavorites(), stop);
  element('detail-meta').textContent = stopMetadata(stop, line);
  arrivals.replaceChildren();
  notices.hidden = true;
  detailHeading.focus();
  void loadArrivals();
}

new IntersectionObserver(([entry]) => {
  showSearch.hidden = entry.isIntersecting || entry.boundingClientRect.bottom > 0;
}).observe(searchCard);

showSearch.addEventListener('click', () => {
  searchCard.scrollIntoView({ block: 'start' });
  (keypadPanel.hidden ? addressMode : keypadMode).focus({ preventScroll: true });
});
element('show-favorites').addEventListener('click', () => {
  closeDetail();
  favorites.hidden = false;
  favorites.scrollIntoView({ block: 'start' });
  favoritesHeading.focus({ preventScroll: true });
});
keypadMode.addEventListener('click', () => setMode(true));
addressMode.addEventListener('click', () => setMode(false));
addressForm.addEventListener('submit', searchByAddress);
keypad.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const key = button.textContent;
  updateKeypad(/^\d$/.test(key) ? keypadQuery + key : key);
});
element('backspace-keypad').addEventListener('click', () => {
  if (!keypadQuery) return;
  const previousQuery = /\d$/.test(keypadQuery) ? keypadQuery.slice(0, -1) : '';
  updateKeypad(previousQuery);
});
element('reset-keypad').addEventListener('click', () => updateKeypad(''));
retryLines.addEventListener('click', loadBusLines);
refresh.addEventListener('click', loadArrivals);
favoriteToggle.addEventListener('click', toggleFavorite);
element('back').addEventListener('click', () => {
  const trigger = selected.trigger;
  closeDetail();
  const focusTarget = trigger.isConnected
    ? trigger
    : favoriteList.querySelector('button') ?? (keypadPanel.hidden ? addressMode : keypadMode);
  focusTarget.focus();
});

window.addEventListener('storage', ({ key }) => {
  if (key === null || key === `zaragoza-transit:${favoritesKey}`) renderFavorites(readFavorites());
});

renderFavorites(readFavorites());
void loadBusLines();
