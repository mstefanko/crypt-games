import { artPoint, disposeTree } from "@onepage/game-runtime-three";
import { Mesh, MeshBasicMaterial, Scene } from "three";
import { describe, expect, it } from "vitest";
import { COURT } from "../sim/spec";
import { createArena } from "../src/diorama/arena";
import type { HallSport } from "../src/diorama/arena-floor";
import { projectCourt } from "../src/projection";

const SPORTS: HallSport[] = ["cryptball", "cryptkick", "cryptcheck", "rift-volley", "crypt-dodge", "crypt-guardian"];

describe("indoor hall baked lighting", () => {
  it.each(SPORTS)("keeps the %s front rail below the playable floor edge", sport => {
    const scene = new Scene();
    createArena(scene, sport);
    const boards = scene.getObjectByName("perimeter");
    if (!(boards instanceof Mesh)) throw new Error("Missing court boards");
    const vertices = boards.geometry.getAttribute("position");
    const nearEdge = projectCourt(0, COURT.halfWidth, sport).y;
    const railStart = projectCourt(0, COURT.halfWidth + 2, sport).y;
    const depthScale = artPoint(0, 1).z;
    const liftScale = artPoint(0, 0, 1).y;
    let nearVertices = 0;
    for (let i = 0; i < vertices.count; i++) {
      const depth = vertices.getZ(i) / depthScale;
      if (depth < railStart - 0.001) continue;
      nearVertices++;
      expect(depth - vertices.getY(i) / liftScale).toBeGreaterThan(nearEdge);
    }
    expect(nearVertices).toBeGreaterThan(0);
    disposeTree(scene);
  });

  it("batches the apron shade and fixture pools in a depth-tested pass", () => {
    const scene = new Scene();
    createArena(scene, "cryptcheck");
    const spill = scene.getObjectByName("lamp-spill");
    if (!(spill instanceof Mesh) || !(spill.material instanceof MeshBasicMaterial)) throw new Error("Missing hall atmosphere");
    expect(spill.material.transparent).toBe(true);
    expect(spill.material.forceSinglePass).toBe(true);
    expect(spill.material.depthTest).toBe(true);
    expect(spill.material.depthWrite).toBe(false);

    const positions = spill.geometry.getAttribute("position");
    const colors = spill.geometry.getAttribute("color");
    const apron = [], pools = [];
    for (let i = 0; i < positions.count; i++) {
      if (positions.getY(i) < 0) apron.push(colors.getW(i));
      else pools.push(colors.getW(i));
    }
    expect(colors.itemSize).toBe(4);
    expect(Math.min(...apron)).toBe(0);
    expect(Math.max(...apron)).toBeGreaterThan(0.5);
    expect(Math.min(...pools)).toBe(0);
    expect(Math.max(...pools)).toBeGreaterThan(0.25);
    disposeTree(scene);
  });
});
