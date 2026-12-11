import { M2Audio, type Patch, type Score } from "@onepage/game-runtime/audio";
import { AudioEngine, renderPerformanceVoice, type PlaybackOptions } from "@onepage/music-web-audio";
import type { Observation, CryptballEvent } from "./contract";
import { cryptballScore, cryptScore, cryptSting, type CryptScoreId, type CryptStingKind } from "./audio-score";
import { compileScore } from "@onepage/music-core/runtime";
import { musicObservation, transitionSting, continuousMusic, type MusicObservation, type MusicStamp } from "./audio-music-policy";
import { eventCue, specialCue, snowballEffectCue, EFFECT_MIX_GAIN, type AudioCue, type CueVoice } from "./audio-effects";
import { SnowballEffectMix, type SnowballEffectEvent } from "./snowball-effect-mix";
import { SnowballClosePass } from "./snowball-close-pass";
import { snowballAudioEvent } from "./snowball-audio-events";
import { aimHeading } from "../sim/rules";
import { isSnowballSport } from "../sim/sports-spec";
import garageMittensUrl from "./assets/garage-mittens.wav?url";

/** The app owns its eight effect voices, the Garage Mittens loop and music gain automation. The synth
 * remains the sole context/transport owner; M2Audio gates all unlock/mute/lifecycle.
 * Effects connect before the master/protection, never to the post-limiter tap.
 * The shared runtime has no persistent independent music-volume setter, so this
 * local policy uses its public graph taps rather than restarting the transport. */
export class CourtMixer {
  private scene: CryptScoreId = 'menu';
  private score = cryptScore('menu');
  private playGeneration = 0;
  private starting = false;
  private pendingSting: CryptStingKind | null = null;
  cueSting(kind: CryptStingKind) { if (this.starting) this.pendingSting = kind; else this.sting(kind); }
  private pressure = 0;
  private pressureUntil = 0;
  private pressurePending: { target: number; at: number } | null = null;
  private readonly pressureTracks = ['pressure-pulse', 'pressure-drums'];
  selectScene(scene: CryptScoreId) {
    if (this.scene === scene) return false;
    this.scene = scene; this.score = cryptScore(scene);
    this.pressureUntil = 0; this.pressurePending = null;
    return true;
  }
  setPressure(target: number, hydrate = false) {
    if (hydrate) {
      this.pressure = target; this.pressurePending = null; this.pressureUntil = 0;
      for (const id of this.pressureTracks) this.synth.setTrackGain(id, target);
      return;
    }
    const now = this.currentTime;
    if (this.pressurePending && now >= this.pressurePending.at) {
      this.pressure = this.pressurePending.target; this.pressurePending = null;
    }
    if (target === (this.pressurePending?.target ?? this.pressure)) return;
    // Each request replaces only future automation. An audible change holds two
    // bars and takes a full bar to fade; all timing comes from this device.
    const bar = 240 / this.score.bpm;
    const origin = this.synth.transportOrigin;
    const earliest = Math.max(now + .16, this.pressureUntil);
    const at = this.pressurePending && now < this.pressurePending.at ? this.pressurePending.at : origin + Math.max(0, Math.ceil((earliest - origin) / bar)) * bar;
    for (const id of this.pressureTracks) this.synth.setTrackGain(id, target, at, bar);
    this.pressurePending = { target, at }; this.pressureUntil = at + 2 * bar;
  }
  sting(kind: CryptStingKind) {
    this.prune();
    const destination = this.synth.readMixTaps().music;
    if (!this.music || !destination || destination.context.state !== 'running') return;
    const score = cryptSting(kind);
    const notes = compileScore(score);
    // One sting replaces the previous musical accent; effects have their own cap.
    for (const v of this.voices.filter(v => v.music)) v.stop();
    this.voices = this.voices.filter(v => !v.music);
    for (const note of notes) {
      if (this.voices.length >= 8 || this.activeVoiceCount >= 32) break;
      const patch = score.patches.find(p => p.id === note.patchId)!;
      const rendered = renderPerformanceVoice(destination.context, destination, patch, note.pitch, note.velocity,
        this.currentTime + note.startTick * 60 / (score.bpm * 480), note.durationTicks * 60 / (score.bpm * 480), note.gain * .7, note.pan);
      this.voices.push({ stop: () => rendered.stop(), end: rendered.end, priority: true, music: true });
    }
    this.duck();
  }
  private music = .7;
  private effects = .8;
  private duckUntil = 0;
  private boundContext: BaseAudioContext | null = null;
  private garageMittensBuffer: Promise<AudioBuffer> | null = null;
  private garageMittensLoad: AbortController | null = null;
  private garageMittensRetry: ReturnType<typeof setTimeout> | undefined;
  private garageMittensVoice: { source: AudioBufferSourceNode; trim: GainNode } | null = null;
  private readonly contextChanged = () => {
    if (this.boundContext?.state !== "running") {
      this.clearVoices();
      this.stopGarageMittens();
    }
  };
  private bindGraph() {
    const context = this.synth.readMixTaps().preProtection?.context ?? null;
    if (context === this.boundContext) return;
    this.boundContext?.removeEventListener?.("statechange", this.contextChanged);
    this.clearVoices();
    this.stopGarageMittens();
    this.boundContext = context;
    context?.addEventListener?.("statechange", this.contextChanged);
  }
  private voices: { stop: () => void; end: number; priority: boolean; music?: boolean }[] = [];
  pan = 0;
  priority = false;
  voice: CueVoice | null = null;
  constructor(private readonly synth = new AudioEngine()) {}
  get currentTime() { return this.synth.currentTime; }
  get activeVoiceCount() { this.prune(); return this.synth.activeVoiceCount + this.voices.length + Number(!!this.garageMittensVoice); }
  get isPlaying() { return this.synth.isPlaying; }
  async enable() { await this.synth.enable(); this.synth.prepareMixCaptureTaps(); this.bindGraph(); this.applyMusic(); }
  private loadGarageMittens(context: BaseAudioContext) {
    if (this.garageMittensBuffer) return this.garageMittensBuffer;
    const load = new AbortController();
    this.garageMittensLoad = load;
    this.garageMittensBuffer = (async () => {
      try {
        const response = await fetch(garageMittensUrl, { signal: load.signal });
        if (!response.ok) throw Error(`Garage Mittens download failed (${response.status})`);
        const bytes = await response.arrayBuffer();
        load.signal.throwIfAborted();
        return await context.decodeAudioData(bytes);
      } catch (error) {
        this.garageMittensBuffer = null;
        throw error;
      } finally {
        this.garageMittensLoad = null;
      }
    })();
    return this.garageMittensBuffer;
  }
  private startGarageMittens(buffer: AudioBuffer, bus: GainNode) {
    const context = bus.context;
    const source = context.createBufferSource();
    const trim = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    // The approved mix runs the recording at .075 with the music slider at .7.
    trim.gain.value = .075 / .7;
    const origin = this.synth.transportOrigin;
    const when = Math.max(origin, context.currentTime);
    source.start(when, (when - origin) % buffer.duration);
    source.connect(trim);
    trim.connect(bus);
    this.garageMittensVoice = { source, trim };
  }
  private async joinGarageMittens(bus: GainNode, token: number, attempt = 0) {
    const active = () => token === this.playGeneration && this.scene === 'snowball'
      && this.synth.isPlaying && bus.context.state === 'running';
    try {
      const buffer = await this.loadGarageMittens(bus.context);
      if (active()) this.startGarageMittens(buffer, bus);
    } catch (error) {
      if (!active()) return;
      if (attempt < 2) {
        this.garageMittensRetry = setTimeout(() => {
          void this.joinGarageMittens(bus, token, attempt + 1);
        }, attempt === 0 ? 1500 : 6000);
      } else {
        console.warn('Garage Mittens backing track unavailable', error);
      }
    }
  }
  private stopGarageMittens() {
    clearTimeout(this.garageMittensRetry);
    const voice = this.garageMittensVoice;
    if (!voice) return;
    this.garageMittensVoice = null;
    voice.source.stop();
    voice.source.disconnect();
    voice.trim.disconnect();
  }
  async play(_score: Score, options?: PlaybackOptions) {
    const token = ++this.playGeneration;
    this.starting = true;
    const score = this.score;
    const garageMittens = this.scene === 'snowball';
    this.clearVoices();
    this.stopGarageMittens();
    try {
      await this.synth.play(score, { ...options, energy: 2 });
      if (token !== this.playGeneration) return;
      const taps = this.synth.prepareMixCaptureTaps();
      this.bindGraph(); this.applyMusic();
      this.setPressure(this.pressurePending?.target ?? this.pressure, true);
      if (garageMittens && taps.music) void this.joinGarageMittens(taps.music, token);
      const sting = this.pendingSting;
      if (sting) this.sting(sting);
    } catch (error) {
      if (token === this.playGeneration) {
        this.stopGarageMittens();
        this.synth.stop();
        throw error;
      }
    } finally {
      if (token === this.playGeneration) {
        this.starting = false;
        this.pendingSting = null;
      }
    }
  }
  setEnergy(_energy: number) { /* All synchronized layers run; pressure uses track gain. */ }
  setVolumes(music: number, effects: number) {
    this.music = Number.isFinite(music) ? Math.max(0, Math.min(1, music)) : .7;
    this.effects = Number.isFinite(effects) ? Math.max(0, Math.min(1, effects)) : .8;
    this.applyMusic();
    for (const v of this.voices.filter(v => v.music ? this.music === 0 : this.effects === 0)) v.stop();
    this.voices = this.voices.filter(v => v.music ? this.music !== 0 : this.effects !== 0);
  }
  private applyMusic() {
    const bus = this.synth.readMixTaps().music;
    if (!bus) return;
    const now = this.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setTargetAtTime(this.music * (now < this.duckUntil ? .66 : 1), now, .018);
    if (now < this.duckUntil) bus.gain.setTargetAtTime(this.music, this.duckUntil, .17);
  }
  duck() { this.duckUntil = Math.max(this.duckUntil, this.currentTime + .25); this.applyMusic(); }
  private prune() { this.voices = this.voices.filter(v => v.end > this.currentTime); }
  previewNote(p: Patch, pitch: number, velocity = .6, duration = .1, gain = .7) {
    return this.tryPreviewNote(p, pitch, velocity, duration, gain) ?? (() => {});
  }
  tryPreviewNote(patch: Patch, pitch: number, velocity = .6, duration = .1, gain = .7) {
    this.prune();
    const destination = this.synth.readMixTaps().preProtection;
    if (this.effects === 0 || !destination || destination.context.state !== "running") return null;
    if (this.voices.length >= 8) {
      if (!this.priority) return null;
      const victim = this.voices.findIndex(v => !v.priority);
      // A major cue may replace the oldest major cue, keeping the hard cap.
      this.voices.splice(victim < 0 ? 0 : victim, 1)[0]!.stop();
    }
    if (this.activeVoiceCount >= 32) return null;
    const descriptor = this.voice;
    const delay = descriptor?.delay ?? 0;
    const rendered = renderPerformanceVoice(destination.context, destination, patch, pitch,
      descriptor?.velocity ?? velocity, this.currentTime + delay, duration,
      (descriptor?.gain ?? gain) * this.effects * EFFECT_MIX_GAIN, this.pan);
    const item = { stop: () => rendered.stop(), end: rendered.end, priority: this.priority };
    this.voices.push(item);
    return () => { item.stop(); this.voices = this.voices.filter(v => v !== item); };
  }
  private clearVoices() { for (const v of this.voices) v.stop(); this.voices = []; }
  stop() { this.playGeneration++; this.starting = false; this.pendingSting = null; if (this.pressurePending) this.pressure = this.pressurePending.target; this.pressurePending = null; this.clearVoices(); this.stopGarageMittens(); this.duckUntil = 0; this.synth.stop(); }
  async dispose() {
    this.stop();
    this.garageMittensLoad?.abort();
    this.garageMittensBuffer = null;
    this.boundContext?.removeEventListener?.("statechange", this.contextChanged);
    this.boundContext = null;
    await this.synth.dispose();
  }
}

export class CryptballAudio {
  readonly engine: M2Audio;
  private musicPrevious: MusicObservation | null = null;
  private lastBoard = -99;
  private seen = new Set<string>();
  private localPackEnd?: number;
  private lastReady?: number;
  private readonly closePass = new SnowballClosePass();
  private readonly snowballEffects = new SnowballEffectMix();
  private previous: Pick<Observation, "tick" | "specials"> | null = null;
  private readonly base = cryptballScore();
  constructor(onError: (text: string) => void, private readonly mixer = new CourtMixer()) {
    this.engine = new M2Audio({ score: this.base, engine: mixer, onError });
  }
  resetMatch() {
    this.lastBoard = -99; this.seen.clear(); this.previous = null;
    this.localPackEnd = this.lastReady = undefined;
    this.snowballEffects.reset();
    this.closePass.reset();
    this.musicPrevious = null; this.mixer.selectScene('cryptball'); this.mixer.setPressure(0, true);
    this.engine.reset();
  }
  titleCue() {
    this.previous = null; this.musicPrevious = null;
    if (this.mixer.selectScene('menu')) this.engine.reset();
    this.mixer.setPressure(0, true); void this.engine.resume();
  }
  /** Authoritative-only channel. Prediction is deliberately confined to tick(). */
  get lastMusicStamp() { return this.musicPrevious?.stamp; }
  observeMusic(state: Observation, stamp?: MusicStamp, controlledTeam: 0|1|null = null) {
    const previous = this.musicPrevious;
    const beforeStamp = previous?.stamp;
    if (stamp && beforeStamp && stamp.matchId === beforeStamp.matchId && stamp.epoch === beforeStamp.epoch &&
      (stamp.generation < beforeStamp.generation || (stamp.generation === beforeStamp.generation && stamp.snapshotSeq <= beforeStamp.snapshotSeq))) return;
    const next = musicObservation(state, stamp, controlledTeam === null ? null : state.controlledId);
    // Duplicate snapshots do not consume transitions or cancel queued automation.
    if (previous && previous.tick === next.tick && JSON.stringify(previous.stamp) === JSON.stringify(next.stamp)) return;
    const continuous = previous !== null && continuousMusic(previous, next);
    const sting = previous && continuous ? transitionSting(previous, next, state, controlledTeam) : null;
    if (this.mixer.selectScene(next.intent.scene)) this.engine.reset();
    this.mixer.setPressure(next.intent.pressure, !continuous || state.phase === 'results');
    const status = this.engine.stats();
    if (sting && status.unlocked && !status.muted && !status.paused) this.mixer.cueSting(sting);
    if (next.intent.attackTell && !previous?.intent.attackTell) this.mixer.duck();
    this.musicPrevious = next;
  }
  volumes(music: number, effects: number) { this.mixer.setVolumes(music, effects); }
  private emit(cue: AudioCue, key: string, tick: number, x = 0, gain = 1) {
    this.mixer.pan = Math.max(-.6, Math.min(.6, x / 256 / 240));
    this.mixer.priority = cue.priority ?? false;
    const acceptedBefore = this.engine.stats().acceptedSounds;
    cue.voices.forEach((voice,index) => {
      this.mixer.voice = gain === 1 ? voice : { ...voice, gain: (voice.gain ?? .7) * gain };
      this.engine.effect(`${key}:${index}`, voice.patch, voice.pitch, voice.duration, tick);
    });
    this.mixer.voice = null; this.mixer.priority = false;
    // No side effect from muted/locked/paused effects, including gain ducking.
    const stats = this.engine.stats();
    if (cue.duck && stats.acceptedSounds > acceptedBefore) this.mixer.duck();
  }
  confirmedFlights(state: Observation, generation: number) {
    const pass = this.closePass.sample(state, generation);
    if (pass) {
      const cue = snowballEffectCue({ type: "snowball-close-pass", tick: state.tick }, "local")!;
      this.emit(cue, `pass:${state.tick}:${pass.key}`, state.tick, pass.pan);
    }
  }
  tick(state: Observation, events: readonly CryptballEvent[], authoritative = false, snowballListenerId: string | null = state.controlledId) {
    const previous = this.previous;
    const restored = previous !== null && state.tick < previous.tick;
    const winter = isSnowballSport(state.sportId);
    if (restored && winter) this.snowballEffects.resetTimeline();
    const snowballEvents: SnowballEffectEvent[] = [];
    // Battle Royale draws the local inventory and flight from prediction.
    // Mirror only the visible transitions here. Teams confirms both on receipt.
    const local = authoritative && snowballListenerId === state.controlledId
      ? state.snowball?.athletes[state.controlledId] : undefined;
    const onsets: CryptballEvent[] = [];
    if (local && previous && !restored && state.tick - previous.tick <= 4) {
      for (const shot of state.snowball!.shots) {
        if (shot.ownerId !== snowballListenerId || shot.spawnTick <= previous.tick) continue;
        onsets.push({ ...shot, type: "snowball-throw", tick: shot.spawnTick,
          playerId: shot.ownerId, heading: aimHeading(shot.vx, shot.vy) });
      }
      if (local.phase === "ready" && this.localPackEnd !== undefined &&
          Math.abs(state.tick - this.localPackEnd) <= 4)
        onsets.push({ type: "snowball-ready", tick: state.tick, playerId: state.controlledId });
    }
    this.localPackEnd = local?.phase === "gather" ? local.actionEnd : undefined;
    for (const [index,event] of (onsets.length ? [...events, ...onsets] : events).entries()) {
      // Online intake already excludes reconnect history. Predicted display ticks
      // may run ahead of newly delivered authority, so they cannot age events.
      if (!authoritative && (restored || (!previous && event.tick < state.tick) || (previous && event.tick < previous.tick))) continue;
      const origin = event.origin;
      const snow = winter ? snowballAudioEvent(event, state.sportId) : null;
      const onset = snow?.type === "slide" || snow?.type === "snowball-gather";
      if (snow && event.predicted && (!onset || !origin || snow.playerId !== snowballListenerId)) continue;
      const self = local && snow?.playerId === snowballListenerId;
      // A receipt may follow the observed completion by several ticks. Another
      // legal pack takes 30 ticks, so a short correction cannot be a new one.
      if (self && snow?.type === "snowball-ready") {
        if (this.lastReady !== undefined && Math.abs(event.tick - this.lastReady) < 15) continue;
        this.lastReady = event.tick;
      }
      const key = self && snow?.type === "snowball-throw" && typeof snow.sequence === "number"
        ? `flight:${snow.playerId}:${snow.sequence}`
        : origin && (event.predicted || onset)
        ? `prediction:${origin.epoch}:${origin.generation}:${origin.participantId}:${origin.seq}:${origin.eventKind}:${origin.ordinal}`
        : Number.isSafeInteger(event.epoch) && Number.isSafeInteger(event.counter)
        ? `${event.epoch}:${event.counter}` : `${event.tick}:${index}:${JSON.stringify(event)}`;
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value!);
      if (snow) {
        snowballEvents.push({ event: snow, key });
        continue;
      }
      const cue = eventCue(event, state.sportId);
      if (!cue) continue;
      if (["board", "post"].includes(event.type)) {
        if (event.tick - this.lastBoard < 5) continue;
        this.lastBoard = event.tick;
      }
      this.emit(cue, key, event.tick, event.x);
    }
    for (const { event, key, perspective, gain, panX } of this.snowballEffects.select(state, snowballEvents, snowballListenerId)) {
      const cue = snowballEffectCue(event, perspective);
      if (cue) this.emit(cue, key, event.tick, panX, gain);
    }
    // Only a phase crossed in a continuous observed activation can produce a
    // rush/scrape. Rejoining an already active move never invents its old tell.
    if (previous && !restored && state.tick > previous.tick) state.specials.forEach((special,team) => {
      const before = previous.specials[team]?.active, active = special.active;
      const kind = state.teamIds[team];
      const tell = kind === "rams" ? 9 : 6;
      if ((kind === "rams" || kind === "gators") && before && active && before.playerId === active.playerId &&
        state.tick - previous.tick <= 6 && active.stoppedTicks < 0 && active.elapsedTicks < (kind === "gators" && state.sportId === "cryptcheck" ? 24 : 30) &&
        before.elapsedTicks < tell && active.elapsedTicks >= tell && active.elapsedTicks - before.elapsedTicks === state.tick - previous.tick) {
        const player = state.players.find(p => p.id === active.playerId);
        this.emit(specialCue(kind, "active"), `phase:${state.tick - active.elapsedTicks}:${team}`, state.tick, player?.x);
      }
    });
    // Keep only the tiny data needed for transition detection, not a mutable
    // simulation reference (local observations can share their active object).
    this.previous = { tick: state.tick, specials: structuredClone(state.specials) };
  }
}
