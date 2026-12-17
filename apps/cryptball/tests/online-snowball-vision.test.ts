import { appendFileSync } from "node:fs";
import { Packr, pack } from "msgpackr";
import { describe, expect, it } from "vitest";
import { MatchAuthority } from "../../cryptball-server/src/model";
import { decodeSnapshot, encodeSnapshot, type Snapshot } from "../protocol";
import { createCryptballSession, getSnowballMap } from "../sim/session";

const sports = ["snowball", "snowball-teams"] as const;
const lodge = getSnowballMap("lantern-lodge");
const teamsCodec = new Packr({ useRecords: true });
const raw = (snapshot: Snapshot) =>
  snapshot.sportId === "snowball-teams" ? teamsCodec.pack(snapshot) : pack(snapshot);

describe.each(sports)("%s network boundary", sportId => {
  function yard() {
    const authority = new MatchAuthority("room", true, sportId);
    authority.join("p0", "Player");
    return authority.snapshot("p0", [], undefined, 0);
  }

  it("rejects local D on both codec paths and preserves the Yard fallback", () => {
    const baseline = yard();
    const bytes = encodeSnapshot(baseline);
    expect(bytes).toEqual(raw(baseline));
    expect(decodeSnapshot(bytes)).toEqual(baseline);
    const checkpoint = createCryptballSession({ sportId, snowballMap: lodge, snowballConcealment: true }).capture();
    const experimental = { ...baseline, checkpoint };
    expect(() => encodeSnapshot(experimental)).toThrow("Snowball concealment is local only");
    expect(() => decodeSnapshot(raw(experimental))).toThrow("Snowball concealment is local only");
    const stockLodge = structuredClone(experimental);
    delete stockLodge.checkpoint.state.snowballConcealment;
    expect(() => encodeSnapshot(stockLodge)).toThrow("Invalid online Snowball map");
    expect(() => decodeSnapshot(raw(stockLodge))).toThrow("Invalid online Snowball map");
    experimental.checkpoint.state.snowballMap = baseline.checkpoint.state.snowballMap;
    expect(() => decodeSnapshot(raw(experimental))).toThrow("Snowball concealment is local only");
    for (const illicit of [false, null, "off"]) {
      const forged = { ...baseline, checkpoint: { ...baseline.checkpoint, state: {
        ...baseline.checkpoint.state, snowballConcealment: illicit,
      } } } as unknown as Snapshot;
      expect(() => encodeSnapshot(forged)).toThrow("Snowball concealment is local only");
      expect(() => decodeSnapshot(raw(forged))).toThrow("Snowball concealment is local only");
    }
  });

  it("measures hypothetical bytes for empty and dense local memories", () => {
    const room = createCryptballSession({ sportId, snowballMap: lodge, snowballConcealment: true, seed: 7, mode: "practice" });
    room.setParticipants(room.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    for (let i = 0; i < 130; i++) room.stepParticipants();
    const checkpoint = room.capture();
    const envelope = { ...yard(), tick: checkpoint.state.tick, checkpoint };
    const jsonBytes = () => Buffer.byteLength(JSON.stringify(envelope));
    const bytes = () => ({ wire: raw(envelope).byteLength, json: jsonBytes() });
    const empty = bytes();
    delete checkpoint.state.snowballConcealment;
    const stock = bytes();
    const { players, tick } = checkpoint.state;
    const lastSeen = Object.fromEntries(players.map(viewer => [viewer.id, Object.fromEntries(players
      .filter(actor => sportId === "snowball-teams" ? actor.team !== viewer.team : actor !== viewer)
      .map((actor, i) => [actor.id, { x: actor.x, y: actor.y, tick: tick - i }]))]));
    checkpoint.state.snowballConcealment = { lastSeen };
    room.restore(checkpoint);
    const dense = bytes();
    const pairs = Object.values(lastSeen).reduce((total, seen) => total + Object.keys(seen).length, 0);
    expect(pairs).toBe(sportId === "snowball" ? 56 : 32);
    expect(empty.wire).toBeGreaterThan(stock.wire);
    expect(dense.wire).toBeGreaterThan(empty.wire);
    const evidence = process.env.SNOWBALL_VISION_EVIDENCE;
    if (evidence) appendFileSync(evidence, JSON.stringify({
      sportId, tick, pairs, stock, empty, dense, codec: sportId === "snowball" ? "pack" : "Packr records",
    }) + "\n");
  });
});
