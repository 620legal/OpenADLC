/**
 * What OpenADLC is called and where the public repository lives. One place,
 * so the GitHub App every install creates is named and links from here, an
 * install takes its releases from here unless told otherwise, and a fork
 * changes them in one file. `package.json` carries the address too, for npm's
 * sake, and infra/gcp's `release_repository` its default, since Terraform reads
 * no TypeScript; a test holds each equal to this.
 */
export const PROJECT_NAME = 'OpenADLC';
/** The public repository as owner/name: where releases come from unless an install names another. */
export const PROJECT_REPOSITORY = 'orzelig/OpenADLC';
export const PROJECT_URL = `https://github.com/${PROJECT_REPOSITORY}`;
/**
 * The names the public repository had before PROJECT_REPOSITORY, oldest
 * first, each with the last release published under it. A transfer moves the
 * releases but not the container packages, and a release's attestation names
 * the repository it was made in by the name it had then: so a release up to
 * `lastRelease` is found, and checked, under `repository`
 * (`releasePublishedUnder`, docs/adr/0105-a-release-is-found-under-the-name-it-was-published-under.md).
 * A later rename or transfer adds the name it leaves here, with the last
 * release made under it; nothing else changes. infra/gcp's
 * `local.project_repositories` lists the same names, and a test holds it equal.
 */
export const PROJECT_FORMER_REPOSITORIES: readonly { repository: string; lastRelease: string }[] = [{ repository: '620legal/OpenADLC', lastRelease: 'v0.1.43' }];
/**
 * The public repository's numeric id, as GitHub and a release certificate's
 * Source Repository Identifier carry it: a decimal string. A name is freed by
 * a rename or a transfer and can be taken by anyone; the id stays with the
 * repository. Self-update accepts a release of PROJECT_REPOSITORY, or of a
 * former name, only when its attestation names this id (`expectedRepositoryId`,
 * docs/adr/0103-a-release-is-pinned-to-its-repositorys-id.md), so it is a
 * constant here and never what a lookup of the name answers.
 */
export const PROJECT_REPOSITORY_ID = '1408842359';
