import { describe, expect, it } from "vitest";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { FIXED } from "../sim/rules";
import { createCryptballSession } from "../sim/session";
import { projectCourt } from "../src/projection";
import { placeYouBadge, snowballTravelAction, snowballTravelHint, winterLocalId, youBadgeScale } from "../src/snowball-hud";
import { snowballInputState } from "../src/snowball-input";
import { cryptballViewport } from "../src/viewport";

for (const sportId of ["snowball", "snowball-teams"] as const) describe(sportId, () => {
  it("prompts from the predicted release window and calls out an apex hop", () => {
    const session = createCryptballSession({ sportId, mode: "practice", seed: 2198 });
    for (let i = 0; !snowballInputState(session.observe()).live && i < 240; i++) session.step({});
    const confirmed = session.observe();
    const raw = structuredClone(confirmed);
    const input = snowballInputState(raw);
    const player = input.player!;
    player.snowMove = "hop";
    player.slideTicks = 22;
    expect(snowballTravelAction(player)).toBe("jump");
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", false)).toBe("JUMP · TAP LEFT");
    player.slideTicks = 21;
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", false)).toBe("APEX · TAP LEFT NOW");
    player.slideTicks = 16;
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", true)).toBe("JUMP · LET GO");
    player.slideTicks = 15;
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", false)).not.toContain("APEX");
    player.slideTicks = 7;
    player.charging = true;
    if (raw.snowball) raw.snowball.athletes[raw.controlledId].phase = "charge";
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", false)).toBe("JUMP · RELEASE · LAST CHANCE");
    // The cap stays visible until the final legal release takes priority.
    player.slideTicks = 11;
    player.chargeTicks = 13;
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", false)).toBe("JUMP · RELEASE · MAX");
    player.slideTicks = 10;
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", false)).toBe("JUMP · RELEASE · LAST CHANCE");
    player.slideTicks = 6;
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", false)).toBe("JUMP · WINDOW CLOSED");
    player.traverse = { id: "yard-mound", startY: player.y };
    expect(snowballTravelHint(raw, confirmed, "TAP LEFT", false)).toBeUndefined();
  });

  it("locates only the enabled living local seat", () => {
    const s = createCryptballSession({ sportId }).observe();
    const id = s.controlledId;
    expect(winterLocalId(s, false)).toBeUndefined();
    expect(winterLocalId(s, true)).toBe(id);
    if (s.snowball) s.snowball.athletes[id].health = 0;
    if (s.dodge) s.dodge.athletes[id].lives = 0;
    expect(winterLocalId(s, true)).toBeUndefined();
    s.controlledId = "missing";
    expect(winterLocalId(s, true)).toBeUndefined();
  });

  it("keeps a small overview badge legible and within the viewport at either side of the yard", () => {
    const layout = cryptballViewport(390, 844, sportId, false);
    const safe = { ...layout.size, ...layout.overview };
    const scale = youBadgeScale(layout.scale);
    const bounds = { x: 0, y: 0, width: 0, height: 0 };
    for (const x of [-220, 220]) for (const y of [-66, 69]) {
      const foot = projectCourt(x, y, sportId);
      expect(placeYouBadge(bounds, foot, [foot], safe, [], scale)).toBe(true);
      expect(bounds.width * layout.scale).toBeGreaterThanOrEqual(28);
      expect(bounds.y).toBeGreaterThanOrEqual(safe.y);
      expect(bounds.x).toBeGreaterThanOrEqual(safe.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(safe.x + safe.width);
      expect(bounds.x + bounds.width / 2).toBeCloseTo(foot.x, 0);
    }
  });
});

describe.each(["yard", "expanded-yard", "c-lite"] as const)("Teams starting seats on %s", mapId => {
  const sportId = "snowball-teams";
  const map = getSnowballMap(mapId);

  it.each([[390, 844], [844, 390], [667, 375], [1280, 720]])(
    "keeps every seat identifiable at %ix%i", (width, height) => {
      const layout = cryptballViewport(width, height, sportId, false, undefined, undefined, 1, false, map);
      const safe = { ...layout.size, ...layout.overview };
      const scale = youBadgeScale(layout.scale);
      for (const seats of [[1, 3, 5, 7], [0, 2, 3, 4, 6, 7], [0, 1, 2, 3, 4, 5, 6, 7]]) {
        const snowballActiveIds = seats.map(seat => `player-${seat}`);
        const session = createCryptballSession({ sportId, snowballActiveIds, snowballMap: map });
        const { players } = session.observe();
        expect(players.map(p => p.id)).toEqual(snowballActiveIds);
        session.setParticipants(players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
        const feet = players.map(p => projectCourt(p.x / FIXED, p.y / FIXED, sportId, map));
        const bounds = { x: 0, y: 0, width: 0, height: 0 };
        const count = seats.length / 2;
        for (const [i, player] of players.entries()) {
          const label = `${count}v${count} ${player.id}`;
          expect(winterLocalId(session.observeFor(player.id), true), label).toBe(player.id);
          expect(placeYouBadge(bounds, feet[i], feet, safe, [], scale), label).toBe(true);
        }
      }
    },
  );
});

it("moves above a nearby torso and defers to the grounded locator if the HUD covers every slot", () => {
  const safe = { x: 0, y: 20, width: 300, height: 250 };
  const feet = [{ x: 100, y: 150 }, { x: 100, y: 111 }];
  const bounds = { x: 0, y: 0, width: 0, height: 0 };
  expect(placeYouBadge(bounds, feet[0], feet, safe, [], 1)).toBe(true);
  expect(bounds.x + bounds.width).toBeLessThan(feet[0].x - 14);
  // A covered rival does not influence locator placement.
  expect(placeYouBadge(bounds, feet[0], [feet[0], undefined], safe, [], 1)).toBe(true);
  feet[1].y = 137;
  expect(placeYouBadge(bounds, feet[0], feet, safe, [], 1)).toBe(true);
  expect(bounds.y + bounds.height).toBeLessThan(feet[1].y - 43);
  feet[1].y = 158;
  expect(placeYouBadge(bounds, feet[0], feet, safe, [], 1)).toBe(true);
  const initialY = bounds.y;
  expect(placeYouBadge(bounds, feet[0], feet, safe, [{ x: 84, y: 108, width: 32, height: 4 }], 1)).toBe(true);
  expect(bounds.y).toBeLessThan(initialY);
  expect(placeYouBadge(bounds, feet[0], feet, safe, [{ x: 0, y: 50, width: 300, height: 90 }], 1)).toBe(false);
  expect(placeYouBadge(bounds, { x: -3, y: 150 }, [], safe, [], 1)).toBe(false);
});

it("leaves space for a vault destination directly above the local athlete", () => {
  const safe = { x: 0, y: 0, width: 300, height: 240 };
  const foot = { x: 100, y: 160 };
  const bounds = { x: 0, y: 0, width: 0, height: 0 };
  expect(placeYouBadge(bounds, foot, [foot], safe, [], 1, 104)).toBe(true);
  expect(bounds.y + bounds.height).toBeLessThan(98);
});
