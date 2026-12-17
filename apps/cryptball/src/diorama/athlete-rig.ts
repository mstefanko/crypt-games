import { Matrix4, Vector3 } from "three";
import { artPoint, DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import type { GroundLift } from "./timber-relief";
import { SNOWBALL_SKINS, type SnowballSkin } from "../../protocol";
import type { Player, SportId } from "../contract";
import { projectCourt, unprojectCourt } from "../projection";
import { HOCKEY } from "../../sim/modes/cryptcheck/spec";
import { isSnowballSport } from "../../sim/sports-spec";
import { AthleteBatch } from "./athlete-batch";
import { createAthleteMotion, sampleAthleteMotion } from "./athlete-motion";
import { WINTER_RIG_SCALE } from "./winter-jog";
import { SCULPT_COURT } from "./lighting";
import type { CourtActor } from "./types";
import type { AlpineRoster } from "./alpine-roster";
import { brass, costumes, drawHead, drawMantle, ink, snow, type Costume } from "./athlete-costume";

const coal = 0x35354b;
const sides = [-1, 1] as const;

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

  private model?: ReturnType<AlpineRoster["next"]>;

  constructor(private readonly batch: AthleteBatch, private readonly roster?: AlpineRoster) {
    roster?.attach(batch.root);
  }

  draw(actor: CourtActor, sport: SportId, tick: number, reduced: boolean, held: boolean, won: boolean, player?: Player,
    heldRadius = 0, ground?: GroundLift) {
    const motion = this.motion;
    const winter = isSnowballSport(sport);
    const field = sport === "cryptball";
    const hockey = sport === "cryptcheck";
    const keeper = !!player && player.role === "keeper" && (field || hockey || sport === "cryptkick");
    const skin = winter ? displayedSkin(actor) : player?.archetype === "warrior" ? "pilot" : "knight";
    const costume = costumes[skin];
    const team = actor.color;
    const scale = winter ? WINTER_RIG_SCALE : .91;
    sampleAthleteMotion(motion, actor, sport, tick, reduced, held, player, won, skin);

    this.batch.alpha = actor.alpha;
    this.batch.flash = actor.flash;
    this.batch.court = winter ? SCULPT_COURT.snow : hockey ? SCULPT_COURT.ice : SCULPT_COURT.hall;
    // The steep game camera compresses the vertical axis. Preserve the
    // footprint and give the torso and legs room to read above it.
    this.root.makeRotationY(motion.yaw).scale(this.upper.set(scale, winter ? .96 : 1, scale));
    const elevation = ground?.(actor.x, actor.y) ?? 0;
    this.root.setPosition(artPoint(actor.x, actor.y, actor.lift + elevation, this.footRoot));
    this.chestLocal.makeRotationY(motion.twist);
    this.attachment.makeRotationX(motion.pitch);
    this.chestLocal.multiply(this.attachment).setPosition(0, motion.hip, 0);
    this.chest.multiplyMatrices(this.root, this.chestLocal);
    // Raise the gaze under broad hats so the brim clears the eyes.
    const brim = skin === "cowboy" || skin === "witch" || skin === "captain";
    this.attachment.makeRotationX(motion.headTilt - (brim ? .18 : 0));
    this.attachment.premultiply(this.stepFrame.makeRotationY(-motion.twist * .72));
    this.attachment.setPosition(0, 22.2, 1.25);
    this.head.multiplyMatrices(this.chest, this.attachment);
    this.face.set(0, 1, 5.6).applyMatrix4(this.head);

    this.model = winter ? this.roster?.next(skin, this.batch.root) : undefined;
    this.model?.pose(actor, this.root, motion, tick, reduced, actor.clip === "idle" && !held && !won);
    for (const side of sides) this.leg(side, hockey, keeper, winter, costume, team, elevation, ground);
    if (!this.model) this.torso(sport, team, costume, keeper, skin);
    if (hockey) this.hockeyHands(actor);
    for (const side of sides) this.arm(side, team, costume, keeper, winter);
    if (this.model) this.model.bounds(this.batch.bounds);
    else drawHead(this.batch, this.head, motion, skin, costume, team, winter, sport, keeper);
    if (field) this.bat(costume, team);

    this.hand.copy(motion.right).applyMatrix4(this.chest);
    if ((actor.clip === "carry" || actor.clip === "carry-run" || actor.clip === "gather") && !hockey) {
      this.socket.copy(motion.left).lerp(motion.right, .5).add(this.upper.set(0, 2, 3.9));
    } else {
      this.socket.copy(motion.right).add(this.upper.set(-1.1, 1.8, 4.2));
    }
    this.socket.applyMatrix4(this.chest);
    this.model?.heldBall(this.socket, heldRadius);
  }

  private leg(side: number, hockey: boolean, keeper: boolean, winter: boolean, costume: Costume, team: number,
    elevation: number, ground?: GroundLift) {
    const m = this.motion;
    const b = this.batch;
    const root = this.root;
    this.stepFrame.makeRotationY(m.stepYaw);
    const sole = side < 0 ? m.leftFoot : m.rightFoot;
    const ankle = this.ankle.copy(sole).applyMatrix4(this.stepFrame);
    if (ground) {
      const foot = this.upper.copy(ankle).applyMatrix4(root);
      ankle.y += (ground(foot.x, foot.z / DEPTH_SCALE) - elevation) * LIFT_SCALE / .96;
    }
    const hip = this.hip.set(side * 3.45, m.hip + .1, 0).applyMatrix4(this.stepFrame);
    // Two-segment bend. Straighten when extended and fold forward as the
    // pelvis lowers. The ankle stays where the distance cycle placed it.
    const reach = hip.distanceTo(ankle);
    const bend = Math.sqrt(Math.max(0, 12.8 ** 2 - (reach / 2) ** 2));
    const knee = this.knee.copy(ankle).lerp(hip, .49);
    this.upper.subVectors(hip, ankle).normalize();
    const pole = side < 0 ? m.leftKnee : m.rightKnee;
    if (pole) this.elbow.set(...pole);
    else this.elbow.set(0, 0, 1);
    this.elbow.applyMatrix4(this.stepFrame);
    this.elbow.addScaledVector(this.upper, -this.elbow.dot(this.upper));
    if (pole && this.elbow.lengthSq() < 1e-6) {
      this.elbow.set(side, 0, 0).applyMatrix4(this.stepFrame);
      this.elbow.addScaledVector(this.upper, -this.elbow.dot(this.upper));
    }
    this.elbow.normalize();
    knee.addScaledVector(this.elbow, bend);
    if (this.model) {
      this.model.limb(false, side, hip, knee, ankle, m.stepYaw + side * .21);
      return;
    }
    b.limb(root, winter ? costume.leather : coal, ankle, knee, hip, keeper ? 8 : 6.35, 6.8);
    // Greaves follow the shin, including during a kick or a sliding tackle.
    const plate = winter && costume === costumes.knight ? costume.edge : keeper ? team : costume.leather;
    const trim = !winter ? team : costume === costumes.pilot ? snow : costume === costumes.keeper ? costume.edge : brass;
    b.link(root, "bevel", plate, ankle, knee, keeper ? 8.6 : 5.5, 6.5);
    const bootYaw = m.stepYaw + side * .21;
    const bootX = ankle.x + Math.sin(bootYaw) * 1.6;
    const bootZ = ankle.z + Math.cos(bootYaw) * 1.6;
    b.part(root, "bevel", plate, bootX, ankle.y, bootZ, keeper ? 7 : 5.45, 4.5, 10, .12, bootYaw);
    b.part(root, hockey ? "box" : "bevel", hockey ? 0xc4d8df : ink, bootX, ankle.y - 1.65, bootZ,
      hockey ? 1.45 : 5.7, 1.25, 10, 0, bootYaw);
    b.part(root, "bevel", trim, knee.x, knee.y - .45, knee.z, keeper ? 9 : 6.5, 2.45, 7, 0, bootYaw, side * .24);
    if (winter && (costume === costumes.cowboy || costume === costumes.captain || costume === costumes.knight)) {
      b.part(root, "point", brass, bootX, ankle.y + 1.1, bootZ + 1.2, 4.8, 7.7, 2.8, 1.28, bootYaw);
    }
    b.part(root, "point", plate, knee.x, knee.y + .7, knee.z + 1, keeper ? 9 : 6.3, 7, 6, .34, bootYaw);
  }

  private torso(sport: SportId, team: number, c: Costume, keeper: boolean, skin: SnowballSkin) {
    const b = this.batch, h = this.chest;
    const winter = isSnowballSport(sport);
    const width = keeper ? 22 : c.shoulders;
    const shell = winter || sport === "cryptcheck" ? c.coat : team;
    b.part(h, "bevel", ink, 0, .25, 0, 13.7, 7, 10);
    b.part(h, "tailored", shell, 0, 10, 0, width, 21, 12.4);
    b.part(h, "bevel", c.skin, 0, 20.6, .65, 6.4, 8, 6.6, .2);
    b.part(h, "bevel", ink, 0, 3.8, 0, 15.1, 4.6, 10.2);
    // One continuous diagonal wrapping across the belly, readable from either side.
    b.part(h, "bevel", team, 0, 3.3, .15, 17, 6.1, 13, 0, 0, .23);
    b.part(h, "point", team, -6.1, -.85, 4.7, 6.2, 13.5, 2.3, .04, -.12, 2.41);
    b.part(h, "box", brass, -3.3, 2.8, 6.35, 3, 3, 1.1, 0, .15, .9);
    if (winter) {
      drawMantle(b, h, skin, c, this.motion);
      b.part(h, "bevel", team, 0, 13, 5.8, width - 4, 8, 2.8, -.09, 0, .16);
    } else {
      const plate = sport === "cryptball" || sport === "crypt-guardian";
      b.part(h, "bevel", team, 0, 14, 4.1, width - 2, 10, 5.5, -.09);
      for (const side of sides) {
        b.part(h, "point", plate ? brass : snow, side * 3.3, 14, 6.35, 3.1, 10.2, 1.5, 0, side * .21, Math.PI - side * .81);
      }
      b.part(h, "box", ink, 0, 13, 6.95, 3.65, 3.65, .65, 0, 0, .78);
      b.part(h, "box", snow, 0, 13, 7.38, 2.2, 2.2, .65, 0, 0, .78);
    }
    b.part(h, "bevel", team, 0, 15, -5.9, 18, 10, 6, -.1);
    b.part(h, "bevel", team, 0, 19.7, .95, 18.6, 7, 15, -.12, 0, -.18);
    if (winter) b.part(h, "point", team, 5.3, 16, 6, 6.7, 11.5, 4.2, -.14, .3, Math.PI + .48);
    // Anchor both scarf ends to the same knot, then sweep back on acceleration.
    const sweep = Math.max(0, this.motion.scarf);
    this.attachment.makeRotationX(.63 + this.motion.scarf).setPosition(4, 18.5, -5);
    this.stepFrame.multiplyMatrices(h, this.attachment);
    if (winter) {
      b.part(this.stepFrame, "point", team, 3.3, -3, 0, 6, 8 + 3 * sweep, 2.4, 0, -.1, Math.PI + .5);
      b.part(this.stepFrame, "point", team, .65, -3, -.55, 4, 7, 2, .1, .3, Math.PI + .13);
      return;
    }
    b.part(this.stepFrame, "point", team, 3.8 + 3 * sweep, -5 - 4 * sweep, 0, 8, 16 + 10 * sweep, 3, 0, -.1, Math.PI + .5);
    b.part(this.stepFrame, "point", team, .65, -5, -.55, 5, 13, 2.25, .1, .3, Math.PI + .13);
  }

  private arm(side: number, team: number, c: Costume, keeper: boolean, winter: boolean) {
    const b = this.batch, h = this.chest;
    const hand = side < 0 ? this.motion.left : this.motion.right;
    const shoulder = this.upper.set(side * (keeper ? 9.4 : c.shoulders * .43), 16.45, .1);
    const elbow = this.elbow.copy(shoulder).lerp(hand, .48);
    // The retargeted bend is relative to the shoulder-to-glove segment.
    // Keeping the endpoint fixed preserves the live ball socket.
    const bend = side < 0 ? this.motion.leftElbow : this.motion.rightElbow;
    elbow.x += bend?.[0] ?? side * 2.15;
    elbow.y += bend?.[1] ?? -1.8;
    elbow.z += bend?.[2] ?? -3.6;
    if (this.model) {
      this.model.limb(true, side, shoulder, elbow, hand, 0);
      return;
    }
    const width = keeper ? 8.2 : c.shoulders * .31;
    b.limb(h, winter ? c.coat : c.skin, hand, elbow, shoulder, width, width + .5);
    b.part(h, "bevel", team, shoulder.x, shoulder.y, 0, width + 2, 7.6, 9, 0, 0, -side * .32);
    const guard = winter && c === costumes.knight ? c.edge : keeper ? team : c.leather;
    if (winter && (c === costumes.witch || c === costumes.gentleman)) {
      b.part(h, "point", c.coat, elbow.x, elbow.y - 3, elbow.z, 8, 15, 9, .7, 0, Math.PI + side * .16);
    }
    b.link(h, "bevel", guard, hand, elbow, width + .45);
    const cuff = this.knee.copy(hand).lerp(elbow, .78);
    b.link(h, "bevel", winter ? brass : team, cuff, elbow, width + 1.1);
    b.part(h, "bevel", ink, hand.x, hand.y, hand.z, keeper ? 8 : 4.9, 5.45, keeper ? 7 : 5, 0, side * .2, side * .24);
    b.part(h, "bevel", guard, hand.x - side * 1.68, hand.y + .5, hand.z + 1.15, 2.1, 3.35, 2.4, .12, 0, side * .3);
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
    b.part(this.chest, "bevel", team, barrel.x, barrel.y + .5, barrel.z, 2.9, 3.7, 2.9);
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
