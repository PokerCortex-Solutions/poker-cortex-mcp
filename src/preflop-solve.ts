import { CortexApiError, type CortexClient } from './cortex-client.js';
import { lean, toTable } from './shaping.js';
// The preflop solver beta (PREFLOPSOL-2): URLs, the request body, the wait loop and the shaping of what an agent
// reads. A closed beta: the routes answer 404 `preflop-beta` to an account that is no tester. Free of credits; the
// host counts a daily allowance and runs one solve per account at a time. I/O is injected, as in postflop.ts.

export interface ApiPreflopSolve {
  id: string; name: string; state: string; error: string | null; iteration: number | null; decisionNodes: number | null;
  engineVersion: string | null; createdAt: string | null; simId: string | null; cite: string | null;
}
export interface ApiPreflopStartSim {
  id: string; name: string; players: number; stackBb: number; anteBb: number; rakePct: number; rakeCapBb: number; rakePreflop3BetPots: boolean;
}
export interface ApiPreflopSolves {
  beta: { open: boolean; lastDay: string | null; rateAt: string };
  allowance: { usedToday: number; dailyLimit: number; running: number; maxRunning: number };
  limits: {
    stackMinBb: number; stackMaxBb: number; anteMaxBb: number; rakePctMax: number; rakeCapMaxBb: number; maxDecisionNodes: number;
    free: {
      enabled: boolean; seatsMin: number; seatsMax: number; sizesMax: number; openMinBb: number; openMaxBb: number;
      raiseMultMin: number; raiseMultMax: number; maxRaisesMin: number; maxRaisesMax: number;
    };
  };
  startFrom: ApiPreflopStartSim[];
  solves: ApiPreflopSolve[];
}

export interface PreflopSolveArgs {
  simId?: string; stackBb?: number; anteBb?: number; rakePct?: number; rakeCapBb?: number; noFlopNoDrop?: boolean;
  rakePreflop3BetPots?: boolean; seats?: number; openSizesBb?: number[]; raiseMults?: number[]; maxRaises?: number;
}

export const preflopSolvesUrl = '/api/agent/v1/preflop/solves';
export const preflopSolveUrl = (id: string): string => `${preflopSolvesUrl}/${encodeURIComponent(id)}`;

/** How often a running solve is asked for: a preflop solve takes seconds to a few minutes. */
export const PREFLOP_POLL_MS = 3_000;

const RATE = 'It is a beta engine: say so, and ask the user to rate the sim on the site (/beta/preflop-solver).';

/** The body of a start: only what the caller named, so the host fills a library sim's own table for the rest. */
export function preflopSolveBody(a: PreflopSolveArgs): object {
  return lean({
    simId: a.simId, stackBb: a.stackBb, anteBb: a.anteBb, rakePct: a.rakePct, rakeCapBb: a.rakeCapBb,
    noFlopNoDrop: a.noFlopNoDrop, rakePreflop3BetPots: a.rakePreflop3BetPots,
    seats: a.seats, openSizesBb: a.openSizesBb, raiseMults: a.raiseMults, maxRaises: a.maxRaises,
  });
}

export interface PreflopWaitDeps { sleep: (ms: number) => Promise<void>; now: () => number }
export interface PreflopOutcome { solve: ApiPreflopSolve; waitedMs: number }

const settled = (s: ApiPreflopSolve) => s.state === 'ready' || s.state === 'failed';

/** Reads the solve until it is ready or failed, or until `waitSeconds` are used up. `first` is a state already in hand. */
export async function waitForPreflopSolve(
  client: Pick<CortexClient, 'get'>, id: string, waitSeconds: number, deps: PreflopWaitDeps, first?: ApiPreflopSolve,
): Promise<PreflopOutcome> {
  const started = deps.now();
  let solve = first ?? await client.get<ApiPreflopSolve>(preflopSolveUrl(id));
  while (!settled(solve)) {
    const left = waitSeconds * 1000 - (deps.now() - started);
    if (left <= 0) break;
    await deps.sleep(Math.min(PREFLOP_POLL_MS, left));
    solve = await client.get<ApiPreflopSolve>(preflopSolveUrl(id));
  }
  return { solve, waitedMs: deps.now() - started };
}

/** POST the start, then wait for it like check_preflop_solve does. */
export async function startPreflopSolve(
  client: Pick<CortexClient, 'get' | 'post'>, args: PreflopSolveArgs, waitSeconds: number, deps: PreflopWaitDeps,
): Promise<PreflopOutcome> {
  const started = deps.now();
  const first = (await client.post<ApiPreflopSolve>(preflopSolvesUrl, preflopSolveBody(args))).data;
  if (waitSeconds <= 0) return { solve: first, waitedMs: 0 };
  const out = await waitForPreflopSolve(client, first.id, waitSeconds, deps, first);
  return { solve: out.solve, waitedMs: deps.now() - started };
}

/** One solve as the agent reads it: the sim id and viewer link once it is ready, else how to follow it. */
export function shapePreflopSolve(out: PreflopOutcome): object {
  const s = out.solve;
  const inFlight = !settled(s);
  return lean({
    solveId: s.id,
    name: s.name,
    state: s.state,
    waitedSeconds: Math.round(out.waitedMs / 1000),
    iteration: inFlight ? s.iteration : null,
    simId: s.simId,
    decisionNodes: s.decisionNodes,
    engine: s.engineVersion,
    cite: s.cite,
    error: s.error,
    next: inFlight ? 'check_preflop_solve(solveId) waits for it; do not call solve_preflop again'
      : s.state === 'ready' ? `Read it with open_sim / read_preflop_nodes (simId). ${RATE}`
        : null,
  });
}

/** check_preflop_solve without an id: the standing, the limits, what a solve may start from, the caller's solves. */
export function shapePreflopSolves(page: ApiPreflopSolves): object {
  const f = page.limits.free;
  return lean({
    beta: lean({ open: page.beta.open, lastDay: page.beta.lastDay, rateAt: page.beta.rateAt }),
    allowance: {
      usedToday: page.allowance.usedToday, dailyLimit: page.allowance.dailyLimit,
      running: page.allowance.running, maxRunning: page.allowance.maxRunning,
    },
    limits: {
      stackBb: [page.limits.stackMinBb, page.limits.stackMaxBb],
      anteMaxBb: page.limits.anteMaxBb,
      rakePctMax: page.limits.rakePctMax,
      rakeCapMaxBb: page.limits.rakeCapMaxBb,
      maxDecisionNodes: page.limits.maxDecisionNodes,
      free: f.enabled
        ? {
            seats: [f.seatsMin, f.seatsMax], sizesPerList: f.sizesMax, openSizesBb: [f.openMinBb, f.openMaxBb],
            raiseMults: [f.raiseMultMin, f.raiseMultMax], maxRaises: [f.maxRaisesMin, f.maxRaisesMax],
          }
        : 'off',
    },
    startFrom: toTable(page.startFrom, [
      ['simId', (s) => s.id], ['name', (s) => s.name], ['players', (s) => s.players], ['stackBb', (s) => s.stackBb],
      ['anteBb', (s) => s.anteBb], ['rakePct', (s) => s.rakePct], ['rakeCapBb', (s) => s.rakeCapBb],
      ['rakePreflop3BetPots', (s) => s.rakePreflop3BetPots],
    ]),
    solves: toTable(page.solves, [
      ['solveId', (s) => s.id], ['name', (s) => s.name], ['state', (s) => s.state], ['simId', (s) => s.simId],
      ['decisionNodes', (s) => s.decisionNodes], ['createdAt', (s) => s.createdAt], ['error', (s) => s.error],
    ]),
    note: page.beta.open ? null : 'The beta has ended: solves are listed, none can be started.',
  });
}

export interface PreflopStop { stop: true; status: number; reason: string; retry: 'never' | 'whenChanged' | 'afterWait'; advice: string }

/**
 * The beta's own refusals as stops, so the agent reads what to do and does not loop. Null for anything else (the
 * shared failure handling takes it). The host's sentence travels in `advice`: it names the limit that was hit.
 */
export function preflopStopFor(err: unknown): PreflopStop | null {
  if (!(err instanceof CortexApiError)) return null;
  const said = typeof err.json?.message === 'string' ? err.json.message : '';
  const stop = (retry: PreflopStop['retry'], advice: string): PreflopStop =>
    ({ stop: true, status: err.status, reason: err.reason ?? 'refused', retry, advice: `${said} ${advice}`.trim() });
  switch (err.reason) {
    case 'preflop-beta':
      return stop('never', 'The preflop solver is a closed beta and this account is not one of its testers. Tell the user; do not retry.');
    case 'ended':
      return stop('never', 'Do not retry.');
    case 'busy':
      return stop('whenChanged', 'Follow the running solve with check_preflop_solve, then start the next one.');
    case 'daily-limit':
      return stop('afterWait', 'The count starts again at midnight UTC. Do not retry today.');
    case 'too-large':
      return stop('whenChanged', 'Make the tree smaller: fewer seats, fewer sizes or a lower maxRaises. The same call would be refused again.');
    case 'input':
    case 'sim':
      return err.status === 400 ? stop('whenChanged', 'Change the arguments; check_preflop_solve (no solveId) lists the limits and the sims a solve may start from.') : null;
    case 'unavailable':
      return stop('whenChanged', 'This host has no preflop solver set up. Tell the user; do not retry.');
    case 'solve':
      return stop('never', 'Use a solveId from solve_preflop or from check_preflop_solve without a solveId.');
    default:
      return null;
  }
}
