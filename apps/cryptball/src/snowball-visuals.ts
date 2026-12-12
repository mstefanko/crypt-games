import type { CryptballEvent, Observation, Player } from "./contract";
import { cosmeticOriginKey } from "./online/cosmetics";
import { TICK_MS } from "../protocol";
import { aimHeading, FIXED, RULES } from "../sim/rules";
import {
  SNOWBALL_CHARGE_TICKS, SNOWBALL_DUCK_HEIGHT, SNOWBALL_STANDING_HEIGHT,
  SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH,
  SNOWBALL_FAKE_RESET_TICKS, snowballDodgePhase,
} from "../sim/modes/snowball/spec";
import { snowballChargeFromSpeed, snowballLaunch } from "../sim/modes/snowball/flight";
import { snowballSplatMaterial } from "./snowball-audio-events";

type Point = { x: number; y: number };
export type SnowballBody = Point & { height: number; eligible: boolean; groundY?: number };

export const SNOWBALL_FAKE_MAX_AGE = SNOWBALL_FAKE_RESET_TICKS * TICK_MS;

export function canShowSnowballFake(s: Observation, p: Player, tick: number) {
  if (s.phase !== "play" || p.actionReady !== tick + SNOWBALL_FAKE_RESET_TICKS ||
      p.charging || p.staggerTicks || snowballDodgePhase(p)) return false;
  if (s.snowball) {
    const a = s.snowball.athletes[p.id];
    return !!a?.health && a.phase === "ready" && !a.ducking;
  }
  const d = s.dodge?.athletes[p.id];
  return (s.dodge?.subphase === "live" || s.dodge?.subphase === "sudden-death") &&
    !!d?.lives && !d.ducking && !d.packUntil && !d.pendingThrow && d.downUntil <= s.tick &&
    s.dodge.balls.some(ball => !ball.retired && ball.mode.state === "held" && ball.mode.holderId === p.id);
}

type FakeCue = { event: CryptballEvent; heading: number; started?: number };
const FAKE_INTERRUPTS = new Set([
  "snowball-fake-interrupt", "slide",
  "snowball-hit", "snowball-eliminated", "dodge-ding", "dodge-out", "snowball-throw", "dodge-throw",
]);

/** Each cue starts on its first eligible frame. Simulation ticks order actions;
 * wall time advances the pose even if prediction or the covered view stalls. */
export class WinterFakes {
  private cues = new Map<string, FakeCue>();
  private latest = new Map<string, number>();
  private viewKey?: string;
  private predictedOrigin?: string;

  clear() {
    this.cues.clear();
    this.latest.clear();
    this.viewKey = undefined;
    this.predictedOrigin = undefined;
  }

  ingest(s: Observation, events: readonly CryptballEvent[], now: number) {
    const view = s.snowballFakeView;
    if (view?.key !== this.viewKey) this.clear();
    this.viewKey = view?.key;
    for (const event of events) {
      const { playerId, tick, heading } = event;
      if (!playerId || !s.players.some(p => p.id === playerId)) continue;
      const latest = this.latest.get(playerId) ?? -1;
      const cue = this.cues.get(playerId);
      if (FAKE_INTERRUPTS.has(event.type)) {
        this.latest.set(playerId, Math.max(latest, tick));
        const cueTick = cue?.event.predicted === true ? view?.prediction?.tick : cue?.event.tick;
        if (cueTick !== undefined && tick >= cueTick)
          this.cues.delete(playerId);
        continue;
      }
      if (event.type !== "snowball-fake" || typeof heading !== "number" ||
          event.fakeViewKey !== view?.key ||
          tick <= latest || this.stale(s, event, now)) continue;
      if (event.predicted === true) {
        const origin = cosmeticOriginKey(event);
        if (!origin || origin !== view?.prediction?.origin || origin === this.predictedOrigin) continue;
        this.predictedOrigin = origin;
      } else this.latest.set(playerId, tick);
      this.cues.set(playerId, { event, heading });
    }
    for (const id of this.latest.keys()) if (!s.players.some(p => p.id === id)) {
      this.latest.delete(id);
      this.cues.delete(id);
    }
  }

  sample(s: Observation, p: Player, now: number, visible: boolean) {
    const cue = this.cues.get(p.id);
    if (!cue) return;
    const { event, heading } = cue;
    const prediction = s.snowballFakeView?.prediction;
    const tick = event.predicted === true ? prediction?.tick : event.tick;
    if (tick === undefined || (event.predicted === true && prediction?.origin !== cosmeticOriginKey(event)) ||
        (cue.started === undefined && this.stale(s, event, now)) ||
        (s.tick >= tick && !canShowSnowballFake(s, p, tick))) {
      this.cues.delete(p.id);
      return;
    }
    if (s.tick < tick || !visible && cue.started === undefined) return;
    cue.started ??= now;
    const age = (now - cue.started) / TICK_MS;
    if (age >= 9) {
      this.cues.delete(p.id);
      return;
    }
    if (visible) return { age, heading, tick: event.tick };
  }

  private stale(s: Observation, event: CryptballEvent, now: number) {
    return typeof event.fakeExpiresAt === "number" ? now >= event.fakeExpiresAt
      : s.tick - event.tick >= SNOWBALL_FAKE_RESET_TICKS;
  }
}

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
  return candidate ? { x: point.x, y: candidate.groundY ?? candidate.y } : point;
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

export const SNAP_CHARGE_FIRST = 15;
export const SNAP_CHARGE_LAST = 19;
const SNAP_HAND_TICKS = 2;
const SNAP_WAKE_TICKS = 8;
const SNAP_LATEST_RECEIPT_AGE = 4;

export function inSnowballSnapBand(charge: number) {
  return Number.isInteger(charge) && charge >= SNAP_CHARGE_FIRST && charge <= SNAP_CHARGE_LAST;
}

// Both modes advance the charge on the tick that consumes the release edge.
export function snowballChargeOnRelease(charge: number) {
  return Math.min(SNOWBALL_CHARGE_TICKS, charge + 1);
}

type SnapReceipt = {
  owner: string;
  id: number;
  launchTick: number;
  receivedTick: number;
  charge: number;
  vx?: number;
  vy?: number;
  launchX?: number;
  launchY?: number;
  frame?: number;
  age: number;
  closed: boolean;
};

/** Keep confirmed accents separate from release poses, which also preview
 * local predicted launches. Flight age dates the cue even after a late receipt. */
export class WinterSnaps {
  private readonly receipts = new Map<string, SnapReceipt>();
  private viewKey?: string;
  private frame = 0;

  clear() {
    this.receipts.clear();
  }

  begin(s: Observation, events: readonly CryptballEvent[], correcting: boolean) {
    this.frame++;
    const key = s.snowballFakeView?.key;
    if (this.viewKey !== key) this.clear();
    this.viewKey = key;
    if (correcting || s.phase !== "play")
      for (const cue of this.receipts.values()) cue.closed = true;
    if (s.phase !== "play") return;

    const teams = s.sportId === "snowball-teams";
    for (const e of events) {
      if (e.predicted === true || !e.playerId || !Number.isSafeInteger(e.tick)) continue;
      const id = teams ? e.throwId : e.sequence;
      const ballKey = teams ? e.ballId : e.playerId;
      if (typeof ballKey !== "string" || typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) continue;
      if (teams ? e.type !== "dodge-throw" || e.low !== false
        : e.type !== "snowball-throw" || e.ownerId !== e.playerId || e.low === true || e.z !== SNOWBALL_STANDING_HEIGHT) continue;

      const vx = typeof e.vx === "number" && Number.isFinite(e.vx) ? e.vx : undefined;
      const vy = typeof e.vy === "number" && Number.isFinite(e.vy) ? e.vy : undefined;
      const charge = teams || vx === undefined || vy === undefined
        ? e.charge : snowballChargeFromSpeed(vx, vy, RULES.hz);
      if (typeof charge !== "number" || !inSnowballSnapBand(charge)) continue;

      const old = this.receipts.get(ballKey);
      if (old && (old.id >= id || old.launchTick > e.tick)) continue;
      const velocity = teams && typeof e.heading === "number" && Number.isInteger(e.heading) &&
        e.heading >= 0 && e.heading < 256 ? snowballLaunch(e.heading, charge, 1).velocity : undefined;
      this.receipts.set(ballKey, { owner: e.playerId, id, launchTick: e.tick, receivedTick: s.tick, charge,
        vx: velocity?.x ?? vx, vy: velocity?.y ?? vy, launchX: typeof e.launchX === "number" ? e.launchX : undefined,
        launchY: typeof e.launchY === "number" ? e.launchY : undefined, age: -1, closed: correcting });
    }
  }

  sampleRoyale(s: Observation, shot: NonNullable<Observation["snowball"]>["shots"][number], age: number, reducedMotion = false) {
    const cue = this.receipts.get(shot.ownerId);
    if (!cue || cue.closed || cue.id !== shot.sequence || cue.launchTick !== shot.spawnTick) return;
    if ((cue.vx !== undefined && cue.vx !== shot.vx) || (cue.vy !== undefined && cue.vy !== shot.vy) ||
        // The simulation retires launch coordinates after the first sweep.
        (shot.launchX !== undefined && cue.launchX !== undefined && cue.launchX !== shot.launchX) ||
        (shot.launchY !== undefined && cue.launchY !== undefined && cue.launchY !== shot.launchY) ||
        snowballChargeFromSpeed(shot.vx, shot.vy, RULES.hz) !== cue.charge) {
      cue.closed = true;
      return;
    }
    return this.sample(cue, s.tick, shot.z, age, shot.expiresTick - shot.spawnTick, reducedMotion);
  }

  sampleTeams(s: Observation, ball: NonNullable<Observation["dodge"]>["balls"][number],
    age: number, duration: number, reducedMotion = false) {
    const { id, mode, physical } = ball;
    const cue = this.receipts.get(id);
    if (!cue || cue.closed || ball.retired || mode.state !== "hostile-flight" || mode.passerId !== cue.owner ||
        mode.throwId !== cue.id || mode.releaseTick !== cue.launchTick) return;
    if ((cue.vx !== undefined && cue.vx !== physical.vx) || (cue.vy !== undefined && cue.vy !== physical.vy) ||
        snowballChargeFromSpeed(physical.vx, physical.vy, 1) !== cue.charge) {
      cue.closed = true;
      return;
    }
    return this.sample(cue, s.tick, physical.z, age, duration, reducedMotion);
  }

  private sample(cue: SnapReceipt, tick: number, height: number, age: number, duration: number, reducedMotion: boolean) {
    if (age < 0 && cue.frame === undefined) return;
    if (height !== SNOWBALL_STANDING_HEIGHT || !Number.isFinite(age) || age < 0 ||
        age >= Math.min(SNAP_WAKE_TICKS, duration) || cue.age < 0 &&
          (age > SNAP_LATEST_RECEIPT_AGE || tick - cue.receivedTick > SNAP_WAKE_TICKS) ||
        cue.frame !== undefined && (cue.frame < this.frame - 1 || age < cue.age - 1)) {
      cue.closed = true;
      return;
    }
    cue.frame = this.frame;
    cue.age = Math.max(cue.age, age);
    return !reducedMotion && cue.age <= SNAP_HAND_TICKS ? "hand-and-wake" : "wake";
  }
}
