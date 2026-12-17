import { InstancedMesh, Mesh, MeshBasicMaterial, Raycaster, Scene, Texture, Vector3, type WebGLRenderer } from "three";
import { artPoint, DEPTH_SCALE } from "@onepage/game-runtime-three";
import { describe, expect, it } from "vitest";
import { SNOW_TEAM_BALL_LIMIT } from "../sim/modes/crypt-dodge/spec";
import { SNOW_COVER, SNOWBALL_MAX_SHOTS, SNOWBALL_SEATS } from "../sim/modes/snowball/spec";
import { createCryptballSession } from "../sim/session";
import type { CourtActor, CourtBall, CourtFrame } from "../src/diorama/types";
import { PoseBounds } from "../src/diorama/pose-bounds";
import { createWinter } from "../src/diorama/winter";
import { snowballBases } from "../src/snowball-camera";
import { projectCourt } from "../src/projection";

function yard(sportId: "snowball" | "snowball-teams" = "snowball", painted = false) {
  const state = createCryptballSession({ sportId, mode: "practice", seed: 90 }).observe();
  state.phase = "play";
  const scene = new Scene();
  const poses = new Map<string, PoseBounds>();
  const paint = painted ? { snow: new Texture(), grove: new Texture(), lodge: new Texture() } : undefined;
  const draw = createWinter(scene, poses, paint);
  scene.updateMatrixWorld(true);
  const frame = (tick: number, actors: CourtActor[] = [], balls: CourtBall[] = [], reduced = false): CourtFrame =>
    ({ state, tick, actors, balls, events: [], reduced });
  return { scene, draw, frame, poses, paint };
}

function actor(x: number, y: number, properties: Partial<CourtActor> = {}): CourtActor {
  return { id: "player-0", x, y, lift: 0, heading: 0, clip: "idle", phase: 0,
    color: 0xad4649, alpha: 1, flash: false, ...properties };
}

describe("alpine diorama", () => {
  it.each(["snowball", "snowball-teams"] as const)("registers all seven blocker foundations in %s", sport => {
    const { scene } = yard(sport);
    for (const prop of SNOW_COVER) {
      const cover = scene.getObjectByName(prop.id);
      expect(cover, prop.id).toBeInstanceOf(Mesh);
      const near = projectCourt(prop.x, prop.y + prop.depth / 2, sport);
      const far = projectCourt(prop.x, prop.y - prop.depth / 2, sport);
      const left = projectCourt(prop.x - prop.width / 2, prop.y, sport);
      const right = projectCourt(prop.x + prop.width / 2, prop.y, sport);
      const faces = [[near, 0, -1], [far, 0, 1], [left, 1, 0], [right, -1, 0]] as const;
      for (const [face, sx, sz] of faces) {
        const expected = artPoint(face.x, face.y, .3);
        const direction = new Vector3(sx, 0, sz);
        const origin = expected.clone().addScaledVector(direction, -3);
        const hit = new Raycaster(origin, direction, 0, 5).intersectObject(cover!)[0];
        expect(hit?.point.distanceTo(expected), prop.id).toBeLessThan(0.03);
      }
    }
  });

  it("opens visibility windows for actors and flying snowballs behind cabin geometry", () => {
    const { scene, draw, frame, poses, paint } = yard("snowball-teams", true);
    const cabin = scene.getObjectByName("yard-cabin") as Mesh;
    const material = cabin.material as MeshBasicMaterial;
    expect(material.map).toBe(paint!.lodge);
    expect(((scene.getObjectByName("yard-spruce") as Mesh).material as MeshBasicMaterial).map).toBe(paint!.grove);
    expect(material.depthWrite).toBe(true);
    const shader = { uniforms: {}, fragmentShader: "#include <common>\n#include <color_fragment>\n#include <opaque_fragment>",
      vertexShader: "#include <common>\n#include <begin_vertex>" } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {
      getContext: () => ({ getContextAttributes: () => ({ antialias: true }) } as WebGL2RenderingContext),
    } as WebGLRenderer);
    expect(shader.uniforms.coverMultisampled!.value).toBe(true);
    expect(shader.fragmentShader).toContain("gl_FragColor.a = coverage");

    const behind = projectCourt(-29, -66, "snowball");
    const ahead = projectCourt(-29, -21, "snowball");
    const pose = new PoseBounds();
    pose.held(artPoint(behind.x - 11, behind.y, 6), 3);
    pose.held(artPoint(behind.x + 23, behind.y, 32), 5);
    poses.set("player-0", pose);
    const front = new PoseBounds();
    front.held(artPoint(ahead.x, ahead.y, 40), 12);
    poses.set("front", front);
    const liveBall: CourtBall = { id: "shot", ...behind, lift: 41, radius: 3, holderId: null, alpha: 1 };
    const heldBall = { ...liveBall, id: "held", holderId: "player-0" };
    const aheadBall = { ...liveBall, ...ahead, lift: liveBall.lift + ahead.y - behind.y, id: "ahead" };
    draw(frame(100, [actor(behind.x, behind.y, { lift: 6 }), actor(ahead.x, ahead.y, { id: "front" })],
      [liveBall, heldBall, aheadBall]));
    expect(shader.uniforms.maskCount!.value).toBe(2);
    expect(shader.uniforms.masks!.value[0].x).toBeCloseTo(behind.x + 7);
    expect(shader.uniforms.masks!.value[0].y).toBeCloseTo(behind.y - 20);
    expect(shader.uniforms.masks!.value[0].z).toBeCloseTo(24);
    expect(shader.uniforms.masks!.value[1].y).toBeCloseTo(behind.y - 41);
    expect(shader.uniforms.maskDepth!.value[0]).toBeCloseTo((behind.y + .35) * DEPTH_SCALE);

    // A tall roof must not reveal a player or ball already in front of it.
    for (const basis of [snowballBases.Tactical, snowballBases.Cinematic, snowballBases.Isometric]) {
      const view = { x: 0, y: 0, width: 640, height: 400, basis };
      front.reset(basis).held(artPoint(ahead.x, ahead.y, 40), 12);
      draw(frame(100, [actor(ahead.x, ahead.y, { id: "front" })], [aheadBall]), view);
      expect(shader.uniforms.maskAxis!.value.y).toBe(0);
      if (!basis.turn) expect(shader.uniforms.maskCount!.value).toBe(0);
      pose.reset(basis).held(artPoint(behind.x, behind.y, 16), 14);
      draw(frame(100, [actor(behind.x, behind.y, { lift: 6 })], [liveBall]), view);
      expect(shader.uniforms.maskCount!.value).toBeGreaterThan(0);
      expect(shader.uniforms.maskDepth!.value[0]).toBeCloseTo(
        -basis.right[2] * behind.x + basis.right[0] * behind.y * DEPTH_SCALE + .35 * DEPTH_SCALE);
    }

    draw(frame(101, [actor(behind.x, behind.y, { alpha: 0 })], [heldBall]));
    expect(shader.uniforms.maskCount!.value).toBe(0);

    draw(frame(102, [actor(behind.x, behind.y, { lift: 94 })]));
    expect(shader.uniforms.maskCount!.value).toBe(0);

    pose.reset();
    draw(frame(103, [actor(behind.x, behind.y)]));
    expect(shader.uniforms.maskCount!.value).toBe(0);

    pose.held(artPoint(behind.x, behind.y, 28), 10);
    const actors = Array.from({ length: SNOWBALL_SEATS }, (_, i) => {
      const id = `behind-${i}`;
      poses.set(id, pose);
      return actor(behind.x, behind.y, { id });
    });
    const balls = Array.from({ length: Math.max(SNOWBALL_MAX_SHOTS, SNOW_TEAM_BALL_LIMIT) },
      (_, i) => ({ ...liveBall, id: `shot-${i}` }));
    draw(frame(103, actors, balls));
    expect(shader.uniforms.maskCount!.value).toBe(actors.length + balls.length);
  });

  it("draws only eligible foot rings in the depth-tested ground pass", () => {
    const { scene, draw, frame } = yard();
    const rings = scene.getObjectByName("uniform ring") as InstancedMesh;
    const immune = scene.getObjectByName("immunity ring") as InstancedMesh;
    draw(frame(10, [actor(200, 225, { groundRing: "immune" }), actor(300, 200)]));
    expect(rings.count).toBe(1);
    expect(immune.count).toBe(1);
    expect((rings.material as MeshBasicMaterial).depthTest).toBe(true);
    draw(frame(11, [actor(200, 225, { groundRing: "normal" })]));
    expect(immune.count).toBe(0);
    expect(rings.count).toBe(1);
    draw(frame(12));
    expect(rings.count).toBe(0);
  });

  it("leaves tracks on foot plants, skips airborne samples and clears for reduced motion or rewind", () => {
    const { scene, draw, frame } = yard();
    const prints = scene.getObjectByName("snowball boot prints and skids") as InstancedMesh;
    const steam = scene.getObjectByName("chimney steam") as InstancedMesh;
    const player = frame(10).state.players.find(p => p.id === "player-0")!;
    player.vx = 50 * 256;
    player.distance = 22 * 256;
    draw(frame(10, [actor(280, 244, { clip: "run", phase: .4 })]));
    expect(prints.count).toBe(0);
    player.distance += 3 * 256;
    draw(frame(11, [actor(283, 244, { clip: "run", phase: .6 })]));
    expect(prints.count).toBe(1);
    // Coiling keeps the distance clock even though the upper-body phase is zero.
    player.distance += 9 * 256;
    draw(frame(14, [actor(292, 244, { clip: "throw-coil" })]));
    expect(prints.count).toBe(1);
    player.distance = 48 * 256 - 32;
    draw(frame(18, [actor(305.875, 244, { clip: "throw-coil" })]));
    expect(prints.count).toBe(1);
    // A final eighth of a pixel crosses the half-stride boundary.
    player.distance += 32;
    draw(frame(19, [actor(306, 244, { clip: "throw-coil" })]));
    expect(prints.count).toBe(2);
    draw(frame(20, [actor(310, 244, { clip: "run", phase: .3, lift: 9 })]));
    expect(prints.count).toBe(2);
    draw(frame(5));
    expect(prints.count).toBe(0);
    expect(steam.visible).toBe(true);
    draw(frame(6, [actor(280, 244, { clip: "run", phase: .4 })], [], true));
    draw(frame(7, [actor(283, 244, { clip: "run", phase: .6 })], [], true));
    expect(steam.visible).toBe(false);
    expect(prints.count).toBe(0);
  });
});
