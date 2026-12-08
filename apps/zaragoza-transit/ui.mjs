import { repository } from './app.mjs';
import { createArrivalPanel } from './arrival-panel.mjs';
import { createArrivalWarning } from './arrival-warning.mjs';
import { getLineColors } from './data/line-colors.mjs';
import { filterStopsByStreet, findLinesByPrefix, findStopsByName, findStopsByNumber, linesForStops } from './data/search.mjs';
import { createStorage } from './data/storage.mjs';

const element = (id) => document.getElementById(id);
const searchScreen = element('search-screen');
const searchCard = element('search-card');
const showSearch = element('show-search');
const keypadMode = element('keypad-mode');
const favoritesMode = element('favorites-mode');
const keypadPanel = element('keypad-panel');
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
const lineFilter = element('line-filter');
const streetInput = element('stop-street');
const stopList = element('stop-list');
const favorites = element('favorites');
const favoritesHeading = element('favorites-heading');
const favoritesEmpty = element('favorites-empty');
const favoriteList = element('favorite-list');
const newGroup = element('new-group');
const groupForm = element('group-form');
const groupName = element('group-name');
const groupOptions = element('group-options');
const groupList = element('group-list');
const groupStatus = element('group-status');
const saveGroup = element('save-group');
const favoriteToggle = element('toggle-favorite');
const favoriteStar = element('favorite-star');
const favoriteStatus = element('favorite-status');
const detail = element('detail');
const groupHeading = element('group-heading');
const detailHeading = element('detail-heading');
const detailMeta = element('detail-meta');
const detailPanels = element('detail-panels');
const arrivalPanel = element('arrival-panel');
const refresh = element('refresh');
const warningElement = element('arrival-warning');
const arrivalWarning = createArrivalWarning(warningElement);
const catalogRequests = new Map();
const storage = createStorage();
const favoritesKey = 'favorites';
const groupsKey = 'favorite-groups';

let searchVersion = 0;
let selected = null;
let arrivalRequest = null;
let arrivalTimer = null;
let panels = [];
let busLines = [];
let selectedLine = null;
let keypadQuery = '';
let busCatalogMessage = '';
let lineStops = [];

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
      if (selectedLine?.code !== line.code || selectedLine.transport !== line.transport) streetInput.value = '';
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
  streetInput.value = '';
  renderLineOptions();
  if (/^\d+$/.test(query)) void searchByNumber(query);
  else clearSearch();
}

function closeDetail() {
  arrivalRequest?.abort();
  clearInterval(arrivalTimer);
  arrivalRequest = null;
  selected = null;
  panels = [];
  arrivalWarning.reset();
  groupHeading.append(refresh);
  groupHeading.after(favoriteStatus, warningElement);
  detailPanels.replaceChildren();
  detail.hidden = true;
  searchScreen.hidden = false;
}

function clearSearch() {
  searchVersion += 1;
  closeDetail();
  results.hidden = true;
  lineFilter.hidden = true;
  lineStops = [];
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
  favoritesMode.setAttribute('aria-pressed', String(!byKeypad));
  keypadPanel.hidden = !byKeypad;
  favorites.hidden = byKeypad;
  if (byKeypad && selectedLine) void searchLineStops(selectedLine);
  else if (byKeypad && /^\d+$/.test(keypadQuery)) void searchByNumber(keypadQuery);
}

function stopMetadata(stop, line = null) {
  const transport = stop.transport === 'bus' ? 'Autobús' : 'Tranvía';
  const number = stop.number ? (stop.transport === 'bus' ? `Poste ${stop.number}` : `Parada ${stop.number}`) : '';
  const route = line ? `Línea ${line}` : '';
  return [transport, number, route].filter(Boolean).join(' · ');
}

function stopInfo(name, metadata) {
  const info = node('span', 'stop-info');
  info.append(node('span', 'stop-name', name), node('span', 'stop-meta', metadata));
  return info;
}

function listRow(name, metadata, open) {
  const row = node('li', '');
  const button = node('button', 'stop-result');
  button.type = 'button';
  const arrow = node('span', 'stop-arrow', '›');
  arrow.setAttribute('aria-hidden', 'true');
  button.append(stopInfo(name, metadata), arrow);
  button.addEventListener('click', () => open(button));
  row.append(button);
  return row;
}

function stopRow(stop, line) {
  return listRow(stop.name, stopMetadata(stop), (trigger) =>
    openDetail(stop.name, [{ stop, line }], trigger));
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

function stopKey(stop) {
  return `${stop.transport}:${stop.id}`;
}

function validGroups(groups) {
  return Array.isArray(groups) && groups.every((group) =>
    typeof group?.name === 'string' && group.name.trim().length > 0 &&
    validFavorites(group.stops) && group.stops.length >= 2 &&
    new Set(group.stops.map(stopKey)).size === group.stops.length);
}

function readGroups() {
  return storage.read(groupsKey, validGroups).value ?? [];
}

function renderGroups() {
  groupList.replaceChildren(...readGroups().map(({ name, stops }) =>
    listRow(name, `${stops.length} paradas`, (trigger) =>
      openDetail(name, stops.map((stop) => ({ stop })), trigger))));
}

function selectedGroupKeys() {
  return new Set(new FormData(groupForm).getAll('stop'));
}

function updateGroupSave() {
  saveGroup.disabled = !groupName.value.trim() || selectedGroupKeys().size < 2;
}

function renderGroupOptions(saved) {
  const checked = selectedGroupKeys();
  groupOptions.replaceChildren(...saved.map((stop) => {
    const option = node('label', 'stop-result group-option');
    const checkbox = node('input', '');
    checkbox.type = 'checkbox';
    checkbox.name = 'stop';
    checkbox.value = stopKey(stop);
    checkbox.checked = checked.has(checkbox.value);
    option.append(checkbox, stopInfo(stop.name, stopMetadata(stop)));
    return option;
  }));
  updateGroupSave();
}

function showGroupForm(show) {
  groupForm.hidden = !show;
  groupList.hidden = show;
  favoriteList.hidden = show;
  newGroup.setAttribute('aria-expanded', String(show));
  groupForm.reset();
  groupStatus.textContent = '';
  renderFavorites(readFavorites());
  if (show) groupName.focus();
}

function createGroup(event) {
  event.preventDefault();
  const name = groupName.value.trim();
  const keys = selectedGroupKeys();
  const stops = readFavorites().filter((stop) => keys.delete(stopKey(stop)));
  if (!name || stops.length < 2) return;
  const error = storage.write(groupsKey, [{ name, stops }, ...readGroups()], validGroups);
  showGroupForm(false);
  renderGroups();
  groupStatus.textContent = error ? 'El grupo solo se conserva mientras esta página siga abierta.' : '';
  groupList.querySelector('button').focus();
}

function renderFavoriteToggle(saved, stop) {
  const isFavorite = saved.some((favorite) => sameStop(favorite, stop));
  favoriteToggle.setAttribute('aria-pressed', String(isFavorite));
  favoriteStar.textContent = isFavorite ? '★' : '☆';
}

function renderFavorites(saved) {
  favoriteList.replaceChildren(...saved.map((stop) => stopRow(stop, null)));
  favoritesEmpty.hidden = saved.length > 0 || !groupForm.hidden;
  newGroup.hidden = new Set(saved.map(stopKey)).size < 2 && groupForm.hidden;
  if (!groupForm.hidden) renderGroupOptions(saved);
  if (selected?.stop) renderFavoriteToggle(saved, selected.stop);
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
  if (!result.value) {
    showStops([], code, 'No se pudo cargar el catálogo. Vuelve a tocar la línea para reintentar.');
    return;
  }
  lineStops = findStopsByName(result.value.stops, transport, code, '');
  lineFilter.hidden = transport !== 'bus' || lineStops.length === 0;
  if (lineFilter.hidden) {
    showStops(lineStops, code, lineStops.length ? '' : 'No se encontraron paradas para esta línea.');
  } else {
    renderFilteredLineStops();
  }
}

function renderFilteredLineStops() {
  const matches = filterStopsByStreet(lineStops, streetInput.value);
  showStops(matches, selectedLine.code, matches.length ? '' : 'Ninguna parada de esta línea coincide con la calle.');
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

async function loadArrivals() {
  arrivalRequest?.abort();
  clearInterval(arrivalTimer);
  const controller = new AbortController();
  arrivalRequest = controller;
  refresh.disabled = true;
  arrivalWarning.update();
  const requests = panels.map((panel) => panel.refresh(controller.signal));
  arrivalTimer = setInterval(() => {
    if (document.hidden) return;
    for (const panel of panels) panel.render();
  }, 1000);
  await Promise.all(requests);
  if (!controller.signal.aborted) refresh.disabled = false;
}

function openDetail(name, stops, trigger) {
  const single = stops.length === 1 ? stops[0] : null;
  selected = { stop: single?.stop, trigger };
  searchScreen.hidden = true;
  detail.hidden = false;
  groupHeading.hidden = Boolean(single);
  favoriteStatus.textContent = '';
  favoriteToggle.hidden = !single;
  if (single) renderFavoriteToggle(readFavorites(), single.stop);
  detailHeading.textContent = name;
  detailMeta.textContent = `${stops.length} paradas`;

  panels = stops.map(({ stop, line }) => createArrivalPanel({
    template: arrivalPanel,
    repository,
    stop,
    line,
    metadata: stopMetadata(stop, line),
    grouped: !single,
    onSource: arrivalWarning.setSource,
  }));
  detailPanels.replaceChildren(...panels.map(({ section }) => section));
  if (single) {
    const { header, heading } = panels[0];
    header.append(refresh);
    header.after(favoriteStatus, warningElement);
    detail.setAttribute('aria-labelledby', heading.id);
    heading.focus();
  } else {
    detail.setAttribute('aria-labelledby', detailHeading.id);
    detailHeading.focus();
  }
  void loadArrivals();
}

new IntersectionObserver(([entry]) => {
  showSearch.hidden = entry.isIntersecting || entry.boundingClientRect.bottom > 0;
}).observe(searchCard);

showSearch.addEventListener('click', () => {
  setMode(true);
  searchCard.scrollIntoView({ block: 'start' });
  keypadMode.focus({ preventScroll: true });
});
keypadMode.addEventListener('click', () => setMode(true));
favoritesMode.addEventListener('click', () => setMode(false));
streetInput.addEventListener('input', renderFilteredLineStops);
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
newGroup.addEventListener('click', () => showGroupForm(groupForm.hidden));
element('cancel-group').addEventListener('click', () => {
  showGroupForm(false);
  (newGroup.hidden ? favoritesHeading : newGroup).focus();
});
groupForm.addEventListener('input', updateGroupSave);
groupForm.addEventListener('submit', createGroup);
element('back').addEventListener('click', () => {
  const trigger = selected.trigger;
  closeDetail();
  const focusTarget = trigger.isConnected
    ? trigger
    : favorites.hidden ? keypadMode : favoriteList.querySelector('button') ?? favoritesHeading;
  focusTarget.focus();
});

window.addEventListener('storage', ({ key }) => {
  if (key === null || key === `zaragoza-transit:${favoritesKey}`) renderFavorites(readFavorites());
  if (key === null || key === `zaragoza-transit:${groupsKey}`) renderGroups();
});

renderFavorites(readFavorites());
renderGroups();
void loadBusLines();
