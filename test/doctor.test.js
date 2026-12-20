import test from 'node:test';
import assert from 'node:assert/strict';
import { runDoctor, formatReport, MIN_NODE_MAJOR, INSTALLED_AS_EXTENSION } from '../dist/doctor.js';
import { VERSION } from '../dist/cortex-client.js';

// In two parts, so the publish script's check for real tokens does not trip over this dummy.
const TOKEN = 'cxa_' + 'secretsecretsecret';
const ENV = { CORTEX_BASE_URL: 'https://poker-cortex.com', CORTEX_API_TOKEN: TOKEN };

function me(over = {}) {
  return {
    user: { id: 'u1', name: 'ada', tier: 'beta' },
    token: { id: 't1', name: 'laptop', handle: 'cxa_ab', scopes: ['read', 'solve'], unmetered: false, createdAtUtc: '2026-11-20T10:00:00Z', lastUsedAtUtc: null },
    credits: { allowance: 250, used: 10, remaining: 240, resetsAtUtc: '2026-12-04T00:00:00Z', enforced: true },
    limits: { solveBurst: 5, solveRefillMinutes: 1, readPerMinute: 300, inFlightCap: 3, inFlightNow: 0 },
    pools: null,
    client: { version: VERSION, latest: VERSION, updateAvailable: false, downloadUrl: 'https://poker-cortex.com/preferences?tab=api' },
    ...over,
  };
}

/** A host that answers every request with one status and body, and records what it was asked. */
function host(status, body, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
}
const failing = (code) => async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) }); };
const hanging = () => async (_url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));

const statusOf = (report) => Object.fromEntries(report.checks.map((c) => [c.name, c.status]));
const check = (report, name) => report.checks.find((c) => c.name === name);

test('a working setup passes every check with one free read of /me and never shows the token', async () => {
  const calls = [];
  const report = await runDoctor(ENV, { fetchImpl: host(200, me(), calls) });
  assert.equal(report.ok, true);
  assert.deepEqual(statusOf(report), { node: 'pass', token: 'pass', host: 'pass', reach: 'pass', account: 'pass', scopes: 'pass', version: 'pass' });
  assert.equal(report.summary, 'The setup works.');
  assert.equal(calls.length, 1, 'one request');
  assert.equal(calls[0].url, 'https://poker-cortex.com/api/agent/v1/me');
  assert.equal(calls[0].init.method, undefined, 'a GET: nothing is changed');
  assert.match(check(report, 'account').detail, /account ada, tier beta/);
  const printed = formatReport(report) + JSON.stringify(report);
  assert.ok(!printed.includes(TOKEN), 'the token is never printed');
  assert.match(formatReport(report), /\[ok  \] Token accepted/);
});

test('no token: says where to create one, still shows that the host answers, and does not blame the account', async () => {
  const report = await runDoctor({ CORTEX_BASE_URL: 'https://poker-cortex.com' }, { fetchImpl: host(401, '') });
  assert.equal(report.ok, false);
  assert.deepEqual(statusOf(report), { node: 'pass', token: 'fail', host: 'pass', reach: 'pass', account: 'skip' });
  assert.match(check(report, 'token').fix, /Preferences → API access/);
  assert.match(report.summary, /No token is set/);
});

test('a value that is not a cxa_ token is named as such', async () => {
  const report = await runDoctor({ ...ENV, CORTEX_API_TOKEN: 'eyJhbGciOi' }, { fetchImpl: host(401, '') });
  assert.equal(check(report, 'token').status, 'fail');
  assert.match(check(report, 'token').detail, /does not start with cxa_/);
});

test('a host address that cannot be used stops before any request', async () => {
  for (const [url, pattern] of [['', /No host is set/], ['poker-cortex.com', /not a URL/], ['http://poker-cortex.com', /unencrypted/]]) {
    const calls = [];
    const report = await runDoctor({ ...ENV, CORTEX_BASE_URL: url }, { fetchImpl: host(200, me(), calls) });
    assert.equal(check(report, 'host').status, 'fail', url);
    assert.match(check(report, 'host').detail, pattern);
    assert.equal(check(report, 'reach').status, 'skip');
    assert.equal(calls.length, 0, 'the token is not sent to an address that failed the check');
    assert.equal(report.ok, false);
  }
});

test('a host that cannot be reached is told apart by cause, each with its own next step', async () => {
  const cases = [
    ['ENOTFOUND', /could not be looked up/, /internet connection/],
    ['ECONNREFUSED', /not let through/, /firewall, VPN or proxy/],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', /could not be reached/, /firewall/],
    ['SELF_SIGNED_CERT_IN_CHAIN', /secure connection/, /certificate/],
  ];
  for (const [code, detail, fix] of cases) {
    const report = await runDoctor(ENV, { fetchImpl: failing(code) });
    const reach = check(report, 'reach');
    assert.equal(reach.status, 'fail', code);
    assert.match(reach.detail, detail, code);
    assert.match(reach.fix, fix, code);
    assert.equal(check(report, 'account').status, 'skip');
  }
});

test('a host that never answers is reported after the short timeout, with the browser check as the next step', async () => {
  const report = await runDoctor(ENV, { fetchImpl: hanging(), timeoutMs: 20 });
  assert.equal(check(report, 'reach').status, 'fail');
  assert.match(check(report, 'reach').detail, /did not answer/);
  assert.match(check(report, 'reach').fix, /browser/);
});

test('an address without the API and a host in trouble are host problems, not token problems', async () => {
  const none = await runDoctor(ENV, { fetchImpl: host(404, '<html>') });
  assert.match(check(none, 'reach').detail, /no API at this address/);
  assert.equal(check(none, 'account').status, 'skip');
  const down = await runDoctor(ENV, { fetchImpl: host(503, '') });
  assert.match(check(down, 'reach').fix, /Nothing is wrong with your setup/);
  assert.equal(down.ok, false);
});

test('a refused token and an account without access are told apart', async () => {
  const refused = await runDoctor(ENV, { fetchImpl: host(401, '') });
  assert.deepEqual(statusOf(refused), { node: 'pass', token: 'pass', host: 'pass', reach: 'pass', account: 'fail' });
  assert.match(check(refused, 'account').detail, /mistyped, revoked or expired/);
  assert.match(check(refused, 'account').fix, /Create a new token/);
  const locked = await runDoctor(ENV, { fetchImpl: host(403, { reason: 'access' }) });
  assert.match(check(locked, 'account').detail, /may not use the API/);
  const limited = await runDoctor(ENV, { fetchImpl: host(429, { reason: 'rateLimited' }) });
  assert.equal(check(limited, 'account').status, 'warn');
  assert.equal(limited.ok, true, 'a rate limit is not a broken setup');
});

test('a read-only token and an outdated version are notes: the setup still counts as working', async () => {
  const readOnly = await runDoctor(ENV, { fetchImpl: host(200, me({ token: { ...me().token, scopes: ['read'] } })) });
  assert.equal(check(readOnly, 'scopes').status, 'warn');
  assert.equal(readOnly.ok, true);
  assert.match(readOnly.summary, /^The setup works\. To note:/);

  const client = { version: VERSION, latest: '9.9.9', updateAvailable: true, downloadUrl: 'https://h/dl' };
  const old = await runDoctor(ENV, { fetchImpl: host(200, me({ client })) });
  assert.equal(check(old, 'version').status, 'warn');
  assert.match(check(old, 'version').detail, /9\.9\.9 is available/);
  assert.match(check(old, 'version').fix, /https:\/\/h\/dl/);

  const retiring = await runDoctor(ENV, { fetchImpl: host(200, me({ client: { ...client, retiresOn: '2027-01-15' } })) });
  assert.match(check(retiring, 'version').detail, /stops working on 2027-01-15/);

  const silent = await runDoctor(ENV, { fetchImpl: host(200, me({ client: undefined })) });
  assert.equal(check(silent, 'version').status, 'skip', 'an older host names no current version');
});

test('an old Node fails its check', async () => {
  const report = await runDoctor(ENV, { fetchImpl: host(200, me()), nodeVersion: '18.19.0' });
  assert.equal(check(report, 'node').status, 'fail');
  assert.match(check(report, 'node').detail, new RegExp(`Node ${MIN_NODE_MAJOR} or newer`));
  assert.equal(report.ok, false);
});

test('installed as the Claude Desktop extension, the advice names the extension\'s settings and no variable', async () => {
  const asExtension = (env) => ({ ...env, CORTEX_INSTALLED_AS: INSTALLED_AS_EXTENSION });
  const settings = /In Claude Desktop open Settings, Extensions, PokerCortex and choose Configure/;

  const refused = check(await runDoctor(asExtension(ENV), { fetchImpl: host(401, { reason: 'token' }) }), 'account');
  assert.match(refused.fix, settings);
  assert.doesNotMatch(refused.fix, /CORTEX_/);

  const wrong = check(await runDoctor(asExtension({ ...ENV, CORTEX_API_TOKEN: 'sk-something' }), { fetchImpl: host(401, {}) }), 'token');
  assert.match(wrong.fix, settings);
  assert.doesNotMatch(wrong.detail + wrong.fix, /CORTEX_/);

  const none = check(await runDoctor(asExtension({ ...ENV, CORTEX_API_TOKEN: '' }), { fetchImpl: host(401, {}) }), 'token');
  assert.match(none.fix, settings);
  assert.doesNotMatch(none.detail + none.fix, /CORTEX_/);

  const node = check(await runDoctor(asExtension(ENV), { fetchImpl: host(200, me()), nodeVersion: '18.19.0' }), 'node');
  assert.match(node.fix, /Update Claude Desktop/);

  // Installed any other way, the advice is what it was.
  assert.match(check(await runDoctor(ENV, { fetchImpl: host(401, { reason: 'token' }) }), 'account').fix, /replace CORTEX_API_TOKEN/);
});

test('the printed report puts the next step under each failure and ends with the summary', async () => {
  const text = formatReport(await runDoctor(ENV, { fetchImpl: host(401, '') }));
  const lines = text.split('\n');
  assert.equal(lines[0], `poker-cortex-mcp ${VERSION} self-test`);
  const at = lines.findIndex((l) => l.startsWith('[FAIL] Token accepted'));
  assert.ok(at > 0);
  assert.match(lines[at + 1], /^\s+What to do: Create a new token/);
  assert.match(lines.at(-1), /^The setup does not work yet:/);
});

test('check_setup hands the agent the same report', async () => {
  const { buildServer } = await import('../dist/server.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const [a, b] = InMemoryTransport.createLinkedPair();
  const expected = await runDoctor(ENV, { fetchImpl: host(401, '') });
  const server = buildServer({}, { diagnose: async () => expected });
  const client = new Client({ name: 'doctor', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const result = await client.callTool({ name: 'check_setup', arguments: {} });
  await client.close();
  assert.deepEqual(JSON.parse(result.content[0].text), expected);
});

// ---- a server that starts without a usable configuration (0.16.0)

async function connected(client, options) {
  const { buildServer } = await import('../dist/server.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildServer(client, options);
  const mcp = new Client({ name: 'setup', version: '0.0.0' });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return mcp;
}
const stopOf = (result) => JSON.parse(result.content[0].text);

test('a configuration that cannot be used yields a client that sends nothing, and a usable one the real client', async () => {
  const { clientFromEnv } = await import('../dist/server.js');
  const { CortexClient, CortexSetupError, UnconfiguredClient } = await import('../dist/cortex-client.js');
  const broken = clientFromEnv({ CORTEX_BASE_URL: 'https://poker-cortex.com' });
  assert.ok(broken.client instanceof UnconfiguredClient);
  assert.match(broken.setupProblem, /CORTEX_API_TOKEN/);
  for (const call of [() => broken.client.get('/x'), () => broken.client.post('/x', {}), () => broken.client.put('/x', {}), () => broken.client.delete('/x')])
    await assert.rejects(call(), (e) => e instanceof CortexSetupError && /CORTEX_API_TOKEN/.test(e.message));
  const fine = clientFromEnv(ENV);
  assert.ok(fine.client instanceof CortexClient && !(fine.client instanceof UnconfiguredClient));
  assert.equal(fine.setupProblem, undefined);
});

test('without a token the server still connects, leads its instructions with the problem, and every tool answers the setup stop', async () => {
  const { clientFromEnv } = await import('../dist/server.js');
  const env = { CORTEX_BASE_URL: 'https://poker-cortex.com' };
  const { client, setupProblem } = clientFromEnv(env);
  const mcp = await connected(client, { setupProblem, diagnose: () => runDoctor(env, { fetchImpl: host(401, '') }) });
  assert.match(mcp.getInstructions(), /^SETUP PROBLEM: .*CORTEX_API_TOKEN.*check_setup/);
  assert.match(mcp.getInstructions(), /Poker Cortex: GTO solver data/, 'the usual instructions follow');
  for (const [name, args] of [['list_sims', {}], ['check_capacity', {}], ['my_solves', {}]]) {
    const result = await mcp.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
    const stop = stopOf(result);
    assert.deepEqual([stop.stop, stop.reason, stop.retry, stop.status], [true, 'setup', 'whenChanged', 0], name);
    assert.match(stop.advice, /No token is set/);
    assert.match(stop.advice, /do not try others or retry/);
    assert.deepEqual(stop.checks.map((c) => c.name), ['token']);
    assert.match(stop.checks[0].fix, /Preferences → API access/);
  }
  const report = stopOf(await mcp.callTool({ name: 'check_setup', arguments: {} }));
  assert.equal(report.ok, false, 'check_setup itself still reports');
  await mcp.close();
});

test('a configuration error the self-test has no check for is passed on as it is', async () => {
  const { clientFromEnv } = await import('../dist/server.js');
  const env = { ...ENV, CORTEX_REQUEST_TIMEOUT_MS: '5s' };
  const { client, setupProblem } = clientFromEnv(env);
  const mcp = await connected(client, { setupProblem, diagnose: () => runDoctor(env, { fetchImpl: host(200, me()) }) });
  const stop = stopOf(await mcp.callTool({ name: 'list_sims', arguments: {} }));
  assert.equal(stop.reason, 'setup');
  assert.match(stop.advice, /CORTEX_REQUEST_TIMEOUT_MS/);
  assert.deepEqual(stop.checks, []);
  await mcp.close();
});

test('a token the host refuses and an account without access answer the setup stop; other refusals stay as they were', async () => {
  const { CortexClient } = await import('../dist/cortex-client.js');
  const serverWith = (status, body) => connected(
    new CortexClient({ baseUrl: 'https://poker-cortex.com', token: TOKEN }, { fetchImpl: host(status, body), sleep: async () => {} }),
    { diagnose: () => runDoctor(ENV, { fetchImpl: host(status, body) }) });

  const refused = await serverWith(401, '');
  const stop = stopOf(await refused.callTool({ name: 'list_sims', arguments: {} }));
  assert.deepEqual([stop.reason, stop.status, stop.checks[0].name], ['setup', 401, 'account']);
  assert.match(stop.advice, /mistyped, revoked or expired/);
  assert.ok(!refused.getInstructions().startsWith('SETUP PROBLEM'), 'a configured server keeps the usual instructions');
  await refused.close();

  const locked = await serverWith(403, { reason: 'access' });
  assert.match(stopOf(await locked.callTool({ name: 'list_sims', arguments: {} })).advice, /may not use the API/);
  await locked.close();

  const scope = await serverWith(403, { reason: 'scope' });
  const plain = await scope.callTool({ name: 'list_sims', arguments: {} });
  assert.match(plain.content[0].text, /^403 /, 'a missing scope is about the request, not the setup');
  await scope.close();
});

test('a self-test that fails or finds nothing leaves the plain answer in place', async () => {
  const { CortexClient } = await import('../dist/cortex-client.js');
  const client = () => new CortexClient({ baseUrl: 'https://poker-cortex.com', token: TOKEN }, { fetchImpl: host(401, ''), sleep: async () => {} });
  const throwing = await connected(client(), { diagnose: async () => { throw new Error('boom'); } });
  assert.match((await throwing.callTool({ name: 'list_sims', arguments: {} })).content[0].text, /^401 .*the token was refused/);
  await throwing.close();
  const clean = await connected(client(), { diagnose: () => runDoctor(ENV, { fetchImpl: host(200, me()) }) });
  assert.match((await clean.callTool({ name: 'list_sims', arguments: {} })).content[0].text, /^401 /);
  await clean.close();
});
