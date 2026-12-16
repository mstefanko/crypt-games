import { celebration, chestHit, knockback } from "./snowball-reactions.generated";

type Limb = readonly [number, number, number];
type ReactionPose = {
  hip: number; pitch: number; twist: number; roll?: number;
  left: Limb; right: Limb; leftElbow?: Limb; rightElbow?: Limb;
};

const mix = (from: number, to: number, weight: number) => weight === 1 ? to : from + (to - from) * weight;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};
const blend = (from: Limb, to: Limb, weight: number): Limb =>
  [mix(from[0], to[0], weight), mix(from[1], to[1], weight), mix(from[2], to[2], weight)];
const delta = (base: Limb, from: Limb, to: Limb, weight: number): Limb =>
  [base[0] + (to[0] - from[0]) * weight, base[1] + (to[1] - from[1]) * weight, base[2] + (to[2] - from[2]) * weight];

function between(rows: readonly (readonly number[])[], lower: number, weight: number) {
  const a = rows[lower], b = rows[Math.min(lower + 1, rows.length - 1)];
  const n = (column: number) => mix(a[column], b[column], weight);
  const limb = (column: number): Limb => [n(column), n(column + 1), n(column + 2)];
  return {
    hip: n(1), pitch: n(2), twist: n(3), roll: n(4),
    left: limb(5), leftElbow: limb(8), right: limb(11), rightElbow: limb(14),
  };
}

function atFrame(rows: readonly (readonly number[])[], frame: number) {
  const next = rows.findIndex(row => row[0] > frame);
  if (next === -1) return between(rows, rows.length - 1, 0);
  const start = rows[next - 1][0];
  return between(rows, next - 1, (frame - start) / (rows[next][0] - start));
}

const leftElbow: Limb = [-2.15, -1.8, -3.6];
const rightElbow: Limb = [2.15, -1.8, -3.6];
const recovered = atFrame(chestHit, 10);
export function snowballRecoil(base: ReactionPose, progress: number, held: boolean, reduced: boolean): ReactionPose {
  const sampled = atFrame(chestHit, 10 * clamp(progress));
  const weight = (reduced ? .45 : 1) * (1 - smooth((progress - .8) / .2));
  return {
    hip: base.hip + (sampled.hip - recovered.hip) * weight,
    pitch: base.pitch + (sampled.pitch - recovered.pitch) * weight,
    twist: base.twist + (sampled.twist - recovered.twist) * weight,
    roll: (sampled.roll - recovered.roll) * weight,
    left: held ? base.left : delta(base.left, recovered.left, sampled.left, weight * 1.5),
    right: held ? base.right : delta(base.right, recovered.right, sampled.right, weight * 1.5),
    leftElbow: delta(leftElbow, recovered.leftElbow, sampled.leftElbow, weight),
    rightElbow: delta(rightElbow, recovered.rightElbow, sampled.rightElbow, weight),
  };
}

export function snowballFall(base: ReactionPose, progress: number, reduced: boolean) {
  // Give impact and the floor contact their own frames within the six-tick fall.
  const index = reduced ? knockback.length - 1 : clamp(progress) * (knockback.length - 1);
  const lower = Math.floor(index), weight = index - lower;
  const source = between(knockback, lower, weight);
  const a = knockback[lower], b = knockback[Math.min(lower + 1, knockback.length - 1)];
  const foot = (column: 17 | 20, side: number): Limb => {
    const x = mix(a[column], b[column], weight);
    const y = mix(a[column + 1], b[column + 1], weight);
    const z = mix(a[column + 2], b[column + 2], weight);
    return [
      mix(side * 7.3, x, Math.min(1, index)), 2.3 + Math.max(0, y) * .36 * Math.min(1, index),
      mix(-side * 3.8, z * .88, Math.min(1, index)),
    ];
  };
  const engage = Math.min(1, index);
  const pose: ReactionPose = {
    hip: mix(base.hip, 6.3 + Math.max(0, source.hip - 1.56) * .76, engage),
    pitch: mix(base.pitch, Math.max(-1.52, source.pitch), engage),
    twist: mix(base.twist, source.twist, engage),
    roll: mix(base.roll ?? 0, source.roll * .65, engage),
    left: blend(base.left, source.left, engage), right: blend(base.right, source.right, engage),
    leftElbow: blend(base.leftElbow ?? leftElbow, source.leftElbow, engage),
    rightElbow: blend(base.rightElbow ?? rightElbow, source.rightElbow, engage),
  };
  return { pose, leftFoot: foot(17, -1), rightFoot: foot(20, 1) };
}

export const SNOWBALL_VICTORY_RAISE_FRAME = 16;
export const SNOWBALL_VICTORY_LAST_FRAME = 40;
const ready = atFrame(celebration, 0);
export function snowballVictory(base: ReactionPose, progress: number, held: boolean, reduced: boolean): ReactionPose {
  const frame = reduced ? SNOWBALL_VICTORY_RAISE_FRAME : clamp(progress) * SNOWBALL_VICTORY_LAST_FRAME;
  const source = atFrame(celebration, frame);
  return {
    hip: base.hip + (held ? 0 : (source.hip - ready.hip) * .8),
    pitch: base.pitch + (held ? 0 : (source.pitch - ready.pitch) * .65),
    twist: base.twist + (held ? 0 : (source.twist - ready.twist) * .65),
    roll: held ? base.roll : source.roll - ready.roll,
    left: delta(base.left, ready.left, source.left, reduced ? .76 : 1.18),
    right: held ? base.right : delta(base.right, ready.right, source.right, reduced ? .76 : 1.18),
    leftElbow: delta(leftElbow, ready.leftElbow, source.leftElbow, 1),
    rightElbow: held ? rightElbow : delta(rightElbow, ready.rightElbow, source.rightElbow, 1),
  };
}
