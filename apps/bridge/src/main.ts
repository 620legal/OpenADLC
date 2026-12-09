import { heldBySeatPause, registerSeatPauseRoutes, seatPausedReason } from './seat-pause.js';
import { isConsolePerson, localCallers, registerReviewSeatRoutes } from './review-seat-switch.js';
import { createServer } from 'node:http';
import { audit as auditEntry, bots, bridgeGaps, ciUsage, closePool, costs, deployRuns, inFlight, issues as issueStore, leases as leaseStore, people, recordEvent, repos, routines as routineStore, settings, spendingLimits, tasks, threads as threadStore, waitForDatabase } from '@openadlc/db';
import { registerPauseRoutes, restorePause } from './pause-work.js';
import { accountOf, appPrivateKeyRef, appVisibility, ensureAlertsSecret, ensureConsoleSecret, ensureInternalSecret, getSecretStore, installationTokenFor, openadlcHome, redeliverFailedSince } from '@openadlc/github';
import { sameLogin } from '@openadlc/shared';
import { Actors } from './actors.js';
import { Afterwards, registerConsoleApi, retryDepsFor, startTriage, stopTask } from './api.js';
import { MessageStarts } from './message-starts.js';
import { TaskInbox } from './task-inbox.js';
import { SendBack } from './send-back.js';
import { DeliveryKnowledge, releaseShipping } from './delivery-rules.js';
import { DeployPipeline } from './deploy-pipeline.js';
import { ReleaseShipping } from './release-shipping.js';
import { isPrerequisiteRow } from './health/checks/crew.js';
import { retryTask } from './task-retry.js';
import { AppReach } from './app-reach.js';
import { capReason as ciCapReason, monthStart as ciMonthStart, parseCap as parseCiCap, recordRun as recordCiRun, everyJob } from './ci-usage.js';
import { asAutomation, automationBotName } from './automation-bot.js';
import { ProjectMapRefresher, readProjectMap } from './project-map.js';
import { accountIdOf, accountTypeOf } from './github-accounts.js';
import { defaultBackupDeps, registerBackupRoutes } from './backup.js';
import { sweepExpiredUndo } from './restore-into.js';
import { Automation, HOST_CHECK_CONTEXT, reviewRulesOf } from './automation.js';
import { BotNames } from './bot-names.js';
import { loadBridgeConfig, retiredEnvWarning } from './config.js';
import { Context } from './context.js';
import { DispatchGate } from './dispatch-gate.js';
import { Gates, subjectClosed } from './gates.js';
import { readAudienceFacts } from './needs-you-audience.js';
import { standingCoverFor } from './plan-changes.js';
import { liveHandsOff } from './hands-off.js';
import { humanReviewReader } from './human-review-read.js';
import { readDefaultBranch, syncDefaultBranches } from './default-branch.js';
import { appAskerById, followRepoMoves, readRepositoryById, readRepositoryByName, RepoMoves } from './repo-move.js';
import { Notifier, retireOldChannels } from './notify.js';
import { identityFromConfig } from './identity.js';
import { HostdClient } from './hostd-client.js';
import { NO_CLIENT_ID, registerInternalApi } from './internal-api.js';
import { HostCheckService } from './host-check-service.js';
import { ReleaseService, lastReleaseOnGitHub } from './release-service.js';
import { ReleasePublisher } from './release-publish.js';
import { PauseHolds } from './pause-holds.js';
import { MergeLine } from './merge-line.js';
import { Onboarding } from './onboarding.js';
import { effectiveConfig, moveWebhookSecretToStore } from './effective-config.js';
import { engineUpdatesFor } from './engine-updates.js';
import { SelfUpdate, isRestartProcess, registerSelfUpdateRoutes, runCommand, spawnDetached } from './self-update.js';
import { APP_API, InvitationService } from './invitation-service.js';
import { CrewAccessKeeper } from './crew-access.js';
import { Reconciler } from './reconciler.js';
import { startGap, startHeartbeat } from './bridge-gap.js';
import { KeepAwake, SLEPT_EVENT } from './keep-awake.js';
import { JobTimer } from './job-timer.js';
import { RoutineService } from './routines.js';
import { Router } from './router.js';
import { REQUEST_SWEEP_MS, RequestQueue } from './request-queue.js';
import { WatermarkStream } from './thread-stream.js';
import { Scheduler, retryAfterRecovery } from './scheduler.js';
import { StageHandoff, stagesStaffedBy } from './stage-handoff.js';
import { StageRunner } from './stage-runner.js';
import { TaskService } from './task-service.js';
import { Webhooks } from './webhooks.js';
import { BACKFILL_EVERY_MS, WorkItemBackfill } from './work-item-backfill.js';
import { TUNNEL_WATCH_MS, WebhookSetup, afterRevival } from './webhook-setup.js';
import { RepoSetup } from './repo-setup.js';
import { Attribution } from './attribution.js';
import { sayDesignMemoryWith } from './design-memory.js';
import { AppGate } from './app-gate.js';
import { actsForOn, askAsTheApp, theApp } from './people.js';
import { resolveHumanIdsWith } from './human-ids.js';
import { UnlabeledIntake, openIssuesOn } from './unlabeled-intake.js';
import { ConflictRounds } from './conflict-round.js';
import { MergeabilityWait } from './mergeability.js';
import { Stacking } from './stacking.js';
import { startBuild } from './build-start.js';
import { recordUnowned } from './unowned-issues.js';
import { registerItemControlRoutes } from './item-controls.js';
import { registerUnownedRoutes } from './unowned-routes.js';
import { registerDeployRoutes } from './deploy-routes.js';
import { readItem, resolveControlled } from './items.js';
import { botNames, defaultChecks, settingUp } from './health/index.js';
import { anythingDispatches, dispatchModeOf } from './health/checks/dispatcher.js';
import { HealthRegistry } from './health/registry.js';
import { Dispatcher } from '@openadlc/dispatcher';
import { DispatchRunner } from './dispatch-runner.js';
import { abandonRequest, RequestFiling } from './request-lifecycle.js';
import { authorize, listFromEnv, Roles } from './roles.js';
import { livePeopleDeps, registerPeopleRoutes } from './people-routes.js';
import { liveMyNotificationsDeps, registerMyNotificationsRoutes } from './my-notifications-routes.js';
import { sweepOrphans } from './push-devices.js';
import { consolePeopleBy } from './thread-messages.js';
import { liveEgressDeps, registerEgressRoutes } from './egress-routes.js';
import { livePeopleRolesDeps, registerPeopleRolesRoutes } from './people-roles-routes.js';
import { TESTING_EGRESS_CHECK } from './health/checks/testing-egress.js';
import { NOTIFICATIONS_CHECK } from './health/checks/notifications.js';

async function main(): Promise<void> {
  const config = loadBridgeConfig();
  // The webhook is retired (ADR 0049): said once, and the bridge starts.
  const retiredEnv = retiredEnvWarning();
  if (retiredEnv) console.warn(`[bridge] ${retiredEnv}`);
  await waitForDatabase();
  await costs.ensureBudget(costs.currentPeriod(), config.costs.monthlyCapUsd, config.costs.warningAt);

  // The bridge owns the shared secret because it owns the token service; hostd
  // reads it, and generating it here means an operator has nothing to set. It is
  // established before the hostd client exists, because that client now has to
  // present it on every call.
  const internalSecret = await ensureInternalSecret();
  // What an outside monitor holds to reach `/internal/alerts`, and nothing else.
  const alertsSecret = await ensureAlertsSecret();
  const hostd = new HostdClient(config.hostdUrl, internalSecret);
  // An older install kept the webhook secret in the settings table, and so in
  // every dump of the database. Moved before the first delivery is checked;
  // left where it was when the store cannot be written, which the bridge
  // still reads.
  await moveWebhookSecretToStore()
    .then((done) => {
      if (done === 'moved') console.log('[bridge] moved the webhook secret from the settings table into the secret store');
      if (done === 'dropped') console.log('[bridge] deleted the settings table’s copy of the webhook secret; the secret store already had one');
    })
    .catch((error: unknown) => console.warn(`[bridge] the webhook secret stays in the settings table for now: ${error instanceof Error ? error.message : 'unknown error'}`));
  // Throws in `iap` mode with no audience, rather than starting an install whose
  // identity check verifies a signature and then accepts anybody's. In `local`
  // mode `/v1` is served only to a caller holding the console secret; iap mode
  // never reads it.
  const identity = identityFromConfig(
    config.identityMode,
    config.iapAudience,
    config.identityMode === 'local' ? await ensureConsoleSecret() : '',
  );
  // Resolved per call: the console writes the client id into the database, so a
  // value read once at start-up is empty on exactly the installs that used it.
  const attribution = new Attribution();
  const actors = new Actors(
    async () => (await effectiveConfig(config)).gitHubClientId,
    async () => (await effectiveConfig(config)).installName,
    attribution,
  );
  const appCredentials = async () => {
    const clientId = (await effectiveConfig(config)).gitHubClientId;
    const privateKey = await getSecretStore().get(appPrivateKeyRef());
    return clientId && privateKey ? { clientId, privateKey } : null;
  };
  // `review-gate` from the app itself where it holds "Checks: write"; see app-gate.ts.
  const appGate = new AppGate({ credentials: appCredentials, api: APP_API });
  // Who can write to a repository, asked as the app when the automation account cannot ask; see people.ts.
  askAsTheApp(async (repoFullName) => {
    const credentials = await appCredentials();
    if (!credentials) return null;
    const { token } = await installationTokenFor(APP_API, credentials, repoFullName);
    return { request: <T,>(method: string, path: string, body?: unknown) => APP_API.request<T>(method, path, token, body) };
  });
  // Each of `humans` pinned to its GitHub account, asked as the automation
  // account; see human-ids.ts.
  resolveHumanIdsWith(async (login) => {
    const client = await asAutomation(actors, config).catch(() => null);
    const account = client ? await accountOf(client, login) : null;
    return account ? (account.id ?? null) : account;
  });
  const automation = new Automation(config, actors, appGate);
  // A design that supersedes an accepted entry is said on its issue, as the automation account.
  sayDesignMemoryWith((repoFullName, issueNumber, body) => automation.comment(repoFullName, issueNumber, body));
  const notifier = new Notifier(config);
  // A device secret with no row is what a crash between its two writes leaves
  // (ADR 0048): nothing reads it, so it goes. A start never waits on it.
  if (notifier.push) {
    void sweepOrphans(notifier.push)
      .then((swept) => {
        if (swept > 0) console.log(`[bridge] removed ${swept} push subscription(s) whose device was gone`);
      })
      .catch((error: unknown) => console.warn(`[bridge] could not sweep push subscriptions: ${error instanceof Error ? error.message : String(error)}`));
  }
  // ntfy, Slack and the webhook are retired (ADR 0049), and a migration
  // cannot reach the secret store: their targets go here, at every start. A
  // store that refuses leaves them unread, and the next start tries again.
  void retireOldChannels(getSecretStore(), (type, payload) => recordEvent({ source: 'platform', type, payload }).then(() => undefined))
    .then((retired) => {
      if (retired > 0) console.log(`[bridge] deleted ${retired} retired ntfy, Slack or webhook target(s) from the secret store`);
    })
    .catch((error: unknown) => console.warn(`[bridge] could not delete the retired notification targets: ${error instanceof Error ? error.message : String(error)}`));
  const gates = new Gates(actors, notifier, config.consoleUrl, config.costs.perTaskCapUsd, config.costs);
  // A standing approval on an issue settles its builder's later plan changes,
  // never one with a path under Human review on the base branch (#77); the
  // read says why when the rules cannot be read, which the card then says.
  gates.useStandingApprovals(standingCoverFor({ humanReviewRules: humanReviewReader(actors, config) }));
  // A question's role is resolved against the install's roles, and on a cloud
  // install its comment, card and notification follow who holds it (ADR 0035).
  gates.useAudience({ local: config.identityMode === 'local', facts: readAudienceFacts });
  // A hands-off window on a repository answers its routine gates as they are
  // asked, and only in `Gates.open` (#383, ADR 0093). It ends at its time, at
  // a monthly cap (both found by the minute sweep below, and the cap again on
  // every gate), or when a person turns it off.
  const handsOff = liveHandsOff({
    repoById: async (repoId) => {
      const found = (await repos.listRepos({ includeRemoved: true })).find((one) => one.id === repoId);
      return found ? { id: found.id, name: found.name, fullName: found.fullName, defaultBranch: found.defaultBranch } : null;
    },
    repositoryRefusal: (repo) =>
      spendingLimits.repositoryRefusal({
        monthlyCapUsd: config.costs.monthlyCapUsd,
        onCap: config.costs.onCap,
        period: costs.currentPeriod(),
        repoId: repo.id,
        repoLabel: repo.fullName,
      }),
    taskRefusal: async (task) => {
      const bot = await bots.getBotById(task.botId);
      if (!bot) throw new Error('the task has no bot, so its caps cannot be read');
      const repo = task.repoId ? (await repos.listRepos({ includeRemoved: true })).find((one) => one.id === task.repoId) : null;
      return spendingLimits.refusal({
        monthlyCapUsd: config.costs.monthlyCapUsd,
        onCap: config.costs.onCap,
        period: costs.currentPeriod(),
        repoId: repo?.id ?? null,
        repoLabel: repo?.fullName ?? '',
        botId: bot.id,
        botName: bot.name,
        engine: bot.engine,
      });
    },
    humanReviewRules: humanReviewReader(actors, config),
    issueFacts: async (repo, issueNumber) => {
      const stored = await issueStore.getIssue(repo.id, issueNumber);
      if (!stored) throw new Error(`${repo.name}#${issueNumber} is not known to OpenADLC yet`);
      return { labels: stored.labels, declaredPaths: stored.declaredPaths };
    },
  });
  gates.useHandsOff(handsOff.cover());
  const context = new Context(actors, config);
  // The one routine that renames a bot: when an account connects it takes
  // that account's handle, and everything named after it moves with it.
  const names = new BotNames({ hostd, exclusive: (held, fn) => actors.exclusive(held, fn) });
  const taskService = new TaskService(config, hostd, context, names);
  const onboarding = new Onboarding(config, actors);
  // Holds new work while a backup is restored into this install, and while a
  // person has paused it from Settings: the dispatcher's leases, a request's
  // triage, an issue's intake, and every retry, the recovery's below included.
  const dispatchGate = new DispatchGate();
  // The sweep of answered tasks leaves a paused install or repository paused.
  taskService.workPaused = (repo) => dispatchGate.paused(repo);
  const stages = new StageHandoff(
    automation,
    taskService,
    dispatchGate,
    null,
    (fullName, number) =>
      asAutomation(actors, config)
        .then((client) => (client ? subjectClosed(client, fullName, number) : false))
        .catch(() => false),
    (fullName, number) =>
      asAutomation(actors, config)
        .then((client) => (client ? client.getPullRequest(fullName, number) : null))
        .catch(() => null),
    (fullName, number) =>
      asAutomation(actors, config)
        .then((client) => (client ? client.getIssue(fullName, number).then((issue) => issue.labels) : null))
        .catch(() => null),
  );
  // What a seat running all it may at once turned away starts once the seat
  // may have room: a task of its ending, its tasks at once raised, or found
  // with room by the runner's look every minute (`stage-runner.ts`).
  // And a conflict resolution round a busy builder turned away before any
  // review (ADR 0042): only the merge line started those again, and only for
  // a pull request whose gate passed, which one before review never has.
  // Read through a holder, since the rounds are made below.
  // And a patch round a busy builder or a full host turned away (ADR 0044),
  // first: it is the builder's own pull request, and started before the
  // dispatcher's gather can lease the seat another issue.
  let resolutionRounds: Pick<ConflictRounds, 'startWaiting' | 'waitingSeats'> | null = null;
  let patchWaits: Pick<SendBack, 'startWaiting' | 'waitingSeats'> | null = null;
  const stageRuns = new StageRunner({
    start: async (seats) => [
      ...((await patchWaits?.startWaiting(seats)) ?? []),
      ...(await stages.sweep({ seats })),
      ...((await resolutionRounds?.startWaiting(seats)) ?? []),
    ],
    waitedOn: () => [
      ...stages.waitingOnSeats().map((wait) => wait.botId),
      ...(resolutionRounds?.waitingSeats() ?? []),
      ...(patchWaits?.waitingSeats() ?? []),
    ],
    hasRoom: (seat) => tasks.seatHasRoom(seat),
  });
  // A task stopped from outside its own session — a card's Cancel, its pull
  // request closing, a send-back — frees its seat as one that ended does.
  const stopFreeing = async (taskId: string, actor: string, note: string) => {
    const stopped = await stopTask(taskId, actor, note, hostd, { unfinished: true });
    if (stopped.stopped) {
      const seat = (await tasks.getTask(taskId).catch(() => null))?.botId;
      if (seat) stageRuns.seatFreed(seat, 'a task was stopped');
    }
    return stopped;
  };
  const mergeLine = new MergeLine(config, actors, taskService, automation);
  // The dispatcher, run here — where an issue changing or a task ending
  // arrives — as soon as either could let work start, and every five minutes
  // besides. `openadlc up` turns it on, except with scripted engines. The
  // integration suites drive the dispatcher a pass at a time, so a bridge they
  // run against — CI's, or a scratch install's — leaves it off.
  const dispatcher =
    process.env.OPENADLC_DISPATCH_IN_BRIDGE === '1'
      ? new Dispatcher({
          bridgeUrl: `http://127.0.0.1:${config.port}`,
          internalSecret,
          costs: config.costs,
          leaseHours: Number(process.env.OPENADLC_LEASE_HOURS ?? '12') || 12,
          // The gate itself, so a paused install or repository is passed over
          // before a lease is taken, rather than taken and refused.
          paused: (repo) => dispatchGate.paused(repo),
          // Which overlapping changes build side by side: the repository's own
          // `paths:` in .github/openadlc.yml, as the rest of its rules are read.
          pathPolicy: async (repo) => (await delivery.get(repo)).rules.paths,
          // A merged dependency counts where its own repository ships by
          // release, by the rules the release sweep acts on.
          shipsByRelease: (repoFullName) => releases(repoFullName),
        })
      : null;
  const dispatchRuns = dispatcher ? new DispatchRunner(() => dispatcher.runOnce()) : null;
  // Read once, so the `dispatcher` health check and the pause route's
  // `dispatching` cannot disagree about whether anything leases.
  const dispatchMode = dispatchModeOf(dispatcher !== null);
  // What the `/state` route does for a task that stops, for one an answer stopped.
  gates.onLeaseReleased((reason) => {
    dispatchRuns?.soon(reason);
    void gates
      .applyHeld()
      .then(async (ids) => {
        for (const id of ids) {
          await taskService.resume(id).catch((error: Error) => console.warn(`[bridge] resume after a plan change failed: ${error.message}`));
        }
      })
      .catch((error: unknown) =>
        console.warn(`[bridge] could not look at the plan changes waiting on paths: ${error instanceof Error ? error.message : error}`),
      );
  });
  // Links a console request to the issue its triage filed: first from the
  // issue's delivery, else when the triage ends.
  const requestFiling = new RequestFiling(actors, config);
  // A person's comment on an issue whose build ended without its pull request
  // goes on from its branch, the way Try again does.
  const continueBuild = (taskId: string, actor: string) => retryTask(taskId, actor, retryDepsFor({ taskService, automation, dispatchGate }));
  // Work going back to the stage before it: a task's own send-back, the
  // review loop's rounds, and a person moving a card back. See send-back.ts.
  const sendBack = new SendBack({
    config,
    automation,
    mergeLine,
    taskService,
    stages,
    dispatchRuns,
    stopTask: stopFreeing,
    client: () => asAutomation(actors, config),
    // The reader the dispatcher is given, so a retaken lease holds by the same policy.
    pathPolicy: async (repo) => (await delivery.get(repo)).rules.paths,
  });
  patchWaits = sendBack;
  // A branch the merge line cannot bring up to date goes back to build.
  mergeLine.useSendBack(async (input) => {
    await sendBack.backToBuild(input);
  });
  // A conflict at the front of the line gets a short resolution round, and
  // one in shared files is re-checked by the lead alone (`conflict-round.ts`).
  const conflictRounds = new ConflictRounds({
    taskService,
    client: () => asAutomation(actors, config),
    backToBuild: async (input) => {
      await sendBack.backToBuild(input);
    },
  });
  mergeLine.useConflictRounds(conflictRounds);
  resolutionRounds = conflictRounds;
  // An issue that depends on one in review starts from its branch, and lands
  // after it (`stacking.ts`).
  const stacking = new Stacking({
    client: () => asAutomation(actors, config),
    startBuild: (input) => startBuild({ taskService, automation }, input),
    // A stacked build is new work: the dispatcher's gate holds it as it holds a lease.
    paused: (repo) => dispatchGate.paused(repo),
    dispatching: () => anythingDispatches(dispatchMode),
    // A held one goes once what it was built on is approved again or merges,
    // to its builder first when that changed its files.
    gate: (repoFullName, sha) => automation.publishedGate(repoFullName, sha),
    rebuild: (input) => sendBack.backToBuild(input),
    // One let go because what it was built on merged is brought up to date before its reviews start.
    update: (input) => mergeLine.updateStacked(input),
    shipsByRelease: (repoFullName) => releases(repoFullName),
  });
  mergeLine.useStacking(stacking);
  // Approvals stand across a lead-only resolution and a stacked update; after
  // a resolution, the lead's own has to be of the resolution itself.
  automation.useCarriedHeads(async (repoName, prNumber, head) => {
    const carried = new Set<string>();
    for (const source of [conflictRounds, stacking]) {
      for (const sha of await source.carriedTo(repoName, prNumber, head).catch(() => new Set<string>())) carried.add(sha);
    }
    return carried;
  });
  automation.useResolutions((repoName, prNumber, head) => conflictRounds.resolvedAt(repoName, prNumber, head));
  // How each repository ships, by its own rules (`.github/openadlc.yml`), and
  // the pipeline that dispatches its deploys as the app. OPENADLC_TESTING_URL is
  // read only as the deprecated fallback for a repository whose rules name no URL.
  const delivery = new DeliveryKnowledge(() => asAutomation(actors, config), config.testingUrl);
  // Whether a dependency's repository ships by release, for every place that
  // judges a dependency (ADR 0040). The dispatcher and stacking, built above,
  // ask it only once they run; the stage hand-off is told here.
  const releases = releaseShipping(delivery);
  stages.useShipsByRelease(releases);
  const deployClient = async (repoFullName: string) =>
    (await appGate.client(repoFullName).catch(() => null)) ?? (await asAutomation(actors, config).catch(() => null));
  const pipeline = new DeployPipeline({
    delivery,
    client: deployClient,
    sendBack,
    // A merge whose testing deploy had nothing to deploy goes to Done.
    moveStage: (input) => automation.moveStage(input),
    // A repository that ships by release: its cards go to Done when a
    // published release contains their merge (`release-shipping.ts`).
    releases: new ReleaseShipping({ delivery, client: deployClient, moveStage: (input) => automation.moveStage(input) }),
  });
  const webhooks = new Webhooks(
    config,
    automation,
    gates,
    taskService,
    stages,
    mergeLine,
    notifier,
    dispatchRuns,
    requestFiling,
    attribution,
    continueBuild,
    sendBack,
  );
  webhooks.useDelivery(pipeline, delivery);
  // A repository's host check, run by hostd as its own account once the
  // crew approves a head; the merge reads its record (docs/adr/0064). Its
  // status is posted as the app where it can be, for people to read.
  const hostChecks = new HostCheckService({
    hostd,
    postStatus: async (repoFullName, sha, status) => {
      const client = await deployClient(repoFullName);
      if (!client) throw new Error('neither the app nor the automation account can post a status here');
      await client.request('POST', `/repos/${repoFullName}/statuses/${sha}`, {
        state: status.state,
        context: HOST_CHECK_CONTEXT,
        description: status.description.slice(0, 140),
        ...(status.targetUrl ? { target_url: status.targetUrl } : {}),
      });
    },
    fingerprint: async (repoFullName, base, sha) => {
      const client = await asAutomation(actors, config).catch(() => null);
      return client ? client.diffFingerprint(repoFullName, base, sha).catch(() => null) : null;
    },
    fetchBot: () => automationBotName(config),
    consoleUrl: config.consoleUrl ?? null,
  });
  webhooks.useHostChecks(hostChecks);
  // A release build of one pinned commit, run by hostd as the release account
  // (docs/adr/0068, 0070). Nothing here starts one: the cut's sign-in in
  // `release-routes.ts`, behind the Approves check and a device-code proof,
  // is its only caller (docs/adr/0072). The last release is read as the app
  // where it can be.
  //
  // A built run is signed by hostd, tagged on its pinned SHA and published
  // as the app (#344, docs/adr/0071): with `appGate.client` only, never
  // `deployClient`, whose automation-account fallback would publish under a
  // second credential. The service is the publisher's only caller.
  const releasePublisher = new ReleasePublisher({
    app: (repoFullName) => appGate.client(repoFullName).catch(() => null),
    hostd,
    getRelease: (repoId) => repos.getRelease(repoId),
  });
  const releaseRuns = new ReleaseService({
    hostd,
    lastRelease: lastReleaseOnGitHub(deployClient),
    fetchBot: () => automationBotName(config),
    publisher: releasePublisher,
  });
  // A head the merge line finds red is CI's handler's: run again once, then
  // back to build, whether or not a delivery of the run is still coming.
  mergeLine.useRedChecks((head) => webhooks.ciRedAt(head));
  // A QA task's testing.md names the URL these rules resolve to; see `Context.forQa`.
  context.useDelivery(delivery);
  // Spec and implement tasks start with the repository's project map, read
  // from hostd's work root (docs/adr/0088).
  context.useProjectMaps((repo) => readProjectMap(hostd, repo));
  // A closed pull request's reviews stop the way a card's Stop stops them.
  webhooks.useStopTask(stopFreeing);
  webhooks.useConflictRounds(conflictRounds);
  webhooks.useStacking(stacking);
  // A head GitHub has not computed mergeability for waits for it, off the
  // delivery and for a minute at most, before any seat is asked (ADR 0042).
  const mergeabilityWait = new MergeabilityWait({
    read: async (fullName, number) => {
      const client = await asAutomation(actors, config);
      return client ? client.getPullRequest(fullName, number) : null;
    },
  });
  webhooks.useMergeabilityWait(mergeabilityWait);
  // GitHub Actions minutes: each completed run's, read from its jobs as the
  // automation account, and the month's cap the merge line holds at.
  webhooks.useCiUsage((delivery) =>
    recordCiRun(
      {
        repo: (name) => repos.getRepoByName(name),
        jobs: async (repoFullName, runId, attempt) => {
          const client = await asAutomation(actors, config);
          if (!client) throw new Error('the automation account is not connected, so the run’s jobs cannot be read');
          return everyJob(client, repoFullName, runId, attempt);
        },
        record: (row) => ciUsage.record(row),
      },
      delivery as never,
    ),
  );
  mergeLine.useCiCap(async () => {
    const cap = parseCiCap(await settings.getSetting('ciMinutesCap'));
    if (cap === null) return null;
    const used = (await ciUsage.listSince(ciMonthStart(new Date()))).filter((row) => row.billed).reduce((sum, row) => sum + row.minutes, 0);
    return ciCapReason(used, cap);
  });
  // Given the webhook's own handling of an issue: an issue reconcile finds on
  // GitHub and not on the board is one whose delivery never came, and it is
  // taken the way that delivery would have been.
  const reconciler = new Reconciler(config, actors, hostd, webhooks);
  // One for the process, shared with the console's routes, so a scheduled run
  // and one a person started are the same run and recorded once.
  const engineUpdates = engineUpdatesFor(hostd);
  const invitations = new InvitationService(actors, config);
  const automationToken = async (): Promise<string | null> =>
    actors
      .tokenFor(await automationBotName(config))
      .then((minted) => minted?.token ?? null)
      .catch(() => null);
  // Where the app is installed, and what a person does where it is not: one
  // answer for crew access, the app-installed check, settings and adding a
  // repository, so none of them says something the others do not.
  const appReach = new AppReach({
    credentials: async () => {
      const clientId = (await effectiveConfig(config)).gitHubClientId;
      const privateKey = await getSecretStore().get(appPrivateKeyRef());
      return clientId && privateKey ? { clientId, privateKey } : null;
    },
    api: APP_API,
    visibility: (slug) => appVisibility(slug),
    // Asked as the automation account when it is connected: its budget is
    // GitHub's authenticated one, not the sixty an hour this address shares.
    accountType: async (login) => accountTypeOf(login, { token: await automationToken() }),
    // The same answer, kept: one request tells both.
    accountId: async (login) => accountIdOf(login, { token: await automationToken() }),
    repositories: () => repos.listRepos(),
    organization: async () => (await effectiveConfig(config)).organization || null,
    allowedAccounts: async () => (await effectiveConfig(config)).allowedAccounts,
  });
  // Keeps the crew able to work in every repository OpenADLC works in: when one
  // is added, when the bridge starts, and each time it reconciles.
  const crewAccess = new CrewAccessKeeper(invitations, undefined, (repository) => appReach.reach(repository));
  // A repository's default branch as GitHub has it: asked as the app, which
  // reaches every repository it is installed on, else as the automation account.
  const defaultBranchOf = (fullName: string) =>
    readDefaultBranch(fullName, [() => appGate.client(fullName), () => asAutomation(actors, config)]);
  // A repository GitHub transferred or renamed, followed by its id (#428,
  // docs/adr/0104): asked as the app through the stored name's installation,
  // then through whichever installation holds the id now (a transfer moves
  // it to the new owner's), then as the automation account.
  const repoMoves = new RepoMoves({
    readById: (id) =>
      readRepositoryById(id, [
        async () => {
          const stored = await repos.getRepoByGithubId(id, { includeRemoved: true }).catch(() => null);
          return stored ? appGate.client(stored.fullName) : null;
        },
        appAskerById(APP_API, appCredentials, id),
        () => asAutomation(actors, config),
      ]),
    move: (input) => repos.moveRepo(input),
    forgetReach: () => appReach.clear(),
  });
  webhooks.useRepoMoves(repoMoves);
  // GitHub's id of a repository by its name, for adding one (`addRepo`).
  const githubIdOf = async (fullName: string) =>
    (await readRepositoryByName(fullName, [() => appGate.client(fullName), () => asAutomation(actors, config)]))?.id ?? null;
  // What runs a failed task again once the check that explains it passes: on
  // the health run that saw it pass, and on the merge sweep for what that run
  // could not start (see `retryAfterRecovery`).
  await restorePause({
    gate: dispatchGate,
    read: () => settings.getSetting('workPaused'),
    readRepos: () => settings.getSetting('workPausedRepos'),
  });
  const retryDeps = retryDepsFor({ taskService, automation, dispatchGate });
  // OpenADLC's own update is made below; work recorded while its restart was
  // owed is started by the recovery once that has passed.
  let restartPending: () => string | null = () => null;
  const recovery = {
    restartPending: () => restartPending(),
    retry: (taskId: string, actor: string) => retryTask(taskId, actor, retryDeps),
    // A run again waits on overlapping work as the dispatcher's leases do, by the same paths policy.
    pathPolicy: async (repo: { id: string; name: string; fullName: string; defaultBranch: string }) => (await delivery.get(repo)).rules.paths,
  };
  const scheduler = new Scheduler(
    config,
    hostd,
    automation,
    reconciler,
    stages,
    mergeLine,
    taskService,
    notifier,
    engineUpdates,
    crewAccess,
    recovery,
    // Builds that ended without their pull request: continued only where
    // something dispatches, and only those that ended after this start.
    { dispatching: anythingDispatches(dispatchMode), startedAt: new Date() },
  );
  scheduler.useDelivery(pipeline, delivery);
  scheduler.useHostChecks(hostChecks);
  scheduler.useReleaseRuns(releaseRuns);
  scheduler.useStacking(stacking);
  // Routines (docs/adr/0090): the `routines` job files those that fall due,
  // through `fileRequest`, which the console's API gives it when it registers.
  const routineService = new RoutineService({
    store: routineStore,
    paused: (repo) => dispatchGate.paused(repo),
    // The cap that stops leasing: reached, with `onCap.stopLeasing` on.
    capReached: async () => {
      if (!config.costs.onCap.stopLeasing) return null;
      const budget = await costs.getBudget(costs.currentPeriod());
      return budget?.state === 'stopped' ? { spentUsd: budget.spentUsd, capUsd: budget.capUsd } : null;
    },
    approves: async (githubUserId) => (await people.personByGithubId(githubUserId))?.approves === true,
    audit: async (entry) => {
      await auditEntry(entry);
    },
  });
  scheduler.useRoutines(routineService);
  // Each managed repository's project map on hostd (docs/adr/0100): the
  // `maps` job is its clock, a merge nudges it, and one pass a day is forced.
  scheduler.useProjectMaps(
    new ProjectMapRefresher({
      repositories: repos,
      hostd,
      bot: () => automationBotName(config),
    }),
  );
  // OpenADLC updating itself from the releases a person tags (`self-update.ts`):
  // its clock is the `releases` job; while it waits to restart, the gate holds
  // new work and a task's start is refused as busy.
  const selfUpdate = new SelfUpdate({
    repoRoot: config.repoRoot,
    home: openadlcHome(),
    run: runCommand,
    fetch,
    token: automationToken,
    liveTasks: async () => {
      const live = await tasks.listTasks({ states: ['queued', 'running'], limit: 100 });
      // A resume under way is still `paused` until hostd has the computer
      // ready: it counts, or the restart could land under it.
      const resuming = taskService.resumesInFlight().filter((id) => !live.some((task) => task.id === id));
      for (const id of resuming) {
        const task = await tasks.getTask(id).catch(() => null);
        if (task) live.push(task);
      }
      const crew = new Map((await bots.listBots()).map((bot) => [bot.id, bot.name]));
      return live.map((task) => ({ id: task.id, bot: crew.get(task.botId) ?? task.botId, subjectRef: task.subjectRef, kind: task.kind }));
    },
    engineUpdateRunning: async () => Boolean((await hostd.engineUpdateStatus()).running),
    gate: dispatchGate,
    spawnApply: spawnDetached,
    isAlive: (pid) => isRestartProcess(pid),
  });
  taskService.restartPending = () => selfUpdate.restartPending();
  restartPending = () => selfUpdate.restartPending();
  engineUpdates.holdWhile(() => selfUpdate.restartPending());
  scheduler.useSelfUpdate(selfUpdate);
  // A restart onto a release ends with this bridge's start: its result is
  // recorded now, and a wait a restart of the bridge cut off goes on.
  void selfUpdate
    .resume()
    .then((lines) => lines.forEach((line) => console.log(`[bridge] ${line}`)))
    .catch((error: unknown) => console.warn(`[bridge] could not look at OpenADLC's own update: ${error instanceof Error ? error.message : error}`));
  // What GitHub could not deliver while the bridge was down, sent again as the
  // app; nothing without the app's credentials.
  scheduler.useRedelivery(async (since) => {
    const credentials = await appCredentials();
    return credentials ? redeliverFailedSince(APP_API, credentials, since) : null;
  });
  // Moves first, so the default branch is asked under the name GitHub has now.
  scheduler.useDefaultBranches(async () => [
    ...(await followRepoMoves({
      repositories: () => repos.listRepos(),
      moves: repoMoves,
      readByName: (fullName) => readRepositoryByName(fullName, [() => appGate.client(fullName), () => asAutomation(actors, config)]),
      setGithubId: (repoId, githubId) => repos.setGithubId(repoId, githubId),
    })),
    ...(await syncDefaultBranches({ repositories: () => repos.listRepos(), read: defaultBranchOf, store: (fullName, branch) => repos.setDefaultBranch(fullName, branch) })),
  ]);
  // Issues a person filed that OpenADLC never looked at go to intake, the
  // oldest in each repository first, one at a time (`unlabeled-intake.ts`).
  scheduler.useUnlabeledIntake(
    new UnlabeledIntake({
      repos: () => repos.listRepos(),
      openIssues: async (repoFullName) => {
        const client = await asAutomation(actors, config).catch(() => null);
        if (!client) return null;
        return openIssuesOn(client, repoFullName);
      },
      actsFor: async (repoFullName, author) => {
        const client = await asAutomation(actors, config).catch(() => null);
        const live = await effectiveConfig(config).catch(() => null);
        return actsForOn({ client, repoFullName, author, crew: await bots.listBots(), humans: live?.humans ?? [] });
      },
      intakeGoingIn: async (repoName) =>
        (await tasks.listTasks({ states: ['queued', 'running', 'paused'], limit: 200 })).some(
          (task) => task.kind === 'intake' && task.subjectRef.startsWith(`${repoName}#`),
        ),
      paused: (repoName) => dispatchGate.paused(repoName),
      intakePaused: async () => {
        const intake = (await bots.listBots()).find((bot) => bot.role === 'intake');
        return intake ? seatPausedReason(intake.name) : null;
      },
      recordUnowned: (repoName, list) => recordUnowned(repoName, list),
      learn: (repo, issue) =>
        webhooks.learnIssue(
          repo,
          { number: issue.number, title: issue.title, body: issue.body, htmlUrl: issue.htmlUrl, labels: issue.labels },
          'opened',
          issue.author,
        ),
    }),
  );

  // Watches the database so an open thread panel does not have to poll. One
  // watcher per bot, reference-counted, and none at all when nobody is looking.
  const threadStream = new WatermarkStream();

  // The jobs nobody asks for. Until now `POST /internal/schedule/:job` was the
  // only way in, so on a running install the credential check, the status issue
  // and the dependency sweep never happened at all.
  const jobs = new JobTimer(scheduler);
  // Before the jobs: the beat this start replaces says whether the bridge was
  // away, and what it resumes and reconciles after a gap goes in the board's
  // report (`bridge-gap.ts`). A task answered before a restart, while every
  // host was full, was owed a resume a timer held; the merge job looks too,
  // but only once its period has passed.
  void startGap(bridgeGaps, {
    resume: (onResumed) => taskService.resumeAnswered(onResumed),
    reconcile: () => reconciler.run({ repair: true }),
  });
  const heartbeat = startHeartbeat(() => bridgeGaps.touch());
  jobs.start();
  // A promote queued before a restart and not yet walked is walked now,
  // rather than waiting for the next production deployment to find it.
  void webhooks.walkPromotes();
  for (const { job, minutes } of jobs.running) {
    console.log(`[bridge] ${job} every ${minutes} minute(s)`);
  }

  // Who may do what, by the verified identity: an admin everything, a user
  // what creating and running work takes. See `roles.ts`.
  const consoleMembers = listFromEnv(process.env.OPENADLC_CONSOLE_MEMBERS);
  const roles = new Roles({
    mode: config.identityMode,
    adminEmails: listFromEnv(process.env.OPENADLC_ADMIN_EMAILS),
    consoleMembers,
  });
  const router = new Router(identity, undefined, undefined, (method, path, person) => authorize(roles, method, path, person));
  // Owns the tunnel it raises, so the tunnel dies with the bridge rather than
  // outliving it as an orphan pointing at a port nothing answers on.
  const webhookSetup = new WebhookSetup({ config });
  // Runs as the app, not as a bot: the admin-gated half of this is out of reach
  // of a collaborator's token. See `repo-setup.ts`.
  const repoSetup = new RepoSetup({
    config,
    // The production environment the repository's rules call for: reviewers, or a soak.
    production: async (fullName) => {
      const repo = (await repos.listRepos()).find((one) => one.fullName === fullName);
      if (!repo) return null;
      const known = await delivery.get(repo);
      const { production } = known.rules;
      return { approval: production.approval, soakMinutes: production.soakMinutes, governedByFile: known.approvalInFile === true };
    },
  });
  // `openadlc:abandoned` on a repository set up before it existed: the
  // automation account may put a label on, and only the app may make one.
  webhooks.useEnsureLabel((repoFullName, label) => repoSetup.ensureLabel(repoFullName, label));
  // On a Mac, the host is held awake while the install has work in flight, and
  // a sleep under the running bridge is recorded for the `slept` check. See
  // `keep-awake.ts`. Started once the health registry it tells exists.
  const keepAwake = new KeepAwake({
    inFlight: () => inFlight(),
    setting: () => settings.getSetting('keepAwake'),
    recordSleep: async (slept) => void (await recordEvent({ source: 'platform', type: SLEPT_EVENT, payload: slept })),
    slept: () => health.runSoon(['slept']),
  });
  // Everything OpenADLC cannot do for itself, proved by its effect and kept
  // proving: a failing check is a card on the board until it passes, and a
  // lasting blocking one is sent through the notifier. See `health/`.
  const health = new HealthRegistry({
    checks: defaultChecks({ config, actors, hostd, webhookSetup, repoSetup, appReach, dispatch: dispatchMode, delivery, notifier, keepAwake }),
    notify: (notice) => notifier.send({ event: notice.event, to: null, text: notice.text, link: notice.link }),
    settingUp,
    consoleUrl: config.consoleUrl,
    botNames,
    // What was held on a seat's sign-in, its place in a repository, the host
    // or its model account's usage limit (`model-limit`, ADR 0096) goes on
    // when that passes: failed and held tasks are run again, reviews the gates
    // wait on are started, and the dispatcher looks again.
    onFixed: async (ids) => {
      // A repository's configuration put right — a reviewer invited, a name
      // corrected — is a gate that can pass now: the gates are worked out
      // again from what the check just learned, rather than at the next sweep.
      if (ids.some((id) => id.startsWith('repo-config:')) && !ids.some(isPrerequisiteRow)) {
        for (const line of await scheduler.settleGates()) console.log(`[bridge] recovered: ${line}`);
        return;
      }
      if (!ids.some(isPrerequisiteRow)) return;
      // A bot let into a repository can be asked for a review there now; a
      // refusal kept from before would fail its gates until it aged out.
      if (ids.some((id) => id.startsWith('bot-access'))) await automation.forgetCrewStandings();
      const lines = [
        ...(await retryAfterRecovery(ids, recovery)),
        ...(await scheduler.settleGates()),
      ];
      for (const line of lines) console.log(`[bridge] recovered: ${line}`);
      dispatchRuns?.soon('a health check passed');
    },
  });
  keepAwake.start();
  onboarding.useInvitations(invitations);
  onboarding.useCrewAccess(crewAccess);
  // A bot let in is a check to ask again, not one to wait half an hour for.
  // What GitHub refused about a seat before is stale once its access changed.
  crewAccess.whenChanged(() => {
    health.runSoon(['bot-access']);
    void automation.forgetCrewStandings();
  });
  // A merge that changes who a repository names as its reviewers is checked now.
  webhooks.whenConfigurationChanged(() => health.runSoon(['repo-config']));
  // The app installed, suspended or given other repositories somewhere: what
  // it reaches is asked again now, so the line in settings and the card on the
  // board change as somebody comes back from GitHub. Only the repositories
  // OpenADLC works in there are let in; any other account is only looked at.
  webhooks.whenInstallationChanged(async (account) => {
    appReach.clear();
    health.runSoon(['app-installed', 'app-permissions']);
    for (const repo of await repos.listRepos()) {
      if (sameLogin(repo.fullName.split('/')[0], account)) void crewAccess.ensure(repo.fullName, 'reconcile').catch(() => undefined);
    }
  });
  // A quick tunnel can stop reaching the bridge with cloudflared still
  // running: a Mac slept, woke, and GitHub's deliveries got 502s until a
  // person raised a new tunnel by hand. Watched every minute; what the watch
  // raises is said, audited and redelivered to (`afterRevival`).
  const tunnelWatch = setInterval(() => {
    void webhookSetup
      .watchTunnel()
      .then((revival) =>
        revival
          ? afterRevival(revival, {
              audit: (entry) => auditEntry(entry),
              recheck: () => health.runSoon(['webhook']),
              redeliver: () => scheduler.redeliverFailed(Date.now(), { afterRepoint: true }),
              say: (line) => console.log(`[bridge] ${line}`),
              warn: (line) => console.warn(`[bridge] ${line}`),
            })
          : undefined,
      )
      .catch((error: unknown) => {
        console.warn(`[bridge] could not watch the webhook tunnel: ${error instanceof Error ? error.message : error}`);
      });
  }, TUNNEL_WATCH_MS);
  tunnelWatch.unref();
  onboarding.useWebhookSetup(webhookSetup);
  onboarding.useNames(names);
  onboarding.useHealth(health);
  // Console requests that wait for intake: started when it frees, every
  // minute, and now, for what waited through a restart. See request-queue.ts.
  // Nothing starts while work is paused, and a request for a paused
  // repository waits while the rest go ahead; resuming drains it.
  const requestQueue = new RequestQueue({ taskService, paused: (repo) => dispatchGate.paused(repo), seatPaused: (seat) => seatPausedReason(seat) });
  void requestQueue.drain();
  setInterval(() => void requestQueue.drain(), REQUEST_SWEEP_MS).unref();
  // Hands-off windows past their time, or on a repository at a monthly cap, end here.
  setInterval(() => void handsOff.sweep(), 60_000).unref();
  // Work items: every issue, pull request and request numbered. The first
  // start after the upgrade reads each repository's history, resumably, and
  // the timer picks it up again after a rate limit or a repository added.
  const workItemBackfill = new WorkItemBackfill(() => asAutomation(actors, config));
  const backfillWorkItems = () =>
    void workItemBackfill.run().catch((error: unknown) => console.warn(`[bridge] work items: ${error instanceof Error ? error.message : error}`));
  backfillWorkItems();
  setInterval(backfillWorkItems, BACKFILL_EVERY_MS).unref();
  // What the console's routes do after they have answered; a shutdown waits for it.
  const afterwards = new Afterwards();
  // A person's message to a role on a work item starts that role's work
  // there, briefed with it, or says why it does not (`message-starts.ts`).
  const messageStarts = new MessageStarts({
    client: () => asAutomation(actors, config),
    taskService,
    sendBack,
    stages,
    triage: async (requestId) => {
      const started = await startTriage({ taskService, requestQueue, dispatchGate }, requestId);
      return started.queued ? { queued: true, position: started.position } : { queued: false };
    },
    rebuild: continueBuild,
    paused: (repo) => dispatchGate.paused(repo),
    afterwards,
    reread: (subject) => readItem(subject),
  });
  // A message to a live task waits in its inbox for its session's next turn,
  // or goes where it would have gone once the task ends (`task-inbox.ts`):
  // settled now, for what waited through a restart, and every 30 s for a
  // task that ended with no runner to say so.
  const taskInbox = new TaskInbox({ starts: messageStarts, read: (subject) => readItem(subject) });
  taskInbox.sweep();
  const deps = {
    afterwards,
    messageStarts,
    requestQueue,
    config,
    hostd,
    actors,
    automation,
    gates,
    taskService,
    onboarding,
    invitations,
    threadStream,
    webhookSetup,
    repoSetup,
    names,
    crewAccess,
    health,
    keepAwake,
    dispatchGate,
    appReach,
    defaultBranchOf,
    githubIdOf,
    attribution,
    sendBack,
    delivery,
    stageRuns,
    // When the stage sweep comes round, and whether anything leases a build:
    // what a card waiting with nothing going on it says.
    nextRun: (job: string) => jobs.nextRun(job),
    dispatching: anythingDispatches(dispatchMode),
    notifier,
    // The cut's routes (`release-routes.ts`), the only caller of `start`;
    // the compare view reads GitHub as the last release is read.
    // The readiness checklist judges the tag as the app, as the publish makes it.
    releaseCuts: { service: releaseRuns, reader: deployClient, app: (fullName: string) => appGate.client(fullName).catch(() => null) },
    // Turning a hands-off window on and off from the console (`hands-off-routes.ts`).
    handsOff,
    routines: routineService,
  };
  // Stops the look at Needs you for a waiting merge or a stopped review (`notify-waiting.ts`).
  const stopConsoleApi = registerConsoleApi(router, deps);
  // An advisory review seat switched off and on from Settings → Crew, by a
  // person in the console, never the CLI, audited (`review-seat-switch.ts`).
  registerReviewSeatRoutes(router, {
    reviewers: () => reviewRulesOf(config.review).reviewers,
    isPerson: (identity) => isConsolePerson(identity, { mode: config.identityMode, list: () => roles.list(), ...localCallers() }),
    audit: auditEntry,
  });
  // One seat paused from Crew takes no new work; resuming it starts what that
  // held: the requests intake left in line, the reviews and lead the gates wait
  // on, a dispatch for a builder, and the work only an event starts, which was
  // recorded with the pause's words and is run again here (`seat-pause.ts`).
  registerSeatPauseRoutes(router, {
    botNamed: async (reference) => (await bots.getBotByName(reference)) ?? (await bots.getBotBySlot(reference)),
    audit: auditEntry,
    resumed: async (seat) => {
      void requestQueue.drain();
      dispatchRuns?.soon(`${seat} was resumed`);
      for (const line of await scheduler.settleGates()) console.log(`[bridge] resumed: ${line}`);
      const bot = await bots.getBotByName(seat);
      if (!bot) return;
      // The stages it staffs: their starts were refused with the pause's
      // words, not as busy, so they are walked whole, as the install's resume
      // walks every stage.
      const staffed = stagesStaffedBy(bot.role);
      if (staffed.length > 0) {
        for (const line of await stages.sweep({ stages: staffed })) console.log(`[bridge] resumed ${seat}: ${line}`);
      }
      const held = heldBySeatPause(await tasks.listTasks({ botId: bot.id, limit: 50 }));
      for (const task of held) {
        await retryTask(task.id, 'seat-resumed', retryDepsFor(deps)).catch((error: unknown) =>
          console.warn(`[bridge] ${task.subjectRef}: what ${seat}'s pause held did not start again: ${error instanceof Error ? error.message : error}`),
        );
      }
    },
  });
  // One piece of work held, let go on, put next or cancelled from its card
  // (`item-controls.ts`). Resuming starts what the hold kept back: a dispatch,
  // the stage sweep for intake and design, the reviews and lead the gates
  // wait on, and the merge line.
  registerItemControlRoutes(router, {
    resolve: async (subject) => {
      const client = await asAutomation(actors, config).catch(() => null);
      return resolveControlled(subject, {
        pull: async (repoFullName, number) => (client ? client.getPullRequest(repoFullName, number) : null),
        defaultBranch: async (repoName) => (await repos.getRepoByName(repoName))?.defaultBranch ?? null,
      });
    },
    abandonRequest: async (requestId, actor, note) => {
      const done = await abandonRequest({ requestId, actor, note, stop: stopFreeing });
      if (done.outcome === 'unknown') throw new Error('there is no such request');
      if (done.outcome === 'finished') {
        if (done.state === 'abandoned') return 'it was already abandoned';
        throw new Error(`the request is ${done.state}, so it was not abandoned`);
      }
      return `abandoned the request${done.stopped > 0 ? `, stopping ${done.stopped} triage` : ''}`;
    },
    github: async () => asAutomation(actors, config).catch(() => null),
    app: (repoFullName) => theApp(repoFullName),
    ensureLabel: (repoFullName, label) => repoSetup.ensureLabel(repoFullName, label),
    issuesOf: async (repoName) => (await issueStore.listIssues(repoName)).map((issue) => ({ number: issue.number, labels: issue.labels })),
    setLabels: (repoId, number, labels) => issueStore.setIssueLabels(repoId, number, labels),
    audit: auditEntry,
    tasks: async (subjects) => {
      const crew = new Map((await bots.listBots()).map((bot) => [bot.id, bot.name]));
      return (await tasks.listTasksOnSubjects(subjects)).map((task) => ({ id: task.id, bot: crew.get(task.botId) ?? task.botId, kind: task.kind, state: task.state }));
    },
    openQuestions: async (subjects) => {
      const ids = new Set((await tasks.listTasksOnSubjects(subjects)).map((task) => task.id));
      return (await threadStore.listOpenGates()).filter((gate) => gate.taskId && ids.has(gate.taskId)).length;
    },
    stop: stopFreeing,
    closeQuestions: async (taskId, actor, reason) => (await threadStore.expireGatesOfTask(taskId, actor, reason)).length,
    leaveMergeLine: (repoName, prNumber) => mergeLine.leave(repoName, prNumber),
    releaseLease: async (repoId, issueNumber, reason) => {
      const lease = await leaseStore.getActiveLease(repoId, issueNumber);
      if (!lease) return false;
      await leaseStore.setLeaseState(lease.id, 'released');
      await auditEntry({ actor: 'bridge', action: 'lease.released', target: `${repoId}#${issueNumber}`, payload: { leaseId: lease.id, reason } });
      return true;
    },
    forget: (repoId, issueNumber) => issueStore.forget(repoId, issueNumber),
    resumed: async (item) => {
      dispatchRuns?.soon(`${item.key} was resumed`);
      for (const line of await stages.sweep()) console.log(`[bridge] resumed ${item.key}: ${line}`);
      for (const line of await scheduler.settleGates()) console.log(`[bridge] resumed ${item.key}: ${line}`);
      await mergeLine.advance(item.repoName).catch(() => null);
    },
    dispatchSoon: (reason) => dispatchRuns?.soon(reason),
    // The stage sweep for that stage, which starts the cards waiting on it
    // in their order, or a dispatch for a build: what comes round anyway.
    startNow: async (item) => {
      const stage = item.issue?.stage;
      if (stage === 'intake' || stage === 'spec') return stages.sweep({ stages: [stage] });
      // A Build card whose lease holds its pull request: the dispatcher
      // never starts an issue a lease holds (#153), so its patch round is
      // what starts it (ADR 0046).
      if (stage === 'build' && item.issue) {
        const held = await leaseStore.getActiveLease(item.repoId, item.issue.number).catch(() => null);
        if (held?.prNumber) return sendBack.startHeldRound({ repoName: item.repoName, issueNumber: item.issue.number });
      }
      if (stage === 'build' && dispatchRuns) {
        dispatchRuns.soon(`${item.key} was asked to start`);
        return [`asked the dispatcher to look at ${item.key} now`];
      }
      return [];
    },
    pausePull: (repoFullName, prNumber) => automation.pausePull(repoFullName, prNumber),
    later: (item, what, work) => afterwards.run({ subjectRef: item.key }, what, work),
  });
  // Issues OpenADLC will not take on its own, decided by a person from Needs
  // you (`unowned-routes.ts`). Sent to intake, one goes as an opened issue goes.
  registerUnownedRoutes(router, {
    repo: async (name) => {
      const found = (await repos.listRepos()).find((one) => one.name === name || one.fullName === name);
      return found ? { id: found.id, name: found.name, fullName: found.fullName } : null;
    },
    github: async () => asAutomation(actors, config).catch(() => null),
    automationName: () => automationBotName(config),
    learn: (repo, issue) => webhooks.learnIssue(repo, issue, 'opened', null),
    audit: auditEntry,
  });
  // A promote held for a person, released from Needs you, or its repository
  // switched to automatic delivery (`deploy-routes.ts`).
  registerDeployRoutes(router, {
    repo: async (name) => {
      const found = (await repos.listRepos()).find((one) => one.name === name || one.fullName === name);
      return found ? { id: found.id, name: found.name, fullName: found.fullName, defaultBranch: found.defaultBranch } : null;
    },
    pipeline,
    delivery,
    setRules: (repoId, rules) => repos.setDelivery(repoId, { deliveryRules: rules }),
    storedRules: async (repoId) => (await repos.getDelivery(repoId)).deliveryRules,
    clearRules: (repoId) => repos.setDelivery(repoId, { deliveryRules: null }),
    recheck: () => health.runSoon(['ships-by-release']),
    recordChoice: (repoId, choice) => repos.setProductionChoice(repoId, choice),
    held: (repoId) => deployRuns.heldForPerson(repoId),
    soak: (repoId, sha, after, detail) => deployRuns.holdPromote(repoId, sha, after, detail),
    audit: auditEntry,
  });
  registerPeopleRoutes(router, livePeopleDeps(config, roles, consoleMembers));
  // A device added or removed may be what the `notifications` card waits on.
  registerMyNotificationsRoutes(router, liveMyNotificationsDeps(config.identityMode, notifier, () => health.runSoon([NOTIFICATIONS_CHECK])));
  consolePeopleBy(config.identityMode);
  // Settings → Egress, put on the cloud host's proxy by hostd; the check
  // that says a testing URL is off the list asks again after each save.
  registerEgressRoutes(router, liveEgressDeps(hostd, () => health.runSoon([TESTING_EGRESS_CHECK])));
  registerPeopleRolesRoutes(router, livePeopleRolesDeps(config));
  registerSelfUpdateRoutes(router, selfUpdate);
  // Resuming starts what waited: the queued requests, the issues whose
  // intake was deferred, oldest first, and — for a repository resumed on its
  // own, which the dispatcher passed over — its issues ready to build.
  registerPauseRoutes(router, dispatchGate, {
    // Whether anything leases an issue to a builder: this bridge's dispatcher,
    // or the integration suites beside scripted engines. Said with the pause,
    // so Settings and the board do not say work runs while builds cannot
    // start; the `dispatcher` health check says it as a card.
    dispatching: anythingDispatches(dispatchMode),
    resumed: () => {
      void requestQueue.drain();
      dispatchRuns?.soon('work resumed');
      void stages.resumed().catch((error: unknown) =>
        console.warn(`[bridge] could not start the intake that waited through the pause: ${error instanceof Error ? error.message : error}`),
      );
    },
  });
  // Backing the install up from Settings, restoring a clean one from the
  // walkthrough's first step, and restoring into this one — and undoing that —
  // from Settings.
  const backupDeps = defaultBackupDeps({ config, hostd, names, actors, dispatchGate, health });
  registerBackupRoutes(router, backupDeps);
  // A restore's undo holds every credential; a day old, it is removed even if
  // nobody opens Settings again.
  if (backupDeps.into) sweepExpiredUndo(backupDeps.into);
  // A builder round paused on a question holds its review seats for 15
  // minutes, and asks them here once if it is still waiting then (#287).
  const pauseHolds = new PauseHolds({ stages });
  registerInternalApi(router, { ...deps, webhooks, scheduler, stages, internalSecret, alertsSecret, dispatchRuns, requestFiling, taskInbox, pauseHolds, hostChecks, releases: releaseRuns });

  const server = createServer((request, response) => {
    // A rejection here used to be unhandled, which under Node's default
    // terminates the process — so one request that got past `handle`'s own
    // try/catch could stop the bridge. Nothing is worth that.
    void router.handle(request, response).catch((error: unknown) => {
      console.error('[bridge] request failed outside the router:', error instanceof Error ? error.message : error);
      if (!response.headersSent) {
        response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ error: 'the request could not be handled' }));
      } else {
        response.end();
      }
    });
  });

  server.listen(config.port, '0.0.0.0', () => {
    // Every bot takes the handle of the account connected to it, and a bot
    // with none goes back to its seat. This is what moves an install that
    // still has persona names, and what finishes a rename a stopped bridge
    // left half done. After listening, because it is seconds per bot and
    // `openadlc up` waits on /healthz; a lease that arrives meanwhile waits for it.
    void names
      .begin('bridge')
      .then((outcomes) => {
        const renamed = outcomes.filter((outcome) => outcome.state === 'renamed');
        if (renamed.length > 0) {
          console.log(
            `[bridge] renamed ${renamed.length} bot(s): ${renamed.map((one) => `${one.from} → ${one.to}`).join(', ')}`,
          );
        }
      })
      .catch((error: unknown) => {
        console.warn(`[bridge] could not bring the crew's names up to date: ${error instanceof Error ? error.message : error}`);
      })
      // Then the crew into every repository, under the names they have now:
      // one added while the bridge was down, or a bot that has no access to
      // one, is let in without anybody having to look.
      .then(() => crewAccess.ensureAll('start'))
      .catch((error: unknown) => {
        console.warn(`[bridge] could not let the crew into the repositories: ${error instanceof Error ? error.message : error}`);
      });
    // After listening, because the tunnel forwards here: a tunnel install gets
    // its webhook back on its own, rather than GitHub delivering to the
    // address the last run's tunnel had.
    void webhookSetup
      .resume()
      .then((status) => {
        if (status) console.log(`[bridge] tunnel back up at ${status.publicUrl}; the GitHub app's webhook points at it`);
      })
      // Asked again now that the tunnel is back, so what the webhook check
      // says is about the tunnel this bridge runs, not the one it replaced.
      .finally(() => health.runSoon(['webhook']))
      .catch((error: unknown) => {
        console.warn(
          `[bridge] could not bring the webhook tunnel back: ${error instanceof Error ? error.message : error} — ` +
            'the webhook step can start one',
        );
      })
      // Then what GitHub could not deliver while the bridge was down, sent
      // again to the address it has now: a gate answered on GitHub meanwhile
      // is taken at start, not left waiting for good.
      .finally(() =>
        scheduler.redeliverFailed().then((line) => {
          if (line) console.log(`[bridge] ${line}`);
        }),
      );
    // At start, so an OpenADLC that asks for something the install does not have
    // yet — a permission a new version added to the app's manifest — says so
    // before any task runs into it.
    health.start();
    // After listening, because a dispatch reaches this bridge's own routes.
    dispatchRuns?.start();
    // The issues busy seats had turned away when the bridge last stopped,
    // read back so they start when their seat has room, not at the next sweep.
    void stages
      .restoreWaits()
      .then((count) => {
        if (count > 0) console.log(`[bridge] ${count} issue(s) wait on a busy seat; each starts when its seat has room`);
      })
      .catch((error: unknown) => console.warn(`[bridge] could not read which issues wait on a busy seat: ${error instanceof Error ? error.message : error}`));
    // The resolution rounds a busy builder had turned away, and the heads a
    // restart left waiting on GitHub's mergeability: the minute has passed,
    // so each is decided at once.
    void conflictRounds
      .load()
      .then((count) => {
        if (count > 0) console.log(`[bridge] ${count} conflict resolution round(s) wait on a busy builder; each starts when its seat has room`);
      })
      .catch((error: unknown) => console.warn(`[bridge] could not read which resolution rounds wait on a builder: ${error instanceof Error ? error.message : error}`));
    // The holds paused builder rounds put on their review seats: one still
    // open is set for what is left of it, one a restart let lapse asks now.
    void pauseHolds
      .load()
      .then((count) => {
        if (count > 0) console.log(`[bridge] ${count} paused builder round(s) hold or released their review seats`);
      })
      .catch((error: unknown) => console.warn(`[bridge] could not read which paused builder rounds hold review seats: ${error instanceof Error ? error.message : error}`));
    // The patch rounds a busy builder or a full host had turned away.
    void sendBack
      .loadWaits()
      .then((count) => {
        if (count > 0) console.log(`[bridge] ${count} patch round(s) wait on a busy builder; each starts when its seat has room`);
      })
      .catch((error: unknown) => console.warn(`[bridge] could not read which patch rounds wait on a builder: ${error instanceof Error ? error.message : error}`));
    void webhooks
      .resumeMergeabilityWaits()
      .then((lines) => {
        for (const line of lines) console.log(`[bridge] mergeability: ${line}`);
      })
      .catch((error: unknown) => console.warn(`[bridge] could not pick up the heads waiting on GitHub's mergeability: ${error instanceof Error ? error.message : error}`));
    stageRuns.start();
    console.log(`[bridge] listening on :${config.port}`);
    console.log(`[bridge] hostd at ${config.hostdUrl}`);
    console.log(`[bridge] identity: ${identity.describe()}`);
    // The console's stored client id counts: checking the environment alone,
    // an install whose app was made in the walkthrough said this on every start.
    void effectiveConfig(config)
      .then((live) => {
        if (!live.gitHubClientId) console.log(`[bridge] ${NO_CLIENT_ID}`);
      })
      .catch(() => undefined);
  });

  const shutdown = async (): Promise<void> => {
    // A beat before the drains as well as after: they take up to 10 s each,
    // and the keeper kills the bridge 20 s after the stop signal, so a busy
    // restart never reached the last beat and reported a gap.
    await heartbeat.beat();
    // Let go of the host before the drains: a Mac held awake by a bridge that
    // is stopping keeps it from sleeping for up to 20 s more for nothing.
    await keepAwake.stop();
    dispatchRuns?.stop();
    stageRuns.stop();
    pauseHolds.stop();
    mergeabilityWait.stop();
    names.stop();
    health.stop();
    stopConsoleApi();
    server.close();
    // Before the pool, because a tunnel left running keeps a public hostname
    // pointing at a port that no longer answers.
    clearInterval(tunnelWatch);
    await webhookSetup.shutdown();
    // A start cut off between its row and hostd left the row queued for good.
    await taskService.drain(10_000);
    // An answer's GitHub comment, a Stop's cancel: what the console was told is under way.
    await afterwards.drain(10_000);
    // The last beat: a restart back inside the interval reports no gap.
    await heartbeat.stop();
    await closePool();
    process.exit(0);
  };

  // Once: the keeper forwards the stop signal again after 8 s, which started
  // a second shutdown and a second `closePool()` mid-way through the first.
  let stopping: Promise<void> | null = null;
  const stopOnce = (): void => {
    stopping ??= shutdown();
  };
  process.on('SIGINT', stopOnce);
  process.on('SIGTERM', stopOnce);
  // A crash exits without `shutdown`, and only what is synchronous runs then:
  // the tunnel is killed here, or it outlives the bridge and the next start
  // raises another beside it.
  process.on('exit', () => void webhookSetup.stopTunnel().catch(() => undefined));
  // `caffeinate -w` ends with the bridge on its own; this lets go at once.
  process.on('exit', () => keepAwake.killNow());
}

// A promise nobody awaited that rejects would end the bridge, and with it what
// only its memory holds: local CI runs, device flows, rerun bookkeeping. It is
// logged with its stack and the bridge carries on; an uncaught exception still
// ends it, since what threw may have left its state half-changed.
process.on('unhandledRejection', (reason) => {
  console.error('[bridge] a promise rejected with nothing to catch it:', reason instanceof Error ? reason.stack : reason);
});

main().catch((error) => {
  console.error('[bridge] failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
