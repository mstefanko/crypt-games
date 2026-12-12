import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("generates and verifies the same self-contained ESM outside the checkout", async () => {
  const directory = await mkdtemp(join(tmpdir(), "portable-canvas-"));
  const script = fileURLToPath(new URL("./portable-canvas.mjs", import.meta.url));
  const node = (args, options = {}) => execFileSync(process.execPath, args, { cwd: directory, ...options });
  try {
    node([script, "engine.mjs"]);
    node([script, "engine-again.mjs"]);
    const output = await readFile(join(directory, "engine.mjs"), "utf8");
    assert.equal(output, await readFile(join(directory, "engine-again.mjs"), "utf8"));
    node([script, "--check", "engine.mjs"]);
    node(["--input-type=module", "-e", `
      const engine = await import("./engine.mjs");
      if (typeof engine.drawSpriteClip !== "function") throw new Error("Missing Canvas entry point");
    `]);
    await writeFile(join(directory, "engine.mjs"), output + "// drift\n");
    const check = spawnSync(process.execPath, [script, "--check", "engine.mjs"], { cwd: directory, encoding: "utf8" });
    assert.equal(check.status, 1);
    assert.match(check.stderr, /Portable Canvas differs/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
