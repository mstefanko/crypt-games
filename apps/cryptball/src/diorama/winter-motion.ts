import {
  Color, DynamicDrawUsage, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh,
  MeshBasicMaterial, Object3D, type Group,
} from "three";
import { artPoint, DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { RULES } from "../../sim/rules";
import type { CourtActor, CourtFrame } from "./types";
import { winterPoint, WinterMesh, type Point } from "./winter-mesh";
import { addSnowMotes, windTravel } from "./winter-weather";
import { winterMaterial } from "./winter-yard";

function instances(mesh: InstancedMesh, count: number) {
  const opacity = new InstancedBufferAttribute(new Float32Array(count), 1);
  opacity.setUsage(DynamicDrawUsage);
  mesh.geometry.setAttribute("instanceFade", opacity);
  const material = mesh.material as MeshBasicMaterial;
  material.transparent = true;
  material.depthWrite = false;
  material.forceSinglePass = true;
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float instanceFade; varying float fade;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nfade = instanceFade;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float fade;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= fade;");
  };
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  return opacity;
}

interface Track {
  x: number; y: number; tick: number; angle: number; skid: boolean;
}
interface Step {
  x: number; y: number; lift: number; tick: number; plant: number; traveled: number; side: number;
}
interface Powder {
  x: number; y: number; tick: number; dx: number; dy: number; strength: number; wind: number;
}

const maximumTracks = 96;
const trackLifetime = 108;
const maximumBursts = 24;
const powderLifetime = 22;
const soleClearance = 1.25;

function printGeometry() {
  const shoe = new WinterMesh(([x, z, y]) => [x, y, z]);
  // Heel and sole are pressed down. The ridge on the sun-facing side is raised snow.
  const contour = [
    [-1, -.42], [-.51, -.74], [.1, -.59], [.71, -.69], [1, -.29], [.91, .58], [.29, .72], [-.24, .54], [-.9, .49],
  ] as const;
  for (const [i, [x, z]] of contour.entries()) {
    const [nx, nz] = contour[(i + 1) % contour.length]!;
    shoe.triangle([0, 0, 0], [x, z, 0], [nx, nz, 0], 0x838bb6,
      i % 4 === 0 ? 0x8c93bc : 0x757eac, i < 5 ? 0x7c81af : 0x9ca5c9);
    if (i < 5) {
      const ridge = i === 2 ? .09 : .19;
      shoe.quad([x, z, .016], [nx, nz, .016],
        [nx * 1.11, nz - ridge, .016], [x * 1.11, z - ridge, .016], 0xd3dff4, 0xebe9f6);
    }
  }
  const material = winterMaterial();
  const geometry = shoe.mesh(material, "").geometry;
  return new InstancedMesh(geometry, material, maximumTracks);
}

function plant(actor: CourtActor, tick: number, previous?: Step) {
  const running = actor.clip === "run" || actor.clip === "carry-run";
  const skid = actor.clip === "slide-glide" || actor.clip === "slide-release" || actor.clip === "dive-land";
  const cycle = running ? Math.floor(actor.phase * 2) : -1;
  const elapsed = tick - (previous?.tick ?? tick);
  const dx = actor.x - (previous?.x ?? actor.x), dy = actor.y - (previous?.y ?? actor.y);
  const distance = Math.hypot(dx, dy);
  const traveled = (previous?.traveled ?? 0) + distance;
  const step: Step = { x: actor.x, y: actor.y, lift: actor.lift, tick, plant: cycle, traveled, side: previous?.side ?? -1 };
  if (!previous || elapsed <= 0 || elapsed > 5 || distance > elapsed * 9 || actor.lift >= soleClearance) {
    step.traveled = 0;
    return { step };
  }
  const landing = previous.lift >= soleClearance;
  if (!landing && !(running || skid)) step.traveled = 0;
  const planted = landing || (running || skid) && distance >= .25 &&
    (skid ? traveled >= 5 : traveled >= 2.1 && (previous.plant !== cycle || traveled >= 8));
  if (!planted) {
    return { step };
  }

  const direction = distance > .001 ? Math.atan2(dy, dx) : actor.heading * Math.PI / 128;
  const side = skid || landing ? 0 : 1.57 * step.side;
  if (!skid && !landing) step.side *= -1;
  step.traveled = 0;
  const track: Track = {
    x: actor.x - Math.sin(direction) * side,
    y: actor.y + Math.cos(direction) * side,
    tick, angle: -Math.atan2(Math.sin(direction) * DEPTH_SCALE, Math.cos(direction)), skid,
  };
  return { step, track, strength: landing ? 1 : skid ? .87 : .34 };
}

export function addTracks(group: Group) {
  const mesh = printGeometry();
  const opacity = instances(mesh, maximumTracks);
  mesh.name = "snowball boot prints and skids";
  mesh.count = 0;
  mesh.renderOrder = -1;
  group.add(mesh);
  const powder = addSnowMotes(group, "snowball footfall powder", maximumBursts * 4);
  const powderColor = new Color(0xe0ebff);
  const transform = new Object3D();
  const steps = new Map<string, Step>();
  const prints: Track[] = [];
  const bursts: Powder[] = [];
  let lastTick = -1;
  let lastRound = "";
  return (frame: CourtFrame) => {
    const tick = Math.floor(frame.tick);
    const { dodge, phase, sportId } = frame.state;
    const round = `${sportId}:${dodge?.round}:${dodge?.drawnRounds}`;
    const playing = !frame.reduced && phase === "play" && dodge?.subphase !== "countdown" && dodge?.subphase !== "round-end";
    if (!playing || tick < lastTick || round !== lastRound) {
      steps.clear();
      prints.length = 0;
      bursts.length = 0;
      mesh.count = 0;
      if (lastTick !== -1) powder.finish(0);
      lastTick = -1;
      lastRound = round;
    }
    if (!playing || tick === lastTick) return;
    lastTick = tick;

    for (const id of steps.keys()) {
      if (!frame.actors.some(actor => actor.id === id && actor.alpha > .15)) steps.delete(id);
    }
    for (const actor of frame.actors) {
      if (actor.alpha <= .15) continue;
      const { step, track, strength } = plant(actor, tick, steps.get(actor.id));
      steps.set(actor.id, step);
      if (!track) continue;
      prints.push(track);
      if (strength !== undefined) {
        const time = frame.weatherSeconds ?? 0;
        const wind = (windTravel(time) - windTravel(time - .15)) / .15 / RULES.hz;
        bursts.push({ x: track.x, y: track.y, tick, dx: Math.cos(track.angle),
          dy: -Math.sin(track.angle) / DEPTH_SCALE, strength, wind });
      }
    }
    const excess = prints.length - maximumTracks;
    if (excess > 0) prints.splice(0, excess);
    while (prints.length && tick - prints[0]!.tick >= trackLifetime) prints.shift();
    mesh.count = prints.length;
    prints.forEach((print, i) => {
      artPoint(print.x, print.y, .075, transform.position);
      transform.rotation.y = print.angle;
      transform.scale.set(print.skid ? 4.2 : 1.86, 1, print.skid ? 2.9 : 1.33);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
      opacity.setX(i, Math.min(1, (trackLifetime - tick + print.tick) / 56) * (print.skid ? .29 : .49));
    });
    mesh.instanceMatrix.needsUpdate = opacity.needsUpdate = true;

    const excessBursts = bursts.length - maximumBursts;
    if (excessBursts > 0) bursts.splice(0, excessBursts);
    while (bursts.length && tick - bursts[0]!.tick >= powderLifetime) bursts.shift();
    let grains = 0;
    for (const { x, y, tick: started, dx, dy, strength, wind } of bursts) {
      const age = tick - started;
      const t = age / powderLifetime;
      const opacity = Math.min(1, (age + 1) / 3) * (1 - t) ** 2 * (.24 + strength * .33);
      for (let i = 0; i < (strength < .5 ? 2 : 4); i++) {
        const side = (i - 1.5) * (1 + t * 3);
        const distance = (1 + t * (4 + i * 1.7)) * strength;
        powder.set(grains++, x - dx * distance - dy * side + wind * age * .62, y - dy * distance + dx * side,
          1.35 + strength * Math.sin(Math.PI * t) * (3 + i * .76),
          1.9 + strength + t * 3.2, 1.25 + strength + t * 1.3, -.32, opacity, powderColor, 2);
      }
    }
    powder.finish(grains);
  };
}

export function addSteam(group: Group, chimney: Point) {
  const cloudCount = 6, lobes = 3;
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 0),
    new MeshBasicMaterial({ toneMapped: false }), cloudCount * lobes);
  const opacity = instances(mesh, cloudCount * lobes);
  mesh.name = "chimney steam";
  mesh.renderOrder = 2;
  group.add(mesh);
  const center = winterPoint(...chimney);
  const transform = new Object3D();
  const amber = new Color(0xffc9ae), frost = new Color(0xb8d5ff), color = new Color();
  mesh.setColorAt(0, amber);
  mesh.instanceColor!.setUsage(DynamicDrawUsage);
  let lastTime = NaN;
  return ({ weatherSeconds = 0, reduced }: CourtFrame) => {
    mesh.visible = !reduced;
    if (reduced || weatherSeconds === lastTime) return;
    lastTime = weatherSeconds;
    const lifetime = 4.25;
    const drift = windTravel(weatherSeconds);
    for (let i = 0; i < cloudCount; i++) {
      const t = ((weatherSeconds / lifetime + i / cloudCount) % 1 + 1) % 1;
      const push = drift - windTravel(weatherSeconds - t * lifetime);
      const width = 1.85 + t * 5.8;
      const alpha = Math.sin(Math.PI * t) * (1 - t * .69);
      color.copy(amber).lerp(frost, Math.min(1, t * 1.6));
      for (let j = 0; j < lobes; j++) {
        const k = i * lobes + j;
        const curl = Math.sin(t * 7 + i);
        transform.position.set(center.x + push * (.18 + .48 * t) + (j - 1) * width * .66 + t * curl * 1.6,
          center.y + (2.2 + t * 29) * LIFT_SCALE + (j % 2) * width * .52,
          center.z - t * (2.8 + curl) + j * .42);
        transform.rotation.set(j * .22, i * .39 + t, t * 1.2);
        transform.scale.set(width * (j === 1 ? 1 : .65), width * .7, width * .61);
        transform.updateMatrix();
        mesh.setMatrixAt(k, transform.matrix);
        mesh.setColorAt(k, color);
        opacity.setX(k, alpha * (j === 1 ? .34 : .18));
      }
    }
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = opacity.needsUpdate = true;
  };
}
