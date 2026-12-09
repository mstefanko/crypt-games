import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { TEAM_IDS, TEAMS } from "../sim/team-identities";

it("ships a character-select portrait for every playable Snowball skin and uniform", () => {
  const portraits = readdirSync(new URL("../public/assets/snowball/select/", import.meta.url))
    .filter(name => name.endsWith(".png"));
  const expected = SNOWBALL_SKINS.flatMap(skin =>
    TEAM_IDS.map(team => `${skin}-${TEAMS[team].assetPrefix}.png`));
  expect(portraits.sort()).toEqual(expected.sort());
});
