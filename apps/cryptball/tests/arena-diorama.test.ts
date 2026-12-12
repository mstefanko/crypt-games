import { artPoint, disposeTree } from "@onepage/game-runtime-three";
import { Color, Mesh, MeshBasicMaterial, Scene, type BufferGeometry, type Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { createCryptballSession } from "../sim/session";
import { COURT } from "../sim/spec";
import { VOLLEY_RULES } from "../sim/sports-spec";
import { TEAMS } from "../sim/team-identities";
import { createArena } from "../src/diorama/arena";
import type { CourtFrame } from "../src/diorama/types";
import { projectCourt } from "../src/projection";

const SPORTS = ["cryptball", "cryptkick", "cryptcheck", "rift-volley", "crypt-dodge", "crypt-guardian"] as const;

function mesh(scene: Scene, name: string): Mesh<BufferGeometry, MeshBasicMaterial> {
  const item = scene.getObjectByName(name);
  if (!(item instanceof Mesh)) throw new Error(`Missing arena mesh ${name}`);
  return item;
}

function hasVertexNear(part: Mesh, point: Vector3, tolerance = 0.001): boolean {
  const vertices = part.geometry.getAttribute("position");
  for (let i = 0; i < vertices.count; i++) {
    if (Math.hypot(vertices.getX(i) - point.x, vertices.getY(i) - point.y, vertices.getZ(i) - point.z) < tolerance)
      return true;
  }
  return false;
}

describe("3D tournament hall", () => {
  it.each(SPORTS)("builds a bounded static scene for %s with the registered floor", sport => {
    const scene = new Scene();
    createArena(scene, sport);
    let drawCalls = 0;
    let triangles = 0;
    scene.traverseVisible(object => {
      if (object instanceof Mesh) {
        drawCalls++;
        triangles += object.geometry.getAttribute("position").count / 3;
      }
    });
    expect(drawCalls).toBeLessThanOrEqual(10);
    expect(triangles).toBeLessThan(35_000);
    expect(scene.children[0].name).toBe(`hall-${sport}`);
    const floor = mesh(scene, "registered-floor");
    for (const x of [-COURT.halfLength, COURT.halfLength]) {
      for (const y of [-COURT.halfWidth, COURT.halfWidth]) {
        const p = projectCourt(x, y, sport);
        expect(hasVertexNear(floor, artPoint(p.x, p.y, -0.1))).toBe(true);
      }
    }
    disposeTree(scene);
  });

  it.each(["cryptball", "cryptkick", "cryptcheck"] as const)("registers both %s goal mouths and net depths", sport => {
    const scene = new Scene();
    createArena(scene, sport);
    const assembly = mesh(scene, "registered-goals");
    for (const side of [-1, 1]) {
      for (const depth of [-COURT.goalHalfMouth, COURT.goalHalfMouth]) {
        const postEdge = projectCourt(side * COURT.halfLength + COURT.postRadius, depth, sport);
        expect(hasVertexNear(assembly, artPoint(postEdge.x, postEdge.y))).toBe(true);
        const back = projectCourt(side * (COURT.halfLength + COURT.netDepth), depth, sport);
        expect(hasVertexNear(assembly, artPoint(back.x, back.y), 1.2)).toBe(true);
      }
    }
    disposeTree(scene);
  });

  it("centers the Volley tape at the rule height and reserves Guardian's cover for Pixi", () => {
    const scene = new Scene();
    createArena(scene, "rift-volley");
    const net = mesh(scene, "registered-volley-net");
    for (const depth of [-COURT.halfWidth, COURT.halfWidth]) {
      const p = projectCourt(0, depth, "rift-volley");
      expect(hasVertexNear(net, artPoint(p.x, p.y, VOLLEY_RULES.netHeight), 1.18)).toBe(true);
    }
    expect(scene.getObjectByName("registered-goals")).toBeUndefined();
    const guardian = new Scene();
    createArena(guardian, "crypt-guardian");
    expect(guardian.getObjectByName("registered-goals")).toBeUndefined();
    expect(guardian.getObjectByName("registered-volley-net")).toBeUndefined();
    disposeTree(scene);
    disposeTree(guardian);
  });

  it("changes the pennants in place and fixes lamp intensity under reduced motion", () => {
    const scene = new Scene();
    const sample = createArena(scene, "cryptball");
    const state = createCryptballSession({ teamIds: ["owls", "gators"] }).observe();
    const frame: CourtFrame = { state, tick: 0, reduced: false, events: [], actors: [], balls: [] };
    const left = mesh(scene, "club-0-cloth");
    const right = mesh(scene, "club-1-cloth");
    const leftGeometry = left.geometry;
    const lamp = mesh(scene, "lamp-flames").material;

    sample(frame);
    expect(left.material.color.equals(new Color(TEAMS.owls.color))).toBe(true);
    expect(right.material.color.equals(new Color(TEAMS.gators.color))).toBe(true);
    expect(scene.getObjectByName("club-0-pennant")?.children.filter(crest => crest.visible).map(crest => crest.name))
      .toEqual(["club-0-cloth", "owls"]);
    const color = lamp.color.clone();
    sample({ ...frame, tick: 15 });
    expect(lamp.color.equals(color)).toBe(false);
    sample({ ...frame, state: { ...state, teamIds: ["hornets", "bats"] }, tick: 15, reduced: true });
    expect(left.geometry).toBe(leftGeometry);
    expect(left.material.color.equals(new Color(TEAMS.hornets.color))).toBe(true);
    expect(right.material.color.equals(new Color(TEAMS.bats.color))).toBe(true);
    const still = lamp.color.clone();
    sample({ ...frame, tick: 130, reduced: true });
    expect(lamp.color.equals(still)).toBe(true);
    disposeTree(scene);
  });
});
