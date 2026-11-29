const defaultBaseUrl = 'https://www.zaragoza.es/sede/servicio/urbanismo-infraestructuras/transporte-urbano/';
const maxTimerMs = 2_147_483_647;

export class TransitError extends Error {
  constructor(kind, message, { status, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'TransitError';
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

function cancellation(signal) {
  return new TransitError('cancelled', 'Request cancelled.', { cause: signal.reason });
}

function buildUrl(base, path, params) {
  const url = new URL(path, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
    throw new TypeError('The request must stay within the API base URL.');
  }

  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      url.searchParams.append(key, String(item));
    }
  }
  url.searchParams.sort();
  url.hash = '';
  return url.href;
}

async function httpFailure(response) {
  const { status } = response;
  let unavailable = status === 429 || status >= 500;
  if (status === 400) {
    const raw = await response.text();
    try {
      const body = JSON.parse(raw);
      unavailable = body?.status === 400 && typeof body.mensaje === 'string' &&
        /java\.net\.SocketTimeoutException:\s*connect timed out\s*$/.test(body.mensaje);
    } catch {
      // Ordinary 400 responses may contain HTML or plain text.
    }
  } else if (response.body) {
    void response.body.cancel().catch(() => {});
  }

  const retryAfter = response.headers.get('Retry-After');
  let waitMs = null;
  if (retryAfter) {
    const date = Date.parse(retryAfter);
    if (/^\d+$/.test(retryAfter.trim())) waitMs = Number(retryAfter) * 1000;
    else if (Number.isFinite(date)) waitMs = Math.max(0, date - Date.now());
  }

  return {
    error: new TransitError(unavailable ? 'unavailable' : 'http', `HTTP ${status}`, { status }),
    retryable: unavailable || status === 408,
    waitMs,
  };
}

function waitForRetry(ms, signal) {
  if (signal.aborted) return Promise.reject(cancellation(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancellation(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createHttpClient({
  baseUrl = defaultBaseUrl,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  retries = 1,
  retryDelayMs = 500,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > maxTimerMs ||
      !Number.isSafeInteger(retries) || retries < 0 || retries > 3 ||
      !Number.isSafeInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > maxTimerMs / 10) {
    throw new RangeError('Invalid HTTP retry or timeout configuration.');
  }
  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const inFlight = new Map();

  async function attemptRequest(url, signal) {
    const attempt = new AbortController();
    const abort = () => attempt.abort(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      attempt.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: attempt.signal,
      });
      if (!response.ok) return await httpFailure(response);

      const raw = await response.text();
      try {
        return { value: JSON.parse(raw) };
      } catch (cause) {
        return {
          error: new TransitError('invalid-response', 'Response was not valid JSON.', { cause }),
          retryable: false,
        };
      }
    } catch (cause) {
      if (signal.aborted) throw cancellation(signal);
      return {
        error: new TransitError(timedOut ? 'timeout' : 'network',
          timedOut ? 'Request timed out.' : 'Network request failed.', { cause }),
        retryable: true,
      };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }

  async function request(url, signal, retryLimit) {
    for (let attempt = 0; ; attempt += 1) {
      if (signal.aborted) throw cancellation(signal);
      const outcome = await attemptRequest(url, signal);
      if (signal.aborted) throw cancellation(signal);
      if (!outcome.error) return outcome.value;

      // Respect long server delays by leaving the retry to a future explicit request.
      if (!outcome.retryable || attempt === retryLimit || outcome.waitMs > retryDelayMs * 10) {
        throw outcome.error;
      }
      const backoff = retryDelayMs * 2 ** attempt;
      await waitForRetry(Math.max(backoff, outcome.waitMs ?? 0), signal);
    }
  }

  function getJson(path, { params, signal, retry = true } = {}) {
    if (signal?.aborted) return Promise.reject(cancellation(signal));
    const url = buildUrl(base, path, params);
    let entry = inFlight.get(url);
    const release = () => {
      if (inFlight.get(url) === entry) inFlight.delete(url);
    };

    if (!entry) {
      const controller = new AbortController();
      entry = { controller, users: 0, promise: null };
      inFlight.set(url, entry);
      entry.promise = request(url, controller.signal, retry ? retries : 0).finally(release);
    }

    entry.users += 1;
    return new Promise((resolve, reject) => {
      function finish(handler, value) {
        if (signal?.aborted && handler === resolve) {
          handler = reject;
          value = cancellation(signal);
        }
        signal?.removeEventListener('abort', onAbort);
        handler(value);
      }

      function onAbort() {
        entry.users -= 1;
        if (entry.users === 0) {
          release();
          entry.controller.abort();
        }
        finish(reject, cancellation(signal));
      }

      signal?.addEventListener('abort', onAbort, { once: true });
      entry.promise.then((value) => finish(resolve, value), (error) => finish(reject, error));
      if (signal?.aborted) onAbort();
    });
  }

  return { getJson };
}
