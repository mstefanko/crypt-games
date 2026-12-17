import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, release } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { BUILD, PROTOCOL } from "../../apps/cryptball/protocol";
import { CHECKPOINT_VERSION } from "../../apps/cryptball/sim/contract";
import {
  SNOW_CLEARING, SNOW_COVER, snowballSpawnMarks,
} from "../../apps/cryptball/sim/modes/snowball/spec";
import { snowTeamSpawn } from "../../apps/cryptball/sim/modes/crypt-dodge/snowball";
import { shotBattery } from "./battery";
import { eightSeatTrials } from "./design";
import { distribution, measure } from "./measure";
import { packetProfileSuite } from "./packets";
import { captureProvenance } from "./provenance";
import { digest, HZ, isLive, REVIEWED_POLICY_VERSION, scriptFrame, type Frame, type Sport, type Trial } from "./session";
import { sees } from "./threats";
import { FIXED } from "../../apps/cryptball/sim/rules";

const sports = ["snowball", "snowball-teams"] as const;
const sparseTeams = [
  ["player-1", "player-3", "player-4", "player-7"],
  ["player-0", "player-2", "player-3", "player-4", "player-5", "player-7"],
];
const fixtureTrials: Trial[] = [
  { sport: "snowball", seed: 201, rotation: 1, policy: "mixed", tickLimit: 780 },
  ...sparseTeams.map((roster, index): Trial => ({
    sport: "snowball-teams", seed: 201 + index, rotation: 1, policy: "script", roster, tickLimit: 780,
  })),
  { sport: "snowball-teams", seed: 203, rotation: 2, policy: "mixed", tickLimit: 780 },
];

function put(path: string, data: unknown) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
}

function compress(path: string, data: unknown) {
  writeFileSync(path, gzipSync(JSON.stringify(data)), { flag: "wx" });
}

const marks = snowballSpawnMarks(8).map(p => ({ x: p.x * FIXED, y: p.y * FIXED }));
const sightlines = [0, 3].map(pad => ({
  pad, total: 28, clear: marks.flatMap((a, i) => marks.slice(i + 1).map((b, j) => ({
    pair: [i + 1, i + j + 2], clear: sees(a, b, pad),
  }))).filter(pair => pair.clear).map(({ pair }) => pair),
}));
if (sightlines[0].clear.length !== 24 || sightlines[1].clear.length !== 20)
  throw Error("Yard no longer matches the parent sightline baseline");

const map = {
  id: "yard", trial: "A", corners: SNOW_CLEARING, cover: SNOW_COVER,
  royale: [2, 4, 6, 8].map(count => ({ count, marks: snowballSpawnMarks(count) })),
  teams: [2, 3, 4].map(count => ({
    count, sides: ([0, 1] as const).map(side => Array.from({ length: count }, (_, i) => snowTeamSpawn(side, i, count))),
  })),
};

const [mode, directory] = process.argv.slice(2);
if (!directory || !["baseline", "goldens", "packets"].includes(mode))
  throw Error("Usage: run.ts <baseline|goldens|packets> <output-directory>");
const out = resolve(directory);

function captureManifest() {
  return {
    ...captureProvenance(process.env.YARD_FROZEN_INTEGRATION),
    build: BUILD, protocol: PROTOCOL, checkpointVersion: CHECKPOINT_VERSION, hz: HZ,
    methodologyVersion: 3, policyVersion: REVIEWED_POLICY_VERSION, map, mapSha256: digest(map), sightlines,
    device: { os: platform(), release: release(), arch: process.arch, cpu: cpus()[0]?.model, node: process.version },
    view: "headless", scope: "automated Yard baseline, stock simulation and trial-only commands",
  };
}

if (mode === "goldens") {
  function golden(key: string, trial: Trial, result: ReturnType<typeof measure>) {
    const { raw, sha256, events, checkpoints, ticks, projected, crossings } = result;
    if (!raw.resume) throw Error(`Missing mid-action checkpoint for ${key}`);
    compress(join(out, `snowball-trial-${key}.json.gz`), {
      trial, tape: raw.tape, checkpoints, final: sha256, ticks, events,
      initial: raw.initial, resume: raw.resume, finalCheckpoint: raw.final,
      resumeEvents: digest(raw.events.slice(raw.resumeEventOffset)),
      crossings,
      eventTypes: [...new Set(raw.events.map(e => e.type))].sort(),
      projected,
    });
  }
  for (const [i, trial] of fixtureTrials.entries()) {
    const key = ["royale", "teams-2", "teams-3", "teams-4"][i];
    golden(key, trial, measure(trial, false, scriptFrame));
  }
  for (const sport of sports) {
    const trial: Trial = { sport, seed: 201, rotation: 0, policy: "script", tickLimit: 185 };
    const result = measure(trial, false, (state, _participants, _seed, liveTick): Frame => {
      if (!isLive(state)) return {};
      if (sport === "snowball") return liveTick === 0 ? { "role-0-4": { moveY: -1, slide: true } } : {};
      if (liveTick < 8) return { "role-0-3": { moveY: 1 } };
      if (liveTick < 36) return { "role-0-3": { moveX: 1 } };
      return liveTick === 36 ? { "role-0-3": { moveY: -1, slide: true } } : {};
    }, 0);
    if (result.crossings.length !== 2 || result.crossings.some(crossing => crossing.id !== "yard-mound"))
      throw Error(`Expected a full movement-command crossing in ${sport}`);
    golden(`${sport}-crossing`, trial, result);
  }
} else if (mode === "packets") {
  if (existsSync(out)) throw Error("Use a fresh output directory");
  const manifest = captureManifest();
  mkdirSync(out);
  put(join(out, "manifest.json"), manifest);
  let failed = false;
  for (const sport of sports) {
    const { raw, ...summary } = packetProfileSuite(sport);
    compress(join(out, `${sport}.json.gz`), raw);
    put(join(out, `${sport}.summary.json`), summary);
    console.log(sport, summary.bytes, summary.tick);
    failed ||= summary.packetErrors.length > 0;
  }
  if (failed) process.exitCode = 1;
} else {
  if (existsSync(out)) throw Error("Use a fresh output directory");
  const manifest = captureManifest();
  mkdirSync(out);
  put(join(out, "manifest.json"), manifest);
  const runs: ReturnType<typeof run>[] = [];
  function run(id: string, trial: Trial, samplePressure = true) {
    const { raw, ...result } = measure(trial, samplePressure);
    compress(join(out, `${id}.json.gz`), raw);
    const row = { id, ...result, tickMs: distribution(raw.tickMs) };
    put(join(out, `${id}.summary.json`), row);
    console.log(id, result.ticks, result.winner, result.finish, result.clockExpiry, result.truncated, row.tickMs.p95);
    return row;
  }
  for (const sport of sports) {
    for (const [i, trial] of eightSeatTrials(sport).entries()) runs.push(run(`${sport}-8-${i + 1}`, trial));
    runs.push(run(`${sport}-stock`, { sport, seed: 201, rotation: 0, policy: "stock" }));
  }
  for (const [index, roster] of sparseTeams.entries()) {
    for (let i = 0; i < 4; i++) runs.push(run(`teams-${roster.length}-${i + 1}`, {
      sport: "snowball-teams", seed: 301 + Math.floor(i / 2), rotation: Math.floor(i / 2) % (index + 2),
      policy: "script", roster, swap: i % 2 === 1,
    }));
  }
  for (const count of [2, 4, 6]) runs.push(run(`royale-${count}-mixed`, {
    sport: "snowball", seed: 201, rotation: 1, policy: "mixed",
    roster: ["player-0", "player-2", "player-3", "player-4", "player-6", "player-7"].slice(0, count),
  }));
  // Hold every kickoff variable fixed and vary only the input seed. Hash the
  // resulting positions/velocities independently of checkpoint RNG metadata.
  const paired = sports.flatMap(sport => {
    const pair = [201, 202].map(inputSeed => run(`${sport}-input-seed-${inputSeed}`, {
      sport, seed: 201, rotation: 0, policy: "mixed", inputSeed, tickLimit: 300,
    }, false));
    if (pair[0].initialPosition !== pair[1].initialPosition || pair[0].openingMotion === pair[1].openingMotion)
      throw Error(`Paired trial did not isolate an actual change in motion: ${sport}`);
    return pair.map(({ id, trial, initialPosition, openingMotion, truncated }) => ({
      id, sport: trial.sport, inputSeed: trial.inputSeed, initialPosition, openingMotion, truncated,
    }));
  });
  const battery = shotBattery().map(({ raw, ...shot }, i) => {
    const id = `shot-${i + 1}`;
    compress(join(out, `${id}.json.gz`), raw);
    put(join(out, `${id}.summary.json`), shot);
    return id;
  });
  put(join(out, "index.json"), { runs: runs.map(row => row.id), paired, battery });
}
