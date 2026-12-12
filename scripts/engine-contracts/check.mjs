import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import legacyExports from "./legacy-exports.json" with { type: "json" };

const root = fileURLToPath(new URL("../../", import.meta.url));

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

for (const [name, platform] of [["headless", "node"], ["canvas", "browser"], ["browser", "browser"]]) {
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

  for (const [path, input] of Object.entries(metafile.inputs)) {
    assert(!path.startsWith("apps/"), `${name} reaches app source ${path}`);
    if (name !== "browser") {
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

  console.log(`Checked ${name} bundle (${Object.keys(metafile.inputs).length} modules)`);
}
