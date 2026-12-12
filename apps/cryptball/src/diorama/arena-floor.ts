import { Color, DoubleSide, MeshBasicMaterial, type Texture } from "three";
import { COURT } from "../../sim/spec";
import { projectCourt } from "../projection";
import { art, Batch, ellipse, mix, variant, type Point } from "./arena-geometry";

export type HallSport = "cryptball" | "cryptkick" | "cryptcheck" | "rift-volley" | "crypt-dodge" | "crypt-guardian";

export const HALL_STYLE = {
  cryptball:       { floor: 0x374758, seam: 0x283444, mark: 0xaf9b77, trim: 0xb29158, stone: 0x424059, fire: 0xff9b45, core: 0xffe0a1 },
  cryptkick:       { floor: 0x376044, seam: 0x294a3c, mark: 0xd3dec0, trim: 0xa8aa7c, stone: 0x334e4b, fire: 0x75e297, core: 0xd6ffd0 },
  cryptcheck:      { floor: 0x638ca5, seam: 0x3d657e, mark: 0xa75776, trim: 0xa3c6d3, stone: 0x364761, fire: 0x73d6fb, core: 0xd9fcff },
  "rift-volley":   { floor: 0x62505e, seam: 0x3c354f, mark: 0xcdd3db, trim: 0xbc9caf, stone: 0x454369, fire: 0xbd8df7, core: 0xf2daff },
  "crypt-dodge":   { floor: 0x554551, seam: 0x463944, mark: 0xd9ac7e, trim: 0xc29664, stone: 0x534251, fire: 0xf97b53, core: 0xffdda9 },
  "crypt-guardian":{ floor: 0x293c49, seam: 0x212e39, mark: 0x7b9999, trim: 0x709889, stone: 0x30484e, fire: 0x54dfcf, core: 0xbdf6ed },
} as const;

const { halfLength: L, halfWidth: W } = COURT;

export function courtPoint(sport: HallSport, x: number, y: number, lift = 0) {
  const projected = projectCourt(x, y, sport);
  return art(projected.x, projected.y, lift);
}

function rect(x: number, y: number, width: number, depth: number): [Point, Point, Point, Point] {
  return [[x, y], [x + width, y], [x + width, y + depth], [x, y + depth]];
}

function surfaceLight(sport: HallSport, x: number, y: number, paint: Color): Color {
  const rim = Math.min(1 - Math.abs(x / L), 1 - Math.abs(y / W));
  const shade = 1 - Math.min(1, rim * 4.5);
  const light = Math.max(0, 1 - ((x + 24) / 187) ** 2 - ((y + 19) / 105) ** 2);
  const color = paint.clone().lerp(new Color(0x243252), shade * shade * 0.32)
    .lerp(new Color(sport === "cryptcheck" ? 0xa7cadd : 0xa49894), light * 0.14);
  if (sport === "cryptkick") {
    const worn = Math.max(0, 1 - ((Math.abs(x) - (L - 10)) / 39) ** 2 - (y / 32) ** 2);
    color.lerp(new Color(0x78674b), worn * 0.28);
  }
  return color;
}

function iceLight(x: number, y: number, paint: Color): Color {
  const color = surfaceLight("cryptcheck", x, y, paint);
  // The five lancet windows catch in the ice below the back boards. Shorten
  // and break the panes toward center ice where the finish is scuffed.
  const depth = (y + W) / (2 * W);
  const pane = Math.abs(Math.cos(Math.PI * (x + depth * 5) / 71));
  const fade = Math.max(0, 1 - depth * 2.6);
  const reflection = Math.max(0, (pane - 0.61) / 0.39) * fade * (0.74 + 0.26 * Math.cos(depth * 60));
  color.lerp(new Color(pane > 0.95 ? 0x99c1cc : 0x9b9bd3), reflection * 0.36);
  return color;
}

export function buildFloor(sport: HallSport, map?: Texture) {
  const floor = new Batch();
  const style = HALL_STYLE[sport];
  const point = (p: Point, lift = 0) => courtPoint(sport, ...p, lift);
  const patch = (points: readonly Point[], paint: number | Color, level = 0) => {
    floor.face(points.map(p => point(p, level)), paint);
  };
  const litTile = (corners: [Point, Point, Point, Point], paint: Color) => {
    const [a, b, c, d] = corners;
    const tint = ([x, y]: Point) => sport === "cryptcheck" ? iceLight(x, y, paint) : surfaceLight(sport, x, y, paint);
    floor.paintedQuad([point(a), point(b), point(c), point(d)], [tint(a), tint(b), tint(c), tint(d)],
      (a[0] + L) / (2 * L), (W - a[1]) / (2 * W), (c[0] + L) / (2 * L), (W - c[1]) / (2 * W));
  };
  const stroke = (projected: readonly { x: number; y: number }[], width: number, color: number, height: number) => {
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
  const line = (points: readonly Point[], width: number, color: number, outline = sport !== "crypt-guardian") => {
    const projected = points.map(([x, y]) => projectCourt(x, y, sport));
    if (outline)
      stroke(projected, width + 0.9, sport === "cryptcheck" ? 0x41627d : style.seam, 0.095);
    stroke(projected, width, color, 0.12);
  };

  floor.prism(rect(-L - 18, -W - 10, 2 * L + 36, 2 * W + 24).map(p => point(p, -6)),
    rect(-L - 16, -W - 9, 2 * L + 32, 2 * W + 22).map(p => point(p, -1.3)), mix(style.stone, 0x172538, 0.34));
  floor.prism(rect(-L - 16, -W - 9, 2 * L + 32, 2 * W + 22).map(p => point(p, -1.3)),
    rect(-L - 14, -W - 7, 2 * L + 28, 2 * W + 18).map(p => point(p, -0.95)), mix(style.stone, 0x8d9db2, 0.13));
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
          const color = mix(style.floor, style.seam, variant(seed) * 0.38);
          const material = sport === "crypt-dodge" ? 0x916351 : sport === "crypt-guardian" ? 0x406773 : 0x78758d;
          color.lerp(new Color(material), variant(seed + 13) * 0.13);
          litTile(rect(left + 0.26, y + 0.35, edge - left - 0.52, depth - 0.7), color);
          const lip = surfaceLight(sport, left, y, color).lerp(new Color(material), 0.22);
          patch([[left + 0.26, y + 0.35], [edge - 0.26, y + 0.35], [edge - 0.95, y + 0.96],
            [left + 0.84, y + 0.96]], lip, 0.025);
          if (variant(seed + 29) > 0.68) {
            const x = left + 2 + variant(seed + 47) * (edge - left - 11);
            patch([[x, y + 3], [x + 7, y + 4.2], [x + 10, y + 7.5], [x + 6, y + 5]],
              surfaceLight(sport, x, y, color).lerp(new Color(style.seam), 0.49), 0.035);
          }
        }
      }
      break;
    }
    case "cryptkick":
      for (let col = 0; col < 12; col++) {
        const color = mix(style.floor, col % 2 ? 0x6e8a66 : style.seam, 0.23);
        for (let row = 0; row < 8; row++)
          litTile(rect(-L + col * L / 6, -W + row * W / 4, L / 6, W / 4), color);
      }
      for (let i = 0; i < 104; i++) {
        const x = 4 - L + variant(i + 10) * (2 * L - 11);
        const y = 4 - W + variant(i + 201) * (2 * W - 9);
        const pale = i % 3 === 0;
        patch([[x, y], [x + (pale ? 4.5 : 2.6), y - 0.5], [x + 1.1, y + 0.7]],
          surfaceLight(sport, x, y, new Color(style.floor)).lerp(new Color(pale ? 0x79936e : 0x233e3a), 0.24), 0.045);
      }
      break;
    case "cryptcheck": {
      const base = new Color(style.floor);
      const columns = 48;
      const rows = 16;
      const width = 2 * L / columns, depth = 2 * W / rows;
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col++)
          litTile(rect(-L + col * width, -W + row * depth, width, depth), base);
      }
      for (let i = 0; i < 42; i++) {
        const x = -L + 16 + variant(i + 91) * (2 * L - 51);
        const y = -W + 9 + variant(i + 123) * (2 * W - 22);
        const length = 6 + variant(i + 137) * 21;
        const bend = 1 + variant(i + 4) * 3;
        const at = (u: number, v: number) => point([x + u, y + v], 0.04 + 0.00015 * i);
        const color = iceLight(x, y, base);
        const nick = color.clone().lerp(new Color(i % 2 ? 0xd4e7ee : 0x395f83), i % 2 ? 0.24 : 0.32);
        floor.gradient(at(0, 0), at(length * 0.41, bend), at(length * 0.4, bend + 0.57), color, nick, nick);
        floor.gradient(at(length * 0.41, bend), at(length, bend + 0.8), at(length * 0.4, bend + 0.57), nick, color, nick);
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
          litTile(rect(left, y, joint - left - 0.34, depth - 0.38), color);
          litTile(rect(joint, y, left + L - joint, depth - 0.38), color.clone().multiplyScalar(0.92));
          const x = left + 9 + 18 * variant(row + side * 19);
          const grain = surfaceLight(sport, x, y, color).lerp(new Color(0xa49baa), 0.14);
          patch([[x, y + 2], [x + 45, y + 2.7], [x + 33, y + 3], [x + 6, y + 2.55]], grain, 0.034);
        }
      }
      break;
  }

  line([[-L, -W], [L, -W], [L, W], [-L, W], [-L, -W]], 1.25, sport === "cryptcheck" ? 0xc9e1e5 : style.mark, true);
  if (sport !== "crypt-guardian") line([[0, -W], [0, W]], sport === "crypt-dodge" ? 2.25 : 1.3, style.mark);

  switch (sport) {
    case "cryptball":
      line(ellipse(0, 0, 23, 23), 1.15, 0xb5a689);
      patch([[0, -7], [6, 0], [0, 7], [-6, 0]], 0x8c806a, 0.18);
      for (const side of [-1, 1]) {
        const inner = side * (L - COURT.creaseDepth);
        const halfWidth = COURT.creaseHalfWidth;
        line([[side * L, -halfWidth], [inner + side * 9, -halfWidth],
          [inner, -halfWidth + 9], [inner, halfWidth - 9],
          [inner + side * 9, halfWidth], [side * L, halfWidth]], 1.05, 0xb6a385);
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
        line([[55 * side, -W], [55 * side, W]], 2, 0x4f76a4);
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
  const material = new MeshBasicMaterial({ map: map ?? null, vertexColors: true, side: DoubleSide });
  if (map) {
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
        vec3 surface = texture2D(map, vMapUv).rgb;
        diffuseColor.rgb *= mix(vec3(1.), .74 + 1.75 * surface, step(-.5, vMapUv.x));
      `);
    };
  }
  return floor.mesh("registered-floor", material);
}
