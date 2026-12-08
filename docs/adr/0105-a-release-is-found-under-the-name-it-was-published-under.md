# 0105. A release is found under the name it was published under

- **Status:** accepted
- **Date:** 2026-12-08

Amends [0103](0103-a-release-is-pinned-to-its-repositorys-id.md) and
[0007](0007-self-update-follows-verified-releases.md).

## Context

OpenADLC's repository moved from `620legal/OpenADLC` to `orzelig/OpenADLC`.
The repository id stayed the same, 1408842359. GitHub redirects the old name
for now. A transfer moves some things and leaves others, and what it leaves
decides how an older release is found:

- **The releases move.** Every release up to v0.1.43 is listed and downloaded
  under `orzelig/OpenADLC`.
- **A container package does not move.** Releases up to v0.1.43 pushed their
  images to `ghcr.io/620legal/openadlc/{service,console}`, and they are still
  there. The first release after the move creates new packages at
  `ghcr.io/orzelig/openadlc`.
- **The certificates keep the old name.** A release's attestation names the
  repository as it was called when the release was made:
  - `--repo`;
  - the signer identity `…/release-build.yml@refs/heads/main`;
  - the `release.yml` run that `attestationRunProblem` reads back.
- **GitHub's attestations API no longer answers for the older images.** On
  2026-12-08, `GET /repos/{either name}/attestations/<digest>` for v0.1.43's
  images answered 404. The former owner's `GET /orgs/620legal/attestations/<digest>`
  has them, but it answered 401 without a sign-in, and a cloud bridge has none.
- **The registry still has the older bundles, anonymously.** release-build.yml
  has pushed each image's attestation beside it (`push-to-registry: true`) since
  v0.1.2. On 2026-12-08, `ghcr.io/v2/620legal/openadlc/service/manifests/sha256-<hex>`
  of v0.1.43's service digest answered 200, without a sign-in, with an OCI index:
  - one manifest of `artifactType` `application/vnd.dev.sigstore.bundle.v0.3+json`;
  - that manifest has one layer, the bundle;
  - the predicate is `https://slsa.dev/provenance/v1`.

  ghcr.io answers the OCI referrers API with 404, so the fallback tag
  `sha256-<hex>` is the way in.
- **`images.json` cannot carry the name.** Installs on v0.1.43 parse it strictly
  (`parseImageDigests`), so a new key would make every one of them refuse the
  next release. No release up to v0.1.43 has such a key either.

## Decision

**The project's names are a table.** `PROJECT_REPOSITORY` is `orzelig/OpenADLC`.
`PROJECT_FORMER_REPOSITORIES` in `packages/shared/src/project.ts` lists each
former name, oldest first, with the last release published under it. Today
that is one row: `620legal/OpenADLC` through v0.1.43. A later rename adds a
row; the rule does not change.

infra/gcp keeps the same names in `local.project_repositories`, because
Terraform reads no TypeScript. `tests/cloud-module.test.ts` holds the two
equal.

**A release is resolved under the name its tag was published under.**
`releasePublishedUnder(repo, tag)` decides:

- for OpenADLC's own repository, by any of its names (`isProjectRepository`),
  it is the first former name whose last release is at or above `tag`, and
  otherwise `PROJECT_REPOSITORY`;
- for any other repository it is `repo` itself.

These functions take the tag and resolve the name through it themselves, so a
caller cannot use today's name by mistake:

- `releaseImageName`, `releaseImagePath` and `releaseImageRef`;
- `attestationCheckArgs` and `imageAttestationCheckArgs`, for `--repo` and
  `--cert-identity`;
- `attestationRunProblem`, for the `release.yml` caller it expects.

**A release under a former name has its image bundles read from the
registry.** `registryAttestationBundles` reads them without a sign-in:

1. It takes the registry's anonymous pull token, and nothing else.
2. It reads the `sha256-<hex>` index.
3. It takes each sigstore-bundle manifest, then that manifest's layer.
4. It accepts every manifest and blob only when its bytes hash to the digest
   that named it, and bounds the whole read at 4 MiB.

The bridge (`cloud-update.ts`) and the CLI (`openadlc cloud`) both use it,
whenever `publishedUnderFormerName(repo, tag)` holds. A release published under
the current name still reads `repos/<name>/attestations/<digest>`, as
release-build.yml's own check does. The bridge's GitHub token goes only on that
API request, never to the registry.

**Some paths have no tag to resolve by:**

- hostd's `/internal/restart-onto-image`;
- the host unit's `hostd-image.sh`;
- the bridge's way back (`hostBack`);
- the CLI's `mirrorDigest`.

These accept a release image under any of `releaseImagePaths(repo)`. For the
project, that is every name it has had, in lower case; for anything else it is
`repo` alone. The module passes them to the host as `hostd_release_images`, and
`hostd-image.sh` takes a file only when it names exactly one of them followed
by `@sha256:<64 hex>`.

**Some things stay on today's name:**

- the releases listing and downloads;
- the `GET /repos/{name}` move check in `releaseRepository`;
- `expectedRepositoryId`.

`expectedRepositoryId` pins every project name to `PROJECT_REPOSITORY_ID`
before it reads a module id or a record. A checkout whose origin still says
`620legal/OpenADLC` is OpenADLC's, never a first use or someone else's
recorded id, and it follows the move as 0103 says. This amends 0103's first
rule: "OpenADLC's own constant for PROJECT_REPOSITORY" now covers its former
names too.

**The id pin is what makes a former name safe to accept.** Every release,
before or after the move, must carry `sourceRepositoryIdentifier` 1408842359.
Each of these passes the name checks but carries another id, and is refused:

- whoever takes the freed name `620legal/OpenADLC`;
- any repository under the `620legal` owner;
- any package pushed to `ghcr.io/620legal/openadlc`.

`images.json` stays format 1, with exactly its keys.

## What this rules out

- **Reading the name from the release's certificate before verifying it.** That
  parses x509 outside `gh`, and it needs the bundle before the image path, which
  the bundle is fetched by, is known.
- **Trying the new path and falling back to the old one on a 404.** What runs
  would then depend on what a registry answered. A 404 for any other reason, a
  deleted version for example, would be retried under another name.
- **The former owner's `orgs/620legal/attestations` endpoint.** It wants a
  sign-in, which would send a credential somewhere new, and a cloud bridge has
  none to send.
- **Reading every release's bundles from the registry.** It would be one path,
  but release-build.yml's own pre-publish check reads the API, outside this
  change's reach. Two readers for the same release would differ in what
  "attested" means.
- **Adding the name to `images.json`.** See the Context above.
- **Treating a former name as any other repository for the id.** A checkout
  cloned before the move would then fall back on a record or a module id, which
  a namesake could match.

## What would make this worth revisiting

- **GitHub's attestations API answers for a transferred repository's older
  digests again.** The registry read would then be a second way to the same
  bundles, and could go.
- **ghcr.io serves the OCI referrers API.** That would replace the `sha256-<hex>`
  fallback tag.
- **The packages are moved or re-pushed under `orzelig`.** That would let a
  former-name release resolve to the new path.
- **A rename that is not also a package move.** For example, a repository
  renamed within the same owner. It still needs a row here, since the images
  keep their old path, and the check that the table and the Terraform local
  agree still applies.
