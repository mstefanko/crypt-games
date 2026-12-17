import { afterEach, describe, expect, it, vi } from "vitest";
import { MatchAuthority } from "../../cryptball-server/src/model";
import { FixedScheduler } from "../../../packages/game-runtime/src/scheduler";
import {
  encodeSnapshot,
  decodeSnapshot,
  PROTOCOL,
  NETWORK_LIMITS,
  MULTIPLAYER_LOBBY_TICKS,
  MULTIPLAYER_OPENING_TICKS,
  TICK_MS,
  type InputPacket,
} from "../protocol";
import type { Observation } from "../src/contract";
import { FrameInterpolation } from "../src/online/frame-interpolation";
import { createOnlineSession } from "../src/online/session";
import { FIXED } from "../sim/rules";
import { SnowballMotion } from "../src/online/snowball-motion";
import { createCryptballSession } from "../sim/session";
import { OrderedLink } from "./helpers/ordered-link";

const transport = vi.hoisted(() => ({ rooms: [] as unknown[] }));
vi.mock("@colyseus/sdk", async (original) => ({
  ...(await original<object>()),
  Client: class {
    async joinOrCreate() {
      return transport.rooms.shift();
    }
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  transport.rooms.length = 0;
});

const profiles: { name: string; oneWay: number; jitter: number; sprint?: boolean }[] = [
  { name: "20 ms", oneWay: 10, jitter: 0 },
  { name: "80 ms", oneWay: 40, jitter: 0 },
  { name: "150 ms", oneWay: 75, jitter: 0 },
  { name: "150 ms with jitter", oneWay: 75, jitter: 30 },
  { name: "150 ms with jitter and sprint to jog", oneWay: 75, jitter: 30, sprint: true },
];

describe.each(["snowball", "snowball-teams"] as const)(
  "%s remote running",
  (sport) => {
    it.each(profiles)(
      "settles remote stops through $name RTT",
      async ({ oneWay, jitter, sprint }) => {
        let now = 0;
        vi.spyOn(performance, "now").mockImplementation(() => now);
        vi.stubGlobal("sessionStorage", {
          getItem: () => null,
          setItem: () => {},
          removeItem: () => {},
        });
        const authority = new MatchAuthority("motion", false, sport);
        for (let i = 0; i < authority.capacity; i++) {
          authority.join(`p${i}`, "Guest");
          authority.ready(`p${i}`);
        }
        authority.start();
        for (
          let i = 0;
          i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS;
          i++
        )
          authority.advance();
        const runner = authority.peers.get("p0")!.playerId;
        const sign = sport === "snowball" ? -1 : 1;
        if (sprint) {
          const saved = authority.session.capture();
          const runnerState = saved.state.players.find(p => p.id === runner)!;
          Object.assign(runnerState, { x: 160 * FIXED, y: -64 * FIXED });
          for (const p of saved.state.players) {
            if (p !== runnerState && p.y < 0) p.y = 64 * FIXED;
          }
          authority.session.restore(saved);
        }
        const clients = [];
        for (let i = 0; i < authority.capacity; i++) {
          const id = `p${i}`;
          const messages = new Map<string, (value: unknown) => void>();
          const delay = (_sent: number, ordinal: number) =>
            oneWay + Math.sin(ordinal * 1.71) * jitter;
          const up = new OrderedLink(delay),
            down = new OrderedLink(delay);
          const snapshot = (
            events: Parameters<MatchAuthority["snapshot"]>[1] = [],
            resyncId?: number,
          ) => {
            const packet = authority.snapshot(id, events, undefined, now);
            if (resyncId !== undefined) packet.resyncId = resyncId;
            const bytes = encodeSnapshot(packet);
            down.send(now, () => messages.get("snapshot")!(bytes));
          };
          transport.rooms.push({
            roomId: "motion",
            sessionId: id,
            reconnectionToken: `motion:${id}`,
            reconnection: {},
            onMessage: (type: string, cb: (value: unknown) => void) =>
              messages.set(type, cb),
            onDrop: () => {},
            onReconnect: () => {},
            onLeave: () => {},
            onError: () => {},
            send: (type: string, value: InputPacket & { id: number }) =>
              up.send(now, () => {
                if (type === "input") authority.receive(id, value);
                if (type === "heartbeat") authority.heartbeat(id, value);
                if (type === "resync") snapshot([], value.id);
                if (type === "ping") {
                  const pong = {
                    ...value,
                    serverTime: now,
                    tick: authority.session.getTick(),
                    epoch: authority.epoch,
                    phase: authority.phase,
                    serverDebt: 0,
                  };
                  down.send(now, () => messages.get("pong")!(pong));
                }
              }),
          });
          const client = createOnlineSession({
            endpoint: "ws://motion",
            sportId: sport,
          });
          await client.connect("quick");
          expect(client.inputNeutralPending).toBe(true);
          messages.get("lobby")!(authority.lobby());
          snapshot();
          const interpolation = new FrameInterpolation();
          let observation: Observation;
          function capture() {
            const correction = client.takePresentationCorrection();
            if (correction)
              interpolation.correct(
                correction.before,
                correction.after,
                now,
                correction.key,
                correction.reset,
              );
            const previous = client.takePreviousPrediction();
            if (previous) interpolation.capture(previous);
            observation = client.observe();
            interpolation.capture(observation);
          }
          const scheduler = new FixedScheduler(
            () => {
              const moveX =
                i !== 0
                  ? 0
                  : !sprint && now >= 1800 && now < 2300
                    ? sign
                    : now >= 3000 && now % 1000 < 300
                      ? sign * (Math.floor(now / 1000) % 2 ? 1 : -1)
                      : 0;
              client.step({ moveX, ...(sprint && { sprintHeld: now < 3000 || (!!moveX && now % 1000 < 170) }) });
              if (i < 2) capture();
            },
            () => {
              throw new Error("Unexpected client simulation debt");
            },
          );
          scheduler.resume();
          scheduler.advance(0);
          clients.push({
            client,
            snapshot,
            up,
            down,
            draw() {
              client.update();
              if (i < 2) capture();
              const alpha = scheduler.advance(now, client.predictionRate);
              if (i >= 2 || now < 3000) return null;
              const before = interpolation.drawCaptured(
                observation,
                now,
                alpha,
              );
              const frame = client.presentFrame(
                before,
                observation,
                observation.tick - 1 + alpha,
              );
              return { frame, before };
            },
          });
        }

        let serverAt = TICK_MS,
          clientAt = TICK_MS;
        const attempts: {
          position: number;
          predicted: number;
          authority: number;
        }[][] = [];
        for (now = 0; now < 7950; now++) {
          for (const { up, down } of clients) {
            up.deliver(now);
            down.deliver(now);
          }
          if (now >= serverAt) {
            serverAt += TICK_MS;
            authority.advance();
            if (authority.tick % 3 === 0) {
              const events = authority.session.drainEvents();
              for (const client of clients) client.snapshot(events);
            }
          }
          if (now < clientAt) continue;
          clientAt += TICK_MS;
          const draws = clients.map((c) => c.draw());
          // The runner holds sprint from the first sample, including the neutral latch.
          if (sprint && now >= 2000 && now < 2020) expect(clients[0].client.inputNeutralPending).toBe(false);
          if (!draws[0] || !draws[1] || now % 1000 >= 940) continue;
          const [local, remote] = draws;
          const actor = (observation: Observation, id: string) =>
            observation.players.find((p) => p.id === id)!;
          // The final presentation layer neither delays the controlling actor nor
          // changes any input or rule state.
          expect(actor(local.frame, runner)).toBe(actor(local.before, runner));
          expect(actor(remote.frame, remote.frame.controlledId)).toBe(
            actor(remote.before, remote.before.controlledId),
          );
          expect(remote.frame.remainingTicks).toBe(
            remote.before.remainingTicks,
          );
          expect(remote.frame.snowball).toBe(remote.before.snowball);
          const index = Math.floor(now / 1000) - 3;
          (attempts[index] ??= []).push({
            position: actor(remote.frame, runner).x / FIXED,
            predicted: actor(remote.before, runner).x / FIXED,
            authority: actor(authority.session.observe(), runner).x / FIXED,
          });
        }
        expect(attempts).toHaveLength(5);
        expect(clients[0].client.inputNeutralPending).toBe(false);
        clients[0].client.releaseInput();
        expect(clients[0].client.inputNeutralPending).toBe(true);
        for (const run of attempts) {
          const start = run[0].authority,
            end = run.at(-1)!.authority;
          const direction = Math.sign(end - start);
          expect(Math.abs(end - start)).toBeGreaterThan(20);
          const maxOvershoot = Math.max(
            ...run.map((r) => (r.position - end) * direction),
          );
          const predictedOvershoot = Math.max(
            ...run.map((r) => (r.predicted - end) * direction),
          );
          const maxBackwardStep = Math.max(
            ...run
              .slice(1)
              .map((r, i) => (run[i].position - r.position) * direction),
          );
          expect(predictedOvershoot).toBeGreaterThan(5);
          expect(maxOvershoot).toBeLessThan(predictedOvershoot);
          const jogLimit = oneWay <= 40 ? 3.2 : jitter ? 12 : 9;
          // The delayed replica can still be carrying the sprint level when
          // authority has already switched to jog or stopped.
          expect(maxOvershoot).toBeLessThanOrEqual(sprint ? jogLimit * 1.25 : jogLimit);
          if (sprint) expect(run.at(-1)!.position).toBeCloseTo(end, 1);
          expect(maxBackwardStep).toBeLessThanOrEqual(oneWay <= 40 ? 2 : 3);
        }
      },
      15000,
    );
  },
);

describe.each(["snowball", "snowball-teams"] as const)(
  "%s presentation transitions",
  (sportId) => {
    function fixture() {
      const session = createCryptballSession({ sportId, mode: "practice" });
      const state = session.observe();
      const runner = state.players.find(
        (p) =>
          p.id !== state.controlledId &&
          (state.snowball?.athletes[p.id]?.health ||
            state.dodge?.balls.some((b) => b.mode.holderId === p.id)),
      )!;
      const playerId = runner.id;
      const controller = { id: "remote", playerId, active: true, revision: 0 };
      Object.assign(state, { tick: 600, phase: "play" });
      if (state.dodge) state.dodge.subphase = "live";
      for (const p of state.players)
        Object.assign(p, { x: -220 * FIXED, y: -68 * FIXED });
      Object.assign(runner, { x: 186 * FIXED, y: 58 * FIXED, vx: 96 * FIXED });
      function pose(tick: number, x: number, y = 58) {
        const s = structuredClone(state);
        s.tick = tick;
        Object.assign(s.players.find((p) => p.id === playerId)!, {
          x: x * FIXED,
          y: y * FIXED,
        });
        return s;
      }
      const player = (s: Observation) =>
        s.players.find((p) => p.id === playerId)!;
      const motion = new SnowballMotion();
      motion.ingest(pose(600, 186), 0, [controller]);
      motion.ingest(pose(603, 190), 50, [controller]);
      return { motion, controller, pose, player };
    }

    it("carries a held ball with the submitted root, skipping dives and bot takeover", () => {
      const { motion, controller, pose, player } = fixture();
      const moving = pose(612, 203);
      const drawn = motion.draw(moving, moving, 66, 80);
      const dx = player(drawn).x - player(moving).x;
      expect(dx).toBeLessThan(0);
      expect(player(moving).x).toBe(203 * FIXED);
      if (moving.dodge) {
        const held = (s: Observation) =>
          s.dodge!.balls.find((b) => b.mode.holderId === player(s).id)!;
        expect(held(drawn).physical.x - held(moving).physical.x).toBe(dx);
        expect(held(drawn).physical.y).toBe(held(moving).physical.y);
      }
      const diving = pose(613, 205);
      player(diving).slideTicks = 14;
      expect(motion.draw(diving, diving, 83, 80)).toBe(diving);
      const bot = pose(606, 194);
      motion.ingest(bot, 100, [{ ...controller, active: false }]);
      expect(motion.draw(moving, moving, 101, 80)).toBe(moving);
    });

    it("uses measured sprint and jog steps to bound delayed stop projections", () => {
      const { motion, controller, pose, player } = fixture();
      const snapshot = (tick: number, x: number, speed: number) => {
        const s = pose(tick, x);
        player(s).vx = speed * FIXED;
        return s;
      };
      motion.reset();
      motion.ingest(snapshot(600, 182, 120), 0, [controller]);
      // 12 units in 6 ticks exceeds the jog plausibility bound of 11.6.
      motion.ingest(snapshot(606, 194, 120), 100, [controller], { [controller.playerId]: 1 });
      const predictedSprint = snapshot(618, 217, 120);
      expect(player(motion.draw(predictedSprint, predictedSprint, 101, 150)).x / FIXED).toBe(196);

      motion.ingest(snapshot(609, 199, 96), 150, [controller], { [controller.playerId]: 1 });
      const predictedJog = snapshot(621, 222, 96);
      expect(player(motion.draw(predictedJog, predictedJog, 151, 150)).x / FIXED).toBeCloseTo(200.6, 2);

      motion.ingest(snapshot(612, 200.6, 0), 200, [controller]);
      const stopped = motion.draw(predictedJog, predictedJog, 201, 150);
      expect(player(stopped)).toMatchObject({ x: Math.round(200.6 * FIXED), vx: 0 });
      player(predictedJog).slideRecovery = 3;
      expect(motion.draw(predictedJog, predictedJog, 202, 150)).toBe(predictedJog);
    });

    it("keeps a remote stop correction and its held ball inside the cut", () => {
      const { motion, controller, pose, player } = fixture();
      motion.reset();
      motion.ingest(pose(600, 230, 76), 0, [controller]);
      const stopped = pose(603, 232, 76);
      player(stopped).vx = 0;
      motion.ingest(stopped, 50, [controller]);
      const source = pose(605, 230, 76);
      const held = (s: Observation) => s.dodge?.balls.find(b => b.mode.holderId === player(s).id);
      if (source.dodge) Object.assign(held(source)!.physical, { x: 80321 - 77 * FIXED, y: 77 * FIXED });
      const drawn = motion.draw(source, source, 66, 80);
      expect(player(drawn)).toMatchObject({ x: 232 * FIXED, y: 76 * FIXED });
      if (source.dodge) {
        const ball = held(drawn)!.physical;
        expect(ball.x + ball.y).toBe(80321);
        expect(ball.x).toBe(held(source)!.physical.x + FIXED);
        expect(ball.y).toBe(held(source)!.physical.y - FIXED);
      }
    });

    it.each(["charge", "body"])(
      "eases into and out of %s without losing the drawn position",
      (kind) => {
        const { motion, pose, player, controller } = fixture();
        const view = (tick: number, active: boolean) => {
          const s = pose(tick, 203);
          if (active && kind === "charge") player(s).charging = true;
          if (active && kind === "body")
            Object.assign(s.players.find((p) => p.id === s.controlledId)!, {
              x: 215 * FIXED,
              y: 58 * FIXED,
            });
          return s;
        };
        let previous = 0;
        for (let i = 0; i <= 15; i++) {
          const active = i > 0 && i < 6;
          const at = 66 + i * 17;
          if (i % 3 === 2) {
            const sample = view(606 + i, active);
            player(sample).x = (190 + i / 3) * FIXED;
            motion.ingest(sample, at, [controller]);
          }
          const s = view(612 + i, active);
          const x = player(motion.draw(s, s, at, 80)).x / FIXED;
          if (i) expect(Math.abs(x - previous)).toBeLessThanOrEqual(2);
          if (!i || i === 15) expect(x).toBeLessThan(198);
          if (i === 5) expect(x).toBe(203);
          previous = x;
        }
      },
    );

    it("keeps the predicted pose near body contact and during protection", () => {
      const { motion, pose, player } = fixture();
      const close = pose(612, 203);
      const local = close.players.find((p) => p.id === close.controlledId)!;
      Object.assign(local, { x: 215 * FIXED, y: 58 * FIXED });
      expect(motion.draw(close, close, 66, 80)).toBe(close);
      const protectedView = pose(613, 205);
      player(protectedView).immunityTicks = 10;
      expect(motion.draw(protectedView, protectedView, 83, 80)).toBe(
        protectedView,
      );
    });

    it("skips cover crossings and clears walking state when the controller changes", () => {
      const { motion, controller, pose, player } = fixture();
      const approaching = pose(612, 203);
      motion.draw(approaching, approaching, 66, 80);
      // The correction crosses cover although both ends are legal.
      const location = pose(613, 1, 15);
      expect(player(motion.draw(location, location, 83, 80))).toBe(
        player(location),
      );
      motion.ingest(pose(606, 194), 100, [{ ...controller, revision: 1 }]);
      expect(player(motion.draw(approaching, approaching, 116, 80))).toBe(
        player(approaching),
      );
    });
  },
);

describe.each(["snowball", "snowball-teams"] as const)(
  "%s stop metadata",
  (sport) => {
    it("bounds walking with the accepted stop tick without sending future aim, buttons or observer hints", () => {
      const room = new MatchAuthority("stops", false, sport);
      for (let i = 0; i < room.capacity; i++) {
        room.join(`p${i}`, "Guest");
        room.ready(`p${i}`);
      }
      room.start();
      for (
        let i = 0;
        i < MULTIPLAYER_LOBBY_TICKS + MULTIPLAYER_OPENING_TICKS;
        i++
      )
        room.advance();
      const runner = room.peers.get("p0")!;
      const tick = room.session.getTick();
      const packet = {
        epoch: room.epoch,
        generation: runner.generation,
        revision: room.session.getControllerRevision("p0")!,
      };
      expect(
        room.receive("p0", {
          ...packet,
          seq: 1,
          tick: tick + 1,
          command: { moveX: 1, aim: 0 },
        }),
      ).toBe(true);
      room.advance();
      expect(
        room.receive("p0", {
          ...packet,
          seq: 2,
          tick: tick + 4,
          command: {
            moveX: 0,
            aim: 76,
            strikePressed: true,
            strikeHeld: true,
          },
        }),
      ).toBe(true);
      const wire = room.snapshot("p1", []);
      const decoded = decodeSnapshot(encodeSnapshot(wire));
      expect(decoded.snowStops).toEqual({ [runner.playerId]: 2 });
      expect(decoded.remote.p0?.aim).toBe(0);
      expect(decoded.remote.p0?.strikeHeld).toBeFalsy();
      expect(room.snapshot("p0", []).snowStops).toBeUndefined();
      expect(room.observerSnapshot([]).snowStops).toBeUndefined();
      expect(() =>
        decodeSnapshot(encodeSnapshot({ ...wire, version: PROTOCOL - 1 })),
      ).toThrow();
      for (const invalid of [-1, 0.5, NETWORK_LIMITS.snowStopHorizon])
        expect(
          decodeSnapshot(
            encodeSnapshot({
              ...wire,
              snowStops: { [runner.playerId]: invalid },
            }),
          ).snowStops,
        ).toBeUndefined();
      room.advance();
      room.advance();
      expect(room.snapshot("p1", []).snowStops?.[runner.playerId]).toBe(0);
      room.advance();
      expect(room.snapshot("p1", []).snowStops).toBeUndefined();
      // A command at the transport ceiling is not a presentation hint yet.
      expect(
        room.receive("p0", {
          ...packet,
          seq: 3,
          tick: tick + 5,
          command: { moveX: 1 },
        }),
      ).toBe(true);
      room.advance();
      expect(
        room.receive("p0", {
          ...packet,
          seq: 4,
          tick: tick + 5 + NETWORK_LIMITS.maxFutureTicks,
          command: { moveX: 0 },
        }),
      ).toBe(true);
      expect(room.snapshot("p1", []).snowStops).toBeUndefined();
    });
  },
);
