# 0106. An advisory review seat is switched off per install, by a person

- **Status:** accepted
- **Date:** 2026-12-09

## Context

An install may not want every reviewer seat that `config/review.yaml` lists.
For example, it may have no second model account for the second reviewer, or
it may not want the SRE on workflow changes. Until now the only way to drop a
seat was to edit `config/review.yaml`. That edit is a change to the checkout,
and self-update refuses a modified checkout (ADR 0007). A seat nobody connects
also stays on the board as a "connect it" card, a walkthrough step and an
`openadlc doctor` line.

Some seats cannot be dropped:

- The lead decides every review.
- The security seat's verdict is what a change to how CI runs merges on
  (`mergeDecision`).
- A `blocking` seat's approval is needed to merge.

Dropping any of these changes who may let a change land.

## Decision

- **A setting, not a file.** A person switches an advisory seat off or on
  from its row in Settings → Crew. The switch is kept in the install setting
  `reviewSeatsOff`, as JSON keyed by the seat as `config/review.yaml` names it
  (`second-reviewer`), never by the bot's name. Each entry is
  `{ off, by, at }`. An entry with `off: false` records when the seat was
  switched back on. A missing entry, or a value that does not read, means on.
- **One definition of advisory.** `switchableReviewSeat` in
  `packages/shared/src/config.ts` decides which seats can be switched: not
  `lead`, `lens` not `security`, not `blocking`. It is checked twice:
  - `PATCH /v1/review-seats/:seat` refuses any other seat.
  - `decideReviewers` ignores a stored value that names one.

  The health checks, the walkthrough and the crew view use the same function.
- **An off seat is left out at once, everywhere.**
  - `decideReviewers` leaves it out whatever its trigger, so the gate
    (`reviewStanding`) and the merge (`mergeFacts`) neither ask it nor wait on
    it, on pull requests already in review too.
  - A review GitHub still has requested of it does not hold the merge.
  - The crew the health checks and the walkthrough read leaves it out, so no
    card, step or `openadlc doctor` line asks for its account.
- **A seat switched back on counts from the next round.** `seatsNotAsked`
  leaves a seat out of a round whose `review.round_opened` is before the time
  it was switched on. A round opened at or after that time asks it, and so
  does a round opening now. A pull request already in review is not changed.
- **Only a person switches it.**
  - The route is an admin's (`roles.ts`). It also checks that the caller is
    a person in the console (`isConsolePerson`). In the cloud, that means
    the caller is on the console's users list. A local install is different:
    the console and the CLI hold the same console secret and differ only by
    the name they send. So the route accepts the console's own name
    (`OPENADLC_IDENTITY`, or `console`). It refuses the CLI's name (`$USER`,
    or `operator`), even when the CLI was the first admin on the list. Any
    other name must be on the list. `local operator` is always refused.
  - `PATCH /v1/install` refuses the key.
  - No CLI command or webhook writes it.
  - Each change is audited as `review_seat.off` or `review_seat.on`, with
    who did it and when.

## What this rules out

- **A new table and migration.** The person who answered the design question
  chose the setting. The `settings` table is already carried by every backup
  and restore (`packages/backup/src/compare.ts` labels the key). A new table
  would need its own backup and restore work, and without it a restore would
  turn every seat back on.
- **Editing `config/review.yaml` from the console.** Self-update refuses a
  modified checkout, and an update would replace the edit.
- **Keying by bot name, as `workPausedSeats` does.** A rename or an account
  swap would have to move the entry. The seat does not change.
- **Filtering in `Automation.reviewRules()`.** It feeds `closingIssueLabels`
  and other readers that should keep seeing the configured seats. It is also
  synchronous, and the setting is read from the database on every decision.
- **Switching the lead, the security seat or a `blocking` seat.** Each of
  them decides whether a change lands. Dropping one is a change to
  `review.yaml` that a person makes on purpose.

## What would make this worth revisiting

- If an install needs to drop a seat whose approval a merge reads, such as
  the security seat for CI changes or a `blocking` seat, the merge decision
  would have to say who approves in its place. That is a different decision.
- If review seats come to be configured per repository rather than per
  install, the switch would need a repository in its key.
