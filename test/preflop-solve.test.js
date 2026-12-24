// The preflop solver beta's tools (PREFLOPSOL-2): the request body, the wait loop with a fake clock, and the
// beta's refusals as stops. The wire shapes are pinned in contracts.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CortexApiError } from '../dist/cortex-client.js';
import {
  PREFLOP_POLL_MS, preflopSolveBody, preflopSolveUrl, preflopSolvesUrl, preflopStopFor, shapePreflopSolve, startPreflopSolve,
  waitForPreflopSolve,
} from '../dist/preflop-solve.js';

const solve = (state, more = {}) => ({
  id: 's1', name: 'HU · 60 bb · engine beta', state, error: null, iteration: null, decisionNodes: null, engineVersion: null,
  createdAt: '2026-12-22T09:30:00+00:00', simId: null, cite: null, ...more,
});

/** A clock that only moves when the loop sleeps, and a client that answers from a list of states. */
function fakes(states) {
  let now = 0;
  const calls = [];
  const next = () => states.length > 1 ? states.shift() : states[0];
  return {
    calls,
    deps: { sleep: async (ms) => { calls.push(`sleep ${ms}`); now += ms; }, now: () => now },
    client: {
      get: async (url) => { calls.push(`GET ${url}`); return next(); },
      post: async (url, body) => { calls.push(`POST ${url} ${JSON.stringify(body)}`); return { status: 202, data: next() }; },
    },
  };
}

test('the body carries only what was named, so the host fills a sim\'s own table', () => {
  assert.deepEqual(preflopSolveBody({ simId: 'abc', stackBb: 60 }), { simId: 'abc', stackBb: 60 });
  assert.deepEqual(
    preflopSolveBody({ seats: 6, stackBb: 100, anteBb: 0, openSizesBb: [2.5], raiseMults: [3], maxRaises: 3, noFlopNoDrop: false }),
    { seats: 6, stackBb: 100, anteBb: 0, openSizesBb: [2.5], raiseMults: [3], maxRaises: 3, noFlopNoDrop: false },
    'a zero and a false are values, not gaps');
});

test('a start waits until the sim is ready and says how to read and rate it', async () => {
  const ready = solve('ready', { simId: 's1', decisionNodes: 6, engineVersion: 'cortex-preflop/0.1.0', cite: 'https://host/?s=s1' });
  const f = fakes([solve('queued'), solve('solving', { iteration: 400 }), ready]);

  const out = await startPreflopSolve(f.client, { simId: 'abc', stackBb: 60 }, 90, f.deps);

  assert.deepEqual(f.calls, [
    `POST ${preflopSolvesUrl} {"simId":"abc","stackBb":60}`,
    `sleep ${PREFLOP_POLL_MS}`, `GET ${preflopSolveUrl('s1')}`,
    `sleep ${PREFLOP_POLL_MS}`, `GET ${preflopSolveUrl('s1')}`,
  ]);
  const shaped = shapePreflopSolve(out);
  assert.equal(shaped.state, 'ready');
  assert.equal(shaped.simId, 's1');
  assert.equal(shaped.cite, 'https://host/?s=s1');
  assert.equal(shaped.waitedSeconds, 6);
  assert.match(shaped.next, /open_sim/);
  assert.match(shaped.next, /beta engine/);
  assert.equal(shaped.iteration, undefined, 'a finished solve has no iteration to report');
});

test('a wait that runs out hands back the running solve and the tool to follow it with', async () => {
  const f = fakes([solve('solving', { iteration: 900 })]);

  const out = await waitForPreflopSolve(f.client, 's1', 7, f.deps);

  // 3 s, 3 s, then the 1 s that is left: never past the budget.
  assert.deepEqual(f.calls.filter((c) => c.startsWith('sleep')), ['sleep 3000', 'sleep 3000', 'sleep 1000']);
  const shaped = shapePreflopSolve(out);
  assert.equal(shaped.state, 'solving');
  assert.equal(shaped.iteration, 900);
  assert.equal(shaped.waitedSeconds, 7);
  assert.match(shaped.next, /check_preflop_solve\(solveId\)/);
  assert.match(shaped.next, /do not call solve_preflop again/);
});

test('waitSeconds 0 starts and returns at once, and reads a state once', async () => {
  const started = fakes([solve('queued')]);
  await startPreflopSolve(started.client, { simId: 'abc' }, 0, started.deps);
  assert.equal(started.calls.length, 1);

  const read = fakes([solve('queued')]);
  await waitForPreflopSolve(read.client, 's1', 0, read.deps);
  assert.deepEqual(read.calls, [`GET ${preflopSolveUrl('s1')}`]);
});

test('a failed solve carries the host\'s sentence and no next step', async () => {
  const f = fakes([solve('failed', { error: 'The solve took longer than the beta allows.' })]);
  const shaped = shapePreflopSolve(await waitForPreflopSolve(f.client, 's1', 30, f.deps));
  assert.equal(shaped.error, 'The solve took longer than the beta allows.');
  assert.equal(shaped.next, undefined);
});

const refusal = (status, reason, message) => new CortexApiError(status, JSON.stringify({ reason, message }), preflopSolvesUrl);

test('the beta\'s refusals are stops that say whether to retry', () => {
  const outside = preflopStopFor(refusal(404, 'preflop-beta', 'This account is not a tester of the preflop solver beta.'));
  assert.equal(outside.stop, true);
  assert.equal(outside.retry, 'never');
  assert.match(outside.advice, /closed beta/);

  const busy = preflopStopFor(refusal(409, 'busy', 'One of your solves is still running.'));
  assert.equal(busy.retry, 'whenChanged');
  assert.match(busy.advice, /^One of your solves is still running\. Follow the running solve with check_preflop_solve/);

  assert.equal(preflopStopFor(refusal(429, 'daily-limit', 'You have used today\'s 10 solves.')).retry, 'afterWait');
  assert.equal(preflopStopFor(refusal(409, 'ended', 'The beta has ended: no new solves are started.')).retry, 'never');
  assert.match(preflopStopFor(refusal(400, 'too-large', 'The tree has more than 40,000 decision nodes.')).advice, /fewer seats/);
  assert.match(preflopStopFor(refusal(400, 'input', 'The stack must be between 20 and 200 bb.')).advice, /^The stack must be between 20 and 200 bb\. Change the arguments/);
  assert.equal(preflopStopFor(refusal(404, 'solve', 'No preflop solve of yours has this id.')).retry, 'never');
});

test('what is not the beta\'s own refusal is left to the shared handling', () => {
  assert.equal(preflopStopFor(refusal(429, 'rateLimited', '')), null);
  assert.equal(preflopStopFor(refusal(403, 'scope', '')), null);
  assert.equal(preflopStopFor(new Error('network')), null);
  assert.equal(preflopStopFor(refusal(404, 'sim', 'x')), null, 'a 404 sim comes from the sim reads, not from a start');
});
