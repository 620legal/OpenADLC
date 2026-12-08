# Developing OpenADLC

How to build OpenADLC, check a change, and watch it work end to end without
touching an install that is doing real work. It is written for engineers and
for the bots that work on this repository; [AGENTS.md](../AGENTS.md) is the
short form of it.

## What you need

| Tool | Version | For |
|---|---|---|
| Node | 22 or later | everything |
| pnpm | 10.33.3 (`packageManager` in `package.json`) | the workspace |
| git | 2.41 or later | worktrees; `apps/hostd/src/git-shim.test.ts` runs `git --attr-source`, which older versions refuse |
| tmux | any recent | the local driver's sessions |
| make | any | `make ci` |
| jq | any | `apps/hostd/src/openadlc-install.test.ts` runs `infra/local/openadlc-install`, which reads hostd's answer with it; macOS 15 and later ship it |
| Docker | any recent | a scratch install's database, and the docker driver |
| jq | any recent | the `openadlc-install` wrapper and its tests |
| curl | any | `tests/scratch.sh`, which switches engine updates off, and OpenADLC's own update to Manual, on a scratch install with it |
| terraform | 1.6 or later, optional | the `infra/gcp` module's check |
| python3, make, g++ (`build-essential`) | Linux only | `pnpm install` compiles node-pty, which has prebuilt binaries only for macOS and Windows |

## Build and check

```bash
pnpm install          # also restores node-pty's execute bit (apps/hostd/scripts/node-pty-exec-bit.mjs); on Linux, compiles it
pnpm build            # packages and the dispatcher first, then the other apps at once: apps import @openadlc/* from their dist/
make ci               # typecheck and unit tests, what must be green before a pull request
```

`make ci` runs every package's typecheck (`tsc --noEmit`, the root `tests/`
included) and unit tests in one pnpm run, all at once, and stops at the first
failure. They used to run one after the other, the typecheck and then the
tests, each package after the ones it depends on, so every app's tests waited
for the slowest of `packages/engines`'. It runs a script for each CPU the
computer gives it, each vitest with two workers, and one script of one worker
on a single CPU (`CI_JOBS` and `CI_WORKERS` in the Makefile; `make ci
CI_JOBS=2` sets one for a run). It takes about 70 s on a 10-core Mac shared
with other builds, 135 to 145 s in a task's computer (two CPUs and 6 GB) and
334 s on one CPU, from 210 s, 338 s and 469 s before. No unit test calls a model:
the engines' tests run the real `claude` and `codex` only when they are on
PATH, each with a home of its own, a dummy key, and an API that is the test's
own server and refuses every call (`refusingApi` in
`packages/engines/src/engines.test.ts`).

Two things trip everybody once:

- **Apps read the packages' builds.** `apps/*` import `@openadlc/shared`,
  `@openadlc/db` and the rest from each package's `dist/`, in tests too. After
  changing `packages/*`, run `pnpm build` before testing an app, or the app's
  tests run against the old package.
- **vitest does not typecheck.** A test file can pass under vitest and fail
  `tsc`, which CI runs. Run `pnpm build` after the last edit, test files
  included. The root `tests/` are not a package `pnpm build` compiles: `pnpm
  typecheck` (`make ci`) checks them, or `pnpm --filter @openadlc/tests
  typecheck` alone.

One package, or one test:

```bash
pnpm --filter @openadlc/bridge test                                        # a package's unit tests
pnpm --filter @openadlc/bridge exec vitest run src/webhooks.test.ts        # one file
pnpm --filter @openadlc/bridge exec vitest run src/webhooks.test.ts -t 'a gate answered'   # one test
```

A test that seals or opens a backup does it at `TEST_KEY_COST`
(`packages/backup/src/archive.ts`): with `seal` and `open` from
`packages/backup/src/test-fixtures.ts` in that package, or with `{ keyCost:
TEST_KEY_COST }` from `@openadlc/backup` outside it. At a backup's own cost a
key takes about 0.3 s to derive on a laptop and seconds under load, and the
tests that paid it, once or more each, timed out at vitest's 5 s while other
builds ran. Only a test may: every archive records the cost its key was
derived at, `encryptBackup` and `decryptBackup` refuse one below a backup's
unless they are handed that very object, and `tests/backup-key-cost.test.ts`
fails when a file that is not a test names it. One test in
`packages/backup/src/archive.test.ts` still seals and opens at the real cost,
with a minute to do it.

Unit tests live beside the code they test, as `*.test.ts`. The suites in
`tests/` are different: `tests/*.test.ts` run with `pnpm test` and check the
repository itself (skills, templates, the claims in the docs), and
`tests/*.mjs` drive a running install. [tests/README.md](../tests/README.md)
lists them.

The console's tests run in node and render to static markup, where no effect
runs. A test that needs effects — what a component reads when it mounts, and
whether it stops — starts with `// @vitest-environment happy-dom` and mounts
the component with `react-dom/client`
(`apps/console/src/components/fetch-loops.test.tsx`). A component that reads
on mount and takes a callback from its parent reads that callback through a
ref: a parent passing a new function on every render must not make it read
again.

## A scratch install

`openadlc up` starts the install `OPENADLC_HOME` points at, `~/.openadlc` by default.
On a machine that runs OpenADLC that is the real one, with its crew, its
database and its board. To see a change work end to end, start a scratch
install of your checkout beside it.

Do this in a checkout other than the one your real install runs from (a second
clone, or `git worktree add`). A real install runs its services from its
checkout's build and reads `config/` and `crew/` from it, so `pnpm build` or an
edited skill there changes what the running install serves and runs.

```bash
pnpm build
tests/scratch.sh up        # console on :57300, bridge :57311, hostd :57312
tests/scratch.sh down      # stop it and remove its database
```

It shares nothing with another install:

| | A real install | The scratch install |
|---|---|---|
| State | `~/.openadlc` | `.scratch/home` in the checkout (gitignored) |
| Database | the `openadlc-db` container on :47432 | a `openadlc-scratch-db` container on :57432 |
| Ports | 47300, 47311, 47312 | 57300, 57311, 57312 |
| Bots | containers, or tmux sessions on the default server | tmux sessions on a server of its own (`tmux -L openadlc-scratch`) |
| Engines | real models | scripted: no model is called |
| GitHub | the crew's accounts | none of the crew's accounts, and nothing is written to GitHub; the walkthrough still asks GitHub's public API, unauthenticated, whether the logins it suggests for the bots exist, and the account type of an owner typed in |
| Engine updates | weekly, rebuilding `openadlc-bot:latest` | off, because that image is every install's |
| OpenADLC's own update | weekly, onto the newest release | Manual, because it would fast-forward the checkout it runs from, which is yours; on a branch other than `main` it does nothing anyway |
| Dispatching | the bridge, after every change and every five minutes | none in the bridge: the suites run their own passes |

The ports, the directory and the container's name can be changed with
`OPENADLC_SCRATCH_CONSOLE_PORT`, `OPENADLC_SCRATCH_BRIDGE_PORT`,
`OPENADLC_SCRATCH_HOSTD_PORT`, `OPENADLC_SCRATCH_POSTGRES_PORT`, `OPENADLC_SCRATCH_DIR`,
`OPENADLC_SCRATCH_DB_CONTAINER` and `OPENADLC_SCRATCH_TMUX_SOCKET` (the tmux server
its bots' sessions run on, `openadlc-scratch` by default).
`OPENADLC_SCRATCH_DRIVER=docker` runs it on the docker driver instead, a
container per task as a real install has them, under names and an install
label of its own (`scratch-task-…`, `scratch-tasks`, `scratch-taskdb`, a
task's own Postgres servers `scratch-task-…-pg<port>`) that `down` removes
with their volumes; `tests/docker-computers.mjs` and `tests/task-postgres.mjs`
are the suites for it. `up` refuses a port that is taken rather than sharing it.

The scratch console at http://127.0.0.1:57300 opens on onboarding, as a new
install does, once you have signed in with the link `up` prints (or
`eval "$(tests/scratch.sh env)" && pnpm openadlc console-link`). The console reads the bridge's address when it starts, so a
console built in this checkout talks to the bridge it was started with.

### Working on the console

`next dev` reloads as you edit. Next.js reports anonymous usage to its makers
from `next build`, `next dev` and `next start` by default; set
`NEXT_TELEMETRY_DISABLED=1`, or run `pnpm --filter @openadlc/console exec next
telemetry disable` once, to turn it off. Point it at the scratch bridge, on a
port of its own:

```bash
OPENADLC_BRIDGE_URL=http://127.0.0.1:57311 OPENADLC_CONSOLE_PORT=57301 \
  OPENADLC_CONSOLE_SECRET="$(tr -d '\n' < .scratch/home/secrets/console-api-secret.secret)" \
  pnpm --filter @openadlc/console dev
```

The secret is what the scratch bridge serves `/v1` for, and what the dev
console signs you in with. Sign in with
`eval "$(tests/scratch.sh env)" && OPENADLC_CONSOLE_URL=http://127.0.0.1:57301 pnpm openadlc console-link`.

Take-over (the Terminal tab) connects the browser straight to hostd's
terminal gateway, at the address in `NEXT_PUBLIC_OPENADLC_TERMINAL_URL` or, when
that is empty, port 47312 on the console's host. The console reads it when it
starts and hands it to the browser with each terminal token, so changing it
takes a restart, not a rebuild. `tests/scratch.sh` sets none, so take-over on
the scratch console dials :47312, a real install's hostd, which refuses it, and
never the scratch hostd. To use take-over there, export
`NEXT_PUBLIC_OPENADLC_TERMINAL_URL=ws://127.0.0.1:57312` before
`tests/scratch.sh up`; hostd admits only the origin of the console it was
started with, so the `next dev` console on :57301 cannot use it.

#### The "How this works" strips

Needs you, a repository's Releases, a host check's page, Costs and an item's
open pull request each open with a collapsible strip of three or four steps
and a link to the record behind them (`HowThisWorks`,
`apps/console/src/components/how-this-works.tsx`). The wording of all five is
in `HOW_THIS_WORKS`, in `apps/console/src/lib/how-this-works.ts`, so it is
reviewed in one place. It is kept apart from the component because a server
page cannot read a constant from a `'use client'` module: it reads as
`undefined`, and the Releases, Costs and host check pages failed on every load
that way (#420). Each step is
a fact its linked ADR or `AGENTS.md` states, and changes when that record
does. Links go to OpenADLC's file on GitHub, since the console does not serve
`docs/`, and a test fails for a link to a file the repository does not have.

A strip is open on a first visit. Whether a person collapsed it is kept in
this browser's `localStorage` under
`openadlc.howThisWorks.<strip>.<encoded identity>`, never on the bridge
(`lib/how-this-works-preferences.ts`). The identity is the one the bridge
answered `/v1/me` with, handed down by the root layout through
`ViewerProvider` (`components/viewer.tsx`) only to key that browser state
(ADR 0082). With no identity, or storage that throws, the strip draws open and
stores nothing.

## The integration suites

The suites in `tests/*.mjs` write to the install they run against: leases,
tasks, budgets, deliveries signed with its secret. They also decide what is
leased, a dispatcher pass at a time, so an install whose engines are scripted
starts its bridge without the dispatcher (`openadlc up` leaves
`OPENADLC_DISPATCH_IN_BRIDGE` off and says so): two dispatchers deciding at once
would make the suites flaky. On the scratch console, work is leased by a suite
or not at all.

The suites run only against an install whose engines are scripted, which the
bridge says in `/healthz`. Before anything is read, `tests/scratch-only.mjs`
stops a suite, with exit code 2, when the bridge does not answer or does not
say it is scripted, when any of `OPENADLC_BRIDGE_URL`, `OPENADLC_HOSTD_URL`,
`DATABASE_URL` and `OPENADLC_HOME` is not exported, and when `OPENADLC_HOME`
is `~/.openadlc`: `openadlc down` leaves a real install's database running,
and the defaults point at it.

```bash
tests/scratch.sh up
eval "$(tests/scratch.sh env)"       # OPENADLC_HOME, DATABASE_URL, the three URLs, scripted engines
node tests/all.mjs                     # every suite this machine can run, one verdict
node tests/pipeline.mjs                # or one of them
```

`tests/github-live*.mjs` run only with `--live`: they write to a real
repository with a connected automation account, and clean up after
themselves. They are the only suites meant for a real install, and they act on
its first repository ([tests/README.md](../tests/README.md)).

CI runs these suites on a fresh runner, against an install it starts itself,
and `.github/workflows/ci.yml` decides what a change needs. Every change,
docs alone included, has its commits scanned for secrets: gitleaks, at a pinned
release, reads the commits the pull request adds (or the push brings) with
`.gitleaks.toml`, which allows the tests' fake credentials by their values. A
docs-only change runs the scope check and the tests that read docs. Anything
else runs two jobs side by side: `check`, with actionlint, the build of what
the apps import (`pnpm build:imported`), the scope check and `make ci`; and
`integration`, with the whole build
(`tsc` for every app and `next build` for the console), migrations on an empty
database and the seed, and, except on a draft, the pipeline, terminal,
kill-and-restart, concurrency and onboarding suites. A run takes as long as
the longer of the two, about two and a half minutes by its parts
([U88](unverified.md)), where one job doing both took about four minutes. setup-node keeps pnpm's store between runs, keyed by the lockfile.
The Terraform module runs when `infra/gcp/` changed. A pull request from an
`agent/` branch runs once the merge line labels it `adlc:ci`, and a push to
main whose tree already passed on its pull request runs nothing more.

Of those jobs, only `check` runs `make ci`, so a builder's `openadlc-ci` pass
covers it and no other. The console's Checks page (`/checks/<repo>`) marks
every other job "differs from GitHub". The rule is in `coveredByLocalCi`
(`packages/shared/src/ci-workflow.ts`): a job is covered only when one of its
`run:` lines calls `make` (or `$(MAKE)`) with a target that the Makefile's
`ci` target reaches, through its prerequisites or a recursive `make` call.
A job that runs the suites directly, such as `integration`, is not covered,
however much it overlaps.

## Running a bot for real

Scripted engines prove the plumbing, not the work. A task that calls a model
needs a real install: a GitHub App, the crew's accounts and a model account,
which the console's onboarding walks through
([self-hosting.md](self-hosting.md)). A skill's behaviour cannot be checked
without one. `tests/skills.test.ts` checks that every "Stop and ask when"
condition in a skill has a scenario in its `tests/` folder, and that each
scenario agrees with its own script; the scripted engine plays the script, not
the skill. Whether a model reading the skill stops takes a live run
([unverified.md](unverified.md)).

## Before a pull request

- **One issue, one pull request**, with `Closes #N` in its body. The project's
  history before publication lived in a private tracker, so code and docs cite
  no issue numbers from before it; say the reason in words instead.
- **Stay inside the issue's Expected paths.** The merge line holds a crew pull
  request to the paths its lease declared, and sends one that strays back to
  its builder with the files named. In this repository CI's scope check
  (`.github/scripts/scope-check.mjs`) also compares the diff with the paths the
  closed issues declare. Both always allow `tests/`, `docs/` and `AGENTS.md`.
  A change that must leave them says so with the `scope:cross-cutting` label.
  A crew pull request that closes no issue waits for a person at the merge;
  CI's scope check does not check one. The check reads every
  closing keyword GitHub does (`Fixed #12`, `Closes: #12`), fails when it cannot
  read an issue rather than passing, ignores a number that is a pull request,
  and runs again when the body is edited. The label counts only when someone
  other than the pull request's author put it on: a person, the OpenADLC app,
  or the automation account. A bot that finds it needs a file outside its lease
  does not take the label — OpenADLC's `gh` refuses it, and the bridge takes
  off one a crew account puts on, audited as `scope.label_refused`. It asks
  for a **plan change** (below), and on approval the file is added to the
  lease and the issue's Expected paths, so both pass without the label. The lead
  reviewer may accept a genuine widening in its approval
  (`"scope":"cross-cutting"` in its `review_posted` marker), and the bridge
  puts the label on as the app once the review's signature checks. On an
  issue whose author is not the repository's owner, a member or a
  collaborator, the check reads the issue as it was when somebody else first
  labelled it, if its author edited it after (`acceptedIssueBody`): a later
  revision counts only when somebody other than the author made it. When that
  text cannot be read it fails and says so, and a person with access edits the
  issue to say what it declares. An author with access that GitHub's
  association does not show, such as a private organisation member, is read
  the same way for edits made after somebody else labelled their issue.
- **A test that would fail without the change.** A green suite on its own
  proves nothing about the change.
- **`make ci` green after the last edit**, and `pnpm build` too. A builder runs
  it through `openadlc-ci`, which has hostd run it on the exact commit and
  records the pass; its `git` and `gh` will not push or open a pull request on
  a commit without one. One call waits up to eight minutes, which a shell
  tool can hold, and exits 0 when it passed, 1 when it failed, 2 when it was
  refused or could not be asked for, and 3 when it is still running or the
  bridge, or hostd behind it, did not answer about it in time (a start that
  went unanswered may have begun); the next call joins the same run,
  or answers from it if it ended in between, so a builder runs it again
  until it answers 0, 1 or 2. A call that waited for the whole run outlived
  the tool, went to the background, and the builder ended its session to
  wait for it, which took its computer down with the run in it. hostd runs it
  in the worktree when it can prove the worktree is that commit's tree, and
  in a clean checkout of the commit when it cannot (hidden index entries,
  hooks, replace refs and the like); a session changing files while it runs
  is not covered. It runs with the session's own PATH, OpenADLC's `git` and
  `pnpm` first, so the task's pnpm store is the one `make setup` and the
  session use. Each of those takes only the real tool after it on PATH: a
  test that puts a stand-in `git` first and has it run the git it found
  there, as `apps/hostd/src/worktree.test.ts` does, gets OpenADLC's, which
  passes the command on rather than back. When `make ci` ends, passed,
  failed or timed out, hostd ends every process it started: it runs in a
  session of its own, and what is left in that session, or carries the run's
  mark in its environment, is killed (`REAP_SCRIPT`,
  `apps/hostd/src/drivers/docker.ts`; its process group under the local
  driver). Nothing a failed run left can hold the next run or the builder's
  engine.
- **The docs in the same pull request** when behaviour changes.
- **Paths that need a person.** The `## Human review` section of
  [AGENTS.md](../AGENTS.md), read from the base branch, names who must approve
  a change to the files that define how the crew is held in check: `config/`,
  `infra/`, the workflows and the scripts they run (the scope check among
  them), `.github/CODEOWNERS` itself, `docs/platform-plan.md`, the merge
  decision and gates, the access, authorship, human-review and check rules, and
  each skill's `tools.yaml`. That section is the list; `.github/CODEOWNERS`
  mirrors it, and owns itself, so a crew pull request cannot change who GitHub
  asks to review a path. Skill prose, roles, templates and the rest of the code are the
  crew's to review. A change to that section itself needs every person the
  base branch's section names; an edit elsewhere in AGENTS.md needs nobody.

## Cutting a release

A release is a version tag, pushed by one of `RELEASERS` (named at the top of
`.github/workflows/release-build.yml`, a person-reviewed file: adding a
releaser is a reviewed change to that line), on a commit of `main` whose `ci`
has passed
([self-hosting](self-hosting.md#releases) says what one holds):

```bash
git fetch origin main
git tag v0.2.0 origin/main        # or an earlier first-parent commit of main, after the last release
git push origin v0.2.0
```

or, with no clone, from GitHub's page on a phone as well,
[the cut release button](#the-cut-release-button), which pushes the same tag
as you.

`release.yml` calls `release-build.yml` as `main` has it, which does the rest
or refuses and says why: a tag pushed by anyone else, a commit that is not
one of `main`'s first parents, a commit whose own `ci` run on `main` failed,
has not finished in half an hour, or did not run the tests (a commit that
changed only docs does not build in `ci`: tag the commit before it), a
version that is not above every release, or one that already has a release.
A refused tag publishes nothing; delete it
(`git push origin :refs/tags/v0.2.0`, which the tag ruleset below lets only
you do) and tag again, or re-run the workflow once `ci` has passed. Versions
only go up, three numbers with no suffix: there are no prereleases.
**A tag is a deploy to every install**: each one that updates itself takes a
release at its next scheduled run, within a week by default: an install that
runs from a checkout the newest, a cloud install the next after the one it
runs, one release at a time
([self-hosting](self-hosting.md#updating-openadlc)).

A release also publishes two container images, `service` and `console`, as
packages of the repository on ghcr.io under the version tag
([self-hosting](self-hosting.md#what-a-release-holds) names them), and that
is what [a cloud install](self-hosting.md#installing-on-a-cloud) deploys.
There is no bot image: it holds Claude Code, which a release may not
redistribute, so every install builds its own. `images` builds the two from
the tagged commit with a read-only token, and puts the licences of what each
installs inside it (`infra/local/third-party-notices.sh`). `push`, a job that
can write packages and nothing else, loads them, reads the tag again, refuses
a tag that already has a release, and pushes them. `publish` takes the two
digests `push` reports, attests each, checks that `service` and `console`
can be pulled without signing in, and runs on each the check a cloud install
runs, with `gh` signed in nowhere, all before it creates the release. If any image
fails to build, nothing is pushed. If one fails to push, or a check after
the push fails, there is no release, but the
images already pushed stay under the tag. That is harmless: no release names
them, an install takes only a release's images and checks each against the
release's own commit, and a re-run of the workflow pushes its images over
them under the same tag. To clear them anyway, delete those versions from
each package's list of versions on its page.

On a first release, and after a change to either workflow, look at the run:
`publish` ran `gh attestation verify` on the release's own bundle and on each
image before creating the release, and the release should be immutable, with
exactly four files: the archive, its `.sigstore.json` bundle, `SHA256SUMS`
and `images.json`, whose two digests are the ones the packages page shows at
the tag. The
first release with images stops after pushing them, at *service and console
can be pulled without signing in*: a package a workflow creates starts out
private. Change those two to public, as below, and re-run the workflow. A
change to `release-build.yml` or `.github/scripts/release-check.mjs` takes
effect for the next tag once it is on `main`; a change to `release.yml` only
for tags on commits that have it. A tag on a commit whose `release.yml` does
not grant `packages: write` fails before any job starts and publishes
nothing, so tag a commit after the one that added it.
`tests/release-check.test.ts` runs each of the checks' refusals, and
`tests/release-workflow.test.ts` checks the triggers and permissions, that
`release.yml` only calls `release-build.yml@main`, runs the steps of `build`,
`images`, `push` and `publish` that refuse, build, push and check, checks
that the jobs that push and sign run nothing they should not, that the
attestation checks are the same wherever they are written, that the
workflows and the docs name the files and the images and run the checks
exactly as self-update does (`packages/shared/src/self-update.ts`), and that
`ci.yml` stays read-only; nothing short of a pushed tag runs either workflow.

### The cut release button

**Actions → cut release → Run workflow**, on `main`, with a version such as
`0.2.0`, or none for the next patch after the newest release; then approve
the run's `release` job (on the run's page, or from the notification:
**Review deployments**, **Approve and deploy**). It works from a phone's
browser. `.github/workflows/cut-release.yml`:

1. `check`, with the run's read-only token and no secret, runs
   `.github/scripts/cut-release-check.mjs`, which refuses, saying why on the
   run's page: a run on anything but `main`; a run started or re-run by
   anyone not in `RELEASERS`, read from `release-build.yml` as `main` has it;
   a `release` environment not set up as below; a version that is not three
   numbers, or already has a tag or a release; and, with
   `release-check.mjs`'s own version and `ci` checks, whatever
   `release-build.yml` would refuse: a version not above the newest release,
   a commit whose `ci` did not pass. The commit is `main`'s head, but a head
   that changed only docs (its `ci` ran the docs job and built nothing, so
   `release-build.yml` would refuse it) gives way to the commit before it,
   which builds the same release.
2. `tag` runs in the `release` environment, so GitHub holds it until you
   approve it, and only then gives it the environment's secret
   `RELEASE_TAG_TOKEN`. It asks GitHub whose token that is and refuses one
   that is not the person's who ran it, makes the annotated tag `vX.Y.Z` on
   the commit `check` named, pushes it with the token, and links the
   `release` run the push started.

It pushes with your token, not the run's, because a tag pushed with a
workflow's `GITHUB_TOKEN` starts no other workflow
([GitHub](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow)),
and a release built by the button's own run would be signed for
`refs/heads/main`, which every install refuses. With your token the push is
yours: the tag ruleset below lets it create the tag as it lets you,
`release.yml` runs for it with you as the run's actor, and
`release-build.yml` checks and builds it exactly as a tag you pushed from a
clone.

Once, to set it up (the token is the releaser's; the environment takes a
repository admin):

1. **The token.** Your Settings → Developer settings → Personal access tokens
   → Fine-grained tokens → Generate new token
   ([filled in](https://github.com/settings/personal-access-tokens/new?name=OpenADLC+cut+release&description=Pushes+release+tags+from+cut-release.yml&target_name=orzelig&expires_in=90&contents=write)):
   resource owner `orzelig`; **Only select repositories**,
   `orzelig/OpenADLC`; repository permission **Contents: Read and write**,
   which brings Metadata: Read-only, and nothing else; an expiry of 90 days
   or less, chosen on the form: the link fills in everything but the
   expiry, which GitHub leaves at "No expiration" whatever the link asks
   (seen on 2026-10-23). If the organization requires approval for these tokens, it is
   pending until an owner approves it (an owner's own is approved at once).
   It can do with the repository's contents what you can, pushing a version
   tag `release-build.yml` takes among it, so it goes nowhere but the
   environment below: never a repository secret, which a workflow on any
   branch can read.
2. **The environment.** The repository's Settings → Environments → New
   environment, named `release`:
   - **Required reviewers**: you, and only people in `RELEASERS`. Leave
     **Prevent self-review** off: you approve the runs you start.
   - **Deployment branches and tags**: **Selected branches and tags**, with
     one rule: ref type **Branch**, name `main`.
   - **Environment secrets**, **Add secret**: `RELEASE_TAG_TOKEN`, the token.

   A job that names an environment that does not exist creates it with no
   protection, so `check` reads the environment back on every run and
   refuses, naming what to change, one with no required reviewer, a reviewer
   who is not one of `RELEASERS`, self-review prevented, or deployments from
   anything but the branch `main`.

**When the token expires**, or is revoked, `tag` stops at the step that
reads it, saying GitHub no longer takes it, and nothing is tagged. Make a new
one as above, put it in place of the secret's value (Settings →
Environments → `release` → `RELEASE_TAG_TOKEN`), and run the button again.
A tag pushed from a clone works all the while.

`tests/cut-release.test.ts` runs each of `check`'s refusals against a real
repository and a stand-in for GitHub's API, checks the workflow's trigger,
permissions and environment and that the secret is read in the one step that
pushes, and runs that step with stand-ins for `gh` and `git`, to see the
token reach git's environment and nothing else: no command line, no log.

### Once per repository

Three settings the workflows cannot make for themselves, done once by a
repository admin:

- **Immutable releases.** Settings → General → Releases → enable release
  immutability. A published release's files and its tag can then never
  change, so "never replaced" is GitHub's rule, not only this workflow's. The
  workflow's token cannot read the setting; it reads whether each release it
  makes came out immutable, and deletes one that did not and fails; an
  install takes only an immutable release.
- **A tag ruleset for `v*`.** Settings → Rules → Rulesets → New tag ruleset,
  targeting `refs/tags/v*`, active, with *Restrict creations*, *Restrict
  updates* and *Restrict deletions*, and nobody on the bypass list but the
  person who releases (a role or team no crew account has). Then a crew
  account cannot even push a version tag, let alone release one, which the
  workflow refuses anyway.
- **Public `service` and `console` images.** A cloud install pulls them
  through a mirror of ghcr.io that has no GitHub account, so they must be
  public, and a package a workflow creates starts out private. After the
  first release with images has pushed them, open each package from the
  repository's Packages list (`https://github.com/orzelig/OpenADLC/pkgs/container/openadlc%2Fservice`,
  and `openadlc%2Fconsole`), then Package settings, Danger Zone, Change
  visibility, Public, and re-run the release. A transfer of the repository
  does not move its packages: releases up to v0.1.43 stay at
  `ghcr.io/620legal/openadlc`, and the first release after the move to
  `orzelig` (v0.1.44) creates new, private packages under `orzelig`, which
  need this once more. An organization that limits
  package visibility (Organization settings, Packages) has to allow public
  ones. The workflow proves it by its effect: before every release `publish`
  asks ghcr.io for a pull token without signing in and fetches the pushed
  digest with it, and fails, naming the package page, while either is
  refused.

## Plan changes

A task that needs to write outside its lease's paths ends a message with a
`plan_change` marker, in the same way it asks a question
(`crew/skills/implement/SKILL.md`, "Asking to widen your paths"):

```
<!-- openadlc:{"event":"plan_change","paths":["apps/hostd/src/skill-runner.ts"],"reason":"the runner drops the field"} -->
```

- **It is a gate with two choices**, `Approve` and `Refuse`, so it shows as a
  question in Needs you and on the issue. The paths and the reason are in it.
  The task pauses like it does for any gate. Once approved and waiting on
  another issue (below), its card is a waiting one instead.
- **Who is asked.** When the issue had a design pass, whoever answered its
  spec gate; otherwise the person who filed the console request it came from;
  otherwise the person who filed the issue on GitHub, when they have access to
  the repository; otherwise anyone who may answer a gate: one of the install's
  `humans`, or somebody with triage or more on the repository, as GitHub's
  permission lookup says rather than the author-association label. The task cannot
  choose: a person it names in its request is used only when none of these is
  known. A person signed in to the console is known by an email address;
  they are asked by mentioning the GitHub login whose public email is that
  address. When GitHub
  has none, or several, the question mentions nobody rather than the bot's
  pick, and only ever a login is written as a mention. A person answers `Approve` or `Refuse` (any letter case, or the number
  1 or 2). Any other words grant nothing and go to the bot as they are; a path list a bot wrote is data, and is cleaned before it is
  shown (no space, no `..`, nothing outside the repository).
- **Approve** writes the paths into the issue's Expected paths on GitHub, which
  is where people and OpenADLC's own CI scope check read them, then widens the
  lease, which is what the merge line holds the pull request to, and the issue's
  paths in one statement (`leases.widenPaths`), and resumes the task. GitHub goes
  first because the reconciler rewrites the issue's paths from its body. The
  body is edited as the seat that wrote it: an edit signed as another seat fails
  signature verification (`seat-mismatch`). The resumed task's write scope is
  the widened lease. Answering `Approve` again finishes an approval that stopped
  part-way; every step can be repeated. A seat that is not connected to GitHub
  leaves the question open, and the console's answer is a 409 that says which
  seat and the `openadlc auth login` that connects it, not a 500.
- **Refuse** stops the task and releases its lease. `needs-human` stays on the
  issue, because taking it off would hand the issue to the dispatcher, which
  would lease it again and ask for the same paths.
- **A path another lease holds** is not granted. What holds a path is work on
  it now: another active lease, by its declared paths; an issue whose build or
  patch round is queued, running or paused, by its declared and changed paths;
  or an open pull request, by the files it changes. An issue in build that is
  only waiting its turn holds nothing, even after an earlier build failed, so
  that this rule and the dispatcher's, which waits only on work being built,
  cannot wait on each other (`Gates.blockers`;
  [ADR 0095](adr/0095-an-approved-plan-change-waits-only-on-work-that-holds-its-paths-now.md)).
  This holds whatever the repository's path policy says. The approval is kept, the issue is
  told which issues hold the paths, and the task stays paused. Needs you shows
  it as waiting on them, with no Approve or Refuse on the card's face
  (`plan_change_waiting`, `apps/bridge/src/attention.ts`; [troubleshooting.md](troubleshooting.md#an-approved-plan-change-waits-on-another-issue)),
  and the board's card says the same from that item (`heldApproval`,
  `heldApprovalsOf` in `apps/console/src/lib/card-status.ts`), not
  "Waiting for your answer";
  and the thread and the item view offer only Refuse (`offeredGate`). When
  the paths are free but adding them fails, the hold records why
  (`held.failed`) and the question is asked again with the reason.
  The paths are added when that work ends (a task ending, a pull request
  closing or merging), and a person answering `Approve` again tries at once. There is no timer for
  this: a lease that only expires is let go the next time some work ends. A
  task ending, a pull request closing or merging, and an answer that stops a
  task and releases its lease (Refuse, or handing off or abandoning at the
  cost cap) all retry the held approvals. Two paused tasks that each
  ask for a path the other holds wait on each other until a person refuses or
  edits one of them. The issue is told once, when a person's answer holds the
  approval, and again only when the issues it waits on change; a retry, or a
  person approving again, that finds the same blockers says nothing. The check for a blocking lease and the
  widening are not one step, so another issue can be leased onto the paths in
  between; the window is a GitHub round trip. While
  an approval is held, a comment that is not `Approve` or `Refuse` changes
  nothing: the gate stays open and the issue says what it waits on.
- **`docs/**`** is never asked for by a build or patch task, and triage names
  the documentation a change touches in its Expected paths.
- **Settling them in one step** (#77). A plan-change card offers two more
  ways than `Approve` and `Refuse` (`apps/bridge/src/plan-changes.ts`):
  - **Approve, and any more paths for #N** approves this request as the person
    who pressed it and turns on a standing approval for the issue
    (`standing_plan_approvals`, migration 0148). Each later request from its
    builder is approved as it is asked (`Gates.open`, through
    `standingCoverFor`): no question is posted, nobody is notified, and the
    answer's comment on the issue is the record, naming the approval and who
    set it; the task resumes once its session reports itself paused. A path
    under `## Human review` in `AGENTS.md` on the base branch is never
    approved this way, and neither is anything when those rules cannot be
    read: the question is asked as before, and says why. Rules that cannot be
    read are said as that, never as a path under Human review, with why and
    what to do (`keptForPerson`, `packages/shared/src/plan-change-review.ts`):
    the account the bridge reads GitHub with is not connected, or GitHub
    refused it; there is no AGENTS.md, or no `## Human review` section in it;
    a line of the section cannot be read, named by its number; or GitHub
    failed (`readHumanReviewRules`, `apps/bridge/src/human-review-read.ts`).
    The words point at no card. The standing approval
    ends when the issue's pull request merges or closes, the issue closes, or a
    person turns it off, from the question's card, the waiting card or the
    item.
  - **Ask the designer** starts a short task on the design seat: kind `spec`,
    skill `plan-change-review`, on the issue, with `plan-change.md` (the
    paths, the builder's reason, which paths are under Human review). It reads
    the design and ends with a `plan_change_verdict` marker, which the bridge
    reads only from its session's message (`/internal/tasks/:id/message`). An
    approval counts as the decision when every path is one the design names or
    sits beside (the same package, a test of a file it names, `docs/`) and none
    is under Human review (`designerLimits`,
    `packages/shared/src/plan-change-review.ts`); the design is the comment
    with a `plan_posted` marker whose signature names a spec task on that
    issue as its own seat, plus the issue's Expected paths, and an issue with
    none has nothing to judge against. Otherwise, and for any refusal, the
    designer's view is said on the issue and on the card, and a person
    decides. The task's end hands the issue to no stage. One that ends without
    its verdict is failed, as a review that leaves no review is, with what it
    last said (`PlanChanges.missingVerdict`), and the builder's thread, where
    the question waits, says so; **Ask the designer again** starts another. It
    is a task rather than a model call from the bridge: engines run in hostd,
    where usage is written to the ledger before their output is acted on.
  - **Refuse** on the item, for what the designer or a standing approval
    approved, takes the paths back: they come out of the lease
    (`leases.narrowPaths`, whatever its state, since the merge line reads the
    last lease), the issue's paths and its Expected paths on GitHub; the task
    is stopped, its lease released, and `needs-human` put on the issue, as a
    refusal does.

  The `gate.answer` audit row of a plan change says who decided it
  (`decidedBy`: `person`, `designer` or `standing_approval`), with the seat or
  the person who set the standing approval, and the paths. Turning a standing
  approval on or off, asking the designer and a refusal after the fact are
  audited as `plan_change.standing_on`, `plan_change.standing_off`,
  `plan_change.designer_asked` and `plan_change.refused_after`, under the
  item's key once the install is numbered (the issue before), with the issue
  in `subjects`, as an item's own controls are.

## Hands-off mode

A person can let OpenADLC answer one repository's routine gates for a while,
so a long run does not stall on questions they would approve anyway (#383,
[ADR 0093](adr/0093-a-hands-off-window-answers-routine-gates-and-never-the-excluded-ones.md)).

- **Turning it on.** Open the header's **Hands-off** button, pick a
  repository and 1 hour, 8 hours, 24 hours or until turned off, then **Sign in
  to turn on**. This button shows only to a person whose linked GitHub account
  has Approves on. The bridge checks that before and after a fresh device-code
  sign-in, as it does for a release cut (`apps/bridge/src/hands-off-routes.ts`).
  A repository has at most one window (`hands_off_windows`, migration 0175).
- **What it answers.** Only gates opened while it is on, and only through
  `Gates.open` (`apps/bridge/src/hands-off.ts`):
  - A plan change none of whose paths is under Human review is approved as it
    is asked, as the standing approval above approves one.
  - A question from intake, spec, implement or a request task, on an issue or a
    console request, is answered with the option its marker recommended. The
    `recommended` must be exactly one of its `options`
    (`parseQuestion`, `packages/shared/src/markers.ts`). The person who set the
    window must hold the role the question names, and it must not be addressed
    to someone else. The issue must not be labelled `scope:cross-cutting` or
    `openadlc:ignore`, and its Expected paths must name no Human-review path.

  Each answer posts "**Answered by hands-off mode**, set by `login` at
  `<time>`" on the issue, with the question and the answer. It writes a
  `gate.answer` audit row with channel `hands_off` and appears in the activity
  feed as `hands_off.answered`. Nothing else is asked or notified.
- **What it never answers.** These ask a person as usual, and the window stays
  on:
  - a Human-review path, unreadable Human-review rules, and the cost-cap
    question;
  - any question on a pull request;
  - a question with no valid `recommended`.

  The merge, held approvals, promotes, deploys, host checks, the release cut,
  labels and Settings never read the window.
  `apps/bridge/src/hands-off-exclusions.test.ts` fails when something
  outside the allow-list imports it.
- **How it ends.**
  - At its time: no gate is answered after `ends_at`, and the minute sweep
    records the end.
  - At a monthly cap: the global or the repository's month total, found by the
    sweep, or any monthly cap refusing the bot whose gate opened.
  - When anyone signed in presses **Turn off** on the header's badge.

  Each start and end is audited as `hands_off.on` or `hands_off.off` and shows
  in the activity feed. While a window is open, the header's amber badge shows
  the soonest window's time left.

## Expected paths decide what runs together

The dispatcher holds an issue back when its Expected paths overlap work in
flight, by the repository's path policy (`paths:` in `.github/openadlc.yml`;
`packages/shared/src/path-overlap.ts` and `blockingOverlaps` in
`apps/dispatcher/src/dispatcher.ts`). Overlap on a shared path (the Makefile,
`README*`, `package.json`, `AGENTS.md` and the like) never holds it; an
exclusive path (migrations, lockfiles, generated code) holds it until the
other change merges; any other overlap holds it while the other issue is being
built, not while it is in review. So the paths decide how many issues can be
built at once on separate builders, and an issue that names a folder waits on
every issue being built that names a file in it. So intake (`crew/skills/triage/SKILL.md`) lists
files: each file the change edits, the test beside each, and the docs page it
updates. A folder is listed only for files the change adds, and then the
narrowest one. When an issue has a design pass, the design stage
(`crew/skills/spec/SKILL.md`) replaces the list with the files its design names.

This repository also shares `docs/**`, through its own `.github/openadlc.yml`:
`docs/` is always inside a lease, and two edits to one page merge or resolve
easily, so two builds naming the same page no longer wait on each other. A
`shared` list in that file replaces the default rather than adding to it, so it
repeats every entry of `DEFAULT_SHARED_PATHS`
(`packages/shared/src/delivery-rules.ts`), and
`tests/openadlc-path-policy.test.ts` fails when one is missing: a new default
is added there too. The file also holds `testing.on: release`, because the file
wins over the repository's stored rules, and without it a merged card would
stop waiting in Ship for a release
(docs/adr/0098-this-repository-shares-docs-in-its-path-policy.md).

Every path on a line is read (`declaredPathsFrom`, `packages/shared/src/checks.ts`):
`` `a.ts`, `a.test.ts` ``, `a.ts, a.test.ts` and `a.ts and a.test.ts` are two
files each, a brace group such as `apps/bridge/src/{gates,send-back}.ts` is
expanded into its files (at most 16 from one path, as many as
`{a,b}/{c,d}/{e,f}/{g,h}` names; one that would name more is left as written,
so its line is not a path), and what is said after a path (`` `greet.mjs` — the
greet function ``) is left off. A path with a space in it is written in
backticks. A line that is still not a path ("the migration and its test") is
not declared: the bridge sends the issue back to the stage that wrote the
paths, quoting the line, and that stage rewrites the section from the code,
one file per line. Only when it cannot be sent back is it labelled
`needs-triage`, for a person.

An issue held back says what it waits for. The dispatcher's decision reads
`declared paths overlap work in flight: #68 (apps/bridge/src/gates.ts against
apps/bridge/src), being built`, naming each issue in flight, each pair of paths
that collide, the issue's own first, and what holds it (`being built`, or an
exclusive path being built or in review).

## Never, on a machine that runs OpenADLC

- `openadlc up`, `openadlc down` or `openadlc restore` without knowing which
  `OPENADLC_HOME` they act on. Every `openadlc` command reads `~/.openadlc` unless told
  otherwise.
- `docker rm` or `docker stop` of `openadlc-db`, `openadlc-taskdb`, a `task-*` or a
  `bot-<name>` container, or the `openadlc-tasks` network: those names belong to
  the real install, and a `task-*` container is a running task's computer.
- `pnpm build` in the directory a real install runs from, without restarting it
  (`openadlc down && openadlc up`): the running console serves the old build and
  fails with `ChunkLoadError`.
