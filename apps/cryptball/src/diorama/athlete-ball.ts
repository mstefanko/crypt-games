import { snowballFriendlySource } from "../snowball-concealment";
import { YARD_MAP } from "../../sim/modes/snowball/maps";
import { observedSnowballMap } from "../snowball-map-view";
import { axisDot, STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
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
import { timberArtLift, type GroundLift } from "./timber-relief";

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

export function snowTracePosition(ball: CourtBall, flight: VisibleFlight, sport: SportId, behind: number, map = YARD_MAP) {
  const age = Math.max(0, flight.age - behind);
  const divider = flight.carry ? 240 : 1;
  const steps = behind * (flight.carry ? 4 : 1);
  const back = (velocity: number, residue: number) => Math.trunc((residue - velocity * steps) / divider);
  const head = projectCourt(flight.x / 256, flight.y / 256, sport, map);
  const tail = projectCourt((flight.x + back(flight.vx, flight.carry?.rx ?? 0)) / 256,
    (flight.y + back(flight.vy, flight.carry?.ry ?? 0)) / 256, sport, map);
  const deltaLift = (snowballHeightAt(flight.z, flight.duration, age) -
    snowballHeightAt(flight.z, flight.duration, flight.age)) / 256;
  return { x: ball.x + tail.x - head.x, y: ball.y + tail.y - head.y, lift: ball.lift + deltaLift };
}

export function ballCentre(ball: CourtBall, sport: SportId, out = new Vector3(), ground?: GroundLift) {
  artPoint(ball.x, ball.y, sport === "cryptcheck" ? 0 : ball.lift, out);
  out.y = Math.max(out.y, sport === "cryptcheck" ? .96 : ball.radius) + (ground?.(ball.x, ball.y) ?? 0) * LIFT_SCALE;
  return out;
}

type Track = { at: number; flight: string; points: Vector3[]; current: Vector3; spin: number };
const identity = new Matrix4();
export const HELD_SNOWBALL_SCALE = .8;

const ico = (1 + Math.sqrt(5)) / 2;
const footballPanels = [
  [0, 1, ico], [0, -1, ico], [0, 1, -ico], [0, -1, -ico],
  [1, ico, 0], [-1, ico, 0], [1, -ico, 0], [-1, -ico, 0],
  [ico, 0, 1], [-ico, 0, 1], [ico, 0, -1], [-ico, 0, -1],
].map(([x, y, z]) => new Vector3(x, y, z).normalize());

const snowMarks = [
  [-.37, .69, .39, .43], [-.28, .37, .70, .25], [.52, .03, .66, .33],
  [.30, .63, -.49, .27],
] as const;

export class DioramaBalls {
  private readonly ball = new Vector3();
  private readonly trace = new Vector3();
  private readonly previousTrace = new Vector3();
  private readonly stroke = new Matrix4();
  private readonly strokeRoll = new Matrix4();
  private readonly billboard = new Matrix4();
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

  draw(frame: CourtFrame, sockets: ReadonlyMap<string, Vector3>, flights: ReadonlyMap<string, VisibleFlight>, basis = STANDARD_CAMERA) {
    this.billboard.makeRotationFromEuler(this.euler.set(-basis.pitch, basis.turn, 0, "YXZ"));
    this.seen.clear();
    const sport = frame.state.sportId;
    const winter = isSnowballSport(sport);
    const map = observedSnowballMap(frame.state);
    const ground = timberArtLift(map);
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
      const r = ball.radius * (socket && winter ? HELD_SNOWBALL_SCALE : 1);
      const position = socket ? this.ball.copy(socket) : ballCentre(ball, sport, this.ball, ground);
      this.batch.alpha = alpha;
      this.batch.flash = false;
      if (!socket) {
        this.effects.shadow(ball.x, ball.y, r * (2.5 + ball.lift / 55), r * 2.2, ball.lift, alpha * .59, winter, ground);
        if (winter && ball.lift > 14) {
          artPoint(ball.x, ball.y, .36 + (ground?.(ball.x, ball.y) ?? 0), this.trace);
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
      if (flight && !socket && snowballFriendlySource(frame.state, flight.ownerId))
        this.snowTrail(ball, flight, sport, frame.reduced, basis, map, ground);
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
      this.matrix.makeRotationFromEuler(this.euler.set(spin * .8, spin * .35, spin));
      this.matrix.setPosition(position);
      const contact = this.contacts.get(id) ?? (frame.balls.length === 1 ? this.contacts.get("ball") : undefined);
      const age = contact ? frame.tick - contact.tick : Infinity;
      this.squash.identity();
      if (!frame.reduced && !socket && age >= 0 && age < 8) {
        const amplitude = contact?.kind === "set" || contact?.kind === "trap" ? .14 : .29;
        const compression = Math.cos(age * .9) * (1 - age / 8) * amplitude;
        // Transform the whole model around its centre, including painted seams.
        this.squash.makeScale(1 + compression * .48, 1 - compression, 1 + compression * .48);
        this.matrix.premultiply(this.squash).setPosition(position);
      }
      if (winter || sport === "rift-volley") {
        // A view-facing rim stays legible over snow and on high volleys over the crowd.
        // Share the model's depth, fade and squash without spinning the rim with its panels.
        const diameter = 2 * r + (socket ? .9 : 1.7);
        this.squash.multiply(this.stroke.makeRotationY(basis.turn)).setPosition(position);
        const rim = winter ? (socket ? 0x496279 : 0x355172) : 0x2a334f;
        this.batch.part(this.squash, "disc", rim,
          0, 0, 0, diameter, .1, diameter, Math.PI / 2 - basis.pitch);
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

  private snowTrail(ball: CourtBall, flight: VisibleFlight, sport: SportId, reduced: boolean, basis: CameraBasis,
    map: typeof YARD_MAP | undefined, ground?: GroundLift) {
    if (flight.age <= .35 || reduced && !flight.charged) return;
    const span = Math.min(flight.age, reduced ? 1.45 : flight.charged ? 4.7 : 3.6);
    const count = reduced ? 2 : flight.charged ? 8 : 5;
    artPoint(ball.x, ball.y, ball.lift + (ground?.(ball.x, ball.y) ?? 0), this.previousTrace);
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      const tail = snowTracePosition(ball, flight, sport, span * t, map);
      artPoint(tail.x, tail.y, tail.lift + (ground?.(tail.x, tail.y) ?? 0), this.trace);
      const width = (flight.charged ? 4.7 : 3.55) * (1 - .73 * t);
      // A white core against a deeper blue tail survives the pale snow and
      // keeps the flight direction visible on the native-resolution backing.
      const color = flight.charged ? i < 3 ? 0xe4fcff : 0x378fc8 : i < 3 ? 0xf0fcff : 0x568abd;
      this.drawStroke(this.trace, this.previousTrace, width, color, ball.alpha * (.93 - t * .58), basis);
      this.previousTrace.copy(this.trace);
    }
  }

  private drawStroke(point: Vector3, ahead: Vector3, width: number, color: number, alpha: number, basis = STANDARD_CAMERA) {
    const { x, y, z } = this.delta.subVectors(ahead, point);
    const dx = axisDot(basis.right, x, y, z);
    const dy = axisDot(basis.up, x, y, z);
    const elongation = Math.max(1.1, Math.min(4, Math.hypot(dx, dy) * 1.22 / width));
    this.stroke.copy(this.billboard)
      .multiply(this.strokeRoll.makeRotationZ(Math.atan2(-dx, dy))).setPosition(point);
    this.batch.glow(this.stroke, color, 0, 0, 0, width, alpha, elongation);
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
    let ahead = position;
    for (let index = 0; index < track.points.length; index++) {
      const point = track.points[index]!;
      this.drawStroke(point, ahead, Math.max(.85, radius * (.73 - index * .115)), color, alpha * (.62 - index * .095));
      ahead = point;
    }
    return track.spin;
  }

  private model(sport: SportId, r: number, power: boolean, fire: boolean) {
    const b = this.batch, matrix = this.matrix;
    const d = 2 * r;
    if (sport === "cryptcheck") {
      matrix.makeTranslation(this.ball.x, this.ball.y, this.ball.z);
      b.part(matrix, "disc", 0x131e2e, 0, 0, 0, d, 1.85, d);
      b.part(matrix, "disc", power ? 0xf0b76d : 0x70869a, 0, .94, 0, d * .92, .3, d * .92);
      b.part(matrix, "disc", 0x24374a, 0, 1.12, 0, d * .72, .2, d * .72);
      b.part(matrix, "disc", 0xbbcad0, -r * .18, 1.25, -r * .14, d * .29, .18, d * .15);
    } else if (isSnowballSport(sport)) {
      b.part(matrix, "round", 0xd0ebf3, 0, 0, 0, d, d, d);
      for (let index = 0; index < snowMarks.length; index++) {
        const [x, y, z, size] = snowMarks[index]!;
        b.part(matrix, "gem", index < 2 ? 0xf3fbff : 0x86b0cc, x * r, y * r, z * r,
          d * size, d * size * .55, d * size * .58, -.42, 0, .32);
      }
    } else if (sport === "cryptkick") {
      b.part(matrix, "round", power ? 0xffce85 : 0xf3e9d5, 0, 0, 0, d, d, d);
      for (const n of footballPanels) {
        b.part(matrix, "pentagon", 0x292c43, n.x * r * .93, n.y * r * .93, n.z * r * .93,
          r * .75, .33, r * .75, Math.asin(n.z), 0, Math.atan2(-n.x, n.y));
      }
    } else if (sport === "rift-volley") {
      b.part(matrix, "round", 0xe4ebe7, 0, 0, 0, d, d, d);
      b.part(matrix, "disc", 0x5e5c9b, 0, 0, 0, d * 1.004, r * .32, d * 1.004, -.57, .32, .79);
      b.part(matrix, "disc", 0x368a9c, 0, 0, 0, d * 1.006, r * .19, d * 1.006, .71, -.32, -.28);
      b.part(matrix, "disc", 0xecc573, 0, 0, 0, d * .996, r * .16, d * .996, .74, -.27, -.16);
    } else if (sport === "crypt-dodge") {
      b.part(matrix, "round", fire ? 0xf48656 : power ? 0xf3a751 : 0xd45d59, 0, 0, 0, d, d, d);
      b.part(matrix, "disc", fire || power ? 0xffdb7f : 0xffc6a6, 0, 0, 0, d * 1.006, r * .25, d * 1.006, .26, .16, -.48);
      b.part(matrix, "gem", 0xffe3bd, -r * .25, r * .68, r * .57, r * .91, r * .53, r * .5, -.41, 0, .28);
    } else {
      b.part(matrix, "round", sport === "crypt-guardian" ? 0xffcc78 : 0xcde8df, 0, 0, 0, d, d, d);
      b.part(matrix, "disc", power ? 0xffc563 : sport === "crypt-guardian" ? 0x9f633d : 0x438e86,
        0, 0, 0, d * 1.036, r * .37, d * 1.036, .22, .12, -.48);
      b.part(matrix, "gem", 0xffffd8, -r * .28, r * .70, r * .53, r, r * .62, r * .57, -.43, 0, .26);
    }
    if (power && !fire) {
      for (const side of [-1, 1]) this.batch.glow(matrix, 0xffbe61, side * (r + 1.75), 1, 0, 2.55, this.batch.alpha * .82, 1.9);
    }
  }
}

export function fullChargeTicks(sport: SportId) {
  return isSnowballSport(sport) ? SNOWBALL_CHARGE_TICKS : sport === "crypt-dodge" ? DODGE.chargeTicks : 24;
}
