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

type PhraseNote = readonly [beat: number, pitch: number, beats: number, velocity: number];
type BarPhrase = readonly PhraseNote[];

const winterPatches: Score["patches"] = [
    { id: "winter-bass", name: "Plucked bass", duty: .4, waveform: "harmonic-bass", brightness: .37, attack: .012, decaySeconds: .16, release: .09 },
    { id: "winter-felt", name: "Felt mallet", duty: .4, waveform: "triangle", brightness: .065, attack: .009, decaySeconds: .14, release: .17 },
    { id: "winter-wood", name: "Wood mallet", duty: .4, waveform: "sine", brightness: .07, attack: .017, decaySeconds: .20, release: .21 },
    { id: "winter-brush", name: "Snow brush", duty: .4, waveform: "noise", brightness: .11, attack: .014, decaySeconds: .055, release: .055 },
    { id: "winter-air", name: "Night air", duty: .4, waveform: "triangle", brightness: .026, attack: .38, decaySeconds: 1.65, release: .43 },
    { id: "winter-heart", name: "Duel pulse", duty: .4, waveform: "sine", brightness: .022, attack: .019, decaySeconds: .10, release: .08 },
  ];

const finalePhrases = {
  "snowball-win": {
    roots: [38, 43, 47, 45],
    melody: [
      [[0, 62, .3, .81], [.5, 66, .3, .82], [1, 69, .4, .91], [2, 74, 1.15, .9]],
      [[.5, 71, .3, .72], [1, 74, .3, .74], [2, 76, .8, .79]],
      [[0, 78, .6, .73], [1.5, 74, .4, .78], [2.5, 71, .8, .7]],
      [[0, 69, .4, .76], [1, 73, .4, .7], [2, 74, 1.3, .82]],
    ],
    gain: .62,
    mode: "major",
  },
  "snowball-loss": {
    roots: [38, 46, 43, 38],
    melody: [
      [[0, 69, .75, .55], [1.5, 65, .6, .57], [2.75, 62, 1.1, .63]],
      [[.75, 65, .7, .53], [2.25, 64, .8, .5]],
      [[0, 67, .75, .55], [1.75, 65, .8, .49]],
      [[.5, 64, .9, .56], [2, 62, 1.3, .6]],
    ],
    gain: .39,
    mode: "minor",
  },
  "snowball-neutral": {
    roots: [38, 43, 40, 45],
    melody: [
      [[0, 69, .45, .71], [1, 74, .7, .75], [2.5, 71, .5, .68]],
      [[.5, 67, .45, .66], [1.5, 71, .5, .72], [2.5, 74, .9, .73]],
      [[0, 76, .85, .69], [2, 71, .5, .68]],
      [[.5, 73, .5, .65], [1.5, 69, .7, .7], [2.75, 74, .8, .72]],
    ],
    gain: .51,
    mode: "major",
  },
} as const satisfies Record<string, { roots: readonly number[]; melody: readonly BarPhrase[]; gain: number; mode: Score["scale"]["mode"] }>;

export function snowballFinaleScore(id: keyof typeof finalePhrases, title: string, bpm: number): Score {
  const { roots, melody, gain, mode } = finalePhrases[id];
  const lengthTicks = roots.length * BAR_TICKS;
  const tracks: Score["tracks"] = [
    { id: "finale-melody", name: "Felt mallet", patchId: "winter-felt", role: "melody", gain, pan: -.12, minEnergy: 1 },
    { id: "finale-bass", name: "Plucked bass", patchId: "winter-bass", role: "bass", gain: gain * .74, pan: 0, minEnergy: 1 },
    { id: "finale-harmony", name: "Night air", patchId: "winter-air", role: "harmony", gain: gain * .49, pan: .14, minEnergy: 1 },
  ];
  const bass = roots.map((root): BarPhrase => [[0, root, .75, .74], [2, root + 7, .48, .6]]);
  const harmony = roots.map((root): BarPhrase => [[.15, root + 12, 3.2, .59], [.4, root + 19, 2.7, .5]]);
  const phrases = [melody, bass, harmony];
  const patterns: Score["patterns"] = tracks.map(({ id, name }, lane) => ({
    id, name, lengthTicks,
    notes: phrases[lane]!.flatMap((notes, bar) => notes.map(([beat, pitch, duration, velocity], index) => ({
      id: `${id}-${bar}-${index}`,
      startTick: bar * BAR_TICKS + Math.round(beat * PPQ),
      pitch,
      durationTicks: Math.round(duration * PPQ),
      velocity,
    }))),
  }));
  return {
    schemaVersion: 1, id: `crypt-${id}`, title, ppq: PPQ, bpm, meter: [4, 4],
    scale: { root: 2, mode }, playback: "loop", lengthTicks,
    loop: { startTick: 0, endTick: lengthTicks }, tracks, patterns,
    clips: patterns.map(p => ({ id: p.id, trackId: p.id, patternId: p.id, startTick: 0, repeats: 1, transpose: 0 })),
    sections: [], patches: winterPatches.map(patch => ({ ...patch })),
  };
}
