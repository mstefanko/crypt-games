import { expect, it } from "vitest";
import { createCryptballSession, getSnowballMap } from "../sim/session";

const cabin = getSnowballMap("c-lite");

it.each([
  { snow: "snowball", ordinary: "cryptball", map: cabin },
  { snow: "snowball-teams", ordinary: "crypt-dodge", map: cabin },
] as const)("restores checkpoints in both directions between $snow and $ordinary", ({ snow, ordinary, map }) => {
  const snowSession = createCryptballSession({ sportId: snow, snowballMap: map, seed: 11 });
  const ordinarySession = createCryptballSession({ sportId: ordinary, seed: 22 });
  snowSession.step();
  ordinarySession.step();
  ordinarySession.step();
  const snowCheckpoint = snowSession.capture();
  const ordinaryCheckpoint = ordinarySession.capture();

  snowSession.restore(ordinaryCheckpoint);
  expect(snowSession.capture()).toEqual(ordinaryCheckpoint);
  expect(snowSession.observe()).not.toHaveProperty("snowballMap");

  ordinarySession.restore(snowCheckpoint);
  expect(ordinarySession.capture()).toEqual(snowCheckpoint);
  expect(ordinarySession.observe().snowballMap).toEqual(map.identity);

  snowSession.restore(snowCheckpoint);
  ordinarySession.restore(ordinaryCheckpoint);
  expect(snowSession.capture()).toEqual(snowCheckpoint);
  expect(ordinarySession.capture()).toEqual(ordinaryCheckpoint);
});

it("pins the newly restored map and rejects a different Snowball map atomically", () => {
  const session = createCryptballSession({ sportId: "snowball", snowballMap: cabin, seed: 11 });
  const ordinary = createCryptballSession({ seed: 22 }).capture();
  const yardSession = createCryptballSession({ sportId: "snowball-teams", seed: 33 });
  yardSession.step();
  const yardCheckpoint = yardSession.capture();
  const wrongMap = session.capture();

  session.restore(ordinary);
  session.restore(yardCheckpoint);
  expect(session.capture()).toEqual(yardCheckpoint);
  expect(() => session.restore(wrongMap)).toThrow("Checkpoint Snowball map differs from the session map");
  expect(session.capture()).toEqual(yardCheckpoint);

  session.step();
  yardSession.step();
  expect(session.capture()).toEqual(yardSession.capture());
  expect(session.drainEvents()).toEqual(yardSession.drainEvents());
});

it("rejects an unrelated checkpoint carrying a map and restores a legacy checkpoint without one", () => {
  const session = createCryptballSession({ sportId: "snowball", snowballMap: cabin });
  const before = session.capture();
  const ordinary = createCryptballSession({ seed: 22 }).capture();
  for (const snowballMap of [cabin.identity, undefined]) {
    const illicit = { ...ordinary, state: { ...ordinary.state, snowballMap } };
    expect(() => session.restore(illicit)).toThrow("Snowball map in unrelated sport checkpoint");
    expect(session.capture()).toEqual(before);
  }

  expect(() => session.restore({ ...ordinary, version: 28 })).not.toThrow();
  expect(session.capture()).toEqual(ordinary);
});
