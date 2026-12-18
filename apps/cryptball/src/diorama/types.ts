import type { CompiledSnowballMap } from "../../sim/modes/snowball/maps";
import type { DioramaView } from "@onepage/game-runtime-three";
import type { Observation, CryptballEvent, SportId } from "../contract";
import type { SnowballSkin } from "../../protocol";
import type { WinterMotion } from "../animation";

export interface CourtActor {
  id: string;
  x: number; y: number; lift: number; // projected feet in art pixels before viewport
  heading: number; // game heading, 0..255
  clip: string; phase: number;
  winterMotion?: WinterMotion;
  snowballMap?: CompiledSnowballMap;
  color: number; skin?: SnowballSkin;
  alpha: number; flash: boolean;
  groundRing?: "normal" | "immune";
}
export interface CourtBall {
  id: string;
  x: number; y: number; lift: number; // projected ground and positive visual height
  radius: number; holderId: string | null;
  alpha: number;
}
export interface CourtFrame {
  state: Observation;
  tick: number;
  reduced: boolean;
  weatherSeconds?: number; // Ambient time excludes pauses and hidden tabs.
  events: readonly CryptballEvent[];
  actors: readonly CourtActor[];
  balls: readonly CourtBall[];
}
export type CourtView = DioramaView & { trial?: { mode: "orbit" | "chase" | "first"; yaw: number } };
export interface CourtSurface {
  draw(frame: CourtFrame, view: CourtView, width: number, height: number): void;
  dispose(): void;
}
export type CreateCourt = (canvas: HTMLCanvasElement, sport: SportId, signal?: AbortSignal, map?: CompiledSnowballMap) => Promise<CourtSurface>;
