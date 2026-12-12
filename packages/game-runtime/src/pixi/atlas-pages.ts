import { Assets, type Texture, type TextureSource } from "pixi.js";

type Sampling = "linear" | "nearest";

type PageEntry = {
  url: string;
  assetUrl: string;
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
const timedOut = new Set<string>();
let retryId = 0;

// Pixi memoizes in-flight requests and has no per-request abort. While a stale
// URL drains, retry with a distinct cache key so a late unload cannot evict it.
function assetKey(url: string) {
  if (!timedOut.has(url)) return url;
  const [path, fragment] = url.split(/#(.*)/s);
  return path + (path.includes("?") ? "&" : "?") + "atlasRetry=" + ++retryId
    + (fragment === undefined ? "" : "#" + fragment);
}

/** A point-in-time view for opt-in diagnostics. URLs and texture objects stay private. */
export function atlasPageStats() {
  let leases = 0;
  for (const page of pages.values()) leases += page.refs;
  return {
    atlasPages: pages.size, atlasLeases: leases, atlasPagesLoading: active,
    atlasPagesWaiting: waiting.length, atlasPagesUnloading: unloading.size,
  };
}

async function discardLatePage(entry: PageEntry, pending: Promise<Texture>) {
  const key = entry.assetUrl;
  const texture = await pending.catch(() => undefined);
  const group = texture?.source && sources.get(texture.source);
  if (group) {
    // A parser may share a source across distinct page URLs. Defer cleanup
    // until the last live alias releases it, keeping this key quarantined.
    group.entries.add(entry);
    return;
  }
  try {
    if (texture) await Assets.unload(key);
  } catch (error) {
    console.warn("Late atlas unload failed", error);
  } finally {
    timedOut.delete(key);
  }
}

async function loadPage(entry: PageEntry) {
  // Reserve the next freed slot for the oldest queued page.
  if (active === pageConcurrency) await new Promise<void>(resolve => waiting.push(resolve));
  else active++;
  try {
    if (!entry.refs) throw new Error(`Atlas page no longer leased: ${entry.url}`);
    const key = entry.assetUrl;
    const pending = Assets.load<Texture>(key);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut.add(key);
        void discardLatePage(entry, pending);
        reject(new Error(`Atlas page timed out: ${entry.url}`));
      }, 30_000);
    });
    try {
      return await Promise.race([pending, deadline]);
    } finally {
      clearTimeout(timer);
    }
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
    await Promise.all(Array.from(entries, async ({ assetUrl: url }) => {
      try {
        await Assets.unload(url);
      } catch (error) {
        console.warn(`Could not unload atlas page: ${url}`, error);
      } finally {
        timedOut.delete(url);
      }
    }));
    for (const { url } of entries) if (unloading.get(url) === done) unloading.delete(url);
  });
  for (const entry of entries) {
    if (pages.get(entry.url) !== entry) continue;
    pages.delete(entry.url);
    unloading.set(entry.url, done);
  }
}

export function leaseAtlasPage(url: string, sampling: Sampling): PageLease {
  let current = pages.get(url);
  if (!current) {
    const entry: PageEntry = {
      url,
      assetUrl: assetKey(url),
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
