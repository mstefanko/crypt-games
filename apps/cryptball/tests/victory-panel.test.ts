import { describe, expect, it } from "vitest";
import { SNOWBALL_SKINS, type Lobby } from "../protocol";
import { createCryptballSession } from "../src/session";
import { victoryContent } from "../src/victory-panel";

describe("online victory presentation", () => {
  it.each(SNOWBALL_SKINS)("shows the departed Snowball winner's %s avatar to a spectator", skin => {
    const snapshot = createCryptballSession({ mode: "match", sportId: "snowball" }).observe();
    Object.assign(snapshot.snowball!, {
      winnerId: "player-0",
      finishReason: "timeout",
      tiebreakReason: "hits",
      placements: [
        { playerId: "player-0", place: 1, health: 2, hits: 4 },
        { playerId: "player-1", place: 2, health: 2, hits: 3 },
      ],
    });
    const lobby: Lobby = {
      ...snapshot,
      protocol: 1, build: "test", roomId: "room", private: true, capacity: 8,
      phase: "results", epoch: 1, countdown: 0, seats: [],
      resultsTicksRemaining: 1121, returning: [],
      result: {
        epoch: 1, sportId: snapshot.sportId, teamIds: snapshot.teamIds,
        roster: [
          { playerId: "player-0", team: 0, kind: "human", participantId: "gone",
            name: 'Ivy <img src="x">', skin, avatarColor: "hornets" },
          { playerId: "player-1", team: 0, kind: "bot" },
        ],
      },
      spectators: [{ id: "viewer", name: "Sam", connected: true, generation: 1, queued: true }],
      queue: ["viewer"],
    };
    const { markup, labels, finale } = victoryContent({ lobby, snapshot, participantId: "viewer", locked: false, reconnecting: false });

    expect(finale).toEqual({ champion: { name: 'Ivy <img src="x">', skin, color: "hornets" }, runnerUp: undefined });
    expect(labels).toContain('Ivy <img src="x">');
    expect(markup).not.toContain('<img src="x">');
    expect(markup).toContain("Left court");
    expect(labels).toContain("Bot 2");
    expect(markup).not.toContain("(Bot)");
    expect(markup).toContain("Time expired · Hits tiebreak");
    expect(markup).toContain("Queued #1");
    expect(markup).toContain("19s to opt in");
    expect(markup).toContain('aria-disabled="true">Queued');
    expect(markup).not.toContain("Final score");
  });

  it("shows the Snowball friends queue in server order and keeps opt-out available during countdown", () => {
    const snapshot = createCryptballSession({ mode: "match", sportId: "snowball-teams" }).observe();
    const lobby: Lobby = {
      ...snapshot,
      protocol: 1, build: "test", roomId: "room", private: true, friends: true, capacity: 8,
      phase: "countdown", epoch: 2, countdown: 180, seats: [],
      spectators: [
        { id: "only", name: "Watch only", connected: true, generation: 1, queued: false },
        { id: "local", name: "Local", connected: true, generation: 1, queued: true },
        { id: "away", name: "Away", connected: false, generation: 1, queued: true },
      ],
      queue: ["away", "local"],
    };
    const options = { lobby, snapshot, participantId: "local", locked: false, reconnecting: false };
    const { markup, labels } = victoryContent(options);
    expect(labels.slice(-3)).toEqual(["Away", "Local", "Watch only"]);
    expect(markup).toContain("3 watching");
    expect(markup).toContain("Queued #1 · Reconnecting");
    expect(markup).toContain("You’re #2 in line.");
    expect(markup).toContain('aria-disabled="false">Leave queue');
    expect(victoryContent({ ...options, sittingOut: true }).markup).toContain("You’re sitting out this match. You’re #2 in line.");
    expect(victoryContent({ ...options, locked: true }).markup).toContain('aria-disabled="true">Leave queue');
    expect(victoryContent({ ...options, reconnecting: true }).markup).toContain('aria-disabled="true">Leave queue');
  });

  it.each(["crypt-dodge", "snowball-teams"] as const)("%s renders the winner and only applicable player stats", sportId => {
    const snapshot = createCryptballSession({ mode: "match", sportId }).observe();
    snapshot.winner = 1;
    snapshot.score = [1, 2];
    const lobby: Lobby = {
      ...snapshot,
      protocol: 1, build: "test", roomId: "room", private: true, capacity: 4,
      phase: "countdown", epoch: 2, countdown: 180,
      seats: [{ id: "player", playerId: "player-0", name: "Sal", team: 0, role: "field",
        connected: true, active: true, ready: true, generation: 1 }],
      result: {
        epoch: 1, sportId: snapshot.sportId, teamIds: snapshot.teamIds,
        roster: [
          { playerId: "player-0", team: 1, kind: "human", participantId: "player",
            name: "Sal", stats: { shots: 1, goals: 2, passes: 0 } },
          { playerId: "player-1", team: 0, kind: "bot" },
        ],
      },
    };
    const { markup, labels } = victoryContent({ lobby, snapshot, participantId: "player", locked: false, reconnecting: false });

    expect(labels).toContain("Foxes win");
    expect(markup).toContain("teams/foxes.svg");
    if (sportId === "snowball-teams") {
      expect(labels).toContain("1 throw");
      expect(labels.join(" ")).not.toContain("passes");
    } else expect(labels).toContain("1 throw · 0 passes");
    expect(labels.join(" ")).not.toContain("2 goals");
    expect(markup).toContain("The next match is starting.");
    expect(markup).toContain('aria-disabled="true">You’re in ✓');
  });
  it("counts friends who have opted into the next match", () => {
    const snapshot = createCryptballSession({ sportId: "snowball" }).observe();
    const seat = (id: string, playerId: string) => ({ id, playerId, name: id, team: 0 as const, role: "field" as const,
      connected: true, active: true, ready: false, generation: 1 });
    const lobby: Lobby = {
      teamIds: snapshot.teamIds, sportId: "snowball", protocol: 1, build: "test", roomId: "room", private: false,
      capacity: 8, phase: "results", epoch: 1, countdown: 0, friends: true, resultsTicksRemaining: 600,
      seats: [seat("mike", "player-0"), seat("ted", "player-1")], returning: ["mike"],
      result: { epoch: 1, sportId: "snowball", teamIds: snapshot.teamIds, roster: [] },
    };
    const mine = victoryContent({ lobby, snapshot, participantId: "mike", locked: false, reconnecting: false }).markup;
    expect(mine).toContain('aria-disabled="true">You’re in ✓');
    expect(mine).toContain("You’re in · 1 of 2 players in.");
    expect(mine).toContain(">Deciding<");
    const theirs = victoryContent({ lobby, snapshot, participantId: "ted", locked: false, reconnecting: false }).markup;
    expect(theirs).toContain('aria-disabled="false">Play again');
    expect(theirs).toContain("Opt in to play again · 1 of 2 players in.");
    const alone = victoryContent({ lobby: { ...lobby, seats: [lobby.seats[0]!] }, snapshot, participantId: "mike",
      locked: false, reconnecting: false }).markup;
    expect(alone).toContain("You’re in · 1 of 1 players in. Waiting for more players");
  });
});
