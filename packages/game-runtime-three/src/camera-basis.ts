const radians = Math.PI / 180;
export const STANDARD_ELEVATION = 52 * radians;
export const DEPTH_SCALE = 1 / Math.sin(STANDARD_ELEVATION);
export const LIFT_SCALE = 1 / Math.cos(STANDARD_ELEVATION);

type Axis = readonly [number, number, number];
export const axisDot = (axis: Axis, x: number, y: number, z: number) =>
  axis[0] * x + axis[1] * y + axis[2] * z;

/** Pure camera math, shared with clients that never load Three. */
export function cameraBasis(elevation: number, yaw: number, pivotX = 0, pivotY = 0) {
  const pitch = elevation * radians, turn = yaw * radians;
  const sin = Math.sin(pitch), cos = Math.cos(pitch);
  const side = Math.sin(turn), front = Math.cos(turn);
  const right: Axis = Object.freeze([front, 0, -side]);
  const up: Axis = Object.freeze([-sin * side, cos, -sin * front]);
  const depth: Axis = Object.freeze([cos * side, sin, cos * front]);
  const standard = pitch === STANDARD_ELEVATION && yaw === 0;
  const liftScale = standard ? 1 : cos * LIFT_SCALE;
  const offsetX = pivotX - axisDot(right, pivotX, 0, pivotY * DEPTH_SCALE);
  const offsetY = pivotY + axisDot(up, pivotX, 0, pivotY * DEPTH_SCALE);

  function projectWorld(x: number, y: number, z: number) {
    return { x: offsetX + axisDot(right, x, y, z), y: offsetY - axisDot(up, x, y, z) };
  }

  return Object.freeze({
    pitch, turn, right, up, depth, standard, liftScale, offsetX, offsetY,
    project(x: number, y: number, lift = 0) {
      return standard ? { x, y: y - lift } : projectWorld(x, lift * LIFT_SCALE, y * DEPTH_SCALE);
    },
    projectWorld,
    ground(x: number, y: number) {
      if (standard) return { x, y };
      const horizontal = x - pivotX, vertical = (y - pivotY) / sin;
      return {
        x: pivotX + front * horizontal + side * vertical,
        y: pivotY + (-side * horizontal + front * vertical) / DEPTH_SCALE,
      };
    },
    viewDepth(x: number, y: number, lift = 0) {
      return axisDot(depth, x, lift * LIFT_SCALE, y * DEPTH_SCALE);
    },
  });
}

export type CameraBasis = ReturnType<typeof cameraBasis>;
export const STANDARD_CAMERA = cameraBasis(52, 0);
