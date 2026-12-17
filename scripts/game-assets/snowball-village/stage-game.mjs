// Stage game assets from the accepted MST-202 conversion, without source archives.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const fixture = new URL("../../../apps/cryptball/tests/village-art/assets/", import.meta.url);
const destination = new URL("../../../apps/cryptball/public/assets/snowball-village/", import.meta.url);
const source = JSON.parse(await readFile(new URL("manifest.json", fixture), "utf8"));
const modelIds = ["wall", "window", "door-trim", "floor", "roof", "chimney", "log"];
const classic = {
  plaster: "sRGB-98547ca83888307e",
  wood: "sRGB-a59f410b07a9bc5f",
  tiles: "sRGB-acf388ebd1a97346",
  brick: "sRGB-5515f57e61767838",
};
const models = Object.fromEntries(modelIds.map(id => [id, source.assets[id]]));
const textures = Object.fromEntries([...new Set(Object.values(models).flatMap(model => model.textures)
  .map(path => path.split("/").at(-1).replace(".webp", "")))].sort()
  .map(id => [id, { colorSpace: source.textures[id].colorSpace, ...source.textures[id].profiles.mobile }]));

async function stage(path, sha256) {
  const bytes = await readFile(new URL(path, fixture));
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`Unverified fixture asset ${path}`);
  const target = new URL(path, destination);
  await mkdir(new URL("./", target), { recursive: true });
  await writeFile(target, bytes);
}

for (const model of Object.values(models)) await stage(model.uri, model.sha256);
for (const [id, entry] of Object.entries(textures)) await stage(`mobile/textures/${id}.webp`, entry.sha256);
await writeFile(new URL("manifest.json", destination), JSON.stringify({
  version: 1,
  source: "MST-202 final calibration fixture",
  licenses: source.licenses,
  textureProfile: "mobile",
  models,
  textures,
}, null, 2) + "\n");
await writeFile(new URL("classic.json", destination), JSON.stringify(
  Object.fromEntries(Object.entries(classic).map(([id, hash]) => [id, `mobile/textures/${hash}.webp`])),
  null, 2,
) + "\n");
