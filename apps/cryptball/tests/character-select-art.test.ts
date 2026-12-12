import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { SNOWBALL_COLORS, SNOWBALL_UNIFORMS } from "../sim/snowball-colors";

it.each(["", "illustrated/"])("ships every playable Snowball skin and uniform in select/%s", folder => {
  const dir = new URL(`../public/assets/snowball/select/${folder}`, import.meta.url);
  const portraits = readdirSync(dir)
    .filter(name => name.endsWith(".png"));
  const expected = SNOWBALL_SKINS.flatMap(skin =>
    SNOWBALL_COLORS.map(team => `${skin}-${SNOWBALL_UNIFORMS[team].assetPrefix}.png`));
  expect(portraits.sort()).toEqual(expected.sort());
  if (folder) for (const name of portraits) {
    const png = readFileSync(new URL(name, dir));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([144, 192]);
  }
});
