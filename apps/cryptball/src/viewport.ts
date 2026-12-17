import { STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { snowballFrame } from "./snowball-camera";
import { boundedBackingScale, followCameraAxis } from "@onepage/game-runtime/presentation/camera-math";
import { VIEW } from "./projection";
import type { PixiStage } from "@onepage/game-runtime/pixi";
import type { SportId } from "./session";

const SNOWBALL_FOREGROUND = 20;

/** The near court is y=305; extra clearance preserves actors and effects.
 * Aerial modes retain y=0 so existing lob/set headroom is unchanged. */
export const SPORT_FRAME_HEIGHT: Record<SportId, number> = {
  cryptball: 348,
  cryptkick: 348,
  "rift-volley": 368,
  cryptcheck: 348,
  "crypt-dodge": 360,
  snowball: 348 + SNOWBALL_FOREGROUND,
  "snowball-teams": 348 + SNOWBALL_FOREGROUND,
  "crypt-guardian": 368,
};
export const SPORT_FRAME_TOP: Record<SportId, number> = {
  cryptball: 32, cryptkick: 32, cryptcheck: 32, "rift-volley": 0, "crypt-dodge": 0, "crypt-guardian": 0, snowball: 25, "snowball-teams": 25,
};
/** Prefer an integer step only when it uses at least 90% of the available fit.
 * Otherwise nearest-neighbor CSS scaling fills the useful viewport. */
export function fitCryptballScale(width: number, height: number) {
  const fit = Math.max(0.1, Math.min(width / VIEW.width, height / VIEW.height));
  const integer = Math.floor(fit);
  return integer >= 1 && integer / fit >= 0.9 ? integer : fit;
}
export type ViewportPoint = { x: number; y: number };
export type ViewportRect = ViewportPoint & { width: number; height: number };
export type ViewportInsets = { top: number; right: number; bottom: number; left: number };
export const SNOWBALL_READABLE_SCALE = 1.16;
const MIN_CROP_FOR_FOLLOW = 10;
const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function cryptballViewport(
  width: number, height: number, sport: SportId,
  follow: boolean, insets: ViewportInsets = ZERO_INSETS, basis: CameraBasis = STANDARD_CAMERA,
) {
  width = Number.isFinite(width) ? Math.max(1, width) : 1;
  height = Number.isFinite(height) ? Math.max(1, height) : 1;
  const safeLeft = Math.min(insets.left, width - 1);
  const safeTop = Math.min(insets.top, height - 1);
  const safeWidth = Math.max(1, width - safeLeft - insets.right);
  const safeHeight = Math.max(1, height - safeTop - insets.bottom);
  const winter = sport === "snowball" || sport === "snowball-teams";
  const top = SPORT_FRAME_TOP[sport];
  const arena = winter && !basis.standard ? snowballFrame(basis) :
    { x: 0, y: top, width: VIEW.width, height: SPORT_FRAME_HEIGHT[sport] - top };
  const fit = Math.min(safeWidth / arena.width, safeHeight / arena.height);
  // Reserve foreground below the clearing for touch controls in overview.
  // A crop of that extra snow alone does not require camera follow.
  const followHeight = arena.height - (winter ? SNOWBALL_FOREGROUND : 0);
  const croppedAtReadableScale = arena.width - safeWidth / SNOWBALL_READABLE_SCALE > MIN_CROP_FOR_FOLLOW ||
    followHeight - safeHeight / SNOWBALL_READABLE_SCALE > MIN_CROP_FOR_FOLLOW;
  const canFollow = sport === "snowball" || (sport === "snowball-teams" && safeHeight > safeWidth);
  const mode = follow && canFollow && croppedAtReadableScale ? "follow" : "overview";
  const scale = mode === "follow" ? SNOWBALL_READABLE_SCALE : fit;
  const size = { width: width / scale, height: height / scale };
  const backingScale = boundedBackingScale(size.width, size.height, 1, 1280, 960);
  // Center the tactical band slightly above the middle of a tall view to leave
  // room below for the floating controls. Keep the full sport frame visible.
  const spareHeight = safeHeight - arena.height * scale;
  const lift = Math.max(0, Math.min(54, spareHeight / 4));
  const focus = {
    x: safeLeft / scale,
    y: safeTop / scale,
    width: safeWidth / scale,
    height: (safeHeight - 2 * lift) / scale,
  };
  const snap = (value: number) => Math.round(value * backingScale) / backingScale;
  const overview = {
    x: snap(arena.x + (arena.width - focus.width) / 2 - focus.x),
    y: snap(arena.y + (arena.height - focus.height) / 2 - focus.y),
  };
  function limits(start: number, extent: number, safeStart: number, safeSize: number, center: number) {
    return extent - safeSize > MIN_CROP_FOR_FOLLOW
      ? { min: snap(start - safeStart), max: snap(start + extent - safeStart - safeSize) }
      : { min: center, max: center };
  }
  return {
    css: { width, height }, sport, basis, size, scale, backingScale, arena, focus, overview,
    mode,
    limits: {
      x: limits(arena.x, arena.width, focus.x, focus.width, overview.x),
      y: limits(arena.y, arena.height, focus.y, focus.height, overview.y),
    },
  };
}

export type CryptballViewport = ReturnType<typeof cryptballViewport>;
export function followCryptballOrigin(
  layout: CryptballViewport, foot: ViewportPoint,
  previous?: ViewportPoint, unobstructed = layout.focus,
): ViewportPoint {
  const { x, y, width, height } = unobstructed;
  const { limits, backingScale } = layout;
  return {
    x: followCameraAxis(foot.x - (x + width / 2), previous?.x, width / 6,
      limits.x.min, limits.x.max, backingScale),
    y: followCameraAxis(foot.y - (y + height / 2), previous?.y, height / 6,
      limits.y.min, limits.y.max, backingScale),
  };
}

/** Backing pixels are independent of device DPR. Round the allocation up
 * and clip its subpixel overhang so the CSS scale stays uniform on both axes. */
export function resizeMatchViewport(stage: PixiStage, layout: CryptballViewport) {
  const { size, scale, backingScale: ratio } = layout;
  const width = Math.ceil(size.width * ratio), height = Math.ceil(size.height * ratio);
  resizeBacking(stage, width, height);
  stage.width = width / ratio;
  stage.height = height / ratio;
  stage.app.stage.scale.set(ratio);
  Object.assign(stage.canvas.style, {
    width: `${stage.width * scale}px`,
    height: `${stage.height * scale}px`,
    imageRendering: "pixelated",
  });
}

function resizeBacking(stage: PixiStage, width: number, height: number) {
  const renderer = stage.app.renderer;
  if (renderer.resolution !== 1 || stage.canvas.width !== width || stage.canvas.height !== height) {
    renderer.resolution = 1;
    renderer.resize(width, height);
  }
}

/** Standalone menu and art fixtures retain the original 640 × 400 plate. */
export function resizeCryptball(stage: PixiStage, container: HTMLElement): void {
  stage.width = VIEW.width;
  stage.height = VIEW.height;
  resizeBacking(stage, VIEW.width, VIEW.height);
  stage.app.stage.scale.set(1);
  const rect = container.getBoundingClientRect();
  const scale = Math.max(0.1, Math.min(rect.width / VIEW.width, rect.height / VIEW.height));
  Object.assign(stage.canvas.style, {
    width: `${VIEW.width * scale}px`,
    height: `${VIEW.height * scale}px`,
    imageRendering: "pixelated",
  });
}
