// The wire contract, node side (hardening plan WP-5). The C# test AgentApiContractFixtureTests writes one fixture per
// response record the server sends (test/fixtures/contracts/<Record>.json, from fully populated samples). Here every
// fixture goes through the code that consumes it, and the result must
//   1. have no holes: no undefined, no NaN, no "undefined" / "NaN" / "[object Object]" inside a string — the marks a
//      field the server renamed or dropped leaves behind (a cast never fails, r4(undefined) is NaN), and
//   2. equal its committed snapshot in test/fixtures/shaped/<case>.json, so a change in what the agent reads is seen.
// And every contract fixture must be consumed by some case, so a new server record needs a case here.
//
// Accept an intended change: UPDATE_SNAPSHOTS=1 npm test rewrites the snapshots (and fails once to say so).
// A server-side change starts in C#: CORTEX_UPDATE_CONTRACTS=1 dotnet test --filter AgentApiContractFixtureTests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { shapeCapacity, shapeCreditHistory, stopFor } from '../dist/capacity.js';
import { CortexApiError } from '../dist/cortex-client.js';
import { shapeSims, shapePreflopNodeItem, shapePreflopNodes, shapeRange } from '../dist/shaping.js';
import {
  lineFromNodes, shapeNodes, shapeNodesGroup, shapeNodesQuery, shapeSolveContext, shapeSpots, shapeSpotsAcross, shapeSpot, shapeLocks, shapeArrival, shapeReport,
  shapePostflopRange, solveBoard, pollJob, shapeSolveOutcome, shapeSolveHistory, quoteBoard, shapeQuote,
} from '../dist/postflop.js';
import { shapeSavedRanges, shapeSavedRange, shapePresets, shapePreset, shapeSavedSolves, shapeSavedSolve } from '../dist/saved.js';
import { shapeSkill, shapeSkills } from '../dist/skills.js';
import { shapeWelcome } from '../dist/welcome.js';
import { shapePreflopSolve, shapePreflopSolves, waitForPreflopSolve } from '../dist/preflop-solve.js';

const here = dirname(fileURLToPath(import.meta.url));
const contractsDir = join(here, 'fixtures', 'contracts');
const shapedDir = join(here, 'fixtures', 'shaped');
const updating = process.env.UPDATE_SNAPSHOTS === '1';

// The server fixtures this file consumes. Listed, not collected at run time, so the "every fixture is consumed"
// check below stays correct when an earlier case fails half-way.
const CONSUMED = [
  'AgentMeDto',
  'AgentSimDto', 'AgentSimDetailDto', 'AgentNodeDto', 'AgentPreflopNodesDto', 'AgentCombosDto', 'AgentRangeDto',
  'AgentPostflopSpotSummaryDto', 'AgentPostflopSpotsPageDto', 'AgentPostflopSpotDto',
  'AgentPostflopSolveDto', 'AgentPostflopNodeDto', 'AgentNodesDto', 'AgentNodesQueryDto', 'AgentNodesGroupDto', 'AgentPostflopCombosDto', 'AgentPostflopRangeDto', 'AgentPostflopLocksDto',
  'AgentArrivalDto', 'AgentFlopReportDto', 'AgentFlopReportEligibilityDto',
  'AgentPostflopSolvedDto', 'AgentPostflopQuoteDto', 'AgentPostflopScheduledDto', 'AgentPostflopJobDto',
  'AgentSavedRangeDto', 'AgentSizePresetDto', 'AgentSavedSolveDto', 'AgentSolveHistoryDto', 'AgentCreditHistoryDto',
  'AgentCreditsRefusalDto', 'AgentRateLimitedDto', 'AgentInFlightRefusalDto',
  'AgentAccessRefusalDto', 'AgentScopeRefusalDto', 'AgentPinCapRefusalDto', 'AgentLibraryCapRefusalDto',
  'AgentEvictedSolveDto',
  'AgentSkillsDto', 'AgentSkillDto', 'AgentWelcomeDto',
];
const fixture = (name) => {
  assert.ok(CONSUMED.includes(name), `${name} is read here but missing from CONSUMED`);
  return JSON.parse(readFileSync(join(contractsDir, `${name}.json`), 'utf8'));
};

// The preflop solver beta's records (PREFLOPSOL-2) are not in the released contract yet: their samples live on the
// branch preflop-beta, so the server-side fixture test would reject them in contracts/. Move the two files back
// into contracts/ (and into CONSUMED) when that branch is merged and the tools are switched on.
const betaFixture = (name) => JSON.parse(readFileSync(join(here, 'fixtures', 'preflop-beta', `${name}.json`), 'utf8'));

/** Every place in a shaped result where a missing server field would show. */
function holesOf(value, path = '$', out = []) {
  if (value === undefined) out.push(`${path}: undefined`);
  else if (typeof value === 'number' && !Number.isFinite(value)) out.push(`${path}: ${value}`);
  else if (typeof value === 'string' && /undefined|NaN|\[object Object\]/.test(value)) out.push(`${path}: "${value}"`);
  else if (Array.isArray(value)) value.forEach((v, i) => holesOf(v, `${path}[${i}]`, out));
  else if (value !== null && typeof value === 'object') for (const [k, v] of Object.entries(value)) holesOf(v, `${path}.${k}`, out);
  return out;
}

// What each answer may cost, in characters of the compact JSON the tool sends (about 10% above its size when the
// answers were slimmed in 0.9.0). A field or a sentence that creeps back into an answer shows up here.
const CEILINGS = {
  'arrival_ranges': 350,
  'check_solve': 330,
  'group_combos': 1050, // 1.1.0: two rows with every optional column, both totals, a skipped and a failed flop
  'copy_range': 160,
  'copy_range.postflop': 300,
  'credit_history': 870,
  'list_postflop_spots': 290,
  'list_postflop_spots.across': 340,
  'list_sims': 440, // 0.10.0: rakePct, rakeCapBb, solver, solvedAt (beta request R3a, R7)
  'my_solves': 610, // 0.10.0: two rows in the sample (a pinned and a kept solve) and the keptUntil column
  'open_postflop_spot': 660,
  'read_flop_report': 420,
  'read_locks': 310,
  'read_postflop_nodes.context': 2100, // +50 with ipRaiseGeo and oopRaiseGeo in the sample config (USERFEATRE-28), +50 with the re-raise lists (USERFEATRE-21)
  'read_postflop_nodes': 960,
  'read_preflop_nodes': 620,
  'saved_ranges.list': 170,
  'saved_ranges.save': 140,
  'saved_solves.list': 430,
  'saved_solves.save': 280,
  'size_presets.list': 190,
  'size_presets.save': 160,
  'solve_board.done': 310,
  'solve_board.quote': 180,
  'solve_board.polled': 330,
};

function expectShaped(caseName, result) {
  const ceiling = CEILINGS[caseName];
  if (ceiling !== undefined) {
    const size = JSON.stringify(result).length;
    assert.ok(size <= ceiling, `${caseName}: the answer is ${size} characters; its ceiling is ${ceiling}`);
  }
  assert.deepEqual(holesOf(result), [], `${caseName}: a field the shaping reads is missing from the server's shape`);
  const path = join(shapedDir, `${caseName}.json`);
  const text = JSON.stringify(result, null, 2) + '\n';
  if (updating) {
    if (!existsSync(shapedDir)) mkdirSync(shapedDir, { recursive: true });
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
      writeFileSync(path, text);
      assert.fail(`${caseName}.json rewritten (UPDATE_SNAPSHOTS=1); run npm test again without it`);
    }
    return;
  }
  assert.ok(existsSync(path), `no snapshot for ${caseName}; create it with UPDATE_SNAPSHOTS=1 npm test`);
  assert.deepEqual(JSON.parse(text), JSON.parse(readFileSync(path, 'utf8')), `${caseName}: the shaped output changed (intended? UPDATE_SNAPSHOTS=1 npm test)`);
}

/** The fields a raw passthrough hands the agent must all be there (the server's answer is returned unshaped). */
function expectKeys(name, data, keys) {
  assert.deepEqual(keys.filter((k) => !(k in data)), [], `${name}: missing fields the agent is told about`);
  assert.deepEqual(holesOf(data), [], name);
}

const SIM = 'sim-from-the-tool-argument';

// The line every postflop tool cites with: the one the server sends with a node read.
function lineOf() {
  const page = fixture('AgentNodesDto');
  return { line: lineFromNodes(page.solveId, page), detail: fixture('AgentPostflopSolveDto') };
}

// ---- capacity ----

test('contract: /me through check_capacity', () => {
  expectShaped('check_capacity', shapeCapacity(fixture('AgentMeDto')));
});

// ---- preflop ----

test('contract: the preflop reads', () => {
  expectShaped('list_sims', shapeSims([fixture('AgentSimDto')]));
  const detail = fixture('AgentSimDetailDto');
  const page = fixture('AgentPreflopNodesDto');
  assert.deepEqual(holesOf(page), []);
  expectShaped('open_sim', { sim: detail.sim, root: shapePreflopNodeItem(page.nodes[0]) });
  expectShaped('read_preflop_nodes', shapePreflopNodes(page));
  const shaped = shapePreflopNodes(page).nodes[0];
  assert.equal(shaped.actions.length, shaped.classes[0].freq.length);
  assert.equal(shaped.table.columns.length, shaped.table.rows[0].length);
  // The single-node and per-class combos routes are no longer read by a tool (read_preflop_nodes covers both);
  // their records stay on the API for direct callers and the fixtures are pinned to the path grammar they share.
  assert.ok(Array.isArray(fixture('AgentNodeDto').path) && Array.isArray(detail.root.path));
  assert.ok(Array.isArray(fixture('AgentCombosDto').path));
  expectShaped('copy_range', shapeRange(SIM, fixture('AgentRangeDto')));
});

// ---- postflop reads ----

test('contract: the postflop catalog', () => {
  expectShaped('list_postflop_spots', shapeSpots(SIM, [fixture('AgentPostflopSpotSummaryDto')]));
  expectShaped('open_postflop_spot', shapeSpot(fixture('AgentPostflopSpotDto')));
  expectShaped('list_postflop_spots.across', shapeSpotsAcross(fixture('AgentPostflopSpotsPageDto')));
});

test('contract: the postflop solve reads, each with its line', async () => {
  const { line, detail } = lineOf();
  assert.deepEqual(line.streets, fixture('AgentNodesDto').line.streetSolveIds);
  const page = fixture('AgentNodesDto');
  expectShaped('read_postflop_nodes.context', { ...shapeSolveContext(detail, page.cite), ...shapeNodes(page) });
  // The single-node and per-class combos routes are no longer read by a tool (read_postflop_nodes covers both);
  // the records stay on the API for direct callers, and the fixtures are pinned to the walk grammar they share.
  const single = fixture('AgentPostflopNodeDto');
  assert.ok(typeof single.nativePath === 'string' && Array.isArray(single.path));
  assert.equal(typeof fixture('AgentPostflopCombosDto').nativePath, 'string');
  expectShaped('copy_range.postflop', shapePostflopRange(detail.id, fixture('AgentPostflopRangeDto'), line));
  expectShaped('read_locks', shapeLocks(detail.id, fixture('AgentPostflopLocksDto'), line));
  expectShaped('arrival_ranges', shapeArrival(fixture('AgentArrivalDto'), line));
  expectShaped('read_flop_report', shapeReport(fixture('AgentFlopReportDto')));
  expectKeys('read_flop_report.eligibility', fixture('AgentFlopReportEligibilityDto'),
    ['eligible', 'reason', 'preflopSolveId', 'preflopNodeId', 'board', 'currentFlop', 'distinctClasses', 'requiredClasses']);
});

// ---- solves ----

test('contract: a solve answered at once, and one scheduled then polled', async () => {
  const { line } = lineOf();
  const clock = { t: 0 };
  const deps = { now: () => clock.t, sleep: async (ms) => { clock.t += ms; } };
  const request = { preflopSolveId: SIM, preflopPath: [0, 0, 0, 1], board: 'AsQc3d' };

  const solved = fixture('AgentPostflopSolvedDto');
  const at200 = await solveBoard({ post: async () => ({ status: 200, data: solved }), get: async () => assert.fail('no poll') }, request, 90, deps);
  expectShaped('solve_board.done', shapeSolveOutcome(at200, line));

  const scheduled = fixture('AgentPostflopScheduledDto');
  const job = fixture('AgentPostflopJobDto');
  const at202 = await solveBoard({ post: async () => ({ status: 202, data: scheduled }), get: async () => job }, request, 90, deps);
  assert.equal(at202.configHash, scheduled.configHash);
  expectShaped('solve_board.polled', shapeSolveOutcome(at202, line));

  const checked = await pollJob({ get: async () => job }, scheduled.configHash, 90, deps);
  expectShaped('check_solve', shapeSolveOutcome(checked, line));
});

test('contract: a cost quote posts to ?quote=true and starts nothing', async () => {
  const quote = fixture('AgentPostflopQuoteDto');
  let url = null;
  const got = await quoteBoard({ post: async (u) => { url = u; return { status: 200, data: quote }; } },
    { preflopSolveId: SIM, preflopPath: [0, 0, 0, 1], board: 'AsQc3d' });
  assert.equal(url, '/api/agent/v1/postflop/solves?quote=true');
  expectShaped('solve_board.quote', shapeQuote(got));
});

// ---- your solves ----

test('contract: the solve history page', () => {
  expectShaped('my_solves', shapeSolveHistory(fixture('AgentSolveHistoryDto')));
});

test('contract: the credit history through credit_history', () => {
  // A fixed "now" in the fixture's month, so the snapshot does not grow a "later" hint as the calendar moves.
  expectShaped('credit_history', shapeCreditHistory(fixture('AgentCreditHistoryDto'), new Date('2026-11-15T00:00:00Z')));
});

// ---- saved items ----

test('contract: the libraries', () => {
  const range = fixture('AgentSavedRangeDto');
  expectShaped('saved_ranges.list', shapeSavedRanges([range]));
  expectShaped('saved_ranges.save', shapeSavedRange(range));
  const preset = fixture('AgentSizePresetDto');
  expectShaped('size_presets.list', shapePresets([preset]));
  expectShaped('size_presets.save', shapePreset(preset));
  const pin = fixture('AgentSavedSolveDto');
  expectShaped('saved_solves.list', shapeSavedSolves([pin]));
  expectShaped('saved_solves.save', shapeSavedSolve(pin));
});

test('contract: the preflop solver beta through check_preflop_solve and solve_preflop', async () => {
  const page = betaFixture('AgentPreflopSolvesDto');
  expectShaped('check_preflop_solve.list', shapePreflopSolves(page));
  // A solve still running, read once (waitSeconds 0): the agent is told how to follow it.
  const running = betaFixture('AgentPreflopSolveDto');
  const once = await waitForPreflopSolve({ get: async () => running }, running.id, 0, { sleep: async () => {}, now: () => 0 });
  expectShaped('check_preflop_solve.running', shapePreflopSolve(once));
  // The list's ready and failed rows are the same record: the sim id and the link, or the error.
  const ready = page.solves.find((s) => s.state === 'ready');
  const failed = page.solves.find((s) => s.state === 'failed');
  expectShaped('solve_preflop.ready', shapePreflopSolve({ solve: ready, waitedMs: 31_400 }));
  expectShaped('check_preflop_solve.failed', shapePreflopSolve({ solve: failed, waitedMs: 0 }));
});

// ---- refusals ----

test('contract: the refusals the stop matrix reads become stops with every number in the advice', () => {
  const stop = (status, name) => stopFor(new CortexApiError(status, JSON.stringify(fixture(name)), '/api/agent/v1/postflop/solves'));
  expectShaped('stop.credits', stop(402, 'AgentCreditsRefusalDto'));
  expectShaped('stop.rateLimited', stop(429, 'AgentRateLimitedDto'));
  expectShaped('stop.inFlight', stop(429, 'AgentInFlightRefusalDto'));
  expectShaped('stop.evicted', stop(404, 'AgentEvictedSolveDto'));
});

test('contract: the 403 bodies carry the reason the error surfaces', () => {
  for (const name of ['AgentAccessRefusalDto', 'AgentScopeRefusalDto', 'AgentPinCapRefusalDto', 'AgentLibraryCapRefusalDto']) {
    const body = fixture(name);
    const err = new CortexApiError(403, JSON.stringify(body), '/api/agent/v1/x');
    assert.equal(err.reason, body.reason, name);
    assert.equal(stopFor(err), null, `${name} is reported verbatim, not a stop`);
  }
});

test('contract: the bulk node read through read_postflop_nodes, with both row shapes', () => {
  const page = fixture('AgentNodesDto');
  assert.deepEqual(holesOf(page), []);
  const out = shapeNodes(page);
  expectShaped('read_postflop_nodes', out);
  assert.equal(out.cite, page.nodes[0].cite, 'the one node read carries its own link');
  const node = out.nodes[0];
  assert.equal(typeof node.evBb, 'number');
  assert.equal(node.actions.length, node.classes[0].freq.length);
  assert.equal(node.table.columns.length, node.table.rows[0].length);
  assert.equal(node.actions[0].freq, page.nodes[0].actions[0].frequency);
});

test('contract: the cross-solve query through read_across_solves', () => {
  const answer = fixture('AgentNodesQueryDto');
  assert.equal(answer.asked, 3);
  const [read, refused] = answer.solves;
  assert.deepEqual(holesOf(read), []);
  assert.deepEqual(Object.keys(refused).sort(), ['solveId', 'status']);
  const out = shapeNodesQuery(answer);
  assert.equal(out.next, answer.next);
  assert.equal(out.solves[0].status, 'ok');
  assert.ok(out.solves[0].nodes.length > 0 && out.solves[0].missingPaths.length > 0 && typeof out.solves[0].cite === 'string');
  assert.deepEqual(out.solves[1], { solve: refused.solveId, status: 'notFound' });
});

test('contract: the grouped read through group_combos', () => {
  const answer = fixture('AgentNodesGroupDto');
  assert.deepEqual(holesOf(answer), []);
  const out = shapeNodesGroup(answer);
  expectShaped('group_combos', out);
  assert.deepEqual(out.columns, answer.columns, 'the table is the server\'s');
  assert.equal(out.rows.length, answer.rows.length);
  assert.equal(out.total.freq.raise, answer.total.freq[2], 'totals are named by action');
  assert.equal(out.matched.of.call, answer.matched.ofAction[1]);
  assert.equal(out.total.oppFold, answer.total.oppFold);
  assert.equal(out.player, answer.playerLabel);
  assert.deepEqual(out.skipped, [{ solve: answer.skipped[0].solveId, board: answer.skipped[0].board, reason: 'missingPath' }]);
  assert.deepEqual(out.retry, [answer.failed[0].solveId], 'a busy solve is asked again by the same call');

  // Out of time: how far it got and that the same call goes on; no rows, no totals.
  const partial = shapeNodesGroup({ ...answer, status: 'partial', done: 2, rows: [], columns: [], actions: [], matched: undefined, total: undefined });
  assert.deepEqual(Object.keys(partial).sort(), ['again', 'asked', 'done', 'failed', 'skipped', 'status']);
  assert.match(partial.again, /same arguments/);
});

test('contract: the skills list and one skill through skills', () => {
  const list = fixture('AgentSkillsDto');
  assert.deepEqual(holesOf(list), []);
  const out = shapeSkills(list);
  assert.equal(out.count, list.skills.length);
  assert.deepEqual(out.skills[0], { name: list.skills[0].name, title: list.skills[0].title, summary: list.skills[0].summary });

  const skill = fixture('AgentSkillDto');
  assert.deepEqual(holesOf(skill), []);
  const one = shapeSkill(skill);
  assert.equal(one.follow, skill.body);
  assert.equal(one.revision, skill.revision);
  assert.equal(one.changed, skill.changedAtUtc.slice(0, 10));
});

test('contract: the session welcome through welcome', () => {
  const dto = fixture('AgentWelcomeDto');
  assert.deepEqual(holesOf(dto), []);
  const out = shapeWelcome(dto);
  assert.equal(out.greet, dto.greet);
  assert.equal(out.daysAway, dto.daysAway);
  assert.equal(out.do, dto.say);
  assert.deepEqual(out.try[0], { name: dto.skills[0].name, title: dto.skills[0].title, summary: dto.skills[0].summary });
});

test('contract: every server fixture is consumed by a case above, and every listed one exists', () => {
  const onDisk = readdirSync(contractsDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  assert.deepEqual(onDisk.filter((n) => !CONSUMED.includes(n)).sort(), [], 'a new server record needs a case in contracts.test.js');
  assert.deepEqual(CONSUMED.filter((n) => !onDisk.includes(n)), [], 'a listed fixture the server no longer writes');
});
