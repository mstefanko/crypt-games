import { YARD_MAP } from "../sim/modes/snowball/maps";
import { observedSnowballMap } from "./snowball-map-view";
import type { CryptballEvent, Observation } from "./contract";
import type { SnowballEffectPerspective } from "./audio-effects";
import { FIXED, headingVector } from "../sim/rules";
import { SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS } from "../sim/modes/snowball/spec";
import { snowballSplatMaterial } from "./snowball-audio-events";

type Point = { x: number; y: number };

export interface SnowballEffectEvent {
  /** Event already mapped by snowballAudioEvent. */
  event: CryptballEvent;
  key: string;
}

export interface MixedSnowballEffect extends SnowballEffectEvent {
  perspective: SnowballEffectPerspective;
  gain: number;
  panX: number;
}

const priorities: Readonly<Record<string, number>> = {
  "snowball-eliminated": 8,
  "snowball-hit": 7,
  "snowball-throw": 5,
  "snowball-ready": 2,
  "snowball-gather": 1,
  slide: 0,
};
const remoteGapTicks = 10;
const teamLaunchLimit = 128;

function priority(event: CryptballEvent, map: typeof YARD_MAP) {
  if (event.type !== "snowball-splat") return priorities[event.type]!;
  const material = snowballSplatMaterial(event, map);
  return material === "deflection" ? 6 : material === "wood" ? 4 : 3;
}

function position(event: CryptballEvent): Point | undefined {
  if (event.type === "snowball-throw" && typeof event.launchX === "number" && typeof event.launchY === "number")
    return { x: event.launchX, y: event.launchY };
  if (event.x !== undefined && event.y !== undefined) return { x: event.x, y: event.y };
}

function throwKey(event: CryptballEvent) {
  if (typeof event.ballId === "string" && typeof event.throwId === "number")
    return `${event.epoch}:${event.ballId}:${event.throwId}`;
  if (typeof event.ownerId === "string" && typeof event.sequence === "number")
    return `${event.epoch}:${event.ownerId}:${event.sequence}`;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const sameTick = (a: CryptballEvent, b: CryptballEvent) => a.tick === b.tick && a.epoch === b.epoch;
const isDamage = (event: CryptballEvent) => event.type === "snowball-hit" || event.type === "snowball-eliminated";

function collapseContacts(events: readonly SnowballEffectEvent[]) {
  const splats = events.filter(({ event }) => event.type === "snowball-splat");
  const outs = events.filter(({ event }) => event.type === "snowball-eliminated");
  const suppressed = new Set<CryptballEvent>();
  const muzzleContacts = new Set<CryptballEvent>();
  for (const { event: launch } of events) {
    if (launch.type !== "snowball-throw") continue;
    const id = throwKey(launch);
    // A release blocked at the muzzle emits its terminal contact immediately.
    // Play the obstacle or powder cue when no flight left the hand.
    const blocked = id === undefined ? undefined : splats.find(({ event }) =>
      sameTick(launch, event) && throwKey(event) === id);
    if (blocked) {
      suppressed.add(launch);
      muzzleContacts.add(blocked.event);
    }
  }

  return events.map(entry => {
    const { event: hit } = entry;
    if (hit.type !== "snowball-hit") return entry;
    const id = throwKey(hit);
    const target = position(hit);
    const contacts = splats.filter(({ event: splat }) => {
      if (!sameTick(hit, splat) || suppressed.has(splat) || muzzleContacts.has(splat) || splat.coverId) return false;
      if (id !== undefined) return id === throwKey(splat) && splat.contact === "body" && splat.playerId === hit.playerId;

      // Battle Royale damage has an owner and a target position, but no shot
      // sequence. Suppress only an unambiguous nearby splat from that owner.
      const contact = position(splat);
      return typeof hit.ownerId === "string" && splat.ownerId === hit.ownerId && target && contact &&
        distance(contact, target) < SNOW_BODY_RADIUS + SNOW_SHOT_RADIUS + 5 * FIXED;
    });
    if (contacts.length === 1) suppressed.add(contacts[0]!.event);

    const out = outs.find(({ event }) => sameTick(hit, event) && event.playerId === hit.playerId &&
      (id === undefined ? event.ownerId === hit.ownerId : event.ballId === hit.ballId));
    if (!out) return entry;
    suppressed.add(out.event);
    // Teams moves the eliminated athlete to the bench before emitting the out.
    return { key: out.key, event: { ...hit, type: "snowball-eliminated", counter: out.event.counter } };
  }).filter(({ event }) => !suppressed.has(event));
}

/** Select cues from one intake batch before claiming voices on the audio device. */
export class SnowballEffectMix {
  private lastRemoteTick = -Infinity;
  private lastRemoteHit = -Infinity;
  private lastRemoteKnockout = -Infinity;
  private teamLaunchOwners = new Map<string, string>();

  reset() {
    this.resetTimeline();
    this.teamLaunchOwners.clear();
  }

  resetTimeline() {
    this.lastRemoteTick = this.lastRemoteHit = this.lastRemoteKnockout = -Infinity;
  }

  select(state: Observation, events: readonly SnowballEffectEvent[], listenerId: string | null): MixedSnowballEffect[] {
    if (!events.length) return [];
    const map = observedSnowballMap(state) ?? YARD_MAP;
    if (state.sportId === "snowball-teams") {
      // Slot IDs are reusable. A launch serial identifies the flight even when
      // a newer ball already occupies its slot in the displayed observation.
      for (const { event } of events) {
        const id = throwKey(event);
        if (event.type === "snowball-throw" && id !== undefined && event.playerId)
          this.teamLaunchOwners.set(id, event.playerId);
      }
      events = events.map(entry => {
        const id = throwKey(entry.event);
        const ownerId = id === undefined ? undefined : this.teamLaunchOwners.get(id);
        return ownerId === undefined ? entry : { ...entry, event: { ...entry.event, ownerId } };
      });
      while (this.teamLaunchOwners.size > teamLaunchLimit)
        this.teamLaunchOwners.delete(this.teamLaunchOwners.keys().next().value!);
    }
    const listener = state.players.find(player => player.id === listenerId);
    const ear = listener ?? { x: 0, y: 0 };
    const local: MixedSnowballEffect[] = [];
    const remote: MixedSnowballEffect[] = [];
    const sorted = collapseContacts(events);
    sorted.sort((a, b) => priority(b.event, map) - priority(a.event, map) || b.event.tick - a.event.tick);
    for (const entry of sorted) {
      const { event } = entry;
      const contact = isDamage(event);
      const splat = event.type === "snowball-splat";
      if (splat && snowballSplatMaterial(event, map) === "body") continue;
      const source = position(event) ?? state.players.find(player => player.id === event.playerId) ?? ear;
      const self = listener && event.playerId === listener.id;
      const owner = listener && event.ownerId === listener.id;
      if (self || owner) {
        const perspective = contact ? (self ? "target" : "thrower") : "local";
        if (local.length >= 2 || local.some(cue => cue.event.type === event.type && cue.perspective === perspective)) continue;
        const heading = event.type === "snowball-throw" && typeof event.heading === "number" ? event.heading : undefined;
        const panX = heading === undefined
          ? ((contact && !self) || splat ? source.x - ear.x : 0)
          : headingVector(heading).x / 65536 * 60 * FIXED;
        local.push({ ...entry, perspective, gain: 1, panX });
      } else if (contact || event.type === "snowball-throw" || splat) {
        const lastTick = event.type === "snowball-eliminated" ? this.lastRemoteKnockout
          : contact ? this.lastRemoteHit : this.lastRemoteTick;
        if (event.tick < this.lastRemoteTick || event.tick - lastTick < remoteGapTicks) continue;
        const proximity = 1 - Math.min(1, distance(source, ear) / (map.bounds.halfLength));
        remote.push({ ...entry, perspective: "remote", gain: .2 + .19 * proximity, panX: source.x - ear.x });
      }
    }
    const background = remote[0];
    if (!background) return local;
    const knockout = background.event.type === "snowball-eliminated";
    // Keep the local throw or hit in front. A remote knockout can share the
    // second slot with a quiet local action such as packing or readiness.
    const foreground = local[0];
    if (foreground && (!knockout || priority(foreground.event, map) >= priorities["snowball-throw"]!)) return local;
    this.lastRemoteTick = background.event.tick;
    if (knockout) this.lastRemoteKnockout = background.event.tick;
    else if (isDamage(background.event)) this.lastRemoteHit = background.event.tick;
    return foreground ? [foreground, background] : [background];
  }
}
