import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const frozenRevision = "0ba863c4ca601f74ce08947f858188ffcbb790e1";
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const hashFile = (path: string) => hash(readFileSync(path));
const filesIn = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
  .flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesIn(path) : entry.isFile() ? [path] : [];
  });

export function captureProvenance(integration: string | undefined) {
  if (!integration) throw Error("Set YARD_FROZEN_INTEGRATION to the frozen Yard integration evidence directory");
  const patchName = "pre-m1.patch";
  const patch = readFileSync(join(integration, patchName));
  const sprintPaths = [...patch.toString().matchAll(/^diff --git a\/(\S+) b\/\S+$/gm)].map(match => match[1]);
  if (!sprintPaths.length) throw Error("Frozen sprint patch includes no tracked paths");
  const files = [
    ...filesIn("scripts/snowball-trials"),
    ...filesIn("apps/cryptball/tests").filter(path => /\/snowball-trial-/.test(path)),
    ...filesIn("apps/cryptball/sim"),
    ...filesIn("apps/cryptball-server/src"),
    ...readdirSync(".").filter(path => /^(?:tsconfig.*\.json|.*\.config\.ts|package(?:-lock)?\.json)$/.test(path)),
    "apps/cryptball/build-identity.ts", "apps/cryptball/protocol.ts", "apps/cryptball/src/projection.ts",
    ...sprintPaths,
  ];
  return {
    revision: frozenRevision,
    frozenRevision,
    sprintPatch: { file: patchName, sha256: hash(patch), paths: sprintPaths },
    captureSourceSha256: Object.fromEntries([...new Set(files)].sort().map(path => [path, hashFile(path)])),
  };
}
