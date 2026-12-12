import { Matrix4, Vector3 } from "three";
import { artPoint } from "@onepage/game-runtime-three";
import { SNOWBALL_SKINS, type SnowballSkin } from "../../protocol";
import type { Player, SportId } from "../contract";
import { projectCourt, unprojectCourt } from "../projection";
import { HOCKEY } from "../../sim/modes/cryptcheck/spec";
import { isSnowballSport } from "../../sim/sports-spec";
import { AthleteBatch } from "./athlete-batch";
import { createAthleteMotion, sampleAthleteMotion } from "./athlete-motion";
import type { CourtActor } from "./types";

const ink = 0x212033;
const coal = 0x35354b;
const snow = 0xd8edf2;
const brass = 0xdca65d;
const wool = 0x374663;

interface Costume {
  coat: number;
  edge: number;
  leather: number;
  skin: number;
  shade: number;
  hair: number;
}
const costumes: Record<SnowballSkin, Costume> = {
  knight:        { coat: 0x536c87, edge: 0x9bc6cc, leather: 0x343a59, skin: 0xca8e6a, shade: 0x995d51, hair: 0x613943 },
  keeper:        { coat: 0x284e57, edge: 0x529688, leather: 0x21383f, skin: 0x211e31, shade: 0x1b1829, hair: 0x122327 },
  groundskeeper: { coat: 0x635141, edge: 0xc0a67d, leather: 0x423839, skin: 0xc98e6b, shade: 0x995850, hair: 0xa99891 },
  cowboy:        { coat: 0x775046, edge: 0xc9915d, leather: 0x533a3e, skin: 0xe7a275, shade: 0xc06e58, hair: 0x583538 },
  pilot:         { coat: 0x75504a, edge: 0xebbe88, leather: 0x583d43, skin: 0xac6351, shade: 0x814654, hair: 0x372435 },
  gentleman:     { coat: 0x424051, edge: 0x91959a, leather: 0x32303f, skin: 0xe7a786, shade: 0xba7566, hair: 0xe7c9ae },
  witch:         { coat: 0x544068, edge: 0xb28bd1, leather: 0x432d55, skin: 0xd69786, shade: 0xae6372, hair: 0xa74e40 },
  captain:       { coat: 0x3c425c, edge: 0xdab17b, leather: 0x303143, skin: 0xb87f62, shade: 0x8c5655, hair: 0x584146 },
};

function displayedSkin(actor: CourtActor): SnowballSkin {
  if (actor.skin) return actor.skin;
  const slot = Number(actor.id.slice(7));
  return SNOWBALL_SKINS[Number.isInteger(slot) && slot >= 0 ? slot % SNOWBALL_SKINS.length : 0];
}

/** Articulated athlete rebuilt into common instances. This scratch rig is reused
 * for every actor. The caller owns only the final socket vectors. */
export class AthleteRig {
  private readonly motion = createAthleteMotion();
  private readonly root = new Matrix4();
  private readonly chestLocal = new Matrix4();
  private readonly chest = new Matrix4();
  private readonly head = new Matrix4();
  private readonly stepFrame = new Matrix4();
  private readonly attachment = new Matrix4();
  private readonly footRoot = new Vector3();
  private readonly upper = new Vector3();
  private readonly elbow = new Vector3();
  private readonly hip = new Vector3();
  private readonly knee = new Vector3();
  private readonly ankle = new Vector3();
  private readonly shaftTop = new Vector3();
  private readonly shaftBottom = new Vector3();
  private readonly bladeTip = new Vector3();
  readonly hand = new Vector3();
  readonly socket = new Vector3();
  readonly face = new Vector3();

  constructor(private readonly batch: AthleteBatch) {}

  draw(actor: CourtActor, sport: SportId, tick: number, reduced: boolean, held: boolean, won: boolean, player?: Player) {
    const motion = this.motion;
    sampleAthleteMotion(motion, actor, sport, tick, reduced, held, player, won);
    const winter = isSnowballSport(sport);
    const field = sport === "cryptball";
    const hockey = sport === "cryptcheck";
    const keeper = !!player && player.role === "keeper" && (field || hockey || sport === "cryptkick");
    const guardian = sport === "crypt-guardian";
    const skin = winter ? displayedSkin(actor) : player?.archetype === "warrior" ? "pilot" : "knight";
    const costume = costumes[skin];
    const team = actor.color;
    const scale = winter ? .83 : .91;
    const cloth = winter ? costume.coat : hockey ? 0x303952 : guardian ? 0x42415f : team;

    this.batch.alpha = actor.alpha;
    this.batch.flash = actor.flash;
    this.root.makeRotationY(motion.yaw).multiplyScalar(scale);
    this.root.elements[15] = 1;
    this.root.setPosition(artPoint(actor.x, actor.y, actor.lift, this.footRoot));
    this.chestLocal.makeRotationY(motion.twist);
    this.attachment.makeRotationX(motion.pitch);
    this.chestLocal.multiply(this.attachment).setPosition(0, motion.hip, 0);
    this.chest.multiplyMatrices(this.root, this.chestLocal);
    this.attachment.makeRotationX(motion.headTilt);
    this.attachment.setPosition(0, 24.5, .4);
    this.head.multiplyMatrices(this.chest, this.attachment);

    for (const side of [-1, 1]) this.leg(side, hockey, keeper, winter, costume, team);
    this.torso(sport, cloth, team, costume, keeper);
    if (hockey) this.hockeyHands(actor);
    this.arm(-1, cloth, team, costume, keeper);
    this.arm(1, cloth, team, costume, keeper);
    this.headwear(skin, costume, team, winter, sport, keeper);
    if (field) this.bat(costume, team);

    this.hand.copy(motion.right).applyMatrix4(this.chest);
    if ((actor.clip === "carry" || actor.clip === "carry-run" || actor.clip === "gather") && !hockey) {
      this.socket.copy(motion.left).lerp(motion.right, .5).add(this.upper.set(0, 2, 3.9));
    } else {
      this.socket.copy(motion.right).add(this.upper.set(-1.1, 1.8, 4.2));
    }
    this.socket.applyMatrix4(this.chest);
    this.face.set(0, 3, 9).applyMatrix4(this.head);
  }

  private leg(side: number, hockey: boolean, keeper: boolean, winter: boolean, costume: Costume, team: number) {
    const m = this.motion;
    const b = this.batch;
    const root = this.root;
    this.stepFrame.makeRotationY(m.stepYaw);
    const sole = side < 0 ? m.leftFoot : m.rightFoot;
    const ankle = this.ankle.copy(sole).applyMatrix4(this.stepFrame);
    const hip = this.hip.set(side * 4, m.hip + .1, 0).applyMatrix4(this.stepFrame);
    // Two-segment bend. Straighten when extended and fold forward as the
    // pelvis lowers. The ankle stays where the distance cycle placed it.
    const reach = hip.distanceTo(ankle);
    const bend = Math.sqrt(Math.max(0, 10.25 ** 2 - (reach / 2) ** 2));
    const knee = this.knee.copy(ankle).lerp(hip, .49);
    this.upper.subVectors(hip, ankle).normalize();
    this.elbow.set(0, 0, 1).applyMatrix4(this.stepFrame);
    this.elbow.addScaledVector(this.upper, -this.elbow.dot(this.upper)).normalize();
    knee.addScaledVector(this.elbow, bend);
    b.link(root, "bevel", winter ? costume.leather : coal, hip, knee, keeper ? 8.5 : 6.5, 7);
    b.link(root, "bevel", hockey || keeper ? team : winter ? costume.coat : ink, knee, ankle, keeper ? 8 : 5.7, 6);
    b.part(root, "bevel", hockey ? coal : costume.leather, ankle.x, ankle.y, ankle.z,
      keeper ? 9.3 : 7.1, 4.6, 10, 0, m.stepYaw * .45);
    b.part(root, "box", hockey ? 0xc4d8df : ink, ankle.x, ankle.y - 1.85, ankle.z + .15, hockey ? 1.5 : 7.1, .9, 9.5, 0, m.stepYaw * .45);
    b.part(root, "bevel", hockey ? 0xcbe1e8 : winter ? costume.edge : team,
      ankle.x + Math.sin(m.stepYaw * .45) * 2.4, ankle.y + 1.8,
      ankle.z + Math.cos(m.stepYaw * .45) * 2.4, 4, .8, 2.6);
    if (winter) {
      b.part(root, "box", 0xa6bfcc, ankle.x, ankle.y + 2.7, ankle.z + .3, 6.8, 1, 6.6);
    }
  }

  private torso(sport: SportId, cloth: number, team: number, c: Costume, keeper: boolean) {
    const b = this.batch, chest = this.chest;
    const winter = isSnowballSport(sport);
    const armoured = sport === "cryptball" || sport === "crypt-guardian";
    b.part(chest, "bevel", ink, 0, 1, 0, 15.2, 6.8, 10.5);
    b.part(chest, "bevel", cloth, 0, 10, 0, keeper ? 20.2 : 17.5, 18.8, 10.9);
    b.part(chest, "bevel", winter ? c.edge : team, 0, 14, .45, 18.2, 10, 10.9);
    b.part(chest, "bevel", cloth, 0, 12.8, 2, 14.1, 12.4, 9.2);
    b.part(chest, "box", winter ? c.leather : ink, 0, 3.4, .3, 17.3, 2.55, 11.3);
    b.part(chest, "bevel", brass, 0, 3.35, 6.1, 4.8, 2.95, 1.9);
    b.part(chest, "box", ink, 0, 3.35, 7.1, 1.9, 1.18, .2);
    if (winter) {
      b.part(chest, "bevel", wool, 0, 19.8, .3, 16.1, 5.8, 11.8);
      b.part(chest, "bevel", team, 0, 19.8, 6.1, 13.5, 2.3, 1.9);
      b.part(chest, "bevel", team, -4.2, 15, 6.25, 4.8, 8.1, 1.8, .16, 0, -.14);
      b.part(chest, "box", snow, -4.55, 12.5, 6.88, 4.15, .85, .7, 0, 0, -.14);
      b.part(chest, "bevel", wool, 4.8, 17, -7, 5, 11, 1.8, -.42 - this.motion.scarf, .12, -.3);
      b.part(chest, "bevel", team, 6, 12.8, -8.55 - this.motion.scarf * 3.5, 5, 3.5, 1.9, -.42 - this.motion.scarf, .12, -.3);
      for (const y of [7.5, 11.4, 15.3]) b.part(chest, "gem", brass, 1, y, 6.75, 1.9, 1.9, 1.05);
    } else {
      b.part(chest, "bevel", team, 0, 13, 6.4, 13.5, armoured ? 10 : 7, 1.6);
      b.part(chest, "bevel", team, 0, 13, -5.6, 15.4, 5.5, 1);
      b.part(chest, "box", sport === "crypt-guardian" ? 0xfad288 : snow, 0, 13, 7.3, 3.4, 5.2, .5, 0, 0, Math.PI / 4);
      if (armoured) {
        b.part(chest, "box", brass, -5.6, 17.2, 6.9, 1.6, 1.6, .9, 0, 0, Math.PI / 4);
        b.part(chest, "box", brass, 5.6, 17.2, 6.9, 1.6, 1.6, .9, 0, 0, Math.PI / 4);
      }
      if (sport === "rift-volley") {
        b.part(chest, "box", snow, 0, 17.2, 6.8, 8.8, .9, .5);
        b.part(chest, "box", snow, 0, 9.2, 6.8, 8.8, .9, .5);
      }
    }
  }

  private arm(side: number, cloth: number, team: number, c: Costume, keeper: boolean) {
    const b = this.batch, chest = this.chest;
    const hand = side < 0 ? this.motion.left : this.motion.right;
    const shoulder = this.upper.set(side * 8.35, 17.3, .1);
    const elbow = this.elbow.copy(shoulder).lerp(hand, .49);
    elbow.x += side * 2.5;
    elbow.z -= 2.2;
    elbow.y -= 1.4;
    b.link(chest, "bevel", cloth, shoulder, elbow, keeper ? 7.6 : 6.5);
    b.link(chest, "bevel", cloth, elbow, hand, 5.8);
    b.part(chest, "bevel", team, shoulder.x + side * .95, shoulder.y + .3, shoulder.z,
      keeper ? 9.1 : 6.8, keeper ? 6.4 : 4.4, 7.6, 0, 0, -side * .18);
    b.part(chest, "bevel", c.edge, hand.x, hand.y + 1.75, hand.z - .85, 5.4, 2.45, 5.5);
    b.part(chest, "bevel", keeper ? c.edge : c.leather, hand.x, hand.y, hand.z,
      keeper ? 7.8 : 6.3, 5.8, 5.8, 0, side * .2, side * .2);
    b.part(chest, "bevel", c.edge, hand.x - side * 2.42, hand.y + .55, hand.z + 1.1, 2.2, 2.6, 2.1);
  }

  private headwear(skin: SnowballSkin, c: Costume, team: number, winter: boolean, sport: SportId, keeper: boolean) {
    const b = this.batch, h = this.head;
    b.part(h, "bevel", ink, 0, 3.8, -.5, 14.8, 14.9, 12);
    if (skin === "knight" && (winter || sport === "cryptball")) {
      b.part(h, "bevel", c.coat, 0, 5.3, 0, 16.5, 16.5, 14.2);
      b.part(h, "bevel", c.edge, 0, 8.2, 1.8, 15.9, 8.1, 12.4);
      b.part(h, "bevel", 0x344358, 0, 5.8, 6.5, 13.8, 4.9, 2.3);
      b.part(h, "box", 0x151f33, 0, 6.15, 7.72, 11.8, 2.25, .6);
      b.part(h, "box", c.edge, 0, 6.6, 8.05, 1.45, 3.3, .7);
      b.part(h, "bevel", 0x7499a9, 0, 1.25, 6.25, 13.1, 4.8, 3.1);
      for (const x of [-3.6, 0, 3.6]) b.part(h, "box", ink, x, 1.28, 7.85, 1.25, 2.6, .5);
      b.part(h, "bevel", team, 0, 13.5, -1, 4.2, 4.6, 12.4);
      b.part(h, "bevel", team, 0, 15, -6.35, 3.4, 4.4, 10.4, -.48);
      for (const x of [-7.6, 7.6]) b.part(h, "disc", brass, x, 4.2, .15, 3.4, 1.5, 3.4, 0, 0, Math.PI / 2);
      return;
    }

    if (skin === "keeper" && winter) {
      b.part(h, "bevel", c.coat, 0, 5, -.15, 18.5, 19.3, 14.7);
      b.part(h, "bevel", c.edge, 0, 5.4, 5.7, 14.9, 13.7, 3.4);
      b.part(h, "bevel", ink, 0, 4.5, 7.4, 12.2, 11.2, 2);
      b.part(h, "bevel", c.coat, 0, 13.6, -3, 11.1, 5.9, 10.6, -.25);
      for (const x of [-3.25, 3.25]) {
        b.part(h, "bevel", 0xffdc76, x, 5.9, 8.6, 2.5, this.motion.blink ? .6 : 2.25, .8, 0, 0, x * -.105);
        b.part(h, "box", 0xfff4bd, x, 6.3, 9.03, 1.05, this.motion.blink ? .45 : 1.15, .2);
      }
      return;
    }

    b.part(h, "bevel", c.skin, 0, 3.5, 1.1, 13.7, 12.2, 11.7);
    b.part(h, "bevel", c.shade, 0, .5, 4.95, 10.5, 5.2, 5.1);
    b.part(h, "bevel", c.skin, 0, 1.34, 5.3, 10.3, 4.6, 4.5);
    for (const x of [-6.6, 6.6]) b.part(h, "bevel", c.shade, x, 3.25, 1.8, 2.95, 4.25, 3.8);
    b.part(h, "bevel", c.skin, 0, 4.42, 7.25, 3.45, 3.25, 2.95);
    for (const x of [-3.7, 3.7]) {
      b.part(h, "box", c.hair, x, 7.12, 7.21, 3.25, .95, .83, 0, 0, x * (this.motion.exert ? -.11 : .06));
      b.part(h, "bevel", this.motion.blink ? c.shade : 0xf6e9da, x, 5.8, 7.25, 2.7, this.motion.blink ? .63 : 1.7, .65);
      if (!this.motion.blink) b.part(h, "box", ink, x + .1, 5.87, 7.63, 1.22, 1.69, .28);
      b.part(h, "box", c.shade, x * 1.22, 2.75, 7.16, 1.95, .9, .39);
    }
    b.part(h, "box", ink, 0, 1.37, 7.71, 3.4, this.motion.exert ? 1.5 : .74, .35);

    if (!winter) {
      this.sportHat(sport, c, team, keeper);
      return;
    }
    switch (skin) {
      case "groundskeeper":
        this.beard(c, false);
        b.part(h, "bevel", c.leather, 0, 10.4, -.45, 16.9, 7.8, 14.7, .12, 0, -.1);
        b.part(h, "bevel", c.edge, -.8, 12.5, .4, 13.9, 2.65, 11.5, .12, 0, -.1);
        b.part(h, "bevel", c.coat, 0, 8.35, 6.7, 15.2, 2.4, 7.1, .17);
        b.part(h, "box", brass, -5.1, 10.6, 6.7, 2, 2.6, .8, 0, 0, -.25);
        break;
      case "cowboy":
        this.mustache(c.hair);
        b.part(h, "disc", c.leather, 0, 9.3, -.05, 27.5, 2, 18.8, .08, .19, -.09);
        b.part(h, "bevel", c.coat, 0, 9.7, -.9, 23.6, 2.4, 14.9, 0, .15, -.09);
        b.part(h, "bevel", c.leather, 0, 13.4, -.65, 14.1, 8.3, 12.8, .05, .13, -.09);
        b.part(h, "bevel", c.edge, 0, 11.3, -.47, 14.8, 2.3, 13.1, .05, .13, -.09);
        b.part(h, "bevel", c.coat, 0, 17.4, -.65, 9.9, 1.35, 11.4, .05, .13, -.09);
        for (const side of [-1, 1]) b.part(h, "bevel", c.leather, side * 10.5, 10.35, -1.5,
          6.6, 1.9, 10.8, .05, side * .12, side * .4);
        break;
      case "pilot":
        b.part(h, "bevel", c.leather, 0, 10.5, -1.1, 16.25, 8.8, 13.25);
        for (const side of [-1, 1]) {
          b.part(h, "bevel", c.leather, side * 6.65, 4, -.9, 4.85, 11.4, 8.9);
          b.part(h, "bevel", c.edge, side * 7, .9, .1, 3.7, 3.1, 7);
          b.part(h, "bevel", brass, side * 3.95, 10.6, 6.1, 6.55, 5.4, 3.1, -.1, side * .11);
          b.part(h, "bevel", 0x405972, side * 3.95, 10.6, 7.68, 4.4, 3.39, .9, -.1, side * .11);
          b.part(h, "box", 0xafcad3, side * 3.95 - .63, 11.28, 8.14, 1.8, .76, .35, 0, 0, -.39);
        }
        b.part(h, "bevel", c.hair, -5.2, -2, -4.8, 4.45, 12.6, 5, .41, .03, -.19);
        break;
      case "gentleman":
        this.mustache(c.hair);
        b.part(h, "bevel", brass, 3.75, 5.72, 7.64, 4.55, 4.52, .85);
        b.part(h, "bevel", 0x8799a4, 3.75, 5.72, 8.14, 2.95, 2.9, .47);
        b.part(h, "box", 0xd9eff4, 3.35, 6.3, 8.4, 1.25, .72, .2, 0, 0, -.4);
        b.part(h, "box", brass, 5.45, 3.08, 7.79, .7, 3.5, .45, 0, 0, .16);
        b.part(h, "disc", ink, 0, 9.8, -.12, 21.45, 2.1, 17.4, .07, 0, -.12);
        b.part(h, "bevel", c.leather, .6, 16.8, -.4, 14.15, 13.85, 12.9, 0, 0, -.12);
        b.part(h, "bevel", c.edge, -.15, 11.85, -.37, 14.85, 2.55, 13.1, 0, 0, -.12);
        break;
      case "witch":
        for (const side of [-1, 1]) {
          b.part(h, "bevel", c.hair, 6.45 * side, 1.3, -.65, 5.55, 16.5, 8.55, .08, 0, side * .14);
          b.part(h, "bevel", 0xc76d49, 7.51 * side, -3.1, 1.65, 4.2, 7, 4.8, .06, 0, side * .24);
        }
        b.part(h, "disc", c.leather, 0, 9.9, 0, 27.7, 2.4, 21.4, .1, .05, .14);
        b.part(h, "disc", c.coat, 0, 11.2, -.2, 17.5, 3.5, 14.3, .09, 0, .14);
        b.part(h, "cone", c.coat, -1.25, 16.3, -.54, 16.6, 10.1, 13.8, -.04, .27, .26);
        b.part(h, "cone", c.coat, -4.7, 21.2, -.55, 9.4, 8.5, 8.3, -.1, 0, .52);
        b.part(h, "cone", c.edge, -8.05, 24.75, -.6, 4.25, 6.7, 4.2, -.1, 0, .93);
        b.part(h, "bevel", brass, 1, 13.35, 5.55, 4.9, 4.15, 1.9, 0, 0, .14);
        b.part(h, "box", ink, 1, 13.35, 6.6, 2.15, 1.72, .4, 0, 0, .14);
        break;
      case "captain":
        this.beard(c, true);
        b.part(h, "box", ink, 0, 6.47, 7.7, 13.2, .92, .45, 0, 0, -.14);
        b.part(h, "bevel", ink, -3.62, 5.72, 7.85, 5.12, 4.35, 1.35, 0, 0, -.12);
        b.part(h, "bevel", c.leather, 0, 12.8, -1.6, 17.75, 9.8, 15.6);
        b.part(h, "disc", ink, 0, 10.4, -1.9, 26.3, 2.1, 18.35, -.07, 0, .01);
        for (const side of [-1, 1]) {
          b.part(h, "bevel", c.coat, side * 7.9, 12.35, 3.5, 14.25, 6.4, 8.1, .13, side * .32, side * -.35);
          b.part(h, "bevel", brass, side * 8.4, 15.15, 3.75, 13.7, .95, 8.3, .13, side * .32, side * -.35);
        }
        b.part(h, "bevel", c.edge, 0, 15.35, 6.55, 7.8, 2.1, 1.5);
        b.part(h, "gem", snow, 0, 14.41, 7.22, 4, 3.6, 1.15);
        b.part(h, "disc", brass, 7.1, 1.63, 2.9, 2.6, 3.8, 1.9);
        break;
    }
  }

  private beard(c: Costume, long: boolean) {
    const b = this.batch, h = this.head;
    b.part(h, "bevel", c.hair, 0, long ? -1.2 : -.65, 5.7, 12.8, long ? 8.9 : 6.1, 5.45);
    b.part(h, "bevel", c.hair, -3.6, -3, 5.8, 4.6, long ? 7.2 : 4.65, 4.55, .14, 0, .22);
    b.part(h, "bevel", c.hair, 3.6, -3, 5.8, 4.6, long ? 7.2 : 4.65, 4.55, .14, 0, -.24);
    b.part(h, "box", ink, .4, 1.35, 8.46, 3.15, .7, .5);
  }

  private mustache(color: number) {
    const b = this.batch, h = this.head;
    for (const side of [-1, 1]) {
      b.part(h, "bevel", color, side * 2.45, 2.73, 7.73, 4.9, 1.65, 1.3, 0, 0, -.24 * side);
    }
  }

  private sportHat(sport: SportId, c: Costume, team: number, keeper: boolean) {
    const b = this.batch, h = this.head;
    b.part(h, "bevel", c.hair, 0, 9.31, -.6, 14.8, 6.6, 12.9);
    if (sport === "cryptcheck" || sport === "cryptball" || sport === "crypt-guardian") {
      b.part(h, "bevel", ink, 0, 10.5, -.6, 16.8, 7.9, 15);
      b.part(h, "bevel", team, 0, 11.5, -.45, 16.4, 6.5, 15);
      b.part(h, "bevel", snow, 0, 13, 1, 3.95, 4.1, 11.9);
      for (const side of [-1, 1]) b.part(h, "bevel", team, 7.55 * side, 5.1, .3, 3.45, 9.95, 8.7);
      b.part(h, "bevel", coal, 0, 8.3, 6.7, 13.5, 2.1, 4.5);
      if (sport === "cryptcheck" || keeper) {
        b.part(h, "box", c.edge, 0, 2.95, 8.4, 12.3, .95, .8);
        for (const x of [-5.3, -1.75, 1.75, 5.3]) b.part(h, "box", c.edge, x, 5.25, 8.32, .85, 5.3, .95);
      }
    } else {
      b.part(h, "bevel", team, 0, 7.95, 0, 15.5, 2.9, 13.7);
      b.part(h, "box", snow, 0, 8.1, 7.05, 9.8, .65, .85);
      if (sport === "rift-volley") b.part(h, "bevel", c.hair, -5.8, 3.6, -5.8, 4.9, 12.4, 5, .45, 0, -.4);
      if (sport === "crypt-dodge") b.part(h, "bevel", team, 6.65, 4.45, -4.6, 3.5, 8.4, 2.5, -.54, -.35);
    }
  }

  private bat(c: Costume, team: number) {
    const b = this.batch, h = this.motion.right;
    const handle = this.shaftBottom.copy(h).add(this.knee.set(2, -2.2, 1.3));
    const barrel = this.shaftTop.copy(h).add(this.knee.set(6.8, 11.8, -7.6));
    b.link(this.chest, "bevel", c.leather, handle, barrel, 2.65);
    handle.lerp(barrel, .56);
    b.link(this.chest, "bevel", c.edge, handle, barrel, 4.15);
    handle.lerp(barrel, .54);
    b.link(this.chest, "bevel", brass, handle, barrel, 4.85);
    b.part(this.chest, "gem", team, barrel.x, barrel.y + .5, barrel.z, 2.9, 3.7, 2.9);
  }

  private hockeyHands(actor: CourtActor) {
    const m = this.motion, b = this.batch;
    const heading = actor.heading * Math.PI / 128;
    const origin = unprojectCourt(actor.x, actor.y, "cryptcheck");
    const offset = actor.clip === "poke" ? 19 : HOCKEY.controlOffset;
    const target = projectCourt(origin.x + Math.cos(heading) * offset, origin.y + Math.sin(heading) * offset, "cryptcheck");
    const grounded = actor.clip !== "slap-hold" && m.hockeySweep > -.55 && m.pitch > -1;
    this.attachment.copy(this.root).invert();
    const blade = artPoint(target.x, target.y, 1.05, this.bladeTip).applyMatrix4(this.attachment);
    if (!grounded) blade.set(14, m.hip + 7, -10 + m.hockeySweep * 7);
    const heel = this.shaftBottom.set(blade.x + 4.9, blade.y + .8, blade.z - 2.9);
    const grip = this.shaftTop.set(9.6, m.hip + 14.5, 8 - m.hockeySweep * 5);
    if (m.pitch < -1) grip.set(6, 4.3, -12);
    const shaftEnd = this.knee.copy(grip).lerp(heel, -.1);
    b.link(this.root, "bevel", 0x795044, heel, shaftEnd, 2.1);
    b.link(this.root, "bevel", coal, heel, blade, 2.3, 2.7);
    b.link(this.root, "box", snow, heel, this.ankle.copy(heel).lerp(blade, .35), 2.65, 2.8);
    b.link(this.root, "bevel", actor.color, shaftEnd, this.ankle.copy(grip).lerp(heel, .11), 2.65);
    this.attachment.copy(this.chestLocal).invert();
    m.left.copy(grip).applyMatrix4(this.attachment);
    m.right.copy(grip).lerp(heel, .31).applyMatrix4(this.attachment);
  }
}
