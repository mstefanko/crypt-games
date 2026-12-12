import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const tick = async (page: Page) => Number(await page.locator("#game").getAttribute("data-tick"));

async function waitForPlay(page: Page) {
  const game = page.locator("#game");
  await expect.poll(async () => {
    // A cold renderer may have triggered the scheduler's normal debt pause.
    if (await button(page, "Resume").isVisible()) await button(page, "Resume").click();
    return (await game.getAttribute("data-menu")) === "play" &&
      (await game.getAttribute("data-phase")) === "play" && (await tick(page)) > 0;
  }, { timeout: 20000 }).toBe(true);
}

test("Snowball keyboard play and resume survive a denied controller", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "getGamepads", {
      value() { throw new DOMException("Controller access blocked", "SecurityError"); },
    });
  });
  await page.goto("/games/cryptball/?sport=snowball");
  await button(page, "Single player").click();
  await button(page, "Begin").click();
  await waitForPlay(page);
  const game = page.locator("#game");
  await page.keyboard.down("KeyJ");
  await expect(game).toHaveAttribute("data-controlled-action", "charge");
  await page.keyboard.up("KeyJ");
  await page.keyboard.press("Escape");
  await expect(button(page, "Resume")).toBeVisible();
  const paused = await tick(page);
  await button(page, "Resume").click();
  await expect.poll(() => tick(page)).toBeGreaterThan(paused + 5);
  expect(errors).toEqual([]);
});

for (const asset of ["manifest.json", "page-0.png"]) {
  test(`Hockey retries a transient ${asset} failure in place`, async ({ page }) => {
    let requests = 0;
    let offline = true;
    await page.route(`**/cryptball-hockey/${asset}*`, route => {
      requests++;
      return offline ? route.fulfill({ status: 503, body: "Temporarily unavailable" }) : route.continue();
    });
    await page.goto("/games/cryptball/");
    await button(page, "Cryptcheck · Hockey").click();
    await button(page, "Practice").click();
    await expect(button(page, "Try again")).toBeVisible({ timeout: 15000 });
    const failures = requests;
    expect(failures).toBeGreaterThan(0);
    offline = false;
    await button(page, "Try again").click();
    await waitForPlay(page);
    expect(requests).toBeGreaterThan(failures);
    await expect(page.locator("canvas:not([data-diorama])")).toHaveAttribute("data-rendered-players", "2");
    await expect(page.locator("#clock")).toHaveText("PRACTICE");
  });
}

test("a frame exception stops once and offers a working reload", async ({ page }) => {
  await page.goto("/games/cryptball/?diagnostics=1");
  await button(page, "Practice").click();
  await waitForPlay(page);
  await page.evaluate(() => {
    const recorder = (window as unknown as {
      __cryptballPerformance: { submittedRender(): void };
    }).__cryptballPerformance;
    recorder.submittedRender = () => { throw new Error("test frame failure"); };
  });
  await expect(page.getByRole("heading", { name: "Game stopped" })).toBeVisible();
  const stopped = await tick(page);
  await page.keyboard.press("Escape");
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  expect(await tick(page)).toBe(stopped);
  await button(page, "Reload game").click();
  await expect(button(page, "Single player")).toBeVisible();
});
