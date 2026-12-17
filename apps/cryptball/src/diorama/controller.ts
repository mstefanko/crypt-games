import type { CompiledSnowballMap } from "../../sim/modes/snowball/maps";
import { boundedBackingScale } from "@onepage/game-runtime/presentation/camera-math";
import type { SportId } from "../contract";
import type { CourtFrame, CourtSurface, CourtView, CreateCourt } from "./types";

export type CourtPreference = "auto" | "classic" | "three";
export type CourtStatus = "classic" | "loading" | "three" | "unavailable" | "slow";

export function courtPreference(value: unknown): CourtPreference {
  return value === "classic" || value === "three" ? value : "auto";
}

export function courtView(
  camera: { inverse(x: number, y: number): { x: number; y: number } },
  width: number,
  height: number,
): CourtView {
  const origin = camera.inverse(0, 0);
  const end = camera.inverse(width, height);
  return { ...origin, width: end.x - origin.x, height: end.y - origin.y };
}

interface Attempt {
  canvas?: HTMLCanvasElement;
  surface?: CourtSurface;
  boosted?: boolean;
  originalResolution?: boolean;
  timer: ReturnType<typeof setTimeout>;
  abort: AbortController;
}

const STARTUP_TIMEOUT = 8000;
const WARM_FRAMES = 12;
const SLOW_FRAME_MS = 37;
const SLOW_SCORE_LIMIT = 45;

/** Owns the optional second context. The caller owns frame timing and Pixi. */
export class CourtController {
  private sport: SportId | null = null;
  private map?: CompiledSnowballMap;
  private preference: CourtPreference = "auto";
  private attempt?: Attempt;
  private pending?: Attempt;
  private disposed = false;
  private status: CourtStatus = "classic";
  private fallback?: "slow" | "unavailable";
  private warmFrames = 0;
  private previousSample?: number;
  private slowScore = 0;
  private lastDebt = -Infinity;
  private startupFrames = 0;
  private stableFrames = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly changed: (status: CourtStatus) => void,
    private readonly load: () => Promise<{ createCourt: CreateCourt }> = () => import("./court"),
  ) {
    canvas.dataset.courtRenderer = "classic";
  }

  get ready() { return !!this.attempt?.surface; }
  get loading() { return this.status === "loading"; }

  select(sport: SportId | null, preference: CourtPreference, map?: CompiledSnowballMap) {
    if (this.disposed || this.sport === sport && this.preference === preference && this.map === map) return;
    const reuse = this.sport === sport && this.map === map && preference !== "classic" &&
      this.preference !== "classic" && (this.status === "three" || this.status === "loading");
    if (preference !== this.preference) this.fallback = undefined;
    this.sport = sport;
    this.map = map;
    this.preference = preference;
    if (!reuse) {
      this.retire(sport && this.fallback ? this.fallback : "classic");
      this.start();
    }
  }

  retry() {
    if (this.status !== "unavailable" && this.status !== "slow") return;
    this.fallback = undefined;
    this.setStatus("classic");
    this.start();
  }

  beginWarmup() {
    this.startupFrames = this.stableFrames = 0;
  }

  /** Allow compilation to settle, but never leave a player at Get ready
   * indefinitely on a low-refresh display or a software adapter. */
  warmed(frameMs: number, force3D: boolean) {
    if (this.loading) return false;
    this.stableFrames = frameMs < 50 ? this.stableFrames + 1 : 0;
    if (this.stableFrames >= 6) return true;
    if (++this.startupFrames < 36) return false;
    if (!this.ready || force3D) return true;
    this.handleSlow();
    this.beginWarmup();
    return false;
  }

  /** The scheduler can pause before the sustained-frame watchdog has a
   * chance to run. Two recent debt pauses indicate a slow renderer. */
  noteDebt(now: number) {
    if (!this.ready) return;
    if (now - this.lastDebt < 12000) this.handleSlow();
    else this.lastDebt = now;
  }

  draw(frame: CourtFrame, view: CourtView, sampleTime?: number) {
    const attempt = this.attempt;
    if (!attempt?.surface || !attempt.canvas) return;
    if (this.sport !== frame.state.sportId ||
        this.map && frame.state.snowballMap?.digest !== this.map.identity.digest) {
      // A queued frame from the previous court may arrive during a switch.
      // Leave this surface ready for the first matching observation.
      attempt.canvas.remove();
      this.setStatus("classic");
      return;
    }
    const { canvas } = attempt;
    const { width, height, style } = this.canvas;
    // The viewport supplies the CSS size without a layout read. The camera
    // and pointer transform still use Pixi's logical size.
    const dpr = this.canvas.ownerDocument.defaultView?.devicePixelRatio || 1;
    const requestedScale = attempt.originalResolution ? 1 : Math.max(1,
      Math.min(2, parseFloat(style.width) * dpr / width, parseFloat(style.height) * dpr / height) || 1);
    const scale = boundedBackingScale(width, height, requestedScale, 1280, 960);
    const worldWidth = Math.round(width * scale);
    const worldHeight = Math.round(height * scale);
    attempt.boosted = worldWidth > width || worldHeight > height;
    const start = performance.now();
    try {
      attempt.surface.draw(frame, view, worldWidth, worldHeight);
    } catch {
      this.retire("unavailable");
      return;
    }
    // A renderer can report context loss during the draw itself.
    if (this.attempt !== attempt) return;
    if (canvas.style.width !== style.width) canvas.style.width = style.width;
    if (canvas.style.height !== style.height) canvas.style.height = style.height;
    if (!canvas.parentNode) this.canvas.after(canvas);
    this.setStatus("three");
    if (sampleTime === undefined) return;
    if (this.warmFrames < WARM_FRAMES) {
      this.warmFrames++;
      return;
    }
    const previous = this.previousSample;
    this.previousSample = sampleTime;
    if (previous === undefined) return;
    const slow = sampleTime - previous > SLOW_FRAME_MS || performance.now() - start > SLOW_FRAME_MS;
    this.slowScore = slow ? this.slowScore + 1 : Math.max(0, this.slowScore - 2);
    if (this.slowScore >= SLOW_SCORE_LIMIT) this.handleSlow();
  }

  private handleSlow() {
    if (!this.attempt?.boosted || this.attempt.originalResolution) {
      this.retire("slow");
      return;
    }
    this.attempt.originalResolution = true;
    this.warmFrames = 0;
    this.lastDebt = -Infinity;
    this.suspendMeasurement();
  }

  suspendMeasurement() {
    this.previousSample = undefined;
    this.slowScore = 0;
  }

  dispose() {
    this.disposed = true;
    this.retire("classic");
  }

  private start() {
    const sport = this.sport;
    if (this.disposed || !sport || this.preference === "classic" || this.pending || this.attempt ||
      this.status === "unavailable" || this.status === "slow") return;
    const attempt: Attempt = {
      timer: setTimeout(() => {
        if (this.attempt === attempt) this.retire("unavailable");
      }, STARTUP_TIMEOUT),
      abort: new AbortController(),
    };
    this.attempt = attempt;
    this.pending = attempt;
    this.setStatus("loading");
    void this.loadCourt(attempt, sport, this.map);
  }

  private async loadCourt(attempt: Attempt, sport: SportId, map?: CompiledSnowballMap) {
    try {
      const { createCourt } = await this.load();
      if (this.attempt !== attempt) return;
      const canvas = this.canvas.ownerDocument.createElement("canvas");
      attempt.canvas = canvas;
      canvas.dataset.diorama = "";
      canvas.setAttribute("aria-hidden", "true");
      canvas.addEventListener("webglcontextlost", () => {
        if (this.attempt === attempt) this.retire("unavailable");
      }, { signal: attempt.abort.signal });
      const surface = await createCourt(canvas, sport, attempt.abort.signal, map);
      if (this.attempt !== attempt) surface.dispose();
      else attempt.surface = surface;
    } catch {
      if (this.attempt === attempt) this.retire("unavailable");
    } finally {
      clearTimeout(attempt.timer);
      if (this.pending === attempt) {
        this.pending = undefined;
        this.start();
      }
    }
  }

  private retire(status: CourtStatus) {
    if (status === "slow" || status === "unavailable") this.fallback = status;
    const attempt = this.attempt;
    this.attempt = undefined;
    // Imports alone own no context. A cancelled factory must finish disposal
    // before the next factory is allowed to allocate another context.
    if (attempt && !attempt.canvas && this.pending === attempt) this.pending = undefined;
    attempt?.abort.abort();
    if (attempt) clearTimeout(attempt.timer);
    attempt?.canvas?.remove();
    this.warmFrames = 0;
    this.lastDebt = -Infinity;
    this.suspendMeasurement();
    this.setStatus(status);
    // Recovery remains local even if a failed renderer throws during cleanup.
    try { attempt?.surface?.dispose(); } catch {}
  }

  private setStatus(status: CourtStatus) {
    if (this.status === status) return;
    this.status = status;
    this.canvas.dataset.courtRenderer = status === "three" ? "three" : "classic";
    this.changed(status);
  }
}
