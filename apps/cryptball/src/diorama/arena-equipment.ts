import type { Color } from "three";
import { COURT } from "../../sim/spec";
import { VOLLEY_RULES } from "../../sim/sports-spec";
import { projectCourt } from "../projection";
import { courtPoint, HALL_STYLE, type HallSport } from "./arena-floor";
import { art, Batch, ellipse, mix, variant } from "./arena-geometry";

const { halfLength: L, halfWidth: W, goalHalfMouth: mouth, netDepth } = COURT;

export function buildGoals(sport: "cryptball" | "cryptkick" | "cryptcheck"): Batch {
  const equipment = new Batch();
  const height = sport === "cryptcheck" ? 23 : sport === "cryptkick" ? 32 : 38;
  const metal = sport === "cryptcheck" ? 0xd47583 : sport === "cryptkick" ? 0xf0ddaa : 0xd4ae70;
  const dark = sport === "cryptcheck" ? 0x67445c : sport === "cryptkick" ? 0x6d705f : 0x6b514b;
  const net = sport === "cryptcheck" ? 0xc4d8de : sport === "cryptkick" ? 0x9cbbb0 : 0x8b858f;
  for (const side of [-1, 1]) {
    const point = (x: number, y: number, lift = 0) => courtPoint(sport, side * x, y, lift);
    const support = (z: number) => L + netDepth - (sport === "cryptball" ? 0 : (z / height) * 5);
    const back = (y: number, z: number) => point(support(z), y, z);
    for (const y of [-mouth, mouth]) {
      const outline = ellipse(side * L, y, COURT.postRadius, COURT.postRadius, 10).slice(0, -1);
      const base = outline.map(p => courtPoint(sport, ...p));
      const baseTop = outline.map(p => courtPoint(sport, ...p, 2));
      equipment.prism(base, baseTop, dark);
      equipment.beam(point(L, y, 2), point(L, y, height), sport === "cryptball" ? 3.6 : 2.9, metal);
      if (sport === "cryptball") {
        for (const z of [4.7, height - 3]) {
          equipment.prism(outline.map(p => courtPoint(sport, ...p, z)),
            outline.map(p => courtPoint(sport, ...p, z + 1.2)), metal);
        }
      }
      equipment.beam(back(y, 0), back(y, height), 1.55, dark);
      equipment.beam(point(L, y), back(y, 0), 1.8, dark);
      equipment.beam(point(L, y, height), back(y, height), 1.3, metal);
      for (let i = 1; i < 5; i++) {
        const z = height * i / 5;
        equipment.beam(point(L, y, z), back(y, z), 0.52, net);
      }
      equipment.beam(point(L + netDepth * 0.5, y), point((L + support(height)) * 0.5, y, height), 0.48, net);
    }
    equipment.beam(point(L, -mouth, height), point(L, mouth, height), sport === "cryptball" ? 3.1 : 2.7, metal);
    equipment.beam(back(-mouth, height), back(mouth, height), 1.65, dark);
    equipment.beam(back(-mouth, 0), back(mouth, 0), 1.85, dark);
    for (let i = 1; i < 10; i++) {
      const y = -mouth + 2 * mouth * i / 10;
      equipment.beam(back(y, 0), back(y, height), 0.55, net);
      equipment.beam(back(y, height), point(L, y, height), 0.5, net);
    }
    for (let i = 1; i < 6; i++) {
      const z = height * i / 6;
      equipment.beam(back(-mouth, z), back(mouth, z), 0.54, net);
    }
    equipment.beam(point((L + support(height)) / 2, -mouth, height),
      point((L + support(height)) / 2, mouth, height), 0.48, net);
  }
  return equipment;
}

export function buildVolleyNet(): Batch {
  const equipment = new Batch();
  const sport = "rift-volley";
  const height = VOLLEY_RULES.netHeight;
  const point = (depth: number, lift: number, lateral = 0) => {
    const p = projectCourt(0, depth, sport);
    return art(p.x + lateral, p.y, lift);
  };
  for (const depth of [-W, W]) {
    const p = projectCourt(0, depth, sport);
    equipment.ring(p.x, p.y, 4.4, 0, 1.6, 0x484159);
    equipment.ring(p.x, p.y, 2.4, 1.6, height + 4, 0xbab4c6, 8, 0.76);
    for (const z of [4, height - 3, height + 3]) equipment.ring(p.x, p.y, 2.7, z, z + 0.9, 0xc4a779);
    equipment.ring(p.x, p.y, 2.3, height + 4, height + 6.7, 0xc7dbd9, 8, 0.12);
  }
  // The center line and top tape stay directly over x=0. Offset the two
  // interlaced thread faces by a few art pixels so the head-on net reads.
  const columns = 24;
  for (let i = 0; i < columns; i++) {
    const near = -W + 2 * W * i / columns;
    const far = -W + 2 * W * (i + 1) / columns;
    const mid = (near + far) / 2;
    for (const side of [-1, 1]) {
      const bottom = point(near, 2, side * 1.8);
      const knot = point(mid, height * 0.48, side * 3.6);
      equipment.beam(bottom, knot, 0.58, 0x819daa);
      equipment.beam(knot, point(far, height, side * 0.7), 0.58, 0xadcbd0);
      equipment.beam(knot, point(far, 2, side * 1.8), 0.53, 0x677e99);
    }
  }
  equipment.beam(point(-W, height), point(W, height), 1.65, 0xd9e4d9);
  equipment.beam(point(-W, 2), point(W, 2), 0.8, 0x8093a5);
  return equipment;
}

export function buildBoards(sport: HallSport): Batch {
  const boards = new Batch();
  const style = HALL_STYLE[sport];
  const rink = sport === "cryptcheck";
  const height = rink ? 11 : 5.8;
  const plank = (left: number, right: number, far: number, near: number, bottom: number, top: number,
    paint: number | Color, bevel = 0) => {
    boards.prism(
      [courtPoint(sport, left, far, bottom), courtPoint(sport, right, far, bottom),
        courtPoint(sport, right, near, bottom), courtPoint(sport, left, near, bottom)],
      [courtPoint(sport, left + bevel, far + bevel, top), courtPoint(sport, right - bevel, far + bevel, top),
        courtPoint(sport, right - bevel, near - bevel, top), courtPoint(sport, left + bevel, near - bevel, top)], paint);
  };
  for (let i = 0; i < 16; i++) {
    const span = 2 * L / 16;
    const x = -L + i * span;
    const lower = mix(rink ? 0x59728e : style.stone, 0x2b3248, variant(i + 3) * 0.23);
    const trim = mix(style.trim, style.stone, 0.12 + variant(i + 9) * 0.15);
    // Keep the near rail below athlete feet and ball silhouettes.
    plank(x, x + span - 0.32, W + 2, W + 7, -2, 1.75, lower);
    plank(x, x + span - 0.23, W + 2.75, W + 6.7, 1.75, 2.55, trim, 0.18);
    plank(x, x + span - 0.32, -W - 5, -W, -1.1, height, lower);
    plank(x, x + span - 0.22, -W - 5.2, -W, height, height + 1.2, trim, 0.3);
    // Frame the darker panel with a shallow lip under the cap. All of the
    // insets stay on the boards' vertical faces above the registered lines.
    const panel = (left: number, right: number, low: number, high: number, depth: number, paint: number | Color) =>
      boards.face([courtPoint(sport, left, depth, low), courtPoint(sport, right, depth, low),
        courtPoint(sport, right, depth, high), courtPoint(sport, left, depth, high)], paint);
    panel(x + 1.5, x + span - 1.55, 1.5, height - 0.8, -W + 0.015, lower.clone().multiplyScalar(0.94));
    panel(x + 1.8, x + span - 1.85, 2.2, height - 1.45, -W + 0.025, lower.clone().multiplyScalar(0.68));
    if (rink) plank(x, x + span - 0.34, -W - 5, -W + 0.08, 0.1, 2.1, 0x9c9369);
  }

  for (const side of [-1, 1]) {
    const x0 = Math.min(side * L, side * (L + 4));
    const x1 = x0 + 4;
    const hasGoals = sport === "cryptball" || sport === "cryptkick" || sport === "cryptcheck";
    const intervals = hasGoals ? [[-W, -mouth], [mouth, W]] : [[-W, W]];
    for (const [lo, hi] of intervals) {
      const panels = Math.ceil((hi - lo) / 12);
      for (let i = 0; i < panels; i++) {
        const y = lo + i * (hi - lo) / panels;
        const right = y + (hi - lo) / panels - 0.35;
        const top = rink ? 5.3 : 3.7;
        plank(x0, x1, y, right, -1.2, top, mix(style.stone, 0x1c2738, variant(i + 31) * 0.27));
        plank(x0, x1, y, right, top, top + 0.7, style.trim, 0.23);
      }
    }
  }
  return boards;
}
