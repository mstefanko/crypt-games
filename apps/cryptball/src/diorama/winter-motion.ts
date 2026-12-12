import {
  DynamicDrawUsage, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh,
  MeshBasicMaterial, Object3D, type Group,
} from "three";
import { artPoint, DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import type { CourtActor, CourtFrame } from "./types";
import { winterPoint, WinterMesh, type Point } from "./winter-mesh";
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
  x: number; y: number; tick: number; plant: number; traveled: number; side: number;
}

const maximumTracks = 96;
const trackLifetime = 108;

function printGeometry() {
  const shoe = new WinterMesh(([x, z, y]) => [x, y, z]);
  // Heel and sole are pressed down. The ridge on the sun-facing side is raised snow.
  const contour = [
    [-1, -.42], [-.51, -.74], [.1, -.59], [.71, -.69], [1, -.29], [.91, .58], [.29, .72], [-.24, .54], [-.9, .49],
  ] as const;
  for (const [i, [x, z]] of contour.entries()) {
    const [nx, nz] = contour[(i + 1) % contour.length]!;
    shoe.triangle([0, 0, 0], [x, z, 0], [nx, nz, 0], i % 4 === 0 ? 0x8489b5 : 0x767eae);
    if (i < 5) shoe.quad([x, z, .016], [nx, nz, .016],
      [nx * 1.11, nz - .16, .016], [x * 1.11, z - .16, .016], 0xdbe3f5, 0xf1edf7);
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
  const step: Step = { x: actor.x, y: actor.y, tick, plant: cycle, traveled, side: previous?.side ?? -1 };
  if (!previous || elapsed <= 0 || elapsed > 5 || distance > elapsed * 9 || !(running || skid)) {
    step.traveled = 0;
    return { step };
  }
  if (distance < .25 || (skid ? traveled < 5 : previous.plant === cycle && traveled < 8 || traveled < 2.1)) {
    return { step };
  }

  const side = skid ? 0 : 1.57 * step.side;
  step.side *= -1;
  step.traveled = 0;
  const track: Track = {
    x: actor.x - dy / distance * side,
    y: actor.y + dx / distance * side,
    tick, angle: -Math.atan2(dy * DEPTH_SCALE, dx), skid,
  };
  return { step, track };
}

export function addTracks(group: Group) {
  const mesh = printGeometry();
  const opacity = instances(mesh, maximumTracks);
  mesh.name = "snowball boot prints and skids";
  mesh.count = 0;
  mesh.renderOrder = -1;
  group.add(mesh);
  const transform = new Object3D();
  const steps = new Map<string, Step>();
  const prints: Track[] = [];
  let lastTick = -1;
  let lastRound = -1;
  return (frame: CourtFrame) => {
    const tick = Math.floor(frame.tick);
    const round = frame.state.dodge?.round ?? 0;
    if (frame.state.phase !== "play" || tick < lastTick || round !== lastRound) {
      steps.clear();
      prints.length = 0;
      mesh.count = 0;
      lastTick = -1;
      lastRound = round;
    }
    if (frame.state.phase !== "play" || tick === lastTick) return;
    lastTick = tick;

    for (const id of steps.keys()) {
      if (!frame.actors.some(actor => actor.id === id && actor.alpha > .15 && actor.lift < 1.25)) steps.delete(id);
    }
    for (const actor of frame.actors) {
      if (actor.alpha <= .15 || actor.lift >= 1.25) continue;
      const { step, track } = plant(actor, tick, steps.get(actor.id));
      steps.set(actor.id, step);
      if (track) prints.push(track);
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
  };
}

export function addSteam(group: Group, chimney: Point) {
  const cloudCount = 6, lobes = 3;
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 0),
    new MeshBasicMaterial({ color: 0xe7d8ee, toneMapped: false }), cloudCount * lobes);
  const opacity = instances(mesh, cloudCount * lobes);
  mesh.name = "chimney steam";
  mesh.renderOrder = 2;
  group.add(mesh);
  const center = winterPoint(...chimney);
  const transform = new Object3D();
  return ({ tick, reduced }: CourtFrame) => {
    mesh.visible = !reduced;
    if (reduced) return;
    for (let i = 0; i < cloudCount; i++) {
      const t = ((tick / 242 + i / cloudCount) % 1 + 1) % 1;
      const width = 1.8 + t * 6.7;
      const alpha = Math.sin(Math.PI * t) * (1 - t * .55);
      for (let j = 0; j < lobes; j++) {
        const k = i * lobes + j;
        transform.position.set(center.x + t * t * 29 + (j - 1) * width * .75 + t * Math.sin(t * 7 + i) * 1.4,
          center.y + (2.1 + t * 30) * LIFT_SCALE + (j % 2) * width * .56,
          center.z - t * 1.5 + j * .42);
        transform.rotation.set(j * .22, i * .39 + t, t * .9);
        transform.scale.set(width * (j === 1 ? 1 : .65), width * .7, width * .61);
        transform.updateMatrix();
        mesh.setMatrixAt(k, transform.matrix);
        opacity.setX(k, alpha * (j === 1 ? .37 : .21));
      }
    }
    mesh.instanceMatrix.needsUpdate = opacity.needsUpdate = true;
  };
}
