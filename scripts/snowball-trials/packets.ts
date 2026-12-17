import { isDeepStrictEqual } from "node:util";
import { MatchAuthority } from "../../apps/cryptball-server/src/model";
import { decodeSnapshot, encodeSnapshot, MAX_SNOWBALL_PACKET_BYTES, NETWORK_LIMITS } from "../../apps/cryptball/protocol";
import { distribution } from "./measure";
import { createScriptPolicy, health, isLive, type Sport, type trialSession } from "./session";

// The production MessagePack codec writes both signs of integer zero as zero.
function normalizeWireZero(value: unknown): unknown {
  if (Object.is(value, -0)) return 0;
  if (Array.isArray(value)) return value.map(normalizeWireZero);
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeWireZero(entry)]));
  return value;
}

export function profilePackets(sport: Sport, tickLimit = 1200, inputSeed = 201, maxRate = false, sessionSeed = 1) {
  const room = new MatchAuthority(`yard-m0-${sport}`, true, sport, false, true, 8);
  // The authority uses its epoch as the Snowball session seed at kickoff.
  room.epoch = sessionSeed;
  for (let i = 0; i < 8; i++) {
    const peer = room.admit(`peer-${i}`, `Script ${i}`, undefined, "play", undefined, i < 4 ? 0 : 1);
    room.ready(peer.id);
    room.admit(`watch-${i}`, `Watch ${i}`, undefined, "watch");
  }
  room.start();
  const phaseOf = () => room.phase;
  if (phaseOf() !== "countdown" || room.peers.size !== 8 || room.observers.size !== 8)
    throw Error("Could not start the eight-player, eight-observer Yard trial");

  const packetSamples: { authorityTick: number; tick: number; role: "player" | "observer"; id: string;
    bytes: number | null; snapshotMs: number; encodeMs: number | null; decodeMs: number | null; events: number; shots: number; error?: string }[] = [];
  const stepSamples: { tick: number; live: boolean; ms: number }[] = [];
  const packetErrors: string[] = [];
  const inputSamples: { authorityTick: number; peer: string; requestedTick: number; ms: number; accepted: boolean }[] = [];
  const script = createScriptPolicy();
  const windowTicks = 60, receiveLimit = 90;
  let activeTick = 0;
  for (let i = 0; i < tickLimit; i++) {
    const before = phaseOf();
    const state = room.session.observe();
    const live = isLive(state);
    if (before === "playing" && live) {
      const participants: ReturnType<typeof trialSession>["participants"] =
        [...room.peers.values()].filter(peer => peer.active).map((peer) => ({
          id: `role-${peer.team}-${peer.playerId.slice(7)}`, playerId: peer.playerId, team: peer.team,
        }));
      const frames = maxRate ? {} : script(state, participants, inputSeed, activeTick);
      // Fresh admission window: fill all legal future slots before the
      // first advance, then replenish one slot per tick for 59 ticks.
      const requests = !maxRate ? 1 : activeTick === 0 ? NETWORK_LIMITS.maxFutureTicks :
        activeTick < windowTicks ? 1 : 0;
      for (const p of participants) {
        if (!health(state, p.playerId)) continue;
        const peer = [...room.peers.values()].find(candidate => candidate.playerId === p.playerId)!;
        for (let packet = 0; packet < requests; packet++) {
          const requestedTick = Math.max(state.tick + 1, peer.lastRequested + 1);
          const input = {
            epoch: room.epoch, generation: peer.generation, revision: room.session.getControllerRevision(peer.id),
            seq: peer.lastSeq + 1, tick: requestedTick,
            command: maxRate ? { aim: (inputSeed + requestedTick) % 256 } : frames[p.id] ?? {},
          };
          const start = performance.now();
          const accepted = room.receive(peer.id, input);
          inputSamples.push({ authorityTick: room.tick, peer: peer.id, requestedTick,
            ms: performance.now() - start, accepted });
          if (!accepted) throw Error(`Input rejected for ${peer.id} at tick ${state.tick}`);
        }
      }
      activeTick++;
    }
    const started = performance.now();
    room.advance();
    stepSamples.push({ tick: room.tick, live: before === "playing" && live, ms: performance.now() - started });
    const phase = phaseOf();
    if (room.tick % 3 === 0 || before !== phase) {
      const events = room.session.drainEvents();
      const checkpoint = room.session.capture();
      const next = checkpoint.state;
      const shots = next.snowball?.shots.length ?? next.dodge!.balls.filter(b => b.mode.state === "hostile-flight").length;
      const encode = (role: "player" | "observer", id: string) => {
        const start = performance.now();
        const snapshot = role === "player"
          ? room.snapshot(id, events, checkpoint, start) : room.observerSnapshot(events, checkpoint, start);
        let bytes: number | null = null;
        let error: string | undefined;
        const snapshotMs = performance.now() - start;
        let encodeMs: number | null = null, decodeMs: number | null = null;
        try {
          const encodeStart = performance.now();
          const encoded = encodeSnapshot(snapshot);
          encodeMs = performance.now() - encodeStart;
          bytes = encoded.byteLength;
          const decodeStart = performance.now();
          const decoded = decodeSnapshot(encoded);
          decodeMs = performance.now() - decodeStart;
          if (!isDeepStrictEqual(decoded, snapshot) &&
            !isDeepStrictEqual(decoded, normalizeWireZero(snapshot)))
            throw Error("Packet round trip mismatch");
        } catch (failure) {
          error = String(failure);
          packetErrors.push(`${room.tick}/${id}: ${error}`);
        }
        packetSamples.push({ authorityTick: room.tick, tick: next.tick, role, id,
          bytes, snapshotMs, encodeMs, decodeMs, events: events.length, shots, ...(error && { error }) });
      };
      for (const id of room.peers.keys()) encode("player", id);
      // Production encodes once and shares these bytes across all observers.
      encode("observer", "shared-by-8");
    }
    if (phase === "results" || (maxRate && activeTick >= windowTicks + NETWORK_LIMITS.maxFutureTicks - 1)) break;
  }
  const admittedPerPeer = Object.fromEntries([...room.peers.keys()].map(id =>
    [id, inputSamples.filter(sample => sample.peer === id && sample.accepted).length]));
  if (maxRate && [...room.peers.values()].some(peer =>
    admittedPerPeer[peer.id] !== Math.min(receiveLimit, windowTicks + NETWORK_LIMITS.maxFutureTicks - 1) ||
      peer.ack !== peer.lastSeq || peer.feedback.rejections > 0))
    throw Error("Max-rate profile did not admit and execute the complete legal window");
  return {
    sport, inputSeed, sessionSeed: room.epoch, scenario: maxRate ? "aim-only-max-legal-admission-window" : "scripted",
    input: {
      admittedPerPeer, authorityWindow: { ticks: windowTicks, receiveLimit, futureTicks: NETWORK_LIMITS.maxFutureTicks },
      timingScope: "Protocol object validation and authority admission inside MatchAuthority.receive",
      objectValidationAndAdmissionMs: distribution(inputSamples.map(s => s.ms)),
    }, players: room.peers.size, observers: room.observers.size, activeTick,
    tick: distribution(stepSamples.filter(s => s.live).map(s => s.ms)),
    bytes: Object.fromEntries((["player", "observer"] as const).map(role => [role,
      distribution(packetSamples.filter(s => s.role === role && s.bytes !== null).map(s => s.bytes!)),
    ])),
    codecs: {
      snapshotBuildMs: distribution(packetSamples.map(s => s.snapshotMs)),
      snapshotEncodeMs: distribution(packetSamples.flatMap(s => s.encodeMs === null ? [] : [s.encodeMs])),
      snapshotDecodeMs: distribution(packetSamples.flatMap(s => s.decodeMs === null ? [] : [s.decodeMs])),
    },
    maxShots: Math.max(...packetSamples.map(p => p.shots)),
    hardLimitBytes: MAX_SNOWBALL_PACKET_BYTES,
    overTarget: packetSamples.filter(p => p.bytes !== null && p.bytes >= 24576).length,
    packetErrors, packetSamples, stepSamples, inputSamples,
  };
}

export function packetProfileSuite(sport: Sport) {
  const profiles = [201, 202, 203, 204, 205].map(seed => profilePackets(sport, 1200, seed, false, seed));
  const maxRate = profilePackets(sport, 1200, 201, true, 201);
  const bytes = (role: "player" | "observer") => distribution(profiles.flatMap(p =>
    p.packetSamples.flatMap(sample => sample.role === role && sample.bytes !== null ? [sample.bytes] : [])));
  const stripSamples = ({ packetSamples: _packets, stepSamples: _steps, inputSamples: _inputs, ...summary }: typeof maxRate) => summary;
  return {
    sport, profiles: profiles.map(stripSamples), maxRate: stripSamples(maxRate),
    bytes: { player: bytes("player"), observer: bytes("observer") },
    tick: distribution(profiles.flatMap(p => p.stepSamples.filter(s => s.live).map(s => s.ms))),
    maxShots: Math.max(...profiles.map(p => p.maxShots)),
    overTarget: profiles.reduce((count, p) => count + p.overTarget, 0),
    packetErrors: [...profiles, maxRate].flatMap(p => p.packetErrors.map(error => `${p.scenario}/${p.inputSeed}/${error}`)),
    raw: [...profiles, maxRate].map(({ scenario, inputSeed, packetSamples, stepSamples, inputSamples }) =>
      ({ scenario, inputSeed, packetSamples, stepSamples, inputSamples })),
  };
}
