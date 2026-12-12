import { Euler, Matrix4, Vector3 } from "three";
import { artPoint, LIFT_SCALE } from "@onepage/game-runtime-three";
import { isSnowballSport } from "../../sim/sports-spec";
import { SNOWBALL_CHARGE_TICKS } from "../../sim/modes/snowball/spec";
import { snowballChargeFromSpeed, snowballHeightAt, teamSnowballFlight, type SnowballFlight } from "../../sim/modes/snowball/flight";
import { RULES } from "../../sim/rules";
import { DODGE } from "../../sim/modes/crypt-dodge/spec";
import type { SportId } from "../contract";
import { snowballPoseId } from "../online/poses";
import { projectCourt } from "../projection";
import { isBallContact } from "../ball-presentation";
import type { AthleteBatch } from "./athlete-batch";
import type { AthleteEffects } from "./athlete-effects";
import type { CourtBall, CourtFrame } from "./types";

export type VisibleFlight = SnowballFlight & { ownerId: string | null; charged: boolean };

export function visibleSnowFlight(frame: CourtFrame, id: string): VisibleFlight | undefined {
  const s = frame.state;
  if (s.snowball) {
    const shot = s.snowball.shots.find(shot => snowballPoseId(shot) === id);
    if (!shot) return;
    const age = Math.max(0, s.snowballAges?.[id] ?? s.tick - shot.spawnTick);
    return {
      ...shot, age, duration: shot.expiresTick - shot.spawnTick, ownerId: shot.ownerId,
      charged: snowballChargeFromSpeed(shot.vx, shot.vy, RULES.hz) >= SNOWBALL_CHARGE_TICKS / 2,
    };
  }
  if (s.sportId === "snowball-teams") {
    const entry = s.dodge?.balls.find(ball => ball.id === id && !ball.retired);
    const mode = entry?.mode;
    if (!mode || mode.state !== "hostile-flight" && mode.state !== "friendly-pass") return;
    const age = Math.max(0, s.snowballAges?.[`ball:${id}`] ?? s.tick - mode.releaseTick);
    const flight = teamSnowballFlight(entry.physical, age, { x: mode.lastX, y: mode.lastY });
    return {
      ...flight, ownerId: mode.passerId,
      charged: mode.state === "hostile-flight" && snowballChargeFromSpeed(flight.vx, flight.vy, 1) >= SNOWBALL_CHARGE_TICKS / 2,
    };
  }
}

export function snowTracePosition(ball: CourtBall, flight: VisibleFlight, sport: SportId, behind: number) {
  const age = Math.max(0, flight.age - behind);
  const divider = flight.carry ? 240 : 1;
  const steps = behind * (flight.carry ? 4 : 1);
  const back = (velocity: number, residue: number) => Math.trunc((residue - velocity * steps) / divider);
  const head = projectCourt(flight.x / 256, flight.y / 256, sport);
  const tail = projectCourt((flight.x + back(flight.vx, flight.carry?.rx ?? 0)) / 256,
    (flight.y + back(flight.vy, flight.carry?.ry ?? 0)) / 256, sport);
  const deltaLift = (snowballHeightAt(flight.z, flight.duration, age) -
    snowballHeightAt(flight.z, flight.duration, flight.age)) / 256;
  return { x: ball.x + tail.x - head.x, y: ball.y + tail.y - head.y, lift: ball.lift + deltaLift };
}

export function ballCentre(ball: CourtBall, sport: SportId, out = new Vector3()) {
  artPoint(ball.x, ball.y, sport === "cryptcheck" ? 0 : ball.lift, out);
  out.y = Math.max(out.y, sport === "cryptcheck" ? .96 : ball.radius);
  return out;
}

type Track = { at: number; flight: string; points: Vector3[]; current: Vector3; spin: number };
const identity = new Matrix4();
const ico = (1 + Math.sqrt(5)) / 2;
const footballPanels = [
  [0, 1, ico], [0, -1, ico], [0, 1, -ico], [0, -1, -ico],
  [1, ico, 0], [-1, ico, 0], [1, -ico, 0], [-1, -ico, 0],
  [ico, 0, 1], [-ico, 0, 1], [ico, 0, -1], [-ico, 0, -1],
].map(([x, y, z]) => new Vector3(x, y, z).normalize());

const snowMarks = [
  [-.28, .63, .31, .36], [-.49, -.34, .58, .38], [.48, -.52, .22, .36],
  [.23, .53, -.52, .33],
] as const;

export class DioramaBalls {
  private readonly ball = new Vector3();
  private readonly trace = new Vector3();
  private readonly cue = new Vector3();
  private readonly delta = new Vector3();
  private readonly matrix = new Matrix4();
  private readonly squash = new Matrix4();
  private readonly euler = new Euler();
  private readonly tracks = new Map<string, Track>();
  private readonly seen = new Set<string>();
  private readonly contacts = new Map<string, { tick: number; identity: string; kind: unknown }>();

  constructor(private readonly batch: AthleteBatch, private readonly effects: AthleteEffects) {}

  reset() {
    this.tracks.clear();
    this.seen.clear();
    this.contacts.clear();
  }

  draw(frame: CourtFrame, sockets: ReadonlyMap<string, Vector3>, flights: ReadonlyMap<string, VisibleFlight>) {
    this.seen.clear();
    const sport = frame.state.sportId;
    const winter = isSnowballSport(sport);
    if (!winter && sport !== "cryptcheck") this.rememberContacts(frame);
    for (const ball of frame.balls) {
      const { id, holderId, alpha } = ball;
      if (alpha <= 0 || this.seen.has(id)) continue;
      this.seen.add(id);
      const socket = holderId ? sockets.get(holderId) : undefined;
      if (holderId && !socket) {
        this.tracks.delete(id);
        continue;
      }
      const r = ball.radius * (socket && winter ? .8 : 1);
      const position = socket ? this.ball.copy(socket) : ballCentre(ball, sport, this.ball);
      if (!socket) {
        this.effects.shadow(ball.x, ball.y, r * (2.5 + ball.lift / 55), r * 2.2, ball.lift, alpha * .59, winter);
        if (winter && ball.lift > 14) {
          artPoint(ball.x, ball.y, .36, this.trace);
          this.batch.glow(identity, 0x4d6c91, this.trace.x, this.trace.y, this.trace.z, 2.15, alpha * .85, .28);
        }
      }
      const dodge = frame.state.dodge?.balls.find(b => b.id === id && !b.retired);
      const guardian = frame.state.guardian?.orbs.find(b => b.id === id);
      const powered = !winter && !!(dodge?.mode.powered ||
        guardian?.ballToken && guardian.ballToken.damage >= 10 ||
        holderId && (frame.state.dodge?.athletes[holderId]?.passAssistUntil ?? 0) > frame.state.tick ||
        (sport === "cryptball" || sport === "cryptkick" || sport === "cryptcheck") && frame.state.ball.powerTeam !== null);
      const onFire = sport === "crypt-dodge" && !!(dodge?.mode.state === "hostile-flight" && dodge.mode.fireReturn ||
        holderId && (frame.state.dodge?.athletes[holderId]?.fireReturnUntil ?? 0) > frame.state.tick);
      const flight = flights.get(id);
      if (flight && !socket) this.snowTrail(ball, flight, sport, frame.reduced);
      const projectile = dodge?.physical ?? guardian?.ball ?? frame.state.ball;
      const active = frame.state.phase === "play" && (
        sport === "crypt-dodge" ? dodge?.mode.state === "hostile-flight" || dodge?.mode.state === "friendly-pass" :
        sport === "crypt-guardian" ? !!guardian && guardian.hostileUntil > frame.state.tick || Math.hypot(projectile.vx, projectile.vy) > 70 * 256 :
        Math.hypot(projectile.vx, projectile.vy) > 45 * 256 || ball.lift > 7
      );
      const spin = !socket && !winter && active && alpha >= 1
        ? this.track(id, dodge ? `${dodge.mode.throwId}:${dodge.mode.state}` : String(guardian?.ballToken?.id ?? ""), frame.tick,
          position, r, alpha, onFire ? 0xff874b : powered ? 0xffc169 : sport === "cryptcheck" ? 0xbdedf3 : 0xe0f4fa, frame.reduced)
        : 0;
      if (socket || !active || alpha < 1) this.tracks.delete(id);
      this.batch.alpha = alpha;
      this.batch.flash = false;
      this.matrix.makeRotationFromEuler(this.euler.set(spin * .8, spin * .35, spin));
      this.matrix.setPosition(position);
      const contact = this.contacts.get(id) ?? (frame.balls.length === 1 ? this.contacts.get("ball") : undefined);
      const age = contact ? frame.tick - contact.tick : Infinity;
      if (!frame.reduced && !socket && age >= 0 && age < 8) {
        const amplitude = contact?.kind === "set" || contact?.kind === "trap" ? .14 : .29;
        const compression = Math.cos(age * .9) * (1 - age / 8) * amplitude;
        // Transform the whole model around its centre, including painted seams.
        this.squash.makeScale(1 + compression * .48, 1 - compression, 1 + compression * .48);
        this.matrix.premultiply(this.squash).setPosition(position);
      }
      if (winter) {
        // Align the rim to the view and share the depth and opacity of the
        // model. The subtler held edge separates packed snow from a mitten.
        const diameter = 2 * r + (socket ? .9 : 1.7);
        this.batch.part(this.matrix, "disc", socket ? 0x496279 : 0x355172,
          0, 0, 0, diameter, .1, diameter, Math.asin(1 / LIFT_SCALE));
      }
      this.model(sport, r, powered, onFire);
      if (onFire) {
        this.cue.copy(position).add(this.delta.set(0, 1.5, 1.4));
        let heading = 0;
        if (!socket) {
          const step = projectCourt((projectile.x + projectile.vx / RULES.hz) / 256, (projectile.y + projectile.vy / RULES.hz) / 256, sport);
          heading = Math.atan2(ball.y - step.y + projectile.vz / (256 * RULES.hz), step.x - ball.x) - Math.PI / 2;
        }
        this.effects.cue("fire", this.cue, frame.tick + (dodge?.mode.throwId ?? 0), alpha, true, frame.reduced, .94, heading);
      }
    }
    for (const id of this.tracks.keys()) if (!this.seen.has(id)) this.tracks.delete(id);
    for (const [id, contact] of this.contacts) if (frame.tick - contact.tick >= 8) this.contacts.delete(id);
  }

  private rememberContacts(frame: CourtFrame) {
    for (const event of frame.events) {
      if (!isBallContact(event)) continue;
      const id = typeof event.ballId === "string" ? event.ballId : "ball";
      const tick = typeof event.presentationTick === "number" ? event.presentationTick : event.tick;
      if (frame.tick < tick || frame.tick - tick >= 8) continue;
      const identity = `${event.tick}:${event.type}:${event.playerId ?? ""}:${event.actionId ?? ""}`;
      const previous = this.contacts.get(id);
      if (previous && (previous.identity === identity || previous.tick > tick)) continue;
      this.contacts.set(id, { tick, identity, kind: event.kind ?? event.type });
    }
  }

  private snowTrail(ball: CourtBall, flight: VisibleFlight, sport: SportId, reduced: boolean) {
    if (flight.age <= .35 || reduced && !flight.charged) return;
    const span = Math.min(flight.age, reduced ? 1.45 : flight.charged ? 4.7 : 3.6);
    const count = reduced ? 2 : flight.charged ? 8 : 5;
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const tail = snowTracePosition(ball, flight, sport, span * t);
      artPoint(tail.x, tail.y, tail.lift, this.trace);
      const size = (flight.charged ? 4.8 : 3.35) * (1 - .69 * t);
      const color = flight.charged ? i % 2 ? 0xbdefff : 0x63addd : i % 2 ? 0xd9f5ff : 0x87b3d1;
      this.batch.glow(identity, color, this.trace.x, this.trace.y, this.trace.z,
        size, ball.alpha * (.83 - t * .56), 1.28);
    }
  }

  private track(id: string, flight: string, at: number, position: Vector3, radius: number, alpha: number, color: number, reduced: boolean) {
    let track = this.tracks.get(id);
    if (!track || track.flight !== flight || at < track.at || at - track.at > 5 || track.current.distanceToSquared(position) > 32 ** 2) {
      track = { at, flight, current: position.clone(), points: [], spin: 0 };
      this.tracks.set(id, track);
    }
    const traveled = track.current.distanceTo(position);
    if (at - track.at >= .85) {
      if (traveled < 1.2) track.points.length = 0;
      else {
        const sample = track.points.length === 5 ? track.points.pop()!.copy(track.current) : track.current.clone();
        track.points.unshift(sample);
      }
      track.at = at;
      track.spin = (track.spin + traveled / Math.max(2, radius)) % (Math.PI * 2);
      track.current.copy(position);
    }
    if (reduced) return 0;
    for (const [index, p] of track.points.entries()) {
      this.batch.glow(identity, color, p.x, p.y, p.z,
        Math.max(1.15, radius * (.92 - index * .13)), alpha * (.62 - index * .095));
    }
    return track.spin;
  }

  private model(sport: SportId, r: number, power: boolean, fire: boolean) {
    const b = this.batch, matrix = this.matrix;
    const d = 2 * r;
    if (sport === "cryptcheck") {
      matrix.makeTranslation(this.ball.x, this.ball.y, this.ball.z);
      b.part(matrix, "disc", 0x192437, 0, 0, 0, d, 1.85, d);
      b.part(matrix, "disc", power ? 0xdfa459 : 0x40566c, 0, .94, 0, d * .91, .3, d * .91);
      b.part(matrix, "disc", 0x202f43, 0, 1.12, 0, d * .68, .2, d * .68);
      b.part(matrix, "disc", 0xa1b2bc, 0, 1.25, 0, d * .23, .18, d * .23);
    } else if (isSnowballSport(sport)) {
      b.part(matrix, "round", 0xc5e5ee, 0, 0, 0, d, d, d);
      for (const [x, y, z, size] of snowMarks) {
        b.part(matrix, "gem", y < 0 ? 0x7aa3bf : 0xf3fbff, x * r, y * r, z * r, d * size, d * size * .78, d * size);
      }
    } else if (sport === "cryptkick") {
      b.part(matrix, "round", power ? 0xffce85 : 0xe8dfc9, 0, 0, 0, d, d, d);
      for (const n of footballPanels) {
        b.part(matrix, "pentagon", 0x333349, n.x * r * .93, n.y * r * .93, n.z * r * .93,
          r * .75, .33, r * .75, Math.asin(n.z), 0, Math.atan2(-n.x, n.y));
      }
    } else if (sport === "rift-volley") {
      b.part(matrix, "round", 0xe4ebe7, 0, 0, 0, d, d, d);
      b.part(matrix, "disc", 0x7e78bb, 0, 0, 0, d * 1.004, r * .32, d * 1.004, -.57, .32, .79);
      b.part(matrix, "disc", 0x4eaeb9, 0, 0, 0, d * 1.006, r * .19, d * 1.006, .71, -.32, -.28);
      b.part(matrix, "disc", 0xecc573, 0, 0, 0, d * .996, r * .16, d * .996, .74, -.27, -.16);
    } else if (sport === "crypt-dodge") {
      b.part(matrix, "round", fire ? 0xf48656 : power ? 0xf3a751 : 0xc5464f, 0, 0, 0, d, d, d);
      b.part(matrix, "disc", fire || power ? 0xffdb7f : 0xfab299, 0, 0, 0, d * 1.006, r * .19, d * 1.006, .26, .16, -.48);
      b.part(matrix, "gem", 0xffdfb6, r * .26, r * .67, r * .48, r * .9, r * .6, r * .5);
    } else {
      b.part(matrix, "round", sport === "crypt-guardian" ? 0xffcc78 : 0xcde8df, 0, 0, 0, d, d, d);
      b.part(matrix, "disc", power ? 0xffc563 : 0x66baa9, 0, 0, 0, d * 1.062, r * .45, d * 1.062, .22, .12, -.48);
      b.part(matrix, "gem", 0xffffcf, r * .35, r * .67, r * .4, r, r * .82, r * .67);
    }
    if (power && !fire) {
      for (const side of [-1, 1]) this.batch.glow(matrix, 0xffbe61, side * (r + 1.75), 1, 0, 2.55, this.batch.alpha * .82, 1.9);
    }
  }
}

export function fullChargeTicks(sport: SportId) {
  return isSnowballSport(sport) ? SNOWBALL_CHARGE_TICKS : sport === "crypt-dodge" ? DODGE.chargeTicks : 24;
}
