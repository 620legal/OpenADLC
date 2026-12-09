import { audit, people as peopleStore, users as usersStore, type AddedHow, type Role, type User } from '@openadlc/db';
import type { IdentityMode } from './identity.js';
import { HttpFailure } from './router.js';

export type { Role } from '@openadlc/db';

/** How the first admins came to be: the people `Roles` adds while nobody can sign in. */
export type BootstrapHow = Extract<AddedHow, 'first' | 'admin-emails' | 'console-members'>;

/**
 * The role each `/v1` route needs, by method and the path it was registered
 * under. Everything a person does in the console is one of these.
 *
 * A route missing here needs an admin: a new route is safe by default, and
 * `roles.test.ts` fails for one nobody classified, so it is also decided on
 * purpose. A user creates and runs work — files a request, answers the crew's
 * questions and gates, posts in a thread, stops a task and tries it again —
 * and reads the board, the threads, the crew and the costs. Moving a card
 * changes what the crew builds next, and changing a spending limit, a
 * repository, a bot, a model account or any setting changes the install, so
 * those are an admin's.
 */
export const ROUTE_ROLES: Readonly<Record<string, Role>> = {
  // Who is asking, which every page reads.
  'GET /v1/me': 'user',
  // A person's own GitHub account, linked by their own sign-in and unlinked by
  // them: each acts only on the caller's identity (`person-github.ts`).
  'POST /v1/me/github': 'user',
  'GET /v1/me/github/flows/:flowId': 'user',
  'DELETE /v1/me/github': 'user',
  // A person's own notification channel (ADR 0035): each acts only on the
  // caller's own person (`my-notifications-routes.ts`).
  'GET /v1/me/notifications': 'user',
  'PUT /v1/me/notifications': 'user',
  'POST /v1/me/notifications/test': 'user',
  // A person's own push devices (ADR 0048): each lists, adds, tests or removes
  // only the caller's own devices (`my-notifications-routes.ts`).
  'GET /v1/me/push': 'user',
  'POST /v1/me/push/devices': 'user',
  'DELETE /v1/me/push/devices/:id': 'user',
  'POST /v1/me/push/devices/:id/test': 'user',
  'POST /v1/me/push/test': 'user',

  // The board, the crew, the threads and the costs, to read.
  'GET /v1/board': 'user',
  // The running cards' lines, which the board reads every few seconds while one runs.
  'GET /v1/board/activity': 'user',
  // The side panel's running and recent tasks, on every console page.
  'GET /v1/board/panel': 'user',
  // What the crew is doing as it happens, and the tasks live now (`openadlc watch`, `openadlc ls`).
  'GET /v1/board/events': 'user',
  // The same events, thirty days of them a page at a time: the console's bell and Activity page (docs/adr/0081).
  'GET /v1/board/events/history': 'user',
  'GET /v1/board/tasks': 'user',
  'GET /v1/bots': 'user',
  'GET /v1/bots/:name': 'user',
  'GET /v1/threads/:bot': 'user',
  'GET /v1/threads/:bot/stream': 'user',
  // A work item: a request, its issue and its pull request, as one conversation.
  // The work items the command palette can open: open, and closed in the last month.
  'GET /v1/items': 'user',
  'GET /v1/items/:subject': 'user',
  'GET /v1/items/:subject/stream': 'user',
  'GET /v1/gates': 'user',
  'GET /v1/requests': 'user',
  'GET /v1/requests/:id': 'user',
  'GET /v1/tasks': 'user',
  'GET /v1/repos': 'user',
  'GET /v1/attention': 'user',
  // A host check's run and log, which a held approval's card links to: read by
  // whoever reads Needs you, not admins only (#327).
  'GET /v1/host-checks/:id': 'user',
  // Leave it on a held merge, Keep holding on a held promote: only an item in
  // the caller's own Needs you, and nothing on GitHub changes (`attention.ts`).
  'POST /v1/attention/leave': 'user',
  'GET /v1/health': 'user',
  'GET /v1/costs': 'user',
  // The Costs page's range figures, read by the same people as the month's.
  'GET /v1/costs/usage': 'user',
  'GET /v1/insights': 'user',
  // Dependabot and code scanning for everyone; the route leaves secret
  // scanning out of a user's answer without reading it (#377, docs/adr/0086).
  'GET /v1/security/alerts': 'user',
  // The security seat's unfixed findings: already on each pull request on
  // GitHub, from reviews the console shows users anyway (#378, docs/adr/0087).
  'GET /v1/security/findings': 'user',
  'GET /v1/spending/limits': 'user',
  'GET /v1/work/pause': 'user',
  // How long the bridge was away; anyone who saw it may dismiss it for everyone.
  'GET /v1/bridge/gap': 'user',
  'POST /v1/bridge/gap/dismiss': 'user',
  // The crew page names the account each bot thinks with; no key is in it.
  'GET /v1/model-accounts': 'user',

  // Creating and running work.
  'POST /v1/requests': 'user',
  'POST /v1/requests/:id/triage': 'user',
  // Dropping a request the person no longer wants, which nothing starts again.
  'POST /v1/requests/:id/abandon': 'user',
  'POST /v1/tasks/:id/retry': 'user',
  'POST /v1/tasks/:id/stop': 'user',
  'POST /v1/tasks/:id/dismiss': 'user',
  'POST /v1/gates/:id/answer': 'user',
  // A plan change settled in one step (`plan-changes.ts`): approve it and the
  // rest of the work's, ask the designer, refuse what no person approved, or
  // turn approve all off. Each is an answer to the crew's question, as above.
  'POST /v1/gates/:id/approve-all': 'user',
  'POST /v1/gates/:id/ask-designer': 'user',
  'POST /v1/gates/:id/take-back': 'user',
  'POST /v1/items/:subject/approve-all/off': 'user',
  // A work item's pull request: its declared commands, what its workflows
  // posted, and its screenshots, and pressing a command. A reviewer-only one
  // is posted only from the caller's own GitHub sign-in (`pull-commands.ts`).
  'GET /v1/items/:subject/pull': 'user',
  'POST /v1/items/:subject/pull/commands/:name': 'user',
  // A held Human-review approval decided from the console: refused by the
  // bridge unless the caller's linked account is the person it waits on
  // (`human-review-decide.ts`), so any console user may ask.
  'POST /v1/items/:subject/pull/human-review/approve': 'user',
  'POST /v1/items/:subject/pull/human-review/reject': 'user',
  // Whether GitHub has asked the awaited person, and Remind: anyone the card
  // reaches. Remind decides nothing, and the bridge sends it at most once an
  // hour per pull request and person, from anyone (ADR 0057).
  'GET /v1/items/:subject/pull/human-review/request': 'user',
  'POST /v1/items/:subject/pull/human-review/remind': 'user',
  // A held merge merged from the console: refused by the bridge unless the
  // caller's linked account may write to the repository and every rule still
  // unmet is one a person may merge over (`held-merge-decide.ts`).
  'POST /v1/items/:subject/pull/held-merge/merge': 'user',
  'GET /v1/items/:subject/pull/flows/:flowId': 'user',
  'GET /v1/items/:subject/pull/images/:commentId/:index': 'user',
  // Releases (#345, ADR 0072): anyone may watch them and see the compare view.
  // The cut is refused by the bridge unless the caller's linked account has
  // Approves on in People and a fresh sign-in proves it (`release-routes.ts`);
  // Approves is per person, not a role, so the cut is a user route too.
  'GET /v1/releases': 'user',
  'GET /v1/releases/:id': 'user',
  'GET /v1/repos/:name/releases': 'user',
  // A repository's project map: generated from its merged files, read by
  // every console user as the Releases view is (docs/adr/0088).
  'GET /v1/repos/:name/map': 'user',
  // A repository's Checks view and a red pull request's failing job: read-only
  // views of Actions and the bridge's own records, which run and write nothing
  // (#372, docs/adr/0083).
  'GET /v1/repos/:name/checks': 'user',
  // A Discover run (#370, docs/adr/0089): an intake-seat task that reads a
  // repository's default branch and stores proposals, writing nothing to
  // GitHub. Any user may start one and read it, as any may file a request;
  // the task is held to the caps every task is.
  'POST /v1/repos/:name/discover': 'user',
  'GET /v1/repos/:name/discover/runs/:id': 'user',
  // Routines (#369, docs/adr/0090): requests that file themselves on a
  // schedule. Anyone may read them; every change is refused by the bridge
  // unless the caller's linked account has Approves on in People
  // (`routine-routes.ts`). Approves is per person, not a role, as for the cut.
  'GET /v1/routines': 'user',
  'POST /v1/routines': 'user',
  'PATCH /v1/routines/:id': 'user',
  'POST /v1/routines/:id/pause': 'user',
  'POST /v1/routines/:id/resume': 'user',
  'DELETE /v1/routines/:id': 'user',
  'GET /v1/items/:subject/ci-failure': 'user',
  'POST /v1/repos/:name/release/views': 'user',
  'POST /v1/repos/:name/release/cut': 'user',
  // Prepare next version (#363, ADR 0078) files a console request; Approves is
  // checked in the handler the same way as the cut's, and it starts no build.
  'POST /v1/repos/:name/release/prepare': 'user',
  'GET /v1/repos/:name/release/flows/:flowId': 'user',
  // Hands-off mode (#383, ADR 0093): anyone signed in sees the windows and
  // may turn one off, which only tightens. Turning one on is a user's route
  // too: Approves and a fresh sign-in are checked in `hands-off-routes.ts`,
  // per person, as the release cut checks them.
  'GET /v1/hands-off': 'user',
  'POST /v1/repos/:name/hands-off': 'user',
  'GET /v1/repos/:name/hands-off/flows/:flowId': 'user',
  'DELETE /v1/repos/:name/hands-off': 'user',
  // The release page's readiness checklist (#371, ADR 0084): a read, the same
  // for every viewer, which never starts, pins or signs anything.
  'GET /v1/repos/:name/release/readiness': 'user',
  'POST /v1/threads/:bot/messages': 'user',
  'POST /v1/items/:subject/messages': 'user',
  // A file given with a request or a message, and looking at one.
  'POST /v1/attachments': 'user',
  'GET /v1/attachments/:id': 'user',
  // Removing one for good is an admin's, and audited.
  'DELETE /v1/attachments/:id': 'admin',
  // The console's name and logo, which every person using it sees; an admin
  // changes them through PATCH /v1/install.
  'GET /v1/brand': 'user',
  'GET /v1/brand/logo': 'user',

  // Moving a card between stages.
  'POST /v1/board/move': 'admin',

  // A bot's computer: its sessions, its screen, its worktree, the terminal.
  'GET /v1/sessions/:bot': 'admin',
  'GET /v1/sessions/:bot/:session/pane': 'admin',
  'GET /v1/worktree/:bot': 'admin',
  'POST /v1/sessions/:bot/:session/kill': 'admin',
  'POST /v1/bots/:name/restart': 'admin',
  'POST /v1/terminal/:bot/:session/token': 'admin',

  // Reading what only Settings, onboarding and the operator's tools show.
  'GET /v1/leases': 'admin',
  'GET /v1/audit': 'admin',
  'GET /v1/status': 'admin',
  'GET /v1/onboarding': 'admin',
  // As the walkthrough it stands for: a user's board was never sent to a walkthrough it could not use.
  'GET /v1/onboarding/complete': 'admin',
  'GET /v1/onboarding/repositories': 'admin',
  'GET /v1/onboarding/bots/:bot/connect': 'admin',
  'GET /v1/github/accounts': 'admin',
  'GET /v1/github/identities': 'admin',
  'GET /v1/github/installations': 'admin',
  'GET /v1/github/reach': 'admin',
  'GET /v1/github/suggest-login': 'admin',
  'GET /v1/github/accounts/connect/:flowId': 'admin',
  'GET /v1/invitations': 'admin',
  'GET /v1/app-manifest': 'admin',
  'GET /v1/app-checks': 'admin',
  'GET /v1/install': 'admin',
  'GET /v1/webhook': 'admin',
  'GET /v1/engines': 'admin',
  'GET /v1/engines/updates': 'admin',
  'GET /v1/self-update': 'admin',
  'GET /v1/repo-setup': 'admin',
  'GET /v1/model-accounts/:id/models': 'admin',
  'GET /v1/model-accounts/:id/login': 'admin',
  'GET /v1/backup': 'admin',
  'GET /v1/restore': 'admin',
  'GET /v1/restore/into': 'admin',
  // Settings → People (`people-routes.ts`): who the install's people are,
  // and who approves.
  'GET /v1/people': 'admin',
  'GET /v1/people/github/:login': 'admin',
  // Settings → Hosts: Settings are an admin's, as Spending's page is.
  'GET /v1/hosts': 'admin',

  // Changing the install.
  'PATCH /v1/install': 'admin',
  'PATCH /v1/spending/limits': 'admin',
  'PUT /v1/costs/ci-cap': 'admin',
  // Settings → Notifications: where the bridge notifies a person, and its test.
  'GET /v1/settings/notifications': 'admin',
  'PUT /v1/settings/notifications': 'admin',
  'POST /v1/settings/notifications/test': 'admin',
  'PUT /v1/spending/limits': 'admin',
  'PATCH /v1/repos/:name': 'admin',
  // What removing one would do: its work, its leases, the crew's access to it.
  'GET /v1/repos/:name/removal': 'admin',
  'POST /v1/repos/:name/remove': 'admin',
  'POST /v1/repos/:name/access': 'admin',
  'POST /v1/repos/:name/pulls/:number/hold': 'admin',
  // A repository's design memory, read and corrected in Settings.
  'GET /v1/repos/:name/design-memory': 'admin',
  'PATCH /v1/repos/:name/design-memory': 'admin',
  'POST /v1/repos/:name/design-memory/:id/revert': 'admin',
  // A supersede's card on Needs you: a notice anyone who saw it may dismiss
  // for everyone, as the bridge gap's is. Reverting the supersede stays an admin's.
  'POST /v1/repos/:name/design-memory/notices/dismiss': 'user',
  // A repository's own Postgres servers for its tasks: what runs beside every
  // task there, so a person's, and the read shows their passwords.
  'GET /v1/repos/:name/task-postgres': 'admin',
  'PUT /v1/repos/:name/task-postgres': 'admin',
  // What the repository's Compose file would fill that form with, passwords included.
  'GET /v1/repos/:name/task-postgres/compose': 'admin',
  'PATCH /v1/bots/:name/assignment': 'admin',
  // A bot's colour, from Settings → Appearance.
  'PATCH /v1/crew/:bot': 'admin',
  // How many tasks a seat runs at once, from Crew.
  'PATCH /v1/crew/:bot/tasks-at-once': 'admin',
  // A seat paused and resumed, from Crew.
  'POST /v1/crew/:bot/pause': 'admin',
  'POST /v1/crew/:bot/resume': 'admin',
  // An advisory review seat switched off and on, from Settings → Crew; the
  // route also refuses anyone not on the users list (`review-seat-switch.ts`).
  'PATCH /v1/review-seats/:seat': 'admin',
  // One piece of work held, let go on, put next or cancelled, from its card (`item-controls.ts`).
  'POST /v1/items/:subject/pause': 'admin',
  'POST /v1/items/:subject/resume': 'admin',
  'POST /v1/items/:subject/next': 'admin',
  // Starting now what would start work stuck with its seat free, from Needs
  // you: what the next sweep does anyway, sooner, as Try again is a user's.
  'POST /v1/items/:subject/start': 'user',
  'GET /v1/items/:subject/cancel': 'admin',
  'POST /v1/items/:subject/cancel': 'admin',
  // Which issues and pull requests are one piece of work: audited, and never
  // moved back by an automatic pass (`item-routes.ts`).
  'POST /v1/items/:subject/links': 'admin',
  'DELETE /v1/items/:subject/links/:ref': 'admin',
  'POST /v1/items/:subject/merge': 'admin',
  // A person's decision about issues OpenADLC will not take on its own.
  'POST /v1/repos/:repo/unowned/intake': 'admin',
  'POST /v1/repos/:repo/unowned/ignore': 'admin',
  'POST /v1/repos/:repo/unowned/close': 'admin',
  // A promote held for a person, released to production; or the repository
  // switched to automatic delivery instead (`deploy-routes.ts`).
  'POST /v1/repos/:repo/deploys/:sha/release': 'admin',
  'POST /v1/repos/:repo/delivery/automatic': 'admin',
  // Whether the repository ships by release: its stored rules, as Settings changes them.
  'POST /v1/repos/:repo/delivery/ships-by-release': 'admin',
  'POST /v1/crew/seats': 'admin',
  'POST /v1/crew/seats/:seat/remove': 'admin',
  'POST /v1/model-accounts': 'admin',
  'POST /v1/model-accounts/:id/key': 'admin',
  'POST /v1/model-accounts/:id/remove': 'admin',
  'POST /v1/model-accounts/:id/login': 'admin',
  'POST /v1/model-accounts/:id/verify': 'admin',
  'POST /v1/github/accounts/assign': 'admin',
  'POST /v1/github/accounts/connect': 'admin',
  'POST /v1/github/accounts/disconnect': 'admin',
  'POST /v1/invitations/invite': 'admin',
  'POST /v1/invitations/accept': 'admin',
  'POST /v1/app-manifest/prepare': 'admin',
  'POST /v1/app-manifest/exchange': 'admin',
  'POST /v1/webhook/configure': 'admin',
  'POST /v1/webhook/stop-tunnel': 'admin',
  // A new key for signing the crew's posts, as after a leaked backup (`openadlc attribution rotate`).
  'POST /v1/attribution/rotate': 'admin',
  'POST /v1/onboarding/repository': 'admin',
  // Lets the app's installation on another account count; see `app-reach.ts`.
  'POST /v1/github/allowed-accounts': 'admin',
  // The names a cloud host's tasks may reach beyond the proxy's own list,
  // and whether the proxy reads them: each one is a way out of the host
  // (`egress-routes.ts`).
  'GET /v1/egress/hosts': 'admin',
  'PUT /v1/egress/hosts': 'admin',
  // Who among the install's people holds each person role (`people-roles-routes.ts`).
  'GET /v1/people-roles': 'admin',
  'PUT /v1/people-roles': 'admin',
  'POST /v1/onboarding/bots/:bot/connect': 'admin',
  'POST /v1/onboarding/bots/:bot/cancel': 'admin',
  'POST /v1/engines/updates': 'admin',
  'PATCH /v1/engines/updates': 'admin',
  'POST /v1/engines/updates/rollback': 'admin',
  // OpenADLC updating itself restarts every service onto code a release
  // brings: as an engine update, a person who may change settings decides.
  'POST /v1/self-update': 'admin',
  'PATCH /v1/self-update': 'admin',
  // Asks GitHub at once, at most once a minute (`SelfUpdate.checkAgain`).
  'POST /v1/self-update/check': 'admin',
  'POST /v1/repo-setup/labels': 'admin',
  'POST /v1/repo-setup/rules': 'admin',
  'POST /v1/repo-setup/production': 'admin',
  'POST /v1/work/pause': 'admin',
  'POST /v1/work/resume': 'admin',
  'POST /v1/backup': 'admin',
  'POST /v1/restore/preview': 'admin',
  'POST /v1/restore': 'admin',
  'POST /v1/restore/into/preview': 'admin',
  'POST /v1/restore/into': 'admin',
  'POST /v1/restore/undo': 'admin',
  // A health check is the install's setup: running one again, and dismissing
  // or acknowledging its card, is what fixing the install looks like.
  'POST /v1/health/run': 'admin',
  'POST /v1/health/checks/:checkId/run': 'admin',
  'POST /v1/health/:id/dismiss': 'admin',
  'POST /v1/health/:id/acknowledge': 'admin',
  // What is on a bot account's keys page changes who can sign as the crew.
  'POST /v1/signing-keys/:login/keys/:keyId/dismiss': 'admin',
  'DELETE /v1/signing-keys/:login/keys/:keyId/dismiss': 'admin',
  'POST /v1/signing-keys/:login/keys/:keyId/revoke': 'admin',
  'POST /v1/people': 'admin',
  'PATCH /v1/people/:id': 'admin',
  'POST /v1/people/:id/approves': 'admin',
  'POST /v1/people/:id/merge': 'admin',
  'POST /v1/people/:id/remove': 'admin',
};

export function routeKey(method: string, path: string): string {
  return `${method} ${path}`;
}

/** What a route needs; admin for one nobody classified. */
export function roleFor(method: string, path: string): Role {
  return ROUTE_ROLES[routeKey(method, path)] ?? 'admin';
}

/** Why someone with no role is refused: unknown here, or nobody is an admin yet. */
export type Refusal = 'not-a-user' | 'no-admin';

/** What the router asks about the person behind a request. */
export interface RoleLookup {
  /** Their role, or null for someone this install does not know. */
  roleOf(identity: string): Promise<Role | null>;
  /** Whom to ask, for the page an unknown person sees. */
  admins(): Promise<string[]>;
  /** Why someone `roleOf` gave no role is refused. `not-a-user` when absent. */
  refusal?(): Promise<Refusal>;
  /** Records a refusal, once a day for each person and reason. */
  refused(identity: string, reason?: Refusal): Promise<void>;
}

/** What a cloud install with no admin, and no list to make one from, says to everyone. */
export const NO_ADMIN_WORDS =
  'no admin is configured for this install. Set admin_emails (OPENADLC_ADMIN_EMAILS on the bridge) to the first admins\' emails and deploy again';

/**
 * Refuses a request its person may not make, or says their role.
 *
 * Someone unknown is told whom to ask: the refusal carries the admins' emails,
 * which is what the console's "ask an admin" page shows. Only people IAP
 * already let in reach this, and they have no other way to find out.
 */
export async function authorize(lookup: RoleLookup, method: string, path: string, identity: string): Promise<Role> {
  const role = await lookup.roleOf(identity);
  if (!role && (await lookup.refusal?.()) === 'no-admin') {
    await lookup.refused(identity, 'no-admin').catch(() => undefined);
    throw new HttpFailure(403, NO_ADMIN_WORDS, { code: 'no-admin', email: identity });
  }
  if (!role) {
    await lookup.refused(identity, 'not-a-user').catch(() => undefined);
    throw new HttpFailure(
      403,
      `you're signed in as ${identity}, which this install doesn't know. Ask an admin to add you in Settings → People`,
      { code: 'not-a-user', email: identity, admins: await lookup.admins().catch(() => []) },
    );
  }
  if (roleFor(method, path) === 'admin' && role !== 'admin') {
    throw new HttpFailure(403, 'this needs an admin', { code: 'needs-admin', role });
  }
  return role;
}

/** The part of the store roles read and bootstrap through, injected so a test needs no database. */
export interface UsersStore {
  listUsers(): Promise<User[]>;
  bootstrapAdmins(emails: readonly string[], how: BootstrapHow, actor: string): Promise<User[]>;
}

export interface RolesDeps {
  mode: IdentityMode;
  /** `OPENADLC_ADMIN_EMAILS`: the first admins, when it says any. */
  adminEmails: readonly string[];
  /** The console's IAP members, `OPENADLC_CONSOLE_MEMBERS`: the first admins when there is no list of them. */
  consoleMembers: readonly string[];
  store?: UsersStore;
  audit?: (entry: { actor: string; action: string; target: string; payload?: Record<string, unknown> }) => Promise<void>;
  /** How long a read of `users` is used for. Every change through the bridge clears it. */
  cacheMs?: number;
  now?: () => Date;
}

/** Read when a `Roles` is built, not when this module loads: a test that mocks `@openadlc/db` whole still imports it. */
function liveStore(): UsersStore {
  // The console users are the people with an email and a console role (0162).
  return {
    listUsers: () => peopleStore.listUsers(),
    bootstrapAdmins: (emails, how, actor) => peopleStore.bootstrapAdmins(emails, how, actor),
  };
}

/** How many refused people are remembered, so a stream of new ones cannot grow it without end. */
const REFUSALS_KEPT = 1000;

/**
 * Every `/v1` request's person, as a role.
 *
 * `users` is read at most every few seconds rather than on each request — the
 * board alone makes several — and a change made here clears what was read, so
 * the admin who made it sees it at once. Another bridge sees it within
 * `cacheMs`.
 *
 * While `users` is empty the install has no admin, and the first request makes
 * them: every address in `OPENADLC_ADMIN_EMAILS`; failing that, every `user:` in
 * the console's IAP members. Nobody else is added implicitly, and the store
 * adds nothing once someone has been.
 *
 * With neither list, a cloud install adds nobody and refuses everyone with
 * `no-admin`, saying to set `admin_emails`. Making the first visitor the admin
 * there would hand the install to whoever loaded a page first: access granted
 * to a group or a domain only, at project level outside the module, or a new
 * image rolled out before the Terraform that sets the lists all leave both
 * empty, and the operator would then be locked out with only the database to
 * turn to. A local install makes its first visitor the admin, below.
 *
 * In `local` mode the identity is a header, and only a caller holding the
 * install's console secret gets this far (`identity.ts`): the console's server
 * and the `openadlc` CLI, both of which the operator runs. A name this install
 * does not know is not refused, because that would only refuse the CLI, which
 * names itself `$USER`. A known name still has its role, which is what lets a
 * person try the console as a user. The cloud, where the identity is IAP's
 * signature, refuses a name it does not know.
 */
export class Roles implements RoleLookup {
  private cached: { users: Map<string, User>; at: number } | null = null;
  private reading: Promise<Map<string, User>> | null = null;
  /**
   * Bumped by every `invalidate()`. A read that started before a change and
   * finished after it would otherwise cache the roles from before, and the
   * admin who demoted someone would see them keep their role for `cacheMs`.
   */
  private generation = 0;
  private bootstrapping: Promise<void> | null = null;
  private readonly refusals = new Set<string>();
  private readonly store: UsersStore;
  private readonly audit: NonNullable<RolesDeps['audit']>;
  private readonly cacheMs: number;
  private readonly now: () => Date;

  constructor(private readonly deps: RolesDeps) {
    this.store = deps.store ?? liveStore();
    this.audit = deps.audit ?? audit;
    this.cacheMs = deps.cacheMs ?? 10_000;
    this.now = deps.now ?? (() => new Date());
  }

  async roleOf(identity: string): Promise<Role | null> {
    const email = usersStore.normalizeEmail(identity);
    let known = await this.users();
    if (known.size === 0) {
      await this.bootstrap(email);
      known = await this.users();
    }
    const found = known.get(email);
    if (found) return found.role;
    return this.deps.mode === 'local' ? 'admin' : null;
  }

  /** `no-admin` while `users` is still empty: a cloud install with no list to make its first admins from. */
  async refusal(): Promise<Refusal> {
    return (await this.users()).size === 0 ? 'no-admin' : 'not-a-user';
  }

  async admins(): Promise<string[]> {
    return [...(await this.users()).values()].filter((user) => user.role === 'admin').map((user) => user.email);
  }

  async refused(identity: string, reason: Refusal = 'not-a-user'): Promise<void> {
    const email = usersStore.normalizeEmail(identity);
    const key = `${reason} ${email} ${this.now().toISOString().slice(0, 10)}`;
    if (this.refusals.has(key)) return;
    if (this.refusals.size >= REFUSALS_KEPT) this.refusals.clear();
    this.refusals.add(key);
    if (reason === 'no-admin') console.warn(`[bridge] refused ${email}: ${NO_ADMIN_WORDS}`);
    await this.audit({ actor: email, action: 'user.refused', target: email, payload: { reason } });
  }

  /** After a change to `users`, so the next request on this bridge reads it again, including one already reading. */
  invalidate(): void {
    this.generation += 1;
    this.cached = null;
    this.reading = null;
  }

  /** Every console user. */
  async list(): Promise<User[]> {
    return [...(await this.users()).values()];
  }

  private async users(): Promise<Map<string, User>> {
    if (this.cached && Date.now() - this.cached.at < this.cacheMs) return this.cached.users;
    const generation = this.generation;
    const reading = (this.reading ??= this.store
      .listUsers()
      .then((list) => {
        const users = new Map(list.map((user) => [user.email, user]));
        // Only a read no change has overtaken is kept for the next request.
        if (generation === this.generation) this.cached = { users, at: Date.now() };
        return users;
      })
      .finally(() => {
        if (this.reading === reading) this.reading = null;
      }));
    return reading;
  }

  private async bootstrap(first: string): Promise<void> {
    this.bootstrapping ??= (async () => {
      const chosen = firstAdmins(this.deps, first);
      // A cloud install with neither list adds nobody; see the class comment.
      if (!chosen) return;
      const [emails, how] = chosen;
      const added = await this.store.bootstrapAdmins(emails, how, first);
      for (const user of added) console.log(`[bridge] ${user.email} is an admin: ${BOOTSTRAP_WORDS[how]}`);
      this.invalidate();
    })().finally(() => {
      this.bootstrapping = null;
    });
    return this.bootstrapping;
  }
}

const BOOTSTRAP_WORDS: Record<BootstrapHow, string> = {
  'admin-emails': 'named in OPENADLC_ADMIN_EMAILS',
  'console-members': "one of the console's IAP members",
  first: 'the first to reach this local install',
};

/**
 * Who the first admins are, and why, in the order `Roles` says; null for a
 * cloud install with neither list. `admin_emails` is read the way the members
 * are, so `user:jane@example.com` — how `console_members` is written, and
 * easily copied from it — is Jane, not a row IAP's email never matches.
 */
export function firstAdmins(
  deps: Pick<RolesDeps, 'adminEmails' | 'consoleMembers' | 'mode'>,
  first: string,
): [string[], BootstrapHow] | null {
  const present = (email: string | null): email is string => email !== null;
  const named = deps.adminEmails.map(memberEmail).filter(present);
  if (named.length > 0) return [named, 'admin-emails'];
  const members = deps.consoleMembers.map(memberEmail).filter(present);
  if (members.length > 0) return [members, 'console-members'];
  return deps.mode === 'local' ? [[first], 'first'] : null;
}

/**
 * Whether IAP admits an address, judged from the console's own member list.
 *
 * The list is `var.console_members`, passed as `OPENADLC_CONSOLE_MEMBERS` —
 * the same value the module's authoritative IAP binding is made from, so it
 * is what holds after every apply. The live policy is deliberately not read:
 * that would take an IAM role the bridge does not need, and would also bless
 * a grant added by hand that the next apply deletes.
 *
 * `member`: a `user:` entry names the address. `absent`: no entry does, and
 * every entry names a person, so IAP turns the address away before the
 * console loads. `unknown`: a `group:` or `domain:` entry may admit them, or
 * the list is empty (an install whose Terraform predates the variable), and
 * a warning here would cry wolf.
 */
export type IapAccess = 'member' | 'absent' | 'unknown';

export function iapAccess(email: string, consoleMembers: readonly string[]): IapAccess {
  if (consoleMembers.length === 0) return 'unknown';
  const address = usersStore.normalizeEmail(email);
  const people = consoleMembers.map(memberEmail);
  if (people.includes(address)) return 'member';
  return people.every((person) => person !== null) ? 'absent' : 'unknown';
}

/**
 * The email in an IAM member, `user:someone@example.com`. A group, a domain or
 * a service account names no one person, so it makes nobody an admin.
 */
export function memberEmail(member: string): string | null {
  const trimmed = member.trim();
  const email = trimmed.startsWith('user:') ? trimmed.slice(5) : trimmed.includes(':') ? '' : trimmed;
  const address = usersStore.normalizeEmail(email);
  return usersStore.isEmail(address) ? address : null;
}

/** A comma-separated list from the environment. */
export function listFromEnv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}
