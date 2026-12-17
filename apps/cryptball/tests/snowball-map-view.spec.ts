import { expect, test, type Page } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {} from "./snowball-map-view-probe";
import { snowballCoverColors } from "../src/snowball-map-view";

const modes = ["snowball", "snowball-teams"] as const;
const renderers = ["classic", "three"] as const;
const maps = ["yard", "expanded-yard"] as const;
const layouts = [
  { name: "portrait", width: 390, height: 844, mobile: true },
  { name: "landscape", width: 844, height: 390, mobile: true },
  { name: "desktop", width: 1280, height: 800, mobile: false },
] as const;
type Layout = typeof layouts[number];
type Samples = ReturnType<typeof __mapView.measurements>;
const canvas = (page: Page) => page.locator("canvas:not([data-diorama])");

async function artifact(name: string) {
  const root = process.env.MAP_VIEW_EVIDENCE;
  if (!root) return test.info().outputPath(name);
  await mkdir(root, { recursive: true });
  return join(root, name);
}

async function record(name: string, value: unknown) {
  await writeFile(await artifact(name + ".json"), JSON.stringify(value, null, 2) + "\n");
}

async function live(page: Page, layout: Layout, renderer: typeof renderers[number], sport: string) {
  if (layout.name === "portrait") {
    const proceed = page.locator("#portrait-continue");
    await expect(proceed).toBeVisible();
    await proceed.click();
  }
  await expect(page.locator("#game")).toHaveAttribute("data-phase", "play", { timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute("data-court-renderer", renderer);
  await expect(canvas(page)).toHaveAttribute("data-sport-id", sport);
  await page.waitForFunction(() => !!__mapView.baseline());
  await page.evaluate(() => __mapView.settle());
}

async function start(page: Page, layout: Layout, map: string, mode: typeof modes[number], renderer: typeof renderers[number]) {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(({ portrait }) => {
    localStorage.setItem("cryptball-preferences", JSON.stringify({
      snowballOverview: false, snowballTeamFollow: true,
      snowballCamera: portrait ? "Custom" : "Isometric",
      snowballCustomCamera: portrait ? { tilt: 52, rotation: 0, zoom: 150, source: "Standard" } : undefined,
      music: 0, effects: 0,
    }));
    const pad = {
      id: "map-view-pad", connected: true, mapping: "standard", index: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 11 }, () => ({ pressed: false, value: 0 })),
    };
    Object.defineProperty(navigator, "getGamepads", { value: () => [pad] });
  }, { portrait: layout.name === "portrait" });
  await page.goto(`./?sport=snowball&renderer=${renderer}&map-view=${map}`);
  await page.getByRole("button", { name: "Single player", exact: true }).click();
  if (mode === "snowball-teams") await page.getByRole("button", { name: "Teams", exact: true }).click();
  await page.getByRole("button", { name: "Begin", exact: true }).click();
  await live(page, layout, renderer, mode);
  return errors;
}

function checkProjection(sample: Samples) {
  for (const point of sample.points) {
    expect(point.continuous).toBeLessThan(2);
    if (point.inside) expect(point.rounded).toBeLessThan(2);
    if (sample.renderer === "three") {
      expect(point.registration).toHaveLength(2);
      expect(Math.max(...point.registration!)).toBeLessThan(2);
    }
  }
}

function checkWarningLead(available: number | undefined, paintLead: number | undefined) {
  expect(available).toBeGreaterThan(0);
  if (available! < 24) expect(paintLead).toBe(available);
  else expect(paintLead).toBeGreaterThanOrEqual(24);
}

async function checkExpandedFloor(page: Page, sample: Samples, name: string) {
  const points = sample.points.filter(point => point.world.y === 20);
  expect(points).toHaveLength(2);
  expect(points.every(point => point.inside)).toBe(true);
  const png = await page.screenshot({ path: await artifact(name + "-floor.png"), scale: "css",
    style: "#game > :not(#stage) { visibility: hidden !important; }" });
  const pixels = await page.evaluate(async ({ image, points }) => {
    const bitmap = await createImageBitmap(await (await fetch("data:image/png;base64," + image)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return points.map(({ x, y }) => [...ctx.getImageData(Math.round(x) - 2, Math.round(y) - 2, 5, 5).data]);
  }, { image: png.toString("base64"), points: points.map(point => point.screen) });
  const expected = [16, 8, 0].map(shift => (snowballCoverColors.ground >> shift) & 255);
  const matches = pixels.map(patch => patch.filter((_, i) => i % 4 === 0 &&
    expected.every((channel, j) => Math.abs(patch[i + j]! - channel) <= 3)).length);
  await record(name + "-floor", { points, expected, matches, pixels });
  expect(matches[0], "expanded floor beyond the Yard boundary").toBeGreaterThanOrEqual(20);
  expect(matches[1], "background beyond the expanded boundary").toBe(0);
}

function sameMapSlope(samples: { index: number; bytes: number }[]) {
  const mean = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length;
  const center = mean(samples.map(sample => sample.index));
  const average = mean(samples.map(sample => sample.bytes));
  return samples.reduce((sum, { index, bytes }) => sum + (index - center) * (bytes - average), 0) /
    samples.reduce((sum, { index }) => sum + (index - center) ** 2, 0);
}

for (const layout of layouts) test.describe(layout.name, () => {
  test.use({ viewport: { width: layout.width, height: layout.height }, hasTouch: layout.mobile,
    isMobile: layout.mobile, deviceScaleFactor: layout.mobile ? 2 : 1 });
  for (const map of maps) for (const mode of modes) for (const renderer of renderers) {
    test(`${map} ${mode} ${renderer}`, async ({ page }) => {
      const errors = await start(page, layout, map, mode, renderer);
      const initial = await page.evaluate(() => __mapView.measurements());
      expect(initial.map?.id).toBe(map);
      checkProjection(initial);
      const name = `${layout.name}-${map}-${mode}-${renderer}`;
      await page.screenshot({ path: await artifact(name + ".png"), scale: "css" });
      if (layout.name === "desktop" && map === "expanded-yard" && mode === "snowball")
        await checkExpandedFloor(page, initial, name);
      let controls, rows, lead;
      if (layout.name === "portrait") {
        expect(initial.following).toBe(true);
        const lane = map === "yard" ? 67 : 114;
        rows = await page.evaluate(args => __mapView.tape(args), {
          target: [0, lane] as [number, number], shooter: [map === "yard" ? -229 : -249, lane] as [number, number],
          anchor: renderer === "classic" ? [40, lane] as [number, number] : undefined,
        });
        const hit = rows.find(row => row.health < rows![0]!.health);
        const offscreen = rows.find(row => row.outside);
        const paint = rows.find(row => row.warning);
        lead = { hit: hit?.tick, firstOffscreen: offscreen?.tick, firstPaint: paint?.tick,
          available: hit && offscreen ? hit.tick - offscreen.tick : undefined,
          warning: hit && paint ? hit.tick - paint.tick : undefined,
          paintTicks: rows.filter(row => row.warning).length };
        await record(name + "-flight", { lead, rows });
        expect(hit, "Scripted trajectory damaged its stationary target").toBeDefined();
        checkWarningLead(lead.available, lead.warning);
        expect(rows.every(row => row.insideSafe && !row.overlapsHud)).toBe(true);

        const pad = await page.evaluate(async () => {
          __mapView.freeze();
          await __mapView.settle();
          const pad = navigator.getGamepads()[0]!;
          (pad.axes as number[])[2] = 1;
          await __mapView.settle();
          const actual = __mapView.command().aim;
          (pad.axes as number[])[2] = 0;
          return { actual, expected: __mapView.vectorHeading(1, 0) };
        });
        expect(pad.actual).toBe(pad.expected);
        const point = await page.evaluate(() => __mapView.measurements().points.find(p => p.inside && p.world.x === 55));
        if (point) {
          await page.mouse.move(Math.round(point.screen.x), Math.round(point.screen.y));
          await page.evaluate(() => __mapView.settle());
          expect(await page.evaluate(() => __mapView.command().aim)).toBe(point.aim);
        }
        await page.keyboard.down("KeyD");
        await page.keyboard.down("ShiftLeft");
        await page.evaluate(() => __mapView.settle());
        const keys = await page.evaluate(() => __mapView.command());
        expect(keys.sprintHeld).toBe(true);
        expect(Math.hypot(keys.moveX!, keys.moveY!)).toBeCloseTo(1);
        await page.keyboard.up("ShiftLeft");
        await page.keyboard.up("KeyD");
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        const anchor = { id: 1, x: Math.round(layout.width * .73), y: Math.round(layout.height * .55) };
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [anchor] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...anchor, x: anchor.x + 45 }] });
        await page.evaluate(() => __mapView.settle());
        const touch = await page.evaluate(() => ({ actual: __mapView.command(), expected: __mapView.vectorHeading(45, 0) }));
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await cdp.detach();
        expect(touch.actual.aim).toBe(touch.expected);
        controls = { pad, pointer: point, keys, touch };
      }
      await record(name, { initial, lead, controls, browser: page.context().browser()?.version() });
      expect(errors).toEqual([]);
    });
  }
});

test.describe("covered portrait flight", () => {
  const layout = layouts[0];
  test.use({ viewport: { width: layout.width, height: layout.height }, hasTouch: true,
    isMobile: true, deviceScaleFactor: 2 });
  for (const map of maps) for (const mode of modes) test(`${map} ${mode} early-entry warning`, async ({ page }) => {
    const errors = await start(page, layout, map, mode, "classic");
    const rows = await page.evaluate(() => __mapView.tape({ target: [178, -71], shooter: [-55, -71] }));
    const hit = rows.find(row => row.health < rows[0]!.health);
    const firstOutside = rows.find(row => row.outside);
    const firstWarning = rows.find(row => row.warning);
    const lead = hit && firstWarning ? hit.tick - firstWarning.tick : undefined;
    await record(`early-entry-${map}-${mode}`, { hit: hit?.tick, firstOutside: firstOutside?.tick,
      firstWarning: firstWarning?.tick, lead, rows });
    expect(hit).toBeDefined();
    expect(firstOutside).toBeDefined();
    expect(lead).toBeGreaterThanOrEqual(24);
    expect(rows.every(row => row.insideSafe && !row.overlapsHud)).toBe(true);
    if (map === "expanded-yard" && mode === "snowball") {
      await page.evaluate(() => __mapView.tape({ target: [178, -71], shooter: [-55, -71], stopAtWarning: true }));
      await page.screenshot({ path: await artifact("expanded-early-entry-warning.png"), scale: "css" });
    }
    const short = await page.evaluate(lane => __mapView.tape({
      target: [0, lane], shooter: [-133, lane], anchor: [43, lane],
    }), map === "yard" ? 67 : 114);
    const shortHit = short.find(row => row.health < short[0]!.health);
    const shortOffscreen = short.find(row => row.outside);
    const shortPaint = short.find(row => row.warning);
    const shortLead = shortHit && shortOffscreen ? shortHit.tick - shortOffscreen.tick : undefined;
    const paintLead = shortHit && shortPaint ? shortHit.tick - shortPaint.tick : undefined;
    await record(`short-${map}-${mode}`, { hit: shortHit?.tick, opportunity: shortLead, warning: paintLead, rows: short });
    expect(shortHit).toBeDefined();
    expect(shortLead).toBeLessThan(24);
    checkWarningLead(shortLead, paintLead);
    expect(short.every(row => row.insideSafe && !row.overlapsHud)).toBe(true);
    expect(errors).toEqual([]);
  });
});

test.describe("renderer lifecycle", () => {
  const layout = layouts[2];
  test.use({ viewport: { width: layout.width, height: layout.height } });
  test("alternate maps survive 24 switches, camera extrema, and Classic fallback", async ({ page }) => {
    test.setTimeout(240_000);
    const errors = await start(page, layout, "yard", "snowball", "three");
    const samples: { index: number; map: typeof maps[number]; memory: Awaited<ReturnType<typeof memory>> }[] = [];
    const cdp = await page.context().newCDPSession(page);
    async function memory() {
      await cdp.send("HeapProfiler.collectGarbage");
      return { ...await cdp.send("Runtime.getHeapUsage"), ...await cdp.send("Memory.getDOMCounters"),
        attachedThree: await page.locator("canvas[data-diorama]").count(),
        lifecycle: await page.evaluate(() => ({ stages: __mapView.stages(), arena: __mapView.retained() })) };
    }
    async function heapSnapshot(index: number) {
      if (!process.env.MAP_VIEW_HEAP_SNAPSHOTS) return;
      const stream = createWriteStream(await artifact(`switch-${index}.heapsnapshot`));
      const chunk = ({ chunk }: { chunk: string }) => stream.write(chunk);
      cdp.on("HeapProfiler.addHeapSnapshotChunk", chunk);
      try {
        await cdp.send("HeapProfiler.takeHeapSnapshot");
      } finally {
        cdp.off("HeapProfiler.addHeapSnapshotChunk", chunk);
        stream.end();
        await finished(stream);
      }
    }
    const before = await memory();
    for (let i = 0; i < 24; i++) {
      const map = i % 2 ? "yard" : "expanded-yard";
      await page.evaluate<void, typeof maps[number]>(map => __mapView.switchTo!("snowball", map), map);
      await live(page, layout, "three", "snowball");
      const sample = await page.evaluate(() => __mapView.measurements());
      expect(sample.map?.id).toBe(map);
      checkProjection(sample);
      const current = await memory();
      samples.push({ index: i + 1, map, memory: current });
      if (i === 3 || i === 23) await heapSnapshot(i + 1);
      expect(current.attachedThree).toBe(1);
      expect(current.documents).toBe(1);
      expect(current.lifecycle.stages).toEqual({ drawn: before.lifecycle.stages.drawn + i + 1,
        disposed: before.lifecycle.stages.disposed + i + 1, retained: 1, live: 1 });
      expect(current.lifecycle.arena).toEqual({ arenasCreated: before.lifecycle.arena.arenasCreated + i + 1,
        retiredArenas: 0, retiredLayers: 0, retiredLayersAlive: 0, retiredContextsAlive: 0, retiredSessions: 0 });
      expect(current.nodes).toBeLessThanOrEqual(before.nodes + 4);
      expect(current.jsEventListeners).toBeLessThanOrEqual(before.jsEventListeners + 4);
    }
    const after = await memory();
    const slopes = Object.fromEntries(maps.map(map => {
      const sameMap = samples.filter(sample => sample.map === map && sample.index > 4);
      const slope = (field: "usedSize" | "backingStorageSize", start: number) =>
        sameMapSlope(sameMap.filter(sample => sample.index > start)
          .map(({ index, memory }) => ({ index, bytes: memory[field] })));
      return [map, { heapBytesPerSwitch: slope("usedSize", 4), backingBytesPerSwitch: slope("backingStorageSize", 4),
        last12HeapBytesPerSwitch: slope("usedSize", 12), last12BackingBytesPerSwitch: slope("backingStorageSize", 12) }];
    }));
    await record("switch-memory", { before, after, samples, slopes, browser: page.context().browser()?.version() });

    await page.evaluate(() => __mapView.switchTo!("snowball", "expanded-yard"));
    await live(page, layout, "three", "snowball");
    const cameras = [];
    for (const preset of ["Standard", "Tactical", "Cinematic", "Isometric"]) {
      await page.keyboard.press("v");
      await expect(canvas(page)).toHaveAttribute("data-camera-preset", preset);
      const sample = await page.evaluate(() => __mapView.measurements());
      checkProjection(sample);
      cameras.push(sample);
    }
    for (const [tilt, rotation, zoom] of [[30, -45, 75], [70, 45, 150]]) {
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Adjust camera" }).click();
      for (const [key, value] of Object.entries({ tilt, rotation, zoom })) {
        await page.locator(`#snowball-camera-${key}`).evaluate((slider: HTMLInputElement, number) => {
          slider.valueAsNumber = number!;
          slider.dispatchEvent(new Event("input", { bubbles: true }));
        }, value);
      }
      await page.getByRole("button", { name: "Done", exact: true }).click();
      await page.getByRole("button", { name: "Resume", exact: true }).click();
      await expect(canvas(page)).toHaveAttribute("data-camera-preset", "Custom");
      const sample = await page.evaluate(() => __mapView.measurements());
      checkProjection(sample);
      cameras.push(sample);
      await page.screenshot({ path: await artifact(`expanded-custom-${zoom}.png`), scale: "css" });
    }
    await record("cameras", cameras);

    await page.locator("canvas[data-diorama]").evaluate(node => node.dispatchEvent(new Event("webglcontextlost")));
    await expect(canvas(page)).toHaveAttribute("data-court-renderer", "classic");
    await expect(canvas(page)).toHaveAttribute("data-camera-preset", "Standard");
    const fallback = await page.evaluate(() => __mapView.measurements());
    expect(fallback.map?.id).toBe("expanded-yard");
    checkProjection(fallback);
    await page.screenshot({ path: await artifact("expanded-classic-fallback.png"), scale: "css" });
    await page.evaluate(() => __mapView.switchTo!("crypt-dodge", "expanded-yard"));
    await live(page, layout, "classic", "crypt-dodge");
    const dodge = await page.evaluate(() => __mapView.measurements());
    expect(dodge.map).toBeUndefined();
    await page.screenshot({ path: await artifact("crypt-dodge-after-snowball.png"), scale: "css" });
    await record("fallback-and-unrelated", { fallback, dodge });
    expect(errors).toEqual([]);
  });

  for (const renderer of renderers) test(`expanded Teams knockout ${renderer}`, async ({ page }) => {
    const errors = await start(page, layout, "expanded-yard", "snowball-teams", renderer);
    const result = await page.evaluate(() => __mapView.knockout());
    expect(result.health).toBe(0);
    expect(result.fall.players).toBe(8);
    expect(result.after.players).toBe(7);
    expect([result.after.position.x, result.after.position.y])
      .toEqual([result.fall.position.x, result.fall.position.y]);
    expect(result.after.lives?.split(",")[0]).toBe("0");
    await record(`expanded-knockout-${renderer}`, result);
    await page.screenshot({ path: await artifact(`expanded-knockout-${renderer}.png`), scale: "css" });
    expect(errors).toEqual([]);
  });

  for (const renderer of renderers) test(`C-lite vault ${renderer}`, async ({ page }) => {
    const errors = await start(page, layout, "c-lite", "snowball", renderer);
    const sample = await page.evaluate(() => __mapView.measurements());
    checkProjection(sample);
    const crossing = await page.evaluate(() => __mapView.vault());
    expect(crossing.started?.id).toBe(crossing.id);
    expect(crossing.positions.at(-1)).toBeGreaterThan(crossing.positions[0]!);
    await page.screenshot({ path: await artifact(`c-lite-vault-${renderer}.png`), scale: "css" });
    await record(`c-lite-vault-${renderer}`, { sample, crossing });
    expect(errors).toEqual([]);
  });
});
