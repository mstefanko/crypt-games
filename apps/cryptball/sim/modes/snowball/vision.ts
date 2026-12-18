import { circleOverlapsRect } from "@onepage/game-simulation/circle-geometry";
import type { Observation, Player } from "../../contract";
import { FIXED as F, normalized } from "../../rules";
import { DODGE } from "../crypt-dodge/spec";
import { snowballSoleLift } from "./body-height";
import { snowballContains } from "./boundary";
import type { Point } from "./geometry";
import { resolveSnowballMap, type CompiledSnowballMap, type SnowballBlocker } from "./maps";
import { isHighlandMap } from "./maps/types";
import { traversalPath } from "./navigation-geometry";
import { SNOWBALL_CLOCK_TICKS, SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT, SNOW_BODY_RADIUS } from "./spec";
import { timberGround } from "./terrain";

export const SNOWBALL_LAST_SEEN_TICKS = 150;

type Sighting = Point & { tick: number };
export interface SnowballConcealment {
  lastSeen: Record<string, Record<string, Sighting>>;
}

type SightPoint = Point & { z: number };

function teammates(s: Observation, a: Player, b: Player) {
  return s.sportId === "snowball-teams" && a.team === b.team;
}

function alive(s: Observation, id: string) {
  return !!(s.snowball?.athletes[id]?.health ?? s.dodge?.athletes[id]?.lives);
}

function eyeHeight(s: Observation, p: Player) {
  const ducking = s.snowball?.athletes[p.id]?.ducking ?? s.dodge?.athletes[p.id]?.ducking;
  return (ducking ? SNOWBALL_DUCK_HEIGHT + 2 * F : SNOWBALL_STANDING_HEIGHT + 4 * F) +
    Math.round(snowballSoleLift(p));
}

// Clip the ray's parameter interval to the three closed slabs. Tangencies
// count as opaque. Openings are gaps between solids, including for long rays.
function opaqueBetween(a: SightPoint, b: SightPoint, { rect, height }: SnowballBlocker, highland: boolean) {
  if (Math.max(a.x, b.x) < rect.x || Math.min(a.x, b.x) > rect.x + rect.width ||
      Math.max(a.y, b.y) < rect.y || Math.min(a.y, b.y) > rect.y + rect.height) return false;
  // Cover is grounded at its centre, like the rendered prop.
  const top = height + (highland ? F * timberGround(
    (rect.x + rect.width / 2) / F, (rect.y + rect.height / 2) / F,
  ) : 0);
  if (Math.min(a.z, b.z) > top) return false;
  let enter = 0, exit = 1;
  for (const [start, end, min, max] of [
    [a.x, b.x, rect.x, rect.x + rect.width],
    [a.y, b.y, rect.y, rect.y + rect.height],
    [a.z, b.z, 0, top],
  ]) {
    if (start === end) {
      if (start < min || start > max) return false;
      continue;
    }
    const first = (min - start) / (end - start), last = (max - start) / (end - start);
    enter = Math.max(enter, Math.min(first, last));
    exit = Math.min(exit, Math.max(first, last));
    if (enter > exit) return false;
  }
  return true;
}

function canSee(s: Observation, viewer: Player, actor: Player, map: CompiledSnowballMap) {
  const highland = isHighlandMap(map.identity.id);
  const atEye = (p: Player): SightPoint => ({
    x: p.x, y: p.y, z: eyeHeight(s, p) + (highland ? F * timberGround(p.x / F, p.y / F) : 0),
  });
  const eye = atEye(viewer), head = atEye(actor);
  const clear = (sample: SightPoint) => !map.blockers.some(blocker => opaqueBetween(eye, sample, blocker, highland));
  if (clear(head)) return true;
  const side = normalized(viewer.y - actor.y, actor.x - viewer.x);
  const offsetX = Math.round(side.x * 4 * F), offsetY = Math.round(side.y * 4 * F);
  return clear({ x: head.x + offsetX, y: head.y + offsetY, z: head.z - 4 * F }) ||
    clear({ x: head.x - offsetX, y: head.y - offsetY, z: head.z - 4 * F });
}

/** Live per-athlete sight for the local trial. Spectators choose their own view. */
export function snowballActorVisible(s: Observation, viewerId: string, actorId: string): boolean {
  if (!s.snowballConcealment || viewerId === actorId) return true;
  const viewer = s.players.find(p => p.id === viewerId);
  const actor = s.players.find(p => p.id === actorId);
  if (!viewer || !actor) return false;
  if (teammates(s, viewer, actor)) return true;
  return alive(s, viewerId) && canSee(s, viewer, actor, resolveSnowballMap(s.snowballMap));
}

/** Sample all visible opponents before anyone applies this tick's commands. */
export function observeSnowballOpponents(s: Observation, viewer: Player, opponents: Player[], map: CompiledSnowballMap) {
  const memory = s.snowballConcealment!.lastSeen;
  const visible = opponents.filter(actor => canSee(s, viewer, actor, map));
  for (const { id, x, y } of visible) (memory[viewer.id] ??= {})[id] = { x, y, tick: s.tick };
  return visible;
}

export function lastSeenSnowballOpponent(s: Observation, viewer: Player, preferredId?: string | null): Point | undefined {
  const sightings = s.snowballConcealment?.lastSeen[viewer.id];
  if (!sightings) return;
  const preferred = preferredId && sightings[preferredId];
  if (preferred) return { x: preferred.x, y: preferred.y };
  // Object insertion order breaks distance ties, and is preserved by checkpoints.
  let closest: Sighting | undefined;
  let distance = Infinity;
  for (const sighting of Object.values(sightings)) {
    const next = (sighting.x - viewer.x) ** 2 + (sighting.y - viewer.y) ** 2;
    if (next < distance) {
      closest = sighting;
      distance = next;
    }
  }
  return closest && { x: closest.x, y: closest.y };
}

export function clearSnowballSightings(s: Observation, eliminatedId?: string) {
  const concealment = s.snowballConcealment;
  if (!concealment) return;
  if (eliminatedId === undefined) {
    concealment.lastSeen = {};
    return;
  }
  delete concealment.lastSeen[eliminatedId];
  for (const [viewer, sightings] of Object.entries(concealment.lastSeen)) {
    delete sightings[eliminatedId];
    if (!Object.keys(sightings).length) delete concealment.lastSeen[viewer];
  }
}

export function expireSnowballSightings(s: Observation) {
  if (!s.snowballConcealment) return;
  for (const [viewer, sightings] of Object.entries(s.snowballConcealment.lastSeen)) {
    for (const [actor, sighting] of Object.entries(sightings)) {
      if (s.tick - sighting.tick >= SNOWBALL_LAST_SEEN_TICKS) delete sightings[actor];
    }
    if (!Object.keys(sightings).length) delete s.snowballConcealment.lastSeen[viewer];
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}

function legalSighting(point: Point, map: CompiledSnowballMap) {
  if (!snowballContains(point, SNOW_BODY_RADIUS, false, map)) return false;
  const body = { ...point, radius: SNOW_BODY_RADIUS - 1 };
  if (!map.blockers.some(({ rect }) => circleOverlapsRect(body, rect))) return true;
  // A sighting can outlast the vault. Check both shortest legal crossings
  // at the recorded x without consulting the actor's current posture or route.
  return map.vaults.some(prop => [prop.rect.y - SNOW_BODY_RADIUS,
    prop.rect.y + prop.rect.height + SNOW_BODY_RADIUS].some(start => {
    const path = traversalPath(point.x, start, prop, map);
    return path && point.y >= Math.min(path.startY, path.endY) && point.y <= Math.max(path.startY, path.endY);
  }));
}

export function supportsSnowballSight(map: CompiledSnowballMap | undefined) {
  const id = map?.identity.id;
  return id === "lantern-lodge" || isHighlandMap(id);
}

export function validateSnowballConcealment(s: Observation, legacy: boolean) {
  if (!Object.hasOwn(s, "snowballConcealment")) return;
  const state = s.snowballConcealment;
  const invalid = () => Error("Invalid Snowball concealment checkpoint");
  if (legacy || (s.sportId !== "snowball" && s.sportId !== "snowball-teams") ||
      !s.snowballMap || !record(state) || Object.keys(state).length !== 1 ||
      !Object.hasOwn(state, "lastSeen") || !record(state.lastSeen))
    throw invalid();
  const map = resolveSnowballMap(s.snowballMap);
  if (!supportsSnowballSight(map)) throw invalid();
  const firstLiveTick = s.snowball ? s.tick - (SNOWBALL_CLOCK_TICKS - s.snowball.clock) + 1 :
    s.mode === "match" && s.dodge?.subphase === "live" ? s.tick - (DODGE.roundTicks - s.remainingTicks) + 1 : 1;
  const players = new Map(s.players.map(p => [p.id, p]));
  for (const [viewerId, sightings] of Object.entries(state.lastSeen)) {
    const viewer = players.get(viewerId);
    if (s.phase !== "play" || s.dodge?.subphase === "round-end" ||
        !viewer || !alive(s, viewerId) || !record(sightings) || !Object.keys(sightings).length) throw invalid();
    for (const [actorId, sighting] of Object.entries(sightings)) {
      const actor = players.get(actorId);
      if (!actor || viewer === actor || teammates(s, viewer, actor) || !alive(s, actorId) ||
          !record(sighting) || Object.keys(sighting).length !== 3 ||
          !Number.isSafeInteger(sighting.tick) || sighting.tick < Math.max(1, firstLiveTick) || sighting.tick > s.tick ||
          s.tick - sighting.tick >= SNOWBALL_LAST_SEEN_TICKS ||
          !Number.isSafeInteger(sighting.x) || !Number.isSafeInteger(sighting.y) ||
          !legalSighting(sighting, map))
        throw invalid();
    }
  }
}
