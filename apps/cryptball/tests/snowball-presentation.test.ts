import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { AtlasLoader, Container } from "@onepage/game-runtime/pixi";
import { SNOWBALL_SKINS } from "../protocol";
import { createCryptballSession } from "../sim/session";
import { advanceSnowballDive, moveSnowballTraversal, snowballTraversal, startSnowballTraversal } from "../sim/modes/snowball/movement";
import { SNOW_COVER, SNOWBALL_DIVE_TICKS, SNOWBALL_DIVE_RECOVERY_TICKS, snowballSpawnMarks } from "../sim/modes/snowball/spec";
import { SNOWBALL_COLORS, SNOWBALL_UNIFORMS } from "../sim/snowball-colors";
import { athleteAnimation, athleteHeading } from "../src/animation";
import { athleteClipId } from "../src/sport-presentation";
import { ballVisual } from "../src/ball-presentation";
import { resolveCourtAction } from "../src/court-intent";
import { eligibleTouchTeammates } from "../src/control-events";
import { modeStatus } from "../src/new-mode-presentation";
import { applyPoses, extractPoses } from "../src/online/poses";
import { confirmedCombatPresentation } from "../src/online/confirmed-combat";
import { CoveredViewBuffer } from "../src/online/covered-view-buffer";
import { FrameInterpolation } from "../src/online/frame-interpolation";
import { snowballSplatMaterial } from "../src/snowball-audio-events";
import { CourtTouchControls } from "../src/touch-controls";
import { projectCourt, VIEW } from "../src/projection";
import { WINTER_ATHLETE_SCALE, WinterArena, winterImpactDepth } from "../src/winter-arena";

const atlas = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
const observation = () => createCryptballSession({ sportId: "snowball" }).observe();

it.each(["yard-mound", "yard-crib", "yard-shed"] as const)("%s keeps the crossing pose and boot lift through recoil in both directions", id => {
  const prop = SNOW_COVER.find(cover => cover.id === id)!;
  for (const direction of [1, -1]) {
    const state = observation();
    state.phase = "play";
    const p = state.players[0];
    p.x = prop.x * 256;
    p.y = (prop.y - direction * (prop.depth / 2 + 19)) * 256;
    const path = snowballTraversal(p, 0, direction)!;
    startSnowballTraversal(p, ++state.tick, path);
    const clips = new Set<string>();
    let crest = 0;
    let finalLift = 0;
    while (p.slideTicks) {
      moveSnowballTraversal(p);
      advanceSnowballDive(p);
      state.tick++;
      const midCrossing = Math.abs(p.y / 256 - prop.y) < 2;
      if (midCrossing) p.staggerTicks = 12;
      const pose = athleteAnimation(p, state);
      const reduced = athleteAnimation(p, state, undefined, true);
      clips.add(pose.clip);
      const lift = pose.lift ?? 0;
      expect(reduced.lift).toBe(pose.lift);
      if (midCrossing) crest = Math.max(crest, lift);
      finalLift = lift;
      expect(athleteHeading(p, state)).toBe(direction > 0 ? 64 : 192);
    }
    expect(clips).toEqual(new Set(["run", "gather", "duck", "hit-recoil"]));
    expect(crest).toBeGreaterThan(prop.height);
    expect(finalLift).toBe(0);
    expect(p.y).toBe(path.endY);
  }
});

it.each(["snowball", "snowball-teams"] as const)("%s preserves a crossing on a confirmed hit and places an out at the confirmed exit", sportId => {
  const view = createCryptballSession({ sportId }).observe();
  view.phase = "play";
  if (view.dodge) view.dodge.subphase = "live";
  const p = view.players[0];
  p.x = 77.5 * 256;
  p.y = -55 * 256;
  const path = snowballTraversal(p, 0, 1)!;
  startSnowballTraversal(p, ++view.tick, path);
  moveSnowballTraversal(p);
  advanceSnowballDive(p);
  const hit = structuredClone(view);
  hit.players[0].staggerTicks = 12;
  hit.players[0].y -= 256;
  if (hit.snowball) hit.snowball.athletes[p.id].health--;
  else hit.dodge!.athletes[p.id].lives--;
  expect(confirmedCombatPresentation(view, hit).players[0]).toMatchObject({
    staggerTicks: 12, traverse: p.traverse, slideTicks: p.slideTicks, y: p.y,
  });

  if (hit.dodge) {
    hit.dodge.subphase = "settling";
    expect(confirmedCombatPresentation(view, hit).players[0]).toMatchObject({
      traverse: p.traverse, slideTicks: p.slideTicks, y: p.y,
    });
  }
  hit.players[0].y = path.endY;
  delete hit.players[0].traverse;
  if (hit.snowball) hit.snowball.athletes[p.id].health = 0;
  else hit.dodge!.athletes[p.id].lives = 0;
  const out = confirmedCombatPresentation(view, hit).players[0];
  expect(out).toMatchObject({ slideTicks: 0, slideRecovery: 0, y: path.endY });
  expect(out.traverse).toBeUndefined();
});

it("interpolates progress within a crossing and snaps to authority if the path changes", () => {
  const interpolation = new FrameInterpolation();
  const first = observation();
  first.phase = "play";
  const p = first.players[0];
  p.x = 77.5 * 256;
  p.y = -55 * 256;
  startSnowballTraversal(p, ++first.tick, snowballTraversal(p, 0, 1)!);
  moveSnowballTraversal(p);
  advanceSnowballDive(p);
  interpolation.capture(first);
  const second = structuredClone(first);
  second.tick++;
  moveSnowballTraversal(second.players[0]);
  advanceSnowballDive(second.players[0]);
  expect(interpolation.draw(second, 32, .5).players[0].y)
    .toBe(Math.round((p.y + second.players[0].y) / 2));
  const corrected = structuredClone(second);
  corrected.players[0].x += 256;
  interpolation.correct(second, corrected, 32, "same controller");
  expect(interpolation.draw(corrected, 32, 0).players[0].x).toBe(corrected.players[0].x);
});

it("keeps the delayed crossing pose until the confirmed elimination reaches the spectator", () => {
  const buffer = new CoveredViewBuffer();
  const first = observation();
  first.phase = "play";
  const p = first.players[0];
  p.x = 77.5 * 256;
  p.y = -55 * 256;
  const path = snowballTraversal(p, 0, 1)!;
  startSnowballTraversal(p, ++first.tick, path);
  moveSnowballTraversal(p);
  advanceSnowballDive(p);
  buffer.ingest(first, 0, "match");

  const last = structuredClone(first);
  last.tick += 3;
  last.snowball!.athletes[p.id].health = 0;
  last.snowball!.athletes[p.id].eliminatedTick = last.tick;
  Object.assign(last.players[0], { y: path.endY, slideTicks: 0, slideRecovery: 0 });
  delete last.players[0].traverse;
  buffer.ingest(last, 50, "match");
  expect(buffer.draw(125)?.state.players[0]).toMatchObject({ y: p.y, traverse: p.traverse });
  expect(buffer.draw(151)?.state.players[0].y).toBe(path.endY);
  expect(buffer.draw(151)?.state.players[0].traverse).toBeUndefined();
});

it("treats the platform as a wooden impact surface", () => {
  expect(snowballSplatMaterial({ type: "snowball-splat", tick: 2, coverId: "yard-shed" })).toBe("wood");
});

function snowfallFixture() {
  const loader = new AtlasLoader();
  loader.manifest = atlas;
  const arena = new WinterArena(loader, new Container());
  const positions = () => arena.weather.children.map(({ x, y }) => [x, y]);
  return { arena, positions };
}

it("starts with pixel-aligned flakes across the yard and falls equally at different frame rates", () => {
  const slow = snowfallFixture();
  const fast = snowfallFixture();
  const start = slow.positions();
  expect(start).toHaveLength(72);
  for (const [x, y] of start) {
    expect(Number.isInteger(x) && x >= 0 && x < VIEW.width).toBe(true);
    expect(Number.isInteger(y) && y >= 0 && y < VIEW.height).toBe(true);
  }
  for (const frames of [30, 120]) {
    const { arena } = frames === 30 ? slow : fast;
    arena.render(100, false, 0, true);
    for (let frame = 1; frame <= frames; frame++)
      arena.render(100 - frame, false, 1000 / frames, true);
  }
  expect(slow.positions()).not.toEqual(start);
  const fastPositions = fast.positions();
  for (const [index, point] of slow.positions().entries()) {
    // Floating-point sums can land on opposite sides of a logical pixel boundary.
    expect(Math.abs(point[0] - fastPositions[index][0])).toBeLessThanOrEqual(1);
    expect(Math.abs(point[1] - fastPositions[index][1])).toBeLessThanOrEqual(1);
  }
});

it("keeps snowfall across cleared impacts and freezes or hides it through presentation interruptions", () => {
  const { arena, positions } = snowfallFixture();
  const start = positions();
  arena.render(100, false, 0, true);
  arena.clearImpacts();
  arena.render(80, false, 50, true);
  const moving = positions();
  expect(moving).not.toEqual(start);

  arena.render(80, false, 50, false);
  expect(arena.weather.visible).toBe(true);
  expect(positions()).toEqual(moving);
  arena.render(80, false, 50, true);
  expect(positions()).toEqual(moving);

  arena.render(80, true, 50, true);
  expect(arena.weather.visible).toBe(false);
  arena.render(80, false, 50, true);
  expect(arena.weather.visible).toBe(true);
  expect(positions()).toEqual(moving);

  arena.suspendWeather();
  arena.render(80, false, 50, true);
  expect(positions()).toEqual(moving);
  arena.show(false);
  expect(arena.weather.visible).toBe(false);
  arena.show(true);
  arena.render(0, false, 50, true);
  expect(positions()).toEqual(start);
});

it("provides directional winter action art and hand sockets for every skin and accent", () => {
  const clips = ["idle", "run", "carry", "carry-run", "duck", "gather", "throw-windup",
    "throw-release", "throw-follow", "hit-recoil", "knockdown-fall", "knockdown", "get-up",
    "dive-launch", "dive-extend", "dive-land", "dive-kneel"];
  for (const skin of SNOWBALL_SKINS) for (const team of SNOWBALL_COLORS)
    for (const heading of ["E", "SE", "S", "SW", "W", "NW", "N", "NE"]) for (const clip of clips) {
      const id = athleteClipId("snowball", SNOWBALL_UNIFORMS[team].assetPrefix, "warrior", clip, heading, skin);
      const frames: string[] = atlas.clips[id];
      expect(frames.length, id).toBeGreaterThan(0);
      for (const name of frames) expect(atlas.frames[name].anchors.heldProjectile, name).toBeDefined();
    }
  for (const travel of [0, 4]) {
    const frame = ballVisual("snowball", travel, 0).frame;
    expect(atlas.frames[frame].pivot).toEqual({ x: 6, y: 6 });
  }
});

it("uses a low travel silhouette and rising recovery for every winter identity and facing", () => {
  for (const skin of SNOWBALL_SKINS) for (const team of SNOWBALL_COLORS)
    for (const heading of ["E", "W"]) {
      const frame = (clip: string) => atlas.frames[atlas.clips[
        athleteClipId("snowball", SNOWBALL_UNIFORMS[team].assetPrefix, "warrior", clip, heading, skin)][0]];
      const extended = frame("dive-extend"), landing = frame("dive-land"), kneel = frame("dive-kneel");
      expect(extended.width).toBeGreaterThan(extended.height);
      expect(landing.width).toBeGreaterThan(landing.height);
      expect(kneel.height).toBeGreaterThan(landing.height);
      expect(extended.anchors.heldProjectile.x).toBeLessThan(extended.originalSize.width * .8);
      expect(extended.anchors.heldProjectile.x).toBeGreaterThan(extended.originalSize.width * .2);
    }
});

it("matches painted and native-size yard bases to the projected front edge of each solid footprint", () => {
  const loader = new AtlasLoader();
  loader.manifest = atlas;
  const actors = new Container();
  new WinterArena(loader, actors);
  for (const prop of SNOW_COVER) {
    const id = `winter.${prop.kind}`;
    const frontY = prop.y + prop.depth / 2;
    const contact = projectCourt(prop.x, frontY, "snowball");
    const sprite = actors.getChildByLabel(prop.id)!;
    expect(sprite.x, id).toBeCloseTo(contact.x);
    expect(sprite.y, id).toBeCloseTo(contact.y);
    expect(sprite.zIndex, id).toBeCloseTo(contact.y);
    expect(sprite.scale.x, id).toBe(1);
    expect(sprite.scale.y, id).toBe(1);
    const left = projectCourt(prop.x - prop.width / 2, frontY, "snowball");
    const right = projectCourt(prop.x + prop.width / 2, frontY, "snowball");
    if (prop.kind === "yard-mound" || prop.kind === "yard-crib" || prop.kind === "yard-shed") {
      // The ramp reaches full width at its crest. The hurdle and platform
      // reach full width at their post caps and snowy deck edges respectively.
      const span = prop.kind === "yard-mound" ? 0 : prop.kind === "yard-crib" ? 5 : 7.5;
      const minX = projectCourt(prop.x - prop.width / 2, prop.y - span, "snowball").x;
      const maxX = projectCourt(prop.x + prop.width / 2, prop.y + span, "snowball").x;
      const bounds = sprite.getLocalBounds();
      expect(Math.abs(contact.x + bounds.minX - minX), id).toBeLessThanOrEqual(1);
      expect(Math.abs(contact.x + bounds.maxX - maxX), id).toBeLessThanOrEqual(1);
      expect(bounds.minY, id).toBeLessThanOrEqual(-prop.height);
      expect(bounds.maxY, id).toBeLessThanOrEqual(0);
      continue;
    }
    const frame = atlas.frames[id];
    expect(frame, id).toBeDefined();
    const x = frame.pivot.x - (frame.trim?.x ?? 0);
    const y = frame.pivot.y - (frame.trim?.y ?? 0);
    expect(x, id).toBeGreaterThan(0);
    expect(x, id).toBeLessThan(frame.width);
    expect(y, id).toBeGreaterThan(frame.height / 2);
    expect(y, id).toBeLessThanOrEqual(frame.height);

    const { coverLeft, coverRight } = frame.anchors;
    expect(Math.abs(coverRight.x - coverLeft.x - (right.x - left.x)), id).toBeLessThanOrEqual(1);
    expect(Math.abs(contact.x + coverLeft.x - frame.pivot.x - left.x), id).toBeLessThanOrEqual(1);
    expect(Math.abs(contact.x + coverRight.x - frame.pivot.x - right.x), id).toBeLessThanOrEqual(1);
    expect(coverLeft.y, id).toBe(frame.pivot.y);
    expect(coverRight.y, id).toBe(frame.pivot.y);
  }
});

it("scales the cabin door and snowman to standing athletes and keeps spawn silhouettes clear", () => {
  const standing = atlas.frames["winter.keeper.ivory.pose0.S"].height * WINTER_ATHLETE_SCALE;
  const door = atlas.frames["winter.yard-cabin"].anchors;
  expect((door.doorBottomRight.y - door.doorTopLeft.y) / standing).toBeGreaterThanOrEqual(1.1);
  expect((door.doorBottomRight.y - door.doorTopLeft.y) / standing).toBeLessThanOrEqual(1.3);
  expect(door.doorBottomRight.x - door.doorTopLeft.x).toBeGreaterThanOrEqual(20);
  const snowman = atlas.frames["winter.yard-snowman"];
  expect(snowman.height / standing).toBeGreaterThanOrEqual(1.35);
  expect(snowman.height / standing).toBeLessThanOrEqual(1.5);

  const loader = new AtlasLoader();
  loader.manifest = atlas;
  const arena = new WinterArena(loader, new Container());
  for (const spawn of [...snowballSpawnMarks(7), ...snowballSpawnMarks(8)]) {
    const foot = projectCourt(spawn.x, spawn.y, "snowball");
    expect(arena.isCovered(foot), `${spawn.x},${spawn.y}`).toBe(false);
  }
});

it("fades cover across the local athlete and reports occluded remote feet", () => {
  const loader = new AtlasLoader();
  loader.manifest = atlas;
  const actors = new Container();
  const arena = new WinterArena(loader, actors);
  const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
  const sprite = actors.getChildByLabel(cabin.id)!;
  const rear = projectCourt(cabin.x, cabin.y - cabin.depth / 2 - 8, "snowball");
  const front = projectCourt(cabin.x, cabin.y + cabin.depth / 2 + 8, "snowball");

  expect(arena.isCovered(rear)).toBe(true);
  expect(arena.isCovered(front)).toBe(false);
  for (const kind of ["yard-mound", "yard-crib", "yard-shed"]) {
    const prop = SNOW_COVER.find(candidate => candidate.kind === kind)!;
    const base = projectCourt(prop.x, prop.y + prop.depth / 2, "snowball");
    // The ramp reaches full width at its crest, the timber frames at their front.
    const edgeY = kind === "yard-mound" ? prop.y : prop.y + prop.depth / 2;
    const right = projectCourt(prop.x + prop.width / 2, edgeY, "snowball").x;
    expect(arena.isCovered({ x: right + 8, y: base.y - 1 }), kind).toBe(true);
    expect(arena.isCovered({ x: right + 11, y: base.y - 1 }), kind).toBe(false);
    expect(arena.isCovered({ x: base.x, y: base.y - 1 }, kind), kind).toBe(false);
  }
  {
    const kind = "yard-spruce";
    const prop = SNOW_COVER.find(candidate => candidate.kind === kind)!;
    const base = projectCourt(prop.x, prop.y + prop.depth / 2, "snowball");
    const frame = atlas.frames[`winter.${kind}`];
    // Position one shoulder just under the broadest occluding region.
    const [left, top, width, height] = frame.occlusion.reduce((a: number[], b: number[]) =>
      a[2]! > b[2]! ? a : b);
    const edge = base.x - frame.pivot.x + left + width;
    const y = base.y - frame.pivot.y + top + height - 1;
    expect(arena.isCovered({ x: edge + 8, y }), kind).toBe(true);
    expect(arena.isCovered({ x: edge + 11, y }), kind).toBe(false);
  }
  arena.fadeCover(rear);
  expect(sprite.alpha).toBeLessThan(.5);
  arena.fadeCover(front);
  expect(sprite.alpha).toBe(1);
});

it("sorts splats on the rear and hidden side of the cabin behind its visible walls", () => {
  const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
  const front = cabin.y + cabin.depth / 2, rear = cabin.y - cabin.depth / 2;
  const left = cabin.x - cabin.width / 2, right = cabin.x + cabin.width / 2;
  const depth = projectCourt(cabin.x, front, "snowball").y;
  expect(winterImpactDepth(cabin.x, rear - 3, cabin.id)).toBeLessThan(depth);
  expect(winterImpactDepth(left - 3, cabin.y, cabin.id)).toBeLessThan(depth);
  expect(winterImpactDepth(cabin.x, front + 3, cabin.id)).toBeGreaterThan(depth);
  expect(winterImpactDepth(right + 3, cabin.y, cabin.id)).toBeGreaterThan(depth);
});

it("shows side-on splats on both sides of the trunks and freestanding props", () => {
  for (const prop of SNOW_COVER.filter(prop => prop.kind !== "yard-cabin")) {
    const depth = projectCourt(prop.x, prop.y + prop.depth / 2, "snowball").y;
    for (const side of [-1, 1]) {
      const x = prop.x + side * (prop.width / 2 + 3);
      expect(winterImpactDepth(x, prop.y, prop.id), prop.id).toBeGreaterThan(depth);
    }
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

it.each(["snowball", "snowball-teams"] as const)("renders a %s dive along its committed heading", sportId => {
  const s = createCryptballSession({ sportId }).observe();
  const remote = s.players.find(player => player.id !== s.controlledId)!;
  Object.assign(remote, { heading: 0, slideHeading: 64, slideTicks: SNOWBALL_DIVE_TICKS });
  expect(athleteAnimation(remote, s)).toMatchObject({ clip: "dive-launch", phase: 0 });
  expect(athleteHeading(remote, s)).toBe(64);

  remote.slideTicks = SNOWBALL_DIVE_TICKS - 8;
  expect(athleteAnimation(remote, s)).toMatchObject({ clip: "dive-extend", lift: 4 });
  remote.slideTicks = 1;
  expect(athleteAnimation(remote, s)).toMatchObject({ clip: "dive-land", lift: 0 });

  remote.slideTicks = 0;
  remote.slideRecovery = SNOWBALL_DIVE_RECOVERY_TICKS;
  expect(athleteAnimation(remote, s)).toMatchObject({ clip: "dive-land", phase: 0 });
  expect(athleteHeading(remote, s)).toBe(64);

  remote.slideRecovery -= 3;
  expect(athleteAnimation(remote, s)).toMatchObject({ clip: "dive-kneel", phase: 0 });
  remote.staggerTicks = 1;
  expect(athleteAnimation(remote, s).clip).toBe("hit-recoil");

  remote.slideRecovery = 0;
  expect(athleteHeading(remote, s)).toBe(0);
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
