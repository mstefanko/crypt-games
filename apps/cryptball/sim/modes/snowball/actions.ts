import type { CommandFrame, Player } from "../../contract";
import { SNOWBALL_FAKE_RESET_TICKS } from "./spec";

export function isSnowballFakeCommand(c: CommandFrame) {
  return c.fake === true && !c.strikePressed && !c.strikeHeld && !c.strikeReleased &&
    !c.pack && !c.duckHeld && !c.slide && !c.skid && !c.jump && !c.cancel && !c.pass && !c.passHeld &&
    !c.dash && !c.special && !c.switch && !c.switchTarget && !c.guard && !c.check;
}

export function abandonSnowballCharge(p: Player, tick: number) {
  p.charging = false;
  p.chargeTicks = 0;
  delete p.chargeOrigin;
  p.actionReady = tick + SNOWBALL_FAKE_RESET_TICKS;
}
