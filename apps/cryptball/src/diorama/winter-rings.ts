import { Color, InstancedMesh, Matrix4, MeshBasicMaterial, RingGeometry, type Group } from "three";
import { artPoint, DEPTH_SCALE } from "@onepage/game-runtime-three";
import { SNOWBALL_SEATS } from "../../sim/modes/snowball/spec";
import type { CourtFrame } from "./types";

/** Registered ground marks must pass the same depth test as the boots. */
export function addWinterRings(group: Group) {
  const matrix = new Matrix4();
  const color = new Color();
  const point = artPoint(0, 0);
  function band(name: string, radius: number, halfWidth: number, depth: number, tint: number) {
    const geometry = new RingGeometry(radius - halfWidth, radius + halfWidth, 40)
      .rotateX(-Math.PI / 2).scale(1, 1, DEPTH_SCALE * depth / radius);
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial({ color: tint }), SNOWBALL_SEATS);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  }
  const border = band("ring border", 13, 2, 6, 0xf5faff);
  const uniform = band("uniform ring", 13, 1, 6, 0xffffff);
  const immunity = band("immunity ring", 17, 1, 8, 0x26799a);
  uniform.setColorAt(0, color);
  return (frame: CourtFrame) => {
    border.count = uniform.count = immunity.count = 0;
    for (const actor of frame.actors) {
      if (!actor.groundRing || uniform.count >= SNOWBALL_SEATS) continue;
      artPoint(actor.x, actor.y, .14, point);
      border.setMatrixAt(border.count++, matrix.makeTranslation(point));
      uniform.setColorAt(uniform.count, color.setHex(actor.color));
      artPoint(actor.x, actor.y, .19, point);
      uniform.setMatrixAt(uniform.count++, matrix.makeTranslation(point));
      if (actor.groundRing === "immune") immunity.setMatrixAt(immunity.count++, matrix);
    }
    for (const mesh of [border, uniform, immunity]) mesh.instanceMatrix.needsUpdate = true;
    uniform.instanceColor!.needsUpdate = true;
  };
}
