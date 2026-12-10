import type { CommandOrigin } from "../../contract";

export interface SnowballAthlete {
  health: number;
  hits: number;
  phase: "ready" | "empty" | "gather" | "charge" | "throw";
  actionStart: number;
  actionEnd: number;
  heading: number;
  ducking: boolean;
  primaryHeld: boolean;
  invulnerableUntil: number;
  eliminatedTick: number | null;
  eliminatedBy?: string;
  sequence: number;
  charge: number;
  releaseHeight: number;
  origin?: CommandOrigin;
  targetId: string | null;
  retargetTick: number;
}

export interface SnowballShot {
  ownerId: string;
  sequence: number;
  spawnTick: number;
  expiresTick: number;
  launchX?: number;
  launchY?: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
}

export interface SnowballPlacement {
  playerId: string;
  place: number;
  health: number;
  hits: number;
}

export interface SnowballState {
  activeIds: string[];
  tieOrder: string[];
  athletes: Record<string, SnowballAthlete>;
  shots: SnowballShot[];
  winnerId: string | null;
  placements: SnowballPlacement[];
  finishReason: "survivor" | "simultaneous" | "timeout" | null;
  tiebreakReason: "health" | "hits" | "seed" | null;
  clock: number;
}
