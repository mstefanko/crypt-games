import { loadCourtPaint } from "./court-paint";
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

export const createCourt: CreateCourt = async (canvas, sport, signal) => {
  const winter = isSnowballSport(sport);
  // Download first. A cancelled loading screen should never occupy a GL context.
  const [vista, paint, roster] = await Promise.all([
    loadVista(winter, signal), loadCourtPaint(sport, signal), winter ? loadRoster(signal) : undefined,
  ]);
  signal?.throwIfAborted();
  const stage = new DioramaStage(canvas, { antialias: true, alpha: false });
  const { scene, renderer } = stage;
  // Three reports shader link failures through its diagnostic hook rather
  // than throwing. A missing draw must not leave an invisible player on court.
  renderer.debug.onShaderError = (gl, program) => {
    throw new Error(gl.getProgramInfoLog(program) || "Court shader failed to link");
  };
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    stage.dispose();
  };
  try {
    const placeVista = addVista(scene, vista, winter);
    addCourtLights(scene, winter);
    const poses = new Map<string, PoseBounds>();
    const scenery = "snow" in paint ? createWinter(scene, poses, paint) : createArena(scene, sport, paint);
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
        placeVista(view);
        const dropped = athletes(frame, view.basis);
        scenery(frame, view);
        stage.render(view, width, height);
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
