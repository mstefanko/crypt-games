import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const port = Number(process.env.SNOWBALL_TRIAL_SELECTION_PORT ?? 48218);
const baseURL = `http://127.0.0.1:${port}/games/cryptball/`;
const cwd = fileURLToPath(new URL("../../", import.meta.url));
const evidence = process.env.SNOWBALL_TRIAL_SELECTION_EVIDENCE;
export default defineConfig({
  testDir: "../../apps/cryptball/tests",
  testMatch: "snowball-trial-selection.spec.ts",
  workers: 1,
  timeout: 90_000,
  outputDir: evidence ? join(evidence, "playwright-results") : "results",
  use: {
    baseURL,
    screenshot: "only-on-failure",
    launchOptions: {
      args: ["--use-gl=angle", `--use-angle=${process.platform === "darwin" ? "metal" : "swiftshader"}`, "--enable-webgl"],
    },
  },
  webServer: [
    { command: "node scripts/snowball-trial-selection/serve.mjs", url: baseURL, cwd, reuseExistingServer: false },
    {
      command: "node scripts/snowball-trial-selection/serve.mjs online",
      url: `http://127.0.0.1:${port + 1}/healthz`,
      cwd,
      reuseExistingServer: false,
    },
  ],
});
