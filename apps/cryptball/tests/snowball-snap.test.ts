import { describe, expect, it } from "vitest";
import { createCryptballSession } from "../sim/session";
import type { CommandFrame } from "../sim/contract";
import { SNOWBALL_CHARGE_TICKS, SNOWBALL_THROW_TICKS } from "../sim/modes/snowball/spec";
import { inSnowballSnapBand, snowballChargeOnRelease, WinterSnaps } from "../src/snowball-visuals";
import type { Observation } from "../src/contract";

type Sport = "snowball" | "snowball-teams";
const ids = ["player-0", "player-4"];

function launch(sportId: Sport, charge: number, duckHeld = false, fake = false) {
  const snowballActiveIds = sportId === "snowball" ? ids : [...ids, "player-1", "player-5"];
  const session = createCryptballSession({ mode: "practice", sportId, snowballActiveIds });
  session.setParticipants(session.observe().players.map(p => ({ id: p.id, team: p.team, playerId: p.id })));
  while (session.getPhase() === "ready") session.stepParticipants();
  session.drainEvents();
  const id = ids[0];
  const step = (command: CommandFrame) => session.stepParticipants({
    [id]: { ...command, aim: 16, duckHeld: duckHeld && command.strikeReleased },
  });
  if (charge === 0) step({ strikePressed: true, strikeReleased: true });
  else {
    step({ strikeHeld: true, strikePressed: true });
    for (let i = 1; i < charge; i++) step({ strikeHeld: true });
    const held = session.observe().players.find(p => p.id === id)!.chargeTicks;
    expect(snowballChargeOnRelease(held)).toBe(Math.min(charge, SNOWBALL_CHARGE_TICKS));
    expect(inSnowballSnapBand(snowballChargeOnRelease(held))).toBe(inSnowballSnapBand(charge));
    step(fake ? { fake: true } : { strikeReleased: true });
  }
  for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) step({});
  const scene: Observation = session.observe();
  const throwType = sportId === "snowball" ? "snowball-throw" : "dodge-throw";
  const events = session.drainEvents();
  return { scene, events, receipt: events.find(e => e.type === throwType && e.playerId === id) };
}

function sample(snaps: WinterSnaps, scene: Observation, age: number, reduced = false) {
  if (scene.snowball) {
    const shot = scene.snowball.shots.find(shot => shot.ownerId === ids[0]);
    return shot && snaps.sampleRoyale(scene, shot, age, reduced);
  }
  const ball = scene.dodge!.balls.find(ball => ball.mode.passerId === ids[0]);
  return ball && snaps.sampleTeams(scene, ball, age, 30, reduced);
}

describe.each(["snowball", "snowball-teams"] as const)("%s snap", sportId => {
  it.each([0, 14, 15, 16, 17, 18, 19, 20, 30, 54])("makes standing charge %i a visual accolade only in band", charge => {
    const { scene, events, receipt } = launch(sportId, charge);
    expect(receipt).toBeDefined();
    const snaps = new WinterSnaps();
    snaps.begin(scene, events, false);
    const expected = charge >= 15 && charge <= 19;
    expect(inSnowballSnapBand(charge)).toBe(expected);
    expect(sample(snaps, scene, 1)).toBe(expected ? "hand-and-wake" : undefined);
  });

  it("skips low and fake releases", () => {
    const snaps = new WinterSnaps();
    const low = launch(sportId, 17, true);
    expect(low.receipt).toBeDefined();
    snaps.begin(low.scene, low.events, false);
    expect(sample(snaps, low.scene, 1)).toBeUndefined();
    const fake = launch(sportId, 17, false, true);
    expect(fake.receipt).toBeUndefined();
    expect(fake.events.some(e => e.type === "snowball-fake")).toBe(true);
    snaps.begin(fake.scene, fake.events, false);
    expect(sample(snaps, fake.scene, 0)).toBeUndefined();
  });

  it("waits for authority and dates the hand accent and wake from displayed flight age", () => {
    const { scene, receipt } = launch(sportId, 17);
    const snaps = new WinterSnaps();
    snaps.begin(scene, [{ ...receipt!, predicted: true }], false);
    expect(sample(snaps, scene, 0)).toBeUndefined();
    snaps.begin(scene, [], false);
    expect(sample(snaps, scene, 1)).toBeUndefined();
    snaps.begin(scene, [receipt!], false);
    expect(sample(snaps, scene, 2.25)).toBe("wake");
    // Small jitter does not restart the hand accent.
    snaps.begin(scene, [receipt!], false);
    expect(sample(snaps, scene, 2)).toBe("wake");
    snaps.begin(scene, [], false);
    expect(sample(snaps, scene, 8)).toBeUndefined();
    snaps.begin(scene, [receipt!], false);
    expect(sample(snaps, scene, 1)).toBeUndefined();
  });

  it("waits for a future presentation sample and rejects a corrected trajectory", () => {
    const { scene, receipt } = launch(sportId, 17);
    const snaps = new WinterSnaps();
    snaps.begin(scene, [receipt!], false);
    expect(sample(snaps, scene, -0.5)).toBeUndefined();
    snaps.begin(scene, [], false);
    expect(sample(snaps, scene, 0.5)).toBe("hand-and-wake");

    const physical = scene.snowball?.shots.find(shot => shot.ownerId === ids[0])
      ?? scene.dodge!.balls.find(ball => ball.mode.passerId === ids[0])!.physical;
    physical.vx = -physical.vx; // Same speed and ID, different flight.
    snaps.begin(scene, [], false);
    expect(sample(snaps, scene, 1)).toBeUndefined();
    physical.vx = -physical.vx;
    snaps.begin(scene, [], false);
    expect(sample(snaps, scene, 2)).toBeUndefined();
  });

  it("keeps the wake and suppresses the hand flash in reduced motion", () => {
    const { scene, events } = launch(sportId, 15);
    const snaps = new WinterSnaps();
    snaps.begin(scene, events, false);
    expect(sample(snaps, scene, 1, true)).toBe("wake");
    snaps.begin(scene, [], false);
    expect(sample(snaps, scene, 3, true)).toBe("wake");
    snaps.begin(scene, [], false);
    expect(sample(snaps, scene, 2.5)).toBe("wake");
  });

  it("skips stale confirmations, interrupted flights and a mismatched identity", () => {
    const { scene, receipt } = launch(sportId, 17);
    const snaps = new WinterSnaps();
    snaps.begin(scene, [{ ...receipt!, sequence: 2, throwId: 2 }], false);
    expect(sample(snaps, scene, 1)).toBeUndefined();
    snaps.clear();
    snaps.begin(scene, [receipt!], false);
    expect(sample(snaps, scene, 5)).toBeUndefined();
    snaps.clear();
    snaps.begin(scene, [receipt!], false);
    expect(sample(snaps, scene, 1)).toBe("hand-and-wake");
    snaps.begin(scene, [], false); // No active matching ball in this display sample.
    snaps.begin(scene, [receipt!], false);
    expect(sample(snaps, scene, 2)).toBeUndefined();
  });

  it("drops the cue across correction and rejoin without awarding from the new snapshot", () => {
    const { scene, receipt } = launch(sportId, 18);
    const snaps = new WinterSnaps();
    const view = { ...scene, snowballFakeView: { key: "room" } };
    snaps.begin(view, [receipt!], false);
    expect(sample(snaps, view, 1)).toBe("hand-and-wake");
    snaps.begin(view, [receipt!], true);
    expect(sample(snaps, view, 2)).toBeUndefined();
    snaps.begin(view, [receipt!], false);
    expect(sample(snaps, view, 2)).toBeUndefined();

    const beforeRejoin = new WinterSnaps();
    beforeRejoin.begin(view, [receipt!], false);
    expect(sample(beforeRejoin, view, 1)).toBe("hand-and-wake");
    const rejoined = { ...view, snowballFakeView: { key: "rejoined" } };
    beforeRejoin.begin(rejoined, [], false);
    expect(sample(beforeRejoin, rejoined, 2)).toBeUndefined();
  });
});
