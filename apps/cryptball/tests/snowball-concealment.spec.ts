import { expect, test, type Page } from "@playwright/test";
import { Client } from "@colyseus/sdk";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BUILD, PROTOCOL } from "../protocol";
import type {} from "./snowball-concealment-probe";

const evidence = process.env.SNOWBALL_CONCEALMENT_EVIDENCE!;
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const canvas = (page: Page) => page.locator("canvas:not([data-diorama])");
const phases = ["start", "blocked", "hidden", "packed", "flank", "clear", "return", "reverse-blocked"] as const;

async function launch(page: Page, mode: "snowball" | "snowball-teams", renderer: "classic" | "three", concealment: boolean,
  trial = true, map = "Lantern Lodge", selectable = false) {
  await page.addInitScript(renderer => {
    localStorage.setItem("cryptball-preferences", JSON.stringify({
      snowballOverview: true, snowballTeamFollow: false, snowballCamera: "Custom",
      snowballCustomCamera: { tilt: 52, rotation: 38, zoom: 100, source: "Standard" },
      music: 0, effects: 0, renderer,
    }));
  }, renderer);
  await page.goto(`./?sport=snowball${selectable ? "" : `&renderer=${renderer}`}${trial ? "&snowballTrial=1" : ""}${concealment ? "&snowballConcealment=1" : ""}`);
  await button(page, "Single player").click();
  if (mode === "snowball-teams") await button(page, "Teams").click();
  if (trial) {
    const choice = page.getByRole("radio", { name: map, exact: true });
    await choice.click();
    if (map === "Lantern Lodge")
      await expect(choice).toHaveAccessibleDescription(concealment ? "Trial D · Concealment" : "Experimental");
  } else await expect(page.getByRole("radio", { name: "Lantern Lodge" })).toHaveCount(0);
  await button(page, "Begin").click();
  await expect(canvas(page)).toHaveAttribute("data-sport-id", mode, { timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute("data-court-renderer", renderer, { timeout: 30_000 });
  await page.waitForFunction(() => __concealment.ready());
  if (concealment && trial && map === "Lantern Lodge") {
    await expect(page.locator("#game")).toHaveAttribute("data-snowball-trial-arm", "D");
    await expect(page.locator("#mode-hud")).toContainText("Trial D · Concealment");
  } else await expect(page.locator("#game")).not.toHaveAttribute("data-snowball-trial-arm", "D");
}

for (const mode of ["snowball", "snowball-teams"] as const) {
  for (const renderer of ["classic", "three"] as const) {
    test(`${mode} ${renderer} matched local C and D`, async ({ page }) => {
      await mkdir(evidence, { recursive: true });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      const matched = [];
      for (const concealment of [false, true]) {
        await launch(page, mode, renderer, concealment);
        const arm = concealment ? "D" : "C";
        const prefix = `${mode}-${renderer}-${arm}`;
        const scenes = [];
        for (const phase of phases) {
          const row = await page.evaluate(phase => __concealment.action(phase), phase);
          const { ids } = row;
          expect(row.arm).toBe(concealment);
          expect(row.map?.id).toBe("lantern-lodge");
          expect(row.viewTick).toBe(row.tick);
          const hidden = concealment && (phase === "hidden" || phase === "packed" || phase === "reverse-blocked");
          expect(row.visible.includes(ids.runner)).toBe(!hidden);
          expect(row.classicActors.includes(ids.runner)).toBe(!hidden);
          expect(row.classicActors).toContain(ids.viewer);
          if (ids.ally) expect(row.classicActors).toContain(ids.ally);
          if (renderer === "three") {
            expect(row.threeActors).toBeDefined();
            expect(row.threeActors!.includes(ids.runner)).toBe(!hidden);
          }
          if (phase === "blocked" || phase === "reverse-blocked")
            expect(row.received.some(e => e.coverId === "stove")).toBe(true);
          if (phase === "packed") {
            expect(row.received.some(e => e.type === "snowball-ready" && e.playerId === ids.runner)).toBe(true);
            expect(row.accepted.some(e => e.type === "snowball-ready" && e.playerId === ids.runner)).toBe(!concealment);
            expect(row.balls.some(b => b.holder === ids.runner)).toBe(!concealment);
            if (renderer === "three") expect(row.threeHolders!.includes(ids.runner)).toBe(!concealment);
          }
          if (hidden) {
            expect(row.labels.some(label => label.endsWith(ids.runner))).toBe(false);
            expect(row.duel).toBe("");
          }
          if (phase === "clear") {
            expect(row.received.some(e => ["snowball-hit", "dodge-ding"].includes(e.type) && e.playerId === ids.viewer)).toBe(true);
          }
          if (phase === "return") {
            expect(row.received.some(e => ["snowball-hit", "dodge-ding"].includes(e.type) && e.playerId === ids.runner)).toBe(true);
          }
          scenes.push({ phase, ...row });
          await page.screenshot({ path: join(evidence, `${prefix}-${phase}.png`), scale: "css" });
          if (renderer === "three" && phase === "packed") {
            await page.keyboard.press("KeyV");
            await expect(canvas(page)).not.toHaveAttribute("data-camera-preset", row.camera!);
            await page.evaluate(() => __concealment.settle());
            const cut = await page.evaluate(() => __concealment.sample());
            expect(cut.threeActors!.includes(ids.runner)).toBe(!concealment);
            scenes.push({ phase: "camera-cut", ...cut });
            await page.screenshot({ path: join(evidence, `${prefix}-camera-cut.png`), scale: "css" });
          }
        }
        matched.push(scenes);
        await writeFile(join(evidence, `${prefix}.json`), JSON.stringify(scenes, null, 2));
      }
      expect(matched[1].map(row => row.authority)).toEqual(matched[0].map(row => row.authority));
      expect(errors).toEqual([]);
    });
  }
}

for (const mode of ["snowball", "snowball-teams"] as const) {
  test(`${mode} hidden flight stays concealed through live renderer and camera changes`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const switchRenderer = async (value: "classic" | "three") => {
      const settings = button(page, "Settings");
      if (!await settings.isVisible()) await button(page, "Pause game").click();
      await settings.click({ timeout: 5_000 });
      await page.getByLabel("Court view").selectOption(value);
      await button(page, "Back").click();
      await button(page, "Resume").click();
      await expect(canvas(page)).toHaveAttribute("data-court-renderer", value, { timeout: 30_000 });
      await page.evaluate(() => __concealment.settle());
    };

    await launch(page, mode, "classic", false, true, "Lantern Lodge", true);
    const control = await page.evaluate(() => __concealment.action("hidden-flight"));
    expect(control.runnerProjectile).toBeDefined();
    expect(control.classicActors).toContain(control.ids.runner);
    expect(control.balls.some(ball => ball.x === control.runnerProjectile!.x && ball.y === control.runnerProjectile!.y)).toBe(true);

    await switchRenderer("three");
    const threeControl = await page.evaluate(() => __concealment.sample());
    expect(threeControl.tick).toBe(control.tick);
    expect(threeControl.threeActors).toContain(control.ids.runner);
    expect(threeControl.threeProjectiles).toContain(control.runnerProjectile!.id);

    await launch(page, mode, "classic", true, true, "Lantern Lodge", true);
    const initial = await page.evaluate(() => __concealment.action("hidden-flight"));
    expect(initial.runnerProjectile).toEqual(control.runnerProjectile);
    expect(initial.received.some(event => event.playerId === initial.ids.runner && /-throw$/.test(event.type))).toBe(true);
    expect(initial.accepted.some(event => event.playerId === initial.ids.runner && /-throw$/.test(event.type))).toBe(false);
    const rows = [];
    for (const [phase, renderer] of [["classic", "classic"], ["three", "three"], ["camera-cut", "three"], ["return-classic", "classic"]] as const) {
      if (phase === "three" || phase === "return-classic") await switchRenderer(renderer);
      if (phase === "camera-cut") {
        const before = await canvas(page).getAttribute("data-camera-preset");
        await page.keyboard.press("KeyV");
        await expect(canvas(page)).not.toHaveAttribute("data-camera-preset", before!);
        await page.evaluate(() => __concealment.settle());
      }
      const row = await page.evaluate(() => __concealment.sample());
      expect(row.renderer).toBe(renderer);
      expect(row.tick).toBe(initial.tick);
      expect(row.runnerProjectile).toEqual(initial.runnerProjectile);
      expect(row.visible).not.toContain(row.ids.runner);
      expect(row.classicActors).not.toContain(row.ids.runner);
      expect(row.balls.some(ball => ball.x === row.runnerProjectile!.x && ball.y === row.runnerProjectile!.y)).toBe(false);
      if (renderer === "three") {
        expect(row.threeActors).toBeDefined();
        expect(row.threeActors).not.toContain(row.ids.runner);
        expect(row.threeProjectiles).toBeDefined();
        expect(row.threeProjectiles).not.toContain(row.runnerProjectile!.id);
      }
      rows.push({ phase, ...row });
      await page.screenshot({ path: join(evidence, `${mode}-hidden-flight-${phase}.png`), scale: "css" });
    }
    expect(errors).toEqual([]);
    await writeFile(join(evidence, `${mode}-hidden-flight.json`), JSON.stringify({ control, threeControl, rows }, null, 2));
  });
}

test("the trial switch alone and non-Lodge layouts stay on stock rules", async ({ page }) => {
  await launch(page, "snowball", "classic", true, false);
  expect(await page.evaluate(() => __concealment.sample().map?.id ?? "yard")).toBe("yard");
  await launch(page, "snowball", "classic", true, true, "Expanded Yard");
  expect(await page.evaluate(() => __concealment.sample().map?.id)).toBe("open-yard");
});

test("private invites omit both local trial flags", async ({ page, context }) => {
  const client = new Client("http://127.0.0.1:48250");
  const room = await client.create("cryptball", { build: BUILD, protocol: PROTOCOL, private: true, sportId: "snowball", name: "Fixture" });
  room.onMessage("*", () => {});
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(`./?sport=snowball&snowballTrial=1&snowballConcealment=1&room=${room.roomId}`);
    await page.getByRole("textbox", { name: "Player name" }).fill("Trial guest");
    await button(page, "Continue").click();
    await button(page, "Copy invite").click();
    await expect(button(page, "Invite copied")).toBeVisible();
    const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(copied.searchParams.get("room")).toBe(room.roomId);
    expect(copied.searchParams.has("snowballTrial")).toBe(false);
    expect(copied.searchParams.has("snowballConcealment")).toBe(false);
    await expect(page.locator("#game")).not.toHaveAttribute("data-snowball-trial-arm", "D");
    await writeFile(join(evidence, "private-invite.json"), JSON.stringify({ input: page.url(), copied: copied.href }, null, 2));
  } finally {
    await room.leave();
  }
});
