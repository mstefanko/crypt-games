import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { chromium } from "@playwright/test";
import { roster } from "./layout.mjs";
import { summarizeNavigation } from "./network-summary.mjs";
import { instrumentTextures } from "./texture-probe.mjs";

const [site, output, trace] = process.argv.slice(2);
if (!site || !output) throw Error("Usage: node capture.mjs <staged-site> <evidence-dir>");
await mkdir(output, { recursive: true });
const base = "http://127.0.0.1:48202";
const devices = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  portrait: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true },
  landscape: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true },
};
const network = { offline: false, latency: 40, downloadThroughput: 2_500_000, uploadThroughput: 1_250_000 };
const coldDevices = ["desktop", "portrait", "landscape"];
const cold = Array.from({ length: 5 }, (_, i) =>
  (i % 2 ? [...coldDevices].reverse() : coldDevices).flatMap(device => {
    const modes = [
      { view: "three", transport: "packed" },
      { view: "three", transport: "raw", query: { rigs: "raw" } },
      { view: "classic" },
    ];
    return (i % 2 ? modes.reverse() : modes).map(mode => ({
      ...mode, scene: "village", device, network: true, encoding: "identity", rep: i + 1,
    }));
  })).flat();
const scenarios = [
  ...cold,
  ...["desktop", "portrait", "landscape"].flatMap(device => ["three", "classic"].map(view =>
    ({ scene: "yard", device, view, network: true }))),
  ...["desktop", "portrait"].flatMap(device => ["village", "yard"].map(scene =>
    ({ scene, device, view: "three", network: false }))),
  ...["west", "south"].flatMap(door => ["37", "62"].map(time => ({
    scene: "village", device: "desktop", view: "three", network: false, variant: `jog-${door}-${time}`,
    query: { door, time },
  }))),
  { scene: "village", device: "desktop", view: "three", network: false, variant: "day-south",
    query: { light: "day", door: "south" } },
  { scene: "village", device: "desktop", view: "three", network: false, variant: "roof-fade",
    query: { roof: "fade", door: "south" } },
  { scene: "village", device: "desktop", view: "three", network: false, variant: "roof-closed-dusk",
    query: { roof: "closed" } },
  ...["sw", "nw", "ne", "se"].map(exterior => ({
    scene: "village", device: "desktop", view: "three", network: false, variant: `roof-closed-${exterior}`,
    query: { roof: "closed", exterior, light: "day" },
  })),
  ...["portrait", "landscape"].flatMap(device => ["three", "classic"].map(view => ({
    scene: "village", device, view, network: false, variant: "roof-closed",
    query: { roof: "closed", light: "day" },
  }))),
  { scene: "village", device: "desktop", view: "three", network: false, variant: "plain",
    query: { treatment: "0" } },
  { scene: "village", device: "portrait", view: "classic", network: false, variant: "day-south",
    query: { light: "day", door: "south" } },
];
const chosen = process.env.VILLAGE_CAPTURE_FILTER;
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
const nameOf = scenario => [scenario.scene, scenario.device, scenario.view,
  scenario.variant ?? (scenario.network ? "cold" : "loopback"), scenario.encoding, scenario.transport, scenario.rep].filter(Boolean).join("-");

function embeddedTextureBytes(data) {
  const json = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)).toString());
  return (json.images ?? []).reduce((bytes, image) => bytes +
    (image.bufferView === undefined ? 0 : json.bufferViews[image.bufferView].byteLength), 0);
}

async function transfer(entries, served) {
  const totals = { textureBytes: 0, textureBodyBytes: 0, meshBytes: 0, otherBytes: 0, bodyBytes: 0, transferBytes: 0 };
  const seen = new Set();
  for (const item of served ?? entries) {
    const url = new URL(item.name);
    if (url.origin !== base || !item.encodedBodySize) continue;
    const bytes = item.encodedBodySize;
    totals.transferBytes += item.transferSize;
    totals.bodyBytes += bytes;
    const first = !seen.has(url.pathname);
    seen.add(url.pathname);
    if (/\.(png|webp|jpe?g|avif)$/i.test(url.pathname)) {
      totals.textureBodyBytes += bytes;
      if (first) totals.textureBytes += bytes;
    } else if (/\.glb(?:\.gz)?$/.test(url.pathname)) {
      const data = await readFile(join(site, url.pathname.replace(/^\/village\/rigs\//, "/games/cryptball/assets/diorama/").replace(/\.glb\.gz$/, ".glb")));
      const textures = embeddedTextureBytes(data);
      totals.textureBodyBytes += textures;
      if (first) {
        totals.textureBytes += textures;
        totals.meshBytes += data.length - textures;
      }
    } else if (first) totals.otherBytes += bytes;
  }
  return totals;
}

async function traceResponses(start, end) {
  if (!trace) return;
  const lines = (await readFile(trace, "utf8")).trim().split("\n").filter(Boolean);
  return lines.map(line => JSON.parse(line)).filter(item => item.at >= start && item.at <= end).map(item => ({
    name: new URL(item.path, base).href, encodedBodySize: item.bytes, transferSize: item.bytes,
    serverFinishSinceCaptureStartMs: item.at - start, encoding: item.encoding,
  }));
}

async function estimateWorkerDecode(served, recorded) {
  const known = new Set(recorded.map(entry => new URL(entry.name).pathname));
  const pages = new Set((served ?? []).map(entry => new URL(entry.name).pathname)
    .filter(path => /\/page-\d+\.png$/.test(path) && !known.has(path)));
  let pixels = 0;
  for (const page of pages) {
    const png = await readFile(join(site, page));
    pixels += png.readUInt32BE(16) * png.readUInt32BE(20);
  }
  return { pages: pages.size, rgba8Bytes: pixels * 4 };
}

async function run(scenario, name) {
  const device = devices[scenario.device];
  const context = await browser.newContext({ ...device, serviceWorkers: "block", reducedMotion: "reduce",
    extraHTTPHeaders: { "X-Village-Encoding": scenario.encoding ?? "identity" } });
  const page = await context.newPage();
  const errors = [];
  const networkErrors = [];
  page.on("pageerror", error => errors.push(String(error)));
  page.on("console", message => {
    if (message.type() === "error" && /THREE|WebGL/.test(message.text())) errors.push(message.text());
  });
  page.on("requestfailed", request => networkErrors.push([request.url(), request.failure()?.errorText]));
  await page.addInitScript(instrumentTextures);
  await page.addInitScript(() => performance.setResourceTimingBufferSize(2048));
  await page.addInitScript(({ scene, view }) => {
    if (scene !== "yard") return;
    Date.now = () => Date.parse("2026-12-10T15:00:00Z");
    localStorage.setItem("cryptball-preferences", JSON.stringify({
      renderer: view, snowballOverview: true, music: 0, effects: 0, reducedMotion: true,
    }));
    function check() {
      const game = document.querySelector("#game");
      const court = document.querySelector("canvas:not([data-diorama])");
      if (game?.dataset.menu === "play" && court?.dataset.renderedPlayers === "8" &&
          court.dataset.courtRenderer === view && (view !== "classic" || court.dataset.winterAtlasReady === "true") && !window.yardFirstFrame) {
        window.yardFirstFrame = performance.now();
      }
    }
    new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["data-menu", "data-rendered-players", "data-court-renderer", "data-winter-atlas-ready"] });
  }, scenario);
  const client = await context.newCDPSession(page);
  const requests = new Map(), finished = [];
  await client.send("Network.enable");
  await client.send("Performance.enable");
  client.on("Network.requestWillBeSent", event => {
    if (!event.request.url.startsWith(base + "/")) return;
    requests.set(event.requestId, { url: event.request.url, type: event.type, start: event.timestamp });
  });
  client.on("Network.responseReceived", event => {
    const request = requests.get(event.requestId);
    if (!request) return;
    const headers = Object.fromEntries(Object.entries(event.response.headers)
      .map(([key, value]) => [key.toLowerCase(), value]));
    request.encoding = headers["content-encoding"] ?? "identity";
    request.bodyBytes = Number(headers["content-length"] ?? 0);
    request.status = event.response.status;
  });
  client.on("Network.loadingFinished", event => {
    const request = requests.get(event.requestId);
    if (request) finished.push({ ...request, finish: event.timestamp, wireBytes: event.encodedDataLength });
  });
  await client.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (scenario.network) await client.send("Network.emulateNetworkConditions", network);
  let metrics;
  const started = Date.now();
  try {
    if (scenario.scene === "yard") {
      await page.goto(base + "/games/cryptball/?sport=snowball");
      await page.getByRole("button", { name: "Single player", exact: true }).click({ timeout: 40000 });
      await page.getByRole("button", { name: "Begin", exact: true }).click({ timeout: 40000 });
      if (scenario.device === "portrait") {
        await page.locator("#portrait-continue").click({ timeout: 40000 });
      }
      await page.waitForFunction(() => window.yardFirstFrame && document.querySelector("#game")?.dataset.phase === "play",
        null, { timeout: 40000 });
      const samples = await page.evaluate(async () => {
        const values = [];
        let prior = performance.now();
        for (let i = 0; i < 40; i++) {
          const time = await new Promise(requestAnimationFrame);
          values.push({ frameMs: time - prior, ...window.textureProbe.sample() });
          prior = time;
        }
        return values;
      });
      metrics = await page.evaluate(() => {
        const game = document.querySelector("#game");
        const three = document.querySelector("canvas[data-diorama]");
        return { firstFrameMs: window.yardFirstFrame, canvasCalls: Number(three?.dataset.calls) || null,
          triangles: Number(three?.dataset.triangles) || null, renderer: document.querySelector("canvas:not([data-diorama])").dataset.courtRenderer, ...window.textureProbe.sample() };
      });
      const sorted = samples.map(sample => sample.frameMs).slice(1).sort((a, b) => a - b);
      const drawCalls = samples.map(sample => sample.calls).sort((a, b) => a - b);
      metrics.frameMs = { p50: sorted[19], p95: sorted[37], samples: sorted.length };
      metrics.frameDrawCalls = { p50: drawCalls[20], p95: drawCalls[37] };
    } else {
      const query = new URLSearchParams({ view: scenario.view, collision: "1", ...scenario.query });
      await page.goto(base + "/village/?" + query, { waitUntil: "commit" });
      await page.waitForFunction(() => window.calibration?.ready || window.calibration?.error, null, { timeout: 40000 });
      metrics = await page.evaluate(() => {
        const status = window.calibration;
        if (status.error) throw Error(status.error);
        return { rigTransports: status.rigTransports, firstFrameMs: status.firstFrame, assetReadyMs: status.assetsReady, shaderWaitMs: status.shaderWaitMs,
          renderSubmissionMs: status.renderSubmissionMs, profile: status.profile,
          ...window.textureProbe.sample(), ...status.metrics(),
          visibleLabels: document.querySelectorAll("#labels [data-marker=player]").length,
          thresholds: Object.fromEntries(["west", "south"].map(id => [id, status.auditDoor(id)])) };
      });
      const closed = scenario.query?.roof === "closed";
      if (!scenario.network || scenario.rep === 1) {
        metrics.visibility = await page.evaluate(() => window.calibration.auditVisibility());
        if (closed) {
          assert.ok(Object.values(metrics.visibility.pixels).some(count => count * metrics.visibility.cssAreaPerPixel < 24), "Closed roof must occlude an actor");
          if (scenario.view === "three") {
            metrics.shell = await page.evaluate(() => window.calibration.auditShell());
            assert.ok(metrics.shell.viewportMarginCssPx.every(margin => margin > 8), "Entire roof must fit");
          }
        } else {
          const { pixels, cssAreaPerPixel } = metrics.visibility;
          assert.deepEqual(Object.keys(pixels).sort(), roster.map(({ skin }) => skin).sort());
          assert.ok(Object.values(pixels).every(count => count * cssAreaPerPixel >= 24),
            `Every silhouette must contribute at least 24 CSS px²: ${JSON.stringify(metrics.visibility)}`);
        }
      }
      if (scenario.view === "three") {
        assert.equal(Object.keys(metrics.rigTransports).length, roster.length);
        assert.ok(Object.values(metrics.rigTransports).every(value => value === (scenario.transport ?? "packed")));
        for (const { probes } of Object.values(metrics.thresholds)) {
          assert.ok(probes.every(height => height.clearWidth >= 32 && height.clearWidth <= 40));
        }
      }
    }
    const { metrics: clocks } = await client.send("Performance.getMetrics");
    const navStart = clocks.find(({ name }) => name === "NavigationStart").value;
    const cdp = finished.map(({ start, finish, ...entry }) => {
      const path = new URL(entry.url).pathname;
      const group = path.includes("/village/assets/") ? "kit" :
        /\/(?:diorama|rigs)\/[^/]+\.glb(?:\.gz)?$/.test(path) ? "rigs" : /\.js$/.test(path) ? "js" : "shell";
      return { ...entry, group, startMs: (start - navStart) * 1000, finishMs: (finish - navStart) * 1000 };
    });
    assert.ok(cdp.some(entry => entry.type === "Document" && Math.abs(entry.startMs) < 100));
    const groupsThroughFirstFrame = summarizeNavigation(cdp, base, metrics.firstFrameMs);
    const entries = await page.evaluate(() => performance.getEntriesByType("resource").map(entry => entry.toJSON()));
    assert.ok(entries.length, "Expected Resource Timing entries");
    const served = await traceResponses(started, Date.now());
    if (trace) assert.ok(served.length, "Expected scratch server trace entries");
    if (scenario.encoding === "identity") assert.ok(cdp.every(row => row.encoding === "identity"));
    if (scenario.scene === "village") {
      const rigRows = cdp.filter(row => row.group === "rigs");
      const rigKind = scenario.transport ?? "packed";
      assert.equal(rigRows.length, scenario.view === "three" ? 8 : 0);
      assert.ok(rigRows.every(row => row.status === 200 && row.url.endsWith(rigKind === "packed" ? ".glb.gz" : ".glb")));
      const textures = (served ?? entries).filter(({ name }) => new URL(name).pathname.includes("/textures/"));
      assert.equal(new Set(textures.map(({ name }) => name)).size, textures.length, "Repeated kit texture transfers");
    }
    if ((scenario.network && (scenario.rep === undefined || scenario.rep === 1)) || scenario.variant) {
      await page.screenshot({ path: join(output, name + ".png") });
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(networkErrors, []);
    return { ...scenario, viewport: device.viewport, deviceScaleFactor: device.deviceScaleFactor,
      metrics, transfer: await transfer(entries, served), groupsThroughFirstFrame,
      workerAtlasDecodeEstimate: await estimateWorkerDecode(served, entries),
      cdp, resources: entries, serverResponses: served, networkErrors };
  } catch (error) {
    if (networkErrors.length || errors.length) console.error({ networkErrors, errors });
    throw error;
  } finally {
    await context.close();
  }
}

try {
  for (const scenario of scenarios) {
    const name = nameOf(scenario);
    if (chosen && !name.includes(chosen)) continue;
    try {
      const result = await run(scenario, name);
      await writeFile(join(output, name + ".json"), JSON.stringify({
        browser: browser.version(), latencyProfile: scenario.network ? network : "loopback", ...result,
      }, null, 2) + "\n");
      console.log(name, Math.round(result.metrics.firstFrameMs) + " ms", result.transfer.textureBytes + " texture bytes");
    } catch (error) {
      process.exitCode = 1;
      console.error(basename(name), error);
    }
  }
} finally {
  await browser.close();
}
