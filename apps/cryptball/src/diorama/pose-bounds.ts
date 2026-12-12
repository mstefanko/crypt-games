import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import type { Matrix4, Vector3 } from "three";

// Project each submitted part's unit box to art space. This includes the
// actual lean and reach of a dive without a vertex walk or GPU readback.
export class PoseBounds {
  left = Infinity;
  right = -Infinity;
  top = Infinity;
  bottom = -Infinity;

  reset() {
    this.left = this.top = Infinity;
    this.right = this.bottom = -Infinity;
    return this;
  }

  part(matrix: Matrix4) {
    const m = matrix.elements;
    const rx = (Math.abs(m[0]) + Math.abs(m[4]) + Math.abs(m[8])) * .5;
    const ry = (Math.abs(m[2] / DEPTH_SCALE - m[1] / LIFT_SCALE) +
      Math.abs(m[6] / DEPTH_SCALE - m[5] / LIFT_SCALE) +
      Math.abs(m[10] / DEPTH_SCALE - m[9] / LIFT_SCALE)) * .5;
    this.expand(m[12], m[14] / DEPTH_SCALE - m[13] / LIFT_SCALE, rx, ry);
  }

  held(center: Vector3, radius: number) {
    this.expand(center.x, center.z / DEPTH_SCALE - center.y / LIFT_SCALE, radius, radius);
  }

  private expand(x: number, y: number, rx: number, ry: number) {
    this.left = Math.min(this.left, x - rx);
    this.right = Math.max(this.right, x + rx);
    this.top = Math.min(this.top, y - ry);
    this.bottom = Math.max(this.bottom, y + ry);
  }
}
