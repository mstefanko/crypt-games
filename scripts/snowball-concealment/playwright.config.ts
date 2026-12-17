import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const evidence = process.env.SNOWBALL_CONCEALMENT_EVIDENCE!;
const cwd = fileURLToPath(new URL("../../", import.meta.url));
const baseURL = "http://127.0.0.1:48249/games/cryptball/";
export default defineConfig({
  testDir: "../../apps/cryptball/tests",
  testMatch: "snowball-concealment.spec.ts",
  workers: 1,
  timeout: 90_000,
  outputDir: join(evidence, "playwright-results"),
  use: {
    baseURL,
    screenshot: "only-on-failure",
    launchOptions: {
      args: ["--use-gl=angle", `--use-angle=${process.platform === "darwin" ? "metal" : "swiftshader"}`, "--enable-webgl"],
    },
  },
  webServer: [
    { command: "node scripts/snowball-concealment/serve.mjs", url: baseURL, cwd, reuseExistingServer: false },
    { command: "node scripts/snowball-concealment/serve.mjs online", url: "http://127.0.0.1:48250/healthz", cwd, reuseExistingServer: false },
  ],
});
