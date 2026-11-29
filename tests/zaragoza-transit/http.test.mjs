import test from "node:test";
import assert from "node:assert/strict";
import { createHttpClient, TransitError } from "../../apps/zaragoza-transit/data/http.mjs";

const jsonResponse = (body, options = {}) => new Response(JSON.stringify(body), {
  status: options.status ?? 200,
  headers: options.headers,
});

test("builds a relative URL, negotiates JSON, and disables stale caching", async () => {
  let seen;
  const client = createHttpClient({
    baseUrl: "https://example.test/api/",
    fetchImpl: async (url, options) => { seen = { url, options }; return jsonResponse({ ok: true }); },
  });
  assert.deepEqual(await client.getJson("stops", { params: { id: 7, tag: ["a", "b"], omit: null } }), { ok: true });
  assert.equal(seen.url, "https://example.test/api/stops?id=7&tag=a&tag=b");
  assert.equal(seen.options.headers.Accept, "application/json");
  assert.deepEqual(Object.keys(seen.options.headers), ["Accept"]);
  assert.equal(seen.options.cache, "no-store");
});

test("retries network failures and transient HTTP responses within the bound", async () => {
  let calls = 0;
  const client = createHttpClient({
    fetchImpl: async () => { calls += 1; if (calls === 1) throw new Error("offline"); return jsonResponse({ ok: true }); },
    retries: 1, retryDelayMs: 0,
  });
  assert.deepEqual(await client.getJson("stops"), { ok: true });
  assert.equal(calls, 2);

  calls = 0;
  const httpClient = createHttpClient({
    fetchImpl: async () => (++calls === 1 ? jsonResponse({ error: true }, { status: 503 }) : jsonResponse({ ok: true })),
    retries: 1, retryDelayMs: 0,
  });
  assert.deepEqual(await httpClient.getJson("stops"), { ok: true });
  assert.equal(calls, 2);
});

test("does not retry a normal 400 and narrowly retries Zaragoza's socket timeout body", async () => {
  let calls = 0;
  const badRequest = createHttpClient({
    fetchImpl: async () => { calls += 1; return jsonResponse({ message: "bad request" }, { status: 400 }); },
    retries: 3, retryDelayMs: 0,
  });
  await assert.rejects(badRequest.getJson("stops"), (error) => error instanceof TransitError && error.kind === "http" && error.status === 400);
  assert.equal(calls, 1);

  calls = 0;
  const special = createHttpClient({
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? jsonResponse({ status: 400, mensaje: "; nested exception is: \n\tjava.net.SocketTimeoutException: connect timed out" }, { status: 400 })
        : jsonResponse({ recovered: true });
    },
    retries: 1, retryDelayMs: 0,
  });
  assert.deepEqual(await special.getJson("stops"), { recovered: true });
  assert.equal(calls, 2);
});

test("preserves HTTP classification for non-JSON errors and respects a long Retry-After", async () => {
  let calls = 0;
  const client = createHttpClient({
    fetchImpl: async () => {
      calls += 1;
      return new Response("Gateway unavailable", { status: 503, headers: { "Retry-After": "60" } });
    },
  });
  await assert.rejects(client.getJson("stops"), { kind: "unavailable", status: 503 });
  assert.equal(calls, 1);
});

test("a request can opt out of automatic retries", async () => {
  let calls = 0;
  const client = createHttpClient({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({ status: 400, mensaje: "java.net.SocketTimeoutException: connect timed out" }, { status: 400 });
    },
    retryDelayMs: 0,
  });
  await assert.rejects(client.getJson("stop-688", { retry: false }), { kind: "unavailable", status: 400 });
  assert.equal(calls, 1);
});

test("reports invalid JSON and exhausted transport timeouts as typed errors", async () => {
  const invalid = createHttpClient({ fetchImpl: async () => new Response("not json") });
  await assert.rejects(invalid.getJson("stops"), (error) => error.kind === "invalid-response");

  const timeout = createHttpClient({
    fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })),
    timeoutMs: 5, retries: 0,
  });
  await assert.rejects(timeout.getJson("stops"), (error) => error.kind === "timeout");
});

test("times out while reading a response body", async () => {
  const client = createHttpClient({
    fetchImpl: async (_url, { signal }) => new Response(new ReadableStream({
      start(stream) {
        signal.addEventListener("abort", () => stream.error(signal.reason), { once: true });
      },
    })),
    timeoutMs: 5,
    retries: 0,
  });
  await assert.rejects(client.getJson("stops"), { kind: "timeout" });
});

test("deduplicates concurrent URLs and only aborts shared work after every consumer cancels", async () => {
  let calls = 0;
  let underlyingSignal;
  let finish;
  const client = createHttpClient({
    fetchImpl: async (_url, { signal }) => {
      calls += 1;
      underlyingSignal = signal;
      return new Promise((resolve) => { finish = () => resolve(jsonResponse({ shared: true })); });
    },
  });
  const firstController = new AbortController();
  const secondController = new AbortController();
  const first = client.getJson("stops", { signal: firstController.signal });
  const second = client.getJson("stops", { signal: secondController.signal });
  firstController.abort();
  await assert.rejects(first, (error) => error.kind === "cancelled");
  assert.equal(underlyingSignal.aborted, false);
  secondController.abort();
  await assert.rejects(second, (error) => error.kind === "cancelled");
  assert.equal(underlyingSignal.aborted, true);
  assert.equal(calls, 1);
  finish();
});

test("a cancellation by one consumer does not cancel another consumer's response", async () => {
  let finish;
  const client = createHttpClient({
    fetchImpl: async () => new Promise((resolve) => { finish = () => resolve(jsonResponse({ shared: true })); }),
  });
  const controller = new AbortController();
  const cancelled = client.getJson("stops", { signal: controller.signal });
  const remaining = client.getJson("stops");
  controller.abort();
  await assert.rejects(cancelled, (error) => error.kind === "cancelled");
  finish();
  assert.deepEqual(await remaining, { shared: true });
});
