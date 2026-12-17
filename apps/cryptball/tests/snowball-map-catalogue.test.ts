import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { compileSnowballMap, getSnowballMap, YARD_MAP } from "../sim/modes/snowball/maps";
import { serializeSnowballCatalogue } from "../sim/modes/snowball/maps/catalogue";
import { YARD_DOCUMENT } from "../sim/modes/snowball/maps/documents";
import { LANTERN_LODGE_DOCUMENT } from "../sim/modes/snowball/maps/trial-documents";
import { SNOWBALL_CATALOGUE_VERSION, type SnowballCatalogueVersion } from "../sim/modes/snowball/maps/types";

// Keep released version pins when adding a new catalogue version.
const catalogueDigests: Readonly<Record<SnowballCatalogueVersion, string>> = {
  1: "5279ebaf361d1f074964c6487b181809f232d6f03d5e2025479173f6233aa95a",
  2: "1b69c6081c4763e33a7ea3e47f435d3bde8f70b955dcbfe813ccd33156a19ef3",
};

it.each([1, SNOWBALL_CATALOGUE_VERSION] as const)("pins catalogue %i definitions and Yard collision order", version => {
  const digest = createHash("sha256").update(serializeSnowballCatalogue(version)).digest("hex");
  expect(digest).toBe(catalogueDigests[version]);
});

it("rejects a v2 piece reference in a v1 document", () => {
  expect(() => compileSnowballMap({ ...LANTERN_LODGE_DOCUMENT, catalogueVersion: 1 }))
    .toThrow("unknown catalogue piece");
});

it.each([
  ["yard", "809a313e87047817fff612429145ec7355ff6672f1b8bb626a6a0cbf77a07868"],
  ["expanded-yard", "1065af7703b72994124320ee6731c97b5d6768d101963356f02f47b301c774d4"],
  ["c-lite", "ec38493a5822f65f1842383a3d4a1a4b66286e691c1416e846a3e3de01c9031a"],
] as const)("keeps the M1 identity for %s", (id, digest) => {
  expect(getSnowballMap(id).identity).toEqual({ schemaVersion: 1, catalogueVersion: 1, id, revision: 1, digest });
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
