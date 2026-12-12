import { Group, Vector4, type Scene } from "three";
import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { SNOW_TEAM_BALL_LIMIT } from "../../sim/modes/crypt-dodge/spec";
import {
  SNOW_COVER, SNOWBALL_MAX_SHOTS, SNOWBALL_SEATS,
} from "../../sim/modes/snowball/spec";
import { addWeather } from "./winter-weather";
import type { PoseBounds } from "./pose-bounds";
import type { WinterPaint } from "./court-paint";
import type { CourtFrame, CourtView } from "./types";
import { buildCover } from "./winter-cover";
import { cabinChimney } from "./winter-painting";
import { WinterMesh } from "./winter-mesh";
import { addWinterRings } from "./winter-rings";
import { addSteam, addTracks } from "./winter-motion";
import { buildWinterYard, winterMaterial } from "./winter-yard";

const maskLimit = SNOWBALL_SEATS + Math.max(SNOWBALL_MAX_SHOTS, SNOW_TEAM_BALL_LIMIT);
const groundDepth = 1 / DEPTH_SCALE;
const lift = 1 / LIFT_SCALE;

function addCover(group: Group, prop: (typeof SNOW_COVER)[number], poses: ReadonlyMap<string, PoseBounds>,
  paint?: WinterPaint) {
  const batch = new WinterMesh();
  buildCover(batch, prop);
  const material = winterMaterial();
  const lodge = prop.kind === "yard-cabin";
  const painted = lodge || prop.kind === "yard-spruce";
  material.map = (lodge ? paint?.lodge : painted ? paint?.grove : undefined) ?? null;
  material.alphaToCoverage = true;
  material.customProgramCacheKey = () => `winter-cover-${lodge ? "lodge" : painted ? "spruce" : "solid"}`;
  const masks = Array.from({ length: maskLimit }, () => new Vector4());
  const depths = new Float32Array(maskLimit);
  const count = { value: 0 };
  material.onBeforeCompile = (shader, renderer) => {
    shader.uniforms.maskCount = count;
    shader.uniforms.masks = { value: masks };
    shader.uniforms.maskDepth = { value: depths };
    shader.uniforms.coverMultisampled = { value: renderer.getContext?.().getContextAttributes()?.antialias ?? false };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
        varying vec3 yardPixel;
        ${painted ? "varying float paintedSurface;" : ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        // Classify vertices before interpolation. Multisampled edge pixels
        // can extrapolate a UV just outside the texture at the roof edge.
        ${painted ? "paintedSurface = step(0.0, uv.x);" : ""}
        yardPixel = vec3(position.x, position.z * ${groundDepth} - position.y * ${lift}, position.z);
        ${painted ? `
          // A throw from directly against the wall can reach into the
          // painting. Recess the upper card along the orthographic view ray.
          // The ground contact, projection and reveal coordinates stay fixed.
          float recess = paintedSurface * clamp(position.y * ${lift} - 7.0, 0.0, 16.0);
          transformed.yz -= recess * vec2(${LIFT_SCALE}, ${DEPTH_SCALE});
        ` : ""}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 yardPixel;
        ${painted ? "varying float paintedSurface;" : ""}
        uniform int maskCount;
        uniform vec4 masks[${maskLimit}];
        uniform float maskDepth[${maskLimit}];
        uniform bool coverMultisampled;`)
      .replace("#include <map_fragment>", painted ? `
        if (paintedSurface > 0.5) {
          #ifdef USE_MAP
            vec4 paint = texture2D(map, vMapUv);
            ${lodge ? `
              float warm = smoothstep(0.12, 0.52, paint.r - paint.b);
              paint.rgb *= 1.0 - 0.31 * warm * smoothstep(0.38, 0.92, paint.r);
            ` : ""}
            diffuseColor *= paint;
          #else
            discard;
          #endif
        }` : "#include <map_fragment>")
      .replace("#include <color_fragment>", `#include <color_fragment>
        if (diffuseColor.a < 0.34) discard;
        float coverage = coverMultisampled ? smoothstep(0.34, 0.68, diffuseColor.a) : 1.0;
        for (int i = 0; i < ${maskLimit}; i++) {
          if (i >= maskCount) break;
          if (yardPixel.z <= maskDepth[i]) continue;
          vec4 area = masks[i];
          // An oval follows the pose without cutting a box out of the
          // painting. Keep the centre clear for hands and airborne shots.
          vec2 delta = (yardPixel.xy - area.xy) / area.zw;
          float radius2 = dot(delta, delta);
          coverage = min(coverage, smoothstep(0.68, 1.0, radius2));
          if (coverage <= 0.0) discard;
        }
        if (!coverMultisampled && coverage < 1.0) {
          // Only the fringe uses pixel coverage when the context has one sample.
          float threshold = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (coverage <= threshold) discard;
        }`)
      .replace("#include <opaque_fragment>", `#include <opaque_fragment>
        if (coverMultisampled) gl_FragColor.a = coverage;`);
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
      // A player standing on or clearing the prop already wins the depth
      // test. Opening a window here would erase the snow under their boots.
      if (actor.alpha <= .08 || actor.lift >= prop.height) continue;
      const bounds = poses.get(actor.id);
      if (!bounds || !(bounds.left < bounds.right && bounds.top < bounds.bottom)) continue;
      const { left, right, top, bottom } = bounds;
      mask((left + right) / 2, (top + bottom) / 2, (right - left) / 2 + 3, (bottom - top) / 2 + 3,
        (actor.y + .35) * DEPTH_SCALE);
    }
    for (const ball of frame.balls) {
      if (ball.holderId !== null || ball.alpha <= .08) continue;
      const radius = ball.radius + 3;
      mask(ball.x, ball.y - ball.lift, radius, radius, (ball.y + .45) * DEPTH_SCALE);
    }
  };
}

/** Both Snowball modes share the same yard and projected collision rectangles. */
export function createWinter(scene: Scene, poses: ReadonlyMap<string, PoseBounds>, paint?: WinterPaint):
  (frame: CourtFrame, view?: CourtView) => void {
  const yard = new Group();
  yard.name = "alpine snowball yard";
  scene.add(yard);
  buildWinterYard(yard, paint);
  const reveals = SNOW_COVER.map(prop => addCover(yard, prop, poses, paint));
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
