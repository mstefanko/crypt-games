import { isHighlandMap } from "../../sim/modes/snowball/maps/types";
import { YARD_MAP, type SnowballCover } from "../../sim/modes/snowball/maps";
import { projectCourt } from "../projection";
import { snowballCoverColors, snowballOpeningFootprint } from "../snowball-map-view";
import { STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { Group, Vector3, Vector4, type Scene } from "three";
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
import { adjustPainting, cabinChimney, paintingAdjustment, paintingVertex } from "./winter-painting";
import { winterPoint, WinterMesh, type Point } from "./winter-mesh";
import { ballCentre } from "./athlete-ball";
import { snowballStandardBlend } from "../snowball-camera";
import { addWinterRings } from "./winter-rings";
import { addSteam, addTracks } from "./winter-motion";
import { buildTrialField, buildWinterYard, winterMaterial } from "./winter-yard";

import { buildLanternLodge, lodgeWorldProject } from "./lantern-lodge";
import type { LodgeKit } from "./lodge-kit";
import { lodgeLayout, OPEN_YARD_MAP_ID, villageGround } from "../snowball-lodge-layout";
import { timberArtLift } from "./timber-relief";

const maskLimit = SNOWBALL_SEATS + Math.max(SNOWBALL_MAX_SHOTS, SNOW_TEAM_BALL_LIMIT);
const groundDepth = 1 / DEPTH_SCALE;
const lift = 1 / LIFT_SCALE;

function addCover(group: Group, prop: SnowballCover, batch: WinterMesh, poses: ReadonlyMap<string, PoseBounds>,
  paint?: WinterPaint, authored = true) {
  const material = winterMaterial();
  const lodge = authored && prop.kind === "yard-cabin";
  const painted = lodge || (authored && prop.kind === "yard-spruce");
  material.map = (lodge ? paint?.lodge : painted ? paint?.grove : undefined) ?? null;
  material.alphaToCoverage = true;
  material.customProgramCacheKey = () => `winter-cover-${lodge ? "lodge" : painted ? "spruce" : "solid"}`;
  const masks = Array.from({ length: maskLimit }, () => new Vector4());
  const depths = new Float32Array(maskLimit);
  const count = { value: 0 };
  const projectRight = { value: new Vector3() };
  const projectUp = { value: new Vector3() };
  const maskAxis = { value: new Vector3() };
  const offset = { value: new Vector3() };
  const recessRay = { value: new Vector3() };
  const adjustment = { value: new Vector3() };
  const standard = { value: true };

  material.onBeforeCompile = (shader, renderer) => {
    shader.uniforms.maskCount = count;
    shader.uniforms.masks = { value: masks };
    shader.uniforms.maskDepth = { value: depths };
    shader.uniforms.coverMultisampled = { value: renderer.getContext?.().getContextAttributes()?.antialias ?? false };
    Object.assign(shader.uniforms, {
      projectRight, projectUp, maskAxis, offset, recessRay, standard, paintAdjustment: adjustment,
    });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
        varying vec3 yardPixel;
        uniform vec3 projectRight, projectUp, maskAxis, offset, recessRay;
        uniform bool standard;
        ${painted ? paintingVertex + "varying float paintedSurface;" : ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        ${painted ? `
          paintedSurface = step(0.0, uv.x);
          if (paintedSurface > .5) {
            if (!standard) transformed = adjustedPainting(transformed);
          }
        ` : ""}
        yardPixel = standard
          ? vec3(position.x, position.z * ${groundDepth} - position.y * ${lift}, position.z)
          : vec3(offset.x + dot(projectRight, transformed), offset.y - dot(projectUp, transformed),
            dot(maskAxis, transformed));
        ${painted ? `
          // Recess along the camera ray only after measuring the painted footprint.
          if (paintedSurface > .5) transformed -= clamp(position.y * ${lift} - 7.0, 0.0, 16.0) * recessRay;
        ` : ""}
      `);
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
  const uv = mesh.geometry.getAttribute("uv");
  const anchors = mesh.geometry.getAttribute("paintAnchor");
  const point = new Vector3();
  let previousBasis: CameraBasis | undefined;
  let standardBlend = 1;
  let left: number, top: number, right: number, bottom: number, closest: number;

  function updateBasis(basis: CameraBasis) {
    previousBasis = basis;
    projectRight.value.fromArray(basis.right);
    projectUp.value.fromArray(basis.up);
    // Compare ground positions along the horizontal viewing direction. A tall
    // roof behind an athlete must not open a window around their head.
    maskAxis.value.set(-basis.right[2], 0, basis.right[0]);
    offset.value.set(basis.offsetX, basis.offsetY, 0);
    standard.value = basis.standard;
    standardBlend = snowballStandardBlend(basis);
    if (basis.standard) recessRay.value.set(0, LIFT_SCALE, DEPTH_SCALE);
    else recessRay.value.fromArray(basis.depth).multiplyScalar(Math.hypot(LIFT_SCALE, DEPTH_SCALE));
    paintingAdjustment(basis, adjustment.value);
    left = top = Infinity;
    right = bottom = closest = -Infinity;
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i);
      if (painted && !basis.standard && uv.getX(i) >= 0) {
        adjustPainting(point, anchors.getX(i), anchors.getY(i), adjustment.value);
      }
      const p = basis.projectWorld(point.x, point.y, point.z);
      const depth = point.dot(maskAxis.value);
      left = Math.min(left, p.x); right = Math.max(right, p.x);
      top = Math.min(top, p.y); bottom = Math.max(bottom, p.y);
      closest = Math.max(closest, depth);
    }
  }

  function mask(x: number, y: number, width: number, height: number, depth: number) {
    if (count.value >= maskLimit || depth >= closest || x + width <= left || x - width >= right ||
        y + height <= top || y - height >= bottom) return;
    masks[count.value]!.set(x, y, width, height);
    depths[count.value++] = depth;
  }

  return (frame: CourtFrame, basis: CameraBasis) => {
    if (previousBasis !== basis) updateBasis(basis);
    count.value = 0;
    for (const actor of frame.actors) {
      // A player standing on or clearing the prop already wins the depth
      // test. Opening a window here would erase the snow under their boots.
      if (actor.alpha <= .08 || actor.lift >= prop.height) continue;
      const bounds = poses.get(actor.id);
      if (!bounds || !(bounds.left < bounds.right && bounds.top < bounds.bottom)) continue;
      const { left, right, top, bottom } = bounds;
      mask((left + right) / 2, (top + bottom) / 2, (right - left) / 2 + 3, (bottom - top) / 2 + 3,
        actor.x * maskAxis.value.x + actor.y * DEPTH_SCALE * maskAxis.value.z + .35 * DEPTH_SCALE);
    }
    for (const ball of frame.balls) {
      if (ball.holderId !== null || ball.alpha <= .08) continue;
      const radius = ball.radius + 3;
      ballCentre(ball, frame.state.sportId, point);
      // Preserve the authored Standard mask height and approach the
      // rendered ball centre as the camera tilts or turns away.
      point.y += (ball.lift * LIFT_SCALE - point.y) * standardBlend;
      const projected = basis.projectWorld(point.x, point.y, point.z);
      mask(projected.x, projected.y, radius, radius, point.dot(maskAxis.value) + .45 * DEPTH_SCALE);
    }
  };
}

/** Both Snowball modes draw the same pinned winter arena. */
export function createWinter(scene: Scene, poses: ReadonlyMap<string, PoseBounds>, paint?: WinterPaint, map = YARD_MAP, kit?: LodgeKit):
  (frame: CourtFrame, view?: CourtView) => void {
  if (map !== YARD_MAP) return createMapCourt(scene, poses, map, paint, kit);
  const yard = new Group();
  yard.name = "alpine snowball yard";
  scene.add(yard);
  const placeYard = buildWinterYard(yard, paint);
  const reveals = SNOW_COVER.map(prop => {
    const batch = new WinterMesh();
    buildCover(batch, prop);
    return addCover(yard, prop, batch, poses, paint);
  });
  const rings = addWinterRings(yard);
  const tracks = addTracks(yard);
  const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
  const anchor = winterPoint(cabin.x, cabin.y + cabin.depth / 2);
  const steam = addSteam(yard, cabinChimney(cabin), anchor);
  const weather = addWeather(yard);
  return (frame, view) => {
    const basis = view?.basis ?? STANDARD_CAMERA;
    placeYard(basis);
    weather(frame, view);
    for (const reveal of reveals) reveal(frame, basis);
    rings(frame);
    tracks(frame, basis);
    steam(frame, basis);
  };
}


function createMapCourt(scene: Scene, poses: ReadonlyMap<string, PoseBounds>, map: typeof YARD_MAP,
  paint?: WinterPaint, kit?: LodgeKit) {
  const court = new Group();
  court.name = map.identity.id;
  scene.add(court);
  const project = lodgeWorldProject((x, y) => projectCourt(x, y, "snowball", map));
  const layout = lodgeLayout(map);
  const outdoor = map.identity.id === OPEN_YARD_MAP_ID;
  const timber = isHighlandMap(map.identity.id);
  const decorated = !!layout || outdoor;
  const alignField = decorated ? buildTrialField(court, paint, map) : undefined;
  // Timber's packed rim is part of its draped trail mesh.
  const boundary = timber ? [] : villageGround(map);
  const edges = new WinterMesh(project);
  for (const [i, a] of boundary.entries()) {
    const b = boundary[(i + 1) % boundary.length]!;
    if (decorated) {
      edges.quad([a.x, a.y, .019], [b.x, b.y, .019], [b.x * .993, b.y * .987, .019],
        [a.x * .993, a.y * .987, .019], 0x9da9c7, 0xcdd7ec);
    } else edges.triangle([0, 0, 0], [a.x, a.y, 0], [b.x, b.y, 0], snowballCoverColors.ground);
  }
  for (const opening of layout ? [] : map.openings) {
    const [a, b, c, d] = snowballOpeningFootprint(opening).map(({ x, y }): Point => [x, y, .035]);
    edges.quad(a!, b!, c!, d!, snowballCoverColors.doorway);
  }
  court.add(edges.mesh(winterMaterial(), "packed snow clearing edge"));
  const lodge = layout ? buildLanternLodge(court, map, project, poses, kit) : undefined;
  const reveals = lodge ? [] : map.cover.map(prop => {
    const batch = new WinterMesh(project);
    const matching = outdoor && SNOW_COVER.find(source => source.kind === prop.kind);
    if (matching) buildCover(batch, { ...matching, ...prop, kind: matching.kind }, map);
    else {
      const crossing = map.vaults.some(vault => vault.id === prop.id);
      batch.block(prop.x, prop.y, 0, prop.width, prop.depth, prop.height,
        crossing ? snowballCoverColors.bank : snowballCoverColors.wall, snowballCoverColors.snow);
    }
    return addCover(court, prop, batch, poses, paint, Boolean(matching));
  });
  const weather = addWeather(court, map);
  const ground = timberArtLift(map);
  const rings = addWinterRings(court, ground);
  const tracks = addTracks(court, ground);
  return (frame: CourtFrame, view?: CourtView) => {
    const basis = view?.basis ?? STANDARD_CAMERA;
    alignField?.(basis);
    weather(frame, view);
    lodge?.(frame, basis);
    for (const reveal of reveals) reveal(frame, basis);
    rings(frame);
    tracks(frame, basis);
  };
}
