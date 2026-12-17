import { axisDot, STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import type { Matrix4, Vector3 } from "three";

// Project each submitted part's unit box without a vertex walk or readback.
export class PoseBounds {
  left = Infinity;
  right = -Infinity;
  top = Infinity;
  bottom = -Infinity;
  private basis = STANDARD_CAMERA;

  reset(basis = STANDARD_CAMERA) {
    this.basis = basis;
    this.left = this.top = Infinity;
    this.right = this.bottom = -Infinity;
    return this;
  }

  part(matrix: Matrix4) {
    const m = matrix.elements;
    this.projectBox(m[12], m[13], m[14], extent(this.basis.right, m), extent(this.basis.up, m));
  }

  held(center: Vector3, radius: number) {
    this.projectBox(center.x, center.y, center.z, radius, radius);
  }

  private projectBox(wx: number, wy: number, wz: number, rx: number, ry: number) {
    const { right, up, offsetX, offsetY } = this.basis;
    const x = offsetX + axisDot(right, wx, wy, wz);
    const y = offsetY - axisDot(up, wx, wy, wz);
    this.left = Math.min(this.left, x - rx);
    this.right = Math.max(this.right, x + rx);
    this.top = Math.min(this.top, y - ry);
    this.bottom = Math.max(this.bottom, y + ry);
  }
}

function extent(axis: CameraBasis["right"], m: Matrix4["elements"]) {
  return (Math.abs(axisDot(axis, m[0], m[1], m[2])) +
    Math.abs(axisDot(axis, m[4], m[5], m[6])) +
    Math.abs(axisDot(axis, m[8], m[9], m[10]))) * .5;
}
