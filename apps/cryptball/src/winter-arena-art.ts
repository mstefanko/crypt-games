import type { Graphics } from "@onepage/game-runtime/pixi";
import { projectCourt } from "./projection";
import { clearingBanks, TRAIL_LAMPS, trailBulb } from "./winter-clearing";
import type { SNOW_COVER } from "../sim/modes/snowball/spec";

type Crossing = Extract<(typeof SNOW_COVER)[number], { kind: "yard-mound" | "yard-crib" | "yard-shed" }>;
type Point = readonly [x: number, y: number, height: number];
type Area = readonly [x: number, y: number, width: number, height: number];

export function paintClassicBanks(g: Graphics) {
  const banks = clearingBanks();
  const shades = [
    [0x8788ba, 0], [0x7776a7, .28], [0x989ec9, .18], [0xefebf8, .52], [0xd4d1ed, .32], [0xb4b8d8, 0],
  ] as const;
  const projected = banks.map(section => section.map(p => {
    const foot = projectCourt(p.x, p.y, "snowball");
    return { x: foot.x, y: foot.y - p.lift, lee: p.lee };
  }));
  for (let i = 0; i < projected.length; i++) {
    const a = projected[i]!, b = projected[(i + 1) % projected.length]!;
    const lee = .13 + (a[0]!.lee + b[0]!.lee) * .55;
    for (let j = 1; j < shades.length; j++) {
      const [before, nearAlpha] = shades[j - 1]!, [after, farAlpha] = shades[j]!;
      const between = (strip: typeof a, t: number) => {
        const near = strip[j - 1]!, far = strip[j]!;
        return [near.x + (far.x - near.x) * t, near.y + (far.y - near.y) * t];
      };
      for (let k = 0; k < 3; k++) {
        const start = k / 3, end = (k + 1) / 3, blend = (start + end) * .5;
        let color = 0;
        for (const shift of [16, 8, 0]) {
          const channel = (before >> shift) & 255, next = (after >> shift) & 255;
          color |= Math.round(channel + (next - channel) * blend) << shift;
        }
        const alpha = (nearAlpha + (farAlpha - nearAlpha) * blend) * lee;
        g.poly([...between(a, start), ...between(b, start), ...between(b, end), ...between(a, end)])
          .fill({ color, alpha });
      }
    }
  }
}

export function paintClassicLamps(ground: Graphics, hardware: Graphics) {
  for (const lamp of TRAIL_LAMPS) {
    const foot = projectCourt(lamp.x, lamp.y, "snowball");
    const bulb = trailBulb(lamp);
    const hanging = projectCourt(bulb.x, bulb.y, "snowball");
    const { x, y } = foot;
    const top = y - lamp.height;
    ground.poly([x - 1.6, y, x + 1.3, y, x + 6.5, y + 3.3, x + 4.7, y + 3.7])
      .fill({ color: 0x525284, alpha: .38 });
    for (const [width, depth, alpha] of [[19, 10, .12], [13, 6.5, .16], [7, 3.8, .22]]) {
      ground.ellipse(hanging.x, hanging.y + 1.9, width, depth).fill({ color: 0xffbd7e, alpha });
    }
    hardware.poly([x - 1.55, y, x + 1.55, y, x + 1.02, top, x - 1.14, top]).fill(0x77505c);
    hardware.moveTo(x - .55, y - 1).lineTo(x - .55, top + 1).stroke({ color: 0x9d6e65, width: .95 });
    hardware.moveTo(x, top + 1).lineTo(hanging.x, top + 1.3).lineTo(hanging.x, top + 3)
      .stroke({ color: 0x805463, width: 1.85 });
    hardware.moveTo(x, top + 6).lineTo(x * .48 + hanging.x * .52, top + 1.3)
      .stroke({ color: 0x8c625f, width: 1.25 });
    hardware.ellipse(x - .44, top - .52, 2.1, .94).fill(0xe4dfef);
    const bx = hanging.x, by = hanging.y - bulb.lift;
    hardware.ellipse(bx, by, 6.25, 5.3).fill({ color: 0xff9b51, alpha: .19 });
    hardware.poly([bx - 2.35, by - 1.9, bx + 2.35, by - 1.9, bx + 1.65, by + 2.15, bx - 1.65, by + 2.15])
      .fill(0xffc276).stroke({ color: 0x82606b, width: .65 });
    hardware.ellipse(bx, by, 1.17, 1.52).fill(0xffedb2);
    hardware.poly([bx - 2.8, by - 1.68, bx - .75, by - 3.2, bx + .72, by - 3.2, bx + 2.8, by - 1.68])
      .fill(0x805766);
  }
}

export function paintClassicCrossing(g: Graphics, prop: Crossing, project = projectCourt): Area[] {
  const { x, y, width, depth, height } = prop;
  const w = width / 2, d = depth / 2;
  const origin = project(x, y + d, "snowball");
  const drawPoint = ([dx, dy, h]: Point) => {
    const foot = project(x + dx, y + dy, "snowball");
    return { x: foot.x - origin.x, y: foot.y - origin.y - h };
  };
  const face = (color: number, ...vertices: Point[]) => {
    const points = vertices.map(drawPoint);
    g.poly(points.flatMap(point => [point.x, point.y])).fill(color);
  };
  const bounds = (a: Point, b: Point, c: Point, e: Point): Area => {
    const points = [a, b, c, e].map(drawPoint);
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const left = Math.min(...xs), top = Math.min(...ys);
    return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
  };
  const timber = (left: number, right: number, back: number, front: number, low: number, high: number,
    colors: readonly [side: number, face: number, top: number]) => {
    face(colors[0], [left, back, low], [left, front, low], [left, front, high], [left, back, high]);
    face(colors[0], [right, back, low], [right, front, low], [right, front, high], [right, back, high]);
    face(colors[1], [left, front, low], [right, front, low], [right, front, high], [left, front, high]);
    face(colors[2], [left, back, high], [right, back, high], [right, front, high], [left, front, high]);
  };
  const ochre = [0x9f592f, 0xd99a40, 0xf5ca68] as const;
  const teal = [0x234952, 0x306870, 0x578d8c] as const;
  const russet = [0x603948, 0x914d43, 0xc88465] as const;
  const snow = [0xa3afd7, 0xcbcce6, 0xe7e8f6] as const;
  if (prop.kind === "yard-crib") {
    timber(-w + 4, w - 4, -4.1, 4.1, 1.8, 5.2, russet);
    timber(-w + 4, w - 4, -2.75, 2.75, 9.1, 14.1, russet);
    for (const side of [-1, 1]) {
      const end = side * (w - 3.1);
      timber(end - 2.7, end + 2.7, -5, 5, .7, 13.8, russet);
      timber(end - 3.02, end + 3.02, -5.15, 5.15, 11.7, 13.93, ochre);
      timber(end - 2.65, end + 2.65, -4.55, 4.55, 13.93, height, snow);
      face(0xf5ca68, [end, 5.12, 10.5], [end + 1.25, 5.12, 8.6], [end, 5.12, 6.5], [end - 1.25, 5.12, 8.6]);
      const center = side * 12.2;
      timber(center - 4.5, center + 4.5, -1.94, 1.94, 13.96, 15.05, snow);
    }
    timber(-7.8, 7.8, -3.8, 3.8, 8.9, height, ochre);
    for (const side of [-1, 1]) {
      const edge = side * 6.65;
      const binding = [0xa96c38, 0xebae4d, 0xffd77d] as const;
      timber(edge - .42, edge + .42, -3.86, 3.86, 8.9, height, binding);
      face(0xf2bb59, [edge - .38, 3.92, 11.5], [0, 3.92, 13.5], [edge - .38, 3.92, 12.2]);
    }
  } else if (prop.kind === "yard-shed") {
    for (const edge of [-1, 1]) {
      for (const side of [-1, 1]) {
        const base = side * (w - 1.9), cap = side * (w - 3.75), row = edge * (d - 2.8);
        face(teal[1], [base - 1.6, row, 0], [base + 1.6, row, 0], [cap + 1.6, row, 13.7], [cap - 1.6, row, 13.7]);
        face(teal[0], [base + 1.6, row, 0], [base + 1.6, row - 1.6, 0], [cap + 1.6, row - 1.6, 13.7], [cap + 1.6, row, 13.7]);
      }
      for (const rail of [-7.7, 7.7]) {
        face(teal[2], [rail - 1, edge * (d - .3), 0], [rail + 1, edge * (d - .3), 0],
          [rail + 1, edge * (d - 6.5), height - 1.1], [rail - 1, edge * (d - 6.5), height - 1.1]);
      }
      for (const rung of [1, 2, 3]) {
        const rise = rung * 4;
        const row = edge * (d + .3 - rung * 1.68);
        timber(-7.4, 7.4, row - 1.35, row + 1.35, rise - 1.6, rise, ochre);
      }
      if (edge < 0) {
        timber(-w, w, -d + 3.4, d - 3.4, 12.8, height, teal);
        for (const board of [-2, -1, 0, 1, 2]) {
          const center = board * 2.9;
          face(board % 2 ? 0x669b96 : 0x79aba3,
            [center - 1.35, -3.5, height], [center + 1.35, -3.5, height],
            [center + 1.35, 3.5, height], [center - 1.35, 3.5, height]);
        }
        for (const side of [-1, 1]) {
          const a = side < 0 ? -w : 8, b = side < 0 ? -8 : w;
          timber(a, b, -d + 2.65, d - 2.3, 15, height, snow);
        }
        timber(-7.6, 7.6, -4.8, -2.8, 15.0, height, ochre);
        timber(-7.6, 7.6, 2.8, 4.8, 15.0, height, ochre);
      }
    }
  } else {
    const stations = [
      [-w, 0, 0], [-w * .84, 6.7, .72], [-w * .63, 14.1, .95], [-w * .38, 15.6, .88],
      [0, height - .2, .85], [w * .36, 15.8, .9], [w * .68, 12.2, .99], [w * .87, 4.9, .91], [w, 0, 0],
    ] as const;
    for (const [i, [a, peak, spread]] of stations.slice(0, -1).entries()) {
      const [b, next, other] = stations[i + 1]!;
      const chute = Math.abs((a + b) / 2) < w * .47;
      const ramp = [[-1, 0], [-.56, .48], [-.26, .84], [0, 1], [.28, .87], [.63, .42], [1, 0]] as const;
      const packed = [0xc1c9e5, 0xb5c0e2, 0xd9def1, 0xe3e5f4, 0xabb8dd, 0x9aa8d2];
      const powder = [0xd9ddef, 0xe7e6f5, 0xf1edf8, 0xe9e6f5, 0xc7cce8, 0xb7c1e0];
      for (const [j, [u, h]] of ramp.slice(0, -1).entries()) {
        const [v, n] = ramp[j + 1]!;
        const at = (across: number, along: number, extent: number, lift: number): Point =>
          [across * (1 - .085 * Math.abs(along)), d * along * extent, lift + .2];
        const color = chute ? packed[j]! : powder[j]!;
        face(color, at(a, u, spread, h * peak), at(b, u, other, h * next),
          at(b, v, other, n * next), at(a, v, spread, n * peak));
      }
    }
    for (const side of [-1, 1]) {
      const end = side * (w - 4.1), row = 4.6 + side * 1.07;
      timber(end - .6, end + .6, row - .53, row + .53, 7.8, height, ochre);
      face(0xe7a743, [end, row, height - .35], [end - side * 6.8, row + .36, height - 3.25],
        [end, row, height - 5.5]);
      face(0xffda82, [end, row, height - .35], [end - side * 6.8, row + .36, height - 3.25],
        [end - side * 1.3, row, height - 1.65]);
    }
  }

  if (prop.kind === "yard-shed") {
    return [
      bounds([-w, -d, height], [w, -d, height], [w, d, 12], [-w, d, 12]),
      bounds([-w, -d, 13], [-w + 5, -d, 13], [-w + 5, d, 0], [-w, d, 0]),
      bounds([w - 5, -d, 13], [w, -d, 13], [w, d, 0], [w - 5, d, 0]),
      bounds([-8, -d, 13], [8, -d, 13], [8, d, 0], [-8, d, 0]),
    ];
  }
  if (prop.kind === "yard-mound") {
    return [
      bounds([-w * .72, -d * .33, height], [w * .72, -d * .33, height], [w * .85, d, 0], [-w * .85, d, 0]),
      bounds([-w, -d * .4, 9], [w, -d * .4, 9], [w, d, 0], [-w, d, 0]),
    ];
  }
  return [bounds([-w, -d, height], [w, -d, height], [w, d, 0], [-w, d, 0])];
}
