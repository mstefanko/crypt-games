import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import { sportPlayerCount } from "../sim/sports-spec";
import { aimHeading } from "../src/projection";
import { projectSnowballCourt, SNOWBALL_CAMERAS, snowballBases, type SnowballPreset } from "../src/snowball-camera";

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

async function aimAcrossCourt(page: Page, preset: SnowballPreset = "Standard", teams = false) {
  const game = page.locator("#game");
  const player = await game.evaluate(el => ({
    x: Number(el.dataset.playerX) / 256,
    y: Number(el.dataset.playerY) / 256,
  }));
  const dx = player.x < 0 ? 64 : -64;
  const point = projectSnowballCourt(snowballBases[preset], player.x + dx, player.y, teams ? "snowball-teams" : "snowball");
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
  await page.addInitScript(() => localStorage.setItem("cryptball-preferences", JSON.stringify({ snowballCamera: "Isometric" })));
  await page.goto("/games/cryptball/?sport=snowball&renderer=classic");
  await begin(page);
  await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
  await clearColor(page, [20, 37, 45, 255]);
  await expect(page.locator(world)).toHaveCount(0);
  await page.keyboard.down("c");
  await expect(page.locator("#game")).toHaveAttribute("data-controlled-action", "duck");
  await page.keyboard.up("c");
  await page.keyboard.press("v");
  await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Standard");
  await page.keyboard.press("Escape");
  await expect(page.locator("#snowball-camera")).toBeHidden();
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

for (const teams of [false, true]) {
  test(`Snowball camera presets cut, aim and recover in ${teams ? "Teams" : "Royale"}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.clock.setFixedTime(new Date("2026-12-10T15:00:00Z"));
    await page.addInitScript(follow => {
      if (!localStorage.getItem("cryptball-preferences"))
        localStorage.setItem("cryptball-preferences", JSON.stringify({ snowballTeamFollow: follow }));
    }, teams);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/games/cryptball/?sport=snowball&renderer=three");
    await begin(page, teams);
    const canvas = page.locator(hud);
    const game = page.locator("#game");
    const worldHandle = await page.locator(world).elementHandle();
    await expect(canvas).toHaveAttribute("data-camera-mode", "overview");
    await canvas.dispatchEvent("keydown", { code: "KeyV", shiftKey: true, bubbles: true });
    await expect(canvas).toHaveAttribute("data-camera-preset", "Standard");
    for (const [i, preset] of SNOWBALL_CAMERAS.entries()) {
      if (i === 1) {
        await page.keyboard.press("Escape");
        const camera = button(page, "Camera: Standard");
        await camera.focus();
        await page.keyboard.press("Enter");
        await expect(button(page, "Camera: Tactical")).toBeFocused();
        await expect(canvas).toHaveAttribute("data-camera-preset", "Tactical");
        await button(page, "Resume").click();
      } else if (i) await page.keyboard.press("v");
      await expect(canvas).toHaveAttribute("data-camera-preset", preset);
      await aimAcrossCourt(page, preset, teams);
      expect(await page.locator(world).evaluate((el, first) => el === first, worldHandle)).toBe(true);
      await page.screenshot({ path: info.outputPath(`${preset}-overview.png`) });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(canvas).toHaveAttribute("data-camera-mode", "follow");
      await aimAcrossCourt(page, preset, teams);
      await page.screenshot({ path: info.outputPath(`${preset}-follow.png`) });
      if (preset !== "Isometric") {
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect(canvas).toHaveAttribute("data-camera-mode", "overview");
      }
    }
    await registered(page);
    const release = await game.evaluate(el => ({
      id: el.dataset.controlledId,
      x: Number(el.dataset.playerX),
      y: Number(el.dataset.playerY),
    }));
    const held = await canvas.evaluate((el, id) => JSON.parse(el.dataset.ballPositions ?? "[]")
      .find((ball: { holder: string | null }) => ball.holder === id)?.id, release.id);
    expect(held).toBeDefined();
    await page.keyboard.down("j");
    await expect(game).toHaveAttribute("data-charging", "true");
    await page.keyboard.press("v");
    await expect(canvas).toHaveAttribute("data-camera-preset", "Isometric");
    await page.keyboard.up("j");
    const flight = await page.waitForFunction(({ hud, teams, held, release }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(hud)!;
      const balls: { id: string; holder: string | null; x: number; y: number }[] =
        JSON.parse(canvas.dataset.ballPositions ?? "[]");
      return balls.find(ball => !ball.holder && (teams ? ball.id === held : ball.id.startsWith(release.id + ":")) &&
        Math.abs(ball.x - release.x) > 9 * 256);
    }, { hud, teams, held, release });
    const shot = await flight.jsonValue();
    if (!shot) throw new Error("The released snowball was never visible");
    expect(Math.sign(shot.x - release.x)).toBe(release.x < 0 ? 1 : -1);
    expect(Math.abs(shot.y - release.y)).toBeLessThan(3 * 256);
    await expect(game).toHaveAttribute("data-charging", "false");
    await expect(canvas).toHaveAttribute("data-camera-preset", "Standard");
    await page.keyboard.down("ArrowDown");
    await page.keyboard.press("v");
    await expect(canvas).toHaveAttribute("data-camera-preset", "Tactical");
    await page.keyboard.press("Space");
    await page.keyboard.up("ArrowDown");
    await expect(game).toHaveAttribute("data-controlled-action", /^(?:dodge|vault|climb)/);

    await page.locator(world).evaluate((el: HTMLCanvasElement) =>
      el.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
    await expect(canvas).toHaveAttribute("data-camera-preset", "Standard");
    await expect(page.locator(world)).toHaveCount(0);
    await page.keyboard.press("v");
    await expect(canvas).toHaveAttribute("data-camera-preset", "Standard");
    await button(page, "Retry 3D").click();
    await expect(canvas).toHaveAttribute("data-camera-preset", "Tactical");
    await registered(page);

    await page.reload();
    await begin(page, teams);
    await expect(canvas).toHaveAttribute("data-camera-preset", "Tactical");
    await page.keyboard.press("Escape");
    await page.keyboard.press("v");
    await expect(button(page, "Camera: Cinematic")).toBeVisible();
    await expect(canvas).toHaveAttribute("data-camera-preset", "Cinematic");
    expect(errors).toEqual([]);
  });
}

test("Snowball gamepad navigates the pause camera control without throwing on resume", async ({ page }) => {
  await page.addInitScript(() => {
    const pad = {
      id: "Camera test controller", connected: true, mapping: "standard", index: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    };
    Object.defineProperty(navigator, "getGamepads", { value: () => [pad] });
  });
  const setButton = (index: number, pressed: boolean) => page.evaluate(([index, pressed]) => {
    const button = navigator.getGamepads()[0]!.buttons[index] as { pressed: boolean; value: number };
    button.pressed = pressed;
    button.value = Number(pressed);
  }, [index, pressed] as const);
  await page.goto("/games/cryptball/?sport=snowball&renderer=three");
  await button(page, "Practice").click();
  await button(page, "Begin").click();
  await playing(page);
  await setButton(9, true);
  await expect(button(page, "Resume")).toBeFocused();
  await setButton(9, false);
  await playingNeutralFrame(page);
  await setButton(12, true);
  await expect(button(page, "Camera: Standard")).toBeFocused();
  await setButton(12, false);
  await setButton(0, true);
  await expect(button(page, "Camera: Tactical")).toBeFocused();
  await setButton(0, false);
  await setButton(14, true);
  await expect(button(page, "Adjust camera")).toBeFocused();
  await setButton(14, false);
  await setButton(0, true);
  await expect(page.getByRole("slider", { name: "Tilt" })).toBeFocused();
  await setButton(0, false);
  await setButton(13, true);
  const rotate = page.getByRole("slider", { name: "Rotate" });
  await expect(rotate).toBeFocused();
  await setButton(13, false);
  await setButton(14, true);
  await expect(rotate).toHaveValue("-1");
  await setButton(14, false);
  await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Custom");
  await setButton(1, true);
  await expect(button(page, "Adjust camera")).toBeFocused();
  await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Tactical");
  await setButton(1, false);
  await playingNeutralFrame(page);
  await setButton(1, true);
  await expect(button(page, "Resume")).toBeHidden();
  await setButton(1, false);
  await playing(page);
  await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Tactical");
  await expect(page.locator("#game")).toHaveAttribute("data-controlled-action", "ready");
});

test("Snowball Teams previews, saves and resets Custom across pause and reload", async ({ page }, info) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("cryptball-preferences"))
      localStorage.setItem("cryptball-preferences", JSON.stringify({ snowballCamera: "Cinematic" }));
  });
  const edit = button(page, "Adjust camera");
  const tilt = page.getByRole("slider", { name: "Tilt" });
  const rotate = page.getByRole("slider", { name: "Rotate" });
  const zoom = page.getByRole("slider", { name: "Zoom" });
  const canvas = page.locator(hud);
  const scale = async () => Number(await canvas.getAttribute("data-camera-scale"));
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("cryptball-preferences")!));
  await page.goto("/games/cryptball/?sport=snowball&renderer=three");
  await begin(page, true);
  await registered(page);
  await page.keyboard.press("Escape");
  const openingScale = await scale();
  await edit.click();
  await expect(tilt).toBeFocused();
  await expect(tilt).toHaveValue("38");
  await expect(rotate).toHaveValue("0");
  await expect(zoom).toHaveValue("100");
  await button(page, "Done").click();
  expect(await stored()).not.toHaveProperty("snowballCustomCamera");

  await edit.click();
  await zoom.press("End");
  await expect(zoom).toHaveAttribute("aria-valuetext", "150%");
  await expect(canvas).toHaveAttribute("data-camera-mode", "follow");
  expect(await scale()).toBeCloseTo(openingScale * 1.5);
  const before = await stored();
  expect(before.snowballCamera).toBe("Cinematic");
  expect(before).not.toHaveProperty("snowballCustomCamera");
  await page.keyboard.press("v");
  expect(await stored()).toEqual(before);
  await button(page, "Done").click();
  expect(await stored()).toMatchObject({
    snowballCamera: "Custom", snowballCustomCamera: { tilt: 38, rotation: 0, zoom: 150, source: "Cinematic" },
  });
  await button(page, "Resume").click();
  await aimAcrossCourt(page, "Cinematic", true);

  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await expect(button(page, "Camera: Standard")).toBeVisible();
  await edit.click();
  await button(page, "Reset").click();
  await button(page, "Done").click();
  expect((await stored()).snowballCustomCamera.zoom).toBe(150);
  for (const name of ["Tactical", "Cinematic", "Isometric", "Custom"]) {
    await page.locator("#snowball-camera").click();
    await expect(button(page, `Camera: ${name}`)).toBeVisible();
  }
  await edit.click();
  await tilt.press("Home");
  await rotate.press("Home");
  await zoom.press("Home");
  await expect(zoom).toHaveAttribute("aria-valuetext", "75%");
  await expect.poll(scale).toBeLessThan(openingScale);
  await registered(page);
  await clearComposite(page);
  const cadence = await rotate.evaluate(async (slider: HTMLInputElement) => {
    const sample = async (dragging: boolean) => {
      const intervals = [];
      let previous = await new Promise<number>(requestAnimationFrame);
      for (let i = 1; i <= 32; i++) {
        if (dragging) {
          slider.valueAsNumber = Math.round(-45 + 90 * i / 32);
          slider.dispatchEvent(new Event("input"));
        }
        const now = await new Promise<number>(requestAnimationFrame);
        intervals.push(now - previous);
        previous = now;
      }
      intervals.sort((a, b) => a - b);
      return { medianMs: intervals[15], p95Ms: intervals[30] };
    };
    return { idle: await sample(false), dragging: await sample(true) };
  });
  await info.attach("Teams camera frame intervals", { body: JSON.stringify(cadence), contentType: "application/json" });
  await expect(rotate).toHaveValue("45");
  await registered(page);
  await clearComposite(page);
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  await expect.poll(scale).toBeCloseTo(openingScale * 1.5);
  expect(await stored()).toMatchObject({
    snowballCustomCamera: { tilt: 38, rotation: 0, zoom: 150, source: "Cinematic" },
  });

  await page.reload();
  await begin(page, true);
  await expect(canvas).toHaveAttribute("data-camera-preset", "Custom");
  await page.keyboard.press("Escape");
  await edit.click();
  await expect(zoom).toHaveValue("150");
  await rotate.press("End");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(edit).toBeFocused();
  await expect(rotate).toHaveCount(0);
  await edit.click();
  await expect(rotate).toHaveValue("0");
  await button(page, "Reset").click();
  await expect(zoom).toHaveValue("100");
  await button(page, "Cancel").click();
  await edit.click();
  await expect(zoom).toHaveValue("150");
  await button(page, "Reset").click();
  await button(page, "Done").click();
  await expect(button(page, "Camera: Cinematic")).toBeVisible();
  expect(await stored()).not.toHaveProperty("snowballCustomCamera");
});

test("Snowball renderer loss discards a camera preview and retains the saved view", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cryptball-preferences", JSON.stringify({
    snowballCamera: "Custom", snowballCustomCamera: { tilt: 52, rotation: 0, zoom: 85, source: "Standard" },
  })));
  await page.goto("/games/cryptball/?sport=snowball&renderer=three");
  await begin(page);
  await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Custom");
  await page.keyboard.press("Escape");
  await button(page, "Adjust camera").click();
  await page.getByRole("slider", { name: "Zoom" }).press("End");
  await page.locator(world).evaluate((el: HTMLCanvasElement) =>
    el.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
  await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Standard");
  await expect(page.getByRole("slider", { name: "Tilt" })).toHaveCount(0);
  await expect(button(page, "Resume")).toBeFocused();
  await button(page, "Retry 3D").click();
  await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Custom");
  await button(page, "Adjust camera").click();
  await expect(page.getByRole("slider", { name: "Zoom" })).toHaveValue("85");
});

test.describe("Snowball camera on touch phones", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("adjusts the native range in portrait without resuming the match", async ({ page }) => {
    await page.goto("/games/cryptball/?sport=snowball&renderer=three");
    await button(page, "Practice").tap();
    await button(page, "Begin").tap();
    await button(page, "Continue in portrait").tap();
    await playing(page);
    await page.getByRole("button", { name: "Pause game" }).tap();
    await button(page, "Adjust camera").tap();
    const slider = page.getByRole("slider", { name: "Zoom" });
    const bounds = await slider.boundingBox();
    if (!bounds) throw new Error("Zoom slider was outside the portrait view");
    await page.touchscreen.tap(bounds.x + bounds.width * .9, bounds.y + bounds.height / 2);
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(130);
    await button(page, "Done").tap();
    await expect(button(page, "Resume")).toBeVisible();
    await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Custom");
  });
});

function playingNeutralFrame(page: Page) {
  return page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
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
      localStorage.setItem("cryptball-preferences", JSON.stringify({ snowballCamera: "Isometric" }));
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
    const backings: string[] = await page.evaluate(() => Reflect.get(window, "courtBackings"));
    expect(backings).toHaveLength(2);
    const [hudSize, boostedSize] = backings[0].split("/");
    expect(boostedSize).not.toBe(hudSize);
    expect(backings[1]).toBe(`${hudSize}/${hudSize}`);
    await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Standard");
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cryptball-preferences")!).snowballCamera))
      .toBe("Isometric");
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
    if (sport === "cryptball") await page.addInitScript(() =>
      localStorage.setItem("cryptball-preferences", JSON.stringify({ snowballCamera: "Cinematic" })));
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", entry => { if (entry.type() === "error") errors.push(entry.text()); });
    await page.goto(`/games/cryptball/?sport=${sport}&renderer=three`);
    await button(page, "Single player").click();
    await playing(page);
    await registered(page);
    await expect(page.locator(hud)).toHaveAttribute("data-sport-id", sport);
    await page.keyboard.press("v");
    await expect(page.locator(hud)).toHaveAttribute("data-camera-preset", "Standard");
    await expect(page.locator("#snowball-camera")).toHaveCount(0);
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
