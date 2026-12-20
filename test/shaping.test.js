import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeUrl, pathParam, preflopNodesUrl, shapePreflopNodeItem, shapePreflopNodes, shapeRange, describeAction } from '../dist/shaping.js';
import { CortexClient, CortexApiError } from '../dist/cortex-client.js';

test('path grammar matches the viewer URL (empty = root)', () => {
  assert.equal(pathParam([]), '');
  assert.equal(pathParam([0, 2, 1]), '0,2,1');
  assert.throws(() => pathParam([0, -1]));
  assert.throws(() => pathParam([1.5]));
});

test('tool URLs map onto the three endpoints', () => {
  assert.equal(preflopNodesUrl('abc'), '/api/agent/v1/sims/abc/nodes');
  assert.equal(preflopNodesUrl('abc', { paths: [[]] }), '/api/agent/v1/sims/abc/nodes?paths=root', 'the root is written out');
  assert.equal(preflopNodesUrl('abc', { paths: [[], [0], [0, 2]], view: 'classes', fields: ['freq', 'bestEv'], hands: ['AKs', 'AJo'], format: 'table' }),
    '/api/agent/v1/sims/abc/nodes?paths=root;0;0,2&view=classes&fields=freq,bestEv&hands=AKs,AJo&format=table');
  assert.equal(preflopNodesUrl('abc', { under: [1], depth: 2, limit: 20, after: '1,0' }), '/api/agent/v1/sims/abc/nodes?under=1&depth=2&after=1,0&limit=20');
  assert.equal(preflopNodesUrl('abc', { under: [], depth: 1 }), '/api/agent/v1/sims/abc/nodes?depth=1', 'under the root needs no under');
  assert.equal(preflopNodesUrl('abc', { line: 'CO raise 2.5, BTN call', depth: 0 }), '/api/agent/v1/sims/abc/nodes?line=CO%20raise%202.5%2C%20BTN%20call&depth=0', 'a node named in words');
  assert.equal(preflopNodesUrl('abc', { paths: [[]], view: 'classes', sort: 'weight', top: 3, mixed: true }), '/api/agent/v1/sims/abc/nodes?paths=root&view=classes&sort=weight&top=3&mixed=true');
  assert.equal(rangeUrl('abc', [1], 2, false), '/api/agent/v1/sims/abc/node/range?p=1&action=2');
  assert.equal(rangeUrl('abc', [], 0, true), '/api/agent/v1/sims/abc/node/range?action=0&weighted=reach');
});

const actions = [
  { index: 0, type: 'Fold', amountBb: 0, isTerminal: false, frequency: 0.8691 },
  { index: 1, type: 'Call', amountBb: 2.25, isTerminal: true, frequency: 0.0621 },
  { index: 2, type: 'Raise', amountBb: 7, isTerminal: false, frequency: 0.0688 },
];
const node = { actions };

const CITE = 'https://poker-cortex.com/?s=sim-1&p=1';
const item = (path, extra = {}) => ({
  path, nodeId: 'n', seatLabel: 'HJ', line: ['UTG Raise 2.25'],
  actions: [
    { index: 0, label: 'Fold', frequency: 0.8691, isTerminal: false },
    { index: 1, label: 'Call 2.25', frequency: 0.0621, isTerminal: true },
    { index: 2, label: 'Raise 7', frequency: 0.0688, isTerminal: false },
  ],
  evBb: 0.31, roundClosingActionIndex: 1, cite: CITE, ...extra,
});
const page = (extra = {}) => ({ simId: 'sim-1', playerCount: 6, bigBlindChips: 100, view: 'summary', fields: [], format: 'json', matched: 1, nodes: [item([1])], next: null, ...extra });

test('a preflop node is a compact summary with the host\'s link', () => {
  const read = shapePreflopNodes(page());
  assert.equal(read.sim, 'sim-1');
  assert.equal(read.view, undefined, 'what was asked is not echoed');
  assert.equal('next' in read, false);
  const out = read.nodes[0];
  assert.equal(out.cite, CITE);
  assert.equal(out.actingSeat, 'HJ');
  assert.deepEqual(out.line, ['UTG Raise 2.25']);
  assert.deepEqual(out.actions, [{ label: 'Fold', freq: 0.8691 }, { label: 'Call 2.25', freq: 0.0621, ends: true }, { label: 'Raise 7', freq: 0.0688 }]);
  assert.equal(out.roundClosingAction, 1);
  assert.equal(out.classes, undefined);
  assert.equal(shapePreflopNodeItem(item([1], { equity: undefined })).equity, undefined);
});

test('several preflop nodes carry the rows as sent and share one link', () => {
  const table = { columns: ['hand', 'freq:Fold', 'freq:Call 2.25', 'freq:Raise 7'], rows: [['AKs', 0, 0.5, 0.5]] };
  const out = shapePreflopNodes(page({ view: 'classes', fields: ['freq'], format: 'table', matched: 9, nodes: [item([1], { table }), item([1, 0])], next: '1,0' }));
  assert.deepEqual([out.matched, out.nodes.length], [9, 2]);
  assert.equal(out.nodes[0].table, table);
  assert.deepEqual(out.nodes[1].path, [1, 0]);
  assert.equal(out.cite, CITE.replace(/&p=.*$/, ''), 'the sim link once; a node adds &p= and its path');
  assert.equal(out.nodes[0].cite, undefined);
  assert.equal(out.next, '1,0');
});

test('shapeRange keeps the text byte-identical', () => {
  const out = shapeRange('sim-1', { path: [1], action: node.actions[1], weighted: 'none', text: '5c4c: 0.084,5d4d: 0.084', entries: [{ combo: '5c4c', frequency: '0.084' }, { combo: '5d4d', frequency: '0.084' }] });
  assert.equal(out.text, '5c4c: 0.084,5d4d: 0.084');
  assert.equal(out.combos, 2);
  assert.equal(describeAction(node.actions[0]), '0: Fold 86.9%');
});

test('CortexClient sends the personal token alone and surfaces API errors with their reason', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/node?p=0,99')) return new Response(JSON.stringify({ reason: 'path', index: 1 }), { status: 404 });
    return new Response(JSON.stringify({ ok: true, url }), { status: 200 });
  };
  const client = new CortexClient({ baseUrl: 'http://h/', token: 'cxa_t' }, fakeFetch);

  const a = await client.get('/api/agent/v1/sims');
  assert.equal(a.url, 'http://h/api/agent/v1/sims', 'trailing slash on the base URL is trimmed');
  const read = calls.find((c) => c.url.endsWith('/sims'));
  assert.equal(read.init.headers.Authorization, 'Bearer cxa_t');
  assert.equal(read.init.headers['X-API-KEY'], undefined, 'no deployment key on the agent prefix');
  assert.equal(calls.some((c) => c.url.includes('/login')), false, 'no login call, ever');

  await assert.rejects(client.get('/api/agent/v1/sims/x/node?p=0,99'),
    (err) => err instanceof CortexApiError && err.status === 404 && err.reason === 'path' && err.body.includes('"index":1'));
});
