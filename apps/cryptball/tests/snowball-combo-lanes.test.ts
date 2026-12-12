import { describe, expect, it } from "vitest";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession } from "../sim/session";

// Throw west through the long axis of the mound. At this distance even an
// ordinary jump tap descends into the far edge. The apex tap just clears it.
describe.each(["snowball", "snowball-teams"] as const)("%s mound skill shot", sportId => {
  function shoot(releaseTick: number, shelter = false) {
    const roster = ["player-0", "player-1", "player-4", "player-5"];
    const sim = createCryptballSession({ sportId, mode: "practice", snowballActiveIds: roster });
    sim.setParticipants(sim.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    while (sim.getPhase() === "ready") sim.stepParticipants();
    const saved = sim.capture();
    const shooter = "player-0", target = "player-4";
    for (const p of saved.state.players) {
      p.x = (p.id === shooter ? 9 : p.id === target ? -164 : 210) * F;
      p.y = (p.id === shooter || p.id === target ? 39 : p.id === "player-1" ? 60 : -60) * F;
    }
    sim.restore(saved);
    for (let tick = 1; tick <= 85; tick++) {
      sim.stepParticipants({
        [shooter]: {
          aim: 128, jump: tick === 1 && releaseTick > 0,
          strikePressed: tick === Math.max(1, releaseTick), strikeReleased: tick === Math.max(1, releaseTick),
        },
        [target]: { duckHeld: shelter },
      });
    }
    const state = sim.observe();
    const throws = sim.drainEvents().filter(e => e.playerId === shooter &&
      (e.type === "snowball-throw" || e.type === "dodge-throw"));
    expect(throws).toHaveLength(1);
    return state.snowball?.athletes[target].health ?? state.dodge!.athletes[target].lives;
  }

  it("rewards timing without bypassing crouched shelter or changing damage", () => {
    expect(shoot(0)).toBe(3);
    expect(shoot(3)).toBe(3);
    expect(shoot(4)).toBe(2);
    expect(shoot(9)).toBe(2);
    expect(shoot(10)).toBe(3);
    expect(shoot(6, true)).toBe(3);
  });
});
