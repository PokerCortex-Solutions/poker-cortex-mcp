// The self-test: `poker-cortex-mcp doctor` on the command line and the `check_setup` tool.
//
// It walks the same things the server needs to work (Node, the two variables, the way to the host, the token, the
// account, this server's version) and says for each whether it holds and, where it does not, what to do next.
// One GET of /api/agent/v1/me is all it sends: nothing on the account changes and no credits are used. The token
// itself is never printed.
import { baseUrlProblem, CortexApiError, CortexClient, CortexSetupError, CortexTimeoutError, TOKEN_PREFIX, VERSION } from './cortex-client.js';
import { meUrl, type ApiMe } from './capacity.js';

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skip';

export interface Check {
  /** A stable key: node, token, host, reach, account, scopes, version. */
  name: string;
  status: CheckStatus;
  /** What was found, in one plain sentence. */
  detail: string;
  /** What to do about it. Only on `fail` and `warn`. */
  fix?: string;
}

export interface DoctorReport {
  /** True when nothing failed (warnings do not count). */
  ok: boolean;
  version: string;
  checks: Check[];
  /** One sentence for an agent to pass on. */
  summary: string;
}

export interface DoctorDeps {
  fetchImpl?: typeof fetch;
  /** `process.versions.node`; a parameter so the tests can name an old one. */
  nodeVersion?: string;
  /** The ceiling of the one request. Short, so a blocked network is reported in seconds and not after the usual 30. */
  timeoutMs?: number;
}

/** The oldest Node major the server runs on (`engines` in package.json). */
export const MIN_NODE_MAJOR = 20;
export const DOCTOR_TIMEOUT_MS = 10_000;

const TOKEN_PAGE = 'Preferences → API access';

/** What the Claude Desktop extension's manifest sets in CORTEX_INSTALLED_AS (scripts/pack-mcpb.mjs). */
export const INSTALLED_AS_EXTENSION = 'claude-desktop-extension';
/** Where a user of the extension changes the token: there is no configuration file and no variable they ever saw. */
const EXTENSION_SETTINGS = 'In Claude Desktop open Settings, Extensions, PokerCortex and choose Configure';

export async function runDoctor(env: NodeJS.ProcessEnv = process.env, deps: DoctorDeps = {}): Promise<DoctorReport> {
  const checks: Check[] = [];
  const skip = (name: string, detail: string) => checks.push({ name, status: 'skip', detail });

  // Installed as the Claude Desktop extension: the fixes name the extension's settings, not variables and files.
  const extension = env.CORTEX_INSTALLED_AS === INSTALLED_AS_EXTENSION;
  checks.push(nodeCheck(deps.nodeVersion ?? process.versions.node, extension));

  const token = (env.CORTEX_API_TOKEN ?? '').trim();
  const tokenCheck = tokenFormatCheck(token, extension);
  checks.push(tokenCheck);

  const baseUrl = (env.CORTEX_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const hostCheck = hostFormatCheck(baseUrl, env.CORTEX_ALLOW_INSECURE_HTTP);
  checks.push(hostCheck);

  if (hostCheck.status === 'fail') {
    skip('reach', 'Not tried: the host address has to be right first.');
    skip('account', 'Not tried: the host could not be asked.');
    return finish(checks);
  }

  // Asked even without a usable token: the host's answer (a 401) still shows that the way to it is open.
  const client = new CortexClient(
    { baseUrl, token, requestTimeoutMs: deps.timeoutMs ?? DOCTOR_TIMEOUT_MS },
    { fetchImpl: deps.fetchImpl, sleep: async () => {} });
  let me: ApiMe | null = null;
  let refusal: CortexApiError | null = null;
  try {
    me = await client.get<ApiMe>(meUrl);
  } catch (err) {
    if (err instanceof CortexApiError) refusal = err;
    else {
      checks.push(unreachable(err, baseUrl));
      skip('account', 'Not tried: the host could not be reached.');
      return finish(checks);
    }
  }

  if (refusal !== null && refusal.status === 404 && refusal.reason === null) {
    checks.push({
      name: 'reach', status: 'fail',
      detail: `${baseUrl} answered, but it has no API at this address (404).`,
      fix: 'Check CORTEX_BASE_URL: it is normally https://poker-cortex.com, with nothing after the host name.',
    });
    skip('account', 'Not tried: no API at this address.');
    return finish(checks);
  }
  if (refusal !== null && refusal.status >= 500) {
    checks.push({
      name: 'reach', status: 'fail',
      detail: `${baseUrl} answered with ${refusal.status}: the host has a problem of its own right now.`,
      fix: 'Nothing is wrong with your setup. Try again in a few minutes.',
    });
    skip('account', 'Not tried: the host could not answer.');
    return finish(checks);
  }
  checks.push({ name: 'reach', status: 'pass', detail: `${baseUrl} answers.` });

  if (refusal !== null) {
    checks.push(tokenCheck.status === 'fail'
      ? { name: 'account', status: 'skip', detail: 'Not tried: there is no usable token to show the host.' }
      : accountRefusal(refusal, extension));
    return finish(checks);
  }

  const account = me as ApiMe;
  checks.push({ name: 'account', status: 'pass', detail: `The host accepts the token: account ${account.user.name}, tier ${account.user.tier}.` });
  checks.push(scopesCheck(account));
  checks.push(versionCheck(account));
  return finish(checks);
}

function nodeCheck(version: string, extension = false): Check {
  const major = Number(version.split('.')[0]);
  return major >= MIN_NODE_MAJOR
    ? { name: 'node', status: 'pass', detail: `Node ${version}.` }
    : {
        name: 'node', status: 'fail',
        detail: `Node ${version} is too old; the server needs Node ${MIN_NODE_MAJOR} or newer.`,
        fix: extension
          ? 'Update Claude Desktop to its newest version: it brings its own Node.'
          : 'Install the current Node LTS from https://nodejs.org and start your AI tool again.',
      };
}

function tokenFormatCheck(token: string, extension = false): Check {
  if (token === '')
    return {
      name: 'token', status: 'fail',
      detail: extension ? 'No token is set in the extension\'s settings.' : 'No token is set (CORTEX_API_TOKEN is empty).',
      fix: extension
        ? `Create a token on PokerCortex under ${TOKEN_PAGE}. ${EXTENSION_SETTINGS}, then paste it there.`
        : `Create a token on PokerCortex under ${TOKEN_PAGE} and put it into the server's configuration as CORTEX_API_TOKEN.`,
    };
  if (!token.startsWith(TOKEN_PREFIX))
    return {
      name: 'token', status: 'fail',
      detail: extension
        ? `The token in the extension's settings is not a PokerCortex token: it does not start with ${TOKEN_PREFIX}.`
        : `The value in CORTEX_API_TOKEN is not a PokerCortex token: it does not start with ${TOKEN_PREFIX}.`,
      fix: `Copy the token again from ${TOKEN_PAGE}. It is shown once, right after you create it; if it is gone, create a new one.`
        + (extension ? ` ${EXTENSION_SETTINGS}, then paste it there.` : ''),
    };
  return { name: 'token', status: 'pass', detail: `A token is set (${TOKEN_PREFIX}…, ${token.length} characters).` };
}

function hostFormatCheck(baseUrl: string, allowInsecure: string | undefined): Check {
  if (baseUrl === '')
    return {
      name: 'host', status: 'fail',
      detail: 'No host is set (CORTEX_BASE_URL is empty).',
      fix: 'Set CORTEX_BASE_URL to https://poker-cortex.com in the server\'s configuration.',
    };
  const problem = baseUrlProblem(baseUrl, allowInsecure);
  return problem === null
    ? { name: 'host', status: 'pass', detail: `The host is ${baseUrl}.` }
    : { name: 'host', status: 'fail', detail: problem, fix: 'Set CORTEX_BASE_URL to https://poker-cortex.com.' };
}

/** A request that got no HTTP answer at all: name the cause the way a user can act on it. */
function unreachable(err: unknown, baseUrl: string): Check {
  if (err instanceof CortexTimeoutError)
    return {
      name: 'reach', status: 'fail',
      detail: `${baseUrl} did not answer within ${Math.round(err.timeoutMs / 1000)} seconds.`,
      fix: 'Open the address in your browser. If the site loads there, a firewall, VPN or proxy is holding this program back: allow Node (node) to reach the internet.',
    };
  const code = errorCode(err);
  const host = hostOf(baseUrl);
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return {
      name: 'reach', status: 'fail',
      detail: `The name ${host} could not be looked up (${code}).`,
      fix: 'Check your internet connection and the spelling of CORTEX_BASE_URL.',
    };
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH')
    return {
      name: 'reach', status: 'fail',
      detail: `The connection to ${host} was not let through (${code}).`,
      fix: 'A firewall, VPN or proxy is likely blocking it: allow Node (node) to reach the internet, or try another network.',
    };
  if (code !== null && /CERT|SSL|TLS/.test(code))
    return {
      name: 'reach', status: 'fail',
      detail: `The secure connection to ${host} was refused (${code}).`,
      fix: 'Security software or a company proxy is replacing the site\'s certificate. Try another network, or ask whoever runs the network to exempt the host.',
    };
  return {
    name: 'reach', status: 'fail',
    detail: `${host} could not be reached${code ? ` (${code})` : ''}.`,
    fix: 'Check your internet connection, then whether a firewall, VPN or proxy blocks Node (node).',
  };
}

function accountRefusal(refusal: CortexApiError, extension = false): Check {
  if (refusal.status === 401)
    return {
      name: 'account', status: 'fail',
      detail: 'The host refused the token: it is mistyped, revoked or expired.',
      fix: extension
        ? `Create a new token on PokerCortex under ${TOKEN_PAGE}. ${EXTENSION_SETTINGS}, then replace the token there.`
        : `Create a new token under ${TOKEN_PAGE}, replace CORTEX_API_TOKEN with it and start your AI tool again.`,
    };
  if (refusal.status === 403 && refusal.reason === 'access')
    return {
      name: 'account', status: 'fail',
      detail: 'The token is valid, but the account may not use the API at the moment.',
      fix: 'The account needs API access (an API plan, or a place in the beta). See https://poker-cortex.com/get-cortex-api.',
    };
  if (refusal.status === 429)
    return {
      name: 'account', status: 'warn',
      detail: 'The host is rate-limiting this address or token right now, so the account could not be read.',
      fix: 'The setup may well be fine. Run the check again in a minute.',
    };
  return {
    name: 'account', status: 'fail',
    detail: `The host answered ${refusal.status}${refusal.reason ? ` (${refusal.reason})` : ''}.`,
    fix: 'Send this report to PokerCortex support.',
  };
}

function scopesCheck(me: ApiMe): Check {
  const scopes = me.token?.scopes ?? [];
  if (scopes.includes('solve'))
    return { name: 'scopes', status: 'pass', detail: 'The token may read and run solves.' };
  return {
    name: 'scopes', status: 'warn',
    detail: 'The token may read but not run solves (it has no "solve" scope).',
    fix: `That is fine for reading the library. To run solves, create a token with the solve scope under ${TOKEN_PAGE}.`,
  };
}

function versionCheck(me: ApiMe): Check {
  const c = me.client;
  if (!c) return { name: 'version', status: 'skip', detail: `This is poker-cortex-mcp ${VERSION}; the host does not say which version is current.` };
  if (c.retiresOn)
    return {
      name: 'version', status: 'warn',
      detail: `poker-cortex-mcp ${VERSION} stops working on ${c.retiresOn}${c.latest ? `; ${c.latest} is current` : ''}.`,
      fix: `Install the current version: ${c.downloadUrl}`,
    };
  if (c.updateAvailable)
    return {
      name: 'version', status: 'warn',
      detail: `poker-cortex-mcp ${c.latest ?? 'a newer version'} is available; this is ${VERSION}.`,
      fix: `This version still works. The download and the install steps are at ${c.downloadUrl}`,
    };
  return { name: 'version', status: 'pass', detail: `poker-cortex-mcp ${VERSION} is current.` };
}

function finish(checks: Check[]): DoctorReport {
  const failed = checks.filter((c) => c.status === 'fail');
  const warned = checks.filter((c) => c.status === 'warn');
  const summary = failed.length > 0
    ? `The setup does not work yet: ${failed[0].detail} ${failed[0].fix ?? ''}`.trim()
    : warned.length > 0
      ? `The setup works. To note: ${warned[0].detail}`
      : 'The setup works.';
  return { ok: failed.length === 0, version: VERSION, checks, summary };
}

/** A failure that is about the setup and not about the one request: no usable configuration, a refused token, an account without access. */
export function isSetupFailure(err: unknown): boolean {
  if (err instanceof CortexSetupError) return true;
  return err instanceof CortexApiError && (err.status === 401 || (err.status === 403 && err.reason === 'access'));
}

export interface SetupStop {
  stop: true;
  status: number;
  reason: 'setup';
  retryAfterSeconds: null;
  retry: 'whenChanged';
  advice: string;
  /** The checks that failed or carry a note, each with what the user should do. */
  checks: Check[];
}

/**
 * What a tool answers on a setup failure: a stop in the shape of the others, with the self-test's findings.
 * Null when the self-test finds nothing wrong after a refusal by the host, so the refusal is reported as it came.
 * A server that started without a configuration always gets a stop: when the self-test has no word for the cause
 * (a value it does not look at), the advice is the configuration error itself.
 */
export function setupStop(report: DoctorReport, err: unknown): SetupStop | null {
  const unconfigured = err instanceof CortexSetupError;
  if (report.ok && !unconfigured) return null;
  const what = report.ok ? (err as Error).message : report.summary;
  return {
    stop: true,
    status: err instanceof CortexApiError ? err.status : 0,
    reason: 'setup',
    retryAfterSeconds: null,
    retry: 'whenChanged',
    advice: `${what} Tell the user this in plain words. No tool of this server will work until it is fixed, so do not try others or retry.`,
    checks: report.checks.filter((c) => c.status === 'fail' || c.status === 'warn'),
  };
}

const LABELS: Record<string, string> = {
  node: 'Node', token: 'Token set', host: 'Host address', reach: 'Host reachable',
  account: 'Token accepted', scopes: 'Token rights', version: 'Version',
};
const MARKS: Record<CheckStatus, string> = { pass: 'ok  ', warn: 'note', fail: 'FAIL', skip: '-   ' };

/** The report as the command prints it: one line per check, the fix indented below a failure or a note. */
export function formatReport(report: DoctorReport): string {
  const lines = [`poker-cortex-mcp ${report.version} self-test`, ''];
  for (const c of report.checks) {
    lines.push(`[${MARKS[c.status]}] ${LABELS[c.name] ?? c.name}: ${c.detail}`);
    if (c.fix) lines.push(`        What to do: ${c.fix}`);
  }
  lines.push('', report.summary);
  return lines.join('\n');
}

function errorCode(err: unknown): string | null {
  // Node's fetch wraps the socket error: TypeError('fetch failed') with the real one as `cause`.
  for (let e: unknown = err, depth = 0; e !== null && typeof e === 'object' && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return null;
}

function hostOf(baseUrl: string): string {
  try { return new URL(baseUrl).host; } catch { return baseUrl; }
}
