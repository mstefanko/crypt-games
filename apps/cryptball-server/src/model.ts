import {
  ROSTER,
  sportTeamSize,
  snowballSeatColor,
  isSnowballSport,
  createCryptballSession,
  supportsPassControlTransfer,
  isTeamId,
  TEAM_IDS,
  DEFAULT_TEAM_IDS,
  type TeamSelection,
} from "@onepage/cryptball/sim";
import type {
  CommandFrame,
  CryptballSession,
  SportId,
  Team,
} from "@onepage/cryptball/sim";
import {
  BUILD,
  isSnowballSkin,
  type SnowballSkin,
  FRIENDS_OBSERVER_CAP,
  type Observer,
  NETWORK_LIMITS,
  MULTIPLAYER_LOBBY_TICKS,
  MULTIPLAYER_OPENING_TICKS,
  emptyRejectionReasons,
  type InputDisposition,
  type InputFeedback,
  type Heartbeat,
  PROTOCOL,
  REMATCH_TICKS,
  SNOWBALL_TEAMS_MIN_PER_SIDE,
  SNOWBALL_SKINS,
  type MatchResult,
  heldCommand,
  resolveSportId,
  snowballTeamsStartStatus,
  validateInput,
  type InputPacket,
  type Lobby,
  type RoomPhase,
  type Seat,
  type Snapshot,
} from "@onepage/cryptball/protocol";
import { SNOWBALL_DEAD_ZONE } from "../../cryptball/sim/modes/snowball/spec";
import type { CourtIntent } from "../../cryptball/friends-protocol";

interface WaitingObserver extends Observer {
  matchesPlayed: number;
  skin?: SnowballSkin;
  preferredSide?: Team;
}
interface Peer extends Seat {
  safetyCancel: boolean;
  queue: (InputPacket & { executionTick: number })[];
  ledger: InputDisposition[];
  lastRequested: number;
  lastControl: number;
  margins: number[];
  feedback: InputFeedback;
  ack: number;
  lastSeq: number;
  lastInput: number;
  held: CommandFrame;
  suspended: boolean;
  rematch: boolean;
  consecutiveMatches: number;
  matchesPlayed: number;
  preferredSide?: Team;
  window: number;
  received: number;
  effective: CommandFrame;
}
/** One shared authoritative step per tick. Client timestamps never advance the clock. */
export class MatchAuthority {
  session: CryptballSession;
  peers = new Map<string, Peer>();
  observers = new Map<string, WaitingObserver>();
  queue: string[] = [];
  phase: RoomPhase = "waiting";
  epoch = 1;
  countdown = 0;
  lobbyRevision = 0;
  tick = 0;
  private resultsAt = 0;
  private result?: MatchResult;
  private replayCountdown = false;
  private eliminated = new Set<string>();
  private snapshotSeq = 0;
  private claimedSides = new Set<number>();
  /** Stable for a room's retries; distinct rooms select distinct encounters. */
  private readonly encounterSeed: number;
  readonly shuffle: boolean;
  readonly matchmakingSportId: SportId;
  constructor(
    readonly roomId: string,
    readonly privateRoom = false,
    public sportId: SportId = "cryptball",
    shuffle = false,
    readonly friends = false,
    readonly watcherCapacity = friends ? FRIENDS_OBSERVER_CAP : 0,
  ) {
    resolveSportId(sportId);
    this.matchmakingSportId = sportId;
    this.shuffle = shuffle && !isSnowballSport(sportId);
    let seed = 2166136261;
    for (const char of roomId)
      seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
    this.encounterSeed = seed >>> 0 || 1;
    this.session = createCryptballSession({
      sportId,
      teamIds: sportId === "snowball-teams" ? DEFAULT_TEAM_IDS : [
        TEAM_IDS[this.encounterSeed % 6]!,
        TEAM_IDS[
          ((this.encounterSeed % 6) + 1 + ((this.encounterSeed >>> 8) % 5)) % 6
        ]!,
      ],
      seed: sportId === "crypt-guardian" ? this.encounterSeed : undefined,
    });
  }
  get seatOrder() {
    if (isSnowballSport(this.sportId)) return [0, 1, 2, 3, 4, 5, 6, 7];
    return this.sportId === "crypt-guardian" ? [0, 1] : ROSTER.seatOrder;
  }
  get capacity() {
    return this.seatOrder.length;
  }
  private get rotatesSnowballPlayers() {
    return this.friends && isSnowballSport(this.sportId);
  }
  private get assemblingTeamsReplay() {
    return this.friends && this.sportId === "snowball-teams" &&
      this.phase === "waiting" && this.replayCountdown;
  }
  get teamIds(): TeamSelection {
    return this.session.observe().teamIds;
  }
  selectTeam(id: string, teamId: unknown): boolean {
    if (isSnowballSport(this.sportId)) return false;
    this.lobbyRevision++;
    const peer = this.peers.get(id);
    if (this.phase !== "waiting" || !peer?.connected || !isTeamId(teamId))
      return false;
    const ids = [...this.teamIds] as [typeof teamId, typeof teamId];
    if (ids[1 - peer.team] === teamId) return false;
    if (ids[peer.team] === teamId) return true;
    ids[peer.team] = teamId;
    const checkpoint = this.session.capture();
    checkpoint.state.teamIds = ids;
    this.session.restore(checkpoint);
    for (const p of this.peers.values()) p.ready = false;
    return true;
  }
  fillBots = false;
  /** The participant who opened the court; ownership passes on only when they leave. */
  private hostId?: string;
  /**
   * The seated participant who controls the waiting court. A disconnected or
   * sitting-out host lends control to the longest-seated connected player.
   */
  get host() {
    const host = this.hostId === undefined ? undefined : this.peers.get(this.hostId);
    return host?.connected ? host.id : [...this.peers.values()].find(peer => peer.connected)?.id;
  }
  private claimHost(id: string) {
    this.hostId ??= id;
  }
  private reassignHost() {
    if (this.hostId === undefined || this.peers.has(this.hostId) || this.observers.has(this.hostId)) return;
    // A reconnecting seat still outranks anyone who joins later.
    const members = [...this.peers.values(), ...this.observers.values()];
    this.hostId = (members.find(member => member.connected) ?? members[0])?.id;
  }
  setBotFill(id: string, fill: unknown): boolean {
    if (this.sportId !== "snowball" || this.phase !== "waiting" ||
        id !== this.host || typeof fill !== "boolean") return false;
    if (fill !== this.fillBots) {
      this.fillBots = fill;
      this.lobbyRevision++;
      for (const peer of this.peers.values()) peer.ready = false;
    }
    return true;
  }
  selectAvatar(id: string, skin: unknown): boolean {
    const peer = this.peers.get(id);
    if (!isSnowballSport(this.sportId) || this.phase !== "waiting" ||
        !peer?.connected || !isSnowballSkin(skin)) return false;
    if (peer.skin !== skin) {
      peer.skin = skin;
      this.lobbyRevision++;
    }
    return true;
  }
  selectSide(id: string, side: unknown): boolean {
    const peer = this.peers.get(id);
    if (this.sportId !== "snowball-teams" || this.phase !== "waiting" ||
        !peer?.connected || (side !== 0 && side !== 1)) return false;
    if (peer.team === side) {
      peer.preferredSide = side;
      return true;
    }
    const slot = this.freeSlots().find(slot => this.slotSide(slot) === side);
    if (slot === undefined) return false;
    peer.playerId = `player-${slot}`;
    peer.preferredSide = side;
    peer.ready = false;
    this.assign();
    this.lobbyRevision++;
    return true;
  }
  private freeSlots() {
    const occupied = new Set([...this.peers.values()].map(peer => peer.playerId));
    return this.seatOrder.filter(slot => !occupied.has(`player-${slot}`));
  }
  private slotSide(slot: number): Team {
    return slot < sportTeamSize(this.sportId) ? 0 : 1;
  }
  private chooseSlot(preferredSide?: Team, retainedPlayerId?: string) {
    const slots = this.freeSlots();
    if (retainedPlayerId !== undefined) {
      const retained = slots.find(slot => `player-${slot}` === retainedPlayerId);
      if (retained !== undefined) return retained;
    }
    if (this.sportId !== "snowball-teams") return slots[0]!;
    const firstSide = slots.filter(slot => this.slotSide(slot) === 0);
    const secondSide = slots.filter(slot => this.slotSide(slot) === 1);
    return (preferredSide === 0 ? firstSide[0] : preferredSide === 1 ? secondSide[0] : undefined) ??
      (firstSide.length >= secondSide.length ? firstSide[0]! : secondSide[0]!);
  }
  private admitsAsObserver(intent: CourtIntent) {
    return this.friends && (intent === "watch" || intent === "queue" ||
      this.phase !== "waiting" || this.peers.size >= this.capacity ||
      (this.assemblingTeamsReplay && this.peers.size >= this.minimumPlayers));
  }
  get hasWaitingSeatForNewPlayer() {
    if (this.phase !== "waiting" || this.peers.size >= this.capacity) return false;
    if (!this.admitsAsObserver("play")) return true;
    const ahead = this.connectedQueue().length;
    return this.waitingQueueSeats(ahead + 1) > ahead;
  }
  private connectedQueue() {
    return this.queue.filter(id => this.observers.get(id)?.connected);
  }
  canJoin(intent: CourtIntent = "play") {
    if (this.phase === "closing") return false;
    if (!this.admitsAsObserver(intent))
      return this.phase === "waiting" && this.peers.size < this.capacity;
    if (this.rotatesSnowballPlayers && intent !== "watch" && this.phase === "waiting") {
      const eligible = this.connectedQueue().length + 1;
      return this.observers.size + 1 - this.waitingQueueSeats(eligible) <= this.watcherCapacity;
    }
    return this.observers.size < this.watcherCapacity;
  }
  admit(id: string, name: string, preferredTeamId?: unknown, intent: CourtIntent = "play", skin?: unknown, preferredSide?: unknown) {
    if (skin !== undefined && !isSnowballSkin(skin)) throw Error("Unknown character.");
    if (preferredTeamId !== undefined && !isTeamId(preferredTeamId))
      throw Error("Unknown team.");
    if (preferredSide !== undefined && preferredSide !== 0 && preferredSide !== 1)
      throw Error("Unknown side.");
    if (!this.friends) return this.join(id, name, preferredTeamId, skin, preferredSide);
    if (!this.canJoin(intent)) throw Error("Court is full");
    if (!this.admitsAsObserver(intent)) return this.join(id, name, preferredTeamId, skin, preferredSide);
    this.claimHost(id);
    const observer: WaitingObserver = {
      matchesPlayed: 0,
      skin: isSnowballSport(this.sportId) && isSnowballSkin(skin) ? skin : undefined,
      id, name: name.slice(0, 24), connected: true, generation: 1, queued: false,
      ...(this.sportId === "snowball-teams" && { preferredSide }),
    };
    this.observers.set(id, observer);
    this.lobbyRevision++;
    if (intent === "queue" || (this.rotatesSnowballPlayers && intent === "play"))
      this.playNext(id);
    return this.peers.get(id) ?? observer;
  }
  join(id: string, name: string, preferredTeamId?: unknown, skin?: unknown, preferredSide?: Team, retainedPlayerId?: string): Peer {
    this.lobbyRevision++;
    if (skin !== undefined && !isSnowballSkin(skin)) throw Error("Unknown character.");
    if (preferredTeamId !== undefined && !isTeamId(preferredTeamId))
      throw Error("Unknown team.");
    if (this.phase !== "waiting" || this.peers.size >= this.capacity)
      throw Error("Room unavailable");
    const peer: Peer = {
      id,
      name: name.slice(0, 24),
      team: 0,
      playerId: `player-${this.chooseSlot(preferredSide, retainedPlayerId)}`,
      role: "field",
      skin: isSnowballSport(this.sportId) ? (isSnowballSkin(skin) ? skin : "knight") : undefined,
      connected: true,
      ready: false,
      active: false,
      generation: 1,
      safetyCancel: false,
      queue: [],
      ledger: [],
      lastRequested: -1,
      lastControl: this.tick,
      margins: [],
      feedback: {
        sampleSeq: 0,
        sampleCount: 0,
        minimumMargin: 0,
        lowMargin: 0,
        lateReceipts: 0,
        rejections: 0,
        rejectionReasons: emptyRejectionReasons(),
        emptySlots: 0,
        neutralizations: 0,
        botTransitions: 0,
      },
      ack: 0,
      lastSeq: 0,
      lastInput: this.tick,
      held: {},
      suspended: false,
      rematch: false,
      consecutiveMatches: 0,
      matchesPlayed: 0,
      preferredSide,
      window: this.tick,
      received: 0,
      effective: {},
    };
    this.peers.set(id, peer);
    this.claimHost(id);
    this.assign();
    if (isSnowballSport(this.sportId)) return peer;
    if (isTeamId(preferredTeamId) && !this.claimedSides.has(peer.team)) {
      const opposingSide = peer.team === 0 ? 1 : 0;
      if (
        preferredTeamId === this.teamIds[opposingSide] &&
        !this.claimedSides.has(opposingSide)
      ) {
        // An unclaimed default must not consume the first player's preference.
        const checkpoint = this.session.capture();
        const ids = [...this.teamIds] as [
          typeof preferredTeamId,
          typeof preferredTeamId,
        ];
        ids[peer.team] = preferredTeamId;
        ids[opposingSide] = TEAM_IDS.find((team) => team !== preferredTeamId)!;
        checkpoint.state.teamIds = ids;
        this.session.restore(checkpoint);
        for (const p of this.peers.values()) p.ready = false;
      } else {
        const selected =
          preferredTeamId === this.teamIds[opposingSide]
            ? TEAM_IDS.find((team) => team !== this.teamIds[opposingSide])!
            : preferredTeamId;
        this.selectTeam(id, selected);
      }
    }
    this.claimedSides.add(peer.team);
    return peer;
  }
  private assign() {
    for (const p of this.peers.values()) {
      const slot = Number(p.playerId.slice(7));
      p.team = this.slotSide(slot);
      if (this.sportId === "snowball") p.avatarColor = snowballSeatColor(slot);
      if (this.sportId === "snowball-teams") p.avatarColor = DEFAULT_TEAM_IDS[p.team];
    }
    this.session.setParticipants(
      [...this.peers.values()].map((p) => ({
        id: p.id,
        team: p.team,
        playerId: p.playerId,
        active: p.connected && !p.suspended,
      })),
    );
  }
  ready(id: string) {
    if (this.friends && !isSnowballSport(this.sportId)) return;
    const p = this.peers.get(id);
    if (this.phase !== "waiting" || !p?.connected) return;
    if (!p.ready) {
      p.ready = true;
      this.lobbyRevision++;
    }
    this.startFullCourt();
  }
  private startFullCourt() {
    if (this.phase === "waiting" && this.readyCount === this.capacity) this.start();
  }
  get readyCount() {
    return [...this.peers.values()].filter((p) => p.connected && p.ready)
      .length;
  }
  start(id?: string) {
    if (id !== undefined && !this.peers.get(id)?.connected) return false;
    // Friends courts have one host so two players cannot race to start.
    if (this.friends && id !== undefined && id !== this.host) return false;
    if (this.friends && !isSnowballSport(this.sportId)) {
      if (this.phase !== "waiting" || id === undefined ||
          [...this.peers.values()].filter(p => p.connected).length < 2)
        return false;
      this.lobbyRevision++;
      this.beginCountdown();
      return true;
    }
    this.lobbyRevision++;
    if (this.phase !== "waiting" || !this.hasReadyRoster()) return false;
    this.beginCountdown();
    return true;
  }
  private get minimumPlayers() {
    if (this.sportId === "snowball-teams") return 2 * SNOWBALL_TEAMS_MIN_PER_SIDE;
    return this.sportId === "crypt-guardian" ? 1 : 2;
  }
  private hasReadyRoster() {
    if (this.sportId === "snowball-teams")
      return snowballTeamsStartStatus([...this.peers.values()]) === "start";
    return this.readyCount >= this.minimumPlayers && this.readyCount === this.peers.size;
  }
  private beginCountdown() {
    this.phase = "countdown";
    this.countdown = MULTIPLAYER_LOBBY_TICKS;
  }
  private reconcileCountdown() {
    if (this.phase !== "countdown") return;
    if (this.friends && !isSnowballSport(this.sportId)) {
      if ([...this.peers.values()].filter(p => p.connected).length >= this.minimumPlayers)
        return;
    }
    this.phase = "waiting";
    this.countdown = 0;
    this.seatWaitingQueue();
  }
  private resumeReplayCountdown() {
    if (!this.replayCountdown || this.phase !== "waiting" || !this.hasReadyRoster()) return;
    this.beginCountdown();
  }
  drop(id: string) {
    this.lobbyRevision++;
    const observer = this.observers.get(id);
    if (observer) {
      observer.connected = false;
      this.tryRematch();
      return;
    }
    const p = this.peers.get(id);
    if (!p) return;
    p.connected = false;
    this.suspend(id, true);
    this.reconcileCountdown();
    this.tryRematch();
  }
  remove(id: string) {
    this.lobbyRevision++;
    const wasPlayer = this.peers.delete(id);
    this.observers.delete(id);
    this.queue = this.queue.filter((key) => key !== id);
    this.reassignHost();
    if (wasPlayer) {
      this.reconcileCountdown();
      if (this.phase === "waiting") {
        this.assign();
        this.seatWaitingQueue();
      } else this.session.setParticipantActive(id, false);
    }
    this.tryRematch();
    this.resumeReplayCountdown();
  }
  reconnect(id: string) {
    this.lobbyRevision++;
    const observer = this.observers.get(id);
    if (observer) {
      observer.connected = true;
      observer.generation++;
      this.seatWaitingQueue();
      this.tryRematch();
      this.resumeReplayCountdown();
      return this.peers.get(id) ?? observer;
    }
    const p = this.peers.get(id);
    if (!p) throw Error("Seat expired");
    p.connected = true;
    p.generation++;
    p.lastSeq = p.ack = 0;
    p.lastRequested = -1;
    p.ledger = [];
    p.margins = [];
    p.safetyCancel = false;
    p.queue = [];
    p.held = {};
    p.effective = {};
    p.lastInput = p.lastControl = this.tick;
    p.feedback = {
      sampleSeq: 0,
      sampleCount: 0,
      minimumMargin: 0,
      lowMargin: 0,
      lateReceipts: 0,
      rejections: 0,
      rejectionReasons: emptyRejectionReasons(),
      emptySlots: 0,
      neutralizations: 0,
      botTransitions: 0,
    };
    p.suspended = true;
    p.active = false;
    if (this.sportId === "snowball-teams") this.session.setParticipantActive(id, false);
    this.tryRematch();
    this.resumeReplayCountdown();
    if (this.sportId === "snowball-teams") this.startFullCourt();
    return this.peers.get(id) ?? this.observers.get(id) ?? p;
  }
  suspend(id: string, suspended: boolean) {
    const p = this.peers.get(id);
    if (!p) return;
    const active = !suspended && p.connected && !this.eliminated.has(p.playerId);
    if (p.suspended === suspended && p.active === active)
      return;
    this.lobbyRevision++;
    p.suspended = suspended;
    p.active = active;
    for (const q of p.queue) this.terminal(p, q.seq, "inactive");
    p.safetyCancel = false;
    p.queue = [];
    p.held = {};
    p.effective = {};
    p.lastInput = p.lastControl = this.tick;
    this.session.setParticipantActive(id, p.active);
  }
  private terminal(p: Peer, seq: number, reason?: InputDisposition["reason"]) {
    const d = p.ledger.find((d) => d.seq === seq);
    if (d) {
      d.status = reason ? "rejected" : "executed";
      if (reason) {
        d.reason = reason;
        p.feedback.rejections++;
        p.feedback.rejectionReasons[reason]++;
      }
    }
    while (p.ledger.length && p.ledger[0].status !== "accepted")
      p.ack = p.ledger.shift()!.seq;
  }
  heartbeat(id: string, value: unknown) {
    const p = this.peers.get(id),
      v = value as Heartbeat;
    if (
      !p ||
      !v ||
      !p.connected ||
      p.suspended ||
      this.eliminated.has(p.playerId) ||
      v.epoch !== this.epoch ||
      v.generation !== p.generation ||
      v.revision !== this.session.getControllerRevision(id)
    )
      return false;
    // Bound heartbeat liveness independently of command admission.
    if (this.tick - p.lastInput < 6) return false;
    p.lastInput = this.tick;
    return true;
  }
  receive(id: string, value: unknown) {
    const p = this.peers.get(id),
      v = validateInput(value, this.sportId);
    if (!p || !v || this.eliminated.has(p.playerId) || !p.connected || p.suspended || this.phase !== "playing")
      return false;
    if (this.tick - p.window >= 60) {
      p.window = this.tick;
      p.received = 0;
    }
    if (++p.received > 90) return false;
    const currentRevision = this.session.getControllerRevision(id);
    const transfer = this.session.getControllerTransfer(id);
    const supportsPassTransfer = supportsPassControlTransfer(this.sportId);
    let queuedRevision =
      currentRevision === undefined
        ? undefined
        : currentRevision + (transfer?.pending ? 1 : 0);
    // Prediction can already own the next athlete while its ordered switch is
    // still in flight. Admit only revisions justified by earlier queued switch
    // intentions; exact ownership is checked again at execution. A failed switch
    // therefore never authorizes the following command to control another player.
    for (const queued of p.queue)
      if (
        queued.revision === queuedRevision &&
          ((!isSnowballSport(this.sportId) && queued.command.switch) || (supportsPassTransfer && transfer?.canSwitch && queued.command.pass)) &&
        queued.epoch === this.epoch &&
        queued.generation === p.generation
      )
        queuedRevision = queuedRevision! + 1;
    const staleRevision =
      currentRevision !== undefined && v.revision < currentRevision;
    const admissibleRevision =
      currentRevision !== undefined &&
      v.revision >= currentRevision &&
      v.revision <= queuedRevision!;
    if (
      v.epoch !== this.epoch ||
      v.generation !== p.generation ||
      p.ledger.length + (v.seq - p.lastSeq) > NETWORK_LIMITS.historyFrames ||
      v.seq <= p.lastSeq ||
      v.seq - p.lastSeq > NETWORK_LIMITS.historyFrames ||
      v.tick <= p.lastRequested ||
      (!admissibleRevision && !staleRevision)
    )
      return false;
    // Reactivation changes revision; let the client receive that revision before accepting commands.
    if (!p.active) {
      p.active = true;
      this.lobbyRevision++;
      this.session.setParticipantActive(id, true);
      p.lastInput = this.tick;
      return false;
    }
    const next = this.session.getTick() + 1;
    for (let seq = p.lastSeq + 1; seq < v.seq; seq++) {
      p.ledger.push({
        seq,
        requestedTick: 0,
        status: "rejected",
        reason: "sequence-gap",
      });
      p.feedback.rejections++;
      p.feedback.rejectionReasons["sequence-gap"]++;
    }
    // Missing sequence numbers are now explicitly terminal, not silently skipped.
    while (p.ledger.length && p.ledger[0].status !== "accepted")
      p.ack = p.ledger.shift()!.seq;
    p.lastSeq = v.seq;
    p.lastRequested = v.tick;
    p.lastInput = this.tick;
    if (staleRevision) {
      // This packet arrived reliably but belongs to an athlete no longer owned
      // by this participant. Terminate its exact sequence without executing it;
      // a later valid command must not misreport it as transport loss.
      p.ledger.push({ seq: v.seq, requestedTick: v.tick, status: "accepted" });
      this.terminal(p, v.seq, "revision");
      return false;
    }
    if (this.inOpeningHold() &&
        (v.tick <= MULTIPLAYER_OPENING_TICKS ||
          this.session.getTick() + NETWORK_LIMITS.lateGraceTicks < MULTIPLAYER_OPENING_TICKS)) {
      p.ledger.push({ seq: v.seq, requestedTick: v.tick, status: "accepted" });
      this.terminal(p, v.seq, "inactive");
      return false;
    }
    // Near the release boundary a client clock can lead authority slightly.
    // Only post-release slots are queued, and the hold never executes them.
    const margin = v.tick - next;
    p.margins.push(margin);
    if (p.margins.length > 60) p.margins.shift();
    const sorted = [...p.margins].sort((a, b) => a - b);
    p.feedback.sampleSeq = v.seq;
    p.feedback.sampleCount++;
    p.feedback.minimumMargin = sorted[0];
    p.feedback.lowMargin = sorted[Math.floor((sorted.length - 1) * 0.1)];
    if (margin < 0) p.feedback.lateReceipts++;
    const executionTick = Math.max(
      v.tick,
      next + (p.safetyCancel ? 1 : 0),
      (p.queue.at(-1)?.executionTick ?? 0) + 1,
    );
    const d: InputDisposition = {
      seq: v.seq,
      requestedTick: v.tick,
      executionTick,
      status: "accepted",
    };
    p.ledger.push(d);
    const reason =
      executionTick - v.tick > NETWORK_LIMITS.lateGraceTicks
        ? "expired"
        : executionTick > this.session.getTick() + NETWORK_LIMITS.maxFutureTicks
          ? "future"
          : p.queue.length >= NETWORK_LIMITS.pendingFrames ||
              p.ledger.length > NETWORK_LIMITS.historyFrames
            ? "capacity"
            : undefined;
    if (reason) {
      // An expired release cancels unsafe held charge at current time, never shoots late.
      if (
        v.command.strikeReleased ||
        v.command.cancel ||
        // A rejected fake never applies a held-level transition.
        (isSnowballSport(this.sportId) && !v.command.fake && p.held.duckHeld === true && v.command.duckHeld !== true) ||
        (this.sportId === "crypt-guardian" && v.command.passHeld === false)
      ) {
        for (const queued of p.queue) this.terminal(p, queued.seq, "cancelled");
        p.queue = [];
        p.safetyCancel = true;
        p.held = {};
        p.effective = { cancel: true };
        p.lastControl = -Infinity;
      } else if (isSnowballSport(this.sportId) && !v.command.fake && !v.command.sprintHeld && p.held.sprintHeld) {
        // Dropping a speed modifier must not cancel a charge or discard queued throws.
        p.held = { ...p.held, sprintHeld: false };
      }
      this.terminal(p, v.seq, reason);
      return false;
    }
    p.queue.push({ ...v, executionTick });
    return true;
  }
  playNext(id: string) {
    const observer = this.observers.get(id);
    if (!this.friends || !observer?.connected || observer.queued) return false;
    observer.queued = true;
    this.queue.push(id);
    this.seatWaitingQueue();
    this.tryRematch();
    this.resumeReplayCountdown();
    this.lobbyRevision++;
    return true;
  }
  leaveQueue(id: string) {
    const observer = this.observers.get(id);
    if (!observer?.connected || !observer.queued) return false;
    observer.queued = false;
    this.queue = this.queue.filter(queuedId => queuedId !== id);
    this.lobbyRevision++;
    return true;
  }
  private waitingQueueSeats(eligible: number) {
    const seats = Math.min(eligible, this.capacity - this.peers.size);
    const count = this.peers.size + seats;
    if (this.assemblingTeamsReplay && count >= this.minimumPlayers && count % 2)
      return Math.max(0, seats - 1);
    return seats;
  }
  // A waiting court is already assembling its next match. Once countdown
  // starts, only the results transition is allowed to assign a different seat.
  private seatWaitingQueue() {
    if (!this.friends || this.phase !== "waiting") return;
    const eligible = this.connectedQueue();
    const queued = eligible.slice(0, this.waitingQueueSeats(eligible.length));
    let slots: Map<string, string> | undefined;
    if (this.assemblingTeamsReplay) {
      const peers = [...this.peers.values()];
      const planned = this.balancedReplaySlots([...peers, ...queued.map(id => this.observers.get(id)!)]);
      if (planned && peers.every(peer => planned.get(peer.id) === peer.playerId)) slots = planned;
    }
    for (const id of queued) {
      const observer = this.observers.get(id)!;
      this.observers.delete(id);
      const peer = this.join(id, observer.name, undefined, observer.skin, observer.preferredSide, slots?.get(id));
      peer.generation = observer.generation + 1;
      peer.matchesPlayed = observer.matchesPlayed;
      peer.ready = this.replayCountdown;
    }
    this.queue = this.queue.filter(id => this.observers.has(id));
  }
  rematch(id: string) {
    const p = this.peers.get(id);
    if (!p?.connected || p.rematch || this.phase !== "results") return;
    p.rematch = true;
    this.lobbyRevision++;
    this.tryRematch();
  }
  private tryRematch(expired = false) {
    if (this.phase !== "results") return;
    const peers = [...this.peers.values()];
    const connected = peers.filter(peer => peer.connected);
    const queued = this.connectedQueue();
    const voters = connected.filter(peer => peer.rematch);
    if (this.rotatesSnowballPlayers) {
      voters.sort((a, b) => a.consecutiveMatches - b.consecutiveMatches || a.matchesPlayed - b.matchesPlayed ||
        Number(a.playerId.slice(7)) - Number(b.playerId.slice(7)));
    }
    const returning = voters.map(peer => peer.id);
    const chosen = [...queued, ...returning].slice(0, this.capacity);
    if (!expired) {
      const voterReconnecting = peers.some(peer => peer.rematch && !peer.connected);
      if (!returning.length || chosen.length < this.minimumPlayers ||
          connected.length !== returning.length || voterReconnecting) return;
    }

    if (this.friends && this.sportId === "snowball-teams" &&
        chosen.length >= this.minimumPlayers && chosen.length % 2) {
      const last = chosen.at(-1)!;
      // A promoted watcher also frees space for any voter trimmed from the lineup.
      if (this.observers.has(last) || this.observers.size < this.watcherCapacity || queued.length)
        chosen.pop();
    }
    const nextFriendsSeats = this.friends ? this.reseatFriends(chosen, returning) : [];
    if (!this.friends) {
      for (const id of this.peers.keys()) {
        if (!chosen.includes(id)) this.peers.delete(id);
      }
    }
    if (!chosen.length && !this.friends) {
      this.phase = "closing";
      return;
    }

    this.epoch++;
    this.phase = "waiting";
    this.countdown = 0;
    this.result = undefined;
    this.eliminated.clear();
    if (this.shuffle) {
      const modes: SportId[] = [
        "cryptball",
        "cryptkick",
        "rift-volley",
        "cryptcheck",
        "crypt-dodge",
      ];
      // A seeded coprime stride visits all five activities before repeating.
      const stride = 1 + (this.encounterSeed % 4);
      this.sportId = modes[(modes.indexOf(this.sportId) + stride) % modes.length]!;
    }
    this.createNextSession();
    const replaySlots = this.balancedReplaySlots(nextFriendsSeats);
    for (const member of nextFriendsSeats) {
      const peer = this.join(
        member.id, member.name, undefined, member.skin,
        member.preferredSide,
        replaySlots?.get(member.id) ??
          ("playerId" in member && isSnowballSport(this.sportId) ? member.playerId : undefined),
      );
      peer.generation = member.generation + 1;
      peer.matchesPlayed = member.matchesPlayed;
      if ("playerId" in member) peer.consecutiveMatches = member.consecutiveMatches;
    }

    for (const peer of this.peers.values()) {
      peer.ready = true;
      peer.rematch = false;
      peer.safetyCancel = false;
      peer.queue = [];
      peer.ack = peer.lastSeq = 0;
      peer.lastRequested = -1;
      peer.ledger = [];
      peer.margins = [];
      peer.feedback = {
        ...peer.feedback,
        sampleSeq: 0,
        sampleCount: 0,
        minimumMargin: 0,
        lowMargin: 0,
      };
      if (!this.friends) peer.generation++;
      peer.held = {};
      peer.effective = {};
      peer.active = false;
    }
    this.assign();
    this.reassignHost();
    this.lobbyRevision++;
    this.replayCountdown = chosen.length > 0;
    this.resumeReplayCountdown();
  }
  private balancedReplaySlots(members: readonly (Peer | WaitingObserver)[]) {
    if (this.sportId !== "snowball-teams" || members.length < this.minimumPlayers || members.length % 2)
      return;
    const assignments = new Map<string, string>();
    const available = new Set(this.seatOrder);
    const remaining: [number, number] = [members.length / 2, members.length / 2];
    const assign = (id: string, slot: number) => {
      assignments.set(id, `player-${slot}`);
      available.delete(slot);
      remaining[this.slotSide(slot)]--;
    };
    const assignSide = (id: string, side: Team) =>
      assign(id, [...available].find(slot => this.slotSide(slot) === side)!);

    // Keep as many incumbents in their exact slots as the balanced roster permits.
    for (const member of members) {
      if ("playerId" in member && remaining[member.team])
        assign(member.id, Number(member.playerId.slice(7)));
    }
    for (const member of members) {
      const side = member.preferredSide;
      if (!assignments.has(member.id) && side !== undefined && remaining[side])
        assignSide(member.id, side);
    }
    for (const member of members) {
      if (!assignments.has(member.id)) assignSide(member.id, remaining[0] ? 0 : 1);
    }
    return assignments;
  }
  private reseatFriends(chosen: string[], returning: string[]) {
    const previous = new Map(
      [...this.observers.values(), ...this.peers.values()].map(p => [p.id, p]),
    );
    const seats = chosen.map(id => previous.get(id)!);
    // Reseat returning Snowball players first so they can keep their existing slots.
    if (isSnowballSport(this.sportId))
      seats.sort((a, b) => Number("playerId" in b) - Number("playerId" in a));
    for (const id of chosen) this.observers.delete(id);
    this.queue = this.queue.filter(id => this.observers.has(id));
    const queued = this.rotatesSnowballPlayers;
    for (const id of returning) {
      if (chosen.includes(id) || this.observers.size >= this.watcherCapacity) continue;
      const peer = this.peers.get(id)!;
      this.observers.set(id, {
        id,
        name: peer.name,
        connected: true,
        generation: peer.generation + 1,
        matchesPlayed: peer.matchesPlayed,
        queued,
        preferredSide: this.sportId === "snowball-teams" ? peer.preferredSide ?? peer.team : undefined,
        skin: peer.skin,
      });
      if (queued) this.queue.push(id);
    }
    this.peers.clear();
    return seats;
  }
  private createNextSession() {
    this.session = createCryptballSession({
      sportId: this.sportId,
      teamIds: this.teamIds,
      seed: this.sportId === "crypt-guardian" ? this.encounterSeed : this.epoch,
    });
    const checkpoint = this.session.capture();
    checkpoint.state.epoch = this.epoch;
    this.session.restore(checkpoint);
  }
  private inOpeningHold() {
    return this.session.getTick() < MULTIPLAYER_OPENING_TICKS && this.session.getPhase() === "ready";
  }

  advance() {
    this.tick++;
    if (this.phase === "countdown" && --this.countdown <= 0) {
      this.phase = "playing";
      this.replayCountdown = false;
      this.eliminated.clear();
      this.session = createCryptballSession({
        teamIds: this.teamIds,
        seed:
          this.sportId === "crypt-guardian" ? this.encounterSeed : this.epoch,
        sportId: this.sportId,
        ...(isSnowballSport(this.sportId) && {
          snowballActiveIds: this.sportId === "snowball" && this.fillBots
            ? this.seatOrder.map(slot => `player-${slot}`)
            : [...this.peers.values()].map(peer => peer.playerId),
        }),
      });
      this.session.setParticipants(
        [...this.peers.values()].map((p) => ({
          id: p.id,
          team: p.team,
          playerId: p.playerId,
          active: p.connected && !p.suspended,
        })),
      );
      const checkpoint = this.session.capture();
      checkpoint.state.epoch = this.epoch;
      // Preserve the Guardian's wake interval measured from the first live tick.
      if (checkpoint.state.guardian)
        checkpoint.state.guardian.nextAttack += MULTIPLAYER_OPENING_TICKS - checkpoint.state.phaseTicks;
      checkpoint.state.phase = "ready";
      checkpoint.state.phaseTicks = MULTIPLAYER_OPENING_TICKS;
      this.session.restore(checkpoint);
      this.result = {
        epoch: this.epoch,
        sportId: this.sportId,
        teamIds: [...checkpoint.state.teamIds],
        roster: checkpoint.state.players.map(({ id: playerId, team }) => {
          const peer = [...this.peers.values()].find(p => p.playerId === playerId);
          return {
            playerId,
            team,
            kind: peer ? "human" : "bot",
            ...(peer && { participantId: peer.id, name: peer.name }),
            ...(isSnowballSport(this.sportId) && {
              skin: peer?.skin ?? SNOWBALL_SKINS[Number(playerId.slice(7)) % SNOWBALL_SKINS.length],
              avatarColor: this.sportId === "snowball-teams" ? DEFAULT_TEAM_IDS[team] : snowballSeatColor(Number(playerId.slice(7))),
            }),
          };
        }),
      };
      for (const p of this.peers.values()) {
        if (this.rotatesSnowballPlayers) {
          p.consecutiveMatches++;
          p.matchesPlayed++;
        }
        p.active = p.connected && !p.suspended;
        p.lastInput = p.lastControl = this.tick;
        p.safetyCancel = false;
        p.queue = [];
        p.held = {};
        p.effective = {};
      }
      return;
    }
    if (this.phase !== "playing") {
      if (this.phase === "results" && this.resultsTicksRemaining === 0)
        this.tryRematch(true);
      return;
    }
    if (this.inOpeningHold()) {
      this.session.stepParticipants({});
      if (this.session.getTick() === MULTIPLAYER_OPENING_TICKS) {
        // The lobby's connected seats get the ordinary liveness window once
        // they can send controls, even if rendering the stadium takes time.
        for (const p of this.peers.values()) p.lastInput = p.lastControl = this.tick;
      }
      return;
    }
    const commands: Record<string, CommandFrame> = {};
    const target = this.session.getTick() + 1;
    for (const p of this.peers.values()) {
      if (
        this.eliminated.has(p.playerId) || !p.connected ||
        p.suspended ||
        this.tick - p.lastInput >= NETWORK_LIMITS.botTicks
      ) {
        if (p.active) {
          p.active = false;
          this.lobbyRevision++;
          if (this.sportId !== "snowball-teams") p.feedback.botTransitions++;
          this.session.setParticipantActive(p.id, false);
        }
        for (const q of p.queue) this.terminal(p, q.seq, "inactive");
        p.safetyCancel = false;
        p.queue = [];
        p.held = {};
        p.effective = {};
        continue;
      }
      if (!p.active) continue;
      let cmd: CommandFrame = heldCommand(p.held, this.sportId);
      const next = p.queue[0];
      if (p.safetyCancel) {
        cmd = { cancel: true };
        p.held = {};
        p.lastControl = this.tick;
        p.safetyCancel = false;
      } else if (next && next.executionTick <= target) {
        p.queue.shift();
        const valid =
          next.executionTick === target &&
          next.revision === this.session.getControllerRevision(p.id) &&
          next.generation === p.generation &&
          next.epoch === this.epoch;
        if (valid) {
          cmd = {
            ...next.command,
            origin: {
              epoch: this.epoch,
              generation: p.generation,
              participantId: p.id,
              seq: next.seq,
            },
          };
          p.held = heldCommand(cmd, this.sportId);
          p.lastControl = this.tick;
        }
        this.terminal(p, next.seq, valid ? undefined : "revision");
      } else p.feedback.emptySlots++;
      if (
        !p.queue.length &&
        this.tick - p.lastControl >= NETWORK_LIMITS.quietTicks
      ) {
        if (!p.effective.cancel) p.feedback.neutralizations++;
        cmd = { cancel: true };
        p.held = {};
      }
      p.effective = cmd.cancel
        ? { cancel: true }
        : heldCommand(cmd, this.sportId);
      commands[p.id] = cmd;
    }
    const revisions = new Map(
      [...this.peers.values()].map((peer) => [
        peer.id,
        this.session.getControllerRevision(peer.id),
      ]),
    );
    this.session.stepParticipants(commands);
    if (this.sportId === "snowball") {
      const athletes = this.session.observe().snowball?.athletes;
      for (const peer of this.peers.values()) {
        if (athletes?.[peer.playerId]?.health !== 0 || this.eliminated.has(peer.playerId)) continue;
        this.eliminated.add(peer.playerId);
        this.suspend(peer.id, peer.suspended);
      }
    }
    for (const peer of this.peers.values()) {
      if (
        revisions.get(peer.id) !== this.session.getControllerRevision(peer.id)
      ) {
        // Held state belongs to the athlete/revision that admitted it. The new
        // athlete receives only a fresh command bearing its exact revision.
        peer.held = {};
        peer.effective = {};
      }
    }
    if (this.session.getPhase() === "results") {
      this.phase = "results";
      this.resultsAt = this.tick;
      if (this.result && this.sportId !== "snowball") {
        const { participantStats } = this.session.capture().state;
        this.result = {
          ...this.result,
          roster: this.result.roster.map(entry => {
            const stats = entry.participantId && participantStats[entry.participantId];
            return stats ? { ...entry, stats: { ...stats } } : entry;
          }),
        };
      }
    }
  }
  snapshot(
    id: string,
    events: Snapshot["events"],
    checkpoint = this.session.capture(),
    serverTime = performance.now(),
    serverDebt = 0,
  ): Snapshot {
    const p = this.peers.get(id)!;
    // A queued neutral input can arrive several ticks before execution. Only
    // give active peers a bound on continued running, never a queued command.
    let snowStops: Snapshot["snowStops"];
    if (isSnowballSport(this.sportId) && this.phase === "playing" && p.active) {
      for (const runner of this.peers.values()) {
        if (runner === p || !runner.active || runner.safetyCancel ||
            !(runner.effective.moveX || runner.effective.moveY)) continue;
        // A stop estimate based on current velocity is unreliable during a speed ramp.
        const actor = checkpoint.state.players.find(player => player.id === runner.playerId);
        if (!actor || actor.slideTicks || actor.slideRecovery || actor.charging) continue;
        for (const input of runner.queue) {
          if (input.generation !== runner.generation || input.epoch !== this.epoch ||
              input.revision !== this.session.getControllerRevision(runner.id) ||
              input.command.cancel || input.command.slide || input.command.skid || input.command.jump) break;
          const { moveX = 0, moveY = 0 } = input.command;
          if (moveX ** 2 + moveY ** 2 > SNOWBALL_DEAD_ZONE ** 2) {
            // The client computes distance from the measured speed at this
            // checkpoint. Wait for a speed-up to arrive before bounding it.
            if (input.command.sprintHeld && !runner.effective.sprintHeld) break;
            continue;
          }
          const remaining = input.executionTick - checkpoint.state.tick - 1;
          if (remaining >= 0 && remaining < NETWORK_LIMITS.snowStopHorizon)
            (snowStops ??= {})[runner.playerId] = remaining;
          break;
        }
      }
    }
    return {
      ...(snowStops && { snowStops }),
      snapshotSeq: ++this.snapshotSeq,
      serverTime,
      serverDebt,
      phase: this.phase,
      receivedSeq: p.lastSeq,
      terminalSeq: p.ack,
      dispositions: p.ledger.map((d) => ({ ...d })),
      feedback: {
        ...p.feedback,
        rejectionReasons: { ...p.feedback.rejectionReasons },
      },
      sportId: this.sportId,
      version: PROTOCOL,
      build: BUILD,
      epoch: this.epoch,
      tick: checkpoint.state.tick,
      ack: p.ack,
      generation: p.generation,
      participantId: id,
      remote: Object.fromEntries(
        [...this.peers.values()]
          .filter((p) => p.active)
          .map((p) => [p.id, { ...p.effective }]),
      ),
      checkpoint,
      events,
    };
  }
  observerSnapshot(
    events: Snapshot["events"],
    checkpoint = this.session.capture(),
    serverTime = performance.now(),
    serverDebt = 0,
  ): Snapshot {
    return {
      observer: true,
      snapshotSeq: ++this.snapshotSeq,
      serverTime,
      serverDebt,
      phase: this.phase,
      receivedSeq: 0,
      terminalSeq: 0,
      dispositions: [],
      feedback: {
        sampleSeq: 0,
        sampleCount: 0,
        minimumMargin: 0,
        lowMargin: 0,
        lateReceipts: 0,
        rejections: 0,
        rejectionReasons: emptyRejectionReasons(),
        emptySlots: 0,
        neutralizations: 0,
        botTransitions: 0,
      },
      sportId: this.sportId,
      version: PROTOCOL,
      build: BUILD,
      epoch: this.epoch,
      tick: checkpoint.state.tick,
      ack: 0,
      generation: 1,
      participantId: "observer",
      remote: {},
      checkpoint,
      events,
    };
  }
  get resultsTicksRemaining() {
    return this.phase === "results"
      ? Math.max(0, REMATCH_TICKS - (this.tick - this.resultsAt))
      : 0;
  }
  lobby(): Lobby {
    return {
      ...(this.sportId === "snowball" && { fillBots: this.fillBots, botFillOwner: this.host }),
      ...(this.friends && { host: this.host }),
      returning: [...this.peers.values()].filter(p => p.connected && p.rematch).map(p => p.id),
      resultsTicksRemaining: this.resultsTicksRemaining,
      ...(this.phase === "results" && { result: this.result }),
      ...(this.sportId === "snowball-teams" && this.phase === "playing" && { lineup: this.result?.roster }),
      friends: this.friends,
      spectators: [...this.observers.values()].map(({ id, name, connected, generation, queued }) => ({
        id, name, connected, generation, queued,
      })),
      queue: [...this.queue],
      shuffle: this.shuffle,
      teamIds: this.teamIds,
      sportId: this.sportId,
      protocol: PROTOCOL,
      build: BUILD,
      roomId: this.roomId,
      private: this.privateRoom,
      capacity: this.capacity,
      phase: this.phase,
      epoch: this.epoch,
      countdown: this.countdown,
      seats: [...this.peers.values()].map(
        ({
          id,
          name,
          team,
          playerId,
          role,
          connected,
          ready,
          active,
          generation,
          avatarColor,
          skin,
        }) => ({
          id,
          name,
          team,
          playerId,
          role,
          connected,
          ready,
          active,
          generation,
          ...(skin === undefined ? {} : { skin }),
          ...(avatarColor === undefined ? {} : { avatarColor }),
        }),
      ),
    };
  }
}
