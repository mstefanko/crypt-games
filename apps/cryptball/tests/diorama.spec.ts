import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import { sportPlayerCount } from "../sim/sports-spec";
import { aimHeading, projectCourt } from "../src/projection";

const hud = "canvas:not([data-diorama])";
const world = "canvas[data-diorama]";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const ticks = async (page: Page) => Number(await page.locator("#game").getAttribute("data-tick"));

async function playing(page: Page, after = 0) {
  await expect.poll(async () => {
    const resume = button(page, "Resume");
    if (await resume.isVisible()) await resume.click();
    return await page.locator("#game").getAttribute("data-phase") === "play" && await ticks(page) > after;
  }, { timeout: 25000 }).toBe(true);
}

async function begin(page: Page, teams = false) {
  await button(page, "Single player").click();
  if (teams) await button(page, "Teams").click();
  await button(page, "Begin").click();
  await playing(page);
}

async function registered(page: Page) {
  await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "three", { timeout: 15000 });
  await expect(page.locator(world)).toBeVisible();
  await expect.poll(() => page.evaluate(([hud, world]) => {
    const overlay = document.querySelector<HTMLCanvasElement>(hud)!;
    const court = document.querySelector<HTMLCanvasElement>(world)!;
    const a = overlay.getBoundingClientRect(), b = court.getBoundingClientRect();
    const requestedScale = Math.max(1, Math.min(2,
      parseFloat(overlay.style.width) * devicePixelRatio / overlay.width,
      parseFloat(overlay.style.height) * devicePixelRatio / overlay.height));
    const scale = Math.min(requestedScale, 1280 / overlay.width, 960 / overlay.height);
    const wants = [Math.round(overlay.width * scale), Math.round(overlay.height * scale)];
    return {
      css: a.width > 0 && a.height > 0 && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height,
      backing: court.width === wants[0] && court.height === wants[1],
      pointer: getComputedStyle(court).pointerEvents,
      filtering: getComputedStyle(court).imageRendering,
      opaque: court.getContext("webgl2")?.getContextAttributes()?.alpha === false,
      rendered: Number(court.dataset.triangles) > 100 && Number(court.dataset.calls) > 1,
    };
  }, [hud, world])).toEqual({ css: true, backing: true, pointer: "none", filtering: "auto", opaque: true, rendered: true });
  await clearColor(page, [0, 0, 0, 0]);
}

async function clearColor(page: Page, rgba: number[]) {
  await expect.poll(() => page.locator(hud).evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext("webgl2")!;
    return Array.from(gl.getParameter(gl.COLOR_CLEAR_VALUE) as Float32Array, channel => Math.round(channel * 255));
  })).toEqual(rgba);
}

async function clearComposite(page: Page) {
  const style = "#game > :not(#stage) { visibility: hidden !important; }";
  const composite = await page.screenshot({ style, scale: "css" });
  const worldOnly = await page.screenshot({ style: style + hud + " { visibility: hidden !important; }", scale: "css" });
  const samples = await page.evaluate(async images => {
    const pixels = async (png: string) => {
      const blob = await (await fetch("data:image/png;base64," + png)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return [0.06, 0.10, 0.90, 0.94].flatMap(x => [0.06, 0.10, 0.90, 0.94].map(y =>
        Array.from(ctx.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data)));
    };
    return await Promise.all(images.map(pixels));
  }, [composite.toString("base64"), worldOnly.toString("base64")]);
  const [overlay, court] = samples;
  expect(new Set(court.map(pixel => pixel.join(","))).size).toBeGreaterThan(1);
  for (const [i, pixel] of court.entries()) {
    expect(Math.max(...overlay[i].map((value, channel) => Math.abs(value - pixel[channel])))).toBeLessThanOrEqual(1);
  }
}

async function aimAcrossCourt(page: Page) {
  const game = page.locator("#game");
  const player = await game.evaluate(el => ({
    x: Number(el.dataset.playerX) / 256,
    y: Number(el.dataset.playerY) / 256,
  }));
  const dx = player.x < 0 ? 64 : -64;
  const point = projectCourt(player.x + dx, player.y, "snowball");
  const target = await page.locator(hud).evaluate((canvas, point) => {
    const rect = canvas.getBoundingClientRect();
    const scale = Number(canvas.dataset.cameraScale);
    return {
      x: rect.left + (point.x - Number(canvas.dataset.cameraX)) * scale,
      y: rect.top + (point.y - Number(canvas.dataset.cameraY)) * scale,
    };
  }, point);
  const heading = String(aimHeading(dx, 0));
  await page.mouse.move(target.x, target.y + 60);
  await expect(game).not.toHaveAttribute("data-aim", heading);
  await page.mouse.move(target.x, target.y);
  await expect(game).toHaveAttribute("data-aim", heading);
}

test("Classic skips 3D downloads and keeps Snowball playable", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", req => {
    if (/\/(?:court-[^/]+\.js|diorama\/(?!portraits\.webp)[^/]+)/.test(req.url())) requests.push(req.url());
  });
  await page.goto("/games/cryptball/?sport=snowball&renderer=classic");
  await begin(page);
  await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
  await clearColor(page, [20, 37, 45, 255]);
  await expect(page.locator(world)).toHaveCount(0);
  await page.keyboard.down("c");
  await expect(page.locator("#game")).toHaveAttribute("data-controlled-action", "duck");
  await page.keyboard.up("c");
  expect(requests).toEqual([]);
});

for (const teams of [false, true]) {
  test(`3D Snowball ${teams ? "Teams" : "Royale"} registers both canvases and survives context loss`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let vistas = 0;
    page.on("request", request => { if (request.url().includes("/diorama/alpenglow.webp")) vistas++; });
    await page.goto("/games/cryptball/?sport=snowball&renderer=three");
    await expect(button(page, "Single player")).toBeVisible();
    expect(vistas).toBe(0);
    await begin(page, teams);
    await registered(page);
    expect(vistas).toBe(1);
    await expect(page.locator("#touch-cues")).toBeHidden();
    await expect(page.locator(hud)).toHaveAttribute("data-rendered-players", "8");
    const budget = await page.locator(world).evaluate(canvas => {
      const { calls, triangles, dropped } = canvas.dataset;
      return { calls: Number(calls), triangles: Number(triangles), dropped: Number(dropped) };
    });
    expect(budget.calls).toBeLessThanOrEqual(36);
    expect(budget.triangles).toBeLessThanOrEqual(85_000);
    expect(budget.dropped).toBe(0);
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator(hud)).toHaveAttribute("data-camera-mode", !teams && width < height ? "follow" : "overview");
      await registered(page);
      await expect(page.locator("#move-hud .move-slot:visible")).toHaveCount(6);
      await page.screenshot({ path: info.outputPath(`snow-${width}.png`) });
    }
    const tick = await ticks(page);
    await page.locator(world).evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
    await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
    await clearColor(page, [20, 37, 45, 255]);
    await expect(page.locator(world)).toHaveCount(0);
    await playing(page, tick + 5);
    await expect(page.locator(hud)).toHaveAttribute("data-rendered-players", "8");
    await button(page, "Retry 3D").click();
    await registered(page);
    await expect(page.locator(world)).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}

test("Snowball reaches the new foreground route and slides along the bank in overview", async ({ page }, info) => {
  // Start just in front of the snow ramp with an unobstructed route to the left bank.
  await page.clock.setFixedTime(new Date("2026-12-10T15:00:00.007Z"));
  await page.goto("/games/cryptball/?sport=snowball&renderer=three");
  await begin(page);
  await registered(page);
  const game = page.locator("#game");
  const camera = () => page.locator(hud).evaluate(el =>
    [el.dataset.cameraMode, el.dataset.cameraX, el.dataset.cameraY, el.dataset.cameraScale]);
  const initial = await camera();
  expect(initial[0]).toBe("overview");
  await page.keyboard.down("s");
  await expect(game).toHaveAttribute("data-player-y", String(87 * 256));
  await page.keyboard.up("s");
  await page.keyboard.down("a");
  await expect(game).toHaveAttribute("data-player-x", String(-245 * 256));
  await page.keyboard.up("a");
  // Continuing to push left along the cut also moves the player upfield.
  const y = Number(await game.getAttribute("data-player-y"));
  expect(y).toBeGreaterThan(62 * 256);
  expect(y).toBeLessThanOrEqual(78_873 - 245 * 256);
  expect(await camera()).toEqual(initial);
  await page.screenshot({ path: info.outputPath("near-bank.png") });
});

for (const [sport, asset] of [["snowball", "alpenglow.webp"], ["snowball", "grove.webp"],
  ["snowball", "gentleman.glb"], ["cryptcheck", "ice.webp"]]) {
  test(`missing ${asset} falls back to Classic and permits a fresh 3D load`, async ({ page }) => {
    let failed = false;
    await page.route(`**/diorama/${asset}*`, route => {
      failed = true;
      return route.abort();
    }, { times: 1 });
    await page.goto(`/games/cryptball/?sport=${sport}&renderer=three`);
    await button(page, "Single player").click();
    if (sport === "snowball") await button(page, "Begin").click();
    await expect.poll(() => failed).toBe(true);
    await playing(page, await ticks(page) + 15);
    await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
    await expect(page.locator(world)).toHaveCount(0);
    await button(page, "Retry 3D").click();
    await registered(page);
  });
}

test("Snowball lineups fit at opening and at the shot limit with native and boosted backings", async ({ page }, info) => {
  // Keep synthetic match data and captures outside the production client.
  const bundle = await build({
    entryPoints: ["apps/cryptball/tests/diorama-load.ts"],
    bundle: true, write: false, format: "iife", globalName: "stress",
    define: { "import.meta.env.BASE_URL": JSON.stringify("/games/cryptball/") },
  });
  await page.route("**/stress.html", route => route.fulfill({ contentType: "text/html", body: "<canvas></canvas>" }));
  await page.goto("/stress.html");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const results = await page.evaluate(() => {
    const stress: typeof import("./diorama-load") = Reflect.get(window, "stress");
    return stress.run(document.querySelector("canvas")!);
  });
  expect(results).toHaveLength(20);
  for (const { skin, scale, calls, triangles, dropped } of results) {
    const label = `${skin} at ${scale}×`;
    expect(calls, label).toBeGreaterThan(1);
    expect(calls, label).toBeLessThanOrEqual(36);
    expect(triangles, label).toBeLessThanOrEqual(85_000);
    expect(dropped, label).toBe(0);
  }
  await info.attach("Snowball budgets", { body: JSON.stringify(results), contentType: "application/json" });
});

test.describe("Retina 3D court", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "reduce" });

  test("lowers the world backing before warmup falls back to Classic", async ({ page }) => {
    await page.addInitScript(([hud, world]) => {
      const backings: string[] = [];
      Object.defineProperty(window, "courtBackings", { value: backings });
      const request = window.requestAnimationFrame.bind(window);
      let previous = 0;
      let offset = 0;
      window.requestAnimationFrame = callback => request(time => {
        // Feed slow frame intervals into the startup gate on any GPU.
        if (time !== previous && document.querySelector('#game[data-surface="match"]') &&
          !document.querySelector("#court-renderer-notice:not([hidden])")) offset += 60;
        previous = time;
        callback(time + offset);
        const overlay = document.querySelector<HTMLCanvasElement>(hud);
        const court = document.querySelector<HTMLCanvasElement>(world);
        if (overlay && court) {
          const backing = `${overlay.width}×${overlay.height}/${court.width}×${court.height}`;
          if (backings.at(-1) !== backing) backings.push(backing);
        }
      });
    }, [hud, world]);
    await page.goto("/games/cryptball/?sport=snowball");
    await button(page, "Practice").click();
    await button(page, "Begin").click();
    await expect(page.locator("#court-renderer-notice")).toContainText("3D was running slowly", { timeout: 25000 });
    await expect(page.locator(world)).toHaveCount(0);
    await clearColor(page, [20, 37, 45, 255]);
    expect(await page.evaluate(() => Reflect.get(window, "courtBackings")))
      .toEqual(["640×400/1280×800", "640×400/640×400"]);
    await playing(page);
  });

  test("matches the world at clear pixels and preserves input through resize, Classic and retry", async ({ page }) => {
    await page.goto("/games/cryptball/?sport=snowball&renderer=three");
    await button(page, "Practice").click();
    await button(page, "Begin").click();
    await playing(page);
    await registered(page);
    await page.keyboard.press("Escape");
    await expect(button(page, "Resume")).toBeVisible();
    await clearComposite(page);
    await button(page, "Resume").click();
    for (const [width, height, mode] of [[390, 844, "follow"], [844, 390, "overview"]] as const) {
      await page.setViewportSize({ width, height });
      await expect(page.locator(hud)).toHaveAttribute("data-camera-mode", mode);
      await registered(page);
      await playing(page);
      await aimAcrossCourt(page);
    }
    await page.locator(world).evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
    await expect(page.locator(world)).toHaveCount(0);
    await clearColor(page, [20, 37, 45, 255]);
    await aimAcrossCourt(page);
    await button(page, "Retry 3D").click();
    await registered(page);
    await aimAcrossCourt(page);
    await page.keyboard.press("Escape");
    await expect(button(page, "Resume")).toBeVisible();
    await clearComposite(page);
  });
});

for (const sport of ["cryptball", "cryptkick", "rift-volley", "cryptcheck", "crypt-dodge", "crypt-guardian"] as const) {
  test(`3D ${sport} plays in the crypt`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", entry => { if (entry.type() === "error") errors.push(entry.text()); });
    await page.goto(`/games/cryptball/?sport=${sport}&renderer=three`);
    await button(page, "Single player").click();
    await playing(page);
    await registered(page);
    await expect(page.locator(hud)).toHaveAttribute("data-sport-id", sport);
    await page.keyboard.down("d");
    await playing(page, await ticks(page) + 12);
    await page.keyboard.up("d");
    await expect(page.locator(hud)).toHaveAttribute("data-rendered-players", String(sportPlayerCount(sport)));
    const budget = await page.locator(world).evaluate(canvas => ({ ...canvas.dataset }));
    expect(Number(budget.calls)).toBeLessThanOrEqual(26);
    expect(Number(budget.triangles)).toBeLessThanOrEqual(60_000);
    expect(Number(budget.dropped)).toBe(0);
    await page.screenshot({ path: info.outputPath(`${sport}.png`) });
    expect(errors).toEqual([]);
  });
}

test("Auto starts a real court, swaps views in pause and releases it on the way back to the title", async ({ page }) => {
  await page.goto("/games/cryptball/?sport=snowball");
  await begin(page);
  await registered(page);
  await page.keyboard.press("Escape");
  await button(page, "Settings").click();
  const view = page.getByRole("combobox", { name: "Court view" });
  await expect(view).toHaveValue("auto");
  const tick = await ticks(page);
  await view.selectOption("classic");
  await expect(page.locator(world)).toHaveCount(0);
  await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
  await clearColor(page, [20, 37, 45, 255]);
  await view.selectOption("three");
  await button(page, "Back").click();
  expect(await ticks(page)).toBe(tick);
  await button(page, "Resume").click();
  await registered(page);
  await playing(page, tick);
  await page.keyboard.press("Escape");
  await button(page, "Title").click();
  await expect(page.locator(world)).toHaveCount(0);
  await button(page, "Cryptcheck · Hockey").click();
  await button(page, "Practice").click();
  await playing(page);
  await registered(page);
  await expect(page.locator(hud)).toHaveAttribute("data-sport-id", "cryptcheck");
  await page.reload();
  await button(page, "Settings").click();
  await expect(view).toHaveValue("three");
});
