import { snowballConcealmentViewer, snowballFriendlySource } from "../snowball-concealment";
import { STANDARD_CAMERA } from "@onepage/game-runtime-three/camera-basis";
import { adjustPainting, paintingAdjustment } from "./winter-painting";
import {
  Color, DynamicDrawUsage, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh,
  MeshBasicMaterial, Object3D, Vector3, type Group,
} from "three";
import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import type { Player } from "../../sim/contract";
import { SNOWBALL_CLOCK_TICKS } from "../../sim/modes/snowball/spec";
import { RULES } from "../../sim/rules";
import { projectCourt } from "../projection";
import type { CourtActor, CourtFrame } from "./types";
import { winterPoint, WinterMesh, type Point } from "./winter-mesh";
import { addBootPowder } from "./winter-powder";
import { windTravel } from "./winter-weather";
import { courtYaw, usesWinterJog } from "./athlete-motion";
import { sampleWinterJog, winterJogPhase, WINTER_RIG_SCALE } from "./winter-jog";
import { winterMaterial } from "./winter-yard";
import { groundMark, type GroundLift } from "./timber-relief";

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
  x: number; y: number; airborne: boolean; tick: number; plant: number;
  traveled: number; side: number; skid: boolean;
}

const maximumTracks = 96;
const trackLifetime = 108;
const maximumSampleGap = 5;
const soleClearance = .75;

function printGeometry() {
  const shoe = new WinterMesh(([x, z, y]) => [x, y, z]);
  // Heel and sole are pressed down. The ridge on the sun-facing side is raised snow.
  const contour = [
    [-1, -.42], [-.51, -.74], [.1, -.59], [.71, -.69], [1, -.29], [.91, .58], [.29, .72], [-.24, .54], [-.9, .49],
  ] as const;
  for (const [i, [x, z]] of contour.entries()) {
    const [nx, nz] = contour[(i + 1) % contour.length]!;
    shoe.triangle([0, 0, 0], [x, z, 0], [nx, nz, 0], 0x7b8fb1,
      i % 4 === 0 ? 0x9aadc6 : 0x7a91b1, i < 5 ? 0x6e86aa : 0xa5b6ce);
    if (i < 5) {
      const ridge = i === 2 ? .09 : .19;
      shoe.quad([x, z, .016], [nx, nz, .016],
        [nx * 1.11, nz - ridge, .016], [x * 1.11, z - ridge, .016], 0xc2d6ea, 0xedf3fa);
    }
  }
  const material = winterMaterial();
  const geometry = shoe.mesh(material, "").geometry;
  return new InstancedMesh(geometry, material, maximumTracks);
}

function plant(actor: CourtActor, tick: number, player: Player | undefined, previous?: Step) {
  const running = usesWinterJog(actor, player);
  const skid = !!(player?.snowMove === "slide" && player.slideTicks) ||
    actor.clip === "slide-glide" || actor.clip === "slide-release" || actor.clip === "dive-land";
  // Crossing poses can reach zero lift before the far boot has cleared the
  // obstacle. Wait for the actual action to enter recovery.
  const airborne = actor.lift >= soleClearance ||
    !!(player?.slideTicks && (player.traverse || player.snowMove === "jump" || player.snowMove === "hop"));
  const stride = player ? winterJogPhase(player.distance) : actor.phase;
  const cycle = running ? Math.floor(stride * 2) : -1;
  const elapsed = tick - (previous?.tick ?? tick);
  const dx = actor.x - (previous?.x ?? actor.x), dy = actor.y - (previous?.y ?? actor.y);
  const distance = Math.hypot(dx, dy);
  const step: Step = { x: actor.x, y: actor.y, airborne, tick, plant: cycle, traveled: 0,
    side: previous?.side ?? -1, skid };
  if (!previous || elapsed <= 0 || elapsed > maximumSampleGap || distance > elapsed * 9 || airborne) return { step };
  const landing = previous.airborne;
  if (!landing) {
    // A slow step can cross the contact boundary in less than a quarter
    // pixel. Requiring skid travel for a jog would discard that whole print.
    if ((!running && !skid) || distance === 0 || (skid && distance < .25)) return { step };
    step.traveled = (skid === previous.skid ? previous.traveled : 0) + distance;
    const planted = skid ? !previous.skid || step.traveled >= 5
      : previous.plant >= 0 && previous.plant !== cycle;
    if (!planted) return { step };
  }

  let direction = Math.atan2(dy, dx);
  // For an in-place touchdown, use the facing projected into art space.
  if (landing && distance < .25) {
    const heading = actor.heading * Math.PI / 128;
    const origin = projectCourt(0, 0, "snowball", actor.snowballMap);
    const facing = projectCourt(Math.cos(heading), Math.sin(heading), "snowball", actor.snowballMap);
    direction = Math.atan2(facing.y - origin.y, facing.x - origin.x);
  }
  const side = skid || landing ? 0 : 2.6 * step.side;
  if (!skid && !landing) step.side *= -1;
  step.traveled = 0;
  const track: Track = {
    x: actor.x - Math.sin(direction) * side,
    y: actor.y + Math.cos(direction) * side,
    tick, angle: -Math.atan2(Math.sin(direction) * DEPTH_SCALE, Math.cos(direction)), skid: skid && !landing,
  };
  if (running && !landing && !skid && player) {
    // Match the planted boot even when a charging player strafes or backs up.
    const heading = actor.heading * Math.PI / 128;
    const yaw = courtYaw(actor, "snowball", Math.cos(heading), Math.sin(heading));
    const left = new Vector3(), right = new Vector3();
    const turn = yaw + sampleWinterJog(left, right, actor, "snowball", yaw, stride, player.vx, player.vy, false);
    const foot = cycle ? right : left;
    track.x = actor.x + (foot.x * Math.cos(turn) + foot.z * Math.sin(turn)) * WINTER_RIG_SCALE;
    track.y = actor.y + (foot.z * Math.cos(turn) - foot.x * Math.sin(turn)) * WINTER_RIG_SCALE / DEPTH_SCALE;
    track.angle = turn - Math.PI / 2;
  }
  return { step, track, direction, kind: landing ? "landing" : skid ? "skid" : "step" } as const;
}

export function addTracks(group: Group, ground?: GroundLift) {
  const mesh = printGeometry();
  const opacity = instances(mesh, maximumTracks);
  mesh.name = "snowball boot prints and skids";
  mesh.count = 0;
  mesh.renderOrder = -1;
  group.add(mesh);
  const powder = addBootPowder(group, ground);
  const transform = new Object3D();
  const steps = new Map<string, Step>();
  const prints: Track[] = [];
  let lastTick = -1;
  let lastRound = "";
  let lastClock: number | undefined;
  let lastBasis = STANDARD_CAMERA;
  return (frame: CourtFrame, basis = STANDARD_CAMERA) => {
    const tick = Math.floor(frame.tick);
    const { dodge, snowball, phase, sportId, players } = frame.state;
    const round = `${sportId}:${dodge?.round}:${dodge?.drawnRounds}:${snowballConcealmentViewer(frame.state)?.id ?? ""}`;
    const playing = !frame.reduced && phase === "play" && dodge?.subphase !== "countdown" && dodge?.subphase !== "round-end";
    const seek = tick < lastTick || tick - lastTick > maximumSampleGap;
    const rematch = snowball?.clock === SNOWBALL_CLOCK_TICKS && lastClock !== snowball.clock;
    lastClock = snowball?.clock;
    if (!playing || seek || rematch || round !== lastRound) {
      steps.clear();
      prints.length = 0;
      mesh.count = 0;
      if (lastTick !== -1) powder.reset();
      lastTick = -1;
      lastRound = round;
    }
    if (!playing) return;
    if (tick === lastTick) {
      if (basis !== lastBasis) powder.draw(tick, basis);
      lastBasis = basis;
      return;
    }
    lastBasis = basis;
    lastTick = tick;

    const time = frame.weatherSeconds ?? 0;
    const wind = (windTravel(time) - windTravel(time - .15)) / .15 / RULES.hz;
    for (const actor of frame.actors) {
      if (actor.alpha <= .3 || !snowballFriendlySource(frame.state, actor.id)) continue;
      const player = players.find(player => player.id === actor.id);
      const { step, track, direction, kind } = plant(actor, tick, player, steps.get(actor.id));
      steps.set(actor.id, step);
      if (!track) continue;
      prints.push(track);
      powder.emit(kind, { x: track.x, y: track.y, tick, direction, wind });
    }
    for (const [id, step] of steps) if (step.tick !== tick) steps.delete(id);
    const excess = prints.length - maximumTracks;
    if (excess > 0) prints.splice(0, excess);
    while (prints.length && tick - prints[0]!.tick >= trackLifetime) prints.shift();
    mesh.count = prints.length;
    prints.forEach((print, i) => {
      transform.rotation.y = print.angle;
      transform.scale.set(print.skid ? 6.2 : 1.86, 1, print.skid ? 2.24 : 1.33);
      transform.updateMatrix();
      groundMark(transform.matrix, transform.position, print.x, print.y, ground ? .32 : .075, ground);
      mesh.setMatrixAt(i, transform.matrix);
      opacity.setX(i, Math.min(1, (trackLifetime - tick + print.tick) / 56) * (print.skid ? .46 : .54));
    });
    mesh.instanceMatrix.needsUpdate = opacity.needsUpdate = true;

    powder.draw(tick, basis);
  };
}

export function addSteam(group: Group, chimney: Point, anchor?: Vector3) {
  const cloudCount = 6, lobes = 3;
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 0),
    new MeshBasicMaterial({ toneMapped: false }), cloudCount * lobes);
  const opacity = instances(mesh, cloudCount * lobes);
  mesh.name = "chimney steam";
  mesh.renderOrder = 2;
  group.add(mesh);
  const source = winterPoint(...chimney);
  const center = new Vector3();
  const adjustment = new Vector3();
  const transform = new Object3D();
  const amber = new Color(0xffc9ae), frost = new Color(0xb8d5ff), color = new Color();
  mesh.setColorAt(0, amber);
  mesh.instanceColor!.setUsage(DynamicDrawUsage);
  let lastTime = NaN;
  let lastBasis = STANDARD_CAMERA;
  return ({ weatherSeconds = 0, reduced }: CourtFrame, basis = STANDARD_CAMERA) => {
    mesh.visible = !reduced;
    if (reduced || weatherSeconds === lastTime && basis === lastBasis) return;
    lastTime = weatherSeconds;
    lastBasis = basis;
    center.copy(source);
    if (!basis.standard) adjustPainting(center, anchor?.x ?? source.x, anchor?.z ?? source.z, paintingAdjustment(basis, adjustment));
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
