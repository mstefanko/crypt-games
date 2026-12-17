import { cameraBasis, STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { SNOW_CLEARING } from "../sim/modes/snowball/spec";
import type { SportId } from "./contract";
import { projectCourt, screenVectorToWorld, unprojectCourt } from "./projection";

export const SNOWBALL_CAMERAS = ["Standard", "Tactical", "Cinematic", "Isometric"] as const;
export type SnowballCamera = (typeof SNOWBALL_CAMERAS)[number];

export function snowballCameraPreference(value: unknown): SnowballCamera {
  return SNOWBALL_CAMERAS.find(name => name === value) ?? "Standard";
}

export function nextSnowballCamera(current: SnowballCamera): SnowballCamera {
  return SNOWBALL_CAMERAS[(SNOWBALL_CAMERAS.indexOf(current) + 1) % SNOWBALL_CAMERAS.length]!;
}

const pivot = projectCourt(0, 0, "snowball");
export const snowballBases = Object.freeze({
  Standard: STANDARD_CAMERA,
  Tactical: cameraBasis(68, 0, pivot.x, pivot.y),
  Cinematic: cameraBasis(38, 0, pivot.x, pivot.y),
  Isometric: cameraBasis(45, 35, pivot.x, pivot.y),
});

export function projectSnowballCourt(basis: CameraBasis, x: number, y: number, sport: SportId, lift = 0) {
  const art = projectCourt(x, y, sport);
  return basis.project(art.x, art.y, lift);
}

export function snowballScreenDirection(basis: CameraBasis, x: number, y: number, sport: SportId,
  player?: Readonly<{ x: number; y: number }>) {
  if (basis.standard || !player) return screenVectorToWorld(x, y, sport);
  const screen = projectSnowballCourt(basis, player.x / 256, player.y / 256, sport);
  const art = basis.ground(screen.x + x, screen.y + y);
  const world = unprojectCourt(art.x, art.y, sport);
  const dx = world.x - player.x / 256, dy = world.y - player.y / 256;
  const length = Math.hypot(dx, dy);
  return length > 1e-9 ? { x: dx / length, y: dy / length } : { x: 0, y: 0 };
}

function clearingInView(basis: CameraBasis) {
  return SNOW_CLEARING.map(p => projectSnowballCourt(basis, p.x, p.y, "snowball"));
}

export function snowballVistaRear(basis: CameraBasis) {
  return basis.standard ? 120 : Math.min(...clearingInView(basis).map(p => p.y)) - 14;
}

export function snowballFrame(basis: CameraBasis) {
  const points = clearingInView(basis);
  // Room for labels and jumping athletes at the far edge, plus foreground controls.
  const left = Math.min(...points.map(p => p.x)) - 44;
  const right = Math.max(...points.map(p => p.x)) + 44;
  const top = Math.min(...points.map(p => p.y)) - Math.max(68, 72 * basis.liftScale);
  const bottom = Math.max(...points.map(p => p.y)) + 52;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
