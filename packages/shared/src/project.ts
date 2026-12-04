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
export const PROJECT_REPOSITORY = '620legal/OpenADLC';
export const PROJECT_URL = `https://github.com/${PROJECT_REPOSITORY}`;
/**
 * The public repository's numeric id, as GitHub and a release certificate's
 * Source Repository Identifier carry it: a decimal string. A name is freed by
 * a rename or a transfer and can be taken by anyone; the id stays with the
 * repository. Self-update accepts a release of PROJECT_REPOSITORY only when
 * its attestation names this id (`expectedRepositoryId`,
 * docs/adr/0103-a-release-is-pinned-to-its-repositorys-id.md), so it is a
 * constant here and never what a lookup of the name answers.
 */
export const PROJECT_REPOSITORY_ID = '1408842359';
