# 0102. A lease is taken back by the dispatcher's path rule

- **Status:** accepted
- **Date:** 2026-11-30

## Context

When a send-back, the waiting builder, a message to the builder or a reopen
finds nothing holding an issue whose pull request is open, `retakeLease`
(`apps/bridge/src/send-back.ts`) takes its last lease back so that a patch
round can open. It refused whenever another *active lease* overlapped any of
the issue's declared paths.

The dispatcher holds a build back by a narrower rule (`blockingOverlaps` in
`apps/dispatcher/src/dispatcher.ts`). A shared path never holds it back. An
exclusive path holds it back until the other issue merges. An ordinary path
holds it back only while the other issue is being built. So when issue A was
only in review, the dispatcher could lease B over an ordinary path of A's.
Then a reviewer's request for changes on A found A's lease released, the
retake refused on B's lease, and no patch round opened. A waited until B
merged or closed (#421).

## Decision

Taking a released lease back for an open pull request holds by
`blockingOverlaps` over `issues.workInFlight` (without the issue itself) and
the repository's path policy, and by nothing wider. The refusal reads as
`overlapReason`, which names the path and says why it blocks (exclusive, or
being built), the same words as the board's wait.

The policy is read the way the dispatcher reads it. The reader comes from
`SendBackDeps.pathPolicy`, wired in `main.ts` to `delivery.get(repo).rules.paths`,
so `.github/openadlc.yml` decides. The reopen handling in `webhooks.ts` passes
the same reader once delivery is known. With no reader, or no repository row,
the stored rules are used through `deliveryRulesFrom`. When a read fails, the
policy is `DEFAULT_PATH_POLICY`.

The retake, the dispatcher and the plan-change hold (`Gates.blockers`,
ADR 0095) use one path rule. A change to `blockingOverlaps`' callers changes
them together.

## What this rules out

- **Any overlap with another active lease refuses**, the old rule. It held on
  work the dispatcher does not wait for, and that left a pull request's round
  stranded behind an issue that was only in review.
- **Checking only other active leases, but by the policy.** That is not the
  dispatcher's rule. An exclusive path held by an issue in review with a
  released lease would not block the retake, so A and B would build beside
  each other on a path the policy says must wait for the merge. Against work
  in flight, such an issue now blocks the retake, even with no active lease.
- **Widening `retakeLease`'s `repo` to a full repository record** so that it
  could call `delivery.get` directly. That would change the repo type of
  `reviewRound`, Stacking and the merge line just to carry two fields. The row
  is looked up by name inside `retakeLease` only when a reader is given.

## What would make this worth revisiting

The dispatcher leasing by something other than `blockingOverlaps` over work in
flight, or a retaken lease no longer needing to stand where a new build would.
In either case, the two rules would have to be set apart on purpose.
