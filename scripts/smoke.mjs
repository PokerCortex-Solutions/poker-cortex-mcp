// Drives the built server over stdio with the MCP client SDK against a running Cortex host.
// Usage: CORTEX_BASE_URL + CORTEX_API_TOKEN set, then `node scripts/smoke.mjs`.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const transport = new StdioClientTransport({ command: 'node', args: [path.join(here, '..', 'dist', 'server.js')], env: process.env, stderr: 'pipe' });
const client = new Client({ name: 'smoke', version: '0.0.0' });
await client.connect(transport);

const tools = await client.listTools();
console.log('tools:', tools.tools.map((t) => t.name).join(', '));
const parse = (r) => JSON.parse(r.content[0].text);
// A table answer ({ columns, rows }) as objects, for reading by name.
const records = (t) => t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i]])));

const capacity = parse(await client.callTool({ name: 'check_capacity', arguments: {} }));
console.log('check_capacity:', capacity.user.tier, capacity.token?.name, 'credits', capacity.credits.used, '/', capacity.credits.allowance, '|', capacity.advice);

const sims = parse(await client.callTool({ name: 'list_sims', arguments: {} }));
const simRows = records(sims);
console.log('list_sims:', sims.count, 'sims; columns:', sims.columns.join(','), '; first:', simRows[0].name);
const simId = simRows[0].id;

const opened = parse(await client.callTool({ name: 'open_sim', arguments: { simId } }));
console.log('open_sim root (summary):', opened.root.actingSeat, opened.root.actions, 'EV', opened.root.evBb);
const raise = opened.root.actions.findIndex((a) => a.label.includes('Raise'));

const read = parse(await client.callTool({ name: 'read_preflop_nodes', arguments: { simId, paths: [[raise]], view: 'classes', hands: ['AJo'] } }));
const node = read.nodes[0];
console.log('read_preflop_nodes p=[%d] (classes):', raise, node.actingSeat, node.table, node.cite);
const subtree = parse(await client.callTool({ name: 'read_preflop_nodes', arguments: { simId, depth: 1 } }));
console.log('read_preflop_nodes depth 1:', subtree.nodes.length, 'of', subtree.matched, subtree.nodes.map((n) => n.path.join(',') || 'root').join(' '), subtree.cite);

const combos = parse(await client.callTool({ name: 'read_preflop_nodes', arguments: { simId, paths: [[raise]], view: 'combos', hands: ['AKs'] } }));
console.log('read_preflop_nodes AKs combos:', combos.nodes[0].table);

// Not every node offers a Call (a 7-max MP facing a raise may only fold or raise): fall back to the last action.
const callAt = node.actions.findIndex((a) => a.label.includes('Call'));
const callIdx = callAt >= 0 ? callAt : node.actions.length - 1;
const range = parse(await client.callTool({ name: 'copy_range', arguments: { simId, path: [raise], action: callIdx, weighted: true } }));
console.log('copy_range:', range.combos, 'combos;', range.text.slice(0, 60));

// The catalog filter, a node named in words, and rows picked by the server.
const filtered = parse(await client.callTool({ name: 'list_sims', arguments: { players: simRows[0].players } }));
console.log('list_sims players=%d:', simRows[0].players, filtered.count, 'of', sims.count);
console.log('list_sims rake/solver:', simRows[0].rakePct, '%', 'cap', simRows[0].rakeCapBb, 'bb;', simRows[0].solver, simRows[0].solvedAt);
if (simRows[0].rake) {
  const byRake = parse(await client.callTool({ name: 'list_sims', arguments: { rake: simRows[0].rake } }));
  console.log('list_sims rake=%s:', simRows[0].rake, byRake.count, 'of', sims.count);
}
const byLine = parse(await client.callTool({ name: 'read_preflop_nodes', arguments: { simId, line: `${opened.root.actingSeat} raise` } }));
console.log('read_preflop_nodes line:', byLine.nodes?.[0]?.path, byLine.nodes?.[0]?.line);
const topRows = parse(await client.callTool({ name: 'read_preflop_nodes', arguments: { simId, view: 'classes', fields: ['weight', 'freq'], sort: 'weight', top: 5 } }));
console.log('read_preflop_nodes top 5 by weight:', topRows.nodes[0].table.rows.map((r) => r[0]).join(' '));

const bad = await client.callTool({ name: 'read_preflop_nodes', arguments: { simId, paths: [[raise, 99]] } });
console.log('bad path isError:', bad.isError, bad.content[0].text);

// ---- postflop: the first sim with a presolved formation ----
// One call across sims finds a sim with a formation (this used to be one call per sim).
const acrossSims = parse(await client.callTool({ name: 'list_postflop_spots', arguments: { limit: 5 } }));
console.log('list_postflop_spots across sims:', acrossSims.matched, 'formations');
const spotSim = acrossSims.matched > 0 ? records(acrossSims)[0].simId : null;
const spots = spotSim ? parse(await client.callTool({ name: 'list_postflop_spots', arguments: { simId: spotSim } })) : null;
if (!spotSim) {
  console.log('postflop: no sim with a presolved formation on this host; skipping the postflop tools');
} else {
  const f = records(spots)[0];
  console.log('list_postflop_spots:', spots.count, 'formations; first:', f.line, f.potType, f.flops, 'flops');
  const spot = parse(await client.callTool({ name: 'open_postflop_spot', arguments: { simId: spotSim, preflopNodeId: f.preflopNodeId, limit: 3 } }));
  console.log('open_postflop_spot:', spot.seats, 'pot', spot.potBb, 'bb; flops', spot.flopsTotal, 'first', spot.flops.rows[0]?.[0], '; ranges sent:', 'startingRanges' in spot);
  const flops = records(spot.flops);
  const board = flops[0].board;
  // One named flop with its turns and rivers: the answer must stay small however large the formation is.
  const narrowedRaw = await client.callTool({ name: 'open_postflop_spot', arguments: { simId: spotSim, preflopNodeId: f.preflopNodeId, boards: [board], continuations: true } });
  const narrowed = parse(narrowedRaw);
  console.log('open_postflop_spot boards=[%s] continuations:', board, narrowed.flops.rows.length, 'flop;', narrowed.continuations?.rows.length ?? 0, 'of', narrowed.continuationsTotal ?? 0, 'streets;', narrowedRaw.content[0].text.length, 'chars', narrowed.continuationsCut ?? '');
  // A quote first: free, starts nothing. A library board exists, so it is 0 credits.
  const quoted = parse(await client.callTool({ name: 'solve_board', arguments: { simId: spotSim, preflopNodeId: f.preflopNodeId, board, quote: true } }));
  console.log('solve_board quote:', quoted.outcome, 'exists', quoted.exists, 'credits', quoted.credits, 'remaining', quoted.creditsRemaining);
  // A library board: answers at once, never schedules.
  const solved = parse(await client.callTool({ name: 'solve_board', arguments: { simId: spotSim, preflopNodeId: f.preflopNodeId, board, waitSeconds: 0 } }));
  console.log('solve_board (library):', solved.state, 'reused', solved.reused, solved.cite);
  const opened = parse(await client.callTool({ name: 'read_postflop_nodes', arguments: { solveId: solved.solveId, paths: ['r:0'], context: true } }));
  const root = opened.nodes[0];
  console.log('read_postflop_nodes root (summary, context):', root.actingSeat, root.actions, 'EV', root.evBb, 'pot', opened.potBb, opened.cite);
  console.log('read_postflop_nodes equity:', root.equity, 'source', opened.equitySource ?? 'none');
  const check = root.actions.find((a) => a.label.includes('Check'));
  const next = parse(await client.callTool({ name: 'read_postflop_nodes', arguments: { solveId: solved.solveId, paths: [check.child], view: 'classes', hands: ['AA'] } }));
  console.log('read_postflop_nodes %s (classes):', check.child, next.nodes[0].table);
  const played = parse(await client.callTool({ name: 'read_postflop_nodes', arguments: { solveId: solved.solveId, view: 'classes', fields: ['weight', 'liveCombos', 'bestEv', 'playedEv'], sort: 'playedEv', top: 3 } }));
  console.log('read_postflop_nodes liveCombos/playedEv:', played.nodes[0].table.columns.join(','), JSON.stringify(played.nodes[0].table.rows));
  const street = parse(await client.callTool({ name: 'read_postflop_nodes', arguments: { solveId: solved.solveId, depth: 1 } }));
  console.log('read_postflop_nodes depth 1:', street.nodes.length, 'of', street.matched, street.nodes.map((n) => n.nativePath).join(' '));
  const across = parse(await client.callTool({ name: 'read_across_solves', arguments: { solveIds: flops.slice(0, 3).map((x) => x.solveId) } }));
  console.log('read_across_solves shared:', across.seats, across.citePattern);
  const formation = parse(await client.callTool({ name: 'read_across_solves', arguments: { simId: spotSim, preflopNodeId: f.preflopNodeId, view: 'classes', fields: ['reach'], sort: 'reach', top: 3 } }));
  console.log('read_across_solves by formation:', formation.solves.length, 'of', formation.asked, 'solves; next', formation.next ?? 'none');
  console.log('read_across_solves:', across.solves.map((x) => `${x.board ?? x.solve} ${x.status} ${x.nodes?.[0]?.actions.map((a) => `${a.label} ${a.freq}`).join('/') ?? ''}`).join(' | '));
  const combos = parse(await client.callTool({ name: 'read_postflop_nodes', arguments: { solveId: solved.solveId, paths: ['r:0'], view: 'combos', hands: ['AA'] } }));
  console.log('read_postflop_nodes AA combos:', combos.nodes[0].table);
  const bet = root.actions.findIndex((a) => a.label.includes('Bet'));
  const range = parse(await client.callTool({ name: 'copy_range', arguments: { solveId: solved.solveId, path: [], action: bet } }));
  console.log('copy_range (postflop):', range.combos, 'combos;', range.text.slice(0, 60));
}

const saved = parse(await client.callTool({ name: 'saved_solves', arguments: { action: 'list' } }));
console.log('saved_solves:', saved.columns?.join(',') ?? JSON.stringify(saved).slice(0, 120));

const history = parse(await client.callTool({ name: 'my_solves', arguments: { limit: 3 } }));
console.log('my_solves:', history.columns?.join(','), '; first:', history.rows?.[0] ? JSON.stringify(records(history)[0]) : 'none');

const after = parse(await client.callTool({ name: 'check_capacity', arguments: {} }));
console.log('check_capacity after:', 'credits used', after.credits.used, '|', after.limits.inFlight);

await client.close();
