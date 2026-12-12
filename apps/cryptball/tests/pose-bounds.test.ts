import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { InstancedMesh, Matrix4, Vector3 } from "three";
import { expect, it } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { AthleteBatch } from "../src/diorama/athlete-batch";
import { AthleteRig } from "../src/diorama/athlete-rig";
import { PoseBounds } from "../src/diorama/pose-bounds";

it("fits moving model parts and held snowballs inside the reveal window in every outfit", () => {
  const batch = new AthleteBatch();
  const rig = new AthleteRig(batch);
  const bounds = new PoseBounds();
  const matrix = new Matrix4();
  const position = new Vector3();
  let worst = -Infinity;
  for (const skin of SNOWBALL_SKINS) {
    for (const clip of ["idle", "duck", "throw-coil", "throw-release", "dive-extend", "slide-release", "jump-release"]) {
      for (const heading of [0, 64, 128, 192]) {
        batch.reset();
        batch.bounds = bounds.reset();
        const holding = !clip.endsWith("release");
        rig.draw({ id: "player-0", x: 300, y: 152, heading, skin, clip, phase: .55,
          color: 0xe45538, lift: clip === "jump-release" ? 12 : 0, flash: false, alpha: 1 },
          "snowball", 33, false, holding, false);
        if (holding) {
          bounds.held(rig.socket, 5);
          expect(bounds.left).toBeLessThanOrEqual(rig.socket.x - 5);
          expect(bounds.right).toBeGreaterThanOrEqual(rig.socket.x + 5);
        }
        for (const mesh of batch.root.children) {
          if (!(mesh instanceof InstancedMesh)) continue;
          const vertices = mesh.geometry.getAttribute("position");
          for (let i = 0; i < mesh.count; i++) {
            mesh.getMatrixAt(i, matrix);
            for (let j = 0; j < vertices.count; j++) {
              position.fromBufferAttribute(vertices, j).applyMatrix4(matrix);
              const y = position.z / DEPTH_SCALE - position.y / LIFT_SCALE;
              worst = Math.max(worst, bounds.left - position.x, position.x - bounds.right,
                bounds.top - y, y - bounds.bottom);
            }
          }
        }
      }
    }
  }
  expect(worst).toBeLessThan(3); // dithered border
  bounds.reset();
  expect(bounds.right).toBe(-Infinity);
});
