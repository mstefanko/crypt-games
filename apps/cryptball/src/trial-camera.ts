import { aimHeading } from "./rules";

const modes = ["court", "orbit", "chase", "first"] as const;
export type TrialCameraMode = typeof modes[number];

export const trialCameraLabels: Record<TrialCameraMode, string> = {
  court: "Court",
  orbit: "Elevated Orbit",
  chase: "Chase",
  first: "First Person",
};

export class TrialCamera {
  mode: TrialCameraMode = "court";
  yaw = 0;
  private started = false;

  get view() {
    return this.mode === "court" ? undefined : { mode: this.mode, yaw: this.yaw };
  }

  cycle(x: number, y: number) {
    if (!this.started) {
      this.home(x, y);
      this.started = true;
    }
    this.mode = modes[(modes.indexOf(this.mode) + 1) % modes.length]!;
  }

  reset() {
    this.mode = "court";
    this.yaw = 0;
    this.started = false;
  }

  home(x: number, y: number) {
    this.yaw = x || y ? Math.atan2(-x, y) : 0;
  }

  turn(radians: number) {
    const yaw = this.yaw + radians;
    this.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  }

  direction(x: number, y: number) {
    const length = Math.hypot(x, y) || 1;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    return { x: (x * cos - y * sin) / length, y: (x * sin + y * cos) / length };
  }

  heading() {
    return aimHeading(Math.sin(this.yaw), -Math.cos(this.yaw));
  }
}
