// check_capacity (GET /api/agent/v1/me) shaping, and the stop/retry matrix every tool's failure goes through.
import { CortexApiError, type CortexTimeoutError } from './cortex-client.js';
import { lean, toTable } from './shaping.js';

export const meUrl = '/api/agent/v1/me';

export interface ApiMe {
  user: { id: string; name: string; tier: string };
  token: { id: string; name: string; handle: string; scopes: string[]; unmetered: boolean; createdAtUtc: string; lastUsedAtUtc: string | null } | null;
  credits: { allowance: number | null; used: number; purchased?: number; remaining: number | null; resetsAtUtc: string; enforced: boolean; purchaseUrl?: string; lowBelow?: number };
  limits: { solveBurst: number; solveRefillMinutes: number; readPerMinute: number; inFlightCap: number; inFlightNow: number; ipPerMinute?: number };
  /** The viewer's solve pools. Only `hasPostflop` is read: API solves do not draw on the pools. */
  pools: { hasPostflop: boolean; preconfigured: ApiPool; customized: ApiPool } | null;
  /** This server's version as the host read it, and the newest the host hands out. Absent on an older host. */
  client?: { version: string | null; latest: string | null; updateAvailable: boolean; downloadUrl: string; retiresOn?: string } | null;
}

export interface ApiPool { remaining: number | null; cap: number | null; windowDays: number | null; exceeded: boolean }

/**
 * The low-credit note (0.19.0): when the account has fewer credits left than its plan's mark (`lowBelow`, set by the
 * host; a plan that cannot top up has none), one gentle suggestion with the top-up link. Null when credits are not
 * low, unlimited or already gone (an empty balance is answered by the 402 stop, which carries the link itself).
 */
export function lowCreditNote(me: ApiMe): { credits: object } | null {
  const c = me.credits;
  if (c.lowBelow === undefined || c.remaining === null || c.remaining <= 0 || c.remaining >= c.lowBelow) return null;
  const until = c.resetsAtUtc.slice(0, 10);
  const say = c.purchaseUrl
    ? `Tell the user once, in one friendly line, that ${c.remaining} solve credits are left until the reset on ${until}, and that if they want to keep going they can top up here: ${c.purchaseUrl} . Offer it, do not press, and do not bring it up again this session.`
    : `Tell the user once, in one friendly line, that ${c.remaining} solve credits are left until the reset on ${until}. Do not bring it up again this session.`;
  return { credits: lean({ low: true, remaining: c.remaining, resetsOn: until, topUp: c.purchaseUrl, say }) };
}

type NoteResult = { isError?: boolean; content: { type: 'text'; text: string }[] };

/**
 * Carries the low-credit note: after a tool that can spend has answered, the standing is read once more (free) and,
 * when it is below the mark, the note is appended to that result. At most one note per process; once it is out the
 * standing is not read again. A failed read changes nothing.
 */
export class LowCreditCarrier {
  private told = false;

  constructor(private readonly standing: () => Promise<ApiMe>) {}

  async attach<T extends NoteResult>(result: T): Promise<T> {
    if (this.told || result.isError) return result;
    try {
      const note = lowCreditNote(await this.standing());
      if (!note) return result;
      this.told = true;
      return { ...result, content: [...result.content, { type: 'text' as const, text: JSON.stringify(note) }] };
    } catch {
      return result;
    }
  }
}

/** What `check_capacity` reports: the standing plus one line of advice an agent can act on before spending. */
export function shapeCapacity(me: ApiMe): object {
  const credits = me.credits;
  const unlimited = credits.allowance === null;
  const exhausted = !unlimited && (credits.remaining ?? 0) <= 0;
  const inFlightFree = Math.max(0, me.limits.inFlightCap - me.limits.inFlightNow);
  const advice: string[] = [];
  if (me.token === null) advice.push('no token on this call');
  else if (me.token.unmetered) advice.push('this token is unmetered: no throttle, no in-flight cap, no credits — spend deliberately');
  const purchased = credits.purchased ?? 0;
  const buy = credits.purchaseUrl ? ` Credit packs: ${credits.purchaseUrl}` : '';
  if (!unlimited) {
    advice.push(exhausted
      ? (credits.enforced
        ? `credits exhausted (allowance and purchased packs): a fresh solve answers 402 until the allowance resets (resetsAtUtc) — stick to library boards${credits.purchaseUrl ? ', or the user can buy a credit pack.' : '; this host sells no credit packs, so nothing can be bought.'}${buy}`
        : 'credits exhausted this billing period (not enforced yet): fresh solves still go through but count against the account')
      : `${credits.remaining} API credit(s) left${purchased > 0 ? ` (${purchased} of them purchased, spent after the monthly allowance and never resetting)` : ' this billing period'}; a fresh preconfigured solve costs one, a library board costs nothing`);
  }
  const low = lowCreditNote(me);
  if (low) advice.push(c_low(me));
  if (inFlightFree === 0) advice.push(`all ${me.limits.inFlightCap} in-flight solve slots are busy: wait for one to finish before solve_board`);
  if (me.pools && !me.pools.hasPostflop) advice.push('the account holds no postflop tier: solve_board is walled (street_locked / custom_locked)');
  const update = updateLine(me.client);
  return {
    ...(update ? { update } : {}),
    user: me.user,
    token: me.token ? { name: me.token.name, handle: me.token.handle, scopes: me.token.scopes, unmetered: me.token.unmetered, lastUsedAtUtc: me.token.lastUsedAtUtc } : null,
    credits: {
      allowance: unlimited ? 'unlimited' : credits.allowance,
      used: credits.used,
      purchased,
      remaining: unlimited ? 'unlimited' : credits.remaining,
      resetsAtUtc: credits.resetsAtUtc,
      enforced: credits.enforced,
      ...(credits.purchaseUrl ? { purchaseUrl: credits.purchaseUrl } : {}),
    },
    limits: {
      solveBurst: me.limits.solveBurst,
      solveRefillMinutes: me.limits.solveRefillMinutes,
      readPerMinute: me.limits.readPerMinute,
      ...(me.limits.ipPerMinute !== undefined ? { requestsPerMinutePerIp: me.limits.ipPerMinute } : {}),
      inFlight: `${me.limits.inFlightNow} of ${me.limits.inFlightCap} in use`,
    },
    // The viewer's solve pools are not reported: a solve through the API never draws on them. What limits a
    // solve here is above: the rate limits, the credits and the in-flight cap.
    postflop: me.pools === null ? 'off on this host' : me.pools.hasPostflop ? 'available' : 'no postflop tier: solving is walled, library boards still answer',
    advice: advice.length > 0 ? advice.join('; ') : 'clear to read and solve',
  };
}

/**
 * The update line: said when the host hands out a newer version than this one, and more firmly when this version
 * has an announced last day. The agent tells the user; it does not download or install anything on its own.
 */
export function updateLine(client: ApiMe['client']): string | null {
  if (!client || (!client.updateAvailable && !client.retiresOn)) return null;
  const mine = client.version ?? 'this version';
  const what = client.latest ? `poker-cortex-mcp ${client.latest} is available (this is ${mine}).` : `A newer poker-cortex-mcp than ${mine} is needed.`;
  const until = client.retiresOn ? ` Version ${mine} stops working on ${client.retiresOn}.` : '';
  return `${what}${until} Tell the user now: the download and the install steps are at ${client.downloadUrl}. Do not download or install it unless the user asks you to.`;
}

export interface Stop {
  stop: true;
  status: number;
  reason: string;
  retryAfterSeconds: number | null;
  /**
   * What `stop` means for this refusal. It always means "do not repeat the call now, and never in a loop"; it never
   * bans the request for good. `afterWait`: the same call works once `retryAfterSeconds` have passed.
   * `whenChanged`: it works once what the advice names has changed (a solve finished, credits are back).
   * `never`: repeating the same call cannot succeed; do what the advice says instead.
   */
  retry: 'afterWait' | 'whenChanged' | 'never';
  advice: string;
  /** A rate limit: `token` (this token's own window or solve starts) or `ip` (the address's request budget). */
  scope?: string;
  /** An evicted solve: the solve_custom arguments that run it again. */
  rerun?: Record<string, unknown> | null;
  /** An evicted solve whose spot has been solved again since: read this one instead. */
  currentSolveId?: string | null;
}

/** The evicted answer's ready request, as solve_custom's arguments (simId, not preflopSolveId; nulls left out). */
function rerunArgs(request: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!request) return null;
  const args: Record<string, unknown> = { simId: request.preflopSolveId, preflopNodeId: request.preflopNodeId, board: request.board };
  if (request.parentSolveId) args.parentSolveId = request.parentSolveId;
  if (request.parentPath) args.parentPath = request.parentPath;
  const config = request.config as Record<string, unknown> | null | undefined;
  if (config) args.config = Object.fromEntries(Object.entries(config).filter(([, v]) => v !== null && v !== undefined));
  return args;
}

/** Seconds until the next 00:00 UTC, when a per-day window starts again. */
function secondsToUtcMidnight(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

/**
 * The matrix (plan D11): a 429 with an in-flight / rate-limit reason and a 402 for credits are STOPS — the
 * agent must not repeat the call now; `retry` and the advice say what makes it work again. A 503 was already
 * retried once by the client. Anything else is an ordinary error reported verbatim. A current host has three
 * brakes on a solve (rate limit, credits, in-flight cap); `quota`, the viewer's solve pool, comes only from a
 * host older than 2026-11-27. `now` is injected so the wait on that one is testable.
 */
/** The read across solves: the one call whose length grows with what it is asked for (one solve after another). */
const NODES_QUERY_PATH = '/api/agent/v1/postflop/nodes/query';
/** The grouped read: also grows with the flops asked for, but keeps what it finished, so the same call again is shorter. */
const NODES_GROUP_PATH = '/api/agent/v1/postflop/nodes/group';

/**
 * A request that got no answer in time. For most calls that means the host is down or slow, and the advice is to
 * check it once. The read across solves is different: asked for many solves that are not cached, it can simply take
 * longer than the timeout, and the same call again takes just as long (the beta's agents repeated it for minutes,
 * 2026-11-30). So there the advice is to ask for less. A host from December 2026 on answers within about 15 s with
 * the solves it got to and `next`, so this stop is for older hosts and for a very short CORTEX_REQUEST_TIMEOUT_MS.
 */
export function timeoutStop(err: CortexTimeoutError): Stop {
  const seconds = Math.round(err.timeoutMs / 1000);
  if (err.url.startsWith(NODES_QUERY_PATH))
    return {
      stop: true, status: 0, reason: 'timeout', retryAfterSeconds: null, retry: 'never',
      advice: `The read across solves did not finish within ${seconds} s: solves that are not cached take time to open. Do not repeat the same call. Ask for fewer at a time: 5 to 10 solveIds per call, or for a formation name a few \`boards\` per call. Solves already opened stay cached for a while, so the smaller calls are fast.`,
    };
  if (err.url.startsWith(NODES_GROUP_PATH))
    return {
      stop: true, status: 0, reason: 'timeout', retryAfterSeconds: 1, retry: 'afterWait',
      advice: `The grouped read did not finish within ${seconds} s. The flops it finished are kept for ten minutes: call again once with the same arguments. If that times out too, name fewer flops per call.`,
    };
  return {
    stop: true, status: 0, reason: 'timeout', retryAfterSeconds: null, retry: 'whenChanged',
    advice: `The host did not answer ${err.url} within ${seconds} s. Do not retry in a loop: check that the host is up (check_capacity once). A solve call may still have been accepted; repeating the same solve later joins it without a second charge.`,
  };
}

export function stopFor(err: CortexApiError, now: Date = new Date()): Stop | null {
  const after = err.retryAfterSeconds;
  if (err.status === 402 && err.reason === 'credits') {
    const resets = typeof err.json?.resetsAtUtc === 'string' ? ` The allowance resets at ${err.json.resetsAtUtc}.` : '';
    const buy = typeof err.json?.purchaseUrl === 'string' ? ` The user can buy a credit pack (spent after the allowance, never expiring) at ${err.json.purchaseUrl}.` : '';
    return { stop: true, status: 402, reason: 'credits', retryAfterSeconds: null, retry: 'whenChanged', advice: `No API credits left for this call (price ${err.json?.price ?? '?'}, remaining ${err.json?.remaining ?? 0}).${resets}${buy} Do not retry; use library boards (open_postflop_spot) or ask the user.` };
  }
  if (err.status === 429) {
    switch (err.reason) {
      case 'rateLimited': {
        const wait = after !== null ? ` Do not retry for ${after} s.` : '';
        // The address budget counts every request of every token behind it: waiting on one solve does not free it
        // while other calls (a script, a second agent) keep reading.
        if (err.json?.scope === 'ip')
          return { stop: true, status: 429, reason: 'rateLimited', scope: 'ip', retryAfterSeconds: after, retry: 'afterWait', advice: `Rate limited on the request budget of this address (check_capacity: requestsPerMinutePerIp), which every token and every call behind it shares.${wait} Stop the other calls running from here, or slow them down, before retrying; read many nodes in one call.` };
        return { stop: true, status: 429, reason: 'rateLimited', ...(typeof err.json?.scope === 'string' ? { scope: err.json.scope } : {}), retryAfterSeconds: after, retry: 'afterWait', advice: `Rate limited on this token.${wait} Read many nodes in one call (read_postflop_nodes, read_across_solves) instead of one call per node; solves refill slowly by design.` };
      }
      case 'inFlight':
        return { stop: true, status: 429, reason: 'inFlight', retryAfterSeconds: after, retry: 'whenChanged', advice: `The account already has its cap of solves in flight (${err.json?.cap ?? '?'}). Wait for one to finish (poll it, or check_capacity) before another solve_board; do not retry in a loop.` };
      case 'quota': {
        // An older host counted API solves against the viewer's solve pool. Nothing was charged or started, so the
        // same call is safe to send again once the window has moved on: at 00:00 UTC for a per-day pool.
        const pool = typeof err.json?.pool === 'string' ? `${err.json.pool} ` : '';
        if (err.json?.windowDays === 1) {
          const wait = after ?? secondsToUtcMidnight(now);
          return { stop: true, status: 429, reason: 'quota', retryAfterSeconds: wait, retry: 'afterWait', advice: `This host still counts API solves against the viewer's daily ${pool}solve pool, and today's is used up. This is temporary: the pool starts again at 00:00 UTC (in ${wait} s). Nothing was charged or started; send the same call again after that, once, not in a loop. Library boards still answer meanwhile.` };
        }
        return { stop: true, status: 429, reason: 'quota', retryAfterSeconds: after, retry: 'whenChanged', advice: `This host still counts API solves against the viewer's ${pool}solve pool${typeof err.json?.windowDays === 'number' ? ` (a rolling ${err.json.windowDays}-day window)` : ''}, and it is used up. This is temporary: the same call works again as earlier solves leave the window. Nothing was charged or started. Library boards still answer meanwhile.` };
      }
      default:
        return { stop: true, status: 429, reason: err.reason ?? 'rateLimited', retryAfterSeconds: after, retry: after !== null ? 'afterWait' : 'whenChanged', advice: 'Too many requests. Do not retry in a loop.' };
    }
  }
  if (err.status === 404 && err.reason === 'evicted') {
    const current = typeof err.json?.currentSolveId === 'string' ? err.json.currentSolveId : null;
    const rerun = rerunArgs(err.json?.request as Record<string, unknown> | null | undefined);
    const advice = current
      ? `This solve's files were deleted, but the same spot was solved again: use solve ${current}.`
      : rerun
        ? 'This solve\'s files were deleted (unopened past the retention window). To run it again, call solve_custom with `rerun` as its arguments: it costs the normal price, so say so first (quote: true prices it). A turn or river whose parent is gone needs the parent first.'
        : `${typeof err.json?.detail === 'string' ? err.json.detail : 'This solve\'s files were deleted.'} Do not retry the read.`;
    return { stop: true, status: 404, reason: 'evicted', retryAfterSeconds: null, retry: 'never', advice, rerun, currentSolveId: current };
  }
  if (err.status === 503 && err.reason === 'lockEngine') {
    const detail = typeof err.json?.detail === 'string' ? ` ${err.json.detail}` : '';
    return { stop: true, status: 503, reason: 'lockEngine', retryAfterSeconds: after, retry: 'whenChanged', advice: `No solver that checks node locks against the tree can take this now (already retried once). Nothing was started or charged.${detail} Locks sent with a first solve need that solver. Meanwhile the two-step way still works: solve the tree without locks, then lock_and_solve on the result.` };
  }
  if (err.status === 503 && err.reason === 'raiseGeoEngine') {
    const detail = typeof err.json?.detail === 'string' ? ` ${err.json.detail}` : '';
    return { stop: true, status: 503, reason: 'raiseGeoEngine', retryAfterSeconds: after, retry: 'whenChanged', advice: `No solver that works out a geometric raise can take this now (already retried once). Nothing was started or charged.${detail} Meanwhile the same spot without ipRaiseGeo and oopRaiseGeo still solves; give raiseSizes then.` };
  }
  if (err.status === 503 && err.reason === 'reraiseEngine') {
    const detail = typeof err.json?.detail === 'string' ? ` ${err.json.detail}` : '';
    return { stop: true, status: 503, reason: 'reraiseEngine', retryAfterSeconds: after, retry: 'whenChanged', advice: `No solver that takes re-raise sizes of their own can take this now (already retried once). Nothing was started or charged.${detail} Meanwhile the same spot without reraiseSizes and oopReraiseSizes still solves.` };
  }
  if (err.status === 503) {
    return { stop: true, status: 503, reason: 'unavailable', retryAfterSeconds: after, retry: after !== null ? 'afterWait' : 'whenChanged', advice: `The host is briefly unavailable (already retried once).${after !== null ? ` Try again after ${after} s,` : ' Try again later,'} not in a loop.` };
  }
  return null;
}

// ---- credit_history (solve-history plan WP-5): GET /api/agent/v1/credits/history ----

/** `period` is a day (yyyy-MM-dd) inside the wanted billing window; `month` (yyyy-MM) still asks for a calendar month. */
export function creditHistoryUrl(period?: string | null, month?: string | null): string {
  if (period) return `/api/agent/v1/credits/history?period=${encodeURIComponent(period)}`;
  return month ? `/api/agent/v1/credits/history?month=${encodeURIComponent(month)}` : '/api/agent/v1/credits/history';
}

export interface ApiCreditCharge {
  jobId: string; configHash: string; kind: string; credits: number; fromAllowance: number; fromPurchased: number;
  chargedAt: string; refundedAt: string | null; net: number; tokenName: string | null;
  solveId: string | null; board: string | null; street: string | null; state: string | null;
  /** How many credits a refund gave back; less than `credits` when a best-size solve's first pass finished. Absent on older hosts. */
  refundedCredits?: number | null;
}
export interface ApiCreditMovement { at: string; kind: string; credits: number; pack: string | null; amountCents: number; currency: string; note: string | null }
export interface ApiCreditHistory {
  month: string; from: string; to: string;
  /** The window's first day and a day inside the windows either side (yyyy-MM-dd); absent on hosts before 0.7.0's API. */
  period?: string | null; previous?: string | null; next?: string | null;
  totals: { used: number; charged: number; refunded: number; otherCalls: number; packsBought: number };
  charges: ApiCreditCharge[];
  movements: ApiCreditMovement[];
}

function paidFrom(c: ApiCreditCharge): string {
  if (c.fromAllowance > 0 && c.fromPurchased > 0) return `${c.fromAllowance} allowance + ${c.fromPurchased} purchased`;
  return c.fromPurchased > 0 ? 'purchased' : 'allowance';
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The window's last day: `to` is exclusive (00:00 UTC on the day the next window starts). */
function lastDayOf(to: string): string {
  const d = new Date(Date.parse(to) - 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

/**
 * `credit_history`: one allowance window as an agent reads it — the API plan's billing period (the allowance resets on
 * the billing date), else the calendar month — with a one-line summary that adds up (used = charged − refunded + other
 * calls, the number check_capacity shows for the current window), each charged solve with its board and what to do
 * with it, and the pack purchases / adjustments. The paging hints are the host's own `previous` / `next`; a host that
 * predates billing periods answers calendar months and the hints are computed, with `now` injected so the "later
 * month" hint is testable.
 */
export function shapeCreditHistory(h: ApiCreditHistory, now: Date = new Date()): object {
  const t = h.totals;
  const current = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const later = shiftMonth(h.month, 1);
  const windowLabel = h.period ? `${h.period} – ${lastDayOf(h.to)}` : h.month;
  const other = t.otherCalls !== 0 ? `, ${t.otherCalls} on other calls` : '';
  const from = Date.parse(h.from), to = Date.parse(h.to);
  const chargedIn = h.charges.filter((c) => { const at = Date.parse(c.chargedAt); return at >= from && at < to; }).length;
  const packs = t.packsBought > 0 ? `; ${t.packsBought} bought in credit packs` : '';
  return {
    ...(h.period ? { period: windowLabel } : { month: h.month }),
    from: h.from,
    to: h.to,
    summary: `${t.used} credit(s) used in ${windowLabel}: ${t.charged} charged on ${chargedIn} solve(s), ${t.refunded} refunded${other}${packs}`,
    totals: t,
    // A table: net is credits minus what was refunded; configHash only while the solve is still in flight.
    charges: toTable(h.charges, [
      ['solveId', (c) => c.solveId], ['board', (c) => c.board], ['street', (c) => c.street],
      ['kind', (c) => (c.kind.startsWith('solve.') ? c.kind.slice('solve.'.length) : c.kind)],
      ['credits', (c) => c.credits], ['net', (c) => c.net], ['paidFrom', (c) => paidFrom(c)],
      ['chargedAt', (c) => `${c.chargedAt.slice(0, 16)}Z`],
      ['refunded', (c) => (c.refundedAt ? (c.refundedCredits ?? c.credits) : null)],
      ['state', (c) => c.state], ['token', (c) => c.tokenName],
      ['configHash', (c) => (c.state === 'pending' || c.state === 'running' ? c.configHash : null)],
    ]),
    ...(h.movements.length > 0 ? {
      movements: h.movements.map((m) => lean({
        at: m.at,
        kind: m.kind,
        credits: m.credits,
        pack: m.pack,
        amount: m.currency ? `${(m.amountCents / 100).toFixed(2)} ${m.currency.toUpperCase()}` : null,
        note: m.note,
      })),
    } : {}),
    next: h.period
      ? `earlier: credit_history(period: "${h.previous}")${h.next ? `; later: credit_history(period: "${h.next}")` : ''}`
      : `earlier: credit_history(month: "${shiftMonth(h.month, -1)}")${later <= current ? `; later: credit_history(month: "${later}")` : ''}`,
  };
}

function c_low(me: ApiMe): string {
  const c = me.credits;
  return `credits are running low (under ${c.lowBelow}): mention it to the user once${c.purchaseUrl ? `, with the top-up link ${c.purchaseUrl}` : ''}, without pressing`;
}
