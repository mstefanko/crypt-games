import { expect, it } from "vitest";
import { snowballCanStandInMap } from "../sim/modes/snowball/geometry";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { snowballClearingLimits } from "../sim/modes/snowball/navigation-geometry";
import { SNOWBALL_GATHER_TICKS, SNOW_BODY_RADIUS } from "../sim/modes/snowball/spec";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

it("packs promptly when a close Royale retreat is blocked by the Lodge boundary", () => {
  const map = getSnowballMap("lantern-lodge");
  const session = createCryptballSession({
    sportId: "snowball", mode: "practice", seed: 7, snowballMap: map,
    snowballActiveIds: ["player-7", "player-0"],
  });
  const [bot, opponent] = session.observe().players;
  const opponentSlot = { id: opponent.id, playerId: opponent.id, team: opponent.team };
  session.setParticipants([{ id: bot.id, playerId: bot.id, team: bot.team }, opponentSlot]);
  while (session.getPhase() === "ready") session.stepParticipants();
  for (let i = 0; i < 140; i++) session.stepParticipants();
  session.setParticipants([opponentSlot]);

  // The right edge and chamfer meet here. The attacker is in the open,
  // but every direction away from them leaves the arena.
  const limits = snowballClearingLimits(map.bounds, SNOW_BODY_RADIUS);
  const start = { x: limits.x, y: limits.diagonal - limits.x };
  const checkpoint = session.capture();
  Object.assign(checkpoint.state.players[0], start);
  Object.assign(checkpoint.state.players[1], { x: start.x - 20 * F, y: start.y - 16 * F });
  session.restore(checkpoint);
  session.drainEvents();

  let launch: number | undefined;
  let gather: number | undefined;
  let ready: number | undefined;
  for (let i = 0; i < 160 && ready === undefined; i++) {
    session.stepParticipants();
    const pose = session.observe().players[0];
    expect(snowballCanStandInMap(pose, map)).toBe(true);
    expect(pose.traverse).toBeUndefined();
    expect({ x: pose.x, y: pose.y }).toEqual(start);
    for (const event of session.drainEvents().filter(event => event.playerId === bot.id)) {
      if (event.type === "snowball-throw") launch ??= event.tick;
      if (event.type === "snowball-gather") gather ??= event.tick;
      if (event.type === "snowball-ready") ready ??= event.tick;
    }
  }

  expect(launch).toBeDefined();
  expect(gather).toBe(launch! + 1);
  expect(ready).toBe(gather! + SNOWBALL_GATHER_TICKS);
  expect(session.observe().snowball?.athletes[bot.id].phase).toBe("ready");
  expect(() => session.restore(session.capture())).not.toThrow();
});
