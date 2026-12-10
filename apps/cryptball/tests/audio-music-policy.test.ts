import { describe, it, expect } from 'vitest';
import { createCryptballSession, createInitialState } from '../sim/session';
import { musicIntent, musicObservation, transitionSting } from '../src/audio-music-policy';
describe('confirmed music policy', () => {
  it('makes timed pressure depend on both time and close score', () => {
    const s = createInitialState(); s.phase = 'play'; s.remainingTicks = 1200;
    expect(musicIntent(s).pressure).toBe(1);
    s.score = [4, 0]; expect(musicIntent(s).pressure).toBe(0);
    s.overtime = true; expect(musicIntent(s).pressure).toBe(1);
  });
  it('handles Volley win by two and the hard cap', () => {
    const s = createInitialState(); s.sportId = 'rift-volley';
    for (const [score, pressure] of [[[10, 10], 0], [[11, 10], 1], [[14, 14], 1], [[9, 8], 0], [[10, 8], 1]] as const) {
      s.score = [...score]; expect(musicIntent(s).pressure).toBe(pressure);
    }
  });
  it.each(['crypt-dodge', 'snowball-teams'] as const)('%s reduces round pauses and distinguishes round from final victory', sportId => {
    const s = createCryptballSession({ sportId }).observe();
    expect(musicIntent(s).scene).toBe(sportId === 'snowball-teams' ? 'snowball' : 'crypt-dodge');
    s.phase = 'play'; s.score = [1, 0]; expect(musicIntent(s).pressure).toBe(1);
    const before = musicObservation(s);
    s.tick++; s.phase = 'goal'; s.dodge!.subphase = 'round-end'; s.score = [1, 1];
    expect(musicIntent(s).pressure).toBe(0);
    expect(transitionSting(before, musicObservation(s), s, 0)).toBe('point');
  });
  it('escalates Guardian stage, health, ally down and time; shared results avoid a false win', () => {
    const s = createCryptballSession({ sportId: 'crypt-guardian' }).observe();
    s.phase = 'play'; s.remainingTicks = 3600; s.guardian!.stage = 2;
    expect(musicIntent(s).pressure).toBe(.5);
    s.guardian!.hp = 75; expect(musicIntent(s).pressure).toBe(1);
    s.guardian!.hp = 300; Object.values(s.guardian!.athletes)[0]!.status = 'down'; expect(musicIntent(s).pressure).toBe(1);
    Object.values(s.guardian!.athletes)[0]!.status = 'active'; s.remainingTicks = 1800; expect(musicIntent(s).pressure).toBe(1);
    const ordinary = createInitialState(); ordinary.phase = 'play'; const before = musicObservation(ordinary);
    ordinary.tick++; ordinary.phase = 'results'; ordinary.winner = 0;
    expect(transitionSting(before, musicObservation(ordinary), ordinary, null)).toBe(null);
    expect(transitionSting(before, musicObservation(ordinary), ordinary, 1)).toBe('defeat');
  });
});

it("warns about the Snowball clock and scores results by individual winner", () => {
  const s = createCryptballSession({ sportId: 'snowball' }).observe();
  expect(musicIntent(s)).toMatchObject({ scene: 'snowball', pressure: 0, alert: false });
  s.phase = 'play';
  s.snowball!.clock = 601;
  const before = musicObservation(s);
  expect(before.intent).toMatchObject({ scene: 'snowball', pressure: 0, alert: false });
  s.tick++;
  s.snowball!.clock = 600;
  const warning = musicObservation(s);
  expect(warning.intent).toMatchObject({ scene: 'snowball', pressure: 1, alert: true });
  expect(transitionSting(before, warning, s, 0)).toBe('match-point');
  s.tick++;
  s.phase = 'results';
  expect(musicIntent(s)).toMatchObject({ scene: 'results', pressure: 0, alert: false });
  s.snowball!.winnerId = s.controlledId;
  expect(musicIntent(s, s.controlledId).scene).toBe('snowball-win');
  expect(musicIntent(s, null).scene).toBe('snowball-neutral');
  s.snowball!.winnerId = s.players.find(p => p.id !== s.controlledId)!.id;
  expect(musicIntent(s, s.controlledId).scene).toBe('snowball-loss');
  expect(transitionSting(warning, musicObservation(s), s, 0)).toBeNull();
});
