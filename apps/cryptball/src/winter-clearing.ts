import { SNOW_CLEARING, SNOW_CORNER_CUT, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH } from "../sim/modes/snowball/spec";

type Site = Readonly<{ x: number; y: number }>;

const outward = SNOW_CLEARING.map((a, i) => {
  const b = SNOW_CLEARING[(i + 1) % SNOW_CLEARING.length]!;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: (b.y - a.y) / length, y: (a.x - b.x) / length };
});

function join(a: Site, b: Site) {
  const scale = 1 / (1 + a.x * b.x + a.y * b.y);
  return { x: (a.x + b.x) * scale, y: (a.y + b.y) * scale };
}

// The toe follows each physical edge. The lee, shoulder and apron have their
// own contours, so the eye follows the snow's shape across the clipped corners.
export const SNOWBANK_PROFILE = [0, .17, .32, .46, .69, 1] as const;

export function clearingBanks() {
  return SNOW_CLEARING.flatMap((a, edge) => {
    const b = SNOW_CLEARING[(edge + 1) % SNOW_CLEARING.length]!;
    const normal = outward[edge]!;
    const start = join(outward.at(edge - 1)!, normal);
    const end = join(normal, outward[(edge + 1) % outward.length]!);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const count = Math.ceil(length / 6);
    return Array.from({ length: count }, (_, i) => {
      const fraction = i / count;
      const x = a.x + (b.x - a.x) * fraction;
      const y = a.y + (b.y - a.y) * fraction;
      const blend = Math.max(0, 1 - i / 3, 1 - (count - i) / 3);
      const miter = i < count / 2 ? start : end;
      const nx = normal.x + (miter.x - normal.x) * blend;
      const ny = normal.y + (miter.y - normal.y) * blend;
      const broad = .5 + .5 * Math.sin(x * .022 + y * .048 + .8);
      const basin = .5 + .5 * Math.cos(x * .039 - y * .034 + 1.8);
      const scallop = .5 + .5 * Math.cos(x * .117 - y * .158 + 1.1);
      const ripple = .5 + .5 * Math.sin(x * .25 + y * .34);
      const alpine = Math.min(1, Math.max(0, (y + SNOW_HALF_WIDTH) / 48));
      const cut = Math.max(0, 1 - Math.abs(Math.abs(x) + Math.abs(y) - (SNOW_HALF_LENGTH + SNOW_HALF_WIDTH - SNOW_CORNER_CUT)) / 20);
      const drift = broad * broad * (.4 + .6 * basin);
      const width = 7 + alpine * (10 + 30 * drift + 10 * basin) + 5 * cut;
      const height = (.7 + alpine * (1.1 + 9.4 * drift) + 3.25 * cut) * (.57 + .35 * scallop + .08 * ripple);
      const lee = .035 + .78 * drift + .16 * scallop + .44 * cut;
      const toe = .22 + (1.1 * ripple + 5 * basin * basin) * (1 - cut * .9);
      return SNOWBANK_PROFILE.map((offset, row) => {
        const swell = 5.3 * alpine * basin * offset * Math.sin(Math.PI * offset);
        const run = toe + width * offset + swell;
        const lift = height * [0, .15, .76, 1, .51, 0][row]!;
        return { x: x + nx * run, y: y + ny * run, lift, lee };
      });
    });
  });
}

export const TRAIL_LAMPS = [
  { x: -247, y: -87, height: 19, arm: 1 },
  { x: 98, y: -98, height: 13.5, arm: -1 },
  { x: 246, y: -91, height: 18, arm: -1 },
  { x: -273, y: -6, height: 21, arm: 1 },
  { x: 268, y: -26, height: 22, arm: -1 },
  { x: -263, y: 88, height: 16, arm: -1 },
  { x: 257, y: 99, height: 15, arm: 1 },
] as const;

export type TrailLamp = (typeof TRAIL_LAMPS)[number];

export function trailBulb(lamp: TrailLamp) {
  return { x: lamp.x + lamp.arm * 5.6, y: lamp.y + 1.35, lift: lamp.height - 5.8 };
}
