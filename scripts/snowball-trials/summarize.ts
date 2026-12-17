import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { distribution, type measure } from "./measure";
import type { runShot } from "./battery";
import type { packetProfileSuite } from "./packets";
import { SNOWBALL_CHARGE_TICKS } from "../../apps/cryptball/sim/modes/snowball/spec";
import { FIXED } from "../../apps/cryptball/sim/rules";

type Result = ReturnType<typeof measure>;
type Run = Omit<Result, "raw"> & { id: string };
type Verified = { id: string; measured: number; loaded3: number; allReady3: number; vulnerable: number; live: number; openingKinematics: string };
const [directory, output] = process.argv.slice(2);
if (!directory || !output) throw Error("Usage: summarize.ts <evidence-directory> <output-file>");

const load = (file: string) => JSON.parse(readFileSync(join(directory, file), "utf8"));
const index: { runs: string[]; paired: { id: string }[]; battery?: string[] } = load("baseline/index.json");
const verified: Verified[] = load("verified.json");
const runs: Run[] = index.runs.map(id => load(`baseline/${id}.summary.json`));

function fraction(numerator: number, denominator: number) {
  if (!denominator) return { numerator, denominator, estimate: null, wilson95: null };
  const estimate = numerator / denominator;
  const z = 1.96, square = z * z;
  const scale = 1 + square / denominator;
  const center = (estimate + square / (2 * denominator)) / scale;
  const radius = z * Math.sqrt((estimate * (1 - estimate) + square / (4 * denominator)) / denominator) / scale;
  return { numerator, denominator, estimate, wilson95: [Math.max(0, center - radius), Math.min(1, center + radius)] };
}

function aggregate(group: Run[]) {
  const checked = verified.filter(row => group.some(r => r.id === row.id));
  const sum = (key: "measured" | "loaded3" | "allReady3" | "vulnerable" | "live") =>
    checked.reduce((total, row) => total + row[key], 0);
  const packs = group.flatMap(r => r.packs);
  const escapes = group.flatMap(r => r.escapes);
  const successful = escapes.filter(e => e.finish !== undefined);
  const censored = escapes.filter(e => e.failure === "censored").length;
  const completeFollowup = successful.filter(e => !e.followupCensored);
  const packed = completeFollowup.filter(e => e.packed).length;
  const renewed = completeFollowup.filter(e => e.renewed).length;
  const charge = group.flatMap(r => r.chargeShots);
  const tickMs = group.flatMap(run => {
    const data: Result["raw"] = JSON.parse(gunzipSync(readFileSync(join(directory, "baseline", `${run.id}.json.gz`))).toString("utf8"));
    return data.tickMs;
  });
  const seats = group.flatMap(r => r.seats.map(seat => ({
    ...seat, run: r.id, winner: r.winner, scripted: r.participants.some(p => p.playerId === seat.id),
  })));
  const bySpawn = new Map<string, typeof seats>();
  for (const seat of seats) {
    const start = [seat.x / FIXED, seat.y / FIXED].join(",");
    if (!bySpawn.has(start)) bySpawn.set(start, []);
    bySpawn.get(start)!.push(seat);
  }
  const numeric = (values: (number | null)[]) =>
    distribution(values.filter((value): value is number => value !== null));
  return {
    runs: group.length,
    expiry: group.filter(r => r.clockExpiry).map(r => r.id),
    truncated: group.filter(r => r.truncated).map(r => r.id),
    ties: group.filter(r => r.winner === "draw").map(r => r.id),
    unfinished: group.filter(r => r.truncated || r.winner === null).map(r => r.id),
    eightSeatSideWins: [0, 1].map(side => group.filter(r => r.start.length === 8 && r.winner === side).length),
    firstDamageActiveTick: numeric(seats.map(seat => seat.firstDamage)),
    gapsBetweenDamageTicks: distribution(group.flatMap(r => r.encounterGaps)),
    longestRounds: [...group].sort((a, b) => b.activeTicks - a.activeTicks).slice(0, 3)
      .map(r => ({ id: r.id, ticks: r.activeTicks, winner: r.winner, expiry: r.clockExpiry, truncated: r.truncated })),
    pressure: {
      livePlayerTicks: sum("live"), vulnerablePlayerTicks: sum("vulnerable"), covered: sum("measured"),
      loaded3: sum("loaded3"), allReady3: sum("allReady3"),
      sampleDenominator: group.reduce((sum, r) => sum + r.exposure.vulnerableSamples, 0),
      loaded3Samples: group.reduce((sum, r) => sum + r.exposure.loaded3Samples, 0),
      allReady3Samples: group.reduce((sum, r) => sum + r.exposure.allReady3Samples, 0),
    },
    opening: [0, 60, 180].map(tick => {
      const rows = group.flatMap(r => r.opening.filter(row => row.activeTick === tick));
      return { activeTick: tick, visible: distribution(rows.map(r => r.visible)), loaded: distribution(rows.map(r => r.loaded)),
        allReady: distribution(rows.map(r => r.allReady)),
        loadedHitIn: numeric(rows.map(r => r.firstLoaded?.hitIn ?? null)),
        allReadyHitIn: numeric(rows.map(r => r.firstAllReady?.hitIn ?? null)) };
    }),
    packs: {
      attempts: packs.length, completed: packs.filter(p => p.result === "completed").length,
      interrupted: packs.filter(p => p.result === "interrupted").length, censored: packs.filter(p => p.result === "censored").length,
      byCause: Object.fromEntries([...new Set(packs.flatMap(p => p.cause ? [p.cause] : []))].sort()
        .map(cause => [cause, packs.filter(p => p.cause === cause).length])),
    },
    escape: {
      attempts: escapes.length, successful: successful.length, censored,
      attemptRounds: group.filter(r => r.escapes.length > 0).length,
      followupObserved: completeFollowup.length,
      followupCensored: successful.length - completeFollowup.length,
      followupEliminated: successful.filter(e => e.followupEliminated).length,
      packedWithCompleteFollowup: packed, renewedWithCompleteFollowup: renewed,
      successAmongResolved: fraction(successful.length, escapes.length - censored),
      packGivenCompleteFollowup: fraction(packed, completeFollowup.length),
      renewalGivenCompleteFollowup: fraction(renewed, completeFollowup.length),
      uncertainty: "Nominal episode-level Wilson intervals. Episodes cluster within seats and rounds; crossed seeds add dependence. Treat intervals as descriptive and potentially too narrow.",
    },
    shots: {
      launched: charge.length, fullCharge: charge.filter(s => s.charge === SNOWBALL_CHARGE_TICKS).length,
      fullChargeAndNearestHostileBeyond225: charge.filter(s =>
        s.charge === SNOWBALL_CHARGE_TICKS && s.nearestHostileUnits !== null && s.nearestHostileUnits > 225).length,
      maxSimultaneous: Math.max(...group.map(r => r.maxShots)),
      unattributedRelease: charge.filter(shot => !shot.release).length,
      byController: (["script", "bot"] as const).map(controller => {
        const shots = charge.filter(shot => shot.controller === controller);
        const full = shots.filter(shot => shot.charge === SNOWBALL_CHARGE_TICKS);
        return { controller, launches: shots.length, fullCharge: full.length };
      }),
      scriptedIntent: (["short", "long-in-band", "long-nearest-fallback"] as const).map(selection => {
        const shots = charge.filter(shot => shot.release?.selection === selection);
        const full = shots.filter(shot => shot.charge === SNOWBALL_CHARGE_TICKS);
        return {
          selection, launched: shots.length, fullCharge: full.length,
          fullChargeTargetDistanceAtRelease: numeric(full.map(shot => shot.release?.intendedTargetUnits ?? null)),
        };
      }),
    },
    crossings: group.flatMap(r => r.crossings).filter(c => c.phase === "enter").length,
    tickMs: distribution(tickMs),
    spawns: [...bySpawn.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([position, visits]) => ({
      position, visits: visits.length, scripted: visits.filter(s => s.scripted).length,
      eliminations: visits.filter(s => s.outAt !== null).length,
      wins: visits.filter(s => s.winner === s.id || s.winner === s.team).length,
      firstDamage: numeric(visits.map(s => s.firstDamage)),
      firstNearCover: numeric(visits.map(s => s.firstNearCover)),
      vulnerableSamples: visits.reduce((sum, s) => sum + s.vulnerableSamples, 0),
      loaded3Samples: visits.reduce((sum, s) => sum + s.loaded3Samples, 0),
      allReady3Samples: visits.reduce((sum, s) => sum + s.allReady3Samples, 0),
    })),
  };
}

const groups = {
  royale8: runs.filter(r => r.id.startsWith("snowball-8-")),
  teams8: runs.filter(r => r.id.startsWith("snowball-teams-8-")),
  royaleStock: runs.filter(r => r.id === "snowball-stock"),
  teamsStock: runs.filter(r => r.id === "snowball-teams-stock"),
  teams4: runs.filter(r => /^teams-4-/.test(r.id)),
  teams6: runs.filter(r => /^teams-6-/.test(r.id)),
  royaleSparse: runs.filter(r => r.id.startsWith("royale-")),
};
const packetSummary = ["snowball", "snowball-teams"].map(sport =>
  load(`packets/${sport}.summary.json`) as Omit<ReturnType<typeof packetProfileSuite>, "raw">);
writeFileSync(output, JSON.stringify({
  groups: Object.fromEntries(Object.entries(groups).map(([key, group]) => [key, aggregate(group)])),
  paired: index.paired.map(pair => ({ ...pair, openingKinematics: verified.find(row => row.id === pair.id)?.openingKinematics })),
  packetSummary, verifiedRuns: verified.length,
  shotBattery: (index.battery ?? []).map(id => ({ id, ...load(`baseline/${id}.summary.json`) } as
    Omit<ReturnType<typeof runShot>, "raw"> & { id: string })),

}, null, 2) + "\n", { flag: "wx" });
