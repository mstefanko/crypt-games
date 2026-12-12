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
  try {
    for (const scale of [1, 2]) for (const skin of SNOWBALL_SKINS) {
      for (const actor of actors) actor.skin = skin;
      court.draw({ state, tick: state.tick, actors, balls, reduced: false, events: [], weatherSeconds: 1.2 },
        { x: 0, y: 0, width: 640, height: 400 }, 640 * scale, 400 * scale);
      const { calls, triangles, dropped } = canvas.dataset;
      results.push({ skin, scale, calls: Number(calls), triangles: Number(triangles), dropped: Number(dropped) });
    }
    return results;
  } finally {
    court.dispose();
  }
}
