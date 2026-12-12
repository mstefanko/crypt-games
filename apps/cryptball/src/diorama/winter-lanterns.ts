import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshBasicMaterial, type Group,
} from "three";
import { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { TRAIL_LAMPS, trailBulb, type TrailLamp } from "../winter-clearing";
import type { SnowPrints } from "./winter-snow-light";
import { winterPoint, type WinterMesh } from "./winter-mesh";

function trailPost(mesh: WinterMesh, shadows: SnowPrints, lamp: TrailLamp) {
  const { x, y, height, arm } = lamp;
  const bulb = trailBulb(lamp);
  const wood = [0x624351, 0x956357, 0xa77765, 0x755065];
  const iron = [0x514052, 0x604658, 0x886269, 0x745569];
  mesh.beam([x, y, -.4], [x - arm * .65, y, height], 1.95, 1.44, 6, wood);
  mesh.beam([x - arm * 1.4, y, height - 1.2], [bulb.x, y + .2, height - 1.65], 1.45, 1.03, 5, wood);
  mesh.beam([x, y, height - 6.25], [x + arm * 3.1, y + .09, height - 1.6], .61, .54, 5, wood);
  mesh.beam([bulb.x, y + .2, height - 1.75], [bulb.x, y + .2, height - 3.1], .59, .45, 5, iron);
  mesh.rings(x - arm * .85, y, 2.65, 1.85, 7,
    [[height - .9, 1, 0xa9abd0], [height + .83, .78, 0xe8e1f0], [height + 1.15, 0, 0xf5edf4]], 16);
  mesh.rings(bulb.x, y + .24, 2.85, 2.32, 6,
    [[bulb.lift + 1.8, 1, 0x755060], [bulb.lift + 3.1, .57, 0xb57c67], [bulb.lift + 3.32, 0, 0xd3a187]], 78);
  mesh.rings(bulb.x, y + .24, 2.35, 1.95, 6,
    [[bulb.lift - 2.28, .72, 0xbc643e], [bulb.lift - 1.4, .92, 0xffb862], [bulb.lift + .54, 1, 0xffecaf],
      [bulb.lift + 1.8, .88, 0xe99a5b]], 78, .03);
  for (const side of [-1, 1]) {
    mesh.beam([bulb.x + side * 1.34, y + 1.57, bulb.lift - 2.1],
      [bulb.x + side * 1.73, y + 1.85, bulb.lift + 1.9], .28, .29, 4, iron);
  }
  shadows.cast([[x - 1.2, y, 0], [x + 1.2, y, 0], [x - arm * .65, y, height]], 1.45, .28);
  shadows.cast([[x, y, height - 2], [bulb.x, y, height - 2], [bulb.x, y, bulb.lift - 1]], 1.65, .22);
}

/** A single depth-tested batch of soft light around the bulbs. The center
 * of each fan is just in front of its glass, so nearer players occlude it. */
export function addWinterLanterns(group: Group, mesh: WinterMesh, shadows: SnowPrints) {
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

  for (const lamp of TRAIL_LAMPS) {
    const bulb = trailBulb(lamp);
    trailPost(mesh, shadows, lamp);
    glow(bulb.x, bulb.y + .6, bulb.lift, 10, 9, .66);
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
