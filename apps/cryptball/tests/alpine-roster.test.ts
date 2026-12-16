import { readFileSync } from "node:fs";
import { MeshBasicMaterial, SkinnedMesh, Vector3 } from "three";
import { expect, it, vi } from "vitest";
import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { AthleteBatch } from "../src/diorama/athlete-batch";
import { AthleteRig } from "../src/diorama/athlete-rig";
import { parseRoster } from "../src/diorama/alpine-roster";
import { SNOWBALL_SKINS, type SnowballSkin } from "../protocol";
import { createCryptballSession } from "../sim/session";
import { athleteAnimation } from "../src/animation";
import { PoseBounds } from "../src/diorama/pose-bounds";
import type { CourtActor } from "../src/diorama/types";

async function fixture(skin: SnowballSkin = "gentleman") {
  const bytes = readFileSync(new URL(`../public/assets/diorama/${skin}.glb`, import.meta.url));
  // GLTFLoader needs a browser image decoder. Only stub that final decode.
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
    const header = new DataView(await blob.arrayBuffer());
    return { width: header.getUint32(16), height: header.getUint32(20) };
  });
  try {
    const pool = await parseRoster(async () => Uint8Array.from(bytes).buffer, [skin]);
    const batch = new AthleteBatch();
    const rig = new AthleteRig(batch, pool);
    const actor: CourtActor = {
      id: "player-0", x: 316, y: 211, lift: 0, heading: 52, phase: .63,
      color: 0x36bfc8, alpha: 1, flash: false, skin, clip: "idle",
    };
    const draw = (clip: string, tick = 15, winterMotion?: CourtActor["winterMotion"]) => {
      batch.reset();
      pool.reset();
      const bounds = batch.bounds = new PoseBounds();
      rig.draw({ ...actor, clip, winterMotion }, "snowball", tick, false, clip === "carry", false);
      const mesh = batch.root.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh;
      return { mesh, bounds };
    };
    return { actor, batch, rig, pool, draw };
  } finally {
    vi.unstubAllGlobals();
  }
}

it.each(SNOWBALL_SKINS)("keeps %s inside its reveal mask and the throwing wrist on the release target", async skin => {
  const { draw, rig } = await fixture(skin);
  const point = new Vector3();
  const samples: [string, CourtActor["winterMotion"]?][] = [
    ["idle"], ["carry"], ["run"], ["throw-coil", { kind: "charge", ticks: 25 }],
    ["throw-windup", { kind: "commit", elapsed: 5, charge: 0 }],
    ["throw-release", { kind: "release", age: 0, duration: 7 }],
    ["charged-follow", { kind: "release", age: 6, duration: 12 }],
    ["gather", { kind: "gather", progress: .3 }], ["throw-release", { kind: "fake", age: 2 }],
    ["slide-glide"], ["slide-release"], ["jump-release"], ["dive-release"], ["low-release"], ["pass-release"],
    ["hit-recoil"], ["knockdown-fall"], ["knockdown"],
  ];
  for (const [clip, motion] of samples) {
    const { mesh, bounds } = draw(clip, 15, motion);
    expect(mesh.isSkinnedMesh).toBe(true);
    expect(mesh.geometry.hasAttribute("color")).toBe(true);
    for (const joint of ["Neck", "Chest", "HemR", "Tip"]) expect(mesh.skeleton.getBoneByName(joint)).toBeDefined();
    expect(mesh.geometry.index!.count / 3).toBeLessThanOrEqual(5000);
    expect((mesh.material as MeshBasicMaterial).map!.image).toMatchObject({ width: 1024, height: 1024 });
    if (clip !== "idle") {
      const wrist = mesh.skeleton.getBoneByName("HandR")!.getWorldPosition(point);
      expect(wrist.distanceTo(rig.hand), clip).toBeLessThan(.001);
    }
    let overflow = -Infinity;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
      const y = point.z / DEPTH_SCALE - point.y / LIFT_SCALE;
      overflow = Math.max(overflow, bounds.left - point.x, point.x - bounds.right, bounds.top - y, y - bounds.bottom);
    }
    expect(overflow, clip).toBeLessThan(.001);
  }
});

it.each(["snowball", "snowball-teams"] as const)("rewinds a moving throw across the %s release without retaining the grip cue", async sportId => {
  const { rig, actor, pool, batch } = await fixture("witch");
  const game = createCryptballSession({ sportId, mode: "practice" });
  game.setParticipants(game.observe().players.map(p => ({ id: p.id, team: p.team, playerId: p.id })));
  const id = game.observe().players[0].id;
  const sample = () => {
    const state = game.observe();
    const p = state.players[0];
    const event = game.drainEvents().find(e => e.type === "snowball-throw" || e.type === "dodge-throw");
    const pose = athleteAnimation(p, state, event);
    const held = state.snowball ? state.snowball.athletes[id].phase === "throw"
      : state.dodge!.balls.some(b => b.mode.holderId === id);
    batch.reset();
    pool.reset();
    rig.draw({ ...actor, ...pose, id }, sportId, state.tick, false, held, false, p, held ? 4 : 0);
    const mesh = batch.root.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh;
    batch.root.updateMatrixWorld(true);
    const wrist = mesh.skeleton.getBoneByName("HandR")!.getWorldPosition(new Vector3());
    expect(wrist.distanceTo(rig.hand)).toBeLessThan(.001);
    const material = mesh.material as MeshBasicMaterial;
    const shader = { uniforms: {}, vertexShader: "", fragmentShader: "" } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, { getContext: () => ({ getContextAttributes: () => ({ antialias: true }) }) } as Parameters<typeof material.onBeforeCompile>[1]);
    const grip = shader.uniforms.grip.value;
    expect(grip.w).toBe(held ? 4 : 0);
    if (held) expect([grip.x, grip.y, grip.z]).toEqual(rig.socket.toArray());
    return { held, clip: pose.clip, wrist, chest: mesh.skeleton.getBoneByName("Chest")!.matrixWorld.clone() };
  };
  const move = { moveX: .5, aim: 64 };
  game.stepParticipants({ [id]: { ...move, strikePressed: true, strikeReleased: true } });
  for (let i = 0; i < 5; i++) game.stepParticipants({ [id]: move });
  const before = game.capture();
  const loaded = sample();
  expect(loaded.held).toBe(true);
  game.stepParticipants({ [id]: move });
  expect(sample()).toMatchObject({ held: false, clip: "throw-release" });
  game.restore(before);
  expect(sample()).toEqual(loaded);
});

it("replays a tick without accumulating cloth motion and isolates simultaneous uniforms", async () => {
  const { draw, rig, batch, actor } = await fixture();
  const { mesh } = draw("run");
  const sash = mesh.skeleton.getBoneByName("Sash")!;
  const pose = sash.matrixWorld.clone();
  draw("run");
  expect(sash.matrixWorld).toEqual(pose);
  draw("run", 40);
  expect(sash.matrixWorld).not.toEqual(pose);
  rig.draw({ ...actor, id: "player-1", color: 0xfd8c38, alpha: .6, x: 210 }, "snowball", 40, false, false, false);
  const models: SkinnedMesh[] = [];
  batch.root.traverseVisible(child => { if (child instanceof SkinnedMesh) models.push(child); });
  expect(models).toHaveLength(2);
  expect(models[1].geometry).toBe(mesh.geometry);
  expect(models[1].skeleton).not.toBe(mesh.skeleton);
  expect(models[1].material).not.toBe(mesh.material);
  expect(models.map(model => (model.material as MeshBasicMaterial).opacity)).toEqual([1, .6]);
  draw("idle");
  batch.root.traverseVisible(child => expect(child === models[1]).toBe(false));
});

it("restores the authored idle after a release, including at a paused tick", async () => {
  const { draw } = await fixture();
  const { mesh } = draw("idle", 52);
  const sample = () => ["Chest", "Head", "HandR", "HemL", "Tip"].map(name =>
    mesh.skeleton.getBoneByName(name)!.matrixWorld.clone());
  const idle = sample();
  draw("throw-release", 52);
  expect(sample()).not.toEqual(idle);
  draw("idle", 52);
  expect(sample()).toEqual(idle);
  draw("idle", 0);
  for (const [i, bone] of sample().entries()) expect(bone).not.toEqual(idle[i]);
});
