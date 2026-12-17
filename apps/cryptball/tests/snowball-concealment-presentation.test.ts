import { cameraBasis, STANDARD_CAMERA } from "@onepage/game-runtime-three/camera-basis";
import { describe, expect, test } from "vitest";
import { teamSnowballFlight } from "../sim/modes/snowball/flight";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { snowballActorVisible } from "../sim/modes/snowball/vision";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";
import { musicIntent } from "../src/audio-music-policy";
import { SnowballClosePass } from "../src/snowball-close-pass";
import { FrameInterpolation } from "../src/online/frame-interpolation";
import { snowballConcealmentViewer, snowballFriendlySource, snowballPlayerView, snowballProjectileVisible, snowballSourceVisible, snowballViewEvents } from "../src/snowball-concealment";
import { projectSnowballCourt } from "../src/snowball-camera";
import { incomingSnowballFlight, snowballDuelRival } from "../src/snowball-warning";
import { concealmentSeats, fixtureSeed, scriptConcealment, stageConcealment } from "./snowball-concealment-fixtures";

describe.each(["snowball", "snowball-teams"] as const)("%s concealment presentation", sportId => {
  function start(enabled: boolean, mapId: "lantern-lodge" | "timber-pass" = "lantern-lodge") {
    const session = createCryptballSession({ sportId, seed: fixtureSeed,
      snowballMap: getSnowballMap(mapId), snowballConcealment: enabled });
    while (session.getPhase() === "ready" || session.observe().dodge?.subphase === "countdown") session.step();
    return session;
  }

  test("Timber Pass keeps poses, inventory, and effects behind a sight blocker", () => {
    const session = start(true, "timber-pass");
    const { viewer, runner } = concealmentSeats(session);
    const state = session.observe();
    const local = state.players.find(p => p.id === viewer)!;
    const rival = state.players.find(p => p.id === runner)!;
    Object.assign(local, { x: -157 * F, y: -8 * F });
    Object.assign(rival, { x: -105 * F, y: -8 * F });
    const view = snowballPlayerView(state);
    expect(snowballActorVisible(state, viewer, runner)).toBe(false);
    expect(snowballConcealmentViewer(view)?.id).toBe(viewer);
    expect(view).toBe(state);
    if (sportId === "snowball-teams")
      expect(view.dodge!.balls.some(ball => ball.mode.holderId === runner)).toBe(true);

    const interpolation = new FrameInterpolation();
    interpolation.capture(view);
    const next = snowballPlayerView({ ...state, tick: state.tick + 1, players: state.players.map(p =>
      p.id === runner ? { ...p, x: p.x + 2 * F } : p) });
    interpolation.capture(next);
    expect(interpolation.drawCaptured(next, 16, 0.5).players.find(p => p.id === runner)?.x).toBe(rival.x + F);

    const point = { x: rival.x, y: rival.y };
    const events = [
      { ...point, z: 18 * F, tick: state.tick, playerId: runner, type: state.snowball ? "snowball-throw" : "dodge-throw" },
      { ...point, tick: state.tick, type: state.snowball ? "snowball-splat" : "snow-splat" },
    ];
    expect(snowballSourceVisible(view, runner)).toBe(true);
    expect(snowballFriendlySource(view, runner)).toBe(true);
    expect(snowballProjectileVisible(view, runner, point, 18 * F)).toBe(true);
    expect(snowballProjectileVisible(view, null, point, 18 * F)).toBe(true);
    expect(snowballViewEvents(view, events)).toBe(events);
  });

  test("filters held inventory, actor cues and duel bearing before rendering", () => {
    const session = start(true);
    const { viewer, runner, ally } = stageConcealment(session, [-160, -44], [-70, -32]);
    const state = session.observe();
    const view = snowballPlayerView(state);
    expect(view.players.map(p => p.id)).toContain(viewer);
    expect(view.players.map(p => p.id)).not.toContain(runner);
    if (ally) {
      expect(view.players.map(p => p.id)).toContain(ally);
      const witnessState = { ...state, controlledId: ally };
      expect(snowballActorVisible(witnessState, ally, runner)).toBe(false);
      const witness = witnessState.players.find(p => p.id === ally)!;
      Object.assign(witness, { x: -52 * F, y: -30 * F });
      expect(snowballPlayerView(witnessState).players.map(p => p.id)).toContain(runner);
      expect(snowballPlayerView(state).players.map(p => p.id)).not.toContain(runner);
      expect(state.dodge!.balls.some(b => b.mode.holderId === runner)).toBe(true);
      expect(view.dodge!.balls.some(b => b.mode.holderId === runner)).toBe(false);
    }
    const target = state.players.find(p => p.id === runner)!;
    const hiddenEvents: import("../sim/contract").CryptballEvent[] = ["snowball-ready", "slide", "snowball-throw", "dodge-throw", "dodge-ding", "snowball-hit"]
      .map(type => ({ type, tick: state.tick, playerId: runner, x: target.x, y: target.y }));
    hiddenEvents.push({ type: "snowball-splat", tick: state.tick, x: target.x, y: target.y });
    expect(snowballViewEvents(view, hiddenEvents)).toEqual([]);
    const myHit = { type: "snowball-hit", tick: state.tick, playerId: viewer, ownerId: runner };
    expect(snowballViewEvents(view, [myHit])).toEqual([myHit]);
    if (state.snowball) {
      state.snowball.activeIds = [viewer, runner];
    } else {
      for (const p of state.players) if (p.id !== viewer && p.id !== runner) state.dodge!.athletes[p.id].lives = 0;
    }
    expect(snowballDuelRival({ ...state, snowballConcealment: undefined }, viewer)?.id).toBe(runner);
    expect(snowballDuelRival(snowballPlayerView(state), viewer)).toBeUndefined();
    expect(snowballPlayerView({ ...state, controlledId: "" }).players).toEqual(state.players);
    expect(snowballPlayerView({ ...state, phase: "results" }).players).toEqual(state.players);
  });

  test("reacquires at the current pose and cannot interpolate a hidden path", () => {
    const session = start(true);
    const { viewer, runner } = stageConcealment(session, [-160, -44], [-121, -43]);
    const state = session.observe();
    const rival = state.players.find(p => p.id === runner)!;
    const interpolation = new FrameInterpolation();
    const frame = (t: number, x: number, y: number) => snowballPlayerView({
      ...state, tick: state.tick + t, players: state.players.map(p => p.id === rival.id ? { ...p, x: x * F, y: y * F } : p),
    });
    const before = frame(0, -121, -43);
    expect(before.players.map(p => p.id)).toContain(runner);
    interpolation.capture(before);
    const hidden = frame(1, -70, -32);
    const alternate = frame(1, -69, -32);
    expect(hidden.players.map(p => p.id)).not.toContain(runner);
    expect(hidden.players).toEqual(alternate.players);
    interpolation.capture(hidden);
    expect(interpolation.drawCaptured(hidden, 16, 0).players.some(p => p.id === runner)).toBe(false);
    const again = frame(2, -121, -43);
    interpolation.capture(again);
    expect(interpolation.drawCaptured(again, 32, 0).players.find(p => p.id === runner)?.x).toBe(-121 * F);
    expect(again.controlledId).toBe(viewer);
  });

  test("loses and reacquires at the stove corner without holding or interpolating across the hidden tick", () => {
    const session = start(true);
    const { runner } = stageConcealment(session, [-160, -44], [-65, -32]);
    const state = session.observe();
    const frame = (tick: number, y: number) => snowballPlayerView({
      ...state, tick: state.tick + tick,
      players: state.players.map(p => p.id === runner ? { ...p, y: y * F } : p),
    });
    const visible = (view: ReturnType<typeof frame>) => view.players.some(p => p.id === runner);
    expect(visible(frame(0, -32))).toBe(false);
    const edge = Array.from({ length: 36 }, (_, i) => -32 + i).find(y => visible(frame(0, y)));
    expect(edge).toBeDefined();
    const interpolation = new FrameInterpolation();
    for (const [tick, y, expected] of [[0, edge!, true], [1, edge! - 1, false], [2, edge! + 1, true], [3, edge! - 1, false]] as const) {
      const view = frame(tick, y);
      interpolation.capture(view);
      expect(interpolation.drawCaptured(view, 16 * (tick + 1), 0).players.find(p => p.id === runner)?.y)
        .toBe(expected ? y * F : undefined);
    }
  });

  test("enemy shots use flight sight and close-pass audio drops an occluded sample", () => {
    const session = start(true);
    const { viewer, runner, ally } = stageConcealment(session, [-160, -44], [-121, -43]);
    const state = session.observe();
    expect(snowballPlayerView(state).players.some(p => p.id === runner)).toBe(true);
    const behindStove = { x: -65 * F, y: -32 * F };
    expect(snowballProjectileVisible(state, runner, behindStove, 18 * F)).toBe(false);
    expect(snowballProjectileVisible(state, viewer, behindStove, 18 * F)).toBe(true);
    if (ally) expect(snowballProjectileVisible(state, ally, behindStove, 18 * F)).toBe(true);
    expect(snowballFriendlySource(state, runner)).toBe(false);
    const hiddenRelease = { ...behindStove, z: 18 * F, playerId: runner, tick: state.tick,
      type: state.snowball ? "snowball-throw" : "dodge-throw" };
    expect(snowballViewEvents(snowballPlayerView(state), [hiddenRelease])).toEqual([]);
    const visibleRival = state.players.find(p => p.id === runner)!;
    const impact = { x: visibleRival.x, y: visibleRival.y, playerId: runner, tick: state.tick,
      type: state.snowball ? "snowball-hit" : "snow-splat" };
    expect(snowballViewEvents(snowballPlayerView(state), [impact])).toEqual([impact]);
    const lost = snowballPlayerView({ ...state, players: state.players.map(p =>
      p.id === runner ? { ...p, ...behindStove } : p) });
    expect(snowballViewEvents(lost, [impact])).toEqual([]);

    // Samples on opposite sides of the north wall, with both paths at the
    // same near-miss distance. The shooter position is independent of the ball.
    const local = state.players.find(p => p.id === viewer)!;
    Object.assign(local, { x: -67 * F, y: -112 * F, slideTicks: 10 });
    const sample = (pass: SnowballClosePass, x: number, y: number, concealed = true) => {
      state.tick++;
      const shot = { x: x * F, y: y * F, z: 18 * F, vx: 4 * F, vy: 0 };
      if (state.snowball) state.snowball.shots = [{
        ...shot, ownerId: runner, sequence: 1, spawnTick: state.tick - 4, expiresTick: state.tick + 56,
      }];
      else {
        const ball = state.dodge!.balls[0];
        ball.retired = false;
        Object.assign(ball.physical, { ...shot, vx: shot.vx * 60 });
        Object.assign(ball.mode, { state: "hostile-flight", passerId: runner, attackingTeam: 1 - local.team,
          releaseTick: state.tick - 4 });
      }
      return pass.sample(concealed ? state : { ...state, snowballConcealment: undefined }, 1);
    };
    const pass = new SnowballClosePass();
    expect(sample(pass, -69, -94)).toBeUndefined();
    expect(sample(pass, -65, -94)).toBeUndefined();
    pass.reset();
    expect(sample(pass, -69, -94)).toBeUndefined();
    expect(sample(pass, -65, -130)).toBeUndefined();
    pass.reset();
    expect(sample(pass, -69, -130)).toBeUndefined();
    expect(sample(pass, -65, -130)).toBeDefined();
    pass.reset();
    expect(sample(pass, -69, -94, false)).toBeUndefined();
    expect(sample(pass, -65, -94, false)).toBeDefined();
  });

  test("a public approaching flight yields an anonymous bearing with its thrower hidden", () => {
    const session = start(true);
    const { viewer, runner } = stageConcealment(session, [-55, 71], [-120, 71]);
    const script = scriptConcealment(session);
    script.step({ [runner]: { strikePressed: true, strikeHeld: true, aim: 0 } });
    script.step({ [runner]: { strikeReleased: true, aim: 0 } });
    let flight;
    for (let i = 0; i < 14 && !flight; i++) {
      const state = session.observe();
      const shot = state.snowball?.shots.find(shot => shot.ownerId === runner);
      const ball = state.dodge?.balls.find(ball => ball.mode.state === "hostile-flight" && ball.mode.passerId === runner);
      if (shot) flight = { ...shot, age: state.tick - shot.spawnTick,
        duration: shot.expiresTick - shot.spawnTick, launch: undefined };
      if (ball) flight = { ...teamSnowballFlight(ball.physical, state.tick - ball.mode.releaseTick,
        { x: ball.mode.lastX, y: ball.mode.lastY }), ownerId: runner };
      if (!flight) script.step();
    }
    expect(flight).toBeDefined();
    const authority = session.observe();
    // Reuse the simulated flight with the thrower relocated behind the trunk.
    const view = snowballPlayerView({ ...authority, players: authority.players.map(p =>
      p.id === runner ? { ...p, x: -185 * F, y: 63 * F } : p) });
    expect(snowballSourceVisible(view, runner)).toBe(false);
    const local = view.players.find(p => p.id === viewer)!;
    const map = getSnowballMap("lantern-lodge");
    for (const basis of [STANDARD_CAMERA, cameraBasis(52, 38)]) {
      const foot = projectSnowballCourt(basis, local.x / F, local.y / F, sportId, 0, map);
      const narrow = { x: foot.x - 18, y: foot.y - 50, width: 36, height: 100 };
      const warning = incomingSnowballFlight([flight!], local, view.tick, sportId, narrow, [], undefined, basis, map);
      expect(warning).toBeDefined();
      expect(Object.keys(warning!).sort()).toEqual(["angle", "time", "x", "y"]);
      const broad = { x: foot.x - 160, y: foot.y - 90, width: 320, height: 180 };
      const edge = incomingSnowballFlight([flight!], local, view.tick, sportId, broad, [], undefined, basis, map, () => true);
      expect(edge).toBeDefined();
      expect(Math.min(
        Math.abs(edge!.x - (broad.x + 12)), Math.abs(edge!.x - (broad.x + broad.width - 12)),
        Math.abs(edge!.y - (broad.y + 12)), Math.abs(edge!.y - (broad.y + broad.height - 12)),
      )).toBeLessThan(1e-6);
    }
  });

  test.each([false, true])("west-door escape, hidden pack, south-door flank and shots | D=%s", enabled => {
    const session = start(enabled);
    const ids = stageConcealment(session, [-169, -43], [-151, -43]);
    const { viewer, runner } = ids;
    const script = scriptConcealment(session);
    const visible = () => snowballPlayerView(session.observe()).players.some(p => p.id === runner);
    const launch = (events: ReturnType<typeof script.fireAt>) =>
      events.some(e => e.playerId === runner && (e.type === "snowball-throw" || e.type === "dodge-throw"));
    const hit = (events: ReturnType<typeof script.fireAt>) =>
      events.some(e => e.playerId === viewer && (e.type === "snowball-hit" || e.type === "dodge-ding"));

    expect(visible()).toBe(true);
    script.move(runner, [-121, -43]);
    const blocked = script.fireAt(runner, [-69, -32]);
    expect(launch(blocked)).toBe(true);
    expect(blocked.some(e => e.coverId === "stove")).toBe(true);
    expect(hit(blocked)).toBe(false);
    for (const point of [[-121, -7], [-65, -7], [-65, -32]] as const) script.move(runner, point);
    expect(visible()).toBe(!enabled);
    const pack = script.step({ [runner]: { pack: true } });
    for (let t = 0; t < 35; t++) pack.push(...script.step());
    expect(pack.some(e => e.playerId === runner && e.type === "snowball-ready")).toBe(true);
    expect(visible()).toBe(!enabled);
    for (const point of [[-55, 16], [-55, 39], [-55, 71]] as const) script.move(runner, point);
    for (const point of [[-168, 44], [-120, 44], [-120, 71]] as const) script.move(viewer, point);
    expect(visible()).toBe(true);
    const clear = script.fireAt(runner, [-120, 71]);
    expect(launch(clear)).toBe(true);
    expect(hit(clear)).toBe(true);
    const returned = script.fireAt(viewer, [-55, 71]);
    expect(returned.some(e => e.playerId === runner && (e.type === "snowball-hit" || e.type === "dodge-ding"))).toBe(true);
    stageConcealment(session, [-65, -32], [-121, -43]);
    // Both athletes released in the exchange, so pack at the opposite end of
    // the stove before checking the reverse blockage.
    script.step({ [viewer]: { pack: true } });
    for (let t = 0; t < 35; t++) script.step();
    const reverse = script.fireAt(viewer, [-121, -43]);
    expect(reverse.some(e => e.coverId === "stove")).toBe(true);
  });
});


test("living Teams music uses friendly lives and public round state in D", () => {
  const session = createCryptballSession({ sportId: "snowball-teams", seed: fixtureSeed,
    snowballMap: getSnowballMap("lantern-lodge"), snowballConcealment: true });
  while (session.getPhase() === "ready" || session.observe().dodge?.subphase === "countdown") session.step();
  const { viewer, runner } = stageConcealment(session, [-160, -44], [-65, -32]);
  const state = session.observe();
  expect(snowballPlayerView(state).players.some(p => p.id === runner)).toBe(false);
  const home = state.players.find(p => p.id === viewer)!.team;
  const enemy = state.players.filter(p => p.team !== home);
  const hidden = enemy.filter(p => !snowballPlayerView(state).players.some(q => q.id === p.id));
  expect(hidden).toContainEqual(enemy.find(p => p.id === runner));
  const before = musicIntent(state);
  expect(before.pressure).toBe(0);
  for (const p of enemy) {
    if (!hidden.includes(p)) state.dodge!.athletes[p.id].lives = 0;
  }
  const unchanged = musicIntent(state);
  expect(unchanged).toEqual(before);
  for (const p of hidden) state.dodge!.athletes[p.id].lives = p.id === runner ? 2 : 0;
  expect(musicIntent(state)).toEqual(before);
  expect(musicIntent({ ...state, snowballConcealment: undefined }).pressure).toBe(1);
  expect(musicIntent({ ...state, controlledId: "" }).pressure).toBe(1);
  expect(musicIntent({ ...state, score: [1, 0] }).pressure).toBe(1);
  for (const p of state.players.filter(p => p.team === home))
    state.dodge!.athletes[p.id].lives = p.id === viewer ? 2 : 0;
  expect(musicIntent(state).pressure).toBe(1);
  state.dodge!.subphase = "round-end";
  expect(musicIntent(state).pressure).toBe(0);
});
