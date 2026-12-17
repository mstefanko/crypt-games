// Run against an isolated Cryptball server with local trial opt-in enabled.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const url = process.env.LODGE_CAPTURE_URL ?? "http://127.0.0.1:48208/games/cryptball/";
const output = process.env.LODGE_CAPTURE_OUTPUT;
if (!output) throw Error("Set LODGE_CAPTURE_OUTPUT to an evidence directory");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  args: ["--use-gl=angle", `--use-angle=${process.platform === "darwin" ? "metal" : "swiftshader"}`, "--enable-webgl"],
});
const profiles = [
  { name: "desktop", viewport: { width: 1280, height: 800 } },
  { name: "portrait", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  { name: "landscape", viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
];
const maps = [["Yard", "yard"], ["Expanded Yard", "open-yard"], ["Lantern Lodge", "lantern-lodge"]];
const renderers = ["classic", "three"];
const results = [];
const errors = [];
const fixedTime = "2026-12-17T12:00:00.000Z";
const routeCapture = process.env.LODGE_CAPTURE_ROUTE === "1";

async function doorRoute(page, key, renderer) {
  const progress = [];
  const hud = page.locator("canvas:not([data-diorama])");
  // Run default keyboard movement from the pinned eight-seat Royale start.
  // Each mark is beyond the corresponding jamb envelope.
  const legs = [
    ["KeyW", "playerY", -124], ["KeyD", "playerX", -79, "rear-loop"],
    ["KeyA", "playerX", -160], ["KeyS", "playerY", -83, "near-wall-impact"],
    ["KeyS", "playerY", -44],
    ["KeyD", "playerX", -119, "west-enter"], ["KeyA", "playerX", -154, "west-exit"],
    ["KeyD", "playerX", -119, "west-reenter"], ["KeyS", "playerY", -10],
    ["KeyD", "playerX", -55], ["KeyS", "playerY", 24, "south-exit"],
    ["KeyW", "playerY", -10, "south-reenter"],
  ];
  for (const [direction, axis, target, mark] of legs) {
    await page.keyboard.down(direction);
    try {
      await page.waitForFunction(({ direction, axis, target }) => {
        const value = Number(document.querySelector("#game").dataset[axis]) / 256;
        return ["KeyD", "KeyS"].includes(direction) ? value >= target : value <= target;
      }, { direction, axis, target }, { timeout: 3200 });
    } finally {
      await page.keyboard.up(direction);
    }
    progress.push(await page.evaluate(({ mark, target }) => {
      const { playerX, playerY, tick } = document.querySelector("#game").dataset;
      return { mark, target, x: Number(playerX) / 256, y: Number(playerY) / 256, tick: Number(tick) };
    }, { mark, target }));
    if (mark === "rear-loop" && renderer === "three") {
      for (const preset of ["Tactical", "Cinematic", "Isometric"]) {
        await page.keyboard.press("v");
        await expect(hud).toHaveAttribute("data-camera-preset", preset);
      }
      await page.screenshot({ path: join(output, `${key}-rear-loop-isometric.png`) });
      await page.keyboard.press("v");
      await expect(hud).toHaveAttribute("data-camera-preset", "Standard");
    } else if (mark === "near-wall-impact") {
      const p = await hud.evaluate(canvas => {
        const rect = canvas.getBoundingClientRect();
        const y = Number(document.querySelector("#game").dataset.playerY) / 256;
        const artY = 221 + y * 190 / 188;
        return { x: rect.right - 80, y: rect.top + (artY - Number(canvas.dataset.cameraY)) * Number(canvas.dataset.cameraScale) };
      });
      await page.mouse.move(p.x, p.y);
      await page.keyboard.press("j");
      await expect(hud).toHaveAttribute("data-lodge-impact", /lodge\/west-north/, { timeout: 2500 });
      progress.push({ impact: JSON.parse(await hud.getAttribute("data-lodge-impact")) });
    }
    if (mark) await page.screenshot({ path: join(output, `${key}-${mark}.png`) });
  }
  return progress;
}

async function run(profile, map, renderer, teams, missing = "") {
  const [label, id] = map;
  const { name, ...options } = profile;
  const key = `${id}-${renderer}-${name}-${teams ? "teams" : "royale"}${missing ? "-" + missing : ""}`;
  if (process.env.LODGE_CAPTURE_FILTER && !new RegExp(process.env.LODGE_CAPTURE_FILTER).test(key)) return;
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(fixedTime));
  const requests = new Set();
  const responses = [];
  const cdp = await context.newCDPSession(page);
  let lodgeRequests = 0;
  page.on("request", request => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.includes("/assets/snowball-village/")) {
      requests.add(pathname.split("snowball-village/")[1]);
      lodgeRequests++;
    }
  });
  page.on("response", response => {
    const path = new URL(response.url()).pathname.split("/assets/snowball-village/")[1];
    if (path) responses.push(response.request().sizes().then(({ responseBodySize }) =>
      ({ path, bytes: responseBodySize, status: response.status() })));
  });
  page.on("pageerror", error => errors.push(`${key}: ${error.message}`));
  if (missing === "fallback") await page.route("**/snowball-village/**", route => route.abort());
  if (missing === "partial") {
    await page.route("**/snowball-village/mobile/textures/sRGB-98547ca83888307e.webp", route => route.abort());
  }
  await page.addInitScript(({ portrait }) => {
    localStorage.setItem("cryptball-preferences", JSON.stringify({
      snowballOverview: false, snowballTeamFollow: true,
      snowballCamera: portrait ? "Standard" : "Isometric", music: 0, effects: 0,
    }));
  }, { portrait: name === "portrait" || routeCapture });
  const hud = page.locator("canvas:not([data-diorama])");
  const world = page.locator("canvas[data-diorama]");
  const button = name => page.getByRole("button", { name, exact: true });
  try {
    await page.goto(`${url}?sport=snowball&renderer=${renderer}&snowballTrial=1`);
    await button("Single player").click();
    assert.equal(requests.size, 0, "setup must not request Lodge art");
    if (teams) await button("Teams").click();
    await page.getByRole("radio", { name: label, exact: true }).check();
    const started = Date.now();
    await button("Begin").click();
    if (name === "portrait") await page.locator("#portrait-continue").click({ timeout: 15000 });
    await expect(page.locator("#game")).toHaveAttribute("data-phase", "play", { timeout: 30000 });
    await expect(hud).toHaveAttribute("data-court-renderer", renderer, { timeout: 18000 });
    const follow = name === "portrait" || name === "landscape" && !teams;
    await expect(hud).toHaveAttribute("data-camera-mode", follow ? "follow" : "overview");
    await expect(hud).toHaveAttribute("data-rendered-players", "8");
    if (id === "lantern-lodge") {
      await expect(renderer === "three" ? world : hud).toHaveAttribute("data-lodge-art", missing ? "fallback" : "ready");
      if (renderer === "classic") assert.ok([...requests].every(path => !path.endsWith(".glb")));
    } else assert.equal(requests.size, 0, "Yard and Expanded Yard must not request Lodge art");
    const elapsedIncludingPlayStartMs = Date.now() - started;
    const data = await page.evaluate(() => {
      const hud = document.querySelector("canvas:not([data-diorama])");
      const world = document.querySelector("canvas[data-diorama]");
      const game = document.querySelector("#game");
      return { canvas: { ...hud.dataset }, three: world && { ...world.dataset },
        backing: world && [world.width, world.height], tick: game.dataset.tick,
      };
    });
    data.lodgeTransfer = await Promise.all(responses);
    data.jsHeap = await cdp.send("Runtime.getHeapUsage");
    await page.screenshot({ path: join(output, key + ".png") });
    const intervals = await page.evaluate(async () => {
      const waits = [];
      let previous = await new Promise(requestAnimationFrame);
      for (let i = 0; i < 30; i++) {
        const now = await new Promise(requestAnimationFrame);
        waits.push(now - previous);
        previous = now;
      }
      return waits;
    });
    const sorted = intervals.toSorted((a, b) => a - b);
    data.animationFrameMs = { median: sorted[15], p95: sorted[28], max: sorted[29], samples: intervals };
    if (routeCapture) data.route = await doorRoute(page, key, renderer);
    if (!routeCapture && renderer === "three" && id === "lantern-lodge" && name === "desktop" && !teams && !missing) {
      for (let cycle = 1; cycle <= 2; cycle++) {
        await world.evaluate(surface => surface.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
        await expect(hud).toHaveAttribute("data-court-renderer", "classic");
        await expect(hud).toHaveAttribute("data-lodge-art", "ready");
        await expect(world).toHaveCount(0);
        await button("Retry 3D").click();
        await expect(hud).toHaveAttribute("data-court-renderer", "three", { timeout: 18000 });
        await expect(world).toHaveCount(1);
        await expect(world).toHaveAttribute("data-lodge-art", "ready");
      }
      data.contextRecoveryCycles = 2;
      await page.keyboard.press("Escape");
      await button("Title").click();
      await expect(hud).not.toHaveAttribute("data-lodge-art");
      await expect(world).toHaveCount(0);
      await button("Single player").click();
      await expect(page.getByRole("radio", { name: "Yard", exact: true })).toBeChecked();
      const beforeYard = lodgeRequests;
      await button("Begin").click();
      await expect(hud).toHaveAttribute("data-court-renderer", "three", { timeout: 18000 });
      await expect(world).not.toHaveAttribute("data-lodge-art");
      assert.equal(lodgeRequests, beforeYard);
      data.returnedToYard = true;
    }
    const result = { key, elapsedIncludingPlayStartMs, requests: [...requests], ...data };
    results.push(result);
    console.log(key, JSON.stringify({ tick: data.tick, renderer, calls: data.three?.calls,
      triangles: data.three?.triangles, requests: requests.size }));
  } finally {
    await context.close();
  }
}

try {
  for (const renderer of renderers) {
    if (routeCapture) {
      await run(profiles[0], maps[2], renderer, false);
      continue;
    }
    await run(profiles[0], maps[0], renderer, false);
    for (const profile of profiles) {
      await run(profile, maps[1], renderer, false);
      for (const teams of [false, true]) await run(profile, maps[2], renderer, teams);
    }
    await run(profiles[0], maps[2], renderer, false, "fallback");
    await run(profiles[0], maps[2], renderer, false, "partial");
  }
} finally {
  await browser.close();
  await writeFile(join(output, "game-captures.json"), JSON.stringify({
    browser: browser.version(), fixedTime, seed: (Date.parse(fixedTime) ^ 0xc7ba11) >>> 0, results, errors,
  }, null, 2) + "\n");
}
assert.deepEqual(errors, []);
