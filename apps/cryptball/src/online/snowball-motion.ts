import { TICK_MS, isMultiplayerOpening } from "../../protocol";
import type { Observation, Player } from "../contract";
import { FIXED, RULES } from "../../sim/rules";
import { SNOWBALL_SPRINT_SPEED } from "../../sim/modes/snowball/movement";
import { coverContact, type Point } from "../../sim/modes/snowball/geometry";
import { clampSnowballPoint, snowballContains } from "../../sim/modes/snowball/boundary";
import { SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS } from "../../sim/modes/snowball/spec";

const RUN_STEP = RULES.runSpeed / RULES.hz;
const SPRINT_STEP = SNOWBALL_SPRINT_SPEED / RULES.hz;
const measuredStep = (p: Player) => Math.min(SPRINT_STEP, Math.hypot(p.vx, p.vy) / RULES.hz);
// Keep a small margin on the predicted timeline. A hard two-tick
// authority leash fixes peaks but puts the runner behind the aim timeline.
const marginForRtt = (rtt: number, step: number) =>
  step * Math.min(6, Math.max(2, rtt / 20));
const MAX_FRAME_STEP = 2 * FIXED;
// When a stop arrives late, settle faster so the corrected target is aimable
// during the next throw instead of trailing the checkpoint for many frames.
const LATE_STOP_RTT = 110;
const MAX_LATE_STOP_STEP = 3 * FIXED;

type Runner = {
  player: Player;
  walking: string | null;
  owner: string;
  direction: Point | null;
  stopIn?: number;
};
type Drawn = {
  runner: Runner;
  tracking: boolean;
  blending: boolean;
  x: number;
  y: number;
  distance: number;
};

function live(s: Observation) {
  return (
    s.phase === "play" &&
    !isMultiplayerOpening(s) &&
    (!s.dodge ||
      s.dodge.subphase === "live" ||
      s.dodge.subphase === "sudden-death")
  );
}

// Hard interruptions replace the pose outright. Charging, crouching, packing
// and close approaches instead keep a position history across the transition.
function continuous(s: Observation, p: Player) {
  if (p.slideTicks || p.slideRecovery || p.snowMove || p.staggerTicks || p.immunityTicks)
    return false;
  const a = s.snowball?.athletes[p.id];
  if (a)
    return (
      !!a.health &&
      a.invulnerableUntil <= s.tick &&
      a.phase !== "throw" &&
      !(a.phase === "empty" && a.sequence > 0 && s.tick - a.actionStart < 10)
    );
  const d = s.dodge?.athletes[p.id];
  return (
    !!d?.lives &&
    d.downUntil <= s.tick &&
    !d.pendingThrow &&
    !s.dodge!.balls.some(
      (b) => b.mode.passerId === p.id && s.tick - b.mode.releaseTick < 16,
    )
  );
}

function walkingKey(s: Observation, p: Player) {
  if (p.action || p.charging) return null;
  const a = s.snowball?.athletes[p.id];
  if (a)
    return a.ducking || (a.phase !== "ready" && a.phase !== "empty")
      ? null
      : `${p.team}:${a.health}:${a.phase}:${a.sequence}`;
  const d = s.dodge!.athletes[p.id];
  if (d.ducking || d.packUntil) return null;
  const owned = s.dodge!.balls.find(
    (b) => !b.retired && b.mode.holderId === p.id,
  );
  return `${p.team}:${d.lives}:${owned?.id ?? ""}:${owned?.mode.throwId ?? ""}`;
}

function clearPath(start: Point, end: Point) {
  return (
    snowballContains(start, SNOW_BODY_RADIUS) && snowballContains(end, SNOW_BODY_RADIUS) &&
    !coverContact(
      start,
      { x: end.x - start.x, y: end.y - start.y },
      0,
      SNOW_BODY_RADIUS,
    )
  );
}

/** Keep ordinary remote walks on the active player's timeline. Use delivered
 * movement to shorten speculative travel and limit visible stop corrections. */
export class SnowballMotion {
  private latest = new Map<string, Runner>();
  private drawn = new Map<string, Drawn>();
  private scene = "";
  private tick = -1;
  private receivedAt = -Infinity;
  private drawnAt = -Infinity;

  reset() {
    this.latest.clear();
    this.drawn.clear();
    this.scene = "";
    this.tick = -1;
    this.receivedAt = -Infinity;
    this.drawnAt = -Infinity;
  }

  ingest(
    s: Observation,
    at: number,
    controllers: readonly {
      id: string;
      playerId: string;
      active: boolean;
      revision: number;
    }[],
    stops?: Readonly<Record<string, number>>,
  ) {
    const scene = JSON.stringify([
      s.sportId,
      s.score,
      s.snowball?.activeIds,
      s.dodge?.round,
      s.dodge?.subphase,
      s.teamIds,
    ]);
    if (
      !live(s) ||
      scene !== this.scene ||
      s.tick - this.tick > 6 ||
      at - this.receivedAt > 150
    )
      this.reset();
    if (!live(s) || s.tick <= this.tick) return;
    const next = new Map<string, Runner>();
    for (const c of controllers) {
      if (!c.active || c.playerId === s.controlledId) continue;
      const p = s.players.find((p) => p.id === c.playerId);
      if (!p || !continuous(s, p)) continue;
      const walking = walkingKey(s, p);
      const owner = JSON.stringify([c.id, c.revision]);
      const before = this.latest.get(p.id);
      const previous =
        before?.owner === owner && before.walking === walking ? before : null;
      let direction: Point | null = null;
      if (previous && walking) {
        const delta = {
          x: p.x - previous.player.x,
          y: p.y - previous.player.y,
        };
        const distance = Math.hypot(delta.x, delta.y);
        if (!distance) direction = previous.direction;
        else if (
          distance <= SPRINT_STEP * (s.tick - this.tick) + 2 &&
          clearPath(previous.player, p)
        )
          direction = { x: delta.x / distance, y: delta.y / distance };
      }
      next.set(p.id, {
        player: p,
        walking,
        owner,
        direction,
        stopIn: stops?.[p.id],
      });
    }
    this.scene = scene;
    this.latest = next;
    this.tick = s.tick;
    this.receivedAt = at;
  }

  draw(
    state: Observation,
    source: Observation,
    now: number,
    rtt: number,
  ): Observation {
    if (!live(source) || now - this.receivedAt > 150 || !this.latest.size) {
      this.drawn.clear();
      return state;
    }
    // Limit corrections by time as well as displacement so a higher render
    // rate doesn't settle them faster. A skipped draw cannot consume the cap.
    const elapsed = Math.max(0, (now - this.drawnAt) / TICK_MS);
    const correctionTicks = Math.min(1, elapsed);
    this.drawnAt = now;
    const nextDrawn = new Map<string, Drawn>();
    const shifted = new Map<string, Point>();
    const players = state.players.map((p, i) => {
      const current = source.players[i],
        last = this.latest.get(p.id);
      if (
        !last ||
        current?.id !== p.id ||
        p.id === state.controlledId ||
        !continuous(source, current) ||
        !continuous(state, p)
      )
        return p;
      const previous = this.drawn.get(p.id);
      const prior = previous?.runner.owner === last.owner ? previous : null;
      const direction =
        last.direction &&
        walkingKey(source, current) === last.walking &&
        walkingKey(state, p) === last.walking
          ? last.direction
          : null;
      let x = p.x,
        y = p.y;
      const step = measuredStep(last.player);
      const stopped = !step;
      const moving =
        direction &&
        last.player.vx * direction.x + last.player.vy * direction.y > 0;
      // Shorten only the forward excess over the last delivered runner.
      if (moving) {
        const excess =
          (p.x - last.player.x) * direction.x +
          (p.y - last.player.y) * direction.y;
        // The bound belongs only to this checkpoint. Authority supplies
        // the actual endpoint after the queued neutral input executes.
        const limit =
          last.stopIn === undefined ? Infinity : last.stopIn * step;
        const margin = Math.max(
          excess - limit,
          Math.min(marginForRtt(rtt, step), Math.max(0, excess)),
        );
        x -= direction.x * margin;
        y -= direction.y * margin;
      } else if (direction && stopped) {
        // A stationary checkpoint is the endpoint for this walk. The host
        // interpolator's reconciliation offset already served the old view.
        x = last.player.x;
        y = last.player.y;
      }
      const nearBody =
        direction &&
        state.players.some(
          (other) =>
            other.id !== p.id &&
            (state.snowball?.athletes[other.id]?.health ??
              state.dodge?.athletes[other.id]?.lives) &&
            Math.min(
              Math.hypot(other.x - x, other.y - y),
              Math.hypot(other.x - p.x, other.y - p.y),
            ) <=
              2 * (SNOW_BODY_RADIUS + Math.max(RUN_STEP, step)),
        );
      let tracking = !!direction && !nearBody && clearPath(p, { x, y });
      if (!tracking) {
        x = p.x;
        y = p.y;
      }
      // Ease both directions when leaving or resuming the walking timeline.
      // Never interpolate through cover, on a handoff or across a teleport.
      let blending = false;
      if (prior) {
        const dx = x - prior.x,
          dy = y - prior.y;
        const switching = prior.tracking !== tracking || prior.blending;
        const backwards = direction && dx * direction.x + dy * direction.y < 0;
        if (switching || backwards) {
          const delta = Math.hypot(dx, dy);
          const maxStep =
            (!switching && rtt > LATE_STOP_RTT && stopped
              ? MAX_LATE_STOP_STEP
              : MAX_FRAME_STEP) * correctionTicks;
          if (
            delta > maxStep &&
            delta <= 20 * FIXED &&
            clearPath(prior, { x, y })
          ) {
            x = prior.x + (dx * maxStep) / delta;
            y = prior.y + (dy * maxStep) / delta;
            blending = switching;
          }
        }
      }
      const position = { x: Math.round(x), y: Math.round(y) };
      if ((prior && !clearPath(prior, position)) || !clearPath(p, position)) {
        tracking = false;
        position.x = p.x;
        position.y = p.y;
        blending = false;
      }
      const offset = position.x !== p.x || position.y !== p.y;
      if (!offset && !tracking) {
        nextDrawn.set(p.id, {
          runner: last,
          tracking,
          blending,
          ...position,
          distance: p.distance,
        });
        return p;
      }
      const displacement = {
        x: prior ? position.x - prior.x : 0,
        y: prior ? position.y - prior.y : 0,
      };
      const forward = direction
        ? displacement.x * direction.x + displacement.y * direction.y > 0
        : displacement.x * p.vx + displacement.y * p.vy > 0;
      const travel = forward ? Math.hypot(displacement.x, displacement.y) : 0;
      // Keep correction jumps out of the walk cycle.
      const travelBudget = (step || (prior ? measuredStep(prior.runner.player) : 0)) * Math.min(3, elapsed);
      const distance =
        (prior?.distance ?? p.distance) + Math.min(travel, travelBudget);
      nextDrawn.set(p.id, {
        runner: last,
        tracking,
        blending,
        ...position,
        distance,
      });
      if (offset)
        shifted.set(p.id, { x: position.x - p.x, y: position.y - p.y });
      return {
        ...p,
        ...position,
        distance: Math.round(distance),
        vx: forward || (!prior && moving) ? p.vx : 0,
        vy: forward || (!prior && moving) ? p.vy : 0,
      };
    });
    this.drawn = nextDrawn;
    if (!players.some((p, i) => state.players[i] !== p)) return state;
    if (!shifted.size || !state.dodge) return { ...state, players };
    const balls = state.dodge.balls.map((b) => {
      const offset =
        b.mode.state === "held" &&
        b.mode.holderId &&
        shifted.get(b.mode.holderId);
      return offset
        ? {
            ...b,
            physical: {
              ...b.physical,
              ...clampSnowballPoint({ x: b.physical.x + offset.x, y: b.physical.y + offset.y }, SNOW_SHOT_RADIUS),
            },
          }
        : b;
    });
    return {
      ...state,
      players,
      dodge: { ...state.dodge, balls },
      ball: balls[0] === state.dodge.balls[0] ? state.ball : balls[0].physical,
    };
  }
}
