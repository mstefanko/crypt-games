import { createHash } from "node:crypto";
import { pack } from "msgpackr";
import { MatchAuthority } from "../../cryptball-server/src/model";
import { decodeSnapshot, encodeSnapshot, PROTOCOL } from "../protocol";

import { describe, expect, it } from "vitest";
import { createCryptballSession, createInitialState } from "../sim/session";
import { FIXED as F } from "../sim/rules";
import { resetSport } from "../sim/sports";
import { CHECKPOINT_VERSION } from "../sim/contract";
import { compileSnowballMap, getSnowballMap, resolveSnowballMap, YARD_MAP } from "../sim/modes/snowball/maps";
import { C_LITE_DOCUMENT } from "../sim/modes/snowball/maps/documents";
import { snowballBoundaryTime } from "../sim/modes/snowball/boundary";
import { snowballThreat } from "../sim/modes/snowball/flight";
import { coverContact, snowballCanStandInMap } from "../sim/modes/snowball/geometry";
import { snowballTraversal } from "../sim/modes/snowball/movement";

const ids = ["yard", "expanded-yard", "c-lite"] as const;
const sparseSeats = [7, 0, 6, 2, 4, 5, 1, 3].map(seat => `player-${seat}`);
const cabin = getSnowballMap("c-lite");

describe("trusted Snowball maps", () => {
  it.each(ids)("canonicalizes and freezes %s", id => {
    const map = getSnowballMap(id);
    const document = JSON.parse(map.canonicalDocument);
    document.placements.reverse();
    expect(compileSnowballMap(document).identity).toEqual(map.identity);
    expect(map.identity.digest).toBe(createHash("sha256").update(map.canonicalDocument).digest("hex"));
    expect(resolveSnowballMap(structuredClone(map.identity))).toBe(map);
    for (const member of [map, map.identity, map.bounds, map.boundary[0], map.royale[8], map.royale[8]![0],
      map.teams[2]![0][0], map.placements[0], map.cover[0], map.blockers[0].rect, map.vaults[0].vault])
      expect(Object.isFrozen(member)).toBe(true);
  });

  it("keeps authored half-units and changes the digest if ordered spawn marks change", () => {
    const yardShed = YARD_MAP.blockers.find(blocker => blocker.id === "yard-shed")!;
    expect(yardShed.rect.x).toBe(61.5 * F);
    const yardDocument = JSON.parse(YARD_MAP.canonicalDocument);
    yardDocument.royale[8].reverse();
    expect(() => compileSnowballMap(yardDocument)).toThrow("Yard ID requires the frozen canonical document");
    const cabinDocument = JSON.parse(cabin.canonicalDocument);
    cabinDocument.royale[8].reverse();
    const alteredCabin = compileSnowballMap(cabinDocument);
    expect(alteredCabin.identity.digest).not.toBe(cabin.identity.digest);
    expect(() => getSnowballMap("toString" as never)).toThrow("Unknown Snowball map");
    expect(() => createCryptballSession({ sportId: "snowball", snowballMap: alteredCabin }))
      .toThrow("Incompatible Snowball map identity");
  });

  it.each([1, 3] as const)("rejects a quarter turn %i on a nested Y vault", turn => {
    const placements = C_LITE_DOCUMENT.placements.map(entry => entry.id === "outer-bank" ? { ...entry, turn } : entry);
    expect(() => compileSnowballMap({ ...C_LITE_DOCUMENT, placements })).toThrow("vaults require");
    const standalone = { ...placements[1], piece: "yard-mound" };
    expect(() => compileSnowballMap({ ...C_LITE_DOCUMENT, placements: [standalone] })).toThrow("vaults require");
  });

  it("checks both Y approaches on the rotated nested bank and permits ordinary wall rotation", () => {
    const [{ rect, id }] = cabin.vaults;
    const x = rect.x + rect.width / 2;
    for (const sign of [-1, 1]) {
      const y = sign < 0 ? rect.y - 9 * F : rect.y + rect.height + 9 * F;
      expect(snowballTraversal({ x, y }, 0, -sign, cabin)).toMatchObject({ id, startY: y, ticks: 20 });
      expect(snowballTraversal({ x, y }, 0, sign, cabin)).toBeNull();
    }
    const placements = C_LITE_DOCUMENT.placements.map(entry => entry.id === "cabin" ? { ...entry, turn: 1 } : entry);
    const rotated = compileSnowballMap({ ...C_LITE_DOCUMENT, placements });
    expect(rotated.blockers.find(blocker => blocker.id === "cabin/north-left")!.rect)
      .toMatchObject({ x: 40 * F, y: -70 * F, width: 8 * F, height: 52 * F });
    expect(rotated.openings.find(opening => opening.id === "cabin/north-door")).toMatchObject({
      center: { x: 44 * F, y: 0 }, outward: { x: 1, y: 0 }, width: 36 * F,
    });
  });

  it("rejects malformed documents before they can select geometry", () => {
    const first = C_LITE_DOCUMENT.placements[0];
    for (const bad of [
      { placements: [{ ...first, x: 0.5 }] },
      { placements: [{ ...first, x: 600 }] },
      { placements: [{ ...first, piece: "constructor" }] },
      { placements: [{ ...first, variant: "imported" }] },
      { placements: [first, first] },
      { placements: [first, { ...first, id: "overlap" }] },
      { placements: [first, { ...first, id: "blocked-door", piece: "yard-snowman", y: -88 }] },
      { placements: Array.from({ length: 65 }, () => first) },
      { bounds: { ...C_LITE_DOCUMENT.bounds, halfWidth: 289 } },
      { royale: { 2: [{ x: 88, y: -88 }, { x: 20, y: 0 }] } },
      { catalogueVersion: 3 },
    ]) expect(() => compileSnowballMap({ ...C_LITE_DOCUMENT, ...bad })).toThrow("Invalid Snowball map");
  });
});

describe.each(ids)("Royale on %s", id => {
  const map = getSnowballMap(id);
  it.each([2, 3, 4, 5, 6, 7, 8])("resets and restores %i stable seats", count => {
    const options = { sportId: "snowball" as const, snowballMap: map, snowballActiveIds: sparseSeats.slice(0, count), seed: 0x1234 };
    const session = createCryptballSession(options);
    const initial = session.capture();
    expect(initial.state.players.map(player => player.id)).toEqual(options.snowballActiveIds.slice().sort());
    for (const player of initial.state.players) {
      expect(snowballCanStandInMap(player, map)).toBe(true);
      expect(map.royale[count]).toContainEqual({ x: player.x, y: player.y });
    }
    const state = createInitialState("match", {}, "snowball", undefined, options.seed, options.snowballActiveIds, undefined, map);
    const firstStarts = state.players.map(({ x, y }) => ({ x, y }));
    resetSport(state, null, options.seed);
    expect(state.snowballMap).toBe(map.identity);
    expect(state.players.map(({ x, y }) => ({ x, y }))).toEqual(firstStarts);
    for (let tick = 0; tick < 145; tick++) session.step({ moveX: 1 });
    const saved = session.capture();
    const replica = createCryptballSession({ ...options, seed: 88 });
    replica.restore(JSON.parse(JSON.stringify(saved)));
    expect(replica.capture()).toEqual(saved);
    for (let tick = 0; tick < 30; tick++) {
      session.step({ moveY: -1 });
      replica.step({ moveY: -1 });
    }
    expect(replica.capture()).toEqual(session.capture());
    expect(replica.drainEvents()).toEqual(session.drainEvents().filter(event => event.tick > saved.state.tick));
  });
});

it("keeps two interleaved maps and an unrelated sport independent", () => {
  const make = (snowballMap: typeof cabin) => createCryptballSession({ sportId: "snowball", snowballMap, seed: 47 });
  const a = make(YARD_MAP), b = make(cabin), aReference = make(YARD_MAP), bReference = make(cabin);
  const dodge = createCryptballSession({ sportId: "crypt-dodge", seed: 1 });
  const dodgeReference = createCryptballSession({ sportId: "crypt-dodge", seed: 1 });
  for (let tick = 0; tick < 260; tick++) {
    a.step({ moveX: 1 });
    dodge.step({ moveX: 1 });
    b.step({ moveY: -1 });
  }
  for (let tick = 0; tick < 260; tick++) aReference.step({ moveX: 1 });
  for (let tick = 0; tick < 260; tick++) bReference.step({ moveY: -1 });
  for (let tick = 0; tick < 260; tick++) dodgeReference.step({ moveX: 1 });
  expect(a.capture()).toEqual(aReference.capture());
  expect(b.capture()).toEqual(bReference.capture());
  expect(dodge.capture()).toEqual(dodgeReference.capture());
  expect(dodge.capture().state).not.toHaveProperty("snowballMap");
  const captured = a.capture();
  expect(() => a.restore(b.capture())).toThrow("differs from the session map");
  expect(a.capture()).toEqual(captured);
  expect(() => createCryptballSession({ sportId: "crypt-dodge", snowballMap: YARD_MAP })).toThrow("Unsupported");
});

it("rejects missing, forged, and out-of-bounds checkpoints atomically", () => {
  const session = createCryptballSession({ sportId: "snowball", snowballMap: cabin });
  const saved = session.capture();
  expect(saved.version).toBe(CHECKPOINT_VERSION);
  const identity = saved.state.snowballMap!;
  for (const snowballMap of [undefined, { ...identity, id: "missing" }, { ...identity, digest: "0".repeat(64) },
    { ...identity, catalogueVersion: 100 }, { ...identity, revision: 2 }, { ...identity, schemaVersion: 2 }]) {
    expect(() => session.restore({ ...saved, state: { ...saved.state, snowballMap } })).toThrow(/Snowball map/);
    expect(session.capture()).toEqual(saved);
  }
  const outside = structuredClone(saved);
  outside.state.players[0].x = cabin.bounds.halfLength + 1;
  expect(() => session.restore(outside)).toThrow("Invalid Snowball checkpoint");
  const legacy = createCryptballSession({ sportId: "snowball" }).capture();
  delete legacy.state.snowballMap;
  expect(() => createCryptballSession({ sportId: "snowball" }).restore({ ...legacy, version: 28 }))
    .toThrow("Missing Snowball map identity");
});

it("queries the selected clearing and cabin opening for flight", () => {
  const from = { x: 0, y: -72 * F }, motion = { x: 0, y: 55 * F };
  expect(coverContact(from, motion, 18 * F, undefined, undefined, cabin)).toBeNull();
  expect(coverContact({ ...from, x: -40 * F }, motion, 18 * F, undefined, undefined, cabin))
    .toMatchObject({ id: "cabin/north-left" });
  expect(snowballBoundaryTime({ x: 248 * F, y: 0 }, { x: 6 * F, y: 0 })).toBeLessThan(Infinity);
  expect(snowballBoundaryTime({ x: 248 * F, y: 0 }, { x: 6 * F, y: 0 }, 0, cabin)).toBe(Infinity);
  const flight = { ...from, z: 18 * F, vx: 0, vy: F * 4, age: 0, duration: 60 };
  expect(snowballThreat(flight, { x: 0, y: 0 }, 20, undefined, undefined, cabin)).not.toBeNull();
  expect(snowballThreat({ ...flight, x: -40 * F }, { x: -40 * F, y: 0 }, 20, undefined, undefined, cabin)).toBeNull();
});

it("restores a nested vault in flight with its instance ID and original startY", () => {
  const options = { sportId: "snowball" as const, mode: "practice" as const, snowballMap: cabin };
  const session = createCryptballSession(options);
  session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  const saved = session.capture();
  const player = saved.state.players[0];
  const bank = cabin.vaults[0];
  const startY = bank.rect.y - 9 * F;
  Object.assign(player, { x: bank.rect.x + bank.rect.width / 2, y: startY });
  session.restore(saved);
  session.stepParticipants({ [player.id]: { slide: true, moveY: 1 } });
  const crossed = session.capture();
  expect(crossed.state.players[0].traverse).toEqual({ id: bank.id, startY });
  const replay = createCryptballSession(options);
  replay.restore(crossed);
  const invalid = structuredClone(crossed);
  invalid.state.players[0].traverse!.id = "yard-mound";
  expect(() => replay.restore(invalid)).toThrow("Invalid Snowball checkpoint");
  for (let tick = 0; tick < 30; tick++) {
    session.stepParticipants();
    replay.stepParticipants();
  }
  expect(replay.capture()).toEqual(session.capture());
  expect(replay.capture().state.players[0]).toMatchObject({ y: bank.rect.y + bank.rect.height + 9 * F });
  expect(replay.capture().state.players[0].traverse).toBeUndefined();
});

it.each(["snowball", "snowball-teams"] as const)("keeps %s snapshots pinned to Yard online", sport => {
  const room = new MatchAuthority("map-wire", true, sport);
  room.join("p0", "Player");
  const snapshot = room.snapshot("p0", []);
  expect(snapshot.version).toBe(PROTOCOL);
  expect(decodeSnapshot(encodeSnapshot(snapshot)).checkpoint.state.snowballMap).toEqual(YARD_MAP.identity);
  for (const snowballMap of [cabin.identity, undefined, { ...YARD_MAP.identity, path: "unexpected" }]) {
    const forged = { ...snapshot, checkpoint: {
      ...snapshot.checkpoint, state: { ...snapshot.checkpoint.state, snowballMap },
    } };
    expect(() => encodeSnapshot(forged)).toThrow("Invalid online Snowball map");
    expect(() => decodeSnapshot(pack(forged))).toThrow("Invalid online Snowball map");
  }
});
