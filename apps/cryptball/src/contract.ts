import type { Controller, Observation as SimObservation } from "../sim/contract";

/** Compatibility export; game rules live in the headless simulation. */
export * from "../sim/contract";

export interface Observation extends SimObservation {
  /** Session observations carry detached controller clocks. Art fixtures may omit them. */
  controllers?: readonly Controller[];
  /** Drawing samples can be between simulation ticks or use an older confirmed pose. */
  snowballAges?: Readonly<Record<string, number>>;
  /** Local render context for rejecting old cues and reconciling the predicted fake. */
  snowballFakeView?: { key: string; prediction?: { origin: string; tick: number } };
}
