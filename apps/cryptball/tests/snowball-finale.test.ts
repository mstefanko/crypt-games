import { describe, expect, it } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { snowballSeatColor } from "../sim/snowball-colors";
import { createCryptballSession } from "../sim/session";
import { snowballFinale } from "../src/snowball-finale";

function fixture() {
  const snow = createCryptballSession({ sportId: "snowball" }).observe().snowball!;
  const [winner, runner, other] = snow.activeIds;
  snow.finishReason = "survivor";
  snow.winnerId = winner;
  snow.placements = [
    { playerId: winner, place: 1, health: 1, hits: 5 },
    { playerId: runner, place: 2, health: 0, hits: 4 },
    { playerId: other, place: 3, health: 0, hits: 2 },
  ];
  snow.athletes[runner].eliminatedBy = winner;
  return { snow, winner, runner, other };
}

describe("Snowball finale staging", () => {
  it("uses both match avatars for a proven final throw", () => {
    const { snow, winner, runner } = fixture();
    const scene = snowballFinale(snow, id => id === winner
      ? { name: "Aster", skin: "witch", avatarColor: "rose" }
      : { name: id, skin: "knight", avatarColor: "hornets" });
    expect(scene).toEqual({
      champion: { name: "Aster", skin: "witch", color: "rose" },
      runnerUp: { name: runner, skin: "knight", color: "hornets" },
    });
  });

  it.each(["timeout", "simultaneous", "missing", "other-shot", "tied-second"] as const)(
    "uses the champion tableau for %s",
    reason => {
      const { snow, winner, runner, other } = fixture();
      if (reason === "timeout" || reason === "simultaneous") snow.finishReason = reason;
      if (reason === "missing") delete snow.athletes[runner].eliminatedBy;
      if (reason === "other-shot") snow.athletes[runner].eliminatedBy = other;
      if (reason === "tied-second") snow.placements[2]!.place = 2;
      expect(snowballFinale(snow, id => ({ name: id }))).toEqual({
        champion: { name: winner, skin: SNOWBALL_SKINS[0], color: snowballSeatColor(0) },
        runnerUp: undefined,
      });
    },
  );
});
