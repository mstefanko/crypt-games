import { describe, expect, it } from "vitest";
import { createCryptballSession } from "../sim/session";
import { FIXED, headingVector } from "../sim/rules";
import { projectCourt } from "../src/projection";
import { snowballPointerHeading } from "../src/snowball-input";
import { footprintAim, winterContacts, WinterReleases } from "../src/snowball-visuals";
import { cryptballViewport, followCryptballOrigin } from "../src/viewport";

for (const mode of ["snowball", "snowball-teams"] as const) describe(mode, () => {
  it("aims through the same footprint from the torso and boots in both cameras", () => {
    const player = { x: -65 * FIXED, y: 12 * FIXED };
    for (const follow of [true, false]) {
      const view = cryptballViewport(390, 844, mode, follow);
      const camera = follow ? followCryptballOrigin(view, projectCourt(-65, 12, mode)) : view.overview;
      for (const range of [40, 80, 160]) {
        const body = { ...projectCourt(-65 + range, -18, mode), height: 35, eligible: true };
        for (const rise of [0, 17]) {
          const heading = snowballPointerHeading({
            x: (body.x - camera.x) * view.scale, y: (body.y - rise - camera.y) * view.scale,
          }, player, mode, point => ({
            x: point.x / view.scale + camera.x, y: point.y / view.scale + camera.y,
          }), point => footprintAim(point, [body]));
          const vector = headingVector(heading);
          expect(Math.abs(range * vector.y + 30 * vector.x) / 65536).toBeLessThan(3);
        }
      }
    }
  });
});

it("preserves lateral offset and leaves ambiguous, hidden and leading clicks alone", () => {
  const body = { x: 40, y: 42, height: 37, eligible: true };
  const click = { x: 44, y: 20 };
  expect(footprintAim(click, [body])).toEqual({ x: 44, y: 42 });
  expect(footprintAim(click, [body, { ...body, x: 47 }])).toBe(click);
  expect(footprintAim(click, [{ ...body, eligible: false }])).toBe(click);
  const lead = { x: 53, y: 21 };
  expect(footprintAim(lead, [body])).toBe(lead);
});

it("pairs one confirmed strike with the right splash even when two shots arrive together", () => {
  const splat = { type: "snowball-splat", tick: 100, x: 10, y: 0, z: 4096, ownerId: "p" };
  const second = { ...splat, x: 15 * FIXED };
  const wood = { ...splat, coverId: "yard-crib" };
  const hit = { ...splat, type: "snowball-hit", playerId: "b", health: 0 };
  expect([...winterContacts([second, wood, splat, hit]).values()]).toEqual(["deflection", "wood", "out"]);
  const team = { ...splat, type: "snow-splat", contact: "body", playerId: "a", throwId: 22, ballId: "ball" };
  const ding = { ...team, type: "dodge-ding", lives: 1 };
  expect([...winterContacts([{ ...team, throwId: 21 }, team, ding]).values()]).toEqual(["deflection", "hit"]);
});

it("starts release once on visible flight and honors a new point-blank throw without a flight", () => {
  const scene = createCryptballSession({ sportId: "snowball" }).observe();
  const releases = new WinterReleases();
  const playerId = scene.controlledId;
  scene.tick = 41;
  scene.snowball!.shots.push({ ownerId: playerId, sequence: 1, spawnTick: 40, expiresTick: 100,
    x: 0, y: 0, z: 4608, vx: 906, vy: 0 });
  expect(releases.sample(scene, []).get(playerId)).toMatchObject({ presentationTick: 41, heading: 0 });
  scene.tick = 49;
  const receipt = { type: "snowball-throw", playerId, tick: 40, sequence: 1, heading: 1 };
  expect(releases.sample(scene, [receipt]).get(playerId)).toMatchObject({ presentationTick: 41, heading: 1 });
  scene.tick = 90;
  expect(releases.sample(scene, [{ ...receipt, tick: 90, sequence: 2 }]).get(playerId)?.presentationTick).toBe(90);
  releases.clear();
  expect(releases.sample(scene, []).size).toBe(0);
});
