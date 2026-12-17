import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import legacyExports from "./legacy-exports.json" with { type: "json" };

const root = fileURLToPath(new URL("../../", import.meta.url));
const isThreeDependency = path => /(?:^|\/)(?:three|game-runtime-three)(?:\/|$)/.test(path);

// This inventory pins every export target from the e93482e compatibility baseline.
for (const [directory, exports] of Object.entries(legacyExports)) {
  const location = new URL(`../../packages/${directory}/`, import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("package.json", location), "utf8"));
  const packageName = `@onepage/${directory}`;
  assert.equal(manifest.name, packageName);
  for (const [subpath, target] of Object.entries(exports)) {
    const specifier = `${packageName}${subpath.slice(1)}`;
    assert.equal(manifest.exports[subpath], target, `${specifier} changed its legacy export target`);
    const resolved = new URL(import.meta.resolve(specifier));
    assert.equal(resolved.href, new URL(target, location).href, `${specifier} resolved to the wrong file`);
    assert((await stat(resolved)).isFile(), `${specifier} must resolve to a file`);
  }
}

for (const [name, platform] of [
  ["headless", "node"], ["canvas", "browser"], ["browser", "browser"], ["three", "browser"],
]) {
  const { metafile, outputFiles } = await build({
    absWorkingDir: root,
    entryPoints: [`scripts/engine-contracts/${name}.ts`],
    platform,
    bundle: true,
    format: "esm",
    target: "es2022",
    metafile: true,
    write: false,
  });

  const paths = Object.keys(metafile.inputs);
  if (name === "three") {
    assert(paths.some(path => path.startsWith("node_modules/three/")), "The optional backend must use Three.js");
  }
  for (const [path, input] of Object.entries(metafile.inputs)) {
    assert(!path.startsWith("apps/"), `${name} reaches app source ${path}`);
    if (name === "three") {
      assert(path.startsWith("packages/game-runtime-three/") || path.startsWith("node_modules/three/") ||
        path === "scripts/engine-contracts/three.ts", `Three backend reaches ${path}`);
    } else {
      assert(!isThreeDependency(path), `${name} reaches the optional Three backend ${path}`);
    }
    if (name === "headless" || name === "canvas") {
      assert(!path.includes("node_modules/"), `${name} reaches third-party code ${path}`);
      for (const dependency of input.imports) {
        assert(!dependency.external, `${name} reaches external module ${dependency.path}`);
      }
    }
  }

  if (name === "headless") {
    assert.equal(typeof window, "undefined");
    assert.equal(typeof document, "undefined");
    const server = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
    assert.equal(server.tickDeadline.armDeadline(40, 2), 42);
  }

  console.log(`Checked ${name} bundle (${paths.length} modules)`);
}

// Trace Cryptball's entry graph, leaving only the match court and Vite asset imports external.
// The court edge must be dynamic. Every other path, including other lazy features, stays Three-free.
const courtEntry = resolve(root, "apps/cryptball/src/diorama/court");
const { metafile: client } = await build({
  absWorkingDir: root,
  entryPoints: ["apps/cryptball/src/main.ts"],
  platform: "browser",
  bundle: true,
  format: "esm",
  target: "es2022",
  external: ["*.css", "*?url"],
  metafile: true,
  write: false,
  plugins: [{
    name: "match-court-boundary",
    setup({ onResolve }) {
      onResolve({ filter: /(?:^|\/)court(?:\.ts)?$/ }, ({ path, kind, resolveDir }) => {
        if (resolve(resolveDir, path.replace(/\.ts$/, "")) !== courtEntry) return;
        assert.equal(kind, "dynamic-import", "The match court must use a dynamic import");
        return { path: courtEntry, external: true };
      });
    },
  }],
});
assert((await stat(courtEntry + ".ts")).isFile(), "The match court module must exist");
// Classic and 3D use the same projection math to keep input and overlays aligned.
const cameraMath = "packages/game-runtime-three/src/camera-basis.ts";
let courtImports = 0;
for (const [path, input] of Object.entries(client.inputs)) {
  if (path === cameraMath) {
    assert.equal(input.imports.length, 0, "Shared camera math must remain dependency-free");
    continue;
  }
  assert(!isThreeDependency(path), `The match court boundary was bypassed by ${path}`);
  for (const dependency of input.imports) {
    if (dependency.path === cameraMath && !dependency.external) continue;
    assert(!isThreeDependency(dependency.path), `The match court boundary was bypassed by ${dependency.path}`);
    if (dependency.path === courtEntry) courtImports++;
  }
}
assert(courtImports > 0, "Cryptball must reach the match court through a dynamic import");
console.log("Checked Cryptball's lazy match court boundary");
