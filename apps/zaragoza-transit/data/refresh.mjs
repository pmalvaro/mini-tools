import { identifier } from './model.mjs';

export function createRefreshController(repository, {
  intervalMs = 60_000,
  page = globalThis.document,
  events = globalThis.window,
  connection = globalThis.navigator,
  onResult = () => {},
  onError = () => {},
} = {}) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0 || intervalMs > 2_147_483_647) {
    throw new RangeError('Refresh interval must be a positive timer duration in milliseconds.');
  }

  let stops = null;
  let timer = null;
  let active = null;

  function canRefresh() {
    return stops?.length > 0 && !page?.hidden && connection?.onLine !== false;
  }

  function clearTimer() {
    clearTimeout(timer);
    timer = null;
  }

  async function run() {
    clearTimer();
    if (!canRefresh() || active) return;

    const controller = new AbortController();
    active = controller;
    try {
      for (const stop of stops) {
        if (controller.signal.aborted || !canRefresh()) break;
        try {
          const result = await repository.refreshStopSnapshot(stop.transport, stop.id, { signal: controller.signal });
          if (!controller.signal.aborted) onResult(stop, result);
        } catch (error) {
          if (!controller.signal.aborted) onError(stop, error);
        }
      }
    } finally {
      active = null;
      if (canRefresh()) {
        timer = setTimeout(run, controller.signal.aborted ? 0 : intervalMs);
      }
    }
  }

  function activityChanged() {
    if (canRefresh()) {
      if (timer === null && !active) void run();
    } else {
      clearTimer();
      active?.abort();
    }
  }

  function stop() {
    stops = null;
    clearTimer();
    active?.abort();
    page?.removeEventListener('visibilitychange', activityChanged);
    events?.removeEventListener('online', activityChanged);
    events?.removeEventListener('offline', activityChanged);
  }

  function start(selectedStops) {
    const unique = new Map();
    for (const entry of selectedStops) {
      const transport = entry?.transport;
      const id = identifier(entry?.id);
      if ((transport !== 'bus' && transport !== 'tram') || id === null) {
        throw new TypeError('Expected a bus or tram stop with an ID.');
      }
      unique.set(`${transport}:${id}`, { transport, id });
    }

    stop();
    if (unique.size === 0) return;
    stops = [...unique.values()];
    page?.addEventListener('visibilitychange', activityChanged);
    events?.addEventListener('online', activityChanged);
    events?.addEventListener('offline', activityChanged);
    activityChanged();
  }

  return { start, stop };
}
