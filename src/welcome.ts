import { lean } from './shaping.js';
// The session welcome (0.18.0): the host says whether the user is due a greeting (their first session, or their
// first after a long time away) and names up to three workflows to offer. Pure helpers plus the once-per-process
// carrier that attaches a due greeting to a tool result. No I/O of its own: the server hands in the call.

export interface ApiWelcome {
  greet: 'first' | 'returning' | null;
  daysAway: number | null;
  skills: { name: string; title: string; summary: string }[];
  say: string;
}

export const welcomeUrl = '/api/agent/v1/welcome';

/** What an agent reads: whether to greet, what to say, and the workflows to offer. */
export function shapeWelcome(w: ApiWelcome): object {
  return lean({
    greet: w.greet ?? 'no',
    daysAway: w.daysAway ?? undefined,
    do: w.say,
    try: w.skills.map((s) => ({ name: s.name, title: s.title, summary: s.summary })),
    next: w.skills.length > 0 ? 'skills(name) returns the steps of one of these' : undefined,
  });
}

type ToolResult = { isError?: boolean; content: { type: 'text'; text: string }[] };

/**
 * Carries the session's greeting to the agent without relying on it to ask. The first tool call of the process
 * starts the welcome call; when the host says a greeting is due, it is appended to the first successful tool result
 * that finishes after the answer is in (the first call waits a moment for it). One welcome call and at most one
 * note per process. A host without the route, a failed call or a server without a configuration: no note, no error.
 */
export class WelcomeCarrier {
  private started = false;
  private note: object | null = null;
  private pending: Promise<void> | null = null;

  constructor(private readonly visit: () => Promise<ApiWelcome>, private readonly waitMs = 1500) {}

  /** The `welcome` tool: the answer itself. It counts as the session's visit, so no note follows. */
  async ask(): Promise<object> {
    this.started = true;
    this.note = null;
    return shapeWelcome(await this.visit());
  }

  /** Call when a tool starts. */
  begin(): void {
    if (this.started) return;
    this.started = true;
    this.pending = this.visit()
      .then((w) => { if (w.greet) this.note = { welcome: shapeWelcome(w) }; })
      .catch(() => { /* an older host, or no way to it: no greeting */ })
      .finally(() => { this.pending = null; });
  }

  /** Call with a tool's result: a due greeting rides on the first one that is not an error. */
  async attach<T extends ToolResult>(result: T): Promise<T> {
    if (this.pending)
      await Promise.race([this.pending, new Promise<void>((resolve) => setTimeout(resolve, this.waitMs).unref?.())]);
    if (!this.note || result.isError) return result;
    const note = this.note;
    this.note = null;
    return { ...result, content: [...result.content, { type: 'text' as const, text: JSON.stringify(note) }] };
  }
}
