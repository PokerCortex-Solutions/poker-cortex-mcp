# poker-cortex-mcp

An [MCP](https://modelcontextprotocol.io) server that lets your AI agent drive the
[PokerCortex](https://poker-cortex.com/get-cortex-api?utm_source=github&utm_medium=readme&utm_campaign=mcp)
poker solver: list the preflop sims, walk a tree node by node, open a presolved flop, deal a turn or a
river, run a live solve, read what a hand class does and copy a range string, from Claude Code, Codex,
Claude Desktop, Cursor or any other MCP host. Every answer carries a `cite` link that opens the same
node in the PokerCortex range viewer, so a claim can be checked instead of trusted.

PokerCortex is the first commercial solver with a presolved postflop library and live solving that your
own agent can drive. The numbers come from stored solves, never from the model.

## You need

- A PokerCortex account on a **plan with API access** (an API seat, or Core or Pro where the plans page lists it):
  [plans and pricing](https://poker-cortex.com/Payment/PostflopPlans?utm_source=github&utm_medium=readme&utm_campaign=mcp#api-seat).
  The plan includes the full PokerCortex interface and a monthly allowance of solve credits.
- A **personal API token** from Preferences → API access on
  [poker-cortex.com](https://poker-cortex.com?utm_source=github&utm_medium=readme&utm_campaign=mcp).
  It is shown once and starts with `cxa_`. Keep it private: it reads and solves as your account.
- Node.js 20 or newer.

The full guide (plans and credits, tokens, the install per harness, first questions, the HTTP API for
scripts): [poker-cortex.com/get-cortex-api/docs](https://poker-cortex.com/get-cortex-api/docs?utm_source=github&utm_medium=readme&utm_campaign=mcp).
Every HTTP route with its parameters, answers and cost: the
[API reference](https://poker-cortex.com/get-cortex-api/reference?utm_source=github&utm_medium=readme&utm_campaign=mcp),
also as an [OpenAPI 3 document](https://poker-cortex.com/get-cortex-api/openapi.json).

## Install

**Claude Desktop, without a terminal:** PokerCortex hands the server out as an extension. Sign in, open the
setup guide under Preferences, API access, download the extension and open the file. Claude Desktop asks for
your token and keeps it in the system's key store; then switch the extension on. The rest of this section is
for every other host and for the install by hand.

The server reads two required environment variables and two optional ones:

| Variable | Value |
|---|---|
| `CORTEX_BASE_URL` | `https://poker-cortex.com` (must be https; plain http only for `localhost`) |
| `CORTEX_API_TOKEN` | your `cxa_…` token |
| `CORTEX_REQUEST_TIMEOUT_MS` | optional: one request's ceiling, 1000 to 300000, default 30000 |
| `CORTEX_ALLOW_INSECURE_HTTP` | optional: `true` allows plain http to a non-local host; only on a network you trust |

**Claude Code** (once, user scope):

```bash
claude mcp add --scope user cortex \
  -e CORTEX_BASE_URL=https://poker-cortex.com -e CORTEX_API_TOKEN=cxa_… \
  -- npx -y poker-cortex-mcp
```

**Codex**:

```bash
codex mcp add cortex \
  --env CORTEX_BASE_URL=https://poker-cortex.com --env CORTEX_API_TOKEN=cxa_… \
  -- npx -y poker-cortex-mcp
```

**Claude Desktop, Cursor and other hosts** (the `mcpServers` object of the host's configuration file):

```json
{
  "mcpServers": {
    "cortex": {
      "command": "npx",
      "args": ["-y", "poker-cortex-mcp"],
      "env": {
        "CORTEX_BASE_URL": "https://poker-cortex.com",
        "CORTEX_API_TOKEN": "cxa_…"
      }
    }
  }
}
```

Restart the harness, then ask: *"Using the cortex tools, check my capacity and list the sims."*

No npm access from your harness? Preferences → API access on poker-cortex.com offers an install
bundle with the packed server and step-by-step instructions an agent can follow.

## What to ask

New here? On your first session the agent greets you and offers three study workflows to try; it does the same
when you come back after a couple of weeks. You can also ask "What can you do with PokerCortex?" at any time, or
pick `get_started` in an AI tool that lists a server's prompts. None of this spends a credit.

- *"Open the 6-max 100bb cash sim and tell me how often the button opens and what AJo does facing a
  3-bet from the big blind. Cite the node paths."*
- *"Find the presolved BTN-vs-BB single-raised formation, open AsQc3d, tell me what BB does at the root
  and what A5s does facing the 75% bet, then deal the 8h and read the turn root. Cite links."*
- *"Copy the big blind's calling range facing the open as a range string."*

## Tools

| Tool | What it returns |
|---|---|
| `check_setup` | the self-test: Node, the token, the way to the host, whether the host accepts the token, the token's rights and this version, each with what was found and what to do when it fails. Free, changes nothing. The same as `poker-cortex-mcp doctor` on the command line |
| `check_capacity` | your standing: account and tier, the token (scopes), this billing period's solve credits (allowance / used / purchased / remaining / reset on the billing date, the purchase link), the token's limits, whether the account can solve postflop, one line of advice. Free. |
| `list_sims` | the catalog as a table: id, name, players, stack, site, game, type, tags, the rake label with the rake behind it (`rakePct` in percent, `rakeCapBb`), the solver build and the solve date, and `flags` (premium, own, insights, retired); filter with `players`, `stackBb`, `site`, `type`, `rake`, `coldCalls`, `q` |
| `open_sim` | one sim's headline plus a summary of its root node |
| `read_preflop_nodes` | nodes of a sim's preflop tree in one call: the nodes named in `paths` (default the root), or one node and its subtree with `depth`. A **summary** by default (acting seat, the line into it, each action's frequency, node EV); `view: "classes"` or `"combos"` adds per-hand rows with only the `fields` and `hands` you ask for; paged |
| `copy_range` | the Copy Range text for one action at a preflop node (`simId`) or a postflop node (`solveId`); `weighted: true` = the "(range)" variant |
| `list_postflop_spots` | presolved formations: the preflop spot, pot type, flop / turn / river counts, coverage. With `simId` that sim's; without it every sim you can open, narrowed by the sim filters, `potType` and `line`, paged |
| `open_postflop_spot` | one formation: seats, pot, effective stack, the presolved flops, one per flop class, with solve ids and `classSize` (`boards` names them, `limit` caps them), and how many turns and rivers are presolved (`continuationsTotal`); `continuations: true` lists the turns and rivers under the flops returned, at most 200, each with its `line` and `rankWeight` (its weight in an average over runouts); `ranges: true` adds both starting ranges |
| `solve_board` | deal a flop or a street on the preconfigured sizing for the line's pot type: a library board returns at once (`reused: true`), a new board is **scheduled on the solver** and waited for up to `waitSeconds`. `quote: true` says what the call would cost and runs nothing |
| `check_solve` | the state of a solve a solve tool scheduled but stopped waiting for, by its `configHash`: pending / running (queue position), done (solve id and viewer link) or failed (error, credit returned); waits up to `waitSeconds`. Free; never schedules |
| `read_postflop_nodes` | nodes of one postflop solve in one call: named `paths`, or the whole street narrowed by `under`, `depth` and `player`. A **summary** by default (who acts, each action's frequency, node EV and equity); `view: "classes"` or `"combos"` adds per-hand rows with only the `fields` and `hands` you ask for; `context: true` adds the solve's pot, stacks, lineage and config, and on a turn or river `inherited` (the pot, stack and both ranges it started from); paged with `next` / `after` |
| `read_across_solves` | the same node(s) on up to 50 named solves, or on every presolved flop of a formation (`simId` + `preflopNodeId`, optionally `boards`), 50 per page; a solve that cannot be read answers with a status instead of failing the call |
| `solve_custom` | the viewer's config panel as a solve: sizes per player, add all-in, geometric sizing, iterations, merging, solver-picked sizing modes, custom ranges, pot and stack on a flop, range edits on a later street, saved ranges and presets by name. Omitted fields are the bundle's. **1 credit** when customized, **2** with a best-size mode (two solver passes); `quote: true` prices it first. `locks` (with `scope`) locks nodes of the new tree in the same run: each lock copies a node of a solve you have (`lockFrom: { solveId, path? }`) or carries a `*` row with one frequency per action; class and combo rows go on top. A lock that does not fit the tree fails the solve, the error names the node's actions, and the credit comes back |
| `lock_and_solve` | node locking: freeze a player's strategy at one or more nodes (per class, combo or `*`) and re-solve the street; `scope` `none` (default), `player-prior` or `all-prior`. Hands you do not name keep the base's strategy, so the whole node is locked. `lockFrom` starts a node from another solve's node instead. **1 credit**; `quote: true` prices it first |
| `read_locks` | the locks a solve carries, per node and per class (`combos: true` adds the raw matrix) |
| `group_combos` | one node on many flops (up to 200 solves, or a formation), grouped on the server: the acting player's combos summed by up to three features (made hand, draw, suit case, backdoor draws, overcards, kicker, flop type), with a filter and flop weights; per row its share of the range, how often it takes each action, its part of each action, EV, and on request equity and how often the opponent folds with the row's cards removed (`foldTo`); flops that are not in the numbers are listed |
| `arrival_ranges` | what a turn or river dealt off a leaf would start from: both ranges as class weights, pot and stack; `text: true` adds the Copy Range strings. Free, before spending on the next street |
| `read_flop_report` | the flop report of a solve's formation at a node, when an admin generated one (Core and Pro) |
| `saved_ranges` | your saved ranges (list, save, delete), the viewer's Save / Load library; usable in `solve_custom` by name |
| `size_presets` | your saved bet and raise size lists with the per-row default (list, save, set_default, clear_default, delete) |
| `saved_solves` | your saved solves, the viewer's pins (list, save, name, forget); through the API up to twice your plan's cap |
| `my_solves` | every solve you started, in the viewer or through the API, newest first and in every state, as a table: solve id, state, board, street, kind (preconfigured / custom / locked), parent street, sizes, error, `keptUntil` (see [Keeping solves](#keeping-solves)), and the `configHash` of a solve still in flight. The way to find yesterday's solve. Free; pages with `before` |
| `credit_history` | what a billing period's API credits went on (`period` = any day `yyyy-MM-dd` inside it, default the current period; `month` `yyyy-MM` for a calendar month): each charged solve with board, street, price, allowance or purchased, token and refund; pack purchases and adjustments; totals that add up to `check_capacity`'s used. Free |
| `welcome` | the start of a session: whether to greet you (your first session, or back after a while) and up to three workflows to try first. The server also adds this to your first answer on its own when a greeting is due. Free |
| `skills` | study workflows written by PokerCortex: without a name the list (name, title, when to use), with a name the steps for the agent to follow; the host decides which exist and can change them at any time |

Preflop paths use the viewer URL's `p=` grammar: an array of action indices from the root, `[]` for the
root. To walk deeper, append an index from the previous result's `actions`. Postflop nodes are named by
`nativePath` (`r:0` is the root, `r:0:c` the node after a check); every node read returns it for the
node and, as `child`, for each action. `copy_range` on a postflop node takes the index `path` that the
node read lists beside the `nativePath`.

Node reads are small by default, preflop and postflop. A summary carries no per-hand rows; `view: "classes"` or
`"combos"` adds them, `fields` picks the numbers (`weight`, `liveCombos`, `freq`, `ev`, `bestEv`, `playedEv`, `equity`, `reach`;
default `freq`, `bestEv`), `hands` keeps only the named classes, and `format: "table"` (the default)
sends rows as arrays under one header. Tool results are compact JSON. Two pairs are easy to misread:
`bestEv` is each combo's best response, `playedEv` the EV of the strategy actually played (far lower in a
locked node); a class's `weight` divides by all of its combos, board-blocked ones too, and `liveCombos`
says how many the board leaves.

Three things save whole calls. The node readers pick rows on the server: `sort` (`weight`, `bestEv`, `playedEv`, `equity`,
`reach`, or one action by index such as `freq:1`), `top` (the first N) and `mixed: true` (only hands that take
two or more actions). `read_across_solves` takes a formation (`simId` and `preflopNodeId`) in place of solve
ids and reads every presolved flop of it, 50 per page. And nothing has to be found by trial: `list_sims`
filters the catalog, `list_postflop_spots` without a `simId` searches the formations of every sim, and
`read_preflop_nodes` takes a `line` in words (`"CO raise 2.5, BTN call"`) in place of action indices.

Every other answer is lean as well. Lists (`list_sims`, `list_postflop_spots`, a formation's flops, `my_solves`,
the saved solves, the charges of `credit_history`, the flop report's rows) come as one `columns` header and
`rows`. A field with nothing in it is left out. A read of several nodes carries one `cite` for the sim or
solve, to which a node adds `&p=` and its path (preflop) or `&fp=` and its nativePath (a flop solve);
`read_across_solves` sends `seats` and a `citePattern` once when every solve shares them. Full range
strings are thousands of tokens each, so `open_postflop_spot` and `arrival_ranges` send them only when
asked (`ranges: true`, `text: true`).

The units, the shape parameters and the spending rules are sent once per session as the server's
instructions, not in every tool description: the tool list is about 25 KB where 0.8.0 sent 35 KB.

Set `CORTEX_READ_ONLY=1` in the server's `env` to leave out the three solve tools: a
session that only reads then loads twenty-two tools (about 21 KB) and cannot spend whatever the token allows.

## What it costs

When a solve leaves you with fewer credits than your plan's mark, the agent tells you once per session how many
are left, when they reset and where you can top up if you want to. Nothing is ever bought for you.

Twenty-two of the twenty-five tools never cost a credit: they read or keep your libraries. Three can
spend, one credit per solver run: `solve_board` (one credit for a board the library does not hold),
`solve_custom` (one when the spot is customized, two with a best-size sizing mode — two solver passes —,
nothing when it equals a solve that exists) and `lock_and_solve` (one). Each of the three takes `quote: true`: the same arguments, nothing runs,
and the answer says whether the solve exists (`outcome`: existing, inFlight, isomorphic, new, evicted or failed)
and how many credits the real call would take. A quote is free and spends no solve start; it does not
check whether you have the credits left. A solve that already exists
answers at once for free (`reused: true`); a new one is scheduled on the solver and spends real GPU
time. The allowance is per billing period; whether more can be bought is the host's: `check_capacity`
and a 402 carry a `purchaseUrl` only when the host sells credit packs. The server tells the agent to say so in its answer and to call `check_capacity`
before a session that will solve. Reads are free inside a per-token fair-use budget.

### Keeping solves

A solve you start or join through the API is kept for you for 7 days after your last API read of it,
without saving it; every read moves the date, and `my_solves` shows it as `keptUntil`. A saved solve
stays until you forget it. Any other solve can be swept from storage once nobody opens it. When one of
your solves was swept, reading it stops with `reason: "evicted"` and `rerun`: the `solve_custom`
arguments that run the same spot again, at the normal price (or `currentSolveId`, when it has been
solved again since). `saved_solves` marks a saved solve whose files are gone with `evicted`; a solve
in that state cannot be saved. Sizes are set per street: a turn or river is its own solve off a flop leaf.

Scopes: `read` for every read tool, `solve` for the three solve tools and for the writes of
`saved_ranges`, `size_presets` and `saved_solves`. A read-only token cannot spend or save.

### End-of-street values

One solve is one street. At a node where the next card would be dealt, a flop solve reports the solver's
own value for the rest of the hand, not an average over turn solves. A turn dealt off that leaf is a
separate solve with its own sizes, and its values can differ by a few big blinds. How the solver arrives
at the end-of-street value is not documented yet; when a conclusion hangs on it, deal the turns that
matter and compare.

## Updates

The server does not update itself. When the host hands out a newer version than the one you run,
`check_capacity` says so in its first line (`update`) and the agent tells you. Install the new version the
same way as the first one; it replaces the old copy. The agent does not download or install it unless you
ask. From 1.0.0 the package follows semantic versioning, an installed version keeps working, and a version
is only retired with at least 45 days' notice in that same line.

## When something is off

Start with the self-test. It checks the setup step by step and says in plain words what is wrong and what
to do:

```
npx -y poker-cortex-mcp doctor
```

Run it with the same `CORTEX_BASE_URL` and `CORTEX_API_TOKEN` the server gets (from the downloaded bundle:
`node poker-cortex-mcp.mjs doctor`). It sends one read of your standing, changes nothing, costs no credits
and never prints the token. Inside a session the agent has the same report as `check_setup`: ask it
"check the Cortex setup".

| Check | A failure means |
|---|---|
| Node | Node is older than 20 |
| Token set | `CORTEX_API_TOKEN` is empty or not a `cxa_` token |
| Host address | `CORTEX_BASE_URL` is empty, not a URL, or plain http to a public host |
| Host reachable | no answer: no connection, or a firewall, VPN or proxy holds Node back |
| Token accepted | the host refused the token (mistyped, revoked, expired) or the account may not use the API |
| Token rights | a note, not a failure: the token can read but not solve |
| Version | a note, not a failure: a newer version is out, or this one has a last day |

A setup that cannot work does not keep the server from starting. It connects, sends nothing, and every tool
answers `stop: true` with `reason: "setup"`, the failed checks and what to do, so the agent can tell you. The
same stop comes back when the host refuses the token or the account may not use the API.

What the single answers of the API mean:

| Answer | Meaning | What the agent does |
|---|---|---|
| `404` on every tool | the host runs with the agent API switched off | stop |
| `401` | the token was refused: revoked, mistyped, expired | **stop** (`reason: "setup"`); the answer carries the self-test's findings; ask for a fresh token |
| `403 { reason: "scope" }` | the token lacks `solve` (or `read`) | stop; a token with the scope is needed |
| `403 { reason: "access" }` | the account may not use the API (no plan with API access) | stop |
| `403 { reason: "street_locked" \| "custom_locked" \| "presolve_locked" }` | the plan cannot start that solve | fall back to library boards |
| `404 { reason: "evicted" }` on one of your solves | its files were swept | **stop**; `rerun` runs it again (normal price), or read `currentSolveId` |
| `429 { reason: "rateLimited", scope, retryAfterSeconds }` | `scope: "token"`: the token's bucket is empty. `scope: "ip"`: the request budget of your address is used up, by every token and script behind it together | **stop**; do not retry before `retryAfterSeconds`. On `ip`, slow down everything that runs from that address, not only this agent |
| `429 { reason: "inFlight", cap }` | the account has its cap of solves in flight | **stop**; wait for one to finish |
| `429 { reason: "quota", pool, windowDays }` | only from a host older than 2026-11-27, which counted API solves against the viewer's solve pool. Temporary: a per-day pool starts again at 00:00 UTC. Nothing was charged | **stop**; send the same call again after `retryAfterSeconds`, once |
| `402 { reason: "credits", price, remaining, purchased, resetsAtUtc, purchaseUrl? }` | no solve credits left, allowance and packs both spent | **stop**; name the reset date, and where the user buys a pack only when `purchaseUrl` came back (a host without a shop sends none) |
| `503` with `Retry-After` | storage or the solver briefly unavailable; nothing was scheduled | the server already retried once; stop |
| `503 { reason: "lockEngine" }` | locks sent with a first solve need the solver that checks them against the tree, and none is running; nothing was started or charged | solve without locks, then `lock_and_solve` on the result, or try later |

A solve is limited by three things: the rate limit (429 `rateLimited`), the credits (402) and the
in-flight cap (429 `inFlight`). The viewer's solve pools do not apply to solves through the API.

The server turns every **stop** into a result with `stop: true`, the reason, `retry` and one line of
advice, so an agent reads what to do next instead of guessing; it never retries a 429 or 402 itself.
`stop: true` means: do not repeat the call now, and never in a loop. It never bans a request for good.
`retry` says what comes next:

| `retry` | Meaning | Which stops |
|---|---|---|
| `afterWait` | the same call works once `retryAfterSeconds` have passed | `rateLimited`, `503` |
| `whenChanged` | the same call works once what the advice names has changed | `setup` (the user fixed what the checks name), `inFlight` (a solve finished), `credits` (the allowance reset or a pack was bought), a timeout on any call but `read_across_solves` (the host answers again) |
| `never` | repeating the call cannot work; do what the advice says | `evicted` (use `rerun` or `currentSolveId`), a timeout of `read_across_solves` (ask for fewer solves per call) |

## Rules the server gives the agent

- Read before you claim: every number in an answer comes from a tool result; cite the `cite` path.
- Units: frequencies and weights are fractions of 1; `evBb` and `bestEvBb` are big blinds; `reach` is
  how often the acting seat holds the hand here given its own earlier actions on the line.
- Preflop sims carry no equity. Postflop reads carry it on every solve: the solver's where the solve
  stored it, otherwise computed on the host from both ranges at the node. `equitySource` says which
  (`solver`, `computed`, or `mixed` when a read holds both).
- Before `solve_board`, look at `open_postflop_spot`: a board in `flops` or `continuations` answers at
  once. Say when a solve was scheduled (`reused: false`).
- A solve still pending or running when the wait ends is followed up with `check_solve(configHash)`,
  never by calling the solve tool again.
- Before a study task (a review, a comparison, a report), look at `skills` and follow the one that fits.
- Study only: the agent does not advise on a hand that is being played right now.
- A result with `stop: true` ends this attempt: relay the advice to the user, do not loop. `retry` says
  when the same call can be sent again.

A one-line guard you can add to your agent's instruction file (Claude Code: `~/.claude/CLAUDE.md`):

> Before calling cortex solve_board for a board that open_postflop_spot does not list, ask me first.

## Privacy

Your token lives in your harness's own configuration on your machine and is sent only to
`CORTEX_BASE_URL`, over https unless you opted out for a local host. The server stores nothing, logs nothing but its own startup line, and makes no
other network call.

## Development

```bash
git clone https://github.com/PokerCortex-Solutions/poker-cortex-mcp.git
cd poker-cortex-mcp
npm ci
npm test            # builds, then node --test against a fake fetch; no network
CORTEX_BASE_URL=https://poker-cortex.com CORTEX_API_TOKEN=cxa_… npm run smoke   # drives the built server over stdio against the live host
```

`npm run mcpb` builds the Claude Desktop extension into `mcpb-out/` (the single-file server, a manifest and
an icon, packed with Anthropic's `mcpb` tool, which npx fetches); `npm run mcpb -- --host <url>` points it at
another host.

The server is TypeScript over the official MCP SDK, stdio transport, two source modules for the
preflop and postflop tools and one client that holds the token.

`test/fixtures/contracts/` holds one sample answer per API response shape. The PokerCortex server's own
test suite writes them from its response records, and `test/contracts.test.js` runs every tool's shaping
code over them: a field the server renames or drops fails here as a hole (`undefined`, `NaN`) before a
release. `test/fixtures/shaped/` snapshots what the agent then reads; `UPDATE_SNAPSHOTS=1 npm test`
accepts an intended change. Issues and pull requests are
welcome on GitHub; the maintainers apply accepted changes in their own tree and publish from there,
so the history here is one commit per release.

## License

MIT. PokerCortex, the solver library and the API are a separate, paid service under their own
[terms](https://poker-cortex.com/legal?tab=terms).
