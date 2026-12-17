import { YARD_MAP } from "../../sim/modes/snowball/maps";
import { snowballClearingBounds } from "../snowball-camera";
import { STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { snowballStandardBlend } from "../snowball-camera";
import {
  Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MeshBasicMaterial, Object3D,
  PlaneGeometry, type Group,
} from "three";
import { artPoint } from "@onepage/game-runtime-three";
import { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { projectCourt, VIEW } from "../projection";
import { TRAIL_LAMPS, trailBulb } from "../winter-clearing";
import type { CourtFrame, CourtView } from "./types";
import { randomSequence } from "./winter-mesh";

const fullCourt: CourtView = { x: 0, y: 0, width: VIEW.width, height: VIEW.height };
export const moteProfile = { flake: 0, glint: 1, drift: 2, scuff: 3, chip: 4, spray: 5 } as const;
type MoteProfile = (typeof moteProfile)[keyof typeof moteProfile];

// Analytic wind lets a frozen or revisited time produce the same weather. The
// derivative of this drift is also the wind acting on the chimney plume.
export function windTravel(time: number) {
  return 12 * time - 21 * Math.cos(.43 * time) - 3 * Math.cos(1.37 * time + .8);
}

function wrap(value: number, span: number) {
  return ((value % span) + span) % span;
}

export function addSnowMotes(group: Group, name: string, limit: number) {
  const geometry = new PlaneGeometry(1, 1);
  const fade = new InstancedBufferAttribute(new Float32Array(limit), 1).setUsage(DynamicDrawUsage);
  const shape = new InstancedBufferAttribute(new Float32Array(limit), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute("moteFade", fade);
  geometry.setAttribute("moteShape", shape);
  const material = new MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
      attribute float moteFade, moteShape;
      varying vec2 moteUV;
      varying float snowOpacity, snowProfile;`).replace("#include <begin_vertex>", `#include <begin_vertex>
      moteUV = uv * 2.0 - 1.0;
      snowOpacity = moteFade;
      snowProfile = moteShape;`);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
      varying vec2 moteUV;
      varying float snowOpacity, snowProfile;`).replace("#include <color_fragment>", `#include <color_fragment>
      vec2 p = moteUV;
      float r = dot(p, p);
      float density = 1.0 - smoothstep(.12, 1.0, r);
      if (snowProfile > 3.5) {
        // Offset two lobes to give each dab a broad shoulder and a broken tip.
        float spray = step(4.5, snowProfile);
        vec2 belly = (p + vec2(.23, .10)) * vec2(1.6, mix(1.3, 1.48, spray));
        vec2 tip = (p - vec2(.38, .24)) * vec2(2.0, mix(1.85, 2.5, spray));
        float grain = min(dot(belly, belly), dot(tip, tip) + .12);
        density = (1.0 - smoothstep(.48, 1.0, grain)) * (1.0 - smoothstep(.78, 1.0, abs(p.x)));
        diffuseColor.rgb *= mix(.73, 1.0, smoothstep(-.6, .44, p.y + .16 * p.x));
      } else if (snowProfile > 1.5) {
        // Feather one end of the scuff to a point behind the contact.
        p.y += .17 * p.x + .12 * p.x * p.x;
        float taper = mix(1.12, 2.6, smoothstep(-.7, .9, p.x));
        float ribbon = dot(p * vec2(1.0, taper), p * vec2(1.0, taper));
        density = 1.0 - smoothstep(snowProfile > 2.5 ? .17 : .03, .9, ribbon);
      } else if (snowProfile > .5) {
        density *= .62 + .38 * (1.0 - smoothstep(.12, .68, abs(p.x) + abs(p.y)));
      }
      diffuseColor.a *= density * snowOpacity;`);
  };
  const mesh = new InstancedMesh(geometry, material, limit);
  mesh.name = name;
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.setColorAt(limit - 1, new Color());
  mesh.instanceColor!.setUsage(DynamicDrawUsage);
  group.add(mesh);

  const pose = new Object3D();
  let basis = STANDARD_CAMERA;
  return {
    setBasis(next: CameraBasis) { basis = next; },
    set(index: number, x: number, ground: number, lift: number, width: number, height: number,
        angle: number, opacity: number, color: Color, profile: MoteProfile) {
      artPoint(x, ground, lift, pose.position);
      pose.rotation.set(-basis.pitch, basis.turn, angle, basis.standard ? "XYZ" : "YXZ");
      pose.scale.set(width, height, 1);
      pose.updateMatrix();
      mesh.setMatrixAt(index, pose.matrix);
      mesh.setColorAt(index, color);
      fade.setX(index, opacity);
      shape.setX(index, profile);
    },
    finish(count: number) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = fade.needsUpdate = shape.needsUpdate = true;
    },
  };
}

const snowfall = [
  { count: 52, diameter: .88, drift: .39, fall: 10, lift: 16, opacity: .54 },
  { count: 36, diameter: 1.52, drift: .71, fall: 18, lift: 42, opacity: .63 },
  { count: 16, diameter: 2.52, drift: 1.23, fall: 30, lift: 83, opacity: .62 },
] as const;
const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
const lodge = projectCourt(cabin.x, cabin.y + cabin.depth / 2, "snowball");
const lamps = [
  { x: lodge.x, y: lodge.y - 34, radius: 53 },
  ...TRAIL_LAMPS.map(lamp => {
    const bulb = trailBulb(lamp);
    const point = projectCourt(bulb.x, bulb.y, "snowball");
    return { x: point.x, y: point.y - bulb.lift, radius: 27 };
  }),
];

export function addWeather(yard: Group, map = YARD_MAP): (frame: CourtFrame, view?: CourtView) => void {
  const yardArt = map === YARD_MAP;
  const clearing = snowballClearingBounds(STANDARD_CAMERA, map);
  const random = randomSequence(137291);
  const flakes = snowfall.flatMap(layer => Array.from({ length: layer.count }, () => ({
    layer, u: random(), v: random(), phase: random() * 2 * Math.PI,
    scale: .72 + random() * .65, glint: random() > .68,
  })));
  // Low streaks stay around the rail and apron, leaving the throwing lanes open.
  const powder = Array.from({ length: 20 }, (_, i) => ({
    near: i < 12, side: i % 2 === 0 ? -1 : 1, u: random(), v: random(), phase: random() * 2 * Math.PI,
  }));
  const motes = addSnowMotes(yard, "alpine snowfall and drifting powder", flakes.length + powder.length);
  const cold = new Color(0xb8d7ff), warm = new Color(0xffdbad), ground = new Color(0xe2ebff);
  const color = new Color();
  let left = 0, top = 0, width = 0, height = 0;
  let lastTime = NaN;
  let lastBasis = STANDARD_CAMERA;
  let lastX: number, lastY: number, lastWidth: number, lastHeight: number;

  return (frame, view = fullCourt) => {
    if (frame.reduced) {
      if (!Number.isNaN(lastTime)) motes.finish(0);
      lastTime = NaN;
      return;
    }
    const time = frame.weatherSeconds ?? 0;
    const basis = view.basis ?? STANDARD_CAMERA;
    const moved = basis !== lastBasis || view.x !== lastX || view.y !== lastY ||
      view.width !== lastWidth || view.height !== lastHeight;
    if (!moved && time === lastTime) return;
    lastTime = time;
    if (moved) {
      lastBasis = basis;
      motes.setBasis(basis);
      ({ x: lastX, y: lastY, width: lastWidth, height: lastHeight } = view);
      // Snap the repeating field's span to broad bands so camera pans keep the
      // flakes in world space. The extra border keeps wraps beyond the crop.
      const margin = 12;
      const rearMargin = 100 * (1 - snowballStandardBlend(basis));
      const corners = basis.standard ? undefined : [
        basis.ground(view.x, view.y), basis.ground(view.x + view.width, view.y),
        basis.ground(view.x, view.y + view.height + rearMargin),
        basis.ground(view.x + view.width, view.y + view.height + rearMargin),
      ];
      const xmin = corners ? Math.min(...corners.map(p => p.x)) : view.x;
      const ymin = corners ? Math.min(...corners.map(p => p.y)) : view.y;
      const spanX = corners ? Math.max(...corners.map(p => p.x)) - xmin : view.width;
      const spanY = corners ? Math.max(...corners.map(p => p.y)) - ymin : view.height;
      left = xmin - margin;
      top = ymin - margin;
      width = Math.ceil((Math.max(VIEW.width, spanX) + 2 * margin) / 80) * 80;
      height = Math.ceil((Math.max(VIEW.height, spanY) + 2 * margin) / 80) * 80;
    }
    const drift = windTravel(time);
    const gust = (drift - windTravel(time - .2)) / .2;

    for (let i = 0; i < flakes.length; i++) {
      const { layer, u, v, phase, scale, glint } = flakes[i]!;
      const sway = Math.sin(time * 1.71 + phase);
      const x = left + wrap(u * width + layer.drift * (drift + 2.8 * sway) - left, width);
      const y = top + wrap(v * height + layer.fall * time * scale + 1.7 * sway - top, height);
      const lane = Math.min(1, Math.max(0, yardArt
        ? Math.min((y - 103) / 28, (333 - y) / 26, (x - 28) / 56, (611 - x) / 56)
        : Math.min(y - clearing.top, clearing.bottom - y, x - clearing.left, clearing.right - x) / 28));
      let amber = 0;
      for (const lamp of yardArt ? lamps : []) {
        const dx = x - lamp.x, dy = y - lamp.y;
        amber = Math.max(amber, 1 - (dx * dx + dy * dy) / (lamp.radius * lamp.radius));
      }
      color.copy(cold).lerp(warm, amber * (glint ? .93 : .57));
      const shimmer = glint ? .78 + .22 * Math.sin(time * 2.6 + phase) : 1;
      const opacity = layer.opacity * shimmer * (1 - lane * .76);
      const diameter = layer.diameter * scale * (1 - lane * .24);
      motes.set(i, x, y + layer.lift, layer.lift, diameter * (1.12 + Math.abs(gust) * .016), diameter,
        -.39, opacity, color, glint ? moteProfile.glint : moteProfile.flake);
    }

    for (let i = 0; i < powder.length; i++) {
      const { near, side, u, v, phase } = powder[i]!;
      const span = yardArt ? (near ? 760 : 67) : (near ? clearing.right - clearing.left + 120 : 67);
      const progress = wrap(u * span + drift * (.63 + v * .37), span) / span;
      const x = (yardArt ? (near ? -60 : side < 0 ? 10 : 560)
        : near ? clearing.left - 60 : side < 0 ? clearing.left - 50 : clearing.right - 17) + progress * span;
      const sway = Math.sin(time * .82 + phase);
      const y = (yardArt ? (near ? 332 : 239) : clearing.bottom + (near ? 16 : -70))
        + v * (near ? 61 : 59) + sway * (near ? 2.6 : 2.1);
      const opacity = Math.sin(progress * Math.PI) * (.052 + .042 * (1 + sway) / 2);
      motes.set(flakes.length + i, x, y, 1.1, 14 + v * 19 + Math.max(0, gust) * .3, 1 + v * 1.65,
        -.09, opacity, ground, moteProfile.drift);
    }
    motes.finish(flakes.length + powder.length);
  };
}
