import { describe, expect, it } from "vitest";
import {
  compileSnowballMap, getSnowballMap, type SnowballMapDocument, type SnowballMapId,
} from "../sim/modes/snowball/maps";
import { snowballCatalogueEntry, YARD_COVER_ORDER } from "../sim/modes/snowball/maps/catalogue";
import {
  C_LITE_DOCUMENT, EXPANDED_YARD_DOCUMENT, YARD_DOCUMENT,
} from "../sim/modes/snowball/maps/documents";

function expectFrozenTree(value: object) {
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) {
    if (child && typeof child === "object") expectFrozenTree(child);
  }
}

function expectWritesLeaveMapUnchanged(
  id: SnowballMapId, document: SnowballMapDocument,
  writes: readonly (readonly [object, PropertyKey, unknown])[],
) {
  const before = getSnowballMap(id);
  const originals = writes.map(([target, key]) => Reflect.get(target, key));
  try {
    const results = writes.map(([target, key, value]) => Reflect.set(target, key, value));
    const after = compileSnowballMap(document);
    expect(after.identity).toEqual(before.identity);
    expect(after).toEqual(before);
    expect(results).not.toContain(true);
  } finally {
    // Restore any writable inputs so a regression cannot affect the other tests.
    writes.forEach(([target, key], index) => Reflect.set(target, key, originals[index]));
  }
}

describe("trusted Snowball map inputs", () => {
  it("keeps Yard geometry and collision order pinned to its digest", () => {
    const mound = snowballCatalogueEntry("yard-mound")!;
    const shed = snowballCatalogueEntry("yard-shed")!;
    if (!("height" in mound) || !("height" in shed)) throw Error("Expected Yard leaf pieces");
    const [first, second] = YARD_COVER_ORDER;
    expectWritesLeaveMapUnchanged("yard", YARD_DOCUMENT, [
      [mound, "height", mound.height + 1],
      [shed.vault!, "ticks", shed.vault!.ticks + 1],
      [shed.vault!, "halfSpan", shed.vault!.halfSpan! + 1],
      [YARD_COVER_ORDER, 0, second],
      [YARD_COVER_ORDER, 1, first],
    ]);
    expectFrozenTree(YARD_COVER_ORDER);
    expectFrozenTree(mound);
    expectFrozenTree(shed);
  });

  it("keeps C-lite compound geometry and opening normals pinned to its digest", () => {
    const shell = snowballCatalogueEntry("lodge.shell.v1")!;
    const bank = snowballCatalogueEntry("lodge.bank-group.v1")!;
    if (!("parts" in shell) || !("parts" in bank)) throw Error("Expected compound pieces");
    const [part] = shell.parts;
    const [opening] = shell.openings!;
    expectWritesLeaveMapUnchanged("c-lite", C_LITE_DOCUMENT, [
      [part, "x", part.x + 2],
      [bank.parts[0], "y", bank.parts[0].y + 2],
      [opening, "width", opening.width + 2],
      [opening.outward, "y", -opening.outward.y],
    ]);
    expectFrozenTree(shell);
    expectFrozenTree(bank);
  });

  it.each([
    ["yard", YARD_DOCUMENT],
    ["expanded-yard", EXPANDED_YARD_DOCUMENT],
    ["c-lite", C_LITE_DOCUMENT],
  ] as const)("deep-freezes the %s source document", (id, document) => {
    expectFrozenTree(document);
    expect(Reflect.set(document, "revision", 2)).toBe(false);
    expect(Reflect.set(document.placements[0], "x", 1)).toBe(false);
    expect(compileSnowballMap(document)).toEqual(getSnowballMap(id));
  });
});

it("leaves caller-owned map documents editable and compiles independent output", () => {
  const original = getSnowballMap("c-lite");
  const document = structuredClone(C_LITE_DOCUMENT);
  const compiled = compileSnowballMap(document);

  expect(document).toEqual(C_LITE_DOCUMENT);
  expect(compiled).toEqual(original);
  const [placement] = document.placements;
  expect(Reflect.set(document, "revision", 2)).toBe(true);
  expect(Reflect.set(document.bounds, "cornerCut", 58)).toBe(true);
  expect(Reflect.set(document.royale[8]![0], "x", document.royale[8]![0].x + 2)).toBe(true);
  expect(Reflect.set(document.teams[2]![0][0], "y", document.teams[2]![0][0].y + 2)).toBe(true);
  expect(Reflect.set(placement, "x", placement.x + 2)).toBe(true);

  const edited = compileSnowballMap(document);
  expect(edited.identity.digest).not.toBe(compiled.identity.digest);
  expect(edited.blockers).not.toEqual(compiled.blockers);
  expect(compiled).toEqual(original);
});
