// Pure helpers: the API's JSON → what an agent should read. Kept free of I/O so `node --test` pins them
// with a fake fetch. Numbers are rounded for the transcript (the API keeps full precision); every tool result
// carries the sim id and the path so the agent can cite the node (`?s=<sim>&p=<path>` opens it in the viewer).

export interface ApiSim {
  id: string; name: string; playerCount: number; bigBlindChips: number; stacksBb: number[]; anteBb: number;
  site: string; game: string; solveType: string; coverage: string; rfiSize: string; coldCalls: string;
  sizings: string; rakeLabel: string; tags: string[]; isPremium: boolean; isOwn: boolean; hasInterpretations: boolean; isRetired?: boolean;
  rakePct?: number; rakeCapBb?: number; solverVersion?: string | null; solvedAt?: string | null;
}
export interface ApiAction { index: number; type: string; amountBb: number; isTerminal: boolean; frequency: number }
export interface ApiLineStep { seat: number; seatLabel: string; type: string; amountBb: number }
export interface ApiClass {
  hand: string; weight: number; frequencies: number[]; evBb: number[]; bestEvBb: number; equity: number; reach: number;
}
export interface ApiNode {
  nodeId: string; path: number[]; actingSeat: number; seatLabel: string; playerCount: number; bigBlindChips: number;
  line: ApiLineStep[]; actions: ApiAction[]; classes: ApiClass[];
  terminal: { roundClosingActionIndex: number | null; isCall: boolean };
}
export interface ApiSimDetail { sim: ApiSim; root: ApiNode }
export interface ApiRange { path: number[]; action: ApiAction; weighted: string; text: string; entries: { combo: string; frequency: string }[] }

export const r4 = (x: number): number => Math.round(x * 10_000) / 10_000;
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

/** Share-URL path grammar: comma-separated indices, empty for the root. */
export function pathParam(path: number[]): string {
  if (!path.every((i) => Number.isInteger(i) && i >= 0)) throw new Error('path must be non-negative integer action indices');
  return path.join(',');
}

export function rangeUrl(simId: string, path: number[], action: number, weighted: boolean): string {
  const p = pathParam(path);
  return `/api/agent/v1/sims/${encodeURIComponent(simId)}/node/range?${p ? `p=${p}&` : ''}action=${action}${weighted ? '&weighted=reach' : ''}`;
}

export function describeAction(a: ApiAction): string {
  const amount = a.type === 'Fold' || a.type === 'Check' ? '' : ` ${a.amountBb}bb`;
  return `${a.index}: ${a.type}${amount} ${pct(a.frequency)}${a.isTerminal ? ' (ends preflop)' : ''}`;
}

/** Drops what says nothing: null, undefined, empty text and empty lists. `false` and 0 stay; they are answers. */
export function lean<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

export interface Table { columns: string[]; rows: unknown[][] }

/** A list as one header and row arrays: a field name is sent once, not once per row. A column no row fills is left out. */
export function toTable<T>(items: T[], columns: [string, (item: T) => unknown][]): Table {
  const cells = items.map((item) => columns.map(([, get]) => get(item) ?? null));
  const used = columns.map((_, i) => cells.some((row) => row[i] !== null && row[i] !== '' && !(Array.isArray(row[i]) && (row[i] as unknown[]).length === 0)));
  return {
    columns: columns.filter((_, i) => used[i]).map(([name]) => name),
    rows: cells.map((row) => row.filter((_, i) => used[i])),
  };
}

/** Flags that are set, as one short text ("premium,own"); nothing when none is. */
const flags = (o: Record<string, boolean | undefined>): string | null => Object.entries(o).filter(([, on]) => on === true).map(([k]) => k).join(',') || null;

/** `list_sims`: the catalog as a table. `flags` names what is set: premium, own, insights, retired. */
export function shapeSims(sims: ApiSim[]): object {
  return {
    count: sims.length,
    ...toTable(sims, [
      ['id', (s) => s.id], ['name', (s) => s.name], ['players', (s) => s.playerCount], ['stackBb', (s) => s.stacksBb[0]],
      ['anteBb', (s) => s.anteBb || null], ['site', (s) => s.site], ['game', (s) => s.game], ['type', (s) => s.solveType],
      ['coverage', (s) => s.coverage], ['rfiSize', (s) => s.rfiSize], ['coldCalls', (s) => s.coldCalls], ['sizings', (s) => s.sizings],
      ['rake', (s) => s.rakeLabel], ['rakePct', (s) => s.rakePct ?? null], ['rakeCapBb', (s) => s.rakeCapBb || null],
      ['solver', (s) => s.solverVersion ?? null], ['solvedAt', (s) => s.solvedAt?.slice(0, 10) ?? null], ['tags', (s) => s.tags],
      ['flags', (s) => flags({ premium: s.isPremium, own: s.isOwn, insights: s.hasInterpretations, retired: s.isRetired === true })],
    ]),
  };
}

// ---- the preflop bulk read (GET sims/{id}/nodes) ----

export interface ApiPreflopNodeItem {
  path: number[]; nodeId: string; seatLabel: string; line: string[];
  actions: { index: number; label: string; frequency: number; isTerminal: boolean }[];
  evBb?: number; equity?: number; roundClosingActionIndex?: number; cite: string;
  classes?: object[]; combos?: object[]; table?: { columns: string[]; rows: (string | number | null)[][] };
}
export interface ApiPreflopNodes {
  simId: string; playerCount: number; bigBlindChips: number; view: string; fields: string[]; format: string;
  matched: number; nodes: ApiPreflopNodeItem[]; next: string | null;
}

export interface PreflopNodesQuery {
  /** Several nodes by index path; [] is the root. */
  paths?: number[][];
  /** Or a subtree: this node and the nodes up to `depth` actions below it. */
  under?: number[]; depth?: number;
  /** Or the starting node in words ("CO raise 2.5, BTN call"), in place of under. */
  line?: string;
  view?: string; fields?: string[]; hands?: string[]; format?: string; after?: string; limit?: number;
  sort?: string; top?: number; mixed?: boolean;
}

const rootOr = (path: number[]): string => (path.length === 0 ? 'root' : pathParam(path));

/** `GET sims/{id}/nodes`: only what was given goes on the wire; the root is written `root`. */
export function preflopNodesUrl(simId: string, query: PreflopNodesQuery = {}): string {
  const q: string[] = [];
  if (query.paths && query.paths.length > 0) q.push(`paths=${query.paths.map(rootOr).join(';')}`);
  if (query.under && query.under.length > 0) q.push(`under=${pathParam(query.under)}`);
  if (query.line) q.push(`line=${encodeURIComponent(query.line)}`);
  if (query.depth !== undefined) q.push(`depth=${query.depth}`);
  if (query.view) q.push(`view=${query.view}`);
  if (query.fields && query.fields.length > 0) q.push(`fields=${query.fields.join(',')}`);
  if (query.hands && query.hands.length > 0) q.push(`hands=${query.hands.map(encodeURIComponent).join(',')}`);
  if (query.format) q.push(`format=${query.format}`);
  if (query.sort) q.push(`sort=${query.sort}`);
  if (query.top !== undefined) q.push(`top=${query.top}`);
  if (query.mixed) q.push('mixed=true');
  if (query.after) q.push(`after=${query.after}`);
  if (query.limit !== undefined) q.push(`limit=${query.limit}`);
  return `/api/agent/v1/sims/${encodeURIComponent(simId)}/nodes${q.length > 0 ? `?${q.join('&')}` : ''}`;
}

/** One preflop node as an agent reads it; an action's index is its position in `actions`. */
export function shapePreflopNodeItem(node: ApiPreflopNodeItem, withCite = true): object {
  return {
    path: node.path,
    actingSeat: node.seatLabel,
    line: node.line,
    actions: node.actions.map((a) => ({ label: a.label, freq: a.frequency, ...(a.isTerminal ? { ends: true } : {}) })),
    ...(node.evBb !== undefined ? { evBb: node.evBb } : {}),
    ...(node.equity !== undefined ? { equity: node.equity } : {}),
    ...(node.roundClosingActionIndex !== undefined ? { roundClosingAction: node.roundClosingActionIndex } : {}),
    ...(withCite ? { cite: node.cite } : {}),
    ...(node.classes ? { classes: node.classes } : {}),
    ...(node.combos ? { combos: node.combos } : {}),
    ...(node.table ? { table: node.table } : {}),
  };
}

/**
 * `read_preflop_nodes`: a page of nodes. One node carries its own viewer link; several share `cite`, the sim's
 * link, to which a node adds `&p=` and its path joined by commas (a link per node repeated the same URL).
 */
export function shapePreflopNodes(page: ApiPreflopNodes): object {
  const single = page.nodes.length === 1;
  const base = page.nodes[0]?.cite.replace(/&p=[^&]*$/, '');
  return {
    sim: page.simId,
    players: page.playerCount,
    ...(!single && base ? { cite: base } : {}),
    matched: page.matched,
    nodes: page.nodes.map((n) => shapePreflopNodeItem(n, single)),
    ...(page.next ? { next: page.next } : {}),
  };
}

export function shapeRange(simId: string, data: ApiRange): object {
  return {
    sim: simId, path: data.path, action: describeAction(data.action), weighted: data.weighted,
    combos: data.entries.length,
    text: data.text,
  };
}
