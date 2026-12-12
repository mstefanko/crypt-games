import { DirectionalLight, HemisphereLight } from "three";
import { addVista, loadVista } from "./vista";
import { DioramaStage } from "@onepage/game-runtime-three";
import { isSnowballSport } from "../../sim/sports-spec";
import type { CreateCourt } from "./types";
import { createAthletes } from "./athletes";
import { createWinter } from "./winter";
import { createArena } from "./arena";

export const createCourt: CreateCourt = async (canvas, sport, signal) => {
  const winter = isSnowballSport(sport);
  // Download first. A cancelled loading screen should never occupy a GL context.
  const vista = await loadVista(winter, signal);
  signal?.throwIfAborted();
  const stage = new DioramaStage(canvas);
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
    const sun = new DirectionalLight(0xffebc7, 1.8);
    sun.position.set(-4, 8, 3);
    scene.add(sun, new HemisphereLight(0xfff9ff, 0xadbde5, 2));
    const scenery = winter ? createWinter(scene) : createArena(scene, sport);
    const athletes = await createAthletes(scene, signal);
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
        scenery(frame);
        athletes(frame);
        stage.render(view, width, height);
        const { calls, triangles } = renderer.info.render;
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
