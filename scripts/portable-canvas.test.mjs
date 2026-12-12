import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
    // Pin the whole consumer release, including the source digest and license.
    // Regenerate Crows, then update this pin from its checked-in engine.js.
    const released = "b8caaf52850042777b191261ed8b18b8c486106b9c4941a1d0c2ff216531b38d";
    assert.equal(createHash("sha256").update(output).digest("hex"), released,
      "Regenerate Courtyard Crows and update the portable Canvas release digest");
    if (process.env.COURTYARD_CROWS_ENGINE) {
      node([script, "--check", resolve(process.env.COURTYARD_CROWS_ENGINE)]);
    }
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
