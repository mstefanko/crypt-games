import { DoubleSide, MeshBasicMaterial } from "three";
import { art, Batch, ellipse, mix } from "./arena-geometry";
import { HALL_STYLE, type HallSport } from "./arena-floor";

export const HALL_FIXTURES = [[62, 154], [578, 154], [277, 120], [363, 120], [27, 278], [614, 278], [105, 359], [535, 359]] as const;

export function buildAtmosphere(sport: HallSport) {
  const style = HALL_STYLE[sport];
  const batch = new Batch(true);
  const shadow = mix(0x11152a, style.stone, 0.16);
  // Below the slab, the painted flagstones show through a broad shadow.
  // Fade both ends so there is no boundary where the balcony meets the aisle.
  const depths = [112, 132, 210, 305, 385, 620, 1000];
  const darkness = [0, 0.14, 0.23, 0.34, 0.41, 0.56, 0];
  for (let i = 1; i < depths.length; i++) {
    const a = art(-1800, depths[i - 1], -6.4), b = art(2440, depths[i - 1], -6.4);
    const c = art(2440, depths[i], -6.4), d = art(-1800, depths[i], -6.4);
    const far = darkness[i - 1], near = darkness[i];
    batch.gradient(a, b, c, shadow, shadow, shadow, far, far, near);
    batch.gradient(a, c, d, shadow, shadow, shadow, far, near, near);
  }

  const pool = (x: number, depth: number, radius: number, opacity: number, warm: boolean) => {
    const inner = ellipse(x, depth + 1.5, radius * 0.42, radius * 0.22, 16);
    const outer = ellipse(x, depth + 3.5, radius, radius * 0.52, 16);
    const edge = warm ? 0xeaaa70 : style.fire;
    const core = mix(edge, warm ? 0xffdcab : style.core, 0.35);
    const center = art(x, depth, 0.05);
    for (let i = 1; i < inner.length; i++) {
      const a = art(...inner[i - 1], 0.05), b = art(...inner[i], 0.05);
      const c = art(...outer[i], 0.05), d = art(...outer[i - 1], 0.05);
      batch.gradient(center, a, b, core, edge, edge, opacity, opacity * 0.42, opacity * 0.42);
      batch.gradient(a, b, c, edge, edge, edge, opacity * 0.42, opacity * 0.42, 0);
      batch.gradient(a, c, d, edge, edge, edge, opacity * 0.42, 0, 0);
    }
  };
  HALL_FIXTURES.forEach(([x, depth], i) => pool(x, depth, depth > 320 ? 61 : i < 2 ? 34 : 23, i < 2 ? 0.32 : 0.27, false));
  // Amber bounce under the two large braziers in the hall painting.
  for (const x of [84, 556]) pool(x, 122, 44, 0.21, true);


  return batch.mesh("lamp-spill", new MeshBasicMaterial({
    vertexColors: true, side: DoubleSide, transparent: true, forceSinglePass: true, depthWrite: false,
  }));
}
