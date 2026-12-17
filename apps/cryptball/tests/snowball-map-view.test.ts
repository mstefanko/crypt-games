import { describe, expect, it } from "vitest";
import { compileSnowballMap, getSnowballMap, YARD_MAP, type SnowballMapDocument } from "../sim/modes/snowball/maps";
import { FIXED } from "../sim/rules";
import { createCryptballSession } from "../sim/session";
import { athleteAnimation } from "../src/animation";
import { sampleSnowballTravel } from "../src/diorama/snowball-travel";
import { projectCourt, unprojectCourt } from "../src/projection";
import { snowballSplatMaterial } from "../src/snowball-audio-events";
import { projectSnowballCourt, snowballBases, snowballClearingBounds, snowballFrame } from "../src/snowball-camera";
import { snowballTraversalCue } from "../src/snowball-input";
import { observedSnowballMap, snowballTraversalAction } from "../src/snowball-map-view";
import { incomingSnowball } from "../src/snowball-warning";
import { cryptballViewport } from "../src/viewport";
import type { SnowballShot } from "../sim/modes/snowball/types";

const B = getSnowballMap("expanded-yard");
const cabin = getSnowballMap("c-lite");

describe("session map presentation", () => {
  it("retains the Yard projection and uses larger art extents and camera limits on B", () => {
    expect(projectCourt(0, 0, "snowball", YARD_MAP)).toEqual({ x: 320, y: 221 });
    for (const basis of Object.values(snowballBases)) {
      expect(basis.project(320, 221)).toEqual({
        x: expect.closeTo(320, 10), y: expect.closeTo(221, 10),
      });
      expect(projectSnowballCourt(basis, 0, 0, "snowball", 0, B)).toEqual({
        x: expect.closeTo(320, 10), y: expect.closeTo(221, 10),
      });
      const yard = snowballClearingBounds(basis, YARD_MAP);
      const expanded = snowballClearingBounds(basis, B);
      expect(expanded.right - expanded.left).toBeGreaterThan(yard.right - yard.left);
      expect(expanded.bottom - expanded.top).toBeGreaterThan(yard.bottom - yard.top);
      expect(snowballFrame(basis, undefined, B)).toEqual(snowballFrame(basis, expanded, B));
      expect(snowballFrame(basis, undefined, B)).not.toEqual(snowballFrame(basis, yard, B));
      const view = cryptballViewport(390, 844, "snowball", true, undefined, basis, 1, true, B);
      expect(view.map).toBe(B);
      expect(view.limits.x.max - view.limits.x.min).toBeGreaterThan(0);
      for (const q of B.boundary) {
        const x = q.x / FIXED, y = q.y / FIXED;
        const screen = projectSnowballCourt(basis, x, y, "snowball", 0, B);
        const art = basis.ground(screen.x, screen.y);
        expect(Math.hypot(unprojectCourt(art.x, art.y, "snowball", B).x - x,
          unprojectCourt(art.x, art.y, "snowball", B).y - y)).toBeLessThan(2);
      }
    }
    expect(projectCourt(50, 40, "crypt-dodge", B)).toEqual(projectCourt(50, 40, "crypt-dodge"));
  });

  it("resolves each observation independently and rejects invalid pins", () => {
    const a = createCryptballSession({ sportId: "snowball" }).observe();
    const b = createCryptballSession({ sportId: "snowball", snowballMap: B }).observe();
    expect(observedSnowballMap(a)).toBe(YARD_MAP);
    expect(observedSnowballMap(b)).toBe(B);
    expect(observedSnowballMap(a)).toBe(YARD_MAP);
    expect(() => observedSnowballMap({ ...a, snowballMap: undefined })).toThrow("Missing Snowball map identity");
    expect(() => observedSnowballMap({ ...a, snowballMap: { ...B.identity, digest: YARD_MAP.identity.digest } }))
      .toThrow("Incompatible Snowball map identity");
    expect(observedSnowballMap(createCryptballSession({ sportId: "crypt-dodge" }).observe())).toBeUndefined();
  });

  it("selects traversal profiles and contact materials by the resolved piece, including nested IDs", () => {
    const doc: SnowballMapDocument = JSON.parse(B.canonicalDocument);
    const renamed = compileSnowballMap({ ...doc, id: "renamed-yard",
      placements: doc.placements.map(p => p.id === "yard-shed" ? { ...p, id: "platform" } : p) });
    expect(snowballTraversalAction("platform", renamed)).toBe("climb");
    const wall = cabin.cover.find(piece => piece.kind === "lodge.wall-long.v1")!;
    expect(snowballSplatMaterial({ type: "snowball-splat", tick: 1, coverId: wall.id }, cabin)).toBe("wood");
    const bank = cabin.vaults[0]!;
    const session = createCryptballSession({ sportId: "snowball", mode: "practice", snowballMap: cabin });
    session.setParticipants(session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
    const checkpoint = session.capture();
    const player = checkpoint.state.players.find(p => p.id === checkpoint.state.controlledId)!;
    const startY = bank.rect.y - 9 * FIXED;
    Object.assign(player, { x: bank.rect.x + bank.rect.width / 2, y: startY });
    session.restore(checkpoint);
    expect(snowballTraversalCue(session.observe(), { moveY: 1 })?.id).toBe(bank.id);
    session.stepParticipants({ [player.id]: { slide: true, moveY: 1 } });
    for (let i = 0; i < 7; i++) session.stepParticipants();
    const state = session.observe();
    const airborne = state.players.find(p => p.id === player.id)!;
    expect(airborne.traverse).toEqual({ id: bank.id, startY });
    expect(snowballTraversalAction(bank.id, cabin)).toBe("vault");
    expect(athleteAnimation(airborne, state).lift).toBeGreaterThan(2);
    expect(sampleSnowballTravel(airborne, false, false, cabin)?.weight).toBeGreaterThan(0);
  });

  it("forecasts a B-only lane and suppresses an identical forecast blocked by C-lite", () => {
    const shot: SnowballShot = {
      ownerId: "rival", sequence: 1, x: -120 * FIXED, y: 114 * FIXED, z: 18 * FIXED,
      vx: 7 * FIXED, vy: 0, spawnTick: 0, expiresTick: 60,
    };
    const view = { x: 280, y: 30, width: 360, height: 370 };
    const player = { id: "local", x: 40 * FIXED, y: shot.y };
    expect(incomingSnowball([shot], player, 0, view, [], undefined, undefined, undefined, B)).toBeDefined();
    expect(incomingSnowball([shot], player, 0, view)).toBeUndefined();
    const blocked = { ...shot, y: 0 };
    const target = { ...player, y: 0 };
    expect(incomingSnowball([blocked], target, 0, view, [], undefined, undefined, undefined, cabin)).toBeUndefined();
  });
});
