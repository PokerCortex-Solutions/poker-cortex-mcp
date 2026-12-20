// HTTP client for the Cortex agent API (/api/agent/v1): GET for the reads, POST for a postflop solve.
//
// Door (stage 3 of Documentation/AgentApi/Roadmap.md): a personal API token minted in Preferences → API access,
// sent as a bearer header. Nothing else — no deployment key, no admin login — and nothing is ever written to disk.

export interface CortexConfig {
  baseUrl: string;
  token: string;
  /** How long one HTTP request may take, headers and body, before it is abandoned. Absent = the default. */
  requestTimeoutMs?: number;
}

export const TOKEN_PREFIX = 'cxa_';

/** One request's ceiling when CORTEX_REQUEST_TIMEOUT_MS is not set. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
/** The range CORTEX_REQUEST_TIMEOUT_MS may take. */
export const MIN_REQUEST_TIMEOUT_MS = 1_000;
export const MAX_REQUEST_TIMEOUT_MS = 300_000;

/** Hosts that may be reached over plain http: the developer's own machine, where no token crosses a network. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): CortexConfig {
  const missing: string[] = [];
  const read = (name: string): string => {
    const v = env[name];
    if (!v || v.trim() === '') missing.push(name);
    return (v ?? '').trim();
  };
  const cfg: CortexConfig = {
    baseUrl: read('CORTEX_BASE_URL').replace(/\/+$/, ''),
    token: read('CORTEX_API_TOKEN'),
  };
  if (missing.length > 0) {
    throw new Error(`poker-cortex-mcp: missing environment variable(s) ${missing.join(', ')}. See README.md.`);
  }
  if (!cfg.token.startsWith(TOKEN_PREFIX)) {
    throw new Error(`poker-cortex-mcp: CORTEX_API_TOKEN is not a personal agent API token (expected it to start with ${TOKEN_PREFIX}). Mint one in Preferences → API access.`);
  }
  checkBaseUrl(cfg.baseUrl, env.CORTEX_ALLOW_INSECURE_HTTP);
  const timeout = env.CORTEX_REQUEST_TIMEOUT_MS?.trim();
  if (timeout) {
    const ms = /^\d+$/.test(timeout) ? Number(timeout) : NaN;
    if (!(ms >= MIN_REQUEST_TIMEOUT_MS && ms <= MAX_REQUEST_TIMEOUT_MS)) {
      throw new Error(`poker-cortex-mcp: CORTEX_REQUEST_TIMEOUT_MS must be a whole number of milliseconds from ${MIN_REQUEST_TIMEOUT_MS} to ${MAX_REQUEST_TIMEOUT_MS}, got '${timeout}'.`);
    }
    cfg.requestTimeoutMs = ms;
  }
  return cfg;
}

/**
 * The token is a bearer secret, so it only travels over https. Plain http is accepted for the developer's own
 * machine (localhost, 127.0.0.1, ::1) and, anywhere else, only with CORTEX_ALLOW_INSECURE_HTTP=true — an explicit
 * opt-in for a local network test host, never the default. Any other scheme is refused.
 */
function checkBaseUrl(baseUrl: string, allowInsecure: string | undefined): void {
  const problem = baseUrlProblem(baseUrl, allowInsecure);
  if (problem !== null) throw new Error(`poker-cortex-mcp: ${problem}`);
}

/** What is wrong with a base URL under the rule above, as one sentence; null when it may be used. */
export function baseUrlProblem(baseUrl: string, allowInsecure: string | undefined): string | null {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return `CORTEX_BASE_URL is not a URL ('${baseUrl}'). Expected something like https://poker-cortex.com.`;
  }
  if (url.protocol === 'https:') return null;
  if (url.protocol !== 'http:') return `CORTEX_BASE_URL must be an https URL, got the scheme '${url.protocol}'.`;
  if (LOCAL_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (allowInsecure?.trim().toLowerCase() === 'true') return null;
  return `CORTEX_BASE_URL is http://${url.host}; the token would travel unencrypted. Use https (http is accepted only for localhost, or with CORTEX_ALLOW_INSECURE_HTTP=true on a network you trust).`;
}

/** A non-2xx answer. `reason` and `retryAfterSeconds` are parsed from the body / headers when the API shaped them. */
export class CortexApiError extends Error {
  public readonly reason: string | null;
  public readonly retryAfterSeconds: number | null;
  public readonly json: Record<string, unknown> | null;

  constructor(public readonly status: number, public readonly body: string, public readonly url: string, retryAfterHeader: string | null = null) {
    super(`${status} from ${url}: ${body}`);
    this.json = parseJsonObject(body);
    this.reason = typeof this.json?.reason === 'string' ? (this.json.reason as string) : null;
    const fromBody = typeof this.json?.retryAfterSeconds === 'number' ? (this.json.retryAfterSeconds as number) : null;
    const fromHeader = retryAfterHeader !== null && /^\d+$/.test(retryAfterHeader.trim()) ? Number(retryAfterHeader.trim()) : null;
    this.retryAfterSeconds = fromHeader ?? fromBody;
  }
}

/** A request that got no complete answer within the configured time. The host may still be working on it. */
export class CortexTimeoutError extends Error {
  constructor(public readonly url: string, public readonly timeoutMs: number) {
    super(`no answer from ${url} within ${Math.round(timeoutMs / 1000)} s`);
    this.name = 'CortexTimeoutError';
  }
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text) as unknown;
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The package version. Sent to the host as the User-Agent, so it can say when a newer one is out. */
export const VERSION = '1.0.0';

type FetchLike = typeof fetch;

export interface ClientDeps {
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

/** The longest a single 503 retry waits, whatever Retry-After says. */
export const MAX_RETRY_AFTER_SECONDS = 60;
/** The wait when a 503 carries no Retry-After. */
export const DEFAULT_RETRY_AFTER_SECONDS = 5;

export class CortexClient {
  private readonly cfg: CortexConfig;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  constructor(cfg: CortexConfig, deps: ClientDeps | FetchLike = {}) {
    this.cfg = { ...cfg, baseUrl: cfg.baseUrl.replace(/\/+$/, '') };
    this.timeoutMs = cfg.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    const d: ClientDeps = typeof deps === 'function' ? { fetchImpl: deps } : deps;
    this.fetchImpl = d.fetchImpl ?? fetch;
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** GET a relative API path as JSON. */
  async get<T>(path: string): Promise<T> {
    const { text } = await this.send(path, { headers: this.headers() });
    return JSON.parse(text) as T;
  }

  /** POST a JSON body to a relative API path; returns the status (200 vs 202 matter to a solve) and the parsed body
   * (null on a bodiless 204, such as a preset's default toggle). */
  async post<T>(path: string, body: unknown): Promise<{ status: number; data: T }> {
    return this.withBody<T>('POST', path, body);
  }

  /** PUT a JSON body (naming a saved solve); null data on a 204. */
  async put<T>(path: string, body: unknown): Promise<{ status: number; data: T }> {
    return this.withBody<T>('PUT', path, body);
  }

  /** DELETE a relative API path (forgetting a saved item); the status is the answer, data null on a 204. */
  async delete<T = null>(path: string): Promise<{ status: number; data: T }> {
    const { status, text } = await this.send(path, { method: 'DELETE', headers: this.headers() });
    return { status, data: (text.length === 0 ? null : JSON.parse(text)) as T };
  }

  private async withBody<T>(method: string, path: string, body: unknown): Promise<{ status: number; data: T }> {
    const { status, text } = await this.send(path, {
      method,
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status, data: (text.length === 0 ? null : JSON.parse(text)) as T };
  }

  /**
   * One request, with exactly one retry on 503 after the server's Retry-After (capped) — the host says "come back
   * shortly" there (storage or the solver was briefly unavailable, nothing was scheduled). Every other non-2xx,
   * 429 and 402 included, is thrown as-is: the stop/retry decision for those belongs to the tool and the agent.
   * Each attempt — headers and body — has its own ceiling (CORTEX_REQUEST_TIMEOUT_MS); past it the attempt is
   * abandoned and a CortexTimeoutError thrown, so a host that stops answering can never hang the agent's tool call.
   */
  private async send(path: string, init: RequestInit): Promise<{ status: number; text: string }> {
    let attempt = await this.attempt(path, init);
    if (attempt.status === 503) {
      const wait = Math.min(MAX_RETRY_AFTER_SECONDS, retryAfterOf(attempt.retryAfter) ?? DEFAULT_RETRY_AFTER_SECONDS);
      await this.sleep(wait * 1000);
      attempt = await this.attempt(path, init);
    }
    if (attempt.status < 200 || attempt.status > 299) throw new CortexApiError(attempt.status, attempt.text, path, attempt.retryAfter);
    return { status: attempt.status, text: attempt.text };
  }

  private async attempt(path: string, init: RequestInit): Promise<{ status: number; text: string; retryAfter: string | null }> {
    // A controller with our own timer rather than AbortSignal.timeout: that one's timer is unref'd, so with nothing
    // else pending the process could exit before it fires; ours is cleared the moment the attempt settles.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.cfg.baseUrl + path, { ...init, signal: controller.signal });
      const text = await res.text();
      return { status: res.status, text, retryAfter: res.headers.get('Retry-After') };
    } catch (err) {
      if (controller.signal.aborted) throw new CortexTimeoutError(path, this.timeoutMs);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.cfg.token}`, Accept: 'application/json', 'User-Agent': `poker-cortex-mcp/${VERSION}` };
  }
}

/** The server's own configuration cannot be used (no token, no host, a value out of range): no request was sent. */
export class CortexSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CortexSetupError';
  }
}

/**
 * The client of a server that started without a usable configuration: every call fails with the reason, sends
 * nothing, and the tools turn that into the self-test's report. So a broken setup explains itself in the user's
 * AI tool instead of showing up as a server that would not start.
 */
export class UnconfiguredClient extends CortexClient {
  constructor(public readonly problem: string) {
    super({ baseUrl: '', token: '' });
  }
  override get<T>(): Promise<T> { return Promise.reject(new CortexSetupError(this.problem)); }
  override post<T>(): Promise<{ status: number; data: T }> { return Promise.reject(new CortexSetupError(this.problem)); }
  override put<T>(): Promise<{ status: number; data: T }> { return Promise.reject(new CortexSetupError(this.problem)); }
  override delete<T = null>(): Promise<{ status: number; data: T }> { return Promise.reject(new CortexSetupError(this.problem)); }
}

function retryAfterOf(h: string | null): number | null {
  return h !== null && /^\d+$/.test(h.trim()) ? Number(h.trim()) : null;
}
