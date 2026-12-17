import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { compileSnowballMap, getSnowballMap, YARD_MAP } from "../sim/modes/snowball/maps";
import { placement, serializeSnowballCatalogue } from "../sim/modes/snowball/maps/catalogue";
import { YARD_DOCUMENT } from "../sim/modes/snowball/maps/documents";
import { LANTERN_LODGE_DOCUMENT } from "../sim/modes/snowball/maps/trial-documents";
import { SNOWBALL_CATALOGUE_VERSION, type SnowballCatalogueVersion } from "../sim/modes/snowball/maps/types";

// Keep released version pins when adding a new catalogue version.
const catalogueDigests: Readonly<Record<SnowballCatalogueVersion, string>> = {
  1: "5279ebaf361d1f074964c6487b181809f232d6f03d5e2025479173f6233aa95a",
  2: "1b69c6081c4763e33a7ea3e47f435d3bde8f70b955dcbfe813ccd33156a19ef3",
  3: "1bdd3213aa28655e48e5a4945c7b0f38f43d32971be4a2956eacad0e2765f3ff",
};

it.each([1, 2, SNOWBALL_CATALOGUE_VERSION] as const)("pins catalogue %i definitions and Yard collision order", version => {
  const digest = createHash("sha256").update(serializeSnowballCatalogue(version)).digest("hex");
  expect(digest).toBe(catalogueDigests[version]);
});

it("rejects a v2 piece reference in a v1 document", () => {
  expect(() => compileSnowballMap({ ...LANTERN_LODGE_DOCUMENT, catalogueVersion: 1 }))
    .toThrow("unknown catalogue piece");
});

it.each([1, 2] as const)("keeps the larger extents and v3 pieces out of catalogue %i documents", catalogueVersion => {
  const map = { ...YARD_DOCUMENT, id: "custom", catalogueVersion, placements: [] };
  expect(() => compileSnowballMap({ ...map, bounds: { ...map.bounds, halfLength: 601 } })).toThrow("integer bounds");
  expect(() => compileSnowballMap({ ...map, bounds: { ...map.bounds, halfWidth: 289 } })).toThrow("integer bounds");
  expect(() => compileSnowballMap({ ...map, placements: [placement("ridge", 0, 0, "timber.ridge.v3")] }))
    .toThrow("unknown catalogue piece");
});

it.each([
  ["yard", "809a313e87047817fff612429145ec7355ff6672f1b8bb626a6a0cbf77a07868"],
  ["expanded-yard", "1065af7703b72994124320ee6731c97b5d6768d101963356f02f47b301c774d4"],
  ["c-lite", "ec38493a5822f65f1842383a3d4a1a4b66286e691c1416e846a3e3de01c9031a"],
] as const)("keeps the M1 identity for %s", (id, digest) => {
  expect(getSnowballMap(id).identity).toEqual({ schemaVersion: 1, catalogueVersion: 1, id, revision: 1, digest });
});

it.each([
  ["open-yard", "c480e2d00841908449b330dd88fd920a5fd8157252bec8da7fccc2727c4cff9f"],
  ["lantern-lodge", "c45a17ed5e5b0f1dfcf82dc946122c3eec6545925ebed81713ea7180f026be0e"],
] as const)("keeps the v2 trial identity for %s", (id, digest) => {
  expect(getSnowballMap(id).identity).toEqual({ schemaVersion: 1, catalogueVersion: 2, id, revision: 1, digest });
});

describe("reserved Yard routing", () => {
  const changes = [
    ["revision", { revision: YARD_DOCUMENT.revision + 1 }],
    ["bounds", { bounds: { ...YARD_DOCUMENT.bounds, halfLength: YARD_DOCUMENT.bounds.halfLength + 2 } }],
    ["spawn order", { royale: { ...YARD_DOCUMENT.royale, 8: [...YARD_DOCUMENT.royale[8]!].reverse() } }],
  ] as const;

  it.each(changes)("rejects changed %s under the Yard ID", (_name, change) => {
    const modified = { ...YARD_DOCUMENT, ...change };
    expect(compileSnowballMap({ ...modified, id: "custom-yard" }).routing).toBe("modular");
    expect(() => compileSnowballMap(modified)).toThrow("Yard ID requires the frozen canonical document");
  });

  it("recompiles canonical Yard with the original collision order", () => {
    const document = JSON.parse(YARD_MAP.canonicalDocument);
    expect(compileSnowballMap(document)).toEqual(YARD_MAP);
    document.placements.reverse();
    expect(compileSnowballMap(document)).toEqual(YARD_MAP);
    expect(compileSnowballMap({ ...document, id: "custom-yard" }).routing).toBe("modular");
    expect(YARD_MAP.routing).toBe("yard");
  });
});
