import type { CameraPoint, CameraTransform } from "./camera";
import type { CssBounds } from "./viewport";

export function followCameraAxis(
  target: number,
  previous: number | undefined,
  deadzone: number,
  min: number,
  max: number,
  backingScale?: number,
): number {
  const next = previous === undefined ? target :
    Math.max(target - deadzone, Math.min(target + deadzone, previous));
  const bounded = Math.max(min, Math.min(max, next));
  if (backingScale === undefined || bounded === min || bounded === max) return bounded;
  return Math.max(min, Math.min(max, Math.round(bounded * backingScale) / backingScale));
}

export function boundedBackingScale(
  width: number,
  height: number,
  requested: number,
  maxWidth: number,
  maxHeight: number,
  maxPixels = Infinity,
): number {
  return Math.min(requested, maxWidth / width, maxHeight / height, Math.sqrt(maxPixels / width / height));
}

export interface PresentedCamera extends CameraTransform {
  width: number;
  height: number;
}

/** Map through the camera and logical size used to paint the current bitmap. */
export function clientToPresentedWorld(
  camera: PresentedCamera,
  bounds: CssBounds,
  client: CameraPoint,
): CameraPoint | null {
  if (!(bounds.width > 0 && bounds.height > 0)) return null;
  const x = (client.x - bounds.left) * camera.width / bounds.width;
  const y = (client.y - bounds.top) * camera.height / bounds.height;
  return {
    x: camera.x + (x - camera.offsetX) / camera.zoom,
    y: camera.y + (y - camera.offsetY) / camera.zoom,
  };
}
