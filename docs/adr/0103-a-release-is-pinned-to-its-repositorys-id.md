# 0103. A release is pinned to its repository's id

- **Status:** accepted
- **Date:** 2026-12-04

Amends [0007](0007-self-update-follows-verified-releases.md).

## Context

Self-update (the bridge's, on a checkout and on a cloud install) and
`openadlc cloud configure` and `update` take a release only once `gh
attestation verify` passes. Every flag of that check names the repository by
its name: `--repo`, `--cert-identity`, and the `buildConfigURI` that
`attestationRunProblem` reads back. A name is freed by a rename or a transfer,
and anyone can then create a repository under it. `620legal/OpenADLC` is about
to move owners, and the old name could later be taken by someone else, whose
releases would pass every name check.

gh cannot close this. `gh attestation verify --help` (2.106.0) has no flag for
the repository id, and says that with `--bundle`, `--repo` "cannot detect
whether the repository or owner has since been renamed, or whether a different
repository or owner now uses that name". Its `--format json` output does carry
the certificate's Fulcio extensions, `sourceRepositoryIdentifier` among them,
in `verificationResult.signature.certificate`.

Before this, `canonicalRepository` refused any name GitHub answered under
another `full_name`, so a move stopped every update the same as a namesake
would have.

## Decision

`attestationRunProblem` requires every verified entry's
`sourceRepositoryIdentifier` to equal the expected repository id, as a decimal
string, beside the checks it already made. A missing id or another is a
refusal that names the id expected, where it came from, and the id found.
`attestationCheckArgs` and `imageAttestationCheckArgs` pass every flag they did:
no name, tag, commit or workflow check is weakened.

The expected id never comes from looking the name up. First match wins
(`expectedRepositoryId`, `packages/shared/src/self-update.ts`):

1. The configured name is `PROJECT_REPOSITORY`, in any case: the constant
   `PROJECT_REPOSITORY_ID = '1408842359'` beside it in
   `packages/shared/src/project.ts`.
2. A cloud install whose module names it: `release_repository_id`, given to
   the bridge as `OPENADLC_RELEASE_REPO_ID` (digits, or nothing). `openadlc
   cloud configure` and `update` write it into `cloud.tfvars.json` on a first
   use, as they keep `deployer_repository_id`, and refuse one that is not
   digits.
3. What the bridge recorded: the setting `selfUpdateRepository`, JSON
   `{ configured, id, name, tag, recordedAt }`, which counts only while
   `configured` is today's configured name (the checkout's `origin`, or
   `OPENADLC_RELEASE_REPO`), in lower case. It is not a runtime setting, so a
   backup carries it and a restore keeps the pin. No migration.
4. None of those, trust on first use: the release is checked by name as
   before, its certificate must name the id GitHub answers for the name now,
   and that id is recorded once the attestation passes, with the audit row
   `openadlc.release_repository_recorded`. On a cloud install the first
   attestation checked is the image the install already runs, so the id comes
   from the release it runs; a checkout keeps no bundle of its release, so its
   first record comes from the first update's verified release.

The bridge writes the record after every attestation that passes, only when
there is none for the configured name.

GitHub's answer for the configured name is compared with the expected id, and
never supplies it. Another id under the name is refused at the `releases`
step, naming both ids, before anything is downloaded; a namesake is never
taken for a move. The same id under another `full_name` is a move:

- a checkout follows it, listing, downloading and verifying the releases
  against the new name (the tag is still fetched from `origin`, through
  GitHub's redirect), and the row says so with
  `git -C <checkout> remote set-url origin https://github.com/<to>.git`;
- a cloud install refuses, in words that name the move, since the module's
  `release_repository` and hostd's mirror path name the repository: set it,
  and `release_repository_id` to the same id (the project's pin and the
  bridge's record are held to the old name, so the name alone would make the
  next update a first use), run `openadlc cloud apply`, which resets the host,
  and move onto the first release cut after the move by hand.

With no expected id, a name GitHub answers under another is refused as before:
nothing tells a move from a namesake without one.

hostd checks no attestation: the bridge checks a release's images before it
asks hostd to restart onto one, so `restart-onto-image.ts` does not change.
The owner's id is not pinned.

## What this rules out

- **Pinning the owner's id too.** A transfer changes it, and would refuse
  every release after the move this is for.
- **Taking the id from `GET /repos/<name>` and pinning that.** Once the name
  is taken, that is the namesake's answer.
- **Refusing until a person records the id.** Safer in the first-use window,
  but every install that reads a fork's releases would stop at its next update
  until someone acted, and it needs a route and a button of its own.
- **Re-downloading the in-use release's bundle by name to record its id.** It
  proves no more: whoever holds the name can attest the same commit.
- **A record that outlives a change of the configured name.** Only someone
  with the host changes it, on purpose; held across it, the pin would be a
  refusal they could not clear.
- **A gh flag.** There is none for the id; the check is on the verified
  output, which is gh's own reading of the certificate.

A release signed before a move names the old repository, so it fails the name
check against the new name; the first release cut after the move passes. The
release workflow's own check after publishing runs inside the repository and is
unchanged.

## What would make this worth revisiting

- gh gaining a flag that checks the certificate's source repository id: the
  check would move into `attestationCheckArgs`.
- A name taken in the first-use window turning out to matter: an install that
  reads a fork's releases with no record would then need the id from a person
  before its first update.
- GitHub reusing repository ids, or changing one on a transfer.
