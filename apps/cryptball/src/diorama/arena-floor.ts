import { COURT } from "../../sim/spec";
import { projectCourt } from "../projection";
import { art, Batch, ellipse, mix, variant, type Point } from "./arena-geometry";

export type HallSport = "cryptball" | "cryptkick" | "cryptcheck" | "rift-volley" | "crypt-dodge" | "crypt-guardian";

export const HALL_STYLE = {
  cryptball:       { floor: 0x374758, seam: 0x283444, mark: 0xaf9b77, trim: 0xb29158, stone: 0x424059, fire: 0xff9b45, core: 0xffe0a1 },
  cryptkick:       { floor: 0x31534c, seam: 0x284844, mark: 0xbcd0a9, trim: 0xa8aa7c, stone: 0x334e4b, fire: 0x75e297, core: 0xd6ffd0 },
  cryptcheck:      { floor: 0x628aa2, seam: 0x55788e, mark: 0xb06584, trim: 0xa7ccd9, stone: 0x3b4d6b, fire: 0x73d6fb, core: 0xd9fcff },
  "rift-volley":   { floor: 0x494362, seam: 0x3c354f, mark: 0xb7c4cf, trim: 0xbc9caf, stone: 0x454369, fire: 0xbd8df7, core: 0xf2daff },
  "crypt-dodge":   { floor: 0x554551, seam: 0x463944, mark: 0xd9ac7e, trim: 0xc29664, stone: 0x534251, fire: 0xf97b53, core: 0xffdda9 },
  "crypt-guardian":{ floor: 0x293c49, seam: 0x212e39, mark: 0x7b9999, trim: 0x709889, stone: 0x30484e, fire: 0x54dfcf, core: 0xbdf6ed },
} as const;

const { halfLength: L, halfWidth: W } = COURT;

export function courtPoint(sport: HallSport, x: number, y: number, lift = 0) {
  const projected = projectCourt(x, y, sport);
  return art(projected.x, projected.y, lift);
}

function rect(x: number, y: number, width: number, depth: number): Point[] {
  return [[x, y], [x + width, y], [x + width, y + depth], [x, y + depth]];
}

export function buildFloor(sport: HallSport): Batch {
  const floor = new Batch();
  const style = HALL_STYLE[sport];
  const point = (p: Point, lift = 0) => courtPoint(sport, ...p, lift);
  const patch = (points: readonly Point[], paint: number | ReturnType<typeof mix>, level = 0) => {
    floor.face(points.map(p => point(p, level)), paint);
  };
  const line = (points: readonly Point[], width: number, color: number, height = 0.12) => {
    const projected = points.map(([x, y]) => projectCourt(x, y, sport));
    for (let i = 1; i < projected.length; i++) {
      const a = projected[i - 1], b = projected[i];
      const magnitude = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const dx = (b.y - a.y) / magnitude * width / 2;
      const dy = (a.x - b.x) / magnitude * width / 2;
      floor.face([
        art(a.x + dx, a.y + dy, height), art(b.x + dx, b.y + dy, height),
        art(b.x - dx, b.y - dy, height), art(a.x - dx, a.y - dy, height),
      ], color);
    }
  };

  floor.prism(rect(-L - 18, -W - 10, 2 * L + 36, 2 * W + 24).map(p => point(p, -6)),
    rect(-L - 16, -W - 9, 2 * L + 32, 2 * W + 22).map(p => point(p, -1.3)), style.stone);
  patch(rect(-L - 14, -W - 7, 2 * L + 28, 2 * W + 18), style.seam, -0.8);
  patch(rect(-L, -W, 2 * L, 2 * W), style.seam, -0.1);

  switch (sport) {
    case "cryptball":
    case "crypt-dodge":
    case "crypt-guardian": {
      const rows = sport === "crypt-guardian" ? 6 : 10;
      const columns = sport === "crypt-dodge" ? 8 : 12;
      for (let row = 0; row < rows; row++) {
        const depth = 2 * W / rows;
        const width = 2 * L / columns;
        for (let col = -1; col < columns; col++) {
          const x = -L + (col + (row % 2) / 2) * width;
          const edge = Math.min(L, x + width);
          const left = Math.max(x, -L);
          if (edge <= left) continue;
          const seed = row * columns + col;
          const y = -W + row * depth;
          const color = mix(style.floor, style.seam, variant(seed) * 0.37);
          patch(rect(left + 0.26, y + 0.35, edge - left - 0.52, depth - 0.7), color);
          if (sport !== "crypt-guardian" && variant(seed + 29) > 0.49) {
            patch(rect(left + 1.8, y + 1.5, (edge - left) * 0.59, 0.8), mix(style.floor, 0x8a90a6, 0.19), 0.035);
          }
        }
      }
      break;
    }
    case "cryptkick":
      for (let col = 0; col < 12; col++)
        patch(rect(-L + col * L / 6, -W, L / 6, 2 * W),
          mix(style.floor, col % 2 ? 0x6e8a66 : style.seam, 0.21));
      for (let i = 0; i < 140; i++) {
        const x = 4 - L + variant(i + 10) * (2 * L - 11);
        const y = 4 - W + variant(i + 201) * (2 * W - 9);
        patch([[x, y], [x + 3.5, y - 0.4], [x + 0.9, y + 0.7]], mix(style.floor, 0x84a275, 0.19), 0.045);
      }
      break;
    case "cryptcheck": {
      const iceTint = (depth: number) => mix(style.floor, 0xabd8e4, 0.36 * Math.abs(depth / W - 0.18));
      for (let i = 0; i < 8; i++) {
        const far = -W + i * W / 4;
        const near = far + W / 4;
        floor.shadedQuad([point([-L, far]), point([L, far]), point([L, near]), point([-L, near])],
          iceTint(far), iceTint(near));
      }
      for (let i = 0; i < 35; i++) {
        const x = -L + 16 + variant(i + 91) * (2 * L - 45);
        const y = -W + 9 + variant(i + 123) * (2 * W - 20);
        const length = 4 + variant(i + 137) * 23;
        line([[x, y], [x + length * 0.45, y + 1.3], [x + length, y + 1.8]], 0.5, i % 2 ? 0x91b6c7 : 0x7099ae, 0.045);
      }
      break;
    }
    case "rift-volley":
      for (let row = 0; row < 18; row++) {
        const depth = 2 * W / 18;
        const y = row * depth - W;
        for (const side of [-1, 1]) {
          const left = side < 0 ? -L : 0;
          const joint = left + (0.3 + variant(row + side * 12) * 0.4) * L;
          const color = mix(style.floor, side < 0 ? 0x38757f : 0x755477, 0.22 + variant(row) * 0.2);
          patch(rect(left, y, joint - left - 0.34, depth - 0.38), color);
          patch(rect(joint, y, left + L - joint, depth - 0.38), color.clone().multiplyScalar(0.95));
        }
      }
      break;
  }

  line([[-L, -W], [L, -W], [L, W], [-L, W], [-L, -W]], 1.25, sport === "cryptcheck" ? 0xc9e1e5 : style.mark);
  if (sport !== "crypt-guardian") line([[0, -W], [0, W]], sport === "crypt-dodge" ? 2.25 : 1.3, style.mark);

  switch (sport) {
    case "cryptball":
      line(ellipse(0, 0, 23, 23), 1.15, 0x93866f);
      patch([[0, -7], [6, 0], [0, 7], [-6, 0]], 0x8c806a, 0.18);
      for (const side of [-1, 1]) {
        const inner = side * (L - COURT.creaseDepth);
        const halfWidth = COURT.creaseHalfWidth;
        line([[side * L, -halfWidth], [inner + side * 9, -halfWidth],
          [inner, -halfWidth + 9], [inner, halfWidth - 9],
          [inner + side * 9, halfWidth], [side * L, halfWidth]], 0.95, 0x9a896f);
      }
      break;
    case "cryptkick":
      line(ellipse(0, 0, 24, 24), 1.3, style.mark);
      patch(ellipse(0, 0, 1.7, 2.6, 8), style.mark, 0.18);
      for (const side of [-1, 1]) {
        for (const [depth, width] of [[36, 49], [13, 35]])
          line([[side * L, -width], [side * (L - depth), -width], [side * (L - depth), width], [side * L, width]], 1.25, style.mark);
        line(ellipse(side * (L - 30), 0, 17, 19, 20, side > 0 ? Math.PI * 0.62 : -Math.PI * 0.38, Math.PI * 0.76), 1, style.mark);
        patch(ellipse(side * (L - 29), 0, 1.5, 2, 8), style.mark, 0.18);
      }
      break;
    case "cryptcheck":
      line(ellipse(0, 0, 24, 24), 1.4, style.mark);
      patch(ellipse(0, 0, 1.6, 2.6, 8), style.mark, 0.18);
      for (const side of [-1, 1]) {
        const x = side * L;
        const crease = Array.from({ length: 25 }, (_, i): Point => {
          const angle = Math.PI * i / 24;
          return [x - 20 * side * Math.sin(angle), (COURT.goalHalfMouth + 4) * Math.cos(angle)];
        });
        patch(crease, 0x7bb8ce, 0.065);
        line(crease, 1.1, 0x4a899f);
        line([[x, -W], [x, W]], 1.1, style.mark);
        line([[55 * side, -W], [55 * side, W]], 2, 0x5983b5);
        for (const y of [-49, 49]) {
          line(ellipse(107 * side, y, 15, 15), 1, 0xb4738b);
          patch(ellipse(107 * side, y, 1.4, 1.8, 8), style.mark, 0.18);
        }
      }
      break;
    case "rift-volley":
      for (const side of [-1, 1]) {
        line([[55 * side, -W], [55 * side, W]], 1, 0x8c9eae);
        for (const y of [-50, 50])
          line([[L * side, y], [(L + 7) * side, y]], 1.2, style.mark);
      }
      break;
    case "crypt-dodge":
      for (const x of [-20, 20]) {
        line([[x, -W], [x, W]], 1, 0xba8b71);
        for (let y = -W + 8; y < W; y += 16)
          line([[x, y], [x + 4 * Math.sign(x), y]], 0.95, 0xb38a77);
      }
      for (const y of [-60, 0, 60]) line(ellipse(0, y, 5, 5.5, 12), 1, style.mark);
      break;
    case "crypt-guardian":
      // Vessel-shaped inlays stay below the contrast of boss decals and warning rings.
      line(ellipse(0, 0, 38, 38, 8), 1.15, 0x49656c);
      line(ellipse(0, 0, 48, 48, 8), 0.7, 0x455963);
      for (const side of [-1, 1]) {
        const outside = side * 110;
        line([[outside, -W + 5], [side * 65, -46], [side * 65, 46], [outside, W - 5]], 0.85, 0x435a65);
        for (const y of [-77, 77]) {
          patch([[side * 147, y], [side * 139, y - 6], [side * 130, y], [side * 139, y + 6]], 0x3c5962, 0.075);
        }
      }
      patch([[-16, 9], [-11, -8], [0, -16], [11, -8], [16, 9], [0, 17]], 0x35515c, 0.085);
      line([[-16, 9], [-11, -8], [0, -16], [11, -8], [16, 9], [0, 17], [-16, 9]], 0.8, 0x4c6a6d);
      break;
  }
  return floor;
}
