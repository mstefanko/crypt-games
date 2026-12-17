import { BUILD } from "../build-identity";
import type { CommandFrame, CryptballSession } from "../sim";
import type { Observation } from "../src/contract";
import { aimHeading, headingVector, RULES } from "../sim/rules";
import { SNOWBALL_CHARGE_TICKS, SNOWBALL_HEALTH, SNOW_CLEARING } from "../sim/modes/snowball/spec";
import { snowballHeightAt, snowballThreat, teamSnowballFlight, type SnowballFlight } from "../sim/modes/snowball/flight";
import { CryptballPresenter } from "../src/presenter";
import { snowballPoseId } from "../src/online/poses";
import { projectCourt, unprojectCourt } from "../src/projection";
import { createSnowballCameraResolver, projectSnowballCourt, snowballScreenDirection, type SnowballCameraValues } from "../src/snowball-camera";
import type { ViewportPoint, ViewportRect } from "../src/viewport";
import type { CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { artPoint, type DioramaStage } from "@onepage/game-runtime-three";

type Cue = ViewportPoint & { angle: number; time?: number };
type ProbePresenter = {
  render: CryptballPresenter["render"];
  stage: { width: number; height: number; camera: { project(x: number, y: number): ViewportPoint; inverse(x: number, y: number): ViewportPoint }; canvas: HTMLCanvasElement };
  view: ViewportRect;
  safeView: ViewportRect;
  exclusions: ViewportRect[];
  following: boolean;
  cameraBasis: CameraBasis;
  winterCovered(point: ViewportPoint): boolean | undefined;
  snowballAimPoint: CryptballPresenter["snowballAimPoint"];
  paintSnowballWarning(cue: Cue): void;
  paintSnowballDuel(cue: Cue): void;
};
type ShotFixture = { target: [number, number]; shooter: [number, number]; cameraAnchor?: [number, number] };
type CaseName = "long" | "short" | "edge-entry" | "visible-at-launch" | "visible" | "blocked" |
  "duel" | "masked" | "covered-duel" | "covered-flight" | "covered-flight-duel" | "simultaneous";
type PositionedFlight = SnowballFlight & { ownerId: string };
const localId = "player-0", rivalId = "player-4";
const secondRivalId = "player-5";
const fixed = 256;
const present = CryptballPresenter.prototype as unknown as ProbePresenter;
const originalRender = present.render;
const originalWarning = present.paintSnowballWarning;
const originalDuel = present.paintSnowballDuel;
let presenter: ProbePresenter;
let observation: Observation;
let warning: Cue | undefined, duel: Cue | undefined;
let session: CryptballSession;
let baseline: ReturnType<CryptballSession["capture"]> | undefined;
let lastCommand: CommandFrame;
let scripted = false;
let forcedMask: ViewportRect | "all" | undefined;
let syncRestore: (preserveOrigin?: boolean) => void;
let pending: Record<string, CommandFrame> | undefined;
let aims: Record<string, number>;
let drawnThree: { stage: DioramaStage; tick: number } | undefined;

function threeStage(stage: DioramaStage, tick: number) {
  drawnThree = { stage, tick };
}

present.paintSnowballWarning = function (cue) {
  warning = { ...cue };
  originalWarning.call(this, cue);
};
present.paintSnowballDuel = function (cue) {
  duel = { ...cue };
  originalDuel.call(this, cue);
};
present.render = function (...args) {
  const actualMasks = this.exclusions;
  if (forcedMask && this.following) this.exclusions = [...actualMasks, forcedMask === "all" ? this.safeView : forcedMask];
  warning = duel = undefined;
  try {
    const result = originalRender.apply(this, args);
    presenter = this;
    observation = args[0];
    return result;
  } finally {
    this.exclusions = actualMasks;
  }
};

const contains = (view: ViewportRect, { x, y }: ViewportPoint) =>
  x >= view.x && x <= view.x + view.width && y >= view.y && y <= view.y + view.height;

function attach(current: CryptballSession, syncHost: (preserveOrigin?: boolean) => void) {
  syncRestore = syncHost;
  session = current;
  const step = session.step.bind(session);
  session.step = command => {
    lastCommand = { ...command };
    if (!scripted) {
      step(command);
      if (!baseline && session.getPhase() === "play") baseline = session.capture();
    } else if (pending) {
      const commands = pending;
      pending = undefined;
      session.stepParticipants(commands);
    }
  };
}

function hp(state: Observation, id: string) {
  return state.snowball?.athletes[id].health ?? state.dodge!.athletes[id].lives;
}

function reset(name: CaseName, fixture?: ShotFixture) {
  if (!baseline) throw Error("Yard has not entered live play");
  scripted = true;
  session.restore(baseline);
  session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  const state = session.capture();
  const duelCase = name === "duel" || name === "covered-duel" || name === "covered-flight-duel";
  const coveredFlight = name === "covered-flight" || name === "covered-flight-duel";
  const local = state.state.players.find(p => p.id === localId)!;
  const rival = state.state.players.find(p => p.id === rivalId)!;
  const lane = name === "blocked" ? -20 : 67;
  const edgeOrigin = presenter.view.width < 300 ? -107 : -157;
  const origins = { short: -133, "edge-entry": edgeOrigin, "visible-at-launch": edgeOrigin, visible: -55, "covered-duel": -40 };
  const x = name in origins ? origins[name as keyof typeof origins] : -229;
  const [targetX, targetY] = fixture?.target ?? (coveredFlight ? [178, -71] : [0, lane]);
  const [shooterX, shooterY] = fixture?.shooter ?? (coveredFlight ? [-55, -71] : [x, name === "covered-duel" ? -71 : lane]);
  const aim = aimHeading(targetX - shooterX, targetY - shooterY);
  Object.assign(local, { x: targetX * fixed, y: targetY * fixed, heading: (aim + 128) % 256, immunityTicks: 0 });
  Object.assign(rival, { x: shooterX * fixed, y: shooterY * fixed, heading: aim });
  aims = { [rivalId]: aim };
  const dx = targetX - shooterX, dy = targetY - shooterY;
  const parking = [-80, 80].flatMap(y => [-190, -140, -90, -40, 10, 60, 110, 160, 210].flatMap(x => {
    const t = Math.max(0, Math.min(1, ((x - shooterX) * dx + (y - shooterY) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - shooterX - t * dx, y - shooterY - t * dy) > 24 ? [{ x, y }] : [];
  }));
  for (const [index, p] of state.state.players.filter(p => p !== local && p !== rival).entries()) {
    const { x, y } = parking[index];
    Object.assign(p, { x: x * fixed, y: y * fixed, immunityTicks: 0 });
    if (name === "simultaneous" && p.id === secondRivalId) {
      if (state.state.dodge && p.team === local.team) throw Error("Second shooter must be an opponent");
      Object.assign(p, { x: 217 * fixed, y: lane * fixed, heading: 128 });
      aims[p.id] = 128;
    }
    if (duelCase) {
      if (state.state.snowball) {
        Object.assign(state.state.snowball.athletes[p.id], {
          health: 0, phase: "empty", eliminatedTick: state.state.tick, ducking: false,
          actionStart: state.state.tick, actionEnd: state.state.tick,
        });
        Object.assign(p, { vx: 0, vy: 0, slideTicks: 0, slideRecovery: 0, charging: false, chargeTicks: 0 });
        state.state.snowball.athletes[localId].hits += SNOWBALL_HEALTH;
      }
      if (state.state.dodge) {
        state.state.dodge.athletes[p.id].lives = 0;
        const dodge = state.state.dodge;
        dodge.balls = dodge.balls.filter(entry => entry.mode.holderId !== p.id);
      }
    }
  }
  forcedMask = name === "masked" ? "all" : undefined;
  session.restore(state);
  syncRestore();
}

async function step(commands: Record<string, CommandFrame> = {}) {
  const next = session.getTick() + 1;
  pending = commands;
  for (let i = 0; i < 120 && (pending || observation.tick !== next); ++i) await nextFrame();
  if (pending || observation.tick !== next) throw Error(`Yard stopped presenting simulation ticks (wanted ${next}, saw ${observation.tick})`);
  return read();
}

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
async function settle() {
  for (let i = 0; i < 4; i++) await nextFrame();
}

async function prepare(name: CaseName, fixture?: ShotFixture) {
  reset(name, fixture);
  if (fixture?.cameraAnchor) {
    // Establish a legal prior follow origin, then let the real dead zone retain
    // it when positioning the stationary target. No camera values are overridden.
    const checkpoint = session.capture();
    const anchor = session.capture();
    const local = anchor.state.players.find(player => player.id === localId)!;
    [local.x, local.y] = fixture.cameraAnchor.map(value => value * fixed);
    session.restore(anchor);
    syncRestore();
    await settle();
    session.restore(checkpoint);
    syncRestore(true);
  }
  await settle();
}

function read() {
  const { sportId, tick, players, snowball, dodge } = observation;
  const { cameraBasis, safeView, view, exclusions, stage, following } = presenter;
  const p = players.find(p => p.id === observation.controlledId)!;
  const rival = players.find(p => p.id === rivalId)!;
  const project = (x: number, y: number, lift = 0) => projectSnowballCourt(cameraBasis, x / fixed, y / fixed, sportId, lift);
  const feet = project(p.x, p.y);
  const origin = project(rival.x, rival.y);
  const shots: PositionedFlight[] = snowball ? snowball.shots.map(shot => ({
    ...shot, age: Math.max(0, observation.snowballAges?.[snowballPoseId(shot)] ?? tick - shot.spawnTick), duration: shot.expiresTick - shot.spawnTick,
    launch: shot.launchX === undefined ? undefined : { x: shot.launchX, y: shot.launchY! },
  })) : dodge!.balls.flatMap(ball => ball.mode.state === "hostile-flight" && ball.mode.passerId
    ? [{ ...teamSnowballFlight(ball.physical,
      Math.max(0, observation.snowballAges?.[`ball:${ball.id}`] ?? tick - ball.mode.releaseTick),
      { x: ball.mode.lastX, y: ball.mode.lastY }), ownerId: ball.mode.passerId }] : []);
  const defense = snowball ? snowball.athletes[p.id] : {
    ducking: dodge!.athletes[p.id].ducking, invulnerableUntil: tick + p.immunityTicks,
  };
  const bounds = stage.canvas.getBoundingClientRect();
  const asClient = ({ x, y }: ViewportPoint) => {
    const point = stage.camera.project(x, y);
    return { x: bounds.left + point.x * bounds.width / stage.width,
      y: bounds.top + point.y * bounds.height / stage.height };
  };
  const authority = session.observe();
  const delta = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;
  const bearingError = (cue: Cue, point: ViewportPoint) =>
    delta(cue.angle, Math.atan2(point.y - cue.y, point.x - cue.x));
  const rivalPoseCenter = { x: origin.x, y: origin.y - 18 };
  return {
    tick, authorityTick: session.getTick(), sportId, dpr: devicePixelRatio, following, view, safeView, exclusions, forcedMask,
    local: { id: p.id, x: p.x, y: p.y, hp: hp(authority, p.id), heading: p.heading, screen: asClient(feet) },
    rival: {
      id: rival.id, x: rival.x, y: rival.y, heading: rival.heading, point: origin,
      screen: asClient(origin), footInside: contains(view, origin),
      standingPoseIntersects: origin.x + 18 >= view.x && origin.x - 18 <= view.x + view.width &&
        origin.y + 12 >= view.y && origin.y - 48 <= view.y + view.height,
      coveredFoot: cameraBasis.standard ? !!presenter.winterCovered(origin) : null,
    },
    warning: warning && { ...warning, screen: asClient(warning), shooterFootErrorDegrees: bearingError(warning, origin) },
    duel: duel && { ...duel, screen: asClient(duel), standingRivalCenterErrorDegrees: bearingError(duel, rivalPoseCenter) },
    shots: shots.filter(shot => shot.ownerId !== p.id).map(shot => {
      const lift = snowballHeightAt(shot.z, shot.duration, shot.age) / fixed;
      const point = project(shot.x, shot.y, lift);
      const threat = snowballThreat(shot, p, 30, undefined, defense.ducking);
      const eligible = threat && !(defense.ducking && threat.shelter) &&
        tick + Math.max(1, Math.ceil(threat.ticks)) >= defense.invulnerableUntil;
      const inside = contains(safeView, point);
      return { ownerId: shot.ownerId, age: shot.age, x: shot.x, y: shot.y, lift, inside,
        point, screen: asClient(point), groundAnchor: asClient(project(shot.x, shot.y)),
        insetFromSafeEdge: Math.min(point.x - safeView.x, safeView.x + safeView.width - point.x,
          point.y - safeView.y, safeView.y + safeView.height - point.y),
        coveredCenterProxy: cameraBasis.standard ? !!presenter.winterCovered(point) : null,
        forecastEligible: !!(following && !inside && eligible), forecast: threat?.ticks,
        warningErrorDegrees: warning && bearingError(warning, point),
        duelToProjectileErrorDegrees: duel && bearingError(duel, point) };
    }),
  };
}

function projection() {
  const { stage, cameraBasis, view } = presenter;
  const rect = stage.canvas.getBoundingClientRect();
  const { sportId, controlledId, players } = observation;
  const player = players.find(p => p.id === controlledId)!;
  const points = [{ x: 0, y: 0 }, ...SNOW_CLEARING, { x: 55, y: 60 }, { x: -103, y: 51 }, { x: 94, y: -40 }];
  const three = drawnThree?.tick === observation.tick ? drawnThree.stage : undefined;
  const threeRect = three?.renderer.domElement.getBoundingClientRect();
  return points.map(world => {
    const projected = projectSnowballCourt(cameraBasis, world.x, world.y, sportId);
    const pixelInStage = stage.camera.project(projected.x, projected.y);
    const screen = {
      x: rect.left + pixelInStage.x / stage.width * rect.width,
      y: rect.top + pixelInStage.y / stage.height * rect.height,
    };
    const inverse = (p: ViewportPoint) => stage.camera.inverse((p.x - rect.left) * stage.width / rect.width,
      (p.y - rect.top) * stage.height / rect.height);
    const exact = inverse(screen);
    const pixel = inverse({ x: Math.round(screen.x), y: Math.round(screen.y) });
    const worldAt = (p: ViewportPoint) => {
      const art = cameraBasis.ground(p.x, p.y);
      return unprojectCourt(art.x, art.y, sportId);
    };
    const continuous = worldAt(exact), rounded = worldAt(pixel);
    const snapped = worldAt(presenter.snowballAimPoint(pixel));
    const dx = snapped.x - player.x / fixed, dy = snapped.y - player.y / fixed;
    const heading = aimHeading(dx, dy), direction = headingVector(heading);
    const angle = Math.atan2(direction.x * dy - direction.y * dx, direction.x * dx + direction.y * dy);
    const registration = three && threeRect ? [0, 18].map(lift => {
      const art = projectCourt(world.x, world.y, sportId);
      const ndc = artPoint(art.x, art.y, lift).project(three.camera);
      const threeCss = {
        x: threeRect.left + (ndc.x + 1) * threeRect.width / 2,
        y: threeRect.top + (1 - ndc.y) * threeRect.height / 2,
      };
      const lifted = projectSnowballCourt(cameraBasis, world.x, world.y, sportId, lift);
      const pixi = stage.camera.project(lifted.x, lifted.y);
      const pixiCss = { x: rect.left + pixi.x * rect.width / stage.width, y: rect.top + pixi.y * rect.height / stage.height };
      const threeLogical = inverse(threeCss);
      const recovered = worldAt({ x: threeLogical.x + projected.x - lifted.x, y: threeLogical.y + projected.y - lifted.y });
      return { lift, threeCss, pixiCss, recovered,
        cssError: Math.hypot(threeCss.x - pixiCss.x, threeCss.y - pixiCss.y),
        worldError: Math.hypot(recovered.x - world.x, recovered.y - world.y) };
    }) : undefined;
    return { world, screen, inFrame: contains(view, projected), heading,
      continuousError: Math.hypot(continuous.x - world.x, continuous.y - world.y),
      cssPixelError: Math.hypot(rounded.x - world.x, rounded.y - world.y),
      snapDistance: Math.hypot(snapped.x - rounded.x, snapped.y - rounded.y),
      headingErrorDegrees: Math.abs(angle * 180 / Math.PI), registration };
  });
}

function throwCommand(i: number) {
  return Object.fromEntries(Object.entries(aims).map(([id, aim]) => [id,
    i === 0 ? { strikePressed: true, strikeHeld: true, aim } :
    i < SNOWBALL_CHARGE_TICKS ? { strikeHeld: true, aim } :
    i === SNOWBALL_CHARGE_TICKS ? { strikeReleased: true, aim } : {}]));
}

async function tape(stopAtCue?: { from: number; through: number }) {
  const initial = read();
  const rows = [initial];
  for (let i = 0; i < 112; i++) {
    const row = await step(throwCommand(i));
    rows.push(row);
    if (stopAtCue && (row.tick >= stopAtCue.through || row.tick >= stopAtCue.from && row.warning)) break;
    if (row.local.hp < initial.local.hp ||
        (!row.shots.length && rows.some(frame => frame.shots.length))) break;
  }
  return rows;
}

function mock(values: SnowballCameraValues, lead: boolean, sport: "snowball" | "snowball-teams") {
  const { basis, zoom } = createSnowballCameraResolver()(values);
  const width = innerWidth, height = innerHeight;
  const athlete = { x: 18, y: 25 };
  const scale = 1.16 * zoom;
  const viewport = { width: width / scale, height: height / scale };
  const world = [{ x: -300, y: -116 }, { x: -272, y: -144 }, { x: 272, y: -144 }, { x: 300, y: -116 },
    { x: 300, y: 116 }, { x: 272, y: 144 }, { x: -272, y: 144 }, { x: -300, y: 116 }];
  const project = (p: ViewportPoint) => projectSnowballCourt(basis, p.x, p.y, sport);
  const hull = world.map(project);
  const foot = project(athlete);
  const targets = [{ x: 155, y: 38 }, { x: 245, y: 18 }, { x: -175, y: 40 }, { x: 70, y: -95 }];
  const focus = project(targets[0]);
  function offset(axis: "x" | "y", extent: number) {
    const min = Math.min(...hull.map(p => p[axis])) - 44;
    const max = Math.max(...hull.map(p => p[axis])) + 44;
    const shift = lead ? Math.max(-extent * .24, Math.min(extent * .24, (focus[axis] - foot[axis]) * .55)) : 0;
    return max - min < extent ? (min + max - extent) / 2 :
      Math.max(min, Math.min(max - extent, foot[axis] + shift - extent / 2));
  }
  const origin = { x: offset("x", viewport.width), y: offset("y", viewport.height) };
  const css = (p: ViewportPoint) => ({ x: (p.x - origin.x) * scale, y: (p.y - origin.y) * scale });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.body.replaceChildren(canvas);
  Object.assign(document.body.style, { margin: "0", display: "block", background: "#101628", padding: "0" });
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#11182a";
  ctx.fillRect(0, 0, width, height);
  ctx.beginPath();
  for (const p of hull.map(css)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.fillStyle = "#829ab5";
  ctx.fill();
  ctx.strokeStyle = "#dbe9f2";
  ctx.stroke();
  const from = css(foot);
  const samples = targets.map((target, i) => {
    const p = css(project(target));
    const inFrame = p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height;
    const art = basis.ground(origin.x + p.x / scale, origin.y + p.y / scale);
    const recovered = unprojectCourt(art.x, art.y, sport);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(p.x, p.y);
    ctx.strokeStyle = i === 0 ? "#fff3a7" : "#405571";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, 2 * Math.PI);
    ctx.fillStyle = i === 0 ? "#fff3a7" : "#263a56";
    ctx.fill();
    ctx.font = "bold 14px monospace";
    ctx.fillText(String(i + 1), p.x + 11, p.y - 6);
    return { target, screen: p, inFrame, continuousError: Math.hypot(recovered.x - target.x, recovered.y - target.y) };
  });
  ctx.beginPath();
  ctx.arc(from.x, from.y, 9, 0, 2 * Math.PI);
  ctx.fillStyle = "#17374e";
  ctx.fill();
  return { origin, values, lead, scale, athlete: from, samples };
}

function headingForVector(x: number, y: number) {
  const p = observation.players.find(p => p.id === observation.controlledId);
  const direction = snowballScreenDirection(presenter.cameraBasis, x, y, observation.sportId, p);
  return aimHeading(direction.x, direction.y);
}

export const portrait = { attach, reset, prepare, settle, read, projection, tape, mock, headingForVector, threeStage,
  checkpoint: () => baseline,
  block: ({ x, y }: ViewportPoint) => { forcedMask = { x: x - 20, y: y - 20, width: 40, height: 40 }; },
  build: BUILD, revision: import.meta.env.VITE_CRYPTBALL_REVISION, hz: RULES.hz,
  command: () => lastCommand,
};
declare global { var __portrait: typeof portrait; }
globalThis.__portrait = portrait;
if (!location.search.includes("portrait-mock")) void import("../src/main");
