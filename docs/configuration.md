# Configuration

Every setting OpenADLC reads, where it lives, and which one wins. For installing
and operating an install, see [self-hosting.md](self-hosting.md); for the
commands, [cli.md](cli.md).

## Where settings live

| Place | Holds | Written by |
|---|---|---|
| `$OPENADLC_HOME/install.json` | This machine's install: driver, database, ports, the App's client id, the humans, the webhook secret | `openadlc init`, `openadlc up` (the database password), or by hand. The console's walkthrough writes the settings table instead |
| The `settings` table | What the console set: organization, client id, automation bot, operator email, public URL, install name, the engine update schedules and time zone, OpenADLC's own update (`selfUpdateSchedule`, and what the bridge records of it: `selfUpdateRun`, `selfUpdateLast`, `selfUpdateCandidate`, and the repository id its releases are held to, `selfUpdateRepository`), attribution mode, which repositories a person merges for (`bridgeMergeOff`, `ciMergeByPerson`), testing deploys, the CI minutes cap, pauses and holds, the console's name and logo (`consoleName`, `consoleLogo`), whether the bridge keeps its Mac awake (`keepAwake`), and the roles the install's people hold (`personRoles`). The closed list is `SETTING_KEYS` in `packages/db/src/store/settings.ts`. No credential: the webhook secret, the App's private key and its client secret, set through the console, go to the secret store | the console |
| `config/*.yaml` | The crew, the repositories to seed, the caps, the review rules | you, in git |
| Environment variables | Everything else, per service | you, or `openadlc up` |
| `$OPENADLC_HOME/secrets/` | Refresh tokens, signing keys, model keys, the App's private key and client secret, the webhook secret, the internal secret | OpenADLC, never by hand |

What wins:

- **Services get install.json.** `openadlc up` starts every service with the
  environment it was run in plus the values from install.json, and
  install.json's win. Exporting `OPENADLC_BRIDGE_PORT` in a shell does not move a
  bridge whose install.json says otherwise.
- **The console's settings win over the environment** for `organization`,
  `githubClientId`, `automationBot` and `publicUrl`, People's approvers win
  over `OPENADLC_HUMANS` (see [People](#people)), and the secret
  store's webhook secret wins over `OPENADLC_WEBHOOK_SECRET`
  (`apps/bridge/src/effective-config.ts`). An older install kept the webhook
  secret in the settings table; the bridge moves it into the secret store
  when it starts.
- **`.env` is loaded only by Next.js and Compose.** No OpenADLC service loads
  a dotenv file itself, but the console's Next.js server loads
  `apps/console/.env`, `.env.local` and `.env.production` when it starts (and
  `next build` inlines `NEXT_PUBLIC_*` values from them), and `docker compose`
  reads a `.env` beside the compose file. Keep those files absent, or treat
  them as configuration. The environment variables a service reads are the
  tables on this page.

**The console's name and logo** (Settings → Appearance → Console name and
logo, an admin's) are what the top left of every page says, for everyone
using the console, in place of "OpenADLC". They are not the install name
(`installName`), which heads OpenADLC's posts on GitHub, and neither changes
the browser tab's title. The name is one line of at most 40 characters,
stored trimmed. The logo is a PNG, JPG, SVG or WebP of at most 256 KB, whose
bytes must be the type it says; an SVG with a DOCTYPE or an entity is
refused. It is kept in the settings table as a data URL, left out of what the
bridge reads on every request (`allSettings({ large: true })` reads it, as a
backup does), and served from `GET /v1/brand/logo` and the console's
`/api/brand/logo` with `nosniff` and a sandboxed policy with no script source.
The header draws it only through an `<img>`. Removing either goes back to the
default; a change shows on the next page load. See
[ADR 0010](adr/0010-console-name-and-logo.md).

**Keep awake** (Settings → System, an admin's, `keepAwake`: `on` or `off`,
absent is on) is drawn only where the bridge runs on macOS with `caffeinate`
on its PATH. While it is on, the bridge holds one `caffeinate -i -w <its pid>`
whenever the install has work in flight — a task queued or running (not one
paused on a person), a merge the merge line is updating, testing or merging,
or a deploy waiting on its soak or a promote, or still running; merge and
deploy rows untouched for a day do not count — and lets go a minute after
the last of them ends. It looks every 30 seconds, and at once when the switch
is changed; `PATCH /v1/install` takes only `on` or `off`, audited as
`install.configured`. It covers the bridge's own host only: a hostd on
another machine is not held awake. `caffeinate -i` stops idle sleep, not a
closed lid or Sleep from the Apple menu; a sleep with work in flight is a
card, on any host (see
[The machine slept while the crew worked](troubleshooting.md#the-machine-slept-while-the-crew-worked)).
See [ADR 0028](adr/0028-the-bridge-keeps-its-host-awake-while-work-is-in-flight.md).

`OPENADLC_HOME` itself defaults to `~/.openadlc`, and every `openadlc` command reads it.
Setting it is how a second install lives on the same machine; see
[development.md](development.md).

## install.json

| Key | Default | What it is |
|---|---|---|
| `driver` | `docker` when Docker answers and the bot image is built, else `local` | `docker` gives each task its own container. `local` runs each task as a tmux session on the host as your user: it can read the secret store (the App's private key, every bot's sign-in, the model keys) and this file (the database password, the webhook secret), and run anything on the machine; use it only with a throwaway App, accounts and repositories. With no `driver` here, `openadlc init` chooses by that rule and writes it down, and `openadlc up` chooses at each start; a driver written here is never changed for you |
| `organization` | `''` | The GitHub account the repositories belong to, organization or user |
| `githubClientId` | `''` | The OpenADLC GitHub App's client id, for the crew's device-flow sign-in |
| `databaseUrl` | `postgres://openadlc:<password>@127.0.0.1:47432/openadlc_db` | The platform database. The password is generated for each install by its first `openadlc up`, which replaces an older install's `openadlc` the same way; this file is the only place it is kept |
| `ports` | console 47300, bridge 47311, hostd 47312, postgres 47432, taskdb 47433 | Where each service listens. `taskdb` is where hostd publishes the task database server under the docker driver, and the port in each task's `DATABASE_URL` (`OPENADLC_TASKDB_PORT`); a second install on the same machine needs its own |
| `humans` | `[]` | GitHub logins that approve, handed to the services as `OPENADLC_HUMANS`. They approve only while nobody in Settings → People has Approves on; Settings shows them as approvers it cannot change. See [People](#people) |
| `repoRoot` | the checkout | Where labels, templates, skills and roles are read from |
| `publicUrl` | `''` | Where GitHub reaches the bridge's webhook; empty means a tunnel is used |
| `allowedHosts` | unset | Names people open OpenADLC under beyond loopback, an address and the configured URLs, handed to every service as `OPENADLC_ALLOWED_HOSTS` |
| `webhookSecret` | generated by `openadlc init` | The secret GitHub signs deliveries with. Without one every delivery is refused |
| `automationBotName` | unset | The seat or name of the account that writes labels and statuses, when it is not the bot whose role is `automation` |
| `loginItem` | unset (on) | Whether `openadlc up` registers the login item that starts this install again after the computer restarts ([self-hosting](self-hosting.md#after-a-restart)). `openadlc up --no-login-item` writes `false` and takes the item off, and `--login-item` writes `true`. Nothing else in the file changes. Handed to the bridge as `OPENADLC_LOGIN_ITEM` |

The file is mode 0600 in a 0700 directory. Services never read it; they get its
values through the environment `openadlc up` gives them.

## config/

A key these files do not read is refused, not ignored: `openadlc up`,
`openadlc seed` and the bridge stop, and the error names the file and the
key, for example `config/costs.yaml: monthlyCapUSD is not a setting OpenADLC
reads`. A misspelt key used to fall back to its default with nothing said.
The retired keys below that older files still carry are the exception.

### bots.yaml — the crew

One entry per seat. A seat is a bot until an account connects, and then it is
that account. Seats may share an account — a crew account and a reviewer
account are enough — and a seat on a shared account keeps its seat's name.

The file is what a fresh install seeds, and `openadlc up` adds and updates the
seats it names; it never removes one. A builder added from Settings → Crew
(`builder-2`, `POST /v1/crew/seats`) lives only in the database and is kept.
So does each bot's avatar color, chosen in Settings → Appearance
(`PATCH /v1/crew/:bot`): the file names none, and `openadlc up` leaves it alone.

| Key | Meaning |
|---|---|
| `slot` | The seat, unique: `intake`, `builder`, `lead-reviewer`, … A second builder is `builder-2` |
| `displayName` | How the console names the seat before an account connects |
| `role` | `intake`, `spec`, `implement`, `review_lead`, `review_second`, `review_security`, `deploy`, `qa` or `automation` |
| `engine` | `claude`, `codex`, `grok` or `none` |
| `model` | A model id, or `newest:<family>` to follow a family |
| `sidecarDb` | Whether each of the seat's tasks gets a database of its own, for `make setup`, on the host's task database server (docker driver), as its `DATABASE_URL`; in a repository given Postgres servers of its own for its tasks, those instead, with the `DATABASE_URL` that setting chooses: none, its database on the shared server, or one of those servers' superuser's ([self-hosting](self-hosting.md#a-postgres-server-of-the-tasks-own)) |
| `cpus`, `memoryGb` | What each of the seat's task computers is given (docker driver); default 1 and 2. Stored on the row at every `openadlc up` |
| `maxTasks` | How many tasks the seat runs at once, 1 to 16, each in a computer of its own and all as its one account. Left out, the row keeps what it has — 1 for a new seat, or what a person set in Crew → "tasks at once" (`PATCH /v1/crew/:bot/tasks-at-once`, admin only, audited); written here, the file wins at every `openadlc up`. Counted are its queued and running tasks; a task paused on a person's answer is not, so the seat goes on to other work while the question waits. The answer resumes the paused task even when the seat has filled since — it is the same task going on, not a new start — and the Crew page says so ("2 running, 1 at once: #137 resumed after an answer"). A paused task's computer, while it is kept (`OPENADLC_PAUSED_KEEP_MINUTES`), still counts against its host's room, and a resume waits for a host with room; the seat never starts the same work on a subject beside its paused task. Keep a seat on an OpenAI or xAI subscription at 1: its CLI refreshes one sign-in for every task on it (at 1, only such a resume runs a second task beside the first) |

Read but not used: `skills` (the skill follows the task). There is no `teams`
key any more: a bot's repository role comes from the collaborator invitation
OpenADLC sends it, and no organization or team is needed. A file that still has
one loads, and the key is ignored, as are `githubLogin` and a persona under
`name:` (read as the seat it was). A model chosen in the console survives a
reseed.

### repos.yaml — repositories to seed

Usually empty: repositories are added from the console, which is what the
`POST /v1/onboarding/repository` route does. Each entry has `name`,
`fullName`, `owner` (a seat), and, each optional, `concurrency` (default 1: how many builds may run in it at once, paused ones included; it is also capped by how many tasks its builders can run between them, the sum of their `maxTasks`), `defaultBranch`
(`main`), `stageModes`, and `specRequiredLabels`.

`stageModes` says how much each stage — `intake`, `spec`, `build`, `review`,
`merged`, `done` — may do without asking: `autonomous`, `conditional` (Design
only: a design pass for issues with a spec-required label; refused on any other
stage), or `untouched`
(`intake` and `spec` only: no bot staffs the stage). `untouched` is refused for
`build`, `review`, `merged` and `done`, here and by the API: nothing there reads
it. To stop a repository's bots, use Pause work (Settings → Pause work) instead.
A stored or restored repository with a later stage set to `untouched` reads it
as `autonomous`, which is what it always did. Intake's own choice of Design or
Build is routed by this rule: a spec-required issue goes to Design whatever
intake chose, and under `untouched` every issue goes to Build, never left in a
Design nobody staffs. An older file's `assist` is read as `autonomous`, which
is all it ever did; production waits for a person through the `production`
environment's required reviewers.

Every stage defaults to `autonomous`, Design included, so every issue gets a
design pass before Build. `conditional` is the way to keep Design for the
issues with a spec-required label only. It was the default once, and since
intake seldom puts one of those labels on, nearly every issue went straight to
Build ([ADR 0004](adr/0004-design-always-by-default.md)). Change it in
Settings: under Repositories, each repository's row says its Design choice
(Always, When it matters, or Never when `untouched`) and links to its page's
"What each stage may do without asking", where it is set. A repository stored
with a `spec` mode keeps it; one stored without reads as `autonomous`, in the
bridge and the console alike.

A repository's default branch is the branch every task starts from and every
merge lands on. A repository added from the console is stored with the
default branch GitHub reports for it, asked as the app or else the automation
account; when GitHub cannot be asked, a new one is stored as `main` and the
bridge logs that it is unconfirmed. Each reconcile compares every
repository's stored default branch with GitHub's and corrects one that
differs — one added before GitHub was asked, one renamed on GitHub since, or a
`defaultBranch` in `repos.yaml` that is not GitHub's — and says so in its
report. `PATCH /v1/repos/<name>` with `{"defaultBranch": "<branch>"}` sets it
by hand.

`humanReviewPaths` is read and not used: the paths that need a person come from
the `## Human review` section of the target repository's own `AGENTS.md`, on
its base branch.

A setting written here wins at every `openadlc up` and `openadlc seed`, over
whatever was changed in the console since; a setting left out keeps the
console's value, or the default above for a new repository, as `maxTasks` does
in bots.yaml. Stages in `stageModes` are taken one at a time: a stage the file
does not name keeps its own. The owner is always the file's. Each change the
seed makes to a repository already there is audited as `repo.seeded`, by
`openadlc seed`. An entry whose `name` another repository already has, under a
different `fullName`, is refused rather than rewriting that repository: the
seed names both and exits non-zero. An `owner` that names no bot is
an error: the seed names the seat it could not find and exits non-zero, and the
repository gets a `repo-owner` card until it has one, because the dispatcher
leases nothing in a repository no bot owns. `organization` is read and not used,
and may be left out.

### review.yaml — who reviews

```yaml
reviewers:
  - seat: lead-reviewer        # a seat from bots.yaml, or a bot's name
    lens: lead
    lead: true                 # exactly one
  - seat: second-reviewer
    lens: second               # trigger defaults to always
  - seat: security-reviewer
    lens: security
    trigger: { labels: [touches:security], paths: [packages/github/], samplePercent: 10 }
maxRounds: 3                   # review rounds back to build before a person is asked
sendBack: { maxPerEdge: 2, maxPerIssue: 6 }
```

`reviewers` is the list of seats asked to review, each with a `lens` (the word
its review goes by), a `trigger` (`always`, or `labels`, `paths` as prefixes,
and `samplePercent`, any of which asks it), and `lead: true` on exactly one,
which is asked on every pull request whatever its trigger and reviews last.
The others are advisory: they post a comment with their verdict in its marker,
and the lead reads them all and decides. `blocking: true` marks a seat whose
approval a merge needs besides the lead's: its request for changes holds the
merge until it approves a later diff, and the lead cannot set it aside. The
lead's brief marks its reviews `(blocking)`. Only the lead's request starts a
patch round, so if the lead approves a head the blocking seat still asks
changes on, the board shows a **Review stopped** card in Needs you naming the
seat, until a person answers it. A revert (labelled `revert`, on the deploy
skill's `system/revert-*` branch) skips the seats that are there only by
default, `always` or sampled; a seat its own label or path asks for, a
`blocking` seat, and the security seat for a change to how CI runs are still
asked. A dependency change (`deps`) gets the seats its labels ask for. Read by
`Automation.decideReviewers` in `apps/bridge/src/automation.ts`.

`trigger.labels` matches the pull request's own labels and the labels of the
issues it closes in the same repository, so a `safety` label intake or design
put on an issue asks the security seat for the builder's pull request, which
carries no labels of its own. The issues are read from GitHub each time seats
are chosen (`Automation.closingIssueLabels`), so a trigger label added to the
issue after the pull request opened counts the next time, and nothing is
written to the pull request. Only labels some seat's `trigger.labels` names are
taken from an issue, and only for triggers: an issue's `revert` or `deps`
never reaches the fast path or scope. The reason the seat was asked names the
issue (`label safety on #251 put this in the security lens`). An issue that
cannot be read counts as unlabelled: the seats are chosen from the pull
request's own labels, and nothing is held for it.

One lens is more than a word: the seat with `lens: security` (the first, if
more than one has it) is the security seat. It is asked on every change to how
CI runs, whatever its trigger, and its approval of that head is what lets
OpenADLC merge one (`mergeDecision`). With no seat on that lens, a person
merges every change to how CI runs. Renaming the lens, or moving it to another
seat, changes who approves those merges.

`paths` apply to every repository the install manages: one list, matched as
prefixes against each pull request's changed files, whichever repository it is
in. The shipped file's `packages/github/` and `infra/` are OpenADLC's own
repository's sensitive paths; replace them with your repositories'. A missing
review.yaml means the same rules as the shipped file (`DEFAULT_REVIEW` in
`apps/bridge/src/config.ts`); a malformed one stops the bridge at start.

An advisory seat can be switched off for this install without editing the
file: its row in **Settings → Crew** has an **Asked to review** switch. Only a
seat that is not the lead, not the security seat and not `blocking` has one
(`switchableReviewSeat` in `packages/shared/src/config.ts`); with the shipped
file that is the second reviewer and the SRE. While a seat is off it is not
asked on any pull request, whatever its trigger, the gate and the merge do not
wait on it (nor on a review GitHub still has requested of it), and no board
card, walkthrough step or `openadlc doctor` line asks for its account. Switched
back on, it is asked from the next review round; a pull request already in
review is not changed. The switch is kept in the install's database
(`reviewSeatsOff`, keyed by the seat as this file names it), so an update
leaves it and review.yaml as they are, and a backup carries it. Only a person
on the console's users list can switch a seat (`PATCH /v1/review-seats/<seat>`,
audited as `review_seat.off` and `review_seat.on`); the CLI and a bot are
refused, and `PATCH /v1/install` will not write the key
([ADR 0106](adr/0106-an-advisory-review-seat-is-switched-off-per-install-by-a-person.md)).

`maxRounds` counts every fix round run on the pull request, by any bot and
however long ago; a round that never started does not count, and neither does
a conflict resolution (a patch with the `resolve-conflict` skill), since no
review asked for it. At the cap the loop stops, and its **Review stopped**
card in Needs you quotes the last request for changes, so a person can tell
a dispute over the code from something like a missing local CI run.

`sendBack` limits how often work goes back to an earlier stage on the edges a
review round does not count: per edge (design to intake, say) and per issue.

A file in the older shape — `lead`, `second`, `security` (`bot`, `labels`,
`paths`, `samplePercent`), `workflows` (`bot`, `paths`) — is still read, as the
list it means (`legacyReviewRules` in `packages/shared/src/config.ts`).

The `needs-human` label means "a person has this": a question is open, or
someone held the work. On an issue, the dispatcher does not lease it. On a
pull request, the merge line does not land it (`mergeDecision`), and
`review-gate` stays pending while the label is on, whatever the reviews say.
**Hold this PR**, on an unsigned post's card, sets it and also turns GitHub's
auto-merge off. Take the label off to let the work go on. Answering a bot's
question takes the label off only when that question put it on and no other
question on the same issue or pull request is still open: a person's hold, or
a label that was on before the question, stays until a person takes it off.
A person's **Stop** takes it off by the same rule, and also when GitHub's
timeline says the stopped task's own account put it on while the task ran,
except on work a person owes (a `do:` other than `do:ai`), which triage
labels on purpose ([troubleshooting.md](troubleshooting.md#how-a-problem-reaches-you)).

### .github/openadlc.yml — how a repository ships

Not in `config/`: each repository keeps its own, on its default branch, so a
change to how it ships is a pull request. Being under `.github/`, it changes how
CI runs, so the bridge merges it only once the security reviewer approves that
diff (`changesCi`, `mergeDecision`). A person merges it where the install
setting `ciMergeByPerson` lists the repository, where no security seat is set
up, or where reviews' signatures cannot be checked; naming `.github/` in the
repository's own `## Human review` section makes a person's approval required
too. The bridge reads it (`apps/bridge/src/delivery-rules.ts`) and
does what it says (`apps/bridge/src/deploy-pipeline.ts`), dispatching each
workflow as the OpenADLC app:

```yaml
version: 1
testing:
  on: merge                    # or none: merging is shipping, straight to Done;
                               # or release: Done when a published release has it
  url: https://testing.example.com   # where the QA bot points; no default
  workflow: deploy-testing     # dispatched with the merge commit as `sha`
  smoke: smoke-testing         # green promotes; red reverts and sends back to build
production:
  on: after-testing            # or none: testing is as far as it goes, and its green smoke is Done
  approval: auto               # or reviewers: a named person approves each promote
  soakMinutes: 30              # minutes on testing before the promote, under auto
  workflow: promote-production # dispatched with the commit as `candidate`
  rollback: rollback-production  # dispatched when a promote's traffic shift fails
```

Every field but `testing.url`, which has none, has the default shown, so `version: 1` alone is a repository that
deploys to testing on merge and promotes after 30 minutes on testing and a green
smoke, with a failed production deploy rolled back. Where the file (or the
repository's stored rules) leaves out `production.approval` or
`production.soakMinutes`, the repository's own answer fills it before the
default does: repository setup (the walkthrough's Protect step, or `openadlc
github apply`) asks each repository how production ships, automatically after
testing or after a named person approves, and records it (`repos.production_*`).
"After a person approves" cannot be saved without at least one GitHub login.
The install's owner may be named when it is a person's account, as it is where
the owner is the only person there. The owner's login is refused only when
GitHub says the owner is an organization, which cannot review a deployment;
when GitHub cannot say, the choice is saved, and the `production` environment's
own check reports a reviewer GitHub cannot hold.
Repositories that were set up before this was asked keep what they had:
`reviewers` with no soak, recorded when the install was upgraded. Where the file
sets `production.approval` itself, setup shows that rule and says the file
governs it.

The bridge keeps what it read for five minutes, and reads it again when a pull
request merges into the default branch, before it decides what that merge
does: the merge that adds or changes the file ships by what the file now says,
not by the rules it replaced. A file pushed straight to the branch, with no
pull request, is read within those five minutes.

A bot never approves a deploy; the repository's GitHub rules do: the
promote waits on the `production` environment, which `openadlc github apply`
writes as these rules say (required reviewers, or a wait timer of the soak).
Production's reviewers are the repository's named ones, else the install's
`humans`, else the people CODEOWNERS names, never a crew account or the
organization, sent to GitHub by numeric user id. When there is still nobody,
the apply never writes production with an empty reviewer list: it keeps a
reviewer GitHub already holds and writes the branch policy around it, or writes
that policy with no reviewer list and says to choose who approves production.
On a plan that holds no environment rules, the bridge holds the soak itself
before it dispatches. Where the rules say `approval: reviewers` and the
`production` environment is not holding a reviewer — GitHub's plan cannot (a
private repository on Free, Pro or Team), nobody is named, or the environment
could not be read — the bridge holds each promote for a person instead: after a
green smoke it dispatches nothing, and a Needs you card offers **Release to
production**, which dispatches that promote, or **Switch to automatic
delivery**, which records `approval: auto` with a soak of at least 30 minutes
for the repository and turns what is held into soaks. Where the rules come
from this file, the card opens it in GitHub's editor instead: the file wins
over anything the console stores. A red smoke on testing reverts the change and sends it
back to build. A failed production deploy is acted on only when it is a promote
the bridge dispatched, read from the promote run (never the deployment's own
commit), and by where the run stopped: one that never ran (rejected, or not
started) does nothing; a red production smoke sends the change back to build and
leaves production on the release it serves; a failed traffic shift dispatches
`rollback`, once per commit, with an empty target, which means "what served
before the last shift", and files an issue for a person; any other failure, or a
run whose steps cannot be placed (the template's promote is one step), files an
issue saying to check whether traffic moved and to run `rollback` if it did.
The bridge finds the steps by name (`shift traffic`, `smoke`).

A commit whose smoke on testing went red is never promoted, whichever order
its smoke runs arrive in. The red smoke drops a soak, or a hold for a person,
the bridge was keeping for it, a green re-run after it promotes nothing, and a
promote GitHub is still holding for that commit (on the wait timer, for a
reviewer, or queued) is cancelled. A promote already deploying is left to
finish; if it fails, the rollback runs as above.

A file that does not parse is not guessed around: the console shows its error
on Settings → Repositories, and the bridge falls back on the repository's
stored rules (`repos.delivery_rules`), then on the Testing deploy choice
(**No testing deploy** is `testing: none`; otherwise these defaults, with
Automatic meaning whether a `deploy-testing` workflow exists). Templates for
the file and the four workflows are in `crew/templates/repo/`, to be copied by
hand: `openadlc github apply` never writes them, because writing either into a
repository that had neither would turn deploys on there without anybody
deciding it.

The template's `deploy-testing` and `smoke-testing` each skip until a
repository Actions variable turns them on: `OPENADLC_DEPLOY_TESTING = true`
once the Makefile's `deploy-testing` target is written, and
`OPENADLC_SMOKE_TESTING = true` once its `smoke-testing` target is. Write the
two together: the stub smoke refuses, and a red smoke reverts the change. A
skipped smoke is neither green nor red, so it neither promotes nor reverts; a
merged change waits on testing until the smoke is turned on. A skipped
`deploy-testing`, or one GitHub calls a success that ran no job, had nothing to
deploy: the merge ships by merging. The bridge lets the merged change's lease
go and moves its card to Done, saying why in its timeline, and Settings →
Repositories says that repository's merges ship by merging while its newest
testing deploy had nothing to deploy, and what Automatic found says the same:
a testing deploy that ran is one the repository has, even when GitHub did not
answer whether its workflow exists. A run that never started, or was cancelled
with no later deploy to carry it, lets the lease go and leaves the card in
Ship ([troubleshooting](troubleshooting.md#a-stacked-issue-waits-after-its-base-merged)).
When the newest merge's testing deploy had nothing to deploy, the older merges
it carries go to Done with it, those whose own deploy never ran included.

#### Stopping at testing

`production: on: none` is a repository with no production deploy: a merge
deploys to testing, and testing is as far as it goes. A green smoke there is
what a promote is elsewhere. It moves to Done the cards in Ship of every pull
request the deployed commit carried, each one merged since what testing served
before, as its deployment labelled them `deployed:testing` (`shipped on
testing` on the stage move and in the card's timeline,
`deploy.shipped_on_testing` in the audit log). Between the deploy and the
smoke the card says **Live on testing · waiting for its smoke**. Only a card
still in Ship on that pull request moves: one sent back after its merge stays
with its work. A red smoke reverts the change and sends it back to build, as
anywhere, and a green re-run of a red smoke moves nothing. A smoke that never
runs, or skips, leaves the card in Ship. Where the move failed when the smoke
came in, the deploy sweep moves what the repository's newest green smoke left
in Ship.

#### Shipping by release

`testing: on: release` is a repository that ships as a release, as OpenADLC
itself does: its installs take a change only from a `v*` release, so Done means
"in a release" there, not "merged". A merge then dispatches no testing deploy,
nothing is promoted, and the merged change's lease is let go as for a merge
that deploys nothing. Its card stays in Ship, saying **Merged · ships with the
next release**, and its timeline says it waits for one. A published release,
not a draft or a prerelease, whose tag's commit contains the merge (GitHub's
comparison of the merge with the tag is `ahead` or `identical`) moves every
such card to Done at once (`apps/bridge/src/release-shipping.ts`): `released in
vX.Y.Z` on the stage move and in the card's timeline, `deploy.shipped_by_release`
in the audit log, and the card's shipped time is the release's publish time. A
merge made after the release was published, or one its tag does not contain,
stays for the next.

A release is heard from its `release` delivery (`published`), and from the
deploy sweep, which lists the repository's releases published since the oldest
merge in Ship (at most five pages of a hundred) and compares each merge with
each of them once per pass, the oldest first. So a missed delivery, a
prerelease later made a release, or an app not subscribed to **Release** events
still moves the cards, at the next sweep. The app's manifest asks for the
event; an app made before it did is told so by the `ships-by-release` check (a
warning, only where a repository ships by release) and on Settings →
Repositories, with the app's Permissions & events page to tick it on.

Settings → Repositories has a **Ships by release** box for a repository whose
rules are not in `.github/openadlc.yml`. Ticked, it writes `testing.on:
release` into the repository's stored rules (`repos.delivery_rules`), or, where
there were none, a row saying only that; unticked, that row is removed and the
Testing deploy choice is read again, and other stored rules get `testing.on:
merge` back. 620legal/OpenADLC's stored rules are set to ship by release
(migration `0154`), and the box changes them.

The same file says which changes may be built side by side when their files
overlap (`apps/dispatcher/src/overlap.ts`). The defaults, which a file that
leaves `paths` out gets:

```yaml
paths:
  # Overlap here never holds a build back; the merge line reconciles it.
  shared: [Makefile, makefile, GNUmakefile, "README*", "CHANGELOG*", "docs/**/index*", package.json, .gitignore, AGENTS.md]
  # Overlap here holds the next change back until the one in flight has merged.
  exclusive: ["**/migrations/**", "*lock*.json", pnpm-lock.yaml, yarn.lock, Cargo.lock, go.sum, "**/generated/**", "*.schema.*"]
```

A pattern without a `/` names a file at any depth; with one, a path from the
root, `*` and `**` as wildcards; one ending in `/` names that folder and
everything in it (`exclusive: [db/]`). The dispatcher and the merge line's
conflict round read patterns the same way. Overlap on any other path holds the next
change back only while the other change is being built, not while it waits in
review. Each wait is recorded as an `overlap.waited` event, and its end, with
how long it lasted, as `overlap.cleared`. Intake asks how a request fits with
an open issue only when they overlap on an exclusive path.

`stacking` (default `true`) lets a change whose one unshipped dependency is in
review start from that pull request's branch instead of waiting; it joins the
merge line once the dependency merges. `stacking: false` makes it wait, as
before. A conflict at merge on shared files only is resolved by the builder and
re-checked by the lead alone, who must approve the resolved head before it
merges; the other approvals stand. The resolution may change only the
conflicted files. Any other conflict gets a full review, and so does one in a
file that can decide how CI runs (the Makefile, a `package.json` or
`tsconfig*.json`, anything `.github/`) or in `AGENTS.md`, whatever `shared`
lists: `shared` decides what builds side by side, not what skips review
(`docs/troubleshooting.md`). A file here that does not parse gives every
conflict a full review.

The testing URL is the file's `testing.url`, else the repository's own
(`PATCH /v1/repos/:name` with `testingUrl`), else `OPENADLC_TESTING_URL`, which is
deprecated and read only as that last fallback.

On a cloud install a task reaches the internet only through the host's egress
proxy, so the URL's host has to be on one of its lists, or every QA run there
reports "not run". Naming it here puts it on none: a repository's file never
widens what the host's tasks may reach. An admin allows it in Settings →
Egress, which hostd puts on the proxy at once, or the operator adds it to
`extra_allowed_domains` and runs `openadlc cloud apply`
([self-hosting](self-hosting.md#what-the-hosts-tasks-may-reach)). While the
proxy refuses it, the `testing-egress` check is a card on the board that names
the repository and the host and opens Settings with the host offered.

#### Pull-request commands and what the workflows post

A repository whose own workflows answer pull-request comments can list them
under `pullRequests:`, with what its bots post back. The pull request's work
item, and any Needs-you card about it, then shows a button for each command
and what the workflows posted for its head: a preview's address and the
before and after screenshots, without opening GitHub.

```yaml
pullRequests:
  commands:
    - name: preview              # lower-case letters, digits and dashes; unique
      comment: /preview          # one line, starting with /, at most 100 characters; posted exactly
      label: Preview
      by: anyone                 # anyone: posted as the app | reviewer: posted as one of reviewers
      answer: preview            # optional: the output that answers it
    - name: approve-pages
      comment: /approve-pages
      label: Approve pages
      by: reviewer
      reviewers: [orzelig]       # required for by: reviewer
      unblocks: visual-review    # optional: a check run's name or a commit status's context
  outputs:
    - name: preview
      kind: link
      from: [github-actions[bot]]          # the authors read; this is the default
      match: "Preview of #{pr} at {sha}: {url}"
    - name: screenshots
      kind: images
      marker: "<!-- visual-review -->"
      head: "at {sha}"                     # optional: where the comment names its commit
```

- A command anyone may send is posted as the OpenADLC app, with exactly the
  `comment` text. The repository's workflow has to admit a comment from the
  app's `[bot]` account. A crew account never posts one.
- A command with `by: reviewer` is offered only to the console person who
  linked one of the `reviewers` accounts in Settings → Your GitHub account. It
  is posted as that account, from a GitHub sign-in the person approves at each
  press. OpenADLC keeps no token for it ([security](security.md#a-persons-sign-off)).
  Anyone else sees why they cannot press it, and a link to the pull request.
- `match` and `head` are templates, not regular expressions. `{pr}` (digits),
  `{sha}` (7 to 40 hex characters) and `{url}` (`https://`, no spaces) are the
  only placeholders, and every other character is matched literally on one
  line. A `link` output needs `match` with `{url}`. An `images` output needs a
  `marker`.
- An output is current when its `{sha}` is the head, or, with no sha, when
  the comment came after the head's commit. Otherwise it is marked older.
- The images of an `images` comment are read by the bridge with its own
  GitHub access, from GitHub's image hosts or the repository's own files, and
  served by the console. The browser is never given a GitHub or signed
  address.
- A command shows "sent" until its `answer` output is posted, or its
  `unblocks` check completes, after it. With neither for 30 minutes it can be
  pressed again.
- On a Needs-you card about a held merge, a command whose `unblocks` check is
  red comes first, then the other commands as declared, then "Merge it on
  GitHub".
- A comment that is exactly a declared command is for the workflow. It
  answers no bot's question and wakes no build.
- At most 10 commands and 10 outputs are read. An entry that does not parse is
  dropped, and its error is shown on the pull request's work item. The rest
  still work.
- The section is read on its own. It never changes how the repository ships,
  and a mistake in it leaves the delivery rules above as they were.

### costs.yaml — what OpenADLC may spend

| Key | Default | Effect |
|---|---|---|
| `perTaskCapUsd` | 15 | Each task's cap; hitting it stops a billed task and asks. A task on a subscription is stopped at 10 times it instead (the runaway guard, below) |
| `monthlyCapUsd` | 1500 | The month's budget, of billed spend |
| `warningAt` | 0.9 | The share of the budget, of billed spend, at which it warns |
| `onCap.stopLeasing` | true | Nothing new starts once the global month total is reached. `false` lets work start past that total; a repository, bot or provider cap still stops it |

`onCap.pauseReviewsAt` and `onCap.notify` are read and not used.

`perTaskCapUsd` and `monthlyCapUsd` seed Settings the first time OpenADLC starts.
After that the saved caps win, including a repository cap and a cap per bot or
provider, and `openadlc doctor` points at Settings → Spending limits when the
month is already spent. That section shows the global month total and the
per-task cap, with how much of the month is spent. **Edit limits** opens
`/settings/spending`: Global for the month, the task, each bot and each
provider, and Repositories for a cap that is blank (the global one) or lower.
`warningAt` and `onCap` stay in this file.

**Only billed spend is capped.** A run on a subscription seat (an Anthropic,
OpenAI or xAI subscription account) costs no money per call, so it is not
spend:

- **Billed** is a run on an API key: a key account, or the per-bot key from
  before model accounts. The per-task cap, the monthly, repository, bot and
  provider caps, the leasing budget and the `cap_warning` notification count
  only these runs.
- **Estimated** is a run on a subscription. Its cost is still worked out at
  the API's prices and written to the ledger, marked not billed. Settings →
  Spending, the board's header, a card's cost and the status issue show it
  beside billed spend, labelled as an estimate (`$0.74 est.`), and no monthly
  cap or warning counts it. The Costs page's breakdowns by bot, repository
  and day show what all work cost, estimates included.
- hostd decides which a task is when it starts each session, from the
  credential it gives it, and writes it on the task; every ledger row the
  task writes carries it. A task whose bot moves to another account takes
  the new account's at its next session. Rows written before this existed
  count as billed.

**The runaway guard.** A task on a subscription is not stopped at its
per-task cap. It is stopped, with the same cost-cap question, when its
estimated cost reaches its cap plus nine more steps of the per-task cap: 10
times the per-task cap when it starts, $150 at $15. A `continue` on the
question raises the cap by one step, as it does for a billed task, so the
guard moves by that same step. It never fires on normal work and still ends
a loop. A subscription's own rate limit applies as well, unchanged.

A monthly cap stops new work; a task already running finishes up to its own
per-task cap, or its runaway guard on a subscription. Going on past that per-task cap is new spend too: once a monthly
cap is reached, a `continue` on the task's cost-cap question waits, with the
question left open and the cap named on the issue and in the thread, unless
an admin gives it from the console. An admin's continue is audited as
`spending.cap_bypassed` under their name, and the task's thread says so. A
reply on GitHub never goes past a monthly cap. Work that only one event starts is not dropped at a cap: a
patch round after changes are requested, and the QA run after a deploy to
testing. Each is recorded as a failed task that names the cap, which is a
card in Needs you with Try again, and the merge sweep starts it by itself
once that cap allows it — raised in Settings or reset by a new month. Like
any failure, it is looked for while it is on the board, for a week. A
console request a cap refuses waits in line without spending one of its five
attempts, and starts once the cap allows it.

**The first revert of a commit after a red smoke test is not held by a
monthly cap.** It is safety work: held, a deploy that broke testing would stay
live until somebody raised the cap or the month rolled over. So it starts past
any monthly cap, once per commit, and only for a smoke run on the default
branch, not for a pull request, of a commit the bridge recorded reaching
testing (the `deployment_status` delivery, kept as a `deploy.testing_live`
event). The authorisation is written to the audit log as
`spending.revert_authorized`, and the start past the cap as
`spending.cap_bypassed` with the cap's words, and said in the task's thread;
its own per-task cap still applies. A second red smoke of the same commit —
a re-run, say — asks for ordinary work, which a cap holds.

The authorisation is spent only when a revert starts. What becomes of it
depends on the first attempt:

- **The deploy bot is busy and no revert task is recorded.** It is given back
  (`spending.revert_released`), so the next red smoke of that commit has it.
- **The revert task is recorded but cannot start**, because a prerequisite is
  missing. It is held for that task (`spending.revert_held`). Once the
  prerequisite passes, the recovery retries the task by itself; that retry
  spends it (`spending.revert_spent`) and starts past the cap. A retry refused
  before anything is recorded leaves it held for the task. A retry that is
  recorded without starting spends it all the same, because the recovery never
  comes back for the task its own retry made.
- **Anything else** spends it, including a start hostd may have begun before
  its answer was lost.

After that, only an admin starts a revert past a monthly cap: an admin's Try
again on a revert's card does, audited under their name. A user's Try again
runs the revert too, but waits for the cap, held authorisation or not, and the
automatic retry of any other revert waits as well. Nothing else starts past a
cap.

A task that reaches its cap, or starts with less than $0.50 of it left, asks
one question: `continue for another $N`, `hand to a person` or `abandon this
task`. N is the task cap in force — the lower of the global cap and the
repository's, when the repository has one — every time, however often the
task has been let go on, and the bridge rewrites any other amount a session
asks with. Continue
raises that task's cap by N and resumes it, unless a monthly cap is reached
(above). The other two stop the task,
release its lease and leave `needs-human` on the issue; a console request
whose triage stopped this way is marked abandoned, as one a person abandons
from its card or cancels is ([architecture](architecture.md)).

The question names the task's total spend, across every session it ran, and
its cap in force: "Stopped at the $30 cap on X after $35.88" once one
continue has raised a $15 cap to $30. A run still under way when it reaches
the cap is stopped there and asks. A run that reaches the cap only with its
own totals, which every engine reports as the run ends, has nothing left to
stop: it ends done and starts no further turn, and the task's next run asks
when its headroom check finds none. So "continue" never runs finished work
again.

### models.yaml — prices (optional)

`models: { <model id>: { inPerMtok, outPerMtok, cachedInPerMtok, cacheWritePerMtok } }`
overrides the built-in price list in `packages/engines/src/pricing.ts`. The two
cache rates are optional. `cachedInPerMtok` is the rate for input the provider
served from its cache (Codex's cached input, Claude Code's cache reads); unset,
it is a tenth of `inPerMtok` for a `claude-*` model and `inPerMtok` for any
other. `cacheWritePerMtok` is the rate for input written to the cache (Claude
Code's cache writes); unset, it is 1.25 times `inPerMtok` for a `claude-*`
model and `inPerMtok` for any other. A Claude or Grok Build run is priced
message by message as it goes, cached input included, so the per-task cap can
stop it partway; the run's own total, on its last line, has the last word.
Codex reports a turn's usage only when the turn ends, so the per-task cap
stops a Codex task between turns, never partway through one: a turn can run
past the cap by up to its own spend.
Tokens in, in the ledger, count all input the model processed, cached input
included. The ledger also keeps the parts of it read from the provider's cache
and written to it (`tokens_cache_read`, `tokens_cache_write`), when the engine
reports them, so uncached input is tokens in less both; prices and caps read
tokens in and cost as before, and a row from before they were recorded has 0
in both ([ADR 0092](adr/0092-the-ledger-records-cache-tokens-as-part-of-tokens-in.md)).
Copy
`config/models.example.yaml` to `config/models.yaml`; git ignores the copy, so
an install's own prices never end up in a pull request.

hostd and the bridge read the install's file from `OPENADLC_CONFIG_ROOT` when
they start. A file with no `models:` map, a missing price, or a price that is
negative or not a finite number stops both, with the file's path and the
model's name; a price of 0 is allowed. hostd hands the prices to every task's
session (`OPENADLC_MODEL_PRICES`), which is where usage is priced. A managed
repository's own `config/models.yaml` is never read: a session runs in the
repository's checkout, and nothing it carries changes what a task is charged.
The bridge refuses a usage report whose tokens or cost are negative or not a
number.

### labels.json — the labels every repository gets

A list of `{ name, color, description }`: the labels the pipeline reads and
writes — the stages (`adlc:*`), `priority:*`, `do:*`, `start:*`, `touches:*`,
`review:*`, `size:*`, `scope:*`, `deployed:*`, `blocked`, `needs-human`,
`deps`, `revert` and the rest — and one area, `area:general`. The repository
step of the setup walkthrough and `openadlc github sync-labels` write it to
every repository the install manages: a label it names is created, or
recoloured and redescribed to match, and one renamed since is renamed in
place. Neither ever deletes a label, so a repository's own labels, and its own
`area:` labels, stay. Triage picks an `area:` label the repository has.

`openadlc:ignore` is a person keeping an issue from the crew. While it is on,
nothing staffs or moves the issue, its merge included, and neither it nor its
pull request is on the console's lists: the board, Needs you, the item view,
a seat's queue and history and Insights leave both out, and count neither. Taking the label
off brings the issue back as any other, where its stage label says
([platform-plan.md](platform-plan.md) has the whole rule).

OpenADLC's own component areas (`area:bridge`, `area:console`, …) are in
`config/labels-openadlc.json`, which nothing writes on its own: they are for
OpenADLC's repository, where a maintainer writes them with
`openadlc github sync-labels --file config/labels-openadlc.json --repo <name>`.

## Notifications

The bridge tells a person when something needs them, as push to the console
app on the devices where they turned notifications on. It is OpenADLC's only
notification channel: ntfy, Slack and the webhook are retired
([ADR 0049](adr/0049-push-is-the-only-notification-channel.md)).
`OPENADLC_NOTIFY_WEBHOOK` is ignored, with one warning in the bridge's log at
each start until it is removed. **Settings → Notifications** is where everyone
turns push on for their devices ([below](#notifications-on-your-devices)), and
where an admin switches kinds off.

**Where it is.** Notifications and Hosts are categories of Settings' own
navigation, after System, each a page of its own (`/settings/notifications`,
`/settings/hosts`) drawn with the same navigation and itself marked: a column
beside the page on a computer, a row of pills above it on a phone. Settings is
in the header's navigation, or under its More, for everyone signed in
([ADR 0080](adr/0080-the-consoles-navigation-is-pinned-per-browser-from-one-list-of-pages.md)).
Someone who is not an admin sees
Notifications as the only category, and `/settings` takes them there; every
other Settings page, Hosts included, says it needs an admin, and the bridge
refuses them every admin route, `PUT /v1/settings/notifications` among them
([ADR 0053](adr/0053-settings-is-everyones-and-a-non-admin-sees-notifications-alone.md)).

**What is sent.** Each kind has its own switch, on until an admin turns it
off (`notifyKinds`), for every device:

| `event` | When |
|---|---|
| `gate_opened` | a bot asks a question |
| `merge_waiting` | a pull request waits for a person to merge or approve it |
| `review_stalled` | a review stopped |
| `cap_warning` | the month's spend reached its warning |
| `promote_waiting` | a promote waits for its approval |
| `check_failing`, `check_fixed` | a blocking health check has failed for five minutes, and again a day later; and its all-clear. One switch for both |

`merge_waiting` and `review_stalled` are read from Needs you every minute,
once per item and the time it started waiting: the same pull request waiting
again later is sent again, and nothing that waited before the bridge's first
look after an upgrade is sent, whether or not that look could read it. The
look runs when the bridge starts. A kind that is off is not sent, and is still
recorded as `notify.<event>` with `off: true`.

**Who it goes to.** A [Needs-you item routed](#needs-you-routing) to some
people is pushed to their devices. Everything else (an item that fell back,
`cap_warning`, `promote_waiting`, `check_failing` and `check_fixed`) goes to
every admin's devices; on a local install, the operator's. Someone with no
device gets nothing from the bridge; they still have the console's badge and
desktop alert, and GitHub's own notification of a comment's mention.

**The API.** `POST /v1/me/push/test` (role `user`) sends a test to every
device of the caller and no one else's, through the same send real
notifications take, whatever the switches say, and answers
`{devices: [{id, name, ok, status, error}]}`, empty when they have none.
`GET /v1/settings/notifications` answers `{switches}`, and
`PUT /v1/settings/notifications` takes `{switches}` and audits
`settings.notifications_changed` with them. A body that still carries `kind`,
`server` or `target` is refused with what to do instead, and so is
`notifyTransport` or `personNotify` through `PATCH /v1/install`.
`POST /v1/settings/notifications/test` and each person's old
`/v1/me/notifications` routes answer 410, `{code: "retired"}`, with the same
words.

**Whether they arrive.** Every push, real or a test, is recorded as a
`notify.delivery` event with the device's id. The `notifications` health check
reads the admins' devices and sends nothing itself. It is a warning card, "No
admin has a device that receives push", with a button to Settings →
Notifications, while no admin has a device, or while the newest push to every
admin's device failed. A device just added counts until a push to it fails, so
the card clears within seconds of an admin turning notifications on.

### Notifications on your devices

Everyone signed in, on a cloud install or a local one, can have OpenADLC's
notifications arrive as push on their phone and computer, whether or not the
console is open. Nothing has to be set up first: no topic, no webhook, no URL
([ADR 0048](adr/0048-push-devices-keep-their-subscription-in-the-secret-store.md)).

**Installing the console as an app.** This is optional on a computer, and
required on an iPhone or iPad.

- **iPhone and iPad (iOS 16.4 or later):** open the console in Safari, tap
  Share → **Add to Home Screen**, and open OpenADLC from the Home Screen. Safari
  gives push only to a site opened from there. In Safari itself, the page
  says to add it first instead of offering the button.
- **Android:** in Chrome, use the menu's **Install app** or **Add to Home
  screen**. Push works in the browser too.
- **A computer:** Chrome and Edge offer **Install** in the address bar.
  Firefox and Safari take push in an ordinary tab.

**Turning notifications on.** Open **Settings → Notifications** on the device
and press **Turn on notifications on this device**. The browser asks for its
permission, and the device appears in the list as, say, "iPhone · Safari".
Do this once on each device. The list shows each device's name, when it was
added and how its last push went, with **Send a test** and **Remove**. You can
have up to ten devices.

**Testing them.** **Send a test notification**, at the top of the card, sends
a test to every one of your devices at once, through the path a real
notification takes, and says for each device "Delivered" or "Not delivered"
with the push service's status and why. A device whose push service says it
is gone (404 or 410) is removed, as any push removes it. With no devices the
button cannot be pressed, and the card says to turn notifications on on this
device first. Tapping the test opens the console's Notifications. The
**Send a test** beside each device tests that one alone.

**What arrives.**

- Items routed to you.
- For an admin, also what is for everyone: an item that fell back,
  `cap_warning`, `promote_waiting`, `check_failing` and `check_fixed`. On a
  local install, the operator is the admin.
- The install's switches (`notifyKinds`) apply to every device.

Tapping a notification opens the console on the item.
A device whose console tab is open and in front shows nothing for a push,
because the page already says it.

**What a device needs.**

- The console over https, or the console on the same computer at
  `http://127.0.0.1`. Browsers give push only to a secure page.
- A local install's console can push only to the computer it runs on: a phone
  cannot reach `http://127.0.0.1`, and the page says so. A phone needs a cloud
  install.
- On a cloud install behind IAP, the installed app signs in through IAP as
  the browser does.
- The bridge must reach the push services: `fcm.googleapis.com` (Chrome,
  Edge, Android), `updates.push.services.mozilla.com` (Firefox),
  `web.push.apple.com` (Safari, iPhone, iPad) and `*.notify.windows.com`. The
  `push-egress` health check says so when it cannot.

**When a device stops.** When a push service answers 404 or 410, the browser
has dropped the subscription: it was uninstalled, its site data was cleared,
or notifications were turned off. The device is then removed, and Settings
says so ("Removed … on …: its browser stopped taking notifications"). Turn
notifications on there again. When none of your devices took the last
notification, Settings says that too.

**What is kept.**

- Each device's subscription is a credential, kept only in the secret store
  as `push-device:<person id>:<device id>`. The `push_devices` table holds the
  device's name, its person, its push service's host and a hash of the
  endpoint.
- Removing a person removes their devices. Merging two people drops the
  merged-away person's devices; they turn notifications on again as the
  person kept.
- The install's VAPID key is `push-vapid-key` in the secret store, made the
  first time it is needed. Backup and restore carry both. If the key is ever
  lost, every device has to turn notifications on again.

**The API**, for any signed-in person, acting only on their own devices:

- `GET /v1/me/push`: the devices, the install's public key, `allFailing` and
  recent drops.
- `POST /v1/me/push/devices`: `{subscription: {endpoint, keys: {p256dh,
  auth}}, name}`.
- `DELETE /v1/me/push/devices/:id`.
- `POST /v1/me/push/devices/:id/test`.

Adds and removals are audited as `notify.device_added` and
`notify.device_removed`, with `{person, device, name, service}`. Each send is
`notify.delivery` with `transport: "push"`, `source: "device"` and the
device's id. A dropped device is `notify.device_dropped`.

**Upgrading.** The release that retired ntfy, Slack and the webhook deletes
their settings (`notifyTransport`, `personNotify`) by migration, and their
targets (`notify-target`, `notify-target:person:<person id>`) from the secret
store at the bridge's first start, and at every start after it until none is
left. A backup made before it still restores, without them. Until an admin
turns on notifications on a device, the `notifications` card says so.

## Needs-you routing

On a cloud install each Needs-you item is for someone, and reaches only them:
their Needs you list, its badge, the tab title and favicon count, the desktop
alert and the item's notification. Everyone else does not see it, count it or
get notified ([ADR 0035](adr/0035-needs-you-items-follow-person-roles.md)).
Who it is for is worked out on every load, from who is in [People](#people)
and who holds which [role](#roles) now, so moving someone into or out of a
role changes what they see on their next load, and no item is rewritten.

| Item | For |
|---|---|
| A bot's question | the role its question marker names (`"role": "Legal"`), by name, without regard to case |
| A plan change | the approvers (people with Approves on), whatever role it names |
| The cost-cap question | the admins |
| A pull request waiting on one person's approval | that person, matched by GitHub login; the admins and the approvers when no one in People has the login |
| A production promote held for a person, an approved plan change waiting on paths | the approvers |
| A pull request a person merges, a stopped review, a send-back held, a failed task or triage, unowned issues, an abandoned dependency, answered work waiting on GitHub, a held stacked change | Engineering |
| A health check failing or fixed, a failed engine or OpenADLC update, a design memory supersede, work stuck | the admins |

When that comes to nobody, the item is for everyone, and its card says why
under the headline:

- "For everyone: the question names no role"
- "For everyone: no role here is called Privacy"
- "For everyone: no one holds Legal yet"
- "For everyone: no one approves yet"

A routed card says "For Legal", "For approvers", "For admins" or "For you".

A pull request held for a person's approval goes to that person when someone
in People has their GitHub login. When no one does, only that person can
still decide it. The card goes to the admins, who can add them, and to the
approvers, and says why it reached you: "@dana is not in People, so this came
to the admins and approvers." If no one approves or is an admin either, it
says "@dana is not in People and no one approves or is an admin yet, so this
is for everyone." For an admin the card is theirs to act on: it counts in Work
and the header's badge, its first button is **Add @dana to People so this
goes to them**, which opens [People](#people), and the admins get one push
about it ("@dana is not in People, so pull request #N waits with no one to
approve it. Add them in Settings → People."). An approver who is not an admin
has it under Waiting on others, not counted and not pushed (ADR 0059).
Adding them with that GitHub login, or their linking that GitHub account,
routes the card to them on the next load, and it is pushed to them. Whoever sees the card can also **Remind** them, which
asks GitHub to request their review again
([troubleshooting](troubleshooting.md#reminding-the-person)). None of this
changes who decides: Approve and Reject stay the named person's.

- **The role a question names** is resolved when its gate opens and kept on the
  gate by id (`gates.person_role`), with the name as asked
  (`gates.person_role_asked`). Renaming a custom role keeps routing it. A gate
  kept with no id (the name matched no role, or the roles could not be read)
  is found by the name it asked for on each read, so a role of that name added
  later routes it. Bots name roles as people see them, never by a custom
  role's `pr_` id.
- **The GitHub comment** for a routed question mentions its people with a
  GitHub login on a line before the question: "For Legal: @alice @bob".
- **Who may answer is not routed.** Anyone in People answers a question, from
  the console or from GitHub, as before, and an approval still needs Approves.
  Anyone with access still opens an item by its link. An answered gate leaves
  everyone's Needs you.
- **The board's** "waiting on you" counts only the viewer's open questions,
  and those for everyone.
- **A local install** has one console identity, so nothing is routed: every
  item is that person's, its card says nothing of whom it is for, and
  notifications go to the operator's devices.
- **When People or the roles cannot be read**, nothing widens to everyone.
  The bridge uses the last read that worked; with none since it started,
  every item is for the admins, by the console role they signed in with, and
  the card says "For admins". On such a pass no routed notification is sent
  and the question's comment mentions nobody; a waiting merge or a stopped
  review is sent on the next pass that reads them.

## People

**Settings → People** (admins only) is the install's one list of people. It
replaces Settings → Users and the `humans` setting, and the account a person
links by device code is part of their entry
([ADR 0034](adr/0034-one-list-of-people.md)). A person is one row of the
`people` table:

| Field | What it is |
|---|---|
| Name | What Settings and the Roles card call them |
| Email | What they sign in to the console with, lower-cased. Empty for someone who answers only on GitHub |
| Console role | **Admin** or **User** (who may do what is in [self-hosting.md](self-hosting.md#who-may-do-what-in-the-console)). Empty means they cannot sign in to the console. On a cloud install a console role needs an email |
| GitHub | A login, and the account id it resolved to when it was named, which is what identifies them on GitHub. *named* when an admin typed it; *confirmed* once the person linked it themselves by device code. The add form checks the login on GitHub as it is typed. No route lets an admin confirm someone else's account |
| Approves | Puts their login in the install's approvers (`humans`). Needs a GitHub login |
| Roles | The [roles](#roles) they hold, edited in the Roles card |

**Answering on GitHub.** A comment on GitHub is matched to a person by the
commenter's account id, never by login alone, since GitHub frees a renamed
account's login for anyone to take.

- Anyone in People answers a bot's **question** from GitHub, Approves on or
  off, as they would in the console.
- **Approvals** take Approves: a plan change, the cost-cap question, reviews of
  reserved paths and production deploys count from GitHub only from an
  approver, or from someone with triage or more on the repository, as before.
- Adding someone, or giving them a role, never makes them an approver. Only
  Approves does. A login with Approves on that its owner has not linked still
  approves; only sign-offs such as `/approve-pages` need the person's own link.
- Whichever way the answer came, the gate records the person
  (`gates.answered_by_person`) beside the identity that wrote it.

**Approvers.** `humans`, everywhere the bridge reads it, is the logins of the
people with Approves on, oldest first. The walkthrough's "Who approves" step,
and `PATCH /v1/install {"humans": "ada,grace"}`, turn Approves on for exactly
the logins named, adding a GitHub-only person for a login nobody holds, and off
for everyone else. A login GitHub cannot resolve is refused, naming it. An
approver's login is pinned to its account id and counts only from that
account; a login that names another account later is a card on the board. A
required person's approval lands a pull request only when GitHub says their
account has write access or more to the repository.

**Environment approvers.** While nobody in People has Approves on,
`OPENADLC_HUMANS` (which `openadlc up` fills from install.json's `humans`)
names the approvers, pinned in the `humanIds` setting. Settings shows each with
Approves locked on and "from OPENADLC_HUMANS"; switching it is refused with a
409 that says where to change it. Once someone in People approves, the
environment list is no longer in effect, as a saved `humans` overrode it
before, and Settings says so.

**Linking.** A person links their own GitHub account by device code. When a
GitHub-only person with no email and no link already holds that account (for
example someone brought over from `humans`), the two become one, keeping
Approves. When the link changes the account of someone with Approves on,
Approves is turned off: an admin approved the account, not whatever is linked
later.

**Merging.** An email and a login that are the same person but could not be
matched stay two entries; **Merge into…** makes them one. Two entries that
both have an email, or that name different GitHub accounts, cannot be merged.

**A local install** has one console identity, the operator: the person made
admin first, or else the earliest admin. Their email is optional, and their
GitHub account is the one they link. The add form there takes a name and a
GitHub login, for people who answer on GitHub.

The last admin can be neither removed nor demoted. Removing a person takes them
off every role. The audit log records each change with who made it:
`person.added`, `person.changed`, `person.approves_on`, `person.approves_off`
(with why, when it was not the switch), `person.merged`, `person.removed`,
`person.github_linked` and `person.github_unlinked`. Backup and restore carry
the list; restoring an archive written before People turns its `humans` into
Approves.

The API takes admins only: `GET /v1/people`, `GET /v1/people/github/:login`
(the login check), `POST /v1/people`, `PATCH /v1/people/:id`, and
`POST /v1/people/:id/approves`, `/merge` and `/remove`.

## Roles

**Settings → Roles** (admins only) groups the install's people into roles.
On a cloud install, Needs-you items follow them: a bot's question for Legal
goes to the people who hold Legal, and the crew's own work to Engineering (see
[Needs-you routing](#needs-you-routing)).

- **Product, Legal and Engineering** are on every install, including one with
  nothing stored. You can add people to them and take people off them, but
  you can't delete or rename them.
- **Custom roles** are added by name and deleted with their Delete button.
  - A name is trimmed, may not be empty, and is at most 40 characters.
  - No two roles may share a name, compared without case: a custom "product"
    is refused.
  - An install has at most 50 custom roles.
  - Each custom role keeps the id it was given (`pr_` and 8 hex characters)
    when it is renamed.
  - Deleting a custom role takes its people off it with it.
- **Who holds a role** is chosen from everyone in [People](#people), whether
  or not they approve. Holding a role gives no approval.
  - A person can hold several roles, and a role can have no one in it, which
    Settings shows as "No one yet · Add people under People".
  - A member is stored as the person's id.
- **Someone removed from People** is taken off every role in the same change.
  If they are added again later, they are a new entry and don't get their old
  roles back.

The roles are kept in one setting, `personRoles`, as JSON:
`{"roles": [{"id": "product", "members": ["<person id>"]}, {"id": "pr_3f9c2a1b", "name": "Finance", "members": ["<person id>"]}]}`.
The fixed roles' names are in the code, not stored. Backup and restore carry
the setting with the others. A restored role that names someone this install's
People doesn't have shows without them.

The API, which takes admins only:

- `GET /v1/people-roles` answers `{roles: [{id, name, fixed, members}], people: [{id, label}]}`;
  a label is the name, else the email, else `@login`.
- `PUT /v1/people-roles` takes `{roles: [{id?, name, members}]}` and replaces
  the whole list.
  - Send every role you mean to keep. A custom role left out is deleted, and
    one with no `id` is added.
  - A refusal is a 400 that says what to change, and nothing is written.
  - Two admins who save at once: the last one wins.
- `PATCH /v1/install` refuses `personRoles`.

The audit log records each change with who made it:

- `people_roles.changed`: the roles added, removed and renamed, and the people
  added and removed. A save that changes nothing records nothing.
- `people_roles.pruned`: who was taken off which role when they were removed
  from People.

See [ADR 0032](adr/0032-person-roles-are-one-install-setting-filtered-by-humans.md),
superseded in part by [ADR 0034](adr/0034-one-list-of-people.md).

## Environment variables

✔ marks what `openadlc up` sets from install.json. Defaults are the ones used when
nothing sets a variable.

### bridge

| Variable | Default | What it controls | openadlc up |
|---|---|---|---|
| `DATABASE_URL` | `databaseUrl` from `install.json`, with the install's own password | The platform database | ✔ |
| `OPENADLC_DATABASE_CONTAINER` | empty | The container that holds the platform database, which `/healthz` and the console name, with the `docker start` that brings it back, while it does not answer. Empty names none | ✔, empty when the database is not one of the install's containers |
| `OPENADLC_HOME` | `~/.openadlc` | Where secrets are stored | |
| `OPENADLC_LOGIN_ITEM` | unset | `on` has the `login-item` health check warn while this install's login item is missing, not loaded or turned off. `off` or unset says nothing | ✔, `off` when `loginItem` is `false` or `OPENADLC_SCRIPTED_ENGINES=1` |
| `OPENADLC_CONFIG_ROOT` | `<cwd>/config` | Where the YAML above is read | ✔ |
| `OPENADLC_REPO_ROOT` | cwd | The checkout labels and templates come from | |
| `OPENADLC_BRIDGE_PORT` | 47311 | The port, on all interfaces, so a task's container reaches `/internal/tasks/*`; `/v1` is served only beside the console secret | ✔ |
| `OPENADLC_HOSTD_URL` | `http://127.0.0.1:47312` | hostd | ✔ |
| `OPENADLC_GITHUB_ORG`, `OPENADLC_GITHUB_CLIENT_ID`, `OPENADLC_PUBLIC_URL`, `OPENADLC_HUMANS` | empty | install.json's values; the console's settings win | each when install.json has one, so a value exported by hand is kept otherwise |
| `OPENADLC_WEBHOOK_SECRET` | empty | install.json's; the console's setting wins | when install.json has one |
| `OPENADLC_AUTOMATION_BOT` | the `automation` role | The account that writes labels and statuses | when install.json names one |
| `OPENADLC_DISPATCH_IN_BRIDGE` | unset | `1` runs the dispatcher in the bridge, shortly after anything changes and every five minutes. Leave it off only for the integration suites and scripted engines, which dispatch a pass at a time; anywhere else nothing starts building, and the board shows a blocking `dispatcher` card. It is not a way to pause: use **Settings → Pause work** | ✔, except with scripted engines, where the integration suites dispatch |
| `OPENADLC_LEASE_HOURS` | 12 | How long a lease lasts | |
| `OPENADLC_IDENTITY_MODE` | `local` | `local` takes the console user from a header, believed only beside the console secret (`console-api-secret` in the secret store, made at start when missing), which only the console's server and the CLI hold; `iap` verifies Google IAP's signed assertion and never reads the secret. Any other value stops the bridge at start, and so does `local` (set or unset) on Cloud Run, where `K_SERVICE` is set: there anyone who reached the bridge would be an admin | |
| `OPENADLC_IAP_AUDIENCE` | empty | Required in `iap` mode, or the bridge will not start | |
| `OPENADLC_ADMIN_EMAILS` | empty | Emails, comma-separated: the console's first admins, made on the first request while nobody in People can sign in. Read only then; Settings → People decides after | |
| `OPENADLC_CONSOLE_MEMBERS` | empty | The console's IAP members, comma-separated; every `user:` among them is a first admin when `OPENADLC_ADMIN_EMAILS` names nobody. With neither, a cloud install refuses everyone, and a local one makes its first visitor the admin | |
| `K_SERVICE` | unset | Set by Cloud Run, never by hand. When it is set, `local` identity mode stops the bridge, and `*.run.app` names are allowed | |
| `OPENADLC_CONSOLE_URL` | `http://127.0.0.1:` and the console's port | Links in notifications and gates, and the browser origin allowed. Set it when people open the console at another address | |
| `OPENADLC_CONSOLE_PORT` | 47300 | The port of the links and the allowed origin when `OPENADLC_CONSOLE_URL` is unset | ✔ |
| `OPENADLC_TESTING_URL` | empty | Deprecated: the testing environment QA checks, for a repository whose `.github/openadlc.yml` and settings name none; empty and QA refuses | |
| `OPENADLC_NOTIFY_WEBHOOK` | — | Retired: ignored, with one warning at each start. Notifications are push to the console app ([Notifications](#notifications)) | |
| `OPENADLC_STATUS_ISSUE` | unset | The issue the status job keeps up to date and reconcile reports drift on, as `<owner>/<name>#<number>`, in a repository the install manages. A bare number, another form, or a repository the install does not manage writes nothing, and the job's output line says what to set. The issue may be public, so its body publishes only the board counts, the month's spend and cap, the open gates and active leases, and each bot's name, role, engine and authorization with its work in that repository; a bot working elsewhere reads "working in another repository". It leaves out other repositories' subjects and host names. Reconcile's comments follow the same rule: that repository's drift, and only a count of the rest. The console's status view still shows everything | |
| `OPENADLC_JOB_<JOB>_MINUTES` | per job | A scheduled job's interval; 0 turns it off. Any length works, a month or more included; the clock starts again when the bridge restarts. RECONCILE 15, STATUS 15, BUDGET 30, STAGES 60, MERGE 10, QA 1440, CREDENTIALS 720, DEPS 10080, DEPLOY 30, ENGINES 5, RELEASES 5 (OpenADLC's own update; [self-hosting](self-hosting.md#updating-openadlc)), ATTACHMENTS 60, EVENTS 1440, MAPS 15, ROUTINES 1 (the look for [routines](routines.md) that fall due; 0 stops every routine) | |
| `OPENADLC_EVENT_RETENTION_DAYS` | 30 | How many days a processed GitHub delivery is kept in the `events` table; the daily `events` job removes older ones, keeping the newest. 0 keeps them for good. A value that is not a whole number of days stops the bridge at start. A delivery for a repository the install does not manage keeps only its type, delivery id and repository name | |
| `OPENADLC_SCRIPTED_ENGINES` | unset | `1` makes the install a scripted one; `/healthz` says so | when exported |
| `OPENADLC_ALLOWED_HOSTS` | empty | Names, comma-separated, a person reaches the bridge under besides loopback, an address, and the hosts of `OPENADLC_CONSOLE_URL`, `OPENADLC_PUBLIC_URL` and `OPENADLC_BRIDGE_URL`, and on Cloud Run a `*.run.app` name; as names or URLs. `*` takes any. See [security.md](security.md#a-page-on-another-origin) | from `allowedHosts`, or when exported |

### hostd

| Variable | Default | What it controls | openadlc up |
|---|---|---|---|
| `OPENADLC_HOSTD_DRIVER` | `local` | `docker` or `local`, in any case; hostd refuses to start on anything else rather than fall back to `local`, which isolates nothing | ✔ |
| `OPENADLC_HOSTD_PORT` | 47312 | The API and the terminal WebSocket | ✔ |
| `OPENADLC_CONFIG_ROOT` | `<cwd>/config` | Where `models.yaml` is read, once at start, for the prices every session is handed | ✔ |
| `OPENADLC_BRIDGE_URL` | `http://127.0.0.1:47311` | The bridge, for tokens; sessions get it too | ✔ |
| `OPENADLC_WORK_ROOT` | `$OPENADLC_HOME/work` | One mirror per repository (`mirrors/`), and each task's clone and context. A clone copies the mirror's objects rather than linking them, so no task can change the mirror, and each running task's clone takes the repository's size on disk | |
| `OPENADLC_LOGIN_ROOT` | `$OPENADLC_HOME/logins` | Subscription sign-ins for Codex and Grok | |
| `OPENADLC_SKILLS_ROOT`, `OPENADLC_ROLES_ROOT` | `<cwd>/crew/skills`, `<cwd>/crew/roles` | Mounted read-only at `/skills` and `/roles` in a container | ✔ |
| `OPENADLC_RUNNER_BUNDLE`, `OPENADLC_GH_SHIM_DIR` | hostd's own `dist/skill-runner.bundle.mjs` and `bin/` | The skill runner and OpenADLC's `gh`, mounted into each bot; set where hostd's files are not paths the Docker daemon sees (the compose stack) | |
| `OPENADLC_HOSTD_TASK_BRIDGE_URL`, `OPENADLC_HOSTD_TASK_HOSTD_URL` | `OPENADLC_BRIDGE_URL` and hostd's port, loopback rewritten to `host.docker.internal` | The bridge and hostd as a bot's container reaches them; set where those names do not resolve from a bot (the compose stack) | |
| `OPENADLC_BOT_PREFIX`, `OPENADLC_INSTALL_ID` | none, `default` | What this install's task containers (`<prefix>task-<id8>`), task network (`<prefix>tasks`) and database server (`<prefix>taskdb`) are named after, and the install label hostd checks before it reuses or removes one; another install on the same Docker daemon needs its own (the compose stack sets both). The default install's are `task-<id8>`, `openadlc-tasks` and `openadlc-taskdb`. The engine update's throwaway containers are named from the prefix too, as `<prefix>engines-versions-in-use`, `-versions-candidate`, `-call-<n>` and `-models` (`openadlc-engines-…` for the default install), so one install's update never takes or removes another's. Set both or neither: hostd refuses one without the other | |
| `OPENADLC_BOT_IMAGE` | `openadlc-bot:latest` | The bots' image | |
| `OPENADLC_SIDECAR_IMAGE` | `pgvector/pgvector:pg16` | The task database server's image, when `OPENADLC_TASKDB_IMAGE` is unset | |
| `OPENADLC_BOT_IMAGE_SCRIPT` | `infra/local/build-bot-image.sh` | What an engine update runs | |
| `OPENADLC_TMUX_BIN` | `tmux` | The tmux the local driver and take-over use | |
| `OPENADLC_HOST_NAME`, `OPENADLC_HOST_ZONE`, `OPENADLC_HOST_CAPACITY` | hostname, none, 8 | This host's row; recorded only | |
| `OPENADLC_HOST_CAPACITY_TASKS` | 4 | How many tasks this host runs at once, whoever's; each is a computer with its seat's CPUs and memory. A start past it is answered 503 and tried again by the bridge. Written to `hosts.capacity_tasks` | |
| `OPENADLC_PAUSED_KEEP_MINUTES` | 15 | How long a task paused on a person keeps its computer, so it can be taken over and a quick answer resumes it cheaply. Then its branch is kept in the mirror and its computer given back; anything not committed in it is lost, and the answer resumes it in a new one | |
| `OPENADLC_LOCAL_CI_TIMEOUT_MINUTES` | 60 | How long `make ci` may run for `openadlc-ci`. A run past it is killed in the task's computer and fails with "make ci did not finish within N minutes", and the next `openadlc-ci` starts a fresh run | |
| `OPENADLC_SETUP_TIMEOUT_MINUTES` | 30 | How long a task's `make setup` may run. One past it is killed, warned about, and the task starts without it, as after any failed setup | |
| `OPENADLC_WARM_POOL`, `OPENADLC_WARM_POOL_MAX` | off, 3 | `1` keeps computers made ahead of their task, so a start claims one (resized to the seat, renamed the task's) rather than waiting for a container: one for work on no repository and one per repository worked in during the last two hours, never more than the maximum or than the host has room for beside its tasks. None holds a login; a task that needs one starts cold. Drained on a replaced image, after a day, and at hostd's start. Docker driver only | |
| `OPENADLC_TASKDB_PORT` | 47433 | The host port hostd publishes the task database server on, and the one in each task's `DATABASE_URL`. `openadlc up` sets it from `ports.taskdb`; a change makes hostd replace its own container on the new port, never another install's | |
| `OPENADLC_TASKDB_BIND` | worked out | Where the task database server is published on the host: loopback on Docker Desktop and OrbStack, the default bridge's gateway (172.17.0.1) on Linux. Never an address the network reaches: a wildcard (`0.0.0.0`, `::`) is refused when hostd starts | |
| `OPENADLC_TASKDB_IMAGE` | `OPENADLC_SIDECAR_IMAGE`, then `pgvector/pgvector:pg16` | The task database server's image | |
| `OPENADLC_PER_TASK_CAP_USD` | 15 | The cap a task gets when the bridge's request to start it names none. The bridge always names one — the lower of Settings' global and repository per-task limits — so this is a fallback for a caller that is not the bridge | |
| `OPENADLC_SECRET_STORE`, `OPENADLC_GCP_PROJECT` | file, the metadata server's project | `gcp` keeps secrets in Secret Manager rather than files under `$OPENADLC_HOME/secrets`; the project is asked of the metadata server unless set. The same two are read by the bridge and the CLI | |
| `OPENADLC_REGISTRY_HOST` | unset | A private package registry's bare host name, which a task may fetch a credential for; empty is unset. On an `infra/gcp` install set `registry_host` instead, which writes this and adds the host to the egress allowlist; under compose it is passed through from the shell ([self-hosting](self-hosting.md#installing-from-a-private-package-registry)) | |
| `OPENADLC_BOT_EGRESS_PROXY` | unset | The forward proxy every bot's container, sign-in check and bot image build leaves through, as a container reaches it; sessions get it as `HTTPS_PROXY` and the like, with hostd bypassed. `infra/gcp` sets it to the host's egress proxy | |
| `OPENADLC_EGRESS_HOSTS_FILE`, `OPENADLC_EGRESS_PROXY_CONTAINER` | unset | The file the egress proxy reads Settings → Egress's names from, and the proxy's container, which hostd has read it again (`squid -k reconfigure`) after each save and at its own start. Without both, Settings cannot widen egress. `infra/gcp` sets them to `/var/lib/openadlc/egress/extra-domains` and `openadlc-egress` | |
| `OPENADLC_CONSOLE_URL`, `OPENADLC_CONSOLE_PORT` | `http://127.0.0.1:` and 47300 | The console's address, whose origin may open a take-over on the terminal WebSocket. Set it for hostd when people open the console under another name: a cloud domain, a LAN address, a tunnel | |
| `OPENADLC_ENGINE_TELEMETRY` | off | `on` restores the engine vendors' default telemetry, error reporting and non-essential traffic in every session, sign-in and account or model check; anything else, or unset, turns them off | |
| `OPENADLC_REMOTE_<OWNER_REPO>`, `OPENADLC_SCRIPTED_REPO_PATH` | unset | A remote to clone instead of GitHub's, per repository or for all | |

A task's session starts under `env -i` with only what hostd gives it: the
task's identity, a short-lived GitHub token, its engine's credential, git's
signing configuration, the install's prices, and `OPENADLC_CONTAINED=1` in a container. It never sees the
platform's `DATABASE_URL`. `apps/hostd/src/session-env.ts` is the list. Unless
`OPENADLC_ENGINE_TELEMETRY` is `on`, it also gets the vendors' opt-outs:
`DISABLE_TELEMETRY=1`, `DISABLE_ERROR_REPORTING=1`, `DO_NOT_TRACK=1`,
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `GROK_TELEMETRY_ENABLED=0`,
`GROK_TELEMETRY_MIXPANEL_ENABLED=0`, `GROK_TELEMETRY_TRACE_UPLOAD=0`,
`GROK_FEEDBACK_ENABLED=0` and `NEXT_TELEMETRY_DISABLED=1`
(`TELEMETRY_OPT_OUTS` in `apps/hostd/src/drivers/base-env.ts`), and Codex is
run with `-c analytics.enabled=false -c feedback.enabled=false`.

### console

| Variable | Default | What it controls | openadlc up |
|---|---|---|---|
| `OPENADLC_BRIDGE_URL` | `http://127.0.0.1:47311` | The bridge, read when the console starts | ✔ |
| `OPENADLC_CONSOLE_PORT` | 47300 | `next start`'s port | ✔ |
| `OPENADLC_CONSOLE_HOST` | `127.0.0.1` | The address `next start` listens on. `0.0.0.0` opens the console to other machines, which still sign in with a link. In the compose stack, the host address the console is published on | |
| `OPENADLC_CONSOLE_SECRET` | unset | The console secret, which the console sends the bridge and signs its sign-in links and sessions with. `openadlc up` gives it to the console and nothing else; unset on a local install, the console answers every path with 503 | ✔ |
| `NEXT_PUBLIC_OPENADLC_TERMINAL_URL` | empty | Where take-over connects (`wss://<console domain>` in the cloud, `/terminal` added); empty is port 47312 on the console's host. Read when the console starts: the console hands it to the browser with each terminal token, and its `Host` check takes its host. A value the console was built with is used only when it starts with none | |
| `OPENADLC_IDENTITY` | `console` | Who the console says it is when there is no IAP user | |
| `OPENADLC_IDENTITY_MODE_EXPECTED` | unset | `iap` says the console is behind IAP: only then does it read IAP's `x-goog-authenticated-user-email` as the person, and it logs, once, which `x-` headers arrived on a request that carried no IAP assertion: the way to see what a proxy in front of it sends instead | |
| `OPENADLC_ALLOWED_HOSTS` | empty | Names, comma-separated, the console is opened under besides loopback, an address, and the hosts of `OPENADLC_CONSOLE_URL`, `OPENADLC_PUBLIC_URL` and `NEXT_PUBLIC_OPENADLC_TERMINAL_URL`: a LAN hostname, a tunnel. `*` takes any | from `allowedHosts`, or when exported |

### cli

| Variable | Default | What it controls |
|---|---|---|
| `OPENADLC_HOME` | `~/.openadlc` | Which install every command acts on |
| `DATABASE_URL` | install.json's `databaseUrl` | The database the commands that open one use. One exported that differs from install.json's stops those commands and says to unset it |
| `OPENADLC_INSTALL_ID`, `OPENADLC_BOT_PREFIX` | `default`, none | The database container `openadlc up` keeps: `openadlc-db` for the default install, else `<prefix>db` (`<install>-db` with no prefix) |
| `OPENADLC_WEBHOOK_SECRET` | unset | Kept by `openadlc init` when the install has none; `openadlc doctor` warns when it differs from the stored one |
| `OPENADLC_GITHUB_CLIENT_ID`, `OPENADLC_HUMANS` | install.json's | Used when the console's settings name none: the App's client id for sign-in, and the people `openadlc github` makes reviewers |
| `OPENADLC_CONSOLE_URL` | the console's port on `127.0.0.1` | Where the console sign-in links the CLI prints point |
| `OPENADLC_HOSTD_URL` | `http://127.0.0.1:47312` | The hostd a restore checks a subscription sign-in through |
| `OPENADLC_WORK_ROOT` | `$OPENADLC_HOME/work` | Where `openadlc doctor` looks for leftovers of the per-seat layout |
| `OPENADLC_BOT_IMAGE` | `openadlc-bot:latest` | The image `openadlc up` checks for under the docker driver, and that an install naming no driver must have to be given `docker` |
| `OPENADLC_SCRIPTED_ENGINES` | unset | `openadlc up` starts a scripted install, with a local repository to work in |
| `OPENADLC_NO_SIGN_IN_LINK` | unset | `openadlc up` prints the console's address rather than a sign-in link. OpenADLC's own update sets it, since that `up`'s output goes to `run/self-update.log` |
| `NO_COLOR` | unset | Plain output |

### compose

`infra/local/docker-compose.yml` reads these from the shell it is started in,
besides the services' own variables it passes through:

| Variable | Default | What it controls |
|---|---|---|
| `OPENADLC_COMPOSE_HOME` | `~/.openadlc-compose` | The one directory the stack keeps everything in, mounted into hostd and the bridge at the same absolute path; an absolute path, or `setup` refuses to start |
| `POSTGRES_PASSWORD` | none | The database's password; the stack refuses to start without it ([self-hosting](self-hosting.md#or-with-docker-compose)) |
| `COMPOSE_PROJECT_NAME` | `openadlc` | Docker Compose's own: what the stack's task containers, task database and bot image are named after, so a second stack beside it needs another |

### The bot image

`infra/local/build-bot-image.sh` reads `CLAUDE_CLI`, `CODEX_CLI` and
`GROK_CLI` (the engine CLIs, pinned: `@anthropic-ai/claude-code@2.1.282`,
`@openai/codex@0.155.1`, `@xai-official/grok@1.0.41`), `NODE_VERSION` and
`GH_VERSION` (unset on a fresh install; an update sets them so the candidate
keeps the Node and GitHub CLI it already runs, or moves the one this run is
for), `IMAGE` (`openadlc-bot:latest`) and `BUILD_PROXY` (unset: the forward proxy
the build's steps leave through, as a container sees it; hostd sets it from
`OPENADLC_BOT_EGRESS_PROXY`).

## $OPENADLC_HOME

| Path | What |
|---|---|
| `install.json` | This install's settings |
| `secrets/` | The secret store, one file per secret, never printed |
| `run/<service>.pid`, `run/<service>.log` | The keeper's pid, and the service's log with the keeper's. Past 20 MB the log becomes `<service>.log.1`, replacing the one before |
| `work/mirrors/` | One bare mirror per repository (`<owner>__<repo>.git`), touched only by hostd. A task's branch is kept there between its computers as `refs/openadlc/tasks/<task>/{head,pushed}`. When a task ends for good (done, failed or stopped) with commits it never pushed, they are kept as a set-aside, `refs/openadlc/unpushed/<branch>` (`unpushed/task-<task>` when it had no branch), hostd's log says where, the next task that writes that branch is told of them, and they go after 5 days like any other set-aside |
| `work/slots/` | Each task's directory (`<task>-<start>/`: its clone `wt/`, its context and its home), mounted into its computer, and beside each the record of whose it is (`<task>-<start>.json`). The record is outside the directory so the task cannot rewrite it; after a restart hostd takes a computer back only for the task whose row names it, and keeps a leftover clone's commits only under the task in that record, on the repository and branch its row has |
| `work/slots/warm-<hex>/` | A warm-pool computer's folder, made ahead of its task (`OPENADLC_WARM_POOL`) |
| `work/cache/<repo>/` | The local driver's per-repository cache, mounted where a container has `/cache`. The docker driver keeps it in a `openadlc-cache-*` volume instead |
| `work/<bot>/` | Only leftovers from the per-seat layout, from before each task had its own computer: the bot's old clones, which hostd sweeps, its home, and `repos/`, its own mirrors from before there was one per repository. hostd carries paused tasks' branches out of them once; `openadlc doctor` says when they can be deleted |
| `logins/` | Subscription sign-ins for engines that keep them on disk |
| `cloud.tfvars.json` | `openadlc cloud configure`'s answers |
| `restore-undo/` | What a restore replaced, for Undo; the bridge removes it once it is a day old |
| `self-update/<tag>/` | A release being taken: its `download/`, the worktree it is unpacked and installed in (`tree/`), and the built output the restart moved aside (`previous/`). Removed once the run is recorded ([self-hosting](self-hosting.md#updating-openadlc)) |
| `run/self-update.log`, `run/self-update-result.json` | The restart onto a release: what it did, and how it ended, for the bridge that comes up |
| `scripted/testbed` | A scripted install's repository |
