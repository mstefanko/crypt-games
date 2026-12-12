import type { Observation } from "./contract";
import type { MoveIcon } from "./move-icons";
import type { ControlDevice } from "./opening-guide";

export interface MoveSlot {
  id: string;
  icon: MoveIcon;
  key: string;
  name: string;
  /** All actions and bindings sharing this slot, even when one is inactive. */
  guideName?: string;
  guideKey?: string;
  guideIcon?: MoveIcon;
  state: "ready" | "active" | "cooldown" | "blocked";
  /** Short visible text, e.g. Ready, 0.7s, Hold, 78%, Snap. */
  status: string;
  /** Fraction filled, from zero to one. */
  fill?: number;
  /** Optional highlighted release band, in the same units as fill. */
  band?: readonly [number, number];
  /** One line of device-specific instructions for the expanded guide. */
  tip: string;
}

export interface MoveContext {
  device: ControlDevice;
  leftHanded: boolean;
  canSwitch: boolean;
  confirmed: Observation | null;
  crossing?: "vault" | "climb";
  fakeReady: boolean;
  recovering: boolean;
  rearm: boolean;
  moving: boolean;
}
