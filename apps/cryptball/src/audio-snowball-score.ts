import type { Score } from "@onepage/game-runtime/audio";

const PPQ = 480;
const BAR = 4 * PPQ;

type PhraseNote = readonly [beat: number, pitch: number, beats: number, velocity: number];
type BarPhrase = readonly PhraseNote[];

// Eight-bar phrases in D minor. The low mallet leaves a gap for the
// off-center answer, and both voices recede in the third section.
const calls: readonly BarPhrase[] = [
  [[.75, 65, .45, .8], [1.5, 69, .28, .65], [2.75, 64, .7, .75]],
  [],
  [[.75, 65, .44, .72], [1.5, 69, .27, .6], [2.75, 72, .61, .68]],
  [],
  [[.75, 67, .5, .67], [2.25, 65, .36, .58]],
  [],
  [[1.5, 64, .35, .66], [2.75, 67, .52, .69]],
  [[.75, 61, .65, .63]],
  [[.5, 62, .44, .76], [1.75, 65, .31, .67], [2.5, 69, .7, .72]],
  [],
  [[.75, 70, .46, .7], [1.5, 69, .34, .63], [3.25, 65, .47, .59]],
  [],
  [[1.25, 63, .58, .65], [2.75, 65, .5, .62]],
  [],
  [[.5, 64, .52, .72], [1.75, 67, .45, .65]],
  [],
  [[1.5, 65, .9, .59]],
  [],
  [],
  [[.75, 60, .9, .6]],
  [],
  [],
  [[1.5, 58, .62, .68], [2.75, 62, .64, .65]],
  [],
  [[.75, 65, .45, .79], [1.5, 69, .28, .66], [2.75, 64, .7, .72]],
  [],
  [[.75, 65, .44, .74], [1.5, 69, .27, .61], [2.75, 72, .56, .7]],
  [],
  [[.75, 67, .5, .69], [1.5, 70, .33, .57], [2.75, 65, .51, .64]],
  [],
  [[.5, 64, .46, .72], [1.75, 67, .41, .62], [2.75, 70, .47, .61]],
  [[.75, 61, .7, .67], [2.25, 64, .56, .53]],
];

const answers: Readonly<Partial<Record<number, BarPhrase>>> = {
  1: [[.25, 74, .48, .69], [1.75, 69, .34, .56], [2.5, 65, .52, .59]],
  3: [[.75, 67, .45, .65], [2.25, 64, .53, .6]],
  5: [[1.25, 74, .49, .59], [2.75, 70, .7, .63]],
  7: [[2.5, 69, .52, .6]],
  9: [[.75, 76, .48, .58], [2.25, 74, .63, .57]],
  11: [[.5, 72, .47, .6], [1.25, 69, .36, .52], [2.75, 64, .48, .58]],
  13: [[1.5, 74, .59, .6], [2.5, 70, .63, .53]],
  15: [[.75, 73, .58, .65], [2.25, 69, .65, .49]],
  18: [[1.25, 74, .65, .52]],
  21: [[2, 67, .91, .56]],
  23: [[1.75, 64, .7, .58]],
  25: [[.25, 74, .48, .67], [1.75, 69, .34, .57], [2.5, 65, .52, .56]],
  27: [[.75, 67, .45, .64], [2.25, 64, .59, .55]],
  29: [[1.25, 74, .53, .58], [2, 72, .42, .53], [2.75, 70, .63, .59]],
};

const bassRoots = [
  38, 38, 41, 48, 43, 46, 45, 45,
  38, 48, 46, 41, 39, 43, 45, 45,
  38, 38, 46, 46, 43, 43, 46, 45,
  38, 38, 41, 48, 43, 46, 45, 45,
];

const winterPatches: Score["patches"] = [
    { id: "winter-bass", name: "Plucked bass", duty: .4, waveform: "harmonic-bass", brightness: .37, attack: .012, decaySeconds: .16, release: .09 },
    { id: "winter-felt", name: "Felt mallet", duty: .4, waveform: "triangle", brightness: .065, attack: .009, decaySeconds: .14, release: .17 },
    { id: "winter-wood", name: "Wood mallet", duty: .4, waveform: "sine", brightness: .07, attack: .017, decaySeconds: .20, release: .21 },
    { id: "winter-brush", name: "Snow brush", duty: .4, waveform: "noise", brightness: .11, attack: .014, decaySeconds: .055, release: .055 },
    { id: "winter-air", name: "Night air", duty: .4, waveform: "triangle", brightness: .026, attack: .38, decaySeconds: 1.65, release: .43 },
    { id: "winter-heart", name: "Duel pulse", duty: .4, waveform: "sine", brightness: .022, attack: .019, decaySeconds: .10, release: .08 },
  ];

export function snowballScore(title: string, bpm: number): Score {
  const lengthTicks = calls.length * BAR;
  const tracks: Score["tracks"] = [
    { id: "winter-bass", name: "Loping bass", patchId: "winter-bass", role: "bass", gain: .71, pan: 0, minEnergy: 1 },
    { id: "winter-call", name: "Felt call", patchId: "winter-felt", role: "melody", gain: .52, pan: -.23, minEnergy: 1 },
    { id: "winter-answer", name: "Wood answer", patchId: "winter-wood", role: "melody", gain: .41, pan: .27, minEnergy: 1 },
    { id: "winter-brush", name: "Powder brushes", patchId: "winter-brush", role: "drums", gain: .24, pan: -.15, minEnergy: 1 },
    { id: "winter-air", name: "Distant harmony", patchId: "winter-air", role: "harmony", gain: .15, pan: .14, minEnergy: 1 },
    { id: "pressure-pulse", name: "Duel heartbeat", patchId: "winter-heart", role: "harmony", gain: .25, pan: 0, minEnergy: 2 },
    { id: "pressure-drums", name: "Duel brush", patchId: "winter-brush", role: "drums", gain: .13, pan: .19, minEnergy: 2 },
  ];
  const patterns: Score["patterns"] = tracks.map(({ id, name }) => ({ id, name, lengthTicks, notes: [] }));
  const add = (lane: string, bar: number, [beat, pitch, beats, velocity]: PhraseNote) => {
    const pattern = patterns.find(p => p.id === lane)!;
    pattern.notes.push({
      id: `${lane}-${pattern.notes.length}`,
      startTick: bar * BAR + Math.round(beat * PPQ),
      pitch,
      durationTicks: Math.round(beats * PPQ),
      velocity,
    });
  };

  calls.forEach((call, bar) => {
    const root = bassRoots[bar]!;
    const clearing = bar >= 16 && bar < 24;
    add("winter-bass", bar, [0, root, clearing ? .67 : .5, clearing ? .62 : .85]);
    if (bar % 2 === 0) {
      add("winter-bass", bar, [1.75, root + 7, .36, .67]);
      if (!clearing) add("winter-bass", bar, [2.52, root + 12, .38, .78]);
    } else {
      add("winter-bass", bar, [2.25, root, .46, .75]);
      if (!clearing && bar !== calls.length - 1) {
        add("winter-bass", bar, [3.57, bassRoots[bar + 1]! + 7, .22, .50]);
      }
    }

    for (const note of call) add("winter-call", bar, note);
    for (const note of answers[bar] ?? []) add("winter-answer", bar, note);
    if (!clearing || bar % 2 === 0) add("winter-brush", bar, [1.13, 60, .13, .55]);
    if (!clearing && bar !== calls.length - 1) add("winter-brush", bar, [3.12, 60, .23, bar % 2 ? .7 : .45]);
    if (bar % 4 === 0 || (clearing && bar % 2 === 0)) {
      add("winter-air", bar, [1, root + 12, 2.48, .56]);
      add("winter-air", bar, [1.45, root + 19, 2.12, .48]);
    }

    add("pressure-pulse", bar, [1.02, root + 12, .26, .68]);
    add("pressure-pulse", bar, [1.41, root + 12, .21, .46]);
    add("pressure-drums", bar, [2.92, 60, .13, .53]);
  });

  return {
    schemaVersion: 1,
    id: "crypt-concept-snowball",
    title,
    ppq: PPQ,
    bpm,
    meter: [4, 4],
    scale: { root: 2, mode: "minor" },
    playback: "loop",
    lengthTicks,
    loop: { startTick: 0, endTick: lengthTicks },
    tracks,
    patterns,
    clips: patterns.map(p => ({ id: p.id, trackId: p.id, patternId: p.id, startTick: 0, repeats: 1, transpose: 0 })),
    sections: ["Lanterns", "Fresh tracks", "Between the pines", "Back through the yard"].map((name, i) => ({
      id: `snowball-${i}`,
      name,
      startTick: i * 8 * BAR,
      lengthTicks: 8 * BAR,
    })),
    patches: winterPatches.map(patch => ({ ...patch })),
  };
}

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
  const lengthTicks = roots.length * BAR;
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
      startTick: bar * BAR + Math.round(beat * PPQ),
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
