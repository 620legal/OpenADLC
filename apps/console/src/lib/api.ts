import type { HandsOffView } from './hands-off';
import type { EngineUpdatesView } from '@/components/engine-updates';
import type { SelfUpdateView } from '@/components/self-update';
import type { InstallSettings } from '@/components/install-settings';
import type { InstallationsView } from './app-reach';
import type { BackupInventory } from './backup';
import type { RepoAccess } from './crew-access';
import { cache } from 'react';
import { bridgeAnswered, databaseDownLine, DatabaseDown } from './bridge-answered';
import { identityHeaders } from './identity';
export const BRIDGE_URL = process.env.OPENADLC_BRIDGE_URL ?? 'http://127.0.0.1:47311';

/** A task as a card carries it: who, doing what, since when. */
export interface CardTask {
  bot: string;
  kind: string;
  state: string;
  round: number;
  startedAt: string | null;
  endedAt: string | null;
  exitReason: string | null;
  /**
   * What a running task is doing now, in the bridge's own words: "running
   * tests", "reading the diff". Null when it is not running or has printed no
   * step yet; absent from an older bridge.
   */
  activity?: string | null;
  /**
   * When a running task last began running: its start, or the answer that
   * resumed it after a question. Null when it is not running, or resumed at a
   * time nothing records; absent from an older bridge, which said only its start.
   */
  since?: string | null;
  /**
   * A build paused on a question that takes one of its repository's builds
   * at once while cards wait for one: which repository, its builds at once,
   * and how many wait. Absent when it holds nobody up, and from an older bridge.
   */
  holds?: { repo: string; limit: number; waiting: number } | null;
}

/** A seat a card waits for, as the bridge names it. */
export interface WaitingSeat {
  name: string;
  role: string;
  maxTasks: number;
}

/** A task taking a seat's slot, or its repository's build: what keeps the card behind it waiting. */
export interface SeatHolder {
  ref: string;
  /** The issue whose card it is on; null for a request. */
  number: number | null;
  kind: string;
  state: string;
  /** Paused on a question nobody has answered. */
  waitingOnYou: boolean;
}

/** An issue a card depends on, and what is happening on it now. */
export interface DependencyNow {
  /** `#N`, or `owner/name#N` for an issue in another repository. Absent from an older bridge, which named `#N` only. */
  ref?: string;
  number: number;
  /** `repo#n` in a repository the install manages, null in one it does not. Absent from an older bridge. */
  target?: string | null;
  stage: string | null;
  abandoned: boolean;
  /** Labelled `openadlc:ignore`: open or closed on GitHub, and why it closed. Absent from an older bridge. */
  ignored?: { state: 'open' | 'closed'; stateReason: string | null } | null;
  task: { bot: string; kind: string; state: string; waitingOnYou: boolean; activity: string | null } | null;
  waits: { kind: string; seat: string | null } | null;
}

/** Why a card was sent back from Review to Build, from its newest stage move (`sendBackOf` in the bridge's waiting.ts). */
export interface SendBackFacts {
  /** `openadlc` for CI or the merge line, a seat's name for the lead, a login for a person. */
  by: string;
  kind: 'send_back' | 'person';
  at: string;
  pr: number | null;
  /** The reason's first line, without links, at most 160 characters. */
  words: string;
  /** The whole reason, at most 600 characters. */
  reason: string;
}

/** Why a card with nothing going on it waits (`waitingOf` in the bridge's waiting.ts). */
export type WaitingReason =
  | { kind: 'held' }
  | { kind: 'dependency'; on: DependencyNow[] }
  | { kind: 'triage' }
  | { kind: 'not_ready' }
  | { kind: 'for_person' }
  | { kind: 'paused'; words: string }
  | { kind: 'not_staffed' }
  | { kind: 'no_seat'; role: string }
  | { kind: 'cap'; words: string }
  | { kind: 'seat_paused'; seat: WaitingSeat; words: string }
  | { kind: 'blocked'; seat: WaitingSeat; why: string; instruction: string }
  | { kind: 'no_dispatcher' }
  | { kind: 'seat'; seat: WaitingSeat; seats: number; holders: SeatHolder[] }
  | { kind: 'concurrency'; limit: number; holders: SeatHolder[] }
  | { kind: 'turn'; seat: WaitingSeat; after: string[] }
  | { kind: 'lease'; on: number[]; paths: string[] }
  /** Its own issue's lease holds it with nothing running: `leased` before its build starts, `paused`, or `in_task` for its pull request, `merged` once that has. */
  | { kind: 'leased'; bot: string; state: string; pr: number | null; merged: boolean }
  /**
   * Its lease holds its open pull request `pr`, it was sent back from Review,
   * and nothing runs on it: its builder round waits for the builder (`on`
   * what holds it), or none has started (ADR 0046).
   */
  | {
      kind: 'sent_back';
      bot: string;
      pr: number;
      sendBack: SendBackFacts;
      round: { state: 'waiting'; on: string; since: string } | { state: 'not_started' };
    }
  /** Nothing else holds it, and the live hosts run all the tasks they have room for. */
  | { kind: 'host'; running: number; capacity: number }
  | { kind: 'free'; seat: WaitingSeat; by: 'runner' | 'sweep' | 'dispatcher'; nextAt?: string | null };

export interface CardWaiting {
  reason: WaitingReason;
  /** Since when it has waited. */
  since: string;
  /** Waited past the bridge's limit with its seat free and nothing started. */
  stuck: boolean;
}

/** How one card waits on the next, in a wait followed to its root (`followWaits` in the bridge's wait-chain.ts). */
export interface WaitLink {
  from: string;
  to: string;
  kind: 'dependency' | 'concurrency' | 'seat' | 'turn' | 'lease' | 'plan_change' | 'stack';
}

/** What a person does at a wait's root; `other` is said in the end's `words`. */
export type PersonAction = 'answer' | 'merge' | 'approve' | 'review' | 'resume' | 'triage' | 'other';

/**
 * Where a wait followed to its root ended: a person's action, something that
 * clears by itself (`words`: "which is running now"), something nobody can
 * clear, or as far as it was followed.
 */
export type WaitEnd =
  | {
      kind: 'person';
      ref: string;
      action: PersonAction;
      number: number;
      attentionId: string | null;
      url: string | null;
      words?: string;
      /** Waits on a person outside the crew (an `openadlc:ignore` dependency still open), not on you. */
      outside?: true;
    }
  | { kind: 'self'; ref: string; words: string }
  | { kind: 'dead'; ref: string; why: 'loop' | 'abandoned' | 'closed' | 'outside'; loop?: string[] }
  | { kind: 'deep'; ref: string };

export interface WaitChain {
  links: WaitLink[];
  end: WaitEnd;
  /** How many cards wait behind the same root, this one included. */
  behind: number;
}

export interface BoardCard {
  repo: string;
  ref: string;
  title: string;
  stage: string;
  /** Every bot on the card now, on the issue or its pull request. */
  assignees: string[];
  gateOpen: boolean;
  url: string | null;
  labels: string[];
  updatedAt: string;
  /** Its work item's number and key. Null before the install is numbered; absent from an older bridge. */
  item?: { number: number; key: string } | null;
  /** Every repository its work item has a link in, its own first. Absent from an older bridge. */
  repos?: string[];
  /** A pull request no issue claims, a card of its own: nothing to move or hold. */
  pull?: boolean;
  /*
   * What the work on it is, from its tasks. Absent from a bridge older than
   * the redesigned board, which the card reads as nothing known.
   */
  number?: number;
  prNumber?: number | null;
  /** Spent on it so far: its own tasks, its pull request's and the request it came from. */
  costUsd?: number;
  /** The part of `costUsd` that ran on a subscription: an estimate, not billed. Absent from an older bridge. */
  estimateUsd?: number;
  /** Queued, running or paused, newest first. */
  active?: CardTask[];
  /** The newest task that ended. */
  last?: CardTask | null;
  reviewRound?: number | null;
  /** How many rounds the review loop ran before it stopped without agreeing, while it is still stopped. */
  stalledAfterRounds?: number | null;
  /** How many times its work was sent back to an earlier stage. Absent from an older bridge. */
  sentBack?: number;
  /** Whether a reviewer's last review of its pull request failed, with nothing since. Absent from an older bridge. */
  reviewFailed?: boolean;
  /** Whether the question open on it is a stage waiting for an OK. */
  approval?: boolean;
  shippedAt?: string | null;
  /** `#N`, or `owner/name#N` for an issue in another repository. */
  waitingOn?: string[];
  /**
   * With nothing going on it, why it waits, since when, and whether it is
   * stuck. Null when it waits for no seat; absent from an older bridge, and
   * the card says its stage's line.
   */
  waiting?: CardWaiting | null;
  /** On a Build card sent back from Review with its pull request open, why; set while its round runs too. Absent from an older bridge. */
  sendBack?: SendBackFacts | null;
  /**
   * Its wait followed to its root. Null when it waits on nothing behind it,
   * has work going, or its root is its own; absent from an older bridge, and
   * from a read that followed none.
   */
  waitChain?: WaitChain | null;
  /**
   * A console request intake is still asking about or writing up: not an issue
   * yet, so it has no number and nowhere to be moved. Its ref is `request:<id8>`.
   */
  request?: boolean;
  /** Where a request is. Absent from an older bridge. */
  requestState?: 'queued' | 'working' | 'waiting' | 'filed';
  /** A queued request's place in line, 1 being next. */
  queuePosition?: number | null;
  /** The issue a filed request became: the first, when it became several. */
  issueNumber?: number | null;
  /** Every issue a filed request became, one in each repository it concerns. Absent from an older bridge. */
  issues?: FiledIssue[];
  /** A person holding this issue: the step it is on finishes and nothing new starts. Absent from an older bridge. */
  held?: { by: string; at: string; why: string | null } | null;
  /** Put first in its repository's queue by a person. Absent from an older bridge. */
  next?: boolean;
  /**
   * In Ship, and its issue records no pull request, where merging does not
   * ship: no deploy carries it, so a person moves it to Done. Absent
   * otherwise, and from an older bridge.
   */
  noMerge?: boolean;
  /**
   * In Ship, where its repository ships by release: no deploy is coming for
   * it, and it goes to Done when a published release contains its merge.
   * Absent otherwise, and from an older bridge.
   */
  shipsByRelease?: boolean;
  /**
   * In Ship, where its repository's rules name no production deploy
   * (`production: on: none`): a green smoke on testing takes it to Done, and
   * no production deploy follows. Absent otherwise, and from an older bridge.
   */
  shipsOnTesting?: boolean;
}

export interface BoardColumn {
  stage: string;
  title: string;
  mode: string;
  /** On Ship: every repository in view deploys nothing, so merging ships it and the stage is skipped. */
  shipsByMerging?: boolean;
  bots: { name: string; displayName: string; working: boolean; waiting?: boolean }[];
  cards: BoardCard[];
}

/** A pull request's place in the line, and what the bridge is doing with it. */
export interface MergeLineEntry {
  repo: string;
  ref: string;
  position: number;
  state: string;
  detail: string | null;
  /** Why only a person can land it, when it is waiting for one at the front. Absent from an older bridge. */
  heldFor?: string | null;
  /**
   * On a held one: whether the viewer may merge it from the console, as the
   * bridge says (a hold Merge is offered over, and an account GitHub lets
   * merge). Absent from an older bridge, whose card says it waits for you.
   */
  heldForYou?: boolean;
}

/** A task running anywhere in the install, as the list under the board's count says it (the bridge's `RunningTask`). */
export interface RunningTask {
  id: string;
  /** The bot's name, labelled as a card's bot is. */
  bot: string;
  kind: string;
  /** Its skill where it is not its kind's own: `resolve-conflict`. */
  skill: string | null;
  round: number;
  /** As stored: `api#12`, `request:<id8>`, `api@3f2c1a9`, `api#testing`. */
  subject: string;
  repo: string | null;
  /** The issue's or the request's title; null when the bridge read nothing that names it. */
  title: string | null;
  /** The subject the row opens in the item sheet; null when there is nothing to open. */
  opens: string | null;
  /** When it last began running. */
  since: string | null;
}

/** A task as the side panel names it: `RunningTask` with no since (the bridge's `NamedTask`). */
export type PanelTask = Omit<RunningTask, 'since'>;

/** A task running or paused, in the side panel's Running tab (`GET /v1/board/panel`, ADR 0085). */
export interface PanelRunning extends PanelTask {
  /** `working` is running; `waiting` is paused on a person's gate; `paused` is any other pause. */
  state: 'working' | 'waiting' | 'paused';
  /** When it came into that state: what "12 min" is counted from. */
  since: string | null;
  costUsd: number;
  /** False on a subscription seat: the spend is an estimate (ADR 0050). */
  billed: boolean;
}

/** A task that ended in the last 24 hours, in the side panel's Recent tab. */
export interface PanelRecent extends PanelTask {
  outcome: 'done' | 'failed' | 'stopped';
  endedAt: string;
  costUsd: number;
  billed: boolean;
}

/** What `GET /v1/board/panel` answers. */
export interface BoardPanel {
  running: PanelRunning[];
  recent: PanelRecent[];
}

/** What the console's `/api/panel` answers: each part null when its read failed or an older bridge has none. */
export interface PanelRead {
  tasks: BoardPanel | null;
  attention: AttentionItem[] | null;
}

export interface Board {
  repo: string;
  repos: string[];
  /** Each repository with its colour. Absent from a bridge older than colours. */
  repositories?: {
    name: string;
    fullName: string | null;
    color: string | null;
    /**
     * What one task may spend there, the cap gates stop it at: a Working card
     * says its spend against it. Absent from an older bridge, read as no cap.
     */
    taskCapUsd?: number;
  }[];
  columns: BoardColumn[];
  mergeLine: MergeLineEntry[];
  waitingOnYou: number;
  working: number;
  idle: number;
  /** Tasks running across the install, whatever the board shows. Absent from an older bridge. */
  running?: number;
  /** The first of them, each named, for the list the count opens: install-wide too. Absent from an older bridge. */
  runningTasks?: RunningTask[];
  /**
   * Said of a board with no card on it: whether anything went to Done before
   * the week Done shows, which the bridge does not read. Such a board is a
   * quiet one, not the first run's. Absent while there are cards, and from an older bridge.
   */
  doneBefore?: boolean;
}

export interface BotSession {
  id: string;
  name: string;
  cmd: string;
  state: 'working' | 'idle' | 'paused' | 'stopped';
  pid: number | null;
  observedAt: string;
}

/** A bot's task as the crew reads it. */
export interface TaskSummary {
  /** Absent from an older bridge. */
  id?: string;
  /** Whether a person stopped it from the console, which is no failure to act on. */
  stoppedByAPerson?: boolean;
  /** Whether the bridge stopped it because its work was over: its pull request merged or closed, its issue closed. No person's, and no failure either. Absent from an older bridge. */
  stoppedByTheBridge?: boolean;
  /** A build that ended `done` without opening its pull request, which Try again goes on with. Absent from an older bridge. */
  endedWithoutPullRequest?: boolean;
  /** The work it was for has landed: its issue is merged or done, or it was stopped as `already landed`. Absent from an older bridge. */
  landed?: boolean;
  kind: string;
  state: string;
  subjectRef: string;
  /** The repository the work is in. Absent from an older bridge. */
  repo?: string | null;
  /** The issue it is about, as the board numbers it. Null for a request, or a deploy of a commit. */
  issue: { repo: string; number: number; title: string } | null;
  startedAt: string | null;
  endedAt: string | null;
  /** A review's round, or the round a fix answers. */
  round: number | null;
  /** How many rounds a review runs before it stops and asks. Absent from an older bridge. */
  maxRounds?: number | null;
  /** Paused behind a question nobody has answered yet. */
  waitingOnYou: boolean;
  /** What it waits for is an OK, from a stage in `assist`. Absent from an older bridge. */
  approval?: boolean;
  /** What this task alone has cost so far. Absent from an older bridge. */
  costUsd?: number;
}

export interface CrewMember {
  /** The handle of its account once one is connected; the seat it fills until then. */
  name: string;
  /** The seat, `second-reviewer`. Absent from a bridge older than seats. */
  slot?: string | null;
  displayName: string;
  role: string;
  engine: string;
  model: string;
  status: string;
  container: string;
  githubLogin: string | null;
  authorization: string;
  tokenExpiresAt: string | null;
  now: string;
  paused: boolean;
  sessions: BotSession[];
  /** The model account it thinks with, when one is assigned. */
  modelAccountId?: string | null;
  /** What it is doing now, from its tasks. Absent from an older bridge. */
  task?: TaskSummary | null;
  /** The last thing it finished, or failed at. */
  lastTask?: TaskSummary | null;
  /** What the health checks say is wrong with it: its sign-in, its signing key, its account. Absent from an older bridge. */
  checks?: { id: string; title: string; severity: string }[];
  /** The color a person chose for its avatar, a name from `CREW_COLORS`, or null for its role's tint. Absent from an older bridge. */
  color?: string | null;
  /** The avatar a person chose, a name from `AVATARS`, or null for its engine's mark. Absent from an older bridge. */
  avatar?: string | null;
  /** How many tasks it runs at once, each in a computer of its own. Absent from an older bridge, which ran one. */
  maxTasks?: number;
  /** Whether a person stopped it taking new work, who, when and why; null when it takes work. Absent from an older bridge. */
  seatPaused?: SeatPause | null;
  /** What it has on: running, waiting on a person, queued, and the next thing it will take. Absent from an older bridge. */
  queue?: SeatQueue;
  /** What it finished lately, newest first. Absent from an older bridge. */
  recent?: SeatResult[];
  /** Whether it can work: its sign-in, its account, its access, with what fixes each. Absent from an older bridge. */
  health?: SeatHealth;
  /** Its seat in config/review.yaml, null for a bot that does not review. Absent from an older bridge. */
  reviewSeat?: ReviewSeat | null;
}

/**
 * A bot's review seat, as Settings → Crew shows it. Only an advisory seat is
 * `switchable` (not the lead, the security seat or a blocking seat); while it
 * is `off`, it is not asked to review and nothing asks for its account.
 */
export interface ReviewSeat {
  /** As config/review.yaml names it, `second-reviewer`: what the switch is kept by. */
  seat: string;
  switchable: boolean;
  off: boolean;
  /** Who switched it off and when; null while it is on. */
  by: string | null;
  at: string | null;
}

export interface SeatPause {
  by: string;
  at: string;
  why: string | null;
}

export interface SeatQueue {
  running: number;
  waiting: number;
  queued: number;
  next: { ref: string; title: string | null } | null;
  /**
   * The running tasks a person's answer resumed, named only while the seat
   * runs more than its tasks at once: a task waiting on an answer does not
   * hold its seat, and its resume does not wait for one. Absent from an older bridge.
   */
  resumed?: { ref: string; title: string | null }[];
}

export type SeatOutcome = 'done' | 'sent_back' | 'failed' | 'stopped';

export interface SeatResult {
  ref: string;
  title: string | null;
  kind: string;
  outcome: SeatOutcome;
  at: string;
  /** The work item it was part of, as the board opens it; null for a task about nothing. */
  item: string | null;
  /** What it cost, when the bridge says. */
  costUsd?: number | null;
}

export interface SeatHealth {
  state: 'ok' | 'warning' | 'failing';
  reasons: { title: string; action: { label: string; href?: string; url?: string } | null }[];
}

/** Whether OpenADLC can sign in as a GitHub account. */
export type GitHubSignIn = 'signed-in' | 'needs-reconnecting' | 'not-signed-in';

/**
 * The GitHub accounts OpenADLC holds, the seats on each, and which account each
 * seat may use — with the bridge's reason where it may not, so the page never
 * works the rules out for itself. See `apps/bridge/src/github-identities.ts`.
 */
export interface GitHubAccountsView {
  accounts: {
    login: string;
    url: string;
    group: 'crew' | 'reviewers' | 'mixed' | null;
    signIn: GitHubSignIn;
    /** `approves`: whether a merge needs the seat's approval (the lead, or a blocking seat); absent from an older bridge. */
    seats: { name: string; slot: string; role: string; roleLabel: string; approves?: boolean }[];
    /** When it was first connected; absent from an older bridge. */
    connectedAt?: string | null;
  }[];
  bots: {
    name: string;
    slot: string;
    role: string;
    roleLabel: string;
    group: 'crew' | 'reviewers';
    login: string | null;
    choices: { login: string; refusal: string | null }[];
  }[];
}

/** What a person can do about something waiting on them. See `apps/bridge/src/attention.ts`. */
export type AttentionAction =
  | { kind: 'answer'; label: string; bot: string }
  /** Answers a gate with `answer` from a button: Refuse on a plan change already approved. `approve` is an older bridge's. */
  | { kind: 'answer_gate' | 'approve'; label: string; gateId: string; answer: string }
  | { kind: 'open_thread'; label: string; bot: string }
  | { kind: 'retry_triage'; label: string; requestId: string }
  /** Ends a request for good: its triage stops and nothing starts it again. */
  | { kind: 'abandon_request'; label: string; requestId: string }
  | { kind: 'retry_task'; label: string; taskId: string }
  /**
   * Stops a failed or stopped task for good: its lease and its card go with it.
   * A card folding several tasks carries each in `taskIds`, all stopped.
   */
  | { kind: 'stop_task'; label: string; taskId: string; taskIds?: string[] }
  /** Takes a failed task's card off until a task on it ends again; `occurrence` is when each ended. */
  | { kind: 'dismiss_task'; label: string; tasks: { taskId: string; occurrence: string }[] }
  | { kind: 'open_url'; label: string; url: string }
  | { kind: 'open_page'; label: string; href: string }
  | { kind: 'run_command'; label: string; command: string }
  | { kind: 'dismiss'; label: string; checkId: string }
  /** Dismisses a notice with nothing to fix until a newer occurrence arrives. */
  | { kind: 'acknowledge'; label: string; checkId: string; occurrence: string }
  /**
   * Dismisses a design memory supersede's card for everyone, until a newer
   * supersede on the issue: `notice` is `design-memory:<repo>#<issue>`, and
   * `occurrence` the event's time.
   */
  | { kind: 'dismiss_notice'; label: string; notice: string; repo: string; issue: number; occurrence: string }
  /**
   * The signing-key card's buttons about a key OpenADLC did not register:
   * delete it from the bot's GitHub account with the bot's own sign-in, say it
   * is somebody's on purpose so the check stops counting it, or take that back.
   */
  | { kind: 'signing_key_revoke' | 'signing_key_dismiss' | 'signing_key_undo'; label: string; login: string; keyId: number; title: string | null }
  /** Opens the steps for the item's `incident`: what to do about a post OpenADLC did not sign. */
  | { kind: 'incident'; label: string }
  | { kind: 'recheck'; label: string; checkId: string }
  /** A person's decision about issues OpenADLC will not take on its own: to intake, ignored, or closed. */
  | { kind: 'unowned_intake' | 'unowned_ignore' | 'unowned_close'; label: string; repo: string; numbers: number[] }
  /** A promote held for a person: released to production, or its repository switched to automatic delivery. */
  | { kind: 'promote_release' | 'promote_automatic'; label: string; repo: string; sha: string }
  /**
   * A plan change settled in one step: approve it and the rest of its issue's
   * requests (`approve_all`), have the designer judge it (`ask_designer`), or
   * turn approve all off for the issue `subject` names. Absent from an older bridge.
   */
  | { kind: 'approve_all' | 'ask_designer'; label: string; gateId: string }
  | { kind: 'approve_all_off'; label: string; subject: string }
  /** Starts now what would start the work `subject` names when it comes round: the stage sweep, or a dispatch. */
  | { kind: 'start_work'; label: string; subject: string }
  /** Lets go of the hold on the work `subject` names, as its card's Resume does. Absent from an older bridge. */
  | { kind: 'resume_item'; label: string; subject: string }
  /**
   * A held Human-review approval's buttons: Approve, Reject, Discuss.
   * `subject` is the pull request, `login` the person it waits on, `head` the
   * commit decided. The card draws them from `decision`. Absent from an older bridge.
   */
  | { kind: 'human_review_approve' | 'human_review_reject' | 'human_review_discuss'; label: string; subject: string; login: string; head: string }
  /** A held merge's buttons: Merge, Leave it, Discuss. The card draws them from `heldMerge`. Absent from an older bridge. */
  | { kind: 'held_merge_merge' | 'held_merge_leave' | 'held_merge_discuss'; label: string; subject: string; head: string }
  /** A held promote kept held until another commit waits, or discussed on its pull request `subject`. Absent from an older bridge. */
  | { kind: 'promote_keep_holding'; label: string; repo: string; sha: string }
  | { kind: 'promote_discuss'; label: string; repo: string; sha: string; subject: string };

/**
 * A pull request the merge line holds for a person, as its card describes it.
 * See `apps/bridge/src/attention.ts` (`HeldMergeDecision`).
 */
export interface HeldMergeDecision {
  repo: string;
  pr: number;
  head: string | null;
  why: string;
  /** Whether Merge is offered, or why not. */
  merge: { merge: true } | { merge: false; why: string };
  next: { merge: string; leave: string; discuss: string };
  prUrl: string | null;
  /** The repository's host check on `head`. Absent where the repository has none, or from an older bridge. */
  hostCheck?: HostCheckView;
  /** Whether the viewer may press Merge. Absent from a bridge that does not say: then they may not. */
  yours?: boolean;
  whyNot?: string;
  settingsUrl?: string;
}

/**
 * A repository's host check on the head a card is about, as the bridge says
 * it (#327, `host-check-service.ts`). `passed` with `carriedFrom` is a pass on
 * an earlier head with the same changes.
 */
export interface HostCheckView {
  state: 'passed' | 'failed' | 'running' | 'cancelled' | 'refused' | 'not_run';
  head: string;
  carriedFrom?: string;
  /** Running: the elapsed time counts from it, on the client. */
  startedAt?: string;
  durationMs?: number;
  /** Failed only: its last 40 lines. */
  logTail?: string;
  /** Not run, refused or cancelled: what to do, in words. */
  reason?: string;
  /** The run's log page, `/host-checks/<id>`; null when nothing ran. */
  url: string | null;
}

/** A host check run with its log, as `GET /v1/host-checks/:id` answers it. */
export interface HostCheckRun {
  id: string;
  runId: string;
  repoName: string;
  repoFullName: string;
  prNumber: number;
  headSha: string;
  state: 'running' | 'passed' | 'failed' | 'cancelled' | 'refused' | 'lost' | 'carried';
  carriedFrom: string | null;
  command: string;
  timeoutMinutes: number;
  exitCode: number | null;
  durationMs: number | null;
  logTail: string | null;
  reason: string | null;
  startedAt: string;
  finishedAt: string | null;
}

/** A repository's host check setting, an admin's: the command, its limit, and whether the merge waits on its pass. */
export interface HostCheckSetting {
  command: string;
  timeoutMinutes: number;
  required: boolean;
}

/**
 * Sets a repository's host check, or takes it away with null
 * (`PATCH /v1/repos/:name`, an admin's). The bridge checks the command and the
 * limit and audits the change; its refusal comes back as `error`.
 */
export async function saveHostCheck(repo: string, hostCheck: HostCheckSetting | null): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetch(`${BRIDGE_URL}/v1/repos/${encodeURIComponent(repo)}`, {
      method: 'PATCH',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', ...(await identityHeaders()) },
      body: JSON.stringify({ hostCheck }),
    });
    if (response.ok) return { ok: true };
    const text = await response.text();
    const said = (() => {
      try {
        return (JSON.parse(text) as { error?: string }).error ?? text;
      } catch {
        return text;
      }
    })();
    return { ok: false, error: said.slice(0, 300) || `the bridge answered ${response.status}` };
  } catch {
    return { ok: false, error: 'the bridge is not answering, so the host check was not saved; try again' };
  }
}

/**
 * A repository's release recipe (#343, docs/adr/0070), an admin's: what the
 * release account runs, the artifact it takes out, where the version is read,
 * where the release is published, how long it may run, and the signed
 * manifest's asset name (#344).
 */
export interface ReleaseSetting {
  command: string;
  artifact: string;
  versionFile: string;
  versionKey: string | null;
  releaseRepo: string | null;
  timeoutMinutes: number;
  manifestAsset: string | null;
}

/**
 * Sets a repository's release recipe, or takes it away with null
 * (`PATCH /v1/repos/:name`, an admin's). The bridge checks every field and
 * audits the change; its refusal comes back as `error`.
 */
export async function saveRelease(repo: string, release: ReleaseSetting | null): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetch(`${BRIDGE_URL}/v1/repos/${encodeURIComponent(repo)}`, {
      method: 'PATCH',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', ...(await identityHeaders()) },
      body: JSON.stringify({ release }),
    });
    if (response.ok) return { ok: true };
    const text = await response.text();
    const said = (() => {
      try {
        return (JSON.parse(text) as { error?: string }).error ?? text;
      } catch {
        return text;
      }
    })();
    return { ok: false, error: said.slice(0, 300) || `the bridge answered ${response.status}` };
  } catch {
    return { ok: false, error: 'the bridge is not answering, so the release recipe was not saved; try again' };
  }
}

/** A release run's state (`release_runs`, #343 and #344). */
export type ReleaseRunState = 'running' | 'built' | 'failed' | 'cancelled' | 'refused' | 'lost' | 'publishing' | 'published' | 'publish_failed';

/** A release run as the bridge shows it (`runView` in `release-routes.ts`). The reason and log tail were redacted by hostd. */
/**
 * A repository's project map as the bridge reads it from hostd's work root
 * (docs/adr/0088): the commit it was built from, when, how its last rebuild
 * went, and the map itself, null where there is none yet.
 */
export interface ProjectMapRead {
  repo: string;
  commit: string | null;
  builtAt: string | null;
  state: 'written' | 'unchanged' | 'failed' | 'never';
  /** Why the last rebuild failed, redacted by hostd. */
  error: string | null;
  triedAt: string | null;
  content: string | null;
}

export interface ReleaseRunView {
  id: string;
  runId: string;
  repo: string;
  sha: string;
  state: ReleaseRunState;
  clean: boolean;
  version: string | null;
  previousVersion: string | null;
  reason: string | null;
  logTail: string | null;
  tag: string | null;
  releaseUrl: string | null;
  requestedBy: string;
  startedAt: string;
  finishedAt: string | null;
  publishedAt: string | null;
}

/** GitHub's compare of the last release's tag with the pinned head. */
export type ReleaseCompare =
  | { first: true }
  | {
      first: false;
      status: string;
      aheadBy: number;
      totalCommits: number;
      commits: { sha7: string; title: string; author: string | null }[];
      files: number;
      htmlUrl: string | null;
    };

/**
 * The compare view the bridge pinned (#345, ADR 0072): the default branch's
 * head read once, which a cut of this view builds and nothing else.
 */
export interface ReleaseView {
  viewId: string;
  repo: string;
  fullName: string;
  releaseRepo: string;
  sha: string;
  defaultBranch: string;
  last: { version: string; tag: string; url: string | null } | null;
  version: { text: string; after: string | null } | null;
  compare: ReleaseCompare | null;
  mayCut: boolean;
  /** Why not, when `mayCut` is false, and where to act on it. */
  why?: string;
  url?: string;
  inFlight: ReleaseRunView | null;
  /**
   * Prepare next version (#363, docs/adr/0078): offered when the head's
   * version is not above the last release, to a viewer who may cut, with
   * nothing in flight or preparing. Absent from an older bridge.
   */
  prepare?: ReleasePrepareOffer | null;
  /** The open preparation, shown instead of the offer. Absent from an older bridge. */
  preparing?: ReleasePreparation | null;
  expiresInSeconds: number;
}

/** What Prepare next version offers: the suggested version, and what it follows. */
export interface ReleasePrepareOffer {
  suggested: string;
  last: { version: string; tag: string };
  versionFile: string;
  versionKey: string | null;
}

/** An open Prepare next version: its request, and the issue and pull request the crew made of it. */
export interface ReleasePreparation {
  requestId: string;
  subject: string;
  state: 'queued' | 'draft' | 'questions' | 'filed' | 'abandoned';
  version: string | null;
  issue: { number: number; url: string } | null;
  pullRequest: { number: number; url: string; state: 'open' | 'merged' | 'unknown' } | null;
  /** Whether GitHub could not say a state, so it is counted as open. */
  unknown: boolean;
}

/** One item of a repository's release readiness (#371, docs/adr/0084), as the bridge reads it. */
export interface ReleaseReadinessItem {
  id: 'account' | 'signing_key' | 'recipe' | 'release_tag' | 'version' | 'last_build';
  title: string;
  /** `unknown` is "could not check": `says` holds why. */
  status: 'pass' | 'fail' | 'unknown';
  says: string;
  /** On fail: the command or setting that fixes it. */
  fix?: string;
  action?: { label: string; href: string } | { label: string; url: string } | { label: string; command: string };
  /** Shown apart and never counted toward ready: the last build. */
  informational?: true;
}

/** What a cut of a repository needs, checked: always six items, in the bridge's order. It never stops a cut. */
export interface ReleaseReadiness {
  repo: string;
  fullName: string;
  checkedAt: string;
  items: ReleaseReadinessItem[];
}

/** Builds and pins a compare view: a POST, since each one is a new pin. */
async function pinReleaseView(repo: string): Promise<ReleaseView> {
  const path = `/v1/repos/${encodeURIComponent(repo)}/release/views`;
  const response = await fetch(`${BRIDGE_URL}${path}`, { method: 'POST', cache: 'no-store', headers: await identityHeaders() });
  if (!response.ok) throw await bridgeAnswered(path, response);
  return (await response.json()) as ReleaseView;
}

/** A promote held for a person, as its card describes it (`HeldPromoteDecision`). */
export interface HeldPromoteDecision {
  repo: string;
  sha: string;
  pr: number | null;
  what: string;
  why: string;
  next: { release: string; keepHolding: string; discuss: string | null; automatic: string };
}

/** A crew review a held approval's card shows. */
export interface HumanReviewSummary {
  login: string;
  /** The seat it names, on an account seats share. */
  seat: string | null;
  state: string;
  summary: string;
  url: string;
}

/**
 * What a person waited on under Human review decides, said plainly enough to
 * decide from the card. See `apps/bridge/src/attention.ts` (`HumanReviewDecision`).
 */
export interface HumanReviewDecision {
  repo: string;
  pr: number;
  head: string;
  login: string;
  /** What the change does: the issue's Outcome, its first paragraph, or its title. */
  change: string | null;
  /** Why they are asked: the paths and the Human review rule that names them. */
  why: string;
  /** The same reason with the person as they / them / their, for a card that waits on someone else. Absent from an older bridge: then `why`. */
  whyWaits?: string;
  /** The crew's reviews on the head; null when none were recorded, and the card links to GitHub. */
  reviews: HumanReviewSummary[] | null;
  prUrl: string;
  diffUrl: string;
  next: { approve: string; reject: string; discuss: string };
  /**
   * How it is given on a pull request a person opened (#322): `author`, its
   * author signs it off here, since GitHub takes no approval from them, and
   * Approve reads Sign off; `github`, someone else opened it and they approve
   * it on GitHub, so the card offers no Approve. Null on a crew pull request,
   * and absent from an older bridge: decided as before.
   */
  signOff?: 'author' | 'github' | null;
  /**
   * The repository's host check on the head being approved (#327), so the
   * person approves knowing whether it builds on this machine. Absent where
   * the repository has none, or from an older bridge.
   */
  hostCheck?: HostCheckView;
  /** Whether it is the viewer's to decide. Absent from a bridge that does not say: then it is not. */
  yours?: boolean;
  /** Why it is not the viewer's, and where to link an account when that is why. */
  notYours?: string;
  settingsUrl?: string;
  /**
   * Set when the viewer is known not to be the named person: it is under
   * Waiting on others, and counted nowhere (ADR 0058). Unset for an unlinked
   * viewer or a lookup that failed, which stay counted.
   */
  waitsOnOther?: true;
  /**
   * Set for an admin when the named person is not in People: adding them is
   * theirs to do, so it is counted, and the card leads with Add to People
   * (ADR 0059). Never set beside `waitsOnOther`. Absent from an older bridge.
   */
  addToPeople?: true;
}

export type AttentionKind =
  | 'question'
  | 'approval'
  | 'review_stalled'
  /** Work sent back that waits for a person: past a send-back limit, or sent to a stage nobody staffs. */
  | 'send_back_held'
  | 'task_failed'
  | 'triage_failed'
  | 'engine_update_failed'
  /** A health check failing: something only a person can do. */
  | 'check_failed'
  /** Something that was failing passes again, or OpenADLC fixed it itself; said once. */
  | 'check_fixed'
  /** Approved and green at the front of the merge line, and only a person can land it. */
  | 'merge_waiting'
  /** Open unlabeled issues OpenADLC will not take on its own, one per repository. */
  | 'unowned_issues'
  /** A production promote OpenADLC holds for a person, where GitHub's plan cannot hold a reviewer. */
  | 'promote_held'
  /** A design took an accepted design memory entry out of effect: a notice, revertible in Settings. */
  | 'design_memory_superseded'
  /** A blocked issue waits on one closed without merging: drop the dependency, or reopen it. */
  | 'dependency_abandoned'
  /** Answered work waiting for GitHub to answer the refresh of its bot's sign-in before it goes on. */
  | 'resume_waiting'
  /** A plan change a person approved, waiting for other work to let go of its paths: nothing to answer on its face. */
  | 'plan_change_waiting'
  /** Work that waited past the limit with its seat free and nothing started; it goes once the work starts. */
  | 'work_stuck'
  /** A stacked change OpenADLC holds that only a person can let go: what it was built on will not land, or its builder could not bring it up to date. */
  | 'stack_held';

/** One thing waiting on a person, as `GET /v1/attention` says it. */
export interface AttentionItem {
  id: string;
  kind: AttentionKind;
  /** Work, what the crew needs to go on, or system, what the install needs. Absent from an older bridge. */
  group?: 'work' | 'system';
  headline: string;
  /** `item` is the work item it is part of (a request's too, whose `ref` is null). Absent from an older bridge. */
  subject: { repo: string | null; number: number | null; title: string | null; ref: string | null; url: string | null; item?: string | null };
  bot: { name: string; slot: string | null; role: string; roleLabel: string; githubLogin: string | null } | null;
  since: string;
  detail: string;
  actions: AttentionAction[];
  /** A question's gate and its choices, the likely answer first; none for an open question. Absent from an older bridge. */
  /** With what is being decided, and what each option leads to in their order, when the bot said them. */
  question?: { gateId: string; options: string[]; decision?: string; consequences?: string[] };
  /** What a question is about: the bot's message just before it. Absent from an older bridge. */
  context?: string;
  /** A failing check's: `blocking` stops work, `warning` lets it go on. */
  severity?: 'blocking' | 'warning';
  /** The reason exactly as it arrived, behind "Details", when `detail` says it in other words. */
  raw?: string;
  /**
   * Every item this one stands for, newest first, when more than one share the
   * same cause — the same check, or the same task kind failing the same way.
   * Absent, or a single entry, when it stands alone. Absent from an older bridge.
   */
  members?: AttentionMember[];
  /** An unsigned crew post, for the steps in its sheet. Absent from an older bridge. */
  incident?: UnsignedIncident;
  /** An approved plan change's, while it waits (`plan_change_waiting`): the issues holding its paths, and the paths. Absent from an older bridge. */
  heldApproval?: { blockedBy: number[]; paths: string[] };
  /** A pull request's that waits on a person's approval (`merge_waiting`): who, whether it is an approval again, and the Human review paths that name them. Absent from an older bridge. */
  awaiting?: { login: string; again: boolean; paths: string[] };
  /** A held Human-review approval's decision, for its card's Approve, Reject and Discuss. Absent from an older bridge. */
  decision?: HumanReviewDecision;
  /** A held merge's decision: Merge, Leave it or Discuss. Absent from an older bridge. */
  heldMerge?: HeldMergeDecision;
  /** A held promote's decision: Release, Keep holding or Discuss. Absent from an older bridge. */
  heldPromote?: HeldPromoteDecision;
  /**
   * The pull request it is about, when its repository declares commands in
   * `.github/openadlc.yml`: the card shows that pull request's command buttons
   * before its own. Absent for a repository that declares none, and from an older bridge.
   */
  pull?: { repo: string; number: number };
  /** The cards whose wait ends here, in board order. Absent when none does, and from an older bridge. */
  unblocks?: { count: number; items: { ref: string; repo: string; number: number; title: string }[] };
  /** Whom it is for, on a cloud install (ADR 0035). Absent on a local install, and from an older bridge. */
  audience?: AttentionAudience;
}

/** Whom a Needs-you item is for: a role's people, the approvers, the admins, one person, or everyone with why. */
export interface AttentionAudience {
  for: 'role' | 'approvers' | 'admins' | 'person' | 'everyone';
  name: string;
  people: string[];
  why?: string;
  /** Worked out while People could not be read: from the last read, or the admins' alone with none. */
  unread?: true;
  /** On a held approval that came to the admins and approvers, or everyone: the login it waits on, which no one in People has. Absent from an older bridge. */
  notInPeople?: string;
  /** Beside `notInPeople`: the admins among `people`, who are pushed about it once (ADR 0059). Absent from an older bridge. */
  admins?: string[];
}

/**
 * Whether GitHub has a review request out to the person a held approval waits
 * on, as read from the pull request, and the last Remind of them
 * (`GET /v1/items/:subject/pull/human-review/request`, ADR 0057).
 */
export interface ReviewRequestView {
  login: string;
  request: { state: 'requested'; since: string | null } | { state: 'none' } | { state: 'unknown'; why: string };
  reminded: { at: string; by: string } | null;
  /** When Remind may be pressed again; null when it may now. */
  remindAfter: string | null;
}

/** A pull request's declared command, as the bridge's `pull-commands.ts` says it for the person asking. */
export interface PullCommandView {
  name: string;
  label: string;
  comment: string;
  by: 'anyone' | 'reviewer';
  reviewers: string[];
  unblocks: string | null;
  /** Whether this person may press it: a reviewer's own sign-off is offered only to them. */
  offered: boolean;
  /** Why not, with where else it can be sent. */
  why?: string;
  /** `sent` until the workflow answers; `quiet` after half an hour with no answer, when it may be pressed again. */
  state: 'ready' | 'sent' | 'answered' | 'quiet';
  answer?: string;
  commentUrl?: string;
  sentAt?: string;
}

/** What a repository's workflow posted on a pull request: its newest comment that is the output. */
export interface PullOutputView {
  name: string;
  kind: 'link' | 'images';
  found: {
    commentId: number;
    commentUrl: string;
    at: string;
    url?: string;
    sha?: string;
    /** Whether it is for the pull request's head; older, it is marked so. */
    current: boolean;
    images?: { index: number; alt: string | null }[];
  } | null;
}

/** A work item's pull request, as its pull panel shows it: `GET /v1/items/:subject/pull`. */
export interface PullView {
  repo: string;
  number: number;
  url: string;
  open: boolean;
  head: string;
  checks: Record<string, string | null>;
  /** In the order they are shown: a command whose check is red first. */
  commands: PullCommandView[];
  outputs: PullOutputView[];
  /** Why entries of the repository's `pullRequests:` section were dropped. */
  errors: string[];
}

/** What pressing a command answered: posted, or a sign-in to approve first. */
export type PullCommandSent =
  | { state: 'sent'; commentUrl: string }
  | { flow: { flowId: string; userCode: string; verificationUri: string; expiresInSeconds: number } };

/** What an unsigned crew post was, where, and whether it counted; `health/checks/attribution.ts` in the bridge. */
export interface UnsignedIncident {
  repo: string;
  login: string;
  seat: string | null;
  did: string;
  postUrl: string | null;
  target: { kind: 'pr' | 'issue'; number: number; url: string } | null;
  counted: boolean;
  mode: 'audit' | 'enforce';
  /** Set when OpenADLC refused to sign it (`unsigned-refused`): its stamp route's reason, not the account's doing. Absent from an older bridge. */
  refusal?: { reason: string; seat: string | null; taskId: string; status: number };
}

/** One of several items folded into a card by the bridge's `foldCauses`, keeping what is its own rather than the cause's. */
export interface AttentionMember {
  id: string;
  headline: string;
  detail: string;
  /** `item` is the work item it is part of (a request's too, whose `ref` is null). Absent from an older bridge. */
  subject: { repo: string | null; number: number | null; title: string | null; ref: string | null; url: string | null; item?: string | null };
  bot: { name: string; slot: string | null; role: string; roleLabel: string; githubLogin: string | null } | null;
  since: string;
  actions: AttentionAction[];
  severity?: 'blocking' | 'warning';
  raw?: string;
}

/**
 * How many items wait on a person: a notice that something was fixed does
 * not, nor a held approval that is someone else's (ADR 0058). The same rule as
 * `attention-card`'s `waiting`, so the header's badge and Work's tab agree.
 */
export function waitingCount(items: readonly Pick<AttentionItem, 'kind' | 'decision'>[]): number {
  return items.filter((item) => item.kind !== 'check_fixed' && item.decision?.waitsOnOther !== true).length;
}

/** A model account as the crew page names it. */
export interface ModelAccountRef {
  id: string;
  provider: string;
  kind: string;
  label: string;
}

export interface RepoRef {
  name: string;
  fullName: string | null;
}

export interface ThreadMessage {
  id: string;
  kind: 'sys' | 'bot' | 'you' | 'gate' | 'procs' | 'draft';
  author: string;
  text: string;
  note: string | null;
  payload: Record<string, unknown> | null;
  githubUrl: string | null;
  at: string;
  /** The subject it is about. Absent from an older bridge. */
  subjectRef?: string;
}

/** One subject a bot's thread is about, as `GET /v1/threads/:bot` names it. See `apps/bridge/src/thread-view.ts`. */
export interface ThreadTopic {
  ref: string;
  /** On GitHub (`issue`, `pull_request`), a console request, or anything else. */
  kind: 'issue' | 'pull_request' | 'request' | 'other';
  /** The repository it is in. Absent from an older bridge. */
  repo?: string | null;
  /** The issue's title: its own, or the one the pull request closes. */
  title: string | null;
  issue: { number: number; url: string | null } | null;
  pullRequest: { number: number; url: string | null } | null;
  /**
   * What a console request asked for, and the issues it became once filed:
   * one in each repository it concerns. `issues` is absent from an older bridge.
   */
  request: { text: string; issueNumber: number | null; state: string; issues?: FiledIssue[] } | null;
  /** The work item it is part of: a request, its issue and its pull request are one. Absent from an older bridge. */
  item?: string | null;
}

/** An issue a console request was filed as. */
export interface FiledIssue {
  /** The repository, by name. */
  repo: string;
  number: number;
  url: string | null;
}

export interface Gate {
  id: string;
  question: string;
  options: string[];
  addressedTo: string | null;
  githubCommentUrl: string | null;
  /** What is being decided, and what each option leads to in their order. Absent from an older bridge. */
  decision?: string | null;
  consequences?: string[];
}

export interface ThreadView {
  bot: {
    name: string;
    slot?: string | null;
    displayName: string;
    role: string;
    engine: string;
    container: string;
    status: string;
    /** The color a person chose for its avatar, or null for its role's tint. Absent from an older bridge. */
    color?: string | null;
    /** The avatar a person chose, or null for its engine's mark. Absent from an older bridge. */
    avatar?: string | null;
  };
  subjects: string[];
  /** Each subject named, newest first. Absent from an older bridge. */
  topics?: ThreadTopic[];
  messages: ThreadMessage[];
  openGate: Gate | null;
  /** Every question the bot has open, on any subject, with that subject. Absent from an older bridge. */
  openGates?: (Gate & { subjectRef: string | null })[];
}

/** A seat on a work item: which bot, which seat, which account, and whether other seats post as it too. */
export interface ItemSeat {
  bot: string;
  slot: string;
  githubLogin: string | null;
  sharedAccount: boolean;
}

/** A role present on a work item, with the seats that spoke or worked in it. */
export interface ItemRole {
  role: string;
  label: string;
  seats: ItemSeat[];
}

/**
 * What a message to a role starts on an item, or why it starts nothing, as
 * the bridge decides it (`whatStarts` in apps/bridge/src/message-starts.ts).
 */
/**
 * What a message to a role starts: its work, nothing, or (`delivers`) a
 * reading by that role's task already running, at its next turn.
 */
export type ItemStart = { kind: 'starts'; what: string } | { kind: 'delivers'; what: string; taskId: string } | { kind: 'nothing'; why: string };

/**
 * Where a message written on an item would go, as the bridge routes it
 * (`messageRoutes` in apps/bridge/src/items.ts): the seat, the account it
 * posts as, and the place — or why it would be refused — and what sending
 * it starts.
 */
export type ItemRoute =
  | {
      kind: 'post';
      bot: string;
      role: string;
      handle: string | null;
      subject: string;
      on: 'issue' | 'pull_request' | 'request' | 'openadlc';
      number: number | null;
      /** What sending it starts, or why it starts nothing. Absent from an older bridge. */
      start?: ItemStart;
    }
  | { kind: 'refused'; error: string };

export type ItemMessage = ThreadMessage & { subjectRef: string; role: string | null; seat: string | null; bot: string | null };
export type ItemGate = Gate & { subjectRef: string | null; role: string | null; seat: string | null; bot: string | null; createdAt?: string };

export interface ItemTask {
  id: string;
  bot: string;
  seat: string | null;
  role: string | null;
  kind: string;
  state: string;
  round: number;
  subjectRef: string;
  startedAt: string | null;
  endedAt: string | null;
  exitReason: string | null;
  tmuxSession: string | null;
  branch: string | null;
  costUsd: number;
}

/** A file a person gave with a request or a message, as the bridge describes it. */
export interface ItemAttachment {
  id: string;
  name: string;
  mediaType: string;
  sizeBytes: number;
  subjectRef: string | null;
  source: 'console' | 'github';
  uploadedBy: string;
  createdAt: string;
}

/** One entry of a repository's design memory; see `apps/bridge/src/design-memory.ts`. */
export interface DesignMemoryEntry {
  id: string;
  repoId: string;
  kind: 'decision' | 'constraint' | 'convention' | 'glossary';
  title: string;
  body: string;
  state: 'proposed' | 'accepted' | 'superseded' | 'retired';
  supersedes: string | null;
  sourceSubject: string | null;
  /** The design comment it was proposed in. */
  sourceUrl: string | null;
  /** The design task whose signed comment proposed it; absent from an older bridge. */
  sourceTask?: string | null;
  adrPath: string | null;
  /** The design's seat. */
  proposedBy: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * A work item, as `GET /v1/items/:subject` returns it: the request, the issue
 * it became and that issue's pull request, read as one conversation. See
 * `apps/bridge/src/items.ts`.
 */
export interface ItemView {
  key: string;
  subjects: string[];
  title: string;
  repo: string | null;
  stage: string | null;
  costUsd: number;
  request: { id: string; subject: string; text: string; context: string | null; requestedBy: string | null; state: string; createdAt: string | null } | null;
  /**
   * `onBoard` false: an issue known only by its link, which the board has no
   * row for, so nothing can hold, put next or cancel it. Absent from an older bridge.
   */
  issue: { number: number; title: string; url: string | null; stage: string; onBoard?: boolean } | null;
  pullRequest: { number: number; url: string | null } | null;
  roles: ItemRole[];
  timeline: ItemMessage[];
  openGates: ItemGate[];
  tasks: ItemTask[];
  attachments: ItemAttachment[];
  /** What its design proposed the repository remember. Absent from an older bridge. */
  designMemory?: DesignMemoryEntry[];
  /** A person holding its issue. Absent from an older bridge. */
  held?: { by: string; at: string; why: string | null } | null;
  /** Its issue put first in its repository's queue. Absent from an older bridge. */
  next?: boolean;
  /**
   * Where a message goes from each tab: `''` for the conversation, to the
   * role that acts next on the item, else by role, that role included when
   * no tab names it; while nobody has worked on it, each other role of the
   * crew too, to pick (`writeToRoles`). Absent from an older bridge.
   */
  routes?: Record<string, ItemRoute>;
  /** Whether CI's newest run on its pull request's head failed, for one in Review; null when not known. Absent from an older bridge. */
  ciRed?: boolean | null;
  /** Its work item: the key to share, and the number asked for when that item was merged into this one. Null before the install is numbered. */
  workItem?: { number: number; key: string; mergedFrom: number | null } | null;
  /** Every issue, pull request and request linked to it, in the order they were linked. */
  links?: ItemLink[];
  /** Plan changes the designer or a standing approval approved, which a person can still refuse. Absent from an older bridge. */
  settledPlanChanges?: SettledPlanChange[];
  /** Approve all on its issue, while it is on. Absent from an older bridge. */
  standingApproval?: { issueNumber: number; setBy: string; setAt: string } | null;
  /** Why it isn't moving: its card's wait followed to its root, as the board reads it; null when it does not wait. Absent from an older bridge. */
  waitChain?: WaitChain | null;
}

/** One issue, pull request or request on a work item. */
export interface ItemLink {
  kind: 'issue' | 'pull' | 'request';
  repo: string | null;
  number: number | null;
  /** `repo#12` or `request:<id8>`. */
  ref: string;
  title: string;
  state: 'open' | 'closed' | 'merged';
  stage: string | null;
  url: string | null;
  /** Who linked it by hand; null when OpenADLC did. */
  linkedBy: string | null;
}

/** A plan change no person approved, as the item lists it. */
export interface SettledPlanChange {
  gateId: string;
  paths: string[];
  decidedBy: 'designer' | 'standing_approval';
  /** The designer's seat, or who set the standing approval. */
  by: string;
  at: string;
}

export interface WorktreeEntry {
  name: string;
  kind: 'file' | 'directory' | 'other';
  size: number | null;
}

/**
 * One read of the task's worktree. `task` is null when the bot is between
 * tasks — a worktree exists while its task does — and that is an empty state
 * rather than an error. There is no writing counterpart to this on purpose.
 */
export type WorktreeView =
  | { task: null }
  | ({ task: { id: string; subjectRef: string; branch: string | null } } & (
      | { kind: 'directory'; path: string; entries: WorktreeEntry[]; truncated: boolean }
      | { kind: 'file'; path: string; size: number; bytes: number; truncated: boolean; content: string }
    ));

export interface SpendingFigure {
  amountUsd: number | null;
  /** Billed spend, runs on an API key: what the cap counts. Null on a per-task cap, which is not a month's spend. */
  spentUsd: number | null;
  /**
   * The month's estimated cost of runs on subscriptions: not billed, and not
   * held to this cap. Null on a per-task cap; absent from an older bridge.
   */
  estimateUsd?: number | null;
  /** On a repository row, the global cap a blank field uses. */
  globalUsd?: number | null;
}

export interface SpendingBotFigure extends SpendingFigure {
  botId: string;
  name: string;
}

export interface SpendingProviderFigure extends SpendingFigure {
  provider: 'anthropic' | 'openai' | 'xai';
}

export interface SpendingScope {
  monthTotal: SpendingFigure;
  task: SpendingFigure;
  bots: SpendingBotFigure[];
  providers: SpendingProviderFigure[];
}

/** The kinds of notification a person can switch off, in the order Settings lists them. */
export const NOTIFY_SWITCHES = ['gate_opened', 'merge_waiting', 'review_stalled', 'cap_warning', 'promote_waiting', 'check_failing'] as const;
export type NotifySwitch = (typeof NOTIFY_SWITCHES)[number];

/**
 * Settings → Notifications as the bridge shows it (`GET /v1/settings/notifications`):
 * which kinds are on, for every device. Where they go is each person's
 * devices (`pushDevices`); ntfy, Slack and the webhook are retired (ADR 0049).
 */
export interface NotificationSettingsView {
  switches: Record<NotifySwitch, boolean>;
}

/** What a save sends. */
export interface NotificationSettingsUpdate {
  switches: Partial<Record<NotifySwitch, boolean>>;
}

/**
 * This device and the others (`GET /v1/me/push`, ADR 0048): each browser or
 * installed app a person turned notifications on in, by name and when it was
 * added. Never its subscription, which only the bridge's secret store holds.
 */
export interface PushDeviceView {
  id: string;
  name: string;
  addedAt: string;
  last: { at: string; ok: boolean; status: number | null; error: string | null } | null;
}

export interface PushDevicesView {
  /** The install's VAPID public key, which a browser subscribes with. */
  key: string;
  devices: PushDeviceView[];
  /** None of the devices took the last notification. */
  allFailing: boolean;
  /** Devices removed because their browser stopped taking notifications, since the newest was added. */
  dropped: { name: string; at: string; status: number | null }[];
}

/** What a browser's `PushSubscription.toJSON()` gives, sent to the bridge once and kept there as a secret. */
export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface NotificationTestResult {
  ok: boolean;
  status: number | null;
  error: string | null;
}

/** What `POST /v1/me/push/test` answers: each of the signed-in person's devices, and how its test went. Empty when they have none. */
export interface PushTestAll {
  devices: (NotificationTestResult & { id: string; name: string })[];
}

export interface SpendingLimitsView {
  period: string;
  global: SpendingScope;
  repos: (SpendingScope & { repoId: string; name: string; fullName: string })[];
}

export interface SpendingChange {
  scope: string;
  kind: string;
  amountUsd: number | null;
}

export interface SpendingUpdate {
  limits: SpendingLimitsView;
  lowered: { repo: string; kind: string; from: number; to: number }[];
  leasingStopped: boolean;
  notice: string | null;
}

/** A type of security alert the Security page lists (#377, docs/adr/0086). */
export type AlertType = 'dependabot' | 'code-scanning' | 'secret-scanning';
export type AlertSeverity = 'critical' | 'high' | 'medium' | 'low' | 'none';

/** One open alert, as the bridge's `security-alerts.ts` answers it: never a secret's value. */
export interface SecurityAlert {
  type: AlertType;
  repo: string;
  number: number;
  title: string;
  severity: AlertSeverity;
  url: string;
  createdAt: string;
  where?: string;
  note?: string;
}

/** What reading one type of alert on one repository came to. */
export type AlertTypeState =
  | { state: 'read'; alerts: SecurityAlert[]; truncated: boolean }
  | { state: 'off' }
  | { state: 'unreadable'; permission: string }
  | { state: 'failed'; reason: string }
  | { state: 'admins-only' }
  | { state: 'not-installed' };

/** `GET /v1/security/alerts`: each managed repository's open alerts, by type. */
export interface SecurityAlertsView {
  readAt: string;
  repos: { repo: string; fullName: string; types: Record<AlertType, AlertTypeState> }[];
}

/** The security seat's own grade for a finding (#378, docs/adr/0087). */
export type SeatSeverity = 'blocker' | 'major' | 'minor';

/**
 * One finding of the security seat's latest review of a pull request that
 * merged or was closed, as the bridge's `security-findings.ts` answers it.
 */
export interface SecurityFinding {
  repo: string;
  pr: number;
  prState: 'merged' | 'closed';
  reviewId: number;
  reviewUrl: string;
  reviewedAt: string;
  /** The page's scale: blocker, major and minor file as high, medium and low. */
  severity: 'high' | 'medium' | 'low';
  /** The seat's own word, shown beside it. */
  seatSeverity: SeatSeverity;
  summary: string;
  file: string;
  line: number | null;
}

/** `GET /v1/security/findings`: each managed repository's unfixed findings, `[]` for one with none. */
export interface SecurityFindingsView {
  repos: { repo: string; findings: SecurityFinding[] }[];
}

/** One window's numbers, overall or for a repository; `GET /v1/insights` (the bridge's `insights.ts`). */
export interface InsightSummary {
  merged: number;
  perDay: number;
  cycleMs: number | null;
  stages: { intake: number | null; design: number | null; build: number | null; review: number | null; mergeLine: number | null };
  overlap: {
    waits: number;
    byKind: { exclusive: number; building: number };
    totalWaitMs: number;
    medianWaitMs: number | null;
    hotFiles: { path: string; waits: number; waitedMs: number }[];
  };
  conflicts: { resolvedLeadOnly: number; resolvedFull: number; sentBack: number; resolving: number };
  sendBacks: Record<string, number>;
  parallel: { max: number; average: number };
  /** Input tokens per completed implement task, by UTC week, oldest first (the bridge's `ImplementInputWeek`). */
  implementInput: ImplementInputWeek[];
}

export interface ImplementInputWeek {
  /** Monday 00:00 UTC, ISO. */
  weekStart: string;
  tasks: number;
  byRun: { billed: number; subscription: number; mixed: number };
  /** Null for a week under 5 tasks. */
  p25: number | null;
  median: number | null;
  p75: number | null;
}

export interface InsightsView {
  days: number;
  since: string;
  overall: InsightSummary;
  repos: ({ repo: string } & InsightSummary)[];
  suggestions: { repo: string; path: string; waits: number; text: string }[];
}

export interface CostsView {
  period: string;
  /** `spentUsd` is billed spend; `estimateUsd` runs on subscriptions, not billed. */
  budget: { period: string; capUsd: number; spentUsd: number; estimateUsd?: number; state: string };
  perTaskCapUsd: number;
  byBot: { bot: string; costUsd: number; tasks: number }[];
  byRepo: { repo: string; costUsd: number }[];
  byDay: { day: string; costUsd: number }[];
  ledger: {
    id: number;
    botId: string;
    engine: string;
    model: string;
    modelAlias?: string | null;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    /** False for a run on a subscription: an estimate, not billed. */
    billed?: boolean;
    at: string;
  }[];
  stoppedAtCap: { id: string; subjectRef: string; costUsd: number }[];
  /** GitHub Actions minutes this month; absent from a bridge that does not count them. */
  ci?: CiMinutesView;
}

/** The Costs page's ranges, as `/v1/costs/usage?range=` takes them; 30 days when none is named. */
export const USAGE_RANGES = ['24h', '7d', '30d', '90d', 'all'] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

/** Tokens by how they are billed; `input` is the uncached part. */
export interface UsageTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** 0..1 of its own kind's total: billed of billed, estimated of estimated. */
export interface UsageShare {
  billed: number;
  estimate: number;
}

/**
 * Billed and estimated, never summed (docs/adr/0050); the cache's savings are
 * always an estimate, whichever kind they are on.
 */
export interface UsageFigures {
  billedUsd: number;
  estimateUsd: number;
  invocations: number;
  tokens: UsageTokens;
  cacheSavings: { billedUsd: number; estimateUsd: number };
}

/** The bridge's `CostUsage` (`apps/bridge/src/cost-usage.ts`, docs/adr/0091). */
export interface CostUsageView {
  range: UsageRange;
  since: string | null;
  until: string;
  bucket: 'hour' | 'day';
  totals: UsageFigures;
  byModel: (UsageFigures & { model: string; engines: string[]; share: UsageShare })[];
  byEngine: (UsageFigures & { engine: string; share: UsageShare })[];
  byBot: { bot: string; billedUsd: number; estimateUsd: number; tasks: number }[];
  series: { at: string; billedUsd: number; estimateUsd: number; tokens: UsageTokens }[];
  ledger: (CostsView['ledger'][number] & { cacheRead: number; cacheWrite: number })[];
}

/** The bridge's `CiSummary` (`apps/bridge/src/ci-usage.ts`). */
export interface CiMinutesView {
  since: string;
  minutes: number;
  billedMinutes: number;
  estimatedUsd: number;
  runs: number;
  byRepo: { repo: string; minutes: number; billedMinutes: number; runs: number }[];
  byPullRequest: { repo: string; prNumber: number; minutes: number; runs: number }[];
  cap: number | null;
  capReached: string | null;
}

/** What a person may do in the console; the bridge enforces it (`roles.ts`). */
export type Role = 'admin' | 'user';

/**
 * How the bridge knows who is asking: `local` takes the one identity the
 * console sends (OPENADLC_IDENTITY, or `console`), `iap` the person IAP signed in.
 */
export type IdentityMode = 'local' | 'iap';

/**
 * A person in Settings → People (`GET /v1/people`, the bridge's
 * `people-routes.ts`): their console sign-in, their GitHub account, whether
 * they approve, and the roles they hold.
 */
export interface Person {
  id: string;
  name: string;
  /** The console sign-in; null for someone listed only by GitHub. */
  email: string | null;
  /** Null: they cannot sign in to the console. */
  consoleRole: Role | null;
  /** `confirmed` once the person linked it themselves; an admin's naming never confirms it. */
  github: { login: string; id: number | null; confirmed: boolean } | null;
  approves: boolean;
  /** `environment`: OPENADLC_HUMANS (install.json's humans) names them, and Settings cannot change it. */
  approvesFrom: 'people' | 'environment' | null;
  /** The ids of the roles they hold. */
  roles: string[];
  addedBy: string;
  addedAt: string;
  /**
   * Behind IAP only: whether IAP admits their email, judged from the
   * console's own member list. `absent` means IAP turns them away before the
   * console loads; `unknown`, that a `group:` or `domain:` member may admit
   * them.
   */
  iapAccess?: 'member' | 'absent' | 'unknown';
  /** A login only OPENADLC_HUMANS names, with no person behind it: shown, never changed. */
  virtual?: boolean;
}

export interface PeopleView {
  people: Person[];
  environment: { logins: string[]; inEffect: boolean };
  identityMode: IdentityMode;
}

/**
 * How long the layout waits to learn who is asking. Not `SECTION_READ_MS`,
 * which is for sections that call GitHub: a bridge slower than that on /v1/me
 * (Postgres, or Google's keys behind IAP, which it gives five seconds) was
 * read as no answer, and the layout drew a `user`'s page with admin controls.
 */
const ME_READ_MS = 10_000;

/**
 * Who is asking, as the bridge says: a role, or someone this install does not
 * know, with the admins they can ask. Null when the bridge could not be asked,
 * which each page already says in its own way. Once per request however many
 * parts of the page ask: the layout and Settings both do.
 */
export type Me =
  | { known: true; email: string; role: Role; identityMode: IdentityMode }
  | { known: false; email: string; admins: string[]; noAdmin?: boolean };

export const readMe = cache(async (): Promise<Me | null> => {
  try {
    const response = await fetch(`${BRIDGE_URL}/v1/me`, { cache: 'no-store', headers: await identityHeaders(), signal: AbortSignal.timeout(ME_READ_MS) });
    const body = (await response.json().catch(() => null)) as {
      email?: string;
      role?: Role;
      identityMode?: IdentityMode;
      code?: string;
      admins?: string[];
    } | null;
    // A bridge older than this console does not say its mode: read as local, the default install.
    if (response.ok && body?.role)
      return { known: true, email: body.email ?? '', role: body.role, identityMode: body.identityMode === 'iap' ? 'iap' : 'local' };
    if (response.status === 403 && body?.code === 'not-a-user') return { known: false, email: body.email ?? '', admins: body.admins ?? [] };
    // A cloud install that named no admin: everyone is refused until one is.
    if (response.status === 403 && body?.code === 'no-admin') return { known: false, email: body.email ?? '', admins: [], noAdmin: true };
    return null;
  } catch {
    return null;
  }
});

/** The console's name and logo at the top left of every page; null for either means OpenADLC's own. */
export interface Brand {
  name: string | null;
  /** The console's own address for the image, versioned so a new logo is never an old one from the cache. */
  logoUrl: string | null;
}

export const NO_BRAND: Brand = { name: null, logoUrl: null };

/**
 * The brand, once per page, read fresh on every request: a change shows on
 * the next page load with nothing restarted. A bridge that did not answer
 * leaves the header saying "OpenADLC", as it did before there was one.
 */
export const readBrand = cache(async (): Promise<Brand> => {
  try {
    const response = await fetch(`${BRIDGE_URL}/v1/brand`, { cache: 'no-store', headers: await identityHeaders(), signal: AbortSignal.timeout(ME_READ_MS) });
    if (!response.ok) return NO_BRAND;
    const body = (await response.json()) as { name?: string | null; logo?: { version?: string } | null };
    const version = body.logo?.version;
    return {
      name: typeof body.name === 'string' && body.name.trim() ? body.name : null,
      logoUrl: version ? `/api/brand/logo?v=${encodeURIComponent(version)}` : null,
    };
  } catch {
    return NO_BRAND;
  }
});

/**
 * What the bridge's `/healthz` says of its database, once per page however
 * many reads failed: the board's page reads five things at once.
 */
const databaseDown = cache(() => databaseDownLine(BRIDGE_URL));

async function get<T>(path: string, init: { signal?: AbortSignal } = {}): Promise<T> {
  const response = await fetch(`${BRIDGE_URL}${path}`, {
    cache: 'no-store',
    headers: await identityHeaders(),
    ...(init.signal ? { signal: init.signal } : {}),
  });
  if (!response.ok) {
    const answered = await bridgeAnswered(path, response);
    // A bridge whose database is down fails every read with the driver's
    // words for it; `/healthz` says which database, and how to start it.
    const database = response.status >= 500 ? await databaseDown() : null;
    throw database ? new DatabaseDown(path, response.status, database) : answered;
  }
  return (await response.json()) as T;
}

/**
 * One of a repository's Postgres servers for its tasks; see
 * `packages/shared/src/task-postgres.ts`, which the bridge checks a save with.
 */
export interface TaskPostgresServer {
  port: number;
  superuser: string;
  password: string;
  database: string;
  image: string;
}

/**
 * Where each task's `DATABASE_URL` comes from: none, its database on the
 * shared server, or one of the repository's own servers, by port; see
 * `TaskPostgresDatabaseUrl` in `packages/shared/src/task-postgres.ts`.
 */
export type TaskPostgresDatabaseUrl = 'none' | 'shared' | { port: number };

/** A repository's Postgres servers for its tasks, as the bridge answers them (`GET /v1/repos/:name/task-postgres`, an admin's). */
export interface TaskPostgresView {
  /** Null for none. */
  taskPostgres: { servers: TaskPostgresServer[]; databaseUrl: TaskPostgresDatabaseUrl } | null;
  /** Why what is stored no longer reads; hostd refuses a task on it until it is corrected. */
  unreadable: string | null;
  /** Whether this install's hosts can give a task one: false under the local driver, null when no host is live. */
  supported: { ok: boolean | null; why: string | null };
  /** The images a server may run, in words: `pgvector/pgvector:<tag>`, `postgres:<tag>`. */
  images: string[];
  /** What the task is told: `OPENADLC_TASK_POSTGRES`. */
  env: string;
}

/**
 * One server the repository's Compose file starts, as the form is filled with
 * it (`packages/shared/src/task-postgres-compose.ts`); nothing of it is saved
 * until a person presses Save.
 */
export interface TaskPostgresComposeServer {
  /** The Compose service it is. */
  service: string;
  /** The host side of its port mapping; null when the file publishes none. */
  port: number | null;
  superuser: string;
  password: string;
  database: string;
  /** As the file writes it: a digest only where the file pins one. */
  image: string;
  /** What was taken as a default, or is still to be given, by the field it is about (null for the server). */
  notes: { field: keyof TaskPostgresServer | null; text: string }[];
  /** What Save would say of its image, outside the allowlist; null when allowed. */
  refusal: string | null;
}

/** What the repository's Compose file on its default branch would fill the form with (`GET /v1/repos/:name/task-postgres/compose`, an admin's). */
export type TaskPostgresCompose =
  | { ok: true; file: string; branch: string; servers: TaskPostgresComposeServer[]; notes: string[] }
  | { ok: false; file: string | null; branch: string | null; why: string };

/** How long settings waits for a section it could also leave to read its own. */
export const SECTION_READ_MS = 1_500;

/**
 * Settings → Egress, as the bridge answers it (`GET /v1/egress/hosts`, an
 * admin's): the names a cloud host's tasks may reach beyond its own list, and
 * whether its proxy reads them. See the bridge's `egress-routes.ts`.
 */
export interface EgressHostsView {
  hosts: string[];
  /** Whether tasks leave through an egress proxy here; the section is hidden only when false. Null when hostd could not be asked. */
  proxied: boolean | null;
  /** Whether the proxy reads this list; false on a cloud host whose cloud-init is from before it. */
  settingsList: boolean | null;
  /** Why the list cannot be saved now, when it cannot. */
  reason: string | null;
}

/** One person role as Settings → Roles shows it: Product, Legal and Engineering are `fixed`. */
export interface PersonRole {
  id: string;
  name: string;
  fixed: boolean;
  members: string[];
}

/**
 * Settings → Roles, as the bridge answers it (`GET /v1/people-roles`, an
 * admin's): who among the install's people holds each role, and the people a
 * role may be given. See the bridge's `people-roles-routes.ts`.
 */
export interface PersonRolesView {
  roles: PersonRole[];
  /** Everyone in People, by id, as they are called. */
  people: { id: string; label: string }[];
}

/** A host as Settings → Hosts shows it (`GET /v1/hosts`, `hostsView` in the bridge). */
export interface HostRow {
  id: string;
  name: string;
  driver: 'docker' | 'local';
  capacityTasks: number;
  /** Tasks holding a computer on it. */
  used: number;
  /** Null until hostd reports it. */
  cpus: number | null;
  memoryBytes: number | null;
  lastSeenAt: string | null;
  /** Silent once reconcile would fail its tasks; never seen before its first beat. */
  state: 'live' | 'silent' | 'never_seen';
  /** Tasks failed with "the host stopped reporting" since its last beat; 0 unless silent. */
  failedSilent: number;
}

export interface HostsView {
  /** The bridge's clock, which "seen 8 s ago" is counted on. */
  now: string;
  /** Queued tasks no host has claimed yet. */
  unclaimed: number;
  silentAfterMs: number;
  /** Live first, then silent, then never seen. */
  hosts: HostRow[];
}

/** A repository's Checks page, as the bridge answers it (`GET /v1/repos/:name/checks`, apps/bridge/src/checks-view.ts). Read-only. */
export interface ChecksView {
  repo: string;
  fullName: string;
  defaultBranch: string;
  workflow: { state: 'read' | 'missing' | 'unparseable' | 'unreachable'; detail: string | null; path: string | null };
  makefile: { state: 'read' | 'missing' | 'unreachable'; detail: string | null };
  runs: { state: 'read' | 'unreachable'; detail: string | null };
  flakes: { state: 'read' | 'partial' | 'unreachable'; detail: string | null };
  rows: CheckRow[];
  localCi: { sha: string; ok: boolean; at: string } | null;
  readAt: string;
}

export type CheckResult = 'pass' | 'fail' | 'skipped' | 'cancelled' | 'none yet';

export interface CheckRow {
  key: string;
  name: string;
  runsOn: 'github' | 'this machine';
  /** Absent on the host check row, which is never marked. */
  covered?: boolean | 'unknown';
  last: { result: CheckResult; url: string | null; at: string | null; detail: string | null };
  flaky: { count: number; heads: { sha: string; runUrl: string; passedAt: string | null }[] } | null;
  command?: string;
}

/** Why an item's pull request is red (`GET /v1/items/:subject/ci-failure`, apps/bridge/src/ci-failure.ts). */
export type CiFailure =
  | { state: 'none' }
  | { state: 'running' | 'green'; headSha: string; runUrl: string }
  | {
      state: 'red';
      headSha: string;
      runUrl: string;
      jobs: {
        name: string;
        url: string | null;
        step: string | null;
        excerpt: string[] | null;
        excerptMissing: 'expired' | 'too_large' | 'unreachable' | 'no_lines' | null;
      }[];
    }
  | { state: 'unreachable'; reason: string };

/** A routine's cadence: ISO weekday, 1 for Monday; a monthly day a month lacks falls on its last day. */
export type RoutineCadence = { every: 'day' } | { every: 'week'; weekday: number } | { every: 'month'; day: number };

/** A routine as `GET /v1/routines` lists it (#369, docs/adr/0090). */
export interface RoutineView {
  id: string;
  repo: string;
  repoFullName: string;
  text: string;
  details: string | null;
  kind: string;
  cadence: RoutineCadence;
  /** `HH:MM` on the wall clock of `timeZone`. */
  time: string;
  timeZone: string;
  paused: boolean;
  /** The approver it files as: who last created or edited it. */
  owner: { identity: string; login: string; githubId: number };
  /** Null exactly when paused. */
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRequestId: string | null;
  lastRequestState: string | null;
  lastOutcome: 'filed' | 'skipped' | 'failed' | null;
  /** Why the last firing filed nothing, or why filing failed. */
  lastSkipReason: string | null;
}

/** What a routine can start from; Blank fills nothing but a cadence. */
export interface RoutineTemplateView {
  id: string;
  label: string;
  text: string;
  details: string | null;
  kind: string;
  cadence: RoutineCadence;
  time: string;
}

export interface RoutinesView {
  routines: RoutineView[];
  templates: RoutineTemplateView[];
  /** Whether this viewer may create, edit, pause, resume and delete routines; `why` says what to do when not. */
  mayEdit: boolean;
  why?: string;
  url?: string;
}

export const api = {
  board: (repo: string) => get<Board>(`/v1/board?repo=${encodeURIComponent(repo)}`),
  /** A repository's Checks page: its ci jobs and host check, flaky ones first (#372). */
  checks: (repo: string) => get<ChecksView>(`/v1/repos/${encodeURIComponent(repo)}/checks`),
  crew: () => get<{ bots: CrewMember[] }>('/v1/bots'),
  item: (subject: string) => get<ItemView>(`/v1/items/${encodeURIComponent(subject)}`),
  designMemory: (repo: string) =>
    get<{ entries: DesignMemoryEntry[] }>(`/v1/repos/${encodeURIComponent(repo)}/design-memory`).then((body) => body.entries),
  taskPostgres: (repo: string) => get<TaskPostgresView>(`/v1/repos/${encodeURIComponent(repo)}/task-postgres`),
  costs: () => get<CostsView>('/v1/costs'),
  /** What the Costs page shows under its range picker (#368). */
  costUsage: (range: UsageRange) => get<CostUsageView>(`/v1/costs/usage?range=${encodeURIComponent(range)}`),
  insights: (options: { repo?: string | null; days: 7 | 30 }) =>
    get<InsightsView>(`/v1/insights?days=${options.days}${options.repo ? `&repo=${encodeURIComponent(options.repo)}` : ''}`),
  securityAlerts: (options: { repo?: string | null } = {}) =>
    get<SecurityAlertsView>(`/v1/security/alerts${options.repo ? `?repo=${encodeURIComponent(options.repo)}` : ''}`),
  securityFindings: (options: { repo?: string | null } = {}) =>
    get<SecurityFindingsView>(`/v1/security/findings${options.repo ? `?repo=${encodeURIComponent(options.repo)}` : ''}`),
  spendingLimits: () => get<SpendingLimitsView>('/v1/spending/limits'),
  notifications: () => get<NotificationSettingsView>('/v1/settings/notifications'),
  pushDevices: () => get<PushDevicesView>('/v1/me/push'),
  hosts: () => get<HostsView>('/v1/hosts'),
  hostCheck: (id: string) => get<{ run: HostCheckRun }>(`/v1/host-checks/${encodeURIComponent(id)}`).then((body) => body.run),
  /** Every routine, the templates a new one starts from, and whether this viewer may change them (#369). */
  routines: () => get<RoutinesView>('/v1/routines'),
  // The open hands-off windows, and whether this person may turn one on (#383).
  handsOff: () => get<HandsOffView>('/v1/hands-off'),
  /** The repositories set to release, each with its latest run (#345). */
  releases: () =>
    get<{ repos: { name: string; fullName: string; releaseRepo: string | null; latest: ReleaseRunView | null }[] }>('/v1/releases').then((body) => body.repos),
  /** A repository's release runs, newest first. */
  releaseRuns: (repo: string) => get<{ runs: ReleaseRunView[] }>(`/v1/repos/${encodeURIComponent(repo)}/releases`).then((body) => body.runs),
  /** A repository's project map, whole, with the commit it was built from (docs/adr/0088). */
  projectMap: (repo: string) => get<ProjectMapRead>(`/v1/repos/${encodeURIComponent(repo)}/map`),
  /** What a cut of a repository needs, checked (#371): a read, which pins nothing. */
  releaseReadiness: (repo: string) => get<ReleaseReadiness>(`/v1/repos/${encodeURIComponent(repo)}/release/readiness`),
  /** Pins a new compare view of a repository's default branch. */
  releaseView: (repo: string) => pinReleaseView(repo),
  attention: () => get<{ items: AttentionItem[] }>('/v1/attention'),
  modelAccounts: () => get<{ accounts: ModelAccountRef[] }>('/v1/model-accounts'),
  githubAccounts: () => get<GitHubAccountsView>('/v1/github/identities'),
  /*
   * What settings' self-loading sections read, asked on the server too so the
   * page is drawn at its full height; see `SettingsPage`. Each gives up after
   * `SECTION_READ_MS`: the installations are several calls to GitHub, and a
   * GitHub that is slow must not hold up the page a person opens to fix
   * things. A section whose read gave up reads its own, as before.
   */
  installations: () => get<InstallationsView>('/v1/github/installations', { signal: AbortSignal.timeout(SECTION_READ_MS) }),
  install: () => get<InstallSettings>('/v1/install', { signal: AbortSignal.timeout(SECTION_READ_MS) }),
  engineUpdates: () => get<EngineUpdatesView>('/v1/engines/updates', { signal: AbortSignal.timeout(SECTION_READ_MS) }),
  selfUpdate: () => get<SelfUpdateView>('/v1/self-update', { signal: AbortSignal.timeout(SECTION_READ_MS) }),
  backup: () => get<BackupInventory>('/v1/backup', { signal: AbortSignal.timeout(SECTION_READ_MS) }),
  egressHosts: () => get<EgressHostsView>('/v1/egress/hosts', { signal: AbortSignal.timeout(SECTION_READ_MS) }),
  peopleRoles: () => get<PersonRolesView>('/v1/people-roles', { signal: AbortSignal.timeout(SECTION_READ_MS) }),
  people: () => get<PeopleView>('/v1/people', { signal: AbortSignal.timeout(SECTION_READ_MS) }),
  /** How long the bridge was away, and what the start after cost, until a person dismisses it; see `bridge-gap.ts` in the bridge. */
  bridgeGap: () => get<{ gap: BridgeGapReport | null }>('/v1/bridge/gap').then((body) => body.gap ?? null),
  /** Whether a person has paused new work from Settings; see `pause-work.ts` in the bridge. */
  workPauses: () =>
    get<{ paused: WorkPause | null; repos?: Record<string, WorkPause>; dispatching?: boolean }>('/v1/work/pause').then((body): WorkPauses => ({
      paused: body.paused ?? null,
      // Absent from a bridge older than per-repository pauses.
      repos: body.repos ?? {},
      // Absent from a bridge older than the `dispatching` flag, which is read as dispatching:
      // it shows nothing new rather than a warning it cannot back.
      dispatching: body.dispatching !== false,
    })),
  repos: () =>
    get<{
      repos: {
        name: string;
        fullName?: string;
        concurrency: number;
        stageModes: Record<string, string>;
        owner: string | null;
        specRequiredLabels?: string[];
        /** A name from the palette. Absent from a bridge older than colours. */
        color?: string | null;
        /** Whether the crew can work there, as the last look found. Absent from an older bridge. */
        access?: RepoAccess | null;
        /**
         * Whether this repository has a testing deploy. Absent from a bridge
         * older than the choice, which the page reads as automatic.
         */
        testingDeploy?: 'automatic' | 'has' | 'none';
        /** What the choice resolved to. Null when GitHub could not be asked. */
        shipsByMerging?: boolean | null;
        /** How it ships, by its rules, and where they came from. Absent from an older bridge. */
        delivery?: RepoDelivery | null;
        /** Why its newest testing deploy had nothing to deploy, so its merges ship by merging; null when it deployed. Absent from an older bridge. */
        deploysNothing?: string | null;
        /**
         * Whether the app is subscribed to Release events, for a repository
         * that ships by release, and where to tick them when it is not. Null
         * before that is known, or where it does not ship that way. Absent
         * from an older bridge.
         */
        releaseEvents?: ReleaseEvents | null;
        /** Its host check (#327), or null for none. Absent from an older bridge. */
        hostCheck?: HostCheckSetting | null;
        /** Its release recipe (#343), or null for none. Absent from an older bridge. */
        release?: ReleaseSetting | null;
      }[];
      /** How many rounds a review runs before it stops and asks. Absent from an older bridge. */
      maxReviewRounds?: number | null;
    }>('/v1/repos'),
};

/** How a repository ships, as the bridge read its rules (`.github/openadlc.yml`). */
export interface RepoDelivery {
  source: 'file' | 'repository' | 'setting';
  rules: {
    testing: { on: 'merge' | 'none' | 'release'; url?: string; workflow: string; smoke: string };
    production: { on: 'after-testing' | 'none'; approval: 'reviewers' | 'auto'; soakMinutes: number; workflow: string; rollback: string };
  };
  testingUrl: string | null;
  fileError: string | null;
}

/** Whether the OpenADLC app hears a release published: what a repository that ships by release waits on. */
export interface ReleaseEvents {
  subscribed: boolean;
  /** The app's Permissions & events page, where Release is ticked, when it is not. */
  url: string | null;
}

/** A task the bridge resumed, or ended as orphaned, on the start after a gap. */
export interface BridgeGapTask {
  taskId: string;
  subject: string;
  outcome: 'resumed' | 'orphaned';
  why: string;
  backAt: string;
}

/** The open report of the bridge's latest gap, with every task the gaps merged into it cost. */
export interface BridgeGapReport {
  lastUpAt: string;
  backAt: string;
  awayMs: number;
  tasks: BridgeGapTask[];
  /** The start after the gap is still listing its tasks: not yet complete, and not yet dismissable. */
  filling: boolean;
}

/** A person's pause of new work, across the install or in one repository. */
export interface WorkPause {
  by: string;
  at: string;
  reason: string | null;
}

/** What is paused: the whole install, and each repository paused on its own, by name. */
export interface WorkPauses {
  paused: WorkPause | null;
  repos: Record<string, WorkPause>;
  /**
   * Whether anything leases an issue to a builder. False on a bridge
   * started without the dispatcher, where nothing new builds whatever the
   * pause says; absent is read as true.
   */
  dispatching?: boolean;
}

/**
 * A work item the command palette can open, as the bridge's `GET /v1/items`
 * lists it: open ones, and those closed in the last 30 days.
 */
export interface JumpItem {
  /** `acme-213`: the item's page is `/items/<key>`. */
  key: string;
  number: number;
  /** Its first issue's title, or its first link's when it has no issue. */
  title: string;
  /** `repo#12` for each issue and pull request on it, in the order they were linked. */
  refs: string[];
  open: boolean;
  /** When the last of its links closed; null while open. */
  closedAt: string | null;
}

/**
 * What the palette reads each time it opens (`/api/palette`): the jump list,
 * and whether anything is paused, each read on its own so one failing leaves
 * the other. `paused` is null when the pauses could not be read.
 */
export interface PaletteRead {
  items: JumpItem[] | null;
  numbered: boolean;
  itemsError: string | null;
  paused: boolean | null;
}

/** What finishes a step a removal could not do: removing again, or a page on GitHub. */
export type RemovalAction = { label: string; retry: true } | { label: string; url: string };

/** One thing removing a repository did not do, why, and what finishes it. */
export interface RemovalLeftover {
  step: 'task' | 'question' | 'lease' | 'collaborator' | 'invitation' | 'label' | 'app';
  what: string;
  why: string;
  action: RemovalAction;
}

/** Where the app stands with a repository once OpenADLC has left it. */
export interface AppStanding {
  allRepositories: boolean | null;
  settingsUrl: string | null;
  reason: string | null;
}

/** What removing a repository from OpenADLC would do, as the bridge reads it now (`GET /v1/repos/:name/removal`). */
export interface RemovalPreview {
  repository: string;
  removedAt: string | null;
  tasks: { id: string; subject: string; kind: string; state: string; bot: string | null; question: string | null }[];
  questions: { id: string; subject: string | null; question: string }[];
  leases: { id: string; issue: number; bot: string | null; state: string }[];
  crew: { known: boolean; reason: string | null; accounts: { bots: string[]; login: string; state: 'collaborator' | 'invited' }[] };
  /** OpenADLC's labels there, and apart from them those that may be the repository's own. */
  labels: { known: boolean; reason: string | null; names: string[]; maybeTheirs?: string[] };
  app: AppStanding;
  leftAlone: string;
}

/** What the review step chose. */
export interface RemovalChoices {
  crewAccess: boolean;
  labels: boolean;
  /** Delete, too, the labels that may be the repository's own. */
  maybeTheirs?: boolean;
}

/** What a removal did, and what it could not (`POST /v1/repos/:name/remove`). */
export interface RemovalReport {
  options: RemovalChoices;
  stopped: { task: string; subject: string; was: string }[];
  questionsClosed: number;
  leasesReleased: number[];
  collaboratorsRemoved: string[];
  invitationsCancelled: string[];
  labelsRemoved: string[];
  app: AppStanding;
  notDone: RemovalLeftover[];
}
