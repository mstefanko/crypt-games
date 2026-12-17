import { expect, it } from "vitest";
import { createCryptballSession, getSnowballMap } from "../sim/session";
import { FIXED as F } from "../sim/rules";
import { passRoyaleSlot, snowballSearchGoal } from "../sim/modes/snowball/ai";
import { snowballCanStandInMap } from "../sim/modes/snowball/geometry";
import { snowballActorVisible } from "../sim/modes/snowball/vision";
import { TIMBER_PASS_SITES } from "../sim/modes/snowball/maps/timber-pass";

const map = getSnowballMap("timber-pass");

it.each(["snowball", "snowball-teams"] as const)("restores %s sightings beyond the Lodge boundary", sportId => {
  const room = createCryptballSession({ sportId, snowballMap: map, snowballConcealment: true, mode: "practice", seed: 41 });
  room.setParticipants(room.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  for (let i = 0; i < 170; i++) room.stepParticipants();
  const saved = room.capture();
  const { players, tick, snowballConcealment } = saved.state;
  const viewer = players[0], other = players.find(p => p.team !== viewer.team || (sportId === "snowball" && p !== viewer))!;
  const far = map.royale[8]!.find(p => Math.abs(p.x) > 300 * F || Math.abs(p.y) > 144 * F)!;
  expect(far).toBeDefined();
  const sighting = { x: far.x, y: far.y, tick };
  snowballConcealment!.lastSeen = { [viewer.id]: { [other.id]: sighting } };
  room.restore(structuredClone(saved));
  expect(room.observe().snowballConcealment).toEqual(snowballConcealment);
  const rock = map.cover.find(c => c.kind === "timber.rock.v3")!;
  Object.assign(sighting, { x: rock.x * F, y: rock.y * F });
  expect(() => room.restore(saved)).toThrow("Invalid Snowball concealment checkpoint");
});

it("sends the last two Royale survivors around the circuit in opposite directions", () => {
  const snow = createCryptballSession({ sportId: "snowball", snowballMap: map }).capture().state.snowball!;
  const survivors = [snow.activeIds[1], snow.activeIds[3]];
  for (const id of snow.activeIds) if (!survivors.includes(id)) snow.athletes[id].health = 0;
  const steps = survivors.map(id => {
    const slot = passRoyaleSlot(snow, id);
    const index = (tick: number) => {
      const goal = snowballSearchGoal(map, tick, slot);
      return TIMBER_PASS_SITES.findIndex(p => p.x * F === goal.x && p.y * F === goal.y);
    };
    const first = index(0);
    for (let tick = 30; tick < 1200; tick += 30) {
      const next = index(tick);
      if (next !== first) return (next - first + TIMBER_PASS_SITES.length) % TIMBER_PASS_SITES.length;
    }
  });
  expect(steps).toEqual([1, TIMBER_PASS_SITES.length - 1]);
});

it("uses public, reachable district targets across a complete search circuit", () => {
  const stops = new Set<string>();
  for (let tick = 0; tick < 5400; tick += 60) {
    const goal = snowballSearchGoal(map, tick, 0);
    expect(snowballCanStandInMap(goal, map)).toBe(true);
    stops.add([goal.x / F, goal.y / F].join(","));
  }
  expect(stops).toEqual(new Set(TIMBER_PASS_SITES.map(p => [p.x, p.y].join(","))));
});

it("lets a player jump to scout across a medium ridge", () => {
  const room = createCryptballSession({ sportId: "snowball", snowballMap: map, snowballConcealment: true });
  const state = room.capture().state;
  const [viewer, rival] = state.players;
  const peek = map.cover.filter(c => c.kind === "timber.ridge.v3").some(c => {
    const vertical = c.width >= c.depth;
    const edge = Math.min(c.depth, c.width) / 2;
    for (const sign of [-1, 1]) {
      const at = (d: number) => ({ x: (c.x + (vertical ? 0 : sign * d)) * F, y: (c.y + (vertical ? sign * d : 0)) * F });
      const near = at(edge + 9), far = at(-edge - 55);
      if (!snowballCanStandInMap(near, map) || !snowballCanStandInMap(far, map)) continue;
      Object.assign(viewer, near, { snowMove: null, slideTicks: 0 });
      Object.assign(rival, far);
      if (snowballActorVisible(state, viewer.id, rival.id)) continue;
      Object.assign(viewer, { snowMove: "jump", slideTicks: 12 });
      if (snowballActorVisible(state, viewer.id, rival.id)) return true;
    }
    return false;
  });
  expect(peek).toBe(true);
});
