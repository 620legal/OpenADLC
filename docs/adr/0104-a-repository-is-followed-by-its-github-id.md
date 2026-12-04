# 0104. A repository is followed by its GitHub id

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Every read in the install found a repository by its name: deliveries
(`Webhooks.ours`), the app's installation token (`/repos/{name}/installation`),
and the `name#n` / `name@sha` refs that tasks, threads, the inbox and
attachments are filed under. When GitHub transferred a managed repository to
another owner or renamed it, its deliveries were dropped as a stranger's, and
adding it under the new name was refused with `RepoNameTaken`, as a namesake of
itself. OpenADLC's own move from an organization to a personal account is the
first case (#428).

GitHub's numeric repository id survives a transfer and a rename. A name does
not, and GitHub sends a redelivery with the name the event first carried, so a
delivery's name can be one the repository no longer has.

## Decision

- `repos.github_id` (migration 0177) is the repository's identity: a decimal
  string, unique over every row, removed ones included, so one GitHub
  repository is never two rows. A name never is the repository's identity. A
  row with no id works as before. Its id is filled from GitHub on the first
  reconcile (by its stored name), on the first delivery that names it, or when
  it is added.
- A move has one writer, `RepoMoves.follow` (`apps/bridge/src/repo-move.ts`),
  which asks GitHub `GET /repositories/{id}`. GitHub's answer is what the row
  takes; the name in a delivery is never stored. A row is asked about at most
  once a minute, and a concurrent call joins the one in flight. No answer, an
  error or a 404 changes nothing. The reconcile runs it for every repository
  before the default-branch sync, and the `repository` delivery runs it at
  once.
- `repos.moveRepo` moves the row in one transaction. It changes `full_name`
  and, on a rename, `name`, and keeps the row's id, settings, issues, tasks and
  history. In the same transaction it moves `repo_plan_limits` and any
  `release_repo` that names the old full name, and on a rename it rewrites the
  `name#` / `name@` refs of that repository's tasks, threads, inbox and
  attachments. It also writes a `repo.moved` audit row, which the board's
  activity reads as `repository.moved`. Audit rows and design-memory sources
  keep the old name as history. A name another row holds, by full name or by
  short name, is refused with `RepoNameTaken` and changes nothing, as is a
  rename onto a ref a thread already has.
- After a transfer the repository is in the new owner's installation. Where
  `/repos/{old name}/installation` cannot find it, the app finds it by id
  (`installationTokenForRepositoryId`, which mints with `repository_ids` on
  each installation that isn't suspended). Once the row has the new name,
  every token comes through the new installation by name as before, and
  `AppReach`'s answers are cleared.
- A delivery is matched by its id first. If a row holds that id under another
  name, the row is followed, and the delivery is ours only under the name the
  row has afterwards. If the row found by name holds a different id, the
  delivery is dropped, so a repository that later takes the old name never
  takes over the row. A row with no id takes the delivery's id.
- Adding a repository whose id a row already holds, active or removed, moves
  and restores that row instead of refusing it.
- `repository` is in `WEBHOOK_EVENTS`. An app made before it doesn't get it
  automatically, and its `event:repository` row is a **warning**, not a block:
  the reconcile follows a move without the event. It is not in `MANUAL_STEPS`.
- The rules check finds the last `repo.rules_applied` under the names a
  repository had before, through its `repo.moved` rows, five moves back at most.

## What this rules out

- **Keeping the stored short name on a rename** and following only
  `full_name`. No refs would need rewriting, but `repos.name` would no longer
  follow the repository, and the stale name is a label nobody can change.
- **A table of former names** that `getRepoByName` also resolves. Every old
  ref would stay valid, but every name lookup would gain a second meaning, and
  `RepoNameTaken` would have to guard former names forever.
- **Trusting the name in a `repository.renamed` delivery.** A redelivered old
  event would move the row back.
- **Matching a delivery by name alone**, as before. A move drops the
  repository's deliveries, and a different repository that takes the old name
  is taken for ours.

## What would make this worth revisiting

- GitHub reusing or changing a repository's numeric id across a transfer.
- Refs no longer carrying the short name, for example if tasks and threads
  were keyed by repository id. Then the rewrite on a rename would be
  unnecessary.
- hostd's mirror, keyed by full name, needing to follow a move. Today the next
  task clones a fresh mirror under the new name, and unpushed set-aside refs in
  the old mirror are not carried across.
