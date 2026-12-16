import { readFileSync } from "node:fs";
import { Scene, Texture, Vector3, type SkinnedMesh } from "three";
import { describe, expect, it, vi } from "vitest";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { SNOWBALL_RECOVERY_TICKS } from "../sim/modes/snowball/spec";
import { FIXED } from "../sim/rules";
import { createCryptballSession } from "../sim/session";
import type { CryptballEvent, Observation } from "../src/contract";
import { athleteAnimation, athleteHeading } from "../src/animation";
import { parseRoster } from "../src/diorama/alpine-roster";
import { AthleteBatch } from "../src/diorama/athlete-batch";
import * as athleteEffects from "../src/diorama/athlete-effects";
import { createAthleteMotion, sampleAthleteMotion } from "../src/diorama/athlete-motion";
import { AthleteRig } from "../src/diorama/athlete-rig";
import { createAthletes, snowballResultPose } from "../src/diorama/athletes";
import type { CourtActor } from "../src/diorama/types";
import { projectCourt } from "../src/projection";

function fromMatch(state: Observation, id: string, event?: CryptballEvent) {
  const player = state.players.find(p => p.id === id)!;
  const pose = athleteAnimation(player, state, event);
  const position = projectCourt(player.x / FIXED, player.y / FIXED, state.sportId);
  return {
    player,
    actor: {
      ...position, ...pose, id, lift: pose.lift ?? 0, heading: athleteHeading(player, state, event),
      color: 0x46babc, alpha: 1, flash: false, skin: "pilot",
    } satisfies CourtActor,
  };
}

function fromCourt(state: Observation, id: string, event?: CryptballEvent, reduced = false) {
  const { actor, player } = fromMatch(state, id, event);
  const result = snowballResultPose(actor, state, player);
  const held = state.snowball ? state.snowball.athletes[id].phase === "ready"
    : !!state.dodge?.balls.some(ball => ball.mode.holderId === id);
  const motion = createAthleteMotion();
  sampleAthleteMotion(motion, result.actor, state.sportId, state.tick, reduced, held, player, result.won);
  return { ...result, motion, held };
}

describe.each([
  { sportId: "snowball", seed: 71337, hit: "snowball-hit", out: "snowball-eliminated" },
  { sportId: "snowball-teams", seed: 123, hit: "dodge-ding", out: "dodge-out" },
] as const)("$sportId reactions driven by match snapshots", ({ sportId, seed, hit, out }) => {
  it("replays recoil and fall and routes round and match results to the winning pose", () => {
    const game = createCryptballSession({ sportId, seed });
    game.setParticipants([]);
    let impact: { event: CryptballEvent; checkpoint: ReturnType<typeof game.capture>; state: Observation } | undefined;
    let elimination: typeof impact;
    let round: Observation | undefined;
    while (game.getPhase() !== "results" && game.getTick() < 22_000) {
      game.stepParticipants();
      const events = game.drainEvents();
      const recoil = !impact && events.find(e => e.type === hit && e.playerId && !events.some(o => o.type === out && o.playerId === e.playerId));
      const fall = !elimination && game.getPhase() === "play" && events.find(e => e.type === out && e.playerId);
      if (recoil) impact = { event: recoil, checkpoint: game.capture(), state: game.observe() };
      if (fall) elimination = { event: fall, checkpoint: game.capture(), state: game.observe() };
      if (!round && events.some(e => e.type === "dodge-round-end" && e.winner !== "draw") && game.getPhase() === "goal")
        round = game.observe();
    }
    const end = game.observe();
    expect(end.phase).toBe("results");
    expect(impact).toBeDefined();
    expect(elimination).toBeDefined();

    const hitId = impact!.event.playerId!;
    const contact = fromCourt(impact!.state, hitId, impact!.event);
    expect(contact.actor.clip).toBe("hit-recoil");
    const light = fromCourt(impact!.state, hitId, impact!.event, true);
    expect(light.motion.pitch - contact.motion.pitch).toBeGreaterThan(.2);
    game.restore(impact!.checkpoint);
    expect(fromCourt(game.observe(), hitId, impact!.event)).toEqual(contact);
    for (let i = 0; i < SNOWBALL_RECOVERY_TICKS; i++) game.stepParticipants();
    expect(fromCourt(game.observe(), hitId, impact!.event).actor.clip).not.toBe("hit-recoil");

    const outId = elimination!.event.playerId!;
    game.restore(elimination!.checkpoint);
    const frames = [];
    for (let age = 0; age <= 8; age++) {
      const frame = fromCourt(game.observe(), outId, elimination!.event);
      expect(frame.actor.clip).toBe(age < 6 ? "knockdown-fall" : "knockdown");
      frames.push(frame.motion);
      game.stepParticipants();
    }
    expect(frames[2].leftFoot.y).toBeGreaterThan(frames[0].leftFoot.y + 5);
    expect(frames[6].hip).toBeLessThan(8);
    expect(frames[6].pitch).toBeLessThan(-1.3);
    expect(frames[6]).toEqual(frames[8]);
    expect(fromCourt(elimination!.state, outId, elimination!.event, true).motion).toEqual(frames[6]);
    game.restore(elimination!.checkpoint);
    expect(fromCourt(game.observe(), outId, elimination!.event).motion).toEqual(frames[0]);

    if (sportId === "snowball-teams") {
      expect(round).toBeDefined();
      const winner = round!.players.find(p => p.team === round!.dodge!.roundWinner && round!.dodge!.athletes[p.id].lives)!;
      const opening = fromCourt(round!, winner.id);
      const raised = fromCourt({ ...round!, phaseTicks: DODGE.roundPause - 16 }, winner.id);
      expect(opening.won && raised.won).toBe(true);
      expect(raised.motion.left.y).toBeGreaterThan(opening.motion.left.y + 13);
      expect(fromCourt(round!, winner.id)).toEqual(opening);
    }
    const winners = end.players.filter(p => end.snowball ? p.id === end.snowball.winnerId && !!end.snowball.athletes[p.id].health
      : p.team === end.winner && !!end.dodge?.athletes[p.id].lives);
    expect(winners.length).toBeGreaterThan(0);
    for (const player of end.players) {
      const frame = fromCourt(end, player.id);
      expect(frame.won).toBe(winners.includes(player));
      expect(frame.actor.clip === "victory").toBe(winners.includes(player));
      if (frame.won) expect(frame.motion.left.y).toBeGreaterThan(22);
      else if (!(end.snowball?.athletes[player.id].health ?? end.dodge?.athletes[player.id].lives)) {
        expect(frame.actor.clip).toBe("knockdown");
        expect(frame.motion.hip).toBeLessThan(8);
      }
    }
  }, 15_000);
});

it("keeps a held winner's ball registered to the carry center through the free-hand raise", () => {
  const batch = new AthleteBatch();
  const rig = new AthleteRig(batch);
  const game = createCryptballSession({ sportId: "snowball-teams" });
  const state = game.observe();
  const player = state.players[0];
  const { actor } = fromMatch(state, player.id);
  const carry = { ...actor, clip: "carry" };
  for (const reduced of [false, true]) {
    rig.draw(carry, state.sportId, state.tick, reduced, true, false, player);
    const socket = rig.socket.clone();
    state.phase = "results";
    state.winner = player.team;
    const victory = snowballResultPose(carry, state, player);
    batch.reset();
    rig.draw(victory.actor, state.sportId, state.tick, reduced, true, victory.won, player);
    expect(victory.won).toBe(true);
    expect(rig.socket.distanceTo(socket)).toBeLessThan(.001);
    expect(rig.hand.distanceTo(socket)).toBeLessThan(6);
  }
});

it("preserves the ordinary hockey fall and dodge victory gestures", () => {
  const state = createCryptballSession({ sportId: "cryptcheck" }).observe();
  const { actor } = fromMatch(state, state.players[0].id);
  const motion = createAthleteMotion();
  sampleAthleteMotion(motion, { ...actor, clip: "knockdown" }, "cryptcheck", 0, true, false);
  expect(motion.pitch).toBe(-1.36);
  expect(motion.leftFoot.toArray()).toEqual([-5.8, 2.3, 13]);
  expect(motion.rightFoot.toArray()).toEqual([5.8, 2.7, -16]);
  sampleAthleteMotion(motion, { ...actor, clip: "idle" }, "crypt-dodge", 0, true, false, undefined, true);
  expect(motion.left.y).toBeCloseTo(33.16);
});

it("renders and rewinds the actual Alpine skeleton from idle to victory and held down", async () => {
  const asset = (name: string) => readFileSync(new URL(`../public/assets/diorama/${name}`, import.meta.url));
  const atlas = athleteEffects.parseAthleteAtlas(JSON.parse(asset("motion.json").toString("utf8")));
  const loader = vi.spyOn(athleteEffects, "loadAthleteAtlas").mockResolvedValue({ atlas, texture: new Texture() });
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
    const png = new DataView(await blob.arrayBuffer());
    return { width: png.getUint32(16), height: png.getUint32(20) };
  });
  try {
    const scene = new Scene();
    const roster = await parseRoster(async () => Uint8Array.from(asset("pilot.glb")).buffer, ["pilot"]);
    const draw = await createAthletes(scene, undefined, undefined, roster);
    const state = createCryptballSession({ sportId: "snowball" }).observe();
    const player = state.players[0];
    const { actor } = fromMatch(state, player.id);
    const at = (clip: string, results: boolean, alive: boolean, tick = 16) => {
      state.snowball!.athletes[player.id].health = alive ? 1 : 0;
      state.snowball!.winnerId = results ? player.id : null;
      state.phase = results ? "results" : "play";
      draw({ state, tick, reduced: false, events: [], actors: [{ ...actor, clip }], balls: [] });
      scene.updateMatrixWorld(true);
      const mesh = scene.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh;
      const position = (joint: string) => mesh.skeleton.getBoneByName(joint)!.getWorldPosition(new Vector3());
      return { hand: position("HandL"), chest: position("Chest"), tip: position("Tip") };
    };

    const idle = at("idle", false, true);
    const winner = at("idle", true, true);
    expect(winner.hand.y).toBeGreaterThan(idle.hand.y + 12);
    expect(at("idle", false, true)).toEqual(idle);
    expect(at("idle", true, true)).toEqual(winner);
    const down = at("knockdown-fall", true, false);
    expect(down.chest.y).toBeLessThan(idle.chest.y - 12);
    expect(at("knockdown", true, false, 108)).toEqual(down);
  } finally {
    loader.mockRestore();
    vi.unstubAllGlobals();
  }
});
