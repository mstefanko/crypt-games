import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('@onepage/game-runtime/pixi',async original=>{
  const runtime=await original<typeof import('@onepage/game-runtime/pixi')>();
  return {...runtime,Text:class extends runtime.Container{text='';anchor={set:()=>{}};}};
});
import { AtlasLoader, Container, Sprite, Texture, type AtlasManifest, type PixiStage } from '@onepage/game-runtime/pixi';
import { CryptballPresenter } from '../src/presenter';
import { createCryptballSession } from '../sim/session';
import { projectCourt } from '../src/projection';
import { spriteHeading } from '../src/animation';
import { DODGE } from '../sim/modes/crypt-dodge/spec';
import { WinterArena } from '../src/winter-arena';
import { snowballPoseId } from '../src/online/poses';
import { snowballHeightAt, teamSnowballFlight } from '../sim/modes/snowball/flight';
import type { Observation } from "../src/contract";
const manifest:AtlasManifest=JSON.parse(readFileSync(new URL('../public/assets/cryptball-new-modes/manifest.json',import.meta.url),'utf8'));
function setup(sport:'crypt-dodge'|'crypt-guardian'|'snowball'|'snowball-teams'){
  const canvas={dataset:{}} as HTMLCanvasElement;
  const stage={canvas,layers:{ground:new Container(),actors:new Container(),effects:new Container(),hud:new Container()},camera:{}} as unknown as PixiStage;
  const presenter=new CryptballPresenter(stage);
  const atlas={manifest,texture:vi.fn((_frame: string)=>Texture.EMPTY),clip:(id:string)=>({frames:(manifest.clips?.[id]??[]).map(name=>({...manifest.frames[name],texture:Texture.EMPTY})),mirrorable:false}),dispose:()=>{}};
  Object.assign(presenter,{loaded:true,newLoaded:true,sport,newAtlas:atlas});
  return {canvas,presenter,atlas,sprites:(presenter as unknown as {sprites:Map<string,Sprite>}).sprites};
}

it('caps decorative snowfall after a long render gap even when the presentation tick rewinds', () => {
  const { presenter } = setup('snowball');
  const winterAtlas = new AtlasLoader();
  winterAtlas.manifest = JSON.parse(readFileSync(new URL('../public/assets/snowball/manifest.json', import.meta.url), 'utf8'));
  const winter = new WinterArena(winterAtlas, new Container());
  Object.assign(presenter, { winter, winterAtlas });
  const observation = createCryptballSession({ sportId: 'snowball' }).observe();
  observation.phase = 'play';
  observation.tick = 100;
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const positions = () => winter.weather.children.map(({ x, y }) => [x, y]);
  try {
    presenter.render(observation, [], false, {}, observation.tick, 1, true);
    const before = positions();
    clock.mockReturnValue(10_100);
    observation.tick = 90;
    presenter.render(observation, [], false, {}, observation.tick, 1, true);
    const after = positions();
    expect(after).not.toEqual(before);
    for (const [index, [x, y]] of after.entries()) {
      expect(x - before[index][0]).toBeGreaterThanOrEqual(0);
      expect(x - before[index][0]).toBeLessThanOrEqual(1);
      expect(y - before[index][1]).toBeGreaterThanOrEqual(1);
      expect(y - before[index][1]).toBeLessThanOrEqual(2);
    }
  } finally {
    clock.mockRestore();
    presenter.dispose();
  }
});
it('held Dodge ball uses sampled hand coordinates on the same tick, including the catch contact pose',()=>{
  const {presenter,sprites}=setup('crypt-dodge'),s=createCryptballSession({sportId:'crypt-dodge'}).observe(),p=s.players[0];
  s.tick=100;s.phase='play';s.dodge!.ball.state='held';s.dodge!.ball.holderId=p.id;s.dodge!.athletes[p.id].catchKind=null;
  p.slideTicks=p.slideRecovery=p.staggerTicks=0;p.charging=false;
  presenter.render(s);
  let foot=projectCourt(p.x/256,p.y/256),frame=manifest.frames[`new.ivory.carry.${spriteHeading(p.heading)}`];
  expect(sprites.get('ball')!.x).toBe(Math.round(foot.x)+frame.anchors!.hand!.x-frame.pivot!.x);
  expect(sprites.get('ball')!.y).toBe(Math.round(foot.y)+frame.anchors!.hand!.y-frame.pivot!.y);
  presenter.render(s,[{type:'dodge-catch',tick:100,playerId:p.id,epoch:1,counter:1}]);
  frame=manifest.frames[`new.ivory.catch-contact.${spriteHeading(p.heading)}`];
  expect(sprites.get('ball')!.x).toBe(Math.round(foot.x)+frame.anchors!.hand!.x-frame.pivot!.x);
  expect(sprites.get('ball')!.y).toBe(Math.round(foot.y)+frame.anchors!.hand!.y-frame.pivot!.y);
  presenter.dispose();
});

it("samples held and visible Dodge balls once and restores the corresponding Classic layers", () => {
  const { presenter, sprites } = setup("crypt-dodge");
  const state = createCryptballSession({ sportId: "crypt-dodge", mode: "practice" }).observe();
  const [first, second] = state.dodge!.balls;
  const holder = state.players[0];
  Object.assign(first.mode, { state: "held", holderId: holder.id });
  Object.assign(state.dodge!.ball, first.mode);
  Object.assign(second.mode, { state: "hostile-flight", holderId: null });
  second.physical.z = 12 * 256;
  const catchEvent = { type: "dodge-catch", tick: state.tick, playerId: holder.id, epoch: 1, counter: 1 };
  const sample = () => presenter.render(state, [catchEvent], false, {}, state.tick, .5, false, false, false, null, undefined, true)!;
  const result = sample();
  expect(result.events).toEqual([catchEvent]);
  expect(result.balls).toEqual([
    expect.objectContaining({ id: first.id, holderId: holder.id, alpha: .5 }),
    expect.objectContaining({ id: second.id, holderId: null, lift: 12 }),
  ]);
  expect(result.actors.find(actor => actor.id === holder.id)?.clip).toBe("catch-contact");
  presenter.setDiorama(true);
  expect(sprites.get("ball")?.renderable).toBe(false);
  expect(sprites.get(`ball.extra.${second.id}`)?.renderable).toBe(false);
  expect(sprites.get(`shadow.${holder.id}`)?.renderable).toBe(false);
  expect(sprites.get(`badge.${holder.id}`)?.renderable).toBe(true);
  second.retired = true;
  const corrected = sample();
  expect(corrected.events).toEqual([]);
  expect(corrected.balls.map(ball => ball.id)).toEqual([first.id]);
  presenter.setDiorama(false);
  expect(sprites.get("ball")?.renderable).toBe(true);
  expect(sprites.get(`ball.extra.${second.id}`)?.visible).toBe(false);
  presenter.dispose();
});

it("uses the interpolated Royale shot age and retains snowfall when scenery switches to 3D", () => {
  const { presenter, sprites } = setup("snowball");
  const winterAtlas = new AtlasLoader();
  winterAtlas.manifest = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
  const winter = new WinterArena(winterAtlas, new Container());
  winter.show(true);
  Object.assign(presenter, { winter, winterAtlas });
  const state: Observation = createCryptballSession({ sportId: "snowball" }).observe();
  const player = state.players[0];
  const shot = { ownerId: player.id, sequence: 3, x: 10 * 256, y: -20 * 256, z: 18 * 256,
    vx: 80, vy: 15, spawnTick: 50, expiresTick: 80, charge: 0 };
  state.tick = 55;
  state.snowball!.shots = [shot];
  state.snowballAges = { [snowballPoseId(shot)]: 8.5 };
  presenter.setDiorama(true);
  const frame = presenter.render(state, [], false, {}, 54.5, .65, true, false, false, null, undefined, true)!;
  expect(frame.tick).toBe(54.5);
  expect(frame.balls.find(ball => ball.id === snowballPoseId(shot))).toEqual(expect.objectContaining({
    ...projectCourt(10, -20, "snowball"),
    lift: snowballHeightAt(shot.z, 30, 8.5) / 256,
    alpha: .65,
  }));
  expect(winter.backdrop.renderable).toBe(false);
  expect(winter.weather.visible).toBe(true);
  expect(sprites.get("ball.extra.shot.0")?.renderable).toBe(false);
  presenter.setDiorama(false);
  expect(winter.backdrop.renderable).toBe(true);
  expect(sprites.get("ball.extra.shot.0")?.renderable).toBe(true);
  presenter.dispose();
});

it("uses native Teams flight height and samples loose snowballs on the ground", () => {
  const { presenter } = setup("snowball-teams");
  const winterAtlas = new AtlasLoader();
  winterAtlas.manifest = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
  Object.assign(presenter, { winter: new WinterArena(winterAtlas, new Container()), winterAtlas });
  const state: Observation = createCryptballSession({ sportId: "snowball-teams", mode: "practice" }).observe();
  const [thrown, loose] = state.dodge!.balls;
  const age = 5.5;
  state.tick = 10;
  state.snowballAges = { [`ball:${thrown.id}`]: age };
  Object.assign(thrown.mode, { state: "hostile-flight", holderId: null, releaseTick: 3 });
  Object.assign(thrown.physical, { x: 17 * 256, y: 12 * 256, z: 24 * 256, vx: 175 * 256, rx: 147 });
  Object.assign(loose.mode, { state: "dead-loose", holderId: null, releaseTick: 3 });
  loose.physical.z = 0;
  const frame = presenter.render(state, [], false, {}, state.tick, 1, false, false, false, null, undefined, true)!;
  const flight = teamSnowballFlight(thrown.physical, age, { x: thrown.mode.lastX, y: thrown.mode.lastY });
  expect(frame.balls.find(ball => ball.id === thrown.id)).toMatchObject({
    ...projectCourt(17, 12, "snowball-teams"),
    lift: snowballHeightAt(thrown.physical.z, flight.duration, age) / 256,
  });
  expect(frame.balls.find(ball => ball.id === loose.id)?.lift).toBe(0);
  expect(new Set(frame.balls.map(ball => ball.id)).size).toBe(state.dodge!.balls.length);
  presenter.dispose();
});
it('draws readiness on both held balls through windup, then hides it at expiry', () => {
  const {presenter, sprites} = setup('crypt-dodge');
  const s = createCryptballSession({sportId: 'crypt-dodge', mode: 'practice'}).observe();
  const [first, second] = s.dodge!.balls;
  s.tick = 100;
  s.phase = 'play';
  for (const [index, entry] of [first, second].entries()) {
    const p = s.players[index];
    const athlete = s.dodge!.athletes[p.id];
    Object.assign(entry.mode, {state: 'held', holderId: p.id});
    athlete.fireReturnUntil = s.tick + DODGE.fireReturnTicks;
    athlete.pendingThrow = {releaseTick: s.tick + DODGE.throwTell, heading: p.heading, charge: DODGE.chargeTicks};
  }
  Object.assign(s.dodge!.ball, first.mode);
  presenter.render(s);
  for (const [index, entry] of [first, second].entries()) {
    const ball = sprites.get(index === 0 ? 'ball' : `ball.extra.${entry.id}`)!;
    const flame = sprites.get(`mode.fire.${entry.id}`)!;
    expect(flame.visible).toBe(true);
    expect(flame.scale.x).toBe(1);
    expect(flame.rotation).toBe(0);
    expect(flame.x).toBe(ball.x);
    expect(flame.y).toBe(ball.y - 10);
    expect(flame.zIndex).toBeGreaterThan(ball.zIndex);
  }
  presenter.render(s, [
    {type: 'dodge-catch', tick: s.tick, ballId: first.id},
    {type: 'dodge-catch', tick: s.tick - 3, ballId: second.id},
  ]);
  for (const [index, entry] of [first, second].entries()) {
    const ball = sprites.get(index === 0 ? 'ball' : `ball.extra.${entry.id}`)!;
    const flame = sprites.get(`mode.fire.${entry.id}`)!;
    expect(ball.pivot.y).toBe(index === 0 ? 11 : 14);
    expect(flame.x).toBe(Math.round(ball.x + (index === 0 ? 0 : .5)));
    expect(flame.y).toBe(ball.y - ball.pivot.y + 2);
    expect(flame.zIndex).toBeGreaterThan(ball.zIndex);
  }
  s.tick += DODGE.fireReturnTicks;
  presenter.render(s);
  for (const entry of [first, second]) expect(sprites.get(`mode.fire.${entry.id}`)!.visible).toBe(false);
  presenter.dispose();
});
it('layers simultaneous flames at each moving ball and reuses sprites through flicker, contact and retirement', () => {
  const {presenter, sprites, atlas} = setup('crypt-dodge');
  const s = createCryptballSession({sportId: 'crypt-dodge', mode: 'practice'}).observe();
  const [first, second] = s.dodge!.balls;
  s.tick = 100;
  s.phase = 'play';
  for (const [index, entry] of [first, second].entries()) {
    entry.retired = false;
    Object.assign(entry.mode, {state: 'hostile-flight', holderId: null, powered: true, fireReturn: true, throwId: index + 1});
    const dir = index ? -1 : 1;
    Object.assign(entry.physical, {x: -30 * dir * 256, y: 80 * dir * 256, z: 17 * 256, vx: 250 * dir * 256, vy: -100 * dir * 256, vz: 38 * dir * 256});
  }
  Object.assign(s.ball, first.physical);
  Object.assign(s.dodge!.ball, first.mode);
  presenter.render(s);
  const flames = [first, second].map(entry => sprites.get(`mode.fire.${entry.id}`)!);
  for (const [index, entry] of [first, second].entries()) {
    const flame = flames[index];
    const ball = sprites.get(index === 0 ? 'ball' : `ball.extra.${entry.id}`)!;
    const {x, y, vx, vy, vz} = entry.physical;
    const from = projectCourt(x / 256, y / 256);
    const to = projectCourt((x + vx / 60) / 256, (y + vy / 60) / 256);
    const angle = Math.atan2(to.y - from.y - vz / (256 * 60), to.x - from.x);
    expect(flame.visible).toBe(true);
    expect(flame.scale.x).toBe(1);
    expect(flame.rotation).toBe(angle);
    expect(flame.x).toBe(Math.round(ball.x + Math.cos(angle)));
    expect(flame.y).toBe(Math.round(ball.y - 6 + Math.sin(angle)));
    expect(flame.zIndex).toBeLessThan(ball.zIndex);
    expect(ball.tint).toBe(0xffffff);
  }
  expect(atlas.texture).toHaveBeenCalledWith('new.object.fire-flight-1');
  expect(atlas.texture).toHaveBeenCalledWith('new.object.fire-flight-2');
  presenter.render(s, [{type: 'dodge-throw', tick: s.tick - 3, ballId: first.id}]);
  expect(atlas.texture).toHaveBeenCalledWith('new.object.ball-stretch');
  // The stretch frame is one pixel taller above the shared bottom pivot.
  expect(flames[0].y).toBe(Math.round(sprites.get('ball')!.y - 7 + Math.sin(flames[0].rotation)));
  const count = sprites.size;
  atlas.texture.mockClear();
  s.tick += 5;
  presenter.render(s, [], true);
  const usedFlames = atlas.texture.mock.calls.flat().filter(name => name.includes('fire-flight'));
  expect(usedFlames).toEqual(['new.object.fire-flight-0', 'new.object.fire-flight-0']);
  expect(sprites.size).toBe(count);
  expect(sprites.get(`mode.fire.${first.id}`)).toBe(flames[0]);
  first.mode.state = 'dead-loose';
  first.mode.fireReturn = false;
  second.retired = true;
  Object.assign(s.dodge!.ball, first.mode);
  presenter.render(s);
  expect(flames.map(flame => flame.visible)).toEqual([false, false]);
  second.retired = false;
  s.dodge!.subphase = 'round-end';
  presenter.render(s);
  expect(flames[1].visible).toBe(false);
  presenter.dispose();
  expect(flames.map(flame => flame.destroyed)).toEqual([true, true]);
});
it('guardian modules follow pose sockets at legal sizes and keep broken cover low and nonthreatening',()=>{
  const {presenter,sprites,canvas}=setup('crypt-guardian'),s=createCryptballSession({sportId:'crypt-guardian'}).observe(),g=s.guardian!;
  s.tick=96;s.phase='play';g.elapsed=100;g.attack=null;g.transitionTicks=0;g.descriptor.size=110;
  presenter.render(s);expect(canvas.dataset.guardianPose).toBe('idle-a');
  const frame=manifest.frames[`new.guardian.${g.descriptor.palette}.idle-a`],a=(frame.anchors as unknown as {weapon:{x:number;y:number}}).weapon;
  const foot=projectCourt(g.descriptor.x/256,g.descriptor.y/256),weapon=sprites.get('mode.weapon')!;
  expect(weapon.x).toBe(Math.round(foot.x+(a.x-frame.pivot!.x)*1.1));
  expect(weapon.y).toBe(Math.round(foot.y+(a.y-frame.pivot!.y)*1.1));
  const c=g.cover[0];if(c){c.hp=0;presenter.render(s);expect(sprites.get(`mode.cover.${c.id}`)!.visible).toBe(true);}
  g.outcome='victory';g.hp=0;s.phase='results';presenter.render(s,[],true);
  expect(canvas.dataset.guardianPose).toBe('rubble');expect(sprites.get('mode.weapon')!.visible).toBe(false);
  presenter.dispose();
});

it("puts a crowded 3D Teams tag beside its player instead of over the teammate behind", () => {
  const { presenter } = setup("snowball-teams");
  const winterAtlas = new AtlasLoader();
  winterAtlas.manifest = JSON.parse(readFileSync(new URL("../public/assets/snowball/manifest.json", import.meta.url), "utf8"));
  Object.assign(presenter, { winter: new WinterArena(winterAtlas, new Container()), winterAtlas });
  const state = createCryptballSession({ sportId: "snowball-teams", mode: "practice" }).observe();
  state.phase = "play";
  const [back, front] = state.players;
  Object.assign(back, { x: -190 * 256, y: -67 * 256 });
  Object.assign(front, { x: -180 * 256, y: -18 * 256 });
  const foot = projectCourt(front.x / 256, front.y / 256, "snowball-teams");
  presenter.setDiorama(true);
  presenter.render(state, [], false, {}, 10, 1, true, false, false, null, undefined, true);
  const labels = (presenter as unknown as { labels: Map<string, Container> }).labels;
  const tag = labels.get(`player-name.winter.${front.id}`)!;
  expect(tag.visible).toBe(true);
  expect(tag.x).toBeLessThan(foot.x - 18);
  expect(Math.abs(tag.y - (foot.y - 23))).toBeLessThan(1);
  presenter.dispose();
});
