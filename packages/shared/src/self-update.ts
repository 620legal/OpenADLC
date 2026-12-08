import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PROJECT_FORMER_REPOSITORIES, PROJECT_REPOSITORY, PROJECT_REPOSITORY_ID } from './project.js';
import { redactSecrets } from './redact.js';

/**
 * OpenADLC updating itself from its own releases.
 *
 * A release is the contract in docs/self-hosting.md#what-a-release-holds:
 * `.github/workflows/release.yml` publishes one when a person pushes a version
 * tag, and the bridge's self-update (`apps/bridge/src/self-update.ts`) takes
 * one. The names and formats both sides use are here, once.
 * `self-update.test.ts` pins each of them, and tests/release-workflow.test.ts
 * checks the workflow writes the same ones: a workflow that renamed the
 * archive would otherwise publish releases every install refused, and say
 * nothing.
 *
 * The rest is what an update decides without touching anything: which
 * release to take, whether a path in an archive may be unpacked, what a run's
 * record and its attention card say.
 */

/** A version tag: `v` and three numbers without leading zeros, nothing after. */
export const RELEASE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The same tags as GitHub's filter in `release.yml` has them; it lets leading zeros through, so the workflow checks `RELEASE_TAG` too. */
export const RELEASE_TAG_FILTER = 'v[0-9]+.[0-9]+.[0-9]+';

/** The workflow a version tag starts. It only calls `RELEASE_SIGNER`, and is not trusted: the tagged commit's own copy runs. */
export const RELEASE_WORKFLOW = '.github/workflows/release.yml';

/**
 * The reusable workflow that checks, builds and signs a release, and the ref
 * it is always called at. Its certificate's identity (Fulcio's
 * `job_workflow_ref`) is this file at this ref, whatever called it; that is
 * the signer an install accepts, so a tagged commit's own release.yml cannot
 * sign one.
 */
export const RELEASE_SIGNER = '.github/workflows/release-build.yml';
export const RELEASE_SIGNER_REF = 'refs/heads/main';

/** The certificate identity of a repository's release signer, under the name the release was made in. */
export function releaseSignerIdentity(repo: string): string {
  return `https://github.com/${repo}/${RELEASE_SIGNER}@${RELEASE_SIGNER_REF}`;
}

// ------------------------------------------------------------------ the project's names

/** Whether a name is OpenADLC's own repository, by its name now or a former one, in any case. */
export function isProjectRepository(repo: string): boolean {
  const name = repo.toLowerCase();
  return name === PROJECT_REPOSITORY.toLowerCase() || PROJECT_FORMER_REPOSITORIES.some((former) => former.repository.toLowerCase() === name);
}

/**
 * The name a release of `repo` was published under: for OpenADLC's own
 * repository, by any of its names, the first former name whose last release
 * is at or above `tag`, else PROJECT_REPOSITORY; any other repository's is
 * its own name. Its image path, the `--repo` and signer its attestation is
 * checked against, and the workflow run it expects all follow this name, as
 * the release carried them when it was made. What the release is listed and
 * downloaded under, and the id it is pinned to, do not: those are today's.
 * A transfer leaves a container package where it was, so v0.1.43's images
 * are at ghcr.io/620legal/openadlc whatever the repository is called now
 * (docs/adr/0105-a-release-is-found-under-the-name-it-was-published-under.md).
 */
export function releasePublishedUnder(repo: string, tag: string): string {
  if (!isProjectRepository(repo)) return repo;
  const version = releaseVersion(tag);
  if (version) {
    for (const former of PROJECT_FORMER_REPOSITORIES) {
      const last = releaseVersion(former.lastRelease);
      if (last && compareVersions(version, last) <= 0) return former.repository;
    }
  }
  return PROJECT_REPOSITORY;
}

/** Whether a release of `repo` was published under a name the repository no longer has: one whose image bundles are read beside its image (`registryAttestationBundles`). */
export function publishedUnderFormerName(repo: string, tag: string): boolean {
  return isProjectRepository(repo) && releasePublishedUnder(repo, tag) !== PROJECT_REPOSITORY;
}

/**
 * Every path, in lower case, a release image of `repo` may be under on the
 * registry, for what holds an image without its tag (hostd's restart, the
 * host's unit, the way back a stopped run gives): each of OpenADLC's names
 * for its own repository, and only `repo` for any other.
 */
export function releaseImagePaths(repo: string): string[] {
  if (!isProjectRepository(repo)) return [repo.toLowerCase()];
  return [PROJECT_REPOSITORY, ...PROJECT_FORMER_REPOSITORIES.map((former) => former.repository)].map((name) => name.toLowerCase());
}

/** Inside the archive, at the top: the commit and tree it was built from. */
export const RELEASE_MANIFEST = 'openadlc-release.json';

/** The checksum file, in `sha256sum`'s format. */
export const RELEASE_CHECKSUMS = 'SHA256SUMS';

/** What the attestation states: SLSA build provenance. */
export const RELEASE_PREDICATE = 'https://slsa.dev/provenance/v1';

/**
 * The three files every release carries. A release made since releases
 * recorded their images' digests also carries `RELEASE_IMAGE_DIGESTS`, which
 * one made before does not, so it is not one of these.
 */
export function releaseAssets(tag: string): { archive: string; bundle: string; checksums: string } {
  return {
    archive: `openadlc-${tag}.tar.gz`,
    bundle: `openadlc-${tag}.tar.gz.sigstore.json`,
    checksums: RELEASE_CHECKSUMS,
  };
}

/** Where a release's file is downloaded from: the release's own address, never one a response named. */
export function releaseAssetUrl(repo: string, tag: string, name: string): string {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

export type ReleaseVersion = readonly [number, number, number];

/** A tag's three numbers, or null for anything that is not a version tag. */
export function releaseVersion(tag: string): ReleaseVersion | null {
  const match = RELEASE_TAG.exec(tag);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Negative when `a` is older than `b`. */
export function compareVersions(a: ReleaseVersion, b: ReleaseVersion): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// ------------------------------------------------------------------ the archive

export interface ReleaseManifest {
  format: 1;
  tag: string;
  commit: string;
  tree: string;
}

const OBJECT_ID = /^[0-9a-f]{40}$/;

/**
 * `openadlc-release.json`, or null for anything else. Strict: the workflow
 * writes exactly these four keys, so anything more or less is not one it wrote.
 */
export function parseReleaseManifest(text: string): ReleaseManifest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'commit,format,tag,tree') return null;
  if (record.format !== 1) return null;
  if (typeof record.tag !== 'string' || !RELEASE_TAG.test(record.tag)) return null;
  if (typeof record.commit !== 'string' || !OBJECT_ID.test(record.commit)) return null;
  if (typeof record.tree !== 'string' || !OBJECT_ID.test(record.tree)) return null;
  return { format: 1, tag: record.tag, commit: record.commit, tree: record.tree };
}

/**
 * The SHA-256 `SHA256SUMS` gives a file, or null when it gives none, or two.
 * `sha256sum`'s format: the hash, then two spaces, or a space and `*` for its
 * binary mode, then the name.
 */
export function checksumOf(sums: string, name: string): string | null {
  const found = new Set<string>();
  for (const line of sums.split('\n')) {
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.replace(/\r$/, ''));
    if (match && match[2] === name) found.add(match[1]!);
  }
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

/** A built output's directory: each package's and app's `dist/`, and the console's `.next/`. */
const ROOT = /^(?:(?:packages|apps)\/[a-z0-9][a-z0-9-]*\/dist|apps\/console\/\.next)$/;
const UNDER_ROOT = /^(?:(?:packages|apps)\/[a-z0-9][a-z0-9-]*\/dist|apps\/console\/\.next)\//;
/** The directories a root sits in, which another tar may write as entries of their own. */
const ABOVE_ROOT = /^(?:packages|apps)(?:\/[a-z0-9][a-z0-9-]*)?$/;
/** The console's build cache: this machine's, and large. */
const CACHE = /^apps\/console\/\.next\/cache(?:\/|$)/;

/** Whether a directory is one of the roots of the built output (`apps/bridge/dist`). */
export function isBuiltRoot(path: string): boolean {
  return ROOT.test(path);
}

/** The root a path of the built output is in, or null: every root is three names deep. */
export function builtRootOf(path: string): string | null {
  const candidate = path.split('/').slice(0, 3).join('/');
  return ROOT.test(candidate) ? candidate : null;
}

/**
 * Whether an archive's entry may be unpacked: `openadlc-release.json`, and
 * directories and regular files of the built output, at a relative path with
 * no `.` or `..` in it. Anything else refuses the whole archive; links are
 * refused before this is asked, by their type.
 */
export function archivePathAllowed(path: string, type: 'file' | 'directory'): boolean {
  if (path.length === 0 || path.length > 1024) return false;
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false;
  const parts = path.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return false;
  if (CACHE.test(path)) return false;
  if (type === 'file') return path === RELEASE_MANIFEST || UNDER_ROOT.test(path);
  return ROOT.test(path) || UNDER_ROOT.test(path) || ABOVE_ROOT.test(path);
}

// ------------------------------------------------------------------ the attestation

/**
 * The `gh` arguments that check a release's attestation, exactly as
 * docs/self-hosting.md#checking-a-release gives them and `release-build.yml`
 * runs them before it publishes. `--bundle` reads the attestation from the
 * file the release carries, so no GitHub sign-in is needed. The signer's own
 * commit is not pinned: it is main's at the time of the release. The name
 * checked is the one the release was published under (`releasePublishedUnder`),
 * which its certificate carries.
 */
export function attestationCheckArgs(input: { archive: string; bundle: string; repo: string; tag: string; commit: string }): string[] {
  const published = releasePublishedUnder(input.repo, input.tag);
  return [
    'attestation',
    'verify',
    input.archive,
    '--bundle',
    input.bundle,
    '--repo',
    published,
    '--cert-identity',
    releaseSignerIdentity(published),
    '--source-ref',
    `refs/tags/${input.tag}`,
    '--source-digest',
    input.commit,
    '--deny-self-hosted-runners',
    '--predicate-type',
    RELEASE_PREDICATE,
  ];
}

/**
 * The container images a release publishes beside its archive, for an
 * install that runs images rather than a checkout (a Google Cloud install).
 * `service` is `infra/local/Dockerfile.service`, which the bridge and hostd
 * both run; `console` is `infra/local/Dockerfile.console`. Each is tagged
 * with the release's version tag and nothing else: a moving tag would let
 * what an install runs change under a name it already checked.
 *
 * The bot image is not one of them. It holds Claude Code, whose licence lets
 * a person install it for their own use but not redistribute it, so every
 * install builds its own (`infra/local/build-bot-image.sh`, which says the
 * same), and its weekly engine update rebuilds it.
 */
export const RELEASE_IMAGES = ['service', 'console'] as const;
export type ReleaseImage = (typeof RELEASE_IMAGES)[number];

/** Where the images are pushed, and the one platform they are built for: Cloud Run and the host run linux/amd64 only. */
export const RELEASE_IMAGE_REGISTRY = 'ghcr.io';
export const RELEASE_IMAGE_PLATFORM = 'linux/amd64';

/**
 * A release's image's name, without tag or digest, under the name the release
 * was published under (`releasePublishedUnder`): a transfer does not move a
 * container package. The registry takes repository names in lower case only.
 */
export function releaseImageName(repo: string, image: ReleaseImage, tag: string): string {
  return `${RELEASE_IMAGE_REGISTRY}/${releasePublishedUnder(repo, tag).toLowerCase()}/${image}`;
}

/** The same name without the registry: the path on ghcr.io, and in an install's mirror of it. */
export function releaseImagePath(repo: string, image: ReleaseImage, tag: string): string {
  return releaseImageName(repo, image, tag).slice(RELEASE_IMAGE_REGISTRY.length + 1);
}

/**
 * The name a release tags an image with. An install takes the digest the
 * release recorded (`RELEASE_IMAGE_DIGESTS`) and deploys that, never the tag;
 * only a release from before releases recorded them is resolved by its tag.
 */
export function releaseImageRef(repo: string, image: ReleaseImage, tag: string): string {
  return `${releaseImageName(repo, image, tag)}:${tag}`;
}

/** An image's digest, in the one form ghcr.io and the attestations give it. */
export const IMAGE_DIGEST = /^sha256:[0-9a-f]{64}$/;

/**
 * The release's file that records its images' digests: for each of
 * `RELEASE_IMAGES`, the digest `push` pushed and `publish` attested and
 * checked, written by `publish` and listed in `SHA256SUMS` beside the
 * archive. An install takes each image by the digest recorded here. Taken by
 * its tag, as v0.1.2 to v0.1.4 were, an image was whatever the tag named when
 * the install looked, and the tag is a name on ghcr.io that anyone who can
 * write the repository's packages can push again: every install would then
 * have refused the release, whose attestations are of the digest the tag used
 * to name. A release made before this has no such file, and its tags are
 * resolved as they were.
 */
export const RELEASE_IMAGE_DIGESTS = 'images.json';

/** What `images.json` holds: the release it records, and each image's digest. */
export interface ReleaseImageDigests {
  format: 1;
  tag: string;
  commit: string;
  images: Record<ReleaseImage, string>;
}

/**
 * `images.json`, or null for anything else. Strict, as the archive's
 * manifest is: the workflow writes exactly these keys and these images.
 */
export function parseImageDigests(text: string): ReleaseImageDigests | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'commit,format,images,tag') return null;
  if (record.format !== 1) return null;
  if (typeof record.tag !== 'string' || !RELEASE_TAG.test(record.tag)) return null;
  if (typeof record.commit !== 'string' || !OBJECT_ID.test(record.commit)) return null;
  const images = record.images;
  if (!images || typeof images !== 'object' || Array.isArray(images)) return null;
  if (Object.keys(images).sort().join(',') !== [...RELEASE_IMAGES].sort().join(',')) return null;
  const digests = {} as Record<ReleaseImage, string>;
  for (const image of RELEASE_IMAGES) {
    const digest = (images as Record<string, unknown>)[image];
    if (typeof digest !== 'string' || !IMAGE_DIGEST.test(digest)) return null;
    digests[image] = digest;
  }
  return { format: 1, tag: record.tag, commit: record.commit, images: digests };
}

/** Whether a release recorded its images' digests: one from before releases did lists no `images.json`. */
export function recordsImageDigests(release: Pick<PublishedRelease, 'assets'>): boolean {
  return release.assets.includes(RELEASE_IMAGE_DIGESTS);
}

/**
 * The digests a release recorded, from its `SHA256SUMS` and `images.json` as
 * downloaded, or why they cannot be taken: the file must be the one
 * `SHA256SUMS` gives, and record this release, and this commit when the
 * caller knows it. Either is a refusal, never a fall back onto the tags: a
 * release that records its digests is taken by them or not at all.
 */
export function recordedImageDigests(input: { tag: string; commit?: string; sums: string; file: Buffer }): { images: Record<ReleaseImage, string> } | { problem: string } {
  const name = RELEASE_IMAGE_DIGESTS;
  const stated = checksumOf(input.sums, name);
  if (!stated) return { problem: `${input.tag}'s ${RELEASE_CHECKSUMS} does not give one SHA-256 for ${name}` };
  const actual = createHash('sha256').update(input.file).digest('hex');
  if (actual !== stated) return { problem: `${input.tag}'s ${name} has SHA-256 ${actual}, and ${RELEASE_CHECKSUMS} says ${stated}: the download is not the release's` };
  const record = parseImageDigests(input.file.toString('utf8'));
  if (!record) return { problem: `${input.tag}'s ${name} is not a record of its images' digests in the release's format` };
  if (record.tag !== input.tag) return { problem: `${input.tag}'s ${name} records the images of ${record.tag}` };
  if (input.commit !== undefined && record.commit !== input.commit) {
    return { problem: `${input.tag}'s ${name} records images built from ${record.commit}, not from ${input.commit}, the commit ${input.tag} is on` };
  }
  return { images: record.images };
}

/** A release's tag on the registry that names another digest now than the one the release recorded. */
export interface MovedImageTag {
  tag: string;
  image: ReleaseImage;
  /** The digest the release recorded, which is the one taken. */
  recorded: string;
  /** The digest the tag names now. */
  now: string;
}

/**
 * A moved tag, as Settings → System's row and `openadlc cloud update` report
 * it. Nothing an install takes changes with it, but someone who can write
 * the packages pushed a release's tag again, and a person should know.
 */
export function movedTagWords(repo: string, moved: MovedImageTag): string {
  return `${releaseImageRef(repo, moved.image, moved.tag)} names ${moved.now} now, not ${moved.recorded}, the digest ${moved.tag} recorded: the tag was pushed again since the release, and the recorded digest is the one taken`;
}

/**
 * Where an image's attestation bundles are read: GitHub's attestations API,
 * which answers a public repository's without a sign-in. `gh` with
 * `--bundle-from-oci` was tried first and still asks for a GitHub sign-in
 * (and, given a dummy token, says it was denied), so the bridge on Cloud Run,
 * which has none, could not have checked an image at all.
 *
 * Only for a release published under the repository's name now: after a
 * transfer GitHub answers 404 here for an image attested under the former
 * name, by either name, and its former owner's endpoint wants a sign-in. Such
 * a release's bundles are read from the registry instead
 * (`registryAttestationBundles`, `publishedUnderFormerName`).
 */
export function imageAttestationsUrl(repo: string, digest: string): string {
  return `https://api.github.com/repos/${repo}/attestations/${encodeURIComponent(digest)}`;
}

/** What `registryAttestationBundles` is given to ask the registry with: a GET, its body read whole. */
export type RegistryGet = (url: string, headers: Record<string, string>) => Promise<{ status: number; body: Buffer }>;

/** How big an image's attestations may be, read from the API or the registry: a bundle is some kilobytes, and a digest has a few. */
export const IMAGE_ATTESTATIONS_LIMIT = 4 * 1024 * 1024;

const SIGSTORE_BUNDLE = 'application/vnd.dev.sigstore.bundle.v0.3+json';
const OCI_INDEX = 'application/vnd.oci.image.index.v1+json';
const OCI_MANIFEST = 'application/vnd.oci.image.manifest.v1+json';

/**
 * Every attestation bundle the registry keeps beside an image, each as one
 * line of JSON, as `gh attestation verify --bundle` reads them, with no
 * sign-in. release-build.yml has pushed each image's attestation to the
 * registry beside it (`push-to-registry`) since v0.1.2, and a transfer leaves
 * the package where it was, so this is where a release published under a
 * former name still has them. ghcr.io answers the OCI referrers API with 404,
 * so they are read by the fallback tag the spec gives a subject's referrers,
 * `sha256-<hex>`: an index of the bundles' manifests, each one layer. Every
 * manifest and blob is taken only when its bytes hash to the digest that
 * named it, and the whole read is bounded. What it reads is still data: only
 * what gh verifies against Sigstore's root counts.
 */
export async function registryAttestationBundles(input: { path: string; digest: string; get: RegistryGet }): Promise<string[]> {
  const { path, digest, get } = input;
  if (!IMAGE_DIGEST.test(digest)) throw new Error(`${digest} is not an image digest`);
  const issued = await get(`https://${RELEASE_IMAGE_REGISTRY}/token?scope=${encodeURIComponent(`repository:${path}:pull`)}&service=${RELEASE_IMAGE_REGISTRY}`, {});
  let token: unknown;
  try {
    token = (JSON.parse(issued.body.toString('utf8')) as { token?: unknown }).token;
  } catch {
    token = undefined;
  }
  if (issued.status !== 200 || typeof token !== 'string' || !token) throw new Error(`${RELEASE_IMAGE_REGISTRY} gave no anonymous pull of ${path} (HTTP ${issued.status})`);
  const authorization = `Bearer ${token}`;
  let read = 0;
  const fetchDigested = async (kind: 'manifests' | 'blobs', reference: string, accept: string | null, expected: string | null): Promise<Buffer | null> => {
    const answer = await get(`https://${RELEASE_IMAGE_REGISTRY}/v2/${path}/${kind}/${reference}`, { authorization, ...(accept ? { accept } : {}) });
    if (answer.status === 404 && expected === null) return null;
    if (answer.status !== 200) throw new Error(`${RELEASE_IMAGE_REGISTRY} answered ${answer.status} for ${path}'s ${kind === 'blobs' ? 'blob' : 'manifest'} ${reference}`);
    read += answer.body.length;
    if (read > IMAGE_ATTESTATIONS_LIMIT) throw new Error(`${path}'s attestations of ${digest} are more than ${IMAGE_ATTESTATIONS_LIMIT} bytes, more than an image's are`);
    if (expected !== null) {
      const actual = `sha256:${createHash('sha256').update(answer.body).digest('hex')}`;
      if (actual !== expected) throw new Error(`${RELEASE_IMAGE_REGISTRY} served ${actual} for ${path}'s ${expected}`);
    }
    return answer.body;
  };
  const parse = (bytes: Buffer, what: string): Record<string, unknown> => {
    try {
      const value = JSON.parse(bytes.toString('utf8')) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // Refused below.
    }
    throw new Error(`${what} is not JSON`);
  };
  // None kept is the registry's 404, which is the same as an empty list here.
  const indexBytes = await fetchDigested('manifests', digest.replace(':', '-'), OCI_INDEX, null);
  if (!indexBytes) return [];
  const index = parse(indexBytes, `${path}'s attestations of ${digest}`);
  const manifests = Array.isArray(index.manifests) ? (index.manifests as Record<string, unknown>[]) : [];
  const bundles: string[] = [];
  for (const entry of manifests.slice(0, 32)) {
    if (!entry || entry.artifactType !== SIGSTORE_BUNDLE || typeof entry.digest !== 'string' || !IMAGE_DIGEST.test(entry.digest)) continue;
    const manifest = parse((await fetchDigested('manifests', entry.digest, OCI_MANIFEST, entry.digest))!, `${path}'s manifest ${entry.digest}`);
    const layers = Array.isArray(manifest.layers) ? (manifest.layers as Record<string, unknown>[]) : [];
    for (const layer of layers.slice(0, 8)) {
      if (!layer || layer.mediaType !== SIGSTORE_BUNDLE || typeof layer.digest !== 'string' || !IMAGE_DIGEST.test(layer.digest)) continue;
      const bundle = parse((await fetchDigested('blobs', layer.digest, null, layer.digest))!, `${path}'s blob ${layer.digest}`);
      bundles.push(JSON.stringify(bundle));
    }
  }
  return bundles;
}

/**
 * The check an image must pass before an install runs it: the same signer,
 * source and runner as the archive's (`attestationCheckArgs`), for the image
 * at that digest, against the bundles read from `imageAttestationsUrl` and
 * written one per line to a file (the API returns every attestation of the
 * digest; gh takes the one with `--predicate-type`'s predicate). With
 * `--bundle` gh needs no sign-in, as for the archive: checked on 2026-10-22
 * with gh 2.100.0, an empty config and no token, against v0.1.1's archive.
 */
export function imageAttestationCheckArgs(input: { repo: string; image: ReleaseImage; digest: string; tag: string; commit: string; bundle: string }): string[] {
  const published = releasePublishedUnder(input.repo, input.tag);
  return [
    'attestation',
    'verify',
    `oci://${releaseImageName(input.repo, input.image, input.tag)}@${input.digest}`,
    '--bundle',
    input.bundle,
    '--repo',
    published,
    '--cert-identity',
    releaseSignerIdentity(published),
    '--source-ref',
    `refs/tags/${input.tag}`,
    '--source-digest',
    input.commit,
    '--deny-self-hosted-runners',
    '--predicate-type',
    RELEASE_PREDICATE,
  ];
}

/** The flags of `gh attestation verify` that check needs, which an older GitHub CLI does not have. */
export const ATTESTATION_FLAGS = ['--bundle', '--cert-identity', '--source-ref', '--source-digest', '--deny-self-hosted-runners'] as const;

// ------------------------------------------------------------------ choosing

/** A release as GitHub lists it, reduced to what choosing reads. */
export interface PublishedRelease {
  tag: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: string | null;
  /** The names of its files. */
  assets: readonly string[];
  /** GitHub's `immutable`: its files and tag can no longer change. */
  immutable: boolean;
}

/**
 * The newest release an install may take: a published version tag, neither a
 * draft nor a prerelease, immutable, carrying all three files. Newest by
 * version, not by date, so a fix published for an older line is never taken
 * over a newer one. A release missing a file, or one GitHub does not hold
 * immutable (its files could be replaced after the check), is passed over and
 * named, so the row can say why the version a person just tagged is not
 * offered.
 */
export function latestRelease(releases: readonly PublishedRelease[]): { release: PublishedRelease | null; incomplete: string[]; mutable: string[] } {
  const { releases: takeable, incomplete, mutable } = takeableReleases(releases);
  return { release: takeable[0] ?? null, incomplete, mutable };
}

/**
 * Every release an install may take, newest first, and the ones passed over.
 * An update tries them in this order, so a newest one that fails its check,
 * someone's hand-made `v999.0.0` say, is passed over rather than stalling
 * every update after it.
 */
export function takeableReleases(releases: readonly PublishedRelease[]): { releases: PublishedRelease[]; incomplete: string[]; mutable: string[] } {
  const takeable: { release: PublishedRelease; version: ReleaseVersion }[] = [];
  const incomplete: string[] = [];
  const mutable: string[] = [];
  for (const release of releases) {
    const version = releaseVersion(release.tag);
    if (!version || release.draft || release.prerelease) continue;
    const { archive, bundle, checksums } = releaseAssets(release.tag);
    if (![archive, bundle, checksums].every((name) => release.assets.includes(name))) {
      incomplete.push(release.tag);
      continue;
    }
    if (!release.immutable) {
      mutable.push(release.tag);
      continue;
    }
    takeable.push({ release, version });
  }
  takeable.sort((a, b) => compareVersions(b.version, a.version));
  return { releases: takeable.map((one) => one.release), incomplete, mutable };
}

/**
 * A repository's releases, page by page as GitHub lists them (newest first),
 * until `enough` says the pages read hold what is wanted, a page comes back
 * short (the list's end), or `maxPages` were read. A cloud install needs the
 * release it runs and every version above it, and each release's version is
 * above every one before it, so those are all on the pages up to the one in
 * use. Reading one page of 30 or 100 took an install whose release had
 * fallen off it for one that runs no release at all. `enough` is told the
 * page just read and everything read so far.
 */
export async function readReleasePages(
  page: (n: number) => Promise<PublishedRelease[]>,
  enough: (got: readonly PublishedRelease[], all: readonly PublishedRelease[]) => boolean | Promise<boolean>,
  options: { perPage: number; maxPages?: number },
): Promise<PublishedRelease[]> {
  const all: PublishedRelease[] = [];
  for (let n = 1; n <= (options.maxPages ?? 50); n += 1) {
    const got = await page(n);
    all.push(...got);
    if (await enough(got, all)) break;
    if (got.length < options.perPage) break;
  }
  return all;
}

// ------------------------------------------------------------------ one release at a time

/** Why a cloud install never skips a release, as the row and the records say it. */
export const ONE_RELEASE_AT_A_TIME = 'a cloud install takes one release at a time, since its bridge and its host each migrate the database as they start';

/**
 * The next release after the one in use, and the newest: the release a cloud
 * install takes is the first above it, whatever is newer. Counted over every
 * published version tag, takeable or not, so one that cannot be taken stops
 * the install where it is (`untakeableReason`) rather than being jumped over.
 * Null for both when nothing is ahead of it. The bridge's self-update and
 * `openadlc cloud update` both choose with it: when each counted its own way,
 * the CLI took a release past one the bridge stopped at.
 */
export function nextRelease(releases: readonly PublishedRelease[], inUse: string): { next: PublishedRelease | null; newest: PublishedRelease | null } {
  const current = releaseVersion(inUse);
  if (!current) return { next: null, newest: null };
  const ahead = releases
    .filter((release) => !release.draft && !release.prerelease)
    .map((release) => ({ release, version: releaseVersion(release.tag) }))
    .filter((one): one is { release: PublishedRelease; version: NonNullable<ReturnType<typeof releaseVersion>> } => one.version !== null && compareVersions(one.version, current) > 0)
    .sort((a, b) => compareVersions(a.version, b.version));
  return { next: ahead[0]?.release ?? null, newest: ahead.at(-1)?.release ?? null };
}

/** Why a release cannot be taken, as `takeableReleases` judges it, or null when it can. */
export function untakeableReason(release: PublishedRelease): string | null {
  const { releases, incomplete } = takeableReleases([release]);
  if (releases.length > 0) return null;
  if (incomplete.length > 0) return 'is a release without all three files';
  return 'is not an immutable release, so its files could still be replaced (docs/development.md#once-per-repository)';
}

/** What a cloud install says when the next release is one it cannot take: it stays, and takes no later one. */
export function nextReleaseRefused(next: string, why: string, inUse: string): string {
  return `the next release, ${next}, ${why}; ${ONE_RELEASE_AT_A_TIME}, so it stays on ${inUse} and takes no later one: roll it past ${next} by hand with openadlc cloud update --release <tag> if that is meant`;
}

const SHA = /^[0-9a-f]{40}$/;

/** Whether a value is a full commit id: what GitHub's API answers is checked before git is given it. */
export function isCommitId(value: unknown): value is string {
  return typeof value === 'string' && SHA.test(value);
}

// ------------------------------------------------------------------ the record

/** How a run ended. `current` and `skipped` changed nothing; `failed` says at which step. */
export type SelfUpdateState = 'updated' | 'current' | 'skipped' | 'failed';

/** Where a run is: making the release ready beside the install, waiting for the tasks, or restarting onto it. */
export type SelfUpdatePhase = 'preparing' | 'waiting' | 'restarting';

/** What started a run. */
export type SelfUpdateTrigger = 'schedule' | 'console';

/** The run in flight, as `selfUpdateRun` keeps it so a bridge that restarts goes on with it. */
export interface SelfUpdateRun {
  phase: SelfUpdatePhase;
  tag: string;
  /** The commit the install ran when the run started. */
  from: string;
  /** The release's commit. */
  to: string;
  trigger: SelfUpdateTrigger;
  actor: string;
  startedAt: string;
  /** The process restarting the install, once there is one. */
  pid: number | null;
}

/** How the last run ended, as `selfUpdateLast` keeps it. */
export interface SelfUpdateLast {
  state: SelfUpdateState;
  trigger: SelfUpdateTrigger;
  actor: string;
  /** The commit the run started from; null when it never read one. */
  from: string | null;
  /** The commit the install ended on. */
  to: string | null;
  tag: string | null;
  reason: string;
  /** For a failure, the step it failed at. */
  step?: string;
  /** For a failed restart that put the install back, the commit it is on. */
  restoredTo?: string;
  /** The checkout's origin names a repository that has moved, and the run took the release from where it is now. */
  repositoryMove?: RepositoryMove;
  startedAt: string;
  finishedAt: string;
}

/**
 * What `openadlc self-update apply` leaves for the bridge that comes up after
 * it, in `run/self-update-result.json`: the bridge it stopped cannot be told.
 */
export interface SelfUpdateResultFile {
  format: 1;
  state: 'updated' | 'failed';
  tag: string;
  from: string;
  /** The commit the checkout is on now. */
  to: string;
  step?: string;
  reason: string;
  restoredTo?: string;
  finishedAt: string;
}

export function parseResultFile(text: string): SelfUpdateResultFile | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Partial<SelfUpdateResultFile>;
  if (record.format !== 1 || (record.state !== 'updated' && record.state !== 'failed')) return null;
  if (typeof record.tag !== 'string' || typeof record.from !== 'string' || typeof record.to !== 'string') return null;
  if (typeof record.reason !== 'string' || typeof record.finishedAt !== 'string') return null;
  return {
    format: 1,
    state: record.state,
    tag: record.tag,
    from: record.from,
    to: record.to,
    reason: record.reason,
    finishedAt: record.finishedAt,
    ...(typeof record.step === 'string' ? { step: record.step } : {}),
    ...(typeof record.restoredTo === 'string' ? { restoredTo: record.restoredTo } : {}),
  };
}

/** Where a run keeps its files under the install's home. */
export function selfUpdatePaths(home: string, tag: string): {
  root: string;
  download: string;
  tree: string;
  previous: string;
  result: string;
  log: string;
} {
  const root = join(home, 'self-update', tag);
  return {
    root,
    download: join(root, 'download'),
    tree: join(root, 'tree'),
    previous: join(root, 'previous'),
    result: join(home, 'run', 'self-update-result.json'),
    log: join(home, 'run', 'self-update.log'),
  };
}

// ------------------------------------------------------------------ what runs

/**
 * The environment a release's `pnpm install` runs in: enough to find the
 * tools, the store and a proxy, and to build node-pty, and nothing of the
 * bridge's. Install scripts are the release's dependencies' code; given the
 * bridge's environment they would have had the database URL, the webhook
 * secret and every other credential the services are started with.
 */
const INSTALL_ENV = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TMPDIR',
  'TMP',
  'TEMP',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'PNPM_HOME',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  // What node-gyp reads to build node-pty.
  'PYTHON',
  'CC',
  'CXX',
  'CFLAGS',
  'CXXFLAGS',
  'LDFLAGS',
  'MAKEFLAGS',
  'DEVELOPER_DIR',
  'SDKROOT',
] as const;

/** An npm or pnpm setting that carries a credential rather than where to find the registry or the store. */
const CREDENTIAL_SETTING = /auth|token|password|_pass|secret|cert|key/i;

export function releaseInstallEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { CI: '1' };
  for (const name of INSTALL_ENV) if (env[name] !== undefined) out[name] = env[name];
  // The registry, the store, a proxy: how npm and pnpm are set up here. Not
  // a registry's token, which the public registry this installs from needs none of.
  for (const [name, value] of Object.entries(env)) {
    if (/^npm_config_/i.test(name) && !CREDENTIAL_SETTING.test(name) && value !== undefined) out[name] = value;
  }
  return out;
}

/**
 * A setting or field whose name ends in a credential's word, then `=`, `:` or
 * JSON's `":"`, and its value: `token=`, `access_token=`, `client_secret=`,
 * `api_key=`, `_authToken=`, `PGPASSWORD=`, an OAuth `code=`,
 * `"token":"…"`, `x-openadlc-console-secret: …`. The name is matched to its
 * end, not at a word boundary, which `_token` and `_secret` do not have.
 */
const CREDENTIAL_FIELD = /([A-Za-z0-9_.-]*(?:token|secret|password|passwd|pwd|key|code|auth|credentials?))(["']?\s*[:=]\s*["']?)([^\s"'&,;}]+)/gi;
/** `Authorization: token <hex>`, `Bearer …`, `Basic …`. */
const AUTHORIZATION = /(authorization["']?\s*[:=]\s*["']?(?:bearer|token|basic)\s+)[^\s"',;}]+/gi;
/** npm's automation and publish tokens, by their prefix. */
const NPM_TOKEN = /\bnpm_[A-Za-z0-9]{20,}\b/g;

/**
 * Words from a command, made safe to keep: they go into the last result, the
 * audit log, the bridge's log and a card. Credentials by their shape
 * (`redactSecrets`), npm's tokens, an Authorization header's value, and the
 * value of any field named for a credential, such as the console's sign-in
 * link `openadlc up` prints.
 */
export function safeWords(text: string): string {
  return redactSecrets(text)
    .replace(AUTHORIZATION, '$1[redacted]')
    .replace(NPM_TOKEN, '[redacted]')
    .replace(CREDENTIAL_FIELD, (match, name: string, separator: string, value: string) => (value === '[redacted]' ? match : `${name}${separator}[redacted]`));
}

/**
 * What `gh attestation verify --format json` adds to its exit code: the run
 * behind each verified attestation was the push of this tag, started by this
 * repository's release.yml at it. The identity flags already pin the signer
 * to release-build.yml at main and the source to the tag; this is the caller,
 * which only reads Fulcio's own certificate fields (`buildTrigger`,
 * `buildConfigURI`), not anything the workflow wrote. And the repository the
 * run was in is the one expected by its id (`sourceRepositoryIdentifier`),
 * not only by its name: a namesake that took a freed name passes every name
 * check. Null when it all holds.
 */
export function attestationRunProblem(output: string, input: { repo: string; tag: string; repositoryId: ExpectedRepositoryId }): string | null {
  const certificates = verifiedCertificates(output);
  if (typeof certificates === 'string') return certificates;
  // The run was the repository's under the name it had then; the id below holds whichever name it was to the same repository.
  const caller = `https://github.com/${releasePublishedUnder(input.repo, input.tag)}/${RELEASE_WORKFLOW}@refs/tags/${input.tag}`;
  for (const certificate of certificates) {
    if (certificate.buildTrigger !== 'push') return `the attestation was made by a run started by ${String(certificate.buildTrigger ?? 'nothing it names')}, not by the push of ${input.tag}`;
    if (certificate.buildConfigURI !== caller) return `the attestation was made by a run of ${String(certificate.buildConfigURI ?? 'a workflow it does not name')}, not of ${caller}`;
    // gh's `--repo` and `--cert-identity` compare names only, and gh has no
    // flag for the id: with `--bundle`, its help says, it "cannot detect
    // whether the repository or owner has since been renamed, or whether a
    // different repository or owner now uses that name". The id is Fulcio's
    // own extension of the certificate gh verified.
    const found = certificate.sourceRepositoryIdentifier;
    if (found !== input.repositoryId.id) return repositoryIdRefusal(input.repo, input.repositoryId, typeof found === 'string' && found ? found : null);
  }
  return null;
}

/** Each verified entry's certificate, as gh's `--format json` prints it, or why there are none. */
function verifiedCertificates(output: string): Record<string, unknown>[] | string {
  let verified: unknown;
  try {
    verified = JSON.parse(output);
  } catch {
    return 'gh attestation verify did not print the attestations it verified';
  }
  if (!Array.isArray(verified) || verified.length === 0) return 'gh attestation verify verified no attestation';
  return (verified as { verificationResult?: { signature?: { certificate?: Record<string, unknown> } } }[]).map((entry) => entry?.verificationResult?.signature?.certificate ?? {});
}

// ------------------------------------------------------------------ the repository's id

/** A GitHub repository id as the certificate carries it: decimal digits, no leading zero. */
export const REPOSITORY_ID = /^[1-9][0-9]{0,19}$/;

/**
 * Where the id a release must come from was taken from: OpenADLC's own
 * constant, the cloud module's `release_repository_id`, the install's record
 * of the release it took, or, with none of those, GitHub's answer for the
 * name on this first use, checked against the certificate and then recorded.
 */
export type RepositoryIdSource = 'project' | 'module' | 'recorded' | 'first-use';

export interface ExpectedRepositoryId {
  id: string;
  source: RepositoryIdSource;
}

/** What the bridge keeps in `selfUpdateRepository`: the id it recorded for the name it was configured with. */
export interface ReleaseRepositoryRecord {
  /** The configured name, in lower case: the checkout's origin, or `OPENADLC_RELEASE_REPO`. */
  configured: string;
  id: string;
  /** The name GitHub gave the repository when the id was recorded. */
  name: string;
  /** The release whose attestation named the id. */
  tag: string;
  recordedAt: string;
}

/** `selfUpdateRepository`, or null for anything else. */
export function parseReleaseRepositoryRecord(raw: string | null | undefined): ReleaseRepositoryRecord | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of ['configured', 'id', 'name', 'tag', 'recordedAt']) if (typeof record[key] !== 'string' || !record[key]) return null;
  if (!REPOSITORY_ID.test(record.id as string)) return null;
  return { configured: record.configured as string, id: record.id as string, name: record.name as string, tag: record.tag as string, recordedAt: record.recordedAt as string };
}

/**
 * The repository id a release of `configured` must have been made in, first
 * match wins: OpenADLC's own constant for PROJECT_REPOSITORY or any of its
 * former names (`isProjectRepository`), the cloud module's id, the install's
 * record for this configured name. Null when none applies, the first use. A
 * lookup of the name never supplies it: whoever takes a freed name controls
 * GitHub's answer for it, and only someone with the host changes the
 * configured name, so a record made for another one does not count. A
 * checkout whose origin still names a former name is OpenADLC's, and is held
 * to its id before a module id or a record could say otherwise: whoever took
 * the freed name has another id, which is what refuses their release.
 */
export function expectedRepositoryId(input: { configured: string; moduleId?: string | null; recorded?: ReleaseRepositoryRecord | null }): ExpectedRepositoryId | null {
  const configured = input.configured.toLowerCase();
  if (isProjectRepository(configured)) return { id: PROJECT_REPOSITORY_ID, source: 'project' };
  if (input.moduleId && REPOSITORY_ID.test(input.moduleId)) return { id: input.moduleId, source: 'module' };
  if (input.recorded && input.recorded.configured === configured) return { id: input.recorded.id, source: 'recorded' };
  return null;
}

/** Where an expected id came from, as a refusal and the row say it. */
export function repositoryIdSourceWords(source: RepositoryIdSource): string {
  switch (source) {
    case 'project':
      return "OpenADLC's own repository id, pinned in its code";
    case 'module':
      return "the cloud module's release_repository_id";
    case 'recorded':
      return 'as this install recorded it from a release it took';
    case 'first-use':
      return 'as GitHub answers for the name now, on the first update that records it';
  }
}

/** A release, or GitHub's answer for the name, from another repository than the one expected, naming both ids. */
export function repositoryIdRefusal(repo: string, expected: ExpectedRepositoryId, found: string | null): string {
  const made = found ? `the attestation was made in repository id ${found}` : 'the attestation names no repository id';
  return `${made}, and ${repo} is expected to be repository id ${expected.id} (${repositoryIdSourceWords(expected.source)}): a repository that took the name is not the one this install updates from`;
}

/**
 * The one repository id every verified entry's certificate names, or null
 * when one names none or they disagree.
 */
export function attestedRepositoryId(output: string): string | null {
  const certificates = verifiedCertificates(output);
  if (typeof certificates === 'string') return null;
  const ids = new Set(certificates.map((certificate) => certificate.sourceRepositoryIdentifier));
  const [only] = [...ids];
  return ids.size === 1 && typeof only === 'string' && REPOSITORY_ID.test(only) ? only : null;
}

/** A repository that GitHub answers for its old name under another, with the same id: moved, by a rename or a transfer. */
export interface RepositoryMove {
  from: string;
  to: string;
  id: string;
}

// ------------------------------------------------------------------ writing what must survive

/**
 * Writes a file so that it is either all there or not at all, and on disk
 * before this returns: a temporary file beside it, flushed, renamed over it,
 * and the directory flushed so the rename is too. The restart's record and
 * result are read after a crash, when a half written one would be worse than
 * none. On macOS `fsync` leaves the drive's own cache unflushed, which only
 * `F_FULLFSYNC` forces, and Node offers no way to ask for it: a power cut
 * there can still lose the newest write, though never leave half of one.
 */
export function writeFileDurably(path: string, data: string | Buffer, mode = 0o600): void {
  const temporary = `${path}.${process.pid}.tmp`;
  const fd = openSync(temporary, 'w', mode);
  try {
    writeSync(fd, typeof data === 'string' ? Buffer.from(data) : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
  try {
    const directory = openSync(dirname(path), 'r');
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  } catch {
    // A file system that cannot flush a directory has the rename as it is.
  }
}

// ------------------------------------------------------------------ one checkout, one install

/**
 * Where installs that run from a checkout say so: one file per install's home,
 * under the checkout's `.openadlc/`, which git ignores. Two installs on one
 * machine can run from the same checkout (a developer's real install and its
 * scratch one), and an update of one would fast-forward and swap the files
 * under the other's running services, whose tasks it never waited for.
 */
export function checkoutInstallsDir(checkout: string): string {
  return join(checkout, '.openadlc', 'installs');
}

/** Records that the install at `home` runs from `checkout`. `openadlc up` writes it. */
export function recordCheckoutInstall(checkout: string, home: string): void {
  const dir = checkoutInstallsDir(checkout);
  mkdirSync(dir, { recursive: true });
  const name = createHash('sha256').update(home).digest('hex').slice(0, 16);
  writeFileSync(join(dir, `${name}.json`), `${JSON.stringify({ home })}\n`);
}

/**
 * A process's command line, '' when there is none, or null when nothing can
 * say: `ps`, else Linux's /proc, as the CLI's `psCommand` reads it.
 */
export function processCommandLine(pid: number): string | null {
  try {
    return execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (error) {
    if ((error as { status?: number }).status === 1) return '';
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !existsSync('/proc')) return null;
    try {
      return readFileSync(join('/proc', String(pid), 'cmdline'), 'utf8').split('\0').filter(Boolean).join(' ');
    } catch {
      return '';
    }
  }
}

/**
 * Whether a pid is that service's keeper, by its command line: a pid file
 * outlives a reboot, and its number can be another program's by then. When
 * nothing can say, whether the process is there.
 */
export function isServiceKeeper(service: string, pid: number, commandLine: (pid: number) => string | null = processCommandLine): boolean {
  const line = commandLine(pid);
  if (line !== null) return line.includes(`keep.js ${service} `);
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export interface CheckoutInstall {
  home: string;
  /** The file that says it runs from this checkout. */
  record: string;
}

/**
 * The other installs running from `checkout` now: each recorded home but
 * `home` with a service whose pid file names that service's keeper. A stale
 * record, of an install since stopped or removed, or a pid file a reboot
 * left naming some other program, counts for nothing.
 */
export function otherInstallsRunning(
  checkout: string,
  home: string,
  isKeeper: (service: string, pid: number) => boolean = (service, pid) => isServiceKeeper(service, pid),
): CheckoutInstall[] {
  let names: string[];
  try {
    names = readdirSync(checkoutInstallsDir(checkout)).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  const running: CheckoutInstall[] = [];
  for (const name of names) {
    const record = join(checkoutInstallsDir(checkout), name);
    let other: string;
    try {
      const value = JSON.parse(readFileSync(record, 'utf8')) as { home?: unknown };
      if (typeof value.home !== 'string') continue;
      other = value.home;
    } catch {
      continue;
    }
    if (other === home) continue;
    const live = ['hostd', 'bridge', 'console'].some((service) => {
      try {
        const pid = Number(readFileSync(join(other, 'run', `${service}.pid`), 'utf8').trim());
        return Number.isInteger(pid) && pid > 1 && isKeeper(service, pid);
      } catch {
        return false;
      }
    });
    if (live) running.push({ home: other, record });
  }
  return running;
}

/** Why an update refuses a checkout another install runs from, and the way out. */
export function sharedCheckoutReason(checkout: string, others: readonly CheckoutInstall[]): string {
  const ways = others.map((other) => `stop it (OPENADLC_HOME=${other.home} openadlc down), or, if it is not running, delete ${other.record}`);
  return `another install (${others.map((other) => other.home).join(', ')}) runs from ${checkout} too, and an update would change the files under its running services: give each install its own clone, or ${ways.join('; ')}`;
}

// ------------------------------------------------------------------ a restart cut short

/** What the restart writes before it stops anything, and clears once the checkout is one release again. */
export interface SelfUpdateApplying {
  format: 1;
  tag: string;
  from: string;
  to: string;
  checkout: string;
  step: string;
  startedAt: string;
}

export function selfUpdateApplyingPath(home: string): string {
  return join(home, 'run', 'self-update-applying.json');
}

/**
 * The same record in the checkout itself: two installs can run from one
 * checkout (a scratch install of a developer's), and the other's `up` must
 * refuse a half-swapped tree too, which it would otherwise start, and migrate
 * its own database with. git ignores `.openadlc/`.
 */
export function checkoutApplyingPath(checkout: string): string {
  return join(checkout, '.openadlc', 'applying.json');
}

/**
 * What `openadlc up` says, and refuses, when a restart onto a release stopped
 * partway (power lost, the process killed): the checkout may hold the
 * release's source with part of its built output and the old dependencies,
 * and starting it would run that mix, and the release's migrations. Null when
 * no restart was cut short.
 */
export function applyingRefusal(home: string, checkout?: string): { reason: string; steps: string[] } | null {
  const records = [selfUpdateApplyingPath(home), ...(checkout ? [checkoutApplyingPath(checkout)] : [])].filter((path) => existsSync(path));
  if (records.length === 0) return null;
  let applying: Partial<SelfUpdateApplying> = {};
  for (const path of records) {
    try {
      applying = JSON.parse(readFileSync(path, 'utf8')) as Partial<SelfUpdateApplying>;
      break;
    } catch {
      // Unreadable is still a restart that did not finish.
    }
  }
  const where = applying.checkout ?? checkout ?? 'the checkout';
  const tag = applying.tag ?? 'a release';
  const to = applying.to ?? '<the release commit>';
  const from = applying.from ?? '<the commit before>';
  return {
    reason: `OpenADLC was restarting onto ${tag} and stopped during ${applying.step ?? 'a step'}, so ${where} may hold part of ${tag} and part of what it ran before; it is not started like that`,
    steps: [
      `to finish onto ${tag}: cd ${where} && git merge --ff-only ${to} && pnpm install --frozen-lockfile && pnpm build`,
      `or to go back: cd ${where} && git reset --keep ${from} && pnpm install --frozen-lockfile && pnpm build`,
      `if git refuses either (the restart died inside it): rm -f ${where}/.git/index.lock, then git reset --hard ${to} to finish or ${from} to go back, and the same pnpm install and build; the checkout had no changes of its own when the restart began`,
      `then: rm ${records.join(' ')} && openadlc up`,
    ],
  };
}

/** A failed update, as the console's attention list shows it. */
export interface SelfUpdateAttention {
  kind: 'self-update-failed';
  title: string;
  detail: string;
  at: string;
  href: string;
}

/**
 * The card for the last result, or null. Only a failure needs a person: the
 * install is on what it was, or, after a migration, on the release with a
 * reason to look. It stays until a later run updates or finds it current.
 */
export function selfUpdateAttention(last: SelfUpdateLast | null): SelfUpdateAttention | null {
  if (!last || last.state !== 'failed') return null;
  const onRelease = last.to && last.to !== last.from && !last.restoredTo;
  return {
    kind: 'self-update-failed',
    title: onRelease
      ? `The OpenADLC update to ${last.tag ?? 'the release'} did not finish`
      : `OpenADLC did not update${last.tag ? ` to ${last.tag}` : ''} — it is still on the version it had`,
    detail: last.step ? `${last.step}: ${last.reason}` : last.reason,
    at: last.finishedAt,
    href: '/settings#system',
  };
}
