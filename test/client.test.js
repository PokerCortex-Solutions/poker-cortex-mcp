import test from 'node:test';
import assert from 'node:assert/strict';
import { configFromEnv, CortexClient, CortexApiError, CortexTimeoutError, MAX_RETRY_AFTER_SECONDS, DEFAULT_RETRY_AFTER_SECONDS, DEFAULT_REQUEST_TIMEOUT_MS } from '../dist/cortex-client.js';

test('configFromEnv wants exactly the two variables and a cxa_ token', () => {
  assert.throws(() => configFromEnv({}), /CORTEX_BASE_URL, CORTEX_API_TOKEN/);
  assert.throws(() => configFromEnv({ CORTEX_BASE_URL: 'https://h', CORTEX_API_TOKEN: 'jwt-looking' }), /cxa_/);
  assert.doesNotThrow(() => configFromEnv({ CORTEX_BASE_URL: 'https://h', CORTEX_API_TOKEN: 'cxa_x', CORTEX_API_KEY: 'k' }), 'a stale extra variable is simply ignored');
  const cfg = configFromEnv({ CORTEX_BASE_URL: 'https://h/', CORTEX_API_TOKEN: ' cxa_x ' });
  assert.deepEqual(cfg, { baseUrl: 'https://h', token: 'cxa_x' });
});

test('configFromEnv refuses plain http for a public host, allows it locally or with the opt-in, refuses other schemes', () => {
  const env = (url, extra = {}) => ({ CORTEX_BASE_URL: url, CORTEX_API_TOKEN: 'cxa_x', ...extra });
  assert.throws(() => configFromEnv(env('http://poker-cortex.com')), /https/);
  assert.throws(() => configFromEnv(env('http://poker-cortex.com', { CORTEX_ALLOW_INSECURE_HTTP: 'yes' })), /https/, 'only the literal true opts in');
  assert.throws(() => configFromEnv(env('ftp://poker-cortex.com')), /scheme/);
  assert.throws(() => configFromEnv(env('poker-cortex.com')), /not a URL/);
  for (const local of ['http://localhost:5000', 'http://127.0.0.1:5000', 'http://[::1]:5000', 'http://LOCALHOST'])
    assert.doesNotThrow(() => configFromEnv(env(local)), local);
  assert.doesNotThrow(() => configFromEnv(env('http://test-box.lan', { CORTEX_ALLOW_INSECURE_HTTP: 'TRUE' })));
});

test('configFromEnv reads an optional request timeout within its range', () => {
  const env = (ms) => ({ CORTEX_BASE_URL: 'https://h', CORTEX_API_TOKEN: 'cxa_x', CORTEX_REQUEST_TIMEOUT_MS: ms });
  assert.equal(configFromEnv(env('5000')).requestTimeoutMs, 5000);
  assert.equal(configFromEnv(env(' ')).requestTimeoutMs, undefined, 'blank = the default');
  for (const bad of ['999', '300001', '5s', '-1', '1.5']) assert.throws(() => configFromEnv(env(bad)), /CORTEX_REQUEST_TIMEOUT_MS/, bad);
  assert.equal(DEFAULT_REQUEST_TIMEOUT_MS, 30000);
});

/** A fetch that never answers on its own: it settles only when the request's signal aborts. */
function hanging(calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  };
}

test('a request past its timeout is abandoned with a CortexTimeoutError naming the path', async () => {
  const calls = [];
  const client = new CortexClient({ baseUrl: 'https://h', token: 'cxa_t', requestTimeoutMs: 20 }, { fetchImpl: hanging(calls), sleep: async () => {} });
  await assert.rejects(client.get('/api/agent/v1/me'), (e) => e instanceof CortexTimeoutError && e.url === '/api/agent/v1/me' && e.timeoutMs === 20);
  assert.ok(calls[0].init.signal instanceof AbortSignal, 'every request carries a signal');
  assert.equal(calls.length, 1, 'a timeout is not retried');
  await assert.rejects(client.post('/api/agent/v1/postflop/solves', {}), (e) => e instanceof CortexTimeoutError);
});

test('the 503 retry has its own timeout', async () => {
  let i = 0;
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (i++ === 0) { calls.push({ url, init }); return new Response('{}', { status: 503, headers: { 'Retry-After': '1' } }); }
    return hanging(calls)(url, init);
  };
  const client = new CortexClient({ baseUrl: 'https://h', token: 'cxa_t', requestTimeoutMs: 20 }, { fetchImpl, sleep: async () => {} });
  await assert.rejects(client.get('/x'), (e) => e instanceof CortexTimeoutError);
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].init.signal, calls[1].init.signal, 'each attempt gets a fresh ceiling');
});

test('a network error that is not a timeout is passed through unchanged', async () => {
  const client = new CortexClient({ baseUrl: 'https://h', token: 'cxa_t' }, { fetchImpl: async () => { throw new TypeError('fetch failed'); }, sleep: async () => {} });
  await assert.rejects(client.get('/x'), (e) => e instanceof TypeError && e.message === 'fetch failed');
});

function scripted(responses) {
  const calls = [];
  let i = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const r = responses[Math.min(i, responses.length - 1)];
    i++;
    // A 204 carries no body by the fetch spec; the Response constructor refuses one.
    return new Response(r.status === 204 ? null : (r.body ?? '{}'), { status: r.status, headers: r.headers ?? {} });
  };
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  return { client: new CortexClient({ baseUrl: 'http://h', token: 'cxa_t' }, { fetchImpl, sleep }), calls, sleeps };
}

test('a 503 is retried exactly once after Retry-After, capped', async () => {
  const ok = scripted([{ status: 503, headers: { 'Retry-After': '7' } }, { status: 200, body: '{"ok":1}' }]);
  assert.deepEqual(await ok.client.get('/x'), { ok: 1 });
  assert.equal(ok.calls.length, 2);
  assert.deepEqual(ok.sleeps, [7000]);

  const capped = scripted([{ status: 503, headers: { 'Retry-After': '600' } }, { status: 200 }]);
  await capped.client.get('/x');
  assert.deepEqual(capped.sleeps, [MAX_RETRY_AFTER_SECONDS * 1000]);

  const bare = scripted([{ status: 503 }, { status: 200 }]);
  await bare.client.get('/x');
  assert.deepEqual(bare.sleeps, [DEFAULT_RETRY_AFTER_SECONDS * 1000]);

  const twice = scripted([{ status: 503, headers: { 'Retry-After': '1' }, body: '{"reason":"unavailable"}' }]);
  await assert.rejects(twice.client.get('/x'), (e) => e instanceof CortexApiError && e.status === 503 && e.reason === 'unavailable' && e.retryAfterSeconds === 1);
  assert.equal(twice.calls.length, 2, 'one retry, then the error');
});

test('429 and 402 are never retried and carry reason + retryAfterSeconds', async () => {
  const limited = scripted([{ status: 429, headers: { 'Retry-After': '42' }, body: '{"reason":"rateLimited","retryAfterSeconds":42}' }, { status: 200 }]);
  await assert.rejects(limited.client.post('/x', { a: 1 }), (e) => e instanceof CortexApiError && e.status === 429 && e.reason === 'rateLimited' && e.retryAfterSeconds === 42);
  assert.equal(limited.calls.length, 1);
  assert.deepEqual(limited.sleeps, []);

  const credits = scripted([{ status: 402, body: '{"reason":"credits","price":1,"remaining":0,"resetsAtUtc":"2026-11-01T00:00:00+00:00"}' }]);
  await assert.rejects(credits.client.post('/x', {}), (e) => e instanceof CortexApiError && e.status === 402 && e.reason === 'credits' && e.json.price === 1 && e.retryAfterSeconds === null);

  const plain = scripted([{ status: 500, body: 'boom' }]);
  await assert.rejects(plain.client.get('/x'), (e) => e instanceof CortexApiError && e.status === 500 && e.reason === null && e.json === null);
});

test('put and delete carry the token, and a bodiless 204 is a result rather than a parse error', async () => {
  const put = scripted([{ status: 204, body: '' }]);
  assert.deepEqual(await put.client.put('/api/agent/v1/postflop/saved/p1', { tag: 'x', note: null }), { status: 204, data: null });
  assert.equal(put.calls[0].init.method, 'PUT');
  assert.equal(put.calls[0].init.headers.Authorization, 'Bearer cxa_t');
  assert.match(put.calls[0].init.headers['User-Agent'], /^poker-cortex-mcp\/\d+\.\d+\.\d+$/, 'every call names the package version, so the host can say when a newer one is out');
  assert.equal(put.calls[0].init.body, '{"tag":"x","note":null}');

  const del = scripted([{ status: 204, body: '' }]);
  assert.deepEqual(await del.client.delete('/api/agent/v1/ranges/r1'), { status: 204, data: null });
  assert.equal(del.calls[0].init.method, 'DELETE');
  assert.equal(del.calls[0].init.body, undefined);

  const toggle = scripted([{ status: 204, body: '' }]);
  assert.deepEqual(await toggle.client.post('/api/agent/v1/size-presets/p1/default', undefined), { status: 204, data: null });
  assert.equal(toggle.calls[0].init.body, undefined, 'no body on the default toggle');

  const refused = scripted([{ status: 404, body: '{"reason":"range"}' }]);
  await assert.rejects(refused.client.delete('/api/agent/v1/ranges/nope'), (e) => e instanceof CortexApiError && e.status === 404 && e.reason === 'range');
});

