import { Room, type Client } from "@colyseus/core";
import {
  BUILD,
  PROTOCOL,
  REMATCH_EXPIRED,
  FRIENDS_OBSERVER_CAP,
  NETWORK_LIMITS,
  encodeSnapshot,
  resolveSportId,
  validatePing,
  validateResync,
  type ResyncRequest,
} from "@onepage/cryptball/protocol";
import { ROSTER } from "@onepage/cryptball/sim";
import { MatchAuthority } from "./model";
import { work } from "./metrics";
import {
  authorizeFriendsCreation,
  consumeCourtTicket,
  canCreateCourt,
  type CourtIntent,
} from "./friends";
const watcherCapacity = Number(process.env.CRYPTBALL_FRIENDS_VIEWERS_PER_COURT ?? FRIENDS_OBSERVER_CAP);
if (!Number.isInteger(watcherCapacity) || watcherCapacity < 0 || watcherCapacity > FRIENDS_OBSERVER_CAP)
  throw Error(`CRYPTBALL_FRIENDS_VIEWERS_PER_COURT must be an integer from 0 to ${FRIENDS_OBSERVER_CAP}`);

export const service = {
  draining: false,
  overloaded: false,
  rooms: new Set<CryptballRoom>(),
  snapshots: 0,
  bytes: 0,
  rejected: 0,
  droppedSlow: 0,
  debt: 0,
  maxRooms: 25,
  heartbeatsAccepted: 0,
  heartbeatsRejected: 0,
  resyncRequested: 0,
  resyncRejected: 0,
  resyncServed: 0,
  maxBacklogDuration: 0,
  peerOutbound: new Map<string, { bytes: number; backlogDuration: number }>(),
};
/** Transport-specific hook verified against @colyseus/ws-transport 0.18.4. */
export function pendingBytes(client: Client): number {
  const ref = client.ref as { bufferedAmount?: number };
  return typeof ref?.bufferedAmount === "number"
    ? ref.bufferedAmount
    : Infinity;
}
export class CryptballRoom extends Room {
  maxClients: number = ROSTER.playerCount;
  maxMessagesPerSecond = 100;
  authority!: MatchAuthority;
  groupKey?: string;
  private memberClients = new Map<string, Client>();
  membersInCourt() {
    return [...this.memberClients].map(([memberId, client]) => ({
      memberId,
      sessionId: client.sessionId,
    }));
  }
  private last = 0;
  private debt = 0;
  private emptyAt: number | null = null;
  private lobbyKey = "";
  private lobbyEpoch = 0;
  private lobbyDirtyKey = "";
  private stableSince = 0;
  private resync = new Map<string, { at: number; request: ResyncRequest }>();
  private backlogSince = new Map<string, number>();
  private slowDropped = new Set<string>();
  async onCreate(options: {
    private?: boolean;
    groupKey?: string;
    friendsCreationKey?: string;
    shuffle?: boolean;
    build?: string;
    protocol?: number;
    sportId?: unknown;
  }) {
    const friends = this.roomName === "friends-court";
    if (friends && !authorizeFriendsCreation(options))
      throw Error("Join through your friends lobby");
    if (!canCreateCourt(friends)) throw Error("Service unavailable");
    if (options.build !== BUILD || options.protocol !== PROTOCOL)
      throw Error("Refresh to update Cryptball");
    const sportId = resolveSportId(options.sportId);
    if (sportId === "crypt-guardian")
      throw Error("Crypt Guardian is solo only for now.");
    this.groupKey = friends ? options.groupKey : undefined;
    this.authority = new MatchAuthority(
      this.roomId,
      options.private === true,
      sportId,
      friends ? false : options.shuffle === true,
      friends,
      friends ? watcherCapacity : 0,
    );
    this.maxClients =
      this.authority.capacity + this.authority.watcherCapacity;
    this.seatReservationTimeout = 10;
    service.rooms.add(this);
    await this.setPrivate(options.private === true);
    await this.setMetadata({
      shuffle: this.authority.shuffle,
      sportId,
      build: BUILD,
      protocol: PROTOCOL,
      createdAt: Date.now(),
    });
    this.onMessage("ping", (c, v) => {
      if (validatePing(v))
        c.send("pong", {
          ...v,
          serverTime: performance.now(),
          tick: this.authority.session.getTick(),
          epoch: this.authority.epoch,
          phase: this.authority.phase,
          serverDebt: this.debt,
        });
    });
    this.onMessage("heartbeat", (c, v) =>
      this.authority.heartbeat(c.sessionId, v)
        ? service.heartbeatsAccepted++
        : service.heartbeatsRejected++,
    );
    this.onMessage("resync", (c, v) => {
      service.resyncRequested++;
      const p = this.authority.peers.get(c.sessionId),
        now = performance.now();
      if (
        !p ||
        !validateResync(v) ||
        v.epoch !== this.authority.epoch ||
        v.generation !== p.generation
      ) {
        service.resyncRejected++;
        return;
      }
      const previous = this.resync.get(c.sessionId);
      if (previous && now - previous.at < NETWORK_LIMITS.resyncMinMs) {
        service.resyncRejected++;
        return;
      }
      this.resync.set(c.sessionId, { at: now, request: v });
    });
    this.onMessage("team", (c, value) => {
      const teamId =
        value && typeof value === "object" ? value.teamId : undefined;
      if (!this.authority.selectTeam(c.sessionId, teamId))
        c.send(
          "team-error",
          "Choose an available team while the lobby is waiting.",
        );
      this.sendLobby();
    });
    this.onMessage("avatar", (c, value) => {
      if (this.authority.selectAvatar(c.sessionId, value?.skin)) this.sendLobby();
      else c.send("avatar-error", "Choose a character while the lobby is waiting.");
    });
    this.onMessage("side", (c, value) => {
      if (this.authority.selectSide(c.sessionId, value?.side)) this.sendLobby();
      else c.send("team-error", "Choose an available side while the lobby is waiting.");
    });
    this.onMessage("bot-fill", (c, value) => {
      if (this.authority.setBotFill(c.sessionId, value?.fill)) this.sendLobby();
    });
    this.onMessage("ready", (c) => this.authority.ready(c.sessionId));
    this.onMessage("start", (c) => this.authority.start(c.sessionId));
    this.onMessage("play-next", (c) => {
      this.authority.playNext(c.sessionId);
      this.sendLobby();
    });
    this.onMessage("leave-queue", (c) => {
      if (this.authority.leaveQueue(c.sessionId)) this.sendLobby();
    });
    this.onMessage("rematch", (c) => {
      this.authority.rematch(c.sessionId);
      this.sendLobby(); // Announce playlist/epoch changes before new checkpoints.
    });
    this.onMessage("input", (c, v) => {
      if (!this.authority.receive(c.sessionId, v)) service.rejected++;
    });
    this.onMessage("suspend", (c) => this.authority.suspend(c.sessionId, true));
    this.onMessage("resume", (c) => this.resumePeer(c));
    this.last = performance.now();
    this.setSimulationInterval(() => this.pump(), 8);
  }
  onAuth(
    _client: Client,
    options: {
      build?: string;
      protocol?: number;
      sportId?: unknown;
      shuffle?: boolean;
      admissionTicket?: string;
      groupKey?: string;
      memberId?: string;
    },
  ) {
    if (
      service.draining ||
      options.build !== BUILD ||
      options.protocol !== PROTOCOL
    )
      throw Error("Refresh or retry matchmaking");
    const sportId = options.sportId !== undefined ? resolveSportId(options.sportId) : undefined;
    const joinShuffleQueue = options.shuffle === true && this.authority.shuffle &&
      sportId === this.authority.matchmakingSportId;
    if (sportId !== undefined && sportId !== this.authority.sportId && !joinShuffleQueue)
      throw Error(
        "This room plays a different sport. Select its sport to join.",
      );
    if (this.groupKey) {
      const ticket = consumeCourtTicket(options, this.roomId);
      if (!ticket) throw Error("Return to your friends lobby to join");
      if (!this.authority.canJoin(ticket.intent))
        throw Error("This court is full. Choose another court.");
      return ticket;
    }
    if (!this.authority.canJoin()) throw Error("Room unavailable");
    return true;
  }
  onJoin(
    client: Client,
    options: {
      name?: unknown;
      preferredTeamId?: unknown;
      preferredSide?: unknown;
      skin?: unknown;
      intent?: CourtIntent;
    },
  ) {
    const ticket = this.groupKey
      ? (client.auth as { memberId: string; name: string; intent: CourtIntent })
      : undefined;
    this.authority.admit(
      client.sessionId,
      ticket?.name ??
        (typeof options.name === "string" ? options.name : "Guest"),
      options.preferredTeamId,
      ticket?.intent ?? options.intent,
      options.skin,
      options.preferredSide,
    );
    // Commit the transfer only after destination admission succeeds.
    if (ticket) {
      for (const room of service.rooms) {
        const old = room.memberClients.get(ticket.memberId);
        if (old) {
          room.authority.remove(old.sessionId);
          room.memberClients.delete(ticket.memberId);
          old.leave(4000, "Switched court");
          room.sendLobby();
        }
      }
      this.memberClients.set(ticket.memberId, client);
    }
    this.sendLobby();
    this.sendSnapshot(client, []);
  }
  private hasSeat(client: Client) {
    return this.authority.peers.has(client.sessionId) || this.authority.observers.has(client.sessionId);
  }
  private closeExpiredSeat(client: Client) {
    if (this.authority.friends) client.leave(4002, "Back to friends lobby");
    else client.leave(REMATCH_EXPIRED, "Your rematch seat expired");
  }
  async onDrop(client: Client, code?: number) {
    const hadSeat = this.hasSeat(client);
    this.authority.drop(client.sessionId);
    this.sendLobby();
    if (!hadSeat || code === 4000 || code === 4001 || code === 4002 || code === REMATCH_EXPIRED) return;
    try {
      await this.allowReconnection(client, 15);
    } catch {
      /* onLeave removes the expired seat. */
    }
  }
  onReconnect(client: Client) {
    if (!this.hasSeat(client)) {
      this.closeExpiredSeat(client);
      return;
    }
    this.slowDropped.delete(client.sessionId);
    for (const [memberId, previous] of this.memberClients)
      if (previous.sessionId === client.sessionId)
        this.memberClients.set(memberId, client);
    this.authority.reconnect(client.sessionId);
    if (!this.hasSeat(client)) {
      this.closeExpiredSeat(client);
      return;
    }
    this.sendLobby();
    this.sendSnapshot(client, []);
  }
  onLeave(client: Client) {
    this.slowDropped.delete(client.sessionId);
    for (const [memberId, c] of this.memberClients)
      if (c.sessionId === client.sessionId) this.memberClients.delete(memberId);
    this.resync.delete(client.sessionId);
    this.backlogSince.delete(client.sessionId);
    service.peerOutbound.delete(`${this.roomId}:${client.sessionId}`);
    this.authority.remove(client.sessionId);
    this.sendLobby();
  }
  onDispose() {
    for (const key of service.peerOutbound.keys())
      if (key.startsWith(`${this.roomId}:`)) service.peerOutbound.delete(key);
    service.rooms.delete(this);
    if (service.rooms.size === 0) service.overloaded = false;
  }
  private resumePeer(client: Client) {
    // Lifecycle transitions use the next regular broadcast, including in the lobby.
    // Repeated resume messages must never amplify into full checkpoint responses.
    this.authority.suspend(client.sessionId, false);
  }
  private pump() {
    const pumpStarted = performance.now();
    try {
      const now = performance.now();
      this.debt += now - this.last;
      this.last = now;
      if (this.debt <= 250) {
        this.stableSince ||= now;
        if (
          now - this.stableSince > 5000 &&
          [...service.rooms].every((r) => r.debt <= 250)
        )
          service.overloaded = false;
      } else this.stableSince = 0;
      if (this.debt > 250) {
        service.overloaded = true;
        service.debt = Math.max(service.debt, this.debt);
      }
      if (this.debt > 1000) {
        this.authority.phase = "closing";
        this.broadcast("interrupted", "The match server could not keep up.");
        void this.disconnect();
        return;
      }
      let steps = 0;
      let snapshotDue = false;
      while (this.debt >= 1000 / 60 && steps++ < 4) {
        this.debt -= 1000 / 60;
        const tickStarted = performance.now();
        const previousPhase = this.authority.phase;
        this.authority.advance();
        work.tickMs.observe(performance.now() - tickStarted);
        snapshotDue ||= this.authority.tick % 3 === 0 ||
          (previousPhase === "countdown" && this.authority.phase === "playing") ||
          (previousPhase !== "results" && this.authority.phase === "results");
      }
      for (const client of this.clients) {
        if (!this.hasSeat(client)) this.closeExpiredSeat(client);
      }
      if (this.authority.epoch !== this.lobbyEpoch) this.sendLobby(false);
      if (snapshotDue) {
        // Capture only the newest state after catch-up; drain once to retain every event.
        const events = this.authority.session.drainEvents();
        const checkpoint = this.authority.session.capture();
        let observerBytes: Uint8Array | undefined;
        if (this.authority.observers.size) {
          try {
            const started = performance.now();
            observerBytes = encodeSnapshot(
              this.authority.observerSnapshot(
                events,
                checkpoint,
                now,
                this.debt,
              ),
            );
            work.encodeMs.observe(performance.now() - started);
          } catch {
            this.authority.phase = "closing";
            this.broadcast(
              "interrupted",
              "Match checkpoint exceeded its limit.",
            );
            void this.disconnect();
            return;
          }
        }
        for (const c of this.clients)
          this.sendSnapshot(c, events, checkpoint, observerBytes);
      }
      const phase = this.authority.phase;
      if (
        (!this.authority.friends &&
          (phase === "countdown" ||
            phase === "playing" ||
            phase === "results")) ||
        service.draining
      ) {
        if (!this.locked) void this.lock();
      } else if (this.locked) void this.unlock();
      if (
        ![
          ...this.authority.peers.values(),
          ...this.authority.observers.values(),
        ].some((p) => p.connected)
      ) {
        this.emptyAt ??= now;
        if (now - this.emptyAt > 16000) {
          void this.disconnect();
          return;
        }
      } else this.emptyAt = null;
      if (phase === "closing") {
        void this.disconnect();
        return;
      }
      this.sendLobby(false);
    } finally {
      work.pumpMs.observe(performance.now() - pumpStarted);
    }
  }
  private sendSnapshot(
    client: Client,
    events: Parameters<MatchAuthority["snapshot"]>[1],
    checkpoint?: ReturnType<MatchAuthority["session"]["capture"]>,
    observerBytes?: Uint8Array,
  ) {
    if (this.slowDropped.has(client.sessionId)) return;
    const observer = this.authority.observers.has(client.sessionId);
    if (!observer && !this.authority.peers.has(client.sessionId)) return;
    const pending = pendingBytes(client);
    if (pending > 0) {
      if (!this.backlogSince.has(client.sessionId))
        this.backlogSince.set(client.sessionId, performance.now());
    } else this.backlogSince.delete(client.sessionId);
    if (pending > 65536) {
      this.slowDropped.add(client.sessionId);
      service.droppedSlow++;
      client.leave(4001, "Connection too slow; return to the lobby");
      return;
    }
    try {
      const snapshot = observer
        ? observerBytes
          ? undefined
          : this.authority.observerSnapshot(
              events,
              checkpoint,
              performance.now(),
              this.debt,
            )
        : this.authority.snapshot(
            client.sessionId,
            events,
            checkpoint,
            performance.now(),
            this.debt,
          );
      const request = this.resync.get(client.sessionId);
      if (snapshot && request && request.request.id >= 0) {
        snapshot.resyncId = request.request.id;
        service.resyncServed++;
        request.request = { ...request.request, id: -1 };
      }
      let bytes: Uint8Array;
      if (observer && observerBytes) {
        bytes = observerBytes;
      } else {
        const encodeStarted = performance.now();
        bytes = encodeSnapshot(snapshot!);
        work.encodeMs.observe(performance.now() - encodeStarted);
      }
      work.payloadBytes.observe(bytes.byteLength);
      service.snapshots++;
      service.bytes += bytes.byteLength;
      const backlogDuration =
        performance.now() -
        (this.backlogSince.get(client.sessionId) ?? performance.now());
      const key = `${this.roomId}:${client.sessionId}`;
      service.peerOutbound.set(key, {
        bytes: (service.peerOutbound.get(key)?.bytes ?? 0) + bytes.byteLength,
        backlogDuration: Math.max(0, backlogDuration),
      });
      service.maxBacklogDuration = Math.max(
        service.maxBacklogDuration,
        backlogDuration,
      );
      client.sendBytes("snapshot", bytes);
    } catch {
      this.authority.phase = "closing";
      this.broadcast("interrupted", "Match checkpoint exceeded its limit.");
    }
  }
  private sendLobby(force = true) {
    const dirtyKey = `${this.authority.lobbyRevision}:${this.authority.phase}:${Math.ceil(this.authority.countdown / 15)}:${Math.ceil(this.authority.resultsTicksRemaining / 60)}`;
    if (!force && dirtyKey === this.lobbyDirtyKey) return;
    this.lobbyDirtyKey = dirtyKey;
    const lobby = this.authority.lobby(),
      key = JSON.stringify(lobby);
    if (key === this.lobbyKey) return;
    this.lobbyKey = key;
    this.lobbyEpoch = lobby.epoch;
    this.broadcast("lobby", lobby);
  }
}
