import { describe, it, expect } from "vitest";
import { athleteAnimation, athleteHeading, SNOWBALL_RUN_CYCLE_DISTANCE, spriteHeading } from "../src/animation";
import { createCryptballSession } from "../sim/session";
import { snowballLaunch } from "../sim/modes/snowball/flight";
import { SNOWBALL_DIVE_REUSE_TICKS, SNOWBALL_DUCK_HEIGHT, SNOWBALL_JUMP_HEIGHT, SNOWBALL_RECOVERY_TICKS, SNOWBALL_STANDING_HEIGHT } from "../sim/modes/snowball/spec";
import { snowballMoveDuration, snowballMoveRecovery } from "../sim/modes/snowball/movement";
import { RULES } from "../sim/rules";
describe("athlete presentation clips", () => {
  it("selects dedicated pass, power and slide poses without changing authority", () => {
    const observation = createCryptballSession().observe();
    const player = observation.players[0];
    player.slideTicks = 8;
    expect(athleteAnimation(player, observation).clip).toBe("slide");
    player.slideTicks = 0;
    player.charging = true;
    player.chargeTicks = 24;
    expect(athleteAnimation(player, observation).clip).toBe("power");
    player.charging = false;
    player.action = {
      kind: "pass",
      id: 1,
      elapsed: 1,
      charge: 0,
      timing: { tell: 3, active: 2, recover: 5 },
    } as typeof player.action;
    expect(athleteAnimation(player, observation).clip).toBe("pass");
    expect(player.action?.elapsed).toBe(1);
  });
  it("separates launch, recovery and keeper dive", () => {
    const state = createCryptballSession().observe();
    const player = state.players[0];
    player.slideTicks = 18;
    expect(athleteAnimation(player, state).clip).toBe("slide-launch");
    player.slideTicks = 0;
    player.slideRecovery = 10;
    expect(athleteAnimation(player, state).clip).toBe("slide-recover");
    player.slideRecovery = 0;
    player.role = "keeper";
    player.slideTicks = 14;
    expect(athleteAnimation(player, state).clip).toBe("keeper-dive");
  });
  it("selects the nearest of eight screen facings after projecting all world headings", () => {
    const clockwise = ["E", "SE", "S", "SW", "W", "NW", "N", "NE"];
    for (let heading = 0; heading < 256; heading++) {
      const a = heading * Math.PI / 128;
      const u = Math.cos(a), v = Math.sin(a);
      const t = (v + 96) / 192;
      const left = 122 - 77 * t;
      const right = 518 + 78 * t;
      const x = left + ((u + 166) / 332) * (right - left) - 320.25;
      const y = 132 + t * 173 - 218.5;
      const index = (Math.round(Math.atan2(y, x) / (Math.PI / 4)) + 8) % 8;
      expect(spriteHeading(heading), `world heading ${heading}`).toBe(clockwise[index]);
    }
    expect(
      new Set(
        Array.from({ length: 256 }, (_, heading) => spriteHeading(heading)),
      ).size,
    ).toBe(8);
  });
});

describe.each(["snowball", "snowball-teams"] as const)("%s animation", sportId => {
  function fixture() {
    const s = createCryptballSession({ sportId, mode: "practice" }).observe();
    s.tick = 100;
    const p = s.players.find(player => player.id === s.controlledId)!;
    const ffa = s.snowball?.athletes[p.id];
    const teams = s.dodge?.athletes[p.id];
    const balls = s.dodge?.balls ?? [];
    const setHeld = (held: boolean) => {
      if (ffa) ffa.phase = held ? "ready" : "empty";
      for (const ball of balls) if (ball.mode.holderId === p.id) ball.mode.holderId = null;
      if (held && balls[0]) balls[0].mode.holderId = p.id;
    };
    return { s, p, ffa, teams, setHeld };
  }

  it("keeps the six run phases synchronized when switching possession", () => {
    const { s, p, setHeld } = fixture();
    p.vx = 1024;
    for (let step = 0; step < 6; step++) {
      p.distance = SNOWBALL_RUN_CYCLE_DISTANCE * (1 + step / 6);
      setHeld(false);
      const run = athleteAnimation(p, s);
      expect(run.clip).toBe("run");
      expect(run.phase).toBeCloseTo(step / 6);
      setHeld(true);
      expect(athleteAnimation(p, s)).toMatchObject({ clip: "carry-run", phase: run.phase });
    }
    p.vx = 0;
    expect(athleteAnimation(p, s).clip).toBe("carry");
  });

  it.each([
    { kind: undefined, windup: "dive-extend", release: "dive-release", height: SNOWBALL_DUCK_HEIGHT },
    { kind: "slide", windup: "slide-glide", release: "slide-release", height: SNOWBALL_DUCK_HEIGHT },
    { kind: "jump", windup: "jump-coil", release: "jump-release", height: SNOWBALL_JUMP_HEIGHT },
    { kind: "hop", windup: "jump-coil", release: "jump-release", height: SNOWBALL_JUMP_HEIGHT },
  ] as const)("stays in the $kind pose through tell, aimed release and recovery", ({ kind, windup, release, height }) => {
    const { s, p, ffa, teams, setHeld } = fixture();
    p.snowMove = kind;
    const duration = snowballMoveDuration(p);
    p.slideReady = s.tick + SNOWBALL_DIVE_REUSE_TICKS;
    p.slideHeading = 0;
    p.heading = 128;
    setHeld(true);
    const launch = s.tick + duration - 1;
    s.tick = launch - 6;
    p.slideTicks = 6;
    if (ffa) Object.assign(ffa, { phase: "throw", actionEnd: launch, heading: 128, releaseHeight: height });
    if (teams) teams.pendingThrow = { releaseTick: launch, heading: 128, charge: 14, height };
    expect(athleteAnimation(p, s).clip).toBe(windup);
    expect(athleteHeading(p, s)).toBe(128);
    expect(p.slideHeading).toBe(0);
    if (height === SNOWBALL_JUMP_HEIGHT) {
      const normal = athleteAnimation(p, s).lift!;
      const reduced = athleteAnimation(p, s, undefined, true).lift!;
      // Sole clearance is part of collision detection, including with reduced motion.
      const t = (duration - p.slideTicks) / duration;
      expect(normal).toBeCloseTo(16 * 4 * t * (1 - t));
      expect(reduced).toBe(normal);
    }

    const receipt = { type: ffa ? "snowball-throw" : "dodge-throw", tick: launch, heading: 128, z: height };
    s.tick = launch;
    p.slideTicks = 0;
    p.slideRecovery = snowballMoveRecovery(p);
    if (teams) teams.pendingThrow = null;
    setHeld(false);
    expect(athleteAnimation(p, s, receipt).clip).toBe(release);
    expect(athleteHeading(p, s, receipt)).toBe(128);
    s.tick += 3;
    p.slideRecovery -= 3;
    expect(athleteAnimation(p, s, receipt).clip).not.toBe(release);
    expect(athleteHeading(p, s, receipt)).toBe(0);
    p.staggerTicks = 1;
    expect(athleteAnimation(p, s, receipt).clip).toBe("hit-recoil");

    s.tick += p.slideRecovery;
    p.slideRecovery = p.staggerTicks = 0;
    delete p.snowMove;
    expect(athleteAnimation(p, s, { ...receipt, presentationTick: s.tick }).clip).toBe("idle");
  });

  it("holds a coil or duck until release and starts the receipt at its presentation tick", () => {
    const { s, p, ffa, teams, setHeld } = fixture();
    const tick = 95;
    const type = ffa ? "snowball-throw" : "dodge-throw";
    const receipt = { type, tick, playerId: p.id, presentationTick: s.tick };
    const { x: vx, y: vy } = snowballLaunch(73, 30, RULES.hz).velocity;
    const charged = { ...receipt, ...(ffa ? { vx, vy } : { charge: 30 }) };
    const low = { ...charged, ...(ffa ? { z: SNOWBALL_DUCK_HEIGHT } : { low: true }) };
    setHeld(true);
    if (ffa) {
      Object.assign(ffa, { phase: "throw", actionStart: tick - 6, actionEnd: tick, charge: 30,
        releaseHeight: SNOWBALL_STANDING_HEIGHT });
    } else if (teams) {
      teams.pendingThrow = { releaseTick: tick, heading: 73, charge: 30, height: SNOWBALL_STANDING_HEIGHT };
    }
    expect(athleteAnimation(p, s).clip).toBe("throw-coil");
    expect(athleteAnimation(p, s, { ...charged, playerId: "another-athlete" }).clip).toBe("throw-coil");
    expect(athleteAnimation(p, s, charged).clip).toBe("charged-release");
    if (ffa) ffa.releaseHeight = SNOWBALL_DUCK_HEIGHT;
    if (teams?.pendingThrow) teams.pendingThrow.height = SNOWBALL_DUCK_HEIGHT;
    expect(athleteAnimation(p, s).clip).toBe("duck");
    expect(athleteAnimation(p, s, low).clip).toBe("low-release");
    if (ffa) ffa.actionEnd += 10;
    if (teams?.pendingThrow) teams.pendingThrow.releaseTick += 10;
    expect(athleteAnimation(p, s, low).clip).toBe("duck");

    setHeld(false);
    if (teams) teams.pendingThrow = null;
    expect(athleteAnimation(p, s, receipt).clip).toBe("throw-release");
    s.tick += 3;
    expect(athleteAnimation(p, s, receipt).clip).toBe("throw-follow");
    expect(athleteAnimation(p, s, charged).clip).toBe("charged-release");
    expect(athleteAnimation(p, s, low).clip).toBe("low-follow");
    s.tick += 4;
    expect(athleteAnimation(p, s, receipt).clip).toBe("idle");
    expect(athleteAnimation(p, s, charged).clip).toBe("charged-follow");
    expect(athleteAnimation(p, s, low).clip).toBe("idle");
  });

  it("samples gather progress, hit recovery and the knockout fall", () => {
    const { s, p, ffa, teams, setHeld } = fixture();
    setHeld(false);
    if (ffa) Object.assign(ffa, { phase: "gather", actionStart: 85, actionEnd: 115 });
    if (teams) teams.packUntil = 115;
    expect(athleteAnimation(p, s)).toMatchObject({ clip: "gather", phase: .5 });
    p.staggerTicks = SNOWBALL_RECOVERY_TICKS;
    expect(athleteAnimation(p, s)).toMatchObject({ clip: "hit-recoil", phase: 0 });
    if (ffa) ffa.eliminatedTick = s.tick;
    if (teams) teams.lives = 0;
    expect(athleteAnimation(p, s)).toMatchObject({ clip: "knockdown-fall", phase: 0 });
    s.tick += 6;
    p.staggerTicks -= 6;
    expect(athleteAnimation(p, s).clip).toBe("knockdown");
  });
});
