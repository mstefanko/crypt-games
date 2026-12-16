import { SNOWBALL_SKINS } from "../protocol";
import { snowballLaunch } from "../sim/modes/snowball/flight";
import { SNOWBALL_CHARGE_TICKS, SNOWBALL_MAX_SHOTS, SNOWBALL_STANDING_HEIGHT } from "../sim/modes/snowball/spec";
import { createCryptballSession } from "../sim/session";
import { createCourt } from "../src/diorama/court";
import type { CourtActor, CourtBall } from "../src/diorama/types";
import { snowballPoseId } from "../src/online/poses";
import { projectCourt } from "../src/projection";

export async function run(canvas: HTMLCanvasElement) {
  const state = createCryptballSession({ sportId: "snowball" }).observe();
  state.phase = "play";
  state.tick = 110;
  const actors = state.players.map((player, i): CourtActor => {
    player.charging = true;
    player.chargeTicks = SNOWBALL_CHARGE_TICKS;
    player.vx = 45 * 256;
    return {
      ...projectCourt(i * 46 - 145, -67, "snowball"), id: player.id, lift: 0,
      heading: i * 32, clip: ["throw-coil", "jump-coil", "slide", "carry-run"][i % 4],
      phase: i / 8, color: 0x46babc, alpha: i % 2 ? .6 : 1, flash: i % 2 === 1, groundRing: "immune",
    };
  });
  const balls: CourtBall[] = actors.map(a => ({
    id: "held:" + a.id, x: a.x, y: a.y, lift: 18, radius: 4, alpha: 1, holderId: a.id,
  }));
  const opening = actors.map((actor, i): CourtActor => ({
    ...actor, skin: SNOWBALL_SKINS[i], clip: "carry", phase: 0, alpha: 1, flash: false, groundRing: "normal",
  }));
  const held = balls.slice();
  const { velocity } = snowballLaunch(0, SNOWBALL_CHARGE_TICKS, 60);
  for (let i = 0; i < SNOWBALL_MAX_SHOTS; i++) {
    const x = i * 12 - 148, y = -68 + i % 3;
    const shot = {
      ownerId: actors[i % actors.length].id, sequence: i, spawnTick: 100, expiresTick: 184,
      x: x * 256, y: y * 256, z: SNOWBALL_STANDING_HEIGHT, vx: velocity.x, vy: velocity.y,
    };
    state.snowball!.shots.push(shot);
    balls.push({ ...projectCourt(x, y, "snowball"), id: snowballPoseId(shot), lift: 24, radius: 4, alpha: 1, holderId: null });
  }
  const court = await createCourt(canvas, "snowball");
  const results = [];
  const openingState = createCryptballSession({ sportId: "snowball" }).observe();
  const view = { x: 0, y: 0, width: 640, height: 400 };
  const frameTime = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
  try {
    for (const scale of [1, 2]) for (const skin of ["opening", ...SNOWBALL_SKINS, "mixed"] as const) {
      const ready = skin === "opening";
      if (!ready) actors.forEach((actor, i) => { actor.skin = skin === "mixed" ? SNOWBALL_SKINS[i] : skin; });
      const frame = {
        state: ready ? openingState : state, tick: state.tick, actors: ready ? opening : actors,
        balls: ready ? held : balls, reduced: false, events: [], weatherSeconds: 1.2,
      };
      const draw = () => court.draw(frame, view, 640 * scale, 400 * scale);
      draw();
      // Record cadence on the two mixed lineups. It depends on the display
      // and GPU, so report it separately from the hard geometry budgets.
      const intervals: number[] = [];
      if (ready || skin === "mixed") {
        let last = await frameTime();
        for (let i = 0; i < 32; i++) {
          frame.tick++;
          draw();
          const now = await frameTime();
          if (i >= 2) intervals.push(now - last);
          last = now;
        }
        intervals.sort((a, b) => a - b);
      }
      const { calls, triangles, dropped } = canvas.dataset;
      results.push({ skin, scale, calls: Number(calls), triangles: Number(triangles), dropped: Number(dropped),
        medianMs: intervals[15], p95Ms: intervals[28] });
    }
    return results;
  } finally {
    court.dispose();
  }
}
