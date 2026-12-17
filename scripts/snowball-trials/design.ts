import type { Trial } from "./session";

export function eightSeatTrials(sport: Trial["sport"]): Trial[] {
  if (sport === "snowball") {
    return Array.from({ length: 30 }, (_, i) => ({ sport, seed: 201 + i, rotation: i % 8, policy: "mixed" }));
  }
  // Cross three seeds with two rotations and both role assignments.
  // The remaining 18 cases vary seed and balance assignments across starts.
  const crossed: Trial[] = [201, 202, 203].flatMap((seed, i) => [i, (i + 2) % 4]
    .flatMap(rotation => [false, true].map(swap => ({ sport, seed, rotation, swap, policy: "mixed" }))));
  const additional: Trial[] = Array.from({ length: 18 }, (_, i) => ({
    sport, seed: 204 + i, rotation: Math.floor(i / 2) % 4, swap: i % 2 === 1, policy: "mixed",
  }));
  return [...crossed, ...additional];
}
