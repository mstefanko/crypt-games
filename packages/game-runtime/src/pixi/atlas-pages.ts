import { Assets, type Texture, type TextureSource } from "pixi.js";

type Sampling = "linear" | "nearest";

type PageEntry = {
  url: string;
  refs: number;
  ready: Promise<Texture>;
  group?: SourceGroup;
};

type SourceGroup = {
  entries: Set<PageEntry>;
  sampling?: Sampling;
};

export type PageLease = {
  ready: Promise<Texture>;
  release(): void;
};

const pages = new Map<string, PageEntry>();
const unloading = new Map<string, Promise<void>>();
const sources = new WeakMap<TextureSource, SourceGroup>();
const pageConcurrency = 4;
const waiting: (() => void)[] = [];
let active = 0;

/** A point-in-time view for opt-in diagnostics. URLs and texture objects stay private. */
export function atlasPageStats() {
  let leases = 0;
  for (const page of pages.values()) leases += page.refs;
  return {
    atlasPages: pages.size, atlasLeases: leases, atlasPagesLoading: active,
    atlasPagesWaiting: waiting.length, atlasPagesUnloading: unloading.size,
  };
}

async function loadPage(entry: PageEntry) {
  // Reserve the next freed slot for the oldest queued page.
  if (active === pageConcurrency) await new Promise<void>(resolve => waiting.push(resolve));
  else active++;
  try {
    if (!entry.refs) throw new Error(`Atlas page no longer leased: ${entry.url}`);
    return await Assets.load<Texture>(entry.url);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

function retire(source: TextureSource, group: SourceGroup) {
  for (const entry of group.entries) if (entry.refs) return;
  sources.delete(source);
  unloadPages(group.entries);
}

function unloadPages(entries: ReadonlySet<PageEntry>) {
  // Publish the barrier before calling Pixi, which removes cache entries
  // and can finish destroying the old texture asynchronously.
  const done = Promise.resolve().then(async () => {
    await Promise.all(Array.from(entries, async ({ url }) => {
      try {
        await Assets.unload(url);
      } catch (error) {
        console.warn(`Could not unload atlas page: ${url}`, error);
      }
    }));
    for (const { url } of entries) unloading.delete(url);
  });
  for (const entry of entries) {
    pages.delete(entry.url);
    unloading.set(entry.url, done);
  }
}

export function leaseAtlasPage(url: string, sampling: Sampling): PageLease {
  let current = pages.get(url);
  if (!current) {
    const entry: PageEntry = {
      url,
      refs: 0,
      ready: Promise.resolve(unloading.get(url))
        .then(() => loadPage(entry))
        .then(texture => {
          if (!texture?.source) {
            unloadPages(new Set([entry]));
            throw new Error(`Atlas page did not load a texture: ${url}`);
          }
          let group = sources.get(texture.source);
          if (!group) {
            group = { entries: new Set() };
            sources.set(texture.source, group);
          }
          group.entries.add(entry);
          entry.group = group;
          if (!entry.refs) retire(texture.source, group);
          return texture;
        })
        .catch(error => {
          if (pages.get(url) === entry) pages.delete(url);
          throw error;
        }),
    };
    pages.set(url, entry);
    current = entry;
  }
  const entry = current;
  entry.refs++;
  let held = true;
  return {
    ready: entry.ready.then(texture => {
      if (!held) return texture;
      const group = entry.group!;
      if (group.sampling && group.sampling !== sampling)
        throw new Error(`Conflicting atlas sampling for page: ${url}`);
      if (!group.sampling) {
        texture.source.scaleMode = sampling;
        group.sampling = sampling;
      }
      return texture;
    }),
    release() {
      if (!held) return;
      held = false;
      entry.refs--;
      if (!entry.refs && entry.group)
        void entry.ready.then(texture => {
          // Another release may already have retired this exact entry.
          if (pages.get(url) === entry) retire(texture.source, entry.group!);
        });
    },
  };
}
