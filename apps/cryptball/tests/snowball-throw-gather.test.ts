import { describe, expect, it } from "vitest";
import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { athleteAnimation, athleteHeading, snowballFakeDioramaPose } from "../src/animation";
import { AthleteBatch } from "../src/diorama/athlete-batch";
import { createAthleteMotion, sampleAthleteMotion } from "../src/diorama/athlete-motion";
import { AthleteRig } from "../src/diorama/athlete-rig";
import type { CourtActor } from "../src/diorama/types";
import { projectCourt } from "../src/projection";
import type { CommandFrame, CryptballEvent, Observation } from "../sim/contract";
import { FIXED } from "../sim/rules";
import { createCryptballSession } from "../sim/session";
import { SNOWBALL_GATHER_TICKS, SNOWBALL_STANDING_HEIGHT, SNOWBALL_THROW_TICKS } from "../sim/modes/snowball/spec";
import { snowballLaunch } from "../sim/modes/snowball/flight";

const id = "player-0";
const tap = { strikePressed: true, strikeReleased: true };
const press = { strikePressed: true, strikeHeld: true };

function sample(state: Observation, event?: CryptballEvent, reduced = false, fakeAge?: number) {
  const p = state.players.find(player => player.id === id)!;
  const { sportId, tick } = state;
  const pose = fakeAge === undefined
    ? athleteAnimation(p, state, event, reduced)
    : snowballFakeDioramaPose(fakeAge, event!.tick, reduced);
  const held = state.snowball
    ? ["ready", "charge", "throw"].includes(state.snowball.athletes[id].phase)
    : state.dodge!.balls.some(ball => !ball.retired && ball.mode.holderId === id);
  const actor: CourtActor = {
    ...projectCourt(p.x / FIXED, p.y / FIXED, sportId),
    id, heading: athleteHeading(p, state, event), ...pose, lift: pose.lift ?? 0,
    alpha: 1, color: 0x4685a9, flash: false,
  };
  const motion = createAthleteMotion();
  sampleAthleteMotion(motion, actor, sportId, tick, reduced, held, p);
  return { actor, pose, held, motion, p };
}

describe.each(["snowball", "snowball-teams"] as const)("%s sampled gameplay gestures", sportId => {
  it("keeps the final held ball within one ball diameter of flight at every heading", () => {
    const batch = new AthleteBatch(), rig = new AthleteRig(batch);
    let largestGap = 0;
    for (const [x, y] of [[0, 0], [-205, -60], [200, 60]] as const) {
      const foot = projectCourt(x, y, sportId);
      for (let heading = 0; heading < 256; heading++) for (const charge of [0, 30]) {
        const { muzzle } = snowballLaunch(heading, charge, 60);
        const first = projectCourt(x + muzzle.x / FIXED, y + muzzle.y / FIXED, sportId);
        for (const reduced of [false, true]) {
          batch.reset();
          rig.draw({
            id, ...foot, heading, lift: 0, alpha: 1, color: 0x4685a9, flash: false,
            clip: charge ? "throw-coil" : "throw-windup", phase: 0,
            winterMotion: { kind: "commit", elapsed: SNOWBALL_THROW_TICKS - 1, charge },
          }, sportId, 6, reduced, true, false);
          const heldY = rig.socket.z / DEPTH_SCALE - rig.socket.y / LIFT_SCALE;
          largestGap = Math.max(largestGap, Math.hypot(
            first.x - rig.socket.x, first.y - SNOWBALL_STANDING_HEIGHT / FIXED - heldY,
          ));
        }
      }
    }
    // Held and airborne radii are four and five art pixels respectively.
    expect(largestGap).toBeLessThan(9);
  });

  function fixture() {
    const game = createCryptballSession({ mode: "practice", sportId });
    game.setParticipants(game.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    while (game.getPhase() === "ready") game.stepParticipants();
    game.drainEvents();
    return {
      game,
      step(command: CommandFrame = {}) {
        game.stepParticipants({ [id]: command });
        return game.drainEvents().filter(e => e.playerId === id);
      },
    };
  }

  it("eases out of the two-hand carry on the first coil tick", () => {
    const { game, step } = fixture();
    const batch = new AthleteBatch(), rig = new AthleteRig(batch);
    step({ ...press, aim: 64 });
    const sockets = [];
    for (let i = 0; i < 10; i++) {
      const state = game.observe();
      const { actor, p, held } = sample(state);
      batch.reset();
      rig.draw(actor, sportId, state.tick, false, held, false, p);
      sockets[p.chargeTicks] = rig.socket.clone();
      if (p.chargeTicks === 3) expect(actor.clip).toBe("carry");
      if (p.chargeTicks === 4) expect(actor.clip).toBe("throw-coil");
      step({ strikeHeld: true, aim: 64 });
    }
    expect(sockets[3].distanceTo(sockets[4])).toBeLessThan(2);
    expect(sockets[3].distanceTo(sockets[9])).toBeGreaterThan(10);
  });

  it.each([
    { kind: "ordinary", chargeTicks: 0, low: false, release: "throw-release", follow: "throw-follow", tell: 2, duration: 7 },
    { kind: "charged", chargeTicks: 20, low: false, release: "charged-release", follow: "charged-follow", tell: 4, duration: 12 },
    { kind: "low", chargeTicks: 8, low: true, release: "low-release", follow: "low-follow", tell: 3, duration: 7 },
  ])("samples a real $kind commitment, contact and follow-through", ({ chargeTicks, low, release, follow, tell, duration }) => {
    const { game, step } = fixture();
    const move = low ? { duckHeld: true } : { moveX: .5, aim: 64 };
    if (chargeTicks) {
      step({ ...move, ...press });
      // Charge standing, then switch height on the release edge.
      for (let i = 0; i < chargeTicks; i++) step({ strikeHeld: true, ...(!low && move) });
      if (!low) {
        const loaded = sample(game.observe());
        expect(loaded.pose.clip).toBe("throw-coil");
        step({ ...move, strikeHeld: true });
        const stillLoaded = sample(game.observe());
        expect(stillLoaded.motion.right).toEqual(loaded.motion.right);
        expect(stillLoaded.motion.left).toEqual(loaded.motion.left);
        expect(stillLoaded.motion.rightFoot.distanceTo(loaded.motion.rightFoot)).toBeGreaterThan(.1);
      }
    }
    step({ ...move, ...(chargeTicks ? { strikeReleased: true } : tap) });
    const start = game.getTick();
    const poses = [];
    for (let elapsed = 0; elapsed < SNOWBALL_THROW_TICKS; elapsed++) {
      const current = sample(game.observe());
      poses.push(current);
      expect(current.pose.winterMotion).toMatchObject({ kind: "commit", elapsed });
      expect(current.held).toBe(true);
      expect(current.pose.phase).toBe(low ? 1 : 0);
      if (elapsed !== SNOWBALL_THROW_TICKS - 1) expect(step(move).filter(e => e.type.endsWith("-throw"))).toHaveLength(0);
    }
    expect(poses.at(-1)!.motion.right.distanceTo(poses[0].motion.right)).toBeGreaterThan(1);
    if (!low) expect(poses.at(-1)!.motion.leftFoot.distanceTo(poses[0].motion.leftFoot)).toBeGreaterThan(.1);
    const [event] = step(move).filter(e => e.type.endsWith("-throw"));
    expect(event.tick).toBe(start + SNOWBALL_THROW_TICKS);
    const state = game.observe();
    const contact = sample(state, event);
    expect(contact.held).toBe(false);
    expect(contact.pose).toMatchObject({ clip: release, phase: 0, winterMotion: { kind: "release", age: 0, duration } });

    const batch = new AthleteBatch(), rig = new AthleteRig(batch);
    rig.draw(contact.actor, sportId, state.tick, false, false, false, contact.p);
    const { hand, socket } = { hand: rig.hand.clone(), socket: rig.socket.clone() };
    batch.reset();
    rig.draw({ ...contact.actor, winterMotion: undefined }, sportId, state.tick, false, false, false, contact.p);
    expect(rig.hand.distanceTo(hand)).toBeLessThan(.001);
    expect(rig.socket.distanceTo(socket)).toBeLessThan(.001);

    const checkpoint = game.capture();
    const delayed = { ...event, presentationTick: event.tick + 1 };
    for (let age = 1; age <= duration; age++) {
      expect(step(move).filter(e => e.type.endsWith("-throw"))).toHaveLength(0);
      const snapshot = game.observe();
      const next = sample(snapshot, event);
      if (age < duration) {
        expect(next.pose.clip).toBe(age < tell ? release : follow);
        expect(next.pose.winterMotion).toEqual({ kind: "release", age, duration });
      } else expect(next.pose.winterMotion).toBeUndefined();
      if (age === 1) expect(sample(snapshot, delayed).pose.winterMotion).toMatchObject({ age: 0 });
    }
    game.restore(checkpoint);
    expect(sample(game.observe(), event)).toEqual(contact);
  });

  it("reaches the snow on tick 9, packs through tick 20, then rises into carry", () => {
    const { game, step } = fixture();
    step(tap);
    for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) step();
    step({ pack: true });
    const frames = [];
    let kneeling: ReturnType<typeof game.capture> | undefined;
    for (let age = 0; age <= SNOWBALL_GATHER_TICKS; age++) {
      const frame = sample(game.observe());
      if (age === 9) kneeling = game.capture();
      frames.push(frame);
      if (age < SNOWBALL_GATHER_TICKS) {
        expect(frame.pose.winterMotion).toMatchObject({ kind: "gather" });
        expect(frame.pose.phase).toBeCloseTo(age / SNOWBALL_GATHER_TICKS);
        step();
      }
    }
    expect(frames[9].motion.hip).toBeLessThan(frames[0].motion.hip - 9);
    expect(frames[9].motion.right.y).toBeLessThan(2);
    expect(frames[20].motion.right.y).toBeGreaterThan(frames[9].motion.right.y + 4);
    expect(frames[20].motion.hip).toBeLessThan(frames[0].motion.hip - 6);
    expect(frames[29].motion.hip).toBeCloseTo(frames[30].motion.hip, 0);
    expect(frames[30].held).toBe(true);
    expect(frames[30].pose.winterMotion).toBeUndefined();
    step({ jump: true });
    expect(sample(game.observe()).pose).toMatchObject({ clip: "gather" });
    expect(sample(game.observe()).pose.winterMotion).toBeUndefined();
    game.restore(kneeling!);
    expect(sample(game.observe())).toEqual(frames[9]);
    step({ moveX: .7, cancel: true });
    expect(sample(game.observe()).pose.winterMotion).toBeUndefined();
  });

  it("keeps a fake in the throwing hand through tell, retraction and the reduced-motion cue", () => {
    const { game, step } = fixture();
    step(press);
    for (let i = 0; i < 12; i++) step({ strikeHeld: true });
    const [event] = step({ fake: true }).filter(e => e.type === "snowball-fake");
    const tells: number[] = [];
    for (let age = 0; age < 9; age++) {
      const state = game.observe();
      const cue = sample(state, event, false, age + .5);
      const reduced = sample(state, event, true, age + .5);
      expect(cue.pose).toMatchObject({
        clip: age < 3 ? "throw-release" : age < 6 ? "throw-windup" : "carry",
        winterMotion: { kind: "fake", age },
      });
      expect(reduced.pose.clip).toBe("throw-release");
      expect(cue.held && reduced.held).toBe(true);
      expect(reduced.motion.right.toArray()).toEqual([4, 23, 21]);
      tells.push(cue.motion.right.y);
      expect(step().filter(e => e.type.endsWith("-throw"))).toHaveLength(0);
    }
    expect(tells[2]).toBeGreaterThan(tells[3] + 1);
    expect(tells[5]).toBeCloseTo(tells[6], 0);
  });

  it.each([
    { launch: { slide: true }, clip: "dive-release" },
    { launch: { skid: true }, clip: "slide-release" },
    { launch: { jump: true }, clip: "jump-release" },
  ])("keeps $clip on its move and times its own contact", ({ launch, clip }) => {
    const { game, step } = fixture();
    step({ ...launch, ...tap, moveX: 1, aim: 64 });
    for (let elapsed = 0; elapsed < SNOWBALL_THROW_TICKS; elapsed++) {
      const committed = sample(game.observe());
      expect(committed.pose.winterMotion).toMatchObject({ kind: "commit", elapsed });
      if (elapsed < SNOWBALL_THROW_TICKS - 1) step();
    }
    const [event] = step().filter(e => e.type.endsWith("-throw"));
    for (let age = 0; age < 4; age++) {
      const current = sample(game.observe(), event);
      expect(current.pose).toMatchObject({ clip, winterMotion: { kind: "release", age, duration: 4 } });
      expect(current.held).toBe(false);
      step();
    }
    expect(sample(game.observe(), event).pose.winterMotion).toBeUndefined();
  });
});
