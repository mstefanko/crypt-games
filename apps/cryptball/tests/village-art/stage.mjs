import { build } from "esbuild";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { roster } from "./layout.mjs";

const dir = dirname(fileURLToPath(import.meta.url));
const site = resolve(process.argv[2]);
const village = join(site, "village");
const diorama = join(site, "games/cryptball/assets/diorama");
const { metafile } = await build({
  entryPoints: [join(dir, "fixture.mjs")], bundle: true, format: "esm", splitting: true,
  minify: true, outdir: village, metafile: true,
});
const threeChunk = Object.entries(metafile.outputs).find(([, data]) => data.entryPoint?.endsWith("/three-view.mjs"));
if (!threeChunk) throw Error("Expected split Three view chunk");
const threeEntry = "./" + relative(village, resolve(threeChunk[0]));
const preload = `<script>
  const query = new URLSearchParams(location.search);
  const preload = (href, rel = "preload", as = "fetch") => {
    const link = document.createElement("link");
    link.rel = rel;
    if (rel === "preload") link.as = as;
    if (as !== "image") link.crossOrigin = "anonymous";
    link.href = href;
    document.head.append(link);
  };
  window.villageFetches = new Map();
  let gzipStream = false;
  try { gzipStream = !!new DecompressionStream("gzip"); } catch {}
  const packed = query.get("rigs") !== "raw" && gzipStream;
  window.villagePackedRig = name => packed ? "./rigs/" + name + ".gz" : null;
  const fetchEarly = path => {
    const url = new URL(path, location.href).href;
    const pending = fetch(url);
    pending.catch(() => {});
    window.villageFetches.set(url, pending);
  };
  preload("../games/cryptball/assets/diorama/alpenglow.webp", "preload", "image");
  if (query.get("view") === "classic") {
    fetchEarly("./assets/classic.json");
    fetchEarly("./assets/classic.webp");
  } else {
    preload(${JSON.stringify(threeEntry)}, "modulepreload");
    const requested = query.get("profile");
    const profile = ["full", "mobile"].includes(requested) ? requested : innerWidth < 900 ? "mobile" : "full";
    window.villageManifest = fetch("./assets/manifest.json").then(response => {
      if (!response.ok) throw Error("Could not load village manifest");
      return response.json();
    });
    window.villageManifest.then(manifest => {
      for (const { uri } of Object.values(manifest.assets)) fetchEarly("./assets/" + uri);
      for (const { uri } of Object.values(manifest.textures)) fetchEarly("./assets/" + profile + "/" + uri);
    }, () => {});
    for (const skin of ${JSON.stringify(roster.map(({ skin }) => skin))}) {
      const name = skin + ".glb";
      fetchEarly(window.villagePackedRig(name) ?? "../games/cryptball/assets/diorama/" + name);
    }
  }
</script>`;
await mkdir(village, { recursive: true });
await cp(join(dir, "assets"), join(village, "assets"), { recursive: true });
await cp(join(dir, "fixture.css"), join(village, "fixture.css"));
const html = await readFile(join(dir, "index.html"), "utf8");
await writeFile(join(village, "index.html"), html.replace("<!-- fixture preloads -->", preload));

const rigDir = join(village, "rigs");
await mkdir(rigDir, { recursive: true });
await Promise.all(roster.map(async ({ skin }) => {
  const name = skin + ".glb";
  await writeFile(join(rigDir, name + ".gz"), gzipSync(await readFile(join(diorama, name)), { level: 9 }));
}));

const files = await readdir(village, { recursive: true, withFileTypes: true });
const compressible = files.filter(file => file.isFile() && /\.(?:glb|js|json|html|css)$/.test(file.name))
  .map(file => join(file.parentPath, file.name));
compressible.push(...roster.map(({ skin }) => join(diorama, skin + ".glb")));
await Promise.all(compressible.map(async path => {
  await writeFile(path + ".gz", gzipSync(await readFile(path), { level: 6 }));
}));
