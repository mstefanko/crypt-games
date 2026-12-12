import { expect, test, type Page } from "@playwright/test";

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
    return a.width > 0 && a.height > 0 && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 &&
      Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1 &&
      overlay.width === court.width && overlay.height === court.height &&
      getComputedStyle(court).pointerEvents === "none" &&
      Number(court.dataset.triangles) > 100 && Number(court.dataset.calls) > 1;
  }, [hud, world])).toBe(true);
}

test("Classic skips 3D downloads and keeps Snowball playable", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", req => {
    if (/\/(?:court-[^/]+\.js|diorama\/(?:winter|hall)\.webp)/.test(req.url())) requests.push(req.url());
  });
  await page.goto("/games/cryptball/?sport=snowball&renderer=classic");
  await begin(page);
  await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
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
    page.on("request", request => { if (request.url().includes("/diorama/winter.webp")) vistas++; });
    await page.goto("/games/cryptball/?sport=snowball&renderer=three");
    await expect(button(page, "Single player")).toBeVisible();
    expect(vistas).toBe(0);
    await begin(page, teams);
    await registered(page);
    expect(vistas).toBe(1);
    await expect(page.locator("#touch-cues")).toBeHidden();
    await expect(page.locator(hud)).toHaveAttribute("data-rendered-players", "8");
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator(hud)).toHaveAttribute("data-camera-mode", !teams && width < height ? "follow" : "overview");
      await registered(page);
      await page.screenshot({ path: info.outputPath(`snow-${width}.png`) });
    }
    const tick = await ticks(page);
    await page.locator(world).evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
    await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
    await expect(page.locator(world)).toHaveCount(0);
    await playing(page, tick + 5);
    await expect(page.locator(hud)).toHaveAttribute("data-rendered-players", "8");
    await button(page, "Retry 3D").click();
    await registered(page);
    await expect(page.locator(world)).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}

test("a missing vista only disables the optional court", async ({ page }) => {
  let failed = false;
  await page.route("**/diorama/winter.webp*", route => {
    failed = true;
    return route.abort();
  });
  await page.goto("/games/cryptball/?sport=snowball&renderer=three");
  await begin(page);
  await expect.poll(() => failed).toBe(true);
  await playing(page, await ticks(page) + 15);
  await expect(page.locator(hud)).toHaveAttribute("data-court-renderer", "classic");
  await expect(page.locator(world)).toHaveCount(0);
});

for (const sport of ["cryptball", "cryptkick", "rift-volley", "cryptcheck", "crypt-dodge", "crypt-guardian"]) {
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
