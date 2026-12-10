import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { SNOWBALL_COLORS, SNOWBALL_UNIFORMS } from "../sim/snowball-colors";

it("ships a character-select portrait for every playable Snowball skin and uniform", () => {
  const portraits = readdirSync(new URL("../public/assets/snowball/select/", import.meta.url))
    .filter(name => name.endsWith(".png"));
  const expected = SNOWBALL_SKINS.flatMap(skin =>
    SNOWBALL_COLORS.map(team => `${skin}-${SNOWBALL_UNIFORMS[team].assetPrefix}.png`));
  expect(portraits.sort()).toEqual(expected.sort());
});
