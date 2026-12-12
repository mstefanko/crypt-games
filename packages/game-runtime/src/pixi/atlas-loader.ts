import type { SpriteAtlasMetadata, SpriteClipMetadata } from "@onepage/asset-library/sprite-atlas";
import { Rectangle, Texture } from "pixi.js";
import { leaseAtlasPage, type PageLease } from "./atlas-pages";

export interface AtlasFrame {
  pageId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  originalSize?: { width: number; height: number };
  trim?: { x: number; y: number };
  pivot?: { x: number; y: number };
  duration?: number;
  direction?: number;
  mirrorable?: boolean;
  markers?: readonly string[];
  anchors?: {
    hand?: { x: number; y: number };
    weaponTip?: { x: number; y: number };
  };
}
export interface AtlasManifest extends SpriteAtlasMetadata {
  pages: Record<string, string>;
  frames: Record<string, AtlasFrame>;
  sampling?: "nearest" | "linear";
  clips?: Record<string, string[]>;
}
export interface PhaseClip {
  metadata?: SpriteClipMetadata;
  frames: readonly {
    texture: Texture;
    duration?: number;
    pivot?: { x: number; y: number };
    trim?: { x: number; y: number };
    markers?: readonly string[];
    anchors?: {
      hand?: { x: number; y: number };
      weaponTip?: { x: number; y: number };
    };
  }[];
  mirrorable?: boolean;
}
type Attempt = { leases: PageLease[] };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function point(value: unknown): boolean {
  return record(value) && Number.isFinite(value.x) && Number.isFinite(value.y);
}

function groupFrames(manifest: AtlasManifest) {
  if (!record(manifest) || !record(manifest.pages) || !record(manifest.frames))
    throw new Error("Invalid atlas manifest");
  if (manifest.sampling !== undefined && manifest.sampling !== "nearest" && manifest.sampling !== "linear")
    throw new Error("Invalid atlas sampling");
  const groups = new Map<string, [string, AtlasFrame][]>();
  for (const [id, url] of Object.entries(manifest.pages)) {
    if (!id || typeof url !== "string" || !url.trim()) throw new Error(`Invalid atlas page: ${id}`);
    groups.set(id, []);
  }
  for (const [id, frame] of Object.entries(manifest.frames)) {
    if (!id || !record(frame)) throw new Error(`Invalid atlas frame: ${id}`);
    const group = groups.get(frame.pageId);
    if (!group) throw new Error(`Unknown atlas page for frame: ${id}`);
    if (![frame.x, frame.y, frame.width, frame.height].every(Number.isFinite) ||
        frame.x < 0 || frame.y < 0 || frame.width <= 0 || frame.height <= 0)
      throw new Error(`Invalid atlas rectangle: ${id}`);
    if (frame.duration !== undefined && (!Number.isFinite(frame.duration) || frame.duration <= 0))
      throw new Error(`Invalid atlas frame duration: ${id}`);
    if (frame.pivot !== undefined && !point(frame.pivot) || frame.trim !== undefined && !point(frame.trim))
      throw new Error(`Invalid atlas pivot or trim: ${id}`);
    if (frame.originalSize !== undefined && (!record(frame.originalSize) ||
        !Number.isFinite(frame.originalSize.width) || frame.originalSize.width <= 0 ||
        !Number.isFinite(frame.originalSize.height) || frame.originalSize.height <= 0))
      throw new Error(`Invalid atlas original size: ${id}`);
    if (frame.anchors !== undefined && (!record(frame.anchors) || !Object.values(frame.anchors).every(point)))
      throw new Error(`Invalid atlas anchors: ${id}`);
    if (frame.markers !== undefined && (!Array.isArray(frame.markers) || frame.markers.some(marker => typeof marker !== "string")))
      throw new Error(`Invalid atlas frame markers: ${id}`);
    group.push([id, frame]);
  }
  if (manifest.clips !== undefined && !record(manifest.clips)) throw new Error("Invalid atlas clips");
  for (const [id, frames] of Object.entries(manifest.clips ?? {})) {
    if (!id || !Array.isArray(frames) || !frames.length) throw new Error(`Invalid atlas clip: ${id}`);
    let duration = 0;
    for (const name of frames) {
      if (typeof name !== "string" || !Object.hasOwn(manifest.frames, name))
        throw new Error(`Unknown frame in atlas clip ${id}: ${name}`);
      duration += manifest.frames[name].duration ?? 1;
    }
    if (!Number.isFinite(duration)) throw new Error(`Invalid atlas clip duration: ${id}`);
  }
  if (manifest.clipMetadata !== undefined && !record(manifest.clipMetadata))
    throw new Error("Invalid atlas clip metadata");
  for (const [id, meta] of Object.entries(manifest.clipMetadata ?? {})) {
    if (!record(meta) || !Number.isFinite(meta.duration) || meta.duration <= 0)
      throw new Error(`Invalid atlas clip metadata duration: ${id}`);
    if (meta.markers !== undefined && (!record(meta.markers) ||
        !Number.isFinite(meta.markers.contact) || !Number.isFinite(meta.markers.activeEnd) ||
        Object.values(meta.markers).some(value => !Number.isFinite(value) || value < 0 || value > 1)))
      throw new Error(`Invalid atlas clip metadata markers: ${id}`);
  }
  return groups;
}

function release(leases: PageLease[]) {
  for (const lease of leases) lease.release();
  leases.length = 0;
}

/** Per-scene leases keep decoded pages alive until the last presenter releases them.
 * Frame textures are borrowed until the next successful load or dispose. Use
 * separate loaders when an old scene must remain visible during a transition.
 * A superseded candidate rejects with AbortError and never replaces the scene. */
export class AtlasLoader {
  private attempt?: Attempt;
  private loaded: Attempt = { leases: [] };
  private frames = new Map<string, Texture>();
  private adopted = new Map<string, Texture>();
  private warmTextures: Texture[] = [];
  private disposed = false;
  manifest?: AtlasManifest;

  /** A representative frame for each source used by the published atlas. */
  get pageTextures(): readonly Texture[] {
    return this.warmTextures;
  }

  async loadUrl(url: string, revision?: string): Promise<AtlasManifest> {
    const attempt = this.begin();
    try {
      const versioned = (address: URL) => {
        if (revision) address.searchParams.set("v", revision);
        return address.href;
      };
      const manifestUrl = new URL(url, document.baseURI);
      const response = await fetch(versioned(manifestUrl), { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`Atlas could not load: ${url}`);
      const manifest = (await response.json()) as AtlasManifest;
      if (!record(manifest) || !record(manifest.pages)) throw new Error("Invalid atlas manifest pages");
      manifest.pages = Object.fromEntries(
        Object.entries(manifest.pages).map(([id, page]) => {
          if (typeof page !== "string" || !page.trim()) throw new Error(`Invalid atlas page: ${id}`);
          return [id, versioned(new URL(page, manifestUrl))];
        }),
      );
      await this.stage(attempt, manifest);
      return manifest;
    } finally {
      this.finish(attempt);
    }
  }

  async load(manifest: AtlasManifest): Promise<void> {
    const attempt = this.begin();
    try {
      await this.stage(attempt, manifest);
    } finally {
      this.finish(attempt);
    }
  }

  private begin(): Attempt {
    if (this.disposed) throw new DOMException("Atlas disposed", "AbortError");
    // A new request supersedes the pending candidate and keeps the published leases.
    if (this.attempt) release(this.attempt.leases);
    const attempt = { leases: [] };
    this.attempt = attempt;
    return attempt;
  }

  private finish(attempt: Attempt) {
    if (this.attempt === attempt) this.attempt = undefined;
    if (this.loaded !== attempt) release(attempt.leases);
  }

  private async stage(attempt: Attempt, manifest: AtlasManifest) {
    if (this.attempt !== attempt) throw new DOMException("Atlas load cancelled", "AbortError");
    const groups = groupFrames(manifest);
    const frames = new Map<string, Texture>();
    const warmedSources = new Set<Texture["source"]>();
    const representatives: Texture[] = [];
    try {
      const pages = await Promise.all(Array.from(groups, async ([id, entries]) => {
        const lease = leaseAtlasPage(manifest.pages[id], manifest.sampling ?? "linear");
        attempt.leases.push(lease);
        const page = await lease.ready;
        if (this.attempt === attempt) {
          for (const [name, frame] of entries)
            if (!(frame.x + frame.width <= page.source.width && frame.y + frame.height <= page.source.height))
              throw new Error(`Atlas frame outside page ${id}: ${name}`);
        }
        return { page, entries };
      }));
      if (this.attempt !== attempt) throw new DOMException("Atlas load cancelled", "AbortError");
      for (const { page, entries } of pages) {
        for (const [name, rect] of entries) {
          const frame = new Texture({
            source: page.source,
            frame: new Rectangle(rect.x, rect.y, rect.width, rect.height),
          });
          frames.set(name, frame);
          if (!warmedSources.has(page.source)) {
            warmedSources.add(page.source);
            representatives.push(frame);
          }
        }
      }
    } catch (error) {
      for (const frame of frames.values()) frame.destroy();
      if (this.attempt !== attempt) throw new DOMException("Atlas load cancelled", "AbortError");
      throw error;
    }
    for (const frame of this.frames.values()) frame.destroy();
    for (const name of frames.keys()) {
      this.adopted.get(name)?.destroy();
      this.adopted.delete(name);
    }
    release(this.loaded.leases);
    this.loaded = attempt;
    this.frames = frames;
    this.warmTextures = representatives;
    this.manifest = manifest;
  }

  /** Adopt an externally owned atlas page, including legacy CPU-packed art.
   * Frame handles are owned here; the caller retains the page's lifetime. */
  adopt(
    page: Texture,
    frames: Readonly<Record<string, { x: number; y: number; width: number; height: number }>>,
  ) {
    if (this.disposed) return;
    for (const [name, f] of Object.entries(frames)) {
      this.adopted.get(name)?.destroy();
      this.adopted.set(name, new Texture({
        source: page.source,
        frame: new Rectangle(f.x, f.y, f.width, f.height),
      }));
    }
  }

  clip(id: string): PhaseClip {
    const manifest = this.manifest;
    const names = manifest?.clips && Object.hasOwn(manifest.clips, id) ? manifest.clips[id] : [];
    return {
      frames: names.map(name => ({ ...manifest!.frames[name], texture: this.texture(name) })),
      metadata: manifest?.clipMetadata?.[id] ?? manifest?.clipMetadata?.[id.replace(/:\d+$/, "")],
      mirrorable: false,
    };
  }

  texture(id: string) {
    return this.adopted.get(id) ?? this.frames.get(id) ?? Texture.EMPTY;
  }

  dispose() {
    this.disposed = true;
    if (this.attempt) this.finish(this.attempt);
    for (const frame of this.frames.values()) frame.destroy();
    for (const frame of this.adopted.values()) frame.destroy();
    this.frames.clear();
    this.adopted.clear();
    this.warmTextures = [];
    this.manifest = undefined;
    release(this.loaded.leases);
  }
}
