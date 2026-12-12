import { expect, it } from "vitest";
import { createCryptballSession } from "../sim/session";
import { FIXED } from "../sim/rules";
import { SnowballClosePass } from "../src/snowball-close-pass";

for (const sportId of ["snowball", "snowball-teams"] as const) {
  it(`${sportId} only swishes for a surviving hostile flight that passes the local diver`, () => {
    const scene = createCryptballSession({ sportId }).observe();
    scene.phase = "play";
    const player = scene.players.find(p => p.id === scene.controlledId)!;
    player.slideTicks = 10;
    const samples = new SnowballClosePass();
    const sample = (x: number, gap = 13, generation = 1, friendly = false) => {
      scene.tick += 3;
      const pose = { x: player.x + x * FIXED, y: player.y + gap * FIXED, vx: 4 * FIXED, vy: 0, z: 4608 };
      if (scene.snowball) scene.snowball.shots = [{
        ...pose, ownerId: friendly ? player.id : "other", sequence: 1, spawnTick: 0, expiresTick: 80,
      }];
      else {
        const ball = scene.dodge!.balls[0];
        ball.retired = false;
        Object.assign(ball.physical, pose);
        Object.assign(ball.mode, { state: "hostile-flight", attackingTeam: friendly ? player.team : 1 - player.team });
      }
      return samples.sample(scene, generation);
    };
    expect(sample(-5)).toBeUndefined();
    expect(sample(7)).toBeDefined();
    sample(-5);
    expect(sample(7)).toBeUndefined();
    samples.reset();
    sample(-5, 9);
    expect(sample(7, 9)).toBeUndefined();
    sample(-5);
    expect(sample(7, 13, 2)).toBeUndefined();
    sample(-5, 13, 2, true);
    expect(sample(7, 13, 2, true)).toBeUndefined();
    sample(-5);
    player.immunityTicks = 120;
    expect(sample(7)).toBeUndefined();
    player.immunityTicks = 0;
    player.traverse = { id: "yard-shed", startY: player.y };
    expect(sample(-5)).toBeUndefined();
    expect(sample(7)).toBeUndefined();
  });
}
