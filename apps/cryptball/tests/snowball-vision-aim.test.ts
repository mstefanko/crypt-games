import { expect, it } from "vitest";
import { dodgeAI } from "../sim/modes/crypt-dodge";
import { snowballLaunch } from "../sim/modes/snowball/flight";
import { SNOWBALL_THROW_TICKS } from "../sim/modes/snowball/spec";
import { snowballActorVisible } from "../sim/modes/snowball/vision";
import { FIXED as F } from "../sim/rules";
import { createCryptballSession, getSnowballMap, type State } from "../sim/session";

const lodge = getSnowballMap("lantern-lodge");
const botId = "player-0";
const rivalId = "player-4";
const windowBoundary = 240;

function make(tick: number, rivalAt: [number, number]) {
  const room = createCryptballSession({
    sportId: "snowball-teams", snowballMap: lodge, snowballConcealment: true, mode: "practice", seed: 7,
  });
  const roster = room.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team }));
  room.setParticipants(roster);
  while (room.observe().tick < tick) room.stepParticipants();
  const saved = room.capture();
  // Park the other athletes away from the firing lane and give only the shooter to the AI.
  const positions = [
    [130, -20], [-177, -113], [-193, -113], [-209, -113],
    rivalAt, [-225, -113], [-241, -113], [-257, -113],
  ];
  saved.state.players.forEach((p, i) => {
    const [x, y] = positions[i];
    p.x = x * F;
    p.y = y * F;
  });
  room.restore(saved);
  room.setParticipants(roster.filter(p => p.playerId !== botId));
  room.drainEvents();
  return room;
}

function nextBotCommand(state: State) {
  // The tick advances before the Teams AI runs. The caller supplies a captured copy.
  state.tick++;
  const humans = new Map(state.players.filter(p => p.id !== botId).map(p => [p.id, {}]));
  return dodgeAI(state, humans).get(botId);
}

it("holds an AI windup's aim across a public window and launches on the committed heading", () => {
  const room = make(windowBoundary - 5, [173, -20]);
  const fresh = make(windowBoundary - 1, [173, -20]);

  const press = nextBotCommand(room.capture().state);
  expect(press).toMatchObject({ strikePressed: true, strikeHeld: true });
  room.stepParticipants();
  const { heading } = room.observe().players[0];
  expect(heading).toBe(press?.aim);
  expect(room.observe().players[0]).toMatchObject({ charging: true, chargeTicks: 0 });
  const startTick = room.observe().tick;

  fresh.stepParticipants();
  const atBoundary = fresh.observe();
  expect(atBoundary.tick).toBe(windowBoundary);
  expect(atBoundary.players[0]).toMatchObject({ charging: true, chargeTicks: 0 });
  expect(atBoundary.players[0].heading).not.toBe(heading);

  // Slot zero charges for ten ticks. At tick 240 the older windup is still holding.
  for (let progress = 1; progress < 10; progress++) {
    expect(nextBotCommand(room.capture().state)).toMatchObject({ aim: heading, strikeHeld: true });
    room.stepParticipants();
    const { state } = room.capture();
    expect(state.tick).toBe(startTick + progress);
    expect(state.players[0]).toMatchObject({ heading, charging: true, chargeTicks: progress });
    expect(state.dodge!.athletes[botId].pendingThrow).toBeNull();
  }

  expect(nextBotCommand(room.capture().state)).toMatchObject({ aim: heading, strikeReleased: true });
  room.stepParticipants();
  const committed = room.capture().state;
  expect(committed.players[0]).toMatchObject({ heading, charging: false, chargeTicks: 10 });
  const pending = committed.dodge!.athletes[botId].pendingThrow!;
  expect(pending).toMatchObject({
    heading, charge: 10, releaseTick: committed.tick + SNOWBALL_THROW_TICKS,
  });

  expect(nextBotCommand(room.capture().state)).toMatchObject({ aim: atBoundary.players[0].heading });
  while (room.observe().tick < pending.releaseTick - 1) {
    room.stepParticipants();
    expect(room.capture().state.dodge!.athletes[botId].pendingThrow).toEqual(pending);
  }
  expect(room.drainEvents()).not.toContainEqual(expect.objectContaining({ type: "dodge-throw", playerId: botId }));

  room.stepParticipants();
  const { state } = room.capture();
  expect(state.tick).toBe(pending.releaseTick);
  expect(state.dodge!.athletes[botId].pendingThrow).toBeNull();
  const flight = state.dodge!.balls.find(ball => ball.mode.passerId === botId);
  expect(flight?.mode).toMatchObject({ state: "hostile-flight", releaseTick: pending.releaseTick });
  const { velocity } = snowballLaunch(heading, pending.charge, 1);
  expect(flight?.physical).toMatchObject({ vx: velocity.x, vy: velocity.y });
  expect(room.drainEvents()).toContainEqual(expect.objectContaining({
    tick: pending.releaseTick, type: "dodge-throw", playerId: botId, heading, charge: pending.charge,
  }));
});

it("cancels a real AI charge when a moving rival takes cover at the window boundary", () => {
  const room = make(windowBoundary - 5, [78, -16]);
  room.stepParticipants();
  expect(room.observe().players[0]).toMatchObject({ charging: true, chargeTicks: 0 });

  // The rival runs north behind the end of the east woodpile.
  const retreat = { [rivalId]: { moveY: -1, sprintHeld: true } };
  for (let progress = 1; progress <= 3; progress++) {
    room.stepParticipants(retreat);
    expect(room.observe().players[0]).toMatchObject({ charging: true, chargeTicks: progress });
  }
  const beforeCancel = room.capture().state;
  expect(beforeCancel.tick).toBe(windowBoundary - 1);
  expect(snowballActorVisible(beforeCancel, botId, rivalId)).toBe(true);
  expect(nextBotCommand(beforeCancel)).toMatchObject({ cancel: true });

  room.stepParticipants(retreat);
  const { state } = room.capture();
  expect(state.tick).toBe(windowBoundary);
  expect(state.players[0]).toMatchObject({ charging: false, chargeTicks: 0 });
  expect(state.dodge!.athletes[botId].pendingThrow).toBeNull();
  expect(state.dodge!.balls.some(ball => ball.mode.holderId === botId)).toBe(true);
  for (let i = 0; i < SNOWBALL_THROW_TICKS; i++) room.stepParticipants(retreat);
  expect(room.drainEvents()).not.toContainEqual(expect.objectContaining({ type: "dodge-throw", playerId: botId }));
});
