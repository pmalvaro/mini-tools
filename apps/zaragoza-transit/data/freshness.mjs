export const freshnessDefaults = Object.freeze({
  freshMs: 120_000,
  expiresMs: 600_000,
  staticRefreshMs: 86_400_000,
  staticExpiresMs: 30 * 86_400_000,
});

export function createFreshnessPolicy(options = {}) {
  const settings = { ...freshnessDefaults, ...options };
  const { freshMs, expiresMs, staticRefreshMs, staticExpiresMs } = settings;
  if (![freshMs, expiresMs, staticRefreshMs, staticExpiresMs].every((ms) => Number.isFinite(ms) && ms >= 0) ||
      freshMs >= expiresMs || staticRefreshMs >= staticExpiresMs) {
    throw new RangeError('Freshness thresholds must be finite, nonnegative and increasing.');
  }

  function dynamicStatus(sourceUpdatedAt, now = Date.now()) {
    const timestamp = Date.parse(sourceUpdatedAt);
    if (!Number.isFinite(timestamp)) return 'unknown';
    const age = now - timestamp;
    if (age >= expiresMs) return 'expired';
    return age > freshMs ? 'stale' : 'fresh';
  }

  function staticStatus(obtainedAt, now = Date.now()) {
    const age = now - Date.parse(obtainedAt);
    if (!Number.isFinite(age) || age >= staticExpiresMs) return 'expired';
    return age >= staticRefreshMs ? 'stale' : 'fresh';
  }

  function assessArrival(arrival, now = Date.now()) {
    const freshness = dynamicStatus(arrival.sourceUpdatedAt, now);
    const remainingMs = Date.parse(arrival.estimatedAt) - now;
    const passed = remainingMs < 0;
    return {
      status: passed ? 'passed' : freshness,
      freshness,
      remainingMinutes: !passed && (freshness === 'fresh' || freshness === 'stale') && Number.isFinite(remainingMs)
        ? Math.ceil(remainingMs / 60_000)
        : null,
    };
  }

  return { dynamicStatus, staticStatus, assessArrival };
}
