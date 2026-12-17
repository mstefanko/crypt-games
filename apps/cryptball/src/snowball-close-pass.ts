import type { Observation } from "./contract";
import { FIXED } from "../sim/rules";
import { snowballHeightAt, teamSnowballFlight } from "../sim/modes/snowball/flight";
import { snowballProjectileVisible } from "./snowball-concealment";
import { SNOW_BODY_RADIUS, SNOW_SHOT_RADIUS } from "../sim/modes/snowball/spec";

type Pass = { along: number; across: number; played: boolean };

/** Only compare consecutive confirmed samples of a still-live flight.
 * An intercepted or blocked ball cannot produce a successful dodge sound. */
export class SnowballClosePass {
  private previous = new Map<string, Pass>();
  private tick = -1;
  private scene = "";

  reset() {
    this.previous.clear();
    this.tick = -1;
  }

  sample(s: Observation, generation: number) {
    const player = s.players.find(p => p.id === s.controlledId);
    if (s.phase !== "play" || !player || player.traverse || player.immunityTicks || player.staggerTicks ||
        !(player.slideTicks || player.slideRecovery) ||
        !(s.snowball?.athletes[player.id]?.health ?? s.dodge?.athletes[player.id]?.lives)) {
      this.reset();
      return;
    }
    const scene = `${s.sportId}:${generation}:${player.id}:${player.slideReady}:${s.dodge?.round}`;
    if (scene !== this.scene || s.tick < this.tick || s.tick > this.tick + 3) this.reset();
    if (s.tick === this.tick) return;
    this.scene = scene;
    this.tick = s.tick;
    const next = new Map<string, Pass>();
    let cue: { key: string; pan: number } | undefined;
    const track = (key: string, ball: { x: number; y: number; vx: number; vy: number }) => {
      const speed = Math.hypot(ball.vx, ball.vy);
      if (!speed) return;
      const dx = ball.x - player.x, dy = ball.y - player.y;
      const along = (dx * ball.vx + dy * ball.vy) / speed;
      const across = (dx * ball.vy - dy * ball.vx) / speed;
      const last = this.previous.get(key);
      let played = last?.played ?? false;
      if (last && !played && last.along < 0 && along >= 0) {
        const gap = Math.abs(last.across + (across - last.across) * -last.along / (along - last.along));
        if (gap > SNOW_BODY_RADIUS + SNOW_SHOT_RADIUS && gap < 19 * FIXED) {
          played = true;
          cue ??= { key, pan: Math.sign(dx || ball.vx) * 70 * FIXED };
        }
      }
      next.set(key, { along, across, played });
    };
    for (const shot of s.snowball?.shots ?? []) {
      if (shot.ownerId === player.id) continue;
      const height = snowballHeightAt(shot.z, shot.expiresTick - shot.spawnTick, s.tick - shot.spawnTick);
      if (snowballProjectileVisible(s, shot.ownerId, shot, height)) track(`${shot.ownerId}:${shot.sequence}`, shot);
    }
    for (const ball of s.dodge?.balls ?? []) {
      const { mode, physical } = ball;
      if (ball.retired || mode.state !== "hostile-flight" || mode.attackingTeam === player.team) continue;
      const flight = teamSnowballFlight(physical, s.tick - mode.releaseTick, physical);
      const height = snowballHeightAt(flight.z, flight.duration, flight.age);
      if (snowballProjectileVisible(s, mode.passerId, physical, height)) track(`${ball.id}:${mode.throwId}`, physical);
    }
    this.previous = next;
    return cue;
  }
}
