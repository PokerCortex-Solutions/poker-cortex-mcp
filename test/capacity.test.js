import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { creditHistoryUrl, meUrl, shapeCapacity, shapeCreditHistory, stopFor, timeoutStop, updateLine } from '../dist/capacity.js';
import { CortexApiError, CortexTimeoutError } from '../dist/cortex-client.js';

const me = (over = {}) => ({
  user: { id: 'u', name: 'ada', tier: 'pro' },
  token: { id: 't', name: 'claude-code', handle: 'Ab12Cd34', scopes: ['read', 'solve'], unmetered: false, createdAtUtc: '2026-10-29T00:00:00+00:00', lastUsedAtUtc: null },
  credits: { allowance: 300, used: 12, remaining: 288, resetsAtUtc: '2026-11-01T00:00:00+00:00', enforced: false },
  limits: { solveBurst: 5, solveRefillMinutes: 10, readPerMinute: 120, inFlightCap: 2, inFlightNow: 0 },
  pools: { hasPostflop: true, preconfigured: { remaining: null, cap: null, windowDays: null, exceeded: false }, customized: { remaining: 3, cap: 10, windowDays: 7, exceeded: false } },
  ...over,
});

test('check_capacity reads /me and shapes the standing with advice', () => {
  assert.equal(meUrl, '/api/agent/v1/me');
  const shaped = shapeCapacity(me());
  assert.equal(shaped.credits.remaining, 288);
  assert.equal(shaped.limits.inFlight, '0 of 2 in use');
  assert.equal(shaped.postflop, 'available');
  assert.equal('pools' in shaped, false, 'the viewer\'s solve pools are not the API\'s: they are not reported');
  assert.match(shaped.advice, /288 API credit/);
  assert.equal(shaped.token.handle, 'Ab12Cd34');
  assert.equal('id' in shaped.token, false, 'the token id is not an agent-facing value');

  const admin = shapeCapacity(me({ credits: { allowance: null, used: 4, remaining: null, resetsAtUtc: 'x', enforced: false } }));
  assert.equal(admin.credits.allowance, 'unlimited');
  assert.equal(admin.advice, 'clear to read and solve');

  const exhausted = shapeCapacity(me({ credits: { allowance: 1, used: 1, remaining: 0, resetsAtUtc: 'x', enforced: true, purchased: 0, purchaseUrl: 'https://host.test/preferences?tab=api' } }));
  assert.match(exhausted.advice, /402/);
  assert.match(exhausted.advice, /https:\/\/host\.test\/preferences\?tab=api/);
  assert.equal(exhausted.credits.purchaseUrl, 'https://host.test/preferences?tab=api');
  assert.match(exhausted.advice, /can buy a credit pack/);
  const exhaustedNoShop = shapeCapacity(me({ credits: { allowance: 150, used: 150, remaining: 0, resetsAtUtc: '2026-12-04T00:00:00+00:00', enforced: true, purchased: 0 } }));
  assert.match(exhaustedNoShop.advice, /402/);
  assert.match(exhaustedNoShop.advice, /sells no credit packs/, 'a host without a shop says so');
  assert.doesNotMatch(exhaustedNoShop.advice, /buy a credit pack|preferences\?tab=api/, 'and never points at one');
  assert.equal('purchaseUrl' in exhaustedNoShop.credits, false);
  const packed = shapeCapacity(me({ credits: { allowance: 300, used: 300, purchased: 120, remaining: 120, resetsAtUtc: 'x', enforced: true } }));
  assert.equal(packed.credits.purchased, 120);
  assert.match(packed.advice, /120 API credit\(s\) left \(120 of them purchased/);
  assert.equal(shapeCapacity(me()).credits.purchased, 0, 'a host before credit packs reports 0 purchased');
  const busy = shapeCapacity(me({ limits: { solveBurst: 5, solveRefillMinutes: 10, readPerMinute: 120, inFlightCap: 2, inFlightNow: 2 } }));
  assert.match(busy.advice, /in-flight/);
  const dark = shapeCapacity(me({ pools: null }));
  assert.equal(dark.postflop, 'off on this host');
  const walled = shapeCapacity(me({ pools: { hasPostflop: false, preconfigured: { remaining: 0, cap: 0, windowDays: null, exceeded: false }, customized: { remaining: 0, cap: 0, windowDays: null, exceeded: false } } }));
  assert.match(walled.advice, /walled/);
  assert.match(walled.postflop, /no postflop tier/);
  const viewerPoolSpent = shapeCapacity(me({ pools: { hasPostflop: true, preconfigured: { remaining: null, cap: null, windowDays: null, exceeded: false }, customized: { remaining: 0, cap: 300, windowDays: 1, exceeded: true } } }));
  assert.equal(viewerPoolSpent.advice, '288 API credit(s) left this billing period; a fresh preconfigured solve costs one, a library board costs nothing', 'a spent viewer pool changes nothing for the API');
});

test('the stop matrix: 402 credits and 429 inFlight / rateLimited stop and say what comes next, 503 names its wait, others pass through', () => {
  const err = (status, body, retryAfter = null) => new CortexApiError(status, body, '/api/agent/v1/postflop/solves', retryAfter);

  const credits = stopFor(err(402, '{"reason":"credits","price":1,"remaining":0,"resetsAtUtc":"2026-11-01T00:00:00+00:00"}'));
  assert.equal(credits.stop, true);
  assert.equal(credits.reason, 'credits');
  assert.match(credits.advice, /Do not retry/);
  assert.match(credits.advice, /2026-11-01/);
  assert.doesNotMatch(credits.advice, /buy a credit pack|purchaseUrl/, 'a 402 without purchaseUrl names no shop');
  const packs = stopFor(err(402, '{"reason":"credits","price":1,"remaining":0,"purchased":0,"resetsAtUtc":"2026-11-01T00:00:00+00:00","purchaseUrl":"https://host.test/preferences?tab=api"}'));
  assert.match(packs.advice, /buy a credit pack/);
  assert.match(packs.advice, /https:\/\/host\.test\/preferences\?tab=api/);

  const limited = stopFor(err(429, '{"reason":"rateLimited","retryAfterSeconds":30}', '30'));
  assert.deepEqual({ reason: limited.reason, retryAfterSeconds: limited.retryAfterSeconds }, { reason: 'rateLimited', retryAfterSeconds: 30 });
  assert.equal('scope' in limited, false, 'an older host names no scope');
  assert.match(limited.advice, /on this token/);
  const byAddress = stopFor(err(429, '{"reason":"rateLimited","retryAfterSeconds":60,"scope":"ip"}', '60'));
  assert.deepEqual({ scope: byAddress.scope, retryAfterSeconds: byAddress.retryAfterSeconds }, { scope: 'ip', retryAfterSeconds: 60 });
  assert.match(byAddress.advice, /request budget of this address/);
  assert.doesNotMatch(byAddress.advice, /on this token/);
  assert.match(limited.advice, /30 s/);

  const inFlight = stopFor(err(429, '{"reason":"inFlight","cap":2}'));
  assert.equal(inFlight.reason, 'inFlight');
  assert.match(inFlight.advice, /cap of solves in flight \(2\)/);

  assert.deepEqual([credits.retry, limited.retry, byAddress.retry, inFlight.retry], ['whenChanged', 'afterWait', 'afterWait', 'whenChanged']);

  // A host older than 2026-11-27 counted API solves against the viewer's solve pool: temporary, and said so.
  const at = new Date('2026-11-27T22:30:00Z');
  const daily = stopFor(err(429, '{"reason":"quota","pool":"customized","remaining":0,"windowDays":1}'), at);
  assert.deepEqual({ reason: daily.reason, retry: daily.retry, retryAfterSeconds: daily.retryAfterSeconds }, { reason: 'quota', retry: 'afterWait', retryAfterSeconds: 5400 });
  assert.match(daily.advice, /customized/);
  assert.match(daily.advice, /temporary/);
  assert.match(daily.advice, /00:00 UTC/);
  assert.match(daily.advice, /Nothing was charged/);
  assert.doesNotMatch(daily.advice, /Do not retry;/, 'never reads as a ban on the configuration');
  const rolling = stopFor(err(429, '{"reason":"quota","pool":"customized","remaining":0,"windowDays":30}'), at);
  assert.deepEqual({ retry: rolling.retry, retryAfterSeconds: rolling.retryAfterSeconds }, { retry: 'whenChanged', retryAfterSeconds: null });
  assert.match(rolling.advice, /30-day window/);

  const lockEngine = stopFor(err(503, '{"reason":"lockEngine","detail":"No solver that checks node locks against the tree is running right now. Try again later."}', '15'));
  assert.equal(lockEngine.reason, 'lockEngine');
  assert.equal(lockEngine.retry, 'whenChanged');
  assert.match(lockEngine.advice, /Nothing was started or charged\. No solver that checks node locks.*lock_and_solve on the result/);

  const raiseGeo = stopFor(err(503, '{"reason":"raiseGeoEngine","detail":"No solver that takes Geo on a raise row is running right now."}', '15'));
  assert.equal(raiseGeo.reason, 'raiseGeoEngine');
  assert.equal(raiseGeo.retry, 'whenChanged');
  assert.match(raiseGeo.advice, /Nothing was started or charged\. No solver that takes Geo on a raise row.*without ipRaiseGeo and oopRaiseGeo/);

  const reraise = stopFor(err(503, '{"reason":"reraiseEngine","detail":"No solver that takes re-raise sizes of their own is running right now."}', '15'));
  assert.equal(reraise.reason, 'reraiseEngine');
  assert.equal(reraise.retry, 'whenChanged');
  assert.match(reraise.advice, /Nothing was started or charged\. No solver that takes re-raise sizes.*without reraiseSizes and oopReraiseSizes/);

  const unavailable = stopFor(err(503, '{"reason":"unavailable"}', '60'));
  assert.equal(unavailable.reason, 'unavailable');
  assert.match(unavailable.advice, /60 s/);
  assert.equal(unavailable.retry, 'afterWait');

  assert.equal(stopFor(err(400, '{"reason":"board"}')), null, 'a validation error is reported verbatim, not as a stop');
  assert.equal(stopFor(err(403, '{"reason":"scope"}')), null);
  assert.equal(stopFor(err(404, '{"reason":"path","index":1}')), null);
});

// ---- credit_history ----

const charge = (over = {}) => ({
  jobId: 'j1', configHash: 'h1', kind: 'solve.preconfigured', credits: 1, fromAllowance: 1, fromPurchased: 0,
  chargedAt: '2026-11-03T12:00:00+00:00', refundedAt: null, net: 1, tokenName: 'claude-code',
  solveId: 's1', board: 'AsQc3d', street: 'flop', state: 'done', ...over,
});
const history = (over = {}) => ({
  month: '2026-11', from: '2026-11-01T00:00:00+00:00', to: '2026-12-01T00:00:00+00:00',
  totals: { used: 1, charged: 1, refunded: 0, otherCalls: 0, packsBought: 0 },
  charges: [charge()], movements: [], ...over,
});
const november = new Date('2026-11-20T00:00:00Z');

test('credit_history asks for the period given, a calendar month, or the current period', () => {
  assert.equal(creditHistoryUrl(), '/api/agent/v1/credits/history');
  assert.equal(creditHistoryUrl('2026-10-20'), '/api/agent/v1/credits/history?period=2026-10-20');
  assert.equal(creditHistoryUrl(null, '2026-10'), '/api/agent/v1/credits/history?month=2026-10');
  assert.equal(creditHistoryUrl('2026-10-20', '2026-10'), '/api/agent/v1/credits/history?period=2026-10-20', 'the period wins');
});

test('credit_history: a billing period is named by its days and pages with the host\'s previous / next', () => {
  const current = shapeCreditHistory(history({
    month: '2026-11', from: '2026-11-20T00:00:00+00:00', to: '2026-12-20T00:00:00+00:00',
    period: '2026-11-20', previous: '2026-11-19', next: null, charges: [charge({ chargedAt: '2026-11-25T12:00:00+00:00' })],
  }), november);
  assert.equal(current.period, '2026-11-20 – 2026-12-19');
  assert.equal(current.month, undefined, 'a period answer names the period, not a month');
  assert.equal(current.summary, '1 credit(s) used in 2026-11-20 – 2026-12-19: 1 charged on 1 solve(s), 0 refunded');
  assert.equal(current.next, 'earlier: credit_history(period: "2026-11-19")', 'nothing after the current period');

  const earlier = shapeCreditHistory(history({
    month: '2026-10', from: '2026-10-20T00:00:00+00:00', to: '2026-11-20T00:00:00+00:00',
    period: '2026-10-20', previous: '2026-10-19', next: '2026-11-20',
  }), november);
  assert.equal(earlier.next, 'earlier: credit_history(period: "2026-10-19"); later: credit_history(period: "2026-11-20")');
});

const col = (t, name) => t.rows.map((r) => r[t.columns.indexOf(name)]);

test('credit_history: the summary adds up and every charge says where it came from', () => {
  const shaped = shapeCreditHistory(history({
    totals: { used: 1, charged: 4, refunded: 4, otherCalls: 1, packsBought: 100 },
    charges: [
      charge(),
      charge({ jobId: 'j2', configHash: 'h2', kind: 'solve.customized', credits: 3, fromAllowance: 1, fromPurchased: 2, net: 0,
        refundedAt: '2026-11-03T12:05:00+00:00', state: 'failed', solveId: null }),
      // charged in October, refunded in November: not one of this month's charged solves
      charge({ jobId: 'j3', configHash: 'h3', chargedAt: '2026-10-31T23:00:00+00:00', refundedAt: '2026-11-01T00:10:00+00:00', net: -1, state: 'failed' }),
      charge({ jobId: 'j4', configHash: 'h4', state: 'running', solveId: null, fromAllowance: 0, fromPurchased: 1 }),
    ],
    movements: [
      { at: '2026-11-02T00:00:00+00:00', kind: 'purchase', credits: 100, pack: 'ApiCredits-100', amountCents: 1900, currency: 'usd', note: null },
      { at: '2026-11-03T12:05:00+00:00', kind: 'refund', credits: 2, pack: null, amountCents: 0, currency: '', note: 'refund: solve failed' },
    ],
  }), november);

  assert.equal(shaped.summary, '1 credit(s) used in 2026-11: 4 charged on 3 solve(s), 4 refunded, 1 on other calls; 100 bought in credit packs');
  const charges = shaped.charges;
  assert.deepEqual(col(charges, 'kind'), ['preconfigured', 'customized', 'preconfigured', 'preconfigured']);
  assert.deepEqual(col(charges, 'paidFrom'), ['allowance', '1 allowance + 2 purchased', 'allowance', 'purchased']);
  assert.deepEqual(col(charges, 'refunded'), [null, 3, 1, null], 'what went back, on the refunded rows only');
  assert.equal(col(charges, 'net')[2], -1, "last month's charge refunded this month takes its credits off this month");
  assert.deepEqual(col(charges, 'configHash'), [null, null, null, 'h4'], 'only a solve still in flight needs its configHash (check_solve)');
  assert.equal(col(charges, 'token')[0], 'claude-code');
  assert.equal(charges.columns.length, charges.rows[0].length);
  assert.deepEqual(shaped.movements.map((m) => m.amount), ['19.00 USD', undefined]);
  assert.equal(shaped.scope, undefined, 'the explanation is in the tool description, not in every answer');
});

test('credit_history from a host before billing periods: the plain month reads short, and the month hints stop at the current month', () => {
  const plain = shapeCreditHistory(history(), november);
  assert.equal(plain.summary, '1 credit(s) used in 2026-11: 1 charged on 1 solve(s), 0 refunded');
  assert.equal(plain.next, 'earlier: credit_history(month: "2026-10")', 'nothing after the current month');

  const january = shapeCreditHistory(history({ month: '2026-01', from: '2026-01-01T00:00:00+00:00', to: '2026-02-01T00:00:00+00:00', charges: [],
    totals: { used: 0, charged: 0, refunded: 0, otherCalls: 0, packsBought: 0 } }), november);
  assert.equal(january.next, 'earlier: credit_history(month: "2025-12"); later: credit_history(month: "2026-02")', 'the year wraps');
  assert.equal(january.summary, '0 credit(s) used in 2026-01: 0 charged on 0 solve(s), 0 refunded');
});

// ---- the update line (update policy 2026-11-29) ----

test('the update line: silent when current or unknown, said when a newer version is out, firmer with a last day', () => {
  const url = 'https://host.test/preferences?tab=api';
  assert.equal(updateLine(undefined), null, 'an older host sends no client');
  assert.equal(updateLine({ version: '1.1.0', latest: '1.1.0', updateAvailable: false, downloadUrl: url }), null);
  assert.equal(updateLine({ version: null, latest: '1.1.0', updateAvailable: false, downloadUrl: url }), null, 'a caller the host could not identify');

  const newer = updateLine({ version: '1.0.0', latest: '1.1.0', updateAvailable: true, downloadUrl: url });
  assert.match(newer, /^poker-cortex-mcp 1\.1\.0 is available \(this is 1\.0\.0\)\. Tell the user now/);
  assert.ok(newer.includes(url));
  assert.match(newer, /Do not download or install it unless the user asks/);
  assert.doesNotMatch(newer, /stops working/);

  const retiring = updateLine({ version: '1.0.0', latest: '2.0.0', updateAvailable: true, downloadUrl: url, retiresOn: '2027-01-15' });
  assert.match(retiring, /Version 1\.0\.0 stops working on 2027-01-15\./);
});

test('check_capacity leads with the update line when there is one', () => {
  const me = JSON.parse(readFileSync(new URL('./fixtures/contracts/AgentMeDto.json', import.meta.url), 'utf8'));
  const out = shapeCapacity(me);
  assert.equal(Object.keys(out)[0], 'update');
  assert.match(out.update, /is available/);
  assert.equal('update' in shapeCapacity({ ...me, client: undefined }), false);
});

test('a timeout on the read across solves says to ask for fewer solves and never to repeat the call', () => {
  const stop = timeoutStop(new CortexTimeoutError('/api/agent/v1/postflop/nodes/query', 30_000));
  assert.deepEqual({ stop: stop.stop, status: stop.status, reason: stop.reason, retry: stop.retry, retryAfterSeconds: stop.retryAfterSeconds },
    { stop: true, status: 0, reason: 'timeout', retry: 'never', retryAfterSeconds: null });
  assert.match(stop.advice, /within 30 s/);
  assert.match(stop.advice, /Do not repeat the same call/);
  assert.match(stop.advice, /5 to 10 solveIds/);
  assert.match(stop.advice, /`boards`/);
  assert.doesNotMatch(stop.advice, /check_capacity/, 'the host is not down: the call was too large');
});

test('a timeout on any other call keeps the advice to check the host once', () => {
  for (const url of ['/api/agent/v1/me', '/api/agent/v1/postflop/solves/custom', '/api/agent/v1/postflop/solves/abc/nodes?paths=r:0']) {
    const stop = timeoutStop(new CortexTimeoutError(url, 20_000));
    assert.equal(stop.reason, 'timeout');
    assert.equal(stop.retry, 'whenChanged');
    assert.match(stop.advice, /check_capacity once/);
    assert.match(stop.advice, /within 20 s/);
    assert.ok(stop.advice.includes(url));
  }
});
