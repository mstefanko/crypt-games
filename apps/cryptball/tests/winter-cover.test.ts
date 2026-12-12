import { DoubleSide, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { artPoint } from "@onepage/game-runtime-three";
import { describe, expect, it } from "vitest";
import { SNOW_COVER } from "../sim/modes/snowball/spec";
import { buildCover } from "../src/diorama/winter-cover";
import { WinterMesh } from "../src/diorama/winter-mesh";
import { projectCourt } from "../src/projection";

const material = new MeshBasicMaterial({ side: DoubleSide });
const down = new Vector3(0, 0, -1);

function coverMesh(id: string) {
  const cover = SNOW_COVER.find(prop => prop.id === id)!;
  const vertices = new WinterMesh(point => point);
  buildCover(vertices, cover);
  return { cover, mesh: vertices.mesh(material, cover.id) };
}

describe("crossing geometry", () => {
  it("leaves the gold steps visible past the foreground birch", () => {
    const vertices = new WinterMesh();
    buildCover(vertices, SNOW_COVER.find(prop => prop.id === "yard-birch")!);
    const tree = vertices.mesh(material, "birch");
    const platform = SNOW_COVER.find(prop => prop.id === "yard-shed")!;
    for (const [depth, height] of [[9, 5.4], [7, 9.23], [5, 13.06], [3.3, 16]]) {
      for (let x = -6; x <= 6; x++) {
        const foot = projectCourt(platform.x + x, platform.y + depth, "snowball");
        const step = artPoint(foot.x, foot.y, height);
        const eye = artPoint(foot.x, foot.y + 120, height + 120);
        const ray = new Raycaster(eye, step.clone().sub(eye).normalize(), 0, eye.distanceTo(step));
        expect(ray.intersectObject(tree)).toHaveLength(0);
      }
    }
  });

  it.each(["yard-mound", "yard-crib", "yard-shed"])("registers the central surface of %s at jump height", id => {
    const { cover, mesh } = coverMesh(id);
    const ray = new Raycaster(new Vector3(cover.x, cover.y, 25), down);
    expect(ray.intersectObject(mesh)[0]?.point.z).toBeCloseTo(cover.height, 4);

    mesh.geometry.computeBoundingBox();
    expect(mesh.geometry.boundingBox!.max.z).toBeCloseTo(cover.height, 4);
  });

  it("provides four rising gold treads across the legal lane on both approaches", () => {
    const { cover, mesh } = coverMesh("yard-shed");
    const colors = mesh.geometry.getAttribute("color");
    for (const face of [-1, 1]) {
      for (const across of [-6.5, 0, 6.5]) {
        for (const [distance, height] of [[9.2, 5.4], [7.1, 9.23], [5, 13.06], [3.3, 16]]) {
          const ray = new Raycaster(new Vector3(cover.x + across, cover.y + face * distance, 25), down);
          const hit = ray.intersectObject(mesh)[0]!;
          expect(hit.point.z).toBeCloseTo(height, 4);
          const vertex = hit.face!.a;
          expect(colors.getX(vertex)).toBeGreaterThan(colors.getY(vertex));
          expect(colors.getY(vertex)).toBeGreaterThan(colors.getZ(vertex));
        }
      }
    }
  });
});
