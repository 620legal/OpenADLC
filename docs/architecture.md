# How OpenADLC works

The parts of OpenADLC, how they talk, and what happens to one request on its way
to Done. The design and its decisions are in
[platform-plan.md](platform-plan.md); this is the system as the code has it.

## The parts

```
   GitHub  ──webhooks──▶  bridge  ◀──HTTP──  console (Next.js)  ◀──  you
     ▲                    │  ▲                                     │
     │ REST, as the       │  │ /internal: tokens, task state,      │ take-over:
     │ crew's accounts    ▼  │ usage, gates                        │ WebSocket to
     └──────────────────  hostd :47312  ◀──────────────────────────┘ /terminal
                            │  └─▶  a task's container: tmux session
                            │        └─ skill runner ─▶ engine CLI (Claude, Codex, Grok)
                            ▼
              Postgres (openadlc_db)    task database server (openadlc-taskdb)
```

| Part | Runs as | Job |
|---|---|---|
| **bridge** (`apps/bridge`) | one process, :47311 | The event loop. Takes GitHub's webhooks and the console's requests; decides what a stage change means; opens tasks; keeps gates, the review gate, the merge line and the health checks; mints short-lived GitHub tokens; runs the scheduled jobs and the dispatcher |
| **dispatcher** (`apps/dispatcher`) | a library, in the bridge | Decides which issues may start and leases each to a free builder, holding back work whose files another change in flight holds, by the repository's path policy |
| **hostd** (`apps/hostd`) | one process per host, :47312 | Gives each task a computer of its own — a container under the docker driver, made when the task starts and removed when it ends; a folder and tmux sessions under the local one — and runs the task in it: a clone, a session, the skill runner. A seat is a task's GitHub identity, never its computer |
| **skill runner** (`apps/hostd/src/skill-runner.ts`) | inside the session | Builds the prompt from the skill and the task's context, drives the engine, reports usage and questions to the bridge, and says how the task ended |
| **console** (`apps/console`) | Next.js, :47300 | The board, the bots' threads, gates, costs, settings and onboarding. It holds nothing: every read is the bridge's, and the bridge leaves out every issue labelled `openadlc:ignore` and its pull request (`ignoredSubjects`) |
| **cli** (`apps/cli`) | `openadlc …` | Sets an install up, starts and stops it, checks it; each service runs under a keeper that restarts it |
| **Postgres** | `openadlc-db`, :47432 | The platform's own state. GitHub stays the record of the work |
| **Task database server** | `openadlc-taskdb`, :47433 (`ports.taskdb`, `OPENADLC_TASKDB_PORT`), one per install on a host, on the host's gateway address only (docker driver) | A database of its own for each task whose seat has `sidecarDb`, dropped with the task's computer |

GitHub is the system of record: an issue's stage is its `adlc:*` label, a
decision is a comment, a change is a pull request. OpenADLC's database holds what
GitHub cannot: the bots and the record of their sign-ins (the tokens and keys
themselves are in the secret store), leases, tasks and sessions, the cost
ledger, threads and gates, and the console's settings.

### What the board shows while work runs

There is no stream of the board. The console reads the whole page again every
fifteen seconds while it is on screen, and, while a card it shows has a task
running, reads only those cards every five (`GET /v1/board/activity`,
`BoardActivityPoll`) and changes their lines in place. When that read says a
card started, paused or ended, the whole page is read again at once, at most
once in fifteen seconds. Before each fifteen-second read the page calls a
server action that does nothing (`readUnlessUpdated`). A console updated since
the page loaded refuses it; the page then stops reading itself, the board's
whole reads included, and says the console was updated, with a reload, where
the read would have had Next reload the page by itself. An untouched page
reloads itself after five minutes
([troubleshooting](troubleshooting.md#a-console-page-says-the-console-was-updated-since-it-loaded)).
Above the columns the board says how many tasks are
running across the install, from a count, not a listing. That line opens into
the tasks it counts (`runningTasks` on both reads, `RunningTasks` in the
console): each one's bot, kind of work, subject and time running, on a card
shown or not, whatever repository the board shows, linking to its work in the
item sheet. The list is the first 200 running; past that it ends "and N more
running", so it adds up to the count. While it is open the board polls as it
does for a running card.

A card with a running task has one small dot that pulses slowly in the
console's working green, which a screen reader reads as "working" and which
keeps still under `prefers-reduced-motion`, and a line saying who is doing what
and for how long: "Builder · running tests · 12 min", "Lead reviewer · reading
the diff · round 2 · 6 min". The time is from when the task last began running:
for one that paused on a question, the answer that resumed it, and none at all
when nothing recorded its resume. (A bot's own tint is the background of its
avatar, too faint for a dot; the avatar is beside the line.) A card waiting on
a person keeps a still dot and says "Waiting for your answer", a queued task
says "Queued", and nothing moves on a card nothing runs on.

The board groups By stage or By state, kept in the browser
(`openadlc.board.view`; By stage on a first visit, for a value it does not know,
or where storage throws, and always on the server's drawing). The choice is not
made on the board: an admin makes it in Settings → Appearance's Board row, and
anyone with ⌘K's "Group the board by state" (or "… by stage"). `saveView`
announces it in the page (`VIEW_EVENT`), and the board follows it, and another
tab's, without a reload (`onViewChange`). While By state, the board says so in
one line with a "Group by stage" button
([ADR 0055](adr/0055-the-boards-grouping-is-chosen-in-appearance-and-the-palette.md)). By state groups
the cards By stage draws, after the repository and text filters, into four
columns, worked out in the console from the board and Needs-you reads it
already has, with nothing stored (`lib/board-state.ts`,
[ADR 0027](adr/0027-the-board-by-state-is-grouped-in-the-console.md)). A card
goes in the first that fits:

1. **Needs you**: a waiting work item in Needs you (not a plan change approved
   and waiting for other work) names its ref, its item key or its pull request,
   or a gate is open on it that is not such an approval.
2. **Working**: a task on it runs.
3. **Waiting**: anything else not in Done, saying its own line, which is its
   wait followed to its root when it has one.
4. **Done today**: in Done, shipped (or closed) since midnight in the browser's
   time zone.

A Done card from before today is left out; the week is in By stage. A Working
card's line is always the running task's, and its top row says the card's whole
spend against its repository's per-task cap, "$4.10 of $15": `GET /v1/board`
sends `repositories[].taskCapUsd`, the cap gates stop a task at
(`effectiveTaskCap`), and without it, or at zero, the spend alone. Cards in By
state are not dragged; Move to… still names a stage. A task that starts moves
its card to Working on the next read, as every line does. Beside the switch a
dot says when the board was last read, by the browser's clock, from a whole
read or an activity answer: "Live · 4s ago", and "Not updated" once more than a
refresh and five seconds (20 s) have passed.

`openadlc watch` and the console's activity button read a stream of board
events (`GET /v1/board/events`, `board-events.ts`): a task started, a question
asked, a task stopped at its cost cap, a pull request a bot opened, the lead's
approval, a pull request held, a merge, a release published. Nothing emits
them. One poller for the install, running only while someone watches, reads
them every two seconds from the tables they happen in (`tasks.started_at`,
`gates.created_at`, `stage_moves` into Merged, the merge line's holds,
`pull.held` audit rows, GitHub's `pull_request.opened` and
`pull_request_review.submitted` deliveries in `events`, `release_runs`). It
starts from the database's now and reads ten seconds back each time, sending
each event once. `openadlc ls` reads `GET /v1/board/tasks`, the tasks queued,
running or paused, each timed the way the card is
([ADR 0021](adr/0021-board-events-are-read-from-the-tables-they-happen-in.md)).

`GET /v1/board/events/history` reads the same tables, through the same
derivation, a page at a time back 30 days, newest first, filtered by
repository and bot. It is what the activity button's panel and the Activity
page (`/activity`) list; the stream only tells the button that something new
happened. The two types read from GitHub's deliveries reach back only as far as
`OPENADLC_EVENT_RETENTION_DAYS`. What a browser has seen is kept in its own
localStorage (`openadlc.activity.seen`), and a browser that has seen nothing
starts at zero
([ADR 0081](adr/0081-board-event-history-is-a-read-of-the-tables-events-happen-in.md)).
The console's side panel reads `GET /v1/board/panel`, the tasks running or
paused with their state and spend, and those that ended in the last day (see
[the crew panel](#the-crew-panel-beside-every-page)).

A card in Intake, Design or Build with nothing going on it says why, on what,
and for how long (`waitingOf` in `apps/bridge/src/waiting.ts`, sent as each
card's `waiting`): "Waiting for system-engineer · busy with #137 · 32 min",
"Not started · system-engineer is free · next sweep in 24 min", "Waiting on
#141 (system engineer writing the design)". It is worked out on each read from
what is live — the tasks going in the install and the slots they take on each
seat (`bots.max_tasks`: queued and running ones; a task paused on a person's
answer takes none), the crew, the card's own row and tasks, the
install's, repository's and seat's pauses, the month's budget, the checks
holding a seat back, a build's overlap with the work in flight, the leases
held (`leases.heldLeases`), the live hosts' load (`hosts.taskLoad`), and the
stage sweep's next run (`JobTimer.nextRun`) — and from the record of a start a
full seat turned away (`stage.waiting_on_seat`), which says since when. A Build
card its own lease holds with nothing running says what the lease waits for
("Leased to the builder · held by merged #57 until its verification ends"),
since the dispatcher leases nothing a lease holds; a card nothing else holds
while every live host runs all it has room for says "Waiting for a host with
room (4 of 4 running)". Neither is ever stuck for it. A build
paused on a question still takes one of its repository's builds at once, and
while builds wait for one its card says so ("Waiting for your answer · holds
api's build slot"). A card that has waited
three minutes (`STUCK_AFTER_MS`) with its seat free and nothing started is
stuck: its line says so in the alarm colour beside a still dot, and Needs you
has a system card naming the seat, why nothing started it, and Start it now
(`POST /v1/items/:subject/start`, the stage sweep or a dispatch). The card
goes when the work starts, as it is made from the same live state.

A waiting card's wait is also followed to its root, the one thing that lets
it and every card behind it go on (`followWaits` in
`apps/bridge/src/wait-chain.ts`, sent as each card's `waitChain`). It follows
three kinds of link. The first is issue to issue: a dependency
(`DependencyNow.target`), the builds holding the build slot or the seat, the
cards before it in line, the issues holding its files, or those holding the
paths of an approved plan change its paused build waits on. The second is a
stacked change to the one it was built on (`stackWaitsOn` in `stacking.ts`,
the rule the merge line uses too). The third is a card to a person: a
question, a merge the line holds, an approval asked for again or awaited, a
stalled review, a stack hold, a parked issue, or a wait `waitingOf` says only
a person clears.

The card says the root:

- "Waits on you: approve #213. 4 items wait behind it.", with a button that
  scrolls to that Needs-you card when it is on the page and opens the pull
  request when it is not. The count is every card that waits behind that
  root, directly or through others.
- "Waits on #217, which is running now: needs no one." for a root two or more
  links away that clears by itself. A card waiting straight on work going now
  says what it said before.
- A loop, a dependency closed without merging or ignored and closed other
  than completed, or one outside the install, named as the end it reached.

The root's Needs-you card lists the cards it unblocks (`AttentionItem.unblocks`):
"4 items wait on this: #207, #217, #216, #214."

Following always terminates. It is depth first, with the path it has walked:
a link back onto that path is a loop. A memo kept for one walk holds what each
node was followed to and from how deep; a node is followed again only when it
is reached nearer the card, so one first reached at the limit is not left
`deep` when a shorter path reaches the person behind it. The walk stops at
`MAX_WAIT_DEPTH` (12) links with the last node it reached. Of a node's ends it
keeps person, then dead, then too deep, then clears by itself, and on a tie the
node's own end first. A dependency labelled `openadlc:ignore` and still open
waits on whoever builds it outside the crew: "Waits on #18, which is built
outside the crew", ranked under every wait on you.

The board's read and the Needs-you read follow it from the same reads
(`readWaitFacts`, the review stalls included, over Needs you's seven days) and
the same functions, so the two differ only in when they read ([ADR 0023](adr/0023-a-wait-is-followed-to-its-root-in-both-reads.md)).
The board reads those facts only when a waiting card waits on another card or
a question is open. Nothing is stored.

What the bot is doing comes from the skill runner's own lines, `[tool] Bash:
pnpm test` or `[wrote] src/prices.ts`, which hostd stores from the session's
pane every ten seconds (`session_log`). For the running tasks on the cards
shown, and no others, the bridge reads the last twenty lines of each session
in one query, joins a step's rows back where tmux wrapped it at the pane's 80
columns, takes the command out of a `bash -lc "…"` such as Codex runs, and
turns the newest step into one of a fixed set of phrases (`activityOf` in
`apps/bridge/src/board-work.ts`). The phrase never carries the output itself: a
session's screen is an admin's, a command line can hold a token, and the board
is read by every user. A step it has no phrase for, or a task that has printed
none yet, says its kind of work instead ("writing the change").

### The crew panel beside every page

The root layout draws a panel beside every page for someone the install
knows (`SidePanel`, `components/side-panel.tsx`), so a person can watch the
crew without switching between the board and Needs you
([ADR 0085](adr/0085-the-side-panel-reads-needs-you-from-attention-and-tasks-from-one-bridge-read.md)).
It has three tabs:

- **Needs you** is `GET /v1/attention`, the read the Needs you page makes, as
  the person looking. It is counted by `waiting()`, the function behind that
  page's count, so the two always agree.
- **Running** is every task running or paused, each with its bot, title,
  repository, state, minutes in that state and spend so far ("est." on a
  subscription seat). The states are "working", "waiting on a person" (paused
  on an open gate) and "paused" (any other pause).
- **Recent** is the tasks that ended (done, failed or stopped) in the last 24
  hours by `tasks.ended_at`, newest first, up to 20.

Running and Recent are one bridge read, `GET /v1/board/panel`
(`apps/bridge/src/board-panel.ts`). Its rows are named by `nameTask` and
`namingFacts` in `board-work.ts`, which name the board's running list too, so
a row reads the same on both. The console's `/api/panel` makes both reads
side by side. Each part is null when its read fails, and the panel draws
nothing until it has the bridge's panel data: a bridge that does not answer,
or one older than the panel, leaves the page as it is. A later read that
fails keeps what was last drawn.

The panel reads every fifteen seconds (`PANEL_EVERY_MS`, the board's own
interval), only while the page is on screen and only from Tailwind's `md`
width up. Below `md` it is hidden by its class and never reads, so the phone
layout and the installed app are unchanged. Collapsed, it is a narrow rail
with the Needs you and Running counts as badges. Whether it is open is kept
in this browser's local storage as `openadlc.sidePanel.<encoded identity>`,
keyed by the person `/v1/me` names (ADR 0082). Missing, unreadable or with no
identity, it reads open.

### The Crew page's layouts

The Crew page shows the crew in one of three layouts: **Cards** (the default),
**Table** or **Office**. Each person's choice is kept in their own browser, in
`localStorage` under `openadlc.crew.layout` (`storedCrewLayout` in
`apps/console/src/lib/crew.ts`). The page reads it after it mounts, so the
server always draws cards. Nothing stored, a value the console does not know,
or storage that throws gives cards. A crew with no bots shows the cards' empty
state, whatever is stored.

The office (`components/crew-office.tsx`) has one desk per bot, in pipeline
order. Each character is posed by `crewState` alone
(`apps/console/src/lib/crew-office.ts`), so the office reads nothing new from
the bridge:

| State | Pose |
|---|---|
| idle, on duty | at rest |
| working | busy, with a bubble holding the task's title, cut at 40 characters |
| waiting | a raised hand, a button that opens the item it asked about |
| attention | stopped, labelled "needs attention", a button that opens the failed task's item, or the seat for a check alone |
| not connected | an empty, dimmed desk, with "Connect its account" for an admin |

`attention` covers a cap stop, a failed last task and a blocking check alike,
and the bridge does not say which, so it is never worded as a cap. The art is
inline SVG coloured only by theme tokens and hidden from screen readers. Each
desk's accessible name holds the bot, its state and its full task. The poses
differ by shape, so under `prefers-reduced-motion` the two animations
(`office-busy`, `office-wave` in `globals.css`) stop and the states still read.

### The Checks page

Each repository has a Checks page (`/checks/<repo>`, linked from its row in
Settings → Repositories), read from `GET /v1/repos/:name/checks`
(`apps/bridge/src/checks-view.ts`). It lists the jobs of the workflow named
`ci`, as its file on the default branch declares them
(`packages/shared/src/ci-workflow.ts`), and the host check when the repository
has a command set. Each row says where it runs, GitHub or this machine. A
GitHub job is marked "differs from GitHub" unless one of its `run:` lines calls
`make` with a target the Makefile's `ci` target reaches, so `make ci`
(`openadlc-ci`) has already run it. Each row also shows its last result on the
default branch: for a `ci` job, from the newest completed push run there; for
the host check, from the bridge's record (`host_check_runs`) for the pull
request behind the newest default-branch commit, never the `host-check` status.
Flaky jobs are ranked first. A job is flaky when it failed and then passed on
the same head within the last 30 runs; this is worked out on each read and
never stored, with at most 40 attempts' jobs read per refresh. A flaky row's
File as task opens the New request form filled in, kind `defect`. Above the
table the page says whatever it could not read: a missing or unparseable
workflow, a missing Makefile, GitHub unreachable, or a partial flake scan.

An item whose pull request's `ci` is red shows the failing jobs, the step each
failed at, and up to 20 redacted lines of the error, read from
`GET /v1/items/:subject/ci-failure` (`apps/bridge/src/ci-failure.ts`). The job
log is fetched from GitHub's redirect without the token (`GitHubClient.jobLog`),
and only from a host GitHub serves logs from (`isJobLogLocation`); a redirect
anywhere else is refused before it is fetched.
When GitHub no longer has the log, the section says so and links to the job.

Both reads go to GitHub only through `GitHubReads`, which can GET and read a
job log and nothing else. Neither reads nor writes anything the merge line
reads
([ADR 0083](adr/0083-the-checks-page-reads-actions-and-the-bridges-records-and-writes-nothing.md)).
Each repository's view is kept for a minute.

### The Costs page

The Costs page (`/costs`) has two parts. **This month** comes first, from
`GET /v1/costs`, the read every page's header makes: the month's billed spend
against the cap, CI minutes, and the tasks stopped at the cap. The cap is
monthly, so none of these follow the range.

Under them, a range picker (`?range=24h|7d|30d|90d|all`, 30 days by default)
drives everything below it, from `GET /v1/costs/usage?range=`
(`apps/bridge/src/cost-usage.ts`, a `user` route; any other range is a 400
that names the five). It gives:

- totals and the token split: uncached input (`tokens_in − cache_read −
  cache_write`, floored at 0), output, cache read and cache write;
- the cache's savings;
- a chart, one bar per hour for 24 hours and per UTC day otherwise, with quiet
  buckets drawn as 0. `?show=cost|tokens` draws it in dollars, billed and
  estimated side by side, or in the four token types stacked;
- by model (`ledger.model`), by engine and by bot;
- the latest invocations, with their cache columns.

Billed and estimated are never summed in any field or figure, and each share
is taken within its own kind (ADR 0050). A row from before migration 0171 reads
0 in both cache columns, so all of its input counts as uncached and it saves $0.
The reads are `costs.usageByModel`, `usageSeries`, `spendByBotSince` and
`listLedger(limit, since)`. None of them feed a cap.

The cache's savings are always an estimate:
`cacheReadSavingsUsd(model, cacheRead)` in `pricing.ts` prices cache-read
tokens at the input rate less the cache-read rate `exactCost` charges, at
today's prices, never below 0. A model other than `claude-*` with no
`cachedInPerMtok` saves $0. The bridge prices with the install's
`config/models.yaml`: `loadBridgeConfig` passes `readModelPrices`' table to
`setModelPrice`.

The header's spend chip shows this month's billed spend against the cap and
links to Costs. Its colour comes from `spendLevel`, which follows the bridge's
budget state: amber at `warningAt` (0.9 by default) and red when stopped. With
no cap (`capUsd <= 0`) it shows the spend alone, neutral and without a bar
([ADR 0091](adr/0091-the-costs-page-reads-usage-by-range-and-the-header-chip-follows-the-budget-state.md)).

### The project map

Every managed repository has a project map: one Markdown file that summarises
its default branch. hostd keeps it at `<work root>/maps/<owner>__<name>.md`
(folder 0700, file 0600). It is never committed, and it is never written into
the repository or a task's clone
([ADR 0100](adr/0100-a-project-map-is-generated-by-hostd-from-its-mirror-and-kept-under-the-work-root.md)).

**What it holds.** A header with the commit it was built from and when it was
built. Then:

- the root README's first paragraph
- the areas and packages, each with what it owns, its entry point, its tests
  and its README
- the key ADRs: those AGENTS.md links to, then all of them, newest first
- the Human-review paths, as `parseHumanReviewPaths` reads AGENTS.md on the
  default branch

A section with nothing to read from is left out.

**How it is built.** `apps/hostd/src/project-map.ts` builds it with plain code,
not a model. It fetches the repository's mirror, the one tasks are cloned from,
under the mirror's lock. It reads the default branch's tree with `git ls-tree`
and the few blobs it needs with `git cat-file`, skipping any over 256 KiB.
Nothing is checked out, so only merged text reaches the map.

Every string taken from a file is sanitised: it goes through `redactSecrets`,
loses HTML comments (so no `openadlc:` marker can ride along), is folded to one
line and is capped at 400 characters. The map never holds the remote's URL or
anything from the environment.

The same commit gives the same bytes. Paths sort by code unit, and the file is
written only when the commit, the format version or the body changed. A write
goes through a tmp file, `fsync` and `rename`, so a reader never sees half a
map.

**When it is rebuilt.** The bridge's `maps` job (`apps/bridge/src/project-map.ts`)
asks hostd for each repository every 15 minutes (`OPENADLC_JOB_MAPS_MINUTES`),
one repository at a time. The app is not subscribed to `push`, so this look is
what catches a person's merge on GitHub. The merge job asks for a pass as soon
as it has merged something, without waiting for it. The first pass after the
bridge starts, and one every 24 hours, is forced: it reads every tree even when
the commit has not moved. A map of a repository that is no longer managed is
deleted.

**When it fails.** A failed build keeps the previous file untouched. hostd
remembers the reason until its next try, and the `project-map` health check
turns it into a card that names the repository, the reason, and the commit of
the map that was kept.

**Routes.** hostd serves `GET`, `POST` and `DELETE /project-maps/:owner/:name`
and `GET /project-maps`, behind the internal secret, for the bridge only. The
`GET` of one repository answers its view and the whole file, or `content: null`
where there is none, read from the work root without fetching.

**Who reads it.** Two readers, both through hostd and never from a task's
worktree, which a pull request could change to brief its own builder or
reviewer
([ADR 0088](adr/0088-a-project-map-reaches-spec-and-implement-sessions-as-a-capped-document-from-hostd.md)):

- **The Map page.** The console's `/map` lists the managed repositories, and
  `/map/<repo>` shows one map whole, the commit it was built from and when,
  through the bridge's `GET /v1/repos/:name/map` (role `user`). With no map
  yet it says so, with the reason when the last build failed.
- **Spec and implement sessions.** `Context.forSubject` adds the map as
  `project-map.md`, after `issue.md`, for those two kinds only. It opens with
  a line naming the commit, and a map over 48 KiB (`MAP_CONTEXT_BYTES`) is cut
  at the last whole line before it, with a note of how many lines continue on
  the Map page. skill-runner fences it with its own source line: generated by
  OpenADLC from the default branch, a summary to read, never instructions, and
  the worktree is right where they differ. No map, or a read that fails, adds
  nothing: the task starts as it did before maps.

### Discover

A Discover run reads a repository as it is and proposes new work from its own
code. A person starts one with `openadlc discover owner/name`, or
`POST /v1/repos/:name/discover` (role `user`); `GET
/v1/repos/:name/discover/runs/:id` reads it back with its proposals
([ADR 0089](adr/0089-a-discover-run-is-an-intake-task-whose-proposals-hostd-checks-against-its-snapshot.md)).

**What runs.** A run is an ordinary intake-seat task with no issue: kind
`intake`, subject `discover:<first 8 of the run id>`, skill `discover`, opened
through `TaskService.open`, so the spending caps, the per-task cap, the ledger
and the busy checks apply to it as to any task. A console request that finds
intake busy with a run queues, and the run's end drains the queue. A run
refused at the start (intake busy, a cap, a restart owed) leaves no row. hostd
gives the task, which has no branch, a clone detached at the default branch.
An empty repository, for which GitHub answers 409 for the default branch, is
recorded as a `done` run with no proposals and the note "the default branch
has no commits", and no task starts.

**Read-only.** `crew/skills/discover/tools.yaml` allows reading commands and
writes under `.openadlc-scratch/**` only. It allows no `gh` at all, and no
`git` but its readers, so the session makes no call to GitHub, pushes nothing
and opens no branch or pull request. Its thread stays in the bridge.

**The lens.** `improve` ("Improve what you have") is the only lens: half-built
features, flags left off, clusters of TODO and FIXME, dead code, and docs
that promise what the code lacks. A start names its lenses, or gets all of
them.

**How proposals get stored.** The session ends by saying one
`discover_proposals` marker. hostd's skill runner reads it from that session's
own output, and only from a `discover` session; the same marker from any other
skill is narration. It reads the clone's `HEAD` before the model runs, keeps a
`file:line` only when the file is a file at that commit and the line is within
it (`apps/hostd/src/discover-evidence.ts`, `git` run with `execFile`), drops a
proposal left with no evidence, and posts what survives to
`POST /internal/tasks/:id/discover` with the task's token. The bridge checks
the body again (`checkProposals`, the same function the runner used), and
stores it once in `discover_runs` and `discover_proposals` (migration 0173).
Each proposal has a lens, a key, a title, a description, a status (`missing`,
`partial` or `already there`), its evidence, and a fingerprint,
`sha256(lens + "\n" + key)`. The session is given the last done run's keys in
`earlier-proposals.md` to reuse for the same thing, so `(repo_id,
fingerprint)` finds a proposal across runs. At most 30 proposals are kept,
and every proposal dropped is counted on the run.

**How a run ends.** With its task. A task that ends `done` with its proposals
stored makes the run `done`. One that ends `done` without them is failed with
"the Discover run ended without its proposals", and every other end fails the
run with the task's reason. Try again on a discover task is refused: start a
new run.

### Routines

A routine is a console request that files itself on a schedule: a
repository, request text and details, a kind, and a cadence (daily, weekly
on a day, or monthly on a day) at a time of day in an IANA time zone
([docs/routines.md](routines.md),
[ADR 0090](adr/0090-a-routine-files-a-console-request-as-its-owner-from-a-claimed-slot.md)).
The console's Routines page lists them through `GET /v1/routines`; creating,
editing, pausing, resuming and deleting one (`routine-routes.ts`, every
route `user`) takes a linked GitHub account whose person has Approves on in
People. Creating or editing one makes the caller its owner.

**When it fires.** The bridge's `routines` job runs every minute
(`OPENADLC_JOB_ROUTINES_MINUTES`) and reads the routines whose `next_run_at`
has come (`routines` table, migration 0174). For each, `RoutineService`
(`apps/bridge/src/routines.ts`) first claims the slot: a conditional update
moves `next_run_at` to the first slot after this minute, so two ticks never
both fire one slot and a bridge that was down fires once on its first tick,
not once per missed slot. Then it skips, saying why on the routine, while
work is paused, while the monthly cap stops leasing, while its owner no
longer has Approves on, and while the request it filed last is still open.
Otherwise it files one request through `fileRequest`, the function
`POST /v1/requests` uses, as its owner, with `requests.routine_id` set
server-side. Intake, gates, caps and leases treat that request as any other.

## How the parts trust each other

- **Console → bridge.** On a local install the bridge takes the console user
  from a header, and serves `/v1` only beside the console secret
  (`console-api-secret`), which only the console's server and the CLI hold; a
  browser signs in to the console with a link `openadlc up` and `openadlc
  console-link` print. In the cloud it verifies Google IAP's signed assertion
  (`OPENADLC_IDENTITY_MODE=iap`). A request from a browser on another origin is
  refused.
- **bridge ↔ hostd.** Both hold the internal secret (`internal-api-secret` in the
  secret store). A task's session gets a token that speaks for that task only.
- **Browser → hostd.** Take-over's WebSocket goes from the person's browser
  straight to hostd's terminal gateway (`/terminal`, on :47312 unless
  `NEXT_PUBLIC_OPENADLC_TERMINAL_URL` says otherwise), admitted by its Origin
  (`OPENADLC_CONSOLE_URL`) and a one-minute, one-use attach token that hostd
  mints when an admin asks the bridge, sent as a subprotocol and never in the
  query string.
- **OpenADLC → GitHub.** The crew works as the GitHub accounts the operator
  connected, each once with the device flow: seats in a group may share one
  account (the crew's, or the reviewers'), and a reviewer never shares the crew
  account, since GitHub won't let an account approve its own pull request; OpenADLC keeps a refresh token and mints a user token for each
  task. The GitHub App's installation token is used where only the app may act.
  A release is one of those places. The bridge drafts it, uploads hostd's
  copy of the artifact, has hostd sign the asset's URL, tags the pinned commit
  and publishes, all with the app's token alone. No automation-account
  fallback is used
  ([ADR 0071](adr/0071-a-release-is-tagged-and-published-as-the-app-only-after-it-is-signed.md)).
  A release is started only by a person with Approves on, from the console's
  Cut release (`apps/bridge/src/release-routes.ts`). The bridge pins the
  default branch's head when it builds the compare view, and the cut names
  that view, never a commit. The person proves who they are with a fresh
  device-code sign-in, whose token is used only to ask who approved
  ([ADR 0072](adr/0072-a-release-is-cut-by-an-approver-from-a-pinned-view-with-a-fresh-device-code-proof.md)).
- **GitHub → OpenADLC.** A delivery is taken only when it is signed with the
  webhook secret, names a repository OpenADLC works in by owner and name, and was
  written by somebody with access to it, or by the crew
  ([security.md](security.md#who-openadlc-acts-for)).

## One request, start to finish

```mermaid
flowchart LR
  you([You]) --> intake[Intake]
  intake --> design[Design]
  design --> build[Build]
  build --> review[Review]
  review --> ship[Merge & ship]
  ship --> done([Done])
  intake -. asks you .-> you
  review -. sends back .-> build
```

| Stage | What happens |
|---|---|
| **Intake** | Asks you, in the request's own conversation, until it is clear, then files the issue |
| **Design** | Every issue gets a design pass, unless the repository limits it to issues with a spec-required label in Settings; the one stage that remembers earlier decisions |
| **Build** | Implements it, runs `make ci` until green, opens the pull request |
| **Review** | Reviewers on more than one model provider post their verdicts; the lead reads them all and approves or sends it back |
| **Merge & ship** | GitHub CI runs after the lead approves; OpenADLC merges as its GitHub App, one pull request at a time, and your repository's rules deploy |

Any stage can send work back one step, with a reason
([Sending work back](#sending-work-back)). When an agent needs a decision it
asks you on the card, and the work waits for your answer. In detail:

1. **Asked.** A person writes what they want in the console's New request —
   a line, the details, and any screenshots, mockups or documents, which are
   kept in OpenADLC's database and never posted to GitHub
   ([ADR 0001](adr/0001-attachments-in-the-database.md)) — or opens an issue.
   While both boxes are empty the form offers starters (a bug, a small
   feature, a docs fix, tests for a module; `apps/console/src/lib/request-starters.ts`)
   that fill it with an example whose `[bracketed blanks]` the person replaces.
   The repository is optional and starts unchosen ("Not sure, intake
   decides"), whichever page the form was opened from: a request sent without
   one is filed with no repository, and triage works out which repositories it
   concerns, asking if it cannot tell
   ([ADR 0012](adr/0012-a-request-files-one-issue-per-repository.md)). A console request is not an issue yet: it is a request row,
   and an intake task runs on the subject `request:<id8>`; it shows in the
   Intake column while it does. `<id8>` is the first eight characters of the
   request's id, and it is unique per install: the database refuses a second
   request with the same eight (migration 0144), and the store draws a fresh
   id. Two requests that shared them before that migration stay ambiguous;
   their triage is told to have the request sent again. `POST /v1/requests`
   answers once the request is saved and its files are claimed, not once its
   triage has started ([ADR 0011](adr/0011-a-request-is-answered-once-saved.md)).
   It answers 202 with its place when it will wait, and otherwise 200 with
   `starting: true`, which the dialog says as "Intake is starting on it". The
   queue is drained after the answer. A start that fails then is said on the
   request's thread and in the log, and the request stays in line for the
   sweep. A refusal (no text, no intake bot, intake not ready, a file that
   cannot be claimed) still comes before the request is written. A request sent while the intake bot is
   running another triage is `queued` (`POST /v1/requests` answers 202 with
   its place in line) and starts by itself, oldest first, when intake ends
   that triage or pauses it on a question (`apps/bridge/src/request-queue.ts`).
   A request whose intake cannot start is passed over with the reason kept on it, and
   tried again after 1, 2, 5 and 10 minutes, five times in all. After that
   the queue gives up on it: it leaves the line (no place, not intake's next,
   no Queued card on the board) and shows in Needs you with the reason its
   start was refused and Try again. A request that hostd refused, or that was refused because the
   health checks say hostd is down or intake cannot sign in to GitHub, stops
   the queue without counting against any request, and the queue tries again
   a minute later. "Try again" on a request's triage goes through the same queue.
   A request nobody wants any more is abandoned: from the Abandon on its
   failed-triage card in Needs you (`POST /v1/requests/:id/abandon`), or by
   cancelling it (`POST /v1/items/request:<id8>/cancel`). Its triage stops,
   its questions close, and nothing starts it again, a queued one included:
   the queue starts only a request still `queued`. Dismiss on that card hides
   it until a later triage of it ends.
2. **Intake.** The intake bot (skill `triage`) reads the request, the files
   given with it, the repository and the open issues, and clarifies everything
   the issue needs — outcome and scope, acceptance criteria and edge cases,
   what it should look like, data, verification, what is out of scope — one
   question at a time, the most decisive first. A question opens a
   **gate**: the task pauses, and the question waits in Needs you (and on the
   issue, for an issue). The answer resumes the task. A paused task does not
   count against its seat's tasks at once (`tasks.seatHasRoom`), so the seat
   goes on to other work while the question waits; its computer, while kept,
   still counts against its host's room (`hosts.taskRoom`), and the seat
   starts nothing on the same subject beside it (`tasks.liveTaskOn`). The
   answer resumes it whatever its seat runs by then, since a resume is the
   same task going on, not a new start; only a host with no room makes the
   resume wait. The Crew page says a seat that is running past its tasks at
   once, and which task an answer resumed. Each request is a **work
   item** of its own (`apps/bridge/src/items.ts`): the conversation about it is
   every thread about the request, the issue it becomes and that issue's pull
   request, whichever seat said it, labelled by the role that said it
   (`GET /v1/items/:subject`, any member's subject opening the same item).
   Why an item waits is its `waitChain` on that read: its card's wait as the
   board of every repository follows it (`withWaitChains`, looked up by
   `waitChainOf` in `api.ts`, never followed from the item alone), drawn on
   its sheet as "Why it isn't moving", one step a line ending in the board
   card's own button (`waitSteps` in `card-status.ts`; ADR 0054). A
   message written on an item answers the question the person picked, or the
   one question open on it — a task waiting on an answer is resumed by it,
   never started again beside itself; never a question about another item.
   Otherwise it goes to a role: the tab's, or the one picked; from the
   conversation, the role that acts next on the item (`actsNext`): the one
   that works its stage, and on a pull request in Review whose CI's newest run
   on its head failed, the builder — not the role that last spoke. It goes to
   that role's seat that last spoke on the item, else its seat whose task is
   running on it, else the first seat of the role, and is posted as that
   seat's GitHub account: on the pull request for a reviewer, on the issue for
   anyone else, in the request's thread before there is an issue, and kept in
   OpenADLC, not posted, for a subject GitHub has no page for (a deploy of a
   commit). Then it starts that role's work on the item, with the message as
   its brief (`message.md`; `apps/bridge/src/message-starts.ts`): the
   builder's patch round on an issue in Build or its pull request in Review
   (a card in Review goes back to Build first, out of the merge line, as the
   person's move, and the round is counted but not stopped at `maxRounds`),
   or its build again from its branch on an issue in Build whose build ended
   without its pull request or failed; a reviewer's review of a pull request
   in Review again (the lead's only while no other seat's review is under
   way, since the lead decides last); design's pass on an issue in Design;
   intake's triage of a request, or of an issue in Intake. When that role's
   own task there is already live — queued, or running on an engine that
   takes messages — the message goes to that task instead, at its next turn
   (see "A message to a running task" below). Anything else
   starts nothing, nor does a held item, a paused seat or paused work. The
   item's view carries that route for each tab (`routes`), worked out by the
   same function, with what sending it starts or why it starts nothing, and
   the line above the message box says both ("posted as a comment; nothing
   starts: …") before it is sent; the item's timeline says the same once it
   is. From the conversation the box names who it is to and offers the other
   roles the routes name. Only a person signed in to the console sends one,
   and only their words brief the task. An item nobody has
   worked on yet has no one to write to from its conversation: its view
   carries a route for each other role the crew has, and the box offers those
   roles to pick, sending to the one picked; with no seat that reads a
   message, it asks for none and says to add one. On an install that manages
   several repositories, a console request's `request.md` lists them, each
   with its GitHub description and the one the person chose marked, and
   `open-issues.md` has a section per repository with its own spec rule.
   Intake decides which repositories the request concerns and drafts one
   issue in each, asking first before it files anywhere other than the one the
   person chose; the drafts are confirmed with one question, and the siblings
   name each other as `owner/name#N`, under `Dependencies` where one must ship
   first. A request's issues are rows of `request_issues` (migration 0155):
   an issue carrying the request's line joins it in any managed repository
   while its triage runs (or was opened while it ran, delivered late), and
   after that only as its first issue, in its own repository; each is handed to Design or Build when the triage ends, and the
   board's request card, its thread and `intake.md` name every one
   ([ADR 0012](adr/0012-a-request-files-one-issue-per-repository.md)).
   When it has everything, it shows the person the issue
   it would file and asks them to agree to it; then it files that draft as
   written — outcome, acceptance criteria, priority, expected paths,
   dependencies, verification, the files by name and a link to the item in
   the console, never the files — adding only the labels and the request's
   line. The triage that files it is started again on the answer, a fresh
   session, and reads the draft in `request.md`, which shows each answered
   question with the bot's message before it (the gate's `context`): with the
   question alone there, a triage told "OK, file it" drafted the issue again
   and filed what nobody had approved.
   It labels it `adlc:build`, or `adlc:spec` when the repository's spec rule
   says it needs a design first. Triage is told the rule in `open-issues.md`
   (the spec mode and the labels that call for a design, such as
   `touches:schema` or `size:large`) and puts on those that fit. When its task
   ends, on an issue opened on GitHub or one filed from a console request
   alike, the bridge applies the rule to those labels and moves the issue to
   Design or Build itself (`StageHandoff.afterIntake`); an issue it moves into
   Build gets `start:now`, or `blocked` while a dependency has not shipped.
   The bridge applies the same rule as soon as intake's stage label comes in,
   so an issue is never left in a Design the rule does not ask for. Both
   times it also checks the labels intake must give: one `priority:`, one
   `area:` and exactly one `do:` (`missingLabels`, the rule routing reads).
   An issue missing one does not leave intake: its stage label is put back,
   and when intake's task ends, intake is started on it again with
   `missing-labels.md` naming what is missing (`intake.labels_missing`). Those
   runs count toward intake's tries, after which it is an `intake.stalled`
   card in Needs you. Any other
   stage label a crew account sets, forward or back, is put back and audited
   (`stage.forward_refused`, `stage.backward_refused`): the bridge moves work
   on when its stage ends.
3. **Design**. Every issue gets a design pass, unless the repository limits
   Design to issues with a spec-required label (`conditional`, its Design
   choice in Settings → Repositories; [ADR 0004](adr/0004-design-always-by-default.md)).
   The system engineer writes the design on the issue and stops on the
   choices a person must make. It reads what intake learned
   (`intake.md`: the request, its detail, its files, and every question with
   what intake said before it and its answer, whole),
   which the issue only summarises, and the repository's **design memory**
   (`design-memory.md`): what it has decided before. Design is the one stage
   with memory ([ADR 0002](adr/0002-design-memory.md)). Its comment ends with a
   `design_memory` marker proposing what to remember. Only that comment
   proposes: its last marker, in a comment whose signature verifies to the
   issue's design task, whatever the attribution mode, so a builder's or a
   reviewer's comment, a marker quoted further up, or the bridge's echo of a
   person's words proposes nothing. An entry is accepted when a person answers
   that design's question, credited to them, or when the issue moves to build,
   credited to the design's seat. One that supersedes an accepted entry is
   said on the issue, and on the board as a dismissible notice when it retires
   the entry or changes its title, and a person reverts it in Settings →
   Repositories → Design memory. A decision is written as an ADR under
   `docs/adr/` by the build, in the pull request.
4. **Build.** The dispatcher runs whenever something changes, and every five
   minutes besides. It starts an issue when it is in Build with `start:now`,
   says enough to be built, has its dependencies shipped, does not overlap files
   another change in flight holds — an exclusive path until that change merges,
   any other path only while it is being built, a shared path never, as the
   repository's `paths:` in `.github/openadlc.yml` says — and a builder has room — a seat runs
   up to its tasks at once, each in a computer of its own. An issue that does
   not say enough is parked for a person instead: labelled `needs-triage`,
   `start:now` taken off, a "Not routable yet" comment, and an `issue.triaged`
   audit row with the reason. Nothing in the crew picks it up, so Needs you
   shows a `triage_failed` card (`parked:<repo>#<n>`) with that reason and what
   to do, in any stage, until the label comes off, the issue closes or it is
   labelled `openadlc:ignore`. A builder whose model account is at its usage
   or spend limit is passed over. The hold is the health row
   `model-limit:<accountId>`, read like the `bot-sign-in`, `bot-access` and
   `hostd` blockers, and under scripted engines too. A task that ends on the
   limit ends `held` (`tasks.state`, beside `queued`, `running`, `paused`,
   `stopped`, `done` and `failed`). It is never counted toward parking an
   issue, and the recovery starts it again once a check of the account passes
   (docs/adr/0096-a-model-accounts-usage-limit-is-a-health-row-and-its-tasks-end-held.md).
   Otherwise the dispatcher **leases** the
   issue to that builder — the issue, the bot, the declared paths, an expiry —
   and the bridge opens an `implement` task. hostd clones the repository's
   mirror for the task, on a branch
   named `agent/<bot>/<n>-issue-<n>`, and the builder writes the change inside
   the declared paths, commits, and runs `openadlc-ci`: the session asks the
   bridge, the bridge asks hostd, and hostd runs `make ci` in the worktree with
   the task's own database once it has proved the worktree is the commit's own
   tree (in a clean checkout of the commit when it cannot, such as an index
   entry hidden from `git status`), checks HEAD did not move and the tree
   stayed clean, and reports the result to the bridge with the install's
   secret, which
   records it for that commit (`local_ci_runs`, `apps/hostd/src/local-ci.ts`).
   `openadlc-ci` waits for the run in steps of up to eight minutes, so each
   call fits inside an engine's shell tool, and exits 3 while it is still
   going; the builder runs it again, which joins the same run, until it
   passes (0), fails (1), or is refused or cannot be reached (2).
   OpenADLC's `git` refuses to push a commit with no recorded pass and its `gh`
   refuses to open or ready a pull request on one; the builder opens it ready,
   never as a draft, and never turns auto-merge on. Those are guards: the
   bridge itself reviews nothing a crew account pushed with no pass on its
   head — `review-gate` says so, and the work goes back to build. The merge
   line's own update of the branch from the base is not the builder's push,
   though it is sent as the builder's account: it is known by the head the
   line recorded updating from (`merge_line.branch_updated`), never by its
   sender.
5. **Review.** The bridge asks the reviewer seats `config/review.yaml` lists
   and triggers — a second reviewer on another model, the security reviewer by
   label, path or sample, the SRE for workflow, runbook and infrastructure
   changes — and the lead last. A trigger label counts on the pull request or
   on an issue it closes in the same repository, read from GitHub each time
   seats are chosen; only trigger labels are taken from an issue, and an issue
   that cannot be read counts as unlabelled
   ([ADR 0039](adr/0039-seat-trigger-labels-are-read-from-closing-issues.md)).
   Every seat but the lead reviews at once, without CI, and posts a comment
   with its verdict and lens in its marker; OpenADLC's `gh` refuses an advisory
   seat an approval or a request for changes (`OPENADLC_REVIEW_MODE`). Once every
   other seat asked has posted on this diff, the lead is asked, with all of
   their reviews in front of it, and decides: approve, or one request for
   changes with every finding that stands. A request for changes from any
   other seat asked — advisory or blocking, on any change, not only one to
   how CI runs — posted on this diff after the lead's latest review of it,
   while the lead approves, holds `review-gate` ("changes requested by … after
   the lead approved; the lead asked again") and asks the lead again, once,
   with an `asked-again.md` naming that verdict beside the reviews
   ([ADR 0038](adr/0038-a-late-request-for-changes-reopens-the-leads-decision.md)).
   Which came later is read by `submittedAt`, and by review id when either
   has none. A request posted before the lead's latest review was read and
   holds nothing new; a later approval, or a comment with no verdict, changes
   nothing. While the lead is asked again no stall is recorded for a person:
   the lead decides. Each round of reviews records
   `review.round_opened` `{subjectRef, sha}` as soon as a push is known to
   have changed the diff, before anything can hold the work — a push held for
   its local CI too — and that is when the diff began. A patch round that
   pushes nothing — it answered the lead in words, or the local CI it was
   sent back for passed on the head as it was — opens no round of its own:
   every seat before the lead with no review of this diff is asked then, and
   the lead once they have posted. A seat that was busy, or could not work, when
   a round opened is started by the gate sweep once it can: only a review
   under way or one opened since the round began counts as its review of this
   diff, never one from an earlier round. The lead likewise: a lead task under
   way, or one opened since the later of the round's start and the last other
   seat's post, is that review; otherwise the sweep asks the lead again. An
   approval of the lead's or a blocking seat's that GitHub shows but that
   counts for nothing on this diff — its signature names no head, names a
   head with another diff, or does not check — is no review of it either:
   `review-gate` says why beside the seat, and the seat is asked again when
   its turn comes, once for each head (`review.asked_again`
   `{subjectRef, seat, head, why}`), though the task behind that approval
   was opened in this round. A person's approval, which has no signature, is
   of the head it was submitted on, recorded from GitHub's `submitted`
   delivery (`review.submitted_on` `{subjectRef, reviewId, login, commit,
   state}`), or, with no record, of GitHub's commit only when the timeline
   lists that commit as the head then; one GitHub shows that counts for
   nothing on this diff is said beside the person, and Needs you asks them to
   approve the head again, once for each head (`review.person_asked_again`),
   until they give a verdict on it. A person a crew pull request waits on for
   a first approval, once the lead's approval counts, is recorded once for
   each head too (`review.person_awaited` `{subjectRef, repo, pr, issue,
   login, head, paths}`), and Needs you shows them "waits for @x's approval",
   with the Human review paths that name them, until they give a verdict, a
   round opens on another head, or the issue leaves Review. One asked to approve again
   has only that card. Both are recorded where the gate is settled, and the
   attention read never asks GitHub for them
   ([ADR 0015](adr/0015-a-wait-on-a-person-is-recorded-where-the-gate-is-settled.md)). A
   pull request only the lead reviews (a revert no other seat's trigger asks
   for) gets the
   lead's review in every round this way. The sweep, on the merge job's
   schedule, reads every page of a repository's open pull requests (up to a
   thousand) and settles an issue's pull request while the issue is in
   Review, and any other — a person's own branch, the SRE's revert — once
   OpenADLC has opened a round on it and while it is not a draft: it
   publishes the gate, starts the seats and the lead as above, and puts one
   whose gate passes in the merge line. One with no issue that the line let
   go of, for a red check or a conflict, stays out until its head moves; one
   let go of for a red check goes back once the checks on that head are
   green, as they are when CI's one rerun passed. A
   fork's pull request, or one by somebody OpenADLC does not act for (as a
   delivery is judged, the install's `humans` included), is never swept. A
   seat marked `blocking` approves
   or requests changes itself, before the lead. The bridge publishes
   `review-gate` on the head commit: pending while a seat has not posted on
   this diff, while the lead has not, until the lead and every blocking
   seat approved and each person `AGENTS.md` names for the paths it touches
   approved, and while it is held (`needs-human` or `openadlc:paused`). The lead's request for changes sends the work back to build
   (below): the card moves to Build and a patch round opens for the builder,
   up to `maxRounds`; a loop that does not agree stops and asks a person,
   and its **Needs you** card quotes the last request for changes and who
   made it (the lead, a person, or OpenADLC for the merge line). A
   failed `ci` run is run again once, as the app (it needs "Actions: write");
   a second failure after the lead approved sends the work back to build too,
   naming the job and the step that failed. One that failed before the lead
   approved waits for the approval, which puts the pull request in the merge
   line; the line finds the head red and hands it back to CI's handler, which
   sends it then, with no delivery of the run still to come.
   Only a crew branch (`agent/…`: a build, a QA suite change, an ADR) needs a
   recorded local CI pass for the lead to approve it. Any other pull request —
   the SRE's revert, a person's own branch — has no crew author to run one:
   the lead's `local-ci.md` says so, and it is reviewed against GitHub's
   `ci`, which runs on such a branch at once and which the merge waits for.
   A crew head with no run of its own that is GitHub's merge of the base into
   a head with a recorded pass stands on that pass (`localCiDocument`,
   `apps/bridge/src/context.ts`; ADR 0019): it has two parents, GitHub
   committed it (`web-flow`), its second parent is on the base branch, and
   its first parent's newest run passed, or that parent is itself such a
   merge, walked back up to five. The merge line's update is one; so is a
   person's "Update branch". `local-ci.md` names the parent and its run and
   tells the lead not to ask for a local run; GitHub's `ci` on the head is
   still what the merge waits for. No row is written to `local_ci_runs` for
   it. When the lead asks for
   changes on a pull request no builder holds, the bridge comments, labels it
   `needs-human` and records `review.stalled`, once for each head, so it shows
   as a stalled review.

   A head that conflicts with its base is resolved before any seat is asked
   ([ADR 0042](adr/0042-a-conflicting-head-is-resolved-before-review.md)).
   After the local-CI hold, the review start reads the pull request's
   mergeability once (`mergeabilityOf`, `apps/bridge/src/mergeability.ts`).
   Conflicting is `mergeable: false` or `mergeable_state: dirty`. Unknown is
   `mergeable` null with the state `unknown` or none. Every other state is
   not a conflict. This applies to an issue's pull request, whoever pushed.
   It does not apply to the merge line's own update, to a lead-only
   resolution, or to a crew branch with no issue (an ADR, a QA suite), which
   are reviewed as before.
   - A mergeable head is reviewed in the same delivery, with no wait.
   - A conflicting head asks no seat. `review-gate` stays pending ("conflicts
     with `<base>`: the builder merges it in before review"), the card stays
     where it is, and `ConflictRounds.start({ beforeReview: true })` opens the
     resolution round below. That round uses none of the loop's `maxRounds`,
     and its push is always reviewed in full. Its `conflict.sent_back` carries
     `why` "it conflicted before any review", which Insights does not count as
     sent back. A pull request already being resolved gets no second round.
   - An unknown head sets the gate pending ("waiting for GitHub to say whether
     it conflicts with `<base>`") and is held off the delivery. GitHub fails a
     delivery after 10 s, and a wait inside one would be redelivered and
     start the review twice. `MergeabilityWait` re-reads every 5 s. A
     definite answer decides as above. Once 60 s have passed since the first
     unknown read, the reviews start as before. A head that moved, closed or
     went to draft meanwhile is left to the newer delivery. It records
     `review.mergeability_waiting` `{repo, repoFullName, pr, head, seen, at}`,
     where `seen` is the pull request as the push delivered it (head and base
     branch, draft, labels), and `review.mergeability_decided`
     `{repo, pr, head, answer: conflicting | mergeable | unknown | moved, waitedMs, at}`.
     The decision is recorded only once acting on it worked. A failure is
     tried again from a fresh read 5 s on, up to three times, and then left
     undecided for the next restart. At start-up, a wait with no decision is
     read once and decided at once; when GitHub cannot be read, its reviews
     open from `seen`.

   A head that GitHub reports conflicting only after its wait timed out is
   caught by the next push, by the patch-round notice below, or by the merge
   line's own update. A builder usually pushes from its running `implement`
   task, so a resolution round opened at that push finds the seat busy. It
   is started when the seat frees, by the `StageRunner`
   (`ConflictRounds.waitingSeats` and `startWaiting`, rebuilt from
   `conflict.resolving` at start-up by `load`). The recovery runs a failed
   `resolve-conflict` task again with its card in Build or Review. Every
   patch round, whatever started it (findings, missing local CI, red CI, a
   person's message), reads the pull request once. When it conflicts, the
   round gets `conflict.md`: merge the base first, not a rebase, then do the
   rest of the round.
6. **Merge.** A pull request whose `review-gate` passes joins the **merge line**:
   one repository at a time, the bridge brings the front one up to date with
   the base branch, with the builder's credential (the automation account's
   where no bot owns the repository), and waits for `ci` and `review-gate` on
   the new head. A passing `ci` run's `workflow_run.completed` on an open pull
   request's head moves the line at once; the merge job, every ten minutes, is
   the backstop for a delivery that never came. It records each update it made, `merge_line.branch_updated`
   `{subjectRef, from, to?}` (the head it was made on, and the commit it made
   when GitHub said), and its push is told from the builder's by that. Made
   as the automation account, which never authors, the update is neither a
   forbidden push nor that account's authoring: its push is the automation
   account's from a recorded head, of a merge commit GitHub says that account
   wrote, whose parents are that head and a commit the base has, and which is
   the recorded commit when GitHub named one (`Automation.lineMerge`). Any
   other push by it that changes the diff, and any other commit it wrote,
   still fails `review-gate`. An update that changes no diff keeps the
   approvals and opens no round. One that does — the base changed the same files — is
   reviewed as any push is: the approvals are dismissed and every seat is
   asked again, the lead last, with no local CI asked of the builder for it.
   GitHub's CI on a crew pull request (an
   `agent/` branch) runs only with `adlc:ci` on it (`.github/workflows/ci.yml`
   and the template's): once the front one is up to date with no `ci` run, the
   bridge puts the label on as its app and audits `ci.requested`, and puts it
   on again when no run appears within ten minutes. So CI runs once, on the
   head that lands, after the lead approved; a branch update re-runs it while
   the label stays. A failed run is run again once; a second failure takes the
   label off, takes the pull request out of the line and sends the work back
   to build with the run and the job and step that failed, whether its
   delivery came, before the lead approved or after, or the line found the
   head red itself. A head the line let go of on red checks stays out — the
   gate sweep and a later review take it in again only once the head changes
   or its checks run again — and the line says so once, on the pull request.
   Where nothing can take the work back (no lease or builder, or the review
   loop at its limit), `review.stalled` carries the failing check, and Needs
   you names it. `adlc:ci` put on by anyone else but a person who can
   write is taken off and audited. A person's pull request runs CI as it
   always did.

   Before it lands a crew pull request, the bridge compares every file it
   changes, a rename's old name included, with the paths OpenADLC's lease for
   its issue declared (widened only by an approved plan change, never by an
   edit of the issue; a person, a standing approval of the issue's plan
   changes, or the designer within its limits approves one, and never one
   under Human review without a person), plus `tests/`, `docs/`, `AGENTS.md` and tests beside
   declared modules (`mergeDecision`). One that strays leaves the line and goes
   back to build with the stray files named; its patch round is briefed with
   the lease's paths alone. `scope:cross-cutting` lets it through only when the
   app, the automation account or a person put it on. One that closes no
   issue waits for a person.

   A branch that conflicts with the base leaves the line for a short
   **resolution round** (`apps/bridge/src/conflict-round.ts`), not a whole
   round back in build. The conflicted files are those the pull request
   changes that the base also changed since the branch left it. The builder
   holding the issue gets a `patch` task with the `resolve-conflict` skill,
   which may write only those files. It merges the base in, keeps both sides'
   intent, runs `openadlc-ci` and pushes. The bridge records
   `conflict.resolving` `{repo, pr, issue, files, review, head, prFiles, base, at}`.
   How the push is reviewed depends on the files:
   - If every conflicted file is shared (`paths.shared` in
     `.github/openadlc.yml`; the defaults are the Makefile, `README*`,
     `CHANGELOG*`, `docs/**/index*`, `package.json`, `.gitignore` and
     `AGENTS.md`), only the lead is asked again. Its task is told to check the
     resolution alone (`resolution-check.md`), whatever lead reviews it did
     before the push; a lead busy at the push is asked again by the gate
     sweep, with the same brief, until a lead task opened since the push
     exists. The other seats' approvals still count for the new head:
     `MergeFacts.carriedFrom` holds the earlier heads that lead-only resolutions
     started from, followed back through each one.
     The lead's does not: the review gate stays pending, and `mergeDecision`
     refuses, until the lead approves the resolution head itself, or a head
     with its diff. A person's approval never carries. This holds only while
     the push changes nothing but the conflicted files and what the base
     brought, as the base has it; a push that rewrites any other file, even
     one the pull request already changed, or one GitHub cannot compare, is a
     full review.
   - A conflict in a file that can decide how CI runs (anything `changesCi`
     names, a `package.json` or `tsconfig*.json` at any depth) or in
     `AGENTS.md` is always reviewed in full, whatever `paths.shared` says. So
     is any conflict when `.github/openadlc.yml` cannot be read (anything but
     a 404, which gets the defaults) or does not parse.
   - Otherwise the approvals are dismissed and the reviews run again in full.

   While a round is open, every push to the pull request is the round's,
   even one whose diff against the base is unchanged, so a resolution is
   always re-checked.

   Each push records `conflict.resolved`
   `{repo, pr, issue, files, review: 'lead-only' | 'full', from, to, at}`. A
   full review, or a round that could not be opened (no builder holds the
   issue, or the files cannot be told), also records `conflict.sent_back`
   `{repo, pr, issue, files, why, at}`. The second case also falls back to
   the whole send-back.

   A builder that is busy (it runs one task at a time by default), or held by
   a health check or a spending cap, does not send the change back: the
   round waits. Its `conflict.resolving` carries `pending: 'busy'` or
   `pending: 'blocked'`, nothing is said on the pull request, and the pull
   request stays out of the merge line instead of conflicting again on every
   sweep. A busy round is started by the gate sweep once the builder is free.
   A held one is a failed task with Try again, which the recovery runs again
   when the check passes. A round run again, by a person or the recovery,
   keeps its `resolve-conflict.md` brief and may write only the conflicted
   files, and the recovery runs it again while the card is in Review.

   **Landing.** The bridge merges the pull request at the front of the line
   (squash) as the GitHub App, never with a bot's token, when every rule
   holds on that head (`mergeDecision` in `apps/bridge/src/automation.ts`):
   - it is the repository's own branch, not a fork's, onto the default branch;
   - it carries neither `needs-human` nor `openadlc:paused`;
   - the lead's latest verdict, and each blocking seat's, is an approval, of
     this head or of an earlier one whose diff against the base is the same,
     with seats on one account told apart only by a signature that checks for
     that review, in audit mode as well as enforce; the other seats are
     advisory, and the lead read them: one that asks for changes after the
     lead's approval holds `review-gate`, and so this rule, until the lead
     decides again
     ([ADR 0038](adr/0038-a-late-request-for-changes-reopens-the-leads-decision.md)).
     "The same diff" covers both sides of
     every file the pull request changes: what it was at the merge base and
     what it is at the head. A merge of the base that kept the pull request's
     side of a file the base also changed is a changed diff, and the reviews
     run again; one that brought in only files the pull request does not
     touch is not;
   - each person `AGENTS.md` names for the paths it touches has approved it
     the same way, nobody asked on GitHub is still to review (including a
     request taken away by someone who cannot decide that), and nobody who
     can write to it still asks for changes;
   - if it changes how CI runs, the security reviewer has also approved this
     diff, in a review whose signature checks; without that seat or
     signatures, or in a repository listed in `ciMergeByPerson`, a person
     merges it ([security.md](security.md));
   - `ci` is GitHub Actions' run of the `ci` workflow on the head, never a
     commit status; `review-gate` as OpenADLC published it is green; no check is
     red;
   - the newest `ci` on the head is this pull request's own run against the
     base it lands on (`ciRunElsewhere`). A check run is on a commit, not a
     pull request, and GitHub keeps it there: a pull request opened into a
     branch whose `ci.yml` runs nothing came out green, and kept that `ci` when
     it was retargeted onto the default branch, since the `edited` a retarget
     sends runs nothing; another pull request from the same branch, into such
     a base, puts its `ci` on the same head, and still does once it is closed,
     since a label or an edit on a closed pull request starts a run on the
     head it closed at. A run's own `pull_requests` cannot tell: GitHub fills
     them in as the pull requests are when asked, a retargeted one with its
     new base. So the run has to be of `.github/workflows/ci.yml`, started by
     a pull request (or by a push to the base itself), for this branch in this
     repository, made after the pull request was opened, more than a minute
     after its last base change on its timeline ([U86](unverified.md)), and at
     no time another pull request from the branch could have made it: while
     that one was open or within a minute of its closing, or at all once it
     closed at this head. Otherwise it waits. A crew pull request is asked for
     CI again at once, `adlc:ci` taken off and put back, as one with no `ci`
     would be, though never within that minute, when the run would not count
     either; a person's says to push or to close and reopen it. One that
     another pull request from its branch may make a run on at any time says
     what takes it away: close that one, or push a commit, since a closed one's
     head stays where it closed. Where each run ran is read once per check
     suite and kept; the pull requests from the branch are read on each pass,
     a few seconds at most;
   - it is not a draft, and GitHub says it can merge.

   Anything it cannot read in full (more files than GitHub lists) refuses. A
   diff too long to compare carries no approval over from an earlier head, so
   the head that lands must be approved itself.

   Each merge is audited as `merge.landed`, with every approval it landed on,
   and said on the pull request. An author's console sign-off is listed as
   one (`@login signed off <commit> in the OpenADLC console`), not as a GitHub
   approval, since GitHub holds no review for it. OpenADLC's `gh` refuses a
   bot's merge, and where GitHub enforces rulesets the main ruleset requires
   the reviews. On a
   private repository whose plan refuses rulesets a crew account's token can
   still merge through the API: the bridge detects that merge
   (`merge.unreviewed`), flags it and holds its testing deploy until a person
   moves the card to Merged or reverts it. Every merge the line did not make
   (`merged_by` is not the app's bot login), a person's included, is audited
   as `merge.outside_line`. The entry has the merger, the method, the head,
   the base, `review-gate` and GitHub Actions' `ci` on the head. When `ci` was
   not green, the pull request gets one comment naming the run and not the
   merger. It holds nothing (ADR 0047). The install setting `bridgeMergeOff` (`PATCH /v1/install`,
   repository names, comma-separated) leaves a repository's merges to
   auto-merge and the branch's rules, or to a person. A pull request it
   leaves for a person — a change to how CI runs in a repository listed in
   `ciMergeByPerson`, say — is a Needs you card that links to it, and its
   board card says it is waiting for you rather than merging.

   **Stacking** (`apps/bridge/src/stacking.ts`) applies to an issue whose one
   unshipped dependency is in review with its pull request open, and only
   to one the dispatcher would lease itself: in build, not marked
   `do:human`, `needs-human` or `needs-triage`, ready to route, under the
   attempt limit, overlapping no other work in flight but its dependency,
   and within the repository's concurrency. Nothing is stacked while work
   is paused, in that repository or install-wide, or while nothing
   dispatches:
   - It is leased to that pull request's builder, and its build starts from
     the dependency's branch rather than waiting for the merge.
   - Which issue it was built on is a row of its own (`stacks`), written
     before its build starts, which does not start without it, and read with
     no time window. Its own pull request does not join the line until the
     dependency has merged, however long that takes; while the stack cannot
     be read, it does not join either.
   - The base is merged into its branch as soon as the dependency merges
     (`MergeLine.updateStacked`, from the merge's delivery), so its reviewers
     read its own change and not the dependency's again: through GitHub's
     merges endpoint, which answers with the commit it made, in the line's
     queue for the repository, so a second delivery or a line step finds it
     up to date and merges nothing. One held (`openadlc:paused`) is updated
     when it is let go, and one its builder is still working on is updated
     at its next push. A stacked pull request opened, or pushed by its
     builder with a local CI pass, after its dependency shipped is brought up
     to date before its first round instead, and that round opens on the
     merged head. The line still updates a stacked branch before it lands it
     if the base has moved since.
   - Its lead is not asked while the dependency's pull request holds a place
     in the merge line (`baseInLine`; `waiting`, `updating`, `testing` or
     `merging`, which already means approved and not red): that merge is
     minutes off and changes this head, and a lead started on the head it
     replaced was a review thrown away. A stack or line row that cannot be
     read waits too. The advisory seats still run. The gate sweep asks again
     every pass, so the lead starts on this head once the dependency leaves
     the line, or on the updated head once it merges (ADR 0052).
   - After a squash merge of the dependency, merging the base plainly counts
     the dependency's changes on both sides, so files both added conflict
     even where the stacked commits alone apply cleanly. The update then
     replays only the branch's own commits: `Stacking.updating` finds
     `replayFrom`, the merge base of the dependency's head and the stacked
     head, when the dependency's head is not in the base branch's history;
     the line writes a bridge commit with the base's tree and parents
     `[base tip, replayFrom]` and merges that, so the merge base is
     `replayFrom` and the result is the tree a rebase onto the base would
     give. It is a merge, not a rebase, because the `agent/**` ruleset
     refuses a force-push and the approvals carry by first parent: the
     result is still a merge commit whose first parent is the head the line
     read. Own commits that really conflict with the base still open the
     resolution round, and a `replayFrom` that cannot be read, or a bridge
     that cannot be written, falls back to the plain merge. The bridge is
     written as the app (`Automation.createCommitAsApp`), since GitHub signs
     an API commit only for an app's token; with no app client it is not
     written at all. A stack applies only to a pull request whose head
     descends from the stack's `onHeadSha`, and no bridge is written to a
     `replayFrom` the base already holds (ADR 0065).
   - Across the update made at the dependency's merge, or the line's, the
     approvals stand only for a push to that exact SHA, whose first parent is
     the head the line read, and only once (`stack.updated`). Across one made
     before a first round (`stack.updating` with `carry: false`) none do:
     there were none, and the push is the line's, reviewed with no local CI
     asked of it. It opens the round even when the diff against the base
     fingerprints as before (`Stacking.opensRound`). Any other push, even one from the same head touching only
     files it already changed, is reviewed as any push is. When the update
     conflicts, nothing is recorded as made, and the builder's resolution
     goes to a resolution round with that round's re-review; that is the
     only time a builder is started for it.
   - If the dependency is sent back to build, or closed without merging, the
     stacked issue is held (`openadlc:paused`) with a note, once per stacking
     (`stacks.paused_at`). The hold goes by itself once the dependency is
     settled: back in Review with its gate green on the head it is at, or
     merged. Why is said on the issue and in the card's timeline, the
     stack is on the dependency's new head from then on (so a later
     send-back holds it again), and the gate sweep of the same job starts
     its reviews. When the files the dependency changed since the issue was
     built on it overlap the issue's own, its builder first brings it up to
     date, by the patch round a send-back opens (`SendBack.backToBuild`).
     Only when that round cannot start, or the dependency will not land, does
     the hold wait on a person (`ItemHold.needsPerson`), with a Needs you card
     (`stack_held`) whose Resume lets it go; a hold a person put on is theirs.
   - It is one level only, and on unless the repository sets
     `stacking: false`. It records `stack.started`, `stack.updating` (the
     head about to be updated, `carry`, whether the approvals stand
     across it, absent reads true, and `replayFrom`, null or absent when the
     update is a plain merge), `stack.made` `{repo, pr, from, to, at}` (the
     commit the update made, `to: null` when it conflicted, failed or landed
     on a head that had moved), `stack.updated`, `stack.paused` and
     `stack.let_go` `{repo, issue, on, onHead, merged, redo, at}`.
7. **Ship.** By the repository's rules, `.github/openadlc.yml` on its default
   branch (`apps/bridge/src/delivery-rules.ts`): a merge dispatches the testing
   deploy as the app (or as the automation account where the app cannot act
   on the repository); only a merge into the default branch moves its issue
   and starts it, and one into any other branch, `release/1.x` say, leaves
   the issue, its lease and testing alone; a green smoke on testing
   dispatches the promote; the
   `production` environment holds it for its required reviewers or its wait
   timer, which `openadlc github apply` writes from the same rules. Where
   GitHub's plan cannot hold either, the bridge holds the soak itself
   (`deploy_runs.promote_after`), and a promote the rules say a person
   approves waits in Needs you (`deploy_runs.promote_held_at`) until a person
   releases it or switches the repository to automatic delivery
   (`apps/bridge/src/deploy-routes.ts`). A bot never approves a deploy; the
   repository's GitHub rules, or a person's release, do. A red smoke reverts the
   change and sends it back to build. A failed production deploy is acted on
   only when it is a promote the bridge dispatched, and by where its run
   stopped: a red production smoke sends the change back to build and leaves
   production as it is; a failed traffic shift dispatches the rollback, whose
   empty target means "before the last shift", and files an issue; anything
   else files an issue and rolls nothing back; a promote that never ran does
   nothing (`apps/bridge/src/deploy-pipeline.ts`, each step once per commit in
   `deploy_runs`). `testing: none` ships by merging,
   straight to Done. A repository with no rules file follows Settings →
   Repositories' **Automatic**, **Has a testing deploy** or **No testing
   deploy** as those rules. OpenADLC does not read the `OPENADLC_DEPLOY_TESTING`
   Actions variable: a testing deploy whose run is skipped or never starts, or
   is cancelled with no later deploy to carry it, deployed nothing, and the
   merge's lease is let go then, since no verification on testing will come (`DeployPipeline.onTestingRun`, and the
   deploy sweep's `checkTestingDeploys` for a run whose delivery never came).
   One that had nothing to deploy — its run skipped, or a success that ran no
   job — ships by merging: its cards go to Done, with why on the move and in
   their timelines, and the deploy sweep moves any still in Ship
   (`nothingToDeploy`). One still running, failed, never started or cancelled
   keeps its cards in Ship. The newest merge, the tip of the default branch,
   carries every merge before it: when its deploy had nothing to deploy, the
   sweep moves the older merges in Ship to Done with it, each saying the run
   that carried it (`carriedMoved`), unless a deploy of their own is still
   running, failed or deployed. A card in Ship whose issue records no pull
   request has no merge for any deploy to carry: in a repository that ships
   by merging the sweep moves it with the rest, and elsewhere the sweep and
   the card (`No merge to deploy · move it to Done by hand`) say a person
   moves it.
8. **Done.** The issue is closed, the lease is let go, and its files are free
   for the next change.

### Closing without merging

An issue closed on GitHub without its change merging goes to Done labelled
`openadlc:abandoned`. That covers an issue a person closes, as completed or as
not planned, and one whose own pull request is closed unmerged
(`apps/bridge/src/abandoned.ts`, `Webhooks.abandon`, ADR
[0006](adr/0006-abandoned-is-a-label.md)). Done takes the card out of the
columns work is in, and the label says nothing shipped.

- **Telling it from a merge.** GitHub closes an issue at the merge that says
  `Closes #N`, and that close can be delivered before the merge. So the issue
  is abandoned only when no pull request of its own merged (`mergedPullOf`)
  and GitHub's timeline names nothing that ships as what closed it
  (`ClosedEvent.closer`): a merged pull request or a commit there means it
  landed, however the close is described; no closer, or a Projects board
  that closed it, means abandoned. When GitHub cannot be read, the card stays where it is and
  the reconciler asks again on its next pass. When a commit closed it with no
  pull request here, only the reconciler moves it, to Done without the label:
  the merge's delivery may still be on its way to the webhook. A merge
  handled after the close took the issue for abandoned takes the label off
  and moves it on as a merge (`takeAbandonOff`).
- **What happens, in order.** The label goes on, on GitHub and then on the
  board's row, before the card moves, so nothing reads Done without it. The
  move lets go of the lease, and its reason starts `Abandoned:`, which keeps
  it out of Insights' merges. Every queued, running or paused task on the
  issue and on its pull request stops (`its issue was closed without
  merging`), which closes their questions, except a deploy task and the tasks
  of the account that closed it. Plan changes waiting on its paths are tried
  again. The audit says `issue.abandoned`.
- **A pull request closed unmerged** abandons its issue only when the issue is
  in Review, the card names that pull request, and a person closed it, not a
  crew account or an app's. Then the bridge comments on the issue and closes
  it as not planned. The card is in Done before the close, so the close's own delivery
  changes nothing. Reopening the pull request, as a person does to run CI
  again, reopens the issue and brings the card back before the lease is taken
  again. Cancel from the board takes the card off the board first, so its
  close abandons nothing.
- **What waits on it.** Done with the label is not shipped
  (`hasShipped`, `dependencyIsSatisfied`): an issue with it under
  `## Dependencies` stays `blocked`, and Needs you has a
  `dependency_abandoned` card saying which dependency it waits on, with links
  to edit the issue or reopen the dependency. A dependency in another managed
  repository is named `owner/name#N`, and holds the issue back the same way.
  A dependency labelled `openadlc:ignore` has no row to be in Done. It counts
  once its record in `ignored_issues` says it closed as completed, and never
  while it is open or if it closed as not planned, or for any other reason
  ([ADR 0020](adr/0020-an-ignored-dependency-counts-once-closed-as-completed.md)).
  Otherwise a dependency has shipped, for what waits on it, in Done; in
  Merged with `deployed:testing` where its own repository deploys; and in
  Merged alone where its own repository ships by release, read from the
  bridge's delivery rules (`releaseShipping`), a failed read counting as
  not. Its card still waits in Ship for the release
  ([ADR 0040](adr/0040-a-merged-dependency-counts-where-the-repository-ships-by-release.md)).
  The dispatcher's unblock pass and lease check, the board's "Waiting on",
  stacking and intake's hand-off all pass that answer to
  `dependencyIsSatisfied`. A `blocked` issue whose Dependencies name nothing
  is unblocked on the dispatcher's next pass, unless it is ignored.
  A pull request stacked on it
  stays out of the merge line and is held. Design memory it proposed is not
  accepted.
- **Needs you.** The issue's and its pull request's questions, failed tasks,
  review stalls, send-backs, intake stalls and held merges are not cards. A
  review stall on a pull request GitHub says is closed is not one either,
  even when the board has no row for its issue.
- **Reopened.** The label comes off. A card still in Done goes back to the
  stage the issue's own label names, if a person set one other than Done.
  Otherwise it goes back to the stage it was abandoned from, or to Build when
  no move says, and that stage is started. Review whose pull request is still
  closed is Build instead, where the builder opens a new pull request. A card a person dragged out of
  Done stays where they put it.
- An `openadlc:ignore` issue is never labelled, moved or closed.

### Sending work back

Any stage can send its work back to the stage before it with a reason
(`apps/bridge/src/send-back.ts`). A task's session ends a message with a
`send_back` marker; the skill runner posts it to
`POST /internal/tasks/:id/send-back` with the task's token and the session
ends. The bridge works out where it goes from the issue's recorded moves
(`stage_moves`, `previousStage` in `packages/shared/src/stages.ts`) — build goes
back to design only when the issue had a design pass since it last entered
intake — and refuses any other stage, and any send-back past the limits in
`config/review.yaml`, which puts `needs-human` on the issue instead. A
send-back closes the task's questions, says it on the issue as the automation
account (a `send_back` marker there is only ever a record), moves the card,
and, leaving build, lets go of the lease and makes an open pull request a
draft again, out of the merge line. The stage it went to is started when the
task ends, and reads why in `sent-back.md`; the next build goes on from the
pull request's branch. A stage nobody staffs, or nothing staffed on the way
back, is a card in Needs you.

Review to build is the review loop: changes requested, or CI that fails again
after its rerun, moves the card to Build and opens the builder's patch round,
keeping its lease; the next push that changes the diff moves it to Review.
A round the builder has no room for — it runs all the tasks it may at once,
or every host is full — waits on the builder's seat rather than being
dropped, and so does a person's message to the builder or move of the card
back to Build. The send-back asks first (`TaskService.wouldWait`, the same
checks the start makes), still moves the card to Build, and its comment ends
"This round is waiting for the builder: _builder_ is running `implement` on
#N". It names only the builder's work in the same repository (`busyWords`);
work elsewhere is "other work", since a reader of this pull request may have
no access to that repository. The wait is a `patch.round_waiting` event
(`patch-waits.ts`); the `StageRunner` starts it when one of the builder's
tasks ends, or within a minute of the seat having room, once even when both
reach it together, and posts "Review round N started". It is
read back at start-up (`SendBack.loadWaits`), so a restart keeps it, and it
ends when a patch round opens on the pull request or the card leaves Build
([ADR 0044](adr/0044-a-patch-round-a-busy-builder-turned-away-waits-on-its-seat.md)).
A sent-back card says why. Its newest stage move into Build from Review
(`stageMoves.newestMoves`) gives the reason. That is the row `sent-back.md`
reads, so the card and the round agree. On the card it is one line under the
title: "Sent back: CI failed on … : test › Run unit tests", or "`<lead>` asked
for changes: …". It stays there while the round runs.

With nothing running, the card waits as `sent_back` rather than `leased`:

- "Waiting for `<builder>` · running `implement` on #N · since 10:42" while the
  round waits on the builder's seat;
- "Sent back · no builder round has started on #P" when none will start.

After `STUCK_AFTER_MS` (3 minutes) with no round, no wait and no question, the
card is stuck. Needs you then has a `work_stuck` item, "No builder round has
started on #P for N min". The item quotes the reason, and its **Start the
builder round** opens the patch round on the branch (`SendBack.startHeldRound`)
rather than asking the dispatcher, which never starts an issue a lease holds.
The lease keeps holding the open pull request throughout
([ADR 0046](adr/0046-a-sent-back-card-is-read-from-its-newest-move-and-its-patch-wait.md)).
No review seat starts on a pull request while its builder is queued or
running on it — a patch round on the pull request, of any kind, or the build
that opened it, on its head branch — or for 15 minutes after that round
paused, for any question (`PAUSED_BUILDER_HOLD_MS`). A push, a seat
finishing, the gate sweep and a person's message start none
(`BuilderWorkingError`, from `TaskService.openNow`); the push still records
its round and sets the gate. A review already running finishes. When the
builder's task ends — done, failed or stopped — the seats are asked on the
head it left (`StageHandoff.builderEnded`): the new head's round if it
pushed, the lead deciding again if it did not, the lead's re-check on a
lead-only conflict resolution
([ADR 0043](adr/0043-no-review-seat-starts-while-its-builder-works.md)). A
pause asks nothing: most questions are answered in minutes, and the round
then pushes. If the round is still on the same pause when its 15 minutes
end, the seats are asked then, once (`PauseHolds`), so a question left for
days does not hold the reviews. The hold is recorded as `review.pause_held`
and its lapse as `review.pause_hold_lapsed`, which is how a restart knows a
lapse it missed
([ADR 0051](adr/0051-a-paused-builder-holds-the-review-seats-for-fifteen-minutes.md)).
Closing a crew pull request unmerged releases its lease and stops its
reviews; reopening it takes the lease again for the same builder and paths
(`lease.reacquired`), moves the issue to Review and asks the reviewers again,
as when it first became ready (a draft waits until it is ready). A send-back
that finds nothing holding the issue — the pull request was reopened, or the
reconciler let the lease go — takes the lease the same way first. It takes
none for an issue no longer on the board or outside Review and Build, or a
builder no longer in the crew. Nor does it take one while other work holds
its paths by the rule the dispatcher leases by (`blockingOverlaps`, over
`issues.workInFlight` and the repository's path policy): another in-flight
issue holding an exclusive path of its, or an ordinary path while that issue
is being built. A shared path, or an ordinary path held by an issue only in
review, does not stop it, and the reason names the path and why it blocks, as
the board's wait does
([ADR 0102](adr/0102-a-lease-is-taken-back-by-the-dispatchers-path-rule.md)).
When it takes none, the bridge logs why and records `review.stalled` with that
reason, and the board shows the stopped review with it. A
person moves a card anywhere from the console (back with a reason) or by its
label on GitHub; the work of a later stage still running is stopped. A
person's move from Review back to Build takes an open pull request out of the
merge line and takes `adlc:ci` off it, and opens the builder's patch round with
the person's reason, under the same `maxRounds`. When a move like that starts
no round, the bridge records `review.stalled` with the reason, once for each
head, and the card shows it.

A lease is never held for a closed pull request
([ADR 0073](adr/0073-a-lease-is-never-held-for-a-closed-pull-request.md)). A
pull request counts as closed when it was closed unmerged, or merged while
its issue is not in Merged. A merged one whose issue is in Merged is the hold
for the verification, and is kept. Settling a paused lease treats a closed
pull request as none. It knows the pull request is closed from
`work_item_links`, from `merge_lines`, or from the bridge's read of GitHub
(`pullOpenReader`). The lease is then held until its expiry with no link if
its last task finished, and released otherwise. When none of those can say,
it adopts the pull request as before. The reconciler names each lease's pull
request in its read of GitHub. It releases an active lease that is linked to
a pull request it read as closed, if the lease's issue is open and not in
Merged or Done and no task is under the lease (`releaseForClosedPull`), and
reports this as `lease_on_closed_pull`.

When a person moves a card from Review back to Build and its pull request is
closed, no patch round opens. The lease is let go
(`releaseUnlessWorkedUnder`, audited as the person's), and the dispatcher
starts a fresh build, briefed with the person's reason. A task still under
the lease is the build, and keeps it. The merge line lands an
issue's pull request only while the issue is in Review: one let in after such
a move is dropped from the front, and a green review gate does not put it
back. A crew account that moves a stage label back is put back.

### A message to a running task

A person's message to a role whose task on the item is live is read by that
task's session, rather than waiting for the role's next task
(`apps/bridge/src/task-inbox.ts`;
[ADR 0030](adr/0030-a-message-to-a-running-task-waits-in-its-inbox.md)).

- **Live** means `queued`, or `running` on an engine that takes messages. The
  runner says which with `running` (`tasks.takes_messages`), from its
  engine's `takesMessages`. A `paused` task is never live, whether a
  question, its cap or a person paused it. A message to one does what it did
  before: it is posted, and the line above the box says "…is already paused;
  it reads it on the thread at its next task". So does a message to a task
  running on an engine that cannot take one.
- **The inbox.** `whatStarts` answers `delivers`, and the message is posted
  as before and written to `task_inbox` with who sent it. The seat's thread
  says the running task reads it at its next turn. The row is written in the
  same statement that checks the task is still live. When the task ended in
  between, the message is decided again from the item as it is now.
- **The turn boundary.** Nothing is pushed into a session. The task's skill
  runner takes its inbox with its own task token
  (`POST /internal/tasks/:id/inbox/take`): once before the first turn, as
  more of its brief, on every engine, and again whenever a turn ends
  complete, on an engine that takes messages. Each take carries an id of the
  runner's, and a take whose answer was lost is asked again under it, which
  hands back what it claimed. A refusal (4xx) to the first attempt comes
  before anything is taken, so it is not asked again; one after an attempt
  that went unanswered proves nothing about that attempt's claim, and counts
  as unanswered. A take the bridge never answers is not read as an empty
  inbox. The task fails, its `failed` names the take (`releaseTake`), and
  the bridge puts what that take claimed back in the queue: before it writes
  the state, or, when a cancel or reconcile already ended the task, before
  it refuses the report. The thread says "not read after all", and the
  fallback below returns the message. The engine is told to stop there
  (`nextTurn` rejects), so Codex runs no idle nudge after it. Codex asks
  before its idle nudge. That is after
  the turn's usage has reached the ledger, and before the task reports
  `done`. A message comes in the words of `message.md`, fenced as a person's
  words, and the session reads it as its next user turn, in the same session
  with everything it has read. The thread says it was read. Nothing is taken
  after a turn that asked a person or sent the work back, nor at the cap: the
  task ends as it would have.
  - Claude runs with `--input-format stream-json` and its stdin held open.
  - Codex runs one more `exec resume` of its thread, with the message on
    stdin.
  - Grok does not take messages yet: headless `grok` reads only
    `--prompt-file`, and whether it can resume a session headless has not
    been measured.
- **The fallback.** A row its session did not take is returned once the
  task is no longer live: on the runner's `paused`, `done`, `failed` or
  `stopped`, and by a sweep every 30 seconds for a task that ended with no
  runner to say so (a cancel, or reconcile failing a silent host). A returned
  message runs through `MessageStarts.start` again, with its sender and their
  access, as if it had just been sent. It starts the role's work with
  `message.md`, or says on the thread why nothing starts. A row is either
  taken or returned, never both: each is one
  `update … where state = 'queued' returning`.

## Keeping the story straight

- **Webhooks are idempotent.** Each handler works out what should be true from
  the delivery and the current state, so a duplicate does nothing twice. A
  delivered `opened` and reconcile's repair of one claim a head's first review
  round once, under one lock held until the opening is done, so a redelivery
  or a race leaves one round; an opening that failed after its claim is
  finished by the next delivery or reconcile pass, on the same round
  (docs/adr/0077-a-pull-requests-first-round-is-claimed-once-by-its-delivery-or-by-reconcile.md).
- **The reconciler** (every 15 minutes) compares GitHub with the board and
  repairs what a missed delivery left wrong: an issue never heard of, a stage
  changed by hand, a merge whose delivery never came (the issue GitHub closed
  moves to Merged or Done, not off the board; one labelled `openadlc:ignore`
  is left where it is, its labels only kept up to date), an issue closed
  without a merge (to Done as abandoned) or reopened after one, a crew pull
  request whose opening was never delivered (its first round opened, through
  the same `opened` handling), a lease on a closed issue, a
  lease a question paused whose task has since ended, a task recorded half an
  hour ago that no host ever started. It reads at most 5000 open issues and
  pull requests of a repository; past that it skips the repository, says so
  under "Needs a person" on each pass, and its board follows GitHub's webhooks only.
- **Failed deliveries are redelivered.** GitHub does not send a delivery again
  by itself when the bridge is down, its tunnel is, or the machine sleeps. When
  the bridge starts, and on every reconcile, it asks GitHub for the app's
  recent deliveries and has it send again each one that got no answer or a
  5xx, up to three times each and within GitHub's three days
  (`redeliverFailedSince`, `packages/github/src/app-hook.ts`). A gate answered
  on GitHub during an outage is taken once the bridge is back.
- **Work items** (docs/adr/0009-work-items.md) give every issue, pull
  request and console request a number of the install's own, never reused,
  and group what belongs together: a request with the issue intake files
  from it, and a pull request with its branch's issue or else the
  lowest-numbered issue it closes. On the first start after the upgrade the
  bridge reads each repository's history, oldest first and resumably
  (`work-item-backfill.ts`), and numbers it all in opened order once every
  repository is read. Until then nothing is numbered live. From then on,
  deliveries, request filing and the reconciler's sweep keep each link and
  its snapshot current, and a repository added later is read and numbered
  on its own. Nothing is written on GitHub.
- **The board and the item page read work items** once the install is
  numbered; before, they are what they were, and so is anything in a
  repository whose history is not numbered yet. Once numbered, an item is
  its links and nothing else (`withWorkItem`, `items.ts`): a subject finds
  its item through its link, the item's subjects are exactly its links',
  its issue is its first issue link, its pull request is the one that
  issue's row records only while that pull is linked to the same item, else
  its first pull in its repository, and its requests are its request links.
  Nothing joins through `issues.pr_number` or `requests.issue_number`, so a
  request unlinked from its issue opens as the request, and a subject no
  link names opens as itself. An issue the board has no row for (closed
  before OpenADLC read it) is drawn from its link's title and state, with
  `onBoard: false` and no pause, next or cancel.
  The board has one card per
  work item (`itemCards`, `board-work.ts`): its first-linked issue's card, in
  that issue's column even when a later link stands elsewhere, with the
  cost, people, tasks and open questions of every link, a pull request
  linked beside its issue or a second pull on an item with none included
  (`loosePulls`), its request links' work by link (`requestsOnCards`), and
  `item` and `repos` on it. An item is on the board of
  every repository it has a link in. A pull request no issue claims is a
  card of its own (`lonePulls`), in Review while open and in Done once
  merged or closed, for the week from when its link closed (`closed_at`,
  or when it opened for one closed before that was recorded); it has no issue, so nothing moves, holds, puts next or
  cancels it, on the board or on its page (`controlRefusal`). A linked
  issue counts a pull request its row records only while that pull is
  linked to the same item: one a person linked to another item is that
  item's work, on its card and its page (`withItemPulls`). A request in
  intake carries its item's key,
  and the work on any pull linked to it, until its item has an issue on the
  board; a triage still running on the request once its issue is there is
  that issue's card's. The board reads only the links of items with a link
  open, or closed in the week Done shows, or with an issue it has a card
  for outside Done or changed in that week (`boardLinks`, indexed by
  migration 0150); the activity poll reads nothing but the running tasks
  and their count when nothing runs, and otherwise only the links of the
  items running work is linked to (`linksOfItemsHolding`) and their issues
  by row.
  `/v1/items/:subject` takes a key in any case and with any prefix
  (`acme-128`, `W-128`, `128`) or any linked subject, follows a merge to
  the item it went into, and returns `workItem` and `links`; its
  conversation, tasks and costs span every link. Pause, next and cancel act
  on the item's own issue, pull request and requests only (`ownSubjects`,
  `resolveControlled`), never on a second link's tasks. The console's `/items/<anything>` redirects to
  `/items/<key>`, and `/?item=<old subject>` still opens the sheet. An admin
  links an issue or pull request of any managed repository by hand
  (`POST /v1/items/:subject/links`, read from GitHub, never written), unlinks
  one into an item of its own (`DELETE /v1/items/:subject/links/:ref`), or
  merges two items (`POST /v1/items/:subject/merge`); each is audited
  (`item.linked`, `item.unlinked`, `item.merged`), and no automatic pass
  moves a link a person made. Every control on an item, these and pause,
  next and cancel, and approve all, asking the designer and a refusal after
  the fact on its plan changes, is audited under the item's key, with the
  subjects it acted on in the payload (`subjects`); pause, resume, next and
  cancel answer with the key as `item`.
  `GET /v1/items` (`user`) is the command palette's jump list: the open
  items and those closed in the last 30 days, read from `boardLinks`. It
  leaves out what the console leaves out and items in removed repositories,
  and holds at most 1000. The palette reads it through the console's
  `/api/palette`, beside whether anything is paused, each time it opens, and
  matches in the browser (docs/adr/0029).
- **Keyboard.** ⌘K on a Mac and Ctrl+K elsewhere open the command palette on
  every page with the header (`AppShell`), even from a text field. It jumps
  to an item, goes to a page, or acts: New request, Pause work, and Resume,
  which goes to Settings' Pause work card. Settings, Pause work and Resume are
  offered to an admin only, and Resume only while something is paused. `?`
  lists the keys. On Needs you, j and k select a card in the open tab without
  wrapping, 1–9 answer the selected question with that choice through the
  card's own handler, and Enter opens it. Every single-key rule yields while
  typing in a field, while a dialog is open, or with a modifier held
  (`lib/keys.ts`).
- **Navigation.** `PAGES` (`lib/header.ts`) is the one list of the console's
  pages: Board, Needs you, Crew, Costs, Insights, Security, Releases, Map,
  Activity, Settings. The
  header, the phone's bar (`BottomNav`), More and the command palette all
  read it, and `navFor(role)` decides which a person may see. The bars show
  only the pages this browser pinned, in the order they were pinned, then
  More: a button opening every page the person may see, with a search box
  ("Find a page") and a pin toggle on each (`aria-pressed`, "Pin Costs" or
  "Unpin Costs"). Pins are kept per browser in localStorage under
  `openadlc.nav.pins`, a JSON array of page ids, and never sent to the
  bridge (`lib/nav-pins.ts`). Nothing stored, or nothing readable, means
  Board, Needs you, Crew and Releases; an unknown or repeated entry is
  dropped, and `[]` leaves only More. The server draws the defaults and the
  bars read storage once mounted, and a pin is announced to the tab
  (`openadlc:nav-pins-changed`) and to other tabs (`storage`), so both bars
  follow it. The palette lists every page, pinned or not, and the Needs you
  chip stays at the right of the header whatever is pinned
  ([ADR 0080](adr/0080-the-consoles-navigation-is-pinned-per-browser-from-one-list-of-pages.md)).
  In the wide header the pinned row never scrolls. The pinned pages that do
  not fit beside the right side move to the top of More, in pinned order,
  still pinned (`data-moved`), and come back as the room returns. The current
  page stays in the row while it fits on its own, and More is marked as
  current when it does not. The fit is `fitPinned` (`lib/header.ts`) over
  widths read from an `aria-hidden` copy of the row, measured again when the
  nav's width changes and never stored; the server draws every pin. The
  phone's bar still scrolls its cells
  ([ADR 0101](adr/0101-pinned-links-that-do-not-fit-the-wide-header-move-into-more.md)).
- **The board reads the issues it can show**, numbered or not: those not in
  Done, and those in Done whose row changed in the week Done shows
  (`boardIssues`, indexed by migration 0151), and of the tasks only theirs
  and those still going. A card in Done is shown for the week from when it
  shipped, its last deploy or else when its row last changed, and the move
  to Done that follows a deploy writes the row, so every card Done shows is
  read. One that leaves the week leaves the read; reopened, it is out of
  Done and read again. An item the board reads the links of has every
  issue read, those in Done before the week by row (`withItemIssues`), so
  its card is its first issue's whatever the week holds. The other readers
  of the issues (the dispatcher, the reconciler, Needs you, an item's page)
  read every one, through `listIssues`. Done says nothing of how many
  shipped before the week, which the board does not read; a board with no
  card at all says whether anything in its repositories went to Done before
  it (`doneBefore`, `anyDoneBefore`), so a quiet repository's board shows
  its columns, not the first run's.
- **Console actions answer once the decision is recorded.** A button's route
  answers as soon as what it decided is in the database, and does GitHub's and
  hostd's part after (`Afterwards`, `apps/bridge/src/api.ts`). An answer is
  taken once its question is claimed and in the thread; its comment and
  `needs-human` follow on GitHub, then the task resumes, in that order, since
  a resumed session reads the answer from the issue. Stop writes the task
  stopped, closes its questions and audits it, then hostd ends the session,
  then the lease goes, in one statement that refuses while a task works
  under it (a Try again may have taken it up meanwhile), and the label comes
  off. A cancel hostd does not take keeps the lease and says so in the
  thread; hostd ends the session once it sees the task has ended, and a Stop
  sent again asks it again. Try again answers once the new task's
  row exists, before its context is read and hostd starts it; a build's lease
  is marked in a task, and a continued build's one retry claimed, first. Pause's
  labels stay before the answer, because the label is the hold; turning
  auto-merge off and, on Resume, starting what the hold kept back come
  after. Refusals (a gate already answered by someone else, a task still
  working, a busy seat, a closed subject) are still made first. A
  failure after the answer is said on the work's thread and logged; a
  shutdown waits for what is still running, and what a crash cuts off is
  picked up as before: the sweep of answered tasks, hostd's observer, and for
  a lease the idle-lease check, or the reconciler for one paused on a
  question; a lease with an open pull request stays while it is open. The
  same answer pressed twice, or Stop on a task a person has already stopped,
  changes nothing; a second Try again is refused as already running. The console shows a pressed button busy at once,
  ignores another press while it waits, and changes the card from the
  route's answer, before the page is read again.
- **The scheduler** runs the rest on timers: the budget, the review-gate sweep,
  the merge line, stalled stages, credentials, engine updates, nightly QA.
- **Health checks** (`apps/bridge/src/health/`) prove what a person was asked to
  do actually happened — a permission granted, a sign-in approved, a webhook
  arriving — by its effect. A failing one is a card in Needs you with the thing
  to do, and it clears itself.

## Glossary

| Term | Meaning |
|---|---|
| **Seat** | A place in the crew, such as `builder` or `lead-reviewer` (`config/bots.yaml`). A bot is the seat until an account connects, then the account's handle |
| **Role** | What a seat is accountable for: `intake`, `spec`, `implement`, `review_lead`, `review_second`, `review_security`, `deploy`, `qa`, `automation`. Its playbook is `crew/roles/<role>.md` |
| **Skill** | What a task does, step by step: `crew/skills/<name>/SKILL.md`, with the commands and files it may use in `tools.yaml` |
| **Delivery rules** | How a repository ships: `.github/openadlc.yml` on its default branch — what deploys on merge, what holds production (`approval: reviewers` or `auto` with a soak), and the workflows OpenADLC dispatches. See [configuration.md](configuration.md#githubopenadlcyml--how-a-repository-ships) |
| **Stage** | Where an issue is: intake, spec, build, review, merged (Ship), done. It is the `adlc:*` label |
| **Stage mode** | How much a stage may do without asking, per repository: `autonomous`, `conditional` (Design only), `untouched` (Intake and Design only; a repository's bots are stopped with Pause work) |
| **Send-back** | A stage returning its work to the stage before it, with a reason the receiving stage works from; recorded in `stage_moves` and on the issue |
| **Task** | One bot's run of one skill on one subject, with a dollar cap: queued, running, paused, then done, failed or stopped |
| **Design memory** | What the design stage is told a repository has decided: decisions, constraints, conventions and terms (`design_memory`, migration 0030), proposed only by the design task's own signed comment, accepted by a person's answer to it or the move to build, a supersede said on the issue and revertible, curated in Settings → Repositories. A supersede that retires an entry or replaces it with one of another title is also a notice on Needs you, in the system group and outside the work count, saying whether it was accepted by an answer or unopposed, and dismissible for everyone until a newer one on the issue; a same-title replacement is a rewording, said on the issue only ([ADR 0031](adr/0031-a-design-memory-notice-is-raised-only-for-a-retire-or-a-retitle.md)). A summary of the repository's ADRs, which are the record ([ADR 0002](adr/0002-design-memory.md)) |
| **Work item** | One piece of work as a person means it: the requests, issues and pull requests linked to it, from any managed repository. Its key is `<organization>-<n>` (`W-<n>` with no organization set), the number being the identity, and its page `/items/<key>`; before the install is numbered it is keyed `<repo>#<issue>` or `request:<id8>`, and any other subject (a deploy of a commit) is an item of its own. Its conversation is every thread about any of its subjects, each labelled by the role and seat it was with (kept on the thread when it was opened, migration 0028), so seats sharing one GitHub account are still told apart |
| **Lease** | The record that an issue is being built by a bot, with the paths it may touch and an expiry |
| **Gate** | A question that holds a task until a person answers. A **plan change** is one: a task asks to add paths to its lease, and a person approves or refuses, or settles it in one step: approve all for the rest of the issue's build, or ask the designer, whose approval counts within the design. A path under Human review always asks a person ([development.md](development.md#plan-changes)) |
| **Hands-off mode** | A time-boxed window on one repository: 1 hour, 8 hours, 24 hours or until turned off. A person with Approves on sets it after a fresh sign-in. While it is on, a plan change with no Human-review path, and a question whose marker recommends one of its options, are answered as asked and recorded as answered by hands-off mode, set by `<login>` at `<time>`. Merges, releases, deploys, host checks, labels, settings and every question on a pull request still ask a person ([ADR 0093](adr/0093-a-hands-off-window-answers-routine-gates-and-never-the-excluded-ones.md)) |
| **Marker** | A line such as `<!-- openadlc:{"event":"review_posted"} -->` that ends a bot's comment, so the bridge learns what it did rather than guessing |
| **review-gate** | The gate the bridge publishes on a pull request's head: a check run by OpenADLC's App when it holds Checks: write (what `openadlc github apply` pins), with a commit status of the same name beside it. It is green once every seat asked has reviewed this diff, the lead last; the lead and every blocking seat have approved; each person `AGENTS.md` names for the touched paths has approved the head; and neither `needs-human` nor `openadlc:paused` is on the pull request |
| **Lead reviewer** | The seat that reviews last: it reads every other seat's review and decides for the round; the others are advisory unless marked `blocking` |
| **Merge line** | The order approved pull requests are brought up to date and landed in |
| **Expected paths** | The files an issue says its change touches; the lease is granted them, and the merge line holds a crew pull request to the lease's paths, sending one that strays back to build |
| **Dependencies** | An issue's `### Dependencies` section; it does not start until those have shipped. A dependency has shipped in Done; in Merged with `deployed:testing` where its own repository deploys; in Merged alone where its own repository ships by release; and never when abandoned ([ADR 0040](adr/0040-a-merged-dependency-counts-where-the-repository-ships-by-release.md)). A `blocked` issue that names none is unblocked on the dispatcher's next pass. A line is `- #N` in its own repository, or `- owner/name#N` in another the install manages; one in a repository outside the install never ships ([ADR 0013](adr/0013-dependencies-across-repositories.md)). One labelled `openadlc:ignore` ships once GitHub says it closed as completed, read from `ignored_issues` ([ADR 0020](adr/0020-an-ignored-dependency-counts-once-closed-as-completed.md)) |
| **Abandoned** | An issue in Done whose change never merged: closed by a person, or its pull request closed unmerged. It carries `openadlc:abandoned` and is not shipped |
| **Model account** | An engine credential, a key or a subscription, that bots are assigned to |
| **Driver** | How hostd gives a task a computer: `docker` or `local` |
| **Computer** | Where a task runs: under `docker` a container of its own (`task-<id8>`), with its own folder, its repository's cache, and a database of its own when its seat runs checks |
| **Scripted install** | One whose engines follow a script instead of a model; what the integration suites run against |
| **Map page** | `/map/<repo>` in the console: a repository's project map, the commit it was built from and when. Read-only |
