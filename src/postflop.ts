// Pure helpers for the postflop tools: the API's JSON → what an agent should read, the tool URLs, the viewer
// cite link and the solve/poll loop (I/O injected, so `node --test` pins it with a fake fetch and a fake sleep).
//
// Units on this surface: chips AND big blinds travel side by side; evBb is net of the action's wager; `reach` on a
// postflop node is the CLASS-AVERAGE combo weight (the viewer's bar height), not the preflop product along the line.

import { CortexApiError, type CortexClient } from './cortex-client.js';
import { lean, pathParam, toTable, r4 } from './shaping.js';

export interface ApiPostflopSpotSummary {
  preflopNodeId: string; preflopPath: number[] | null; terminalActionIndex: number | null; lineDisplay: string | null;
  potType: string; presolvedFlops: number; fullyCovered: boolean; turns: number; rivers: number;
}
/** `classSize`: how many of the 22,100 dealt flops the flop class stands for; absent on a host older than one flop per class. */
export interface ApiPostflopFlop { board: string; canonicalFlop: string; solveId: string; classSize?: number }
/** `line`: the leaf it was dealt from, named abstractly (xx, xx>xbc-s); `rankWeight`: the unseen cards of the card's rank. Both absent on an older host. */
export interface ApiPostflopContinuation {
  fromSolveId: string; fromPath: string; street: string; board: string; solveId: string; line?: string | null; rankWeight?: number;
}
export interface ApiPostflopSpot {
  simId: string; preflopNodeId: string; preflopPath: number[] | null; terminalActionIndex: number | null;
  lineDisplay: string | null; potType: string; oopLabel: string; ipLabel: string; potChips: number; potBb: number;
  effectiveStackChips: number; effectiveStackBb: number; startingRanges: { oop: string; ip: string };
  flops: ApiPostflopFlop[]; continuations: ApiPostflopContinuation[];
  /** Whole-formation counts; absent on a host older than the narrowed spot read, which always sends everything. */
  flopsTotal?: number; canonicalFlops?: number; continuationsTotal?: number;
}
export interface ApiPostflopAction {
  index: number; label: string; type: string; amountChips: number; amountBb: number | null; potPct: number | null;
  isTerminal: boolean; child: string; frequency: number;
}
export interface ApiPostflopClass {
  hand: string; weight: number; frequencies: number[]; evBb: number[]; bestEvBb: number; equity: number | null;
  reach: number; blockedCombos: number;
}
export interface ApiPostflopNode {
  nativePath: string; path: number[]; board: string; street: string; actingSeat: string; seatLabel: string | null;
  bigBlindChips: number; actions: ApiPostflopAction[]; classes: ApiPostflopClass[];
  terminal: { kind: string; dealsStreet: string | null } | null; hasEquity: boolean;
}
/** The custom door's config: every field optional; an omitted one is the preconfigured bundle's (viewer-parity WP-1). */
export interface ApiSolveConfig {
  betSizes?: number[] | null; raiseSizes?: number[] | null; oopBetSizes?: number[] | null; oopRaiseSizes?: number[] | null;
  ipAddAllIn?: boolean | null; oopAddAllIn?: boolean | null; ipGeo?: boolean | null; oopGeo?: boolean | null;
  ipRaiseGeo?: boolean | null; oopRaiseGeo?: boolean | null;
  reraiseSizes?: number[] | null; oopReraiseSizes?: number[] | null;
  iters?: number | null; allInThreshold?: number | null; addAllInIfStackLtPotTimes?: number | null; maxAllInDepth?: number | null;
  mergeThresholdPct?: number | null; ipSizingMode?: string | null; oopSizingMode?: string | null;
  oopRange?: string | null; ipRange?: string | null; potChips?: number | null; effectiveStackChips?: number | null;
  oopRangeEdits?: string | null; ipRangeEdits?: string | null;
  oopRangeName?: string | null; ipRangeName?: string | null; betPreset?: string | null; raisePreset?: string | null;
}
export interface ApiRangeSummary { seat: string | null; combos: number; classes: number; edited: boolean }
export interface ApiPostflopSolve {
  id: string; board: string; street: string; potChips: number; potBb: number; stacksChips: number[]; stacksBb: number[];
  bigBlindChips: number; oopLabel: string | null; ipLabel: string | null; pool: string | null;
  lineage: { parentSolveId: string | null; parentPath: string | null } | null;
  preflop: { simId: string; preflopNodeId: string; path: number[] | null; terminalActionIndex: number | null } | null;
  root: ApiPostflopNode;
  config?: ApiSolveConfig | null;
  hasLocks?: boolean;
  solverPickedSizes?: { player: string; row: string; size: number; outcome: string }[] | null;
  inherited?: {
    parentSolveId: string; parentPath: string | null; potChips: number; potBb: number; effectiveStackChips: number; effectiveStackBb: number;
    oop: ApiRangeSummary | null; ip: ApiRangeSummary | null;
  } | null;
}
/** One lock: a strategy per class / combo / `*`, a node of another solve to copy (`lockFrom`), or both (the strategy on top of the copy). */
export interface ApiNodeLock { path: string; strategy?: Record<string, number[]>; lockFrom?: { solveId: string; path?: string } }
export interface ApiLocks { hasLocks: boolean; locks: { path: string; actions: string[]; classes: Record<string, number[]>; combos: number[][] | null }[] }
export interface ApiArrival {
  solveId: string; board: string; leaf: string; potChips: number; potBb: number; effectiveStackChips: number; effectiveStackBb: number;
  bigBlindChips: number; oop: { label: string | null; classes: Record<string, number>; text: string }; ip: { label: string | null; classes: Record<string, number>; text: string };
}
export interface ApiFlopReportEligibility {
  eligible: boolean; reason: string; preflopSolveId: string | null; preflopNodeId: string | null; board: string | null; currentFlop: string | null; distinctClasses: number; requiredClasses: number;
}
export interface ApiFlopReport {
  status: string; generatedAt: string | null; flopCount: number; missingCount: number; error: string | null;
  preflopSolveId: string; preflopNodeId: string; nodePath: string; currentFlop: string | null;
  report: { actingPlayer: number; actionLabels: string[]; rows: { flop: string; frequencies: number[]; solveId: string | null; board: string | null }[]; overall: number[] } | null;
  narrativeMarkdown: string | null;
}
export interface ApiPostflopRange {
  nativePath: string; path: number[]; action: ApiPostflopAction; weighted: string; text: string; entries: { combo: string; frequency: string }[];
}
// `locks`: how many nodes the solve has locked; absent for an unlocked solve, and on a host that does not know locks on this door.
export interface ApiSolved { solveId: string; configHash: string; state: string; reused: boolean; locks?: number }
export interface ApiScheduled { jobId: string; configHash: string; state: string; queuePos: number | null; pollAfterMs: number; locks?: number }
export interface ApiJob { state: string; solveId: string | null; error: string | null; queuePos: number | null }

// ---- URLs ----

const sims = (simId: string): string => `/api/agent/v1/sims/${encodeURIComponent(simId)}`;
const solves = (solveId: string): string => `/api/agent/v1/postflop/solves/${encodeURIComponent(solveId)}`;

export const spotsUrl = (simId: string): string => `${sims(simId)}/postflop-spots`;
export interface SimFilter { players?: number; stackBb?: number; site?: string; type?: string; rake?: string; coldCalls?: string; q?: string }
/** The sim filters as query pairs, shared by the sims list and the cross-sim spots listing. */
export function simFilterPairs(f: SimFilter): string[] {
  const q: string[] = [];
  if (f.players !== undefined) q.push(`players=${f.players}`);
  if (f.stackBb !== undefined) q.push(`stackBb=${f.stackBb}`);
  if (f.site) q.push(`site=${encodeURIComponent(f.site)}`);
  if (f.type) q.push(`type=${encodeURIComponent(f.type)}`);
  if (f.rake) q.push(`rake=${encodeURIComponent(f.rake)}`);
  if (f.coldCalls) q.push(`coldCalls=${encodeURIComponent(f.coldCalls)}`);
  if (f.q) q.push(`q=${encodeURIComponent(f.q)}`);
  return q;
}
export const simsUrl = (f: SimFilter = {}): string => { const q = simFilterPairs(f); return `/api/agent/v1/sims${q.length > 0 ? `?${q.join('&')}` : ''}`; };
/** `GET postflop-spots`: the formations of every sim the caller may open. */
export function spotsAcrossUrl(f: SimFilter & { potType?: string; line?: string; limit?: number; after?: string } = {}): string {
  const q = simFilterPairs(f);
  if (f.potType) q.push(`potType=${f.potType}`);
  if (f.line) q.push(`line=${encodeURIComponent(f.line)}`);
  if (f.limit !== undefined) q.push(`limit=${f.limit}`);
  if (f.after) q.push(`after=${f.after}`);
  return `/api/agent/v1/postflop-spots${q.length > 0 ? `?${q.join('&')}` : ''}`;
}
/** What open_postflop_spot asks the host to return: only these flops, at most `limit`, and the streets under them or none. */
export interface SpotQuery { boards?: string[]; limit?: number; continuations?: boolean }
export function spotUrl(simId: string, preflopNodeId: string, query: SpotQuery = {}): string {
  const q: string[] = [];
  if (query.boards && query.boards.length > 0) q.push(`boards=${query.boards.map((b) => encodeURIComponent(b.trim())).join(',')}`);
  if (query.limit !== undefined) q.push(`limit=${query.limit}`);
  if (query.continuations !== undefined) q.push(`continuations=${query.continuations ? 'flops' : 'none'}`);
  return `${sims(simId)}/postflop-spots/${encodeURIComponent(preflopNodeId)}${q.length > 0 ? `?${q.join('&')}` : ''}`;
}
export const solveUrl = (solveId: string): string => solves(solveId);
export const postflopSolvesUrl = '/api/agent/v1/postflop/solves';
export const customSolveUrl = `${postflopSolvesUrl}/custom`;
export const lockedSolveUrl = (solveId: string): string => `${solves(solveId)}/locked`;
export const locksUrl = (solveId: string, combos = false): string => `${solves(solveId)}/locks${combos ? '?format=combos' : ''}`;
export const arrivalUrl = (solveId: string, leaf: string): string => `${solves(solveId)}/arrival?leaf=${encodeURIComponent(leaf)}`;
export const reportUrl = (solveId: string, path?: string | null): string => `${solves(solveId)}/report${path ? `?path=${encodeURIComponent(path)}` : ''}`;
export const reportEligibilityUrl = (solveId: string): string => `${solves(solveId)}/report/eligibility`;
export const jobUrl = (configHash: string): string => `/api/agent/v1/postflop/jobs/${encodeURIComponent(configHash)}`;

/** `GET postflop/solves`: your solves, newest first; omitted parameters are the server's defaults. */
export function solveHistoryUrl(options: { limit?: number; before?: string | null; state?: string | null } = {}): string {
  const q = new URLSearchParams();
  if (options.limit !== undefined) q.set('limit', String(options.limit));
  if (options.before) q.set('before', options.before);
  if (options.state) q.set('state', options.state);
  const qs = q.toString();
  return qs ? `${postflopSolvesUrl}?${qs}` : postflopSolvesUrl;
}
export function postflopNodeUrl(solveId: string, path: number[]): string {
  const p = pathParam(path);
  return `${solves(solveId)}/node${p ? `?p=${p}` : ''}`;
}
export function postflopRangeUrl(solveId: string, path: number[], action: number, weighted: boolean): string {
  const p = pathParam(path);
  return `${solves(solveId)}/node/range?${p ? `p=${p}&` : ''}action=${action}${weighted ? '&weighted=reach' : ''}`;
}

// ---- the viewer link ----

/** A solved line as the cite builder needs it: the sim, the preflop entry, and the street solves flop first. */
export interface Line {
  simId: string;
  preflopPath: number[] | null;
  terminalActionIndex: number | null;
  streets: string[]; // flop, turn, river solve ids
}

/**
 * The viewer's hydration link (`PostflopHydrationLink` on the server, `url-state-codec.js` in the browser):
 * `/?s=<sim>&p=<preflop path>&t=<terminal>&fl=<flop>[&tu=<turn>[&rv=<river>]][&fp=<node path>][&c=<class>]`.
 * Without `t` the viewer never arms the postflop entry, so no link is returned. `fp` lands on a node and is
 * honoured on a flop-only line only; `c` pins a class in the combos panel.
 */
export function postflopCite(line: Line, nativePath?: string | null, combo?: string | null): string | null {
  if (line.streets.length === 0 || line.streets.length > 3) return null;
  if (line.terminalActionIndex === null || line.terminalActionIndex === undefined) return null;
  const p = line.preflopPath && line.preflopPath.length > 0 ? `&p=${line.preflopPath.join(',')}` : '';
  const keys = ['fl', 'tu', 'rv'];
  const streets = line.streets.map((id, i) => `&${keys[i]}=${id}`).join('');
  const fp = line.streets.length === 1 && nativePath && /^r:0(?::(?:c|f|b\d+))*$/.test(nativePath) && nativePath !== 'r:0'
    ? `&fp=${nativePath}` : '';
  const c = combo ? `&c=${combo}` : '';
  return `/?s=${line.simId}${p}&t=${line.terminalActionIndex}${streets}${fp}${c}`;
}

/** The preflop-only link to a formation's entry node (`?s=&p=&t=`), or null without a terminal index. */
export function preflopEntryCite(simId: string, preflopPath: number[] | null, terminalActionIndex: number | null): string | null {
  if (terminalActionIndex === null || terminalActionIndex === undefined) return null;
  const p = preflopPath && preflopPath.length > 0 ? `&p=${preflopPath.join(',')}` : '';
  return `/?s=${simId}${p}&t=${terminalActionIndex}`;
}

/** The line the server resolved for a solve (the bulk node reads carry it), as the cite builder needs it. */
export function lineFromNodes(solveId: string, page: Pick<ApiNodes, 'line'>): Line {
  const line = page.line;
  return line
    ? { simId: line.simId, preflopPath: line.preflopPath, terminalActionIndex: line.terminalActionIndex, streets: line.streetSolveIds }
    : { simId: '', preflopPath: null, terminalActionIndex: null, streets: [solveId] };
}

// ---- shaping ----

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

export function describePostflopAction(a: ApiPostflopAction): string {
  const size = a.potPct !== null && a.potPct !== undefined ? ` (${a.potPct}% pot)` : '';
  return `${a.index}: ${a.label}${size} ${pct(a.frequency)}${a.isTerminal ? ' (ends the street)' : ''}`;
}

/** `list_postflop_spots`: a sim's formations as a table. The viewer link of one comes with open_postflop_spot. */
export function shapeSpots(simId: string, spots: ApiPostflopSpotSummary[]): object {
  return {
    sim: simId,
    count: spots.length,
    ...toTable(spots, [
      ['preflopNodeId', (s) => s.preflopNodeId], ['line', (s) => s.lineDisplay], ['preflopPath', (s) => s.preflopPath],
      ['potType', (s) => s.potType], ['flops', (s) => s.presolvedFlops], ['fullyCovered', (s) => s.fullyCovered],
      ['turns', (s) => s.turns], ['rivers', (s) => s.rivers],
    ]),
  };
}

export interface ApiPostflopSpotsPage { matched: number; spots: (ApiPostflopSpotSummary & { simId: string; simName: string })[]; next: string | null }

/** `list_postflop_spots` without a sim: the formations across sims as a table, with the sim of each. */
export function shapeSpotsAcross(page: ApiPostflopSpotsPage): object {
  return lean({
    matched: page.matched,
    ...toTable(page.spots, [
      ['simId', (s) => s.simId], ['sim', (s) => s.simName],
      ['preflopNodeId', (s) => s.preflopNodeId], ['line', (s) => s.lineDisplay], ['preflopPath', (s) => s.preflopPath],
      ['potType', (s) => s.potType], ['flops', (s) => s.presolvedFlops], ['fullyCovered', (s) => s.fullyCovered],
      ['turns', (s) => s.turns], ['rivers', (s) => s.rivers],
    ]),
    next: page.next,
  });
}

/** The most presolved turns and rivers one open_postflop_spot answer lists; a formation can hold thousands. */
export const MAX_CONTINUATIONS = 200;

/** How the presolved streets were picked, for an agent about to average them. */
export const CONTINUATIONS_SAMPLE = 'A sample: some flops and lines, one card per rank off each leaf. Average runouts weighted by rankWeight, not plainly.';

/** A board as a set of cards, so case and card order do not tell two boards apart (as the host matches them). */
const boardKey = (board: string): string => (board.trim().toLowerCase().match(/.{1,2}/g) ?? []).sort().join('');

/** The streets dealt off `roots` and off the streets under them: a turn hangs on its flop, a river on its turn. */
export function continuationsUnder(roots: string[], all: ApiPostflopContinuation[]): ApiPostflopContinuation[] {
  const reached = new Set(roots);
  const kept = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const c of all) {
      if (reached.has(c.fromSolveId) && !kept.has(c.solveId)) { kept.add(c.solveId); reached.add(c.solveId); grew = true; }
    }
  }
  return all.filter((c) => kept.has(c.solveId));
}

/**
 * One formation; `boards` narrows the flop list (case and card order ignored), `limit` caps it. The host narrows
 * too when asked (spotUrl); the same cut is made here so an older host, which sends the whole formation, answers
 * alike. The two starting ranges are full combo strings, thousands of tokens each, so they come only when `ranges`
 * asks. The presolved turns and rivers come only when `continuations` asks, only those under the flops listed, and
 * at most MAX_CONTINUATIONS of them: one formation can hold thousands of rivers. `continuationsTotal` always says
 * how many the formation has.
 */
export function shapeSpot(spot: ApiPostflopSpot, boards?: string[], limit = 50, ranges = false, continuations = false): object {
  const wanted = boards && boards.length > 0 ? new Set(boards.map(boardKey)) : null;
  const flops = spot.flops.filter((f) => !wanted || wanted.has(boardKey(f.board))).slice(0, limit);
  const flopsTotal = spot.flopsTotal ?? spot.flops.length;
  const under = continuations ? continuationsUnder(flops.map((f) => f.solveId), spot.continuations) : [];
  const shown = under.slice(0, MAX_CONTINUATIONS);
  return lean({
    sim: spot.simId,
    preflopNodeId: spot.preflopNodeId,
    line: spot.lineDisplay,
    potType: spot.potType,
    seats: { oop: spot.oopLabel, ip: spot.ipLabel },
    potBb: spot.potBb,
    effectiveStackBb: spot.effectiveStackBb,
    ...(ranges ? { startingRanges: spot.startingRanges } : {}),
    cite: preflopEntryCite(spot.simId, spot.preflopPath, spot.terminalActionIndex),
    flopsTotal,
    // Only an older host sends two different numbers: it listed the relabeled views of a class beside its flop.
    canonicalFlops: spot.canonicalFlops !== undefined && spot.canonicalFlops !== flopsTotal ? spot.canonicalFlops : null,
    flops: toTable(flops, [
      ['board', (f) => f.board], ['solveId', (f) => f.solveId],
      ['canonicalFlop', (f) => (f.canonicalFlop === f.board ? null : f.canonicalFlop)],
      ['classSize', (f) => f.classSize || null],
    ]),
    continuationsTotal: (spot.continuationsTotal ?? spot.continuations.length) || null,
    ...(shown.length > 0 ? {
      continuations: toTable(shown, [
        ['street', (c) => c.street], ['board', (c) => c.board], ['solveId', (c) => c.solveId],
        ['fromSolveId', (c) => c.fromSolveId], ['fromPath', (c) => c.fromPath],
        ['line', (c) => c.line ?? null], ['rankWeight', (c) => c.rankWeight || null],
      ]),
    } : {}),
    // Said in the answer and not in the session instructions: it matters only to a reader of these rows.
    ...(shown.some((c) => c.rankWeight) ? { continuationsSample: CONTINUATIONS_SAMPLE } : {}),
    ...(under.length > shown.length ? { continuationsCut: `${shown.length} of ${under.length} listed: name fewer boards` } : {}),
  });
}

/**
 * A solve's table context (pot, stacks, seats, lineage, preflop origin, what it was built with). The root node is
 * not part of it: read_postflop_nodes adds it with `context: true`.
 */
export function shapeSolveContext(detail: ApiPostflopSolve, cite: string | null): object {
  return {
    solve: detail.id,
    board: detail.board,
    street: detail.street,
    potBb: detail.potBb,
    stacksBb: detail.stacksBb,
    seats: { oop: detail.oopLabel, ip: detail.ipLabel },
    pool: detail.pool,
    lineage: detail.lineage,
    preflop: detail.preflop,
    cite,
    hasLocks: detail.hasLocks ?? false,
    config: detail.config ?? null,
    solverPickedSizes: detail.solverPickedSizes ?? null,
    ...(detail.inherited ? { inherited: shapeInherited(detail.inherited) } : {}),
  };
}

/** A turn's or river's starting point: pot and stack in bb and one line per seat ("BB: 312.4 combos, 118 classes"). */
function shapeInherited(i: NonNullable<ApiPostflopSolve['inherited']>): object {
  const line = (r: ApiRangeSummary | null, side: string): string | null =>
    r === null ? null : `${r.seat ?? side}: ${r.combos} combos, ${r.classes} classes${r.edited ? ' (edited)' : ''}`;
  return { potBb: i.potBb, effectiveStackBb: i.effectiveStackBb, ranges: [line(i.oop, 'OOP'), line(i.ip, 'IP')].filter((x) => x !== null) };
}

// ---- the bulk node reads (GET solves/{id}/nodes, POST nodes/query) ----

export interface ApiNodeAction { index: number; label: string; potPct?: number; frequency: number; child: string; isTerminal: boolean }
export interface ApiNodeTable { columns: string[]; rows: (string | number | null)[][] }
export interface ApiNodeItem {
  nativePath: string; path?: number[]; actingSeat: string; seatLabel?: string; actions: ApiNodeAction[];
  evBb?: number; equity?: number; terminal?: { kind: string; dealsStreet: string | null }; cite?: string;
  classes?: object[]; combos?: object[]; table?: ApiNodeTable;
}
export interface ApiLine { simId: string; preflopPath: number[] | null; terminalActionIndex: number | null; streetSolveIds: string[] }
export interface ApiNodes {
  solveId: string; board: string; street: string; bigBlindChips: number; oopLabel: string | null; ipLabel: string | null;
  line: ApiLine | null; cite: string | null; view: string; fields: string[]; format: string; matched: number;
  nodes: ApiNodeItem[]; next: string | null;
  /** Where this solve's equity comes from: solver, computed (by the host, from the node's two ranges) or mixed; absent without equity. */
  equitySource?: string;
}
export interface ApiSolveNodes {
  solveId: string; status: string; board?: string; street?: string; bigBlindChips?: number; oopLabel?: string; ipLabel?: string;
  line?: ApiLine; cite?: string; nodes?: ApiNodeItem[]; missingPaths?: string[]; equitySource?: string;
}
export interface ApiNodesQuery { view: string; fields: string[]; format: string; asked: number; solves: ApiSolveNodes[]; next: string | null }

/** The shape parameters every bulk read shares; an omitted one is the server's default. */
export interface NodeShape {
  view?: string; fields?: string[]; hands?: string[]; format?: string;
  /** Row selection, done by the server: order by a field (or `freq:1` / `ev:0` for one action), keep the first `top`, only hands that mix. */
  sort?: string; top?: number; mixed?: boolean;
}

export interface NodesQuery extends NodeShape {
  /** Native node paths (r:0, r:0:c). */
  paths?: string[];
  /** One node by its action indices from the root; [] is the root. */
  p?: number[];
  under?: string; depth?: number; player?: string; after?: string; limit?: number;
}

/** `GET postflop/solves/{id}/nodes`: only what was given goes on the wire. */
export function nodesUrl(solveId: string, query: NodesQuery = {}): string {
  const q: string[] = [];
  const add = (key: string, value: string) => q.push(`${key}=${encodeURIComponent(value).replace(/%3A/gi, ':').replace(/%2C/gi, ',')}`);
  if (query.p !== undefined) q.push(`p=${pathParam(query.p)}`);
  if (query.paths && query.paths.length > 0) add('paths', query.paths.join(','));
  if (query.under) add('under', query.under);
  if (query.depth !== undefined) add('depth', String(query.depth));
  if (query.player) add('player', query.player);
  if (query.view) add('view', query.view);
  if (query.fields && query.fields.length > 0) add('fields', query.fields.join(','));
  if (query.hands && query.hands.length > 0) add('hands', query.hands.join(','));
  if (query.format) add('format', query.format);
  if (query.sort) add('sort', query.sort);
  if (query.top !== undefined) add('top', String(query.top));
  if (query.mixed) add('mixed', 'true');
  if (query.after) add('after', query.after);
  if (query.limit !== undefined) add('limit', String(query.limit));
  return `${solves(solveId)}/nodes${q.length > 0 ? `?${q.join('&')}` : ''}`;
}

export const nodesQueryUrl = '/api/agent/v1/postflop/nodes/query';

/** What a cross-solve query reads: named solves, or every presolved flop of a formation (optionally only some boards). */
export interface Formation { simId: string; preflopNodeId: string; boards?: string[] }

/** The body of `POST postflop/nodes/query`: the same paths in every solve, in one shape. */
export function nodesQueryBody(target: string[] | Formation, paths: string[] | undefined, shape: NodeShape, after?: string): object {
  return {
    ...(Array.isArray(target)
      ? { solveIds: target }
      : { simId: target.simId, preflopNodeId: target.preflopNodeId, ...(target.boards && target.boards.length > 0 ? { boards: target.boards } : {}) }),
    ...(paths && paths.length > 0 ? { paths } : {}),
    ...(shape.view ? { view: shape.view } : {}),
    ...(shape.fields && shape.fields.length > 0 ? { fields: shape.fields } : {}),
    ...(shape.hands && shape.hands.length > 0 ? { hands: shape.hands } : {}),
    ...(shape.format ? { format: shape.format } : {}),
    ...(shape.sort ? { sort: shape.sort } : {}),
    ...(shape.top !== undefined ? { top: shape.top } : {}),
    ...(shape.mixed ? { mixed: true } : {}),
    ...(after ? { after } : {}),
  };
}

/**
 * One node as an agent reads it. An action's index is its position in `actions`; `ends` marks a child that is a
 * leaf. The per-node viewer link is left out of a list (it is the solve's `cite` plus `&fp=<nativePath>` on a flop
 * solve) and kept when `withCite` asks for it.
 */
export function shapeNodeItem(node: ApiNodeItem, withCite = false): object {
  return {
    nativePath: node.nativePath,
    ...(node.path ? { path: node.path } : {}),
    actingSeat: node.seatLabel ?? node.actingSeat,
    ...(node.seatLabel ? { position: node.actingSeat } : {}),
    actions: node.actions.map((a) => ({
      label: a.label,
      ...(a.potPct !== undefined && a.potPct !== null ? { potPct: a.potPct } : {}),
      freq: a.frequency,
      child: a.child,
      ...(a.isTerminal ? { ends: true } : {}),
    })),
    ...(node.evBb !== undefined ? { evBb: node.evBb } : {}),
    ...(node.equity !== undefined ? { equity: node.equity } : {}),
    ...(node.terminal ? { terminal: node.terminal } : {}),
    ...(withCite && node.cite ? { cite: node.cite } : {}),
    ...(node.classes ? { classes: node.classes } : {}),
    ...(node.combos ? { combos: node.combos } : {}),
    ...(node.table ? { table: node.table } : {}),
  };
}

/**
 * `read_postflop_nodes`: a page of a solve's nodes. One node carries its own viewer link; several share `cite`,
 * the solve's link, to which a node of a flop solve adds `&fp=` and its nativePath.
 */
export function shapeNodes(page: ApiNodes): object {
  const only = page.nodes.length === 1 ? page.nodes[0] : null;
  return lean({
    solve: page.solveId,
    board: page.board,
    street: page.street,
    seats: { oop: page.oopLabel, ip: page.ipLabel },
    cite: only?.cite ?? page.cite,
    equitySource: page.equitySource,
    matched: page.matched,
    nodes: page.nodes.map((n) => shapeNodeItem(n)),
    next: page.next,
  });
}

// ---- the grouped read (POST nodes/group) ----

export const nodesGroupUrl = '/api/agent/v1/postflop/nodes/group';

/** The features a combo can be grouped by; the server's `PostflopComboFeatures`, in its order. */
export const GROUP_FEATURES = [
  'madeHand', 'draw', 'suitCase', 'backdoorFlush', 'backdoorStraight', 'overcards', 'kicker',
  'flopSuits', 'flopPaired', 'flopHigh', 'flopBroadways',
] as const;

/** What `group_combos` asks beside the flops: the node, the features, the filter and the optional columns. */
export interface GroupQuery {
  path?: string;
  groupBy: string[];
  filter?: Record<string, string[]>;
  weights?: Record<string, number>;
  actions?: string;
  equity?: boolean;
  foldTo?: string;
}

/** The body of `POST postflop/nodes/group`; an omitted field is the server's default. */
export function nodesGroupBody(target: string[] | Formation, query: GroupQuery): object {
  return {
    ...(Array.isArray(target)
      ? { solveIds: target }
      : { simId: target.simId, preflopNodeId: target.preflopNodeId, ...(target.boards && target.boards.length > 0 ? { boards: target.boards } : {}) }),
    ...(query.path ? { path: query.path } : {}),
    groupBy: query.groupBy,
    ...(query.filter && Object.keys(query.filter).length > 0 ? { filter: query.filter } : {}),
    ...(query.weights && Object.keys(query.weights).length > 0 ? { weights: query.weights } : {}),
    ...(query.actions ? { actions: query.actions } : {}),
    ...(query.equity ? { equity: true } : {}),
    ...(query.foldTo ? { foldTo: query.foldTo } : {}),
  };
}

export interface ApiGroupFlop { solveId: string; reason: string; board?: string }
export interface ApiGroupTotals { share: number; freq: number[]; ofAction: (number | null)[]; ev?: number; equity?: number; oppFold?: number }
export interface ApiNodesGroup {
  status: string; asked: number; done: number; path: string; player?: string; playerLabel?: string;
  groupBy: string[]; actions: string[]; columns: string[]; rows: unknown[][];
  matched?: ApiGroupTotals; total?: ApiGroupTotals; flops: number; filteredOut: number;
  skipped: ApiGroupFlop[]; failed: ApiGroupFlop[]; equitySource?: string; unusedWeights?: string[]; note?: string;
}

/**
 * `group_combos`: the server's table as it is, the totals as named numbers, and the flops that are not in the numbers.
 * A partial answer has no rows: it says how far the server got and that the same call goes on. `retry` names the
 * solves that were busy, which the same call asks again.
 */
export function shapeNodesGroup(answer: ApiNodesGroup): object {
  const flop = (f: ApiGroupFlop) => lean({ solve: f.solveId, board: f.board, reason: f.reason });
  const totals = (t: ApiGroupTotals | undefined) => (t === undefined ? undefined : lean({
    share: t.share,
    freq: Object.fromEntries(answer.actions.map((a, i) => [a, t.freq[i]])),
    of: Object.fromEntries(answer.actions.map((a, i) => [a, t.ofAction[i]])),
    ev: t.ev,
    equity: t.equity,
    oppFold: t.oppFold,
  }));
  const retry = answer.failed.filter((f) => f.reason === 'busy' || f.reason === 'unavailable').map((f) => f.solveId);
  if (answer.status !== 'complete')
    return lean({
      status: answer.status,
      done: answer.done,
      asked: answer.asked,
      again: 'Call again with the same arguments: the finished flops are kept for ten minutes, so the next call goes on from here.',
      skipped: answer.skipped.map(flop),
      failed: answer.failed.map(flop),
    });
  return lean({
    status: answer.status,
    path: answer.path,
    player: answer.playerLabel ?? answer.player,
    flops: answer.flops,
    asked: answer.asked,
    filteredOut: answer.filteredOut,
    equitySource: answer.equitySource,
    columns: answer.columns,
    rows: answer.rows,
    matched: totals(answer.matched),
    total: totals(answer.total),
    skipped: answer.skipped.map(flop),
    failed: answer.failed.map(flop),
    retry,
    unusedWeights: answer.unusedWeights,
    note: answer.note,
  });
}

/**
 * `read_across_solves`: one entry per solve; a solve that was not read carries only its status. Seats and the viewer
 * link are sent once when every solve shares them (the flops of one formation do): `seats` at the top, and
 * `citePattern` in which `{solve}` stands for an entry's solve id.
 */
export function shapeNodesQuery(answer: ApiNodesQuery): object {
  const ok = answer.solves.filter((s) => s.status === 'ok');
  const retry = answer.solves.filter((s) => s.status === 'busy' || s.status === 'unavailable').map((s) => s.solveId);
  const same = <T>(values: T[]): T | null => (values.length > 1 && values.every((v) => v === values[0]) ? values[0] : null);
  const seats = same(ok.map((s) => `${s.oopLabel ?? ''}|${s.ipLabel ?? ''}`));
  const pattern = same(ok.map((s) => (s.cite && s.cite.endsWith(s.solveId) ? s.cite.slice(0, -s.solveId.length) : `\u0000${s.solveId}`)));
  // One source for the whole answer when the solves agree (the flops of a formation do); else each entry names its own.
  const sources = [...new Set(ok.map((s) => s.equitySource ?? ''))];
  const source = sources.length === 1 ? sources[0] || null : null;
  return lean({
    asked: answer.asked,
    ...(seats !== null ? { seats: { oop: ok[0].oopLabel ?? null, ip: ok[0].ipLabel ?? null } } : {}),
    ...(pattern !== null ? { citePattern: `${pattern}{solve}` } : {}),
    equitySource: source,
    solves: answer.solves.map((s) => s.status !== 'ok'
      ? { solve: s.solveId, status: s.status }
      : lean({
        solve: s.solveId,
        status: s.status,
        board: s.board,
        street: s.street,
        ...(seats === null ? { seats: { oop: s.oopLabel ?? null, ip: s.ipLabel ?? null } } : {}),
        ...(pattern === null ? { cite: s.cite } : {}),
        ...(sources.length > 1 ? { equitySource: s.equitySource } : {}),
        nodes: (s.nodes ?? []).map((n) => shapeNodeItem(n)),
        missingPaths: s.missingPaths,
      })),
    next: answer.next,
    retry,
  });
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;

/**
 * The locks a solve carries, per node: the action labels and, per class, frequencies in `actions` order averaged
 * over the class's live combos. `combos` (when asked for) is the raw matrix: a row per action, 1326 columns.
 */
export function shapeLocks(solveId: string, data: ApiLocks, line: Line | null): object {
  return lean({
    solve: solveId,
    hasLocks: data.hasLocks,
    cite: line ? postflopCite(line) : null,
    locks: data.locks.map((l) => lean({
      path: l.path,
      actions: l.actions,
      classes: Object.fromEntries(Object.entries(l.classes).map(([k, v]) => [k, v.map(r3)])),
      combos: l.combos,
    })),
  });
}

/**
 * What a street dealt off `leaf` starts from: pot and stack, and per player the class weights (the average over the
 * combos the board leaves unblocked; a class at 0 is left out). The Copy Range string of the full combo vector is
 * thousands of tokens per player, so it comes only when `text` asks.
 */
export function shapeArrival(data: ApiArrival, line: Line | null, text = false): object {
  const side = (s: ApiArrival['oop']) => ({
    label: s.label,
    classes: Object.fromEntries(Object.entries(s.classes).map(([k, v]) => [k, r3(v)] as const).filter(([, v]) => v > 0)),
    ...(text ? { text: s.text } : {}),
  });
  return lean({
    solve: data.solveId,
    board: data.board,
    leaf: data.leaf,
    potBb: data.potBb,
    effectiveStackBb: data.effectiveStackBb,
    cite: line ? postflopCite(line, data.leaf) : null,
    oop: side(data.oop),
    ip: side(data.ip),
  });
}

/**
 * The flop report; `none` is an answer, not an error. `rows` is a table: one row per canonical flop of the
 * formation with a frequency column per action, the backing solve, and the board when it differs from the flop.
 */
export function shapeReport(data: ApiFlopReport): object {
  const labels = data.report?.actionLabels ?? [];
  return lean({
    status: data.status,
    generatedAt: data.generatedAt,
    nodePath: data.nodePath,
    currentFlop: data.currentFlop,
    flopCount: data.flopCount,
    missingCount: data.missingCount || null,
    error: data.error && data.error !== 'none' ? data.error : null,
    actingPlayer: data.report ? (data.report.actingPlayer === 0 ? 'IP' : 'OOP') : null,
    overall: data.report ? Object.fromEntries(labels.map((l, i) => [l, r3(data.report!.overall[i])])) : null,
    rows: data.report ? toTable(data.report.rows, [
      ['flop', (r) => r.flop],
      ...labels.map((l, i): [string, (r: { frequencies: number[] }) => unknown] => [`freq:${l}`, (r) => r3(r.frequencies[i])]),
      ['solveId', (r) => r.solveId],
      ['board', (r) => (r.board === r.flop ? null : r.board)],
    ]) : null,
    narrativeMarkdown: data.narrativeMarkdown,
  });
}

export function shapePostflopRange(solveId: string, data: ApiPostflopRange, line: Line | null): object {
  return {
    solve: solveId, path: data.path, nativePath: data.nativePath,
    cite: line ? postflopCite(line, data.nativePath) : null,
    action: describePostflopAction(data.action), weighted: data.weighted,
    combos: data.entries.length,
    text: data.text,
  };
}

// ---- solve + poll ----

export interface SolveRequest {
  preflopSolveId: string;
  preflopNodeId?: string;
  preflopPath?: number[];
  board: string;
  parentSolveId?: string;
  parentPath?: string;
}

export interface SolveOutcome {
  solveId: string | null;
  configHash: string;
  state: string;
  reused: boolean | null;
  waitedMs: number;
  error: string | null;
  /** The solver queue position while the job is still pending; null once it runs or ends (and on a 200). */
  queuePos?: number | null;
  /** How many nodes the solve has locked, as the host said when it took the request; absent for an unlocked solve. */
  locks?: number | null;
}

/** Locks sent with a first solve (solve_board, solve_custom), and their prior-node scope. */
export interface FreshLocks { locks: ApiNodeLock[]; scope?: string }

/**
 * Raised before anything is started: the request carries locks this host would silently drop (a host from before
 * locks on the solve doors and lockFrom). Running it would spend a credit on a solve without them.
 */
export class LocksNotSupportedError extends Error {
  constructor() {
    super('This host does not take locks on this request yet (locks with a first solve, or lockFrom), so nothing was started and nothing was charged. Solve the tree first and use lock_and_solve on the result, with a strategy per node.');
    this.name = 'LocksNotSupportedError';
  }
}

/** Remembers per host connection that it echoed `locks`, so the free check runs once and not before every solve. */
export interface LockSupport { known: boolean }

/**
 * A host that knows the new lock fields echoes `locks` (the number of locked nodes) on a quote. One free quote
 * finds out before a credit is spent; a host that answers without it gets nothing started.
 */
async function ensureLocksAreTaken(client: Pick<CortexClient, 'post'>, url: string, body: object, support?: LockSupport): Promise<void> {
  if (support?.known) return;
  const q = await quote(client, url, body);
  if (typeof q.locks !== 'number') throw new LocksNotSupportedError();
  if (support) support.known = true;
}

const withLocks = (body: object, fresh?: FreshLocks): object =>
  fresh && fresh.locks.length > 0 ? { ...body, locks: fresh.locks, scope: fresh.scope ?? 'none' } : body;
const hasLocks = (fresh?: FreshLocks): boolean => !!fresh && fresh.locks.length > 0;
const copiesANode = (locks: ApiNodeLock[]): boolean => locks.some((l) => l.lockFrom !== undefined);

export interface PollDeps {
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

/**
 * POST the solve, then — on a 202 — poll `jobs/{hash}` at the server's `pollAfterMs` until done, failed or the
 * wait budget is spent. A 200 (library hit, or a solve that finished inline) returns at once. Errors the API
 * answers with a body (400/403/429/503) propagate as `CortexApiError` for the tool to report verbatim.
 */
export async function solveBoard(
  client: Pick<CortexClient, 'get' | 'post'>, request: SolveRequest, waitSeconds: number, deps: PollDeps,
  fresh?: FreshLocks, support?: LockSupport,
): Promise<SolveOutcome> {
  const body = withLocks(spotBody(request), fresh);
  if (hasLocks(fresh)) await ensureLocksAreTaken(client, postflopSolvesUrl, body, support);
  return runSolve(client, postflopSolvesUrl, body, waitSeconds, deps);
}

/** The custom door (viewer-parity WP-1): the same spot plus the viewer's config panel; omitted fields are the bundle's. */
export async function solveCustom(
  client: Pick<CortexClient, 'get' | 'post'>, request: SolveRequest, config: ApiSolveConfig, waitSeconds: number, deps: PollDeps,
  fresh?: FreshLocks, support?: LockSupport,
): Promise<SolveOutcome> {
  const body = withLocks({ ...spotBody(request), config }, fresh);
  if (hasLocks(fresh)) await ensureLocksAreTaken(client, customSolveUrl, body, support);
  return runSolve(client, customSolveUrl, body, waitSeconds, deps);
}

/** The locked door (viewer-parity WP-3): overrides per class / combo / `*` on a base solve, with the prior-node scope. */
export async function solveLocked(
  client: Pick<CortexClient, 'get' | 'post'>, baseSolveId: string, locks: ApiNodeLock[], scope: string, waitSeconds: number, deps: PollDeps,
  support?: LockSupport,
): Promise<SolveOutcome> {
  // An older host would drop lockFrom and lock the node at the base's own strategy instead.
  if (copiesANode(locks)) await ensureLocksAreTaken(client, lockedSolveUrl(baseSolveId), { locks, scope }, support);
  return runSolve(client, lockedSolveUrl(baseSolveId), { locks, scope }, waitSeconds, deps);
}

export interface ApiQuote {
  quote: boolean; configHash: string; exists: boolean; outcome: string; solveId: string | null; state: string | null;
  callClass: string; deepsolverCalls: number; credits: number; creditsRemaining: number | null;
  locks?: number;
}

/** The cost quote (`?quote=true`) of a solve door: what the call would cost and whether the solve exists; nothing runs. */
async function quote(client: Pick<CortexClient, 'post'>, url: string, body: object): Promise<ApiQuote> {
  return (await client.post<ApiQuote>(`${url}?quote=true`, body)).data;
}
/** A quote that carried locks the host did not echo priced a solve without them: say so instead of the price. */
function quoteTaken(q: ApiQuote, expectsEcho: boolean): ApiQuote {
  if (expectsEcho && typeof q.locks !== 'number') throw new LocksNotSupportedError();
  return q;
}
export const quoteBoard = async (client: Pick<CortexClient, 'post'>, request: SolveRequest, fresh?: FreshLocks): Promise<ApiQuote> =>
  quoteTaken(await quote(client, postflopSolvesUrl, withLocks(spotBody(request), fresh)), hasLocks(fresh));
export const quoteCustom = async (client: Pick<CortexClient, 'post'>, request: SolveRequest, config: ApiSolveConfig, fresh?: FreshLocks): Promise<ApiQuote> =>
  quoteTaken(await quote(client, customSolveUrl, withLocks({ ...spotBody(request), config }, fresh)), hasLocks(fresh));
export const quoteLocked = async (client: Pick<CortexClient, 'post'>, baseSolveId: string, locks: ApiNodeLock[], scope: string): Promise<ApiQuote> =>
  quoteTaken(await quote(client, lockedSolveUrl(baseSolveId), { locks, scope }), copiesANode(locks));

/** A quote for the transcript: exists or not, why, the credits it would cost and what is left. */
export function shapeQuote(q: ApiQuote): object {
  return lean({
    quote: true, exists: q.exists, outcome: q.outcome, credits: q.credits, creditsRemaining: q.creditsRemaining,
    solveId: q.solveId, state: q.state, configHash: q.configHash, locks: q.locks ?? null,
  });
}

function spotBody(request: SolveRequest): object {
  return {
    preflopSolveId: request.preflopSolveId,
    preflopNodeId: request.preflopNodeId ?? null,
    preflopPath: request.preflopPath ?? null,
    board: request.board,
    parentSolveId: request.parentSolveId ?? null,
    parentPath: request.parentPath ?? null,
  };
}

/** The longest a solve tool may be asked to wait for a scheduled solve. Longer jobs are polled by calling again. */
export const MAX_WAIT_SECONDS = 300;

async function runSolve(
  client: Pick<CortexClient, 'get' | 'post'>, url: string, body: object, waitSeconds: number, deps: PollDeps,
): Promise<SolveOutcome> {
  const started = deps.now();
  const res = await client.post<ApiSolved | ApiScheduled>(url, body);
  if (res.status === 200) {
    const solved = res.data as ApiSolved;
    return { solveId: solved.solveId, configHash: solved.configHash, state: solved.state, reused: solved.reused, waitedMs: 0, error: null, ...(typeof solved.locks === 'number' ? { locks: solved.locks } : {}) };
  }
  const scheduled = res.data as ApiScheduled;
  const first: ApiJob = { state: scheduled.state, solveId: null, error: null, queuePos: scheduled.queuePos };
  const out = await waitForJob(client, scheduled.configHash, first, scheduled.pollAfterMs, started, waitSeconds, deps);
  return typeof scheduled.locks === 'number' ? { ...out, locks: scheduled.locks } : out;
}

/** The poll interval when the server named none (a job read carries no `pollAfterMs`). */
const DEFAULT_POLL_MS = 2000;

const isTerminal = (state: string): boolean => state === 'done' || state === 'failed';

/**
 * The shared poll loop: read `jobs/{hash}` every `pollAfterMs` until the job is done or failed or the wait budget
 * is spent. The schema caps waitSeconds; the clamp keeps a direct caller honest too. The last sleep is cut to what
 * is left of the budget, so the loop never overshoots it by a whole poll interval.
 */
async function waitForJob(
  client: Pick<CortexClient, 'get'>, configHash: string, first: ApiJob, pollAfterMs: number | null,
  started: number, waitSeconds: number, deps: PollDeps,
): Promise<SolveOutcome> {
  const deadline = started + Math.min(waitSeconds, MAX_WAIT_SECONDS) * 1000;
  const every = Math.max(500, pollAfterMs || DEFAULT_POLL_MS);
  let last = first;
  while (!isTerminal(last.state) && deps.now() < deadline) {
    await deps.sleep(Math.min(every, deadline - deps.now()));
    last = await client.get<ApiJob>(jobUrl(configHash));
  }
  return {
    solveId: last.solveId,
    configHash,
    state: last.state,
    reused: last.state === 'done' ? false : null,
    waitedMs: deps.now() - started,
    error: last.state === 'failed' ? (last.error ?? 'solve failed') : null,
    queuePos: isTerminal(last.state) ? null : (last.queuePos ?? null),
  };
}

/**
 * `check_solve`: the state of a solve a solve tool scheduled, by its configHash — read once, then waited for up to
 * `waitSeconds` like the solve tools do. Never POSTs, so it spends neither a credit nor a solve token. An unknown
 * hash is the API's 404 `{ reason: "job" }`, propagated as `CortexApiError` for the tool to name.
 */
export async function pollJob(
  client: Pick<CortexClient, 'get'>, configHash: string, waitSeconds: number, deps: PollDeps,
): Promise<SolveOutcome> {
  const started = deps.now();
  const first = await client.get<ApiJob>(jobUrl(configHash));
  const out = await waitForJob(client, configHash, first, null, started, waitSeconds, deps);
  // Whether the solve was scheduled fresh is the solve tool's answer; a status read cannot tell.
  return { ...out, reused: null };
}

/**
 * What a solve tool or check_solve reports, with the viewer link once the solve exists. A solve still in flight
 * says how to follow it; the other states need no instruction.
 */
export function shapeSolveOutcome(out: SolveOutcome, line: Line | null): object {
  const inFlight = out.state !== 'done' && out.state !== 'failed';
  return lean({
    solveId: out.solveId,
    configHash: out.configHash,
    state: out.state,
    reused: out.reused,
    waitedSeconds: Math.round(out.waitedMs / 1000),
    queuePos: out.queuePos ?? null,
    locks: out.locks ?? null,
    cite: out.solveId && line ? postflopCite(line) : null,
    error: out.error,
    next: inFlight ? 'check_solve(configHash) waits for it; do not call the solve tool again' : null,
  });
}

export function isApiError(e: unknown): e is CortexApiError {
  return e instanceof CortexApiError;
}

// ---- your solves (solve-history plan WP-3) ----

export interface ApiSolveHistoryItem {
  jobId: string; configHash: string; state: string; solveId: string | null; board: string; street: string;
  preflopSolveId: string | null; preflopNodeId: string | null; lineage: { parentSolveId: string | null; parentPath: string | null } | null;
  betSizes: number[]; raiseSizes: number[]; pool: string | null; customRanges: boolean; hasLocks: boolean;
  createdAt: string | null; finishedAt: string | null; error: string | null; saved: boolean;
  /** Done solves on hosts with the keep: pinned, kept (until expiresAt) or sweep. */
  retention?: string | null; expiresAt?: string | null;
}
export interface ApiSolveHistory { solves: ApiSolveHistoryItem[]; nextBefore: string | null }

const minute = (iso: string | null): string | null => (iso ? `${iso.slice(0, 16)}Z` : null);

/**
 * `my_solves`: a page as a table, newest first. `configHash` is filled only for a solve still in flight (it is what
 * check_solve takes); `kind` is preconfigured, custom or locked; `keptUntil` is when an unsaved API solve's keep lapses; the sim and preflop spot of a solve come with
 * read_postflop_nodes(context: true).
 */
export function shapeSolveHistory(page: ApiSolveHistory): object {
  return lean({
    count: page.solves.length,
    ...toTable(page.solves, [
      ['solveId', (r) => r.solveId], ['state', (r) => r.state], ['board', (r) => r.board], ['street', (r) => r.street],
      ['kind', (r) => (r.hasLocks ? 'locked' : r.pool === 'customized' || r.customRanges ? 'custom' : r.pool === 'preconfigured' ? 'preconfigured' : null)],
      ['saved', (r) => (r.saved ? true : null)],
      ['keptUntil', (r) => (r.retention === 'kept' ? minute(r.expiresAt ?? null) : null)],
      ['createdAt', (r) => minute(r.createdAt)],
      ['parentSolveId', (r) => r.lineage?.parentSolveId], ['leaf', (r) => r.lineage?.parentPath],
      ['betSizes', (r) => r.betSizes], ['raiseSizes', (r) => r.raiseSizes],
      ['error', (r) => r.error],
      ['configHash', (r) => (r.state === 'done' || r.state === 'failed' ? null : r.configHash)],
    ]),
    nextBefore: page.nextBefore,
  });
}
