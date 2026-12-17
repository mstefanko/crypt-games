import { expect, test, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snowballPresetValues } from "../src/snowball-camera";
import type { portrait } from "./snowball-portrait-probe";

type Probe = typeof portrait;
type Sample = ReturnType<Probe["read"]>;
type Fixture = NonNullable<Parameters<Probe["reset"]>[1]>;
type Scenario = Parameters<Probe["reset"]>[0];
type Marker = { x: number; y: number; label: string; color: string; labelDy?: number };
const modes = ["snowball", "snowball-teams"] as const;
const renderers = ["classic", "three"] as const;
const layouts = [
  { name: "portrait", width: 390, height: 844, dpr: 2, preset: "Custom",
    camera: { tilt: 52, rotation: 0, zoom: 150, source: "Standard" }, follow: true },
  { name: "landscape", width: 844, height: 390, dpr: 2, preset: "Isometric", follow: true },
  { name: "desktop", width: 1280, height: 800, dpr: 1, preset: "Tactical", follow: false },
] as const;
const portraitRotations = [
  { ...layouts[0], name: "portrait-isometric", preset: "Isometric", camera: undefined },
  { ...layouts[0], name: "portrait-minus45", camera: { tilt: 52, rotation: -45, zoom: 150, source: "Standard" } },
  { ...layouts[0], name: "portrait-plus45", camera: { tilt: 52, rotation: 45, zoom: 150, source: "Standard" } },
] as const;
type Layout = typeof layouts[number] | typeof portraitRotations[number];
const stamp = "2026-12-10T15:00:00Z";
const yardSeed = 1622171537;
const gameUrl = (renderer: string) => `./?sport=snowball&renderer=${renderer}`;

async function artifact(filename: string) {
  const root = process.env.PORTRAIT_EVIDENCE;
  if (!root) return test.info().outputPath(filename);
  await mkdir(root, { recursive: true });
  return join(root, filename);
}

async function json(filename: string, data: unknown) {
  await writeFile(await artifact(filename), JSON.stringify(data, null, 2) + "\n");
}

async function capture(page: Page, name: string, lines: string[], markers: Marker[] = []) {
  await page.evaluate(({ lines, markers }) => {
    const layer = document.createElement("div");
    layer.id = "portrait-evidence-annotation";
    layer.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;color:white;font:600 12px/1.4 monospace";
    const caption = document.createElement("div");
    caption.style.cssText = "position:absolute;left:6px;right:6px;padding:6px 9px;background:#101827ed;border-left:3px solid #f9cc78";
    const hud = document.querySelector("#hud")?.getBoundingClientRect();
    if (hud?.height) caption.style.top = `${Math.max(6, Math.ceil(hud.bottom) + 6)}px`;
    else caption.style.bottom = "6px";
    for (const line of lines) caption.append(Object.assign(document.createElement("div"), { textContent: line }));
    layer.append(caption);
    for (const { x, y, label, color, labelDy = -18 } of markers) {
      if (x < 0 || x > innerWidth || y < 0 || y > innerHeight) continue;
      const mark = document.createElement("div");
      mark.style.cssText = `position:absolute;left:${Math.round(x)}px;top:${Math.round(y)}px;border:2px solid ${color};border-radius:50%;width:24px;height:24px;transform:translate(-50%,-50%)`;
      const text = document.createElement("div");
      text.style.cssText = `position:absolute;left:${Math.min(innerWidth - 116, Math.max(4, x + 15))}px;top:${Math.max(3, y + labelDy)}px;padding:2px 4px;background:#101827ed;color:${color}`;
      text.textContent = label;
      layer.append(mark, text);
    }
    document.body.append(layer);
  }, { lines, markers });
  try {
    await page.screenshot({ path: await artifact(`${name}.png`), scale: "css" });
  } finally {
    await page.locator("#portrait-evidence-annotation").evaluate(element => element.remove());
  }
}

async function start(page: Page, mode: typeof modes[number], renderer: string, layout: Layout) {
  await page.clock.setFixedTime(new Date(stamp));
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(({ layout }) => {
    localStorage.setItem("cryptball-preferences", JSON.stringify({
      snowballOverview: !layout.follow, snowballTeamFollow: layout.follow,
      snowballCamera: layout.preset, snowballCustomCamera: "camera" in layout ? layout.camera : undefined,
      music: 0, effects: 0,
    }));
    const pad = {
      id: "portrait-test-pad", connected: true, mapping: "standard", index: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 11 }, () => ({ pressed: false, value: 0 })),
    };
    Object.defineProperty(navigator, "getGamepads", { value: () => [pad] });
  }, { layout });
  await page.goto(gameUrl(renderer));
  await page.getByRole("button", { name: "Single player", exact: true }).click();
  if (mode === "snowball-teams") await page.getByRole("button", { name: "Teams", exact: true }).click();
  await page.getByRole("button", { name: "Begin", exact: true }).click();
  const portraitContinue = page.locator("#portrait-continue");
  if (layout.height > layout.width) {
    await expect(portraitContinue).toBeVisible();
    await portraitContinue.click();
  }
  const game = page.locator("#game");
  const canvas = page.locator("canvas:not([data-diorama])");
  await expect(game).toHaveAttribute("data-phase", "play", { timeout: 30_000 });
  await expect(canvas).toHaveAttribute("data-rendered-players", "8");
  await expect(canvas).toHaveAttribute("data-court-renderer", renderer, { timeout: 25_000 });
  await expect(canvas).toHaveAttribute("data-camera-preset", renderer === "classic" ? "Standard" : layout.preset);
  const seed = await page.evaluate(() =>
    __portrait.checkpoint()?.rng.streams.find(stream => stream.owner === "cryptball" && stream.name === "ai")?.seed);
  expect(seed, "Yard authority AI seed").toBe(yardSeed);
  return { game, canvas, errors };
}

function tally(rows: Sample[], singleShooter: boolean) {
  const firstShot = rows.find(row => row.shots.length);
  const hit = rows.find(row => row.local.hp < rows[0].local.hp);
  const firstCue = rows.find(row => row.warning);
  const inside = rows.find(row => row.shots.some(shot => shot.inside));
  const paintedWarningTicks = rows.filter(row => row.warning).map(row => row.tick);
  const offscreenSamples = singleShooter && hit ? rows.filter(row =>
    row.following && row.authorityTick < hit.authorityTick &&
    row.shots.some(shot => !shot.inside)) : [];
  const firstOffscreen = offscreenSamples[0];
  // The existing opportunity fields describe the 30 ticks before impact.
  const opportunities = hit ? offscreenSamples.filter(row => row.authorityTick >= hit.authorityTick - 30) : [];
  const opportunity = opportunities.length && hit ? hit.authorityTick - opportunities[0].authorityTick : null;
  return {
    launchTick: firstShot?.tick ?? null,
    hitTick: hit?.authorityTick ?? null,
    warningTick: firstCue?.tick ?? null,
    lastWarningTick: paintedWarningTicks.at(-1) ?? null,
    paintedWarningTicks,
    paintedDurationTicks: paintedWarningTicks.length,
    firstBallInsideSafeViewTick: inside?.tick ?? null,
    leadToSafeViewTicks: firstCue && inside ? inside.tick - firstCue.tick : null,
    firstOffscreenOpportunityTick: firstOffscreen?.authorityTick ?? null,
    firstOffscreenOpportunityLeadTicks: hit && firstOffscreen ? hit.authorityTick - firstOffscreen.authorityTick : null,
    opportunitySampleTicks: opportunities.map(row => row.authorityTick),
    forecastEligibleTicks: rows.filter(row => row.shots.some(shot => shot.forecastEligible)).map(row => row.tick),
    opportunityTicks: opportunity,
    leadTicks: hit && firstCue ? hit.authorityTick - firstCue.tick : null,
    shortOpportunity: opportunity !== null && opportunity < 24,
    offscreenOriginHit: !!hit && !!firstShot && !firstShot.rival.footInside,
    unwarnedOffscreenOriginHit: !!hit && !!firstShot && !firstShot.rival.footInside && !firstCue,
    coveredOriginAtLaunch: firstShot?.rival.coveredFoot ?? null,
    coveredOffscreenVisibleProjectileTicks: rows.filter(row =>
      row.rival.coveredFoot && !row.rival.standingPoseIntersects && row.shots.some(shot => shot.inside)).map(row => row.tick),
    duelTicks: rows.filter(row => row.duel).map(row => row.tick),
    simultaneousForecastTicks: rows.filter(row => row.shots.filter(shot => shot.forecastEligible).length > 1).map(row => row.tick),
  };
}

function checkProjection(points: ReturnType<Probe["projection"]>, renderer: string) {
  for (const point of points) {
    expect(point.continuousError).toBeLessThan(2);
    if (point.inFrame) expect(point.cssPixelError).toBeLessThan(2);
    if (renderer === "three") {
      expect(point.registration).toHaveLength(2);
      for (const sample of point.registration!) {
        expect(sample.cssError).toBeLessThan(2);
        expect(sample.worldError).toBeLessThan(2);
      }
    }
  }
}

const fixtures: Record<string, Partial<Record<Scenario, Fixture>>> = {
  classic: {
    short: { target: [0, 67], shooter: [-133, 67], cameraAnchor: [43, 67] },
    "edge-entry": { target: [0, 67], shooter: [-167, 67] },
  },
  zoom: { "edge-entry": { target: [0, 67], shooter: [-117, 67] } },
  "portrait-isometric": {
    long: { target: [0, 67], shooter: [-229, 67], cameraAnchor: [43, 67] },
    short: { target: [-139, -85], shooter: [-219, 43], cameraAnchor: [-114, -85] },
    "edge-entry": { target: [-179, -77], shooter: [-211, 83], cameraAnchor: [-163, -77] },
  },
  "portrait-minus45": {
    long: { target: [-27, 83], shooter: [-227, -53] },
    short: { target: [157, -61], shooter: [229, 75] },
    "edge-entry": { target: [-203, 3], shooter: [-49, 35] },
  },
  "portrait-plus45": {
    long: { target: [-163, 67], shooter: [53, -37] },
    short: { target: [-179, -77], shooter: [-235, 67] },
    "edge-entry": { target: [-235, 27], shooter: [-75, 11] },
  },
};

async function runScenario(page: Page, name: string, scenario: Scenario, fixture?: Fixture, portraitFollow = false) {
  const label = `${name}-${scenario}`;
  const initial = await page.evaluate(async ({ scenario, fixture }) => {
    await __portrait.prepare(scenario, fixture);
    return __portrait.read();
  }, { scenario, fixture });
  const camera = await page.locator("canvas:not([data-diorama])").getAttribute("data-camera-preset");
  const renderer = name.endsWith("-classic") ? "Classic" : "3D";
  const mode = initial.sportId === "snowball" ? "Royale" : "Teams";
  const caption = `${mode} · ${renderer} ${camera} · ${scenario}`;
  if (portraitFollow) expect(initial.following).toBe(true);
  if (scenario === "duel" || scenario === "covered-duel") {
    await json(`${label}.json`, initial);
    if (scenario === "covered-duel") {
      expect(initial.rival.coveredFoot).toBe(true);
      expect(initial.rival.standingPoseIntersects).toBe(true);
    }
    if (initial.duel) await capture(page, label, [`RUNTIME YARD · ${caption}`,
      `Gold duel bearing · authority t${initial.authorityTick}`],
    [{ ...initial.duel.screen, label: "duel bearing", color: "#ffd371" }]);
    return;
  }

  const rows = await page.evaluate(() => __portrait.tape());
  const totals = tally(rows, scenario !== "simultaneous");
  const first = rows.find(row => row.shots.length);
  const hudClear = rows.filter(row => row.warning).every(row => row.exclusions.every(mask => {
    const { x, y } = row.warning!;
    return x + 10 <= mask.x + 1e-6 || x - 10 >= mask.x + mask.width - 1e-6 ||
      y + 10 <= mask.y + 1e-6 || y - 10 >= mask.y + mask.height - 1e-6;
  }));
  const clearCoveredRivalSample = rows.find(row => row.rival.coveredFoot && !row.rival.standingPoseIntersects &&
    row.shots.some(shot => shot.insetFromSafeEdge >= 25 && shot.coveredCenterProxy === false));
  await json(`${label}.json`, { fixture, totals, hudClear, clearCoveredRivalSampleTick: clearCoveredRivalSample?.tick, rows });
  expect(first, scenario).toBeDefined();
  if (["long", "short", "edge-entry", "visible-at-launch", "visible", "masked"].includes(scenario)) {
    expect(totals.hitTick, scenario).not.toBeNull();
  }
  // Assert fixture geometry and the M0 lead target. Record gaps separately.
  if (portraitFollow && scenario === "long") {
    expect(totals.opportunityTicks).toBeGreaterThanOrEqual(24);
    expect(totals.leadTicks).toBeGreaterThanOrEqual(24);
  }
  if (portraitFollow && scenario === "short") expect(totals.shortOpportunity).toBe(true);
  if (scenario === "edge-entry") {
    expect(first?.shots[0].inside).toBe(false);
    expect(totals.opportunityTicks).toBeGreaterThan(0);
    expect(totals.firstBallInsideSafeViewTick).not.toBeNull();
  }
  if (scenario === "visible-at-launch") {
    expect(first?.rival.footInside).toBe(false);
    expect(first?.shots[0].inside).toBe(true);
  }
  if (scenario === "covered-flight" || scenario === "covered-flight-duel") {
    expect(totals.coveredOriginAtLaunch).toBe(true);
    expect(first?.rival.standingPoseIntersects).toBe(false);
    expect(clearCoveredRivalSample).toBeDefined();
  }
  if (scenario === "simultaneous") expect(totals.simultaneousForecastTicks.length).toBeGreaterThan(0);
  expect(hudClear).toBe(true);

  const replay = (from: number, through: number) => page.evaluate(async ({ scenario, fixture, from, through }) => {
    await __portrait.prepare(scenario, fixture);
    return (await __portrait.tape({ from, through })).at(-1)!;
  }, { scenario, fixture, from, through });
  const entryTick = clearCoveredRivalSample?.tick ?? totals.firstBallInsideSafeViewTick;
  if (entryTick !== null && ["edge-entry", "visible-at-launch", "covered-flight", "covered-flight-duel"].includes(scenario)) {
    const frame = await replay(entryTick, entryTick);
    const ball = frame.shots[0];
    await capture(page, label, [`RUNTIME YARD · ${caption} · t${frame.tick}`,
      `First safe-view center t${totals.firstBallInsideSafeViewTick} · authority HP drop t${totals.hitTick ?? "none"}`,
      `Shooter foot ${frame.rival.footInside ? "in frame" : "offscreen"} · ${frame.duel ? "duel bearing painted" : "no duel bearing"}`],
    [...(ball ? [{ ...ball.screen, label: "ball center", color: "#fff095", labelDy: -28 },
      { ...ball.groundAnchor, label: "ground anchor", color: "#77ecff", labelDy: 10 }] : []),
    ...(frame.duel ? [{ ...frame.duel.screen, label: "duel bearing", color: "#ffd371", labelDy: 7 }] : [])]);
  }
  if (totals.warningTick !== null && ["long", "short", "covered-flight", "covered-flight-duel", "simultaneous"].includes(scenario)) {
    const captureTick = totals.simultaneousForecastTicks[0] ?? totals.warningTick;
    const frame = await replay(captureTick, captureTick + 2);
    expect(frame.warning, `${label}: warning replay at t${captureTick}–${captureTick + 2}`).toBeDefined();
    await capture(page, `${label}-warning`, [`RUNTIME YARD · ${caption} · t${frame.tick}`,
      `First paint t${totals.warningTick} · painted ${totals.paintedDurationTicks} ticks · lead ${totals.leadTicks ?? "n/a"}`,
      ...(scenario === "simultaneous" ? [`${frame.shots.filter(shot => shot.forecastEligible).length} forecast-eligible · one edge cue`] : [])],
    [{ ...frame.warning!.screen, label: "warning", color: "#fff095" }, { ...frame.local.screen, label: "local foot", color: "#77ecff" }]);

    if (portraitFollow && scenario === "long" && (name.endsWith("-classic") || name.startsWith("runtime-portrait-snowball"))) {
      const maskTick = totals.warningTick + 3;
      await replay(maskTick, maskTick);
      const before = await page.evaluate(async () => {
        await __portrait.settle();
        return __portrait.read();
      });
      expect(before.warning).toBeDefined();
      const shifted = await page.evaluate(async cue => {
        __portrait.block(cue);
        await __portrait.settle();
        return __portrait.read();
      }, before.warning!);
      await json(`${name}-relocation.json`, { before, after: shifted });
      expect(shifted.warning).toBeDefined();
      expect(Math.hypot(shifted.warning!.x - before.warning!.x, shifted.warning!.y - before.warning!.y)).toBeGreaterThanOrEqual(29.9);
      await capture(page, `${name}-relocation`, ["RUNTIME YARD · synthetic exclusion measurement",
        "Edge cue moves around a 40×40 logical-pixel mask"],
      [{ ...before.warning!.screen, label: "masked point", color: "#ffb0af" },
        { ...shifted.warning!.screen, label: "moved cue", color: "#fff095" }]);
    }
  }
}

for (const layout of portraitRotations) {
  test.describe(layout.name, () => {
    test.use({ viewport: { width: layout.width, height: layout.height }, deviceScaleFactor: layout.dpr,
      hasTouch: true, isMobile: true });
    for (const mode of modes) test(`runtime Yard ${mode} three`, async ({ page }) => {
      const { canvas, errors } = await start(page, mode, "three", layout);
      const name = `runtime-${layout.name}-${mode}-three`;
      const live = await page.evaluate(() => ({ ...__portrait.read(), projection: __portrait.projection(),
        build: __portrait.build, revision: __portrait.revision, hz: __portrait.hz, checkpoint: __portrait.checkpoint() }));
      expect(live.following).toBe(true);
      expect(live.sportId).toBe(mode);
      checkProjection(live.projection, "three");
      await json(`${name}.json`, { live, layout, camera: await canvas.getAttribute("data-camera-preset"),
        browser: page.context().browser()?.version() });
      for (const scenario of ["long", "short", "edge-entry"] as const) {
        await runScenario(page, name, scenario, fixtures[layout.name][scenario], true);
      }
      expect(errors).toEqual([]);
    });
  });
}

for (const layout of layouts) {
  test.describe(layout.name, () => {
    test.use({ viewport: { width: layout.width, height: layout.height }, deviceScaleFactor: layout.dpr,
      hasTouch: layout.name !== "desktop", isMobile: layout.name !== "desktop" });
    for (const mode of modes) for (const renderer of renderers) {
      test(`runtime Yard ${mode} ${renderer}`, async ({ page }) => {
        const { canvas, errors } = await start(page, mode, renderer, layout);
        const name = `runtime-${layout.name}-${mode}-${renderer}`;
        const live = await page.evaluate(() => ({ ...__portrait.read(), projection: __portrait.projection(),
          build: __portrait.build, revision: __portrait.revision, hz: __portrait.hz, checkpoint: __portrait.checkpoint() }));
        expect(live.sportId).toBe(mode);
        expect(live.hz).toBe(60);
        expect(live.checkpoint?.state.phase).toBe("play");
        checkProjection(live.projection, renderer);
        await capture(page, name, [`RUNTIME YARD · ${mode} · ${renderer} · ${layout.width}×${layout.height}`,
          `${await canvas.getAttribute("data-camera-preset")} · ${live.following ? "follow" : "overview"} · tick ${live.tick} · CSS px · DPR ${live.dpr}`],
        [{ ...live.local.screen, label: "local foot", color: "#fff095" }]);
        const measurements = await page.evaluate(async () => {
          __portrait.reset("long");
          await __portrait.settle();
          const project = __portrait.projection();
          const point = project.find(p => p.inFrame && p.world.x === 55)!;
          const pad = navigator.getGamepads()[0]!;
          (pad.axes as number[])[2] = 1;
          await __portrait.settle();
          const padAim = __portrait.command().aim;
          (pad.axes as number[])[2] = 0;
          return { project, point, padAim, expectedPadAim: __portrait.headingForVector(1, 0) };
        });
        checkProjection(measurements.project, renderer);
        expect(measurements.padAim).toBe(measurements.expectedPadAim);
        const point = measurements.point ?? measurements.project.find(p => p.inFrame)!;
        await page.mouse.move(point.screen.x, point.screen.y);
        await page.evaluate(() => __portrait.settle());
        const mouseAim = await page.evaluate(() => __portrait.command().aim);
        expect(mouseAim).toBe(point.heading);
        await page.keyboard.down("d");
        await page.keyboard.down("ShiftLeft");
        await page.evaluate(() => __portrait.settle());
        const keyboard = await page.evaluate(() => __portrait.command());
        expect(keyboard.sprintHeld).toBe(true);
        expect(Math.hypot(keyboard.moveX!, keyboard.moveY!)).toBeCloseTo(1);
        await page.keyboard.up("ShiftLeft");
        await page.keyboard.up("d");
        let touch;
        if (layout.name !== "desktop") {
          const cdp = await page.context().newCDPSession(page);
          await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
          const anchor = { id: 1, x: Math.round(layout.width * .73), y: Math.round(layout.height * .55) };
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [anchor] });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...anchor, x: anchor.x + 45 }] });
          await page.evaluate(() => __portrait.settle());
          touch = await page.evaluate(() => ({
            command: __portrait.command(), expectedAim: __portrait.headingForVector(45, 0),
          }));
          expect(touch.command.aim).toBe(touch.expectedAim);
          expect(touch.command.strikeHeld).toBe(true);
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await cdp.detach();
        }
        const cases: Scenario[] = layout.name === "portrait" ? [
          "duel", "covered-duel", "long", "short", "edge-entry", "visible-at-launch", "visible",
          "blocked", "masked", "covered-flight", "covered-flight-duel", "simultaneous",
        ] : ["long"];
        for (const scenario of cases) {
          await runScenario(page, name, scenario, layout.name === "portrait" ?
            fixtures[renderer === "classic" ? "classic" : "zoom"][scenario] : undefined,
          layout.name === "portrait");
        }
        await json(`${name}.json`, { live, measurements, mouseAim, keyboard, touch,
          camera: await canvas.getAttribute("data-camera-preset"), browser: page.context().browser()?.version() });
        expect(errors).toEqual([]);
      });
    }
    if (layout.name === "desktop") test("3D camera cuts and custom extrema stay invertible", async ({ page }) => {
      const { canvas, errors } = await start(page, "snowball", "three", layout);
      await page.evaluate(async () => { __portrait.reset("long"); await __portrait.settle(); });
      const read = () => page.evaluate(async () => {
        await __portrait.settle();
        return { ...__portrait.read(), points: __portrait.projection() };
      });
      const frames = [];
      for (const preset of ["Cinematic", "Isometric", "Standard", "Tactical"]) {
        await page.keyboard.press("v");
        await expect(canvas).toHaveAttribute("data-camera-preset", preset);
        frames.push({ preset, ...await read() });
      }
      for (const [label, values] of [
        ["minimum", { tilt: 30, rotation: -45, zoom: 75 }],
        ["maximum", { tilt: 70, rotation: 45, zoom: 150 }],
      ] as const) {
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Adjust camera" }).click();
        for (const [key, value] of Object.entries(values)) {
          const control = page.locator(`#snowball-camera-${key}`);
          await control.evaluate((slider: HTMLInputElement, number) => {
            slider.valueAsNumber = number;
            slider.dispatchEvent(new Event("input", { bubbles: true }));
          }, value);
        }
        await page.getByRole("button", { name: "Done", exact: true }).click();
        await page.getByRole("button", { name: "Resume", exact: true }).click();
        await expect(canvas).toHaveAttribute("data-camera-preset", "Custom");
        const frame = await read();
        frames.push({ preset: label, values, ...frame });
        await capture(page, `runtime-desktop-custom-${label}`, ["RUNTIME YARD · 3D camera editor",
          `tilt ${values.tilt}° · rotation ${values.rotation}° · zoom ${values.zoom}% · ${frame.following ? "follow" : "overview"}`],
        [{ ...frame.local.screen, label: "local foot", color: "#fff095" }]);
      }
      await json("runtime-desktop-camera-extrema.json", frames);
      for (const frame of frames) checkProjection(frame.points, "three");
      expect(errors).toEqual([]);
    });
    test("600 × 288 projection-only aim lead is reversible", async ({ page }) => {
      await page.goto("./?portrait-mock");
      await page.waitForFunction(() => !!globalThis.__portrait);
      for (const mode of modes) {
        const values = "camera" in layout ? layout.camera : snowballPresetValues[layout.preset];
        const run = (lead: boolean) => page.evaluate(args => __portrait.mock(args.values, args.lead, args.mode), { lead, values, mode });
        const results = [];
        for (const lead of [false, true, false]) {
          const frame = await run(lead);
          expect(frame.samples.every(sample => sample.continuousError < 2)).toBe(true);
          const policy = lead ? "aim lead" : "centered";
          if (results.length < 2) await capture(page, `mock-${layout.name}-${mode}-${lead ? "lead" : "centered"}`,
            [`MOCK · 600×288 · ${mode} · ${layout.width}×${layout.height}`,
              `${policy} · aim toward 1 · shared view math · projection only`],
          [{ ...frame.athlete, label: "local anchor", color: "#a2eeff" }]);
          results.push(frame);
        }
        expect(results[2]).toEqual(results[0]);
        await json(`mock-${layout.name}-${mode}.json`, results);
      }
    });
  });
}
