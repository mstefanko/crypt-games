import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { createCryptballSession } from "../sim/session";
import { TEAM_IDS, TEAMS } from "../sim/team-identities";
import { athleteAnimation } from "../src/animation";
import { athleteClipId } from "../src/sport-presentation";
import { ballVisual } from "../src/ball-presentation";
import { resolveCourtAction } from "../src/court-intent";
import { eligibleTouchTeammates } from "../src/control-events";
import { modeStatus } from "../src/new-mode-presentation";
import { applyPoses, extractPoses } from "../src/online/poses";
import { CourtTouchControls } from "../src/touch-controls";

const atlas = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
const observation = () => createCryptballSession({ sportId: "snowball" }).observe();

it("provides directional winter action art and hand sockets for every skin and accent", () => {
  const clips = ["idle", "run", "dash", "carry", "carry-run", "duck", "gather", "throw-windup",
    "throw-release", "throw-follow", "hit-recoil", "knockdown-fall", "knockdown", "get-up"];
  for (const skin of SNOWBALL_SKINS) for (const team of TEAM_IDS)
    for (const heading of ["E", "SE", "S", "SW", "W", "NW", "N", "NE"]) for (const clip of clips) {
      const id = athleteClipId("snowball", TEAMS[team].assetPrefix, "warrior", clip, heading, skin);
      const frames: string[] = atlas.clips[id];
      expect(frames.length, id).toBeGreaterThan(0);
      for (const name of frames) expect(atlas.frames[name].anchors.heldProjectile, name).toBeDefined();
    }
  for (const travel of [0, 4]) {
    const frame = ballVisual("snowball", travel, 0).frame;
    expect(atlas.frames[frame].pivot).toEqual({ x: 6, y: 6 });
  }
});

it("presents readiness, gather progress, duck, release and elimination from FFA state", () => {
  const s = observation();
  s.tick = 100;
  s.phase = "play";
  const p = s.players.find(player => player.id === s.controlledId)!;
  const athlete = s.snowball!.athletes[p.id];
  expect(modeStatus(s)).toContain("THROW");
  expect(athleteAnimation(p, s).clip).toBe("carry");
  athlete.ducking = true;
  expect(athleteAnimation(p, s).clip).toBe("duck");
  athlete.ducking = false;
  Object.assign(athlete, { phase: "gather", actionStart: 85, actionEnd: 115 });
  expect(modeStatus(s)).toBe("PACKING 50%");
  expect(athleteAnimation(p, s)).toMatchObject({ clip: "gather", phase: .5 });
  athlete.phase = "empty";
  expect(athleteAnimation(p, s, { type: "snowball-throw", tick: 100 }).clip).toBe("throw-release");
  s.tick += 4;
  expect(athleteAnimation(p, s, { type: "snowball-throw", tick: 100 }).clip).toBe("throw-follow");
  athlete.health = 0;
  athlete.eliminatedTick = s.tick;
  expect(athleteAnimation(p, s).clip).toBe("knockdown-fall");
  expect(modeStatus(s)).toBe("OUT · SPECTATING");
  expect(eligibleTouchTeammates(s)).toEqual([]);
  expect(resolveCourtAction(s, "commit").press).toEqual({});
  expect(resolveCourtAction(s, "contextual").press).toEqual({});
});

it("binds each touch primary gesture until release, including aim and cancel", () => {
  const s = observation();
  const athlete = s.snowball!.athletes[s.controlledId];
  athlete.phase = "empty";
  const touch = new CourtTouchControls(intent => resolveCourtAction(s, intent).press);
  touch.setContext({ primary: true, catch: false, revive: false });
  touch.down(1, 100, 100, 0, undefined, "action");
  expect(touch.consume(0)).toMatchObject({ edges: { strikePressed: true }, strikeHeld: true });
  athlete.phase = "ready";
  touch.movePointer(1, 150, 100, 20);
  expect(touch.consume(30)).toMatchObject({ edges: {}, aim: { x: 50, y: 0 }, strikeHeld: true });
  touch.up(1, 150, 100, 40);
  expect(touch.consume(40)).toMatchObject({ edges: { strikeReleased: true }, strikeHeld: false });
  touch.down(2, 100, 100, 45, undefined, "action");
  expect(touch.consume(45).edges).toEqual({ strikePressed: true });
  touch.cancel();
  expect(touch.consume(46)).toMatchObject({ edges: { cancel: true }, strikeHeld: false });
});

it("interpolates independently sequenced shots while leaving health and readiness intact", () => {
  const s = observation();
  const ownerId = s.controlledId;
  const initial = { ownerId, sequence: 1, spawnTick: 20, expiresTick: 80, x: 50, y: 60, z: 70, vx: 10, vy: 0 };
  s.snowball!.shots = [initial, { ...initial, sequence: 2, spawnTick: 60 }];
  const { entities } = extractPoses(s);
  expect(entities.has("ball:primary")).toBe(false);
  const pose = entities.get(`snowball:${ownerId}:1`)!;
  expect(pose.speed).toBe(10);
  pose.x = 100;
  const drawn = applyPoses(s, entities);
  expect(drawn.snowball!.shots.map(shot => shot.x)).toEqual([100, 50]);
  expect(s.snowball!.shots[0].x).toBe(50);
  expect(drawn.snowball!.athletes).toEqual(s.snowball!.athletes);
  const latest = entities.get(`snowball:${ownerId}:2`)!;
  latest.generation = [21];
  latest.x = 200;
  expect(applyPoses(s, entities).snowball!.shots[1].x).toBe(50);
});
