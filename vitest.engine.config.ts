import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    maxWorkers: 2,
    projects: [
      {
        test: {
          name: "engine-headless",
          environment: "node",
          include: [
            "packages/game-simulation/src/aabb-mover.test.ts",
            "packages/game-simulation/src/ballistics.test.ts",
            "packages/game-simulation/src/circle-geometry.test.ts",
            "packages/game-simulation/src/fixed-flight.test.ts",
            "packages/game-simulation/src/rng.test.ts",
            "packages/game-simulation/src/tick-deadline.test.ts",
          ],
        },
      },
      {
        test: {
          name: "engine-presentation",
          environment: "node",
          include: [
            "packages/game-runtime/src/presentation/camera.test.ts",
            "packages/game-runtime/src/presentation/isometric.test.ts",
            "packages/game-runtime/src/presentation/sprites.test.ts",
            "packages/game-runtime/src/presentation/viewport.test.ts",
          ],
        },
      },
      {
        test: {
          name: "engine-browser",
          environment: "node",
          include: [
            "packages/game-runtime/src/action-map.test.ts",
            "packages/game-runtime/src/browser-input.test.ts",
            "packages/game-runtime/src/pixi/camera.test.ts",
            "packages/game-runtime/src/presentation/cues.test.ts",
            "packages/game-runtime/src/presentation/effects.test.ts",
            "packages/game-runtime/src/presentation/standalone-camera.test.ts",
          ],
        },
      },
    ],
  },
});
