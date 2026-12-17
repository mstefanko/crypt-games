import { artPoint, type DioramaStage } from "@onepage/game-runtime-three";
import type { CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { BUILD } from "../build-identity";
import { getSnowballMap, type SnowballMapId } from "../sim/modes/snowball/maps";
import { snowballHeightAt, teamSnowballFlight, type SnowballFlight } from "../sim/modes/snowball/flight";
import { SNOWBALL_CHARGE_TICKS } from "../sim/modes/snowball/spec";
import { aimHeading, FIXED } from "../sim/rules";
import type { CommandFrame, CryptballSession, Observation, SportId } from "../sim";
import { Graphics, type Container } from "@onepage/game-runtime/pixi";
import type { WinterArena } from "../src/winter-arena";
import { CryptballPresenter } from "../src/presenter";
import { projectCourt, unprojectCourt } from "../src/projection";
import { projectSnowballCourt, snowballScreenDirection } from "../src/snowball-camera";
import { footprintAim } from "../src/snowball-visuals";
import type { ViewportPoint, ViewportRect } from "../src/viewport";

type Cue = ViewportPoint & { angle: number; time: number };
type MeasuredPresenter = {
  render: CryptballPresenter["render"];
  winter?: WinterArena;
  actors: Container;
  replaceWinter(map: ReturnType<typeof getSnowballMap>): void;
  paintSnowballWarning(cue: Cue): void;
  stage: {
    width: number; height: number; canvas: HTMLCanvasElement;
    camera: { project(x: number, y: number): ViewportPoint; inverse(x: number, y: number): ViewportPoint };
  };
  cameraBasis: CameraBasis;
  following: boolean;
  view: ViewportRect;
  safeView: ViewportRect;
  exclusions: readonly ViewportRect[];
  winterBodies: Parameters<typeof footprintAim>[1];
};
type TapeFixture = { target: [number, number]; shooter: [number, number]; anchor?: [number, number]; knockout?: boolean; stopAtWarning?: boolean };
const prototype = CryptballPresenter.prototype as unknown as MeasuredPresenter;
const originalRender = prototype.render;
const originalWarning = prototype.paintSnowballWarning;
let presenter: MeasuredPresenter;
let observation: Observation;
let warning: Cue | undefined;
let three: { stage: DioramaStage; tick: number } | undefined;
const drawnStages: WeakRef<DioramaStage>[] = [];
let disposedStages = 0;
const arenas: { arena: WeakRef<WinterArena>; backdrop: WeakRef<Container>; weather: WeakRef<Container>;
  actors: WeakRef<Container>[]; contexts: WeakRef<Graphics["context"]>[] }[] = [];
const sessions: WeakRef<CryptballSession>[] = [];
const originalReplaceWinter = prototype.replaceWinter;
prototype.replaceWinter = function (map) {
  const oldActors = new Set(this.actors.children);
  originalReplaceWinter.call(this, map);
  const arena = this.winter!;
  const actors = this.actors.children.filter(child => !oldActors.has(child));
  const contexts: WeakRef<Graphics["context"]>[] = [];
  function collect(node: Container) {
    if (node instanceof Graphics) contexts.push(new WeakRef(node.context));
    node.children.forEach(collect);
  }
  [arena.backdrop, arena.weather, ...actors].forEach(collect);
  arenas.push({ arena: new WeakRef(arena), backdrop: new WeakRef(arena.backdrop), weather: new WeakRef(arena.weather),
    actors: actors.map(child => new WeakRef(child)), contexts });
};
let session: CryptballSession;
let baseline: ReturnType<CryptballSession["capture"]> | undefined;
let command: CommandFrame;
let pending: Record<string, CommandFrame> | undefined;
let scripted = false;
let syncHost: (preserveOrigin?: boolean) => void;
let shooterId: string;
let heading: number;

prototype.render = function (...args) {
  presenter = this;
  observation = args[0];
  warning = undefined;
  return originalRender.apply(this, args);
};
prototype.paintSnowballWarning = function (cue) {
  warning = { ...cue };
  originalWarning.call(this, cue);
};

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
async function settle() {
  for (let i = 0; i < 4; i++) await nextFrame();
}

function attach(current: CryptballSession, sync: typeof syncHost) {
  sessions.push(new WeakRef(current));
  session = current;
  syncHost = sync;
  baseline = pending = undefined;
  scripted = false;
  three = undefined;
  const step = current.step.bind(current);
  current.step = input => {
    command = { ...input };
    if (!scripted) {
      step(input);
      if (!baseline && session.getPhase() === "play" && session.observe().dodge?.subphase !== "countdown")
        baseline = session.capture();
    } else if (pending) {
      const commands = pending;
      pending = undefined;
      current.stepParticipants(commands);
    }
  };
}

function freeze() {
  if (!baseline) throw Error("Session has not reached play");
  scripted = true;
  session.restore(baseline);
  session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  syncHost();
}

const contains = (r: ViewportRect, p: ViewportPoint) =>
  p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

function measurements() {
  const { stage, cameraBasis: basis, safeView } = presenter;
  const { sportId, controlledId } = observation;
  const player = observation.players.find(p => p.id === controlledId)!;
  const map = observation.snowballMap ? getSnowballMap(observation.snowballMap.id as SnowballMapId) : undefined;
  const rect = stage.canvas.getBoundingClientRect();
  const css = (point: ViewportPoint) => {
    const p = stage.camera.project(point.x, point.y);
    return { x: rect.left + p.x * rect.width / stage.width, y: rect.top + p.y * rect.height / stage.height };
  };
  const inverse = (p: ViewportPoint) => stage.camera.inverse((p.x - rect.left) * stage.width / rect.width,
    (p.y - rect.top) * stage.height / rect.height);
  const unproject = (p: ViewportPoint) => {
    const art = basis.ground(p.x, p.y);
    return unprojectCourt(art.x, art.y, sportId, map);
  };
  const points = [{ x: 0, y: 0 }, { x: 55, y: 60 }, { x: -55, y: 60 }, { x: 30, y: -40 },
    ...(map?.identity.id === "expanded-yard" ? [272, 317].map(x => ({ x, y: 20 })) : []),
    ...(map?.boundary.map(p => ({ x: p.x / FIXED, y: p.y / FIXED })) ?? [])];
  const actual = three?.tick === observation.tick && three.stage.renderer.domElement.isConnected ? three.stage : undefined;
  const actualRect = actual?.renderer.domElement.getBoundingClientRect();
  return {
    renderer: stage.canvas.dataset.courtRenderer, preset: stage.canvas.dataset.cameraPreset, sportId, map: map?.identity,
    tick: observation.tick, view: { ...presenter.view }, safeView: { ...safeView }, following: presenter.following,
    local: { x: player.x / FIXED, y: player.y / FIXED },
    points: points.map(world => {
      const projected = projectSnowballCourt(basis, world.x, world.y, sportId, 0, map);
      const screen = css(projected);
      const recovered = unproject(inverse(screen));
      const rounded = inverse({ x: Math.round(screen.x), y: Math.round(screen.y) });
      const roundedWorld = unproject(rounded);
      const aim = unproject(footprintAim(rounded, presenter.winterBodies));
      const registration = actual && actualRect ? [0, 18].map(lift => {
        const foot = projectCourt(world.x, world.y, sportId, map);
        const ndc = artPoint(foot.x, foot.y, lift).project(actual.camera);
        const pixi = css(projectSnowballCourt(basis, world.x, world.y, sportId, lift, map));
        return Math.hypot(actualRect.left + (ndc.x + 1) * actualRect.width / 2 - pixi.x,
          actualRect.top + (1 - ndc.y) * actualRect.height / 2 - pixi.y);
      }) : undefined;
      return { world, screen, inside: contains(safeView, projected),
        continuous: Math.hypot(world.x - recovered.x, world.y - recovered.y),
        rounded: Math.hypot(world.x - roundedWorld.x, world.y - roundedWorld.y),
        aim: aimHeading(aim.x - player.x / FIXED, aim.y - player.y / FIXED), registration };
    }),
  };
}

function vectorHeading(x: number, y: number) {
  const p = observation.players.find(p => p.id === observation.controlledId);
  const dir = snowballScreenDirection(presenter.cameraBasis, x, y, observation.sportId, p, getSnowballMap(probe.mapId));
  return aimHeading(dir.x, dir.y);
}

async function step(commands: Record<string, CommandFrame> = {}) {
  const next = session.getTick() + 1;
  pending = commands;
  for (let i = 0; i < 120 && (pending || observation.tick !== next); i++) await nextFrame();
  if (pending || observation.tick !== next) throw Error(`Expected presented tick ${next}, saw ${observation.tick}`);
}

function sampleShot() {
  const { tick, controlledId, sportId } = observation;
  const authority = session.observe();
  const map = getSnowballMap(probe.mapId);
  let flight: SnowballFlight | undefined;
  if (observation.snowball) {
    const shot = observation.snowball.shots.find(shot => shot.ownerId === shooterId);
    if (shot) flight = { ...shot, age: tick - shot.spawnTick, duration: shot.expiresTick - shot.spawnTick };
  } else {
    const ball = observation.dodge?.balls.find(b => b.mode.state === "hostile-flight" && b.mode.passerId === shooterId);
    if (ball) flight = teamSnowballFlight(ball.physical, tick - ball.mode.releaseTick, { x: ball.mode.lastX, y: ball.mode.lastY });
  }
  const center = flight && projectSnowballCourt(presenter.cameraBasis, flight.x / FIXED, flight.y / FIXED,
    sportId, snowballHeightAt(flight.z, flight.duration, flight.age) / FIXED, map);
  const health = authority.snowball?.athletes[controlledId].health ?? authority.dodge!.athletes[controlledId].lives;
  return { tick, health, center, outside: !!center && !contains(presenter.safeView, center), warning,
    insideSafe: !warning || contains(presenter.safeView, warning),
    overlapsHud: !!warning && presenter.exclusions.some(rect => contains(rect, warning!)) };
}

async function tape(fixture: TapeFixture) {
  freeze();
  const checkpoint = session.capture();
  const { state } = checkpoint;
  const target = state.players.find(p => p.id === state.controlledId)!;
  const shooter = state.players.find(p => p.id === "player-4")!;
  shooterId = shooter.id;
  [target.x, target.y] = fixture.target.map(value => value * FIXED);
  [shooter.x, shooter.y] = fixture.shooter.map(value => value * FIXED);
  target.immunityTicks = 0;
  if (state.snowball) state.snowball.athletes[target.id].invulnerableUntil = 0;
  if (fixture.knockout && state.dodge) state.dodge.athletes[target.id].lives = 1;
  const spare = state.players.filter(p => p !== target && p !== shooter);
  spare.forEach((p, i) => { p.x = (-195 + i * 65) * FIXED; p.y = -7 * FIXED; });
  heading = aimHeading(target.x - shooter.x, target.y - shooter.y);
  shooter.heading = heading;
  session.restore(checkpoint);
  if (fixture.anchor) {
    const anchor = session.capture();
    const local = anchor.state.players.find(p => p.id === target.id)!;
    [local.x, local.y] = fixture.anchor.map(value => value * FIXED);
    session.restore(anchor);
    syncHost();
    await settle();
    session.restore(checkpoint);
  }
  syncHost(!!fixture.anchor);
  await settle();
  const rows = [sampleShot()];
  for (let i = 0; i < 106; i++) {
    const input = i === 0 ? { strikePressed: true, strikeHeld: true, aim: heading }
      : i < SNOWBALL_CHARGE_TICKS ? { strikeHeld: true, aim: heading }
        : i === SNOWBALL_CHARGE_TICKS ? { strikeReleased: true, aim: heading } : {};
    await step({ [shooterId]: input });
    const row = sampleShot();
    rows.push(row);
    if (fixture.stopAtWarning && row.warning || row.health < rows[0]!.health ||
        !row.center && rows.some(sample => sample.center)) break;
  }
  return rows;
}

async function vault() {
  freeze();
  const checkpoint = session.capture();
  const p = checkpoint.state.players.find(p => p.id === checkpoint.state.controlledId)!;
  const bank = getSnowballMap("c-lite").vaults[0]!;
  p.x = bank.rect.x + bank.rect.width / 2;
  p.y = bank.rect.y - 9 * FIXED;
  session.restore(checkpoint);
  syncHost();
  await settle();
  await step({ [p.id]: { slide: true, moveY: 1 } });
  const started = session.observe().players.find(player => player.id === p.id)!.traverse;
  const positions = [];
  for (let i = 0; i < 10; ++i) {
    await step();
    positions.push(session.observe().players.find(player => player.id === p.id)!.y / FIXED);
  }
  return { started, positions, id: bank.id };
}

const probe = {
  mapId: (new URLSearchParams(location.search).get("map-view") ?? "yard") as SnowballMapId,
  switchTo: undefined as undefined | ((sport: SportId, map: SnowballMapId) => Promise<void>),
  attach, freeze, settle, measurements, vectorHeading, tape, vault,
  threeStage(stage: DioramaStage, tick: number) {
    if (three?.stage !== stage) {
      drawnStages.push(new WeakRef(stage));
      const dispose = stage.dispose.bind(stage);
      stage.dispose = () => {
        disposedStages++;
        dispose();
      };
    }
    three = { stage, tick };
  },
  retained() {
    const retired = arenas.slice(0, -1);
    const retainedLayers = retired.flatMap(({ backdrop, weather, actors }) => [backdrop, weather, ...actors])
      .flatMap(ref => { const layer = ref.deref(); return layer ? [layer] : []; });
    return {
      arenasCreated: arenas.length,
      retiredArenas: retired.filter(entry => entry.arena.deref()).length,
      retiredLayers: retainedLayers.length,
      retiredLayersAlive: retainedLayers.filter(layer => !layer.destroyed).length,
      retiredContextsAlive: retired.flatMap(entry => entry.contexts).filter(ref => ref.deref()?.destroyed === false).length,
      retiredSessions: sessions.slice(0, -1).filter(ref => ref.deref()).length,
    };
  },
  stages() {
    const retained = drawnStages.flatMap(ref => {
      const stage = ref.deref();
      return stage ? [stage] : [];
    });
    return { drawn: drawnStages.length, disposed: disposedStages, retained: retained.length,
      live: retained.filter(stage => !stage.renderer.getContext().isContextLost()).length };
  },
  async knockout() {
    const rows = await tape({ target: [0, 114], shooter: [-249, 114], knockout: true });
    const read = () => ({
      players: Number(presenter.stage.canvas.dataset.renderedPlayers),
      lives: presenter.stage.canvas.dataset.dodgeLives,
      position: session.observe().players.find(p => p.id === observation.controlledId)!,
      tick: session.getTick(),
    });
    const fall = read();
    for (let i = 0; i < 7; i++) await step();
    return { health: rows.at(-1)?.health, fall, after: read() };
  },
  command: () => command, baseline: () => baseline, build: BUILD,
};
declare global { var __mapView: typeof probe; }
globalThis.__mapView = probe;
void import("../src/main");
