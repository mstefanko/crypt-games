import type { SnowballState } from "./types";

export function rankSnowball(snow: SnowballState) {
  const survivors = snow.activeIds.filter((id) => snow.athletes[id].health > 0);
  const lastElimination = Math.max(...snow.activeIds.map((id) => snow.athletes[id].eliminatedTick ?? 0));
  // Every contestant in the final simultaneous batch entered the tick at one
  // health, because at most one hit per contestant can damage in a tick.
  const finalists = survivors.length ? survivors : snow.activeIds.filter((id) =>
    snow.athletes[id].eliminatedTick === lastElimination,
  );
  const health = (id: string) => snow.athletes[id].health;
  const hits = (id: string) => snow.athletes[id].hits;
  const rank = (id: string) => snow.tieOrder.indexOf(id);
  finalists.sort((a, b) => health(b) - health(a) || hits(b) - hits(a) || rank(a) - rank(b));
  const [winnerId, second] = finalists;
  const finishReason: SnowballState["finishReason"] =
    survivors.length === 1 ? "survivor" : survivors.length ? "timeout" : "simultaneous";
  const tiebreakReason: SnowballState["tiebreakReason"] =
    !second ? null : health(winnerId) !== health(second) ? "health" :
      hits(winnerId) !== hits(second) ? "hits" : "seed";
  const eliminated = snow.activeIds.filter((id) => !finalists.includes(id)).sort((a, b) =>
    snow.athletes[b].eliminatedTick! - snow.athletes[a].eliminatedTick! || rank(a) - rank(b));
  const order = [...finalists, ...eliminated];
  let place = 1;
  const placements = order.map((playerId, i) => {
    const a = snow.athletes[playerId];
    if (i <= 1 || a.eliminatedTick === null ||
      a.eliminatedTick !== snow.athletes[order[i - 1]].eliminatedTick) place = i + 1;
    return { playerId, place, health: a.health, hits: a.hits };
  });
  return { winnerId, finishReason, tiebreakReason, placements };
}
