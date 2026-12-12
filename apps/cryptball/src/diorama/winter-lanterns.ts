import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshBasicMaterial, type Group,
} from "three";
import { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { winterPoint, type WinterMesh } from "./winter-mesh";

/** A single depth-tested batch of soft light around the bulbs. The center
 * of each fan is just in front of its glass, so nearer players occlude it. */
export function addWinterLanterns(group: Group, trim: WinterMesh, end: number, back: number, near: number) {
  const positions: number[] = [], colors: number[] = [];
  const amber = new Color(0xff9141);
  function glow(x: number, y: number, height: number, width: number, radius: number, intensity: number) {
    const vertex = (dx: number, dy: number, fade: number) => {
      positions.push(...winterPoint(x + dx, y, height + dy).toArray());
      colors.push(amber.r, amber.g, amber.b, fade);
    };
    for (let i = 0; i < 12; i++) {
      vertex(0, 0, intensity);
      for (const angle of [i * Math.PI / 6, (i + 1) * Math.PI / 6])
        vertex(Math.cos(angle) * width, Math.sin(angle) * radius, 0);
    }
  }

  const cabin = SNOW_COVER.find(p => p.kind === "yard-cabin")!;
  const front = cabin.y + cabin.depth / 2;
  glow(cabin.x - 39, front + 2, 26, 18, 17, .31);
  glow(cabin.x + 30, front + 2, 27, 21, 18, .31);
  glow(cabin.x + 4, front + 3.5, 34, 10, 10, .56);
  glow(cabin.x + 29, cabin.y + 13, 71, 11, 11, .42);

  for (const sign of [-1, 1]) {
    glow(sign * (end + 3.35), back + 4, 22.5, 13, 11, .67);
    glow(sign * (end + 3.35), near + 5, 17.5, 11, 10, .65);
  }
  // Droop the strand between the existing rear fence posts. Even the
  // lowest bulb is up against the trees, above the far boundary.
  for (let panel = 0; panel < 14; panel++) {
    const left = end * (panel / 7 - 1);
    const height = (i: number) => 11 - .62 * i * (5 - i);
    const x = (i: number) => left + end * i / 35;
    for (let i = 0; i < 5; i++) {
      trim.quad([x(i), back + 2, height(i)], [x(i + 1), back + 2, height(i + 1)],
        [x(i + 1), back + 2, height(i + 1) - .68], [x(i), back + 2, height(i) - .68], 0x503d54);
      if (i !== 1 && i !== 4) continue;
      const h = height(i) - 2.6;
      trim.block(x(i), back + 2.4, h, 1.85, 1.1, 2.2, 0xffab4f, 0xffed9f, .32);
      glow(x(i), back + 3.2, h + 1.4, 5, 4.25, .59);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
  const lights = new Mesh(geometry, new MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false,
  }));
  lights.name = "winter lantern halos";
  group.add(lights);
}
