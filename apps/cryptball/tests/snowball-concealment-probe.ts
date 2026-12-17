import type { CryptballEvent, CryptballSession, Observation } from "../sim/contract";
import type { CourtFrame } from "../src/diorama/types";
import { snowballPoseId } from "../src/online/poses";
import { CryptballPresenter } from "../src/presenter";
import { scriptConcealment, stageConcealment } from "./snowball-concealment-fixtures";

type Cue = { x: number; y: number; angle: number };
type InstrumentedPresenter = {
  render: CryptballPresenter["render"];
  paintSnowballWarning(cue: Cue): void;
  stage: { canvas: HTMLCanvasElement };
  clips: Map<string, { sprite: { visible: boolean } }>;
  labels: Map<string, { visible: boolean }>;
  winterBodies: readonly unknown[];
};
const proto = CryptballPresenter.prototype as unknown as InstrumentedPresenter;
const render = proto.render, paintWarning = proto.paintSnowballWarning;
let view: Observation;
let presenter: InstrumentedPresenter;
let three: CourtFrame | undefined;
let warning: Cue | undefined;
let session: CryptballSession;
let baseline: ReturnType<CryptballSession["capture"]> | undefined;
let syncHost: (events: CryptballEvent[]) => readonly CryptballEvent[];
let ids: ReturnType<typeof stageConcealment>;
let script: ReturnType<typeof scriptConcealment>;
let accepted: CryptballEvent[] = [];
let received: CryptballEvent[] = [];

proto.render = function (...args) {
  presenter = this;
  view = args[0];
  warning = undefined;
  return render.apply(this, args);
};
proto.paintSnowballWarning = function (cue) {
  warning = { ...cue };
  paintWarning.call(this, cue);
};

const ready = () => !!baseline;
async function settle() {
  for (let i = 0; i < 4; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}

function attach(current: CryptballSession, refresh: typeof syncHost) {
  session = current;
  syncHost = refresh;
  baseline = undefined;
  three = undefined;
  const step = current.step.bind(current);
  current.step = command => {
    if (baseline) return;
    step(command);
    if (session.getPhase() === "play" && session.observe().dodge?.subphase !== "countdown")
      baseline = session.capture();
  };
}

function stage(viewer: readonly [number, number], runner: readonly [number, number]) {
  if (!baseline) throw Error("Concealment session has not reached play");
  session.restore(baseline);
  ids = stageConcealment(session, viewer, runner);
  accepted = [];
  received = [];
  script = scriptConcealment(session, events => {
    received.push(...events);
    accepted.push(...syncHost(events));
  });
  syncHost([]);
}

const splat = (event: CryptballEvent) => event.coverId === "stove";
const hits = (id: string) => (event: CryptballEvent) => event.playerId === id &&
  (event.type === "snowball-hit" || event.type === "dodge-ding");

async function action(name: "start" | "blocked" | "hidden" | "packed" | "flank" | "clear" | "return" | "reverse-blocked" | "hidden-flight") {
  if (name === "start") stage([-169, -43], [-151, -43]);
  if (name === "blocked") {
    script.move(ids.runner, [-121, -43]);
    script.fireAt(ids.runner, [-69, -32], 0, splat);
  }
  if (name === "hidden")
    for (const point of [[-121, -7], [-65, -7], [-65, -32]] as const) script.move(ids.runner, point);
  if (name === "packed") {
    script.step({ [ids.runner]: { pack: true } });
    for (let t = 0; t < 35; t++) script.step();
  }
  if (name === "flank") {
    for (const point of [[-55, 16], [-55, 39], [-55, 71]] as const) script.move(ids.runner, point);
    for (const point of [[-168, 44], [-120, 44], [-120, 71]] as const) script.move(ids.viewer, point);
  }
  if (name === "clear") script.fireAt(ids.runner, [-120, 71], 0, hits(ids.viewer));
  if (name === "return") {
    for (let t = 0; t < 55; t++) script.step();
    script.fireAt(ids.viewer, [-55, 71], 0, hits(ids.runner));
  }
  if (name === "hidden-flight") {
    stage([-160, -44], [-65, -32]);
    script.fireAt(ids.runner, [-25, -32], 0, event => event.playerId === ids.runner &&
      (event.type === "snowball-throw" || event.type === "dodge-throw"));
  }
  if (name === "reverse-blocked") {
    stage([-65, -32], [-121, -43]);
    script.fireAt(ids.viewer, [-121, -43], 0, splat);
  }
  await settle();
  return sample();
}

function sample() {
  const state = session.observe();
  const canvas = presenter.stage.canvas;
  const runnerShot = state.snowball?.shots.find(shot => shot.ownerId === ids.runner);
  const runnerBall = state.dodge?.balls.find(ball => !ball.retired &&
    ball.mode.state === "hostile-flight" && ball.mode.passerId === ids.runner);
  const runnerProjectile = runnerShot ? snowballPoseId(runnerShot) : runnerBall?.id;
  return {
    ids, tick: state.tick, viewTick: view.tick, arm: !!state.snowballConcealment,
    mode: state.sportId, modeSummary: document.querySelector("#mode-hud")?.textContent, map: state.snowballMap,
    renderer: canvas.dataset.courtRenderer, camera: canvas.dataset.cameraPreset,
    duel: canvas.dataset.snowballDuel, warning,
    classicActors: [...presenter.clips].filter(([, clip]) => clip.sprite.visible).map(([id]) => id),
    labels: [...presenter.labels].filter(([id, label]) => label.visible && id.startsWith("player-name.")).map(([id]) => id),
    balls: JSON.parse(canvas.dataset.ballPositions ?? "[]") as { id: string; x: number; y: number; holder: string | null }[],
    bodies: presenter.winterBodies.length,
    runnerProjectile: runnerProjectile ? { id: runnerProjectile, x: runnerShot?.x ?? runnerBall!.physical.x,
      y: runnerShot?.y ?? runnerBall!.physical.y } : undefined,
    threeProjectiles: three?.state.tick === view.tick ? three.balls.filter(ball => !ball.holderId).map(ball => ball.id) : undefined,
    threeActors: three?.state.tick === view.tick ? three.actors.map(actor => actor.id) : undefined,
    threeHolders: three?.state.tick === view.tick ? three.balls.map(ball => ball.holderId) : undefined,
    authority: state.players.map(p => ({ id: p.id, x: p.x, y: p.y,
      hp: state.snowball?.athletes[p.id].health ?? state.dodge?.athletes[p.id].lives })),
    visible: view.players.map(p => p.id),
    accepted: [...accepted], received: [...received],
  };
}

const probe = {
  action, attach, ready, sample, settle,
  three(frame: CourtFrame) { three = frame; },
};

declare global {
  var __concealment: typeof probe;
}
globalThis.__concealment = probe;
void import("../src/main");
