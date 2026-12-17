import { build } from "esbuild";
import { chromium, devices } from "playwright";
import { mkdtemp, readFile } from "node:fs/promises";
import { cpus, platform, release } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { denseNavigationDocument } from "./fixtures.ts";

if (!process.env.TMPDIR) throw Error("Set TMPDIR to your scratch directory");
const scratch = await mkdtemp(join(process.env.TMPDIR, "snowball-navigation-"));
const outfile = join(scratch, "benchmark.mjs");
await build({
  entryPoints: ["scripts/snowball-navigation/benchmark.ts"],
  bundle: true,
  outfile,
  platform: "browser",
  format: "iife",
  logLevel: "warning",
  plugins: [{
    name: "benchmark-map-overlay",
    setup(builder) {
      builder.onLoad({ filter: /snowball\/maps\/index\.ts$/ }, async ({ path }) => {
        const source = await readFile(path, "utf8");
        const original = "compileSnowballMap(EXPANDED_YARD_DOCUMENT)";
        if (!source.includes(original)) throw Error("Benchmark registry replacement failed");
        return {
          loader: "ts",
          contents: source.replace(original, `compileSnowballMap(${JSON.stringify({ ...denseNavigationDocument, id: "expanded-yard" })})`),
        };
      });
    },
  }],
});

const hardware = { cpu: cpus()[0].model, platform: platform(), release: release() };
const report = { hardware };
if (process.argv.includes("--mobile")) {
  const rate = 4;
  const browser = await chromium.launch({ headless: true });
  try {
    const device = "iPhone 13";
    const page = await browser.newPage(devices[device]);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    await page.addScriptTag({ path: outfile });
    report.profile = { device, chromium: browser.version(), cpuThrottle: rate, emulated: true };
    report.result = await page.evaluate(() => globalThis.runSnowballNavigationBenchmark());
  } finally {
    await browser.close();
  }
} else {
  await import(pathToFileURL(outfile).href);
  report.profile = { node: process.version, emulated: false };
  report.result = globalThis.runSnowballNavigationBenchmark();
}
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
