# Changelog

All notable changes to `poker-cortex-mcp`. The server talks to the PokerCortex agent API; a version
here does not change what the API offers, only what the server exposes and how it is installed.

## 1.1.0 - 2026-12-24

Studies over many flops in one call.

- New `group_combos`: one node on up to 200 flops (named solves, or a formation), with the acting player's combos
  summed into groups on the server. A question like "BB facing a 33% bet on 53 flops, no pair and no draw, split
  by suit" used to be about 250,000 numbers through `read_across_solves`; it is now a table of a few rows.
- Group by up to three features: `madeHand` and `draw` (the hand classes of the viewer's Hand Class panel),
  `suitCase`, `backdoorFlush`, `backdoorStraight`, `overcards`, `kicker`, and of the flop `flopSuits`,
  `flopPaired`, `flopHigh`, `flopBroadways`. `filter` keeps the values that count; `weights` gives a flop a weight
  other than 1.
- Per row: its share of the range, how often it takes each action (`freq:`), its part of everything that takes
  the action (`of:`), and EV; `equity: true` adds equity. `matched` is all rows together, `total` the whole range.
- `foldTo` adds the blocker number `oppFold`: how often the opponent folds to our bet or raise with the row's own
  cards taken out of their range, beside the same number for the whole range.
- Flops that are not in the numbers are listed with the reason (`skipped`, `failed`), never dropped silently. A
  call that runs out of time answers `status: "partial"`; the same call again goes on where it stopped.
- `solve_custom` takes `ipRaiseGeo` and `oopRaiseGeo`: the geometric raise on a flop or turn raise row, worked
  out for each bet faced, beside the raise sizes or alone (`raiseSizes: []`). Such a solve runs on PokerCortex's
  own solver only; when it cannot take one, the answer is a stop with reason `raiseGeoEngine` and nothing is
  charged. A solve's config reads the two flags back.
- `solve_custom` takes `reraiseSizes` and `oopReraiseSizes`: a player's sizes for a raise on a street that already
  has one (the 3-bet and every raise after it). Omitted, the player re-raises from its raise sizes, as before.
  Such a solve runs on PokerCortex's own solver only; when it cannot take one, the answer is a stop with reason
  `reraiseEngine` and nothing is charged. A solve's config reads the two lists back.
<!-- Built, switched off (ServerOptions.preflopBeta) until the preflop solver beta is released:
- New for testers of the preflop solver beta: `solve_preflop` solves a preflop game on PokerCortex's own, new
  engine, from a library sim's tree with your stack, ante or rake, or from a free configuration (seats, open
  sizes, raise sizes, raise cap). Free of credits, with a daily allowance and one solve at a time. The result is
  a sim only you can read, with `open_sim` and `read_preflop_nodes`. `check_preflop_solve` follows a solve, or
  lists your allowance, the limits, the sims a solve may start from and your solves. An account outside the beta
  is told so and nothing is started.
-->
- 25 tools, 22 with `CORTEX_READ_ONLY=1`. Needs a host that has the grouped read; an older host answers 404.

## 1.0.0 - 2026-12-10

The release version for the seat presale and the opening. No change to the tools since 0.21.0: 24 tools, 21 with
`CORTEX_READ_ONLY=1`.

## 0.21.0 - 2026-12-09

Node locks with the first solve.

- `solve_custom` takes `locks` (and `scope`): the nodes are locked from the first iteration, so a changed tree
  with a locked node is one solver run and one credit. Before, it took an unlocked solve of the new tree and then
  `lock_and_solve`: two runs, two credits, twice the wait.
- With no solved tree to read, each such lock says where its strategy comes from: `lockFrom` copies a node of a
  solve you already have (same board, or a flop that differs only by suits), or the `strategy` carries `*` with
  one frequency per action of the node. Class and combo rows go on top of either.
- A copy is checked before anything runs: when the node's sizes differ between the two trees the call is refused
  (`reason: "from"`) and costs nothing. A hand-written lock that does not fit the tree fails the solve; the error
  names the actions the node really has, and the credit comes back.
- `lock_and_solve` takes `lockFrom` too: a node of the base starts from another solve's node in place of its own
  strategy. `strategy` is optional then.
- Solve answers and quotes carry `locks`, the number of locked nodes.
- Needs a host that knows the new fields. The server asks the host once, with a free quote, before it sends
  locks this way; on an older host it starts nothing and says so, instead of paying for a solve without them.
- No solver that checks locks running: the call stops with `reason: "lockEngine"`, nothing is charged, and the
  two-step way still works meanwhile.
- `solve_custom`: `iters` is accepted from 100 to 3000 (was up to 50000), the same range the API takes since
  2026-12-09. It is an accuracy setting, not a direct iteration count: 1000 is the standard target, 3000 the
  high-accuracy target, and nothing above 3000 made a solve more accurate. Runs of 20,000 and more failed.
- No new tool: 24 as before. `solve_board` is unchanged; `solve_custom` with an empty config is the same tree.

## 0.20.0 - 2026-12-09

An extension for Claude Desktop.

- PokerCortex hands the server out as a Claude Desktop extension (a `.mcpb` file): open it, paste your token,
  switch it on. No Node to install, no file to edit. Claude Desktop keeps the token in the system's key store.
  The extension has a "Read only" switch that takes the three solve tools away.
- Installed that way, `check_setup` points to the extension's settings (Settings, Extensions, PokerCortex,
  Configure) when the token is missing, mistyped or refused, in place of naming a variable.
- For developers: `npm run mcpb` builds the extension from the source (`npm run mcpb -- --host <url>` for
  another host).

## 0.19.0 - 2026-12-08

A word when your credits run low.

- After a solve, when you have fewer credits left than your plan's mark (250 on an API seat, 50 on Pro, 20 on
  Core; the host sets it), your AI tool tells you once how many are left, when they reset, and where you can top
  up if you want to keep going. Once per session, as a suggestion. A plan that cannot top up is not told.
- `check_capacity` says the same in its advice when credits are under the mark.
- The check after a solve is one free read of your standing; it stops once you have been told.

## 0.18.0 - 2026-12-08

A greeting on your first session, and when you come back.

- `welcome`: the start of a session. The host says whether a greeting is due (your first session, or your first
  after a couple of weeks away) and names up to three workflows that are easy to try. 24 tools now (21 with
  `CORTEX_READ_ONLY=1`).
- You do not have to ask for it: when a greeting is due, the server adds it to the first tool answer of the
  session, and your AI tool greets you after answering what you asked. One greeting per session at most, and
  none when you were here recently.
- The instructions and the `get_started` prompt now use `welcome` in place of the first-contact line of 0.17.0.
- Needs a host that has the welcome; on an older host everything works as before, without the greeting.

## 0.17.0 - 2026-12-08

A first answer for a new user.

- The server's instructions now say what to do on a first contact: when you open without a task (a greeting,
  "what can you do", a fresh install), your AI tool says briefly what it can do with PokerCortex, reads the
  `skills` list and offers one workflow as an example you can start with one sentence. It spends no credits
  unasked.
- A prompt, `get_started`, for AI tools that list a server's prompts (in Claude Code: `/mcp__cortex__get_started`
  under the name you registered the server with): the same greeting on request, plus your solve credits.
- No new tool and no change to an existing one.

## 0.16.0 - 2026-12-01

A self-test for the setup.

- `poker-cortex-mcp doctor` (add `--json` for the report as JSON): checks Node, the token, the host address,
  whether the host can be reached, whether it accepts the token, the token's rights and whether this version
  is current. Each check says what was found and, where it fails, what to do next. It sends one read of your
  standing, changes nothing and costs no credits; the token is never printed. The exit code is 1 when a check
  failed.
- `check_setup`: the same report as a tool, so an agent can run it when calls fail for a reason that is not
  about one request and tell you the fix. 23 tools now (20 with `CORTEX_READ_ONLY=1`).
- The server now starts even when its configuration cannot be used (no token, no host, a value out of range).
  Before, it exited and your AI tool only showed a server that failed to start. Now it connects, sends nothing
  to the host, and every tool answers with a stop (`reason: "setup"`) that carries the self-test's findings, so
  the agent can tell you what to fix. The server's instructions lead with the problem.
- A refused token (401) and an account without access (403 `access`) get the same stop with the findings
  instead of the bare status.

## 0.15.0 - 2026-11-30

The read across solves no longer invites a retry loop when it runs long.

- `read_across_solves`: a timeout now stops with `retry: "never"` and the advice to ask for fewer solves per
  call (5 to 10 `solveIds`, or a few `boards` of a formation) instead of "check that the host is up". Asked
  for many solves that are not cached, the call can outlast the request timeout, and the same call again
  takes just as long; agents in the beta repeated it for minutes.
- A host from 2026-12 on ends such a call after about 15 seconds by itself and answers the solves it got to
  with `next`: pass it as `after` to go on, as with any paged answer. The tool description says so. An
  answer can therefore hold fewer than 50 solves.
- A timeout on every other call reads as before.

## 0.14.0 - 2026-11-28

Skills: study workflows the host publishes, for an agent to fetch and follow. Needs a host with the
`/skills` routes; on an older host the tool answers that there are none.

- New tool `skills`. Without a name it lists the skills (name, title, when to use); with a name it returns
  the steps. The texts live on the host, so they change without a new package version. Free. Twenty-two
  tools, nineteen with `CORTEX_READ_ONLY=1`.
- Update notice. The server names its version on every request (`User-Agent: poker-cortex-mcp/0.14.0`), and
  `check_capacity` leads with an `update` line when the host hands out a newer version: which one, where to
  download it and, if this version has an announced last day, that day. The agent passes it on; it does not
  download or install anything unless the user asks. Needs a host that answers `client` on `/me`.
- The server instructions say the tools are for study: the agent does not advise on a hand that is being
  played right now.

## 0.13.0 - 2026-11-27

A beta tester's batch of custom solves was refused twice with 429 `quota` and `stop: true`, with nothing
saying when, or whether, the two could be sent again. The fix on the host: a solve through the API no
longer counts against the viewer's solve pools and is never refused by them. Three things limit a solve:
the rate limit, the credits and the in-flight cap.

- Every `stop: true` result carries `retry`, which says what the stop means. `afterWait`: the same call
  works once `retryAfterSeconds` have passed (a rate limit, a 503). `whenChanged`: it works once what the
  advice names has changed (a solve finished, credits are back). `never`: repeating the call cannot work;
  do what the advice says (an evicted solve). `stop: true` never bans a configuration for good.
- 429 `quota` comes only from a host that does not have the fix yet. The advice now says that it is
  temporary, that nothing was charged or started, and when the same call works again: a per-day pool
  starts again at 00:00 UTC, and `retryAfterSeconds` counts down to it.
- `check_capacity` no longer lists the viewer's solve pools. They do not apply to API solves, and a pool
  that had hit its daily cap was shown as "unlimited". `postflop` says whether the account can solve.

## 0.12.0 - 2026-11-25

A beta tester's questions about how the library is built. Needs a host that lists one flop per class.

- `open_postflop_spot` lists one flop per flop class. A formation used to list the suit-relabeled
  views of a flop too (the same solve on another board, created when someone opens that board), so
  `flopsTotal` could exceed the number `list_postflop_spots` shows. The two now agree and
  `canonicalFlops` is left out. A relabeled board still answers when `boards` names it.
- `read_across_solves` over a formation reads one solve per flop class; it used to read a class
  twice where a relabeled view existed.
- Each flop carries `classSize`: how many of the 22,100 dealt flops its class stands for (24 rainbow,
  12 two-tone, 4 monotone, fewer on paired boards). Weight a flop by it in an average over dealt flops.
- Each presolved turn and river carries `line`, the leaf it was dealt from in words that are the same
  on every board (`xx` check-check, `xbc-s` check, smallest bet, call; a river names the flop line
  then the turn line, `xx>xbc-s`), and `rankWeight`. The library deals one card per rank off a leaf,
  so weight a card by `rankWeight` (the unseen cards of its rank) in an average over runouts.
- An answer that lists turns or rivers says so in `continuationsSample`: they are a sample, and how
  to weight it.

## 0.11.0 - 2026-11-24

Beta bug reports of 2026-11-23. Needs a host with the narrowed spot read, `scope` on a 429,
`evicted` on a saved solve and equity on the node reads.

- `open_postflop_spot` no longer returns every turn and river of the formation with each call (about
  1 MB on a large formation, whatever `limit` or `boards` said). The answer carries the flops asked
  for and `continuationsTotal`; `continuations: true` adds the turns and rivers under those flops, at
  most 200 (`continuationsCut` says when more exist: name fewer `boards`). `boards` and `limit` are
  applied on the host, so the answer is small on the wire too.
- `flopsTotal` counts the boards solved; `canonicalFlops` is added when it differs: the distinct flop
  classes, which is the number `list_postflop_spots` shows.
- Postflop reads carry equity on every solve. Where the solver stored none, the host computes it from
  both ranges at the node, and the answer says so with `equitySource`: `solver`, `computed`, or `mixed`
  when a read holds both. A computed value is the hand's equity against the opponent's range at that
  node over all runouts; a computed node average weights each hand by how much of the opponent's range
  it can face, so the two seats add up to 1.
- A 429 `rateLimited` carries `scope`: `token` (this token's budget) or `ip` (the request budget of
  the address, shared by every token behind it). The advice names which one refused.
- `saved_solves` marks a saved solve whose files are gone with `evicted`, and shows its board. Saving a
  solve whose files are gone stops with `reason: evicted` instead of creating a pin that cannot be read.
- Fixed on the host: a solve the storage sweep deleted is no longer listed as done in `my_solves`.

## 0.10.0 - 2026-11-20

Beta requests of 2026-11-20 (`Documentation/AgentApi/beta-user-requests-and-analysis-part-one.md`).
Needs a host with the new node fields.

- New fields on the node readers, only when named in `fields`: `liveCombos` (class rows: how many of the
  class's combos the board leaves; `weight` still divides by the full class size) and `playedEv` (class
  and combo rows: the EV of the strategy actually played, beside the best-response `bestEv`). `sort`
  takes `playedEv`.
- The server instructions say what `bestEv` and `weight` mean, and that sizes are set per street by
  solving that street.
- `list_sims` shows the rake behind the label (`rakePct` in percent, `rakeCapBb`), the solver build
  and the solve date. `list_sims` and `list_postflop_spots` filter on `rake` (the label, e.g. NL50 or
  cEV) and `coldCalls` (Simple or Extended).
- `read_postflop_nodes` with `context: true` on a turn or river solve adds `inherited`: the pot and
  effective stack it started from and one line per seat with its range in combos and classes. Its
  `config` still leaves pot, stack and ranges null, since those come from the parent.
- `solve_board`, `solve_custom` and `lock_and_solve` take `quote: true`: the same arguments, nothing
  runs, and the answer says whether the solve exists (`outcome`) and the credits the call would cost.
  Free, and it spends no solve start. Shorter parameter texts on the solve tools keep the tool list
  inside its 25,500-character budget.
- A read of one of your solves whose files were deleted stops with `reason: evicted` and `rerun`: the
  `solve_custom` arguments that run the same spot again (normal price), or `currentSolveId` when it has
  been solved again since.
- `my_solves` shows `keptUntil`: a solve you start or join through the API is kept for 7 days after
  your last API read of it (each read moves the date), without saving it. `saved_solves` may hold twice
  your plan's cap through the API.

## 0.9.0 - 2026-11-18

Twenty-one tools where 0.8.0 had twenty-five, and a tool list of about 25 KB where it was 35 KB:
what every session loads before its first call. Needs a host with the row selection, the formation
query, `GET postflop-spots`, the `sims` filters and `line` on `GET sims/{id}/nodes`.

- New on the node readers: `sort`, `top` and `mixed` pick rows on the server (the ten hands held
  most, the hands that bet most, only the hands that mix).
- New on `read_across_solves`: a formation (`simId` + `preflopNodeId`, optionally `boards`) in
  place of `solveIds` reads every presolved flop of it, 50 per page with `asked` as the total.
- New on `read_preflop_nodes`: `line` names the node in words (`"CO raise 2.5, BTN call"`); a step
  the tree lacks answers with who is to act and the actions on offer.
- New on `list_sims`: `players`, `stackBb`, `site`, `type`, `q`.
- `list_postflop_spots` without `simId` lists the formations of every sim you can open, with the
  sim filters, `potType` and `line`, paged.

- **Breaking:** `read_postflop_node` is gone. `read_postflop_nodes` reads one node as well as many
  (`paths: ["r:0:c"]`); nodes are named by `nativePath`, which every action carries as `child`. The
  solve's pot, stacks, lineage and config come with `context: true`.
- **Breaking:** `read_node` is now `read_preflop_nodes`. `path` is gone: `paths` names the nodes
  (default the root) and `depth` reads one node with its subtree. The answer is always a list
  under `nodes`.
- **Breaking:** `read_combos` and `read_postflop_combos` are gone. Ask the node readers for
  `view: "combos"` with `hands: ["AKs"]`. The postflop combo rows no longer flag blocked tiles; a
  combo the board or an earlier fold removes is simply not listed.
- **Breaking:** `copy_postflop_range` is merged into `copy_range`, which takes `simId` for a preflop
  node or `solveId` for a postflop node.
- Tool descriptions are short. The units, the shape parameters (`view`, `fields`, `hands`,
  `format`), paging and the spending rules are sent once as the server's `instructions`.
- **Breaking:** lists are tables (`columns` once, then `rows`): `list_sims` (with one `flags`
  column), `list_postflop_spots`, the `flops` and `continuations` of `open_postflop_spot`,
  `my_solves`, the list of `saved_solves`, the `charges` of `credit_history` and the `rows` of
  `read_flop_report` (a `freq:<action>` column per action; `overall` is keyed by action).
- **Breaking:** `open_postflop_spot` sends the two starting ranges only with `ranges: true`, and
  `arrival_ranges` sends the Copy Range strings only with `text: true` (the class weights stay;
  a class at 0 is left out). A full range string is thousands of tokens.
- **Breaking:** a read of several nodes has one `cite` for the sim or solve and none per node; one
  node read alone carries its own. `read_across_solves` sends `seats` and `citePattern` once when
  every solve shares them. The echo of `view` / `fields` / `format`, `shown` and `more` are gone;
  `next` is present only when there is a next page.
- **Breaking:** `my_solves` drops `preflopSolveId`, `preflopNodeId` and `finishedAt` and carries
  `configHash` only for a solve still in flight; the sim and spot of a solve come with
  `read_postflop_nodes(context: true)`.
- The `units`, `scope`, `format`, `note` and `next` sentences are out of the answers (a solve still
  in flight keeps its one-line `next`); empty fields are left out.
- New `CORTEX_READ_ONLY=1`: the server leaves out `solve_board`, `solve_custom` and
  `lock_and_solve`, for sessions that only read.

## 0.8.0 - 2026-11-18

Needs a host with the bulk node reads (`GET postflop/solves/{id}/nodes`, `POST postflop/nodes/query`,
`GET sims/{id}/nodes`).

- New `read_postflop_nodes`: many nodes of one solve in one call. Name them with `paths`
  (nativePaths), or read the whole street narrowed by `under`, `depth` and `player`. Paged with
  `next` / `after`.
- New `read_across_solves`: the same node(s) on up to 50 solves in one call, for cross-board
  studies. A solve that cannot be read answers with a status in its own entry; a path a tree lacks
  is listed in `missingPaths`.
- **Breaking:** `read_postflop_node` answers a summary by default (who acts, each action's
  frequency, the node EV and equity) and no longer sends every hand class. Ask for
  `view: "classes"` or `"combos"`, with `fields` and `hands`, when per-hand numbers are needed.
  The node sits under `node`; actions are objects (`label`, `freq`, `child`, `potPct`, `ends`)
  whose index is their position. With `path: []` the solve's context is still there, without `root`.
- **Breaking:** `read_node` answers a summary by default too, with the same `view`, `fields`, `hands`
  and `format`. It reads several preflop nodes in one call: `paths` names them, `depth` reads a node
  together with the nodes up to three actions below it; paged with `next` / `after`. Actions are
  objects (`label`, `freq`, `ends`), the line is text, and the viewer link is absolute.
- **Breaking:** `open_sim` returns the sim's headline and a summary of the root; its `hands`
  parameter is gone. Use `read_node` with `view: "classes"` for per-hand numbers.
- Node rows default to `format: "table"`: one `columns` header and row arrays, with a column per
  action for `freq` and `ev`.
- Tool results are compact JSON, not indented. The units text moved from every postflop node and
  combos answer into the tool descriptions.
- A solve's viewer link is resolved with one small read; it used to take a solve detail per street.
  The links of the node reads are absolute and come from the host.
- `check_capacity` shows the host's per-IP request limit for the API (`requestsPerMinutePerIp`).
  The rate-limit advice points at the two bulk reads.

## 0.7.2 - 2026-11-10

- The package carries `standalone/poker-cortex-mcp.mjs`: the server and its two dependencies in one
  file, built with esbuild. `node poker-cortex-mcp.mjs` runs it with nothing installed besides Node
  20, so the install bundle a PokerCortex host hands out no longer needs npm, a network or a global
  folder. `dist/` and the `poker-cortex-mcp` command are unchanged.

## 0.7.1 - 2026-11-08

- Text only. The exhausted-credits advice names a credit pack only when the host returned a
  `purchaseUrl`; a host that sells none (the closed beta) is told so instead, so the agent never
  points its user at a shop that is not there. The README's cost section follows the API's table
  (one credit per solver run, two for a best-size solve) and marks `purchaseUrl` optional.

## 0.7.0 - 2026-11-06

- The credit allowance resets on the API plan's billing date, not on the first of the month.
  `credit_history` takes `period` (any day, `yyyy-MM-dd`, inside the billing period you want;
  default the current one) and pages with the host's own `previous` / `next`; `month` still asks
  for a calendar month. The summary names the period ("2026-11-20 – 2026-12-19"). `check_capacity`
  and the 402 advice speak of the billing period.
- Solve prices follow the API's new table, one credit per solver run: `solve_custom` costs 1, or 2
  with a best-size sizing mode (two passes); `lock_and_solve` costs 1. The tool descriptions say so.
- `credit_history`: a charge carries `refunded` (the credits given back). A best-size solve whose
  second pass failed reads "1 kept for the first pass" instead of "the credits were given back".

## 0.6.0 - 2026-11-04

- New tool `check_solve`: the state of a scheduled solve by its `configHash` (pending / running with
  the queue position, done with the solve id and viewer link, failed with the error), waiting up to
  `waitSeconds`. Free and read-only. The solve tools' "still running" answer now points at it instead
  of telling the agent to call the solve tool again.
- New tool `my_solves`: every solve you started, in the viewer or through the API, newest first and
  in every state, failed ones with their error; board, street, parent street, sizes, custom / locked,
  saved. Pages with `before`, narrows with `state`. Free and read-only.
- New tool `credit_history`: what one UTC month's API credits went on (`month` as `yyyy-MM`, default
  the current month). Each charged solve with its board, street, price, whether it came from the
  allowance or purchased packs, the token and, for a failed solve, the refund; pack purchases and
  adjustments; totals that add up to `check_capacity`'s used credits. Free and read-only.

## 0.5.1 - 2026-11-03

- `CORTEX_BASE_URL` must be https. Plain http is accepted only for `localhost`, `127.0.0.1` and `::1`,
  or anywhere with `CORTEX_ALLOW_INSECURE_HTTP=true` on a network you trust. The token is a bearer
  secret and never travels unencrypted by default.
- Every request has a ceiling: 30 s by default, `CORTEX_REQUEST_TIMEOUT_MS` (1000 to 300000) to change
  it. A host that stops answering ends the tool call with `stop: true`, `reason: "timeout"` instead
  of hanging the agent.
- The solve tools' `waitSeconds` is capped at 300; the poll loop no longer overshoots its budget by a
  poll interval.
- Contract tests: every tool's shaping code runs over sample answers the server's own tests write
  (`test/fixtures/contracts/`), so a renamed or dropped server field fails before a release.

## 0.5.0 - 2026-11-01

- Twenty tools. New: `solve_custom` (the viewer's config panel: sizes per player, add all-in,
  geometric sizing, iterations, merging, solver-picked sizing modes, custom ranges, pot and stack,
  range edits, saved ranges and presets by name; 3 credits when customized), `lock_and_solve` (node
  locking with class / combo / `*` overrides and the three prior scopes, `none` by default; 3
  credits), `read_locks`, `arrival_ranges`, `read_flop_report`, and the libraries `saved_ranges`,
  `size_presets`, `saved_solves` (the viewer's pins).
- `read_postflop_node` with `path: []` now carries `config` (what the solve was built with, in the
  shape `solve_custom` takes), `hasLocks` and `solverPickedSizes`.
- The client speaks PUT and DELETE; a bodiless 204 is a result, not a parse error.

## 0.4.0 - 2026-10-30

- Published as `poker-cortex-mcp` on npm (the name `cortex-mcp` belongs to an unrelated package).
  The binary is `poker-cortex-mcp`; the harness-side server name stays `cortex`.
- `npx -y poker-cortex-mcp` is the primary install; the install bundle from Preferences → API
  access keeps working as the offline path.
- The server's reported name and version follow `package.json`.

## 0.3.1 - 2026-10-30

- `check_capacity` reports purchased credits (`credits.purchased`) and the purchase link
  (`credits.purchaseUrl`); the 402 stop advice names where the user buys a credit pack.

## 0.3.0 - 2026-10-29

- Personal API tokens: the server runs on `CORTEX_BASE_URL` + `CORTEX_API_TOKEN` alone. The
  admin login variables of 0.2.0 are gone.
- `check_capacity`: the account's standing (tier, token, this month's credits, the token's limits,
  the viewer's solve pools) with one line of advice.
- 429 (rate limit, in-flight cap, solve pool) and 402 (credits) become `stop: true` results an
  agent must not retry; a 503 is retried once honouring `Retry-After`.

## 0.2.0 - 2026-10-28

- Postflop: `list_postflop_spots`, `open_postflop_spot`, `solve_board`, `read_postflop_node`,
  `read_postflop_combos`, `copy_postflop_range`. Every result carries `cite`, the range viewer
  link to the same node.

## 0.1.0 - 2026-10-14

- First release: `list_sims`, `open_sim`, `read_node`, `read_combos`, `copy_range` over the
  preflop library.
