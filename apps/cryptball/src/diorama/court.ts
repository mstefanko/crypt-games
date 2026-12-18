import { isHighlandMap } from "../../sim/modes/snowball/maps/types";
import { YARD_MAP } from "../../sim/modes/snowball/maps";
import { observedSnowballMap } from "../snowball-map-view";
import { loadCourtPaint, loadWinterPaint } from "./court-paint";
import { LodgeKit } from "./lodge-kit";
import { lodgeLayout, OPEN_YARD_MAP_ID } from "../snowball-lodge-layout";
import { addCourtLights } from "./lighting";
import { addVista, loadVista } from "./vista";
import { DioramaStage } from "@onepage/game-runtime-three";
import { isSnowballSport } from "../../sim/sports-spec";
import type { CreateCourt } from "./types";
import { createAthletes } from "./athletes";
import { loadRoster } from "./alpine-roster";
import type { PoseBounds } from "./pose-bounds";
import { createWinter } from "./winter";
import { createArena } from "./arena";
import { createTrialScene } from "./trial-scene";

export const createCourt: CreateCourt = async (canvas, sport, signal, map = YARD_MAP) => {
  const winter = isSnowballSport(sport);
  // Download first. A cancelled loading screen should never occupy a GL context.
  const lodge = winter && !!lodgeLayout(map);
  const timber = isHighlandMap(map.identity.id);
  const useCourtPaint = !winter || map === YARD_MAP || map.identity.id === OPEN_YARD_MAP_ID;
  const painting = lodge ? loadWinterPaint(signal, false) : useCourtPaint ? loadCourtPaint(sport, signal) : undefined;
  const resources = Promise.all([loadVista(winter, signal), painting, winter ? loadRoster(signal) : undefined]);
  // Wait for the optional kit even if a shared dependency fails, so it can be retired.
  const [common, trial] = await Promise.allSettled([resources, lodge ? LodgeKit.load(signal, timber) : undefined]);
  const kit = trial.status === "fulfilled" ? trial.value : undefined;
  let stage: DioramaStage;
  try {
    if (common.status === "rejected") throw common.reason;
    signal?.throwIfAborted();
    stage = new DioramaStage(canvas, { antialias: true, alpha: false });
  } catch (error) {
    kit?.dispose();
    throw error;
  }
  const [vista, paint, roster] = common.value;
  if (lodge) {
    stage.renderer.localClippingEnabled = true;
    canvas.dataset.lodgeArt = kit && (!timber || kit.has("stall")) ? "ready" : "fallback";
  }
  const { scene, renderer } = stage;
  // Three reports shader link failures through its diagnostic hook rather
  // than throwing. A missing draw must not leave an invisible player on court.
  renderer.debug.onShaderError = (gl, program) => {
    throw new Error(gl.getProgramInfoLog(program) || "Court shader failed to link");
  };
  let disposed = false;
  let trialScene: ReturnType<typeof createTrialScene> | undefined;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try { trialScene?.dispose(); } finally {
      try { stage.dispose(); } finally { kit?.dispose(); }
    }
  };
  try {
    const placeVista = addVista(scene, vista, winter, map);
    addCourtLights(scene, winter);
    const poses = new Map<string, PoseBounds>();
    const scenery = winter ? createWinter(scene, poses, paint && "snow" in paint ? paint : undefined, map, kit)
      : createArena(scene, sport, paint && "floor" in paint ? paint : undefined);
    const athletes = await createAthletes(scene, signal, winter ? poses : undefined, roster);
    signal?.throwIfAborted();
    await roster?.upload(renderer, signal);
    signal?.throwIfAborted();
    // Submit all program variants while the surface is still detached.
    // Disposing on cancellation also releases any pending compile checks.
    signal?.addEventListener("abort", dispose, { once: true });
    try {
      await renderer.compileAsync(scene, stage.camera);
    } finally {
      signal?.removeEventListener("abort", dispose);
    }
    signal?.throwIfAborted();
    if (renderer.getContext().isContextLost()) throw Error("Lost court context during startup");
    return {
      draw(frame, view, width, height) {
        if (disposed || frame.state.sportId !== sport || renderer.getContext().isContextLost()) {
          throw Error("Court surface is no longer available");
        }
        if (winter && observedSnowballMap(frame.state) !== map) throw Error("Court map changed");
        let dropped = 0;
        const controlled = view.trial && frame.state.players.find(player => player.id === frame.state.controlledId);
        if (view.trial && controlled) {
          trialScene ??= createTrialScene(renderer, sport, map);
          trialScene.draw(frame, view.trial, controlled, width, height);
        } else {
          placeVista(view);
          dropped = athletes(frame, view.basis);
          scenery(frame, view);
          stage.render(view, width, height);
        }
        const { calls, triangles } = renderer.info.render;
        if (dropped !== Number(canvas.dataset.dropped)) canvas.dataset.dropped = String(dropped);
        if (calls !== Number(canvas.dataset.calls)) canvas.dataset.calls = String(calls);
        if (triangles !== Number(canvas.dataset.triangles)) canvas.dataset.triangles = String(triangles);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
};
