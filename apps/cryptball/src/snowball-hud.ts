import { SNOWBALL_SPRINT_SPEED, snowballComboHeight, snowballComboOpen } from "../sim/modes/snowball/movement";
import { SNOWBALL_APEX_HEIGHT, SNOWBALL_CHARGE_TICKS, SNOWBALL_COMBO_CAP, SNOWBALL_THROW_TICKS } from "../sim/modes/snowball/spec";
import { RULES } from "../sim/rules";
import type { Graphics } from "@onepage/game-runtime/pixi";
import type { Observation, Player } from "./contract";
import { snowballComboHand, snowballInputState } from "./snowball-input";
import { inSnowballSnapBand, snowballChargeOnRelease, SNAP_CHARGE_FIRST, SNAP_CHARGE_LAST } from "./snowball-visuals";
import type { ViewportPoint, ViewportRect } from "./viewport";

const INK = 0x172339;
const GOLD = 0xffda69;
const LIGHT = 0xfff7c9;
const BADGE_WIDTH = 36;
const BADGE_HEIGHT = 23;
const BADGE_LIFTS = [0, 10, 20];
const BRACKET_SIDES = [-1, 1];
const BRACKET_WIDTHS = [5, 2];

export function snowballTravelAction(player: Pick<Player, "snowMove">) {
  return player.snowMove === "slide" ? "slide" : player.snowMove ? "jump" : "dodge";
}

export function snowballSprinting(raw: Observation) {
  const { player, live, interrupted, charging, committed, packing, ducking } = snowballInputState(raw);
  return !!(live && player && !interrupted && !charging && !committed && !packing && !ducking &&
    Math.hypot(player.vx, player.vy) > (RULES.runSpeed + SNOWBALL_SPRINT_SPEED) / 2);
}

export function snowballTravelHint(raw: Observation, confirmed: Observation, tap: string, rearm: boolean) {
  const input = snowballInputState(raw);
  const { player } = input;
  if (!player || !player.slideTicks || player.traverse) return;
  const action = snowballTravelAction(player);
  const label = action === "dodge" ? "DIVE" : action.toUpperCase();
  if (input.committed) return `${label} · THROWING`;
  if (!input.held) return label;
  if (!snowballComboOpen(player)) return `${label} · WINDOW CLOSED`;
  if (!snowballComboHand(raw, confirmed, input)) return label;
  if (rearm) return `${label} · LET GO`;
  const prompt = input.charging ? "RELEASE" : tap;
  if (snowballComboHeight(player) === SNOWBALL_APEX_HEIGHT) return `APEX · ${prompt} NOW`;
  const capped = input.charging && snowballChargeOnRelease(player.chargeTicks) >= SNOWBALL_COMBO_CAP;
  const lastChance = player.slideTicks <= SNOWBALL_THROW_TICKS + 4;
  return `${label} · ${prompt}${lastChance ? " · LAST CHANCE" : capped ? " · MAX" : ""}`;
}

export function winterLocalId(s: Observation, show: boolean) {
  if (!show || !s.players.some(p => p.id === s.controlledId)) return;
  const lives = s.snowball?.athletes[s.controlledId]?.health ?? s.dodge?.athletes[s.controlledId]?.lives;
  if (lives) return s.controlledId;
}

export type YouBadge = ViewportRect & { side?: number };

export function makeYouBadge(g: Graphics, side = 0) {
  g.clear();
  g.poly([0, 2, 2, 2, 2, 0, 34, 0, 34, 2, 36, 2, 36, 15, 34, 15, 34, 17, 2, 17, 2, 15, 0, 15]).fill(INK);
  g.poly([2, 3, 3, 3, 3, 2, 33, 2, 33, 3, 34, 3, 34, 14, 33, 14, 33, 15, 3, 15, 3, 14, 2, 14]).fill(GOLD);
  if (side) {
    // In a vertical formation the pointer faces the local player's shoulder.
    const edge = side === 1 ? 0 : BADGE_WIDTH;
    const step = (offset: number, y: number, width: number, color: number) =>
      g.rect(edge - side * offset - (side === 1 ? width : 0), y, width, 18 - 2 * y).fill(color);
    step(0, 4, 2, INK); step(2, 6, 2, INK); step(4, 8, 2, INK);
    step(-2, 5, 2, GOLD); step(0, 7, 2, GOLD);
  } else {
    g.rect(13, 17, 10, 2).rect(15, 19, 6, 2).rect(17, 21, 2, 2).fill(INK);
    g.rect(14, 15, 8, 2).rect(16, 17, 4, 2).fill(GOLD);
  }
  g.rect(3, 2, 30, 1).fill(LIGHT);
  // Pixel lettering keeps the shapes legible at overview scale.
  g.poly([6, 5, 8, 5, 8, 8, 10, 8, 10, 5, 12, 5, 12, 9, 10, 9, 10, 12, 8, 12, 8, 9, 6, 9]).fill(INK);
  g.poly([15, 5, 21, 5, 21, 6, 22, 6, 22, 11, 21, 11, 21, 12, 15, 12, 15, 11, 14, 11, 14, 6, 15, 6]).fill(INK);
  g.rect(16, 7, 4, 3).fill(GOLD);
  g.poly([24, 5, 26, 5, 26, 10, 28, 10, 28, 5, 30, 5, 30, 11, 29, 11, 29, 12, 25, 12, 25, 11, 24, 11]).fill(INK);
}

export function makeYouBrackets(g: Graphics) {
  for (const side of BRACKET_SIDES) {
    for (const width of BRACKET_WIDTHS) {
      g.moveTo(side * 17, -5).lineTo(side * 21, -5)
        .lineTo(side * 21, -3).lineTo(side * 23, -3)
        .lineTo(side * 23, 3).lineTo(side * 21, 3)
        .lineTo(side * 21, 5).lineTo(side * 17, 5)
        .stroke({ color: width === 5 ? INK : GOLD, width, join: "miter" });
    }
  }
}

export function youBadgeScale(viewScale: number) {
  return Math.max(.85, Math.min(1.6, 29 / (BADGE_WIDTH * viewScale)));
}

/** Prefer a centered pennant. In stacked Teams formations, point in
 * from the side instead of covering the teammate immediately behind us. */
export function placeYouBadge(
  out: YouBadge, foot: ViewportPoint, visibleFeet: readonly (ViewportPoint | undefined)[],
  safe: ViewportRect, exclusions: readonly ViewportRect[], scale: number, landingY?: number,
) {
  const right = safe.x + safe.width, bottom = safe.y + safe.height;
  if (foot.x < safe.x || foot.x > right || foot.y < safe.y || foot.y > bottom) return false;
  const width = BADGE_WIDTH * scale;
  const fits = (x: number, y: number, side: number) => {
    const height = (side ? 17 : BADGE_HEIGHT) * scale;
    const left = side === 1 ? x - 6 * scale : x;
    const end = side === -1 ? x + width + 6 * scale : x + width;
    if (left < safe.x || end > right || y < safe.y || y + height > bottom) return false;
    if (exclusions.some(r => left < r.x + r.width && end > r.x && y < r.y + r.height && y + height > r.y)) return false;
    if (visibleFeet.some(other => other && other !== foot &&
        left < other.x + 14 && end > other.x - 14 && y < other.y + 7 && y + height > other.y - 43)) return false;
    out.x = x;
    out.y = y;
    out.width = width;
    out.height = height;
    out.side = side;
    return true;
  };
  const x = Math.max(Math.ceil(safe.x), Math.min(Math.floor(right - width), Math.round(foot.x - width / 2)));
  if (Math.abs(x + width / 2 - foot.x) <= 9) {
    const bottomEdge = Math.min(foot.y - 39, (landingY ?? foot.y) - 9);
    for (const lift of BADGE_LIFTS)
      if (fits(x, Math.round(bottomEdge - BADGE_HEIGHT * scale - lift), 0)) return true;
  }
  const y = Math.round(foot.y - 24 - 8 * scale);
  const gap = 18 + 6 * scale;
  return fits(Math.floor(foot.x - gap - width), y, -1) || fits(Math.ceil(foot.x + gap), y, 1);
}

export function paintWinterCharge(g: Graphics, foot: ViewportPoint, charge: number, standing: boolean, accent: number) {
  const x = Math.round(foot.x) - 12, y = Math.round(foot.y) + 12;
  const track = 20;
  const release = snowballChargeOnRelease(charge);
  const active = standing && inSnowballSnapBand(release);
  g.rect(x, y, 24, 5).fill(INK);
  if (charge > 0)
    g.rect(x + 2, y + 2, Math.round(track * Math.min(1, charge / SNOWBALL_CHARGE_TICKS)), 1)
      .fill(charge >= SNOWBALL_CHARGE_TICKS ? GOLD : active ? 0x67dbef : accent);
  if (!standing) return;
  const notchStart = Math.round(track * (SNAP_CHARGE_FIRST - 1) / SNOWBALL_CHARGE_TICKS);
  const notchEnd = Math.round(track * SNAP_CHARGE_LAST / SNOWBALL_CHARGE_TICKS);
  const notch = x + 2 + notchStart, width = notchEnd - notchStart;
  g.rect(notch - 1, y - 2, width + 2, 3).rect(notch - 1, y + 4, width + 2, 3).fill(INK);
  g.rect(notch, y - 1, width, 1).rect(notch, y + 5, width, 1).fill(0x67dbef);
  if (active)
    g.rect(x + 26, y - 1, 5, 7).fill(INK)
      .rect(x + 27, y + 1, 3, 3).fill(0x67dbef)
      .rect(x + 28, y, 1, 5).fill(0xf4fdff);
}

/** Flat white ribbon with its blue underside offset by one raster pixel. */
export function paintSnapRibbon(g: Graphics, x: number, y: number, mx: number, my: number, tx: number, ty: number) {
  const length = Math.hypot(x - tx, y - ty);
  if (length < 1) return;
  const nx = (y - ty) / length, ny = (tx - x) / length;
  g.moveTo(tx, ty + 1).lineTo(Math.round(mx + nx), Math.round(my + ny + 2))
    .lineTo(Math.round(x + nx * 2), Math.round(y + ny * 2 + 2))
    .lineTo(Math.round(x - nx * 2), Math.round(y - ny * 2 + 2))
    .lineTo(Math.round(mx - nx), Math.round(my - ny + 1)).closePath().fill(0x5184ae);
  g.moveTo(tx, ty).lineTo(Math.round(mx + nx), Math.round(my + ny))
    .lineTo(Math.round(x + nx * 2), Math.round(y + ny * 2))
    .lineTo(Math.round(x - nx * 2), Math.round(y - ny * 2))
    .lineTo(Math.round(mx - nx), Math.round(my - ny)).closePath().fill(0xf4fdff);
}

export function paintSnapHand(g: Graphics, x: number, y: number, side: number) {
  x = Math.round(x);
  y = Math.round(y);
  g.rect(x - 2, y - 3, 4, 2).rect(x - 1 + side * 4, y - 6, 3, 2)
    .rect(x - 1 + side * 5, y + 1, 3, 1).fill(0x5184ae);
  g.rect(x - 2, y - 4, 4, 2).rect(x - 1 + side * 4, y - 7, 3, 2)
    .rect(x - 1 + side * 5, y, 3, 1).fill(0xf4fdff);
}
