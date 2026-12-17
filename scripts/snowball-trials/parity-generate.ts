import { deepStrictEqual, strictEqual } from "node:assert";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { CHECKPOINT_VERSION } from "../../apps/cryptball/sim/contract";
import { assertFullReplay, historicalSemanticReplay, readYardTrial, replayYardTrial, yardTrials } from "./parity";

const [output] = process.argv.slice(2);
if (!output) throw Error("Usage: parity-generate.ts <new-output.json.gz>");
strictEqual(CHECKPOINT_VERSION, 28, "Historical parity supplement generation requires checkpoint version 28");

const supplemental = Object.fromEntries(yardTrials.map(name => {
  const { golden, sourceSha256 } = readYardTrial(name);
  const actual = replayYardTrial(golden);
  assertFullReplay(golden, actual, name);
  strictEqual(actual.final.state.tick, golden.ticks, `${name} final tick`);
  deepStrictEqual(actual.resumedEvents, actual.events.slice(actual.resumeEventOffset), `${name} restored event suffix`);
  deepStrictEqual(actual.classic, golden.projected, `${name} Classic projection`);
  deepStrictEqual(actual.crossings, golden.crossings, `${name} traversal crossings`);
  console.log(`${name}: ${actual.checkpoints.length} checkpoints, ${actual.events.length} ordered events, ${actual.three.length} Three projection samples`);
  return [name, historicalSemanticReplay(actual, sourceSha256)];
}));
writeFileSync(output, gzipSync(JSON.stringify(supplemental)), { flag: "wx" });
