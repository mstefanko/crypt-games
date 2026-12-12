import { isSnowballSport } from "../../sim/sports-spec";
import { TEAM_IDS } from "../../sim/team-identities";
import { createCryptballSession, sportTeamSize } from "../../sim/session";
import { pack } from "msgpackr";
import { FIXED } from "../../sim/rules";
import { SNOWBALL_APEX_HEIGHT, SNOWBALL_DUCK_HEIGHT, SNOWBALL_JUMP_HEIGHT, SNOWBALL_STANDING_HEIGHT } from "../../sim/modes/snowball/spec";

const legacySports = ["cryptkick", "rift-volley", "cryptcheck"] as const;
const sports = [...legacySports, "crypt-dodge", "crypt-guardian", "snowball", "snowball-teams"] as const;
const humanSnowTeamRosters = {
  2: ["player-1", "player-3", "player-4", "player-6"],
  3: ["player-0", "player-2", "player-3", "player-5", "player-6", "player-7"],
  4: Array.from({ length: 8 }, (_, i) => `player-${i}`),
};
function hash(value: unknown) {
  const text = JSON.stringify(value);
  let a = 2166136261,
    b = 3335557771;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b ^ text.charCodeAt(i), 2246822519);
  }
  return `${a >>> 0}:${b >>> 0}`;
}
function command(tick: number, offset = 0) {
  const t = tick + offset;
  return {
    moveX: (Math.floor(t / 73) % 3) - 1,
    moveY: (Math.floor(t / 101) % 3) - 1,
    aim: (t * 7) % 256,
    strikePressed: t % 83 === 0,
    strikeHeld: t % 83 < 26,
    strikeReleased: t % 83 === 26,
    pass: t % 137 === 0,
    passHeld: t % 137 < 95,
    slide: t % 151 === 0,
    dash: t % 179 === 0,
    check: t % 193 === 0,
    switch: t % 307 === 0,
    special: t % 181 === 0,
  };
}

/** Approach all four cuts together, throw outward from the bank, then
 * skate along it. Restore every tick, including the clipped held poses. */
export function runSnowballBanks() {
  const roster = ["player-0", "player-1", "player-4", "player-5"];
  const corners = [[-1, -1, 160], [-1, 1, 96], [1, -1, 224], [1, 1, 32]] as const;
  return (["snowball", "snowball-teams"] as const).map(sportId => {
    const session = createCryptballSession({ sportId, mode: "practice", snowballActiveIds: roster });
    session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    const fixture = session.capture();
    fixture.state.players.forEach((p, i) => {
      const [sx, sy] = corners[i];
      p.x = sx * 228 * FIXED;
      p.y = sy * 64 * FIXED;
    });
    session.restore(fixture);
    const hashes = [];
    let splats = 0;
    for (let tick = 0; tick < 48; tick++) {
      session.stepParticipants(Object.fromEntries(roster.map((id, i) => {
        const [moveX, sy, aim] = corners[i];
        return [id, { moveX, moveY: tick < 30 ? sy : 0, aim,
          strikePressed: tick === 20, strikeReleased: tick === 20 }];
      })));
      const events = session.drainEvents();
      splats += events.filter(e => e.type === "snowball-splat" || e.type === "snow-splat").length;
      const checkpoint = session.capture();
      if (tick === 19 && checkpoint.state.players.some(p => Math.abs(p.x) + Math.abs(p.y) !== 78_873))
        throw Error(`${sportId} missed the diagonal body limit`);
      session.restore(checkpoint);
      hashes.push(hash({ checkpoint, events }));
    }
    if (splats !== 4) throw Error(`${sportId} expected four bank contacts, saw ${splats}`);
    return { sportId, hashes };
  });
}

/** The random movement stream rarely reaches the platform on a Dive edge. Cross
 * all three props in both directions and restore on each side of the crest. */
export function runSnowballCrossings() {
  const rows = [];
  for (const sportId of ["snowball", "snowball-teams"] as const) {
    const roster = ["player-0", "player-1", "player-4", "player-5"];
    const session = createCryptballSession({ sportId, mode: "practice", snowballActiveIds: roster });
    session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    const fixture = session.capture();
    const positions = [[-126, 19], [145, -18], [77.5, -14], [205, 0]];
    fixture.state.players.forEach((p, i) => {
      p.x = positions[i][0] * FIXED;
      p.y = positions[i][1] * FIXED;
    });
    session.restore(fixture);
    const hashes = [];
    for (let tick = 0; tick < 110; tick++) {
      const direction = tick === 1 ? 1 : tick === 71 ? -1 : 0;
      session.stepParticipants(Object.fromEntries(roster.map((id, i) => [
        id, direction && i < 3 ? { moveY: i ? -direction : direction, slide: true } : {},
      ])));
      const events = session.drainEvents();
      const checkpoint = session.capture();
      if ([9, 16, 79, 86].includes(tick)) {
        if (!checkpoint.state.players.slice(0, 3).every(p => p.traverse && p.slideTicks))
          throw Error(`${sportId} missed a crossing at tick ${tick}`);
        session.restore(checkpoint);
      }
      hashes.push(hash({ checkpoint, events }));
    }
    rows.push({ sportId, hashes });
  }
  return rows;
}

/** Exercise simultaneous moving throws, including a vertical and a travelling jump.
 * Round-trip the windup, launch and recovery states in each browser engine. */
export function runSnowballCombos() {
  return (["snowball", "snowball-teams"] as const).map(sportId => {
    const roster = ["player-0", "player-1", "player-4", "player-5"];
    const session = createCryptballSession({ sportId, mode: "practice", snowballActiveIds: roster });
    session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    while (session.getPhase() === "ready") session.stepParticipants();
    session.drainEvents();
    const moves = [{ slide: true, moveY: 1 }, { skid: true, moveY: -1 }, { jump: true }, { jump: true, moveY: -1 }];
    const hashes = [];
    const throws = new Set<string>();
    for (let tick = 0; tick < 45; tick++) {
      session.stepParticipants(Object.fromEntries(roster.map((id, i) => [id, {
        ...(tick === 0 ? moves[i] : {}),
        strikePressed: tick === 0, strikeHeld: tick < 5, strikeReleased: tick === 5,
        aim: i < 2 ? 0 : 128,
      }])));
      const events = session.drainEvents();
      for (const e of events) if (e.type === "snowball-throw" || e.type === "dodge-throw") {
        if (!e.playerId || throws.has(e.playerId) || tick !== 11) throw Error("Unexpected combo release");
        throws.add(e.playerId);
      }
      const checkpoint = session.capture();
      if (tick === 1 && !checkpoint.state.players.every(p => p.slideTicks && p.charging))
        throw Error("Missing moving charge");
      session.restore(checkpoint);
      hashes.push(hash({ checkpoint, events }));
    }
    if (throws.size !== roster.length) throw Error("Missing combo release");
    return { sportId, hashes };
  });
}

/** Fire through the same lanes in both modes, restoring while the shot is
 * above a crouched target or a hopping target is above the shot. */
export function runSnowballHeights() {
  const cases = [
    { name: "muzzle overhead", height: SNOWBALL_APEX_HEIGHT, x: -219, rear: -160, duck: "held",
      expected: "player-5", hitAge: 12, teamHitAge: 13 },
    { name: "one-tick duck", height: SNOWBALL_JUMP_HEIGHT, x: -185, duck: "tap",
      expected: "player-4", hitAge: 7 },
    { name: "descending into overlap", height: SNOWBALL_JUMP_HEIGHT, x: -106, duck: "held",
      expected: "player-4", hitAge: 32 },
    { name: "standing beats duck", height: SNOWBALL_STANDING_HEIGHT, x: -70, duck: "held",
      expected: "player-4", hitAge: 39 },
    { name: "hop clears low", height: SNOWBALL_DUCK_HEIGHT, x: -150, rear: -110, hop: true,
      expected: "player-5", hitAge: 27 },
    { name: "airborne hit", height: SNOWBALL_JUMP_HEIGHT, x: -150, hop: true,
      expected: "player-4", hitAge: 16 },
  ];
  const roster = ["player-0", "player-1", "player-4", "player-5"];
  return (["snowball", "snowball-teams"] as const).flatMap(sportId => cases.map(scenario => {
    const session = createCryptballSession({ sportId, mode: "practice", snowballActiveIds: roster });
    session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    while (session.getPhase() === "ready") session.stepParticipants();
    const fixture = session.capture();
    const positions = [[-225, 69], [218, 56], [scenario.x, 69], [scenario.rear ?? 225, 69]];
    fixture.state.players.forEach((p, i) => {
      p.x = positions[i][0] * FIXED;
      p.y = positions[i][1] * FIXED;
    });
    session.restore(fixture);
    session.drainEvents();
    const apex = scenario.height === SNOWBALL_APEX_HEIGHT;
    const high = apex || scenario.height === SNOWBALL_JUMP_HEIGHT;
    const launch = apex ? 11 : 7;
    const hashes = [];
    const hits = [];
    for (let tick = 1; tick <= launch + 45; tick++) {
      const age = tick - launch;
      session.stepParticipants({
        "player-0": {
          aim: 0, jump: high && tick === 1, strikePressed: tick === 1,
          strikeHeld: apex && tick < 5, strikeReleased: tick === (apex ? 5 : 1),
          duckHeld: scenario.height === SNOWBALL_DUCK_HEIGHT && tick === 1,
        },
        "player-4": {
          duckHeld: scenario.duck === "held" || (scenario.duck === "tap" && age === 6),
          jump: scenario.hop && age === 5,
        },
      });
      const events = session.drainEvents();
      const checkpoint = session.capture();
      if (age === 0) {
        const z = checkpoint.state.snowball?.shots[0]?.z ??
          checkpoint.state.dodge?.balls.find(b => b.mode.state === "hostile-flight")?.physical.z;
        if (z !== scenario.height) throw Error(`${sportId} ${scenario.name}: expected launch at height ${scenario.height}, saw ${z}`);
      }
      for (const event of events) if (event.type === "snowball-hit" || event.type === "dodge-ding")
        hits.push({ id: event.playerId, age });
      if ([0, 6, 13, 30, 32].includes(age)) session.restore(checkpoint);
      hashes.push(hash({ checkpoint, events }));
    }
    const hitAge = (sportId === "snowball-teams" && scenario.teamHitAge) || scenario.hitAge;
    if (hits.length !== 1 || hits[0].id !== scenario.expected || hits[0].age !== hitAge)
      throw Error(`${sportId} ${scenario.name}: unexpected hits ${JSON.stringify(hits)}`);
    return { sportId, name: scenario.name, hashes };
  }));
}

/** Exercise complete bot matches and mixed input/ownership transitions in every runtime. */
export function runSportsDeterminism() {
  const scenarios = [];
  for (const sportId of sports) {
    const matchups = sportId === "snowball-teams" ? [false, true, 2, 3, 4] as const : [false, true] as const;
    for (const matchup of matchups) {
      const humans = matchup !== false;
      const snowTeamSize = typeof matchup === "number" ? matchup : undefined;
      const roster = snowTeamSize && humanSnowTeamRosters[snowTeamSize];
      const session = createCryptballSession({ sportId, seed: 71337, snowballActiveIds: roster });
      const participants = roster ? session.observe().players.map(p => ({ id: p.id, team: p.team, playerId: p.id })) : humans
          ? [
              { id: "a", team: 0 as const, playerId: "player-0" },
              { id: "b", team: sportId === "crypt-guardian" || sportId === "snowball" ? 0 as const : 1 as const, playerId: sportId === "snowball" ? "player-7" : sportId === "crypt-guardian" ? "player-1" : `player-${sportTeamSize(sportId)}` },
            ]
          : [];
      session.setParticipants(participants);
      const hashes: string[] = [];
      const eventCounts: Record<string, number> = {};
      let maximumHeight = 0;
      const duration = snowTeamSize ? 1500 : humans ? 2400 : 30000;
      for (let tick = 0; tick < duration; tick++) {
        if (humans && tick === 700) session.setParticipantActive(participants[0].id, false);
        if (humans && tick === 850) session.setParticipantActive(participants[0].id, true);
        // First standing charge, then restore inside its fake recovery.
        const fake = isSnowballSport(sportId) && tick === 95;
        session.stepParticipants(
          roster ? Object.fromEntries(participants.map(({ id, team }, i) => {
            if (fake && i === 0) return [id, { fake: true }];
            const t = tick + i * 11;
            const c = command(t);
            return [id, {
              moveX: c.moveX, moveY: c.moveY, aim: (team * 128 + (i % 3 - 1) * 8 + 256) % 256,
              strikePressed: c.strikePressed, strikeHeld: c.strikeHeld,
              strikeReleased: c.strikeReleased, slide: c.slide, duckHeld: t % 71 < 10,
            }];
          })) : humans ? {
            a: fake ? { fake: true } : { ...command(tick), ...(isSnowballSport(sportId) ? { duckHeld: tick % 71 < 18 } : {}) },
            b: command(tick, 41),
          } : {},
        );
        const events = session.drainEvents();
        for (const event of events) {
          const key =
            event.type +
            (typeof event.kind === "string" ? `:${event.kind}` : "");
          eventCounts[key] = (eventCounts[key] ?? 0) + 1;
        }
        const checkpoint = session.capture();
        maximumHeight = Math.max(maximumHeight, checkpoint.state.ball.z, ...(checkpoint.state.snowball?.shots.map((shot) => shot.z) ?? []));
        // Restore real mid-rally/mid-possession states, not just initial fixtures.
        if ((humans && fake) || tick === 333 || tick === 1100 || (roster && tick === 775)) session.restore(checkpoint);
        hashes.push(hash({ checkpoint, events }));
        if (checkpoint.state.phase === "results") break;
      }
      const final = session.observe();
      scenarios.push({
        sportId,
        humans,
        snowTeamSize,
        hashes,
        eventCounts,
        maximumHeight,
        phase: final.phase,
        score: final.score,
        winnerId: final.snowball?.winnerId ?? null,
      });
    }
  }
  // Each identity is exercised in each sport, including a restore during the effect.
  for (const sportId of ["cryptball", ...legacySports] as const)
    for (const team of TEAM_IDS) {
      const session = createCryptballSession({
        sportId,
        mode: "practice",
        teamIds: [team, team === "rams" ? "foxes" : "rams"],
        seed: 71337,
      });
      session.setParticipants([
        { id: "a", team: 0, playerId: "player-0" },
        { id: "b", team: 1, playerId: "player-2" },
      ]);
      const fixture = session.capture();
      fixture.state.specials[0].cooldownTicks = 0;
      if (fixture.state.volley) {
        fixture.state.volley.serving = false;
        fixture.state.ball.z = 80 * 256;
      }
      session.restore(fixture);
      const hashes: string[] = [],
        eventCounts: Record<string, number> = {};
      let maximumHeight = 0;
      for (let tick = 0; tick < 240; tick++) {
        session.stepParticipants({
          a: {
            special: tick === 0 || tick === 18,
            moveY: tick < 18 ? 1 : -1,
            strikePressed: tick === 20,
            strikeHeld: tick >= 20 && tick < 50,
            strikeReleased: tick === 50,
          },
        });
        const events = session.drainEvents();
        for (const event of events) {
          const key =
            event.type +
            (typeof event.kind === "string" ? `:${event.kind}` : "");
          eventCounts[key] = (eventCounts[key] ?? 0) + 1;
        }
        const checkpoint = session.capture();
        maximumHeight = Math.max(maximumHeight, checkpoint.state.ball.z, ...(checkpoint.state.snowball?.shots.map((shot) => shot.z) ?? []));
        if (tick === 8 || tick === 25 || tick === 90)
          session.restore(checkpoint);
        hashes.push(hash({ checkpoint, events }));
      }
      const final = session.observe();
      scenarios.push({
        sportId,
        humans: true,
        hashes,
        eventCounts,
        maximumHeight,
        phase: final.phase,
        score: final.score,
        winnerId: final.snowball?.winnerId ?? null,
      });
    }
  return scenarios;
}

export function runSportsReplayProfile() {
  return sports.map((sportId) => {
    const session = createCryptballSession({ sportId, seed: 71337 });
    session.setParticipants([]);
    let populated: ReturnType<typeof session.capture> | undefined;
    let maxFlights = 0;
    for (let tick = 0; tick < 1800; tick++) {
      session.stepParticipants({});
      session.drainEvents();
      const s = session.observe();
      if (sportId === "snowball-teams") {
        const flights = s.dodge!.balls.filter(b => b.mode.state === "hostile-flight").length;
        if (s.phase === "play" && flights > maxFlights) {
          maxFlights = flights;
          populated = session.capture();
        }
        continue;
      }
      if (
        tick > 300 &&
        s.phase === "play" &&
        (s.snowball ? s.snowball.shots.length : s.ball.vx || s.ball.vy) &&
        (sportId !== "rift-volley" || s.ball.z > 0)
      )
        break;
    }
    const checkpoint = populated ?? session.capture();
    if (
      checkpoint.state.phase !== "play" ||
      (sportId === "snowball-teams" ? maxFlights < 2 :
        checkpoint.state.snowball ? !checkpoint.state.snowball.shots.length : !checkpoint.state.ball.vx && !checkpoint.state.ball.vy)
    )
      throw Error(`No active moving-ball replay fixture for ${sportId}`);
    const elapsed: number[] = [];
    for (let trial = 0; trial < 60; trial++) {
      const start = performance.now();
      session.restore(checkpoint);
      for (let tick = 0; tick < 12; tick++) session.stepParticipants({});
      const ms = performance.now() - start;
      if (trial >= 20) elapsed.push(ms);
    }
    elapsed.sort((a, b) => a - b);
    return {
      sportId,
      fixtureTick: checkpoint.state.tick,
      fixtureHash: hash(checkpoint),
      checkpointBytes: pack(checkpoint).byteLength,
      activeFlights: sportId === "snowball-teams" ? maxFlights : undefined,
      medianMs: elapsed[Math.floor(elapsed.length * 0.5)],
      p95Ms: elapsed[Math.floor(elapsed.length * 0.95)],
    };
  });
}
