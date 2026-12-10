import { describe, expect, it } from "vitest";
import { createCryptballSession, sportPlayerCount, sportTeamSize } from "../sim";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { snowballCanStand } from "../sim/modes/snowball/geometry";

const F = 256;

function fixture() {
  const session = createCryptballSession({ sportId: "snowball-teams", mode: "practice" });
  session.setParticipants(session.observe().players.map(p => ({
    id: p.id, playerId: p.id, team: p.team,
  })));
  return session;
}

describe("4v4 Snowball authority", () => {
  it("starts both sides with four clear spawns and gives solo control of the selected side", () => {
    expect(sportPlayerCount("snowball-teams")).toBe(8);
    expect(sportTeamSize("snowball-teams")).toBe(4);
    const session = createCryptballSession({ sportId: "snowball-teams", snowballTeam: 1 });
    const s = session.observe();
    expect(s.players.map(p => p.team)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(s.players.every(snowballCanStand)).toBe(true);
    expect(s.controlledId).toBe("player-4");
    expect(session.getControllerTransfer("local")?.canSwitch).toBe(false);
    expect(s.dodge?.balls).toHaveLength(2);
    expect(s.snowball).toBeNull();
    session.restore(session.capture());
    expect(session.observe().controlledId).toBe("player-4");
  });

  it("allows a snowball team athlete to cross midfield and pick up either ball", () => {
    const session = fixture();
    const checkpoint = session.capture();
    Object.assign(checkpoint.state.players[0], { x: -23 * F, y: -10 * F });
    session.restore(checkpoint);
    for (let i = 0; i < 49; i++) session.stepParticipants({ "player-0": { moveX: 1 } });
    const s = session.observe();
    expect(s.players[0].x).toBeGreaterThan(55 * F);
    expect(s.dodge!.balls.map(b => b.mode.holderId)).toEqual(["player-0", null]);

    const loose = session.capture();
    Object.assign(loose.state.players[1], { x: 58 * F, y: 0 });
    Object.assign(loose.state.players[0], { x: 38 * F, y: 0 });
    session.restore(loose);
    session.stepParticipants();
    expect(session.observe().dodge!.balls[1].mode.holderId).toBe("player-1");
  });

  it("separates opposing bodies on the same side and confines athletes to the yard", () => {
    const session = fixture();
    const checkpoint = session.capture();
    Object.assign(checkpoint.state.players[0], { x: 205 * F, y: 0 });
    Object.assign(checkpoint.state.players[4], { x: 205 * F, y: 0 });
    session.restore(checkpoint);
    session.stepParticipants();
    const [a, , , , b] = session.observe().players;
    expect(Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(2 * DODGE.bodyRadius);
    for (let i = 0; i < 50; i++) session.stepParticipants({ "player-0": { moveX: 1 } });
    expect(session.observe().players[0].x).toBe(233 * F);
    session.restore(session.capture());
  });

  it.each(["friendly-pass", "hostile-flight", "dead-loose"] as const)(
    "stops %s against the cabin", state => {
      const session = fixture();
      const checkpoint = session.capture();
      Object.assign(checkpoint.state.players[1], { x: -103 * F, y: -43 * F });
      const b = checkpoint.state.dodge!.balls[0];
      Object.assign(b.physical, { x: 43 * F, y: -43 * F, vx: -210 * F, z: state === "dead-loose" ? 0 : 12 * F });
      Object.assign(b.mode, {
        state,
        attackingTeam: state === "hostile-flight" ? 1 : null,
        passTarget: state === "friendly-pass" ? "player-1" : null,
        passerId: state === "friendly-pass" ? "player-0" : null,
      });
      checkpoint.state.ball = { ...b.physical };
      checkpoint.state.dodge!.ball = { ...b.mode };
      session.restore(checkpoint);
      for (let i = 0; i < 6; i++) session.stepParticipants();
      expect(session.observe().dodge!.balls[0].physical.x).toBeGreaterThan(37.5 * F);
      expect(session.drainEvents().filter(e => e.type === "snow-cover-hit" && e.coverId === "yard-cabin")).toHaveLength(1);
      session.restore(session.capture());
    },
  );

  it("awards possession transfers to the other side before normal pickups resume", () => {
    const session = fixture();
    const checkpoint = session.capture();
    const b = checkpoint.state.dodge!.balls[0];
    Object.assign(checkpoint.state.players[0], { x: b.physical.x, y: b.physical.y });
    session.restore(checkpoint);
    session.stepParticipants();
    const held = session.capture();
    held.state.dodge!.balls[0].possessionDeadline = held.state.dodge!.possessionDeadline = held.state.tick + 1;
    Object.assign(held.state.players[2], { x: 116 * F, y: 0 });
    Object.assign(held.state.players[4], { x: 132 * F, y: 0 });
    session.restore(held);
    session.stepParticipants();
    expect(session.observe().dodge!.balls[0].mode.state).toBe("reset");
    for (let i = 0; i < 24; i++) session.stepParticipants();
    expect(session.observe().dodge!.balls[0].mode.holderId).toBe("player-4");
    session.restore(session.capture());
  });

  it("parks the eighth athlete inside the yard and drops the ball at the hit", () => {
    const session = fixture();
    const checkpoint = session.capture();
    const state = checkpoint.state;
    const target = state.players[7];
    state.dodge!.athletes[target.id].lives = 1;
    const ball = state.dodge!.balls[0];
    Object.assign(ball.physical, { x: target.x - 13 * F, y: target.y, vx: DODGE.quickSpeed, z: 12 * F });
    Object.assign(ball.mode, { state: "hostile-flight", attackingTeam: 0, receivingTeam: 1 });
    state.ball = { ...ball.physical };
    state.dodge!.ball = { ...ball.mode };
    session.restore(checkpoint);
    for (let i = 0; i < 3; i++) session.stepParticipants();
    const after = session.observe();
    expect(after.dodge!.athletes[target.id].lives).toBe(0);
    expect(snowballCanStand(after.players[7])).toBe(true);
    expect(after.players[7].x).not.toBe(target.x);
    expect(after.dodge!.balls[0].physical).toMatchObject({ x: target.x, y: target.y });
    session.restore(session.capture());
  });

  it("restarts after a round and ends the match on a second round win", () => {
    const session = createCryptballSession({ sportId: "snowball-teams" });
    const winRound = () => {
      const checkpoint = session.capture();
      checkpoint.state.phase = "play";
      checkpoint.state.dodge!.subphase = "live";
      for (const p of checkpoint.state.players.filter(p => p.team === 0))
        checkpoint.state.dodge!.athletes[p.id].lives = 0;
      session.restore(checkpoint);
      session.step();
    };
    winRound();
    expect(session.observe().score).toEqual([0, 1]);
    expect(session.observe().phase).toBe("goal");
    for (let i = 0; i < DODGE.roundPause; i++) session.step();
    expect(session.observe().dodge!.round).toBe(2);
    expect(Object.values(session.observe().dodge!.athletes).every(a => a.lives === 3)).toBe(true);
    winRound();
    expect(session.observe().score).toEqual([0, 2]);
    expect(session.observe().winner).toBe(1);
    expect(session.observe().phase).toBe("results");
    session.restore(session.capture());
  });

  it("continues identically from a checkpoint through the end of a bot match", () => {
    const first = createCryptballSession({ sportId: "snowball-teams", seed: 123 });
    first.setParticipants([]);
    while (first.getTick() < 720) first.step();
    expect(first.capture().state.teamStats.some(s => s.shots > 0)).toBe(true);
    const second = createCryptballSession({ sportId: "snowball-teams" });
    second.restore(first.capture());
    first.drainEvents();
    while (first.getTick() < 22_000 && first.getPhase() !== "results") {
      first.step();
      second.step();
      if (first.getTick() % 300 === 0) {
        const checkpoint = first.capture();
        expect(second.capture()).toEqual(checkpoint);
        expect(second.drainEvents()).toEqual(first.drainEvents());
        second.restore(checkpoint);
      }
    }
    expect(first.getPhase()).toBe("results");
    expect(Math.max(...first.observe().score)).toBe(2);
    expect(second.capture()).toEqual(first.capture());
    expect(second.drainEvents()).toEqual(first.drainEvents());
    second.restore(second.capture());
  }, 45_000);
});
