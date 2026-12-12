import { actionPhase } from "@onepage/game-simulation/action-timeline";
import type { Observation, Player } from "./contract";
import { resolveCourtAction } from "./court-intent";
import type { MoveContext, MoveSlot } from "./move-model";
import { passReceiver } from "../sim/modes/crypt-dodge";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { guardianHeldOrb, guardianPassTarget } from "../sim/modes/crypt-guardian/ball";
import { reviveTarget } from "../sim/modes/crypt-guardian/damage";
import { GUARDIAN_RULES } from "../sim/modes/crypt-guardian/spec";
import { HOCKEY } from "../sim/modes/cryptcheck/spec";
import { RULES } from "../sim/rules";
import { TUNING } from "../sim/spec";

type Availability = Pick<MoveSlot, "state" | "status" | "fill">;
type Binding = readonly [key: string, tip: string];
type Slot = (id: string, icon: MoveSlot["icon"], name: string, availability: Availability,
  keyboard: Binding, touch: Binding) => MoveSlot;

const ready: Availability = { state: "ready", status: "Ready" };
const recover: Availability = { state: "cooldown", status: "Recover" };
const active = (status: string): Availability => ({ state: "active", status });
const blocked = (status: string): Availability => ({ state: "blocked", status });
const timer = (ticks: number, duration: number) => ({
  status: `${(Math.ceil(10 * ticks / RULES.hz) / 10).toFixed(1)}s`,
  fill: Math.min(1, ticks / duration),
});
const cooldown = (ticks: number, duration: number): Availability => ({ state: "cooldown", ...timer(ticks, duration) });

function progress(ticks: number, cap: number): Availability {
  const fill = Math.max(0, Math.min(1, ticks / cap));
  return { state: "active", status: `${Math.floor(fill * 100)}%`, fill };
}

function swingAvailability(player: Player, kind: "strike" | "pass", other: Availability) {
  if (!player.action) return other;
  const phase = actionPhase(player.action).phase;
  if (phase === "done") return other;
  if (phase === "recover" || player.action.kind !== kind) return recover;
  return active(kind === "pass" ? "Passing" : "Swing");
}

interface CourtActions {
  primary: Availability;
  pass: Availability;
  defense: Availability;
  dash: Availability;
  switch: Availability;
  check?: Availability;
}

function sharedActions(state: Observation, player: Player): CourtActions {
  // Absolute deadlines are tested after the simulation advances the tick.
  // Dash cooldown instead counts down at the end of each command.
  const nextTick = state.tick + 1;
  const skater = state.hockey?.skaters[player.id];
  const checking = skater?.check && (skater.check.elapsed >= HOCKEY.checkTell + HOCKEY.checkActive
    ? recover : active("Checking"));
  const checkLock = checking?.state === "active" ? blocked("Checking") : checking;
  const switchLock = skater?.downTicks ? blocked("Down") : checkLock;
  const locked = switchLock ?? (player.staggerTicks ? recover : undefined);
  const swingLock = player.slideTicks || player.slideRecovery || player.dashTicks ? recover : ready;
  const moveLock = player.slideRecovery || player.action || nextTick < player.actionReady ? recover : ready;
  return {
    primary: locked ?? swingAvailability(player, "strike", player.charging
      ? progress(player.chargeTicks, RULES.chargeCap) : swingLock),
    pass: locked ?? swingAvailability(player, "pass", swingLock),
    defense: locked ?? (player.slideTicks ? active("Active")
      : nextTick < player.slideReady ? cooldown(player.slideReady - nextTick, TUNING.slideReuse)
      : player.dashTicks ? recover : moveLock),
    dash: locked ?? (player.dashTicks ? active("Active")
      : player.dashCooldown ? cooldown(player.dashCooldown, RULES.dashReuse)
      : player.slideTicks ? recover : moveLock),
    switch: switchLock ?? ready,
    check: skater ? (checking ?? locked ?? (player.charging ? blocked("Charging")
      : player.slideTicks || player.dashTicks ? recover : moveLock)) : undefined,
  };
}

function dodgeActions(state: Observation, player: Player, rearm: boolean): CourtActions & { held: boolean } {
  const dodge = state.dodge!;
  const athlete = dodge.athletes[player.id];
  const held = dodge.balls.some(ball => !ball.retired && ball.mode.state === "held" && ball.mode.holderId === player.id);
  const down = !athlete.lives ? blocked("Out") : state.tick + 1 < athlete.downUntil ? blocked("Down") : undefined;
  const locked = down ?? (player.staggerTicks ? recover : undefined);
  const sliding = !!(player.slideTicks || player.slideRecovery);
  const throwLock = dodge.subphase === "settling" ? blocked("Time up")
    : athlete.needsRelease ? blocked("Release") : undefined;
  const freshPress = rearm || athlete.primaryHeld ? blocked("Release") : ready;
  const catching = athlete.catchKind === "standing"
    && state.tick + 1 < athlete.catchStart + DODGE.catchTell + DODGE.catchActive;

  return {
    held,
    primary: locked ?? (sliding ? recover
      : athlete.pendingThrow ? progress(athlete.pendingThrow.charge, DODGE.chargeTicks)
      : held ? (throwLock ?? (player.charging ? progress(player.chargeTicks, DODGE.chargeTicks) : freshPress))
      : catching ? active("Catch") : state.tick + 1 < athlete.catchReady ? recover : freshPress),
    pass: locked ?? (!held ? blocked("No ball") : throwLock ?? (sliding || athlete.pendingThrow ? recover
      : passReceiver(state, player, player.heading) ? ready : blocked("No ally"))),
    defense: locked ?? (player.slideTicks ? active("Diving")
      : state.tick + 1 < player.slideReady ? cooldown(player.slideReady - state.tick - 1, DODGE.diveReuse)
      : player.slideRecovery ? recover : ready),
    dash: locked ?? (player.dashTicks ? active("Active") : player.dashCooldown ? cooldown(player.dashCooldown, RULES.dashReuse)
      : sliding ? recover : ready),
    switch: sliding ? recover : ready,
  };
}

function dodgeSlots(state: Observation, player: Player, context: MoveContext, slot: Slot, side: string) {
  const a = dodgeActions(state, player, context.rearm);
  const athlete = state.dodge!.athletes[player.id];
  // Fire is awarded when the ball leaves the hand, after the throw windup.
  const nextTick = state.tick + 1;
  const windup = nextTick <= athlete.passAssistUntil ? DODGE.assistedTell : DODGE.throwTell;
  const release = athlete.pendingThrow?.releaseTick ?? nextTick + windup;
  const remaining = athlete.fireReturnUntil - release;
  const fire = a.held && remaining > 0;
  const primary = slot("primary", fire ? "fire" : a.held ? "throw" : "catch", fire ? "Fire" : a.held ? "Throw" : "Catch",
    fire && a.primary.state === "ready" ? { ...ready, ...timer(remaining, DODGE.fireReturnTicks) } : a.primary,
    ["J", "Press J or either mouse button to catch. Hold J or left mouse and release to throw."],
    [a.held ? "Hold" : "Tap", `Touch the ${side} half to catch. While carrying, hold there, drag to aim and release to throw.`]);
  primary.tip += " After a catch, release while Fire is lit for an uncatchable return.";
  return [
    primary,
    slot("pass", "pass", "Pass", a.pass,
      ["K", "Press K, middle-click or right-click while carrying to pass to an empty-handed teammate."],
      ["Tap", `While carrying, tap the ${side} half or an ally ring to pass to an empty-handed teammate.`]),
    slot("defense", "dive", "Dive", a.defense,
      ["Shift", "Press Shift or I to dive. Face the incoming ball to attempt a catch. Diving drops a carried ball."],
      ["Flick", `Flick the ${side} half to dive and try to catch an incoming ball. Diving drops a carried ball.`]),
    dashSlot(slot, "Dash", a.dash),
    switchSlot(context, slot, a.switch, a.held),
  ];
}

function guardianSlots(state: Observation, player: Player, context: MoveContext, slot: Slot, side: string) {
  const a = sharedActions(state, player);
  const guardian = state.guardian!;
  const athlete = guardian.athletes[player.id];
  const held = !!guardianHeldOrb(state, player.id);
  const ally = held ? undefined : reviveTarget(state, player);
  const channel = ally && guardian.athletes[ally.id];
  const reviving = channel?.reviveBy === player.id ? channel : undefined;
  const unavailable = athlete.status === "active" ? undefined : blocked(athlete.status === "down" ? "Down" : "Out");
  const primary = unavailable ?? (held ? a.primary
    : context.device === "touch" && ally ? blocked("Revive")
    : state.tick + 1 < athlete.catchUntil ? active("Catch")
    : state.tick + 1 < athlete.catchReady ? recover : ready);
  const utility = unavailable ?? (held
    ? a.pass.state !== "ready" || guardianPassTarget(state, player) ? a.pass : blocked("No ally")
    : reviving ? progress(reviving.reviveTicks, GUARDIAN_RULES.reviveTicks)
    : ally ? player.staggerTicks ? recover : ready : blocked("Get near"));
  return [
    slot("primary", held ? "throw" : "catch", held ? "Throw" : "Catch", primary,
      ["J", "Tap J or left-click to catch while empty-handed. Hold J or left mouse and release to throw a carried orb."],
      ["Hold", `Hold the ${side} half to catch empty-handed. While carrying, hold there, drag to aim and release to throw.`]),
    slot("pass", held ? "pass" : "revive", held ? "Pass" : "Revive", utility,
      ["K", "Press K, middle-click or right-click to pass a carried orb. Empty-handed, hold K, middle or right mouse near a downed ally to revive them."],
      [held ? "Tap" : "Hold", `Tap the ${side} half or an ally ring to pass while carrying. Empty-handed, hold the ${side} half near a downed ally to revive them.`]),
    slot("defense", "dive", "Evade", unavailable ?? (reviving ? blocked("Reviving") : a.defense),
      ["Shift", "Press Shift or I to evade. Right-click also evades when empty-handed and away from downed allies."],
      ["Flick", `Flick the ${side} half to evade. An empty-handed tap also evades away from downed allies.`]),
    dashSlot(slot, "Dash", unavailable ?? (reviving ? blocked("Reviving") : a.dash)),
    switchSlot(context, slot, a.switch, held),
  ];
}

function dashSlot(slot: Slot, name: string, a: Availability, kick = false) {
  const direction = " Aim or steer first to choose a direction.";
  return slot("dash", "dash", name, a,
    ["Space", `Press Space or L to burst.${direction}${kick ? " Sprinting pushes a carried ball loose." : ""}`],
    ["Drag", `Lift the movement thumb, touch near its starting ring again and drag quickly to burst.${kick ? " Sprinting pushes a carried ball loose." : ""}`]);
}

function switchSlot(context: MoveContext, slot: Slot, a: Availability, contextualPass: boolean) {
  const passTakesPriority = context.device === "touch" && contextualPass;
  const availability = !context.canSwitch ? blocked("No ally")
    : a.state !== "ready" ? a : passTakesPriority ? blocked("Pass") : ready;
  return slot("switch", "switch", "Switch", availability,
    ["Q", "Press Q to control an eligible teammate."],
    ["Tap", "Tap an eligible ally’s ring to switch control. If the tap is a contextual pass, it passes instead."]);
}

type FieldSport = "cryptball" | "cryptkick" | "cryptcheck" | "rift-volley";
const fieldGuides: Record<FieldSport, {
  primary: string;
  action: string;
  pass: string;
  passTip: string;
  defense: string;
  defenseTip: string;
  touchDefense: string;
  dash: string;
}> = {
  cryptball: {
    primary: "Strike", action: "strike the orb", pass: "Pass", dash: "Dash",
    passTip: "pass when the orb is in reach",
    defense: "Slide", defenseTip: "Slide to block. Right-click slides when the orb is out of reach.",
    touchDefense: "Flick to block, or tap when the orb is out of reach.",
  },
  cryptkick: {
    primary: "Kick", action: "shoot", pass: "Pass", dash: "Sprint",
    passTip: "pass while carrying",
    defense: "Tackle", defenseTip: "Slide to tackle and knock the ball loose. Right-click tackles off the ball.",
    touchDefense: "Flick to tackle, or tap when you’re off the ball.",
  },
  cryptcheck: {
    primary: "Shoot", action: "shoot a wrist shot or charge fully for a slapshot", pass: "Pass", dash: "Burst",
    passTip: "push-pass while carrying the puck",
    defense: "Poke", defenseTip: "Poke at the puck in front of you. Right-click pokes off the puck.",
    touchDefense: "Tap without the puck to poke. A flick body-checks.",
  },
  "rift-volley": {
    primary: "Attack", action: "attack the ball", pass: "Set", dash: "Dash",
    passTip: "set a reachable ball, including a low ball that is still rising",
    defense: "Dig", defenseTip: "Dig a low ball. Right-click also digs a low falling ball in reach.",
    touchDefense: "Flick to dig, or tap to dig a low falling ball in reach.",
  },
};

function fieldSlots(sport: FieldSport, state: Observation, player: Player, context: MoveContext, slot: Slot, side: string) {
  const guide = fieldGuides[sport];
  const a = sharedActions(state, player);
  const serving = !!state.volley?.serving;
  const server = serving && state.players.find(p => p.team === state.volley!.serveTeam)?.id === player.id;
  const waiting = serving && !server ? blocked("Serving") : undefined;
  const primaryTip = sport === "rift-volley" ? "serve or attack the ball" : guide.action;
  const passAction = sport === "rift-volley" ? "set in a rally or serve as the server" : "pass";
  const touchPoke = sport === "cryptcheck" && context.device === "touch" && state.possessionId === player.id;
  const tap = context.device === "touch" ? resolveCourtAction(state, "contextual").press : undefined;
  const touchPassLock = server ? "Serve" : sport === "cryptcheck" ? "No puck"
    : sport === "cryptkick" ? "No ball" : "No pass";
  const keeperDive = player.role === "keeper" && (sport === "cryptball" || sport === "cryptkick");
  return [
    slot("primary", "strike", server ? "Serve" : guide.primary, a.primary.state === "ready" && waiting ? waiting : a.primary,
      ["J", `Tap or hold J or left mouse and release to ${primaryTip}.`],
      [server && tap?.strikePressed ? "Tap" : "Hold", `Hold the ${side} half, drag to aim and release to ${primaryTip}.${sport === "rift-volley" ? " Tap also serves when in reach." : ""}`]),
    slot("pass", "pass", guide.pass,
      a.pass.state === "ready" ? waiting ?? (tap && !tap.pass ? blocked(touchPassLock) : a.pass) : a.pass,
      ["K", `Press K or middle-click to ${passAction}. Right-click to ${guide.passTip}.${sport === "rift-volley" ? " Right-click also serves when in reach." : ""}`],
      ["Tap", `Tap the ${side} half to ${guide.passTip}.`]),
    slot("defense", keeperDive ? "dive" : sport === "cryptcheck" ? "poke" : "slide", keeperDive ? "Dive" : guide.defense,
      touchPoke && a.defense.state === "ready" ? blocked("Has puck") : a.defense,
      ["Shift", `Press Shift or I. ${keeperDive ? "Dive across the goal to block." : guide.defenseTip}`],
      [sport === "cryptcheck" ? "Tap" : "Flick", `Use the ${side} half. ${keeperDive ? "Flick to dive across the goal." : guide.touchDefense}`]),
    ...(sport === "cryptcheck" ? [slot("check", "check", "Check", a.check ?? blocked("Wait"),
      ["E", "Press E to body-check an opponent. Starting the check releases a carried puck."],
      ["Flick", `Flick the ${side} half to body-check. Starting the check releases a carried puck.`])] : []),
    dashSlot(slot, guide.dash, a.dash, sport === "cryptkick"),
    switchSlot(context, slot, a.switch, !!tap?.pass),
  ];
}

/** Local move descriptors also feed the pause guide, where live HUD gates do not apply. */
export function courtMoves(state: Observation, context: MoveContext): MoveSlot[] {
  const sport = state.sportId;
  if (sport === "snowball" || sport === "snowball-teams") return [];
  const player = state.players.find(p => p.id === state.controlledId);
  if (!player) return [];
  const controller = state.controllers?.find(c => c.playerId === state.controlledId);
  const side = context.leftHanded ? "left" : "right";
  const slot: Slot = (id, icon, name, availability, keyboard, touch) => {
    const [key, tip] = context.device === "touch" ? touch : keyboard;
    if (id === "switch" && controller && availability.state === "ready") {
      if (!controller.canSwitch) availability = blocked("Locked");
      else if (controller.switchReady > state.tick + 1) availability = recover;
    }
    const move: MoveSlot = { id, icon, key, name, ...availability, tip };
    if (id === "primary" && (sport === "crypt-guardian" || sport === "crypt-dodge")) {
      move.guideName = "Catch / Throw";
      move.guideIcon = "catch";
      if (context.device === "touch" && sport === "crypt-dodge") move.guideKey = "Tap / Hold";
    } else if (id === "pass" && sport === "crypt-guardian") {
      move.guideName = "Pass / Revive";
      move.guideIcon = "revive";
      if (context.device === "touch") move.guideKey = "Tap / Hold";
    } else if (id === "primary" && sport === "rift-volley") {
      move.guideName = "Serve / Attack";
      if (context.device === "touch") move.guideKey = "Tap / Hold";
    }
    return move;
  };
  if (sport === "crypt-dodge") return dodgeSlots(state, player, context, slot, side);
  if (sport === "crypt-guardian") return guardianSlots(state, player, context, slot, side);
  return fieldSlots(sport, state, player, context, slot, side);
}
