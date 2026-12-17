import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { instrumentTextures } from "./texture-probe.mjs";
import { roster } from "./layout.mjs";

const browser = await chromium.launch({ channel: "chrome", args: ["--disable-background-networking"] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3,
    hasTouch: true, isMobile: true });
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  await page.addInitScript(instrumentTextures);
  await page.goto("http://127.0.0.1:48202/village/?collision=1");
  async function read(mode, profile) {
    await page.waitForFunction(({ mode, profile }) => window.calibration?.error ||
      (window.calibration?.ready && window.calibration.mode === mode && window.calibration.profile === profile),
    { mode, profile });
    const sample = await page.evaluate(() => {
      if (window.calibration.error) throw Error(window.calibration.error);
      return { ...window.calibration.metrics(), ...window.textureProbe.sample() };
    });
    return sample;
  }
  function allocation({ currentGpuTextureBytes, currentGpuTextures, currentDecodeBytes }) {
    return { currentGpuTextureBytes, currentGpuTextures, currentDecodeBytes };
  }
  async function checkSilhouettes(mode) {
    const result = await page.evaluate(() => {
      const status = window.calibration;
      const normal = status.auditVisibility();
      const negative = status.auditVisibility({ hidden: "keeper", offscreen: "knight" });
      const canvas = document.querySelector("#scene");
      canvas.style.transform = "translateX(200vw)";
      try {
        return { normal, negative, outsideViewport: status.auditVisibility() };
      } finally {
        canvas.style.transform = "";
      }
    });
    console.log(`visibility-${mode}`, JSON.stringify(result));
    const { normal, negative, outsideViewport } = result;
    assert.deepEqual(Object.keys(normal.pixels).sort(), roster.map(({ skin }) => skin).sort());
    assert.ok(Object.values(normal.pixels).every(pixels => pixels * normal.cssAreaPerPixel >= 24));
    assert.equal(negative.pixels.knight, 0);
    assert.equal(negative.pixels.keeper, 0);
    assert.ok(negative.pixels.pilot * negative.cssAreaPerPixel >= 24);
    assert.equal(outsideViewport.viewportPixels, 0);
    assert.ok(Object.values(outsideViewport.pixels).every(pixels => pixels === 0));
  }
  const startup = await read("three", "mobile");
  const first = allocation(startup);
  await checkSilhouettes("three");
  const shell = await page.evaluate(() => window.calibration.auditShell());
  console.log("roof-and-corners", JSON.stringify(shell));
  assert.ok(shell.samples > 4000 && shell.missingTileSamples === 0);
  assert.ok(shell.minWallToTiles > 2 && shell.minTrimToTiles > 2 && shell.minSupportToTiles > 1);
  assert.ok(shell.minSupportOverlap > .2 && shell.maxSupportOverlap < 1.4);
  assert.ok(shell.overhang.every(overhang => overhang >= 8 && overhang <= 11));
  assert.ok(Math.max(...shell.overhang) - Math.min(...shell.overhang) < 1);
  assert.equal(shell.cornerSeals.length, 4);
  assert.ok(shell.wallTopSamples > 100);
  assert.ok(shell.cornerSeals.every(corner => corner.hits === corner.samples && corner.joins === corner.joinSamples));
  assert.ok(first.currentGpuTextures > 0 && first.currentGpuTextureBytes > 0);
  console.log("initial-mobile", JSON.stringify(first));
  for (const door of ["west", "south"]) {
    const result = await page.evaluate(id => ({
      mesh: window.calibration.auditDoor(id), jog: window.calibration.auditCrossing(id),
    }), door);
    console.log(door, JSON.stringify(result));
    const { mesh, jog } = result;
    assert.ok(mesh.nativeWidth < 32);
    for (const [index, edge] of mesh.meshDepth.entries()) {
      const overlayEdge = mesh.overlayInset + (index === 0 ? -1 : 1) * mesh.overlayDepth / 2;
      assert.ok(Math.abs(edge - overlayEdge) < .02);
    }
    for (const { clearWidth, bounds } of mesh.probes) {
      assert.ok(clearWidth >= 32 && clearWidth <= 40);
      assert.ok(bounds.every(edge => Math.abs(Math.abs(edge) - mesh.overlayWidth / 2) <= 1.25));
    }
    for (const { bounds } of mesh.depth) {
      assert.equal(bounds.length, 2);
      assert.ok(bounds[0] < -2 && bounds[1] > 2);
      assert.ok(bounds.every(edge => Math.abs(edge - mesh.overlayInset) <= mesh.overlayDepth / 2 + .125));
    }
    assert.ok(jog.minimumSeparation > 0);
    for (const rig of jog.measures) {
      assert.ok(rig.maxHeight < mesh.probes.at(-1).y);
      assert.ok(rig.samplesAtWall > 0 && rig.clearanceAtWall > 0);
      assert.ok(rig.bootTravel[1] - rig.bootTravel[0] > 2);
    }
  }
  const profileControl = page.locator('select[name="profile"]');
  const viewControl = page.locator('select[name="view"]');
  for (let cycle = 1; cycle <= 5; cycle++) {
    await page.evaluate(() => { window.retiredGl = document.querySelector("#scene").getContext("webgl2"); });
    await profileControl.selectOption("full");
    const full = allocation(await read("three", "full"));
    await page.waitForFunction(() => window.retiredGl.isContextLost());
    assert.equal(full.currentGpuTextures, first.currentGpuTextures);
    assert.ok(full.currentGpuTextureBytes > first.currentGpuTextureBytes);
    await page.evaluate(() => { window.retiredGl = document.querySelector("#scene").getContext("webgl2"); });
    await viewControl.selectOption("classic");
    const classic = allocation(await read("classic", "full"));
    if (cycle === 1) await checkSilhouettes("classic");
    await page.waitForFunction(() => window.retiredGl.isContextLost());
    assert.equal(classic.currentGpuTextures, 0);
    assert.equal(classic.currentGpuTextureBytes, 0);
    assert.ok(classic.currentDecodeBytes < first.currentDecodeBytes);
    await profileControl.selectOption("mobile");
    await read("classic", "mobile");
    await viewControl.selectOption("three");
    const mobile = allocation(await read("three", "mobile"));
    assert.deepEqual(mobile, first);
    console.log(`cycle-${cycle}`, JSON.stringify({ full, classic, mobile }));
  }
  assert.deepEqual(errors, []);
  await page.close();

  for (const fallback of ["no-stream-api", "bad-packed-file"]) {
    const fallbackPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const paths = [];
    fallbackPage.on("request", request => paths.push(new URL(request.url()).pathname));
    if (fallback === "no-stream-api") {
      await fallbackPage.addInitScript(() => { window.DecompressionStream = undefined; });
    } else {
      await fallbackPage.route("**/village/rigs/knight.glb.gz", route => route.fulfill({ body: "invalid gzip" }));
    }
    await fallbackPage.goto("http://127.0.0.1:48202/village/");
    await fallbackPage.waitForFunction(() => window.calibration?.ready || window.calibration?.error);
    const { error, rigTransports } = await fallbackPage.evaluate(() => ({ error: window.calibration.error, rigTransports: window.calibration.rigTransports }));
    assert.equal(error, undefined);
    assert.deepEqual(rigTransports, Object.fromEntries(roster.map(({ skin }) =>
      [skin, fallback === "no-stream-api" || skin === "knight" ? "raw" : "packed"])));
    const rigPaths = paths.filter(path => /\.glb(?:\.gz)?$/.test(path) && !path.startsWith("/village/assets/"));
    assert.equal(rigPaths.length, fallback === "no-stream-api" ? 8 : 9);
    console.log(fallback, JSON.stringify({ rigTransports, rigPaths }));
    await fallbackPage.close();
  }
} finally {
  await browser.close();
}
