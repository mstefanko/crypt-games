import type { CommandFrame, CryptballEvent, CryptballSession } from "../sim/contract";
import { aimHeading, FIXED as F } from "../sim/rules";

export const fixtureSeed = 209;
type Point = readonly [number, number];

export function concealmentSeats(session: CryptballSession) {
  const state = session.observe();
  const viewer = state.players.find(p => p.id === state.controlledId)!;
  const runner = state.players.find(p => p.id !== viewer.id && (state.sportId === "snowball" || p.team !== viewer.team))!;
  const ally = state.sportId === "snowball-teams"
    ? state.players.find(p => p.team === viewer.team && p.id !== viewer.id) : undefined;
  return { viewer: viewer.id, runner: runner.id, ally: ally?.id };
}

export function stageConcealment(session: CryptballSession, viewer: Point, runner: Point, ally = [190, -90] as Point) {
  const ids = concealmentSeats(session);
  const checkpoint = session.capture();
  const { state } = checkpoint;
  state.snowballConcealment && (state.snowballConcealment.lastSeen = {});
  let spare = 0;
  for (const p of state.players) {
    const pos = p.id === ids.viewer ? viewer : p.id === ids.runner ? runner : p.id === ids.ally ? ally
      : [-270 + 26 * spare++, -119];
    Object.assign(p, { x: pos[0] * F, y: pos[1] * F, vx: 0, vy: 0, rx: 0, ry: 0, immunityTicks: 0 });
    if (state.snowball) state.snowball.athletes[p.id].invulnerableUntil = 0;
  }
  session.restore(checkpoint);
  session.setParticipants(state.players.map(p => ({ id: p.id, playerId: p.id, team: p.team })));
  session.drainEvents();
  return ids;
}

export function scriptConcealment(session: CryptballSession, publish: (events: CryptballEvent[]) => void = () => {}) {
  function step(commands: Record<string, CommandFrame> = {}) {
    session.stepParticipants(commands);
    const events = session.drainEvents();
    publish(events);
    return events;
  }

  function move(id: string, target: Point) {
    for (let elapsed = 0; elapsed < 200; elapsed++) {
      const p = session.observe().players.find(player => player.id === id)!;
      const dx = target[0] * F - p.x, dy = target[1] * F - p.y;
      if (Math.hypot(dx, dy) < 1.7 * F) return;
      const magnitude = Math.max(Math.abs(dx), Math.abs(dy));
      step({ [id]: { moveX: dx / magnitude, moveY: dy / magnitude } });
    }
    const player = session.observe().players.find(p => p.id === id)!;
    throw Error(`Seat ${id} at ${player.x / F},${player.y / F} did not reach ${target}`);
  }

  function fireAt(shooter: string, point: Point, charge = 0,
    stop?: (event: CryptballEvent) => boolean) {
    const p = session.observe().players.find(player => player.id === shooter)!;
    const aim = aimHeading(point[0] * F - p.x, point[1] * F - p.y);
    const events = step({ [shooter]: { strikePressed: true, strikeHeld: true, aim } });
    for (let n = 0; n < charge; n++) events.push(...step({ [shooter]: { strikeHeld: true, aim } }));
    events.push(...step({ [shooter]: { strikeReleased: true, aim } }));
    for (let n = 0; n < 55 && !events.some(event => stop?.(event)); n++) events.push(...step());
    return events;
  }

  return { step, move, fireAt };
}
