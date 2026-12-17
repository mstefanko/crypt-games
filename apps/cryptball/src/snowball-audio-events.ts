import { YARD_MAP } from "../sim/modes/snowball/maps";
import type { CryptballEvent, SportId } from "./contract";

/** Put the two simulation vocabularies on the same effects path. */
export function snowballAudioEvent(event: CryptballEvent, sport: SportId): CryptballEvent | null {
  switch (event.type) {
    case "slide":
    case "snowball-gather":
    case "snowball-ready":
      return event;
    case "snowball-throw":
    case "snowball-splat":
    case "snowball-hit":
    case "snowball-eliminated":
      return sport === "snowball" ? event : null;
  }
  if (sport !== "snowball-teams") return null;
  switch (event.type) {
    case "dodge-throw":
      return { ...event, type: "snowball-throw", ownerId: event.playerId };
    case "dodge-ding":
      return { ...event, type: "snowball-hit" };
    case "dodge-out":
      return { ...event, type: "snowball-eliminated" };
    case "snow-splat":
      return { ...event, type: "snowball-splat" };
    default:
      return null;
  }
}

export function snowballSplatMaterial(event: CryptballEvent, map = YARD_MAP) {
  // This contact is confirmed, but Teams omits the target for both friendly
  // and immune interceptions. Use the same muted deflection for both.
  if (event.contact === "body") return event.playerId ? "body" : "deflection";
  switch (map.cover.find(cover => cover.id === event.coverId)?.kind) {
    case "lodge.wall-long.v1":
    case "lodge.wall-side.v1":
    case "yard-cabin":
    case "yard-crib":
    case "yard-shed":
    case "yard-birch":
    case "yard-spruce":
      return "wood";
  }
  // Teams reports the outer snowbanks as wall contacts.
  return "powder";
}
