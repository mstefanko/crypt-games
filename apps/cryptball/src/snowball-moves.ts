import { observedSnowballMap } from "./snowball-map-view";
import { snowballComboHeight, snowballComboOpen } from "../sim/modes/snowball/movement";
import {
  SNOWBALL_APEX_HEIGHT, SNOWBALL_CHARGE_TICKS, SNOWBALL_COMBO_CAP, SNOWBALL_DIVE_REUSE_TICKS,
} from "../sim/modes/snowball/spec";
import { RULES } from "../sim/rules";
import { isSnowballSport } from "../sim/sports-spec";
import type { Observation } from "./contract";
import type { MoveContext, MoveSlot } from "./move-model";
import { teamPackProgress } from "./new-mode-presentation";
import {
  snowballComboHand, snowballDiveAvailable, snowballInputState, snowballTraversalAction,
} from "./snowball-input";
import {
  inSnowballSnapBand, snowballChargeOnRelease, SNAP_CHARGE_FIRST, SNAP_CHARGE_LAST,
} from "./snowball-visuals";

type Availability = Pick<MoveSlot, "state" | "status" | "fill" | "band">;

const ready: Availability = { state: "ready", status: "Ready" };
const blocked = (status: string): Availability => ({ state: "blocked", status });
const active = (status: string): Availability => ({ state: "active", status });
const recover: Availability = { state: "cooldown", status: "Recover" };

export const snowBindings = {
  keyboard: {
    throw: "J", pack: "E", fake: "F", duck: "C", dive: "Space", slide: "R", jump: "Q",
    primaryTip: "Tap J or left-click to throw. Hold for power. Stop and tap E, J or left-click to pack.",
    fakeTip: "Press F while charging upright. Let go, wait for recovery, then press again.",
    duckTip: "Hold C to duck or throw low. Charge pauses while you duck.",
    diveTip: "Press Space, L, I or right-click",
    slideTip: "Press R or K",
    jumpTip: "Press Q or U",
  },
  gamepad: {
    throw: "RT", pack: "X", fake: "Y", duck: "LB", dive: "RB", slide: "LT", jump: "B",
    primaryTip: "Tap RT or A to throw. Hold for power. Stop and tap X, RT or A to pack.",
    fakeTip: "Press Y while charging upright. Let go, wait for recovery, then press again.",
    duckTip: "Hold LB to duck or throw low. Charge pauses while you duck.",
    diveTip: "Press RB",
    slideTip: "Press LT",
    jumpTip: "Press B",
  },
  touch: {
    throw: "Tap", pack: "Tap", fake: "Fake", duck: "Duck", dive: "Dive", slide: "Slide", jump: "Jump",
    primaryTip: "",
    fakeTip: "Tap Fake with a second thumb while charging upright. Let go, wait, then start a new throw.",
    duckTip: "Hold Duck to crouch or throw low. Charge pauses while you duck.",
    diveTip: "Tap Dive, Vault or Climb",
    slideTip: "Tap Slide",
    jumpTip: "Tap Jump",
  },
} satisfies Record<MoveContext["device"], Record<string, string>>;

const snapBand = [SNAP_CHARGE_FIRST / SNOWBALL_CHARGE_TICKS, SNAP_CHARGE_LAST / SNOWBALL_CHARGE_TICKS] as const;
const moveLockTicks = (readyTick: number, tick: number) => Math.max(0, readyTick - tick - 1);

export function snowMoveCooldown(readyTick: number, tick: number): string {
  // A command can use the move on the tick its lock expires.
  const remaining = moveLockTicks(readyTick, tick);
  return remaining ? (Math.ceil(remaining * 10 / RULES.hz) / 10).toFixed(1) + "s" : "";
}

function throwPower(charge: number, ducking: boolean, combo: boolean, apex: boolean): Availability {
  const cap = combo ? SNOWBALL_COMBO_CAP : SNOWBALL_CHARGE_TICKS;
  const release = Math.min(cap, ducking ? charge : snowballChargeOnRelease(charge));
  const fill = release / SNOWBALL_CHARGE_TICKS;
  const percent = Math.round(fill * 100) + "%";
  const standing = !combo && !ducking;
  const prefix = apex ? "Apex " : ducking ? "Low " :
    standing && inSnowballSnapBand(release) ? "Snap " : combo && release === cap ? "Max " : "";
  return { state: "active", status: prefix + percent, fill, ...(standing && { band: snapBand }) };
}

export function snowballMoves(raw: Observation, context: MoveContext): MoveSlot[] {
  if (!isSnowballSport(raw.sportId)) return [];
  const input = snowballInputState(raw);
  const { player } = input;
  if (!player) return [];

  const confirmed = context.confirmed;
  const known = confirmed && raw.sportId === confirmed.sportId && raw.controlledId === confirmed.controlledId &&
    raw.dodge?.round === confirmed.dodge?.round ? snowballInputState(confirmed) : undefined;
  const control = snowBindings[context.device];
  const primaryTip = context.device === "touch"
    ? `Drag on the ${context.leftHanded ? "left" : "right"} half to aim. Tap there to throw, or hold and release for power. When empty, stop and tap there to pack.`
    : control.primaryTip;
  const throwing = input.held;
  const traversal = player.traverse ?? known?.player?.traverse;
  const crossing = traversal ? snowballTraversalAction(traversal.id, observedSnowballMap(raw)) : context.crossing;
  const diveName = crossing === "vault" ? "Vault" : crossing === "climb" ? "Climb" : "Dive";
  const diveKey = context.device === "touch" ? diveName : control.dive;
  const unavailable = blocked("Wait");
  let primary = unavailable, fake = unavailable, duck = unavailable;
  let dive = unavailable, slide = unavailable, jump = unavailable;

  if (input.live && confirmed && known?.live) {
    const nextTick = raw.tick + 1;
    const down = (raw.dodge?.athletes[raw.controlledId]?.downUntil ?? 0) > nextTick ||
      (confirmed.dodge?.athletes[raw.controlledId]?.downUntil ?? 0) > nextTick;
    const stunned = player.staggerTicks > 1 || (known.player?.staggerTicks ?? 0) > 1;
    const groundBlock = input.down || known.down ? blocked("Down") :
      player.staggerTicks || known.player?.staggerTicks ? blocked("Stunned") :
        traversal ? blocked("Crossing") : undefined;
    const travelling = !!player.slideTicks;
    const movingLocked = travelling || !!player.slideRecovery;
    const combo = travelling && snowballComboOpen(player) && snowballComboHand(raw, confirmed, input);
    const apex = combo && snowballComboHeight(player) === SNOWBALL_APEX_HEIGHT;
    // The predicted hand can fill before the authoritative packing phase ends.
    const packing = input.packing ? raw : known.packing ? confirmed : undefined;

    if (groundBlock) primary = groundBlock;
    else if (input.committed) primary = active("Windup");
    else if (travelling && !combo) primary = blocked(throwing && !snowballComboOpen(player) ? "Closed" : "Wait");
    else if (movingLocked && !combo) primary = recover;
    else if (throwing && context.recovering) primary = recover;
    else if (packing && !combo) {
      const end = packing.snowball?.athletes[packing.controlledId]?.actionEnd ??
        packing.dodge?.athletes[packing.controlledId]?.packUntil ?? packing.tick;
      primary = { ...active("Packing"), fill: teamPackProgress(end, packing.tick) };
    // E and X are independent pack edges even while the throw gesture rearms.
    } else if (context.rearm && (throwing || context.device === "touch")) primary = blocked("Let go");
    else if (combo || (throwing === known.held && !known.interrupted)) {
      if (throwing) {
        primary = input.charging ? throwPower(player.chargeTicks, input.ducking, combo, apex) :
          input.ducking ? { ...ready, status: "Low" } :
            combo ? { ...ready, status: apex ? "Apex" : "Throw" } : { ...ready, band: snapBand };
      } else {
        primary = input.ducking ? blocked("Stand") : context.moving ? blocked("Stop") : ready;
      }
    }

    fake = context.fakeReady ? ready : groundBlock ?? (input.committed ? blocked("Windup") :
      movingLocked ? unavailable : context.recovering ? recover : context.rearm ? blocked("Let go") :
        !throwing ? blocked("No ball") : input.ducking ? blocked("Stand") :
          blocked(input.charging ? "Wait" : `Hold ${control.throw}`));
    duck = groundBlock ?? (travelling ? unavailable : player.slideRecovery ? recover :
      input.ducking ? active("Held") : ready);

    const timer = snowMoveCooldown(player.slideReady, raw.tick);
    if (timer) {
      const fill = Math.min(1, moveLockTicks(player.slideReady, raw.tick) / SNOWBALL_DIVE_REUSE_TICKS);
      const cooling: Availability = { state: "cooldown", status: timer, fill };
      const moving: Availability = { ...cooling, state: "active" };
      dive = travelling && !player.snowMove ? moving : cooling;
      slide = travelling && player.snowMove === "slide" ? moving : cooling;
      jump = travelling && (player.snowMove === "jump" || player.snowMove === "hop") ? moving : cooling;
    } else {
      dive = slide = jump = down ? blocked("Down") : stunned ? blocked("Stunned") :
        traversal ? blocked("Crossing") : input.committed ? blocked("Windup") :
          player.slideRecovery ? recover : snowballDiveAvailable(raw, input) ? ready : unavailable;
    }
  }

  const primaryName = throwing && primary.status !== "Packing" ? "Throw" : "Pack";
  return [
    { id: "primary", name: primaryName, icon: primaryName === "Throw" ? "throw" : "pack",
      guideName: "Throw / Pack", guideIcon: "throw",
      guideKey: control.throw === control.pack ? control.throw : `${control.throw} / ${control.pack}`,
      key: primaryName === "Throw" ? control.throw : control.pack, tip: primaryTip, ...primary },
    { id: "fake", name: "Fake", icon: "fake", key: control.fake, tip: control.fakeTip, ...fake },
    { id: "duck", name: "Duck", icon: "duck", key: control.duck, tip: control.duckTip, ...duck },
    { id: "dive", name: diveName, icon: "dive", key: diveKey, guideName: "Dive", guideKey: control.dive, ...dive,
      tip: `${control.diveTip} to dive. Aim for gold marks to vault or climb.` },
    { id: "slide", name: "Slide", icon: "slide", key: control.slide, ...slide,
      tip: `${control.slideTip} to slide. Release early during a slide or dive to throw low.` },
    { id: "jump", name: "Jump", icon: "jump", key: control.jump, ...jump,
      tip: `${control.jumpTip} to jump. Release at Apex to clear low cover.` },
  ];
}
