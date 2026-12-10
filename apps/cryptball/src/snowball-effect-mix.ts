import type { CryptballEvent, Observation } from "./contract";
import type { SnowballEffectPerspective } from "./audio-effects";
import { FIXED } from "../sim/rules";
import { SNOW_BODY_RADIUS, SNOW_HALF_LENGTH, SNOW_SHOT_RADIUS } from "../sim/modes/snowball/spec";

type Point = { x: number; y: number };

export interface SnowballEffectEvent {
  event: CryptballEvent;
  key: string;
}

export interface MixedSnowballEffect extends SnowballEffectEvent {
  perspective: SnowballEffectPerspective;
  gain: number;
  panX: number;
}

const priorities: Readonly<Record<string, number | undefined>> = {
  "snowball-eliminated": 6,
  "snowball-hit": 5,
  "snowball-throw": 4,
  "snowball-ready": 3,
  "snowball-gather": 2,
  "snowball-splat": 1,
  slide: 0,
};
const remoteGapTicks = 10;

export function isSnowballEffect(event: CryptballEvent) {
  return event.type.startsWith("snowball-") || event.type === "slide";
}

function position(event: CryptballEvent): Point | undefined {
  if (event.type === "snowball-throw" && typeof event.launchX === "number" && typeof event.launchY === "number")
    return { x: event.launchX, y: event.launchY };
  if (event.x !== undefined && event.y !== undefined) return { x: event.x, y: event.y };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function redundantContacts(events: readonly SnowballEffectEvent[]) {
  const splats = events.filter(({ event }) => event.type === "snowball-splat");
  const outs = events.filter(({ event }) => event.type === "snowball-eliminated");
  const throws = events.filter(({ event }) => event.type === "snowball-throw");
  const suppressed = new Set<CryptballEvent>();
  for (const { event: splat } of splats) {
    if (splat.sequence !== undefined && throws.some(({ event }) =>
      event.tick === splat.tick && event.ownerId === splat.ownerId && event.sequence === splat.sequence))
      suppressed.add(splat);
  }
  for (const { event: hit } of events) {
    if (hit.type !== "snowball-hit") continue;
    if (outs.some(({ event }) => event.tick === hit.tick && event.playerId === hit.playerId && event.ownerId === hit.ownerId))
      suppressed.add(hit);

    // Splats precede damage events. Hits carry owner and target position, while
    // splats carry the shot sequence and contact position. Match one uncovered,
    // nearby contact from this owner, leaving any unrelated shot available.
    const target = position(hit);
    if (!target) continue;
    let closest: CryptballEvent | undefined;
    // Allow for a target that moved between its swept contact and end of tick.
    let bestDistance = SNOW_BODY_RADIUS + SNOW_SHOT_RADIUS + 5 * FIXED;
    for (const { event: splat } of splats) {
      if (splat.tick !== hit.tick || splat.ownerId !== hit.ownerId || splat.coverId || suppressed.has(splat)) continue;
      const contact = position(splat);
      if (!contact) continue;
      const gap = distance(contact, target);
      if (gap >= bestDistance) continue;
      closest = splat;
      bestDistance = gap;
    }
    if (closest) suppressed.add(closest);
  }
  return suppressed;
}

/** Select cues from one intake batch before claiming voices on the audio device. */
export class SnowballEffectMix {
  private lastRemoteTick = -Infinity;

  private lastRemoteKnockout = -Infinity;

  reset() {
    this.lastRemoteTick = this.lastRemoteKnockout = -Infinity;
  }

  select(state: Observation, events: readonly SnowballEffectEvent[], listenerId: string | null): MixedSnowballEffect[] {
    if (!events.length) return [];
    const listener = state.players.find(player => player.id === listenerId);
    const ear = listener ?? { x: 0, y: 0 };
    const suppressed = redundantContacts(events);
    const local: MixedSnowballEffect[] = [];
    const remote: MixedSnowballEffect[] = [];
    const sorted = events.filter(({ event }) => priorities[event.type] !== undefined && !suppressed.has(event));
    sorted.sort((a, b) => priorities[b.event.type]! - priorities[a.event.type]! || b.event.tick - a.event.tick);
    for (const entry of sorted) {
      const { event } = entry;
      const contact = event.type === "snowball-hit" || event.type === "snowball-eliminated";
      const source = position(event) ?? state.players.find(player => player.id === event.playerId) ?? ear;
      const self = listener && event.playerId === listener.id;
      const owner = listener && event.ownerId === listener.id;
      if (self || owner) {
        const perspective = contact ? (self ? "target" : "thrower") : "local";
        if (local.length < 2 && !local.some(cue => cue.event.type === event.type && cue.perspective === perspective))
          local.push({ ...entry, perspective, gain: 1, panX: contact && !self || event.type === "snowball-splat" ? source.x - ear.x : 0 });
      } else if (contact || event.type === "snowball-throw" || event.type === "snowball-splat") {
        const lastTick = event.type === "snowball-eliminated" ? this.lastRemoteKnockout : this.lastRemoteTick;
        if (event.tick < this.lastRemoteTick || event.tick - lastTick < remoteGapTicks) continue;
        const proximity = 1 - Math.min(1, distance(source, ear) / (SNOW_HALF_LENGTH * FIXED));
        remote.push({ ...entry, perspective: "remote", gain: .2 + .19 * proximity, panX: source.x - ear.x });
      }
    }
    const background = remote[0];
    if (!background) return local;
    const knockout = background.event.type === "snowball-eliminated";
    // Keep the local throw or hit in front. A remote knockout can share the
    // second slot with a quiet local action such as packing or readiness.
    const foreground = local[0];
    if (foreground && (!knockout || priorities[foreground.event.type]! >= priorities["snowball-throw"]!)) return local;
    this.lastRemoteTick = background.event.tick;
    if (knockout) this.lastRemoteKnockout = background.event.tick;
    return foreground ? [foreground, background] : [background];
  }
}
