import type { Score } from "@onepage/game-runtime/audio";

export const GARAGE_MITTENS_TITLE = "Garage Mittens";
export const GARAGE_MITTENS_BPM = 144;
const PPQ = 480;
const BARS = 16;
const BAR_TICKS = 4 * PPQ;

/** A quiet pickup and rim tap join the recorded band during confirmed pressure. */
export function snowballScore(): Score {
  const lengthTicks = BARS * BAR_TICKS;
  const patches: Score["patches"] = [
    { id: "garage-foot", name: "Foot tap", duty: .4, waveform: "sine", brightness: .04, attack: .004, decaySeconds: .025, release: .024 },
    { id: "garage-rim", name: "Rim tap", duty: .4, waveform: "triangle", brightness: .11, attack: .003, decaySeconds: .02, release: .019 },
  ];
  const tracks: Score["tracks"] = [
    { id: "pressure-pulse", name: "Duel foot tap", patchId: "garage-foot", role: "drums", gain: .065, pan: -.08, minEnergy: 2 },
    { id: "pressure-drums", name: "Duel rim tap", patchId: "garage-rim", role: "drums", gain: .042, pan: .14, minEnergy: 2 },
  ];
  const patterns = tracks.map(({ id, name }, lane) => ({
    id,
    name,
    lengthTicks,
    notes: Array.from({ length: BARS }, (_, bar) => ({
      id: `${id}-${bar}`,
      // The band delays offbeat eighths by .46 of a sixteenth (0.115 beat).
      startTick: bar * BAR_TICKS + Math.round(((lane === 0 ? 2.5 : 3.5) + .115) * PPQ),
      pitch: lane === 0 ? 35 : 54,
      durationTicks: lane === 0 ? 86 : 57,
      velocity: bar % 2 === 0 ? .78 : .62,
    })),
  }));
  return {
    schemaVersion: 1,
    id: "crypt-garage-mittens",
    title: GARAGE_MITTENS_TITLE,
    ppq: PPQ,
    bpm: GARAGE_MITTENS_BPM,
    meter: [4, 4],
    scale: { root: 7, mode: "major" },
    playback: "loop",
    lengthTicks,
    loop: { startTick: 0, endTick: lengthTicks },
    tracks,
    patterns,
    clips: patterns.map(({ id }) => ({ id, trackId: id, patternId: id, startTick: 0, repeats: 1, transpose: 0 })),
    sections: ["Garage band", "Picked break", "Bowed bridge", "Garage reprise"].map((name, i) => ({
      id: `snowball-${i}`, name, startTick: i * 4 * BAR_TICKS, lengthTicks: 4 * BAR_TICKS,
    })),
    patches,
  };
}
