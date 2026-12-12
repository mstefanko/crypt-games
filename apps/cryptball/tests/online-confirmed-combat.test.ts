import { expect, it } from 'vitest';
import { createCryptballSession } from '../sim/session';
import { modeStatus } from "../src/new-mode-presentation";
import { confirmedCombatPresentation } from '../src/online/confirmed-combat';
import { eligibleTouchTeammates } from '../src/control-events';

it('delayed authority withholds predicted Dodge life loss, out teleport and caught possession',()=>{
  const authority=createCryptballSession({sportId:'crypt-dodge'}).observe(),predicted=structuredClone(authority),p=predicted.players[0],known=authority.players[0];
  authority.dodge!.ball.state='hostile-flight';authority.dodge!.ball.holderId=null;authority.possessionId=null;
  predicted.dodge!.athletes[p.id].lives=0;p.y=86*256;p.staggerTicks=12;p.immunityTicks=45;
  predicted.dodge!.ball.state='held';predicted.dodge!.ball.holderId=p.id;predicted.possessionId=p.id;
  const before=structuredClone(predicted),draw=confirmedCombatPresentation(predicted,authority);
  expect(draw.dodge!.athletes[p.id].lives).toBe(3);expect(draw.players[0].y).toBe(known.y);expect(draw.players[0].staggerTicks).toBe(known.staggerTicks);
  expect(draw.dodge!.ball.state).toBe('hostile-flight');expect(draw.dodge!.ball.holderId).toBeNull();expect(draw.possessionId).toBeNull();expect(draw.ball).toEqual(authority.ball);
  expect(predicted).toEqual(before);
  authority.dodge!.ball.state='held';authority.dodge!.ball.holderId=p.id;authority.possessionId=p.id;authority.dodge!.athletes[p.id].lives=2;
  const confirmed=confirmedCombatPresentation(predicted,authority);
  expect(confirmed.dodge!.ball.holderId).toBe(p.id);expect(confirmed.possessionId).toBe(p.id);expect(confirmed.dodge!.athletes[p.id].lives).toBe(2);
});

it('delayed Guardian damage and phase transitions keep HP, cover and attack confirmation authoritative while movement stays predicted',()=>{
  const authority=createCryptballSession({sportId:'crypt-guardian'}).observe(),predicted=structuredClone(authority),p=predicted.players[0];
  p.x+=12*256;p.charging=true;p.chargeTicks=10;
  predicted.guardian!.hp=100;predicted.guardian!.stage=2;predicted.guardian!.transitionTicks=60;
  predicted.guardian!.athletes[p.id].hp=2;p.staggerTicks=12;p.immunityTicks=60;
  const cover=predicted.guardian!.cover[0];if(cover)cover.hp=0;
  const original=structuredClone(predicted),draw=confirmedCombatPresentation(predicted,authority);
  expect(draw.guardian!.hp).toBe(300);expect(draw.guardian!.stage).toBe(1);expect(draw.guardian!.transitionTicks).toBe(0);expect(draw.guardian!.attack).toEqual(authority.guardian!.attack);
  expect(draw.guardian!.athletes[p.id].hp).toBe(5);expect(draw.players[0].x).toBe(p.x);expect(draw.players[0].charging).toBe(true);expect(draw.players[0].chargeTicks).toBe(10);
  expect(draw.players[0].staggerTicks).toBe(authority.players[0].staggerTicks);expect(draw.guardian!.cover).toEqual(authority.guardian!.cover);expect(predicted).toEqual(original);
  authority.guardian!.hp=100;authority.guardian!.stage=2;authority.guardian!.transitionTicks=60;
  authority.guardian!.athletes[p.id].hp=2;
  const confirmed=confirmedCombatPresentation(predicted,authority);expect(confirmed.guardian!.hp).toBe(100);expect(confirmed.guardian!.stage).toBe(2);expect(confirmed.guardian!.athletes[p.id].hp).toBe(2);
});

it('revive channels never show a completed rescue before the confirming checkpoint',()=>{
  const authority=createCryptballSession({sportId:'crypt-guardian'}).observe(),predicted=structuredClone(authority),p=predicted.players[1];
  Object.assign(authority.guardian!.athletes[p.id],{status:'down',hp:0,reviveBy:predicted.players[0].id,reviveTicks:45});
  Object.assign(predicted.guardian!.athletes[p.id],{status:'active',hp:2,revives:1,reviveBy:null,reviveTicks:0});p.charging=true;p.slideTicks=10;
  const draw=confirmedCombatPresentation(predicted,authority);
  expect(draw.guardian!.athletes[p.id]).toMatchObject({status:'down',hp:0,revives:0,reviveTicks:45});expect(draw.players[1].charging).toBe(false);expect(draw.players[1].slideTicks).toBe(0);
  Object.assign(authority.guardian!.athletes[p.id],{status:'active',hp:2,revives:1,reviveBy:null,reviveTicks:0});
  expect(confirmedCombatPresentation(predicted,authority).guardian!.athletes[p.id]).toMatchObject({status:'active',hp:2,revives:1});
});

it('current checkpoint controller ownership reserves switched actors instead of the original lobby seat',()=>{
  const s=createCryptballSession({sportId:'crypt-guardian'}).observe(),[p0,p1]=s.players;s.controlledId=p1.id;
  expect(s.players).toHaveLength(2);
  const owners=[{id:'me',team:p0.team,playerId:p1.id},{id:'peer',team:p0.team,playerId:p0.id}];
  const targets=eligibleTouchTeammates(s,owners,'me').map(p=>p.id);
  expect(targets).toEqual([]);
  expect(eligibleTouchTeammates(s,owners.slice(0,1),'me').map(p=>p.id)).toEqual([p0.id]);
});

it('Guardian attack danger timing and projectile lifecycle stay authoritative between HP changes',()=>{
  const authority=createCryptballSession({sportId:'crypt-guardian'}).observe(),predicted=structuredClone(authority);
  predicted.guardian!.projectiles.push({id:'unconfirmed',attackId:4,x:256,y:0,vx:256,vy:0,radius:10,lifeTicks:30,endX:1000,endY:0,rx:0,ry:0});
  const draw=confirmedCombatPresentation(predicted,authority);
  expect(draw.guardian!.attack).toEqual(authority.guardian!.attack);
  expect(draw.guardian!.projectiles).toEqual([]);
  authority.guardian!.projectiles.push({...predicted.guardian!.projectiles[0],x:0});
  const confirmed=confirmedCombatPresentation(predicted,authority);
  expect(confirmed.guardian!.projectiles[0].x).toBe(256);
  expect(confirmed.guardian!.projectiles[0].lifeTicks).toBe(30);
});

it('Guardian compact projection detaches nested authority resources without full structured clones',()=>{
  const authority=createCryptballSession({sportId:'crypt-guardian'}).observe(),g=authority.guardian!,predicted=structuredClone(authority);
  g.attack={id:1,kind:'shot',targetId:authority.players[0].id,locked:true,released:false,elapsed:2,timing:{tell:10,active:2,recover:10},hits:['original'],shapes:[{kind:'disk',x:0,y:0,radius:10,at:10}]};
  g.orbs[0].ballToken={id:1,playerId:authority.players[0].id,damage:10,origin:{epoch:1,generation:1,participantId:'owner',seq:1}};
  const original=structuredClone(authority),draw=confirmedCombatPresentation(predicted,authority),out=draw.guardian!;
  expect(out.attack).toEqual(g.attack);expect(out.orbs[0].ballToken).toEqual(g.orbs[0].ballToken);
  out.attack!.timing.tell++;out.attack!.hits.push('changed');out.attack!.shapes[0].x++;
  out.orbs[0].ballToken!.origin!.seq++;out.orbs[0].ball.x++;
  expect(authority).toEqual(original);
});

it('draws the continuing trajectory of a confirmed Dodge throw through contact on either ball', () => {
  const authority = createCryptballSession({ sportId: 'crypt-dodge' }).observe();
  for (const b of authority.dodge!.balls) {
    Object.assign(b.mode, { state: 'hostile-flight', throwId: 4, releaseTick: 11, holderId: null });
    b.physical.x = 100 * 256;
  }
  authority.dodge!.ball = authority.dodge!.balls[0].mode;
  authority.ball = authority.dodge!.balls[0].physical;
  const predicted = structuredClone(authority);
  for (const b of predicted.dodge!.balls) {
    b.mode.state = 'dead-loose';
    b.physical.x = 145 * 256;
  }
  const p = predicted.players[0];
  predicted.dodge!.athletes[p.id].lives--;
  p.x += 5 * 256;
  const draw = confirmedCombatPresentation(predicted, authority);
  for (const b of draw.dodge!.balls) {
    expect(b.physical.x).toBe(145 * 256);
    expect(b.mode.state).toBe('hostile-flight');
  }
  expect(draw.ball.x).toBe(draw.dodge!.balls[0].physical.x);
  expect(draw.players[0].x).toBe(p.x);
  expect(draw.dodge!.athletes[p.id].lives).toBe(authority.dodge!.athletes[p.id].lives);

  // A restarted or different throw cannot borrow the old throw's trajectory.
  predicted.dodge!.balls[0].mode.releaseTick++;
  predicted.dodge!.balls[1].mode.throwId++;
  const reset = confirmedCombatPresentation(predicted, authority);
  expect(reset.dodge!.balls.map(b => b.physical.x)).toEqual([100 * 256, 100 * 256]);
});

it("confirms each Dodge fire trajectory, readiness and victim recovery from the same sample", () => {
  const authority = createCryptballSession({ sportId: "crypt-dodge" }).observe();
  const predicted = structuredClone(authority);
  for (const [i, known] of authority.dodge!.balls.entries()) {
    const local = predicted.dodge!.balls[i];
    Object.assign(known.mode, {
      state: "hostile-flight",
      throwId: i + 1,
      releaseTick: 12,
      fireReturn: i === 0,
    });
    Object.assign(local.mode, known.mode, { fireReturn: i === 1 });
    known.physical.x = 20 * 256;
    local.physical.x = 40 * 256;
  }
  const [ready, down, unhurt] = authority.players.map((p) => p.id);
  Object.assign(authority.dodge!.athletes[ready], { fireReturnUntil: 300 });
  Object.assign(authority.dodge!.athletes[down], { downUntil: 24, downHeading: 128, lives: 2 });
  Object.assign(predicted.dodge!.athletes[unhurt], { downUntil: 24, downHeading: 64, lives: 2 });
  const drawn = confirmedCombatPresentation(predicted, authority);
  expect(drawn.dodge!.balls.map((ball) => [ball.mode.fireReturn, ball.physical.x]))
    .toEqual([[true, 20 * 256], [false, 20 * 256]]);
  expect(drawn.ball).toBe(drawn.dodge!.balls[0].physical);
  expect(drawn.dodge!.ball).toBe(drawn.dodge!.balls[0].mode);
  expect(drawn.dodge!.athletes[ready].fireReturnUntil).toBe(300);
  expect(drawn.dodge!.athletes[down]).toMatchObject({ downUntil: 24, downHeading: 128, lives: 2 });
  expect(drawn.dodge!.athletes[unhurt]).toMatchObject({ downUntil: 0, downHeading: 0, lives: 3 });
});

it("shows only the new Snowball team lineup across kickoff and rematch", () => {
  const sportId = "snowball-teams";
  const preview = createCryptballSession({ sportId }).observe();
  const first = createCryptballSession({
    sportId, snowballActiveIds: ["player-0", "player-2", "player-5", "player-6"],
  }).observe();
  const second = createCryptballSession({
    sportId, snowballActiveIds: ["player-1", "player-2", "player-5", "player-7"],
  }).observe();
  for (const [predicted, authority] of [[preview, first], [first, second]]) {
    const drawn = confirmedCombatPresentation(predicted, authority);
    expect(drawn.players).toEqual(authority.players);
    expect(drawn.dodge?.athletes).toEqual(authority.dodge?.athletes);
    expect(drawn.dodge?.balls).toEqual(authority.dodge?.balls);
    expect(drawn.players).not.toBe(authority.players);
  }
});

it("draws empty confirmed Snowball supply during packing and rejects a stale recycled pose", () => {
  const authority = createCryptballSession({ sportId: "snowball-teams", mode: "practice" }).observe();
  const id = authority.controlledId;
  const [reused] = authority.dodge!.balls;
  const stale = structuredClone(reused);
  authority.dodge!.balls.length = 0;
  const predicted = structuredClone(authority);
  const packUntil = predicted.tick + 30;
  predicted.dodge!.athletes[id].packUntil = packUntil;

  const empty = confirmedCombatPresentation(predicted, authority);
  expect(empty.dodge!.balls).toEqual([]);
  expect(empty.ball).toEqual(authority.ball);
  expect(empty.dodge!.athletes[id].packUntil).toBe(packUntil);

  predicted.dodge!.balls.push(stale);
  predicted.tick = packUntil;
  predicted.dodge!.subphase = authority.dodge!.subphase = "live";
  predicted.dodge!.athletes[id].packUntil = 0;
  const awaitingBall = confirmedCombatPresentation(predicted, authority);
  expect(modeStatus(awaitingBall)).toBe("PACKING 100%");
  expect(awaitingBall.dodge!.balls).toEqual([]);
  authority.dodge!.balls.push(reused);
  expect(modeStatus(confirmedCombatPresentation(predicted, authority))).toBe("FACE YOUR TARGET · TAP J TO THROW");
  authority.dodge!.balls.length = 0;
  predicted.dodge!.athletes[id].packUntil = predicted.tick + 30;
  authority.dodge!.athletes[id].lives = 2;
  authority.dodge!.athletes[id].downUntil = authority.tick + 12;
  const hit = confirmedCombatPresentation(predicted, authority);
  expect(hit.dodge!.athletes[id]).toMatchObject({ lives: 2, packUntil: 0 });

  for (const [ball, throwId, x] of [[reused, 16, 100], [stale, 8, 200]] as const) {
    Object.assign(ball.mode, { state: "hostile-flight", throwId, holderId: null });
    ball.physical.x = x;
  }
  authority.dodge!.balls.push(reused);
  expect(confirmedCombatPresentation(predicted, authority).dodge!.balls).toEqual([reused]);
});

it.each(["snowball", "snowball-teams"] as const)("shows confirmed protection for its full duration in %s", sportId => {
  const authority = createCryptballSession({ sportId }).observe();
  authority.tick = 100;
  const known = authority.players.find(player => player.id === authority.controlledId)!;
  const predicted = structuredClone(authority);
  const local = predicted.players.find(player => player.id === known.id)!;
  local.slideTicks = 12;
  local.immunityTicks = 120;
  expect(confirmedCombatPresentation(predicted, authority).players.find(player => player.id === known.id))
    .toMatchObject({ slideTicks: 12, immunityTicks: 0 });

  known.staggerTicks = 8;
  known.immunityTicks = 120;
  if (authority.snowball) authority.snowball.athletes[known.id].invulnerableUntil = authority.tick + 120;
  predicted.tick = 104;
  const drawnPlayer = () => confirmedCombatPresentation(predicted, authority).players.find(player => player.id === known.id);
  expect(drawnPlayer()).toMatchObject({ slideTicks: 0, staggerTicks: 4, immunityTicks: 116 });
  local.slideTicks = 0;
  predicted.tick = 219;
  expect(drawnPlayer()).toMatchObject({ staggerTicks: 0, immunityTicks: 1 });
  predicted.tick = 220;
  expect(drawnPlayer()?.immunityTicks).toBe(0);
});
