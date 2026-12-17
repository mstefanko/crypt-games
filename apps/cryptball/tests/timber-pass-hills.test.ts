import { expect, it } from "vitest";
import { observeSnowballOpponents } from "../sim/modes/snowball/vision";
import { FIXED as F, RULES } from "../sim/rules";
import { createCryptballSession, getSnowballMap } from "../sim/session";

const map = getSnowballMap("timber-pass");

it.each(["snowball", "snowball-teams"] as const)("slows %s runners only uphill", sportId => {
  const room = createCryptballSession({ sportId, snowballMap: map, mode: "practice" });
  room.setParticipants(room.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  for (let i = 0; i < 170; i++) room.stepParticipants();
  const start = room.capture();
  const runner = start.state.players[0];
  Object.assign(runner, { x: 240 * F, y: -155 * F });

  function run(moveY: number) {
    room.restore(structuredClone(start));
    room.stepParticipants({ [runner.id]: { moveY } });
    return room.observe().players[0];
  }

  const uphill = run(-1);
  const downhill = run(1);
  expect(downhill.vy).toBe(RULES.runSpeed);
  expect(-uphill.vy).toBeLessThan(downhill.vy);
  expect(-uphill.vy).toBeGreaterThan(downhill.vy * 0.8);
  expect(uphill.y).toBeLessThan(runner.y);
  expect(downhill.y).toBeGreaterThan(runner.y);
  expect(run(-1)).toEqual(uphill);
});

it("raises bot eyes above saddle cover and keeps uphill cover opaque", () => {
  const state = createCryptballSession({ sportId: "snowball", snowballMap: map, snowballConcealment: true }).capture().state;
  const [viewer, rival] = state.players;
  const y = -225 * F;
  const withCover = (x: number) => ({
    ...map, blockers: [{ id: "wall", height: 27 * F, rect: { x: (x - 5) * F, y: y - 10 * F, width: 10 * F, height: 20 * F } }],
  });
  Object.assign(viewer, { x: -220 * F, y });
  Object.assign(rival, { x: 220 * F, y });
  expect(observeSnowballOpponents(state, viewer, [rival], withCover(0))).toEqual([rival]);
  const sighting = { x: rival.x, y, tick: state.tick };
  Object.assign(rival, { x: -260 * F });
  expect(observeSnowballOpponents(state, viewer, [rival], withCover(-240))).toEqual([]);
  expect(state.snowballConcealment!.lastSeen[viewer.id][rival.id]).toEqual(sighting);
});
