import { freshnessDefaults } from './data/freshness.mjs';

const message = 'Hay llegadas estimadas con datos de hace un minuto o más. Pulsa «Actualizar» para volver a consultar.';

export function createArrivalWarning(element) {
  const timestamps = new Map();
  let timer;

  function update() {
    clearTimeout(timer);
    const now = Date.now();
    const { freshMs, expiresMs } = freshnessDefaults;
    const oldest = Math.min(...[...timestamps.values()].filter((time) => now - time < expiresMs));
    const age = now - oldest;
    const stale = age >= freshMs;
    const text = stale ? message : '';
    if (element.textContent !== text) element.textContent = text;

    if (Number.isFinite(oldest)) {
      const nextChange = (stale ? expiresMs : freshMs) - age;
      timer = setTimeout(update, Math.min(nextChange, 2_147_483_647));
    }
  }

  function setSource(panel, sourceUpdatedAt) {
    const timestamp = Date.parse(sourceUpdatedAt);
    if (Number.isFinite(timestamp)) {
      if (timestamps.get(panel) === timestamp) return;
      timestamps.set(panel, timestamp);
    } else if (!timestamps.delete(panel)) {
      return;
    }
    update();
  }

  function reset() {
    timestamps.clear();
    update();
  }

  return { update, setSource, reset };
}
