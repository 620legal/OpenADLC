# Troubleshooting

Organized by what a person sees: a card on the board, a line from `openadlc doctor`,
a task that stopped, a page that will not load. Each entry says what it means and
what to do, and names the code that decides it. `openadlc` below is
`node apps/cli/bin/openadlc.mjs`, run from the checkout the install runs from.

## Start with two commands

```bash
openadlc status    # which install, what is running, the board, spend, the crew
openadlc doctor    # what would break, with the health checks run now
```

`openadlc status` opens with `Install at <path>`, the `OPENADLC_HOME` it read, and
everything after that line is about that install. It says whether each service
is running, answering on its port but started by something else, or not running,
and when each scheduled job last ran. `never run` means no run of that job is
recorded yet. Each job first runs one interval after the bridge starts
(engines and releases 5 minutes, merge 10, reconcile and status 15, budget, deploy and
stages within the hour, credentials 12 hours, qa and events a day, deps a
week), and every restart starts that wait again: a young install, or one
restarted more often than a job's interval, shows the long ones as `never
run`. A job set to 0 with `OPENADLC_JOB_<NAME>_MINUTES` never runs.

`openadlc doctor` checks the tools, hostd's authentication, the database, the GitHub
accounts, the webhook secret and the last delivery, then has the bridge run every
health check now and prints each failure with what to do and where. Its last
line counts what it printed: `✓ no problems found` only when it printed no `✗`
and no `!`, `! 2 warnings, no problems` when it printed only warnings, and
`✗ 1 problem, 2 warnings` (or `✗ 1 problem needs attention`) when anything
failed. It exits non-zero on any problem, a blocking health check among them,
and not on a warning (`apps/cli/src/commands/doctor.ts`).

| What | Where |
|---|---|
| A service's log, and how it last ended | `~/.openadlc/run/<service>.log`; `openadlc logs bridge` prints the path |
| The driver, the ports, the database, the checkout that runs | `~/.openadlc/install.json` |
| Sign-ins, keys and the internal secret | `~/.openadlc/secrets/*.secret`, mode 0600 |
| OpenAI and xAI subscription sign-ins | `~/.openadlc/logins/<account id>` |
| A task as it runs | `openadlc attach <bot name> <session>`, where the session is the one the console shows after `<bot>/` (`<skill>-<first 8 characters of the task id>`, e.g. `openadlc attach builder implement-3f2a9c1e`), or the console's Terminal tab; ctrl-b d hands it back |

## How a problem reaches you

Most of what goes wrong is found by a health check in `apps/bridge/src/health/`
before a task runs into it. A check proves something by its effect — GitHub's own
list of deliveries, the keys GitHub lists for an account — never by a setting
that says it was done. It runs when the bridge starts, on its own interval, and
soon after something it is about happens. A failing check is a card in the
board's **Needs you** row with the thing to do and a button to where it is done,
and it clears itself when the check passes. A blocking failure that lasts five
minutes is also pushed to every admin's devices (or the bridge's log without one),
and again a day later. A check that cannot get an answer neither raises a card
nor clears one.

Every item is on **`/needs-you`**, in two tabs: **Work**, what the crew needs to
go on (a question, a task that failed or stopped, a review that stalled, a
request whose triage failed), and **System**, what the install needs (the
health checks below, and engine updates). The bridge sets each item's `group`.
The board shows only the three most pressing, and the header's badge says both
counts, "3 need you · 10 system". A card shows two lines; **Show more** opens
the rest beside it. The sheet holds everything the card does, never less: a
held approval, merge or promote shows its whole decision there, with the
title unclipped and each review in full, and is decided from there as from the
card, one decision in both places (ADR 0056).

**Needs you** holds only what waits on a person, and the count beside it counts
only that (`apps/bridge/src/attention.ts`):

- **One card per cause.** Failing rows of the same check and severity — the same
  sign-in failing for three bots, the crew kept out of two repositories — fold
  into one card that lists each of them. For failed tasks and failed triage, a
  fix they share is at the top; a fix that is one bot's own, such as
  reconnecting it, stays on that bot's line. A folded health-check card offers
  **Check again** at the top and keeps each row's fix on its own line, behind
  **Show more**. A failed task folds the same way with others of its kind that failed for the
  same reason once the bot's name is taken out of it; one that stopped with no
  reason at all is never folded, since an unknown cause is not a shared one.
- **Recoveries fold away.** A check that passes again, or something OpenADLC fixed
  itself, is not a card and is not counted. They sit behind one line, *N things
  recovered in the last day*, which opens to a list grouped by bot with one
  **Clear all**. Each one leaves on its own after a day, and one cleared does not
  come back until it happens again: the check fails and recovers, or OpenADLC fixes
  the same thing once more.
- **Waiting on others is listed apart.** A held Human-review approval that is
  another GitHub account's to decide is under its own heading, **Waiting on
  others**, below your own items on the Work tab. You see it there because you
  can Remind or Discuss it, but you cannot decide it. It is not counted in
  Work's tab, the header's badge, the board's strip or a board card's "needs
  you", and it is not pushed to your devices. OpenADLC puts an item there only
  when the account you linked is known not to be the named one. If you have not
  linked an account, or GitHub could not be asked who the person is, it may be
  yours: it stays in your list and is counted, with a line saying why (ADR 0058). An
  admin's copy of one whose person is not in People is not waiting on others:
  adding them is the admin's to do, so it is counted (ADR 0059).

`<bot>` below is how OpenADLC names a bot everywhere a person reads: its role and
the GitHub account it acts as, "the second reviewer (janedoe-reviews)", or its
role alone before it has one (`botInWords`, `packages/shared/src/bot-words.ts`).

| Check | Every | Its card says | What fixes it |
|---|---|---|---|
| `hostd` | 2 min | OpenADLC’s host service is not answering | `openadlc up` on the machine OpenADLC runs on |
| `hostd-driver` | 10 min | Tasks run on this machine as your user, not in containers (a warning) | `infra/local/build-bot-image.sh`, then `openadlc init --driver docker` and `openadlc down && openadlc up` |
| `task-database` | 5 min | Tasks are starting without a database | Set `ports.taskdb` in `install.json` to a free port, then `openadlc down && openadlc up` while no task runs ([a port is already in use](#a-port-is-already-in-use)) |
| `webhook` | 5 min | GitHub is not sending events to OpenADLC, and five others | [Webhooks do not arrive](#webhooks-do-not-arrive) |
| `app-installed` | 15 min | The OpenADLC app is not installed on `<repo>` — or is private, so it cannot be; is suspended there; or is not given `<repo>` | The step on the card: install it on the account, make it public first ([more than one account](self-hosting.md#repositories-under-more-than-one-account)), unsuspend it, or add the repository on the installation's page |
| `app-selection` | 60 min | The OpenADLC app is given all of `<organization>`’s repositories (a warning) | Choose **Only select repositories** on the installation's page and pick the ones the crew works in; set the organization's base permission to No permission and keep the bots out of teams ([more than one account](self-hosting.md#repositories-under-more-than-one-account)) |
| `app-permissions` | 10 min | The OpenADLC app does not have “`<permission>`” | [GitHub answers 403](#github-answers-403-resource-not-accessible-by-integration) |
| `security-alerts` | 15 min | The OpenADLC app cannot read “Dependabot alerts” · “Code scanning alerts” · “Secret scanning alerts” (a warning) | Add the permission on the app's permissions page, under Repository permissions, as Read-only; then whoever installed the app accepts it on the installation's page, which the card names. It clears on the first read that succeeds. A repository with the feature switched off counts as readable ([self-hosting](self-hosting.md#an-app-created-before-the-security-page)) |
| `device-flow` | 60 min | Device Flow is off in the OpenADLC app | Tick Enable Device Flow on the app's settings page |
| `token-expiry` | 30 min | The OpenADLC app’s user tokens never expire (a warning) | Tick Expire user authorization tokens, then reconnect each bot |
| `app-client-secret` | 60 min | Each task’s GitHub token reaches every repository its bot can, or GitHub refuses the app’s client secret (a warning) | Generate a client secret on the app’s settings page and paste it into Settings → GitHub → App client secret |
| `bot-sign-in` | 10 min | `<bot>` cannot sign in to GitHub · signs in to GitHub as `<actual>`, not `<expected>` · has been renamed on GitHub to `<login>` (the account OpenADLC recorded, under a new login) | Reconnect its account in Settings → GitHub → Connected accounts, signed in as the account the card names; for a rename, reconnecting records the new login |
| `bot-access` | 30 min | `<bot>` is not in `<repo>` yet · `<bot>` is not signed in to `<org>`’s single sign-on · `<org>`’s IP allow list refuses `<bot>` · `<bot>` has admin (or maintain) on `<repo>` | **Let the crew in**, on the walkthrough's access step · sign in to GitHub as the bot and authorize it on the organization's SSO page, then reconnect it · add the host's address to the organization's IP allow list · lower the account to write (triage for intake or automation in an organization) on the repository's collaborators page, which the card opens; if it is a person's account, put the seat on an account of its own. A rate limit is not a card: the check waits for the next run |
| `signing-key` | 15 min | `<bot>` has no signing key on its GitHub account · `<login>` has a signing key OpenADLC did not register (a warning) | Reconnect the bot once the app has “SSH signing keys”; blocking only where a branch requires signed commits · the card offers **Revoke** (deletes it from the account as the bot, where its sign-in may) and **Dismiss** (it is somebody's on purpose; the check stops counting it, with an undo on the card), both an admin's; or remove it by hand on the account's SSH and GPG keys page |
| `commit-email` | 60 min | `<login>`’s own email address is on commit `<sha>` in `<repo>` (a warning, saying when GitHub wrote it) | Signed in as that account, open github.com/settings/emails: if Keep my email addresses private is not ticked, tick it and Block command line pushes that expose my email. Commits already written keep their address, so **Dismiss** the card whether it was ticked or not; it clears by itself once GitHub writes a newer commit for the account with its noreply address, and comes back only for a newer one that still carries the address. If one written after the box was ticked does, make the account’s primary email an address that is fine to publish |
| `model-account` | 30 min | The xAI subscription is signed out | [A model account is signed out](#a-model-account-is-signed-out-or-refused) |
| `model-limit` | 5 min (it checks the account at its reset time, or every 15 min) | The Anthropic subscription is at its spend limit | Raise the limit, then Verify the account; the held work starts again by itself. [A model account hit its usage limit](#a-model-account-hit-its-usage-limit) |
| `repo-rules` | 60 min | Nothing the crew builds can land in `<repo>` | Apply the rules on the walkthrough's last step, or `openadlc github apply` |
| `repo-config` | 30 min, and when a pull request merged into a default branch changes one of the files it reads | `<owner/repo>`’s AGENTS.md doesn’t say who approves its human-review paths yet — line N still has the template’s `@owner` · `<login>` is named as a reviewer in `<repo>`’s AGENTS.md, but there is no such GitHub account · … but `<login>` is an organization, not a person · … but cannot review: `<login>` is not a collaborator on `<repo>` (or has triage or read there) · `<login>` is one of this install’s people (OPENADLC_HUMANS), but there is no such GitHub account (a warning) | [A named reviewer does not exist or cannot review](#a-named-reviewer-does-not-exist-or-cannot-review) |
| `repo-owner` | 15 min | Nothing builds in `<repo>`: no bot owns it | Set its `owner` in config/repos.yaml to a seat (`builder`) and run `openadlc seed`; a repository not listed there gets the builder when it is added again in Settings → Repositories |
| `notifications` | 5 min, and when a device is added or removed | No admin has a device that receives push: none has turned notifications on, or the newest push to each admin's device failed (a warning) | **Open Settings → Notifications** on a device an admin uses, install the console as an app (on a phone, Share → Add to Home Screen; on a computer, the browser's Install button) and press **Turn on notifications on this device**, or **Send a test** beside a device that failed. It clears within seconds of a device that takes push. It never sends anything itself. See [configuration](configuration.md#notifications) |
| `push-egress` | 60 min | The bridge cannot reach `<host>`: push notifications through it are not delivered (a warning) | Allow the host on the network the bridge leaves through: `fcm.googleapis.com` (Chrome, Edge, Android), `updates.push.services.mozilla.com` (Firefox), `web.push.apple.com` (Safari, iPhone, iPad), or the `*.notify.windows.com` host a device uses. Any HTTP answer counts, so it clears as soon as the host answers at all. See [Push notifications do not arrive](#push-notifications-do-not-arrive) |
| `deploy-dispatch` | 5 min | `<repo>`: `<workflow>` of `<sha>` has not been dispatched (a warning for a promote, blocking for a rollback) | Fix what GitHub said, shown on the card; the deploy sweep dispatches it again, or run the workflow from the repository's Actions. See [A merge did not deploy](#a-merge-did-not-deploy-or-production-did-not-wait) |
| `testing-egress` | 15 min, and when Settings → Egress is saved | QA cannot reach `<repo>`’s testing environment: the egress proxy refuses `<host>` (a warning) | **Allow `<host>` in Settings**, which opens Settings → Egress with the host in the field, for an admin to allow; or add it to `extra_allowed_domains` and run `openadlc cloud apply`, which resets the host. Allow the host itself, not a domain above it ([self-hosting](self-hosting.md#what-the-hosts-tasks-may-reach)). Only on a cloud install, whose tasks leave through the egress proxy |
| `cloud-names` | 60 min | This cloud install still has the names from before the rename to OpenADLC (a warning) | Rename it, with no task running, by [runbooks/rename-gcp-host.md](runbooks/rename-gcp-host.md): copy each `fleet-` secret to its `openadlc-` name, apply the module, which resets the host, check it, then delete the old secrets, which clears the card. Only on an install whose secrets are in Secret Manager |
| `idle-lease` | 5 min | Never fails: lets go of a lease held 15 minutes with nothing working under it and no pull request | Nothing |
| `dispatcher` | 5 min | The dispatcher isn’t running: nothing will start building | `openadlc down && openadlc up` (on Cloud Run, `openadlc cloud apply`); see [Stopping new work while you look](#stopping-new-work-while-you-look) |
| `github-accounts` | 10 min | The GitHub sign-in for `<login>` stopped working · Only one GitHub account is connected · No GitHub account is connected | Connect or reconnect an account on the walkthrough's GitHub accounts step; it needs two that still sign in |
| `production-rules` | 60 min | A crew account can approve `<repo>`’s production deploy · `<repo>`’s production deploys wait for nobody · … wait for a person its rules do not ask for · … can come from more than `<branch>` (the last three warnings) | Remove the crew from the production environment's reviewers on the repository's Settings → Environments; for the others, choose how production ships on the walkthrough's Protect step, or `openadlc github apply` |
| `unattributed-post` | 5 min | A review on `<repo>#<n>` by `<login>` is not signed by OpenADLC | [runbooks/unsigned-post.md](runbooks/unsigned-post.md). **This was me** dismisses it until a newer post fails the signature check; each run reads the posts again and clears those that verify now |
| `unsigned-refused` | 5 min | OpenADLC could not sign the `<seat>`’s comment on `<repo>#<n>` | [runbooks/unsigned-post.md](runbooks/unsigned-post.md#when-openadlc-refused-to-sign-it). A post the bridge refused to sign, so it went out unsigned; no dismiss. Clears when a task of the same kind and subject type signs again, or a day after the post |

A task that fails gets a **Needs you** card — its own, or a line on the card of
others that failed the same way: why it stopped in a sentence, the one thing to
press besides **Try again**, and the reason as it arrived behind **Details**
(`apps/bridge/src/failure-words.ts`).

**Stop**, beside **Try again** on the card and in the bot's thread, ends the
work for good instead: the task is recorded stopped, the stop is audited
(`task.stopped`), and the card goes (`POST /v1/tasks/:id/stop`); then hostd's
cancel ends whatever is left of its session and the task's lease is released.
If hostd does not answer, the thread says so and the lease is kept, since
what the session had not pushed is kept only as it ends; hostd ends it on its
own once it sees the task has ended. The idle-lease check then lets the lease
go (the reconciler, for a task that was waiting on a question; a lease with an
open pull request stays while it is open). **Stop** works on a task waiting on a
question too: its question is closed unanswered and leaves Needs you, the
bot is not resumed (an answer already on its way when the stop lands resumes
nothing), and `needs-human` comes off its issue or pull request as an answer
would take it off. When no question it closed recorded putting the label on
(the bot labelled the issue itself before it asked, or asked nothing at all),
it comes off when GitHub's timeline says the task's own account put it on
last, after the task started. It stays when no question is left open on the
subject but a person, another crew account (the automation account's holds:
**Hold this PR**, a send-back past its limit) or an earlier task put it on;
on an issue with a `do:` label other than `do:ai`, which triage gives it on
purpose because a person owes the work; on one labelled `openadlc:ignore`;
while another question waits on the subject; on a task an answer ended that
keeps the label on purpose (a refused plan change, a hand-off or abandon at
the cost cap), so the issue is not leased again to ask the same; and when a
question the task asked, answered since, recorded putting it on, which
leaves it to that question's rule. Accounts are compared by the id GitHub
gives where both sides have one, and each GitHub call a Stop makes is given
up after five seconds. The audit row says when it came off
(`needsHumanRemoved`). The question's card offers **Stop**: on the card itself
for a question with no choices, and under **Show more** for one with choices,
whose face holds the choices. Stopping the triage of a console request abandons the request, as **Abandon**
does: nothing starts it again.

**Dismiss** takes the card off and leaves the work as it is: nothing is run
again and nothing is stopped. It is kept in `acknowledgements` as
`task:<id>` with the ending the card showed, and audited (`task.dismissed`: who,
which task, when; `POST /v1/tasks/:id/dismiss`). The card stays away until the
task ends again. On a card that stands for several tasks, **Stop all** stops
every one of them and **Dismiss all** dismisses every one of them. A task Stop
all cannot stop (someone has just tried it again, say) does not keep the rest
running: each is stopped, and the error names the ones that were not.
Dismissals older than a week are forgotten the next time a card is dismissed,
since a failure that old is no longer a card.

**A card goes by itself** when it no longer holds anything up:

- **The work landed.** A failed or stopped intake, design, build, fix or review
  task whose issue or pull request is closed on GitHub is not a card. A merged
  pull request counts as closed. For a day it is a line under "recovered"
  saying so. OpenADLC asks GitHub which subjects are closed and keeps the answer
  for a while (`ClosedSubjects`, `apps/bridge/src/attention.ts`): ten minutes
  for a closed one, two minutes for one still open, at most twenty read at once
  and a thousand kept. One GitHub cannot answer about counts as open, so its
  card stays. A reopened issue or pull request brings its card back within ten
  minutes; Answer, Try again and resume ask GitHub directly and are not delayed.
- **The deploy shipped.** A deploy or QA task's work starts at the merge, so a
  closed pull request does not clear it by itself. A deploy goes once a later
  deploy of the same repository finished. A QA task does not: a later deploy
  does not check again what QA failed on. Either goes when its pull request is
  closed and its repository has no testing deploy: `.github/openadlc.yml` or
  Settings says none, or Automatic finds no `deploy-testing` workflow. A
  repository that deploys to testing, or whose setting could not be read,
  keeps the card with Try again. `OPENADLC_TESTING_URL` decides only for a
  task with no repository.
- **A person ended it.** A Stop from the card, and a Stop in the bot's thread
  that kills its session (`stopped by a person (<who>): its session was
  killed`). The same goes for an answer that ended the task: a refused plan
  change, abandoning it at its cost cap, or an answer on work that had
  already landed. And a task whose session went away (`the session was
  killed`) within an hour of its last question being answered with a stop:
  the end was the person's. The answer has to start with the stop ("stop",
  "no, stop here", "leave it unposted", "cancel", "abandon", "don't post"), and
  one that says to go on ("don't stop", "keep going", "try again") is not one.
  A task that failed on an error of its own keeps its card whatever the answer
  said.
- **The bridge ended it.** When a pull request merges or closes, or an issue
  closes or is abandoned, the bridge stops the work left on it itself. Its reason says so and why (`stopped by the bridge: its
  pull request merged`), and the audit log has it as `task.stopped` by
  `bridge`, never as a person's Stop. Nothing starts it again: no answer
  resumes it and the deploy sweep leaves it. The bot's thread on the crew page
  reads **Stopped work on #N** and offers neither **Try again** nor **Stop**,
  as for a person's; but `GET /v1/bots` says `stoppedByTheBridge`, not
  `stoppedByAPerson`. A row recorded before the bridge said its own stops,
  `stopped by a person from the console (bridge): …`, is read as the bridge's too.
- **The cause has gone, and the work moved on.** A failure on the model account
  (a spend limit, a sign-in, a key) is fixed once another task on the same
  account has started since, unless that task failed the same way. A failure on
  a bot's GitHub sign-in is fixed once that bot has started a task since. Nothing
  runs such a task again by itself, so the card goes only when its issue or pull
  request is also closed, or a later task on it has started. Until then it says
  the cause has been fixed and the task can be tried again.

**Work that has landed is not started again.** Answering a question on a closed
issue or pull request records the answer, says on GitHub that the task is not
resumed, and ends the task as `already landed: <ref> is closed`. A resume for
any other reason does the same: the bot is not started, the task is cleaned up,
and no card results. **Try again**, and the retry after a check passes, are
refused with `already landed`; a failed task the sweep finds refused this way
is stopped as `already landed` too, so it is not asked about again. No review is started on a pull request that has
closed or merged, whatever asked for it: a delivery the bridge works through
late, a pull request merged while its round was being opened, a review posted
after the merge, the gate sweep or the lead's turn. Each start reads it just
before the task is recorded: the bridge's own record of the merge, which the
merge's delivery writes first, and GitHub otherwise. The bridge log says `<ref>
is closed; <seat>'s review of it is not started`, and the audit log has it as
`review.start_refused`, with the seat, why, and whether the bridge's record or
GitHub said so. A delivery worked through after its pull request closed opens no
round at all: no reviewers are asked, no labels or gate are set, the log
says `<owner/repo#n> has closed since this delivery was sent; no review round
is opened`, and it is audited the same way, with the delivery in place of the
seat. Closing or merging one stops the reviews queued, running or paused on it,
a review whose task was recorded a moment before the close's delivery came
included. A start's read and its task are one step the close's stop waits for,
however close behind the `opened` delivery the `closed` one comes: the stop
finds the task, or the start reads the merge. A review stopped while its
context is read is not started on a host; its thread says `pr-review was not
started: it was stopped before hostd was asked to start it`. A task paused on a question stops itself when its issue closes: when an
issue or pull request closes, merged or not, heard by webhook or found by the
reconciler after downtime, every task paused on it or on the issue's pull
request is stopped, deploy and QA included. The exception is a task of the
account that closed it. Its question closes, its computer is taken down, and
the thread says so once, as a merge only when GitHub could say it merged;
nothing is written on an issue labelled `openadlc:ignore`. A deploy or QA task
started *after* the close is not stopped, even by a delivery that arrives late
or is sent again: the merge is where its work starts. A task left paused on an
issue that closed before this existed is not swept; stop it from its question's
card. A stage move of a closed issue is refused too,
except to Merged or Done, which is how a merge records itself. The bot's
thread card shows such work as landed: a last task that failed, or was stopped
by anything but a person or the bridge, on an intake, design, build, fix or review whose
issue is at Merged or Done or that ended `already landed`, reads
**Landed #N …** with its links and cost, and offers neither **Try again** nor
**Stop** (`landed` on `GET /v1/bots`). A deploy or QA task on a merged issue
keeps **Could not finish** and both buttons: the merge is where its work
starts.

| The card says | What to do |
|---|---|
| OpenADLC’s host service did not answer, so the work could not run | `openadlc up`, then **Try again** |
| OpenADLC stopped while `<bot>` was working · The computer `<bot>` was working on restarted | **Try again**: nothing starts the work again on its own |
| GitHub refused a commit by `<bot>`: it was not signed with a key its account has | Reconnect the bot, so GitHub learns its signing key |
| GitHub no longer accepts the sign-in of `<bot>` | Reconnect the bot |
| GitHub did not answer when OpenADLC refreshed the sign-in of `<bot>`, so the work did not start. OpenADLC tries again on its own after `<time>` UTC (retry N of 6), or at its next sweep once that time has passed | Nothing: it starts by itself once GitHub answers. The card's button opens GitHub's status page |
| … and OpenADLC has stopped trying on its own | **Try again** once GitHub answers |
| `<bot>` waits for GitHub to go on with … (an answered question) | Nothing: it resumes by itself once GitHub answers, until the time the card says |
| `<bot>` waits for the network to go on with … (an answered question) | Nothing: it resumes by itself once hostd can be reached, until the time the card says. If it keeps waiting, check that hostd is up (`openadlc doctor`) and that the host can reach the network |
| Engine claude is not available on this host | Build the bot image, `infra/local/build-bot-image.sh`; under the `local` driver, install the CLI |
| This account cannot call `<model>` — it offers … | Give the bot a model its account lists, on the walkthrough's **Crew** step or in **Settings → Crew** |

**A build that ends without its pull request is not finished**. A
builder's task ends when its session does, and a session can end one step
short: pushed, but with the pull request never opened. About two minutes
after a build ends `done`, once the pull request's webhook has had time to
arrive, and again on the merge job (every ten minutes), OpenADLC asks GitHub about
its branch (`continueBuildsWithoutPullRequest`, `apps/bridge/src/scheduler.ts`;
`apps/bridge/src/build-left.ts`):

- **A pull request from the branch** (its webhook missed, or it lacks
  `Closes #n`): nothing to do.
- **Commits and no pull request:** the build goes on from its branch, once: a
  new build task on the pushed branch, told to finish, run the checks and open
  the pull request. The issue says `Going on from branch …`. It is audited as
  `task.continued` by `bridge`, and claimed in `tasks.auto_retried_at` as the
  recovery's retries are.
- **That one also ends without its pull request:** it fails with `finished
  without opening a pull request`, and the card says *The builder finished
  without opening a pull request*, with **Open pull request** (GitHub's compare
  page for the branch) and **Try again** (on from the branch again).
- **No commits on the branch:** the task fails with `finished without pushing a
  commit or opening a pull request`, and its card has **Try again**.

A build is left alone when a later build of the issue has started, the issue
is no longer in Build or is closed on GitHub, it carries `openadlc:ignore`, or
GitHub cannot be asked. A continuation also waits for what the dispatcher
checks before it starts a build: the issue carries none of `needs-human`,
`needs-triage` or a `do:` label other than `do:ai`, the repository has room
under its concurrency, and no build in flight declares the same files. Passed
over, it is not claimed, and a later sweep continues it once nothing holds it. Only builds that ended since the bridge started, and
within a lease's length (`OPENADLC_LEASE_HOURS`), are looked at, so restarting or
upgrading the bridge does not revive older ones. Nothing is looked at while nothing dispatches (the
`dispatcher` card): a continued build is work the dispatcher would hand out.
Until the sweep has looked, the bot's thread offers **Try again** on such a
build too, and a comment on the issue from someone who may answer its
questions (one of `humans`, or triage or more on the repository) starts the
same thing: its new session reads the issue again, the comment with it.

**Work waits for the check, then goes on by itself.** Three checks decide whether
a bot can work at all: `hostd`, and `bot-sign-in` and `bot-access` for that bot
and repository (`PREREQUISITE_CHECKS`, `apps/bridge/src/health/checks/crew.ts`).

- **While one fails, a task for that bot is not started.** Where something comes
  back for the work — a review, staffing a stage, the QA and deploy sweeps — nothing
  is recorded and no failed-task card is added to the health card; a request from
  the console is refused with what the card says to do (HTTP 409). Work that only
  an event starts — a patch round after changes are requested, a revert after a red
  smoke, the verification after a deploy — is recorded instead, as a failed task
  that was never started and says `<name> was not started: <why>`, so it has a card
  with **Try again** and is run again below. A review gate that waits on such a seat
  reads `waiting on the reviewer account: <name> cannot sign in to GitHub` (or
  `waiting on the host service`), and the review starts when the check passes (the
  bridge settles the gates then, and the scheduler's sweep does again if it missed). An install run with `OPENADLC_SCRIPTED_ENGINES=1` has no GitHub
  account behind its bots and is not held. `<name>` here is the bot's name: its
  GitHub login once its account is connected, its seat (`lead-reviewer`) until
  then.
- **A task that already failed for one of them is run again once the check turns
  green.** Only a failure whose reason plainly names the check counts (GitHub
  refusing the bot's sign-in or its access to the repository, the host service not
  answering, or the words of a task recorded above); a test that failed, a model account or a missing permission waits for
  **Try again**. It is run once per task: the claim is
  `tasks.auto_retried_at`, taken before the run and given back if the run is
  refused, and the new task cannot itself be retried this way, so a cause that comes
  back is a card again. Each is an `audit` entry, `task.auto_retried` by
  `health-recovery`, and a line in the bridge's log: `[bridge] recovered: …`
  when a health run saw the check pass, or `[bridge] merge: … run again, now
  that … passes` when the merge job's sweep ran it (a merge job fired by hand
  through `/internal/schedule/merge` returns its lines instead of logging
  them). A task
  already tried again by hand, older than seven days, or whose issue is no longer
  in the stage the task was for is left alone. It also waits, unclaimed, for what
  the dispatcher checks: an issue labelled `needs-human`, `needs-triage` or a `do:`
  label other than `do:ai` is not worked on, and a build waits for room under the
  repository's concurrency and for no build in flight on the same files. A later
  sweep runs it once nothing holds it. **Try again** from the console is not held
  by these.
- **It is run on the health run that sees the check pass, and on the merge job's
  sweep** (every ten minutes). A bot runs at most as many tasks as its **Tasks at
  once** setting (on the Crew page) allows, so when one outage failed several of
  its tasks, that many are run straight away and the rest by later sweeps as the
  bot has room. The sweep runs a task only when its check passes now
  and was fixed after the task ended; a refused connection is the host service's
  only when it was the bridge's call to it (`hostd refused: fetch failed`).

**A GitHub outage costs time, not work.** Every task's GitHub token comes from
the bridge, which refreshes the bot's sign-in with GitHub when the token it
holds would not outlast the task (`TokenBroker`, `packages/github/src/token-broker.ts`).
How a refresh that did not work is read (`refreshFailure`):

| GitHub's answer | Read as | What happens |
|---|---|---|
| A 5xx (a 503 page included), a 429, or `server_error` / `temporarily_unavailable` | GitHub busy | Asked again three more times over about seven seconds, then **not answering** |
| A timeout, an abort, or no connection | No answer | **Not answering** at once: GitHub may have taken that refresh and rotated the token, so the same one is not sent again within the request |
| An OAuth refusal such as `bad_refresh_token`, or a 401 | Refused | The sign-in is marked revoked, and the card says to reconnect. The stored token is read again first: when another refresh stored a newer one meanwhile, that one is sent instead |
| Anything else: a 403, a 404, a 200 with no token | Neither | Fails as it is, with the reason on the card; nothing is marked revoked and nothing is retried on its own |

When GitHub is **not answering**:

- **The sign-in is not asked again for a minute**: every ask meanwhile fails at
  once, so a sweep does not wait on GitHub once per task. A call the bridge
  makes for itself is handed the token from the last refresh that worked,
  while it has a minute left; a task is not, since a token that expires part
  way fails the task at the end, where its work is. Nothing is marked revoked.
- **A task that could not start fails with words that say so**:
  `<bot> has no GitHub token yet: GitHub did not answer the refresh of
  <sign-in>'s sign-in (…)`. The bridge's token service answers hostd `503`
  for it, where a refused sign-in is `409`.
- **The merge job's sweep starts it again by itself** (`retryAfterRecovery`
  and `githubRetry`, `apps/bridge/src/scheduler.ts` and `attention.ts`) at
  least 2, 5, 10, 20, 30 and then 60 minutes after each try ended, the sweep
  being every ten minutes. Each retry is audited as `task.auto_retried` by
  `health-recovery` with the cause `github-unanswered`, and the task it starts
  can be run again the same way, as the next retry. The card names the time
  of the next retry and which one it is, or says the next sweep once that
  time has passed; after the sixth it says OpenADLC has
  stopped trying, and the work waits for **Try again**. The retries count the
  starts of the work that failed this way in a row, so a restart of the
  bridge changes nothing, and a start that got going, or failed for any
  other reason, ends the run. Only a start that never ran counts: a task
  that ran and then failed is not started again this way. Once a seat's
  retry is not answered again, the rest of its work waits for the next sweep.
  A claim the sweep took on a retry that never started — the bridge stopped
  in between — is taken back after fifteen minutes. Neither a claim nor its
  taking back holds once a later task of the work exists, asked in the same
  statement, so the work is never started twice. A health run that sees
  a check pass does not run these; the sweep alone does, and holds them back
  for what it holds any run again for: a person's pause, `openadlc:ignore`, a
  full seat, a card moved on. A console request's triage is tried again by
  its queue instead, as any start hostd refused is.
- **An answered question whose resume failed this way stays paused**, with the
  answer recorded and nothing taken down: hostd asks for the token before it
  ends the paused session. A card, *`<bot>` waits for GitHub to go on with …*,
  says so with **Stop** and GitHub's status, and the bot's thread says so once.
  The bridge's sweep of answered tasks (when it starts, and on the merge job)
  tries the resume again each time, for two hours from the answer; then the
  task fails as any refused resume does, with **Try again** on its card. A
  resume no answered question explains (a plan change approved) fails at
  once, since that sweep would not come back for it.
- **An answered question whose resume the network failed waits the same
  way.** That is either hostd not answering the bridge (a connection refused
  or reset, or a timeout), or hostd answering that its own call out failed (a
  500 with `fetch failed`, or a connection or timeout code). The card reads
  *`<bot>` waits for the network to go on with …*, shows the reason, and
  offers **Stop**. hostd may have begun a resume it did not answer for, so
  before the next try the bridge checks the task's row and asks hostd for
  the task's session. If the resume began, nothing is started twice, and the
  sweep says "hostd had already begun its resume". If hostd cannot be asked,
  the bridge keeps waiting and starts nothing. Any other refusal — a 4xx, or
  a 500 for another reason — still fails the task at once. See
  [ADR 0076](adr/0076-a-resume-the-network-failed-waits-and-asks-hostd-before-it-is-tried-again.md).

When a check cannot get an answer — a rate limit, an outage, a question
GitHub will not answer as the account asking — it neither raises a card nor
clears one: the last real answer stands. A card left standing that way says
so first, with the reason and since when, so a problem you have already fixed
is not left looking current; **Check again** asks at once.

## Stopping new work while you look

**Settings → Pause work** stops anything new from starting, across every
repository, until someone presses **Resume work**. It asks you to confirm
first. While it lasts:

- the dispatcher's leases are refused;
- a build stacked on a dependency in review does not start (an issue already
  stacked is still held if its dependency is sent back);
- a console request is kept but its triage does not start; it waits in the
  queue until work resumes;
- an issue opened, edited or labelled on GitHub is put on the board, but
  its intake (or spec) does not start: it stays in its stage, each one is
  audited as `stage.deferred`, and resuming starts them by priority, then oldest first, one
  triage at a time, with the stage sweep coming back for any left over;
- **Try again** on a task or a triage is refused, and so is any retry the
  bridge would start on its own.

Each refusal gives the pause's words: who paused it, since when, why, and
where to resume (`apps/bridge/src/pause-work.ts`).

What it does **not** stop:

- work already running, which finishes;
- the stages that follow that work on its own pull request, such as reviews,
  patch rounds and deploys;
- the merge line, so **merges still land**. To stop a pull request, hold it:
  press **Hold this PR** on an unsigned post's card, or put `needs-human` on it.
  The bridge's merge line doesn't land a held pull request. Hold this PR also
  turns GitHub's auto-merge off and keeps `review-gate` pending. The
  `bridgeMergeOff` setting (`PATCH /v1/install`) takes a repository's merges
  away from the bridge, but it leaves them to auto-merge and the branch
  rules, so it doesn't stop them landing.
- answering questions.

The pause is kept in the `workPaused` setting, which only the pause and resume
routes and a restore write; `PATCH /v1/install` refuses it. So a bridge that
restarts is still paused. A bridge that cannot read the setting as it starts
stays paused, says so in its log, and reads it again every 15 seconds. A
backup carries the pause. Restored from the console, a pause in the archive
takes effect as soon as the restore (or its undo) ends; restored with
`openadlc restore`, when the bridge next starts. Each pause and
resume is audited (`work.paused`, `work.resumed`; one a restore made names it
as the `source`), and while it lasts the board says who paused it and why.

Settings → Pause work is the way to pause. Don't restart the bridge with
`OPENADLC_DISPATCH_IN_BRIDGE=0` to stop work: that is only for the integration
suites and scripted engines. A bridge without the dispatcher leases nothing,
but intake, reviews and deploys still start from GitHub's events, and Pause and
Resume don't change it. So that it is not missed, the board shows a blocking
card, "The dispatcher isn’t running: nothing will start building", Settings →
Pause work says the dispatcher isn't running, and a Build card ready to start says "Waiting: the
dispatcher isn’t running". To clear it, set `OPENADLC_DISPATCH_IN_BRIDGE=1` and
restart the bridge (`openadlc down`, then `openadlc up`, which sets it). In the cloud
install, Terraform sets it (`infra/gcp/main.tf`), so run `openadlc cloud apply`
again. The card clears itself at the next check after the restart.

### Pausing some repositories and not others

Pause work can also stop chosen repositories and leave the rest running.
Choose **Chosen repositories**, tick the ones to stop, and confirm. A single
repository's page (**Settings → Repositories → its name**) has its own
**Pause** and **Resume** too. In a paused repository:

- its issues are not leased: the dispatcher passes the repository over, and
  the bridge refuses a lease for it in words naming who paused it;
- no build is stacked on a dependency in review there;
- a console request for it waits in the queue while requests for other
  repositories go ahead, and its card says it waits until the repository is
  resumed;
- intake and spec are not started on its issues (`stage.deferred`);
- **Try again** on its tasks is refused, and so is the retry the bridge starts
  after a health check passes.

A request sent with no repository is triaged, since intake is what picks one.
If intake files it into a paused repository, the issue is filed but not
leased until that repository is resumed, and the request's card says so.

Each repository's **Resume** starts what that repository held: its queued
requests, its deferred intake, and a dispatcher pass. **Resume all** lets
the repositories it lists go, and no others. While the whole install is
paused, Settings still lists the repositories paused on their own, and offers
two resumes: **Resume work, keep … paused** lifts the install's pause alone,
and **Resume everything** lets them go too. With none listed, **Resume work**
lifts the install's pause alone, so a repository paused since the page last
read the pauses stays paused. Pausing a repository that is already paused
leaves its pause as it was: who paused it, when, and why.

The dispatcher in the bridge asks the bridge's pause itself, so a paused
install or repository is passed over before any lease is taken: no lease is
taken and refused, and none counts against an issue's attempts. A dispatcher
run on its own reads the stored setting, and one that cannot read it leases
in no repository until it can. The bridge does the same with a stored value
it cannot parse: it starts with all work paused, says so, and **Resume
everything** clears it. A repository's entry whose details cannot be parsed is
still taken as paused. The
board says "Work is paused in …" and marks each paused repository; a board
filtered to one repository says it only when that one is paused.

The per-repository pauses are kept in the `workPausedRepos` setting, by
repository name, which `PATCH /v1/install` refuses as it does `workPaused`.
The routes take a list: `POST /v1/work/pause { reason?, repos? }` and
`POST /v1/work/resume { repos?, keepRepos? }`, where leaving `repos` out
means every repository, `keepRepos: true` lifts only the install's pause, and
a name OpenADLC does not work in is refused with 400. Pauses and resumes run one
at a time across bridges (an advisory lock), so two people pausing different
repositories at once both keep their pause.
`GET /v1/work/pause` answers `{ paused, repos }`. Each repository's pause and
resume is audited on its own, with `repo:<name>` as the target.

### Pausing one seat

**Pause this seat** on the Crew page stops one seat taking new work while the
rest of the crew goes on — say while its model is changed or its account is
looked at. What it is doing finishes: a running task runs on, and a task
waiting on a person's answer resumes when it gets one. Nothing new starts for
it: the dispatcher leases it nothing ("… is paused by …; nothing is leased to
it until it is resumed on the Crew page"), a paused intake leaves every
request in line without counting an attempt, and a review the gate waits on
says "waiting on a paused seat". Work only an event starts — a patch round, a
revert — is recorded with the pause's words. **Resume** starts what it held:
the queue drains, the gates start their reviews, the dispatcher looks again,
and the recorded work runs again.

It is kept in the `workPausedSeats` setting, by bot name, written only by
`POST /v1/crew/:bot/pause { reason? }` and `POST /v1/crew/:bot/resume`, which
are an admin's and audited as `seat.paused` and `seat.resumed`; `PATCH
/v1/install` refuses it, as it does `workPaused`. `GET /v1/bots`
says each seat's pause as `seatPaused`.

### Holding, putting next, or cancelling one piece of work

A work item's page has its own controls, each an admin's and audited. Each
is audited under the item's key (`W-4`, or `<organization>-4`), as linking,
unlinking and merging are, with the subjects it acted on as `subjects` in the
payload: the issue and its pull request for a pause or a resume, the issue and
the one it took next from, every subject of the item for a cancel. Before the
install is numbered there is no key, and the item's subject (`api#12`) is used.
Each answers with that key as `item`, beside the `subject` it acted on.

- **Pause work** (`POST /v1/items/:subject/pause { reason? }`, `item.paused`) puts
  `openadlc:paused` on the issue and its pull request. What is running
  finishes. Nothing new starts on it: the dispatcher skips it ("held by a
  person"), the bridge refuses a new task on it in words naming who held it,
  and the merge line leaves its pull request alone. Who held it and why are
  kept in the `heldItems` setting; the board card and `GET /v1/items/:subject`
  say so as `held: {by, at, why}`. A label a person puts on by hand on GitHub
  holds only what reads it. On the issue, it stops the dispatcher and new
  tasks, and the board shows the item as held; on the pull request, it stops
  the merge line. Put `openadlc:paused` on both, or use **Pause work** here, which
  does. To stop only a merge, put `needs-human` on the pull request.
- **Resume work** (`POST /v1/items/:subject/resume`, `item.resumed`) takes the label
  off both and starts what the hold kept back: a dispatcher pass, the stage
  sweep, and the merge line.
- **Do next** (on a card, the icon titled *Do #N next*; **Next up · undo** once
  set; `POST /v1/items/:subject/next { on }`, `item.next`) puts
  `openadlc:next` on the issue. The dispatcher looks at it first in its
  repository, ahead of priority, but it still waits for work it overlaps, and
  its reason says so ("next, but declared paths overlap…"). There is one per
  repository: putting another next takes the label off the first. Cards say
  it as `next: true`.
- A pause, resume or next that GitHub refuses on the issue or its pull
  request (an outage, a rate limit, an account that lost access) fails with
  the reason and what to do, and changes nothing GitHub did not take: a
  pause the pull request refused takes the issue's label off again, and the
  board's labels and the hold record stay as they were, so what the board
  shows is what the merge line sees on GitHub. A label that is already gone
  counts as taken off.
- **Cancel work…** shows first what it will do (`GET /v1/items/:subject/cancel`:
  the issue, the pull request and its branch, unfinished tasks, open
  questions), then `POST /v1/items/:subject/cancel { reason }` (`item.cancelled`)
  takes the card off the board at once, then stops the tasks, closes their
  questions, closes the pull request unmerged with a comment, takes it out of
  the merge line, deletes its branch, closes the issue as not planned with the
  reason, and releases the lease. Both comments say who cancelled it and why,
  naming the person by the part of their sign-in before the `@`, never by
  their address; the audit entry keeps the full identity. The branch is deleted only when it is the
  crew's own for this issue (`agent/<bot>/<issue>-…`) in the issue's
  repository: a pull request from a fork, from a shared branch such as
  `develop`, or one GitHub could not be asked about keeps its branch, and the
  preview names no branch for it. Each step goes on whether the one before it
  worked; the answer lists `done` and `notDone: {step, what, why}`, so a step
  GitHub refused can be finished by hand. Work whose pull request has merged,
  or whose issue is in Merged or Done, cannot be cancelled: the bridge answers
  409 and does none of the steps, and neither the board nor the item page
  offers pause, next or cancel on it. A closed issue is never built
  again, whether it was cancelled here or closed on GitHub: the bridge refuses
  a lease on it, takes `start:now` off its row, and stops a build still
  running on it. Reopen it to have it built.

## Issues nobody labelled

An issue filed before its repository was added, or while no delivery arrived,
has no `adlc:` label. Each reconcile pass
(every 15 minutes) sends the oldest such open issue in each repository to
intake, one at a time: none starts in a repository while intake is on another
of its issues there, while the install or repository is paused, or while the
intake seat is paused. Intake treats it as an issue a person filed: it keeps
their words, asks "Here's what #N will say. OK?", then labels it. A new issue
goes the same way as soon as it is opened. Only issues by an author OpenADLC
acts for are taken; pull requests are not. The job's log says each one it
sent ("sent testbed#3 to intake: it has no stage label…").

To keep an issue out, label it `openadlc:ignore`. An issue intake cannot shape
— two intake runs in a week that each left it in intake — is not tried again:
the bridge records `intake.stalled` once, and Needs you shows **Intake could
not shape …**. Answer what intake asked on the issue, move it on the board
yourself, or label it `openadlc:ignore`.

An unlabeled issue whose author OpenADLC does not act for — a stranger, or an
old crew account with no access left — is not sent on its own. Each pass writes
them down (`unownedIssues`), Needs you shows one card per repository, **`<repo>`:
n issues OpenADLC won't take on its own**, and an admin chooses: **Send to
intake** (their say-so stands in for the author's access), **Ignore** (labels
them `openadlc:ignore`) or **Close** (closed as not planned, with a comment
saying who closed it, by name and never by address, and the reason they gave).
Until then intake's overlap check leaves them out, as it does any issue labelled
`openadlc:ignore`.

## Push notifications do not arrive

Start in **Settings → Notifications** (Settings is in everyone's header), under
**Notifications on your devices**, on the device that should get them, and
press **Send a test notification**. It tests every one of your devices at
once and says for each whether it was delivered, or the push service's status
and why not. "You have no devices yet" means notifications were never turned
on, or every device was removed: press **Turn on notifications on this
device**.

- **The page says to add OpenADLC to the Home Screen.** On an iPhone or iPad,
  Safari gives push only to a site opened from the Home Screen. Tap Share →
  **Add to Home Screen**, open OpenADLC from there, and press the button
  there. iOS 16.4 or later is needed.
- **The page says notifications need https or 127.0.0.1.** The console was
  opened at an address over plain http, such as a LAN address. Open it at
  `http://127.0.0.1` on the computer it runs on, or use a cloud install for a
  phone.
- **The page says notifications are blocked.** The browser was told no once.
  Allow notifications for the console's site in the browser's site settings,
  reload, and turn them on again.
- **"Removed … on …: its browser stopped taking notifications."** The push
  service answered 404 or 410: the app was removed from the Home Screen, the
  site's data was cleared, or notifications were turned off in the system
  settings. Turn notifications on there again.
- **"None of your devices took the last notification".** Press **Send a
  test notification**. A status 401 or 403 says the push service refused the
  install's key: the key was lost or replaced, which means turning
  notifications on again on each device. No status at all says the bridge
  could not reach the push service. The `push-egress` card names the host.
- **A test arrives, but nothing else does.** Push carries only what the
  bridge would tell you: items routed to you and, for an admin, what is for
  everyone. Check the switches under Settings → Notifications. A device whose console tab is open
  and in front shows nothing, because the page shows it there.

## A named reviewer does not exist or cannot review

The `repo-config` check reads each managed repository's configuration on its
default branch — `AGENTS.md`, `CODEOWNERS` (at the root, in `.github/` and in
`docs/`), `.github/pull_request_template.md`, the `ci` workflow and the
`Makefile` — and asks GitHub about every login they name, as the automation
account (`apps/bridge/src/health/checks/repo-config.ts`). A login in
`AGENTS.md`'s `## Human review` or a code owner is a reviewer: it has to be an
account, and a collaborator on the repository (which includes organization
members who reach it through a team or the base permission). Any other
`@login` in their prose, or in a comment of the workflow or the Makefile, only
has to be an account, and one that is not is a warning; GitHub is asked only
whether it exists. Mentions inside HTML comments, code blocks and inline code
are not read.

The card names the file and line, and its buttons go where the fix is done:

| The card says | What to do |
|---|---|
| … doesn’t say who approves its human-review paths yet — line N still has the template’s `@owner` | Say who approves on the walkthrough's **Protect the repositories** step, which writes them into AGENTS.md, or **Open `AGENTS.md` on GitHub** at the line and replace `@owner` with the logins who must approve these paths, or remove the line. GitHub has an organization called `owner`, which can never review; nobody is to be invited |
| … but there is no such GitHub account | **Open `<file>` on GitHub**, at the line, and change or remove the name on the default branch. A typo is the usual cause |
| … but `<login>` is an organization, not a person | **Open `<file>` on GitHub** and name the people who must approve instead. An organization cannot be invited or review; in `CODEOWNERS`, a team is written `@<org>/<team>` |
| … but cannot review: `<login>` is not a collaborator on `<repo>` · … has triage (or read) on `<repo>`, and an approval counts only from write or more | **Give `<login>` write access** opens the repository's Collaborators and teams page: invite them with write and have them accept, or, for someone who already has access, raise their role to Write, Maintain or Admin. Or change the name, as above |
| `<login>` is one of this install’s people (OPENADLC_HUMANS) … | Correct the list where it is kept. A list saved in the console (the Protect the repositories step's approvers) wins over `OPENADLC_HUMANS`, and Settings has no field for it yet: as an admin, send `PATCH /v1/install {"humans": "<login>,…"}`; an empty value clears it, and `OPENADLC_HUMANS` applies again. Without a saved list, fix `humans` in `install.json` or `OPENADLC_HUMANS` and restart the bridge. Then fix any `AGENTS.md` or `CODEOWNERS` that names the old login |

A pull request needing such a reviewer does not wait in silence: its
`review-gate` fails with `<login> cannot be asked for a review: <reason>`
instead of saying `waiting on <login>` (for `@owner`: `it is the AGENTS.md
template’s placeholder; name who must approve`). When the bridge asks GitHub for a
crew reviewer and GitHub refuses (`Could not resolve user with login …`, or
not a collaborator), the others are still asked, the gate says the same, and
the bridge log and the audit (`review.request_refused`) keep GitHub's words.

GitHub's answers are kept for an hour and asked afresh by the check, so
pull requests do not each ask. When GitHub cannot be asked — a rate limit, an
outage — nothing is called missing: the check says it could not verify, the
gate keeps its usual words, and the gates do not ask about that login again
for five minutes. What GitHub refused about a crew seat is forgotten when the
crew's access changes or the `bot-access` check recovers. Once the file is
corrected or the person can write to the repository, the next run (at once when a pull request
merged into the default branch changes the file, or **Check again**) passes,
the card goes to recovered, and the gates are worked out again. A file pushed
straight to the default branch is seen at the next half-hourly run: the app is
not subscribed to `push`.
The **Protect the repositories** step also runs the check as soon as it writes.

## `review-gate` says it cannot read every file a pull request changes

`review-gate` is pending with `cannot read every file this pull request
changes` when GitHub answered an error as the bridge listed the pull request's
files, or the list stopped at GitHub's 3000. Who must review comes from the
paths it changes, so a partial or empty list could leave out a person
`AGENTS.md` names, and the gate holds rather than go green on the bots'
approvals alone. When it happens as the pull request opens, the people's
review requests and `review:human:*` labels are left as they are.

An error is usually GitHub having a bad moment: the gate is worked out again at
the next sweep, review or push, and clears once the list reads. A pull request
with more than 3000 files never clears; split it into smaller ones. The merge
line refuses such a pull request too.

Whether someone can review is asked as the app, by their permission on the
repository (`/collaborators/<login>/permission`): that counts an organization's
owners, teams and base permissions, and write or more can approve. Triage and
read cannot, and the card and the `review-gate` say which they have: raise
their role to Write, Maintain or Admin on the repository's Collaborators and
teams page.

## GitHub answers 403 "Resource not accessible by integration"

**What it means.** The OpenADLC GitHub App lacks a permission. The message reads like
a limit of app tokens and is not one: GitHub names the permission it wanted in
the `x-accepted-github-permissions` header of the same response, and with that
permission granted the identical call succeeds. Measured on a bot accepting its
own repository invitation (`packages/github/src/invitations.ts`):

```
PATCH /user/repository_invitations/<invitation-id>
403  {"message":"Resource not accessible by integration"}
x-accepted-github-permissions: administration=write
```

**What to do.** Read the `app-permissions` card. It compares what GitHub says the
app holds with what this version of OpenADLC asks for (`MANIFEST_PERMISSIONS` in
`packages/shared/src/app-manifest.ts`) and names a missing one the way the app's
page does: “SSH signing keys”, under Account permissions. Add it on the page the
card opens. GitHub then asks the account that installed the app to accept the
change, and until it does the installation works without it — a second card,
“The OpenADLC app’s new permissions are waiting to be accepted on …”. An Account
permission reaches a bot only when it reconnects.

“Checks” is the exception: it is optional. With it, `review-gate` is a check
run only the app can set; without it, the same gate is a commit status the
app sets, and the merge line reads that status, by the app's own login, and no
one else's. Where both exist on a head, it reads the more restrictive of the
two. It matters only where GitHub holds a required check, so it is raised, as an amber
notice rather than a stop, only when at least one repository enforces
rulesets: a public one, or a private one on a paid plan. On an install whose
repositories are all private on a plan that refuses rulesets, nothing is
raised for it. Which repositories enforce rulesets is read from the last
repository plan (`RepoSetup.enforcesRules`), not asked of GitHub again.

OpenADLC's REST client keeps the header on a 403, and the card names the
permission (`packages/github/src/client.ts`, `apps/bridge/src/failure-words.ts`).
A card that says the app lacks “a permission this needs” without naming one
came from a refusal whose text had no header, such as a `gh` command in a bot's
session or a GraphQL error. Repeat that call and read the header. Run it in a
session of the bot that was refused (the console's Terminal tab, or `openadlc
attach <bot name> <session>`), where `$GH_TOKEN` is that bot's token:

```bash
curl -sD- -o /dev/null -X PATCH -H "authorization: Bearer $GH_TOKEN" \
  https://api.github.com/user/repository_invitations/<id>   # prints the headers
```

Your own `gh auth token` or a personal token gets a different answer. Never
refresh a bot's token by hand: GitHub rotates the refresh token on every use,
and the bot is disconnected until it signs in again.

Without `Administration: read and write` the app cannot invite a bot, a bot
cannot accept its own invitation, and the repository's rules cannot be applied.

## A model account is signed out or refused

**What you see.** A `model-account` card — “The xAI subscription is signed out”,
“No token is stored for the Anthropic subscription”, “OpenAI refuses the key” —
or a failed task whose card says the account its bot thinks with is signed out.
All of it is fixed in **Settings → AI models** (`/settings#models`), or on the
walkthrough's **Foundation model accounts / API keys** step, `/onboarding?step=models`, which is the same
screen. There **check again** sends one short prompt through the account's
CLI, holding exactly the credential a session would get, and each verified
account says which models it offers.

- **Claude: the token is refused when it is saved.** `claude setup-token` prints
  one line starting `sk-ant-oat`. Copied out of a terminal that wrapped it, it
  has a line break in the middle, and stored like that it would fail every task
  with an error that says nothing about why — so the field refuses it (“that has
  a space or a line break in it”). Copy it again as one line
  (`apps/bridge/src/model-accounts.ts`). A session gets it as
  `CLAUDE_CODE_OAUTH_TOKEN` and never with `ANTHROPIC_API_KEY` beside it, which
  Claude Code would use instead and bill to the API
  (`apps/hostd/src/session-env.ts`).
- **Codex or Grok: the sign-in expired.** **Sign in** runs the CLI's own
  `login --device-auth` — under the `docker` driver in a throwaway
  `openadlc-login-<account id>` container from the bot image — and shows the link
  and the code. The code lasts fifteen minutes, and hostd stops an unfinished
  sign-in then: “the sign-in was not finished within 15 minutes, so its code has
  expired”. **Sign in again** gets a new code. “the CLI printed no sign-in link”
  means none came within 45 seconds; the CLI's last words follow it
  (`apps/hostd/src/logins.ts`).
- **Grok: signed out on the first ask.** `grok models` refreshes an expired
  sign-in while it answers, and answers from before the refresh: it prints “You
  are not authenticated.” and exits 0, and its own log records the refresh a
  moment later. A task start once refused a seat that was signed in, and the
  account's card went red and green with nobody touching it. hostd now asks
  twice before it believes it (`listCliModels` in `apps/hostd/src/logins.ts`);
  signed out after two asks is signed out, and needs **Sign in again**.
- **A key: refused.** The check lists what the key can call, with the key. A 401
  is the provider refusing it; replace it.

## A model account hit its usage limit

**What you see.** A `model-limit` card: for example, "The Anthropic
subscription “Shared Claude” is at its spend limit".
- **What the card says.** It names the bots that think with the account, gives
  the reset time when the provider's message gave one, and has a **Raise the
  limit** button. The button opens the link from the message, such as Claude's
  admin usage settings, or the model accounts step when the message had no
  link on a provider's own site.
- **What the tasks say.** A task that ran into the limit ends **held**, not
  failed. Its thread says it starts again by itself once the account works.
- **What does not happen.** No failure card goes up for a held task, and its
  issue is never parked `needs-triage` because of one (ADR 0096).

**What waits.**
- **Nothing more starts on the account.** The dispatcher leases nothing more to
  a seat that thinks with it. A review, design or triage on it is refused, or
  recorded to start later. Its reason names the account: "… thinks with … which
  is at its usage limit".
- **Other accounts go on.** Seats that think with another account keep
  working.
- **One card per account.** However many tasks run into the limit, the account
  has one card.

**How it clears.** OpenADLC checks the account by sending one short prompt with
the credential a session would get.
- **When it checks.** At the reset time, when the message gave one. Otherwise,
  or once that time has passed, every 15 minutes.
- **When it passes.** The card clears, and the held work starts again by
  itself, no more per seat than its tasks at once. A held task whose seat now
  thinks with a working account starts without waiting for the old account.
- **A reset time alone never clears it.** One message can name a weekly limit
  that resets beside a monthly spend limit that does not.
- **To clear it at once.** Raise the limit, then press **check again**
  (Verify) on the account in **Settings → AI models**. A Verify that passes
  after the hold began clears the card within seconds.
- **To drop held work.** Stop the task from its card; it is not started again.

A per-minute rate limit (a bare 429 or `rate_limit_error`) is not a hold: the
task fails, and is counted, as any other failure.

## Codex fails with "bwrap: No permissions to create a new namespace"

**What it means.** Codex sandboxes each command with bubblewrap, which needs a
user namespace an unprivileged container cannot make, so every command a Codex
reviewer runs fails and it gives up without reviewing. In a bot's container the
container is the sandbox: Codex runs there with `--sandbox danger-full-access`,
and keeps its own sandbox beside hostd. It tells the two apart by
`OPENADLC_CONTAINED`, which the base environment of every container session sets to
`1` (`packages/engines/src/codex.ts`, `apps/hostd/src/drivers/base-env.ts`).

**What to do.** Under the `docker` driver, a session without `OPENADLC_CONTAINED=1`
runs an old build: `git pull && pnpm install && pnpm build`,
then `openadlc down && openadlc up`. The `local` driver never sets it: Codex keeps its
own sandbox there, and on a Linux host that cannot make a user namespace it
fails the same way.

## Webhooks do not arrive

**What you see.** The board lags GitHub by up to a quarter of an hour — how often
the reconcile job reads it — and bots start late or not at all. `openadlc doctor`
may say “GitHub has never delivered anything to this install”, or how many hours
ago the last delivery was.

**What it means.** On a laptop, GitHub reaches the bridge through a cloudflared
quick tunnel the bridge runs itself (`apps/bridge/src/tunnel.ts`). A quick tunnel
is a new hostname every time one starts, and its address dies with the process
that raised it. So at every start the bridge raises a new one and points the
GitHub App's webhook at it, keeping the secret — when the stored address is a
quick tunnel the bridge raised, `cloudflared` is on the PATH, and OpenADLC holds
the app's private key (`resume()` in `apps/bridge/src/webhook-setup.ts`). Who
raised it is the `webhookMode` setting beside the address: `tunnel`, or
`address` for one you gave, a quick tunnel of your own among them, which is
never replaced. An install from before the mode was stored has none, and its
quick tunnel's address is taken for the bridge's own; give a tunnel of your
own on the webhook step once more to store `address`. The bridge's log says
`tunnel back up at https://….trycloudflare.com` when it worked. The tunnel
reaches a gateway that forwards only `POST /webhooks/github`, never the bridge
itself (`apps/bridge/src/webhook-gateway.ts`).

A quick tunnel's address can also die while the bridge and cloudflared go on
running. A Mac that slept woke with cloudflared still up and `GET /v1/webhook`
saying it served its address, while every delivery GitHub made got a 502 and
was lost. So the bridge watches the tunnel it raised — only that one: a quick
tunnel of your own, given on the step as a fixed address, is left alone —
and tries its address from this machine: a `GET` of `/webhooks/github`, which
the gateway answers with a 404 and never passes on. Every five minutes, and at
once on waking, so one that stopped is noticed within about six minutes;
every minute only to confirm a first failure, and through a new tunnel's
first ten minutes.

When an address that answered before has failed two tries a minute apart,
GitHub answers, the app's hook still points at that address, and GitHub's
newest delivery to it (if there is one) failed too, the bridge raises a new
tunnel, points the app at it with the secret it already has, and has GitHub
send again the deliveries that failed (`watchTunnel` in
`apps/bridge/src/webhook-setup.ts`). It does the same when no tunnel runs
behind the address: cloudflared ended, or a raise or a repoint failed. The log
says `… stopped reaching this bridge; raised a new tunnel at
https://….trycloudflare.com`, and the audit log records `install.tunnel_revived`.

It does not do it in a loop. After each new tunnel it waits twice as long
before raising another — half an hour, an hour, two, up to eight — and back to
half an hour once GitHub delivers to the new address. When it would not go
ahead — GitHub did not answer, the hook points elsewhere, GitHub still
delivers there — it looks again after a minute, then two, four, up to half an
hour. It never raises one for an install taken off the internet from the
webhook step, or for a fixed address, and never replaces an address that has
not once answered from this machine, since it then cannot tell. A take-down,
a Configure or the bridge stopping while it raises one wins: that tunnel is
stopped and the app is not pointed at it. While the address fails,
`GET /v1/webhook` says `cloudflared is running, but … has not reached this
bridge since …`; its `unreached` is GitHub's newest delivery when that never
arrived, and its `watch` says what the watch knows and will do next. The
bridge's webhook route answers no more than 500 for a failure of its own, so a
502 or more means the delivery never reached it.

The `webhook` check reads GitHub's own list of what it delivered, beside what
happened on GitHub that nothing was delivered for. Its step is
`/onboarding?step=webhook`.

| Its card says | What to do |
|---|---|
| GitHub is delivering to a tunnel that has stopped | Raise a new one on the webhook step; OpenADLC points the app at it. For a tunnel OpenADLC raised, the card says when it raises the next itself, and why the last try failed |
| GitHub cannot reach this bridge through its tunnel | GitHub's newest delivery got a 502 or no answer: the address is dead though cloudflared runs, as after a sleep. The card says what OpenADLC will do — raise a new one and when, or not, because the address never answered from this machine or still does — and to raise one on the webhook step if it stays |
| GitHub cannot reach this bridge | The fixed address GitHub delivers to does not reach the bridge. Put right whatever serves it, or give the bridge another address on the step |
| GitHub has nowhere to deliver to | Give the bridge an address on the webhook step |
| GitHub delivers somewhere other than this bridge · The app’s webhook is not set up for this bridge | Set it up again on the step, which writes the address and the secret to both sides |
| OpenADLC refuses what GitHub delivers | GitHub signs with a secret OpenADLC does not hold (401); set it up again on the step |
| GitHub is not sending events to OpenADLC | Open the app's settings and turn on **Active** under Webhook |

The last is the one switch no API reaches: an app created before the install had
an address is created with its webhook off, and everything OpenADLC can set is then
right while GitHub sends nothing. Without `cloudflared` the step says
`cloudflared is not installed`; on a Mac, `brew install cloudflared`, and on Linux,
Cloudflare's `cloudflared` package for your distribution. Or give the bridge a
public address instead.
`openadlc doctor` also says when no webhook secret is configured, so every delivery
is refused, and when the database, `install.json` and `OPENADLC_WEBHOOK_SECRET`
differ.

A crew pull request opened while nothing was delivered, and whose opening no
redelivery brought, still gets its review round: the next reconcile pass,
within a quarter of an hour, runs the opening that never came, so its card
moves to Review and its seats are asked, or it is held for its local CI or a
conflict as a delivered opening would be (`reviewUnheard`,
docs/adr/0077-a-pull-requests-first-round-is-claimed-once-by-its-delivery-or-by-reconcile.md).
Only an open, non-draft pull request a crew account opened from this
repository, on a branch whose issue has an active lease, with no round recorded
and no `review-gate` on its head. Reconcile's report names it
`review_unopened`, and the audit log records `review.opened_unheard`. There is
no need to turn it to draft and back. One it could not open is reported with
the reason and tried again on the next pass. So is one whose opening was
delivered but failed part way, after its round was recorded and before its
seats were asked (a GitHub error, or the bridge stopping): GitHub's
redelivery, or the next pass, finishes it on the round already recorded.

## A service stopped, or keeps stopping

**What it means.** The console once went offline overnight with nothing in its
log, because a service that died stayed dead. `openadlc up` now runs hostd, the
bridge and the console each under a keeper (`apps/cli/src/keep-running.ts`) that
writes how the service ended to its log and starts it again, waiting a second,
then twice as long each time, up to thirty. Five exits in a row, each within ten
seconds of starting, will not be fixed by a sixth start, so the keeper stops:

```
[openadlc] bridge exited with code 1 after 3m; starting it again in 1s
[openadlc] bridge exited with code 1 5 times in a row, each within 10s of starting; not starting it again. Run `openadlc up` once whatever stops it is fixed.
```

**What to do.**

```bash
tail -n 50 "$(openadlc logs bridge)"   # how it ended, and what it said before
openadlc down && openadlc up          # restart everything; `up` alone starts only what is not running
```

**Rebuilding restarts nothing.** `pnpm build` rewrites the code on disk; each
running service keeps what it loaded, and `openadlc up` leaves a running service
alone (`already running (pid …)`). The console shows it plainly: `next start`
goes on serving the build it started with, the rebuild has replaced the files
that build refers to, and pages fail with `ChunkLoadError` until it restarts.
After a build, `openadlc down && openadlc up`.

**`bridge was not running (stale pid file removed)`.** `openadlc up` writes each
keeper's pid to `run/<service>.pid` under `OPENADLC_HOME`, and the keeper removes
it when it exits. A reboot or a killed keeper leaves the file behind, and by
then its number may be some other program's. OpenADLC takes a pid for a service
only while its command line is that service's keeper (`keep.js bridge …`); any
other pid file is removed, never signalled, and `openadlc down` says so with
this line. Nothing needs doing: `openadlc up` starts the service as usual.

**Settings → Hosts says a host is silent, or never seen.** hostd heartbeats
every ten seconds. A host with no heartbeat for five minutes (`HOST_SILENT_MS`)
is **silent**: that is when the bridge's reconcile fails each task still
running on it with "the host stopped reporting", and the row says how many it
failed since the host's last beat. Those tasks are not resumed when hostd comes
back; retry them from their cards. A host that has a row but has never
heartbeated is **never seen**: the seed made its row, and hostd has not
started under that name. Neither is cleared from the page; the row goes back to
live at hostd's next beat. To see why hostd stopped:

```bash
openadlc doctor
tail -n 50 "$(openadlc logs hostd)"
```

A page with no host at all means no hostd has ever registered with this
install's database: check `openadlc doctor`, and that hostd's `DATABASE_URL` is
this install's.

### OpenADLC did not come back after a restart

**What it means.** After a restart, the database container comes back by
itself. hostd, the bridge and the console come back only through the install's
login item, which `openadlc up` registers
([self-hosting](self-hosting.md#after-a-restart)). A restart before there was
one left a real install stopped for about 28 hours, with nothing said.

**What to do.**

```bash
openadlc doctor                          # its "After a restart" line says what is wrong
cat ~/.openadlc/run/login-item.log       # what the login item's own up said
openadlc up                              # starts it now, and registers the item again
```

What `doctor`, or the card on the board, may say:

- **It has no login item.** Run `openadlc up --login-item`. For an install
  other than `~/.openadlc`, the command it prints puts that install's
  `OPENADLC_HOME`, `OPENADLC_INSTALL_ID` and `OPENADLC_BOT_PREFIX` in front.
  Run it as printed: run bare, it would act on `~/.openadlc`.
- **It is not loaded.** The file is there, but launchd or systemd does not hold
  it. `openadlc up --login-item` loads it again.
- **It is turned off in macOS.** Someone turned off OpenADLC under System
  Settings > General > Login Items, or macOS asked and nobody allowed it. Turn
  it on there, then run `openadlc up`.
- **It starts another install.** Two installs with no `OPENADLC_INSTALL_ID`
  share the item's name. Give this one its own `OPENADLC_INSTALL_ID` and
  `OPENADLC_BOT_PREFIX`, then run `openadlc up` with them.
- **It starts at your next login, not at boot.** This is Linux, where a user
  unit runs at boot only when the user lingers: `loginctl enable-linger $USER`.

If the log says `Docker did not answer within 5 minutes after this computer
started`, Docker Desktop or OrbStack was not running and did not start when it
was opened. Open it, then run `openadlc up`. To have it start by itself, turn on
its own "start at login" setting.

To have the install not come back after a restart, run
`openadlc up --no-login-item`. It is remembered, and `doctor` stops warning.
`openadlc down` also takes the item off until the next `up`.

## The install's database isn't answering

**What you see.** Every console page says **The install's database isn't
answering**, with the bridge's line for it; `/healthz` answers 503 with the
same line in `database`; `openadlc doctor` fails with it and says the
container is stopped:

```
the install's database (openadlc-db) isn't answering on 127.0.0.1:47432: start it with `docker start openadlc-db`, or run `openadlc up`
✗ the install's database (openadlc-db) isn't answering on 127.0.0.1:47432: openadlc-db is stopped
```

**What it means.** The bridge keeps everything in Postgres, so it can do
nothing without it. Locally that is the container `openadlc up` keeps
(`openadlc-db`).
`openadlc up` creates it with `--restart unless-stopped`, so it comes back by
itself when Docker or the machine restarts, and gives one made before that
the same policy (`docker update`), saying so once. A container that has never
been through a newer `openadlc up` has no policy: after OrbStack or Docker
Desktop restarts it stays down, while hostd's `openadlc-taskdb` comes back.
The bridge names the container only when `openadlc up` told it which one it is
(`OPENADLC_DATABASE_CONTAINER`); otherwise the line says where it looked, and
for a server on another machine, to check that it is running.

**What to do.** Start it, then reload the console. `openadlc up` does the same
and gives the container its restart policy:

```bash
docker start openadlc-db
openadlc up
```

A line that says the database `answered the bridge with an error` is a server
that is running and refused: a password it does not take, or a database it
does not have. Starting it again changes nothing; `openadlc doctor` and the
bridge's log say more.

## OpenADLC does not update itself

**What it means.** The OpenADLC row in Settings → System says why in its own
words ([Updating OpenADLC](self-hosting.md#updating-openadlc)): the checkout
has changes, is not on `main`, moved since the services started, cannot
fast-forward, another running install runs from the same checkout (give each
its own clone, or stop the other), the newest release is not immutable (turn
immutable releases on, [development.md](development.md#once-per-repository)),
or this machine's GitHub CLI cannot check an attestation. Those
change nothing and need a person to decide. A run that failed is a card under
System in Needs you, with the step it failed at; the audit log has it as
`openadlc.update_failed`.

**What to do.**

- **Before the restart** (`download`, `checksum`, `attestation`, `archive`,
  `worktree`, `unpack`, `install`, `check`): the install is as it was and the
  worktree is gone. A failed `checksum` or `attestation` means the files are
  not the release's, or `gh` could not reach Sigstore: check the release by
  hand ([Checking a release](self-hosting.md#checking-a-release)) before
  pressing Update now again, and do not unpack it yourself if it fails there.
  A failed `install` is usually the toolchain node-pty needs on Linux
  (`build-essential`, python3).
- **Waiting for ever.** It waits only for tasks queued or running, and System
  names them; a paused one never holds it. Let them finish, or stop one from
  its card. An engine update on hostd holds it too, until that ends.
- **During the restart.** Read `$OPENADLC_HOME/run/self-update.log`. A
  failed `stop` (a service that would not stop) changed nothing and started
  the services again. A failed `merge`, `output` or `install` put the old
  commit, output and install back and started the services: the card says
  `put back on <sha>`.
  A failed `migrate` or `start` left the checkout on the release; fix what the
  log names, then `openadlc up`.
- **The restart itself died** (power lost, the process killed, out of
  memory): the services are down, no card came, and the checkout may hold the
  release's source with part of its built output and the old dependencies.
  The restart wrote `$OPENADLC_HOME/run/self-update-applying.json`, and the
  same in the checkout's `.openadlc/applying.json`, before it stopped
  anything, and `openadlc up` refuses while either is there, for this install
  and for any other that runs from the same checkout. It prints the ways out:
  finish onto the release (`git merge --ff-only <release commit>`, then
  `pnpm install --frozen-lockfile && pnpm build`) or go back (`git reset
  --keep <commit before>`, then the same), each in the checkout. If git
  refuses either, because the restart died inside it, remove
  `.git/index.lock` if it is there and use `git reset --hard` to the one you
  want: the checkout had no changes of its own when the restart began. Then
  remove the files it names and run `openadlc up`. Rebuilding is what makes
  the built output one release's again; starting the mix would run it, and the
  release's migrations.

To finish one by hand, or to update without it, see
[Upgrading](self-hosting.md#upgrading). What a run left under
`$OPENADLC_HOME/self-update/` is removed when the next bridge records it;
`git worktree prune` in the checkout clears a worktree whose folder is gone.

## An engine CLI, gh or Node does not update

**What it means.** Each tool's row in Settings → System says how its last run
ended ([Engine updates](self-hosting.md#engine-updates)). A run asks npm for the
three engine CLIs, nodejs.org for Node and the GitHub CLI's apt repository for
gh which version is newest. A tool whose answer cannot be read stays on the
version it has, and its row says `Failed` and why: which tool, which source,
and for an answer that could not be read, its size and what the parser said,
never the answer itself. The other tools still update, in the same candidate,
and the run's own result ends with `codex was not checked: …`. Needs you has a
card for it under System, titled with the tool and the version it stays on
(`Codex's newest version could not be read; it stays on 0.155.1`), until a
later run checks every tool it asks about. Only a run that could read no tool
at all fails as a whole, and its card says the update did not go in (`newest`
and `execute` in `apps/hostd/src/engine-updates.ts`, `engineUpdateAttention`
in `apps/bridge/src/engine-updates.ts`).

On 2026-10-22 every engine update failed, every row showing the tail of a JSON
document as its reason: npm's answer about `@openai/codex` had grown to 337 KB
(5,578 versions, most of them per-platform alphas), hostd kept only the last
256 KB of a command's output, and that cut off `dist-tags` at its start.
nodejs.org's index of releases, at 335 KB, was cut the same way. An answer that
is parsed is now read whole from its start, up to 8 MB (`ANSWER_MAX`), and a
command that goes on past that is stopped there; a build's log is still kept
from its end, where it says why it failed.

On 2026-10-23 the cloud host's Node and gh rows said `spawn curl ENOENT`: hostd
asked nodejs.org and the GitHub CLI's apt repository with curl, and a release's
service image has none (`Dockerfile.service` purges it once gh is installed).
hostd now asks both with Node's own fetch, through the install's proxy
(`NODE_USE_ENV_PROXY`), within 60 s and up to the same 8 MB; a failure says
`HTTP <status>`, why the connection failed, or that the source did not answer
in time.

**What to do.** Read the row's reason, then ask the same source from the
machine hostd runs on (on the cloud host, from the hostd container, through
the egress proxy):

| The row says | What to look at |
|---|---|
| `could not ask npm which <package> is newest: …` | npm's own error: the network, a proxy, the registry `.npmrc` names. `npm view <package> dist-tags --json` |
| `could not read npm's answer about <package> (<size>) as JSON: …` | Something other than npm answered, such as a proxy's or a captive portal's page, or the answer stopped short. `npm view <package> dist-tags time --json \| head -c 300` |
| `npm's answer about <package> (<size>) names no latest version` | The registry has no `latest` dist-tag for it: a mirror that is not npm's |
| `could not read when npm published <package> <version>, …` | npm did not say, so that version is not taken without its minimum release age. The next run asks again |
| `… is over the 8 MB hostd reads` | An answer some twenty times its size in 2026, or something else answering at length. Check it as above, and open an issue if it is the real answer |
| `could not ask nodejs.org which Node is newest: …`, `could not read nodejs.org's index of Node releases …` | `curl -fsSL https://nodejs.org/dist/index.json \| head -c 300`; on the cloud host, where the hostd container has no curl, `docker exec openadlc-hostd node -e 'fetch(process.argv[1]).then(async (r) => console.log(r.status, (await r.text()).slice(0, 300)))' https://nodejs.org/dist/index.json`, and `nodejs.org` in the egress allowlist |
| `nodejs.org's index of Node releases (<size>) lists no stable Node <major>` | The index has no release of the major the image is on |
| `could not ask the GitHub CLI's apt repository which gh is newest: …`, `… package index (<size>) lists no gh package` | `curl -fsSL https://cli.github.com/packages/dists/stable/main/binary-amd64/Packages \| head` (`binary-arm64` on an arm64 host); on the cloud host, the `docker exec openadlc-hostd node -e …` above with that address, and `cli.github.com` in the egress allowlist |
| `nothing was built: the image does not say which <tool> it has, …` | The image in use has no `openadlc.engines` label, its CLI did not say its version, and npm's newest could not be read either, so a candidate had nothing to pin it to. Fix the lookup, or rebuild the image with `infra/local/build-bot-image.sh` |

A tool that was not checked is asked again at its next scheduled run, or when
its **Update now** is pressed.

## A console page says the console was updated since it loaded

**What it means.** The page was loaded from the build before an update, a
release or a rebuild and restart, and the console that answers now is the new
one. Next names each server action (Pause work, saving a setting, answering a
question, moving a card and the rest) with an id that the build makes up,
so the new console has none of the old page's ids: it refuses each such
action, and runs nothing. Before, the page showed Next's own words,
`Server Action "<id>" was not found on the server`, with **Try again**, which
sent the same id to the same refusal, and nothing said that the action had not
happened.

| The page says | What happened | What to do |
|---|---|---|
| The console was updated since this page loaded, so the page is out of date and some of its buttons no longer work (a notice at the top) | The page's own check, before it reads itself again every fifteen seconds, was refused: nothing was pressed, and the page stopped reading itself, since that read would have made Next reload it under you | **Reload the page**. An untouched page reloads itself after five minutes: no key, press or edit, and no field with focus (`reloadWhenIdle`) |
| **The console was updated** … so what you just did was not done (in place of the page) | An action the page sent was refused | **Reload the page**, then do it again. A request or a message you were writing is kept |
| the console was updated since this page loaded, so that was not done (beside a control) | The same, from a control that keeps the page | The same |

The failure is told by the error Next rejects the call with
(`isStaleAction`, `apps/console/src/lib/console-updated.ts`), and the check
by an action that changes nothing (`consoleServesThisPage`, `readUnlessUpdated`
in `apps/console/src/lib/live-refresh.ts`). Any other failure is said as
before: **This page stopped working**, with the reason and Try again, or
`the console did not take that` when the console did not answer at all.

## The console says it can't reach OpenADLC, or the board says OpenADLC was away

**"Can't reach OpenADLC since 14:02. What you see may be out of date."** A
strip at the top of any page that reads itself again every fifteen seconds.
The check the page makes before each read (`consoleServesThisPage`) asks the
bridge who you are, and the bridge gave no answer at all; a refusal counts as
an answer. The page then keeps what it showed, rather than reading itself into
the full-page "cannot reach the bridge" screen, and the time is the last read
the bridge answered, on your clock (with the date when it was not today). The
strip goes by itself on the first read after the bridge answers again, with no
reload. A tab in the background asks nothing, so it says nothing until you
bring it back. If it stays, see [A service stopped, or keeps stopping](#a-service-stopped-or-keeps-stopping)
and `openadlc doctor`.

**"OpenADLC was away for about 1 minute (14:02–14:03)."** A strip on the board,
the same for everyone, until someone presses **Dismiss**, which clears it for
everyone. The bridge beats into its own table every 30 seconds, and twice on a
clean shutdown (`bridge_heartbeat`): first, before it waits for work in flight,
which can outlast the 20 seconds the keeper gives it, and again at the end. When it starts and its last beat is
more than 30 seconds old, it records the gap before anything else, then lists
what that start did about it:

- **It resumed:** paused tasks whose question was answered while it was away
  (`resumeAnswered`), resumed at start.
- **It treated as orphaned:** tasks one reconcile pass at start ended, a task
  marked running whose host stopped reporting, or one recorded and never
  handed to a host. Each says why; open its card to retry it.

Until that start has finished listing, the strip says "Still listing what it
resumed and treated as orphaned" and its **Dismiss** is refused, so a list
read early is not taken for the whole of it. A start that dies part way leaves
it so until the next start, which lists what it resumed and treated as
orphaned there before finishing it, even when it is back within 30 seconds.

A gap that cost nothing still says how long. A second gap before anyone
dismissed the first moves the strip to the latest one and keeps the first one's
tasks, each with the time of the start that resumed or ended it. A Dismiss pressed on a strip read before a newer gap was merged in is
refused with "A newer gap was added to this report since you read it": read the
page again and dismiss that. An ordinary restart, by the keeper or a
self-update, is back inside 30 seconds and reports nothing; an install's first
start reports nothing either. After `openadlc restore`, the last beat is the
backup's, so the next start reports a gap from when the backup was taken; the
tasks it lists are the ones that start really resumed or ended. See
[ADR 0022](adr/0022-the-bridge-keeps-its-own-heartbeat-and-gap-report.md).

## The machine slept while the crew worked

**"This machine slept for 47 min with work in flight."** A warning card in
Needs you. The bridge looks every 30 seconds; when a look comes more than two
minutes after the one before, and the wall clock ran at least a minute ahead
of the monotonic clock, which stands still while the machine is suspended, the
machine slept. A loop that was only busy for that long moves both clocks and
is not reported. It is recorded only when the look before saw work in flight,
as a `bridge.slept` event, and the card says when it slept and woke, what was
in flight (tasks, merges waiting on CI, deploys), and what keep-awake was
doing:

- **"keep-awake is off"**: the switch in Settings → System is off. The card's
  **Open Settings** goes to it.
- **"keep-awake was holding; a closed lid or Sleep from the Apple menu still
  sleeps a Mac"**: `caffeinate -i` stops idle sleep only. Keep the lid open,
  or run the install on a machine that does not sleep.
- **"this host cannot be kept awake by OpenADLC"**: the bridge is not on
  macOS, or found no `caffeinate`. Its **Read why** comes here.

Whatever was in flight stopped where it was and went on when the machine
woke; a task whose host was silent too long may have been ended by
reconcile (see [A card is stuck in a column](#a-card-is-stuck-in-a-column)).
The card clears itself an hour after the last sleep, or when you press
**Dismiss**; a later sleep raises it again.

To see the assertion on a Mac while a task runs:

```bash
pmset -g assertions | grep caffeinate
```

It lists the `caffeinate` the bridge started, and no longer does a minute
after the last work in flight ends, or once the switch is off. See
[ADR 0028](adr/0028-the-bridge-keeps-its-host-awake-while-work-is-in-flight.md).

## The console is a blank page under a LAN name or a tunnel

**What it means.** The console and the bridge answer only under names the
install is served under: loopback, an address, and the configured URLs. Any
other name gets `421 Misdirected Request` with no body, on every path, so a page
on a name rebound to this machine learns nothing. Opened as
`http://mybox.lan:47300`, the console is a blank page, and its log says why,
once per name:

```
[console] refusing requests for Host "mybox.lan:47300": not a name this install is served under. If people do open the console under it, add it to "allowedHosts" in install.json (OPENADLC_ALLOWED_HOSTS) and restart.
```

**What to do.** If people do open OpenADLC under that name, add it to
`allowedHosts` in `~/.openadlc/install.json` and run
`openadlc down && openadlc up`. Otherwise open the console at the address
`openadlc status` gives. See [security.md](security.md#a-page-on-another-origin).

## A port is already in use

**What you see.** `openadlc up` ends with `OpenADLC is partly up` after one of these,
and `openadlc status` says the service is answering but not started by this install:

```
✗ bridge: something is already serving http://127.0.0.1:47311/healthz that this install did not start
✗ bridge exited but http://127.0.0.1:47311/healthz still answers, so another process holds the port
```

**What it means.** A new service beside an old one dies of `EADDRINUSE` while the
old one passes its health check, and the install would report itself up having
started nothing. So `openadlc up` asks 47300 (console), 47311 (bridge) and
47312 (hostd) before starting each service, and confirms afterwards that the
process it started is the one answering (`apps/cli/src/commands/up.ts`).
Postgres is not asked: it is reached at `install.json`'s `databaseUrl` (47432
by default), and a server there that is not this install's ends `openadlc up`
with `cannot reach postgres`. Under the docker driver hostd also publishes its
task database server (`openadlc-taskdb`) on 47433, which `ports.taskdb` moves.
A second install on the same machine needs its own: `openadlc up` names
another install's container publishing it, and the `task-database` check says
"Tasks are starting without a database" with what holds the port. Set
`"ports": {"taskdb": 48433}` (any free port) in that install's `install.json`
and run `openadlc down && openadlc up` while no task is running: hostd makes its
container again on the new port, which drops the databases of tasks running
then.

**What to do.** Find what holds the port. It is usually the same services,
started under another `OPENADLC_HOME`, and `openadlc down` there stops them:

```bash
lsof -nP -iTCP:47311 -sTCP:LISTEN               # what is listening
OPENADLC_HOME=/path/to/other openadlc down    # stop the install that owns it
```

To move instead, change `ports` in `install.json` and run `openadlc down && openadlc up`:
every service, the console included, reads its addresses when it starts, and
links in notifications follow the console's port. One thing does not follow
on its own: take-over connects the browser to hostd at
`NEXT_PUBLIC_OPENADLC_TERMINAL_URL`, or port 47312 when that is empty. The
console reads it when it starts, so when hostd moves, start the console with
it set:

```bash
export NEXT_PUBLIC_OPENADLC_TERMINAL_URL=ws://127.0.0.1:<hostd port>
openadlc down && openadlc up
```

It is not kept in `install.json`, and neither is `OPENADLC_CONSOLE_URL`:
export them in every shell that runs `openadlc up`.

When take-over cannot connect, the Computer tab names the address it tried.

Moving Postgres means changing the port in `databaseUrl` as well as
`ports.postgres`: `install.json` keeps the two apart. The database's data does
not follow either. The container `openadlc up` made (`openadlc-db`) still
publishes the old port, and `up` stops and says so; to keep using it, set both
back to the port it publishes. Removing it makes the next `up` start a new,
empty database.

## OpenADLC is looking at a different install

**What you see.** Services that answer but were not started by this install, or
an exported setting that changes nothing.

**What it means.** An install is everything under `OPENADLC_HOME`, `~/.openadlc` by
default: `install.json`, `secrets/`, the pid files and logs in `run/`, the bots'
`work/` and the subscriptions' `logins/`. A stale `OPENADLC_HOME` in the environment
is an invisible way to talk to another install, which is why `openadlc status` names
the one it read first, and `openadlc up` and `openadlc down` say `state under <path>`.
`install.json` also decides two things a shell cannot:

- **The services' settings.** `openadlc up` lays the file's values over the
  environment for what `serviceEnv` writes (`apps/cli/src/install.ts`: the
  database, the ports and URLs, the driver and the like), so an exported
  `OPENADLC_HOSTD_DRIVER`, `DATABASE_URL` or port never reaches a service.
  Change the file, or run `openadlc init --driver docker`. Any other
  `OPENADLC_*` you export — `OPENADLC_CONSOLE_URL`, `OPENADLC_BOT_PREFIX`,
  `OPENADLC_BOT_IMAGE`, `OPENADLC_JOB_<NAME>_MINUTES` — still reaches them, so
  check `env | grep -E '^(OPENADLC_|DATABASE_URL)'` first and unset what
  belongs to another install.
- **The database the CLI's own commands open.** `doctor`, `status`, `auth`,
  `backup`, `restore`, `seed` and `github` connect from the CLI's process. An
  exported `DATABASE_URL` that differs from the file's `databaseUrl` would
  have them act on another database than the services', so they refuse it:
  `✗ DATABASE_URL in this shell is <url>, but the install at <path> uses
  <url>. Run: unset DATABASE_URL`. Run `unset DATABASE_URL` and the command
  again. Without an `install.json` (the compose stack, the cloud host) the
  exported one is used, as those set it.
- **The checkout that runs.** Services start from the file's `repoRoot`,
  no matter which checkout `openadlc` was run from, so building another checkout changes
  nothing that runs.

```bash
openadlc status                                                       # Install at <path>, then the database it opens
grep '"repoRoot"' "${OPENADLC_HOME:-$HOME/.openadlc}/install.json"   # the checkout that runs
```

## A task stops on "This command requires approval"

**What it means.** A task runs headless, and nobody is there to approve anything.
Claude Code and Grok Build are given the skill's `crew/skills/<skill>/tools.yaml` as
permission rules, each allowed command as `Bash(<command>:*)`, and refuse what is
not listed: Claude Code says “This command requires approval”, Grok “denied by
prompt policy (tool not pre-approved)” (`packages/engines/src/claude.ts`,
`grok.ts`). Codex takes no list; a skill that allows any command gets a sandbox
that can run commands (`codex.ts`). Every refusal is a turn paid for — a triage
bot once tried `git rev-parse HEAD` seven times — so the task's brief names the
commands it may run and the files it may write before it starts (`buildPrompt` in
`apps/hostd/src/skill-runner.ts`).

**What to do.** If the skill should run the command, add it to `allow.shell` in
its `tools.yaml`; the next task reads it, and nothing has to restart. If not, the
skill needs another way to do the work. A listed command can still be refused
for its shape:

- **A body on the command line.** Claude Code's own shell checks refuse a quoted
  argument with a line starting `#`, which every Markdown heading is, and braces
  beside quotes, which every `openadlc:` marker has. So a skill writes the body to a
  file with its file tool and passes the file,
  `gh issue create --body-file .openadlc-scratch/issue.md`. Triage's
  `write_within` names `.openadlc-scratch/**`, which is what gives it a file
  tool (`crew/skills/triage/tools.yaml`).
- **A chain.** Grok runs `a && b` only when every part is allowed, and refuses
  `$(…)`, subshells, loops and `bash -c` whole.

## `openadlc-ci` says make ci passed but the bridge did not record it

**What it means.** hostd ran `make ci` on the task's head and it passed, but
the bridge refused hostd's report of it, so there is no pass for `gh` and `git`
to read. `openadlc-ci` prints the bridge's answer
(`the bridge answered 500: …`) and exits 2 at once. A builder cannot push or
open its pull request on that commit until a pass is recorded.

**Where to look.** hostd's log has a warning naming the run, the task and the
commit (`[hostd] local CI run <run> for task <task> on <sha> passed but the
bridge did not record it: …`). The bridge's log has the failed
`POST /internal/local-ci` and why it failed.

**What it used to be.** A NUL byte in `make ci`'s output: Postgres refuses NUL
in a `text` column, so the insert threw and every report of that run was
refused the same way. The bridge now drops NUL from the log before it stores
it, so that no longer happens.

**What to do.** Fix what the bridge's log names, then run `openadlc-ci` again.
It runs `make ci` again, and the pass is recorded once the bridge accepts it.
An `openadlc-ci` that says only that the bridge has no record of it, after
waiting 30 seconds, is talking to an older hostd that gives no reason: look in
the same two logs.

## `openadlc-ci` times out in a stand-in's test, or aborts with exit 134

**What it was.** A builder of OpenADLC itself could not pass `openadlc-ci` in
its task's computer, though the same `make ci` passed in a clean container.
hostd runs `make ci` with the session's PATH, OpenADLC's `git` and `pnpm` from
`/opt/openadlc/bin` first. Four tests in `apps/hostd/src/worktree.test.ts` put
a stand-in `git` first on PATH and have it run the git they found there before,
which in a task's computer was OpenADLC's. OpenADLC's `git` took the first git
on PATH that was not itself, the stand-in, and the two exec'd each other for
good: the tests timed out at 30 seconds, with `ENOTEMPTY` on
`…/mirrors/acme__widgets.git.making`. Run in the builder's own session, where a
skill's rules are set, each pass started one more `git-check.mjs`, until the
computer's 4096 processes were used up: the engine died of SIGABRT
(`pthread_create: Resource temporarily unavailable`), and every later `make
ci` there hung or aborted at `pnpm -r typecheck` with exit 134. OpenADLC's
`git` and `pnpm` now take only the real tool after them on PATH, and hostd ends
every process a `make ci` started once it ends (see
[development.md](development.md), the `make ci` item).

**How to tell.** A computer in that state is near its process limit:

```bash
docker stats --no-stream --format '{{.Name}} {{.PIDs}}' task-<id8>      # near 4096
docker top task-<id8> -eo pid,etime,args | grep -c git-check.mjs       # hundreds
```

**What to do.** Update OpenADLC, then clear the computer without taking the
task's work down. `docker exec` needs a process slot of its own, so give it
one for a moment, end the chain, and put the limit back:

```bash
docker update --pids-limit 8192 task-<id8>
docker exec task-<id8> sh -c 'for p in /proc/[0-9]*; do case "$(tr "\0" " " < $p/cmdline 2>/dev/null)" in "node /opt/openadlc/bin/git-check.mjs"*) kill -KILL "${p#/proc/}";; esac; done'
docker update --pids-limit 4096 task-<id8>
```

Then have the builder run `openadlc-ci` again. A `make ci` that started while
the computer was full can hang in `pnpm -r typecheck` for good, and the next
call joins it rather than starting another until it reaches its limit, an hour
by default. Not to wait, end it: its `timeout` leads a process group that
holds the run, so end that group, and hostd records the run as one stopped at
its limit.

```bash
docker exec task-<id8> sh -c 'for p in /proc/[0-9]*; do case "$(tr "\0" " " < $p/cmdline 2>/dev/null)" in "timeout --kill-after"*) kill -KILL "-${p#/proc/}";; esac; done'
```

A run that a hostd with this change started is then gone, whatever left the
group, because hostd ends the rest of its session. One that an older hostd
started can leave running what left the group, a detached child or a test's
own `timeout`: list what the computer runs, and end by its pid each process
of the run's (vitest, tsc, git, a test's `sleep`), never the engine, tmux or
`bot-init`.

```bash
docker exec task-<id8> sh -c 'for p in /proc/[0-9]*; do echo "${p#/proc/} $(tr "\0" " " < $p/cmdline 2>/dev/null)"; done'
docker exec task-<id8> kill -KILL <pid>
```

## A card is stuck in a column

Every card has one status line, made from live state — the tasks on it, the
question open on it, its place in the line to merge — never from a setting
(`apps/console/src/lib/card-status.ts`). What needs a person comes first.

| Status line | What it means | Where the reason is |
|---|---|---|
| Waiting for your answer | A bot asked | **Needs you**, or the question's comment on GitHub |
| Could not finish · needs you · Review failed · needs you | The last task failed and nothing ran it again | Its **Needs you** card, and the bot's thread |
| Stopped after N rounds · needs you | Reviews did not converge within `maxRounds` (`config/review.yaml`) | Its **Needs you** card, which quotes the last request for changes; the pull request: a person decides |
| Waiting for `<seat>` · busy with #N · 32 min | Every slot of the seat that staffs its stage (`bots.max_tasks`, Crew → tasks at once) is taken by the queued or running tasks it names; a task paused on a person's answer takes none. Since when: when the seat turned it away (a `stage.waiting_on_seat` event), or when its row or last task last changed | The task it names; or raise the seat's tasks at once on Crew |
| Not started · `<seat>` is free · starts within a minute | Its seat turned it away while full and has room now; it starts within about a minute (`StageRunner`) | Nothing to do; if it turns to Stuck, the bridge log's `stages,` lines |
| Not started · `<seat>` is free · next sweep in 24 min | The seat has room and nothing tried it since: a webhook that never came, or a task that was stopped or failed. The hourly stage sweep starts it | The bridge log; Start it now from its Needs you card once it is stuck |
| Next up · `<builder>` is free | Ready to build and first in line; the dispatcher leases it on its next look | The bridge log's dispatch lines |
| Waiting its turn, after #N | Its seat has room, and the cards before it in line take it | The card it names |
| Waiting for #N to let go of `<path>` | Another change in flight holds a file it declared (`paths:` in `.github/openadlc.yml`) | That card |
| Waiting: `<repo>` builds 1 at a time · busy with #N (waiting for your answer) | The repository's concurrency is reached. A build paused on a person counts, and its card says "Waiting for your answer · holds `<repo>`'s build slot" | Answer that build's question; or Settings → Repositories |
| Leased to `<builder>` · its build hasn’t started · paused after its task ended · held for pull request #N · held by merged #N until its verification ends · its build ended, waiting for its pull request | In Build, its own issue holds a lease with nothing running under it, and it was not sent back from Review (that card reads "Sent back", above), and the dispatcher never leases an issue a lease holds: the lease's state says what it waits for (`leased`, `paused`, `in_task` with or without its pull request). Since when: the lease's last change, or the card's, whichever is later. Never stuck for it, so Needs you has no Start it now for it | With no pull request, a lease is let go by the idle-lease check a quarter of an hour after its build failed or stopped (or was never started), and one whose build finished when it runs out; a paused one by the reconciler; one for a pull request when it closes, or once its merge's verification ends |
| Sent back · no builder round has started on #P, with "Sent back: `<check › step>`" or "`<lead>` asked for changes: …" under the title | In Build, its lease holds its open pull request #P, which was sent back from Review (the newest stage move into Build says why), and no patch round is running, waiting or asking on it. The reason line stays while a round runs; hover it for the whole reason | Nothing yet; after three minutes it turns Stuck (below) |
| Waiting for `<builder>` · running `implement` on #N · since 10:42 | A sent-back card whose patch round the builder turned away while busy (`patch.round_waiting`). It starts when the builder has room, and is never stuck while it waits | The task it names |
| Stuck · no builder round has started on #P | Sent back, with no round running, waiting or asking for three minutes (`STUCK_AFTER_MS`), and no `needs-human` or `do:human`. **Needs you** has "No builder round has started on #P for N min", quoting the reason, unless a failed round of its own is there with Try again. The lease still holds the pull request, so the dispatcher will never start it ([ADR 0046](adr/0046-a-sent-back-card-is-read-from-its-newest-move-and-its-patch-wait.md)) | That item's **Start the builder round**, which opens the next patch round on its branch and says "Started patch round N on #P", or that it waits for the builder; at `maxRounds` it starts none, and the pull request says a person decides. Then the builder's thread and the bridge log's `no builder round started` line |
| Waiting for a host with room (4 of 4 running) | Nothing else holds it: its seat has room and it is first in line, but the live hosts run all the tasks they have room for (each host's `OPENADLC_HOST_CAPACITY_TASKS`; a paused task with its computer kept counts). Not stuck while they are full | The tasks running; or give a host more with `OPENADLC_HOST_CAPACITY_TASKS` |
| Waiting for `<seat>` · paused on Crew · Waiting: `<seat>` cannot sign in to GitHub | Its seat is paused, or a check holds it back | Crew; the check's card in **Needs you** |
| Held at the spending cap · Nobody staffs `<stage>` · `<stage>` is left to a person in `<repo>` | The month's cap stops new work; no bot has the role; the repository's stage mode is `untouched` | Settings → Spending limits; Crew; Settings → Repositories |
| Stuck · `<seat>` is free and nothing started it | It has waited three minutes (`STUCK_AFTER_MS` in `apps/bridge/src/waiting.ts`) with its seat free and nothing started. Its dot is the alarm colour and still, and **Needs you** has a system card, "Nothing has started #N for … min, and `<seat>` is free", which says why and goes once the work starts | That card's **Start it now** (the stage sweep for intake and design, a dispatch for a build); then the seat's thread and the bridge log |
| Waiting for intake · Waiting for a design pass | From a bridge older than the waiting reasons: nobody is on it yet | The hourly stage sweep; the bridge log |
| Not ready to build yet | No `start:now` label | The issue's labels |
| Waiting for triage | Sent back: it lacks a priority, an area, one `do:` label, one of its four sections or an expected path, or three builds ran and produced no pull request. Only builds that started and ended on their own count: a lease the bridge refused, one whose task never started, and a build that was stopped (by a person, or by its host going away) do not. Once the issue says what it wants, take `needs-triage` off and put `start:now` back: it gets three fresh attempts | The issue, and its "Not routable yet" comment |
| Waiting on #N (what #N is doing) | A dependency named in the issue has not shipped; in brackets, what is happening on it now: its bot and step, "waiting for your answer", what it waits for itself | That issue |
| Next up · Waiting its turn (no time after it) | From a bridge older than the waiting reasons: routable, and no builder has taken it | The bridge log's dispatch lines |
| Waiting: the dispatcher isn’t running | Routable, but the bridge was started without `OPENADLC_DISPATCH_IN_BRIDGE=1`, so nothing leases it | The `dispatcher` card on the board; see [Stopping new work while you look](#stopping-new-work-while-you-look) |
| Approved · 2nd in line to merge · Catching up with main… | The merge line | A `repo-rules` card, if nothing lands |
| Approved · waiting for you to merge it | Only a person can land it | Its **Needs you** card says why; see [A green pull request waits for a person](#a-green-pull-request-waits-for-a-person) |
| Checks running before it merges | CI on its head, or the merge line held at the GitHub Actions minutes cap | The pull request's checks; Costs, and [the cap](#a-pull-request-waits-on-github-actions-minutes-this-month-reached-the-cap) |
| Waiting for the reviewers | A review seat asked has not posted on this diff | The pull request, and the reviewer's thread |
| Live on testing · waiting for production | The production environment's required reviewer, or its soak timer | The repository's deployments page; Settings → Repositories |
| Live on testing · waiting for its smoke | Its repository's rules name no production deploy (`production: on: none`), so testing is as far as it goes: the smoke on testing passing moves it to Done, and a red one sends it back to build | The smoke run on the repository's Actions page; the bridge log's `shipped on testing` line, or the deploy sweep's |
| Waiting until `<repo>` is resumed | The repository is paused | Settings → Pause work |
| Merged · waiting to deploy | No `deployed:testing` yet, in a repository that has a testing deploy | Settings → Repositories: how it ships, and where the rules came from; the bridge log's `dispatched deploy-testing` or `not dispatched` line |
| No merge to deploy · move it to Done by hand | In Ship, and its issue records no pull request, in a repository that has a testing deploy: no deploy carries it, and nothing that finishes a merge moves it. Move it to Done once its change has shipped, or back to the stage its work is in | The deploy sweep's `is merged with no pull request recorded` line |
| Merged · ships with the next release | The repository ships by release (`testing: on: release`): no deploy is coming, and the card goes to Done when a published release, not a draft or a prerelease, contains its merge | Settings → Repositories → Ships by release; the deploy sweep's `in Ship until a published release contains` line; the `ships-by-release` card, when the app is not subscribed to Release events |
| Abandoned … (in Done) | Closed without merging: it is labelled `openadlc:abandoned`, nothing shipped, and it is not in "N this week" | The issue on GitHub; see [Closed, but still on the board or in Needs you](#closed-but-still-on-the-board-or-in-needs-you) |

A repository whose delivery rules say `testing: on: none` does not sit on that
line. That is set in its `.github/openadlc.yml` or, without that file, by
Settings → Repositories → Testing deploy (**No testing deploy**, or
**Automatic** with no `deploy-testing` workflow). The deploy sweep moves its
`adlc:merged` issues to Done and starts no SRE task. With the file present,
the Settings choice is not read: change the file by a pull request. Settings →
Repositories shows which source the rules came from. OpenADLC does not read
the `OPENADLC_DEPLOY_TESTING` Actions variable.
In a repository that does have a testing deploy, a closed issue stays in Ship:
GitHub closes the issue at `Closes #N` before the deploy has run. One whose
`deploy-testing` run was skipped, or ran no job, goes to Done all the same:
that merge had nothing to deploy, and shipped by merging. So does an older
merge the newest one's skipped run carries, whether or not a deploy of its own
was ever dispatched. One whose issue records no pull request stays, and its
card says to move it to Done by hand: OpenADLC cannot tell what merged for it,
so no deploy says it shipped. Where merging ships, the sweep moves it with the
rest.

A repository whose rules say `production: on: none` deploys to testing and
stops there. Its card is labelled `deployed:testing` once the deploy is live,
and goes to Done when the smoke on testing passes for the commit that carried
it, with every other pull request that commit carried: each one merged since
what testing served before. A card sent back after its merge stays where its
work is. One left in Ship after a green smoke, because its move failed or an
older bridge heard the smoke, is moved by the deploy sweep, for the
repository's newest green smoke. A smoke whose delivery never reached the
bridge, because it was down or restarting, is one GitHub records as failed,
and a bridge with the OpenADLC app has GitHub send it again when it starts and
on every reconcile.
One whose smoke never ran, or skipped, stays in Ship: turn the smoke on, or
move it to Done by hand.

A merge moves every issue the pull request finishes: the one its branch was cut
for (`agent/<bot>/<issue>-…`) and each one it closes, as GitHub lists them — a
`Closes`, `Fixes` or `Resolves #N` in its body, or an issue linked in its
sidebar. So a pull request from any branch moves its issue. An issue is moved
only when OpenADLC already tracks it and it is not labelled `openadlc:ignore`,
the branch's own included; the bridge log says `closes …, which OpenADLC does
not track`, `not moved: …` or `was not moved to …` for the rest. The pull request is recorded on each one
moved, which is how the deploys after the merge label it and production moves
it to Done. When GitHub cannot list them, the bridge log says `GitHub could not
say which issues … closes, so they were read from its body`, and the body's keywords outside code and quotes are used
instead, on a pull request into the default branch only. An issue left in its
old column after a merge was named in none of these; move it by hand.

The dispatcher logs why it passed work over: a builder that cannot sign in, one
whose signing key GitHub does not know in a repository that requires signed
commits (`apps/dispatcher/src/hold.ts`), paths that overlap work in flight, or
the month's spend at its cap. An overlap says whether it holds because the
other change is being built (`, being built`) or because the path is exclusive
(`, an exclusive path in review`); a shared path never holds anything, and the
repository's `paths:` in `.github/openadlc.yml` says which are which (see
[configuration](configuration.md)). A stage whose bot could not be started says why:

```bash
grep 'dispatch, for' "$(openadlc logs bridge)" | tail -n 20    # leased or skipped, and why
grep 'not staffed for' "$(openadlc logs bridge)" | tail -n 5   # why a stage's bot did not start
```

Every staffed stage is swept hourly, and a builder that failed before opening a
pull request has its lease let go after fifteen minutes. A lease a question paused
is let go when its task ends, or put back to wait for its pull request when one is
open or the task finished; the reconciler sweeps any left paused with no task
still going under it. A question still open on a task that has already ended is
closed then, since answering it would resume nothing. To sweep now:

```bash
SECRET="$(cat "${OPENADLC_HOME:-$HOME/.openadlc}/secrets/internal-api-secret.secret")"
curl -X POST -H "x-openadlc-internal-secret: $SECRET" \
  http://127.0.0.1:47311/internal/schedule/stages   # or reconcile, merge, deploy
```

## Closed, but still on the board or in Needs you

An issue closed on GitHub without its change merging goes to Done, labelled
`openadlc:abandoned`, and its card says "Abandoned". That covers an issue a
person closed, one a Projects board closed, and one in Review whose own pull
request a person closed unmerged; the bridge then closes that issue as not
planned, with a comment saying why and what each way back does. Reopening the
pull request brings both back, to Review; reopening only the issue brings the
card back to Build, for a new pull request. The lease is let
go, every task still going on the issue or its pull request is stopped (`its
issue was closed without merging`) but a deploy task and the closing account's
own, it is left out of Insights' merges, and its Needs you cards clear: its
questions, failed tasks, review stalls, send-backs and held merges. A review
stall on a pull request GitHub says is closed clears too, within ten minutes
(`ClosedSubjects`), even when the board has no row for its issue. See
[architecture](architecture.md#closing-without-merging).

When a closed card is still in its old column:

- **A merge closed it.** GitHub closes an issue at the merge that says
  `Closes #N`, and the merge's delivery is what moves the card to Ship or
  Done. If the issue's own pull request merged, or GitHub's timeline says a
  merged pull request or a commit closed it, it is not abandoned; with that
  delivery missed, the reconciler moves it within 15 minutes (a commit with no
  pull request here to Done, without the label). One taken for abandoned
  before its merge was handled loses the label when the merge is.
- **GitHub could not be asked.** Whether it merged is read from GitHub, and a
  read that fails moves nothing. The reconcile report says `whether it merged
  could not be read from GitHub; kept until GitHub answers`.
- **The label could not be put on.** The bridge log says `closed without a
  merge, and was left in <stage>` and why. On a repository set up before the
  label existed, the app makes it first; without an app key it cannot, and the
  fix is Settings → Repositories → set up again. Then reconcile.
- **It is labelled `openadlc:ignore`.** Nothing moves it.
- **Its pull request was closed, and the issue was not.** Only a person's
  close of the pull request the card names, with the card in Review, takes the
  issue along. Closing an older round's draft after a send-back, closing it
  while the card is in Build, and a crew account's or an app's close leave the
  issue where it is: close the issue itself.

An issue that waits on an abandoned one under `## Dependencies` stays
`blocked`, and Needs you has a card: "#N waits on #M, which was closed without
merging". Drop or change #M in #N's Dependencies, or reopen #M, and the card
goes; the dispatcher then unblocks #N as usual.

An issue that waits on one labelled `openadlc:ignore` waits until GitHub says
that issue closed as completed. Its card says "Waiting on #18 (ignored, open)"
or "(ignored, closed as not planned)", not "(not on the board)".
- **Closed as not planned**, or for any other reason, it never counts: drop it
  from the waiting issue's Dependencies.
- **Closed as completed**, the dispatcher's next pass unblocks the waiting
  issue. Its other holds, such as `needs-human`, stay.
- **Closed before an upgrade**, reconcile looks it up and records it within a
  pass.

See [ADR 0020](adr/0020-an-ignored-dependency-counts-once-closed-as-completed.md).

Reopening the issue takes the label off and brings the card back to the stage
its label names, or to the stage it was abandoned from, or to Build; to Build
rather than Review while its pull request stays closed. A card moved out of
Done from the board reopens the issue and stays where it was moved.

```bash
grep -E 'closed without a merge|was reopened' "$(openadlc logs bridge)" | tail -n 20
```

## An issue stays `blocked` after what it waits for merged

The dispatcher takes `blocked` off, and leases the issue, once every issue
under its `## Dependencies` counts as shipped. What counts depends on the
repository the **dependency** is in, not the waiting issue's:

| The dependency's repository | The dependency counts once it is |
|---|---|
| Deploys to testing (`testing.on: merge`) | In Done, or in Ship (Merged) with `deployed:testing` |
| Ships by release (`testing.on: release`) | In Done, or in Ship (Merged): the merge into the default branch is enough |
| Deploys nothing (`testing.on: none`) | In Done, which a merge moves it to |
| Any | Never when it is labelled `openadlc:abandoned`; one labelled `openadlc:ignore` only once GitHub says it closed as completed |

In a repository that ships by release, a merged dependency's card still stays
in Ship until a release contains it; only what waits on it may start sooner
([ADR 0040](adr/0040-a-merged-dependency-counts-where-the-repository-ships-by-release.md)).
The board's "Waiting on", stacking, intake's hand-off and the dispatcher all
read the same rule.

If it still waits on a merged dependency in a repository that ships by
release, the bridge could not read that repository's rules: a failed read
counts as not shipping by release, which only waits longer. Settings →
Repositories says where its rules came from and why a file was not used; the
next pass after a read that works unblocks it.

A `blocked` issue whose Dependencies list nothing, or that has no
Dependencies section, is unblocked on the dispatcher's next pass, unless it
is labelled `openadlc:ignore`. The audit says `issue.unblocked` with no
dependencies. To hold an issue for a person, put `needs-human` on it, not
`blocked`.

## Work moves slowly: reading Insights

**Insights** (`/insights`, `GET /v1/insights?repo=&days=7|30`) says, for each
repository or all of them, over the last 7 or 30 days:

- **Merged** and per day, and the median time from a request (or an issue's
  first stage) to its merge.
- **Time in each stage** at the median — intake, design, build, review, and the
  merge line — over the stays that ended in the period. The stage that
  dominates is where to look.
- **What work waited on**: each file an issue waited on because another issue
  in flight touched it, how many builds it held up and for how long, split by
  why (a file only one change may touch at a time, or one being built). A file
  that held up three or more builds is suggested for splitting — a Makefile
  into `mk/*.mk`, a README into per-feature pages — so each change adds a file
  rather than editing a shared one.
- **Conflicts at merge** — resolved with the lead re-checking, reviewed again in
  full, or sent back to build — and **send-backs** by the stage they left.
- **Builds at once**: the most at one moment, and the average while any ran. A
  maximum of 1 with work waiting is a repository whose `concurrency`, or whose
  files, keep it to one build.
- **Input tokens per implement task**, by the UTC week a task started, for
  the current week and the 11 before it whatever the period: the number of
  completed implement tasks (billed, subscription and mixed apart when more
  than one kind ran) and their p25, median and p75 input tokens, cache reads
  and writes included. A week under 5 tasks shows its count and no figure. To
  compare the weeks before and after one change, run
  [the runbook's query](runbooks/compare-implement-input-tokens.md).

Waiting and conflicts are read from the `overlap.*` and `conflict.*` events the
dispatcher and the merge line write; an install older than them shows none.

## A pull request conflicts with main, or waits on another one

A branch that conflicts with the base at the front of the merge line leaves
the line and gets a **resolution round**. The pull request says which files
conflict, and the builder resolves only those (`resolve-conflict`). It does not
go back to Build.

- **Only the lead reviewed it again.** Every conflicted file was shared:
  `paths.shared` in `.github/openadlc.yml`, or the defaults (`README*`,
  `CHANGELOG*`, `docs/**/index*`, `.gitignore`, and others). The other
  approvals stand for the new head, but the lead's does not: the pull request
  waits in review, with `review-gate` pending, until the lead approves the
  resolution head itself. To have a file always reviewed in full after a
  conflict, leave it out of `paths.shared`.
- **Every reviewer was asked again.** A conflicted file is not shared; or it
  is one that can decide how CI runs (the Makefile, a `package.json`, a
  `tsconfig*.json`, anything under `.github/`) or `AGENTS.md`, which are
  always reviewed in full whatever `paths.shared` says; or
  `.github/openadlc.yml` could not be read or does not parse; or the
  resolution changed something beyond the conflicted files and what the base
  brought, as the base has it, such as a file the pull request already
  changed; or GitHub could not compare the two heads. The
  `conflict.sent_back` event says which (`why`).
- **It went back to Build after all.** No builder held the issue's lease, or
  GitHub's comparison could not name the conflicted files. The round falls back
  to the whole send-back and records `conflict.sent_back` with the reason.

An issue whose one unshipped dependency is in review is **stacked**: it is
built from that pull request's branch rather than waiting. Its card then
behaves like this:

- **It was approved, but does not join the line.** It waits for the
  dependency to merge, however long it stays in review; the bridge log says
  `waits for #N, which it was built on, to merge`. While the bridge cannot
  read what it was built on (the `stacks` table), it waits too, and the log
  says `whether it was built on another pull request could not be read`; the
  gate sweep asks again every ten minutes. The line then brings it up to date, and its approvals stand
  for the merge commit the line made, and for no other push.
- **Its update conflicted, and it was reviewed again.** The line's own merge
  of the base conflicted, so it made nothing and the pull request got a
  resolution round like any other. The builder's resolution is reviewed as
  that round says (above): by the lead alone, or by every reviewer again.
- **It is held (`openadlc:paused`) with a note.** The dependency was sent back
  to build, so what it was built on is changing. It goes on by itself once the
  dependency is approved again (its gate green on its new head) or merges:
  the issue and its timeline say `Let go`, and its reviews start on that
  sweep. If the dependency's change touched files this one changes, its
  builder first brings it up to date with a patch round. While it waits on
  the dependency, the gate sweep says once that its reviews wait for the hold,
  rather than trying them every ten minutes. To let it go sooner, resume it
  from its card, or cancel it and let it be built again from main.
- **It is held for a person, with a card in Needs you.** Its builder could
  not take the patch round (the card says why), or the dependency **was
  closed without merging**: its commits are in this branch and will not land.
  Bring the branch up to date yourself and press Resume, resume it once that
  work lands another way, or cancel it and redo it from main. A dependency
  reopened and approved lets it go by itself; one that merged is never a
  reason to hold it.
- **Turning it off.** Set `stacking: false` in the repository's
  `.github/openadlc.yml`; the issue then waits for its dependency to ship, as
  before.

```bash
grep -E 'resolution round|waits for #|stacked on|let go|held for a person|once the hold goes' "$(openadlc logs bridge)" | tail -n 20
```

## The send-back says the round is waiting for the builder

A patch round is the builder's next round on a pull request. Something sent the pull request back to Build: CI went red after the lead approved, the lead or a person asked for changes, a person wrote to the builder, or a person moved the card from Review to Build. The round could not start, for one of two reasons:

- The builder was running all the tasks it may at once (Crew → tasks at once), often the next issue the dispatcher had just leased it.
- Every host was running all the tasks it has room for.

The comment ends **This round is waiting for the builder:** _builder_ is running `implement` on #N (or is waiting for a host). Work the builder is doing in another repository is said only as "other work": the comment is on this repository, and its readers may not have access to the other one. Look at Crew → tasks for what it is. It is not a failure, and nothing is lost:

- The card is in Build, and the round waits on the builder's seat. The wait is recorded as a `patch.round_waiting` event, so a bridge restart keeps it.
- The round starts as soon as the builder has room. That is either when the task the comment names ends, or within a minute of a seat or a host freeing up some other way. The issue then says **Review round N started**, with how long it waited.
- The wait ends without a round if a patch round opens on the pull request some other way, if the card leaves Build, or if the pull request closes.

If it waits longer than you expected, look at what the comment names:

- If the builder is busy with a long build, let it finish, or raise the builder's tasks at once on Crew.
- If every host is full, give a host more room with `OPENADLC_HOST_CAPACITY_TASKS`.

The bridge log says each step:

```bash
grep -E 'patch round' "$(openadlc logs bridge)" | tail -n 20
```

## No review starts while the builder's round waits on a question

When the builder's round on a pull request pauses on a question, no review starts on that pull request for **15 minutes after it paused**. This applies to any question: a path request, a cost cap, or anything else. The round is usually answered within minutes and then pushes. A review started in that gap would review a head that is about to be replaced. On 2026-11-10 that happened: the lead reviewed a head that a fix replaced eight minutes later (ADR 0051).

The bridge log says it once for the round:

```
[bridge] <repo>#<pr>: the gate waits on <seat>, not asked yet: the builder's patch round on <repo>#<pr> is paused on a question; the review seats are asked on the head it leaves when it ends, or at HH:MM UTC if it is still waiting
```

The seats are asked in one of two ways:

- **The round ends** (done, failed or stopped). The seats are asked on the head it left, as when any builder round ends.
- **It is still waiting at HH:MM UTC.** The 15 minutes are up, so the seats are asked once on the head it left. The bridge log says `still paused on a question after 15 minutes; its review seats are asked`. A question left for days does not hold the reviews for days.

The window is one constant in code (`PAUSED_BUILDER_HOLD_MS`) and has no setting. A queued or running round holds the reviews for as long as it works, as before. A bridge restart keeps the hold: the pause is recorded as `review.pause_held` and its lapse as `review.pause_hold_lapsed`. A lapse that came due while the bridge was down asks the seats at start.

```bash
grep -E 'paused on a question' "$(openadlc logs bridge)" | tail -n 20
```

## An approved plan change waits on another issue

A builder that asks to add paths to its lease (`plan_change`) and is approved
while other work holds an overlapping path stays paused, and its question
stays open ([development.md](development.md#plan-changes)). Work holds a path
when it is another active lease (its declared paths), an issue whose build or
patch round is queued, running or paused (its declared and changed paths), or
an open pull request (the files it changes); an issue in build only waiting
its turn holds nothing, even after a failed build.
Needs you shows it as waiting, not as the question again: "The builder (…)
waits for #71 to let go of the approved paths", naming who approved it, the
paths, and each issue that holds them with its pull request, with a button to
open it. Its face has nothing that answers it; **Refuse** is under **Show
more**, and drops the change and stops the task, beside **Turn off approve
all** while approve all is on for the issue. The bot's thread and the item
view offer only **Refuse** on it too. Its card on the board says the same:
"Approved · waits for #71 to let go of the paths".

- **It goes on by itself.** When that work merges, closes or lets go of the
  paths, the paths are added and the task resumes, and the card goes with its
  question. Nothing needs pressing.
- **What it waits on waits on you.** When the holder has its own card in Needs
  you (a question, a failed task, a stalled review), the waiting card says so:
  settle that one, and this one follows.
- **Two wait on each other.** When each holds a path the other asked for, both
  cards say neither goes on: refuse one of the changes, or edit one issue's
  Expected paths.
- **The paths were free, but adding them failed.** The builder is not
  connected to GitHub, say. The card is the question again, "The paths …
  approved could not be added", with the reason and **Approve** and
  **Refuse** on its face; the thread says so once for each reason. Fix what
  it says, then **Approve** again, or let the next work that ends try it.
- **Approving again posts nothing.** An `Approve` on GitHub tries again at
  once: it is granted if the paths are free, and while the same issues hold
  them it changes nothing and writes nothing on the issue. The issue is told
  again only when what it waits on changes, and two approvals at once tell
  it once.

```bash
grep -E 'could not apply the plan change' "$(openadlc logs bridge)" | tail -n 20
```

## A green pull request waits for a person

At the front of the line, up to date with its base and green, a pull request
OpenADLC does not merge waits for a person. Its **Needs you** card, the merge
line's detail ("OpenADLC did not, because …") and a comment on the pull request
say why, in `mergeDecision`'s words (`apps/bridge/src/automation.ts`). When the
reason is GitHub's — it will not land the pull request as it stands — the
words say what holds it, from what the merge already read and, when GitHub
says only `blocked`, from the rules GitHub applies to the base branch
(`GET /repos/<repo>/rules/branches/<base>`) and, when those require signed
commits, the pull request's commits as GitHub verified them (the first 250,
as many as GitHub lists). Those are read only then, a few seconds each at
most, and a read that fails leaves the words as they were for that head, so a
GitHub blip posts no new comment. The words change nothing about what lands:
a pull request GitHub does not call `clean`, `unstable` or `has_hooks` does
not. While GitHub says `unknown`, as it does for a moment after each push or
update of the base, the line says nothing and leaves its detail as it was;
it reads the pull request again on its next pass, and says what GitHub
worked out only when that is a new reason. After ten minutes of `unknown` at
one head it says so, once, as below.

| It says | What it means | What to do |
|---|---|---|
| its commits are not signed (`abc1234`, `def5678`), and main requires signed commits | A ruleset on the base requires signed commits, and these carry no signature. `not verified as signed (abc1234: unknown key)` is a signature GitHub cannot tie to the author's account | Sign them and push again. GitHub signs a commit made in its web editor, or through its API as a GitHub App, but not one made through its API with a person's or a bot account's token. Or have the crew build it: each bot signs with its own key. A stacked pull request's bridge commit, which the merge line writes after its dependency is squash-merged, is written as the app; with no app it is not written, and the base is merged in plainly ([ADR 0065](adr/0065-the-line-writes-a-bridge-commit-as-the-app-and-only-for-the-pull-request-it-stacked.md)). One written unsigned before that (`Mark #N's squashed work … as in main`) cannot be repaired in place, since the branch cannot be force-pushed: rebuild the pull request from the base |
| main requires `<check>` to pass, and it has not reported on the head · has not passed on the head | A check the base's rulesets require has no check run or status of that name on the head, or none that passed | Run what reports it, or take it out of the ruleset; for one that has not passed, its run says why |
| `<check>` failed on the head | A check or status besides `ci` and `review-gate` is red | Its run says why |
| `@<login>` still asks for changes | A request for changes stands from someone who can write. GitHub holds the merge for it from an advisory seat too, though OpenADLC waits only on the lead and blocking seats | They approve, or someone with write access dismisses that review |
| main requires a code owner's approval, and `@<login>` is asked for a review on GitHub and has not given one · main requires N approving reviews, and it has M | The base's pull request rule is not met | The person asked reviews it; for approvals, as many people who can write approve it as the rule asks |
| it conflicts with main | GitHub's `dirty` | Merge main into its branch and resolve the conflict |
| it is behind main, and main requires a branch to be up to date | GitHub's `behind` | Update it from main |
| GitHub has not yet worked out whether it can be merged | GitHub has said `unknown` at this head for ten minutes; it usually works it out within seconds of a push | Nothing, usually: the line reads it again on each pass. If it stays, the merge box on the pull request's GitHub page says whether it can merge |
| GitHub says it is blocked, most likely by the newest run of ci on the head: a skipped ci (after approval) that a label change started | `ci` passed on the head, and then a label change (`needs-human` taken off, say) started a run of the repository's `ci.yml` that skipped its job. GitHub lists that skipped job under the raw text of its name expression, ending in `|| 'ci (after approval)'`, because it never evaluates a skipped job's name. GitHub counts the newest run of the workflow on the head, so it waits for a `ci` that is not coming. OpenADLC's templates before [ADR 0075](adr/0075-a-label-change-copies-the-heads-earlier-ci-result.md) did this; the current one reports the head's earlier `ci` again instead | Put `adlc:ci` on the pull request (taking it off first if it is on), or push a new commit: either runs `ci` on the head again. To stop it happening, bring the workflow up to date: Settings → Repositories offers the current template in place of an earlier one nobody changed (`openadlc github apply`). A person may also merge it from its card |
| GitHub says it is blocked, and did not say why | Nothing OpenADLC read explains it. It names what the rules also require that it did not check (every conversation resolved, a code owner's approval, a deployment), or says no ruleset applies to the base, which leaves a branch protection rule (Settings → Branches), which only an admin can read | The merge box on the pull request's GitHub page lists what is missing |

### Deciding a held merge from the console

The card reads "Pull request #N is held for a person: merge it, leave it, or
discuss it". It says why it waits for a person, in `mergeDecision`'s words, and
under each button what that button does next.

- **Merge** shows a one-time code. Approve it on GitHub as the account you
  linked in Settings → Your GitHub account. OpenADLC then merges the head the
  card showed (squashed, as the merge line merges) *as you*, from that account,
  with a token it uses once and revokes
  ([security](security.md#a-persons-sign-off)). The app never merges on your
  say. GitHub's branch rules still apply. If GitHub refuses, the card shows
  GitHub's reason, nothing changes, and `pull.person_merge_failed` records it.
- **Leave it** takes the card off Needs you for everyone it is shown to. It
  comes back when the pull request gets a new commit, a new review, or a new
  reason it is held. Nothing on GitHub changes.
- **Discuss** sends your message to the lead reviewer, or the builder, who
  answers on the pull request. It stays held.
- **Open on GitHub** is always there.

**Merge is offered only over a hold a person may decide.** Those holds are:
- `needs-human` or `openadlc:paused`;
- a stale branch (GitHub's `behind`), or `blocked` with no cause OpenADLC can name;
- a crew pull request with no issue or no lease;
- a change to how CI runs that a person merges here;
- an approval whose signature nothing here can check;
- the merge line's own holds: auto-merge off, GitHub not read in full, or the app with no token.

There is no Merge in these cases, and the card says why:
- a required check (`ci`, `review-gate` or any other red check);
- a missing crew review, or a request for changes;
- an approval whose signature fails a check that can run;
- files outside a crew lease, a conflict, or a draft;
- anything that could not be read.

**Merge never stands in for a named person's approval.** While a Human-review
approval is awaited on the pull request, the card says it waits for that
person's approval, which is decided on its own card
([below](#a-pull-request-the-lead-approved-waits-for-a-person-under-human-review)).

The stored reason is only the first rule `mergeDecision` refused on. When you
press Merge, and again once you approve the code, the bridge rechecks every
rule on the current head (`mergeBlockers`, `apps/bridge/src/automation.ts`).
It refuses with what it found (`pull.person_merge_refused`), and the card
offers no Merge on that head again. Merge is also refused:
- when your linked account cannot write to the repository ("@you cannot merge
  in … (GitHub says read)"), even if the route is called directly;
- with "reload" when the pull request moved since you looked.

A merge that lands writes `pull.person_merged`. The board card says "Approved ·
waiting for you to merge it" only when you can merge it from Needs you, and
otherwise "Approved · held for a person to merge".

```bash
grep -E 'pull.person_merge|attention.left' "$(openadlc logs bridge)" | tail -n 20
```

## A pull request the lead approved waits for a person under Human review

A crew pull request that changes a path `AGENTS.md`'s `## Human review`
names someone for waits on that person's approval of its head after the lead
approves it: `review-gate` reads `waiting on @<login>`. A crew branch's CI runs
only once the merge line asks for it, so such a pull request never reaches the
front of the line green, and the card above never comes. Instead, once the
lead's approval counts, **Needs you** shows one card per pull request and
person, "Pull request #N waits for @<login>'s approval". The card names the
Human review paths that name them, and its **Review it on GitHub** button opens
the pull request's files. The issue's board card says the same: `Approved ·
waiting for @<login>'s approval`.

Approving the head on GitHub clears it, and so does a request for changes, as
the review delivery arrives. It also goes when the pull request merges or
closes, when the issue leaves Review, or when a new review round opens on a
new diff. In that last case the next card comes when the lead approves the
new head. If an approval the person gave stops counting on a new diff, the
"needs @<login>'s approval again" card replaces this one; you never get both.
The board card does not say `Approved` for an approval asked again, since the
lead may not have approved the new diff yet.
The bridge records the wait where the gate is settled (`review.person_awaited`,
once per head), on a review delivery and on the gate sweep, so a pull request
already waiting gets its card on the next sweep.

### Deciding it from the console

The card leads with the item's number and whole title, which wrap rather
than being cut. The line under the title says whose approval it waits for:
"Waits for your approval", or "Waits for @<login>'s approval" (with "again"
when an approval is asked for again). The bridge's longer headline is kept
for push notifications. The card describes the decision, so you can make it
without opening GitHub. It shows:
- **What it does**, from the issue's Outcome;
- **Why you are asked**, the paths and the Human review rule that names you.
  On a card that waits on someone else this reads **Why it waits**, and names
  the person as "they", so the card names them once, in the line under the
  title;
- **What the reviewers found**, each crew review on the head, with a link to it and to the diff.

The crew's reviews are recorded with the wait. A wait recorded before this
change shows **Read the reviews on GitHub** instead.

Under Approve and Reject is what each does next. Discuss is a plain button
with one line under it, "Ask the lead reviewer or the builder."; what it does
in full is at the top of the box it opens. **Review it on GitHub** comes after
the card's own buttons, and is never the main one.

- **Approve** shows a one-time code. Approve it on GitHub as the account you
  linked in Settings → Your GitHub account, and OpenADLC posts *your own*
  approving review of the head the card showed, from that account, with a
  token it uses once and revokes
  ([security](security.md#a-persons-sign-off)). It counts exactly as a review
  you submit on GitHub, and once CI passes the merge line merges it. The card
  goes when GitHub's review delivery arrives. A code approved as another
  account posts nothing.
- **Reject** asks for a reason, and stays disabled until you write one.
  OpenADLC says the reason on the pull request, then sends the pull request
  back to Build with your reason as the finding, as a request for changes on
  GitHub does. The lead reviews the fix, and you are asked again on the new
  head. A second Reject of a head that went back is refused. If it could not
  go back (no builder holds the branch, or the review loop stopped for a
  person), the card says why: your reason is already on the pull request, and
  you can Reject again once that is fixed, or request changes on GitHub.
- **Sign off** takes Approve's place on your own pull request. GitHub takes
  no approval from a pull request's author, so without it a pull request you
  opened on a path named for you never passed `review-gate`. You approve a
  one-time code as your linked account, as for Approve. OpenADLC then records
  your sign-off of that head instead of posting a review; nothing appears on
  the pull request. It needs Approves on for you in Settings → People.
  `review-gate` passes at the next gate sweep, within minutes. A push with a
  new diff asks you again. On a person's pull request that someone else
  opened, the card has no Approve: the person named approves it on GitHub
  ([ADR 0063](adr/0063-an-author-who-is-the-named-person-signs-off-in-the-console.md)).
- **Discuss** opens a message box addressed to the lead reviewer, or to the
  builder if you pick it. The message goes on the pull request and starts that
  role's work to answer it. The decision stays open.

Approve and Reject are only there for the person the card waits on, as the
bridge reads it from the account you linked: your linked account id must be
the named login's. Anyone else sees the description, **Remind @<login>** and
Discuss, in that order, and finds the card under Waiting on others, not
counted. The bridge
refuses Approve and Reject from anyone else even when they are called
directly. If you have not linked an account, the card says so and links to
Settings → Your GitHub account.

If the pull request moved to a new head while the card was open, Approve and
Reject are refused with "reload". Nothing is posted; reload and decide on the
new head. Each decision writes an audit row: `pull.human_review_approved`,
`pull.human_review_signed_off`, `pull.human_review_rejected` or
`pull.human_review_discussed`.

An Approve or Sign off that OpenADLC refuses writes
`pull.human_review_approval_refused`, under the same `repo#pr` target. It
records who pressed it, the head they saw, and the message they were shown.
Its `reason` says why the press did not count:
- `not_linked`: no GitHub account is linked;
- `not_awaited`: the linked account is not the person the card waits on;
- `not_waiting`: the pull request no longer waits on them;
- `not_open`: the pull request is closed;
- `head_moved`: the pull request moved, before or during the sign-in (`movedTo`);
- `on_github`: the person did not open their own pull request and approves it
  on GitHub;
- `approves_off`: Approves is off for them in People;
- `other_account`: the code was approved by another account than the linked one;
- `crew_account`: the code was approved by a crew account;
- `author_changed`: GitHub named another author once the code was approved
  (`author`).

`stage` says whether it was refused before or after the sign-in. If the row
cannot be written, the bridge logs `refused Approve … was not audited`, and
the press is refused all the same.

### Reminding the person

On a cloud install the card goes to the person it waits on when People has
someone with their GitHub login. Otherwise it goes to the admins and the
approvers, and the card says "@<login> is not in People, so this came to the
admins and approvers." ([configuration](configuration.md#needs-you-routing)).
The person is not in People, so OpenADLC has no device to notify. GitHub's
review request is how it reaches them.

The admins are told, because adding the person is theirs to do. Each admin
has the card counted in Work and the header's badge, with **Add @<login> to
People so this goes to them** as its first button, ahead of Remind and
Discuss. The admins get one push: "@<login> is not in People, so pull request
#N waits with no one to approve it. Add them in Settings → People." It is
recorded as `notify.merge_waiting` with an `item` ending `#not-in-people`, and
not sent again. An approver who is not an admin has it under Waiting on
others, not counted and not pushed (ADR 0058, ADR 0059). With no admin and no
approver, the card is for everyone and no one is pushed.

Once the person is in People, through a person added with their login or
their own GitHub link, the card is theirs: it leaves the admins' count and is
pushed to them once, under its own record.

The card reads, from the pull request's timeline, whether GitHub has a review
request out to them:
- "GitHub asked @<login> to review 3 h ago."
- "GitHub has no review request out to @<login>."

It reads this on its own route, at most once a minute per pull request and
person. Loading Needs you still makes no GitHub call. "OpenADLC could not read
whether GitHub asked @<login>: …" means the timeline could not be read. Reload
in a moment.

**Remind @<login>** is on the card for everyone who sees it except the person
themselves. It asks GitHub, as the automation account, to request their review
again (`requestReviewers`). GitHub notifies a reviewer only when it requests
them, so a request still pending is taken away first and made again. Remind
decides nothing.

A Remind writes `pull.human_review_reminded`, recording who pressed it and
when. The card then says "Reminded 5 min ago by Ana."

Remind can be sent once an hour per pull request and person, whoever presses
it. A second press within the hour is refused, for example "@dana was reminded
20 min ago by Ana. You can remind them again in 40 min." Until then the
button is off, with the time it can be sent again.

If GitHub will not ask them, the card says "GitHub would not ask @<login>: …"
in GitHub's own words. The usual cause is that the account has no write access
to the repository. Nothing is recorded, so once access is fixed you can press
Remind again straight away. Any other failure answers "GitHub did not take the
request", and nothing is recorded either.

## A pull request waits on "GitHub Actions minutes this month reached the cap"

The card in Review reads "Checks running before it merges" though no CI run
has started on GitHub, and Costs shows the month's minutes against the cap,
reached. Somebody set a monthly cap on GitHub Actions minutes (Costs → GitHub
Actions minutes → Monthly cap), and the repositories billed that many this
month. The merge line asks for no new CI run until the cap is raised, cleared
(empty) or the month turns; a run it already asked for finishes, and nothing
else stops: builds and reviews go on, and their pull requests wait at the front
of the line.

The minutes are counted from each completed workflow run's jobs as GitHub bills
them, each job rounded up to a whole minute, a Windows minute counted as two
and a macOS minute as ten; a public repository's runs are counted and not
billed. The dollars beside them are an estimate at GitHub's Linux list price
($0.006 a minute on 2026-10-04, `USD_PER_LINUX_MINUTE` in
`apps/bridge/src/ci-usage.ts`), before what your plan includes. A run whose jobs could not be read (the automation account
disconnected) is not counted, and the bridge log says which.

## A merge did not deploy, or production did not wait

The bridge dispatches each deploy workflow as the app, or as the automation
account where the app cannot act on the repository, by the repository's
`.github/openadlc.yml`, and says what it did in the log: `dispatched
deploy-testing`, or `not dispatched (…); the deploy sweep tries again`.
Settings → Repositories shows the rules it read and where they came from — a
file that did not parse is said there, with its error, and the fallback is
used instead.

A dispatch GitHub refuses or does not answer is given back, and the deploy
sweep dispatches it again every few minutes: the testing deploy of the newest
merge, a promote once the smoke passed (only for the repository's newest
commit, and by the rules as they are then — none if they no longer promote, a
soak if the bridge holds one), and a rollback a failed traffic shift owes
(not once a newer commit has been promoted). One still not dispatched a
quarter of an hour after it was due is a **`deploy-dispatch`** card with the
repository, the commit, the workflow and GitHub's reason: a warning for a
promote, blocking for a rollback. It goes once the step is dispatched. The
issue a failed traffic shift files says the rollback was dispatched only when
it was; otherwise it says why not, and that the sweep tries again.

- **`not dispatched … Workflow does not have 'workflow_dispatch' trigger`** —
  the workflow the rules name cannot be dispatched. Give it a
  `workflow_dispatch` trigger with the input the rules send (`sha` for testing,
  `candidate` for production); the templates in `crew/templates/repo/` have them.
- **`neither the app nor the automation account can act here`** — install the
  app on the repository, or connect the automation account.
- **`its delivery rules could not be read (…); nothing dispatched`** — GitHub
  did not answer for `.github/openadlc.yml` (a 5xx, a rate limit, the network),
  or the repository's stored rules could not be read. The bridge waits rather
  than act on the fallback, which may promote a repository that soaks, or deploy
  one that ships by merging: it keeps the last rules it read where it has them,
  and otherwise takes the step once a read works. A merge into the default
  branch drops what it had, since that merge may have changed the file, so a
  failed read right after one leaves its card in Ship until a read works.
  Stacking skips that repository for the pass, and says so.
- **A promote ran with nobody approving it** — the `production` environment has
  no required reviewer though the rules say `approval: reviewers`. The
  `production-rules` card says so and opens the walkthrough's Protect step:
  choose how production ships there, naming who approves it, or ship
  automatically after testing (`openadlc github apply --production reviewers
  --reviewer <login>` from a terminal). Running the apply again without
  naming anybody changes nothing: it never writes an empty reviewer list. If
  apply says it `could not resolve <login> to a GitHub user`, that login is
  not a person's GitHub account (a typo, an organization, a bot): correct it
  and apply again; to add a reviewer by hand, open the repository's Settings →
  Environments → production → Required reviewers. On a private
  repository below GitHub Enterprise, GitHub holds no reviewer at all, so
  OpenADLC holds each promote itself: it waits in Needs you, and nothing goes
  to production until an admin presses **Release** or **Switch to automatic
  delivery**.
- **A promote waits in Needs you** — that hold. The card asks "Release
  <repo>@<sha> to production?". It says what is released (the commit, and the
  pull request it was merged from), why it waits for a person, and what each
  choice does next:
  - **Release** starts the production deploy now. Release it once you have
    looked at testing (the QA run's readiness report, if there is one).
  - **Keep holding** leaves the promote held and takes the card off Needs you
    for everyone. It comes back only when another commit waits for
    production (`attention.left`).
  - **Discuss** sends your message to the lead reviewer of that pull request,
    and the promote stays held (`deploy.promote_discussed`). It is offered only
    when the pull request is known.
  - **Switch to automatic delivery**, if you want production to follow testing
    on its own: a soak of at least 30 minutes on testing, the smoke, and an
    automatic rollback. Where `.github/openadlc.yml` sets the rules, set
    `production.approval: auto` there; the card opens the file.
- **A crew account can approve a production deploy** — the `production-rules`
  card, blocking. Take the crew out of the environment's required reviewers in
  the repository's Settings → Environments → production. A bot never approves a
  deploy; the repository's GitHub rules do.
- **`@<org>/<slug>` is a team among its production reviewers** — the
  `production-rules` check has no answer, rather than passing: any member of a
  reviewer team may approve, and OpenADLC cannot see who is in it. Confirm on
  the organization's Teams page that no crew account is a member.
- **`deploy-testing run <id> was skipped`** — the run was dispatched and its
  job did not run: the template's runs only where the repository sets the
  `OPENADLC_DEPLOY_TESTING` Actions variable to `true`. The bridge dispatches
  it all the same, since only the run says what a workflow did, and reads the
  skip as a deploy of nothing ([below](#a-stacked-issue-waits-after-its-base-merged)):
  the merge ships by merging, and its card goes to Done, its timeline saying
  `Moved to Done: merging shipped it`. Settings → Repositories says the same
  of the repository while its newest testing deploy had nothing to deploy.
  If the repository has no testing environment, say so in its rules too
  (`testing: on: none`, or Settings → Repositories → **No testing deploy**):
  merging then ships without a dispatch. If it ships as a release instead,
  tick Settings → Repositories → **Ships by release** (`testing: on: release`):
  its cards then wait in Ship for the release that contains them.
- **A release was published and its cards are still in Ship** — the release
  is a draft or a prerelease, which ship nothing; or its tag's commit does not
  contain their merge (it was cut before they merged); or no `release`
  delivery came, and the deploy sweep moves them at its next run, saying
  `moved to Done: released in vX.Y.Z`. The `ships-by-release` card says when
  the app is not subscribed to **Release** events: tick it on the app's
  Permissions & events page, and releases move cards as they are published. A
  card with no pull request recorded has no merge to compare: move it by hand.

## A stacked issue waits after its base merged

An issue stacked on another, or one whose files overlap it, waits while the
base's lease holds those files. After the base merges, its lease is kept until
the builder has verified the change on testing, and the end of that
verification lets it go. Its approved `plan_change` waits the same way: the
bridge says `#N holds paths that overlap them`, and approving it again changes
nothing while the lease is held.

No deployment, no verification. So the lease is also let go when:

- **The testing deploy deployed nothing.** The `deploy-testing` run the bridge
  dispatched finished `skipped` (the repository sets no
  `OPENADLC_DEPLOY_TESTING`), was `cancelled` with no later deploy to carry
  it, failed to start (`startup_failure`, which is also filed as a failed
  testing deploy that did not start: most often a workflow file GitHub could
  not run), or no run of it appeared within 10 minutes of the dispatch. The
  run's `workflow_run` delivery settles it at once; the deploy sweep looks up
  any whose delivery never came. The commit's `deploy_runs` row records how it
  ended (`testing_conclusion`) and why (`detail`), the audit log has
  `deploy.testing_deployed_nothing`, and the deploy sweep says `its testing
  deploy deployed nothing (…), so its lease was let go` instead of `a testing
  deploy was already started (running)`. A run that was skipped, or that
  GitHub calls a success and ran no job, had nothing to deploy: its cards go
  to Done (`deploy.shipped_by_merging` in the audit log, and the reason on the
  stage move and in each card's timeline), and the deploy sweep moves any
  still in Ship, settled before it did this. That run, when it is the newest
  merge's (the tip of the default branch), carries every older merge still in
  Ship, and the sweep moves those too, each with `merging shipped it: carried
  by the testing deploy of <repo>#<pr>, the newest merge: …`: one with no
  testing deploy of its own (a merge whose delivery never came), or one whose
  own run was cancelled or never started. One whose own deploy is still
  running, failed or deployed stays, and the sweep says the older merges
  `stay in Ship until a later deploy carries them or a person moves them to
  Done`. Any other run that deployed nothing keeps its card in Ship: move it
  to Done, or turn the repository's testing deploy off as above. A run that
  failed lets nothing go: it is filed as a failed deploy, and the deploy that
  fixes it is verified as usual.
- **Not a cancelled run a later merge's deploy carries.** deploy-testing's
  concurrency group cancels a waiting run when a newer merge's queues, and the
  newer deploy finishes both. That run is recorded `superseded`, and its
  lease waits for the newer deploy's verification; if the newer deploy
  deploys nothing too, both are let go then, and if it had nothing to deploy,
  both go to Done.
- **The sweep waits on a run it cannot place.** A commit's run is found by the
  whole commit id in its name (`deploy-testing <sha>`). While any run of the
  workflow since the dispatch names none — a short id, or a workflow of the
  rules' own that names its runs otherwise — the sweep does not take the
  dispatch for one that never started: it says so, and asks again, for a week.
- **The card reaches Done.** The bridge's own moves let the lease go. So does
  a person's `adlc:done`, from its delivery or, on a closed issue, from the
  next reconcile, which repairs the board and lets the lease go in that pass —
  but only for a change that merged (the card was in Ship, or its pull request
  merged), and not while a verification or deploy task is still going on its
  pull request. `adlc:done` on a card in Review keeps its lease: the change is
  still open, and overlapping work would start beside it.
- **A day passes** with the issue merged and no verification started: the
  reconciler lets it go then, `merged, and its verification on testing never
  started within a day`.

Wherever a lease is let go — one of these, a lease that ran out, one the
reconciler releases, a task's end, a pull request closing — the approved plan
changes held on paths are tried again, and the tasks they were for resume.
Every reconcile pass (a quarter of an hour) tries them as well, for a lease
let go where nothing looks at once.

```bash
grep -E 'deployed nothing|released the lease|reached Done|merging shipped it|released in' "$(openadlc logs bridge)" | tail -n 20
```

## Something is left after removing a repository

**Settings → the repository → Remove from OpenADLC** opens a review step first. It
lists what OpenADLC has going there now: running, queued and paused tasks with the
question a paused one waits on, the claims (leases) on its issues, the crew's
accounts that are collaborators or invited, OpenADLC's labels, and whether the
GitHub App still reaches it. Nothing changes until you confirm.

Removing it then, in order:

| Step | What happens | Audited as |
|---|---|---|
| Mark it removed | Nothing new starts there, and it leaves the board and Needs you | `repo.removed`, with every step's outcome |
| Stop its work | Each queued, running or paused task is stopped the way Stop on its card stops one, and a question it waited on is closed | `task.stopped`, reason `repository removed from OpenADLC by <who>`; `gate.expired` |
| Close its questions | Any other question still open there | `gate.expired` |
| Release its leases | Every claim on its issues | `lease.released` |
| The crew's access (on by default) | The crew's accounts come off its direct collaborators, and their invitations are cancelled | `repo.crew_removed` |
| OpenADLC's labels (off by default) | Every label named in `config/labels.json`, and the older names of renamed ones (`sdlc:*`), is deleted, which also takes it off every issue and pull request. Generic names the repository may have had first (`blocked`, `deps`, `safety`, `revert`, `breaking`, `incident`, `needs-triage`, `needs-human`), and labels that only start like OpenADLC's (`priority:high`), are listed apart and deleted only when that is ticked too | `repo.labels_removed` |

Its CI, deploy workflows, environments and Actions variables are never touched,
nor are its issues, pull requests and branches. **Add a repository** brings it
back with its settings, and the crew's access and the labels are set up again
as when it was first added.

A step that fails does not stop the others, and the repository is removed all
the same. The dialog then lists what is left, why, and what finishes it; the
`repo.removed` audit entry lists the same under `notDone`:

- **A task still running or paused**, or a question or lease still held: hostd
  did not answer, or the database refused. **Remove from OpenADLC again** in the
  same dialog does what is left; it is safe to run on a repository already
  removed.
- **An account still a collaborator:** GitHub refused, usually because the app
  lacks `Administration: read and write`. Remove it on the repository's
  **Settings → Collaborators** page, which the line links to.
- **An invitation still pending:** GitHub lets only an admin of the repository
  list invitations, so OpenADLC finds their ids through `gh` signed in as you on
  the machine running OpenADLC. Without it, cancel the invitation on the same page.
- **The GitHub App still reaches it:** the app is installed on all of the
  account's repositories. OpenADLC cannot narrow that; choose **Only select
  repositories** on the installation's page, which the line links to.

What a past removal did is in the audit log, which the bridge serves to an
admin at `GET /v1/audit`, under the actions in the table above.

## A repository moved or was renamed on GitHub

OpenADLC follows a repository by its GitHub id, not its name
(docs/adr/0104). When GitHub transfers a repository to another owner, or
renames it, the repository's row takes the new name in place. Its settings,
board items, tasks and history stay with it, and it is not added again.

- **When it is followed.** It is followed at the next reconcile, every quarter
  hour and at start, which asks GitHub what the repository's id is called now.
  If the app is subscribed to the `repository` event, it is followed as soon
  as GitHub sends it. A warning card, “The OpenADLC app is not subscribed to
  “Repository””, says when it is not; tick **Repository** under **Subscribe
  to events** on the app's page, as [self-hosting](self-hosting.md) says.
  The reconcile's log names both names, `acme/api: moved on GitHub to
  janedoe/api; followed`, and the board's activity shows `acme/api moved on
  GitHub to janedoe/api`.
- **A rename changes the short name** that cards, threads and `openadlc watch`
  use, so `api#7` becomes `api2#7`. Old audit entries keep the old name.
- **After a transfer, the app must be installed on the new owner.** The
  repository is in the new owner's installation of the app, and OpenADLC
  finds it there by its id. If the new owner has not installed the app, or
  installed it on other repositories only, nothing reaches the repository,
  and the app-installed card says what to do.
- **A move that was not followed** says why in the log: `acme/api moved on
  GitHub to janedoe/api2, and was not followed: OpenADLC already has a
  repository called api2 …`. Another repository OpenADLC works in has that
  name, and OpenADLC names a repository by its short name alone. Remove one of
  them, or rename it on GitHub.
- **A row that stores no id yet** (one added before the bridge stored ids,
  which GitHub has not been asked about since) is followed through GitHub's
  redirect from the old name. If it reads `<name> is the same GitHub
  repository as <other>; left without an id`, two rows are one repository on
  GitHub, usually an old entry in `config/repos.yaml`. Change that entry to
  the new name.
- **Adding it under the new name** brings back the row that holds its id,
  even a removed one, rather than refusing it as a namesake.
- **hostd's mirror** is kept by full name. After a move, the next task clones
  a fresh one under the new name. Set-aside refs of unpushed commits in the
  old mirror are not carried across, and the old folder is left in place.
