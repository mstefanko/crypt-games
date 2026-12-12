import { Group, Vector4, type Scene } from "three";
import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { SNOW_TEAM_BALL_LIMIT } from "../../sim/modes/crypt-dodge/spec";
import {
  SNOW_COVER, SNOWBALL_MAX_SHOTS, SNOWBALL_SEATS,
} from "../../sim/modes/snowball/spec";
import { addWeather } from "./winter-weather";
import type { PoseBounds } from "./pose-bounds";
import type { CourtFrame, CourtView } from "./types";
import { buildCover, cabinChimney } from "./winter-cover";
import { WinterMesh } from "./winter-mesh";
import { addWinterRings } from "./winter-rings";
import { addSteam, addTracks } from "./winter-motion";
import { buildWinterYard, winterMaterial } from "./winter-yard";

const maskLimit = SNOWBALL_SEATS + Math.max(SNOWBALL_MAX_SHOTS, SNOW_TEAM_BALL_LIMIT);
const groundDepth = 1 / DEPTH_SCALE;
const lift = 1 / LIFT_SCALE;

function addCover(group: Group, prop: (typeof SNOW_COVER)[number], poses: ReadonlyMap<string, PoseBounds>) {
  const batch = new WinterMesh();
  buildCover(batch, prop);
  const material = winterMaterial();
  const masks = Array.from({ length: maskLimit }, () => new Vector4());
  const depths = new Float32Array(maskLimit);
  const count = { value: 0 };
  material.onBeforeCompile = shader => {
    shader.uniforms.maskCount = count;
    shader.uniforms.masks = { value: masks };
    shader.uniforms.maskDepth = { value: depths };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 yardPixel;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        yardPixel = vec3(position.x, position.z * ${groundDepth} - position.y * ${lift}, position.z);`);
    // A cutout only where cover is physically in front of the entity. A stable
    // art-space pattern has no transparent-sort artifacts behind the windows
    // and keeps the shape of the cover visible around the revealed body.
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 yardPixel;
        uniform int maskCount;
        uniform vec4 masks[${maskLimit}];
        uniform float maskDepth[${maskLimit}];`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        for (int i = 0; i < ${maskLimit}; i++) {
          if (i >= maskCount) break;
          if (yardPixel.z <= maskDepth[i]) continue;
          vec4 area = masks[i];
          vec2 relative = abs(yardPixel.xy - area.xy) / area.zw;
          if (max(relative.x, relative.y) >= 1.0) continue;
          float windowEdge = dot(relative * relative, relative * relative);
          vec2 cell = mod(floor(yardPixel.xy), 4.0);
          vec2 high = floor(cell * 0.5);
          float pattern = 8.0 * mod(cell.x + cell.y, 2.0) + 4.0 * mod(cell.y, 2.0)
            + 2.0 * mod(high.x + high.y, 2.0) + high.y;
          float threshold = 15.6 - 12.4 * smoothstep(0.18, 1.0, windowEdge);
          if (windowEdge < 1.0 && pattern < threshold) discard;
        }`);
  };
  const mesh = batch.mesh(material, prop.id);
  group.add(mesh);

  const positions = mesh.geometry.getAttribute("position");
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, closest = -Infinity;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), z = positions.getZ(i);
    const y = z * groundDepth - positions.getY(i) * lift;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    closest = Math.max(closest, z);
  }

  function mask(x: number, y: number, width: number, height: number, depth: number) {
    if (count.value >= maskLimit || depth >= closest || x + width <= left || x - width >= right ||
        y + height <= top || y - height >= bottom) return;
    masks[count.value]!.set(x, y, width, height);
    depths[count.value++] = depth;
  }

  return (frame: CourtFrame) => {
    count.value = 0;
    for (const actor of frame.actors) {
      if (actor.alpha <= .08) continue;
      const bounds = poses.get(actor.id);
      if (!bounds || !(bounds.left < bounds.right && bounds.top < bounds.bottom)) continue;
      const { left, right, top, bottom } = bounds;
      mask((left + right) / 2, (top + bottom) / 2, (right - left) / 2 + 3, (bottom - top) / 2 + 3,
        (actor.y + .35) * DEPTH_SCALE);
    }
    for (const ball of frame.balls) {
      if (ball.holderId !== null || ball.alpha <= .08) continue;
      const radius = ball.radius + 2.1;
      mask(ball.x, ball.y - ball.lift, radius, radius, (ball.y + .45) * DEPTH_SCALE);
    }
  };
}

/** Both Snowball modes share the same yard and projected collision rectangles. */
export function createWinter(scene: Scene, poses: ReadonlyMap<string, PoseBounds>): (frame: CourtFrame, view?: CourtView) => void {
  const yard = new Group();
  yard.name = "alpine snowball yard";
  scene.add(yard);
  buildWinterYard(yard);
  const reveals = SNOW_COVER.map(prop => addCover(yard, prop, poses));
  const rings = addWinterRings(yard);
  const tracks = addTracks(yard);
  const steam = addSteam(yard, cabinChimney(SNOW_COVER.find(prop => prop.kind === "yard-cabin")!));
  const weather = addWeather(yard);
  return (frame, view) => {
    weather(frame, view);
    for (const reveal of reveals) reveal(frame);
    rings(frame);
    tracks(frame);
    steam(frame);
  };
}
