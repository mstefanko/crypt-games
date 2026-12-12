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
const wool = 0x293149;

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
  groundskeeper: { coat: 0x5d5942, edge: 0xc0a67d, leather: 0x423839, skin: 0xc98e6b, shade: 0x995850, hair: 0xa99891 },
  cowboy:        { coat: 0x845a3e, edge: 0xc9915d, leather: 0x533a3e, skin: 0xe7a275, shade: 0xc06e58, hair: 0x583538 },
  pilot:         { coat: 0x824b52, edge: 0xebbe88, leather: 0x583d43, skin: 0xac6351, shade: 0x814654, hair: 0x372435 },
  gentleman:     { coat: 0x48404c, edge: 0x91959a, leather: 0x32303f, skin: 0xe7a786, shade: 0xba7566, hair: 0xe7c9ae },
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
    this.face.set(0, 3, 9).applyMatrix4(this.head);
    if (winter) this.head.multiply(this.attachment.makeRotationX(-.08));

    for (const side of [-1, 1]) this.leg(side, hockey, keeper, winter, costume, team);
    this.torso(sport, cloth, team, costume, keeper);
    if (hockey) this.hockeyHands(actor);
    this.arm(-1, cloth, team, costume, keeper, winter);
    this.arm(1, cloth, team, costume, keeper, winter);
    this.headwear(skin, costume, team, winter, sport, keeper);
    if (field) this.bat(costume, team);

    this.hand.copy(motion.right).applyMatrix4(this.chest);
    if ((actor.clip === "carry" || actor.clip === "carry-run" || actor.clip === "gather") && !hockey) {
      this.socket.copy(motion.left).lerp(motion.right, .5).add(this.upper.set(0, 2, 3.9));
    } else {
      this.socket.copy(motion.right).add(this.upper.set(-1.1, 1.8, 4.2));
    }
    this.socket.applyMatrix4(this.chest);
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
    b.part(root, winter ? "box" : "bevel", hockey ? 0xcbe1e8 : winter ? costume.edge : team,
      ankle.x + Math.sin(m.stepYaw * .45) * 2.4, ankle.y + 1.8,
      ankle.z + Math.cos(m.stepYaw * .45) * 2.4, 4, .8, 2.6);
    if (winter) {
      b.part(root, "bevel", 0x677e96, ankle.x, ankle.y + .15, ankle.z + 2.55, 7.3, 1.5, 5.55, 0, m.stepYaw * .45);
      b.part(root, "box", costume.edge, ankle.x, ankle.y + 2.5, ankle.z + .05, 6.65, 1.25, 7.05, 0, m.stepYaw * .45);
    }
  }

  private torso(sport: SportId, cloth: number, team: number, c: Costume, keeper: boolean) {
    const b = this.batch, chest = this.chest;
    const winter = isSnowballSport(sport);
    if (winter) {
      this.winterCoat(c, team);
      return;
    }
    const armoured = sport === "cryptball" || sport === "crypt-guardian";
    b.part(chest, "bevel", ink, 0, 1, 0, 15.2, 6.8, 10.5);
    b.part(chest, "bevel", cloth, 0, 10, 0, keeper ? 20.2 : 17.5, 18.8, 10.9);
    b.part(chest, "bevel", team, 0, 14, .45, 18.2, 10, 10.9);
    b.part(chest, "bevel", cloth, 0, 12.8, 2, 14.1, 12.4, 9.2);
    b.part(chest, "box", ink, 0, 3.4, .3, 17.3, 2.55, 11.3);
    b.part(chest, "bevel", brass, 0, 3.35, 6.1, 4.8, 2.95, 1.9);
    b.part(chest, "box", ink, 0, 3.35, 7.1, 1.9, 1.18, .2);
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

  private winterCoat(c: Costume, team: number) {
    const b = this.batch, h = this.chest;
    b.part(h, "tailored", c.leather, 0, 1, 0, 17.5, 8, 12, 0, 0, Math.PI);
    b.part(h, "tailored", c.coat, 0, 10.1, .15, 19.6, 19.6, 12.8);
    b.part(h, "bevel", c.leather, 0, 4, 0, 16.7, 3.3, 12.4);
    b.part(h, "bevel", brass, .25, 4, 6.5, 4.55, 3.2, 1.5);
    b.part(h, "box", ink, .25, 4, 7.28, 2.25, 1.52, .28);
    b.part(h, "bevel", c.edge, 1.9, 11.3, 6.05, 2.4, 11.7, 1.1, -.13, 0, -.1);
    for (const y of [8.15, 12.4, 16.45]) b.part(h, "gem", brass, 1.9 + (y - 11.3) * .1, y, 7, 1.95, 1.95, 1.2);
    // The contrasting shoulder yoke and binding cross the centre of the
    // back, where the animated scarf tail leaves one side uncovered.
    b.part(h, "tailored", c.edge, 0, 16.1, -.25, 18.9, 6.25, 12.65);
    b.part(h, "bevel", team, 0, 15.9, -5.75, 13.8, 3.25, 2.8, -.25);
    b.part(h, "bevel", c.leather, 0, 10.4, -6.05, 5.1, 6.1, 1.65, -.14, 0, Math.PI / 4);
    b.part(h, "gem", c.edge, 0, 10.35, -7.15, 2.65, 3.1, 1.2);
    b.part(h, "bevel", wool, 0, 20.6, .2, 16.3, 5.7, 12.7);
    b.part(h, "tailored", team, 0, 21.1, .5, 17.25, 3.2, 14.1, -.12);
    b.part(h, "bevel", team, -3.45, 17, 6.4, 5.4, 6.7, 2.25, -.1, .12, -.24);
    b.part(h, "box", snow, -4, 15.3, 7.64, 3.9, 1.15, .45, 0, .12, -.24);

    const wave = this.motion.scarf;
    // Both segments share a hinge, so the stripe moves with the cloth
    // without opening a gap at speed.
    this.attachment.makeRotationX(.23 + wave).setPosition(3.9, 20.55, -5.95);
    this.stepFrame.multiplyMatrices(h, this.attachment);
    b.part(this.stepFrame, "bevel", wool, 1.05, -4.05, -.55, 5.9, 9.9, 2, -.05, .13, .24);
    this.attachment.makeRotationX(.2 + wave * .4).setPosition(2.03, -7.65, -.72);
    this.stepFrame.multiply(this.attachment);
    b.part(this.stepFrame, "bevel", team, .54, -2.15, -.2, 5.55, 5.7, 1.95, 0, .13, .25);
    b.part(this.stepFrame, "box", snow, 1, -3.42, -1.13, 4.35, .94, .36, 0, .13, .25);
  }

  private arm(side: number, cloth: number, team: number, c: Costume, keeper: boolean, winter: boolean) {
    const b = this.batch, chest = this.chest;
    const hand = side < 0 ? this.motion.left : this.motion.right;
    const shoulder = this.upper.set(side * 8.35, 17.3, .1);
    const elbow = this.elbow.copy(shoulder).lerp(hand, .49);
    elbow.x += side * 2.5;
    elbow.z -= 2.2;
    elbow.y -= 1.4;
    b.link(chest, winter ? "tailored" : "bevel", cloth, shoulder, elbow, keeper ? 7.6 : 6.5);
    b.link(chest, winter ? "tailored" : "bevel", cloth, elbow, hand, 5.8);
    b.part(chest, winter ? "tailored" : "bevel", team, shoulder.x + side * .95, shoulder.y + .3, shoulder.z,
      keeper ? 9.1 : 6.8, winter ? 6.2 : keeper ? 6.4 : 4.4, winter ? 9.1 : 7.6, 0, 0, -side * .18);
    if (winter) b.part(chest, "box", c.edge, side * 12, shoulder.y + .2, .25, .9, 1.35, 4.65, 0, 0, -side * .18);
    b.part(chest, "bevel", winter ? team : c.edge, hand.x, hand.y + 1.75, hand.z - .85, winter ? 5.6 : 5.4, 2.45, 5.5);
    b.part(chest, winter ? "tailored" : "bevel", keeper ? c.edge : c.leather, hand.x, hand.y, hand.z,
      keeper ? 7.8 : 6.3, 5.8, 5.8, 0, side * .2, side * .2);
    b.part(chest, "bevel", c.edge, hand.x - side * 2.42, hand.y + .55, hand.z + 1.1, 2.2, 2.6, 2.1);
  }

  private headwear(skin: SnowballSkin, c: Costume, team: number, winter: boolean, sport: SportId, keeper: boolean) {
    const b = this.batch, h = this.head;
    b.part(h, winter ? "tailored" : "bevel", ink, 0, 3.8, -.5, 15.9, 14.9, 13);
    if (skin === "knight" && (winter || sport === "cryptball")) {
      b.part(h, winter ? "tailored" : "bevel", c.coat, 0, 5.3, -.45, 18, 17.5, 15.8);
      b.part(h, "bevel", c.edge, 0, 8.2, 1.8, 15.9, 8.1, 12.4);
      b.part(h, "bevel", 0x344358, 0, 5.8, 6.5, 13.8, 4.9, 2.3);
      b.part(h, "box", 0x151f33, 0, 6.15, 7.72, 11.8, 2.25, .6);
      b.part(h, "box", c.edge, 0, 6.6, 8.05, 1.45, 3.3, .7);
      b.part(h, "bevel", 0x7499a9, 0, 1.25, 6.25, 13.1, 4.8, 3.1);
      for (const x of [-3.6, 0, 3.6]) b.part(h, "box", ink, x, 1.28, 7.85, 1.25, 2.6, .5);
      b.part(h, "bevel", team, 0, 13.5, -1, 4.2, 4.6, 12.4);
      b.part(h, "bevel", team, 0, 15, -6.35, 3.4, 4.4, 10.4, -.48);
      if (winter) {
        b.part(h, "tailored", team, 0, 17.68, -.9, 3.6, 7.8, 13.4, -.27);
        b.part(h, "bevel", c.edge, 0, 3.9, -7, 11.9, 4.5, 2.5, .16);
        b.part(h, "box", 0xe3fffc, 0, 20.25, -.4, 2.4, .95, 6.7, -.27);
      }
      for (const x of [-7.6, 7.6]) b.part(h, "disc", brass, x, 4.2, .15, 3.4, 1.5, 3.4, 0, 0, Math.PI / 2);
      return;
    }

    if (skin === "keeper" && winter) {
      b.part(h, "tailored", c.coat, 0, 5, -.4, 19.5, 20, 16.4, .08, 0, Math.PI);
      b.part(h, "bevel", c.edge, 0, 5.65, 5.15, 15.35, 14.6, 4.85);
      b.part(h, "bevel", ink, 0, 4.5, 7.4, 12.2, 11.2, 2);
      b.part(h, "tailored", c.coat, 0, 12.78, -2.3, 17.6, 10.5, 15.2, -.35);
      b.part(h, "bevel", c.edge, 0, 14.4, -5.35, 2.3, 2.95, 8.5, -.4);
      b.part(h, "bevel", c.edge, 0, 7.2, -7, 2.2, 11, 2.15, .15);
      for (const side of [-1, 1]) b.part(h, "bevel", c.edge, side * 8, 1.15, 1.15, 2.6, 6.3, 6.9, -.35, 0, side * .16);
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
    b.part(h, "bevel", c.skin, 0, 4.42, 7.25, winter ? 3.85 : 3.45, 3.25, winter ? 3.65 : 2.95);
    for (const x of [-3.7, 3.7]) {
      b.part(h, "box", c.hair, x, 7.12, winter ? 7.95 : 7.21, winter ? 3.68 : 3.25, .95, .83, 0, 0, x * (this.motion.exert ? -.11 : .06));
      b.part(h, "bevel", this.motion.blink ? c.shade : 0xf6e9da, x, 5.8, winter ? 7.82 : 7.25,
        winter ? 3.25 : 2.7, this.motion.blink ? .63 : winter ? 2.15 : 1.7, winter ? .72 : .65);
      if (!this.motion.blink) b.part(h, "box", ink, x + .1, 5.87, winter ? 8.25 : 7.63,
        winter ? 1.47 : 1.22, 1.69, winter ? .31 : .28);
      b.part(h, "box", c.shade, x * 1.22, 2.75, 7.16, winter ? 2.65 : 1.95, winter ? 1.28 : .9, .39);
    }
    b.part(h, "box", ink, 0, 1.37, 7.71, 3.4, this.motion.exert ? 1.5 : .74, .35);

    if (!winter) {
      this.sportHat(sport, c, team, keeper);
      return;
    }
    switch (skin) {
      case "groundskeeper":
        this.beard(c, false);
        b.part(h, "tailored", c.leather, -.3, 12.1, -.95, 20.5, 11.6, 16.5, .11, .1, -.16);
        b.part(h, "bevel", c.edge, -.25, 10.55, -.05, 16.65, 2.5, 14.5, -.055, .08, -.16);
        b.part(h, "bevel", c.coat, 0, 9.75, 6.7, 15.7, 1.75, 6.35, -.24, 0, -.08);
        b.part(h, "bevel", 0x9c7051, -1.2, 16, -1.6, 12.05, 2.45, 10.55, .12, 0, -.17);
        for (const side of [-1, 1]) b.part(h, "bevel", c.edge, side * 7.25, 4.9, -1.2, 3.4, 7.05, 6.05, -.17, 0, -side * .17);
        b.part(h, "gem", brass, -5.1, 11.85, 6.7, 3, 3.35, 2.25, 0, 0, -.25);
        break;
      case "cowboy":
        this.mustache(c.hair);
        b.part(h, "brim", 0xa7704f, 0, 10.6, -.4, 31, 8.3, 23.4, -.075, .14, -.055);
        b.part(h, "tailored", c.coat, 0, 14.1, -.4, 17.9, 9.7, 15.05, .05, .14, -.055);
        b.part(h, "bevel", c.edge, 0, 12.05, -.47, 16.75, 2.5, 14.45, .05, .14, -.055);
        for (const side of [-1, 1]) b.part(h, "bevel", 0x9f6e54, side * 3.25, 18, -.5,
          4.9, 3, 11.55, .1, .14, -.15 * side);
        b.part(h, "gem", brass, .4, 12, 7.1, 3.5, 3.55, 1.85);
        break;
      case "pilot":
        b.part(h, "tailored", c.coat, 0, 9.8, -1.3, 19.4, 14.9, 17.05, -.11);
        b.part(h, "bevel", c.edge, 0, 12.8, -5.8, 3.75, 2.35, 8.9, -.6);
        b.part(h, "bevel", c.leather, 0, 11.25, -.85, 17.9, 2.65, 15.4, -.07);
        for (const side of [-1, 1]) {
          b.part(h, "bevel", c.leather, side * 6.65, 4, -.9, 4.85, 11.4, 8.9);
          b.part(h, "bevel", c.edge, side * 7, .9, .1, 3.7, 3.1, 7);
          b.part(h, "gem", c.edge, side * 8.7, 6.2, .7, 1.8, 5.1, 5.1);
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
        b.part(h, "brim", ink, 0, 10.3, -.12, 24.7, 5.75, 20.1, -.04, .04, -.12);
        b.part(h, "tailored", c.leather, .2, 17.5, -.4, 18.05, 15.3, 16.5, -.035, 0, -.12);
        b.part(h, "bevel", c.edge, -.2, 13.1, -.35, 16.1, 2.55, 14.7, -.035, 0, -.12);
        b.part(h, "bevel", 0x59576e, 1.2, 23.45, -.65, 14.2, 2.9, 13.7, -.035, 0, -.12);
        b.part(h, "gem", brass, -5.65, 13.4, -5.55, 2.8, 3.3, 2.05, 0, 0, -.12);
        break;
      case "witch":
        for (const side of [-1, 1]) {
          b.part(h, "bevel", c.hair, 6.45 * side, 1.3, -.65, 5.55, 16.5, 8.55, .08, 0, side * .14);
          b.part(h, "bevel", 0xc76d49, 7.51 * side, -3.1, 1.65, 4.2, 7, 4.8, .06, 0, side * .24);
        }
        b.part(h, "brim", 0x75548b, 0, 11.65, -.1, 29.1, 5.3, 23.5, -.18, .22, .13);
        b.part(h, "disc", c.leather, 0, 12.85, -.2, 19.25, 3.8, 15.75, -.06, 0, .14);
        b.part(h, "cone", c.coat, -1.25, 17.05, -.54, 17.7, 10.4, 15.7, -.08, .27, .26);
        b.part(h, "cone", 0x72518c, -4.35, 21.45, -.68, 10.2, 7.75, 8.6, -.16, 0, .59);
        b.part(h, "cone", c.edge, -7.95, 23.9, -.95, 4.5, 5.95, 4.65, -.19, 0, 1.04);
        b.part(h, "bevel", brass, 1, 13.35, 5.55, 4.9, 4.15, 1.9, 0, 0, .14);
        b.part(h, "box", ink, 1, 13.35, 6.6, 2.15, 1.72, .4, 0, 0, .14);
        break;
      case "captain":
        this.beard(c, true);
        b.part(h, "box", ink, 0, 6.47, 7.7, 13.2, .92, .45, 0, 0, -.14);
        b.part(h, "bevel", ink, -3.62, 5.72, 7.85, 5.12, 4.35, 1.35, 0, 0, -.12);
        b.part(h, "tailored", c.leather, 0, 13.15, -1.35, 19.8, 12.5, 18.4);
        b.part(h, "brim", ink, 0, 10.8, -1.4, 30.1, 7.3, 21.1, -.05);
        for (const side of [-1, 1]) {
          b.part(h, "bevel", c.coat, side * 6.8, 13.25, 3.5, 13.8, 6.6, 8.1, .13, side * .37, side * -.43);
          b.part(h, "bevel", brass, side * 7.8, 16.3, 3.75, 13.05, 1.35, 8.25, .13, side * .37, side * -.43);
        }
        b.part(h, "bevel", c.coat, 0, 13.85, -7.1, 14.3, 6.75, 4.35, .34);
        b.part(h, "bevel", brass, 0, 16.6, -8.05, 13.6, 1.55, 2, .34);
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
