import type { CryptballEvent, Observation } from "./contract";
import { aimHeading, FIXED } from "../sim/rules";
import {
  SNOWBALL_DUCK_HEIGHT, SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH,
} from "../sim/modes/snowball/spec";
import { snowballChargeFromSpeed } from "../sim/modes/snowball/flight";
import { snowballSplatMaterial } from "./snowball-audio-events";

type Point = { x: number; y: number };
export type SnowballBody = Point & { height: number; eligible: boolean };

/** Undo the height of one visible torso only. Keep the cursor's lateral
 * offset. Ambiguous pixels, scenery and space to lead a runner stay free. */
export function footprintAim(point: Point, bodies: readonly SnowballBody[]) {
  let candidate: SnowballBody | undefined;
  for (const body of bodies) {
    const h = body.y - point.y;
    if (h < 0 || h > body.height || Math.abs(point.x - body.x) > (h > body.height * .8 ? 5 : 7)) continue;
    if (candidate || !body.eligible) return point;
    candidate = body;
  }
  return candidate ? { x: point.x, y: candidate.y } : point;
}

export type WinterContact = "powder" | "wood" | "deflection" | "hit" | "out";

/** Associate one confirmed splash with one damage receipt. A simultaneous
 * second impact must not inherit damage from the first. */
export function winterContacts(events: readonly CryptballEvent[]) {
  const contacts = new Map<CryptballEvent, WinterContact>();
  for (const e of events) {
    if (e.type !== "snowball-splat" && e.type !== "snow-splat") continue;
    const material = snowballSplatMaterial(e);
    // Battle Royale omits the target. An elevated, interior impact away
    // from cover ends on a body, including an already protected athlete.
    const interior = e.type === "snowball-splat" && !e.coverId && Number(e.z) > 0 &&
      Math.abs(Number(e.x)) < (SNOW_HALF_LENGTH - 1) * FIXED &&
      Math.abs(Number(e.y)) < (SNOW_HALF_WIDTH - 1) * FIXED;
    contacts.set(e, material === "body" || interior ? "deflection" : material);
  }
  for (const hit of events) {
    if (hit.type !== "snowball-hit" && hit.type !== "dodge-ding") continue;
    let best: CryptballEvent | undefined;
    let distance = SNOW_BODY_RADIUS + SNOW_SHOT_RADIUS + 5 * FIXED;
    for (const [e, kind] of contacts) {
      if (e.tick !== hit.tick || e.coverId || kind === "hit" || kind === "out") continue;
      if (hit.type === "dodge-ding") {
        if (e.type === "snow-splat" && e.throwId === hit.throwId && e.ballId === hit.ballId && e.playerId === hit.playerId)
          best = e;
      } else if (e.type === "snowball-splat" && e.ownerId === hit.ownerId) {
        const gap = Math.hypot(Number(e.x) - Number(hit.x), Number(e.y) - Number(hit.y));
        if (gap < distance) { best = e; distance = gap; }
      }
    }
    if (best) contacts.set(best, (hit.health ?? hit.lives) === 0 ? "out" : "hit");
  }
  return contacts;
}

/** A predicted flight may be drawn before the throw receipt. Start the
 * gesture once, keeping the original display time when confirmation arrives.
 * Teams inventory and flights are confirmed together. */
export class WinterReleases {
  private latest = new Map<string, CryptballEvent>();

  clear() { this.latest.clear(); }

  sample(s: Observation, events: readonly CryptballEvent[]) {
    const launch = (event: CryptballEvent) => {
      const id = event.playerId!;
      const old = this.latest.get(id);
      const same = old && (event.type === "snowball-throw"
        ? old.sequence === event.sequence
        : old.ballId === event.ballId && old.throwId === event.throwId);
      if (old && old.tick > event.tick && !same) return;
      this.latest.set(id, { ...event, presentationTick: same ? old.presentationTick : s.tick });
    };
    for (const event of events) {
      if (event.playerId && (event.type === "snowball-throw" || event.type === "dodge-throw")) launch(event);
    }
    for (const shot of s.snowball?.shots ?? []) {
      if (s.tick - shot.spawnTick > 4 || this.latest.get(shot.ownerId)?.sequence === shot.sequence) continue;
      launch({ type: "snowball-throw", playerId: shot.ownerId, tick: shot.spawnTick,
        sequence: shot.sequence, vx: shot.vx, vy: shot.vy, heading: aimHeading(shot.vx, shot.vy), z: shot.z });
    }
    for (const { mode, physical, id, retired } of s.dodge?.balls ?? []) {
      if (retired || mode.state !== "hostile-flight" || !mode.passerId ||
          (s.snowballAges?.[`ball:${id}`] ?? s.tick - mode.releaseTick) > 4) continue;
      const old = this.latest.get(mode.passerId);
      if (old?.throwId === mode.throwId && old.ballId === id) continue;
      launch({ type: "dodge-throw", playerId: mode.passerId, tick: mode.releaseTick,
        throwId: mode.throwId, ballId: id, heading: aimHeading(physical.vx, physical.vy),
        charge: snowballChargeFromSpeed(physical.vx, physical.vy, 1), low: physical.z === SNOWBALL_DUCK_HEIGHT });
    }
    return this.latest;
  }
}
