import { DEFAULT_TEAM_IDS, validateTeamSelection, type TeamSelection } from "./sim/team-identities";
import { pack, Packr, unpack } from "msgpackr";
import type {
  CommandFrame,
  CryptballEvent,
  Team,
  SportId,
  Stats,
} from "./sim/contract";
import { CHECKPOINT_VERSION, type CryptballSession } from "./sim/contract";
import { isSnowballSport, isSportId, sportPlayerCount, sportTeamSize, usesDodgeRules } from "./sim/sports-spec";
import { YARD_MAP, matchesSnowballMapIdentity } from "./sim/modes/snowball/maps";
import { isSnowballId, SNOWBALL_MAX_SHOTS, SNOWBALL_MAX_SHOTS_PER_OWNER } from "./sim/modes/snowball/spec";
import { SNOWBALL_TEAMS_MIN_PER_SIDE, SNOW_TEAM_BALL_LIMIT, validSnowTeamRoster } from "./sim/modes/crypt-dodge/spec";
import { snowballSeatColor, type SnowballColor } from "./sim/snowball-colors";
export { isSnowballSport, isSportId };
export type { SnowballColor };
// v36 pins the Snowball checkpoint to a trusted map identity.
export const PROTOCOL = 36;
export const MULTIPLAYER_LOBBY_TICKS = 60;
export const MULTIPLAYER_OPENING_TICKS = 180;
export function isMultiplayerOpening(state: { tick: number; phase: string; phaseTicks: number }) {
  return state.phase === "ready" && state.phaseTicks > 0 &&
    state.tick + state.phaseTicks === MULTIPLAYER_OPENING_TICKS;
}
export const REMATCH_TICKS = 1800;
export const REMATCH_EXPIRED = 4003;
export const FRIENDS_OBSERVER_CAP = 8;
export function resolveSportId(value: unknown): SportId {
  if (value === undefined) return "cryptball";
  if (!isSportId(value))
    throw Error(
      "Unknown sport. Choose Cryptball, Cryptkick, Rift Volley, Cryptcheck · Hockey, Crypt Dodge, Crypt Guardian, or Snowball.",
    );
  return value;
}
import { BUILD } from "./build-identity";
export { BUILD };
export const TICK_MS = 1000 / 60;
export const MAX_PACKET_BYTES = 16384;
// A full roster adds controller state, held inputs, and concurrent events.
// Leave room above measured rally sizes for the bounded receipt ledger.
export const MAX_SNOWBALL_PACKET_BYTES = 32768;
const snapshotBudget = (sportId: unknown) =>
  isSportId(sportId) && isSnowballSport(sportId) ? MAX_SNOWBALL_PACKET_BYTES : MAX_PACKET_BYTES;
export const HISTORY_LIMIT = 128;
export const NETWORK_LIMITS = Object.freeze({
  unsentEdges: 8,
  captureAgeMs: 100,
  pingWarmupMs: 2000,
  pingFastMs: 250,
  pingHealthyMs: 1000,
  heartbeatMs: 100,
  resyncMinMs: 500,
  resyncMaxMs: 4000,
  arrivalMargin: 2,
  maxArrivalLead: 20,
  maxFutureTicks: 24,
  snowStopHorizon: 12, // at most four snapshot intervals of presentation lookahead
  replayTicks: 32,
  pendingFrames: 32,
  historyFrames: 128,
  lateGraceTicks: 3,
  quietTicks: 6,
  botTicks: 30,
});
export const INPUT_REJECTIONS = [
  "expired",
  "future",
  "capacity",
  "revision",
  "inactive",
  "sequence-gap",
  "cancelled",
] as const;
export type InputRejection = (typeof INPUT_REJECTIONS)[number];
export type RejectionReasons = Record<InputRejection, number>;
export function emptyRejectionReasons(): RejectionReasons {
  return Object.fromEntries(
    INPUT_REJECTIONS.map((reason) => [reason, 0]),
  ) as RejectionReasons;
}
export interface InputDisposition {
  seq: number;
  requestedTick: number;
  executionTick?: number;
  status: "accepted" | "executed" | "rejected";
  reason?: InputRejection;
}
export interface InputFeedback {
  sampleSeq: number;
  sampleCount: number;
  minimumMargin: number;
  lowMargin: number;
  lateReceipts: number;
  rejections: number;
  rejectionReasons: RejectionReasons;
  emptySlots: number;
  neutralizations: number;
  botTransitions: number;
}
export interface PingRequest {
  id: number;
  sent: number;
}
export interface Pong extends PingRequest {
  serverTime: number;
  tick: number;
  epoch: number;
  phase: RoomPhase;
  serverDebt: number;
}
export interface Heartbeat {
  epoch: number;
  generation: number;
  revision: number;
}
export interface ResyncRequest {
  id: number;
  epoch: number;
  generation: number;
  lastSnapshotSeq: number;
}
export function validatePing(value: unknown): value is PingRequest {
  const p = value as PingRequest;
  return (
    !!p &&
    Number.isSafeInteger(p.id) &&
    p.id >= 0 &&
    Number.isFinite(p.sent) &&
    p.sent >= 0 &&
    p.sent <= Number.MAX_SAFE_INTEGER
  );
}
export function validateResync(value: unknown): value is ResyncRequest {
  const p = value as ResyncRequest;
  return (
    !!p &&
    [p.id, p.epoch, p.generation, p.lastSnapshotSeq].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  );
}
export type RoomPhase =
  | "waiting"
  | "countdown"
  | "playing"
  | "results"
  | "closing";
export const SNOWBALL_SKINS = ["knight", "keeper", "groundskeeper", "cowboy", "pilot", "gentleman", "witch", "captain"] as const;
export type SnowballSkin = (typeof SNOWBALL_SKINS)[number];
export const isSnowballSkin = (value: unknown): value is SnowballSkin =>
  SNOWBALL_SKINS.some(skin => skin === value);
export interface Seat {
  id: string;
  name: string;
  team: Team;
  playerId: string;
  role: "field";
  connected: boolean;
  ready: boolean;
  active: boolean;
  generation: number;
  avatarColor?: SnowballColor;
  skin?: SnowballSkin;
}
export interface Observer {
  id: string;
  name: string;
  connected: boolean;
  generation: number;
  queued: boolean;
}
export interface MatchResultEntry {
  playerId: string;
  team: Team;
  kind: "human" | "bot";
  participantId?: string;
  name?: string;
  skin?: SnowballSkin;
  avatarColor?: SnowballColor;
  stats?: Stats;
}
export interface MatchResult {
  epoch: number;
  sportId: SportId;
  teamIds: TeamSelection;
  roster: MatchResultEntry[];
}
export interface Lobby {
  result?: MatchResult;
  lineup?: MatchResultEntry[];
  fillBots?: boolean;
  botFillOwner?: string;
  /** Friends courts: the connected seated participant who may start the match. */
  host?: string;
  returning?: string[];
  resultsTicksRemaining?: number;
  friends?: boolean;
  spectators?: Observer[];
  /** Observer IDs in FIFO order, including reconnecting watchers. */
  queue?: string[];
  shuffle?: boolean;
  teamIds: TeamSelection;
  sportId: SportId;
  protocol: number;
  build: string;
  roomId: string;
  private: boolean;
  capacity: number;
  phase: RoomPhase;
  epoch: number;
  countdown: number;
  seats: Seat[];
}
export interface InputPacket {
  epoch: number;
  generation: number;
  seq: number;
  tick: number;
  revision: number;
  command: CommandFrame;
}
const isRosterPlayer = (value: unknown, sportId: SportId): value is string =>
  typeof value === "string" &&
  /^player-(0|[1-9][0-9]*)$/.test(value) &&
  Number(value.slice(7)) < sportPlayerCount(sportId);

export { SNOWBALL_TEAMS_MIN_PER_SIDE };
export function snowballTeamsStartStatus(seats: readonly Pick<Seat, "team" | "connected" | "ready">[]) {
  const firstSide = seats.filter(seat => seat.team === 0).length;
  if (firstSide !== seats.length - firstSide || firstSide < SNOWBALL_TEAMS_MIN_PER_SIDE ||
      firstSide > sportTeamSize("snowball-teams")) return "roster";
  return seats.every(seat => seat.connected && seat.ready) ? "start" : "ready";
}

function validSnowballTeamsLineup(lineup: MatchResultEntry[], seats: Seat[]): boolean {
  return Array.isArray(lineup) &&
    validSnowTeamRoster(lineup.map(entry => entry?.playerId)) &&
    lineup.every(entry =>
      entry.kind === "human" &&
      typeof entry.participantId === "string" && entry.participantId.length > 0 &&
      typeof entry.name === "string" && entry.name.length <= 24 &&
      entry.team === (Number(entry.playerId.slice(7)) < sportTeamSize("snowball-teams") ? 0 : 1) &&
      entry.avatarColor === DEFAULT_TEAM_IDS[entry.team] && isSnowballSkin(entry.skin),
    ) &&
    new Set(lineup.map(entry => entry.participantId)).size === lineup.length &&
    seats.every(seat => lineup.some(entry => entry.participantId === seat.id && entry.playerId === seat.playerId));
}

export function validSnowballSeats(lobby: Lobby): boolean {
  if (!isSnowballSport(lobby.sportId)) return true;
  const seats = lobby.seats;
  const teams = lobby.sportId === "snowball-teams";
  return !lobby.shuffle &&
    (teams
      ? lobby.teamIds?.[0] === DEFAULT_TEAM_IDS[0] &&
        lobby.teamIds?.[1] === DEFAULT_TEAM_IDS[1] && lobby.fillBots === undefined && lobby.botFillOwner === undefined
      : typeof lobby.fillBots === "boolean") &&
    lobby.capacity === sportPlayerCount(lobby.sportId) &&
    Array.isArray(seats) &&
    seats.length <= lobby.capacity &&
    seats.every((seat) =>
      !!seat &&
      typeof seat.id === "string" && seat.id.length > 0 &&
      typeof seat.name === "string" && seat.name.length <= 24 &&
      seat.role === "field" &&
      [seat.connected, seat.ready, seat.active].every((flag) => typeof flag === "boolean") &&
      Number.isSafeInteger(seat.generation) && seat.generation >= 1 &&
      isRosterPlayer(seat.playerId, lobby.sportId) &&
      seat.team === (Number(seat.playerId.slice(7)) < sportTeamSize(lobby.sportId) ? 0 : 1) &&
      seat.avatarColor === (teams ? DEFAULT_TEAM_IDS[seat.team] : snowballSeatColor(Number(seat.playerId.slice(7)))) &&
      isSnowballSkin(seat.skin),
    ) &&
    (lobby.botFillOwner === undefined || seats.some(seat => seat.id === lobby.botFillOwner && seat.connected)) &&
    new Set(seats.map((seat) => seat.id)).size === seats.length &&
    new Set(seats.map((seat) => seat.playerId)).size === seats.length &&
    (lobby.lineup === undefined || (teams && lobby.phase === "playing" && validSnowballTeamsLineup(lobby.lineup, seats)));
}
export interface Snapshot {
  observer?: boolean;
  snapshotSeq: number;
  serverTime: number;
  serverDebt: number;
  phase: RoomPhase;
  receivedSeq: number;
  terminalSeq: number;
  dispositions: InputDisposition[];
  feedback: InputFeedback;
  resyncId?: number;
  sportId: SportId;
  version: number;
  build: string;
  epoch: number;
  tick: number;
  ack: number;
  generation: number;
  participantId: string;
  remote: Record<string, CommandFrame>;
  /** Remaining walking ticks before an accepted neutral input, by athlete. */
  snowStops?: Record<string, number>;
  checkpoint: ReturnType<CryptballSession["capture"]>;
  events: CryptballEvent[];
}
// Record definitions travel in every packet, so loss or reconnect cannot affect decoding.
const snowballTeamsCodec = new Packr({ useRecords: true });
function validateOnlineMap(snapshot: Snapshot) {
  if (Object.hasOwn(snapshot.checkpoint.state, "snowballConcealment"))
    throw Error("Snowball concealment is local only");
  if (isSnowballSport(snapshot.sportId)
    ? !matchesSnowballMapIdentity(snapshot.checkpoint.state.snowballMap, YARD_MAP.identity)
    : Object.hasOwn(snapshot.checkpoint.state, "snowballMap"))
    throw Error("Invalid online Snowball map");
}

export function encodeSnapshot(snapshot: Snapshot): Uint8Array {
  validateOnlineMap(snapshot);
  const bytes = snapshot.sportId === "snowball-teams"
    ? snowballTeamsCodec.pack(snapshot) : pack(snapshot);
  if (bytes.byteLength > snapshotBudget(snapshot.sportId))
    throw Error("Checkpoint exceeds wire budget");
  return bytes;
}
export function decodeSnapshot(bytes: Uint8Array): Snapshot {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_SNOWBALL_PACKET_BYTES)
    throw Error("Invalid checkpoint size");
  const s = unpack(bytes) as Snapshot;
  if (bytes.byteLength > snapshotBudget(s?.sportId))
    throw Error("Invalid checkpoint size");
  if (
    !s ||
    (s.observer !== undefined && typeof s.observer !== "boolean") ||
    (s.observer === true && (s.participantId !== "observer" || s.generation !== 1 || s.receivedSeq !== 0 || s.terminalSeq !== 0 || Object.keys(s.remote ?? {}).length !== 0)) ||
    s.version !== PROTOCOL ||
    s.build !== BUILD ||
    !isSportId(s.sportId) ||
    !Number.isSafeInteger(s.epoch) ||
    !Number.isSafeInteger(s.tick) ||
    !Number.isSafeInteger(s.ack) ||
    !Number.isSafeInteger(s.snapshotSeq) ||
    s.snapshotSeq < 1 ||
    !Number.isFinite(s.serverTime) ||
    s.serverTime < 0 ||
    !Number.isFinite(s.serverDebt) ||
    s.serverDebt < 0 ||
    !Number.isSafeInteger(s.receivedSeq) ||
    !Number.isSafeInteger(s.terminalSeq) ||
    s.terminalSeq < 0 ||
    s.receivedSeq < s.terminalSeq ||
    s.ack !== s.terminalSeq ||
    !Array.isArray(s.dispositions) ||
    s.dispositions.length > HISTORY_LIMIT ||
    s.dispositions.length !== s.receivedSeq - s.terminalSeq ||
    !Number.isSafeInteger(s.generation) ||
    s.generation < 1 ||
    typeof s.participantId !== "string" ||
    !s.participantId ||
    s.dispositions.some(
      (d, index) =>
        !d ||
        d.seq !== s.terminalSeq + index + 1 ||
        !Number.isSafeInteger(d.seq) ||
        d.seq <= s.terminalSeq ||
        d.seq > s.receivedSeq ||
        !Number.isSafeInteger(d.requestedTick) ||
        d.requestedTick < 0 ||
        !["accepted", "executed", "rejected"].includes(d.status) ||
        (d.status === "rejected" &&
          ![
            "expired",
            "future",
            "capacity",
            "revision",
            "inactive",
            "sequence-gap",
            "cancelled",
          ].includes(d.reason!)) ||
        (d.status === "accepted" &&
          (!Number.isSafeInteger(d.executionTick) ||
            d.executionTick! <= s.tick)),
    ) ||
    !s.feedback ||
    !s.feedback.rejectionReasons ||
    Object.keys(s.feedback.rejectionReasons).length !==
      INPUT_REJECTIONS.length ||
    INPUT_REJECTIONS.some(
      (reason) =>
        !Number.isSafeInteger(s.feedback.rejectionReasons[reason]) ||
        s.feedback.rejectionReasons[reason] < 0,
    ) ||
    ![
      s.feedback.sampleSeq,
      s.feedback.sampleCount,
      s.feedback.lateReceipts,
      s.feedback.rejections,
      s.feedback.emptySlots,
      s.feedback.neutralizations,
      s.feedback.botTransitions,
    ].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !Number.isFinite(s.feedback.minimumMargin) ||
    !Number.isFinite(s.feedback.lowMargin) ||
    !["waiting", "countdown", "playing", "results", "closing"].includes(
      s.phase,
    ) ||
    s.checkpoint?.version !== CHECKPOINT_VERSION ||
    s.checkpoint.state?.sportId !== s.sportId ||
    s.tick !== s.checkpoint.state.tick ||
    !Array.isArray(s.events) ||
    s.events.some(
      (e) =>
        !e || e.origin !== undefined &&
        (!e.origin ||
          ![
            e.origin.epoch,
            e.origin.generation,
            e.origin.seq,
            e.origin.ordinal,
          ].every((n) => Number.isSafeInteger(n) && n >= 0) ||
          typeof e.origin.participantId !== "string" ||
          !e.origin.participantId ||
          e.origin.participantId.length > 96 ||
          e.origin.eventKind !== e.type),
    )
  )
    throw Error("Invalid checkpoint envelope");
  validateOnlineMap(s);
  validateTeamSelection(s.checkpoint.state.teamIds);
  if (s.sportId === "snowball") {
    const { controllers, snowball } = s.checkpoint.state;
    if (!snowball || !Array.isArray(snowball.activeIds) || snowball.activeIds.length < 2 ||
        snowball.activeIds.length > sportPlayerCount(s.sportId) || !snowball.activeIds.every(isSnowballId) ||
        new Set(snowball.activeIds).size !== snowball.activeIds.length ||
        !Array.isArray(snowball.shots) || snowball.shots.length > SNOWBALL_MAX_SHOTS ||
        snowball.shots.some(shot => !shot || !snowball.activeIds.includes(shot.ownerId)))
      throw Error("Invalid Snowball roster or projectiles");
    const shotsByOwner = new Map<string, number>();
    for (const { ownerId } of snowball.shots) {
      const count = (shotsByOwner.get(ownerId) ?? 0) + 1;
      if (count > SNOWBALL_MAX_SHOTS_PER_OWNER) throw Error("Invalid Snowball roster or projectiles");
      shotsByOwner.set(ownerId, count);
    }
    if (
      !Array.isArray(controllers) ||
      controllers.length > sportPlayerCount(s.sportId) ||
      !s.remote || typeof s.remote !== "object" || Array.isArray(s.remote) ||
      Object.entries(s.remote).some(([id, command]) =>
        !controllers.some((controller) => controller?.id === id) ||
        !validCommand(command, s.sportId) ||
        Object.keys(command).some((key) => ![
          "moveX", "moveY", "aim", "pointerAim", "strikeHeld", "duckHeld", "sprintHeld", "cancel",
        ].includes(key)),
      )
    ) throw Error("Invalid Snowball remote input");
  }
  if (s.sportId === "snowball-teams") {
    const { controllers, players, dodge, teamIds } = s.checkpoint.state;
    const humanOnly = dodge?.humanOnly === true;
    const ids = Array.isArray(players) ? players.map(player => player?.id) : [];
    if (!dodge || !Number.isSafeInteger(dodge.throwSerial) ||
        (dodge.humanOnly !== undefined && !humanOnly) ||
        ((s.phase === "playing" || s.phase === "results") && !humanOnly) ||
        !Array.isArray(dodge.balls) || dodge.balls.length > SNOW_TEAM_BALL_LIMIT ||
        teamIds[0] !== DEFAULT_TEAM_IDS[0] || teamIds[1] !== DEFAULT_TEAM_IDS[1] ||
        (humanOnly ? !validSnowTeamRoster(ids) : ids.length !== sportPlayerCount(s.sportId)) ||
        players.some((player, index) => !player || !isSnowballId(player.id) ||
          (index > 0 && ids[index - 1] >= player.id) ||
          player.team !== (Number(player.id.slice(7)) < sportTeamSize(s.sportId) ? 0 : 1)) ||
        !Array.isArray(controllers) || controllers.length > ids.length ||
        controllers.some(controller => !controller || !ids.includes(controller.playerId)) ||
        !s.remote || typeof s.remote !== "object" || Array.isArray(s.remote) ||
        Object.entries(s.remote).some(([id, command]) =>
          !controllers.some(controller => controller.id === id && (!humanOnly || controller.active)) ||
          !validCommand(command, s.sportId) ||
          Object.keys(command).some(key => ![
            "moveX", "moveY", "aim", "pointerAim", "strikeHeld", "duckHeld", "sprintHeld", "cancel",
          ].includes(key)),
        ))
      throw Error("Invalid Snowball team roster or remote input");
  }
  if (s.snowStops !== undefined && (
    !isSnowballSport(s.sportId) || s.observer || s.phase !== "playing" ||
    !s.snowStops || typeof s.snowStops !== "object" || Array.isArray(s.snowStops) ||
    Object.keys(s.snowStops).length > sportPlayerCount(s.sportId) ||
    Object.entries(s.snowStops).some(([player, ticks]) => !isSnowballId(player) ||
      !Number.isSafeInteger(ticks) || ticks < 0 || ticks >= NETWORK_LIMITS.snowStopHorizon ||
      !s.checkpoint.state.controllers.some(c => c?.active && c.playerId === player && c.id !== s.participantId))
  )) delete s.snowStops; // Cosmetic hints cannot invalidate a valid checkpoint.
  return s;
}
const FLAGS = [
  "pointerAim",
  "strikePressed",
  "strikeHeld",
  "strikeReleased",
  "fake",
  "pack",
  "pass",
  "passHeld",
  "dash",
  "special",
  "switch",
  "cancel",
  "slide",
  "skid",
  "jump",
  "check",
  "duckHeld",
  "sprintHeld",
] as const;
export function validateInput(value: unknown, sportId: SportId = "cryptball"): InputPacket | null {
  if (!value || typeof value !== "object") return null;
  const p = value as InputPacket;
  if (
    ![p.epoch, p.generation, p.seq, p.tick, p.revision].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) || !validCommand(p.command, sportId)
  )
    return null;
  return {
    epoch: p.epoch,
    generation: p.generation,
    seq: p.seq,
    tick: p.tick,
    revision: p.revision,
    command: { ...p.command },
  };
}
function validCommand(value: unknown, sportId: SportId): value is CommandFrame {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const c = value as CommandFrame;
  if (
    (isSnowballSport(sportId) && [c.switchTarget, c.switch, c.pass, c.passHeld, c.dash, c.special, c.check].some(flag => flag !== undefined && flag !== false)) ||
    ((c.duckHeld !== undefined || c.sprintHeld !== undefined) && !isSnowballSport(sportId)) ||
    (c.pack !== undefined && !isSnowballSport(sportId)) ||
    (c.fake !== undefined && !isSnowballSport(sportId)) ||
    ((c.skid !== undefined || c.jump !== undefined) && !isSnowballSport(sportId)) ||
    (isSnowballSport(sportId) && [c.slide, c.skid, c.jump].filter(Boolean).length > 1) ||
    (c.fake && FLAGS.some(flag => flag !== "fake" && flag !== "sprintHeld" && c[flag])) ||
    (c.switchTarget !== undefined && !isRosterPlayer(c.switchTarget, sportId))
  )
    return false;
  if (
    (c.moveX !== undefined &&
      (!Number.isFinite(c.moveX) ||
        Math.abs(c.moveX) > 1 ||
        c.moveX !== Math.round(c.moveX * 127) / 127)) ||
    (c.moveY !== undefined &&
      (!Number.isFinite(c.moveY) ||
        Math.abs(c.moveY) > 1 ||
        c.moveY !== Math.round(c.moveY * 127) / 127)) ||
    (c.aim !== undefined &&
      (!Number.isInteger(c.aim) || c.aim < 0 || c.aim > 255))
  )
    return false;
  for (const k of FLAGS)
    if (c[k] !== undefined && typeof c[k] !== "boolean") return false;
  return Object.keys(c).every(
    (k) => ["moveX", "moveY", "aim", "switchTarget", ...FLAGS].includes(k),
  );
}
export function heldCommand(
  c: CommandFrame,
  sportId: SportId = "cryptball",
): CommandFrame {
  return {
    moveX: c.moveX,
    moveY: c.moveY,
    aim: c.aim,
    pointerAim: c.pointerAim,
    strikeHeld: c.strikeHeld,
    ...(sportId === "crypt-guardian" && c.passHeld !== undefined
      ? { passHeld: c.passHeld }
      : {}),
    ...(isSnowballSport(sportId) && c.duckHeld !== undefined ? { duckHeld: c.duckHeld } : {}),
    ...(isSnowballSport(sportId) && c.sprintHeld !== undefined ? { sprintHeld: c.sprintHeld } : {}),
    ...(!usesDodgeRules(sportId) && !["cryptcheck", "crypt-guardian", "snowball"].includes(sportId) && c.slide !== undefined
      ? { slide: c.slide }
      : {}),
  };
}

export function quantizeCommand(c: CommandFrame): CommandFrame {
  const axis = (n: number | undefined) =>
    Number.isFinite(n)
      ? Math.round(Math.max(-1, Math.min(1, n!)) * 127) / 127
      : 0;
  return { ...c, moveX: axis(c.moveX), moveY: axis(c.moveY) };
}
