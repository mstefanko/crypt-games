import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "../../apps/cryptball/tests",
  testMatch: "snowball-map-view.spec.ts",
  outputDir: process.env.MAP_VIEW_TEST_OUTPUT ?? "../../.local-game-tests/snowball-map-view",
  workers: 1,
  timeout: 120_000,
  use: {
    baseURL: "http://127.0.0.1:48207/games/cryptball/",
    headless: true,
    screenshot: "only-on-failure",
    launchOptions: {
      args: ["--use-gl=angle", `--use-angle=${process.env.CRYPTBALL_ANGLE ?? (process.platform === "darwin" ? "metal" : "swiftshader")}`, "--enable-webgl"],
    },
  },
  webServer: {
    command: "node scripts/snowball-map-view/serve.mjs",
    url: "http://127.0.0.1:48207/games/cryptball/",
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
