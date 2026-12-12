import { DirectionalLight, HemisphereLight, type Scene } from "three";

// The back-left alpenglow casts short blue shadows toward the near right.
// Static geometry bakes this direction into its vertex colors.
export const ALPINE_LIGHT = {
  key: 0xffd3ac, direction: [-6, 8, -4], fill: 0xc4deff, ground: 0xbacafa,
  shadow: [0.27, 0.18],
} as const;
const HALL_LIGHT = {
  key: 0xffe1ba, direction: [-6, 7, 4], fill: 0xb1afff, ground: 0xa799d6,
} as const;

export const SCULPT_COURT = { snow: 0, hall: 1, ice: 2 } as const;

// Projectile solids still use the scene lights. The sculpted athletes use
// their own view-space grade so the highlight follows the camera.
export function addCourtLights(scene: Scene, winter: boolean) {
  const rig = winter ? ALPINE_LIGHT : HALL_LIGHT;
  const key = new DirectionalLight(rig.key, 2.05);
  key.position.fromArray(rig.direction);
  const fill = new DirectionalLight(rig.fill, 1.65);
  fill.position.set(4, 2, winter ? 5 : -5);
  scene.add(key, fill, new HemisphereLight(0xfffaff, rig.ground, 1.76));
}
