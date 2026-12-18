import { isHighlandMap } from "../sim/modes/snowball/maps/types";
import { TIMBER_PEAK, timberGround } from "../sim/modes/snowball/terrain";
import { cameraBasis, STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { YARD_MAP, type CompiledSnowballMap } from "../sim/modes/snowball/maps";
import type { SportId } from "./contract";
import { projectCourt, screenVectorToWorld, snowballGroundLift, unprojectCourt, VIEW } from "./projection";

export const SNOWBALL_CAMERAS = ["Standard", "Tactical", "Cinematic", "Isometric"] as const;
export type SnowballPreset = (typeof SNOWBALL_CAMERAS)[number];
export type SnowballCamera = SnowballPreset | "Custom";

export const snowballCameraControls = {
  tilt: { label: "Tilt", min: 30, max: 70, unit: "°" },
  rotation: { label: "Rotate", min: -45, max: 45, unit: "°" },
  zoom: { label: "Zoom", min: 75, max: 150, unit: "%" },
} as const;
export type SnowballCameraValues = Readonly<Record<keyof typeof snowballCameraControls, number>>;
export type CustomSnowballCamera = SnowballCameraValues & Readonly<{ source: SnowballPreset }>;

function validSetting(value: unknown, { min, max }: { min: number; max: number }): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

export function customSnowballCameraPreference(value: unknown): CustomSnowballCamera | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { tilt, rotation, zoom, source } = value as Partial<Record<keyof CustomSnowballCamera, unknown>>;
  const preset = SNOWBALL_CAMERAS.find(name => name === source);
  if (preset && validSetting(tilt, snowballCameraControls.tilt) &&
      validSetting(rotation, snowballCameraControls.rotation) && validSetting(zoom, snowballCameraControls.zoom))
    return { tilt, rotation, zoom, source: preset };
}

export function snowballCameraPreference(value: unknown, custom?: CustomSnowballCamera): SnowballCamera {
  if (value === "Custom" && custom) return value;
  return SNOWBALL_CAMERAS.find(name => name === value) ?? "Standard";
}

export function nextSnowballCamera(current: SnowballCamera, custom?: CustomSnowballCamera): SnowballCamera {
  if (current === "Isometric" && custom) return "Custom";
  if (current === "Custom") return "Standard";
  return SNOWBALL_CAMERAS[(SNOWBALL_CAMERAS.indexOf(current) + 1) % SNOWBALL_CAMERAS.length]!;
}

export const snowballPresetValues = {
  Standard: { tilt: 52, rotation: 0, zoom: 100 },
  Tactical: { tilt: 68, rotation: 0, zoom: 100 },
  Cinematic: { tilt: 38, rotation: 0, zoom: 100 },
  Isometric: { tilt: 45, rotation: 35, zoom: 100 },
} as const satisfies Record<SnowballPreset, SnowballCameraValues>;

// All compiled maps share the projected world origin. Stock cuts rotate around that point.
const pivot = projectCourt(0, 0, "snowball");
function basisForAngles({ tilt, rotation }: SnowballCameraValues) {
  return cameraBasis(tilt, rotation, pivot.x, pivot.y);
}

export const snowballBases = Object.freeze({
  Standard: STANDARD_CAMERA,
  Tactical: basisForAngles(snowballPresetValues.Tactical),
  Cinematic: basisForAngles(snowballPresetValues.Cinematic),
  Isometric: basisForAngles(snowballPresetValues.Isometric),
});

export function createSnowballCameraResolver() {
  let angles: SnowballCameraValues = snowballPresetValues.Standard;
  let basis = STANDARD_CAMERA;
  return (values: SnowballCameraValues) => {
    if (angles.tilt !== values.tilt || angles.rotation !== values.rotation) {
      const preset = SNOWBALL_CAMERAS.find(name => {
        const p = snowballPresetValues[name];
        return p.tilt === values.tilt && p.rotation === values.rotation;
      });
      basis = preset ? snowballBases[preset] : basisForAngles(values);
      angles = values;
    }
    return { basis, zoom: values.zoom / 100 };
  };
}

export function projectSnowballCourt(basis: CameraBasis, x: number, y: number, sport: SportId, lift = 0, map = YARD_MAP) {
  const art = projectCourt(x, y, sport, map);
  return basis.project(art.x, art.y, lift + snowballGroundLift(x, y, map));
}

/** Intersect a pointer ray with the raised snow before converting court art
 * to world coordinates. The steepest slope stays below the lowest camera tilt. */
export function snowballPointerGround(basis: CameraBasis, x: number, y: number, sport: SportId, map = YARD_MAP) {
  const flat = basis.ground(x, y);
  if (!isHighlandMap(map.identity.id)) return flat;
  const point = unprojectCourt(flat.x, flat.y, sport, map);
  if (!timberGround(point.x, point.y)) return flat;
  let low = 0, high = TIMBER_PEAK;
  for (let i = 0; i < 14; i++) {
    const lift = (low + high) / 2;
    const art = basis.ground(x, y + lift * basis.liftScale);
    const world = unprojectCourt(art.x, art.y, sport, map);
    if (lift < timberGround(world.x, world.y)) low = lift;
    else high = lift;
  }
  return basis.ground(x, y + (low + high) / 2 * basis.liftScale);
}

/** Measure a ground span along the camera's horizontal axis at the map center. */
export function snowballProjectedWidth(basis: CameraBasis, span: number, sport: SportId, map: CompiledSnowballMap) {
  const center = projectSnowballCourt(basis, 0, 0, sport, 0, map);
  const art = basis.ground(center.x + 1, center.y);
  const world = unprojectCourt(art.x, art.y, sport, map);
  return span / Math.hypot(world.x, world.y);
}

export function snowballScreenDirection(basis: CameraBasis, x: number, y: number, sport: SportId,
  player?: Readonly<{ x: number; y: number }>, map = YARD_MAP) {
  if (basis.standard || !player) return screenVectorToWorld(x, y, sport, map);
  // Direction vectors use a plane through the player, independent of elevation.
  const foot = projectCourt(player.x / 256, player.y / 256, sport, map);
  const screen = basis.project(foot.x, foot.y);
  const art = basis.ground(screen.x + x, screen.y + y);
  const world = unprojectCourt(art.x, art.y, sport, map);
  const dx = world.x - player.x / 256, dy = world.y - player.y / 256;
  const length = Math.hypot(dx, dy);
  return length > 1e-9 ? { x: dx / length, y: dy / length } : { x: 0, y: 0 };
}

export function snowballClearingBounds(basis: CameraBasis, map = YARD_MAP) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  function include(x: number, y: number) {
    const p = projectSnowballCourt(basis, x, y, "snowball", 0, map);
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  for (const point of map.boundary) include(point.x / 256, point.y / 256);
  // The shoulders of Spruce Ridge rise higher than the rear corners.
  if (isHighlandMap(map.identity.id)) {
    for (const x of [-310, -220, 220, 310]) include(x, -map.bounds.halfWidth / 256);
  }
  return { left, top, right, bottom };
}

/** Blend the authored Standard framing into the projected clearing near its angles. */
export function snowballStandardBlend(basis: CameraBasis) {
  const distance = Math.min(1, Math.hypot(basis.pitch - STANDARD_CAMERA.pitch, basis.turn) / (12 * Math.PI / 180));
  return 1 - distance * distance * (3 - 2 * distance);
}

function mix(value: number, standard: number, weight: number) {
  return value + (standard - value) * weight;
}

export function snowballVistaRear(basis: CameraBasis, map = YARD_MAP) {
  if (map !== YARD_MAP) return snowballClearingBounds(basis, map).top - 14;
  return basis.standard ? 120 : mix(snowballClearingBounds(basis).top - 14, 120, snowballStandardBlend(basis));
}

export const SNOWBALL_STANDARD_FRAME_TOP = 25;
export const SNOWBALL_STANDARD_FRAME_BOTTOM = 368;

export function snowballFrame(basis: CameraBasis, bounds: ReturnType<typeof snowballClearingBounds> | undefined = undefined, map = YARD_MAP) {
  bounds ??= snowballClearingBounds(basis, map);
  const weight = map === YARD_MAP ? snowballStandardBlend(basis) : 0;
  // Room for labels and jumping athletes at the far edge, plus foreground controls.
  const left = mix(bounds.left - 44, 0, weight);
  const right = mix(bounds.right + 44, VIEW.width, weight);
  const top = mix(bounds.top - Math.max(68, 72 * basis.liftScale), SNOWBALL_STANDARD_FRAME_TOP, weight);
  const bottom = mix(bounds.bottom + 52, SNOWBALL_STANDARD_FRAME_BOTTOM, weight);
  return { x: left, y: top, width: right - left, height: bottom - top };
}
