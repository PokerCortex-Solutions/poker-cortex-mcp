#!/usr/bin/env node
// poker-cortex-mcp — a stdio MCP server over the Cortex agent API: the preflop reads, the postflop catalog and reads,
// the three solve doors (solve_board, solve_custom, lock_and_solve — the only tools that can spend), the locks and
// arrival reads, the flop report, the user's saved ranges, presets and solves, check_solve for a scheduled solve's state,
// my_solves for every solve the user started, credit_history for what a billing period's credits went on and skills
// for the study workflows the host publishes.
// read_preflop_nodes, read_postflop_nodes and read_across_solves read many nodes in one call, in the shape the agent
// asks for. solve_preflop and check_preflop_solve are the preflop solver beta (testers only, free of credits):
// they are built but switched off (ServerOptions.preflopBeta) until the beta's API side is released.
// Twenty-five tools (twenty-two with CORTEX_READ_ONLY=1); see README.md.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { formatReport, isSetupFailure, runDoctor, setupStop, type DoctorReport } from './doctor.js';
import { z } from 'zod';
import { configFromEnv, CortexApiError, CortexClient, CortexTimeoutError, UnconfiguredClient, VERSION } from './cortex-client.js';
import { creditHistoryUrl, LowCreditCarrier, meUrl, shapeCapacity, shapeCreditHistory, stopFor, timeoutStop, type ApiCreditHistory, type ApiMe, type Stop } from './capacity.js';
import {
  preflopNodesUrl, rangeUrl, shapePreflopNodeItem, shapePreflopNodes, shapeRange, shapeSims,
  type ApiPreflopNodes, type ApiRange, type ApiSim, type ApiSimDetail,
} from './shaping.js';
import {
  arrivalUrl, GROUP_FEATURES, lineFromNodes, locksUrl, nodesGroupBody, nodesGroupUrl, nodesQueryBody, nodesQueryUrl, nodesUrl, postflopRangeUrl, reportEligibilityUrl, reportUrl,
  shapeArrival, shapeLocks, shapeNodes, shapeNodesGroup, shapeNodesQuery, shapePostflopRange, shapeReport, shapeSolveContext,
  LocksNotSupportedError, type LockSupport, pollJob, quoteBoard, quoteCustom, quoteLocked, shapeQuote, shapeSolveHistory, shapeSolveOutcome, shapeSpot, shapeSpots, shapeSpotsAcross, simsUrl, spotsAcrossUrl, solveBoard, solveHistoryUrl, solveCustom, solveLocked, solveUrl, spotUrl, spotsUrl,
  type ApiArrival, type ApiFlopReport, type ApiFlopReportEligibility, type ApiLocks, type ApiNodes, type ApiNodesGroup, type ApiNodesQuery, 
  type ApiPostflopRange, type ApiPostflopSolve, type ApiPostflopSpot, type ApiPostflopSpotSummary, type ApiPostflopSpotsPage,
  type ApiSolveConfig, type ApiSolveHistory, type Line,
  MAX_WAIT_SECONDS,
} from './postflop.js';
import {
  presetDefaultUrl, presetUrl, presetsUrl, savedRangeUrl, savedRangesUrl, savedSolveUrl, savedSolvesUrl,
  shapePreset, shapePresets, shapeSavedRange, shapeSavedRanges, shapeSavedSolve, shapeSavedSolves,
  type ApiSavedRange, type ApiSavedSolve, type ApiSizePreset,
} from './saved.js';
import { WelcomeCarrier, welcomeUrl, type ApiWelcome } from './welcome.js';
import {
  preflopSolvesUrl, preflopStopFor, shapePreflopSolve, shapePreflopSolves, startPreflopSolve, waitForPreflopSolve,
  type ApiPreflopSolves,
} from './preflop-solve.js';
import { NO_SKILLS, shapeSkill, shapeSkills, skillUrl, skillsUrl, type ApiSkill, type ApiSkills } from './skills.js';

const pathSchema = z.array(z.number().int().nonnegative()).default([])
  .describe('Preflop action indices from the sim root, e.g. [0, 2]; [] is the root');
const simSchema = z.string().describe('Sim id from list_sims');

/**
 * Sent once per session (the MCP `instructions`), so the tool descriptions do not each repeat the units, the shape
 * parameters and the spending rules. A client that does not show it still has a one-line description per parameter.
 */
export const INSTRUCTIONS = [
  'Poker Cortex: GTO solver data. Preflop: list_sims (filter it), open_sim, read_preflop_nodes (name a node by `line`, in words). Postflop: list_postflop_spots (across sims when no simId), open_postflop_spot, then read_postflop_nodes (one solve) or read_across_solves (the same nodes on many boards, or on every flop of a formation). Over many flops, group_combos sends totals per hand group, not rows per hand.',
  'Units: frequencies, weights and equity are fractions of 1; EV is in big blinds (postflop: net of the action\'s wager). On a node, evBb and equity are the acting player\'s range averages.',
  'Paths: a preflop path is action indices from the root ([] = root). A postflop node is a nativePath ("r:0" = root); every action carries `child`, the nativePath it leads to, and `ends: true` when that is a leaf. An action\'s index is its position in `actions`.',
  'Shape of the node readers: view "summary" (default; actions, frequencies, node EV, no per-hand rows), "classes" (a row per hand class) or "combos" (a row per combo). fields picks the row numbers (default freq, bestEv): freq and ev are per action in `actions` order; bestEv is the best response (each combo\'s best action), not what is played: playedEv is the EV of the strategy played, far lower in a locked node; weight is the class\'s weight over ALL its combos, board-blocked ones too, and liveCombos how many the board leaves; reach how often the player holds the hand here. hands limits the rows. format "table" (default) sends rows as arrays under `columns`, per-action columns named like "freq:Check"; "json" sends objects.',
  'Keep answers small: read many nodes in one call instead of one call per node, ask for summary first, then name fields and hands, and let the server pick rows with sort / top / mixed. A paged answer has `next`: pass it back as `after` with the same arguments; no `next` means that was all.',
  'Lists come as tables too: `columns` once, then `rows`. A field that is empty is left out, so a missing field means none.',
  'One solve is one street: set a turn\'s or river\'s sizes when you solve that street (parentSolveId).',
  'Spending: only solve_board, solve_custom and lock_and_solve can cost credits; everything else is free. On stop: true never loop; `retry` says when to call again. A solve still pending or running is followed with check_solve(configHash), never by calling the solve tool again.',
  'Study only: these tools are for study away from the table. Do not advise on a hand that is being played right now; say so and offer to review it afterwards.',
  'Start: call welcome once when a session starts and do what it says. A tool result may carry a `welcome` block instead: then greet the user as it says, after answering what they asked. Never start a solve as part of a greeting.',
  'Links: `cite` is the viewer link to give the user. A read of several nodes has one `cite` for the sim or solve; a node\'s own link is that plus "&p=" and its path joined by commas (preflop) or "&fp=" and its nativePath (a flop solve). read_across_solves may send `citePattern`: replace {solve} with a solve id.',
].join('\n');

/**
 * The `get_started` prompt (0.17.0): what a client that lists prompts offers a new user to click. It asks for the
 * same greeting the instructions describe for a first contact, so both ways in give the same answer.
 */
export const GET_STARTED = 'I have just connected PokerCortex. Call the welcome tool. In a few lines, tell me what you can do with it for my poker study '
  + 'and offer me the workflows it names, each with the one sentence I would say to start it. '
  + 'Call check_capacity and tell me how many solve credits I have. Do not start a solve yet.';

/** The tools that can cost credits: the ones a read-only server leaves out. */
const SPENDING_TOOLS = new Set(['solve_board', 'solve_custom', 'lock_and_solve']);

// Compact JSON: an agent pays for every character of a tool result, and indentation is most of a number table.
function text(data: object) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

/**
 * Every tool's failure. A refusal the API shaped as a STOP (402 credits, 429 inFlight / rateLimited, a
 * 503 that was already retried) comes back as a structured object with `stop: true` and advice, so the agent
 * reads what to do next (`retry`) instead of guessing; a dark host's 404 is named; anything else is the status and body.
 */
function plainFailure(err: unknown) {
  if (err instanceof CortexTimeoutError)
    return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(timeoutStop(err)) }] };
  if (err instanceof CortexApiError) {
    const stop = stopFor(err);
    if (stop) return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(stop) }] };
    if (err.status === 404 && err.reason === null && err.url === '/api/agent/v1/sims')
      return { isError: true, content: [{ type: 'text' as const, text: `404 ${err.url}: the host runs with the agent API switched off (AgentApi:Enabled=false). Nothing to retry.` }] };
    if (err.status === 401)
      return { isError: true, content: [{ type: 'text' as const, text: `401 ${err.url}: the token was refused (invalid, revoked or expired). Ask the user to mint a new one in Preferences → API access; do not retry.` }] };
    return { isError: true, content: [{ type: 'text' as const, text: `${err.status} ${err.url}: ${err.body}` }] };
  }
  return { isError: true, content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }] };
}

type ToolFailure = (err: unknown) => Promise<ReturnType<typeof plainFailure>>;

/**
 * The failure of a server's tools: a failure about the setup (no usable configuration, a refused token, an account
 * without access) is answered with the self-test's findings as a stop, so the agent can tell the user what to do;
 * everything else goes through the matrix above. A self-test that itself fails changes nothing: the plain answer stands.
 */
function failureWith(diagnose: () => Promise<DoctorReport>): ToolFailure {
  return async (err) => {
    if (isSetupFailure(err)) {
      try {
        const stop = setupStop(await diagnose(), err);
        if (stop) return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(stop) }] };
      } catch { /* the plain answer below */ }
    }
    return plainFailure(err);
  };
}

export interface ServerOptions {
  /** Leave out the three tools that can spend (solve_board, solve_custom, lock_and_solve). */
  readOnly?: boolean;
  /** Register solve_preflop and check_preflop_solve. Off: the preflop solver beta's API is not released yet
   *  (PREFLOPSOL-2). Nothing sets it outside the tests; switch the default on with the beta. */
  preflopBeta?: boolean;
  /** The self-test behind check_setup. Absent = the one over this process's environment. */
  diagnose?: () => Promise<DoctorReport>;
  /** Set when the server started without a usable configuration: the instructions lead with it. */
  setupProblem?: string;
}

export function buildServer(client: CortexClient, options: ServerOptions = {}): McpServer {
  const instructions = options.setupProblem
    ? `SETUP PROBLEM: this server started without a working configuration (${options.setupProblem}). No tool works until the user fixes it. Call check_setup and tell the user what it says to do.\n${INSTRUCTIONS}`
    : INSTRUCTIONS;
  const server = new McpServer({ name: 'poker-cortex-mcp', version: VERSION }, { instructions });
  const bad = (message: string) => ({ isError: true, content: [{ type: 'text' as const, text: message }] });

  const simFilter = {
    players: z.number().int().positive().optional().describe('Seats at the table'),
    stackBb: z.number().positive().optional().describe('Stack in big blinds'),
    site: z.string().optional(), type: z.string().optional().describe('Solve type, e.g. Cash'),
    rake: z.string().optional().describe('Rake label, e.g. NL50 or cEV'), coldCalls: z.string().optional().describe('Simple or Extended'),
    q: z.string().optional().describe('Text in the sim name or a tag'),
  };

  server.registerPrompt('get_started', {
    title: 'Get started with PokerCortex',
    description: 'What PokerCortex can do for your study, one workflow to try first, and your credits. Spends nothing.',
  }, () => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text: GET_STARTED } }] }));

  const diagnose = options.diagnose ?? (() => runDoctor());
  const failure = failureWith(diagnose);

  // The session greeting (0.18.0): one welcome call per process. Every tool registered below hands its result to
  // the carrier, so a greeting that is due reaches the agent on its first successful call whatever it asked.
  // The low-credit note (0.19.0): after a tool that can spend, see LowCreditCarrier.
  const lowCredit = new LowCreditCarrier(() => client.get<ApiMe>(meUrl));
  const carrier = new WelcomeCarrier(async () => (await client.post<ApiWelcome>(welcomeUrl, {})).data);
  const register = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  (server as unknown as { registerTool: unknown }).registerTool = (name: string, config: unknown, handler: (...a: unknown[]) => Promise<never>) =>
    register(name, config, name === 'check_setup' || name === 'welcome' ? handler : async (...a: unknown[]) => {
      carrier.begin();
      const result = await carrier.attach(await handler(...a));
      return SPENDING_TOOLS.has(name) ? lowCredit.attach(result) : result;
    });

  server.registerTool('welcome', {
    title: 'Welcome',
    description: 'The start of a session: says whether to greet the user (their first session, or back after a while) and names up to three workflows to offer them. Free. Call it once when a session starts, and when the user asks what they can do.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    try { return text(await carrier.ask()); } catch (e) {
      // A host from before the welcome has no such route: nothing to greet with, not an error.
      if (e instanceof CortexApiError && e.status === 404 && e.reason === null) return text({ greet: 'no', do: 'This host has no welcome yet. Call skills for the workflows.' });
      return failure(e);
    }
  });
  server.registerTool('check_setup', {
    title: 'Check setup',
    description: 'Self-test of the setup: Node, the token, the way to the host, whether the host accepts the token, its rights, this version. Each check says what was found and what the user should do when it fails. Free, changes nothing. Call it when calls fail for a reason that is not about one request (401, 403 access, every call timing out) or the user asks whether the setup works.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    try { return text(await diagnose()); } catch (e) { return failure(e); }
  });

  server.registerTool('check_capacity', {
    title: 'Check capacity',
    description: 'Your standing: account and tier, the token and its scopes, this billing period\'s API credits (allowance, used, remaining, reset date), the rate limits, solves in flight, and one line of advice. Call before the first solve of a session and after a 429 or 402.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    try { return text(shapeCapacity(await client.get<ApiMe>(meUrl))); } catch (e) { return failure(e); }
  });

  server.registerTool('list_sims', {
    title: 'List sims',
    description: 'The preflop sims the account can read: id, name, players, stack, site, type, tags, rake (% and cap), solver version and date. Call first to find a sim id; filter instead of reading the whole catalog.',
    inputSchema: simFilter,
    annotations: { readOnlyHint: true },
  }, async (filter) => {
    try { return text(shapeSims(await client.get<ApiSim[]>(simsUrl(filter)))); } catch (e) { return failure(e); }
  });

  // One set of shape parameters for the preflop and the postflop readers; the long form is in INSTRUCTIONS.
  const viewSchema = z.enum(['summary', 'classes', 'combos']).default('summary')
    .describe('summary: no per-hand rows (smallest); classes: a row per hand class; combos: a row per combo');
  const fieldsSchema = z.array(z.enum(['weight', 'liveCombos', 'freq', 'ev', 'bestEv', 'playedEv', 'equity', 'reach'])).optional()
    .describe('Numbers per row; default ["freq","bestEv"]');
  const handsSchema = z.array(z.string()).optional().describe('Only these hand classes, e.g. ["AKs","77"]');
  const formatSchema = z.enum(['table', 'json']).default('table').describe('table: rows as arrays under `columns` (smallest); json: objects');
  const afterSchema = z.string().optional().describe('`next` from the previous page');
  // Row selection on the server, so 169 classes are not pulled to find ten.
  const rowSelection = {
    sort: z.string().optional().describe('Order rows, largest first: weight, bestEv, playedEv, equity, reach, or an action by index ("freq:1")'),
    top: z.number().int().min(1).max(1326).optional().describe('Keep the first N rows'),
    mixed: z.boolean().optional().describe('Only hands that take two or more actions'),
  };

  server.registerTool('open_sim', {
    title: 'Open sim',
    description: 'One sim: its headline and a summary of the root node (first seat to act, actions, frequencies).',
    inputSchema: { simId: simSchema },
    annotations: { readOnlyHint: true },
  }, async ({ simId }) => {
    try {
      const [d, page] = await Promise.all([
        client.get<ApiSimDetail>(`/api/agent/v1/sims/${encodeURIComponent(simId)}`),
        client.get<ApiPreflopNodes>(preflopNodesUrl(simId, { paths: [[]] })),
      ]);
      return text({ sim: d.sim, root: page.nodes[0] ? shapePreflopNodeItem(page.nodes[0]) : null });
    } catch (e) { return failure(e); }
  });

  server.registerTool('read_preflop_nodes', {
    title: 'Read preflop nodes',
    description: 'Nodes of a sim\'s preflop tree in one call: one node by `line` (in words, no indices to guess), the nodes named in `paths`, or with `depth` one node and the nodes up to that many actions below it. Each node: who acts, the line into it, the actions with frequencies, node EV; per-hand rows with view "classes" or "combos". To walk deeper, append an action\'s index to the path.',
    inputSchema: {
      simId: simSchema,
      line: z.string().optional().describe('The node in words, e.g. "CO raise 2.5, BTN call": per step an optional seat, an action, an optional size in bb; folds before a named seat may be left out'),
      paths: z.array(z.array(z.number().int().nonnegative())).max(50).default([[]])
        .describe('Nodes as action indices from the root, e.g. [[], [0], [0, 2]]; default the root'),
      depth: z.number().int().min(0).max(3).default(0).describe('With line or one path: also the nodes up to this many actions below it'),
      view: viewSchema, fields: fieldsSchema, hands: handsSchema, format: formatSchema, ...rowSelection,
      limit: z.number().int().min(1).max(200).optional().describe('Nodes per page; default 50'),
      after: afterSchema,
    },
    annotations: { readOnlyHint: true },
  }, async ({ simId, line, paths, depth, view, fields, hands, format, sort, top, mixed, limit, after }) => {
    try {
      const shape = { view, fields, hands, format, sort, top, mixed, limit, after };
      if (line) return text(shapePreflopNodes(await client.get<ApiPreflopNodes>(preflopNodesUrl(simId, { line, depth, ...shape }))));
      if (depth > 0 && paths.length !== 1) return bad('depth needs exactly one path');
      const query = depth > 0 ? { under: paths[0], depth, ...shape } : { paths, ...shape };
      return text(shapePreflopNodes(await client.get<ApiPreflopNodes>(preflopNodesUrl(simId, query))));
    } catch (e) { return failure(e); }
  });

  const actionSchema = z.number().int().nonnegative().describe('Action index from the node\'s `actions`');

  server.registerTool('copy_range', {
    title: 'Copy range',
    description: 'The range string of one action at a node, as the viewer\'s Copy Range emits it ("AhKh: 0.907,…"), for pasting into other solvers. Give simId (preflop) or solveId (postflop). weighted multiplies by reach. Fold is never exported.',
    inputSchema: {
      simId: z.string().optional().describe('Preflop: the sim id'),
      solveId: z.string().optional().describe('Postflop: the solve id'),
      path: z.array(z.number().int().nonnegative()).default([]).describe('Action indices from the root (a postflop node read lists them as `path`); [] is the root'),
      action: actionSchema, weighted: z.boolean().default(false),
    },
    annotations: { readOnlyHint: true },
  }, async ({ simId, solveId, path, action, weighted }) => {
    try {
      if ((simId === undefined) === (solveId === undefined)) return bad('give exactly one of simId or solveId');
      if (simId !== undefined) return text(shapeRange(simId, await client.get<ApiRange>(rangeUrl(simId, path, action, weighted))));
      const line = await lineOf(solveId!);
      return text(shapePostflopRange(solveId!, await client.get<ApiPostflopRange>(postflopRangeUrl(solveId!, path, action, weighted)), line));
    } catch (e) { return failure(e); }
  });

  // ---- postflop ----

  const solveSchema = z.string().describe('Postflop solve id');

  // A solve's line (sim, preflop entry, flop → turn → river ids) is immutable, so it is resolved once per solve:
  // one small read of the root, which carries the line the server resolved (it used to take a solve detail per street).
  const lines = new Map<string, Promise<Line>>();
  const lineOf = (solveId: string) => {
    let pending = lines.get(solveId);
    if (!pending) {
      pending = client.get<ApiNodes>(nodesUrl(solveId, { p: [] })).then((page) => lineFromNodes(solveId, page));
      lines.set(solveId, pending);
      pending.catch(() => lines.delete(solveId));
    }
    return pending;
  };

  server.registerTool('list_postflop_spots', {
    title: 'List postflop spots',
    description: 'The presolved postflop formations: the preflop spot each enters the flop from (node id, path, line), pot type, and how many flops, turns and rivers the library holds. With simId: that sim\'s. Without: every sim you can open, in one call, narrowed by the filters. Call before solving to learn what already exists.',
    inputSchema: {
      simId: z.string().optional().describe('One sim; omit to search across sims'),
      ...simFilter,
      potType: z.enum(['srp', '3bet', '4bet']).optional(),
      line: z.string().optional().describe('Text the formation\'s line contains, e.g. "BTN"'),
      limit: z.number().int().min(1).max(200).optional().describe('Across sims: per page; default 50'),
      after: afterSchema,
    },
    annotations: { readOnlyHint: true },
  }, async ({ simId, ...across }) => {
    try {
      if (simId) return text(shapeSpots(simId, await client.get<ApiPostflopSpotSummary[]>(spotsUrl(simId))));
      return text(shapeSpotsAcross(await client.get<ApiPostflopSpotsPage>(spotsAcrossUrl(across))));
    } catch (e) { return failure(e); }
  });

  server.registerTool('open_postflop_spot', {
    title: 'Open postflop spot',
    description: 'One formation: seats, pot, stack, its presolved flops (solve id, classSize) and its turn and river counts.',
    inputSchema: {
      simId: simSchema,
      preflopNodeId: z.string().describe('From list_postflop_spots'),
      boards: z.array(z.string()).optional().describe('Only these flops, e.g. ["AsQc3d"]'),
      limit: z.number().int().positive().default(50).describe('Max flops'),
      ranges: z.boolean().default(false).describe('Add both starting ranges (large)'),
      continuations: z.boolean().default(false).describe('Add turns and rivers under these flops'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ simId, preflopNodeId, boards, limit, ranges, continuations }) => {
    try {
      const spot = await client.get<ApiPostflopSpot>(spotUrl(simId, preflopNodeId, { boards, limit, continuations }));
      return text(shapeSpot(spot, boards, limit, ranges, continuations));
    } catch (e) { return failure(e); }
  });

  server.registerTool('read_postflop_nodes', {
    title: 'Read postflop nodes',
    description: 'Nodes of one postflop solve in one call: the nodes named in `paths`, or without paths every decision node of the street, narrowed by under, depth and player. Each node: who acts, the actions with frequencies, node EV and equity; per-hand rows with view "classes" or "combos". context: true adds the solve\'s pot, stacks, lineage and the config it was built with (the shape solve_custom takes).',
    inputSchema: {
      solveId: solveSchema,
      paths: z.array(z.string()).max(200).optional().describe('nativePaths, e.g. ["r:0","r:0:c"]; omit for the whole street'),
      under: z.string().optional().describe('Whole street: only this node and below, e.g. r:0:c'),
      depth: z.number().int().nonnegative().optional().describe('Whole street: actions below the start; 1 = it and its children'),
      player: z.enum(['ip', 'oop']).optional().describe('Whole street: only nodes where this player acts'),
      context: z.boolean().default(false).describe('Add pot, stacks, lineage and config'),
      view: viewSchema, fields: fieldsSchema, hands: handsSchema, format: formatSchema, ...rowSelection,
      limit: z.number().int().min(1).max(500).optional().describe('Nodes per page; default 100'),
      after: afterSchema,
    },
    annotations: { readOnlyHint: true },
  }, async ({ solveId, paths, under, depth, player, context, view, fields, hands, format, sort, top, mixed, limit, after }) => {
    try {
      const read = client.get<ApiNodes>(nodesUrl(solveId, { paths, under, depth, player, view, fields, hands, format, sort, top, mixed, limit, after }));
      if (!context) return text(shapeNodes(await read));
      const [page, detail] = await Promise.all([read, client.get<ApiPostflopSolve>(solveUrl(solveId))]);
      return text({ ...shapeSolveContext(detail, page.cite), ...shapeNodes(page) });
    } catch (e) { return failure(e); }
  });

  server.registerTool('read_across_solves', {
    title: 'Read across solves',
    description: 'The same nodes on many boards in one call, for cross-board studies: name the solves, or a formation (simId + preflopNodeId) to read every presolved flop of it, up to 50 per page (`asked` is the total; while `next` is set, pass it as `after`). Each solve answers with status "ok" and its nodes, or "notFound", "busy", "unavailable" (ask again) or "tooLarge"; a path a solve\'s tree does not have is in its missingPaths.',
    inputSchema: {
      solveIds: z.array(z.string()).max(50).optional().describe('Up to 50 solve ids'),
      simId: z.string().optional().describe('With preflopNodeId: a formation, in place of solveIds'),
      preflopNodeId: z.string().optional(),
      boards: z.array(z.string()).optional().describe('Formation only: just these flops, e.g. ["AsQc3d"]'),
      paths: z.array(z.string()).max(20).optional().describe('nativePaths read in every solve; default the root'),
      view: viewSchema, fields: fieldsSchema, hands: handsSchema, format: formatSchema, ...rowSelection,
      after: afterSchema,
    },
    annotations: { readOnlyHint: true },
  }, async ({ solveIds, simId, preflopNodeId, boards, paths, view, fields, hands, format, sort, top, mixed, after }) => {
    try {
      const named = solveIds !== undefined && solveIds.length > 0;
      if (named === (simId !== undefined || preflopNodeId !== undefined) || (!named && (!simId || !preflopNodeId)))
        return bad('give solveIds, or a formation as simId and preflopNodeId');
      const target = named ? solveIds! : { simId: simId!, preflopNodeId: preflopNodeId!, boards };
      const res = await client.post<ApiNodesQuery>(nodesQueryUrl, nodesQueryBody(target, paths, { view, fields, hands, format, sort, top, mixed }, after));
      return text(shapeNodesQuery(res.data));
    } catch (e) { return failure(e); }
  });

  server.registerTool('group_combos', {
    title: 'Group combos across flops',
    description: 'One node on many flops, grouped on the server: the acting player\'s combos summed by up to three features, so a study over 50 or 200 flops is a short table. Per row: share of the range, freq:<action>, of:<action> (the row\'s part of everything that takes the action), ev. `matched` is all rows together, `total` the whole range. Flops not in the numbers are in skipped / failed. status "partial": call again with the same arguments.',
    inputSchema: {
      solveIds: z.array(z.string()).max(200).optional().describe('Flop solve ids, up to 200'),
      simId: z.string().optional().describe('With preflopNodeId: a formation, in place of solveIds'),
      preflopNodeId: z.string().optional(),
      boards: z.array(z.string()).optional().describe('Formation only: just these flops, e.g. ["AsQc3d"]'),
      path: z.string().optional().describe('The nativePath read on every flop; default the root "r:0"'),
      groupBy: z.array(z.enum(GROUP_FEATURES)).min(1).max(3).describe('1 to 3 features. madeHand, draw: the viewer\'s hand classes (top_pair, air, flush_draw, bdfd_one, no_draw ...). suitCase: flush_suit_two / _ace / _broadway / _low (cards of the suit 2+ flop cards share), suited_board_suit, suited_off_board, offsuit. backdoorFlush: two_cards, one_card, none. backdoorStraight: yes, no. overcards: 2, 1, 0. kicker: ace, broadway, low, none. Of the flop: flopSuits (rainbow, two_tone, monotone), flopPaired (unpaired, paired), flopHigh (ace_high, king_high, queen_high, low), flopBroadways (0 to 3). Shares are taken within the row\'s flop values.'),
      filter: z.record(z.string(), z.array(z.string())).optional().describe('Feature -> the values that count, e.g. {"madeHand":["air","ace_high","king_high"],"draw":["no_draw","bdsd","bdfd_one","bdfd_two"]}. A flop feature keeps or drops whole flops. A wrong value is refused with the list of valid ones'),
      weights: z.record(z.string(), z.number().positive()).optional().describe('Board or solve id -> weight; default 1 each'),
      actions: z.enum(['type', 'size']).optional().describe('type (default): all raise sizes are one column; size: one column per size'),
      equity: z.boolean().optional().describe('Add the equity column (slower: about 0.1 s per flop)'),
      foldTo: z.string().optional().describe('bet, raise or allin: adds oppFold, how often the opponent folds to that action with the row\'s own cards removed from their range; total.oppFold is the whole range\'s number'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ solveIds, simId, preflopNodeId, boards, path, groupBy, filter, weights, actions, equity, foldTo }) => {
    try {
      const named = solveIds !== undefined && solveIds.length > 0;
      if (named === (simId !== undefined || preflopNodeId !== undefined) || (!named && (!simId || !preflopNodeId)))
        return bad('give solveIds, or a formation as simId and preflopNodeId');
      const target = named ? solveIds! : { simId: simId!, preflopNodeId: preflopNodeId!, boards };
      const res = await client.post<ApiNodesGroup>(nodesGroupUrl, nodesGroupBody(target, { path, groupBy, filter, weights, actions, equity, foldTo }));
      return text(shapeNodesGroup(res.data));
    } catch (e) { return failure(e); }
  });

  server.registerTool('check_solve', {
    title: 'Check solve',
    description: 'The state of a scheduled solve by its configHash: pending or running (with the queue position), done (with the solveId and viewer link) or failed (with the error; the credit was given back). Waits up to waitSeconds. Never schedules or spends.',
    inputSchema: {
      configHash: z.string().min(1).describe('From a solve tool\'s result or my_solves'),
      waitSeconds: z.number().int().nonnegative().max(MAX_WAIT_SECONDS).default(90).describe('0 reads the state once'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ configHash, waitSeconds }) => {
    try {
      const out = await pollJob(client, configHash, waitSeconds, { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now });
      const line = out.solveId ? await lineOf(out.solveId) : null;
      return text(shapeSolveOutcome(out, line));
    } catch (e) {
      if (e instanceof CortexApiError && e.status === 404 && e.reason === 'job')
        return bad(`No solve has configHash ${configHash}. Use the configHash exactly as a solve tool returned it; do not retry with the same value.`);
      return failure(e);
    }
  });

  if (!options.readOnly) registerSolveTools(server, client, lineOf, failure);

  // ---- the preflop solver beta (PREFLOPSOL-2): a closed beta, free of credits ----
  const preflopWait = { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now: Date.now };
  const preflopFailure = (e: unknown) => {
    const stop = preflopStopFor(e);
    return stop ? { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(stop) }] } : failure(e);
  };

  if (options.preflopBeta) server.registerTool('check_preflop_solve', {
    title: 'Check preflop solve',
    description: 'Preflop solver beta (testers only). With solveId: a preflop solve\'s state (queued, solving, ready with simId and link, failed); waits up to waitSeconds. Without: your allowance, the limits, the sims a solve may start from (startFrom) and your solves.',
    inputSchema: {
      solveId: z.string().optional().describe('From solve_preflop'),
      waitSeconds: z.number().int().nonnegative().max(MAX_WAIT_SECONDS).default(90),
    },
    annotations: { readOnlyHint: true },
  }, async ({ solveId, waitSeconds }) => {
    try {
      if (!solveId) return text(shapePreflopSolves(await client.get<ApiPreflopSolves>(preflopSolvesUrl)));
      return text(shapePreflopSolve(await waitForPreflopSolve(client, solveId, waitSeconds, preflopWait)));
    } catch (e) { return preflopFailure(e); }
  });

  if (options.preflopBeta && !options.readOnly) {
    server.registerTool('solve_preflop', {
      title: 'Solve preflop',
      description: 'Preflop solver beta (testers only): solve a preflop game on our own new engine. Free of credits; daily allowance, one at a time. Either simId (from check_preflop_solve: that sim\'s tree with your stack, ante or rake; left out = the sim\'s own) or a free configuration (seats, stackBb, openSizesBb, raiseMults, maxRaises). Ready: a sim of the user, read by simId.',
      inputSchema: {
        simId: z.string().optional(),
        stackBb: z.number().positive().optional().describe('Per seat, ante included'),
        anteBb: z.number().nonnegative().optional(),
        rakePct: z.number().nonnegative().optional().describe('Percent of the pot'),
        rakeCapBb: z.number().nonnegative().optional(),
        noFlopNoDrop: z.boolean().optional().describe('Default true'),
        rakePreflop3BetPots: z.boolean().optional().describe('3-bet pots pay rake before the flop'),
        seats: z.number().int().optional(),
        openSizesBb: z.array(z.number().positive()).optional(),
        raiseMults: z.array(z.number().positive()).optional().describe('3-bet and later, as multiples of the raise before'),
        maxRaises: z.number().int().optional().describe('Raise cap, the open counted'),
        waitSeconds: z.number().int().nonnegative().max(MAX_WAIT_SECONDS).default(90),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async ({ waitSeconds, ...args }) => {
      try {
        if (!args.simId && args.seats === undefined)
          return bad('Name a simId (check_preflop_solve without a solveId lists them under startFrom) or describe a free configuration with seats, stackBb, openSizesBb, raiseMults and maxRaises.');
        return text(shapePreflopSolve(await startPreflopSolve(client, args, waitSeconds, preflopWait)));
      } catch (e) { return preflopFailure(e); }
    });
  }

  server.registerTool('read_locks', {
    title: 'Read locks',
    description: 'The locks a solve was built with: per locked node its action labels and per-class rows. hasLocks: false for an unlocked solve.',
    inputSchema: { solveId: solveSchema, combos: z.boolean().default(false).describe('Add the raw 1326-column matrix') },
    annotations: { readOnlyHint: true },
  }, async ({ solveId, combos }) => {
    try {
      const line = await lineOf(solveId);
      return text(shapeLocks(solveId, await client.get<ApiLocks>(locksUrl(solveId, combos)), line));
    } catch (e) { return failure(e); }
  });

  server.registerTool('arrival_ranges', {
    title: 'Arrival ranges',
    description: 'What a turn or river dealt off a street-end leaf of this solve would start from: both players\' ranges as class weights, pot and effective stack at the leaf. Read it before spending a credit on the next street; it is what oopRangeEdits / ipRangeEdits edit.',
    inputSchema: {
      solveId: solveSchema,
      leaf: z.string().describe('A street-end leaf, e.g. r:0:c:c'),
      text: z.boolean().default(false).describe('Add each range as a Copy Range string of every combo (large)'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ solveId, leaf, text: withText }) => {
    try {
      const line = await lineOf(solveId);
      return text(shapeArrival(await client.get<ApiArrival>(arrivalUrl(solveId, leaf)), line, withText));
    } catch (e) { return failure(e); }
  });

  server.registerTool('read_flop_report', {
    title: 'Read flop report',
    description: 'How the acting player plays each action at a node across every presolved flop of the solve\'s formation (one row per flop plus the overall row), with the write-up when one exists. status "none": no report was generated. Core and Pro plans.',
    inputSchema: {
      solveId: solveSchema,
      path: z.string().default('r:0').describe('The node\'s nativePath'),
      eligibilityOnly: z.boolean().default(false).describe('Only ask whether the formation can have a report'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ solveId, path, eligibilityOnly }) => {
    try {
      if (eligibilityOnly) return text(await client.get<ApiFlopReportEligibility>(reportEligibilityUrl(solveId)));
      return text(shapeReport(await client.get<ApiFlopReport>(reportUrl(solveId, path))));
    } catch (e) { return failure(e); }
  });

  // ---- saved ranges, size presets, saved solves (the viewer's libraries and pins) ----

  server.registerTool('saved_ranges', {
    title: 'Saved ranges',
    description: 'Your saved ranges (the viewer\'s range library). list; save with name and notation ("QQ+, AKs, 77:0.5"; an existing name is overwritten); delete with id. Usable in solve_custom by name. Writes need the solve scope.',
    inputSchema: {
      action: z.enum(['list', 'save', 'delete']),
      name: z.string().optional(), notation: z.string().optional(),
      position: z.string().optional().describe('Optional label'), potType: z.string().optional().describe('Optional label'),
      id: z.string().optional().describe('For delete'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ action, name, notation, position, potType, id }) => {
    try {
      if (action === 'list') return text(shapeSavedRanges(await client.get<ApiSavedRange[]>(savedRangesUrl)));
      if (action === 'save') {
        if (!name || !notation) return { isError: true, content: [{ type: 'text' as const, text: 'save needs name and notation' }] };
        return text(shapeSavedRange((await client.post<ApiSavedRange>(savedRangesUrl, { name, notation, position: position ?? null, potType: potType ?? null })).data));
      }
      if (!id) return { isError: true, content: [{ type: 'text' as const, text: 'delete needs the range id' }] };
      await client.delete(savedRangeUrl(id));
      return text({ deleted: id });
    } catch (e) { return failure(e); }
  });

  server.registerTool('size_presets', {
    title: 'Size presets',
    description: 'Your saved bet and raise size lists. list; save with name, row, sizes; set_default / clear_default / delete with id. Usable in solve_custom by name. Writes need the solve scope.',
    inputSchema: {
      action: z.enum(['list', 'save', 'set_default', 'clear_default', 'delete']),
      name: z.string().optional(), row: z.enum(['bets', 'raises']).optional(),
      sizes: z.array(z.number().positive()).optional().describe('Pot fractions'),
      street: z.string().optional(), side: z.string().optional(),
      setDefault: z.boolean().default(false).describe('Make it the auto-apply default of its row kind'),
      id: z.string().optional().describe('For set_default / clear_default / delete'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ action, name, row, sizes, street, side, setDefault, id }) => {
    try {
      if (action === 'list') return text(shapePresets(await client.get<ApiSizePreset[]>(presetsUrl)));
      if (action === 'save') {
        if (!name || !row || !sizes) return { isError: true, content: [{ type: 'text' as const, text: 'save needs name, row and sizes' }] };
        return text(shapePreset((await client.post<ApiSizePreset>(presetsUrl, { name, row, sizes, street: street ?? null, side: side ?? null, setDefault })).data));
      }
      if (!id) return { isError: true, content: [{ type: 'text' as const, text: `${action} needs the preset id` }] };
      if (action === 'set_default') { await client.post(presetDefaultUrl(id), undefined); return text({ id, isDefault: true }); }
      if (action === 'clear_default') { await client.delete(presetDefaultUrl(id)); return text({ id, isDefault: false }); }
      await client.delete(presetUrl(id));
      return text({ deleted: id });
    } catch (e) { return failure(e); }
  });

  server.registerTool('my_solves', {
    title: 'My solves',
    description: 'Every solve you started, in the viewer or through the API, newest first, in every state: done (with the solveId), pending or running (follow with check_solve), failed (with the error). A library board you only opened is not listed. Paged with nextBefore.',
    inputSchema: {
      limit: z.number().int().min(1).max(100).default(25),
      before: z.string().optional().describe('`nextBefore` from the previous page'),
      state: z.enum(['pending', 'running', 'done', 'failed']).optional().describe('Only solves in this state'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ limit, before, state }) => {
    try { return text(shapeSolveHistory(await client.get<ApiSolveHistory>(solveHistoryUrl({ limit, before, state })))); } catch (e) { return failure(e); }
  });

  server.registerTool('credit_history', {
    title: 'Credit history',
    description: 'What your API credits went on in one billing period: every charged solve with board, street, price and refund, the pack purchases and adjustments, and totals matching check_capacity. Free reads and reused solves are not listed; a refund counts in the period it happened in.',
    inputSchema: {
      period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'period is a day, yyyy-MM-dd, e.g. 2026-11-20').optional()
        .describe('Any day (yyyy-MM-dd) inside the billing period; default the current one'),
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month is yyyy-MM, e.g. 2026-11').optional()
        .describe('A calendar month (yyyy-MM) instead of a billing period'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ period, month }) => {
    try { return text(shapeCreditHistory(await client.get<ApiCreditHistory>(creditHistoryUrl(period, period ? null : month)))); } catch (e) { return failure(e); }
  });

  server.registerTool('skills', {
    title: 'Skills',
    description: 'Study workflows from PokerCortex: a whole task step by step. No name: the list. With a name: the steps, to follow as written. Free. Check the list before a study task (a review, a comparison, a report).',
    inputSchema: {
      name: z.string().max(64).optional().describe('A skill name from the list; omit for the list'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ name }) => {
    try {
      if (!name?.trim()) return text(shapeSkills(await client.get<ApiSkills>(skillsUrl)));
      return text(shapeSkill(await client.get<ApiSkill>(skillUrl(name))));
    } catch (e) {
      if (e instanceof CortexApiError && e.status === 404) {
        // A host from before skills has no such route (404 without a reason): an empty list, not an error.
        if (e.reason === null) return text(NO_SKILLS);
        if (e.reason === 'skill')
          return { isError: true, content: [{ type: 'text' as const, text: `There is no skill named "${name}". Call skills without a name for the list.` }] };
      }
      return failure(e);
    }
  });

  server.registerTool('saved_solves', {
    title: 'Saved solves',
    description: 'Your saved solves (the viewer\'s pins). list; save with solveId and an optional label; name with pinId, tag and note (omit to clear); forget with pinId. Writes need the solve scope.',
    inputSchema: {
      action: z.enum(['list', 'save', 'name', 'forget']),
      solveId: z.string().optional(), label: z.string().optional(),
      pinId: z.string().optional(), tag: z.string().optional(), note: z.string().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ action, solveId, label, pinId, tag, note }) => {
    try {
      if (action === 'list') return text(shapeSavedSolves(await client.get<ApiSavedSolve[]>(savedSolvesUrl)));
      if (action === 'save') {
        if (!solveId) return { isError: true, content: [{ type: 'text' as const, text: 'save needs the solveId' }] };
        return text(shapeSavedSolve((await client.post<ApiSavedSolve>(savedSolvesUrl, { solveId, label: label ?? null })).data));
      }
      if (!pinId) return { isError: true, content: [{ type: 'text' as const, text: `${action} needs the pinId from list` }] };
      if (action === 'name') { await client.put(savedSolveUrl(pinId), { tag: tag ?? null, note: note ?? null }); return text({ pinId, tag: tag ?? null, note: note ?? null }); }
      await client.delete(savedSolveUrl(pinId));
      return text({ forgotten: pinId });
    } catch (e) { return failure(e); }
  });

  return server;
}

/** The three tools that can spend. Left out of a read-only server. */
function registerSolveTools(server: McpServer, client: CortexClient, lineOf: (solveId: string) => Promise<Line>, failure: ToolFailure): void {
  const bad = (message: string) => ({ isError: true, content: [{ type: 'text' as const, text: message }] });
  const pollDeps = { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now: Date.now };
  const sizes = () => z.array(z.number().positive()).optional();
  const waitSchema = z.number().int().nonnegative().max(MAX_WAIT_SECONDS).default(90).describe('Seconds to wait; 0 returns the job at once');
  const spot = {
    simId: simSchema,
    board: z.string().describe('3 to 5 cards, e.g. AsQc3d'),
    preflopNodeId: z.string().optional().describe('The preflop spot, from list_postflop_spots'),
    preflopPath: z.array(z.number().int().nonnegative()).optional().describe('Or the preflop spot as action indices'),
    parentSolveId: z.string().optional().describe('Turn / river: the parent street\'s solve id'),
    parentPath: z.string().optional().describe('Turn / river: the parent\'s street-end leaf, e.g. r:0:c:c'),
  };
  const configSchema = z.object({
    betSizes: sizes().describe('IP bet sizes as pot fractions (0.33 = 33% pot)'),
    raiseSizes: sizes(),
    oopBetSizes: sizes().describe('Omit to mirror IP'),
    oopRaiseSizes: sizes(),
    ipAddAllIn: z.boolean().optional(), oopAddAllIn: z.boolean().optional(),
    ipGeo: z.boolean().optional().describe('Add geometric sizing to the bet row'), oopGeo: z.boolean().optional(),
    ipRaiseGeo: z.boolean().optional().describe('Geometric raise, flop/turn'),
    oopRaiseGeo: z.boolean().optional(),
    reraiseSizes: sizes().describe('IP sizes for a 3-bet and later raises; omit to use raiseSizes'),
    oopReraiseSizes: sizes(),
    iters: z.number().int().min(100).max(3000).optional(),
    allInThreshold: z.number().optional(), addAllInIfStackLtPotTimes: z.number().int().optional(), maxAllInDepth: z.number().int().optional(),
    mergeThresholdPct: z.number().int().min(0).max(100).optional().describe('Merge bet sizes closer than this percent'),
    ipSizingMode: z.enum(['best', 'bestlist']).optional().describe('best: the solver picks from Cortex\'s sizes; bestlist: from your rows (2+ each). 2 credits'),
    oopSizingMode: z.enum(['best', 'bestlist']).optional(),
    oopRange: z.string().optional().describe('Flop: starting range, e.g. "QQ+, AKs, 77:0.5"'), ipRange: z.string().optional(),
    potChips: z.number().int().positive().optional().describe('Flop: starting pot'), effectiveStackChips: z.number().int().positive().optional(),
    oopRangeEdits: z.string().optional().describe('Turn / river: per-class edits, e.g. "77:0,AKs:0.5"'), ipRangeEdits: z.string().optional(),
    oopRangeName: z.string().optional().describe('A saved range by name'), ipRangeName: z.string().optional(),
    betPreset: z.string().optional().describe('A saved size preset by name'), raisePreset: z.string().optional(),
  });
  // Not idempotentHint: a repeat with the same arguments dedups to the same solve, but it still spends a
  // throttle token and, once credits are enforced, can answer 402 — an agent must not retry it blindly.
  const spending = { readOnlyHint: false, destructiveHint: false };
  const oneSpot = 'name the preflop spot with exactly one of preflopNodeId or preflopPath';
  const quoteSchema = z.boolean().optional().describe('Only price it: runs nothing, free');
  const strategySchema = z.record(z.string(), z.array(z.number().nonnegative()));
  const lockFromSchema = z.object({
    solveId: z.string().describe('Copy the node from this solve (same board, or a suit-mirror flop)'),
    path: z.string().optional().describe('Its node; default: the lock\'s path'),
  }).optional().describe('Start the node from another solve\'s node (same number of actions); strategy then overrides on top');
  // Locks sent with a first solve: there is no solved tree to fill the unnamed hands from.
  const freshLocksSchema = z.array(z.object({
    path: z.string(),
    strategy: strategySchema.optional().describe('As in lock_and_solve; without lockFrom it must carry "*"'),
    lockFrom: lockFromSchema,
  })).max(8).optional().describe('Lock nodes of the new tree in this same run (no unlocked solve first). A lock copies a node of a solve you have (lockFrom) or carries "*" with one frequency per action. One that does not fit the tree fails the solve: the error names the node\'s actions and the credit comes back. Not with a sizing mode');
  const freshScopeSchema = z.enum(['none', 'player-prior', 'all-prior']).optional().describe('Prior scopes need lockFrom on every lock');
  const eachLockSaysWhat = 'each lock needs a strategy, a lockFrom, or both';
  const lockSupport: LockSupport = { known: false };
  const notTaken = (e: unknown) => (e instanceof LocksNotSupportedError ? bad(e.message) : null);

  server.registerTool('solve_board', {
    title: 'Solve board',
    description: 'Deal a flop, or a turn / river off a parent solve\'s street-end leaf, on the preconfigured sizing. A board the library holds answers at once (reused: true) and is free; any other board is scheduled on the solver and COSTS 1 CREDIT. quote: true prices it first; tell the user when a board was solved fresh.',
    inputSchema: { ...spot, waitSeconds: waitSchema, quote: quoteSchema },
    annotations: spending,
  }, async ({ simId, board, preflopNodeId, preflopPath, parentSolveId, parentPath, waitSeconds, quote }) => {
    try {
      if ((preflopNodeId === undefined) === (preflopPath === undefined)) return bad(oneSpot);
      if (quote) return text(shapeQuote(await quoteBoard(client, { preflopSolveId: simId, preflopNodeId, preflopPath, board, parentSolveId, parentPath })));
      const out = await solveBoard(client, { preflopSolveId: simId, preflopNodeId, preflopPath, board, parentSolveId, parentPath }, waitSeconds, pollDeps);
      const line = out.solveId ? await lineOf(out.solveId) : null;
      return text(shapeSolveOutcome(out, line));
    } catch (e) { return failure(e); }
  });

  server.registerTool('solve_custom', {
    title: 'Solve custom',
    description: 'Solve a board with your own config: sizes per player, all-in and geometric sizing, iterations, solver-picked sizing, custom ranges, pot and stack. Every config field is optional and defaults to the preconfigured one. COSTS 1 CREDIT per solver run (2 with a sizing mode, 0 when the solve exists); say so, or price it with quote: true. A solve\'s own config comes from read_postflop_nodes with context: true. locks: lock nodes in the same run.',
    inputSchema: { ...spot, config: configSchema.default({}), locks: freshLocksSchema, scope: freshScopeSchema, waitSeconds: waitSchema, quote: quoteSchema },
    annotations: spending,
  }, async ({ simId, board, preflopNodeId, preflopPath, parentSolveId, parentPath, config, locks, scope, waitSeconds, quote }) => {
    try {
      if ((preflopNodeId === undefined) === (preflopPath === undefined)) return bad(oneSpot);
      if (locks?.some((l) => !l.strategy && !l.lockFrom)) return bad(eachLockSaysWhat);
      const fresh = locks && locks.length > 0 ? { locks, scope } : undefined;
      if (quote) return text(shapeQuote(await quoteCustom(client, { preflopSolveId: simId, preflopNodeId, preflopPath, board, parentSolveId, parentPath }, config as ApiSolveConfig, fresh)));
      const out = await solveCustom(client, { preflopSolveId: simId, preflopNodeId, preflopPath, board, parentSolveId, parentPath }, config as ApiSolveConfig, waitSeconds, pollDeps, fresh, lockSupport);
      const line = out.solveId ? await lineOf(out.solveId) : null;
      return text(shapeSolveOutcome(out, line));
    } catch (e) { return notTaken(e) ?? failure(e); }
  });

  server.registerTool('lock_and_solve', {
    title: 'Lock nodes and solve',
    description: 'Node locking: fix what a player does at one or more nodes of an existing solve and re-solve the street around it. The result is a new solve; the base is untouched. COSTS 1 CREDIT (0 when that locked solve exists). scope "none" (default) fixes only the named nodes, so the rest of the tree adapts; "player-prior" also fixes that player\'s earlier decisions; "all-prior" fixes every earlier decision of the street, so upstream nodes will NOT change.',
    inputSchema: {
      solveId: z.string().describe('The base solve. For a tree not solved yet, send locks with solve_custom'),
      locks: z.array(z.object({
        path: z.string().describe('nativePath of a decision node, e.g. r:0:c'),
        strategy: strategySchema.optional()
          .describe('Hand class, combo or "*" (all) to one frequency per action in the node\'s order, e.g. {"AA":[0,1],"*":[0.5,0.5]}; unnamed combos keep their strategy, a combo wins over its class'),
        lockFrom: lockFromSchema,
      })).min(1).max(8),
      scope: z.enum(['none', 'player-prior', 'all-prior']).default('none'),
      waitSeconds: waitSchema,
      quote: quoteSchema,
    },
    annotations: spending,
  }, async ({ solveId, locks, scope, waitSeconds, quote }) => {
    try {
      if (locks.some((l) => !l.strategy && !l.lockFrom)) return bad(eachLockSaysWhat);
      if (quote) return text(shapeQuote(await quoteLocked(client, solveId, locks, scope)));
      const out = await solveLocked(client, solveId, locks, scope, waitSeconds, pollDeps, lockSupport);
      const line = out.solveId ? await lineOf(out.solveId) : null;
      return text(shapeSolveOutcome(out, line));
    } catch (e) { return notTaken(e) ?? failure(e); }
  });
}

/** `poker-cortex-mcp doctor [--json]`: the self-test for a person at a terminal. Exit code 1 when a check failed. */
async function doctor(args: string[]): Promise<void> {
  const report = await runDoctor();
  console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exitCode = report.ok ? 0 : 1;
}

/**
 * The client for this process's environment. A configuration that cannot be used does not stop the server: it
 * starts with a client that sends nothing, so the user's AI tool shows a connected server whose tools say what is
 * wrong, not a server that failed to start.
 */
export function clientFromEnv(env: NodeJS.ProcessEnv = process.env): { client: CortexClient; setupProblem?: string } {
  try {
    return { client: new CortexClient(configFromEnv(env)) };
  } catch (err) {
    const setupProblem = err instanceof Error ? err.message : String(err);
    return { client: new UnconfiguredClient(setupProblem), setupProblem };
  }
}

async function main(): Promise<void> {
  if (process.argv[2] === 'doctor') return doctor(process.argv.slice(3));
  const { client, setupProblem } = clientFromEnv();
  const server = buildServer(client, { readOnly: /^(1|true)$/i.test(process.env.CORTEX_READ_ONLY ?? ''), setupProblem });
  await server.connect(new StdioServerTransport());
  // stdout is the MCP channel; anything human goes to stderr.
  console.error(setupProblem
    ? `${setupProblem}\npoker-cortex-mcp: connected over stdio WITHOUT a working configuration; every tool answers with what to fix (run "poker-cortex-mcp doctor" for the same report)`
    : 'poker-cortex-mcp: connected over stdio');
}

// Run only when invoked directly. npm installs the `poker-cortex-mcp` bin as a symlink and node reports the
// resolved file in import.meta.url, so compare real paths or the global command silently does nothing.
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
