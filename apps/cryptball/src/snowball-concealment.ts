import { isHighlandMap } from "../sim/modes/snowball/maps/types";
import { snowballSoleLift } from "../sim/modes/snowball/body-height";
import { FIXED } from "../sim/rules";
import { coverContact, type Point } from "../sim/modes/snowball/geometry";
import { SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT } from "../sim/modes/snowball/spec";
import { snowballActorVisible } from "../sim/modes/snowball/vision";
import type { CryptballEvent, Observation } from "./contract";
import { observedSnowballMap } from "./snowball-map-view";

export const CONCEALMENT_LABEL = "Trial D · Concealment";
export const TIMBER_PASS_LABEL = "Timber Pass";

export function timberPassArea(yFixed: number) {
  if (yFixed < -90 * FIXED) return "Spruce Ridge";
  if (yFixed > 90 * FIXED) return "Frozen Run";
  return "Market";
}

/** A dead or absent local player watches the full match. The player view
 * otherwise stays active through pauses and camera changes. */
export function snowballConcealmentViewer(state: Observation) {
  if (!state.snowballConcealment || state.phase === "results") return;
  const id = state.controlledId;
  const health = state.snowball?.athletes[id]?.health ?? state.dodge?.athletes[id]?.lives ?? 0;
  if (health > 0) return state.players.find(player => player.id === id);
}

/** Highland maps use scene geometry for the player view and sight tests for bots. */
function snowballSightViewer(state: Observation) {
  if (isHighlandMap(state.snowballMap?.id)) return;
  return snowballConcealmentViewer(state);
}

/** Build the player view from an authoritative sample, before interpolation.
 * Missing poses also break interpolation on the first frame of reacquisition. */
export function snowballPlayerView(state: Observation): Observation {
  const viewer = snowballSightViewer(state);
  if (!viewer) return state;
  const players = state.players.filter(player => snowballActorVisible(state, viewer.id, player.id));
  const visible = new Set(players.map(player => player.id));
  // An airborne shot stays available to threat prediction even when its
  // owner disappears. Held balls belong to the same view as their holder.
  const dodge = state.dodge && {
    ...state.dodge,
    balls: state.dodge.balls.filter(ball => !ball.mode.holderId || visible.has(ball.mode.holderId)),
  };
  return { ...state, players, dodge };
}

/** Self and teammates keep their normal trails and projectile visibility. */
export function snowballFriendlySource(state: Observation, actorId: string | null | undefined) {
  const viewer = snowballSightViewer(state);
  return !viewer || viewer.id === actorId || state.sportId === "snowball-teams" &&
    state.players.some(player => player.id === actorId && player.team === viewer.team);
}

export function snowballSourceVisible(state: Observation, actorId: string | null | undefined) {
  return !actorId || !snowballSightViewer(state) || state.players.some(player => player.id === actorId);
}

/** A flight or anonymous surface impact has its own line of sight, distinct
 * from the sight samples for a whole athlete. */
function snowballPointVisible(state: Observation, point: Point, height: number, impact = false) {
  const viewer = snowballSightViewer(state);
  if (!viewer) return true;
  const ducking = state.snowball?.athletes[viewer.id]?.ducking ?? state.dodge?.athletes[viewer.id]?.ducking;
  const eye = (ducking ? SNOWBALL_DUCK_HEIGHT + 2 * FIXED : SNOWBALL_STANDING_HEIGHT + 4 * FIXED) +
    Math.round(snowballSoleLift(viewer));
  const delta = { x: point.x - viewer.x, y: point.y - viewer.y };
  // The circle query takes a positive radius. Allow two fixed units of
  // endpoint tolerance for a splash on the near face of opaque cover.
  const contact = coverContact(viewer, delta, eye, 1, height, observedSnowballMap(state));
  return !contact || impact && (1 - contact.time / 65536) * Math.hypot(delta.x, delta.y) <= 2;
}

export function snowballProjectileVisible(state: Observation, ownerId: string | null | undefined, point: Point, height: number) {
  return snowballFriendlySource(state, ownerId) || snowballPointVisible(state, point, height);
}

export function snowballViewEvents(state: Observation, events: readonly CryptballEvent[]) {
  if (!snowballSightViewer(state)) return events;
  return events.filter(event => {
    if (event.playerId) {
      if (!snowballSourceVisible(state, event.playerId)) return false;
      if (snowballFriendlySource(state, event.playerId)) return true;
      if (event.type === "snowball-throw" || event.type === "dodge-throw") {
        const x = Number(event.launchX ?? event.x);
        const y = Number(event.launchY ?? event.y);
        return Number.isFinite(x) && Number.isFinite(y) &&
          snowballPointVisible(state, { x, y }, Number(event.z ?? 0));
      }
    }
    if (event.x === undefined || event.y === undefined) return true;
    return snowballPointVisible(state, { x: event.x, y: event.y }, Number(event.z ?? 0), true);
  });
}
