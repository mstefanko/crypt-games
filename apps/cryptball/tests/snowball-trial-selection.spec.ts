import { expect, test, type Page } from "@playwright/test";
import { Client } from "@colyseus/sdk";
import { BUILD, PROTOCOL } from "../protocol";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getSnowballMap, type SnowballMapId } from "../sim/modes/snowball/maps";
import type {} from "./snowball-trial-selection-probe";

const localURL = "./?sport=snowball&renderer=classic";
const trialURL = localURL + "&snowballTrial=1";
const picker = (page: Page) => page.getByRole("group", { name: "Local trial map", exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const mapChoice = (page: Page, name: string) => picker(page).getByRole("radio", { name, exact: true });
const isLodgeAsset = (url: string) => new URL(url).pathname.includes("/assets/snowball-village/");
const fixedTime = "2026-12-17T12:00:00.000Z";
const seed = (Date.parse(fixedTime) ^ 0xc7ba11) >>> 0;
const errors = new WeakMap<Page, string[]>();

test.beforeAll(async ({ browser }) => {
  const root = process.env.SNOWBALL_TRIAL_SELECTION_EVIDENCE;
  if (root) {
    await writeFile(join(root, "browser-runtime.json"), JSON.stringify({
      chromium: browser.version(), build: BUILD, protocol: PROTOCOL, fixedTime, seed,
    }, null, 2) + "\n");
  }
});

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(fixedTime));
  const failures: string[] = [];
  errors.set(page, failures);
  page.on("pageerror", error => failures.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("cryptball-preferences", JSON.stringify({ music: 0, effects: 0 }));
  });
});

test.afterEach(({ page }) => {
  expect(errors.get(page)).toEqual([]);
});

function artifact(name: string) {
  const root = process.env.SNOWBALL_TRIAL_SELECTION_EVIDENCE;
  return root ? join(root, name) : test.info().outputPath(name);
}

async function launch(page: Page, id: SnowballMapId | undefined, sportId: string, mode: "match" | "practice", evidence?: string) {
  const portrait = button(page, "Continue in portrait");
  if (await portrait.isVisible()) await portrait.tap();
  await expect(page.locator("#game")).toHaveAttribute("data-menu", "play", { timeout: 35_000 });
  await expect(page.locator("#game")).toHaveAttribute("data-phase", "play");
  await expect.poll(() => page.evaluate(() => __snowballTrialObservation?.phase)).toBe("play");
  await expect.poll(() => page.evaluate(() => __snowballTrialObservation?.tick)).toBeGreaterThan(0);
  const observed = await page.evaluate(() => __snowballTrialObservation);
  expect(observed).toMatchObject({ sportId, mode });
  expect(observed.snowballMap).toEqual(id && getSnowballMap(id).identity);
  expect(observed).toMatchObject({ build: BUILD, protocol: PROTOCOL, seed });
  if (id === "timber-pass") {
    expect(observed.snowballConcealment).toBe(true);
    expect(observed.roster.some(player => player.id === observed.controlledId)).toBe(true);
    await expect(page.locator("#stage canvas:not([data-diorama])")).toHaveAttribute("data-camera-mode", "follow");
    await expect(page.locator('#mode-hud > [role="status"]')).toContainText(/^(Spruce Ridge|Market|Frozen Run) ·/);
  } else if (id) {
    expect(observed.snowballConcealment).toBeFalsy();
    expect(observed.roster).toHaveLength(8);
  }
  if (evidence) {
    await writeFile(artifact(`${evidence}.json`), JSON.stringify({ url: page.url(), ...observed }, null, 2) + "\n");
    await page.screenshot({ path: artifact(`${evidence}.png`) });
  }
  return observed;
}

test("Solo Royale selects Expanded Yard by keyboard and keeps the map through pause restart", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(trialURL);
  await button(page, "Single player").click();
  await expect(picker(page).getByRole("radio")).toHaveCount(4);
  await expect(mapChoice(page, "Yard")).toBeChecked();
  await mapChoice(page, "Yard").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(mapChoice(page, "Timber Pass")).toBeFocused();
  await expect(mapChoice(page, "Timber Pass")).toBeChecked();
  await expect(mapChoice(page, "Timber Pass")).toHaveAccessibleDescription("Walkable hills");
  await page.keyboard.press("ArrowRight");
  await expect(mapChoice(page, "Yard")).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(mapChoice(page, "Expanded Yard")).toBeFocused();
  await expect(mapChoice(page, "Expanded Yard")).toBeChecked();
  await expect(picker(page).getByRole("radio", { checked: true })).toHaveCount(1);
  await page.keyboard.press("Tab");
  await expect(picker(page).locator(":focus")).toHaveCount(0);
  await page.screenshot({ path: artifact("desktop-royale-setup.png") });
  await button(page, "Begin").click();
  await launch(page, "open-yard", "snowball", "match", "desktop-royale-expanded-yard");
  await page.keyboard.press("Escape");
  await button(page, "Restart match").click();
  await button(page, "Restart").click();
  await launch(page, "open-yard", "snowball", "match", "desktop-royale-expanded-yard-restart");
});

test("Teams Practice preserves the selected Lodge through ruleset changes and supports Yard rollback", async ({ page }) => {
  await page.goto(trialURL);
  await button(page, "Practice").click();
  await mapChoice(page, "Lantern Lodge").click();
  await button(page, "Teams").click();
  await expect(mapChoice(page, "Lantern Lodge")).toBeChecked();
  await button(page, "Begin").click();
  await launch(page, "lantern-lodge", "snowball-teams", "practice", "desktop-teams-lodge-practice");
  await page.keyboard.press("Escape");
  await button(page, "Restart match").click();
  await button(page, "Restart").click();
  await launch(page, "lantern-lodge", "snowball-teams", "practice", "desktop-teams-lodge-practice-restart");
  await page.keyboard.press("Escape");
  await button(page, "Title").click();
  await button(page, "Practice").click();
  await expect(mapChoice(page, "Yard")).toBeChecked();
  await mapChoice(page, "Expanded Yard").click();
  await mapChoice(page, "Yard").click();
  await button(page, "Begin").click();
  await launch(page, "yard", "snowball", "practice");
});

for (const { entry, teams } of [{ entry: "Single player", teams: false }, { entry: "Practice", teams: true }]) {
  test(`Timber Pass uses concealment and its district cue in ${teams ? "Teams Practice" : "Solo Royale"}`, async ({ page }) => {
    await page.goto(trialURL);
    await button(page, entry).click();
    await mapChoice(page, "Timber Pass").check();
    if (teams) await button(page, "Teams").click();
    await expect(mapChoice(page, "Timber Pass")).toBeChecked();
    await button(page, "Begin").click();
    await launch(page, "timber-pass", teams ? "snowball-teams" : "snowball", teams ? "practice" : "match");
    await page.keyboard.press("Escape");
    await expect(page.locator("#overlay")).toContainText(/Timber Pass · (Spruce Ridge|Market|Frozen Run)/);
  });
}

test("a standard controller enters local setup, changes maps, backs out and launches Teams", async ({ page }) => {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    const pad = { id: "trial-pad", connected: true, mapping: "standard", index: 0, axes: [0, 0, 0, 0], buttons };
    Object.defineProperty(navigator, "getGamepads", { value: () => [pad] });
    Object.assign(window, { trialPadButtons: buttons });
  });
  const press = async (index: number) => {
    await page.evaluate(async index => {
      const { trialPadButtons } = window as unknown as { trialPadButtons: { pressed: boolean; value: number }[] };
      const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      trialPadButtons[index] = { pressed: true, value: 1 };
      for (let i = 0; i < 3; i++) await frame();
      trialPadButtons[index] = { pressed: false, value: 0 };
      for (let i = 0; i < 3; i++) await frame();
    }, index);
  };
  const [a, b, down, up, right] = [0, 1, 13, 12, 15];
  await page.goto(trialURL);
  await expect(button(page, "Single player")).toBeFocused();
  await press(a);
  await expect(button(page, "Begin")).toBeFocused();
  await press(up);
  for (let step = 0; step < 2; step++) {
    if (!await page.locator(".snow-character-select :focus").count()) break;
    await press(up);
  }
  await expect(mapChoice(page, "Timber Pass")).toBeFocused();
  await press(a);
  await expect(mapChoice(page, "Timber Pass")).toBeChecked();
  await press(b);
  await expect(button(page, "Single player")).toBeFocused();
  await press(a);
  await expect(mapChoice(page, "Yard")).toBeChecked();
  await press(down);
  await press(down);
  await press(right);
  await expect(button(page, "Teams")).toBeFocused();
  await press(a);
  await press(down);
  await press(right);
  await expect(mapChoice(page, "Expanded Yard")).toBeFocused();
  await press(a);
  await expect(mapChoice(page, "Expanded Yard")).toBeChecked();
  for (let step = 0; step < 12; step++) {
    if (await button(page, "Begin").evaluate(el => el === document.activeElement)) break;
    await press(down);
  }
  await expect(button(page, "Begin")).toBeFocused();
  await press(a);
  await launch(page, "open-yard", "snowball-teams", "match", "desktop-teams-expanded-yard");
});

for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
  test.describe(`touch layout ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });
    test("map and Begin are reachable with touch-sized targets", async ({ page }) => {
      await page.goto(trialURL);
      await button(page, "Single player").tap();
      await button(page, "Teams").tap();
      const map = mapChoice(page, "Timber Pass");
      await map.scrollIntoViewIfNeeded();
      await expect(map).toBeInViewport({ ratio: 1 });
      await map.tap();
      await expect(map).toBeChecked();
      const begin = button(page, "Begin");
      for (const control of [...await picker(page).getByRole("radio").all(), begin]) {
        const box = await control.boundingBox();
        expect(box?.width).toBeGreaterThanOrEqual(44);
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
      expect(await page.locator("#overlay").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await begin.scrollIntoViewIfNeeded();
      await expect(begin).toBeInViewport({ ratio: 1 });
      await expect(map).toBeInViewport({ ratio: 1 });
      await expect(page.locator("#overlay > .eyebrow")).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: artifact(`phone-${viewport.width}-teams-setup.png`) });
      await begin.tap();
      await launch(page, "timber-pass", "snowball-teams", "match", `phone-${viewport.width}-teams-timber-pass`);
    });
  });
}

test("flag-off and legacy probe URLs launch Yard, and an unmodified opt-in launches Yard without Lodge asset requests", async ({ page }) => {
  const lodgeRequests: string[] = [];
  page.on("request", request => {
    if (isLodgeAsset(request.url())) lodgeRequests.push(request.url());
  });
  const urls = [localURL + "&map-view=c-lite", localURL + "&snowballTrial=0", trialURL,
    trialURL.replace("renderer=classic", "renderer=three")];
  for (const url of urls) {
    await page.goto(url);
    await button(page, "Single player").click();
    if (url.includes("snowballTrial=1")) await expect(mapChoice(page, "Yard")).toBeChecked();
    else await expect(picker(page)).toHaveCount(0);
    await button(page, "Begin").click();
    await launch(page, "yard", "snowball", "match");
  }
  expect(lodgeRequests).toEqual([]);
  await writeFile(artifact("yard-asset-requests.json"), JSON.stringify({ urls, lodgeRequests }, null, 2) + "\n");
});

test("Royale Practice launches Lantern Lodge in the Three court", async ({ page }) => {
  await page.goto("./?sport=snowball&renderer=three&snowballTrial=1");
  await button(page, "Practice").click();
  await mapChoice(page, "Lantern Lodge").click();
  const lodgeAsset = page.waitForRequest(request => isLodgeAsset(request.url()));
  await button(page, "Begin").click();
  await expect(page.locator("#stage canvas:not([data-diorama])")).toHaveAttribute("data-court-renderer", "three");
  await launch(page, "lantern-lodge", "snowball", "practice", "desktop-three-royale-lodge-practice");
  await lodgeAsset;
});

for (const { label, id, trial } of [
  { label: "Expanded Yard", id: "open-yard", trial: true },
  { label: "Lantern Lodge", id: "lantern-lodge", trial: true },
  { label: "Timber Pass", id: "timber-pass", trial: true },
  { label: "Yard", id: "yard", trial: false },
] as const) {
  test(`Royale Practice results Rematch ${trial ? `keeps ${label} and practice` : "uses the flag-off Yard match baseline"}`, async ({ page }) => {
    await page.goto(trial ? trialURL : localURL);
    await button(page, "Practice").click();
    if (trial) await mapChoice(page, label).check();
    else await expect(picker(page)).toHaveCount(0);
    await button(page, "Begin").click();
    const original = await launch(page, id, "snowball", "practice");
    await page.evaluate(() => __finishSnowballTrial!());
    await expect.poll(() => page.evaluate(() => __snowballTrialObservation?.phase)).toBe("results");
    const rematch = button(page, "Rematch");
    await expect(rematch).toBeVisible();
    if (id === "timber-pass") {
      await expect(page.getByRole("region", { name: "Match details" })).toContainText("Timber Pass");
      await expect(page.locator("#stage canvas:not([data-diorama])")).toHaveAttribute("data-camera-mode", "overview");
    }
    await page.screenshot({ path: artifact(`royale-${id}-results.png`) });
    await rematch.click();
    const next = await launch(page, id, "snowball", trial ? "practice" : "match", `royale-${id}-rematch`);
    expect(next.sequence).toBe(original.sequence! + 1);
    expect(next.snowballMap).toEqual(original.snowballMap);
    await writeFile(artifact(`royale-${id}-rematch-transition.json`), JSON.stringify({ original, next }, null, 2) + "\n");
  });
}

test("a private Snowball court copies an invite URL without the local trial flag", async ({ page, context, baseURL }) => {
  const port = Number(new URL(baseURL!).port) + 1;
  const client = new Client(`http://127.0.0.1:${port}`);
  const privateCourt = await client.create("cryptball", {
    build: BUILD, protocol: PROTOCOL, private: true, sportId: "snowball", name: "Fixture",
  });
  privateCourt.onMessage("*", () => {});
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const entry = new URL(trialURL, baseURL);
    entry.searchParams.set("room", privateCourt.roomId);
    await page.goto(entry.href);
    await page.getByRole("textbox", { name: "Player name" }).fill("Trial guest");
    await button(page, "Continue").click();
    await expect(picker(page)).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).searchParams.get("snowballTrial")).toBe("1");
    await button(page, "Copy invite").click();
    await expect(button(page, "Invite copied")).toBeVisible();
    const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(copied.origin).toBe(entry.origin);
    expect(copied.searchParams.get("room")).toBe(privateCourt.roomId);
    expect(copied.searchParams.get("sport")).toBe("snowball");
    expect(copied.searchParams.has("snowballTrial")).toBe(false);
    await writeFile(artifact("private-invite.json"), JSON.stringify({ entry: entry.href, copied: copied.href }, null, 2) + "\n");
  } finally {
    await privateCourt.leave();
  }
});

test("after returning through Title, public matchmaking has no trial fields and Cryptball has no selector", async ({ page }) => {
  await page.route("**/matchmake/joinOrCreate/cryptball", route => route.fulfill({
    status: 400, contentType: "application/json", body: '{"error":"test interception","code":400}',
  }));
  await page.goto(trialURL);
  await button(page, "Single player").click();
  await mapChoice(page, "Timber Pass").click();
  await page.keyboard.press("Escape");
  await button(page, "Play online").click();
  await expect(picker(page)).toHaveCount(0);
  await button(page, "Find a match").click();
  await expect(picker(page)).toHaveCount(0);
  await page.getByRole("textbox").first().fill("Trial test");
  const request = page.waitForRequest("**/matchmake/joinOrCreate/cryptball");
  await button(page, "Continue").click();
  const body = (await request).postDataJSON();
  expect(body).toMatchObject({ sportId: "snowball", private: false });
  expect(JSON.stringify(body)).not.toMatch(/snowballTrial|snowballMap|timber-pass|lantern-lodge|open-yard/);
  await button(page, "Back").click();
  await page.locator('button[data-sport="cryptball"]').click();
  await button(page, "Single player").click();
  await expect(picker(page)).toHaveCount(0);
  await launch(page, undefined, "cryptball", "match");
});
