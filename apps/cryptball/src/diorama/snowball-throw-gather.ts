import { SNOWBALL_GATHER_TICKS } from "../../sim/modes/snowball/spec";
import { kneelingGather, overhandThrow } from "./snowball-throw-gather.generated";

type Row = (typeof kneelingGather | typeof overhandThrow)[number];
type Curve = readonly Row[];
export type MotionPoint = readonly [number, number, number];

const sample = (curve: Curve, frame: number) => {
  const next = curve.findIndex(row => row[0] >= frame);
  if (next < 0) return curve[curve.length - 1];
  if (next === 0) return curve[0];
  const a = curve[next - 1], b = curve[next];
  const t = (frame - a[0]) / (b[0] - a[0]);
  return a.map((value, i) => value + (b[i] - value) * t);
};

function poseAt(curve: Curve, frame: number) {
  const [, hip, pitch, twist, roll, lx, ly, lz, lex, ley, lez, rx, ry, rz, rex, rey, rez] = sample(curve, frame);
  return {
    hip, pitch, twist, roll,
    left: [lx, ly, lz] as MotionPoint, right: [rx, ry, rz] as MotionPoint,
    leftElbow: [lex, ley, lez] as MotionPoint, rightElbow: [rex, rey, rez] as MotionPoint,
  };
}

export const sampleOverhand = (frame: number) => poseAt(overhandThrow, frame);

/** At tick 9 the hips are down. Hold the reach through packing at tick 20. */
export function sampleKneelingGather(progress: number) {
  const tick = progress * SNOWBALL_GATHER_TICKS;
  const frame = tick <= 9 ? 20 * tick / 9 : tick <= 20
    ? 20 + 7 * (tick - 9) / 11 : 27 + 31 * (tick - 20) / (SNOWBALL_GATHER_TICKS - 20);
  return poseAt(kneelingGather, frame);
}
