import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { BUILD } from "../apps/cryptball/build-identity.ts";

const client = new URL("../.local-game-tests/cryptball/assets/", import.meta.url);
const chunks = (await readdir(client)).filter((file) => file.endsWith(".js"));
const clientSources = await Promise.all(chunks.map((file) => readFile(new URL(file, client), "utf8")));
const server = await readFile(new URL("../dist/cryptball-server/main.mjs", import.meta.url), "utf8");

for (const [name, sources] of [["Client", clientSources], ["Server", [server]]]) {
  const identities = new Set(sources.flatMap((source) => source.match(/\bcryptball-v\d+-[a-f0-9]{24}\b/g) ?? []));
  assert.deepEqual([...identities], [BUILD], `${name} bundle must contain the generated authority ID`);
}
console.log(`Cryptball client and server agree on ${BUILD}`);
