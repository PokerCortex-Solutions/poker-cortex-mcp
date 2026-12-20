import test from 'node:test';
import assert from 'node:assert/strict';
import {
  spotsUrl, spotUrl, solveUrl, jobUrl, postflopNodeUrl, postflopRangeUrl,
  customSolveUrl, lockedSolveUrl, locksUrl, arrivalUrl, reportUrl, reportEligibilityUrl,
  postflopCite, preflopEntryCite, lineFromNodes, nodesUrl, nodesQueryBody, nodesQueryUrl, shapeNodeItem, shapeNodes, shapeNodesQuery, shapeSolveContext, shapeSpots, shapeSpot, shapeSpotsAcross, simsUrl, spotsAcrossUrl, continuationsUnder, MAX_CONTINUATIONS,
  describePostflopAction, solveBoard, solveCustom, solveLocked, pollJob, solveHistoryUrl, shapeSolveHistory, shapeSolveOutcome, shapeLocks, shapeArrival, shapeReport,
  MAX_WAIT_SECONDS, LocksNotSupportedError, quoteCustom, quoteLocked, shapeQuote,
} from '../dist/postflop.js';
import { CortexClient, CortexApiError } from '../dist/cortex-client.js';

const SIM = 'sim-1';
const FLOP = 'flop-1';
const TURN = 'turn-1';
const RIVER = 'river-1';

test('tool URLs map onto the postflop endpoints', () => {
  assert.equal(spotsUrl(SIM), '/api/agent/v1/sims/sim-1/postflop-spots');
  assert.equal(spotUrl(SIM, 'n1'), '/api/agent/v1/sims/sim-1/postflop-spots/n1');
  assert.equal(solveUrl(FLOP), '/api/agent/v1/postflop/solves/flop-1');
  assert.equal(jobUrl('ab c'), '/api/agent/v1/postflop/jobs/ab%20c');
  assert.equal(postflopNodeUrl(FLOP, []), '/api/agent/v1/postflop/solves/flop-1/node');
  assert.equal(postflopNodeUrl(FLOP, [0, 1]), '/api/agent/v1/postflop/solves/flop-1/node?p=0,1');
  assert.equal(postflopRangeUrl(FLOP, [0], 1, false), '/api/agent/v1/postflop/solves/flop-1/node/range?p=0&action=1');
  assert.equal(postflopRangeUrl(FLOP, [], 2, true), '/api/agent/v1/postflop/solves/flop-1/node/range?action=2&weighted=reach');
});

test('the cite builder follows the viewer hydration link rules', () => {
  const flopLine = { simId: SIM, preflopPath: [1, 0, 0, 0, 0], terminalActionIndex: 1, streets: [FLOP] };
  assert.equal(postflopCite(flopLine), '/?s=sim-1&p=1,0,0,0,0&t=1&fl=flop-1');
  assert.equal(postflopCite(flopLine, 'r:0:c:b225'), '/?s=sim-1&p=1,0,0,0,0&t=1&fl=flop-1&fp=r:0:c:b225', 'fp lands on a flop node');
  assert.equal(postflopCite(flopLine, 'r:0'), '/?s=sim-1&p=1,0,0,0,0&t=1&fl=flop-1', 'the root needs no fp');
  assert.equal(postflopCite(flopLine, 'r:0:c', 'A5s'), '/?s=sim-1&p=1,0,0,0,0&t=1&fl=flop-1&fp=r:0:c&c=A5s', 'c pins the combos panel');
  assert.equal(postflopCite(flopLine, 'not a path'), '/?s=sim-1&p=1,0,0,0,0&t=1&fl=flop-1', 'a malformed node path is dropped, never emitted');

  const turnLine = { ...flopLine, streets: [FLOP, TURN] };
  assert.equal(postflopCite(turnLine, 'r:0:c'), '/?s=sim-1&p=1,0,0,0,0&t=1&fl=flop-1&tu=turn-1', 'fp is honoured on a flop-only line only');
  assert.equal(postflopCite({ ...flopLine, streets: [FLOP, TURN, RIVER] }), '/?s=sim-1&p=1,0,0,0,0&t=1&fl=flop-1&tu=turn-1&rv=river-1');

  assert.equal(postflopCite({ ...flopLine, preflopPath: [] }), '/?s=sim-1&t=1&fl=flop-1', 'an empty preflop path (root spot) omits p');
  assert.equal(postflopCite({ ...flopLine, terminalActionIndex: null }), null, 'without t the viewer never arms postflop, so no link');
  assert.equal(postflopCite({ ...flopLine, streets: [] }), null);
  assert.equal(preflopEntryCite(SIM, [1, 0], 1), '/?s=sim-1&p=1,0&t=1');
  assert.equal(preflopEntryCite(SIM, [1, 0], null), null);
});

const detail = (id, parent, street) => ({
  id, board: street === 'flop' ? 'AsQc3d' : street === 'turn' ? 'AsQc3d8h' : 'AsQc3d8h2c', street,
  potChips: 550, potBb: 5.5, stacksChips: [9750, 9750], stacksBb: [97.5, 97.5], bigBlindChips: 100,
  oopLabel: 'BB', ipLabel: 'BTN', pool: 'preconfigured',
  lineage: { parentSolveId: parent, parentPath: parent ? 'r:0:c:c' : null },
  preflop: { simId: SIM, preflopNodeId: 'n1', path: [1, 0, 0, 0, 0], terminalActionIndex: 1 },
  root: {
    nativePath: 'r:0', path: [], board: 'AsQc3d', street, actingSeat: 'OOP', seatLabel: 'BB', bigBlindChips: 100,
    actions: [
      { index: 0, label: 'Check', type: 'Check', amountChips: 0, amountBb: 0, potPct: null, isTerminal: false, child: 'r:0:c', frequency: 0.98739 },
      { index: 1, label: 'Bet 1.98', type: 'Bet', amountChips: 198, amountBb: 1.98, potPct: 33, isTerminal: false, child: 'r:0:b198', frequency: 0.01261 },
    ],
    classes: [
      { hand: 'AA', weight: 0.2086, frequencies: [0.9685, 0.0315], evBb: [21.376, 20.812], bestEvBb: 21.45965, equity: 0.9645, reach: 0.41713, blockedCombos: 3 },
      { hand: 'KK', weight: 0.2784, frequencies: [1, 0], evBb: [1.328, 0.906], bestEvBb: 1.3283, equity: null, reach: 0.27838, blockedCombos: 0 },
    ],
    terminal: null, hasEquity: true,
  },
});

// ---- the bulk node reads ----

const CITE = 'https://poker-cortex.com/?s=sim-1&p=1&t=1&fl=flop-1';
const item = (nativePath, extra = {}) => ({
  nativePath, path: [], actingSeat: 'OOP', seatLabel: 'BB',
  actions: [
    { index: 0, label: 'Check', frequency: 0.9874, child: `${nativePath}:c`, isTerminal: false },
    { index: 1, label: 'Bet 1.98', potPct: 33, frequency: 0.0126, child: `${nativePath}:b198`, isTerminal: true },
  ],
  evBb: 2.31, equity: 0.47, cite: `${CITE}&fp=${nativePath}`, ...extra,
});
const page = (extra = {}) => ({
  solveId: FLOP, board: 'AsQc3d', street: 'flop', bigBlindChips: 100, oopLabel: 'BB', ipLabel: 'BTN',
  line: { simId: SIM, preflopPath: [1], terminalActionIndex: 1, streetSolveIds: [FLOP] }, cite: CITE,
  view: 'summary', fields: [], format: 'json', matched: 1, nodes: [item('r:0')], next: null, ...extra,
});

test('the line comes from the server with a node read, in the shape the cite builder takes', () => {
  assert.deepEqual(lineFromNodes(TURN, { line: { simId: SIM, preflopPath: [1, 0], terminalActionIndex: 1, streetSolveIds: [FLOP, TURN] } }),
    { simId: SIM, preflopPath: [1, 0], terminalActionIndex: 1, streets: [FLOP, TURN] });
  const manual = lineFromNodes(FLOP, { line: null });
  assert.deepEqual(manual.streets, [FLOP]);
  assert.equal(postflopCite(manual), null, 'a manual solve with no preflop origin has no viewer link');
});

test('nodesUrl sends only what was given, and an empty index path is still sent', () => {
  assert.equal(nodesUrl(FLOP), '/api/agent/v1/postflop/solves/flop-1/nodes');
  assert.equal(nodesUrl(FLOP, { p: [] }), '/api/agent/v1/postflop/solves/flop-1/nodes?p=', 'p= is the root, not the whole street');
  assert.equal(nodesUrl(FLOP, { p: [0, 1], view: 'classes', fields: ['freq', 'bestEv'], hands: ['AA', 'A5s'], format: 'table' }),
    '/api/agent/v1/postflop/solves/flop-1/nodes?p=0,1&view=classes&fields=freq,bestEv&hands=AA,A5s&format=table');
  assert.equal(nodesUrl(FLOP, { paths: ['r:0', 'r:0:c'], under: undefined, depth: 0, player: 'oop', limit: 50, after: 'r:0:c' }),
    '/api/agent/v1/postflop/solves/flop-1/nodes?paths=r:0,r:0:c&depth=0&player=oop&after=r:0:c&limit=50');
  assert.equal(nodesQueryUrl, '/api/agent/v1/postflop/nodes/query');
  assert.deepEqual(nodesQueryBody([FLOP, TURN], undefined, { view: 'summary', format: 'table' }), { solveIds: [FLOP, TURN], view: 'summary', format: 'table' });
  // Row selection travels to the server; a formation takes the place of the solve ids.
  assert.equal(nodesUrl(FLOP, { paths: ['r:0'], view: 'classes', sort: 'freq:1', top: 10, mixed: true }),
    '/api/agent/v1/postflop/solves/flop-1/nodes?paths=r:0&view=classes&sort=freq:1&top=10&mixed=true');
  assert.equal(nodesUrl(FLOP, { mixed: false }), '/api/agent/v1/postflop/solves/flop-1/nodes', 'mixed off is not sent');
  assert.deepEqual(nodesQueryBody({ simId: SIM, preflopNodeId: 'n1' }, undefined, { view: 'classes', sort: 'reach', top: 5 }),
    { simId: SIM, preflopNodeId: 'n1', view: 'classes', sort: 'reach', top: 5 });
  assert.deepEqual(nodesQueryBody({ simId: SIM, preflopNodeId: 'n1', boards: ['AsQc3d'] }, ['r:0'], {}, FLOP),
    { simId: SIM, preflopNodeId: 'n1', boards: ['AsQc3d'], paths: ['r:0'], after: FLOP });
  // The catalog: the sims list and the cross-sim spots listing share the sim filters.
  assert.equal(simsUrl(), '/api/agent/v1/sims');
  assert.equal(simsUrl({ players: 6, stackBb: 100, site: 'GG Poker', type: 'Cash', q: 'ci3' }), '/api/agent/v1/sims?players=6&stackBb=100&site=GG%20Poker&type=Cash&q=ci3');
  assert.equal(spotsAcrossUrl(), '/api/agent/v1/postflop-spots');
  assert.equal(spotsAcrossUrl({ players: 6, potType: '3bet', line: 'BTN', limit: 20, after: 'abc' }), '/api/agent/v1/postflop-spots?players=6&potType=3bet&line=BTN&limit=20&after=abc');
  assert.deepEqual(nodesQueryBody([FLOP], ['r:0:c'], { view: 'classes', fields: ['freq'], hands: ['AA'] }, FLOP),
    { solveIds: [FLOP], paths: ['r:0:c'], view: 'classes', fields: ['freq'], hands: ['AA'], after: FLOP });
});

test('a node is shaped compactly: seat label first, actions by position, rows untouched', () => {
  const table = { columns: ['hand', 'freq:Check', 'freq:Bet 1.98'], rows: [['AA', 0.97, 0.03]] };
  const out = shapeNodeItem(item('r:0', { table }));
  assert.equal(out.actingSeat, 'BB');
  assert.equal(out.position, 'OOP');
  assert.deepEqual(out.actions, [
    { label: 'Check', freq: 0.9874, child: 'r:0:c' },
    { label: 'Bet 1.98', potPct: 33, freq: 0.0126, child: 'r:0:b198', ends: true },
  ]);
  assert.equal(out.evBb, 2.31);
  assert.equal(out.table, table, 'the server already sent the rows in the asked shape');
  assert.equal(out.cite, undefined, 'a listed node carries no link of its own');
  assert.equal(shapeNodeItem(item('r:0'), true).cite, `${CITE}&fp=r:0`);

  const leaf = shapeNodeItem({ nativePath: 'r:0:c:c', actingSeat: 'OOP', actions: [], terminal: { kind: 'street-end', dealsStreet: 'turn' } });
  assert.deepEqual(Object.keys(leaf), ['nativePath', 'actingSeat', 'actions', 'terminal'], 'absent fields stay absent');
});

test('read_postflop_nodes reports the page and how to get the next one', () => {
  const one = shapeNodes(page());
  assert.equal(one.cite, `${CITE}&fp=r:0`, 'one node: its own link');
  assert.deepEqual(one.seats, { oop: 'BB', ip: 'BTN' });
  assert.equal(one.view, undefined, 'what was asked is not echoed');
  assert.equal('next' in one, false, 'no next on the last page');

  const paged = shapeNodes(page({ view: 'classes', fields: ['freq', 'bestEv'], format: 'table', matched: 40, nodes: [item('r:0'), item('r:0:c')], next: 'r:0:c' }));
  assert.equal(paged.cite, CITE, 'several nodes: the solve link once');
  assert.equal(paged.nodes[0].cite, undefined);
  assert.deepEqual([paged.matched, paged.nodes.length], [40, 2]);
  assert.equal(paged.next, 'r:0:c');
});

test('the solve context travels beside the nodes and carries the config', () => {
  const d = detail(FLOP, null, 'flop');
  const context = shapeSolveContext({ ...d, config: { betSizes: [0.33], raiseSizes: [1] }, hasLocks: true }, CITE);
  assert.deepEqual(context.config, { betSizes: [0.33], raiseSizes: [1] });
  assert.equal(context.hasLocks, true);
  assert.equal(context.root, undefined, 'the nodes travel beside it, in the asked shape');
  assert.equal(shapeSolveContext(d, null).config, null);
});

test('read_across_solves keeps an unread solve to its status and names what to ask again', () => {
  const out = shapeNodesQuery({
    view: 'summary', fields: [], format: 'json', asked: 4, next: 'busy-1',
    solves: [
      { solveId: FLOP, status: 'ok', board: 'AsQc3d', street: 'flop', bigBlindChips: 100, oopLabel: 'BB', ipLabel: 'BTN', cite: CITE, nodes: [item('r:0')], missingPaths: ['r:0:b999'] },
      { solveId: 'gone-1', status: 'notFound' },
      { solveId: 'busy-1', status: 'busy' },
    ],
  });
  assert.deepEqual([out.asked, out.solves.length], [4, 3]);
  assert.equal(out.solves[0].nodes[0].nativePath, 'r:0');
  assert.deepEqual(out.solves[0].missingPaths, ['r:0:b999']);
  assert.equal(out.solves[0].cite, CITE, 'one solve read: its own link and seats');
  assert.deepEqual(out.solves[0].seats, { oop: 'BB', ip: 'BTN' });
  assert.deepEqual(out.solves[1], { solve: 'gone-1', status: 'notFound' });
  assert.deepEqual(out.retry, ['busy-1'], 'busy and unavailable are asked again, notFound is not');
  assert.equal(out.next, 'busy-1');
});

test('read_across_solves sends the seats and the link once when every solve shares them', () => {
  const solve = (id, board) => ({ solveId: id, status: 'ok', board, street: 'flop', bigBlindChips: 100, oopLabel: 'BB', ipLabel: 'BTN', cite: `https://h/?s=sim-1&p=1&t=1&fl=${id}`, nodes: [item('r:0')] });
  const out = shapeNodesQuery({ view: 'summary', fields: [], format: 'json', asked: 2, next: null, solves: [solve('flop-a', 'AsQc3d'), solve('flop-b', 'Kd7s2c')] });
  assert.deepEqual(out.seats, { oop: 'BB', ip: 'BTN' });
  assert.equal(out.citePattern, 'https://h/?s=sim-1&p=1&t=1&fl={solve}');
  assert.deepEqual(Object.keys(out.solves[0]), ['solve', 'status', 'board', 'street', 'nodes']);
  assert.equal('next' in out || 'retry' in out, false);

  const mixed = shapeNodesQuery({ view: 'summary', fields: [], format: 'json', asked: 2, next: null, solves: [solve('flop-a', 'AsQc3d'), { ...solve('turn-b', 'AsQc3d8h'), ipLabel: 'CO', cite: 'https://h/?s=sim-1&p=1&t=1&fl=flop-a&tu=turn-b' }] });
  assert.equal(mixed.citePattern, undefined);
  assert.equal(mixed.solves[1].cite, 'https://h/?s=sim-1&p=1&t=1&fl=flop-a&tu=turn-b');
  assert.deepEqual(mixed.solves[1].seats, { oop: 'BB', ip: 'CO' });
});

const col = (t, name) => t.rows.map((r) => r[t.columns.indexOf(name)]);

test('shapeSpots lists the formations as a table; shapeSpot cites the preflop entry, caps the flops and keeps the ranges out', () => {
  const spots = shapeSpots(SIM, [{ preflopNodeId: 'n1', preflopPath: [1, 0, 0, 0, 0], terminalActionIndex: 1, lineDisplay: 'BTN 2.5 — BB call', potType: 'srp', presolvedFlops: 1755, fullyCovered: true, turns: 0, rivers: 0 }]);
  assert.equal(spots.count, 1);
  assert.deepEqual(col(spots, 'flops'), [1755]);
  assert.deepEqual(col(spots, 'preflopPath'), [[1, 0, 0, 0, 0]]);
  assert.equal(spots.columns.includes('cite'), false, 'the link comes with open_postflop_spot');

  const across = shapeSpotsAcross({ matched: 7, next: 'cursor-1', spots: [{ simId: SIM, simName: 'HU 100bb', preflopNodeId: 'n1', preflopPath: [1], terminalActionIndex: 1, lineDisplay: 'BTN 2.5 — BB call', potType: 'srp', presolvedFlops: 1755, fullyCovered: true, turns: 0, rivers: 0 }] });
  assert.deepEqual(across.columns.slice(0, 3), ['simId', 'sim', 'preflopNodeId']);
  assert.deepEqual(col(across, 'sim'), ['HU 100bb']);
  assert.deepEqual([across.matched, across.next], [7, 'cursor-1']);
  assert.equal('next' in shapeSpotsAcross({ matched: 0, next: null, spots: [] }), false);

  const raw = {
    simId: SIM, preflopNodeId: 'n1', preflopPath: [1], terminalActionIndex: 1, lineDisplay: 'L', potType: 'srp',
    oopLabel: 'BB', ipLabel: 'BTN', potChips: 550, potBb: 5.5, effectiveStackChips: 9750, effectiveStackBb: 97.5,
    startingRanges: { oop: 'AhKh: 1.000', ip: 'AsKs: 1.000' },
    flops: [{ board: '2c2d2h', canonicalFlop: '2c2d2h', solveId: 'a' }, { board: 'AsQc3d', canonicalFlop: 'AcQd3h', solveId: 'b' }, { board: 'KsKd2c', canonicalFlop: 'KcKd2h', solveId: 'c' }],
    continuations: [{ fromSolveId: 'b', fromPath: 'r:0:c:c', street: 'turn', board: 'AsQc3d8h', solveId: 't' }],
  };
  const spot = shapeSpot(raw, ['asqc3d']);
  assert.equal(spot.flopsTotal, 3);
  assert.deepEqual(col(spot.flops, 'solveId'), ['b'], 'board filter is case-insensitive');
  assert.deepEqual(col(spot.flops, 'canonicalFlop'), ['AcQd3h']);
  assert.equal(spot.continuations, undefined, 'the streets come only on request');
  assert.equal(spot.continuationsTotal, 1, 'but the answer says they exist');
  assert.deepEqual(col(shapeSpot(raw, ['QcAs3d'], 50, false, true).continuations, 'street'), ['turn'], 'card order does not matter');
  assert.equal(shapeSpot(raw, ['2c2d2h'], 50, false, true).continuations, undefined, 'a street under another flop stays out');
  assert.equal(spot.cite, '/?s=sim-1&p=1&t=1');
  assert.equal(spot.startingRanges, undefined, 'two full combo strings are thousands of tokens: only on request');
  assert.deepEqual(shapeSpot(raw, undefined, 50, true).startingRanges, raw.startingRanges);
  assert.deepEqual(shapeSpot(raw, ['2c2d2h']).flops.columns, ['board', 'solveId'], 'a column no row fills is left out');
  assert.equal(shapeSpot(raw, undefined, 2).flops.rows.length, 2);
});

test('shapeSpot lists only the streets under the flops it returns, capped, on a host that sent the whole formation', () => {
  // The beta report: one formation with thousands of rivers, every call a megabyte whatever limit or boards said.
  const flops = [{ board: 'AsQc3d', canonicalFlop: 'AsQc3d', solveId: 'f1' }, { board: 'Kh7d2c', canonicalFlop: 'Kh7d2c', solveId: 'f2' }];
  const continuations = [];
  for (const f of ['f1', 'f2']) {
    continuations.push({ fromSolveId: f, fromPath: 'r:0:c:c', street: 'turn', board: 'turn', solveId: `${f}-t` });
    for (let i = 0; i < 300; i++) continuations.push({ fromSolveId: `${f}-t`, fromPath: 'r:0:c:c', street: 'river', board: 'river', solveId: `${f}-r${i}` });
  }
  const raw = { simId: SIM, preflopNodeId: 'n1', preflopPath: [1], terminalActionIndex: 1, lineDisplay: 'L', potType: '3bet', oopLabel: 'SB', ipLabel: 'HJ',
    potBb: 23, effectiveStackBb: 89, startingRanges: { oop: '', ip: '' }, flops, continuations };

  const quiet = shapeSpot(raw, ['AsQc3d']);
  assert.equal(quiet.continuations, undefined);
  assert.equal(quiet.continuationsTotal, 602);
  assert.ok(JSON.stringify(quiet).length < 500, 'a spot read without the streets stays a few hundred characters');

  const asked = shapeSpot(raw, ['AsQc3d'], 50, false, true);
  assert.equal(asked.continuations.rows.length, MAX_CONTINUATIONS);
  assert.ok(col(asked.continuations, 'solveId').every((id) => id.startsWith('f1-')), 'only the named flop\'s streets');
  assert.equal(asked.continuationsCut, '200 of 301 listed: name fewer boards');
  assert.deepEqual(continuationsUnder(['f2'], continuations.slice().reverse()).length, 301, 'rivers are found through their turn in any order');

  // A host with the narrowed read sends the totals; the flops it sent are not the formation's count.
  const narrowed = shapeSpot({ ...raw, flops: [flops[0]], continuations: [], flopsTotal: 1776, canonicalFlops: 1755, continuationsTotal: 9293 });
  assert.deepEqual([narrowed.flopsTotal, narrowed.canonicalFlops, narrowed.continuationsTotal], [1776, 1755, 9293]);

  // A host that lists one flop per class sends equal counts (the second is then left out), each flop's class size,
  // and per street the line it was dealt from and its weight in a runout average.
  const perClass = shapeSpot({
    ...raw,
    flops: [{ ...flops[0], classSize: 24 }],
    continuations: [{ fromSolveId: flops[0].solveId, fromPath: 'r:0:c:c', street: 'turn', board: `${flops[0].board}Kd`, solveId: 't-k', line: 'xx', rankWeight: 4 }],
    flopsTotal: 1755, canonicalFlops: 1755, continuationsTotal: 1,
  }, undefined, 50, false, true);
  assert.equal(perClass.flopsTotal, 1755);
  assert.equal(perClass.canonicalFlops, undefined);
  assert.deepEqual(col(perClass.flops, 'classSize'), [24]);
  assert.deepEqual([col(perClass.continuations, 'line'), col(perClass.continuations, 'rankWeight')], [['xx'], [4]]);
  assert.match(perClass.continuationsSample, /rankWeight/);
  assert.equal(asked.continuationsSample, undefined, 'an older host sends no weights, so nothing is said about them');

  assert.equal(spotUrl(SIM, 'n1'), `/api/agent/v1/sims/${SIM}/postflop-spots/n1`);
  assert.equal(spotUrl(SIM, 'n1', { boards: ['AsQc3d', 'Kh7d2c'], limit: 3, continuations: false }),
    `/api/agent/v1/sims/${SIM}/postflop-spots/n1?boards=AsQc3d,Kh7d2c&limit=3&continuations=none`);
  assert.ok(spotUrl(SIM, 'n1', { continuations: true }).endsWith('?continuations=flops'));
});

function fakeClientFor(script) {
  // script: { post: {status, data}, jobs: [job, job, …] } — jobs are served in order, the last one repeats.
  const calls = [];
  let jobIndex = 0;
  return {
    calls,
    client: {
      async post(path, body) { calls.push({ path, body }); return script.post; },
      async get(path) {
        calls.push({ path });
        const job = script.jobs[Math.min(jobIndex, script.jobs.length - 1)];
        jobIndex++;
        return job;
      },
    },
  };
}

function fakeClock() {
  let t = 0;
  const sleeps = [];
  return { deps: { now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; } }, sleeps };
}

test('solve_board returns a library hit at once without polling', async () => {
  const { client, calls } = fakeClientFor({ post: { status: 200, data: { solveId: FLOP, configHash: 'h', state: 'done', reused: true } }, jobs: [] });
  const { deps, sleeps } = fakeClock();
  const out = await solveBoard(client, { preflopSolveId: SIM, preflopNodeId: 'n1', board: 'AsQc3d' }, 90, deps);
  assert.deepEqual(out, { solveId: FLOP, configHash: 'h', state: 'done', reused: true, waitedMs: 0, error: null });
  assert.equal(sleeps.length, 0);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, { preflopSolveId: SIM, preflopNodeId: 'n1', preflopPath: null, board: 'AsQc3d', parentSolveId: null, parentPath: null });
});

test('solve_board polls a 202 at the server pace until done', async () => {
  const { client, calls } = fakeClientFor({
    post: { status: 202, data: { jobId: 'j', configHash: 'h2', state: 'pending', queuePos: 3, pollAfterMs: 2000 } },
    jobs: [{ state: 'pending', solveId: null, error: null, queuePos: 2 }, { state: 'running', solveId: null, error: null, queuePos: null }, { state: 'done', solveId: 'new-1', error: null, queuePos: null }],
  });
  const { deps, sleeps } = fakeClock();
  const out = await solveBoard(client, { preflopSolveId: SIM, preflopPath: [1], board: 'Kd7s2c' }, 90, deps);
  assert.equal(out.state, 'done');
  assert.equal(out.solveId, 'new-1');
  assert.equal(out.reused, false);
  assert.equal(out.waitedMs, 6000);
  assert.deepEqual(sleeps, [2000, 2000, 2000]);
  assert.equal(calls.filter((c) => c.path.startsWith('/api/agent/v1/postflop/jobs/h2')).length, 3);
  assert.equal(shapeSolveOutcome(out, { simId: SIM, preflopPath: [1], terminalActionIndex: 1, streets: ['new-1'] }).cite, '/?s=sim-1&p=1&t=1&fl=new-1');
});

test('solve_board reports a failed job and a spent wait budget honestly', async () => {
  const failed = fakeClientFor({
    post: { status: 202, data: { jobId: 'j', configHash: 'h3', state: 'pending', queuePos: null, pollAfterMs: 1000 } },
    jobs: [{ state: 'failed', solveId: null, error: 'tree too large', queuePos: null }],
  });
  const f = await solveBoard(failed.client, { preflopSolveId: SIM, preflopPath: [1], board: 'Kd7s2c' }, 90, fakeClock().deps);
  assert.equal(f.state, 'failed');
  assert.equal(f.error, 'tree too large');
  assert.equal(f.reused, null);
  assert.deepEqual(shapeSolveOutcome(f, null), { configHash: 'h3', state: 'failed', waitedSeconds: f.waitedMs / 1000, error: 'tree too large' }, 'a failed solve says why and nothing else');

  const slow = fakeClientFor({
    post: { status: 202, data: { jobId: 'j', configHash: 'h4', state: 'pending', queuePos: 5, pollAfterMs: 2000 } },
    jobs: [{ state: 'running', solveId: null, error: null, queuePos: null }],
  });
  const clock = fakeClock();
  const t = await solveBoard(slow.client, { preflopSolveId: SIM, preflopPath: [1], board: 'Kd7s2c' }, 5, clock.deps);
  assert.equal(t.state, 'running');
  assert.equal(t.solveId, null);
  assert.deepEqual(clock.sleeps, [2000, 2000, 1000], 'the last sleep is cut to what is left of the 5 s budget');
  assert.equal(t.waitedMs, 5000, 'the budget is never overshot');
  assert.match(shapeSolveOutcome(t, null).next, /check_solve\(configHash\)/, 'only a solve still in flight says how to follow it');

  const zero = fakeClientFor({ post: { status: 202, data: { jobId: 'j', configHash: 'h5', state: 'pending', queuePos: 1, pollAfterMs: 2000 } }, jobs: [] });
  const z = await solveBoard(zero.client, { preflopSolveId: SIM, preflopPath: [1], board: 'Kd7s2c' }, 0, fakeClock().deps);
  assert.equal(z.state, 'pending');
  assert.equal(z.configHash, 'h5');
});

function fakeJobReader(jobs) {
  const calls = [];
  let i = 0;
  return {
    calls,
    client: { async get(path) { calls.push(path); const j = jobs[Math.min(i, jobs.length - 1)]; i++; if (j instanceof Error) throw j; return j; } },
  };
}

test('check_solve reads a finished job once and never sleeps', async () => {
  const { client, calls } = fakeJobReader([{ state: 'done', solveId: 'new-9', error: null, queuePos: null }]);
  const clock = fakeClock();
  const out = await pollJob(client, 'h9', 90, clock.deps);
  assert.deepEqual(out, { solveId: 'new-9', configHash: 'h9', state: 'done', reused: null, waitedMs: 0, error: null, queuePos: null });
  assert.deepEqual(calls, ['/api/agent/v1/postflop/jobs/h9']);
  assert.equal(clock.sleeps.length, 0);
  assert.deepEqual(shapeSolveOutcome(out, null), { solveId: 'new-9', configHash: 'h9', state: 'done', waitedSeconds: 0 });
});

test('check_solve waits for a running job until done, at the default pace', async () => {
  const { client, calls } = fakeJobReader([
    { state: 'pending', solveId: null, error: null, queuePos: 4 },
    { state: 'running', solveId: null, error: null, queuePos: null },
    { state: 'done', solveId: 'new-10', error: null, queuePos: null },
  ]);
  const clock = fakeClock();
  const out = await pollJob(client, 'h10', 90, clock.deps);
  assert.equal(out.state, 'done');
  assert.equal(out.solveId, 'new-10');
  assert.equal(out.reused, null, 'a status read cannot tell whether the solve was fresh');
  assert.deepEqual(clock.sleeps, [2000, 2000]);
  assert.equal(calls.length, 3, 'one read up front, then one per sleep');
});

test('check_solve reports a failed job and a spent budget, and points at itself again', async () => {
  const failed = await pollJob(fakeJobReader([{ state: 'failed', solveId: null, error: 'tree too large', queuePos: null }]).client, 'h11', 90, fakeClock().deps);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.error, 'tree too large');

  const slow = fakeJobReader([{ state: 'running', solveId: null, error: null, queuePos: null }]);
  const clock = fakeClock();
  const t = await pollJob(slow.client, 'h12', 3, clock.deps);
  assert.equal(t.state, 'running');
  assert.equal(t.waitedMs, 3000, 'the budget is never overshot');
  assert.deepEqual(clock.sleeps, [2000, 1000]);
  const next = shapeSolveOutcome(t, null).next;
  assert.match(next, /check_solve/);
  assert.doesNotMatch(next, /call the same solve tool/);

  const once = fakeJobReader([{ state: 'pending', solveId: null, error: null, queuePos: 2 }]);
  const z = await pollJob(once.client, 'h13', 0, fakeClock().deps);
  assert.equal(z.state, 'pending');
  assert.equal(z.queuePos, 2, 'the queue position travels while the job waits');
  assert.equal(shapeSolveOutcome(z, null).queuePos, 2);
  assert.equal(once.calls.length, 1, 'waitSeconds 0 reads the state once');
});

test('check_solve propagates an unknown hash as the API error', async () => {
  const notFound = new CortexApiError(404, '{"reason":"job"}', '/api/agent/v1/postflop/jobs/nope');
  await assert.rejects(pollJob(fakeJobReader([notFound]).client, 'nope', 90, fakeClock().deps), (e) => e instanceof CortexApiError && e.reason === 'job');
});

test('a wait longer than the cap is clamped to MAX_WAIT_SECONDS', async () => {
  const slow = fakeClientFor({
    post: { status: 202, data: { jobId: 'j', configHash: 'h6', state: 'pending', queuePos: 1, pollAfterMs: 60000 } },
    jobs: [{ state: 'running', solveId: null, error: null, queuePos: null }],
  });
  const clock = fakeClock();
  const out = await solveBoard(slow.client, { preflopSolveId: SIM, preflopPath: [1], board: 'Kd7s2c' }, 1_000_000, clock.deps);
  assert.equal(MAX_WAIT_SECONDS, 300);
  assert.equal(out.waitedMs, MAX_WAIT_SECONDS * 1000);
  assert.equal(clock.sleeps.length, 5);
});

test('CortexClient.post sends the body with the token header and surfaces a 4xx body', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/postflop/solves')) {
      const body = JSON.parse(init.body);
      if (body.board === 'AsQc') return new Response(JSON.stringify({ reason: 'board' }), { status: 400 });
      return new Response(JSON.stringify({ jobId: 'j', configHash: 'h', state: 'pending', queuePos: null, pollAfterMs: 2000 }), { status: 202 });
    }
    return new Response('{}', { status: 200 });
  };
  const client = new CortexClient({ baseUrl: 'http://h', token: 'cxa_t' }, fakeFetch);
  const res = await client.post('/api/agent/v1/postflop/solves', { board: 'AsQc3d' });
  assert.equal(res.status, 202);
  assert.equal(res.data.configHash, 'h');
  const sent = calls.find((c) => c.url.endsWith('/postflop/solves'));
  assert.equal(sent.init.method, 'POST');
  assert.equal(sent.init.headers['X-API-KEY'], undefined);
  assert.equal(sent.init.headers.Authorization, 'Bearer cxa_t');
  assert.equal(sent.init.headers['Content-Type'], 'application/json');
  await assert.rejects(client.post('/api/agent/v1/postflop/solves', { board: 'AsQc' }), (e) => e instanceof CortexApiError && e.status === 400 && e.body.includes('board'));
});

test('the viewer-parity routes have their URLs', () => {
  assert.equal(customSolveUrl, '/api/agent/v1/postflop/solves/custom');
  assert.equal(lockedSolveUrl(FLOP), '/api/agent/v1/postflop/solves/flop-1/locked');
  assert.equal(locksUrl(FLOP), '/api/agent/v1/postflop/solves/flop-1/locks');
  assert.equal(locksUrl(FLOP, true), '/api/agent/v1/postflop/solves/flop-1/locks?format=combos');
  assert.equal(arrivalUrl(FLOP, 'r:0:c:c'), '/api/agent/v1/postflop/solves/flop-1/arrival?leaf=r%3A0%3Ac%3Ac');
  assert.equal(reportUrl(FLOP), '/api/agent/v1/postflop/solves/flop-1/report');
  assert.equal(reportUrl(FLOP, 'r:0:c'), '/api/agent/v1/postflop/solves/flop-1/report?path=r%3A0%3Ac');
  assert.equal(reportEligibilityUrl(FLOP), '/api/agent/v1/postflop/solves/flop-1/report/eligibility');
});

test('solve_custom and lock_and_solve post their doors with the same poll loop', async () => {
  const custom = fakeClientFor({ post: { status: 200, data: { solveId: 'c1', configHash: 'hc', state: 'done', reused: false } }, jobs: [] });
  const out = await solveCustom(custom.client, { preflopSolveId: SIM, preflopPath: [1], board: 'AsQc3d' }, { betSizes: [0.33, 0.75], ipSizingMode: 'bestlist' }, 90, fakeClock().deps);
  assert.equal(out.solveId, 'c1');
  assert.equal(custom.calls[0].path, customSolveUrl);
  assert.deepEqual(custom.calls[0].body, {
    preflopSolveId: SIM, preflopNodeId: null, preflopPath: [1], board: 'AsQc3d', parentSolveId: null, parentPath: null,
    config: { betSizes: [0.33, 0.75], ipSizingMode: 'bestlist' },
  });

  const locked = fakeClientFor({
    post: { status: 202, data: { jobId: 'j', configHash: 'hl', state: 'pending', queuePos: null, pollAfterMs: 1000 } },
    jobs: [{ state: 'done', solveId: 'l1', error: null, queuePos: null }],
  });
  const l = await solveLocked(locked.client, FLOP, [{ path: 'r:0:c', strategy: { '*': [1, 0] } }], 'none', 90, fakeClock().deps);
  assert.equal(l.solveId, 'l1');
  assert.equal(l.reused, false);
  assert.equal(locked.calls[0].path, lockedSolveUrl(FLOP));
  assert.deepEqual(locked.calls[0].body, { locks: [{ path: 'r:0:c', strategy: { '*': [1, 0] } }], scope: 'none' });
});

test('locks sent with a first solve ride on the solve doors after one free check that the host takes them', async () => {
  const spot = { preflopSolveId: SIM, preflopPath: [1], board: 'AsQc3d' };
  const locks = [{ path: 'r:0', strategy: { '*': [1, 0] } }, { path: 'r:0:c', lockFrom: { solveId: FLOP } }];
  const calls = [];
  const host = (echo) => ({
    async post(path, body) {
      calls.push({ path, body });
      if (path.endsWith('?quote=true')) return { status: 200, data: { quote: true, configHash: 'h', exists: false, outcome: 'new', solveId: null, state: null, callClass: 'solve.customized', deepsolverCalls: 1, credits: 1, creditsRemaining: 9, ...(echo ? { locks: 2 } : {}) } };
      return { status: 200, data: { solveId: 's1', configHash: 'h', state: 'done', reused: false, ...(echo ? { locks: 2 } : {}) } };
    },
    async get() { throw new Error('no poll expected'); },
  });

  const support = { known: false };
  const out = await solveCustom(host(true), spot, { raiseSizes: [0.4] }, 90, fakeClock().deps, { locks, scope: 'all-prior' }, support);
  assert.equal(out.locks, 2);
  assert.equal(shapeSolveOutcome(out, null).locks, 2);
  assert.deepEqual(calls.map((c) => c.path), [customSolveUrl + '?quote=true', customSolveUrl]);
  assert.deepEqual(calls[1].body, {
    preflopSolveId: SIM, preflopNodeId: null, preflopPath: [1], board: 'AsQc3d', parentSolveId: null, parentPath: null,
    config: { raiseSizes: [0.4] }, locks, scope: 'all-prior',
  });
  assert.equal(support.known, true);

  // The check is made once per connection; the preconfigured door takes locks the same way, scope none by default.
  calls.length = 0;
  await solveBoard(host(true), spot, 90, fakeClock().deps, { locks: [locks[0]] }, support);
  assert.deepEqual(calls.map((c) => c.path), ['/api/agent/v1/postflop/solves']);
  assert.deepEqual(calls[0].body.locks, [locks[0]]);
  assert.equal(calls[0].body.scope, 'none');

  // Without locks the bodies are what they always were.
  calls.length = 0;
  await solveBoard(host(true), spot, 90, fakeClock().deps);
  await solveCustom(host(true), spot, {}, 90, fakeClock().deps, { locks: [] });
  assert.equal('locks' in calls[0].body, false);
  assert.equal('locks' in calls[1].body, false);
  assert.equal(calls.length, 2);
});

test('a host that would drop the locks gets nothing started', async () => {
  const spot = { preflopSolveId: SIM, preflopPath: [1], board: 'AsQc3d' };
  const calls = [];
  const oldHost = {
    async post(path, body) {
      calls.push({ path, body });
      return { status: 200, data: path.endsWith('?quote=true')
        ? { quote: true, configHash: 'h', exists: false, outcome: 'new', solveId: null, state: null, callClass: 'solve.customized', deepsolverCalls: 1, credits: 1, creditsRemaining: 9 }
        : { solveId: 's1', configHash: 'h', state: 'done', reused: false } };
    },
    async get() { throw new Error('no poll expected'); },
  };
  const fresh = { locks: [{ path: 'r:0', strategy: { '*': [1, 0] } }] };

  await assert.rejects(solveCustom(oldHost, spot, {}, 90, fakeClock().deps, fresh, { known: false }), (e) => e instanceof LocksNotSupportedError && /nothing was started/.test(e.message));
  await assert.rejects(solveBoard(oldHost, spot, 90, fakeClock().deps, fresh), LocksNotSupportedError);
  await assert.rejects(quoteCustom(oldHost, spot, {}, fresh), LocksNotSupportedError);
  await assert.rejects(solveLocked(oldHost, FLOP, [{ path: 'r:0', lockFrom: { solveId: 'other' } }], 'none', 90, fakeClock().deps), LocksNotSupportedError);
  await assert.rejects(quoteLocked(oldHost, FLOP, [{ path: 'r:0', lockFrom: { solveId: 'other' } }], 'none'), LocksNotSupportedError);
  assert.ok(calls.every((c) => c.path.endsWith('?quote=true')), 'only free quotes were sent');

  // What an old host does know still goes straight through: a strategy lock on a base, and its quote.
  calls.length = 0;
  const l = await solveLocked(oldHost, FLOP, [{ path: 'r:0', strategy: { AA: [1, 0] } }], 'none', 90, fakeClock().deps);
  assert.equal(l.solveId, 's1');
  assert.equal(l.locks, undefined);
  assert.equal('locks' in shapeSolveOutcome(l, null), false);
  assert.deepEqual(calls.map((c) => c.path), [lockedSolveUrl(FLOP)]);
  assert.equal(shapeQuote(await quoteLocked(oldHost, FLOP, [{ path: 'r:0', strategy: { AA: [1, 0] } }], 'none')).credits, 1);
});

test('the locks, arrival and report reads shape for the agent', () => {
  const line = { simId: SIM, preflopPath: [1], terminalActionIndex: 1, streets: [FLOP] };
  const locks = shapeLocks(FLOP, { hasLocks: true, locks: [{ path: 'r:0', actions: ['Check', 'Bet 3'], classes: { AA: [1, 0], KK: [0.33333, 0.66667] }, combos: null }] }, line);
  assert.equal(locks.cite, '/?s=sim-1&p=1&t=1&fl=flop-1');
  assert.deepEqual(locks.locks[0].classes.KK, [0.333, 0.667]);
  assert.equal('combos' in locks.locks[0], false);

  const arrival = shapeArrival({
    solveId: FLOP, board: 'AsQc3d', leaf: 'r:0:c:c', potChips: 200, potBb: 2, effectiveStackChips: 950, effectiveStackBb: 9.5, bigBlindChips: 100,
    oop: { label: 'BB', classes: { AA: 0.45777 }, text: 'AhAs: 0.458' }, ip: { label: 'BTN', classes: { KK: 0.3 }, text: 'KhKs: 0.3' },
  }, line);
  assert.equal(arrival.cite, '/?s=sim-1&p=1&t=1&fl=flop-1&fp=r:0:c:c');
  assert.deepEqual(arrival.oop.classes, { AA: 0.458 });
  assert.equal(arrival.oop.text, undefined, 'the full combo string only on request');
  assert.equal(arrival.next, undefined);
  const full = shapeArrival({
    solveId: FLOP, board: 'AsQc3d', leaf: 'r:0:c:c', potChips: 200, potBb: 2, effectiveStackChips: 950, effectiveStackBb: 9.5, bigBlindChips: 100,
    oop: { label: 'BB', classes: { AA: 0.45777, '72o': 0 }, text: 'AhAs: 0.458' }, ip: { label: 'BTN', classes: { KK: 0.3 }, text: 'KhKs: 0.3' },
  }, line, true);
  assert.equal(full.oop.text, 'AhAs: 0.458');
  assert.deepEqual(full.oop.classes, { AA: 0.458 }, 'a class at 0 is left out');

  const none = shapeReport({ status: 'none', generatedAt: null, flopCount: 0, missingCount: 0, error: null, preflopSolveId: 'ps', preflopNodeId: 'pn', nodePath: 'r:0', currentFlop: 'AsQc3d', report: null, narrativeMarkdown: null });
  assert.equal(none.status, 'none');
  assert.equal('rows' in none || 'note' in none || 'error' in none, false, 'status none is the whole answer');
  const done = shapeReport({
    status: 'completed', generatedAt: '2026-11-01T00:00:00Z', flopCount: 1, missingCount: 0, error: null, preflopSolveId: 'ps', preflopNodeId: 'pn', nodePath: 'r:0', currentFlop: 'AsQc3d',
    report: { actingPlayer: 1, actionLabels: ['Check', 'Bet 3'], rows: [{ flop: 'AsQc3d', frequencies: [0.98739, 0.01261], solveId: FLOP, board: 'AsQc3d' }], overall: [0.98739, 0.01261] },
    narrativeMarkdown: '# Notes',
  });
  assert.equal(done.actingPlayer, 'OOP');
  assert.deepEqual(done.rows, { columns: ['flop', 'freq:Check', 'freq:Bet 3', 'solveId'], rows: [['AsQc3d', 0.987, 0.013, FLOP]] });
  assert.deepEqual(done.overall, { Check: 0.987, 'Bet 3': 0.013 });
  assert.equal(done.narrativeMarkdown, '# Notes');
});


// ---- my_solves ----

test('my_solves builds its query from what was given', () => {
  assert.equal(solveHistoryUrl(), '/api/agent/v1/postflop/solves');
  assert.equal(solveHistoryUrl({ limit: 25 }), '/api/agent/v1/postflop/solves?limit=25');
  assert.equal(solveHistoryUrl({ limit: 10, before: 'j-1', state: 'failed' }), '/api/agent/v1/postflop/solves?limit=10&before=j-1&state=failed');
  assert.equal(solveHistoryUrl({ before: null, state: null }), '/api/agent/v1/postflop/solves');
});

function historyRow(overrides) {
  return {
    jobId: 'j', configHash: 'h', state: 'done', solveId: 's', board: 'AsQc3d', street: 'flop', preflopSolveId: SIM, preflopNodeId: 'n1',
    lineage: null, betSizes: [0.33], raiseSizes: [0.5], pool: 'preconfigured', customRanges: false, hasLocks: false,
    createdAt: '2026-11-04T10:00:00+00:00', finishedAt: '2026-11-04T10:01:00+00:00', error: null, saved: false, ...overrides,
  };
}

test('my_solves is a table that names the kind, the parent street and what a solve in flight is followed with', () => {
  const shaped = shapeSolveHistory({
    solves: [
      historyRow({}),
      historyRow({ state: 'running', solveId: null, finishedAt: null, pool: 'customized', configHash: 'h-run' }),
      historyRow({ state: 'failed', solveId: null, error: 'tree too large', hasLocks: true, board: 'AsQc3d8h', street: 'turn', lineage: { parentSolveId: FLOP, parentPath: 'r:0:c:c' } }),
      historyRow({ pool: null }),
    ],
    nextBefore: 'j-last',
  });
  assert.equal(shaped.count, 4);
  assert.deepEqual(col(shaped, 'kind'), ['preconfigured', 'custom', 'locked', null], 'a lock wins over the pool; a job older than the pool split has no kind');
  assert.deepEqual(col(shaped, 'configHash'), [null, 'h-run', null, null], 'only a solve in flight carries what check_solve takes');
  assert.deepEqual(col(shaped, 'error'), [null, null, 'tree too large', null]);
  assert.deepEqual(col(shaped, 'parentSolveId'), [null, null, FLOP, null]);
  assert.deepEqual(col(shaped, 'leaf'), [null, null, 'r:0:c:c', null]);
  assert.deepEqual(col(shaped, 'createdAt')[0], '2026-11-04T10:00Z');
  assert.equal(shaped.columns.includes('saved'), false, 'a column no row fills is left out');
  assert.equal(shaped.nextBefore, 'j-last');
  assert.equal(shaped.scope, undefined);
  assert.deepEqual(shapeSolveHistory({ solves: [], nextBefore: null }), { count: 0 });
});
