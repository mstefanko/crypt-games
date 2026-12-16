import { describe, expect, it } from "vitest";
import { artPoint } from "@onepage/game-runtime-three";
import { Vector3 } from "three";
import { athleteAnimation, athleteHeading } from "../src/animation";
import { AthleteBatch } from "../src/diorama/athlete-batch";
import { createAthleteMotion, sampleAthleteMotion } from "../src/diorama/athlete-motion";
import { AthleteRig } from "../src/diorama/athlete-rig";
import type { CourtActor } from "../src/diorama/types";
import { projectCourt } from "../src/projection";
import type { CommandFrame, CryptballEvent, Observation, Player } from "../sim/contract";
import { snowballSoleLift } from "../sim/modes/snowball/body-height";
import { snowballTraversalTicks } from "../sim/modes/snowball/movement";
import { SNOW_COVER, SNOWBALL_THROW_TICKS } from "../sim/modes/snowball/spec";
import { FIXED } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

const id = "player-0";

function sample(state: Observation, reduced = false, contact?: CryptballEvent) {
  const player = state.players.find(p => p.id === id)!;
  const held = state.snowball ? ["ready", "charge", "throw"].includes(state.snowball.athletes[id].phase)
    : state.dodge!.balls.some(b => !b.retired && b.mode.holderId === id);
  const pose = athleteAnimation(player, state, contact, reduced);
  const actor: CourtActor = {
    ...projectCourt(player.x / FIXED, player.y / FIXED, state.sportId),
    id, ...pose, heading: athleteHeading(player, state, contact), lift: pose.lift ?? 0,
    alpha: 1, flash: false, color: 0x4685a9,
  };
  const motion = createAthleteMotion();
  sampleAthleteMotion(motion, actor, state.sportId, state.tick, reduced, held, player);
  return { actor, player, motion, held };
}

function drawContact(state: Observation, frame: ReturnType<typeof sample>, player: Player, reduced = false) {
  const rig = new AthleteRig(new AthleteBatch());
  rig.draw(frame.actor, state.sportId, state.tick, reduced, frame.held, false, player);
  return { wrist: rig.hand.clone(), socket: rig.socket.clone() };
}

describe.each(["snowball", "snowball-teams"] as const)("%s travel retargeting", sportId => {
  function fixture() {
    const game = createCryptballSession({ sportId, mode: "practice" });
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

  it("plants the slide boots through tick 21 and stands through the nine-tick exit", () => {
    const { game, step } = fixture();
    step({ skid: true, moveX: 1 });
    const frames = [];
    let midSlide: ReturnType<typeof game.capture> | undefined;
    for (let tick = 1; tick <= 33; tick++) {
      const state = game.observe(), frame = sample(state);
      const reduced = sample(state, true);
      expect(frame.actor.lift).toBe(0);
      expect(frame.player.slideTicks).toBe(Math.max(0, 24 - tick));
      expect(frame.player.slideRecovery).toBe(tick < 24 ? 0 : 33 - tick);
      expect(frame.actor.clip).toBe(reduced.actor.clip);
      if (tick >= 4 && tick <= 21) {
        expect(frame.motion.hip).toBeLessThan(11);
        expect(frame.motion.leftFoot.y).toBeCloseTo(2.3, 3);
        expect(frame.motion.rightFoot.y).toBeCloseTo(2.3, 3);
        expect(frame.motion.rightFoot.z - frame.motion.leftFoot.z).toBeGreaterThan(10);
        expect(frame.motion.leftKnee![0]).toBeLessThan(-.45);
        const palm = frame.motion.left;
        expect(frame.motion.hip + palm.y * Math.cos(frame.motion.pitch) - palm.z * Math.sin(frame.motion.pitch))
          .toBeLessThan(6);
        expect(reduced.motion.leftFoot.y).toBeCloseTo(2.3, 3);
      }
      if (frame.held && tick < 33) {
        const grip = drawContact(state, frame, frame.player);
        const baseline = drawContact(state, frame, { ...frame.player, snowMove: undefined });
        expect(grip.socket.distanceTo(baseline.socket)).toBeLessThan(.001);
      }
      if (tick === 10) midSlide = game.capture();
      frames.push(frame);
      step();
    }
    expect(frames[9].motion.leftFoot.distanceTo(frames[3].motion.leftFoot)).toBeGreaterThan(.3);
    expect(frames[22].motion.hip).toBeGreaterThan(frames[20].motion.hip);
    expect(frames[30].motion.hip).toBeGreaterThan(17);
    expect(frames[32].motion.leftKnee).toBeUndefined();
    game.restore(midSlide!);
    expect(sample(game.observe())).toEqual(frames[9]);
  });

  it("keeps the 18-tick dive separate from slides", () => {
    const { game, step } = fixture();
    step({ slide: true, moveX: 1 });
    for (let tick = 1; tick <= 18; tick++) {
      const frame = sample(game.observe());
      expect(frame.player.slideTicks).toBe(18 - tick);
      expect(frame.player.snowMove).toBeUndefined();
      expect(frame.motion.leftKnee).toBeUndefined();
      expect(frame.actor.clip.startsWith("dive-")).toBe(true);
      step();
    }
  });

  it.each([
    { name: "slide", launch: { skid: true, moveX: 1 }, clip: "slide-release" },
    { name: "jump", launch: { jump: true, moveX: 1 }, clip: "jump-release" },
    { name: "hop", launch: { jump: true }, clip: "jump-release" },
  ])("keeps a moving $name throw's wrist, cue and release tick", ({ name, launch, clip }) => {
    const { game, step } = fixture();
    step({ ...launch, strikePressed: true, strikeReleased: true, aim: 64 });
    const start = game.getTick();
    for (let elapsed = 1; elapsed < SNOWBALL_THROW_TICKS; elapsed++)
      expect(step().filter(e => e.type.endsWith("-throw"))).toHaveLength(0);
    const [contact] = step().filter(e => e.type.endsWith("-throw"));
    expect(contact.tick).toBe(start + SNOWBALL_THROW_TICKS);
    for (let age = 0; age < 4; age++) {
      const state = game.observe();
      for (const reduced of [false, true]) {
        const frame = sample(state, reduced, contact);
        expect(frame.actor).toMatchObject({ clip, winterMotion: { kind: "release", age, duration: 4 } });
        expect(frame.held).toBe(false);
        expect(frame.actor.lift).toBe(name === "slide" ? 0 : snowballSoleLift(frame.player) / FIXED);
        const sampled = drawContact(state, frame, frame.player, reduced);
        if (age === 0) {
          const baseline = drawContact(state, frame, { ...frame.player, snowMove: undefined }, reduced);
          expect(sampled.wrist.distanceTo(baseline.wrist)).toBeLessThan(.001);
          expect(sampled.socket.distanceTo(baseline.socket)).toBeLessThan(.001);
        }
      }
      expect(step().filter(e => e.type.endsWith("-throw"))).toHaveLength(0);
    }
  });

  it("uses the authored jump preload, tuck and landing compression on the existing jump arc", () => {
    const { game, step } = fixture();
    step({ jump: true });
    const frames = [];
    for (let tick = 1; tick <= 34; tick++) {
      const state = game.observe();
      const frame = sample(state), reduced = sample(state, true);
      expect(frame.actor.lift).toBe(tick < 24 ? snowballSoleLift(frame.player) / FIXED : 0);
      expect(reduced.actor.lift).toBe(frame.actor.lift);
      frames.push(frame.motion);
      step();
    }
    expect(frames[8].leftFoot.y - frames[0].leftFoot.y).toBeGreaterThan(4);
    expect(frames[11].hip - frames[0].hip).toBeGreaterThan(2);
    expect(frames[25].hip).toBeLessThan(frames[23].hip - 4);
    expect(frames[31].hip).toBeGreaterThan(frames[25].hip + 4);
    expect(frames[33].leftKnee).toBeUndefined();
  });

  it.each(["yard-mound", "yard-crib", "yard-shed"] as const)("samples the %s crossing and recovery from a real move", coverId => {
    const { game, step } = fixture();
    const checkpoint = game.capture();
    const p = checkpoint.state.players.find(p => p.id === id)!;
    const prop = SNOW_COVER.find(cover => cover.id === coverId)!;
    const direction = coverId === "yard-mound" ? -1 : 1;
    Object.assign(p, { x: prop.x * FIXED, y: (prop.y - (prop.depth / 2 + 11) * direction) * FIXED });
    game.restore(checkpoint);
    step({ slide: true, moveY: direction });
    const duration = snowballTraversalTicks(coverId);
    const frames = [];
    for (let elapsed = 1; elapsed <= duration + 10; elapsed++) {
      const state = game.observe();
      const frame = sample(state);
      if (elapsed < duration + 10) {
        expect(frame.player.traverse?.id).toBe(coverId);
        expect(frame.motion.leftKnee).toBeDefined();
      } else {
        expect(frame.player.traverse).toBeUndefined();
        expect(frame.motion.leftKnee).toBeUndefined();
      }
      const reduced = sample(state, true);
      expect(reduced.actor.lift).toBe(frame.actor.lift);
      expect(Number.isFinite(frame.motion.leftFoot.y + frame.motion.rightFoot.y)).toBe(true);
      // A vault plants the free hand. Neither the ball nor its wrist should
      // follow that hand down to the obstacle, even on the Classic duck frame.
      for (const view of [frame, reduced]) if (view.held && view.actor.lift > 2) {
        const { x, y, lift } = view.actor;
        const feet = artPoint(x, y, lift, new Vector3());
        const { socket, wrist } = drawContact(state, view, view.player, view === reduced);
        expect(socket.y - feet.y).toBeGreaterThan(25);
        expect(wrist.y - feet.y).toBeGreaterThan(22);
      }
      frames.push(frame);
      step();
    }
    const high = frames.reduce((a, b) => a.actor.lift >= b.actor.lift ? a : b);
    expect(high.actor.lift).toBeGreaterThan(10);
    expect(Math.abs(high.motion.leftFoot.y - high.motion.rightFoot.y)).toBeGreaterThan(1);
    expect(Math.max(high.motion.leftFoot.y, high.motion.rightFoot.y)).toBeLessThan(13);
    expect(frames[duration - 1].actor.lift).toBe(0);
    expect(frames[duration + 2].motion.hip).toBeLessThan(frames[duration + 8].motion.hip);
  });
});
