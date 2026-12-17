import { compileSnowballMap } from "./compile";
import { C_LITE_DOCUMENT, EXPANDED_YARD_DOCUMENT, YARD_DOCUMENT } from "./documents";
import { LANTERN_LODGE_DOCUMENT, OPEN_YARD_DOCUMENT } from "./trial-documents";
import { timberPassDocument } from "./timber-pass";
import type { CompiledSnowballMap, SnowballMapId, SnowballMapIdentity } from "./types";

export type * from "./types";
export { compileSnowballMap } from "./compile";

export const YARD_MAP = compileSnowballMap(YARD_DOCUMENT);
let timberPassMap: CompiledSnowballMap | undefined;
const trustedMaps: Readonly<Record<SnowballMapId, CompiledSnowballMap>> = Object.freeze({
  yard: YARD_MAP,
  "expanded-yard": compileSnowballMap(EXPANDED_YARD_DOCUMENT),
  "c-lite": compileSnowballMap(C_LITE_DOCUMENT),
  "open-yard": compileSnowballMap(OPEN_YARD_DOCUMENT),
  "lantern-lodge": compileSnowballMap(LANTERN_LODGE_DOCUMENT),
  get "timber-pass"() { return timberPassMap ??= compileSnowballMap(timberPassDocument()); },
});

export function getSnowballMap(id: SnowballMapId): CompiledSnowballMap {
  if (typeof id !== "string" || !Object.hasOwn(trustedMaps, id)) throw Error("Unknown Snowball map");
  return trustedMaps[id];
}

export function matchesSnowballMapIdentity(value: unknown, expected: SnowballMapIdentity) {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 5) return false;
  return (Object.keys(expected) as (keyof SnowballMapIdentity)[]).every(
    key => Object.hasOwn(value, key) && (value as SnowballMapIdentity)[key] === expected[key],
  );
}

export function resolveSnowballMap(value: unknown): CompiledSnowballMap {
  if (!value || typeof value !== "object") throw Error("Missing Snowball map identity");
  const map = getSnowballMap((value as SnowballMapIdentity).id as SnowballMapId);
  if (!matchesSnowballMapIdentity(value, map.identity)) throw Error("Incompatible Snowball map identity");
  return map;
}
