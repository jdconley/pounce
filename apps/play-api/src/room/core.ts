import {
  DEFAULT_GAME,
  gameModule,
  type AnyGameEvent,
  type GameAction,
  type GameError,
  type GameId,
  type AnyGameOptions,
  type RoomOptions,
  type RoomGame,
} from "../games";
import { POUNCE_LIVE_MS, deadline, expired, liveState, type LiveRecord, type LiveState } from "../live/live";
import { PROTOCOL_VERSION } from "../protocol";
import { DEFAULT_BACK, DEFAULT_RUG } from "../streaks/catalog";
import { LAG_MS, TumbleRound, type RoundOut, type RoundSeat } from "../tumble/round";

import { newMoveCode, newNearKey, typedNear } from "./codes";
import { LINK_PING_MS, LinkTracker } from "./link";
import { LiveRelay, LiveStream } from "./live-relay";
import { defaultRoomName } from "./names";

import type { GameModule, LiveRules } from "../games/module";
import type { TumbleAction, TumbleState } from "../games/tumble";
import type {
  ClientMessage,
  ErrorCode,
  GameAim,
  NudgeView,
  Person,
  Presence,
  RetireView,
  RoomEvent,
  RoomStatus,
  RoomView,
  SeatKind,
  SeatLink,
  ServerMessage,
} from "../protocol";
import type { Action, ApplyError, CatTowerState, GameEvent, Seat } from "../rules/engine";
import type { CatTowerOptions } from "../rules/phases";
import type { Rng, Seed } from "../rules/rng";
import type { CatTowerView } from "../rules/view";
import type { TumbleClient } from "../tumble/wire";

export type CatTowerModule = GameModule<CatTowerState, Action, CatTowerView, GameEvent, ApplyError, CatTowerOptions>;

export type SeatInfo = {
  kind: SeatKind;
  person?: Person;
  /** The device that claimed the seat, or that it was last moved to. It controls the seat only when there is no player. */
  deviceId?: string;
  /**
   * The player in the seat: then the devices that speak for the player control it (§13.1). Seats
   * claimed before players existed, by an old app, or moved by code to another device have none.
   */
  playerId?: string;
  botLevel?: "house";
  /**
   * A House Cat took this seat mid-game because its person left (a game with `leaveTakeover`). The
   * seat keeps its `person`, `deviceId` and `playerId`, so lists and streaks still know who left,
   * but a bot seat is controlled by no device.
   */
  left?: true;
};

export type DeviceRecord = {
  presence: Presence;
  since: number;
  connected: boolean;
  /** personId → playerId for the people this device speaks for, as the Worker resolved them on connect. */
  players?: Record<string, string>;
  /** The ids of this device's latest applied moves, oldest first: a move sent again is applied once. */
  acks?: string[];
};

/**
 * `person`: backfill the seats `deviceId` holds, by person id, once its people have players.
 * `from`/`to`: hand one player's seats to another (a merge), or with null back to their devices.
 */
export type AdoptRule = { person: Record<string, string>; deviceId: string } | { from: string; to: string | null };

/**
 * `S` is the state of the room's game. It defaults to Cat Tower's, which is what every room held
 * before rooms had a choice of game; a room of another game is a `RoomState<ItsState>`.
 */
export type RoomState<S = CatTowerState> = {
  code: string;
  /** Rooms saved before tables had names lack it; `RoomCore` fills in the default. */
  name: string;
  /** The room's game, for good. Every room saved before there was a second game says "cat-tower". */
  game: GameId;
  /** What the table chose in its lobby, for a game that has options (Birdwatch's rule set). Absent: none. */
  options?: RoomOptions;
  hostDeviceId: string;
  status: RoomStatus;
  /** As many as the game seats at most in the lobby (6 for Cat Tower); compacted to the game's seats on start. */
  seats: SeatInfo[];
  gameState: S | null;
  seq: number;
  lastActivity: number;
  devices: Record<string, DeviceRecord>;
  moveCodes: Record<string, { seat: Seat; expires: number }>;
  /** Failed `claimMove` attempts per device, within a rolling window. */
  moveFailures: Record<string, { count: number; windowStart: number }>;
  /** Lobby renames (table and seats) per device, within a rolling window. Absent: none yet. */
  renames?: Record<string, { count: number; windowStart: number }>;
  timers: {
    botAt: number | null;
    nextRoundAt: number | null;
    cleanupAt: number;
    /** When the turn's clock runs out; null while paused, between turns and in games without clocks. Absent in older rooms. */
    turnEndsAt?: number | null;
    /** The clock's time left while the screen is away; null while it runs. Absent in older rooms. */
    pausedLeftMs?: number | null;
    /** When the clock was paused, for the stalled end. */
    pausedAt?: number | null;
    /** The turn and limit the clock was started for: a new key starts it afresh. */
    clockKey?: string | null;
  };
  /** "<round>:<turn>:<turnSeq>" dedupe key for turn pushes. */
  pushedForTurn: string | null;
  /** The turn whose push the player's other devices were last told to clear. Absent in older rooms. */
  dismissedForTurn?: string | null;
  /** Seq of the latest `turn` or `roundStarted` event: tells one turn from the next. */
  turnSeq: number;
  /** The table's rug and card back (§9.4). Absent: the defaults. */
  look?: Look;
  /** When each device last changed the look, for the 10-second limit. */
  lookChangedAt?: Record<string, number>;
  /** Each player's last completed turn here: a pair forms once both have one (§6.1). */
  streakTurns?: Record<string, number>;
  /** The turn and status last reported to pairs, so a draw alone reports nothing. */
  streakKey?: string;
  /** "Play again" (§10.4): asked once, then the new table's code (null while it's being dealt). */
  rematch?: { code: string | null };
  /** Each device's live table here (§11.3), by device id. Absent: none. */
  live?: Record<string, LiveRecord>;
  /** Players who answered a pounce for this table with Play, and when: leaving soon after starts a live table. */
  livePounce?: Record<string, number>;
  /** The turn the live tables were last told about. */
  liveTurn?: string;
  /** The current turn (`turnKey`) and when it began, for a nudge's wait. Absent in older rooms. */
  turnAt?: { turn: string; at: number };
  /** Each nudging seat's last nudge here (by seat index): its turn and when. Absent: none yet. */
  nudges?: Record<string, { turn: string; at: number }>;
  /** The turn (`turnKey`) whose holder was last warned that their seat can soon be retired. */
  retireWarned?: string;
  /**
   * Devices that are screens here (a TV), for good: one listed is a screen on every connect. Only a
   * listed device may connect as one: it made the table, a phone linked it, or it followed Play again.
   * Absent: none.
   */
  screens?: string[];
  /** When the last connected screen went, while within the grace. A screen back by then changes nothing. */
  screenLeftAt?: number;
  /**
   * A game with ink (Purrtrait): the device that owns this drawing turn, the first to act for the
   * seat on the move (its `choose`). Only it sees the word, draws and ends the turn. A device id,
   * not a drawing: the ink itself is never stored. Absent: no device yet, or no such game.
   */
  drawerDevice?: { turn: string; deviceId: string };
  /**
   * A same-room table (Purrtrait, design §5.2): the near keys its screen shows, current first,
   * then the previous one, and when each was minted. Kept here, not in memory, so a room woken
   * from hibernation still takes the key on the TV. Absent: none minted yet, or no such game.
   */
  nearKeys?: { key: string; at: number }[];
  /**
   * Wrong near guesses since the current key was minted (`at` is that key's): at
   * `NEAR_TYPED_MISSES`, only the QR's whole key is taken until the next key. Absent: none.
   */
  nearMisses?: { at: number; count: number };
  /**
   * A same-room table dealt by Play again: the devices that were at the old one, members here
   * with no near key, as they were there. Absent: none, or no such game.
   */
  members?: string[];
  /**
   * A same-room table (design §10.2): the devices and players its host removed. They stay out,
   * at this table and the ones Play again deals from it. Absent: nobody removed.
   */
  removed?: Removed;
};

/** Who a same-room table's host removed: device ids, and players (whatever device they come back on). */
export type Removed = { devices: string[]; players: string[] };

export type Look = { rug: string; back: string };

/**
 * Which optional behaviour a room has. Streaks (and looks and Play again) stay off until `STREAKS` is set.
 * `link`: heartbeats, move acks and each seat's connection quality (`LINK`).
 */
export type RoomFeatures = {
  streaks: boolean;
  live?: boolean;
  link?: boolean;
  nudge?: boolean;
  /**
   * The games new tables may be dealt for (the `GAMES` flag, `gamesOn`). Absent: Cat Tower only.
   * A room of a game that is no longer listed plays on, but "Play again" there deals nothing.
   */
  games?: readonly GameId[];
  /** Screens (a TV) may join: snapshots say when one is showing the table (the `TV` flag, `tvOn`). */
  tv?: boolean;
};

/** Why a live table ended: the round or game is over, its device came back, or a limit passed (§11.3). */
export type LiveEnd = "over" | "back" | "idle" | "cap" | "replaced";

/**
 * A Live Activity push for one device (§11.3), from that device's view. The
 * Durable Object adds the pair's paws, checks the player's toggle and hands it
 * to the device's `DeviceIndex`, which holds the tokens.
 */
export type LiveIntent = {
  kind: "start" | "update" | "end";
  deviceId: string;
  code: string;
  /** The player in the device's first seat with one: whose toggle and paws. */
  playerId: string | null;
  state: LiveState;
  /** An update that brings the move to this device: rung, for the person whose move it is. */
  alert?: { to: string; from: string | null };
  reason?: LiveEnd;
  /** A limit ended it on this device's move: the "your move" it held back, sent quietly to this device. */
  yourMove?: YourTurnIntent;
};

/**
 * A change pairs hear about (§13.3): a completed turn by a player (`by`), and
 * who holds the move now (`holder`: a player, or null for a bot, a seat with no
 * player, or between rounds). `over`: the table is no longer in play.
 */
export type StreakIntent = {
  code: string;
  at: number;
  by: string | null;
  holder: string | null;
  players: string[];
  turnedAt: Record<string, number>;
  over: boolean;
  /**
   * Players whose every seat here forfeited (§5.13): the table is over for any pair with one of
   * them, and later turns here don't count for that pair. Absent: nobody.
   */
  out?: string[];
};

/**
 * What "Play again" needs to deal the new table: the same people and bots, name and look, and
 * the same game (absent: Cat Tower, which is also what a pounce's new table is).
 */
export type RematchIntent = {
  name: string;
  look: Look;
  seats: SeatInfo[];
  hostDeviceId: string;
  game?: GameId;
  /** The table's options, kept for the new table. Absent: the game has none. */
  options?: RoomOptions;
  /** The table's screens, so a TV stays on the new table. Absent: none. */
  screens?: string[];
  /** A same-room table's devices other than its screens: members of the new table without a near key. Absent: none. */
  members?: string[];
  /** A same-room table's removed devices and players: still out at the new table. Absent: none. */
  removed?: Removed;
};

/** The card backs and rugs the people a device speaks for have unlocked. */
export type Unlocks = { backs: readonly string[]; rugs: readonly string[] };

export type YourTurnIntent = {
  kind: "your_turn";
  /** The seat's device. */
  deviceId: string;
  /** Set when the seat has a player: the push goes to all of the player's devices. */
  playerId?: string;
  seat: Seat;
  personName: string;
  /** The table's name, for the notification text. */
  tableName: string;
  /** The room code, so the app can open the right game from the notification. */
  code: string;
  /** With streaks on: the human whose turn just ended, for "Mia played." (§12.2). */
  from?: { name: string; cat: number };
};

/**
 * A nudge to push (the person in `seat` isn't at the table): to the seat's player's devices, under
 * their own rules (quiet hours, a teen's night, a kitten's consent for `fromPlayer`).
 */
export type NudgeIntent = {
  /** The seat's player; a seat with none gets the nudge in the app only. */
  playerId: string;
  seat: Seat;
  personName: string;
  tableName: string;
  code: string;
  from: { name: string; cat: number };
  /** The nudger's player, for a kitten's consent (null: a seat with none, which no consent approves). */
  fromPlayer: string | null;
};

/**
 * A push about retiring a stalled seat, to the seat's player under their own rules (quiet hours, a
 * teen's night, a kitten's consent). "soon": a day before the others may retire it. "done": someone
 * (`from`) did.
 */
export type RetireIntent = {
  kind: "soon" | "done";
  playerId: string;
  seat: Seat;
  personName: string;
  tableName: string;
  code: string;
  /** "done" only: who retired the seat, and their player for a kitten's consent (null: none). */
  from?: { name: string; cat: number };
  fromPlayer?: string | null;
};

/** A background push telling a player's other devices to clear a table's notifications (§12.5). */
export type DismissIntent = { kind: "dismiss"; playerId: string; exceptDeviceId: string; code: string };

export type PushIntent = YourTurnIntent | DismissIntent;

export type Outbound = {
  /** "all" or a deviceId. */
  to: "all" | string;
  message: ServerMessage;
  /** Only this one of the device's sockets (a Toy Tumble answer to the socket that sent). Absent: all of them. */
  socket?: string;
};

type Snapshot = Extract<ServerMessage, { t: "snapshot" }>;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
/** A lobby nobody started, or a finished game, closes this long after the last thing that happened in it. */
export const CLEANUP_AFTER_MS = 7 * MS_PER_DAY;
/** A game in play closes only after this long with no move: a holiday doesn't end it. */
export const GAME_CLEANUP_AFTER_MS = 30 * MS_PER_DAY;
/**
 * A turn this old makes its seat retirable: any other person still in the game may forfeit it for
 * its holder (divided by the dev speed).
 */
export const RETIRE_AFTER_MS = 3 * MS_PER_DAY;
/** The holder is warned by push this long before their seat becomes retirable. */
export const RETIRE_WARNING_MS = MS_PER_DAY;
/**
 * A screen that closes (a TV going to sleep, a flaky network) is still counted this long, so the
 * phones aren't told and told again (divided by the dev speed).
 */
export const SCREEN_GRACE_MS = 10_000;
/** A turn clock paused this long (no screen) ends the game as stalled (divided by the dev speed). */
export const STALL_END_MS = 30 * MS_PER_MINUTE;
/** A same-room table's screen shows a new near key this often; each is good for two of these at most. */
export const NEAR_KEY_MS = 30_000;
/**
 * Wrong near guesses at one table within one key's time before its typed codes stop working until
 * the next key (the QR's whole key still does): 3 typed characters are few enough to guess at
 * from many addresses.
 */
export const NEAR_TYPED_MISSES = 30;

/** Most aims a device may send in a second; more are dropped. */
export const AIM_PER_SECOND = 10;
const AIM_WINDOW_MS = 1000;
const MOVE_CODE_TTL_MS = 10 * MS_PER_MINUTE;
const MOVE_FAILURE_WINDOW_MS = 10 * MS_PER_MINUTE;
const MAX_MOVE_FAILURES = 5;
/** Renames (the table's and its seats') one device may make in the lobby, per window. */
export const RENAMES_PER_WINDOW = 5;
export const RENAME_WINDOW_MS = MS_PER_MINUTE;
const UINT32_RANGE = 2 ** 32;
const INK_RESEND = (turn: string): ServerMessage => ({ t: "inkResend", turn });
type InkOps = Extract<ServerMessage, { t: "inkSync" }>["ops"];
const BOT_DELAY_MS = 1200;
const NEXT_ROUND_DELAY_MS = 6000;
const ASLEEP_AFTER_MS = 5 * MS_PER_MINUTE;
/** A game's phase as a room's saved `streakKey` has always spelled it (Cat Tower's own status words). */
const STREAK_STATUS = { playing: "playing", between: "roundOver", over: "gameOver" } as const;
const PRESENCE_RANK: Record<Presence, number> = { asleep: 0, away: 1, awake: 2 };
const LOOK_EVERY_MS = 10_000;
const NO_UNLOCKS: Unlocks = { backs: [], rugs: [] };
/** Move ids remembered per device: far more than one app ever has in flight. */
const ACKS_KEPT = 16;
/** What a same-room table answers `not_allowed` (ruling 14): seat moves by code, nudges and retiring. */
const SAME_ROOM_REFUSED: ReadonlySet<ClientMessage["t"]> = new Set(["moveSeat", "claimMove", "nudge", "retire"]);
/** A turn has to be this old before anyone may nudge it (divided by the dev speed). */
export const NUDGE_AFTER_MS = 2 * MS_PER_MINUTE;
/** Between two nudges from the same seat at a table, on any turns (divided by the dev speed). */
export const NUDGE_EVERY_MS = 10 * MS_PER_MINUTE;
/** Toy Tumble's 3-2-1 before each round (§4.4). */
export const TUMBLE_COUNTDOWN_MS = 3000;
/** The standings between two Toy Tumble rounds (§5.5). */
export const TUMBLE_BETWEEN_MS = 5000;
/** How long a countdown waits for a missing device before the host may play without it (§5.1). */
export const TUMBLE_PLAY_WITHOUT_MS = 20_000;
/** The most `tumble` batches a device may send in a second (§6.3). */
export const TUMBLE_BATCHES_PER_SECOND = 30;
const PLAY_WITHOUT = JSON.stringify({ k: "playWithout" });

/**
 * The room state machine. Pure: it mutates `state` and returns the messages
 * to deliver; the Durable Object persists the state and does the delivery.
 */
export class RoomCore<S = CatTowerState> {
  state: RoomState<S>;
  private readonly now: () => number;
  private readonly rng: Rng;
  /** The room's game. Everything the room needs to know about a game it asks here. */
  private readonly game: RoomGame<S>;
  /** Divides the bot and next-round delays (`DEV_SPEED` on the dev server; 1 everywhere else). */
  private readonly speed: number;
  private readonly features: RoomFeatures;
  /** Not persisted: the Durable Object drains it after every call. */
  private pushIntents: PushIntent[] = [];
  private streakIntents: StreakIntent[] = [];
  private rematchIntent: RematchIntent | null = null;
  private liveIntents: LiveIntent[] = [];
  private nudgeIntents: NudgeIntent[] = [];
  private retireIntents: RetireIntent[] = [];
  /** The player whose action is being applied ended their turn. */
  private turnBy: string | null = null;
  /** The person whose action is being applied ended their turn: "your move" names them. */
  private movedBy: Person | null = null;
  /** Each device's connection quality (not persisted). */
  private readonly link = new LinkTracker();
  /** When each device's recent aims were sent (not persisted: aim is not state). */
  private readonly aimTimes = new Map<string, number[]>();
  /** Per device and seat (not persisted): the last aim message relayed was an aim, not a clear. */
  private readonly lastWasAim = new Map<string, boolean>();
  /** The turn's live stream (Purrtrait's ink), in memory only (design §6.5): never in `state`. Null for a game without one. */
  private readonly inkStream: LiveStream<unknown, unknown> | null;
  /** The live ink turn whose drawer was told the easel is full: once a turn. */
  private inkFullTold: string | null = null;
  /** Devices whose age band is a kitten's. The Durable Object sets it before each connect; not persisted. */
  private readonly kittens = new Set<string>();
  /** Toy Tumble's round, from its countdown to its end. Never persisted: a restart replays it. */
  private round: TumbleRound | null = null;
  /** Per seat, this round: the one socket that writes its box, and when it was last heard. */
  private readonly writers = new Map<Seat, { deviceId: string; socket: string; at: number }>();
  /** Per seat, this round: when the round last heard from its device. */
  private readonly roundHeard = new Map<Seat, number>();
  private readonly tumbleRelay = new LiveRelay(TUMBLE_BATCHES_PER_SECOND);

  /** `game`: left out, the module `state.game` names; tests pass a stand-in. */
  constructor(
    state: RoomState<S>,
    now: () => number,
    rng: Rng,
    game?: RoomGame<S>,
    speed = 1,
    features: RoomFeatures = { streaks: false },
  ) {
    this.state = state;
    (state as Partial<RoomState>).name ??= defaultRoomName(state.code);
    // Every saved room names its game; one that somehow doesn't is Cat Tower, the only game there was.
    (state as Partial<RoomState>).game ??= DEFAULT_GAME;
    this.now = now;
    this.rng = rng;
    this.game = game ?? (gameModule(state.game) as RoomGame<S>);
    this.speed = speed;
    this.features = features;
    const stream = this.game.stream;
    this.inkStream = null;
    if (stream) {
      const relay = new LiveStream<unknown, unknown>({ perSecond: stream.perSecond, start: (rebuilt) => stream.start(rebuilt), compact: (log) => stream.compact(log) }, now);
      this.inkStream = relay;
      const live = this.inkKey();
      // Built from storage mid-drawing: once a device owns the turn, its drawing is gone (it is
      // never stored) until it sends it again (`rebuilt`). Before that there was none to lose.
      if (live !== null && this.turnDevice() !== null) relay.lost(live);
      else relay.follow(live);
    }
  }

  /**
   * A new lobby; `name` is already validated (`parseRoomName`) when given. `game`: left out, Cat Tower.
   * `screen`: a TV made it, so it has no host (`hostDeviceId` is "") until the first phone sits.
   */
  static create<S = CatTowerState>(
    code: string,
    hostDeviceId: string,
    now: number,
    name?: string,
    look?: Look,
    game: GameId = DEFAULT_GAME,
    screen?: string,
  ): RoomState<S> {
    const module = gameModule(game);
    // As many open seats as the game needs at least (2 for Cat Tower and tiles, 4 for Birdwatch).
    const open = Math.max(2, module.minSeats);
    return {
      ...(screen === undefined ? {} : { screens: [screen] }),
      ...(look ? { look } : {}),
      code,
      name: name ?? defaultRoomName(code),
      game,
      ...(module.defaultOptions === undefined ? {} : { options: { ...module.defaultOptions } }),
      hostDeviceId,
      status: "lobby",
      seats: Array.from({ length: module.maxSeats }, (_, i): SeatInfo => ({
        kind: i < open ? "open" : "closed",
      })),
      gameState: null,
      seq: 0,
      lastActivity: now,
      devices: {},
      moveCodes: {},
      moveFailures: {},
      timers: { botAt: null, nextRoundAt: null, cleanupAt: now + CLEANUP_AFTER_MS },
      pushedForTurn: null,
      turnSeq: 0,
    };
  }

  /**
   * The new table "Play again" deals (§10.4): the old seats as they were,
   * then `deal()` starts it with no lobby.
   */
  static rematchState<S = CatTowerState>(code: string, spec: RematchIntent, now: number): RoomState<S> {
    const state = RoomCore.create<S>(code, spec.hostDeviceId, now, spec.name, spec.look, spec.game);
    if (spec.screens) state.screens = [...spec.screens];
    if (spec.members?.length) state.members = [...spec.members];
    if (spec.removed) state.removed = { devices: [...spec.removed.devices], players: [...spec.removed.players] };
    if (spec.options) state.options = { ...spec.options };
    state.seats = [
      ...spec.seats.map((s) => ({ ...s })),
      ...Array.from({ length: state.seats.length - spec.seats.length }, (): SeatInfo => ({ kind: "closed" })),
    ];
    return state;
  }

  /** The room's game's own check of an `act` message's action (`parseClientMessage`). */
  parseAction = (raw: unknown): GameAction | null =>
    (this.game.parseAction(raw) ?? this.game.parseRoomAction?.(raw) ?? null) as GameAction | null;

  /** The room's game's own check of an `aim` message's aim (`parseClientMessage`). */
  parseAim = (raw: unknown): GameAim | null => this.game.parseAim(raw);

  /**
   * The room's game's own check of a `setOptions` message's options: none for a game without any.
   * Toy Tumble's pass as the wire's `AnyGameOptions` (see `RoomOptions`).
   */
  parseOptions = (raw: unknown): AnyGameOptions | null => (this.game.parseOptions?.(raw) ?? null) as AnyGameOptions | null;

  /** The seat that must act next; null in the lobby and whenever nobody is to act. */
  actor(): Seat | null {
    const game = this.state.gameState;
    return game === null ? null : this.game.currentActor(game);
  }

  /**
   * Per seat: forfeited, out of the game for good. Empty until someone is. A seat a House Cat took
   * over when its person left counts as out: the person is (lists, streaks, nudges).
   */
  outSeats(): readonly boolean[] {
    const game = this.state.gameState;
    if (game === null) return [];
    const out = this.game.forfeited(game);
    if (!this.state.seats.some((s) => s.left)) return out;
    return this.state.seats.map((s, i) => s.left === true || out[i] === true);
  }

  /** Dealt and in play: not the lobby, not between two deals, not over. */
  private midGame(): boolean {
    const { state } = this;
    return state.status === "playing" && state.gameState !== null && this.game.phase(state.gameState) === "playing";
  }

  /**
   * Never throws: any unexpected failure becomes `error: internal`. `unlocks`
   * are what the device's people may put on the table (`setLook`), resolved
   * by the Durable Object first; the defaults need none.
   */
  handle(deviceId: string, msg: ClientMessage, unlocks: Unlocks = NO_UNLOCKS, socket = ""): Outbound[] {
    const now = this.now();
    this.heard(deviceId, now);
    try {
      // `socket`: which of the device's sockets sent it, for Toy Tumble's one writer per box.
      return [...this.tumbleHeard(deviceId, socket, now), ...this.dispatch(deviceId, msg, unlocks, socket)];
    } catch {
      return [this.fail(deviceId, "internal")];
    }
  }

  /** A screen (a TV): seatless, so it can only watch. Listed for good (`create`, `addScreen`, Play again). */
  isScreen(deviceId: string): boolean {
    return this.state.screens?.includes(deviceId) ?? false;
  }

  /** Whether the device may become a screen: not while it holds a seat or hosts the table. */
  mayScreen(deviceId: string): boolean {
    return deviceId !== this.state.hostDeviceId && this.controlledSeats(deviceId).length === 0;
  }

  /** Whether the device may link a screen to this table: the host or a seated device, never a screen. */
  mayLink(deviceId: string): boolean {
    return !this.isScreen(deviceId) && (deviceId === this.state.hostDeviceId || this.controlledSeats(deviceId).length > 0);
  }

  /**
   * Lists a device as a screen here before it connects (a link); callers check `mayScreen` first.
   * A device already here as a watcher loses the players it sent: a screen speaks for nobody.
   *
   * A same-room table has one screen (design §5.1): the new one takes the old one's place, and
   * the old one is a stranger from then on, so its sockets are to be closed. Returns those devices,
   * and what their leaving tells the room.
   * The phones keep the TV layout for the grace, while the new TV opens its socket.
   */
  addScreen(deviceId: string): { replaced: string[]; out: Outbound[] } {
    const replaced = this.sameRoom() ? (this.state.screens ?? []).filter((id) => id !== deviceId) : [];
    const out: Outbound[] = [];
    for (const id of replaced) {
      // Gone as a screen that left, so the grace and the clock's pause run as for any TV away.
      out.push(...this.disconnect(id));
      delete this.state.devices[id];
    }
    if (replaced.length > 0) this.state.screens = this.state.screens?.filter((id) => id === deviceId);
    if (!this.isScreen(deviceId)) this.state.screens = [...(this.state.screens ?? []), deviceId];
    const device = this.state.devices[deviceId];
    if (device) delete device.players;
    return { replaced, out };
  }

  /** The room's game is same-room only (Purrtrait): screen-made, one screen, joined by near key. */
  sameRoom(): boolean {
    return this.game.sameRoom === true;
  }

  /** The host removed this device (design §10.2): its sockets are refused, with a fresh near key too. */
  isRemoved(deviceId: string): boolean {
    return this.state.removed?.devices.includes(deviceId) ?? false;
  }

  /** The seat's person was removed: its player, or for a seat with no player, its device. */
  private removedSeat(s: SeatInfo): boolean {
    const removed = this.state.removed;
    if (!removed) return false;
    return s.playerId === undefined ? removed.devices.includes(s.deviceId as string) : removed.players.includes(s.playerId);
  }

  /**
   * Whether the device, speaking for `players`, holds a seat here that its host didn't remove,
   * other than `except`. A seat out of the game (its person left) still counts: it is theirs.
   */
  private keepsSeat(deviceId: string, players: Record<string, string>, except?: Seat): boolean {
    const speaks = Object.values(players);
    return this.state.seats.some(
      (s, i) => i !== except && !this.removedSeat(s) && (s.playerId === undefined ? s.deviceId === deviceId : speaks.includes(s.playerId)),
    );
  }

  /**
   * The one rule for who is out at a same-room table (design §10.2): a device the host removed,
   * or one that comes as a removed player and holds no seat here that wasn't removed. A shared
   * phone with another seat, in the game or out of it, stays; its removed player can't sit.
   * `players`: whom it speaks for (an upgrade's header); left out, its record's. The room refuses
   * its upgrades, leaves it off Play again and off the tables lists.
   */
  turnedAway(deviceId: string, players: Record<string, string> = this.state.devices[deviceId]?.players ?? {}): boolean {
    if (this.isRemoved(deviceId)) return true;
    const removed = this.state.removed?.players ?? [];
    return Object.values(players).some((p) => removed.includes(p)) && !this.keepsSeat(deviceId, players);
  }

  /**
   * How well the room knows a device that asks to join, for the guard on joining by code: a
   * `member` (a screen here, the host, a seat's device, or one that has been here before) needs
   * nothing more. A stranger at a same-room table without a live near key is `not_near`: counted
   * as a wrong guess. A device that asks to be a screen is never let in by a key; the room tells
   * it whether it is one. Nor is an app whose `games` (its `X-Pounce-Games`) can't draw this
   * table's: the room tells it there is no such table, and asks it to update.
   */
  knows(deviceId: string, near: string | null, screen: boolean, games?: readonly string[]): "member" | "exists" | "not_near" {
    const { state } = this;
    // A removed device needs no key to be told so: the room refuses it (`isRemoved`), uncounted.
    const member =
      this.isRemoved(deviceId) ||
      this.isScreen(deviceId) ||
      deviceId === state.hostDeviceId ||
      state.devices[deviceId] !== undefined ||
      (state.members?.includes(deviceId) ?? false) ||
      this.controlledSeats(deviceId).length > 0;
    if (member) return "member";
    if (!this.sameRoom() || screen || (games !== undefined && !games.includes(state.game))) return "exists";
    return this.nearLive(near) ? "exists" : "not_near";
  }

  /** A wrong near guess at this table (the join guard's, or `/e/`'s): counted for the current key's time. */
  noteNearMiss(): void {
    const at = this.state.nearKeys?.[0]?.at ?? 0;
    const prior = this.state.nearMisses;
    this.state.nearMisses = { at, count: prior?.at === at ? prior.count + 1 : 1 };
  }

  /** Too many wrong guesses within the current key's time: only the QR's whole key is taken. */
  private typedClosed(): boolean {
    const misses = this.state.nearMisses;
    return misses !== undefined && misses.at === (this.state.nearKeys?.[0]?.at ?? 0) && misses.count >= NEAR_TYPED_MISSES;
  }

  /** Near keys are minted and taken only while the table is in its lobby or a game. */
  private nearOpen(): boolean {
    return this.sameRoom() && this.state.status !== "over";
  }

  /** The keys still good now: each for two periods from its mint, however late an alarm. */
  private liveNearKeys(): { key: string; at: number }[] {
    if (!this.nearOpen()) return [];
    const life = this.devMs(2 * NEAR_KEY_MS);
    return (this.state.nearKeys ?? []).filter((k) => this.now() < k.at + life);
  }

  /** Whether `near`, a key off the TV's QR or the 8 characters typed from it, is good now. */
  nearLive(near: string | null): boolean {
    if (near === null) return false;
    const asked = near.toUpperCase();
    const typed = !this.typedClosed();
    return this.liveNearKeys().some((k) => asked === k.key || (typed && asked === typedNear(this.state.code, k.key)));
  }

  /** When the screen's next key is due; null while there is no screen to show one. */
  private nearDue(): number | null {
    if (!this.nearOpen() || !this.screenConnected()) return null;
    const current = this.state.nearKeys?.[0];
    return current === undefined ? this.now() : current.at + this.devMs(NEAR_KEY_MS);
  }

  /** Mints the screen's next key when one is due. True when it did: the screen needs a snapshot. */
  private rotateNear(): boolean {
    const due = this.nearDue();
    if (due === null || due > this.now()) return false;
    const fresh = { key: newNearKey(this.rng), at: this.now() };
    // The previous key stays only while it is still good: a TV away for a while brings none back.
    this.state.nearKeys = [fresh, ...this.liveNearKeys().slice(0, 1)];
    // A new key's time begins with no wrong guesses: typing works again.
    delete this.state.nearMisses;
    return true;
  }

  /** The screen's view of its near key, for its snapshot alone. */
  private nearField(deviceId: string): Pick<RoomView, "near"> {
    if (!this.isScreen(deviceId)) return {};
    // The newest key, while it is good: a previous one outlives no current one.
    const current = this.liveNearKeys()[0];
    if (current === undefined) return {};
    const expiresIn = Math.max(0, current.at + this.devMs(NEAR_KEY_MS) - this.now());
    return { near: { key: current.key, code: typedNear(this.state.code, current.key), expiresIn } };
  }

  /** Each connected screen's own snapshot (a new near key), at the current seq. */
  private screenSnapshots(): Outbound[] {
    return Object.entries(this.state.devices)
      .filter(([id, device]) => device.connected && this.isScreen(id))
      .map(([id]) => ({ to: id, message: this.snapshotFor(id) }));
  }

  private screenConnected(): boolean {
    return Object.entries(this.state.devices).some(([id, device]) => device.connected && this.isScreen(id));
  }

  /** A screen is here, or only just left: the phones show the table as on a screen. */
  screenShown(): boolean {
    const { screenLeftAt } = this.state;
    return this.screenConnected() || (screenLeftAt !== undefined && this.now() < screenLeftAt + this.devMs(SCREEN_GRACE_MS));
  }

  /**
   * `players`: the people this device speaks for, mapped to their players. Old apps send none.
   * A device the room lists as a screen connects as one, whatever it asks for.
   */
  connect(deviceId: string, players: Record<string, string> = {}): Outbound[] {
    const wasShown = this.screenShown();
    // A screen speaks for nobody: a seat's player in its map would hand it that seat's hand.
    const speaksFor = this.isScreen(deviceId) ? {} : players;
    // Everyone else hears about the seat holder waking up; the connecting
    // device gets a snapshot that already includes those events' seq.
    const events = this.presenceChange(
      deviceId,
      () => {
        this.state.devices[deviceId] = {
          presence: "awake",
          since: this.now(),
          connected: true,
          ...(Object.keys(speaksFor).length > 0 ? { players: speaksFor } : {}),
        };
      },
      deviceId,
    );
    this.link.connected(deviceId, this.now());
    // Back at the table in the app: its live table goes (§11.3).
    this.endLive(deviceId, "back");
    // A screen that comes back gets a fresh near key in its snapshot; a phone's connect that
    // finds one due passes it on to the screen.
    const minted = this.rotateNear() && !this.isScreen(deviceId) ? this.screenSnapshots() : [];
    if (this.isScreen(deviceId)) {
      // Always: a mark left past the grace would keep an overdue alarm.
      delete this.state.screenLeftAt;
      this.syncClock();
      // Not `touch`: a TV looking in doesn't keep the table from closing.
      // Back within the grace, the phones were never told it went.
      if (!wasShown && this.features.tv) {
        this.state.seq += 1;
        return [...events, ...this.linkCheck(deviceId), ...this.snapshots(), ...this.inkOnConnect(deviceId), ...this.tumbleConnected(deviceId)];
      }
    }
    return [...events, ...this.linkCheck(deviceId), { to: deviceId, message: this.snapshotFor(deviceId) }, ...minted, ...this.inkOnConnect(deviceId), ...this.tumbleConnected(deviceId)];
  }

  /**
   * Whether the device's age band is a kitten's (ruling 5), as the Durable Object looked it up
   * before the device connected. Only asked for a game that is `kittenAware`.
   */
  setKitten(deviceId: string, kitten: boolean): void {
    if (kitten) this.kittens.add(deviceId);
    else this.kittens.delete(deviceId);
  }

  /** The room's game changes for a kitten's device, so the Durable Object should look up age bands. */
  wantsAgeBands(): boolean {
    return this.game.kittenAware === true;
  }

  /**
   * A Durable Object just built this room from storage (a wake): if a drawing turn's ink was lost
   * with the old instance, asks the drawer's device, if it is still connected, to send it again.
   * A drawer that isn't is asked when it connects.
   */
  rebuilt(): Outbound[] {
    const owner = this.turnDevice();
    if (this.inkStream === null || owner === null || !this.state.devices[owner]?.connected) return [];
    return this.inkStream.askResend(owner, INK_RESEND);
  }

  /** A screen, or the drawing turn's device, connecting mid-drawing: the drawing so far, or a request for it if the room lost it. */
  private inkOnConnect(deviceId: string): Outbound[] {
    const relay = this.inkStream;
    if (relay === null) return [];
    const owner = this.turnDevice();
    if (deviceId === owner && relay.missing) return relay.askResend(deviceId, INK_RESEND);
    if (deviceId !== owner && !this.isScreen(deviceId)) return [];
    return relay.catchUp(deviceId, (turn, ops) => ({ t: "inkSync", turn, ops: ops as InkOps }));
  }

  /** The turn ink is taken for now, or null while nobody draws. Only for a game with a stream. */
  private inkKey(): string | null {
    const game = this.state.gameState;
    return game === null ? null : (this.game.stream as LiveRules<S>).key(game);
  }

  /** Whether the Durable Object last heard the device is a kitten's (kept when a lookup fails). */
  isKitten(deviceId: string): boolean {
    return this.kittens.has(deviceId);
  }

  /** The device that owns this drawing turn, or null while none does (cleared when the turn ends). */
  private turnDevice(): string | null {
    return this.state.drawerDevice?.deviceId ?? null;
  }

  /** The device may see the drawer's word: it owns the drawing turn, or no device does yet. */
  private ownsDrawing(deviceId: string): boolean {
    const owner = this.turnDevice();
    return owner === null || owner === deviceId;
  }

  /** After every game change: a new turn has no drawing device yet and no ink. */
  private followInk(): void {
    const { state } = this;
    if (state.drawerDevice && state.drawerDevice.turn !== this.turnKey()) delete state.drawerDevice;
    this.inkStream?.follow(this.inkKey());
  }

  /**
   * A ping or message from a connected device at `at` (the Durable Object
   * passes each socket's last auto-answered ping before a tick).
   */
  heard(deviceId: string, at: number): void {
    if (this.state.devices[deviceId]?.connected) this.link.hear(deviceId, at);
  }

  /**
   * A closed socket never starts a live table (§11.3): the app closes it in
   * the foreground too (Home, another table), and says `background` first
   * when it leaves or the phone locks.
   */
  /** `asked`: the app closed the socket itself; otherwise the seat shows as reconnecting for a while. */
  disconnect(deviceId: string, asked = true): Outbound[] {
    const device = this.state.devices[deviceId];
    if (!device) return [];
    const wasConnected = device.connected;
    this.link.disconnected(deviceId, this.now(), asked);
    const out = this.presenceChange(deviceId, () => {
      device.connected = false;
      if (device.presence !== "away") device.since = this.now();
      device.presence = "away";
    });
    // The phones hear nothing yet: the grace lets a screen come straight back. With TV off, no
    // snapshot says screen, so there is nothing to take back.
    if (this.features.tv && wasConnected && this.isScreen(deviceId) && !this.screenConnected()) this.state.screenLeftAt = this.now();
    return [...out, ...this.linkCheck()];
  }

  /**
   * Gives seats to players: backfilled by person id once a device's people
   * have players, or moved on a merge or an account deletion. Only seats that
   * change send snapshots. Connected devices' maps follow, so an open socket
   * keeps the seats it had.
   */
  adopt(rule: AdoptRule): Outbound[] {
    this.adoptDevices(rule);
    let changed = false;
    for (const seat of this.state.seats) {
      // A seat a House Cat took over still names who left it: a merge or a deletion reaches it too.
      if (seat.kind !== "human" && seat.left !== true) continue;
      if ("person" in rule) {
        // Only the uploading device's own seats: a person id is visible to everyone at the table.
        const playerId = rule.person[(seat.person as Person).id];
        if (seat.deviceId !== rule.deviceId || playerId === undefined || seat.playerId !== undefined) continue;
        seat.playerId = playerId;
      } else {
        if (seat.playerId !== rule.from) continue;
        if (rule.to === null) delete seat.playerId;
        else seat.playerId = rule.to;
      }
      changed = true;
    }
    if (!changed) return [];
    this.state.seq += 1;
    return this.snapshots();
  }

  private adoptDevices(rule: AdoptRule): void {
    if ("person" in rule) {
      const device = this.state.devices[rule.deviceId];
      // A screen speaks for nobody, whoever's account it is signed in to.
      if (device && !this.isScreen(rule.deviceId)) device.players = { ...device.players, ...rule.person };
      return;
    }
    for (const device of Object.values(this.state.devices)) {
      if (!device.players) continue;
      for (const [person, playerId] of Object.entries(device.players)) {
        if (playerId !== rule.from) continue;
        if (rule.to === null) delete device.players[person];
        else device.players[person] = rule.to;
      }
    }
  }

  /** The players of every connected device that is awake here: they see what happens at once. */
  awakePlayers(): string[] {
    const awake = Object.values(this.state.devices).filter((d) => d.connected && d.presence === "awake");
    return [...new Set(awake.flatMap((d) => Object.values(d.players ?? {})))];
  }

  /** Every player holding a seat, once each. */
  seatPlayers(): string[] {
    return [...new Set(this.state.seats.flatMap((s) => (s.playerId ? [s.playerId] : [])))];
  }

  /**
   * Runs everything that is due; the alarm may fire late, so one call can do
   * a round advance, a bot step, presence decay and cleanup together.
   */
  tick(): Outbound[] {
    const { state } = this;
    const { timers } = state;
    const out: Outbound[] = [];

    if (timers.nextRoundAt !== null && timers.nextRoundAt <= this.now()) {
      timers.nextRoundAt = null;
      const next = this.game.betweenAction;
      // Toy Tumble's countdown and standings run on the same timer.
      if (this.isTumble()) out.push(...this.tumbleTimer());
      else if (next !== null) out.push(...this.applyAndAfter(0, next));
    }

    if (timers.botAt !== null && timers.botAt <= this.now()) {
      timers.botAt = null;
      out.push(...this.botStep());
    }

    // A screen gone past its grace stops the clock first, so a late alarm never times out a turn
    // whose screen was already away; then a due deadline, then the stalled end.
    this.syncClock();
    if (state.status === "playing" && (timers.turnEndsAt ?? null) !== null && (timers.turnEndsAt as number) <= this.now()) {
      timers.turnEndsAt = null;
      // Only a game with `turnLimitMs` has a deadline, and such a game names what a deadline does.
      out.push(...this.applyAndAfter(this.actor() as Seat, this.game.timeUpAction));
    }
    if (
      state.status === "playing" &&
      this.game.stall &&
      (timers.pausedAt ?? null) !== null &&
      (timers.pausedAt as number) + this.devMs(STALL_END_MS) <= this.now()
    ) {
      const ended = this.game.stall(state.gameState as S);
      timers.pausedAt = null;
      out.push(...this.commit(ended.state, ended.events as AnyGameEvent[]), ...this.afterAndSnapshots());
    }

    for (const [deviceId, device] of Object.entries(state.devices)) {
      if (device.presence === "away" && device.since + ASLEEP_AFTER_MS <= this.now()) {
        out.push(
          ...this.presenceChange(deviceId, () => {
            device.presence = "asleep";
            device.since = this.now();
          }),
        );
      }
    }

    if (state.screenLeftAt !== undefined && !this.screenShown()) {
      delete state.screenLeftAt;
      // A mark left from when TV was on goes quietly: no snapshot said screen.
      if (this.features.tv) {
        state.seq += 1;
        out.push(...this.snapshots());
      }
    }

    this.expireLive(this.now());
    out.push(...this.linkCheck());
    this.warnStalled();
    // The screen's next near key: a snapshot for it alone, since nothing changed for the phones.
    if (this.rotateNear()) out.push(...this.screenSnapshots());

    // A game dealt under the old 7-day limit gets the longer one.
    timers.cleanupAt = Math.max(timers.cleanupAt, state.lastActivity + this.cleanupAfter());
    if (timers.cleanupAt <= this.now()) {
      for (const deviceId of Object.keys(state.live ?? {})) this.endLive(deviceId, "over");
      state.status = "over";
      this.queueStreak(true);
      out.push({ to: "all", message: { t: "error", code: "room_closed" } });
    }
    return out;
  }

  nextAlarm(): number {
    const { botAt, nextRoundAt, cleanupAt, turnEndsAt = null, pausedAt = null } = this.state.timers;
    const stalls = pausedAt === null ? null : pausedAt + this.devMs(STALL_END_MS);
    const decays = Object.values(this.state.devices)
      .filter((device) => device.presence === "away")
      .map((device) => device.since + ASLEEP_AFTER_MS);
    const link = this.linkWatched() ? this.link.nextChange(this.now()) : null;
    const { screenLeftAt } = this.state;
    const screenGone = screenLeftAt === undefined ? null : screenLeftAt + this.devMs(SCREEN_GRACE_MS);
    return Math.min(
      ...[botAt, nextRoundAt, cleanupAt, turnEndsAt, stalls, link, screenGone, this.nearDue(), this.retireWarningAt(), ...decays, ...Object.values(this.state.live ?? {}).map(deadline)].filter(
        (t): t is number => t !== null,
      ),
    );
  }

  /** Hands over and forgets the pushes queued since the last call. */
  drainPushIntents(): PushIntent[] {
    const drained = this.pushIntents;
    this.pushIntents = [];
    return drained;
  }

  /** Hands over and forgets the nudge pushes queued since the last call. */
  drainNudgeIntents(): NudgeIntent[] {
    const drained = this.nudgeIntents;
    this.nudgeIntents = [];
    return drained;
  }

  /** Hands over and forgets the retire pushes queued since the last call. */
  drainRetireIntents(): RetireIntent[] {
    const drained = this.retireIntents;
    this.retireIntents = [];
    return drained;
  }

  /** Hands over and forgets the streak reports queued since the last call. */
  drainStreakIntents(): StreakIntent[] {
    const drained = this.streakIntents;
    this.streakIntents = [];
    return drained;
  }

  /** Hands over and forgets a "Play again" the room has accepted and not yet dealt. */
  /** Hands over and forgets the Live Activity pushes queued since the last call. */
  drainLiveIntents(): LiveIntent[] {
    const drained = this.liveIntents;
    this.liveIntents = [];
    return drained;
  }

  /** `playerId` answered a pounce for this table with Play: leaving within the hour starts a live table (§11.3). */
  notePounce(playerId: string): void {
    if (!this.features.live) return;
    const marks = this.freshPounces(this.now());
    marks[playerId] = this.now();
  }

  /** The device's start went nowhere (no token, the toggle off, a kitten): no record to update. */
  liveDropped(deviceId: string): void {
    if (this.state.live) delete this.state.live[deviceId];
  }

  /**
   * The device's live table moved to another table (at most one per device):
   * this one's record goes, and on its move the held-back "your move" comes back.
   */
  liveReplaced(deviceId: string): void {
    this.endLive(deviceId, "replaced");
  }

  /** Ends the live tables whose 30 minutes or 2 hours have passed (§11.3). */
  expireLive(now: number): void {
    for (const [deviceId, record] of Object.entries(this.state.live ?? {})) {
      const why = expired(record, now);
      if (why) this.endLive(deviceId, why);
    }
  }

  private freshPounces(now: number): Record<string, number> {
    const marks = (this.state.livePounce ??= {});
    for (const [playerId, at] of Object.entries(marks)) if (now - at >= POUNCE_LIVE_MS) delete marks[playerId];
    return marks;
  }

  /**
   * Leaving the table (§11.3): a live table starts for this device when the
   * game is mid-round, the device holds a seat, and someone else is awake at
   * the table, or one of its players just answered a pounce here with Play.
   */
  private maybeStartLive(deviceId: string): void {
    const { state } = this;
    // Toy Tumble has no live table: nobody is ever to move (§5.1).
    if (!this.features.live || state.live?.[deviceId] || this.isTumble()) return;
    // No live table or Lock Screen for a same-room table (design §5.1).
    if (!this.midGame() || this.sameRoom()) return;
    const mine = this.controlledSeats(deviceId);
    if (mine.length === 0) return;
    const now = this.now();
    const othersAwake = state.seats.some((s, i) => s.kind === "human" && !mine.includes(i) && this.seatPresence(i) === "awake");
    if (!othersAwake && !this.takePounce(deviceId, now)) return;
    state.live = { ...state.live, [deviceId]: { startedAt: now, movedAt: now } };
    this.liveIntents.push({ kind: "start", deviceId, code: state.code, playerId: this.livePlayer(deviceId), state: this.liveView(deviceId) });
  }

  private takePounce(deviceId: string, now: number): boolean {
    const marks = this.freshPounces(now);
    const player = Object.values((this.state.devices[deviceId] as DeviceRecord).players ?? {}).find((p) => marks[p] !== undefined);
    if (player === undefined) return false;
    delete marks[player];
    return true;
  }

  private endLive(deviceId: string, reason: LiveEnd): void {
    const { state } = this;
    if (!state.live?.[deviceId]) return;
    delete state.live[deviceId];
    // Turned off (the kill switch): records left behind go quietly; DeviceIndex lets its own lapse.
    if (!this.features.live) return;
    const view = this.liveView(deviceId);
    const held = reason === "idle" || reason === "cap" || reason === "replaced";
    const yourMove = held && view.mine ? this.heldYourMove(view.turn as Seat) : null;
    this.liveIntents.push({
      kind: "end",
      deviceId,
      code: state.code,
      playerId: this.livePlayer(deviceId),
      state: view,
      reason,
      ...(yourMove ? { yourMove } : {}),
    });
  }

  /** The "your move" a live table stood in for: the seat's, as the turn's push had it. */
  private heldYourMove(seat: Seat): YourTurnIntent {
    const info = this.state.seats[seat] as SeatInfo;
    return {
      kind: "your_turn",
      deviceId: info.deviceId as string,
      ...(info.playerId ? { playerId: info.playerId } : {}),
      seat,
      personName: (info.person as Person).name,
      tableName: this.state.name,
      code: this.state.code,
    };
  }

  /** The device's live table as it should look now. */
  private liveView(deviceId: string): LiveState {
    const { state } = this;
    const game = state.gameState as S;
    const marks = this.game.progress(game);
    return liveState({
      table: state.name,
      seats: state.seats.slice(0, marks.length),
      // Cat Tower's state is the shelves, as it always was; another game's adds its own count beside them.
      ...(this.game.progressKind === "shelf" ? { phases: marks } : { phases: [], pieces: marks, progressKind: this.game.progressKind }),
      controlled: this.controlledSeats(deviceId),
      turn: this.midGame() ? this.game.currentActor(game) : null,
      streak: null,
    });
  }

  private livePlayer(deviceId: string): string | null {
    return this.controlledSeats(deviceId).flatMap((seat) => this.state.seats[seat]?.playerId ?? [])[0] ?? null;
  }

  /** After a game change: every live table hears about a new turn, and goes when the round or game is over. */
  private liveAfterGame(from: Person | null): void {
    const { state } = this;
    if (!this.features.live) return;
    const game = state.gameState as S;
    if (this.game.phase(game) !== "playing") {
      for (const deviceId of Object.keys(state.live ?? {})) this.endLive(deviceId, "over");
      return;
    }
    const key = this.turnKey();
    if (key === state.liveTurn) return;
    state.liveTurn = key;
    const actor = this.game.currentActor(game) as Seat;
    for (const [deviceId, record] of Object.entries(state.live ?? {})) {
      record.movedAt = this.now();
      // Rung only when the move is this device's and nobody is at the table for it (§12.1).
      const mine = this.controlledSeats(deviceId).includes(actor) && this.seatPresence(actor) !== "awake";
      this.liveIntents.push({
        kind: "update",
        deviceId,
        code: state.code,
        playerId: this.livePlayer(deviceId),
        state: this.liveView(deviceId),
        ...(mine ? { alert: { to: ((state.seats[actor] as SeatInfo).person as Person).name, from: from?.name ?? null } } : {}),
      });
    }
  }

  drainRematch(): RematchIntent | null {
    const drained = this.rematchIntent;
    this.rematchIntent = null;
    return drained;
  }

  /** The new table is dealt: everyone here is told where it is. */
  rematchDealt(code: string): Outbound[] {
    this.state.rematch = { code };
    return [{ to: "all", message: { t: "rematch", code } }];
  }

  /** Dealing the new table failed: "Play again" may be asked again. */
  rematchFailed(): void {
    delete this.state.rematch;
  }

  /** Starts the game with the seats as they are: "Play again" deals at once (§10.4). */
  deal(): Outbound[] {
    const { state } = this;
    const playing = state.seats.flatMap((s, i) =>
      s.kind === "human" || s.kind === "bot" ? [{ seat: s, from: i }] : [],
    );
    const gameState = this.game.create(playing.length, this.newSeed(), state.options);

    // Move codes address seats by index, and compaction renumbers them. Codes
    // only exist for human seats, which are never dropped.
    const renumbered = new Map(playing.map((p, to) => [p.from, to]));
    for (const entry of Object.values(state.moveCodes)) {
      entry.seat = renumbered.get(entry.seat) as Seat;
    }
    state.seats = playing.map((p) => p.seat);
    state.gameState = gameState;
    state.status = "playing";
    state.seq += 1;
    this.touch();
    state.turnSeq = state.seq;
    // Timers first, so the deal's own snapshot carries the first turn's clock.
    this.afterGameChange();
    const out = this.snapshots();
    // Toy Tumble counts down at once when everyone is here (Start), or once they are (Play again).
    return [...out, ...this.tumbleAdvance()];
  }

  /** The players in the seats `deviceId` controls: whose unlocks a `setLook` from it may use. */
  lookPlayers(deviceId: string): string[] {
    const ids = this.controlledSeats(deviceId).flatMap((i) => {
      const playerId = this.state.seats[i]?.playerId;
      return playerId ? [playerId] : [];
    });
    return [...new Set(ids)];
  }

  /** Each connected device that speaks for `playerId`, and the person on it who is that player. */
  devicesFor(playerId: string): { deviceId: string; personId: string }[] {
    return Object.entries(this.state.devices).flatMap(([deviceId, device]) =>
      device.connected
        ? Object.entries(device.players ?? {})
            .filter(([, p]) => p === playerId)
            .map(([personId]) => ({ deviceId, personId }))
        : [],
    );
  }

  private look(): Look {
    return this.state.look ?? { rug: DEFAULT_RUG, back: DEFAULT_BACK };
  }

  snapshotFor(deviceId: string): Snapshot {
    const { state } = this;
    const controlled = this.controlledSeats(deviceId);
    const links = this.seatLinks();
    const seats: RoomView["seats"] = state.seats.map((s, i) => {
      const link = links[i];
      return {
        kind: s.kind,
        ...(s.person ? { person: s.person } : {}),
        yours: controlled.includes(i),
        presence: s.kind === "human" ? this.seatPresence(i) : null,
        ...(link ? { link } : {}),
        ...(s.left ? { left: true as const } : {}),
      };
    });
    return {
      t: "snapshot",
      protocol: PROTOCOL_VERSION,
      seq: state.seq,
      room: {
        code: state.code,
        name: state.name,
        status: state.status,
        youAreHost: deviceId === state.hostDeviceId,
        seats,
        ...this.gameFields(controlled, deviceId),
        ...(state.options ? { options: { ...state.options } as AnyGameOptions } : {}),
        ...(this.features.streaks ? { look: this.look() } : {}),
        ...(state.rematch?.code ? { rematch: state.rematch.code } : {}),
        ...(this.features.tv && this.screenShown() ? { screen: true as const } : {}),
        ...this.nearField(deviceId),
        ...(this.features.link ? { link: { ping: LINK_PING_MS, acks: [...(state.devices[deviceId]?.acks ?? [])] } } : {}),
        ...this.nudgeField(deviceId),
        ...this.retireField(deviceId),
      },
    };
  }

  /**
   * A snapshot's view of the game. Cat Tower's is under `game`, as it always was. Any other
   * game's is under the key of its own id, with `gameId` saying which and `game` null, so an app
   * never has to guess what it is decoding.
   */
  private gameFields(controlled: Seat[], deviceId: string): Pick<RoomView, "game" | "gameId" | "tiles" | "birdwatch" | "purrtrait" | "tumble"> {
    const { state } = this;
    const viewer = { drawerDevice: this.ownsDrawing(deviceId), easyOnly: this.kittens.has(deviceId) };
    const plain = state.gameState === null ? null : this.game.view(state.gameState, controlled, viewer);
    // A game with clocks leaves its view's `remainingMs` and `paused` to the room, which keeps the clock.
    const view = plain !== null && this.game.turnLimitMs ? { ...(plain as object), ...this.clockView() } : plain;
    if (state.game === DEFAULT_GAME) return { game: view as CatTowerView | null };
    // Toy Tumble's clock is real time: the server's own time lets a device with a wrong clock count down right.
    const seen = view !== null && state.game === "tumble" ? { ...(view as object), now: this.now() } : view;
    return { game: null, gameId: state.game as Exclude<GameId, "cat-tower">, ...(seen === null ? {} : { [state.game]: seen }) };
  }

  /** The turn clock as a view shows it: time left while it runs or is paused, null when the phase has none. */
  private clockView(): { remainingMs: number | null; paused: boolean } {
    const { turnEndsAt = null, pausedLeftMs = null } = this.state.timers;
    if (pausedLeftMs !== null) return { remainingMs: pausedLeftMs, paused: true };
    return { remainingMs: turnEndsAt === null ? null : Math.max(0, turnEndsAt - this.now()), paused: false };
  }

  /**
   * Keeps the turn clock in step with the screen: it stops when the screen is gone past its grace
   * and carries on, with the same time left, when it is back.
   */
  private syncClock(): void {
    const { timers, screenLeftAt } = this.state;
    if (this.state.status !== "playing" || !this.game.turnLimitMs) return;
    const now = this.now();
    if (this.screenShown()) {
      timers.pausedAt = null;
      if ((timers.pausedLeftMs ?? null) === null) return;
      timers.turnEndsAt = now + (timers.pausedLeftMs as number);
      timers.pausedLeftMs = null;
      return;
    }
    // The pause began when the grace ran out, however late the alarm that noticed.
    const at = screenLeftAt === undefined ? now : Math.min(now, screenLeftAt + this.devMs(SCREEN_GRACE_MS));
    // Carried across turns and phases while the screen stays away: the stall counts the whole absence.
    timers.pausedAt ??= at;
    const due = timers.turnEndsAt ?? null;
    // A deadline that passed before the screen went is the turn's to time out.
    if (due !== null && due > at) {
      // Never more than the phase's own limit: a turn that began within the grace has run less.
      timers.pausedLeftMs = Math.min(due - at, this.devMs(this.game.turnLimitMs(this.state.gameState as S) as number));
      timers.turnEndsAt = null;
    }
  }

  /** Starts the clock for a new turn or phase, or lets the running one be; clears it where there is none. */
  private startClock(): void {
    const { timers } = this.state;
    const limit = this.game.turnLimitMs?.(this.state.gameState as S) ?? null;
    if (limit === null) {
      this.stopClock(true);
      return;
    }
    const key = `${this.turnKey()}/${limit}`;
    if (timers.clockKey !== key) {
      timers.clockKey = key;
      const left = this.devMs(limit);
      if (this.screenShown()) {
        timers.turnEndsAt = this.now() + left;
        timers.pausedLeftMs = null;
        timers.pausedAt = null;
      } else {
        timers.turnEndsAt = null;
        timers.pausedLeftMs = left;
        timers.pausedAt ??= this.now();
      }
    }
    this.syncClock();
  }

  /** No clock now (a reveal, the end). `keepPause`: the stall keeps counting while the screen stays away. */
  private stopClock(keepPause: boolean): void {
    const { timers } = this.state;
    // Games without clocks keep their timers as they always were.
    if (timers.clockKey === undefined && timers.turnEndsAt === undefined) return;
    timers.turnEndsAt = null;
    timers.pausedLeftMs = null;
    if (!keepPause) timers.pausedAt = null;
    timers.clockKey = null;
  }

  /** A game event as the room sends it: Cat Tower's as `game`, any other game's under its own id. */
  private gameEvent(event: unknown): RoomEvent {
    return this.state.game === DEFAULT_GAME
      ? { kind: "game", event: event as GameEvent }
      : ({ kind: this.state.game, event } as RoomEvent);
  }

  /** Links are watched while a game is on with the feature on. */
  private linkWatched(): boolean {
    return this.features.link === true && this.state.status === "playing";
  }

  /** Each seat's link now; all null unless watched (and for every seat but a human's). */
  private seatLinks(): (SeatLink | null)[] {
    const now = this.now();
    const devices = Object.keys(this.state.devices);
    return this.state.seats.map((s, i) =>
      this.linkWatched() && s.kind === "human" ? this.link.seat(devices.filter((id) => this.controls(id, i)), now) : null,
    );
  }

  /** A `{t:"link"}` to every connected device (but `exclude`) when a seat's link changed since the last one. */
  private linkCheck(exclude?: string): Outbound[] {
    if (!this.features.link) return [];
    const seats = this.seatLinks();
    if (!this.link.show(seats)) return [];
    return Object.entries(this.state.devices)
      .filter(([id, device]) => device.connected && id !== exclude)
      .map(([id]) => ({ to: id, message: { t: "link", seats } }));
  }

  /** Seats of every player the device speaks for, plus seats with no player that the device holds. */
  controlledSeats(deviceId: string): Seat[] {
    const out: Seat[] = [];
    this.state.seats.forEach((_, i) => {
      if (this.controls(deviceId, i)) out.push(i);
    });
    return out;
  }

  /**
   * The seats the device controls, and those it held before a House Cat took them over: whose
   * table this is on the device's lists. The same as `controlledSeats` at a table nobody left.
   */
  heldSeats(deviceId: string): Seat[] {
    return this.state.seats.flatMap((s, i) => (this.controls(deviceId, i) || (s.left === true && this.heldBy(deviceId, s)) ? [i] : []));
  }

  private controls(deviceId: string, seat: Seat): boolean {
    // Callers have bounds-checked the seat.
    const s = this.state.seats[seat] as SeatInfo;
    // A House Cat that took over a seat keeps who sat there, but plays it alone. A seat whose
    // person the host removed is nobody's from then on, on any device (design §10.2).
    return s.kind !== "bot" && !this.removedSeat(s) && this.heldBy(deviceId, s);
  }

  private heldBy(deviceId: string, s: SeatInfo): boolean {
    if (s.playerId === undefined) return s.deviceId === deviceId;
    return Object.values(this.state.devices[deviceId]?.players ?? {}).includes(s.playerId);
  }

  /** The best presence among the devices that control the seat; away when none has been seen. */
  private seatPresence(seat: Seat): Presence {
    let best: Presence | null = null;
    for (const [id, device] of Object.entries(this.state.devices)) {
      if (!this.controls(id, seat)) continue;
      if (best === null || PRESENCE_RANK[device.presence] > PRESENCE_RANK[best]) best = device.presence;
    }
    return best ?? "away";
  }

  private dispatch(deviceId: string, msg: ClientMessage, unlocks: Unlocks, socket: string): Outbound[] {
    // A screen only watches: it has no seat, no say, and no aim of its own. It may ask for Toy
    // Tumble's boxes (an empty `tumble` batch), which `tumbleInput` answers.
    const asksBoxes = msg.t === "tumble" && msg.ev.length === 0;
    if (this.isScreen(deviceId) && msg.t !== "ping" && msg.t !== "presence" && msg.t !== "link" && !asksBoxes) {
      return [this.fail(deviceId, "not_allowed")];
    }
    // A same-room table has no way in from elsewhere and no bots (design §5.1, ruling 14).
    if (this.sameRoom() && (SAME_ROOM_REFUSED.has(msg.t) || (msg.t === "configure" && msg.kind === "bot"))) {
      return [this.fail(deviceId, "not_allowed")];
    }
    switch (msg.t) {
      case "rematch":
        return this.features.streaks ? this.rematch(deviceId) : [this.fail(deviceId, "bad_message")];
      case "setLook":
        return this.features.streaks ? this.setLook(deviceId, msg, unlocks) : [this.fail(deviceId, "bad_message")];
      case "claim":
        return this.claim(deviceId, msg.seat, msg.person);
      case "configure":
        return this.configure(deviceId, msg.seat, msg.kind);
      case "start":
        return this.start(deviceId);
      case "leave":
        return this.leave(deviceId, msg.seat);
      case "moveSeat":
        return this.moveSeat(deviceId, msg.seat);
      case "claimMove":
        return this.claimMove(deviceId, msg.code);
      case "act":
        return this.act(deviceId, msg.seat, msg.action, msg.id);
      case "ping":
        // The Durable Object answers pings itself; one that gets here still gets its pong.
        return [{ to: deviceId, message: { t: "pong" } }];
      case "link":
        this.link.report(deviceId, msg.state === "weak");
        return this.linkCheck();
      case "presence":
        return this.presence(deviceId, msg.state);
      case "rename":
        return this.rename(deviceId, msg.name);
      case "renameSeat":
        return this.renameSeat(deviceId, msg.seat, msg.name);
      case "setOptions":
        return this.setOptions(deviceId, msg.options);
      case "swapSeats":
        return this.swapSeats(deviceId, msg.seats);
      case "nudge":
        return this.features.nudge ? this.nudge(deviceId, msg.seat) : [this.fail(deviceId, "bad_message")];
      case "retire":
        return this.retire(deviceId, msg.seat);
      case "aim":
        return this.features.tv ? this.aim(deviceId, msg.seat, msg.aim) : [this.fail(deviceId, "bad_message")];
      case "ink":
        return this.ink(deviceId, msg);
      case "remove":
        return this.remove(deviceId, msg.seat);
      case "tumble":
        return this.isTumble() ? this.tumbleInput(deviceId, socket, msg) : [this.fail(deviceId, "bad_message")];
      default:
        return [this.fail(deviceId, "bad_message")];
    }
  }

  /**
   * Where the acting player is pointing, passed on to every other connected device. Not state: no
   * seq, no save. Anything that isn't a live, allowed, unhurried aim by the acting seat is dropped.
   */
  private aim(deviceId: string, seat: Seat, aim: GameAim | undefined): Outbound[] {
    const game = this.state.gameState;
    if (!this.midGame() || game === null || this.actor() !== seat || !this.controls(deviceId, seat)) return [];
    if (aim !== undefined && !this.game.aimAllowed(game, seat, aim)) return [];
    const now = this.now();
    const recent = (this.aimTimes.get(deviceId) ?? []).filter((at) => at > now - AIM_WINDOW_MS);
    const key = `${deviceId}/${seat}`;
    if (recent.length >= AIM_PER_SECOND) {
      this.aimTimes.set(deviceId, recent);
      // A clear is never left stuck: one over the limit still goes, but only to undo an aim.
      if (aim !== undefined || this.lastWasAim.get(key) !== true) return [];
    } else {
      this.aimTimes.set(deviceId, [...recent, now]);
    }
    this.lastWasAim.set(key, aim !== undefined);
    const message: ServerMessage = aim === undefined ? { t: "aim", seat } : { t: "aim", seat, aim };
    return Object.entries(this.state.devices)
      .filter(([id, device]) => device.connected && id !== deviceId)
      .map(([id]) => ({ to: id, message }));
  }

  /**
   * The drawer's strokes (design §6), passed on as they came to the game's audience (Purrtrait:
   * the screen and the drawer's own device; the Durable Object skips the socket that sent them),
   * and kept in memory for a screen that joins late. Not state: no seq, no save. Ink from anyone
   * but the turn's device, for another turn, or over the rate is dropped, as aim is.
   */
  private ink(deviceId: string, msg: Extract<ClientMessage, { t: "ink" }>): Outbound[] {
    const relay = this.inkStream;
    if (relay === null) return [this.fail(deviceId, "not_allowed")];
    const rules = this.game.stream as LiveRules<S>;
    const { seat, turn, ops } = msg;
    const owner = this.turnDevice();
    // The key is null unless someone is drawing, so a string never matches it then.
    if (turn !== relay.key || this.actor() !== seat || !this.controls(deviceId, seat)) return [];
    if (owner !== null && owner !== deviceId) return [];
    const restarts = rules.wipes(ops);
    if (!relay.admit(deviceId, { restarts, last: msg.last === true })) return [];
    // Null: the room lost the drawing (a rebuild), and only a batch that clears first can stand in for it.
    const base = relay.base(restarts);
    if (base === null) return [];
    const checked = rules.check(ops, base);
    if (!checked.ok) {
      if (!checked.full) return [this.fail(deviceId, "bad_message")];
      if (this.inkFullTold === turn) return [];
      this.inkFullTold = turn;
      return [this.fail(deviceId, "easel_full")];
    }
    relay.record(ops, checked.tally);
    const connected = Object.entries(this.state.devices).filter(([, device]) => device.connected).map(([id]) => id);
    const audience = rules.audience === "all" ? connected : [...connected.filter((id) => this.isScreen(id)), deviceId];
    const out = relay.fanOut(audience, { t: "ink", seat, turn, ops });
    if (owner !== null) return out;
    // A pick the clock made left the turn to whichever device drew first: the seat's other
    // devices lose the word now, so every device gets its snapshot.
    this.state.drawerDevice = { turn: this.turnKey(), deviceId };
    this.state.seq += 1;
    return [...out, ...this.snapshots()];
  }

  private claim(deviceId: string, seat: Seat, person: Person): Outbound[] {
    const target = this.state.seats[seat];
    if (this.state.status !== "lobby") return [this.fail(deviceId, "not_lobby")];
    if (!target) return [this.fail(deviceId, "bad_seat")];
    // A person takes over a House Cat's seat (a first table's cat holds it for whoever comes).
    if (target.kind !== "open" && target.kind !== "bot") return [this.fail(deviceId, "seat_taken")];
    // One box per device in Toy Tumble: it is played with both hands (§5.1).
    if (this.isTumble() && this.controlledSeats(deviceId).length > 0) return [this.fail(deviceId, "not_allowed")];
    const playerId = this.state.devices[deviceId]?.players?.[person.id];
    // Removed by the host: not from this device, nor as this player from any other.
    if (this.isRemoved(deviceId) || (playerId !== undefined && this.state.removed?.players.includes(playerId))) return [this.fail(deviceId, "removed")];
    if (this.state.seats.some((s) => s.person?.id === person.id || (playerId && s.playerId === playerId))) {
      return [this.fail(deviceId, "person_seated")];
    }
    this.state.seats[seat] = { kind: "human", person, deviceId, ...(playerId ? { playerId } : {}) };
    // A table made on a TV has no host: the first phone to sit is it.
    if (this.state.hostDeviceId === "") this.state.hostDeviceId = deviceId;
    return this.changed();
  }

  // MARK: nudges

  /** The seat a device nudges as: its first seat still in the game (null: none). */
  private nudger(deviceId: string): Seat | null {
    const out = this.outSeats();
    return this.controlledSeats(deviceId).find((seat) => out[seat] !== true) ?? null;
  }

  /** When the current turn began; an older room's (no record) counts from its last activity. */
  private turnStartedAt(): number {
    const { turnAt } = this.state;
    return turnAt && turnAt.turn === this.turnKey() ? turnAt.at : this.state.lastActivity;
  }

  /** Whether `from` may nudge this turn now: already did, or how long until it may (0: now). */
  private nudgeState(from: Seat, now: number): { sent: boolean; wait: number } {
    const last = this.state.nudges?.[String(from)];
    if (last?.turn === this.turnKey()) return { sent: true, wait: 0 };
    const ready = Math.max(
      this.turnStartedAt() + this.devMs(NUDGE_AFTER_MS),
      last ? last.at + this.devMs(NUDGE_EVERY_MS) : -Infinity,
    );
    return { sent: false, wait: Math.max(0, Math.ceil(ready - now)) };
  }

  /**
   * The seat this device could nudge now: mid-round, the move with a person on another phone
   * (never a bot, never one of this device's seats), and this device still in the game.
   */
  private nudgeTarget(deviceId: string): { seat: Seat; from: Seat } | null {
    const { state } = this;
    // Nobody nudges or retires at a same-room table: everyone is in the room (ruling 14).
    if (!this.midGame() || this.sameRoom()) return null;
    const seat = this.actor();
    if (seat === null || state.seats[seat]?.kind !== "human" || this.controls(deviceId, seat)) return null;
    const from = this.nudger(deviceId);
    return from === null ? null : { seat, from };
  }

  /** A snapshot's `nudge` for this device (`NUDGE` on): absent when there's nobody to nudge. */
  private nudgeField(deviceId: string): { nudge?: NudgeView } {
    if (!this.features.nudge) return {};
    const target = this.nudgeTarget(deviceId);
    if (!target) return {};
    return { nudge: { seat: target.seat, ...this.nudgeState(target.from, this.now()) } };
  }

  /**
   * Nudges the person whose move it is (`NUDGE`): once per turn per nudging seat, not before the
   * turn is `NUDGE_AFTER_MS` old, and `NUDGE_EVERY_MS` after that seat's last nudge here. Their
   * devices at the table get `nudged` (the app shows it); anyone not at the table gets a push.
   */
  private nudge(deviceId: string, seat: Seat): Outbound[] {
    const { state } = this;
    if (!this.midGame()) return [this.fail(deviceId, "not_playing")];
    const target = state.seats[seat];
    if (!target || target.kind !== "human" || this.controls(deviceId, seat)) return [this.fail(deviceId, "bad_seat")];
    const from = this.nudger(deviceId);
    if (from === null) return [this.fail(deviceId, "not_seated")];
    if (this.actor() !== seat) return [this.fail(deviceId, "not_their_turn")];
    const now = this.now();
    const ready = this.nudgeState(from, now);
    if (ready.sent || ready.wait > 0) return [this.fail(deviceId, "too_soon")];
    state.nudges = { ...state.nudges, [String(from)]: { turn: this.turnKey(), at: now } };
    const out: Outbound[] = [{ to: deviceId, message: { t: "nudgeSent", seat } }];
    for (const [id, device] of Object.entries(state.devices)) {
      if (device.connected && this.controls(id, seat)) out.push({ to: id, message: { t: "nudged", seat, from } });
    }
    const sender = state.seats[from] as SeatInfo;
    // Someone at the table sees it there; a push would only say it twice.
    if (this.seatPresence(seat) !== "awake" && target.playerId) {
      const person = sender.person as Person;
      this.nudgeIntents.push({
        playerId: target.playerId,
        seat,
        personName: (target.person as Person).name,
        tableName: state.name,
        code: state.code,
        from: { name: person.name, cat: person.cat },
        fromPlayer: sender.playerId ?? null,
      });
    }
    return out;
  }

  // MARK: retiring a stalled seat

  /** When the move has waited since: the current turn's start mid-round, else null. */
  waitingSince(): number | null {
    return this.midGame() && this.actor() !== null ? this.turnStartedAt() : null;
  }

  /** Ms until the current turn's seat may be retired (0: now). */
  private retireWait(now: number): number {
    return Math.max(0, Math.ceil(this.turnStartedAt() + this.devMs(RETIRE_AFTER_MS) - now));
  }

  /** A snapshot's `retire` for this device: the stalled seat it may retire, and how long until it may. */
  private retireField(deviceId: string): { retire?: RetireView } {
    const target = this.nudgeTarget(deviceId);
    return target ? { retire: { seat: target.seat, wait: this.retireWait(this.now()) } } : {};
  }

  /**
   * The seat holding the move when someone could retire it: a person's, with a device at the
   * table that doesn't control it and still has a seat in the game.
   */
  private stalledSeat(): Seat | null {
    const { state } = this;
    if (!this.midGame() || this.sameRoom()) return null;
    const seat = this.actor();
    if (seat === null || state.seats[seat]?.kind !== "human") return null;
    const other = Object.keys(state.devices).some((id) => !this.controls(id, seat) && this.nudger(id) !== null);
    return other ? seat : null;
  }

  /** When the current turn's holder should be warned; null with nobody to warn, or once warned. */
  private retireWarningAt(): number | null {
    if (this.stalledSeat() === null || this.state.retireWarned === this.turnKey()) return null;
    return this.turnStartedAt() + this.devMs(RETIRE_AFTER_MS - RETIRE_WARNING_MS);
  }

  /** Once per turn, a day before the seat becomes retirable: a push to its holder. */
  private warnStalled(): void {
    const at = this.retireWarningAt();
    if (at === null || at > this.now()) return;
    const { state } = this;
    const seat = this.stalledSeat() as Seat;
    const holder = state.seats[seat] as SeatInfo;
    state.retireWarned = this.turnKey();
    if (!holder.playerId) return;
    this.retireIntents.push({
      kind: "soon",
      playerId: holder.playerId,
      seat,
      personName: (holder.person as Person).name,
      tableName: state.name,
      code: state.code,
    });
  }

  /**
   * Retires a stalled seat: once the move has waited `RETIRE_AFTER_MS` on a person, anyone else
   * still in the game (on another phone) forfeits that seat for them, under the forfeit's own
   * rules (§5.13): out for the rest of the game, last place, the streak reports. One tap, no
   * vote: a vote would stall again on the next slow person. The holder is told by push.
   */
  private retire(deviceId: string, seat: Seat): Outbound[] {
    const { state } = this;
    if (!this.midGame()) return [this.fail(deviceId, "not_playing")];
    const target = state.seats[seat];
    if (!target || target.kind !== "human" || this.controls(deviceId, seat)) return [this.fail(deviceId, "bad_seat")];
    const from = this.nudger(deviceId);
    if (from === null) return [this.fail(deviceId, "not_seated")];
    if (this.actor() !== seat) return [this.fail(deviceId, "not_their_turn")];
    if (this.retireWait(this.now()) > 0) return [this.fail(deviceId, "too_soon")];
    // The seat on the move is in the game, so its forfeit is never refused.
    const applied = this.leaveGame(seat) as { out: Outbound[] };
    const sender = state.seats[from] as SeatInfo;
    if (target.playerId) {
      const person = sender.person as Person;
      this.retireIntents.push({
        kind: "done",
        playerId: target.playerId,
        seat,
        personName: (target.person as Person).name,
        tableName: state.name,
        code: state.code,
        from: { name: person.name, cat: person.cat },
        fromPlayer: sender.playerId ?? null,
      });
    }
    this.touch();
    const woke = this.wake(deviceId);
    this.afterGameChange();
    return [...applied.out, ...woke, ...this.snapshots()];
  }

  /**
   * Whether `deviceId` may rename now: at most `RENAMES_PER_WINDOW` renames (the table's and its
   * seats' together) every `RENAME_WINDOW_MS`. Counts the one being asked for.
   */
  private renameAllowed(deviceId: string): boolean {
    const now = this.now();
    const prior = this.state.renames?.[deviceId];
    const window = prior && now - prior.windowStart < RENAME_WINDOW_MS ? prior : { count: 0, windowStart: now };
    if (window.count >= RENAMES_PER_WINDOW) return false;
    this.state.renames = { ...this.state.renames, [deviceId]: { count: window.count + 1, windowStart: window.windowStart } };
    return true;
  }

  /**
   * The host, or any phone holding a seat, names the table in the lobby. Once the game has
   * started the name is frozen: it is on every phone and in push text, so it can't be changed
   * under the people playing.
   */
  private rename(deviceId: string, name: string): Outbound[] {
    const { state } = this;
    if (state.status === "over") return [this.fail(deviceId, "game_over")];
    if (state.status !== "lobby") return [this.fail(deviceId, "in_game")];
    if (deviceId !== state.hostDeviceId && this.controlledSeats(deviceId).length === 0) {
      return [this.fail(deviceId, "not_seated")];
    }
    if (name === state.name) return [];
    if (!this.renameAllowed(deviceId)) return [this.fail(deviceId, "too_soon")];
    state.name = name;
    return this.changed();
  }

  /**
   * Renames the person in one of the device's seats, in the lobby only (names are frozen once
   * the game has started), so every phone at the table sees the new name in its next snapshot.
   */
  private renameSeat(deviceId: string, seat: Seat, name: string): Outbound[] {
    if (this.state.status === "over") return [this.fail(deviceId, "game_over")];
    if (this.state.status !== "lobby") return [this.fail(deviceId, "in_game")];
    const target = this.state.seats[seat];
    if (!target) return [this.fail(deviceId, "bad_seat")];
    if (!this.controls(deviceId, seat) || !target.person) return [this.fail(deviceId, "not_your_seat")];
    if (target.person.name === name) return [];
    if (!this.renameAllowed(deviceId)) return [this.fail(deviceId, "too_soon")];
    target.person = { ...target.person, name };
    return this.changed();
  }

  /** The host sets the table's options in the lobby (Birdwatch's rule set); the game's parser has checked them. */
  private setOptions(deviceId: string, options: AnyGameOptions): Outbound[] {
    const { state } = this;
    if (state.status !== "lobby") return [this.fail(deviceId, "not_lobby")];
    if (deviceId !== state.hostDeviceId) return [this.fail(deviceId, "not_allowed")];
    if (JSON.stringify(options) === JSON.stringify(state.options)) return [];
    state.options = { ...options };
    return this.changed();
  }

  /**
   * The host swaps two seats in the lobby, whatever is in them, to choose teams: teams follow
   * seat order (Birdwatch). A move code for either seat goes with it.
   */
  private swapSeats(deviceId: string, [a, b]: [Seat, Seat]): Outbound[] {
    const { seats } = this.state;
    if (this.state.status !== "lobby") return [this.fail(deviceId, "not_lobby")];
    if (deviceId !== this.state.hostDeviceId) return [this.fail(deviceId, "not_allowed")];
    const [first, second] = [seats[a], seats[b]];
    if (a === b || !first || !second) return [this.fail(deviceId, "bad_seat")];
    seats[a] = second;
    seats[b] = first;
    for (const entry of Object.values(this.state.moveCodes)) {
      if (entry.seat === a) entry.seat = b;
      else if (entry.seat === b) entry.seat = a;
    }
    return this.changed();
  }

  private configure(deviceId: string, seat: Seat, kind: "open" | "bot" | "closed"): Outbound[] {
    const target = this.state.seats[seat];
    if (this.state.status !== "lobby") return [this.fail(deviceId, "not_lobby")];
    if (this.controlledSeats(deviceId).length === 0) return [this.fail(deviceId, "not_seated")];
    if (!target) return [this.fail(deviceId, "bad_seat")];
    if (target.kind === "human") return [this.fail(deviceId, "seat_taken")];
    this.state.seats[seat] = kind === "bot" ? { kind: "bot", botLevel: "house" } : { kind };
    return this.changed();
  }

  private start(deviceId: string): Outbound[] {
    const { state } = this;
    if (state.status !== "lobby") return [this.fail(deviceId, "not_lobby")];
    if (this.controlledSeats(deviceId).length === 0) return [this.fail(deviceId, "not_seated")];
    // A same-room table's open seats wait for phones that may never scan: the start drops them (ruling 17).
    if (!this.sameRoom() && state.seats.some((s) => s.kind === "open")) return [this.fail(deviceId, "seats_open")];
    const playing = state.seats.flatMap((s, i) =>
      s.kind === "human" || s.kind === "bot" ? [{ seat: s, from: i }] : [],
    );
    if (playing.length < this.game.minSeats) return [this.fail(deviceId, "not_enough_players")];
    // The TV is the easel: no game starts without it.
    if (this.sameRoom() && !this.screenShown()) return [this.fail(deviceId, "no_screen")];
    // A real-time game starts with everyone there (§5.1).
    if (this.isTumble() && state.seats.some((s, i) => s.kind === "human" && !this.seatConnected(i))) {
      return [this.fail(deviceId, "not_connected")];
    }
    return this.deal();
  }

  /** Anyone seated changes the table's rug or card back, from their own unlocks (§9.4, §17). */
  private setLook(deviceId: string, msg: { rug?: string; back?: string }, unlocks: Unlocks): Outbound[] {
    const seats = this.controlledSeats(deviceId);
    if (seats.length === 0) return [this.fail(deviceId, "not_seated")];
    const now = this.now();
    const last = this.state.lookChangedAt?.[deviceId];
    if (last !== undefined && now - last < LOOK_EVERY_MS) return [this.fail(deviceId, "too_soon")];
    const rugOk = msg.rug === undefined || msg.rug === DEFAULT_RUG || unlocks.rugs.includes(msg.rug);
    const backOk = msg.back === undefined || msg.back === DEFAULT_BACK || unlocks.backs.includes(msg.back);
    if (!rugOk || !backOk) return [this.fail(deviceId, "not_unlocked")];
    const look = { rug: msg.rug ?? this.look().rug, back: msg.back ?? this.look().back };
    this.state.look = look;
    this.state.lookChangedAt = { ...this.state.lookChangedAt, [deviceId]: now };
    return this.broadcast(() => ({ kind: "look", seat: seats[0] as Seat, ...look }));
  }

  /** "Play again" (§10.4): once the game is over, once per room, from anyone seated. */
  private rematch(deviceId: string): Outbound[] {
    const { state } = this;
    if (state.status !== "over") return [this.fail(deviceId, "not_over")];
    if (this.controlledSeats(deviceId).length === 0) return [this.fail(deviceId, "not_seated")];
    if (state.rematch) {
      const { code } = state.rematch;
      return code ? [{ to: deviceId, message: { t: "rematch", code } }] : [];
    }
    // The game was turned off since this table was dealt: it plays on to the end, and no new one is dealt.
    if (state.game !== DEFAULT_GAME && !this.features.games?.includes(state.game)) return [this.fail(deviceId, "game_off")];
    // The first seat rotates: everyone moves one on. A seat a House Cat took over is a plain one now.
    const seats = [...state.seats.slice(1), ...state.seats.slice(0, 1)]
      // A seat its host removed stays out of the new table (design §10.2).
      .filter((s) => !this.removedSeat(s))
      .map((s): SeatInfo => (s.left ? { kind: "bot", botLevel: "house" } : { ...s }));
    if (seats.length < this.game.minSeats) return [this.fail(deviceId, "not_enough_players")];
    state.rematch = { code: null };
    this.rematchIntent = {
      name: state.name,
      look: this.look(),
      seats,
      hostDeviceId: this.rematchHost(deviceId),
      ...(state.screens?.length ? { screens: [...state.screens] } : {}),
      ...this.rematchMembers(),
      ...(state.removed ? { removed: { devices: [...state.removed.devices], players: [...state.removed.players] } } : {}),
      ...(state.options ? { options: { ...state.options } } : {}),
      // The same game again. Cat Tower's intent is as it always was.
      ...(state.game === DEFAULT_GAME ? {} : { game: state.game }),
    };
    return [];
  }

  /**
   * Who hosts the table Play again deals. Elsewhere it's whoever tapped it. At a same-room table the
   * host can remove a player, so a tap never hands that on: the host stays while a seat they hold is
   * dealt again; otherwise ruling 11's handoff picks the next person's seat in seat order after the
   * host's (or from the first seat), whose own device holds it. With no such seat, the one who tapped.
   */
  private rematchHost(deviceId: string): string {
    const { state } = this;
    if (!this.sameRoom()) return deviceId;
    const host = state.hostDeviceId;
    // `controls` leaves out removed seats and House Cats, which Play again doesn't deal as people.
    if (state.seats.some((s, i) => s.kind === "human" && this.controls(host, i))) return host;
    const n = state.seats.length;
    // After the seat the host's device claimed; with none, from the first seat.
    const first = state.seats.findIndex((s) => s.deviceId === host) + 1;
    const held = state.seats.flatMap((s, i) => (s.kind === "human" && this.controls(s.deviceId as string, i) ? [i] : []));
    const next = held.map((i) => ({ i, d: (i - first + n) % n })).sort((x, y) => x.d - y.d)[0];
    return next === undefined ? deviceId : ((state.seats[next.i] as SeatInfo).deviceId as string);
  }

  /** A same-room table's members, for the table Play again deals: every device here but its screens. */
  private rematchMembers(): Pick<RematchIntent, "members"> {
    if (!this.sameRoom()) return {};
    // Every seat's device has been here, so it is among them; so is the device asking.
    const ids = new Set([...Object.keys(this.state.devices), ...(this.state.members ?? [])]);
    return { members: [...ids].filter((id) => !this.isScreen(id) && !this.turnedAway(id)) };
  }

  /** Four uint32 words from the room's rng, which is crypto-backed in production. */
  private newSeed(): Seed {
    const word = () => Math.floor(this.rng() * UINT32_RANGE);
    return [word(), word(), word(), word()];
  }

  private leave(deviceId: string, seat: Seat): Outbound[] {
    const target = this.state.seats[seat];
    if (this.state.status !== "lobby") return [this.fail(deviceId, "in_game")];
    if (!target) return [this.fail(deviceId, "bad_seat")];
    if (!this.controls(deviceId, seat)) return [this.fail(deviceId, "not_your_seat")];
    this.state.seats[seat] = { kind: "open" };
    this.dropMoveCodes((entry) => entry.seat === seat);
    this.handHost(seat);
    return this.changed();
  }

  /**
   * The host removes a person at a same-room table (design §10.2, ruling 10): a joiner who
   * shouldn't be there. In the lobby the seat opens; in a game it leaves for good (the game's
   * forfeit: a drawer mid-turn misses with "left"), and once over it only stays out of Play again.
   * The seat's player, and each device of the seat's that holds no other seat still in, go on
   * `removed` and are refused from then on. The host's own seats are not theirs to remove.
   */
  private remove(deviceId: string, seat: Seat): Outbound[] {
    const { state } = this;
    if (!this.sameRoom() || deviceId !== state.hostDeviceId) return [this.fail(deviceId, "not_allowed")];
    const target = state.seats[seat];
    if (!target || target.kind !== "human" || this.controls(deviceId, seat)) return [this.fail(deviceId, "bad_seat")];
    // The devices that hold the seat now, and the one that claimed it, even while it isn't here,
    // unless they keep another seat (`turnedAway`'s rule).
    const holders = new Set([...Object.keys(state.devices).filter((id) => this.controls(id, seat)), target.deviceId].filter((id) => id !== undefined));
    const devices = [...holders].filter((id) => id !== state.hostDeviceId && !this.keepsSeat(id, state.devices[id]?.players ?? {}, seat));
    const prior = state.removed ?? { devices: [], players: [] };
    state.removed = {
      devices: [...new Set([...prior.devices, ...devices])],
      players: [...new Set([...prior.players, ...(target.playerId === undefined ? [] : [target.playerId])])],
    };
    // Gone at once: it hears nothing more, and the Durable Object closes its sockets.
    const out: Outbound[] = [];
    for (const id of devices) {
      out.push(...this.disconnect(id));
      delete state.devices[id];
    }
    // A same-room table has no move codes to drop: it refuses `moveSeat`.
    if (state.status === "lobby") {
      state.seats[seat] = { kind: "open" };
      this.handHost(seat);
      return [...out, ...this.changed()];
    }
    if (state.status === "playing" && this.outSeats()[seat] !== true) {
      // The seat is still in the game, so its forfeit is never refused.
      const applied = this.leaveGame(seat) as { out: Outbound[] };
      this.handHost(seat);
      this.touch();
      this.afterGameChange();
      return [...out, ...applied.out, ...this.snapshots()];
    }
    return [...out, ...this.changed()];
  }

  /** The seats still in: a person's, in the lobby or not out of the game, and not removed by the host. */
  private inSeats(): Seat[] {
    const out = this.outSeats();
    return this.state.seats.flatMap((s, i) => (s.kind === "human" && out[i] !== true && !this.removedSeat(s) ? [i] : []));
  }

  /**
   * At a same-room table the host is whoever can remove a player (ruling 11): when the host holds
   * no seat still in once `from` has gone, the role passes to the device of the next seat in seat
   * order after it that is still in. With nobody seated there is no host, and the next phone to
   * sit is it, as at a table a TV made.
   */
  private handHost(from: Seat): void {
    const { state } = this;
    if (!this.sameRoom() || state.hostDeviceId === "") return;
    const inSeat = this.inSeats();
    if (inSeat.some((i) => this.controls(state.hostDeviceId, i))) return;
    const n = state.seats.length;
    const next = inSeat.map((i) => ({ i, d: (i - from + n) % n })).sort((x, y) => x.d - y.d)[0];
    // A person's seat always has the device that claimed it, or that it was moved to.
    state.hostDeviceId = next === undefined ? "" : ((state.seats[next.i] as SeatInfo).deviceId as string);
  }

  private moveSeat(deviceId: string, seat: Seat): Outbound[] {
    if (this.state.status === "over") return [this.fail(deviceId, "game_over")];
    const target = this.state.seats[seat];
    if (!target) return [this.fail(deviceId, "bad_seat")];
    if (!this.controls(deviceId, seat)) return [this.fail(deviceId, "not_your_seat")];

    const now = this.now();
    // One live code per seat; expired ones are pruned as we go.
    this.dropMoveCodes((entry) => entry.seat === seat || entry.expires <= now);
    let code = newMoveCode(this.rng);
    while (this.state.moveCodes[code]) code = newMoveCode(this.rng);
    this.state.moveCodes[code] = { seat, expires: now + MOVE_CODE_TTL_MS };
    // The code reaches only the sender and no other device's view changes,
    // so this is not a state-changing message: seq stays put.
    return [{ to: deviceId, message: { t: "moveCode", seat, code } }];
  }

  private claimMove(deviceId: string, code: string): Outbound[] {
    const { state } = this;
    if (state.status === "over") return [this.fail(deviceId, "game_over")];

    const now = this.now();
    const prior = state.moveFailures[deviceId];
    const failures = prior && now - prior.windowStart < MOVE_FAILURE_WINDOW_MS ? prior : undefined;
    if (failures && failures.count >= MAX_MOVE_FAILURES) {
      return [this.fail(deviceId, "too_many_attempts")];
    }

    const entry = state.moveCodes[code];
    if (!entry || entry.expires <= now) {
      delete state.moveCodes[code];
      state.moveFailures[deviceId] = {
        count: (failures?.count ?? 0) + 1,
        windowStart: failures?.windowStart ?? now,
      };
      return [this.fail(deviceId, "bad_code")];
    }

    // One box per device in Toy Tumble: a device holding a seat can't take another.
    if (this.isTumble() && this.controlledSeats(deviceId).length > 0) return [this.fail(deviceId, "not_allowed")];
    // The seat goes to this device, whoever it speaks for.
    const moved = state.seats[entry.seat] as SeatInfo;
    moved.deviceId = deviceId;
    delete moved.playerId;
    delete state.moveCodes[code];
    return this.changed();
  }

  private dropMoveCodes(drop: (entry: { seat: Seat; expires: number }) => boolean): void {
    for (const [code, entry] of Object.entries(this.state.moveCodes)) {
      if (drop(entry)) delete this.state.moveCodes[code];
    }
  }

  private act(deviceId: string, seat: Seat, action: GameAction, id?: string): Outbound[] {
    // The room's own actions (a clock running out) are never a client's.
    if (this.game.isRoomOnly?.(action)) return [this.fail(deviceId, "not_allowed")];
    const device = this.state.devices[deviceId];
    // Sent again after a reconnect, already applied: the snapshot says so.
    if (id !== undefined && device?.acks?.includes(id)) return [{ to: deviceId, message: this.snapshotFor(deviceId) }];
    if (!this.controlledSeats(deviceId).includes(seat)) return [this.fail(deviceId, "not_your_seat")];
    if (this.state.status !== "playing") return [this.fail(deviceId, "not_playing")];
    const turn = this.turnKey();
    // Who is connected is the room's to know, so Toy Tumble's Play without is the room's to do.
    if (this.isTumble() && JSON.stringify(action) === PLAY_WITHOUT) return this.playWithout(deviceId);
    // In a game with ink, the drawing turn belongs to one device (design §10.2): another device of
    // the drawer's may still leave the game for the seat, but not act for it.
    const owner = this.turnDevice();
    const forfeit = this.isForfeit(action);
    const forActor = seat === this.actor() && !forfeit;
    if (owner !== null && owner !== deviceId && forActor) return [this.fail(deviceId, "not_allowed")];
    const applied = forfeit ? this.leaveGame(seat) : this.applyGame(seat, action, { easyOnly: this.kittens.has(deviceId) });
    if ("error" in applied) return [this.fail(deviceId, applied.error)];
    if (forfeit) this.handHost(seat);
    if (forActor && owner === null && this.game.stream) this.state.drawerDevice = { turn, deviceId };
    if (id !== undefined && device) device.acks = [...(device.acks ?? []), id].slice(-ACKS_KEPT);
    const mover = this.state.seats[seat]?.playerId;
    const ended = this.game.endsTurn(action, applied.events, seat);
    if (mover && ended) this.turnBy = mover;
    if (ended) this.movedBy = (this.state.seats[seat] as SeatInfo).person as Person;
    this.dismissPushed(deviceId, seat, turn);
    this.touch();
    // Acting proves the device is in use, whatever it last reported.
    const woke = this.wake(deviceId);
    this.afterGameChange();
    if (this.isTumble() && this.isForfeit(action)) this.tumbleLeft(seat);
    return [...applied.out, ...woke, ...this.snapshots()];
  }

  /** The game's own forfeit, as a client sends it to leave for good. */
  private isForfeit(action: unknown): boolean {
    return JSON.stringify(action) === JSON.stringify(this.game.forfeitAction);
  }

  /**
   * `seat` leaves the game for good: its own forfeit, or retired. In most games that is the game's
   * forfeit. In a game with `leaveTakeover` (Birdwatch, design §4.9) the game never hears of it: a
   * House Cat plays the seat from now on (the room event `houseCat`), and only once no person is
   * left does the game's forfeit end it.
   */
  private leaveGame(seat: Seat): { out: Outbound[]; events: AnyGameEvent[] } | { error: GameError } {
    if (!this.game.leaveTakeover) return this.applyGame(seat, this.game.forfeitAction);
    const { state } = this;
    const info = state.seats[seat] as SeatInfo;
    state.seats[seat] = { ...info, kind: "bot", botLevel: "house", left: true };
    this.dropMoveCodes((entry) => entry.seat === seat);
    const out = this.broadcast(() => ({ kind: "houseCat", seat }));
    if (state.seats.some((s) => s.kind === "human")) return { out, events: [] };
    const ended = this.applyGame(seat, this.game.forfeitAction) as { out: Outbound[]; events: AnyGameEvent[] };
    return { out: [...out, ...ended.out], events: ended.events };
  }

  /**
   * Once a player acts on a turn that was pushed, their other devices are
   * told to clear that notification. Once per turn.
   */
  private dismissPushed(deviceId: string, seat: Seat, turn: string): void {
    const { state } = this;
    const playerId = state.seats[seat]?.playerId;
    if (!playerId || state.pushedForTurn !== turn || state.dismissedForTurn === turn) return;
    state.dismissedForTurn = turn;
    this.pushIntents.push({ kind: "dismiss", playerId, exceptDeviceId: deviceId, code: state.code });
  }

  private turnKey(): string {
    return `${this.game.turnKey(this.state.gameState as S)}:${this.state.turnSeq}`;
  }

  /** Marks a device awake; returns the presence events if that was a change. */
  private wake(deviceId: string): Outbound[] {
    this.endLive(deviceId, "back");
    const device = this.state.devices[deviceId];
    if (!device || device.presence === "awake") return [];
    return this.presenceChange(deviceId, () => {
      device.presence = "awake";
      device.since = this.now();
    });
  }

  private presence(deviceId: string, state: "active" | "background"): Outbound[] {
    if (state === "active") return this.wake(deviceId);
    const device = this.state.devices[deviceId];
    if (!device || device.presence === "away") return [];
    const wasAwake = device.presence === "awake";
    const out = this.presenceChange(deviceId, () => {
      device.presence = "away";
      device.since = this.now();
    });
    if (wasAwake) this.maybeStartLive(deviceId);
    return out;
  }

  /**
   * Applies a game action. On success the new state is stored, every event
   * gets its own seq and each connected device receives its filtered copy.
   * On failure nothing changes. The events only animate: every caller that
   * applies an action successfully then runs `afterGameChange()` and sends
   * each connected device its own snapshot at the seq of the last event
   * (`snapshots()`), which carries the truth (drawn cards, a fresh deal, the
   * new discard top, a finished room).
   */
  private applyGame(
    seat: Seat,
    action: unknown,
    /** What the room knows of the acting device; left out for the room's own actions. */
    ctx?: { easyOnly: boolean },
  ): { out: Outbound[]; events: AnyGameEvent[] } | { error: GameError } {
    const { state } = this;
    const result = this.game.apply(state.gameState as S, seat, action, ctx);
    if (!result.ok) return { error: result.error };
    return { out: this.commit(result.state, result.events as AnyGameEvent[]), events: result.events as AnyGameEvent[] };
  }

  /** Stores a new game state and sends its events, each device its own filtered copy. */
  private commit(next: S, events: readonly AnyGameEvent[]): Outbound[] {
    const { state } = this;
    state.gameState = next;
    // A change the game tells nobody of (a guesser leaving Purrtrait), or a game that tells its
    // changes by snapshot alone (Toy Tumble): the snapshots that follow still carry a new seq, so
    // no device takes them for one it has already seen.
    if (events.length === 0) state.seq += 1;
    return events.flatMap((event) => {
      if (this.game.startsTurn(event)) state.turnSeq = state.seq + 1;
      return this.broadcast((deviceId) => this.gameEvent(this.game.filterEvent(event, this.controlledSeats(deviceId))));
    });
  }

  /** After a change the room made itself: timers follow, and every device gets its snapshot. */
  private afterAndSnapshots(): Outbound[] {
    this.afterGameChange();
    return this.snapshots();
  }

  /**
   * A tick's own action: applied, then timers and pushes follow the new state
   * and, on success, every device gets its snapshot.
   */
  private applyAndAfter(seat: Seat, action: unknown): Outbound[] {
    const applied = this.applyGame(seat, action);
    this.afterGameChange();
    return "out" in applied ? [...applied.out, ...this.snapshots()] : [];
  }

  private botStep(): Outbound[] {
    const game = this.state.gameState as S;
    const actor = this.game.currentActor(game) as Seat;
    const action = this.game.botAction(game, actor, this.rng);
    let applied = this.applyGame(actor, action);
    // The bot should never be rejected. If it is, make a plain legal move (the
    // game's own `fallbackAction`) so the game cannot stall.
    if ("error" in applied) applied = this.applyGame(actor, this.game.fallbackAction(game, actor));
    if ("error" in applied) {
      // Retrying would spin forever: stop the bot clock and report it.
      this.state.timers.botAt = null;
      return [{ to: "all", message: { t: "error", code: "bot_stalled" } }];
    }
    this.afterGameChange();
    return [...applied.out, ...this.snapshots()];
  }

  /**
   * Re-derives the timers after any game change, closes the room when the
   * game is over, and queues a push when a human's turn begins while their
   * device is not awake.
   */
  private afterGameChange(): void {
    const { state } = this;
    const { timers } = state;
    const phase = this.game.phase(state.gameState as S);
    const now = this.now();
    this.followInk();
    this.queueStreak(phase === "over");
    const from = this.movedBy;
    this.movedBy = null;
    this.liveAfterGame(from);

    if (phase === "over") {
      state.status = "over";
      // A finished game keeps the short limit, from its last move.
      timers.cleanupAt = state.lastActivity + CLEANUP_AFTER_MS;
      timers.botAt = null;
      timers.nextRoundAt = null;
      this.stopClock(false);
      return;
    }
    // Toy Tumble runs its own rounds (the hooks below): no bot clock, no turn, no "your move".
    if (this.isTumble()) {
      timers.botAt = null;
      return;
    }
    if (phase === "between") {
      timers.nextRoundAt = now + this.devMs(NEXT_ROUND_DELAY_MS);
      timers.botAt = null;
      this.stopClock(true);
      return;
    }

    timers.nextRoundAt = null;
    this.startClock();
    const turn = this.turnKey();
    if (state.turnAt?.turn !== turn) state.turnAt = { turn, at: now };
    const actor = this.actor() as Seat;
    const seat = state.seats[actor] as SeatInfo;
    if (seat.kind === "bot") {
      timers.botAt = now + this.devMs(BOT_DELAY_MS);
      return;
    }
    timers.botAt = null;

    const key = this.turnKey();
    // Everyone at a same-room table is in the room: no "your move" (design §5.1).
    if (!this.sameRoom() && this.seatPresence(actor) !== "awake" && state.pushedForTurn !== key) {
      state.pushedForTurn = key;
      this.pushIntents.push({
        deviceId: seat.deviceId as string,
        kind: "your_turn",
        ...(seat.playerId ? { playerId: seat.playerId } : {}),
        seat: actor,
        personName: (seat.person as Person).name,
        tableName: state.name,
        code: state.code,
        ...(this.features.streaks && from ? { from: { name: from.name, cat: from.cat } } : {}),
      });
    }
  }

  /**
   * Queues a report for the pairs at the table (§13.3) when a player ended a
   * turn, the move went somewhere new, or the table stopped being in play.
   */
  private queueStreak(over: boolean): void {
    const by = this.turnBy;
    this.turnBy = null;
    if (!this.features.streaks) return;
    const { state } = this;
    const now = this.now();
    const out = this.outPlayers();
    // Only a closing lobby reports with no game, and that report is `over`.
    const status = over ? "over" : STREAK_STATUS[this.game.phase(state.gameState as S)];
    // A forfeit is news to the pairs even when the move stays put.
    const key = `${state.turnSeq}:${status}${out.length > 0 ? `:out${out.length}` : ""}`;
    if (by === null && key === state.streakKey) return;
    state.streakKey = key;
    if (by) state.streakTurns = { ...state.streakTurns, [by]: now };
    const actor = over ? null : this.actor();
    const holderSeat = actor === null ? undefined : state.seats[actor];
    const holder = holderSeat?.kind === "human" ? (holderSeat.playerId ?? null) : null;
    this.streakIntents.push({
      code: state.code,
      at: now,
      by,
      holder,
      players: this.seatPlayers(),
      turnedAt: { ...state.streakTurns },
      over,
      ...(out.length > 0 ? { out } : {}),
    });
  }

  /** The players at the table whose every seat forfeited (§5.13). */
  outPlayers(): string[] {
    const out = this.outSeats();
    return this.seatPlayers().filter((playerId) => this.state.seats.every((s, i) => s.playerId !== playerId || out[i] === true));
  }

  /** True when the seats `seats` all forfeited: the game is over for whoever holds them (§5.13). */
  allOut(seats: readonly Seat[]): boolean {
    const out = this.outSeats();
    return seats.length > 0 && seats.every((seat) => out[seat] === true);
  }

  /**
   * Applies a change to one device's presence and returns a presence event
   * for each of its seats whose presence, the best of all the devices that
   * control it, changed as a result.
   */
  private presenceChange(deviceId: string, change: () => void, exclude?: string): Outbound[] {
    const before = this.state.seats.map((_, i) => this.seatPresence(i));
    change();
    return this.controlledSeats(deviceId).flatMap((seat) => {
      const presence = this.seatPresence(seat);
      return presence === before[seat] ? [] : this.broadcast(() => ({ kind: "presence", seat, presence }), exclude);
    });
  }

  /** Gives `event` the next seq and addresses it to each connected device. */
  private broadcast(event: (deviceId: string) => RoomEvent, exclude?: string): Outbound[] {
    this.state.seq += 1;
    const { seq } = this.state;
    return Object.entries(this.state.devices)
      .filter(([id, device]) => device.connected && id !== exclude)
      .map(([id]) => ({ to: id, message: { t: "event", seq, event: event(id) } }));
  }

  /** How long the room lasts with nothing happening: longer once a game is in play. */
  private cleanupAfter(): number {
    return this.state.status === "playing" ? GAME_CLEANUP_AFTER_MS : CLEANUP_AFTER_MS;
  }

  private touch(): void {
    const now = this.now();
    this.state.lastActivity = now;
    this.state.timers.cleanupAt = now + this.cleanupAfter();
  }

  /** Records a state change and sends every connected device its own snapshot. */
  private changed(): Outbound[] {
    this.state.seq += 1;
    this.touch();
    return this.snapshots();
  }

  /** Every connected device's own snapshot at the current seq. */
  private snapshots(): Outbound[] {
    return Object.entries(this.state.devices)
      .filter(([, device]) => device.connected)
      .map(([id]) => ({ to: id, message: this.snapshotFor(id) }));
  }

  /** `ms` divided by the dev speed, in whole milliseconds: a fractional speed never makes a fractional deadline. */
  private devMs(ms: number): number {
    return Math.ceil(ms / this.speed);
  }

  private fail(deviceId: string, code: ErrorCode): Outbound {
    return { to: deviceId, message: { t: "error", code } };
  }

  // MARK: Toy Tumble (design 2026-11-26 §5.1, §6)
  //
  // The module keeps the slow state: rounds, wins, who left and who sits out. The room drives it:
  // a countdown, then a round the in-memory `TumbleRound` referees, then standings, then the next
  // countdown once everyone is there. The Durable Object ticks the round every 100 ms
  // (`tumbleTick`), and its alarm runs the countdown and the standings (`tick`, on `nextRoundAt`).

  private isTumble(): boolean {
    return this.state.game === "tumble";
  }

  private tumbleState(): TumbleState {
    return this.state.gameState as unknown as TumbleState;
  }

  /** True while a round plays: the Durable Object ticks it. */
  tumblePlaying(): boolean {
    return this.round !== null && this.state.status === "playing" && this.tumbleState().status === "playing";
  }

  /** Some device holding the seat is connected. */
  private seatConnected(seat: Seat): boolean {
    return Object.entries(this.state.devices).some(([id, device]) => device.connected && this.controls(id, seat));
  }

  /** The seat a device plays at a Toy Tumble table (one at most), unless it left. */
  private tumbleSeat(deviceId: string): Seat | null {
    const { left } = this.tumbleState();
    return this.controlledSeats(deviceId).find((seat) => left[seat] !== true) ?? null;
  }

  /**
   * A device's batch for its own box. Only one socket writes a box each round: the first to send.
   * Another (a second tab, the same person's other device) is refused, unless the writer has gone
   * quiet for 3 seconds or closed. Over the rate limit, the device gets its box instead.
   */
  private tumbleInput(deviceId: string, socket: string, msg: TumbleClient): Outbound[] {
    const round = this.round;
    if (round === null || msg.r !== round.r) return [];
    const now = this.now();
    // A screen after a gap: every box, to that socket alone, within the same rate limit.
    if (this.isScreen(deviceId)) {
      return this.tumbleRelay.allow(deviceId, now) ? [{ to: deviceId, message: round.sync("all", now), socket }] : [];
    }
    const seat = this.tumbleSeat(deviceId);
    const refused: Outbound[] = [{ ...this.fail(deviceId, "not_allowed"), socket }];
    if (seat === null) return refused;
    const writer = this.writers.get(seat);
    if (writer && (writer.deviceId !== deviceId || writer.socket !== socket) && now - writer.at < LAG_MS) return refused;
    this.writers.set(seat, { deviceId, socket, at: now });
    if (!this.tumbleRelay.allow(deviceId, now)) return this.roundOut([{ to: { seat }, message: round.sync([seat], now) }]);
    return this.roundOut(round.input(seat, msg, now));
  }

  /** Any message from a seat's device (or a ping it answered, `tumblePing`): the round hears it is there. */
  private tumbleHeard(deviceId: string, socket: string, at: number): Outbound[] {
    const round = this.round;
    if (round === null || this.isScreen(deviceId)) return [];
    for (const writer of this.writers.values()) {
      if (writer.deviceId === deviceId && writer.socket === socket) writer.at = Math.max(writer.at, at);
    }
    const seat = this.tumbleSeat(deviceId);
    // Only news: later than the round last heard it, which starts at the round's start.
    const { startsAt } = this.tumbleState();
    const when = Math.max(at, startsAt);
    if (seat === null || (this.roundHeard.get(seat) ?? startsAt) >= when) return [];
    this.roundHeard.set(seat, when);
    return this.roundOut(round.heard(seat, when));
  }

  /** A socket's last answered ping, which reaches no handler: the Durable Object passes it on each tick. */
  tumblePing(deviceId: string, socket: string, at: number): Outbound[] {
    return this.tumbleHeard(deviceId, socket, at);
  }

  /** A socket closed: if it wrote a box, the next to send for that seat may. */
  tumbleClosed(deviceId: string, socket: string): void {
    for (const [seat, writer] of this.writers) {
      if (writer.deviceId === deviceId && writer.socket === socket) this.writers.delete(seat);
    }
  }

  /** A device connecting mid-round gets every box, and its seat's device is heard. Its arrival may start a waiting countdown. */
  private tumbleConnected(deviceId: string): Outbound[] {
    if (!this.isTumble() || this.state.status !== "playing") return [];
    const round = this.round;
    const now = this.now();
    const out = round === null ? [] : [...this.tumbleHeard(deviceId, "", now), { to: deviceId, message: round.sync("all", now) }];
    return [...out, ...this.tumbleAdvance()];
  }

  /** A round's messages to sockets: `{except}` is everyone but the seat's own device; "all" includes screens. */
  private roundOut(list: RoundOut[]): Outbound[] {
    return list.flatMap(({ to, message }): Outbound[] => {
      if (to === "all") return [{ to: "all", message }];
      if ("seat" in to) return this.boxDevices(to.seat).map((id) => ({ to: id, message }));
      const own = this.boxDevices(to.except);
      return Object.entries(this.state.devices)
        .filter(([id, device]) => device.connected && !own.includes(id))
        .map(([id]) => ({ to: id, message }));
    });
  }

  /** The device writing a seat's box this round; before one has, every connected device holding it. A House Cat's: none. */
  private boxDevices(seat: Seat): string[] {
    const writer = this.writers.get(seat);
    if (writer) return [writer.deviceId];
    return Object.entries(this.state.devices)
      .filter(([id, device]) => device.connected && this.controls(id, seat))
      .map(([id]) => id);
  }

  /** Applies one of the room's own changes to the slow state. The room applies each only in its phase. */
  private tumbleApply(action: TumbleAction): void {
    this.applyGame(0, action);
    this.touch();
    this.afterGameChange();
    if (this.state.status === "over") this.endRound();
  }

  private endRound(): void {
    this.round = null;
    this.writers.clear();
    this.roundHeard.clear();
    this.state.timers.nextRoundAt = null;
  }

  /**
   * Between rounds, once the standings have shown: the next countdown, when every person still
   * playing has a device here and at least two seats would play. Otherwise the countdown waits
   * (`waitingSince`), and with no person's device here nothing runs at all.
   */
  private tumbleAdvance(): Outbound[] {
    if (!this.isTumble() || this.state.status !== "playing" || this.state.timers.nextRoundAt !== null) return [];
    const s = this.tumbleState();
    if (s.status !== "between") return [];
    const people = this.state.seats.flatMap((seat, i) => (seat.kind === "human" && s.left[i] !== true ? [i] : []));
    const here = people.filter((i) => this.seatConnected(i));
    if (here.length === 0) return [];
    const missing = people.some((i) => s.away[i] !== true && !here.includes(i));
    const cats = this.state.seats.filter((seat) => seat.kind === "bot").length;
    if (missing || here.length + cats < 2) {
      if (s.waitingSince !== null) return [];
      this.tumbleApply({ k: "wait", since: this.now() });
      return this.snapshots();
    }
    // A seat that sat out is back with its device: it plays again (§5.1).
    for (const i of here) if (s.away[i] === true) this.tumbleApply({ k: "away", seat: i, away: false });
    return this.tumbleCountdown(false);
  }

  /** A countdown, with the round's seeds from the room's rng, and the round that will play it. `replay`: the same round again. */
  private tumbleCountdown(replay: boolean): Outbound[] {
    const at = this.now() + TUMBLE_COUNTDOWN_MS;
    const roundSeed = this.newSeed();
    const trickSeeds = this.state.seats.map(() => this.newSeed());
    this.tumbleApply({ k: "start", at, roundSeed, trickSeeds, ...(replay ? { replay: true as const } : {}) });
    const s = this.tumbleState();
    const seats = this.state.seats.map((seat, i): RoundSeat => ({
      kind: seat.kind === "bot" ? "cat" : s.left[i] === true || s.away[i] === true ? "away" : "human",
    }));
    this.endRound();
    this.tumbleRelay.clear();
    this.round = new TumbleRound({ r: s.r, seats, roundSeed, trickSeeds, startsAt: at, rng: this.newSeed(), cats: s.cats, wins: s.wins });
    this.state.timers.nextRoundAt = at;
    return this.snapshots();
  }

  /**
   * `nextRoundAt` came (it is set only while the game is on): the countdown is over, or the
   * standings are. A countdown with no round lost it to a restart, and counts down again.
   */
  private tumbleTimer(): Outbound[] {
    if (this.tumbleState().status !== "countdown") return this.tumbleAdvance();
    if (this.round === null) return this.tumbleCountdown(true);
    this.tumbleApply({ k: "play" });
    return this.snapshots();
  }

  /**
   * The round's clock, every 100 ms while it plays. Who is out and who won are decided here and
   * only here, so boxes that go out within the same tick go out together (§4.4). `changed`: the
   * slow state did, and the room must be saved.
   */
  tumbleTick(): { out: Outbound[]; changed: boolean } {
    const round = this.round;
    if (round === null || !this.tumblePlaying()) return { out: [], changed: false };
    const now = this.now();
    const out = this.roundOut(round.tick(now));
    const result = round.result();
    const known = this.tumbleState().outs;
    const outs = result.outs.filter((seat) => !known.includes(seat));
    for (const seat of outs) this.tumbleApply({ k: "out", seat });
    if (result.over) {
      this.countRound(round);
      this.tumbleApply({ k: "end", winner: result.winner });
      this.endRound();
      if (this.tumbleState().status === "between") this.state.timers.nextRoundAt = now + TUMBLE_BETWEEN_MS;
    }
    const changed = outs.length > 0 || result.over;
    return { out: changed ? [...out, ...this.snapshots()] : out, changed };
  }

  /** Each person who played the round has had their turn, for streaks (§5.1). */
  private countRound(round: TumbleRound): void {
    const { left } = this.tumbleState();
    this.state.seats.forEach((seat, i) => {
      if (round.kind(i) !== "human" || left[i] === true || !seat.playerId) return;
      this.turnBy = seat.playerId;
      this.queueStreak(false);
    });
  }

  /** The host, 20 seconds into a wait: the missing seats sit out, and the countdown starts without them. */
  private playWithout(deviceId: string): Outbound[] {
    const s = this.tumbleState();
    const waiting = s.status === "between" && s.waitingSince !== null && this.state.timers.nextRoundAt === null;
    if (deviceId !== this.state.hostDeviceId || !waiting) return [this.fail(deviceId, "not_allowed")];
    if (this.now() < (s.waitingSince as number) + TUMBLE_PLAY_WITHOUT_MS) return [this.fail(deviceId, "too_soon")];
    this.state.seats.forEach((seat, i) => {
      if (seat.kind === "human" && s.left[i] !== true && s.away[i] !== true && !this.seatConnected(i)) {
        this.tumbleApply({ k: "away", seat: i, away: true });
      }
    });
    const started = this.tumbleAdvance();
    return started.length > 0 ? started : this.snapshots();
  }

  /**
   * A seat left for good (its own Leave). The module ends the game with fewer than 2 seats left;
   * the room ends it with no person left. Otherwise the round plays on without it.
   */
  private tumbleLeft(seat: Seat): void {
    this.writers.delete(seat);
    // Its box is out of the round at once; the snapshot's `left` tells every client.
    this.round?.drop(seat, this.now());
    if (this.state.status === "over") {
      this.endRound();
      return;
    }
    const { left } = this.tumbleState();
    if (!this.state.seats.some((s, i) => s.kind === "human" && left[i] !== true)) {
      this.tumbleApply({ k: "stop" });
      return;
    }
    // It may have been the device a countdown was waiting for.
    this.tumbleAdvance();
  }

  /**
   * After a restart (a deploy, an eviction): a round counting down or playing was lost with the
   * room's memory. It counts down again, as the same round with new seeds; the wins stand (§6.6).
   */
  restartRound(): Outbound[] {
    if (!this.isTumble() || this.round !== null || this.state.status !== "playing") return [];
    const { status } = this.tumbleState();
    return status === "countdown" || status === "playing" ? this.tumbleCountdown(true) : [];
  }
}
