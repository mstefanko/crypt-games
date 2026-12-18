import { snowballConcealmentViewer, snowballProjectileVisible, snowballSourceVisible, snowballFriendlySource, snowballViewEvents } from "./snowball-concealment";
import { YARD_MAP, type CompiledSnowballMap } from "../sim/modes/snowball/maps";
import { lodgeLayout } from "./snowball-lodge-layout";
import { observedSnowballMap } from "./snowball-map-view";
import { DEPTH_SCALE, STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { transformSpriteSocket } from "@onepage/game-runtime/presentation/sprite-transform";
import { isSnowballSport } from "../sim/sports-spec";
import { SNOWBALL_UNIFORMS, snowballSeatColor, type SnowballColor } from "../sim/snowball-colors";
import { SNOWBALL_SKINS, type SnowballSkin } from "../protocol";
import { SNOWBALL_CHARGE_TICKS, SNOWBALL_COMBO_CAP, SNOWBALL_DIVE_REUSE_TICKS, SNOWBALL_HEALTH, snowballDodgePhase } from "../sim/modes/snowball/spec";
import { FIXED, headingVector, RULES } from "../sim/rules";
import {
  AtlasLoader,
  ClipPlayer,
  Container,
  Graphics,
  Sprite,
  Text,
  Texture,
  type PixiStage,
} from "@onepage/game-runtime/pixi";
import type { Observation, CryptballEvent } from "./contract";
import { VIEW, projectCourt, snowballGroundLift } from "./projection";
import { ArenaPerimeter } from "./arena-perimeter";
import { incomingSnowball, incomingSnowballFlight, snowballDuelBearing, snowballDuelRival } from "./snowball-warning";
import { snowballHeightAt, teamSnowballFlight, type SnowballFlight } from "../sim/modes/snowball/flight";
import { snowballPoseId } from "./online/poses";
import type { ViewportInsets, ViewportPoint, ViewportRect } from "./viewport";
import { athleteClipId } from "./sport-presentation";
import { athleteAnimation, athleteHeading, snowballFakeDioramaPose, snowballFakePose, SNOWBALL_RUN_CYCLE_DISTANCE, spriteHeading } from "./animation";
import { specialPose, renderSpecialEffects } from "./special-presentation";
import { CryptballEffects } from "./effects";
import { COURT } from "../sim/spec";
import { VOLLEY_RULES } from "../sim/sports-spec";
import { ballVisual, isBallContact, volleyContactKind } from "./ball-presentation";
import { predictVolleyLanding } from "../sim/session";
import { bladeAnchor } from "../sim/modes/cryptcheck/control";
import type { SportId } from "./contract";
import { guardianPose, isNewMode, guardianDeflectionCues, maulApproachLift, teamPackProgress } from "./new-mode-presentation";
import { guardianIsGuarding } from "../sim/modes/crypt-guardian/boss";
import { guardianPassTarget } from "../sim/modes/crypt-guardian/ball";
import { passReceiver, type DodgeBall } from "../sim/modes/crypt-dodge";
import { DODGE } from "../sim/modes/crypt-dodge/spec";
import { TEAMS, TEAM_IDS, DEFAULT_TEAM_IDS } from "../sim/team-identities";
import { createWinterGraphics, WinterArena, WINTER_ATHLETE_SCALE, WINTER_SIDE_COLORS, WINTER_TRAVERSE_DARK, WINTER_TRAVERSE_LIGHT } from "./winter-arena";
import { snowballTraversal } from "../sim/modes/snowball/movement";
import { snowballComboHand, snowballInputState, type SnowballTraversalCue } from "./snowball-input";
import { footprintAim, snowballComboGuide, WinterFakes, WinterReleases, WinterSnaps, winterContacts, type SnowballBody } from "./snowball-visuals";
import {
  makeYouBadge, makeYouBrackets, paintSnapHand, paintSnapRibbon, paintWinterCharge,
  placeYouBadge, winterLocalId, youBadgeScale, type YouBadge,
} from "./snowball-hud";
import { cosmeticOriginKey } from "./online/cosmetics";
import type { CourtActor, CourtBall, CourtFrame } from "./diorama/types";
const atlasRevision = import.meta.env.VITE_CRYPTBALL_REVISION;
const assetPrefixes = TEAM_IDS.map((id) => TEAMS[id].assetPrefix);
const classicSprite = (key: string) => key === "arena.polished" || key === "sports.floor" ||
  key === "hockey.floor" || key === "ball" || key === "ball.shadow" ||
  ["crowd.polished.", "registered.post.", "ball.extra.", "shadow.", "dash.ghost.", "charge.glow.", "mode.fire."]
    .some(prefix => key.startsWith(prefix));
/** Detached observations drive every pose; no gameplay is changed by rendering. */
export class CryptballPresenter {
  private atlas = new AtlasLoader();
  private sportAtlas = new AtlasLoader();
  private ballAtlas = new AtlasLoader();
  private newAtlas = new AtlasLoader();
  private newReady?: Promise<void>;
  private newLoaded = false;
  private winterAtlas = new AtlasLoader();
  private winterLoaded = false;
  private winterReady?: Promise<void>;
  private winter?: WinterArena;
  private readonly winterReleases = new WinterReleases();
  private readonly winterFakes = new WinterFakes();
  private readonly winterSnaps = new WinterSnaps();
  private readonly snapHands = new Map<string, ClipPlayer>();
  private readonly snapGraphics: Graphics[] = [];
  private usedSnapGraphics = 0;
  private winterConcealmentViewer?: string;
  private readonly winterBodies: SnowballBody[] = [];
  private readonly uncoveredWinterFeet: (ViewportPoint | undefined)[] = [];
  private readonly winterCrossings = new Map<string, SnowballTraversalCue>();
  private winterRound = "";
  private cameraBasis = STANDARD_CAMERA;

  setCameraBasis(basis: CameraBasis) {
    if (this.cameraBasis === basis) return;
    this.cameraBasis = basis;
    this.winterBodies.length = 0;
  }


  snowballAimPoint(point: { x: number; y: number }) {
    return footprintAim(point, this.winterBodies);
  }

  private clearWinter() {
    this.winter?.clearImpacts();
    this.winterBodies.length = 0;
    this.winterCrossings.clear();
    this.winterReleases.clear();
    this.winterSnaps.clear();
    this.duckTransitions.clear();
    this.winterFakes.clear();
    this.stage.canvas.dataset.snowballFakes = "";
  }

  private avatarSkins: ReadonlyMap<string, SnowballSkin> = new Map();
  private avatarColors: ReadonlyMap<string, SnowballColor> = new Map();
  private duckTransitions = new Map<string, { ducking: boolean; tick: number }>();
  private stadiumForeground = new Container();
  private hockeyAtlas = new AtlasLoader();
  private hockeyCandidate?: AtlasLoader;
  private hockeyReady?: Promise<void>;
  private hockeyLoaded = false;
  private bannerAtlas = new AtlasLoader();
  private bannerSprites = new Map<string, Sprite>();
  private ballContact?: CryptballEvent;
  private ballContacts = new Map<string, CryptballEvent>();
  private seenEvents = new Set<string>();
  private sportScenery = new Graphics();
  private netSegments: Graphics[] = [];
  private sport: SportId | null = null;
  private contacts = new Map<string, CryptballEvent>();
  private clipCache = new Map<string, ReturnType<AtlasLoader["clip"]>>();
  private ground = new Container();
  private actors = new Container();
  private overlay = new Container();
  private hud = new Container();
  private worldLabels = new Container();
  private readonly youBadge = new Graphics();
  private readonly youBrackets = new Graphics();
  private readonly youBadgeBounds: YouBadge = { x: 0, y: 0, width: 0, height: 0 };
  private perimeter?: ArenaPerimeter;
  private view: ViewportRect = { x: 0, y: 0, width: VIEW.width, height: VIEW.height };
  private safeView = this.view;
  private exclusions: readonly ViewportRect[] = [];
  private following = false;
  private scale = 1;
  private clips = new Map<string, ClipPlayer>();
  private sprites = new Map<string, Sprite>();
  private marks = new Graphics();
  private winterRings = createWinterGraphics();
  private specialMarks = new Graphics();
  private trails = new Graphics();
  private polish = new Graphics();
  private classicPolish = new Graphics();
  private goalNet = new Graphics();
  private fx = new CryptballEffects();
  private labels = new Map<string, Text>();
  private cheers = new Map<string, number>();
  private lastTick = -1;
  private postFlashUntil = 0;
  private goalUntil = 0;
  private ambient = new Map<string, ClipPlayer>();
  private spriteEffects: {
    player: ClipPlayer;
    clip: string;
    born: number;
    life: number;
    x: number;
    y: number;
  }[] = [];
  private history: { x: number; y: number; z: number }[] = [];
  private orbTravel = 0;
  private defeatElapsed = 0;
  private lastRenderTime = 0;
  private renderDelta = 0;
  private guardianHitUntil = -1;
  private guardianImpact: {x:number;y:number;until:number;blocked:boolean} | null = null;
  private debug = false;
  private fps = 0;
  private initReady?: Promise<void>;
  private loaded = false;
  private disposed = false;
  private diorama = false;
  constructor(private stage: PixiStage) {
    stage.canvas.dataset.snowballFakes = "";
    stage.layers.ground.addChild(this.ground);
    stage.layers.actors.addChild(this.actors);
    stage.layers.effects.addChild(this.overlay);
    stage.layers.hud.addChild(this.hud);
    this.actors.sortableChildren = true;
    this.ground.addChild(this.marks, this.winterRings, this.specialMarks, this.youBrackets);
    this.overlay.addChild(this.fx.graphics, this.polish, this.classicPolish, this.stadiumForeground, this.worldLabels);
    this.overlay.addChild(this.youBadge);
    makeYouBadge(this.youBadge);
    makeYouBrackets(this.youBrackets);
    this.youBadge.eventMode = this.youBrackets.eventMode = "none";
    this.youBadge.visible = this.youBrackets.visible = false;
    stage.camera.reducedMotion = true;
  }
  async init(progress?: (fraction: number) => void) {
    if (this.disposed) return;
    progress?.(0);
    if (!this.loaded) {
      this.initReady ??= this.initScene().finally(() => { this.initReady = undefined; });
      await this.initReady;
    }
    if (!this.disposed) progress?.(1);
  }

  private async loadBaseAtlas(
    group: "atlas" | "sportAtlas" | "ballAtlas" | "bannerAtlas",
    asset: string,
    validate?: (atlas: AtlasLoader) => void,
  ) {
    const atlas = this[group];
    if (atlas.manifest) return;
    try {
      await atlas.loadUrl(`${import.meta.env.BASE_URL}assets/${asset}/manifest.json`, atlasRevision);
      if (!this.disposed) validate?.(atlas);
    } catch (error) {
      if (!this.disposed) {
        atlas.dispose();
        this[group] = new AtlasLoader();
      }
      throw error;
    }
  }

  private async initScene() {
    const results = await Promise.allSettled([
      this.loadBaseAtlas("atlas", "cryptball", atlas => this.validateArena(atlas)),
      this.loadBaseAtlas("sportAtlas", "cryptball-sports", atlas => this.validateSportArt(atlas)),
      this.loadBaseAtlas("ballAtlas", "cryptball-balls", atlas => this.validateBallArt(atlas)),
      this.loadBaseAtlas("bannerAtlas", "cryptball-banners"),
    ]);
    for (const result of results) if (result.status === "rejected") throw result.reason;
    if (this.disposed) return;
    this.image("arena.polished", "arena.polished", this.ground, 0, 0);
    this.perimeter = new ArenaPerimeter();
    this.ground.addChildAt(this.perimeter.layer, 0);
    this.image("sports.floor", "sports.floor.volley", this.ground, 0, 0).visible = false;
    this.ground.addChild(this.sportScenery);
    this.addTeamBanners("rear", this.ground);
    for (let i = 0; i < 24; i++) {
      const segment = new Graphics();
      this.netSegments.push(segment);
      this.actors.addChild(segment);
    }
    this.stage.canvas.dataset.sportAtlasReady = "true";
    // Extracted spectator pose groups sit on painted rear terrace steps.
    for (const [i, p] of [[100,96],[160,113],[480,113],[540,96]].entries())
      this.image(`crowd.polished.${i}`, `crowd.polished.${i}`, this.ground, p[0], p[1]);
    this.ground.addChild(this.marks, this.winterRings, this.specialMarks, this.youBrackets);
    this.actors.addChild(this.trails);
    // Foreground masonry/post cutouts sit above actors; the floor remains unobscured.
    if (this.atlas.texture("arena.foreground") !== Texture.EMPTY)
      this.image("arena.foreground", "arena.foreground", this.stadiumForeground, 0, 0);
    this.addTeamBanners("front", this.stadiumForeground);
    // Nets and crossbars are scenery behind athletes, not a screen-space overlay.
    this.ground.addChild(this.goalNet);
    this.paintRegisteredGoals();
    this.loaded = true;
  }

  private validateArena(atlas: AtlasLoader) {
    for (const team of assetPrefixes)
      for (const role of ["warrior", "knight"])
        for (const action of [
          "idle",
          "run",
          "strike",
          "pass",
          "power",
          "slide-launch",
          "slide",
          "slide-recover",
          "sprint",
          "recoil",
          "celebrate",
        ])
          for (const heading of [
            "E",
            "NEE",
            "NE",
            "NNE",
            "N",
            "NNW",
            "NW",
            "NWW",
            "W",
            "SWW",
            "SW",
            "SSW",
            "S",
            "SSE",
            "SE",
            "SEE",
          ]) {
            if (
              !atlas.manifest?.clips?.[`${team}.${role}.${action}.${heading}`]?.length
            )
              throw Error(
                `Missing athlete clip: ${team}.${role}.${action}.${heading}`,
              );
          }
    for (const name of ["arena.polished", "orb.0", "goal.post.polished"])
      if (atlas.texture(name) === Texture.EMPTY)
        throw Error(`Missing polished court art: ${name}`);
    if ((atlas.manifest?.clips?.["arena.fire"]?.length ?? 0) < 2)
      throw Error("Missing generated animated flame clip");
  }

  private validateSportArt(atlas: AtlasLoader) {
    for (const team of assetPrefixes)
      for (const action of ["idle", "run", "slide", "slide-recover", "trap", "pass", "kick", "receive", "set", "spike", "dig", "dive", "dive-recover"])
        for (const heading of ["E", "SE", "S", "SW", "W", "NW", "N", "NE"])
          if (!atlas.manifest?.clips?.[`sports.${team}.${action}.${heading}`]?.length)
            throw Error(`Missing weapon-free sports clip: ${team}.${action}.${heading}`);
  }

  private validateBallArt(atlas: AtlasLoader) {
    for (const style of ["kick", "volley"])
      for (const [kind, count] of [["spin", 8], ["contact", 4]] as const)
        for (let i=0;i<count;i++)
          if (atlas.texture(`balls.${style}.${kind}.${i}`) === Texture.EMPTY)
            throw Error(`Missing mode ball art: ${style}.${kind}.${i}`);
    for (const kind of ["set", "dig", "attack"])
      if (atlas.manifest?.clips?.[`balls.fx.${kind}`]?.length !== 5)
        throw Error(`Missing airborne contact art: ${kind}`);
  }

  /** The same observation identity drives athletes, HUD and both wall planes.
   * Opaque generated cloth replaces every baked colored flag, including its motif. */
  private addTeamBanners(layer: "rear" | "front", parent: Container) {
    for (const side of [0, 1]) {
      const sprite = new Sprite();
      sprite.renderable = !this.diorama;
      parent.addChild(sprite);
      this.bannerSprites.set(`${side}.${layer}`, sprite);
    }
  }
  private updateTeamBanners(s: Observation) {
    const ids = s.teamIds ?? DEFAULT_TEAM_IDS;
    for (const side of [0, 1] as const)
      for (const layer of ["rear", "front"] as const) {
        const sprite = this.bannerSprites.get(`${side}.${layer}`);
        if (sprite) {
          const name = `banners.${ids[side]}.${side}.${layer}`;
          sprite.texture = this.bannerAtlas.texture(name);
          const pivot = this.bannerAtlas.manifest?.frames[name]?.pivot;
          sprite.pivot.set(pivot?.x ?? 0, pivot?.y ?? 0);
        }
      }
    this.stage.canvas.dataset.bannerTeams = ids.join(",");
  }
  /** Reproject the goal assembly onto the same end planes as ball collisions.
   * Painted background cages are decorative architecture; these framed mouths score. */
  private paintRegisteredGoals() {
    const g = this.goalNet;
    g.clear();
    for (const side of [-1, 1]) {
      const point = (u: number, v: number, z = 0) => {
        const p = projectCourt(side * u, v);
        return { x: p.x, y: p.y - z };
      };
      const frontFar = point(COURT.halfLength, -COURT.goalHalfMouth);
      const frontNear = point(COURT.halfLength, COURT.goalHalfMouth);
      const backFar = point(COURT.halfLength + COURT.netDepth, -COURT.goalHalfMouth);
      const backNear = point(COURT.halfLength + COURT.netDepth, COURT.goalHalfMouth);
      const height = 38;
      g.moveTo(backFar.x, backFar.y).lineTo(backFar.x, backFar.y - height)
        .lineTo(backNear.x, backNear.y - height).lineTo(backNear.x, backNear.y)
        .closePath().fill({ color: 0x18202c, alpha: 0.65 });
      // Back grille and side returns sit beyond the open scoring plane.
      for (let j = 0; j <= 8; j++) {
        const v = -COURT.goalHalfMouth + j * COURT.goalHalfMouth / 4;
        const a = point(COURT.halfLength + COURT.netDepth, v);
        g.moveTo(a.x, a.y).lineTo(a.x, a.y - height).stroke({ color: 0xb6a485, width: 1, alpha: 0.8 });
      }
      for (let z = 0; z <= height; z += 5)
        g.moveTo(backFar.x, backFar.y - z).lineTo(backNear.x, backNear.y - z)
          .stroke({ color: 0x8c8171, width: 1, alpha: 0.75 });
      for (const v of [-COURT.goalHalfMouth, COURT.goalHalfMouth]) {
        const a = point(COURT.halfLength, v), b = point(COURT.halfLength + COURT.netDepth, v);
        for (const z of [0, 13, height])
          g.moveTo(a.x, a.y - z).lineTo(b.x, b.y - z).stroke({ color: 0xa4967a, width: 1 });
      }
      // A material crossbar joins the exact two physical post centers.
      g.moveTo(frontFar.x, frontFar.y - height).lineTo(frontNear.x, frontNear.y - height)
        .stroke({ color: 0x332f35, width: 5 });
      g.moveTo(frontFar.x, frontFar.y - height).lineTo(frontNear.x, frontNear.y - height)
        .stroke({ color: 0xe0c69b, width: 2 });
      for (const [depth, p] of [["far", frontFar], ["near", frontNear]] as const) {
        const post = this.image(`registered.post.${side}.${depth}`, "goal.post.polished", this.actors, p.x, p.y);
        post.scale.y = height / 28;
        post.zIndex = p.y;
      }
    }
  }
  /** The net is split by floor depth so nearer athletes can cover its far mesh. */
  private paintSport(sport: SportId) {
    const volley = sport === "rift-volley";
    const winter = isSnowballSport(sport);
    this.winter?.show(winter);
    this.stadiumForeground.visible = !winter;
    if (this.perimeter) this.perimeter.layer.visible = !winter;
    for (const cp of this.ambient.values()) cp.sprite.visible = !winter;
    for (const [key, sprite] of this.sprites) {
      if (key === "arena.polished" || key.startsWith("crowd.polished.")) sprite.visible = !winter;
    }
    for (const banner of this.bannerSprites.values()) banner.visible = !winter;
    this.sprites.get("sports.floor")!.visible = !winter && (volley || isNewMode(sport));
    const ice = this.sprites.get("hockey.floor");
    if (ice) ice.visible = sport === "cryptcheck";
    const closed = volley || isNewMode(sport);
    this.goalNet.visible = !closed;
    for (const [key, sprite] of this.sprites)
      if (key.startsWith("registered.post.")) sprite.visible = !closed;
    const g = this.sportScenery;
    g.clear();
    const line = (a: ReturnType<typeof projectCourt>, b: ReturnType<typeof projectCourt>, alpha = .45) =>
      g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({color: 0xd9cdb1, width: 1, alpha});
    for (const mesh of this.netSegments) mesh.clear();
    if (winter) return;
    if (sport === "cryptcheck") {
      const rinkLine = (points: {x: number; y: number}[], color: number, alpha = .5, fill = false) => {
        const projected = points.flatMap(p => { const q = projectCourt(p.x,p.y); return [q.x,q.y]; });
        g.poly(projected, fill).stroke({color, width: 1, alpha});
        if (fill) g.fill({color, alpha: .07});
      };
      rinkLine([{x:0,y:-COURT.halfWidth},{x:0,y:COURT.halfWidth}],0xa75772,.55);
      rinkLine(Array.from({length:65},(_,i)=>({x:24*Math.cos(i/64*Math.PI*2),y:24*Math.sin(i/64*Math.PI*2)})),0xa75772,.48);
      const center = projectCourt(0,0);
      g.circle(center.x,center.y,1.5).fill({color:0xa75772,alpha:.7});
      for (const side of [-1,1]) {
        rinkLine([{x:side*COURT.halfLength,y:-COURT.halfWidth},{x:side*COURT.halfLength,y:COURT.halfWidth}],0xa75772,.5);
        rinkLine(Array.from({length:33},(_,i)=>({x:side*(COURT.halfLength-20*Math.sin(i/32*Math.PI)),y:(COURT.goalHalfMouth+4)*Math.cos(i/32*Math.PI)})),0x6090a6,.6,true);
      }
      return;
    }
    if (!closed) return;
    for (const y of [-COURT.halfWidth, COURT.halfWidth])
      line(projectCourt(-COURT.halfLength, y), projectCourt(COURT.halfLength, y));
    for (const x of (sport === "crypt-guardian" ? [-COURT.halfLength, COURT.halfLength] : [-COURT.halfLength, 0, COURT.halfLength]))
      line(projectCourt(x, -COURT.halfWidth), projectCourt(x, COURT.halfWidth));
    // Short attack lines are muted and registered to world coordinates.
    if (volley) for (const x of [-55, 55]) line(projectCourt(x, -COURT.halfWidth), projectCourt(x, COURT.halfWidth), .2);
    // Solid masonry physically seals the old goal mouths in this mode.
    for (const side of [-1, 1]) {
      const a = projectCourt(side * COURT.halfLength, -COURT.goalHalfMouth);
      const b = projectCourt(side * COURT.halfLength, COURT.goalHalfMouth);
      g.poly([a.x,a.y,a.x,a.y-35,b.x,b.y-35,b.x,b.y]).fill(0x4b455b).stroke({color:0x9b8a7d,width:2});
      for (const z of [9,18,27])
        g.moveTo(a.x,a.y-z).lineTo(b.x,b.y-z).stroke({color:0x29283a,width:2});
      const mid = {x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      g.moveTo(mid.x,mid.y).lineTo(mid.x,mid.y-35).stroke({color:0x29283a,width:1});
    }
    if (sport === "crypt-dodge") {
      for (const x of [-20, 20]) line(projectCourt(x, -COURT.halfWidth), projectCourt(x, COURT.halfWidth), .6);
      const p = projectCourt(0, 0);
      g.ellipse(p.x, p.y, 5, 3).stroke({color: 0xe9bd81, width: 1});
    }
    if (!volley) return;
    for (let i = 0; i < this.netSegments.length; i++) {
      const mesh = this.netSegments[i];
      const a = projectCourt(0,-COURT.halfWidth+i*2*COURT.halfWidth/24);
      const b = projectCourt(0,-COURT.halfWidth+(i+1)*2*COURT.halfWidth/24);
      const h = VOLLEY_RULES.netHeight;
      mesh.zIndex = (a.y+b.y)/2;
      // This camera sees the physical center plane edge-on. A narrow spectral
      // thickness makes its mesh readable without moving the registered plane.
      mesh.poly([a.x-4,a.y,a.x+4,a.y-h,b.x+4,b.y-h,b.x-4,b.y])
        .fill({color:0x7fcacb,alpha:.055});
      for (const z of [0,6,12,18,h])
        mesh.moveTo(a.x-4+8*z/h,a.y-z).lineTo(b.x-4+8*z/h,b.y-z)
          .stroke({color:0xb8e8df,width:z===h?1.5:1,alpha:z===h?.75:.22});
      mesh.moveTo(a.x-4,a.y).lineTo(a.x+4,a.y-h)
        .stroke({color:0xc4e6dc,width:1,alpha:.3});
      mesh.moveTo(a.x+4,a.y-h).lineTo(b.x-4,b.y)
        .stroke({color:0xa7dedb,width:1,alpha:.18});
      if (i===0 || i===23) {
        const p=i===0?a:b;
        mesh.moveTo(p.x,p.y+2).lineTo(p.x,p.y-h-5).stroke({color:0x302c3b,width:5});
        mesh.moveTo(p.x,p.y+1).lineTo(p.x,p.y-h-5).stroke({color:0xd7b68b,width:2});
      }
    }
  }
  private paintLanding(s: Observation) {
    const radius=ballVisual(s.sportId,0,s.tick).radius;
    if (s.ball.z/256<=radius || s.phase!=="play") return;
    const landing=predictVolleyLanding(s.ball);
    if (!landing.landed) return;
    const x=landing.x/256, y=landing.y/256;
    if (Math.abs(x)>COURT.halfLength || Math.abs(y)>COURT.halfWidth) return;
    const p=projectCourt(x,y);
    this.marks.ellipse(p.x,p.y,radius+1,(radius+1)*.5).stroke({color:0xf5dca8,width:1,alpha:.55});
    this.marks.circle(p.x,p.y,1).fill({color:0xf5dca8,alpha:.65});
  }
  private getClip(id: string) {
    let clip = this.clipCache.get(id);
    if (!clip) {
      clip = (id.startsWith("winter.") ? this.winterAtlas : id.startsWith("new.") ? this.newAtlas : id.startsWith("hockey.") ? this.hockeyAtlas : id.startsWith("balls.") ? this.ballAtlas : id.startsWith("sports.") ? this.sportAtlas : this.atlas).clip(id);
      if (clip.frames.length) this.clipCache.set(id, clip);
    }
    return clip;
  }
  private image(
    key: string,
    frame: string,
    parent: Container,
    x: number,
    y: number,
  ) {
    let sprite = this.sprites.get(key);
    if (!sprite) {
      sprite = new Sprite();
      if (classicSprite(key)) sprite.renderable = !this.diorama;
      parent.addChild(sprite);
      this.sprites.set(key, sprite);
    }
    const atlas = frame.startsWith("winter.") ? this.winterAtlas : frame.startsWith("new.") ? this.newAtlas : frame.startsWith("hockey.") ? this.hockeyAtlas : frame.startsWith("balls.") ? this.ballAtlas : frame.startsWith("sports.") ? this.sportAtlas : this.atlas;
    const meta = atlas.manifest?.frames[frame];
    sprite.texture = atlas.texture(frame);
    sprite.pivot.set(
      (meta?.pivot?.x ?? 0) - (meta?.trim?.x ?? 0),
      (meta?.pivot?.y ?? 0) - (meta?.trim?.y ?? 0),
    );
    sprite.position.set(Math.round(x), Math.round(y));
    sprite.visible = true;
    return sprite;
  }
  private text(
    key: string,
    value: string,
    x: number,
    y: number,
    size = 10,
    color = 0xf4e8cd,
  ) {
    let text = this.labels.get(key);
    if (!text) {
      text = new Text({
        text: value,
        style: {
          fontFamily: "monospace",
          fontSize: size,
          fontWeight: "bold",
          fill: color,
          align: "center",
        },
      });
      text.anchor.set(0.5);
      (key === "debug" ? this.hud : this.worldLabels).addChild(text);
      this.labels.set(key, text);
    }
    text.text = value;
    text.position.set(x, y);
    return text;
  }
  setDebug(value: boolean) {
    this.debug = value;
  }
  setFps(value: number) {
    if (Number.isFinite(value) && value >= 0) this.fps = value;
  }
  /** Only hockey selection leases its independent pages; concurrent menu/start
   * requests share one load and never mutate the other modes' atlas leases. */
  setAvatarSkins(skins: ReadonlyMap<string, SnowballSkin>) {
    this.avatarSkins = skins;
  }
  setAvatarColors(colors: ReadonlyMap<string, SnowballColor>) {
    this.avatarColors = new Map(colors);
  }

  private get snowballMap() { return this.winter?.map; }

  private courtArt = (x: number, y: number) => projectCourt(x, y, this.sport ?? undefined, this.snowballMap);

  private project = (x: number, y: number, lift = 0) => {
    const art = this.courtArt(x, y);
    const ground = snowballGroundLift(x, y, this.snowballMap);
    // Classic sorts by footprint. Keep courtArt flat for the Three frame.
    return { ...this.cameraBasis.project(art.x, art.y, lift + ground), depth: art.y };
  };

  private winterCovered(point: ViewportPoint & { depth?: number }, ignored?: string) {
    return this.cameraBasis.standard && this.winter?.isCovered(point, ignored);
  }


  readonly loadSnowballFinaleAtlas = async () => {
    await this.loadSport("snowball");
    return this.winterAtlas;
  };

  async loadSport(sport: SportId): Promise<void> {
    if (this.disposed) return;
    if (isNewMode(sport)) {
      if (!this.newReady) this.loadNewArt();
      if (!isSnowballSport(sport)) return this.newReady;
      // Winter keeps the new-mode dependencies used by shared mode effects.
      if (!this.winterReady) this.loadWinterArt();
      await Promise.all([this.newReady, this.winterReady]);
      return;
    }
    if (sport !== "cryptcheck") return;
    if (this.hockeyReady) return this.hockeyReady;
    const candidate = new AtlasLoader();
    this.hockeyCandidate = candidate;
    const ready = candidate.loadUrl(`${import.meta.env.BASE_URL}assets/cryptball-hockey/manifest.json`, atlasRevision).then(() => {
      if (this.disposed || this.hockeyCandidate !== candidate) return;
      const clips = new Map<string, ReturnType<AtlasLoader["clip"]>>();
      for (const team of assetPrefixes)
        for (const action of ["idle", "glide", "skate", "burst", "stickhandle", "wrist", "pass", "slap", "slap-hold", "poke", "shoulder", "stop", "recover", "receive", "recoil"])
          for (const heading of ["E", "SE", "S", "SW", "W", "NW", "N", "NE"]) {
            const id = `hockey.${team}.${action}.${heading}`;
            const clip = candidate.clip(id);
            if (!clip.frames.length) throw Error(`Missing hockey clip: ${team}.${action}.${heading}`);
            clips.set(id, clip);
          }
      for (let i = 0; i < 4; i++)
        if (candidate.texture(`hockey.puck.${i}`) === Texture.EMPTY)
          throw Error(`Missing rigid puck frame: ${i}`);
      const floorIndex = this.ground.getChildIndex(this.sprites.get("arena.polished")!) + 1;
      const meta = candidate.manifest?.frames["hockey.floor"];
      const texture = candidate.texture("hockey.floor");
      if (texture === Texture.EMPTY) throw Error("Missing hockey floor");
      const floor = new Sprite(texture);
      floor.renderable = !this.diorama;
      floor.pivot.set(
        (meta?.pivot?.x ?? 0) - (meta?.trim?.x ?? 0),
        (meta?.pivot?.y ?? 0) - (meta?.trim?.y ?? 0),
      );
      floor.visible = false;
      this.ground.addChildAt(floor, floorIndex);
      this.sprites.set("hockey.floor", floor);
      this.hockeyAtlas.dispose();
      this.hockeyAtlas = candidate;
      this.hockeyCandidate = undefined;
      for (const id of this.clipCache.keys())
        if (id.startsWith("hockey.")) this.clipCache.delete(id);
      for (const [id, clip] of clips) this.clipCache.set(id, clip);
      this.hockeyLoaded = true;
      this.sport = null;
      this.stage.canvas.dataset.hockeyAtlasReady = "true";
    }).catch(error => {
      if (this.hockeyCandidate === candidate) {
        this.hockeyCandidate = undefined;
        candidate.dispose();
      }
      if (this.hockeyReady === ready) this.hockeyReady = undefined;
      throw error;
    });
    this.hockeyReady = ready;
    return ready;
  }
  private loadNewArt() {
    const candidate = this.newAtlas;
    const ready = candidate.loadUrl(`${import.meta.env.BASE_URL}assets/cryptball-new-modes/manifest.json`, atlasRevision).then(() => {
      if (this.disposed || this.newReady !== ready) return;
      const frames = candidate.manifest?.frames ?? {};
      if (Object.keys(frames).length !== 456) throw Error("Incomplete new-mode atlas");
      for (const [name, frame] of Object.entries(frames)) {
        if (candidate.texture(name) === Texture.EMPTY) throw Error(`Missing mode art: ${name}`);
        if (name.startsWith("new.guardian.") && !(frame.anchors as Record<string, {x:number;y:number}> | undefined)?.weapon) throw Error(`Missing guardian socket: ${name}`);
      }
      this.newLoaded = true;
      this.stage.canvas.dataset.newModesAtlasReady = "true";
    }).catch(error => {
      if (!this.disposed && this.newReady === ready) {
        this.newReady = undefined;
        candidate.dispose();
        this.newAtlas = new AtlasLoader();
      }
      throw error;
    });
    this.newReady = ready;
  }

  private loadWinterArt() {
    const candidate = this.winterAtlas;
    // Keep the public manifest and its stable page filenames on the same revision.
    const ready = candidate.loadUrl(`${import.meta.env.BASE_URL}assets/snowball/manifest.json`, atlasRevision).then(() => {
      if (this.disposed || this.winterReady !== ready) return;
      this.winterLoaded = true;
      this.stage.canvas.dataset.winterAtlasReady = "true";
    }).catch(error => {
      if (!this.disposed && this.winterReady === ready) {
        this.winterReady = undefined;
        candidate.dispose();
        this.winterAtlas = new AtlasLoader();
      }
      throw error;
    });
    this.winterReady = ready;
  }

  private replaceWinter(map: CompiledSnowballMap) {
    const actors = new Container();
    let winter: WinterArena | undefined;
    try {
      winter = new WinterArena(this.winterAtlas, actors, map);
      winter.setDiorama(this.diorama);
      winter.show(!!this.sport && isSnowballSport(this.sport));
      winter.cover(this.view);
      this.ground.addChildAt(winter.backdrop, this.ground.getChildIndex(this.marks));
      this.overlay.addChildAt(winter.weather, 0);
      for (const child of [...actors.children]) this.actors.addChild(child);
    } catch (error) {
      winter?.dispose();
      throw error;
    } finally {
      actors.destroy({ children: true, context: true });
    }
    const previous = this.winter;
    this.winter = winter;
    previous?.dispose();
    delete this.stage.canvas.dataset.lodgeArt;
    delete this.stage.canvas.dataset.lodgeImpact;
    this.loadClassicLodge();
  }

  private loadClassicLodge() {
    const arena = this.winter;
    const ready = arena?.loadLodgeArt();
    if (ready) void ready.then(status => {
      if (arena === this.winter) this.stage.canvas.dataset.lodgeArt = status;
    });
    return ready;
  }

  /** Upload the selected sport's pages before semantic time starts. */
  async prewarm(observation: Observation): Promise<void> {
    const sport = observation.sportId;
    await this.loadSport(sport);
    if (this.disposed) return;
    const map = observedSnowballMap(observation);
    if (map && map !== this.snowballMap && lodgeLayout(map)) this.replaceWinter(map);
    const atlases = [this.atlas];
    if (!isSnowballSport(sport)) atlases.push(this.bannerAtlas);
    // Hockey recovery and Dodge/Guardian movement also use sports poses.
    if (!isSnowballSport(sport) && sport !== "cryptball") atlases.push(this.sportAtlas);
    if (sport === "cryptkick" || sport === "rift-volley") atlases.push(this.ballAtlas);
    if (sport === "cryptcheck") atlases.push(this.hockeyAtlas);
    if (isNewMode(sport)) atlases.push(this.newAtlas);
    if (isSnowballSport(sport)) atlases.push(this.winterAtlas);

    const sources = new Set<Texture["source"]>();
    const warmSprites: Sprite[] = [];
    try {
      for (const atlas of atlases) {
        for (const texture of atlas.pageTextures) {
          if (sources.has(texture.source)) continue;
          sources.add(texture.source);
          const sprite = new Sprite(texture);
          this.hud.addChild(sprite);
          warmSprites.push(sprite);
        }
      }
      this.stage.render(0);
    } finally {
      for (const sprite of warmSprites) sprite.destroy();
    }
    for (let team = 0; team < 2; team++) {
      const scene = structuredClone(observation);
      scene.tick = 0;
      scene.phase = "goal";
      scene.ball.lastTouch = scene.players.find((p) => p.team === team)?.id ?? null;
      for (const [i, p] of scene.players.entries()) {
        p.charging = i === 0;
        p.chargeTicks = isSnowballSport(scene.sportId) ? SNOWBALL_CHARGE_TICKS : 24;
        p.staggerTicks = i === 1 ? 5 : 0;
        p.dashTicks = i === 2 && !isSnowballSport(scene.sportId) ? 5 : 0;
        if (isSnowballSport(scene.sportId) && i === 2) p.slideTicks = 5;
        if (i === 3)
          p.action = {
            id: 999,
            kind: "strike",
            elapsed: 5,
            timing: { tell: 4, active: 3, recover: 9 },
            hits: [],
            heading: p.heading,
          };
      }
      this.lastTick = -1;
      this.render(
        scene,
        [
          "strike",
          "pass",
          "dash",
          "goal",
          "check",
          "whiff",
          "post",
          "board",
          "clash",
        ].map((type) => ({ type, tick: 0, team: team as 0 | 1, x: 0, y: 0 })),
        false,
      );
      this.stage.render(0);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      if (this.disposed) return;
      this.clearTransient();
    }
    this.render(observation, [], false);
    this.stage.render(0);
  }
  private clearTransient() {
    this.seenEvents.clear();
    this.cheers.clear();
    this.ballContact = undefined;
    this.ballContacts.clear();
    this.contacts.clear();
    this.history = [];
    this.orbTravel = 0;
    this.goalUntil = 0;
    this.postFlashUntil = 0;
    this.fx.clear();
    for (const e of this.spriteEffects) e.player.sprite.destroy();
    this.spriteEffects = [];
    this.lastTick = -1;
    this.defeatElapsed = 0;
    this.guardianHitUntil = -1;
    this.guardianImpact = null;
    this.clearWinter();
    this.suspendWeather();
  }
  suspendWeather() {
    this.winter?.suspendWeather();
  }
  /** Preserve classic pose sampling and restore it immediately on the current frame. */
  setDiorama(active: boolean) {
    if (active === this.diorama) return;
    this.diorama = active;
    const classic = !active;
    this.winter?.setDiorama(active);
    if (!active) this.loadClassicLodge();
    this.winterRings.renderable = classic;
    this.stadiumForeground.renderable = this.goalNet.renderable = this.sportScenery.renderable =
      this.trails.renderable = this.classicPolish.renderable = classic;
    if (this.perimeter) this.perimeter.layer.renderable = classic;
    for (const mesh of this.netSegments) mesh.renderable = classic;
    for (const banner of this.bannerSprites.values()) banner.renderable = classic;
    for (const cp of this.ambient.values()) cp.sprite.renderable = classic;
    for (const cp of this.clips.values()) cp.sprite.renderable = classic;
    for (const graphic of this.snapGraphics) graphic.renderable = classic;
    for (const [key, sprite] of this.sprites)
      if (classicSprite(key)) sprite.renderable = classic;
  }
  setViewport(view: ViewportRect, exclusions: readonly ViewportRect[] = [], safe?: ViewportInsets, scale = 1, following = false) {
    this.view = view;
    this.safeView = safe ? {
      x: view.x + safe.left / scale, y: view.y + safe.top / scale,
      width: Math.max(1, view.width - (safe.left + safe.right) / scale),
      height: Math.max(1, view.height - (safe.top + safe.bottom) / scale),
    } : view;
    this.exclusions = exclusions;
    this.following = following;
    this.scale = scale;
    this.perimeter?.cover(view, VIEW.width, VIEW.height);
    this.winter?.cover(view);
  }

  private labelIsClear(x: number, y: number, half: number) {
    const view = this.safeView;
    return y - 7 >= view.y && y + 7 <= view.y + view.height &&
      x - half >= view.x && x + half <= view.x + view.width &&
      !this.exclusions.some(rect => x + half > rect.x && x - half < rect.x + rect.width &&
        y + 7 > rect.y && y - 7 < rect.y + rect.height);
  }

  render(
    s: Observation,
    events: readonly CryptballEvent[] = [],
    reducedMotion = false,
    playerNames: Readonly<Record<string,string>> = {},
    presentationTick = s.tick,
    ballCorrectionAlpha = 1,
    weatherActive = false,
    openingPlayerMarker = false,
    showSnowballLocal = false,
    traversalCue: SnowballTraversalCue | null = null,
    snowballAction?: { raw: Observation; confirmed: Observation | null },
    sampleCourt = false,
  ): CourtFrame | undefined {
    const winter = isSnowballSport(s.sportId);
    if (winter && !this.winterLoaded && !this.winter) return;
    if (!this.loaded || this.disposed || s.sportId === "cryptcheck" && !this.hockeyLoaded || isNewMode(s.sportId) && !this.newLoaded) return;
    for (const [key,label] of this.labels) if (key.startsWith("player-name.")) label.visible = false;
    if (ballCorrectionAlpha < 1) this.history.length = 0;
    const renderTime = performance.now();
    this.renderDelta = Math.max(0,Math.min(50,renderTime-this.lastRenderTime));
    this.lastRenderTime = renderTime;
    const map = observedSnowballMap(s);
    const changedMap = !!map && map !== this.snowballMap;
    if (changedMap) this.replaceWinter(map);
    if (!map && this.winter?.isLodge) {
      this.winter.dispose();
      this.winter = undefined;
      delete this.stage.canvas.dataset.lodgeArt;
      delete this.stage.canvas.dataset.lodgeImpact;
    }
    if (changedMap || this.sport !== s.sportId) this.clearTransient();
    if (this.sport !== s.sportId) {
      this.sport = s.sportId;
      this.paintSport(s.sportId);
    }
    this.updateTeamBanners(s);
    this.stage.canvas.dataset.sportId = s.sportId;
    if (s.snowballConcealment) {
      delete this.stage.canvas.dataset.ballHeight;
      delete this.stage.canvas.dataset.lodgeImpact;
    } else this.stage.canvas.dataset.ballHeight = String(s.ball.z / 256);
    if (s.tick < this.lastTick) {
      this.seenEvents.clear();
      this.cheers.clear();
      this.ballContact = undefined;
    this.ballContacts.clear();
      this.contacts.clear();
      this.history = [];
      this.orbTravel = 0;
      this.goalUntil = 0;
      this.postFlashUntil = 0;
      this.fx.clear();
      this.clearWinter();
      for (const e of this.spriteEffects) e.player.sprite.destroy();
      this.spriteEffects = [];
    }
    if (winter) {
      const round = `${s.dodge?.round}:${s.dodge?.drawnRounds}`;
      if (round !== this.winterRound) {
        this.winterRound = round;
        this.clearWinter();
        this.contacts.clear();
      }
    }
    const colors = winter ? WINTER_SIDE_COLORS : (s.teamIds ?? DEFAULT_TEAM_IDS).map((id) => Number.parseInt(TEAMS[id].color.slice(1), 16));
    const actors: CourtActor[] | undefined = sampleCourt ? [] : undefined;
    const balls: CourtBall[] | undefined = sampleCourt ? [] : undefined;
    const advanced = s.tick !== this.lastTick;
    // Confirmed online contacts can arrive while the predicted render tick stays
    // unchanged. Intake depends on event identity, never on frame advancement.
    events = events.filter((event) => {
      const key = event.predicted === true ? `predicted:${cosmeticOriginKey(event) ?? JSON.stringify(event)}`
        : Number.isSafeInteger(event.epoch) && Number.isSafeInteger(event.counter)
        ? `${event.epoch}:${event.counter}:${event.ballId ?? ""}:${event.actionId ?? ""}` : JSON.stringify(event);
      if (this.seenEvents.has(key)) return false;
      this.seenEvents.add(key);
      return true;
    });
    while (this.seenEvents.size > 512) this.seenEvents.delete(this.seenEvents.values().next().value!);
    if (winter) {
      const viewer = snowballConcealmentViewer(s)?.id;
      if (viewer !== this.winterConcealmentViewer) {
        this.winterConcealmentViewer = viewer;
        this.winter?.clearTracks();
      }
      if (viewer) {
        for (const id of this.clips.keys()) {
          if (snowballSourceVisible(s, id)) continue;
          this.contacts.delete(id);
          this.winterReleases.forget(id);
          this.duckTransitions.delete(id);
          this.winterCrossings.delete(id);
        }
        this.winter?.retainImpacts(event => snowballViewEvents(s, [event]).length > 0);
      }
      this.winterSnaps.begin(s, events, ballCorrectionAlpha < 1);
      this.winterFakes.ingest(s, events, renderTime);
      for (const [id, release] of this.winterReleases.sample(s, events)) {
        const previous = this.contacts.get(id);
        if (!previous || release.tick > previous.tick || previous.type === release.type && release.tick === previous.tick)
          this.contacts.set(id, release);
      }
      if (events.length) for (const [e, kind] of winterContacts(events, map)) {
        if (typeof e.x !== "number" || typeof e.y !== "number") continue;
        const coverId = typeof e.coverId === "string" ? e.coverId : undefined;
        this.winter?.impact(e.x / 256, e.y / 256, Number(e.z ?? 0) / 256, presentationTick, coverId, kind, s.snowballConcealment ? e : undefined);
        if (!s.snowballConcealment && this.winter?.isLodge && coverId && e.ownerId === s.controlledId) {
          this.stage.canvas.dataset.lodgeImpact = JSON.stringify({ id: coverId, x: e.x, y: e.y, z: e.z, tick: e.tick, kind });
        }
      }
    }
    if (advanced || events.length) {
      for (const event of events) {
        if (event.type === "goal" || event.type === "rally-point") {
          const scorer = s.players.find(p=>p.id===event.playerId && p.team===event.team);
          if (scorer) this.cheers.set(scorer.id, presentationTick);
        }
        if (event.type === "dodge-round-end" || event.type === "guardian-victory")
          for (const p of s.players) if (s.guardian || p.team===event.winner) this.cheers.set(p.id, presentationTick);
      }
      for (const event of events) if (isBallContact(event) && typeof event.ballId === "string") this.ballContacts.set(event.ballId,event);
      for (const event of events) if (isBallContact(event) && (event.ballId === undefined || event.ballId === "dodge-0" || event.ballId === "guardian-0") &&
        (!this.ballContact || event.tick > this.ballContact.tick ||
          event.tick === this.ballContact.tick && Number(event.counter ?? 0) >= Number(this.ballContact.counter ?? 0)))
        this.ballContact = event;
      for (const event of events)
        if (event.playerId && !(winter && (event.type === "snowball-throw" || event.type === "dodge-throw")) &&
          (event.type === "volley-contact" || event.type === "trap" || event.type === "puck-contact" || event.type === "ice-stop" || event.type === "skate-push" || event.type === "check" || event.type.startsWith("dodge-") || event.type.startsWith("guardian-") || event.type === "snowball-eliminated")) {
          const previous=this.contacts.get(event.playerId);
          if (!previous || event.tick >= previous.tick) this.contacts.set(event.playerId, (event.type.startsWith("dodge-") || event.type.startsWith("guardian-") || event.type === "snowball-eliminated") ? {...event,presentationTick:s.tick} : event);
        }
      for (const e of events) if(e.type === "guardian-hit" && typeof e.x === "number" && typeof e.y === "number") {
        this.guardianImpact = {x:e.x,y:e.y,until:s.tick+10,blocked:Number(e.damage)===0};
        if(Number(e.damage)>0) this.guardianHitUntil=s.tick+8;
      }
      if (events.some((e) => e.type === "post"))
        this.postFlashUntil = s.tick + 5;
      if (events.some((e) => e.type === "goal" || e.type === "rally-point")) this.goalUntil = s.tick + 54;
      const effectEvents = s.sportId === "cryptcheck" ? events.filter(e => !["strike", "pass", "slide", "dash"].includes(e.type)) : events;
      if (!winter) this.fx.emit(effectEvents, reducedMotion, colors, s.sportId);
      for (const e of events) {
        if (winter) continue;
        const kinds: Record<string, string> = {
          strike: "swoosh",
          pass: "pass",
          dash: "dust",
          slide: "dust",
          "keeper-dive": "dust",
          "slide-contact": "impact",
          save: "impact",
          goal: "goal",
          check: "impact",
          whiff: "whiff",
          trap: "pass",
          "volley-contact": "impact",
          "rally-point": "goal",
          "puck-contact": "contact",
          "ice-stop": "spray",
        };
        const hockey = s.sportId === "cryptcheck";
        // Hockey receipts already identify contact; suppress legacy soccer dust
        // and duplicate strike/pass receipts from the shared attribution path.
        if (hockey && ["strike", "pass", "slide", "dash", "trap"].includes(e.type)) continue;
        const kind = kinds[e.type];
        if (!kind || reducedMotion || this.spriteEffects.length >= 16) continue;
        const player = new ClipPlayer(),
          p = this.project((e.x ?? 0) / 256, (e.y ?? 0) / 256);
        player.sprite.tint = hockey && ["puck-contact", "ice-stop"].includes(e.type) || e.type === "volley-contact" ? 0xffffff : colors[e.team === 1 ? 1 : 0];
        this.overlay.addChild(player.sprite);
        this.spriteEffects.push({
          player,
          clip: hockey && ["puck-contact", "ice-stop"].includes(e.type) ? `hockey.fx.${kind}` : e.type === "volley-contact" ? `balls.fx.${volleyContactKind(e)}` : `fx.${e.team === 1 ? "ember" : "ivory"}.${kind}`,
          born: e.tick,
          life: e.type === "goal" || e.type === "rally-point" ? 40 : e.type === "volley-contact" ? 12 : 18,
          x: p.x,
          y: p.y - (hockey || e.type === "volley-contact" ? 0 : 5) - (typeof e.height === "number" ? e.height / 256 : 0),
        });
      }
      if (advanced && !winter) {
        const previous = this.history[0];
        if (previous) {
          const distance = Math.hypot(
            s.ball.x / 256 - previous.x,
            s.ball.y / 256 - previous.y,
          );
          if (distance < 12) this.orbTravel += distance;
        }
        this.history.unshift({ x: s.ball.x / 256, y: s.ball.y / 256, z: s.ball.z / 256 });
        this.history.length = Math.min(this.history.length, 5);
      }
    }
    this.lastTick = s.tick;
    this.marks.clear();
    this.winterRings.clear();
    this.trails.clear();
    this.polish.clear();
    this.classicPolish.clear();
    for (let i = 0; i < this.usedSnapGraphics; i++) this.snapGraphics[i].visible = false;
    this.usedSnapGraphics = 0;
    this.snapHands.clear();
    for (const cp of this.clips.values()) cp.sprite.visible = false;
    for (const [key, sprite] of this.sprites)
      if (
        key.startsWith("ball.extra.") ||
        key === "ball" || key === "ball.shadow" || key === "control.arrow" ||
        key.startsWith("mode.") ||
        key.startsWith("shadow.") ||
        key.startsWith("badge.") ||
        key.startsWith("dash.ghost.") ||
        key.startsWith("charge.glow.")
      )
        sprite.visible = false;
    // In a full winter room, a label above one athlete can cover another athlete's face.
    this.winterBodies.length = 0;
    const winterFeet = winter
      ? s.players.map(p => this.project(p.x / 256, p.y / 256)) : [];
    const winterPoses = winter ? s.players.map(p => athleteAnimation(p, s, this.contacts.get(p.id), reducedMotion)) : [];
    // Modular Teams keeps an eliminated athlete at the contact location.
    // Retain the fall cue, then vacate the doorway in both renderers.
    const hiddenKnockouts = map && map !== YARD_MAP && s.sportId === "snowball-teams" ? new Set(
      s.players.filter((p, i) => s.dodge?.athletes[p.id]?.lives === 0 &&
        (winterPoses[i]?.clip !== "knockdown-fall" || s.phase === "results")).map(p => p.id),
    ) : undefined;
    const localWinterId = winter ? winterLocalId(s, showSnowballLocal) : undefined;
    const localWinterIndex = localWinterId ? s.players.findIndex(p => p.id === localWinterId) : -1;
    if (this.stage.canvas.dataset.snowballLocal !== (localWinterId ?? ""))
      this.stage.canvas.dataset.snowballLocal = localWinterId ?? "";
    const uncoveredFeet = this.uncoveredWinterFeet;
    uncoveredFeet.length = winterFeet.length;
    if (winter) this.winter!.clearCrossingShadows();
    for (const [i, foot] of winterFeet.entries()) {
      const p = s.players[i];
      if (hiddenKnockouts?.has(p.id)) {
        uncoveredFeet[i] = undefined;
        this.winterCrossings.delete(p.id);
        continue;
      }
      const lift = (winterPoses[i]?.lift ?? 0) * this.cameraBasis.liftScale;
      uncoveredFeet[i] = !this.winterCovered(foot, lift > 2 ? p.traverse?.id : undefined)
        ? lift ? { x: foot.x, y: foot.y - lift } : foot : undefined;
      if (!p.traverse || !p.slideTicks || s.phase !== "play") {
        this.winterCrossings.delete(p.id);
        continue;
      }
      let crossing = this.winterCrossings.get(p.id);
      if (!crossing || crossing.x !== p.x || crossing.startY !== p.traverse.startY || crossing.id !== p.traverse.id) {
        const path = snowballTraversal({ x: p.x, y: p.traverse.startY }, 0, p.slideHeading === 64 ? 1 : -1, map);
        crossing = path ? { ...path, x: p.x } : undefined;
        if (crossing) this.winterCrossings.set(p.id, crossing);
      }
      if (crossing) {
        const landing = this.project(crossing.x / FIXED, crossing.endY / FIXED);
        // As the boots reach the marker, let the pose and shadow take over.
        if (Math.abs(foot.y - lift - landing.y) > 10) this.paintCrossingCue(crossing, false);
      }
    }
    if (localWinterId && traversalCue) this.paintCrossingCue(traversalCue, true);
    this.youBadge.visible = this.youBrackets.visible = false;
    if (localWinterIndex >= 0) {
      const foot = uncoveredFeet[localWinterIndex] ?? winterFeet[localWinterIndex];
      this.youBrackets.position.set(Math.round(foot.x), Math.round(foot.y));
      this.youBrackets.visible = true;
      const scale = youBadgeScale(this.scale);
      const bounds = this.youBadgeBounds;
      const previousSide = bounds.side ?? 0;
      let landingY = traversalCue ? this.project(traversalCue.x / FIXED, traversalCue.endY / FIXED).y : undefined;
      const local = s.players[localWinterIndex];
      if (local.slideTicks && !local.traverse) {
        const raw = snowballAction?.raw ?? s;
        const confirmed = snowballAction ? snowballAction.confirmed : s;
        const input = snowballInputState(raw);
        if (input.player?.id === local.id && snowballComboHand(raw, confirmed, input)) {
          const guide = snowballComboGuide(input.player, s.sportId === "snowball-teams", map);
          // Reserve space above the projected shot so YOU never masks its tip.
          if (guide) landingY = this.paintComboGuide(guide, winterFeet[localWinterIndex]);
        }
      }
      if (placeYouBadge(bounds, foot, uncoveredFeet, this.safeView, this.exclusions, scale, landingY)) {
        if (bounds.side !== previousSide) makeYouBadge(this.youBadge, bounds.side);
        this.youBadge.position.set(bounds.x, bounds.y);
        this.youBadge.scale.set(scale);
        this.youBadge.visible = true;
      }
    }
    const placedNames: {x: number; y: number; width: number}[] = [];
    const activeFakes: string[] = [];
    for (const [i, p] of s.players.entries()) {
      if (hiddenKnockouts?.has(p.id)) continue;
      if (s.mode === "practice" && s.sportId !== "rift-volley" && !isNewMode(s.sportId) && p.team === 1) continue;
      const club = (s.teamIds ?? DEFAULT_TEAM_IDS)[p.team];
      const uniform = s.snowball
        ? SNOWBALL_UNIFORMS[this.avatarColors.get(p.id) ?? snowballSeatColor(Number(p.id.slice(7)))]
        : TEAMS[club];
      const accent = Number.parseInt(uniform.color.slice(1), 16);
      const winterAthlete = s.snowball?.athletes[p.id];
      const foot = winterFeet[i] ?? this.project(p.x / 256, p.y / 256),
        team = uniform.assetPrefix,
        contact = this.contacts.get(p.id),
        anim = winterPoses[i] ?? specialPose(p, s, athleteAnimation(p, s, contact, reducedMotion)),
        facing = isNewMode(s.sportId) && ["throw-release", "throw-follow", "pass-release", "low-release", "low-follow", "charged-release", "charged-follow"].includes(anim.clip) && typeof contact?.heading === "number" ? contact.heading : athleteHeading(p, s, contact);
      const artLift = anim.lift ?? 0;
      const lift = artLift * this.cameraBasis.liftScale;
      const shadow = this.image(
        `shadow.${p.id}`,
        "shadow",
        this.ground,
        foot.x,
        foot.y,
      );
      shadow.visible = true;
      const airborne = !!p.traverse && artLift > 2;
      const raised = winter && lift > 2;
      shadow.alpha = raised ? Math.max(.42, 1 - lift / 36) : 1;
      shadow.scale.set(raised ? Math.max(.65, 1 - lift / 70) : 1 + (reducedMotion ? 0 : Math.sin(p.distance / 3000) * 0.05),
        raised ? .85 : 1);
      if (airborne && winter && this.cameraBasis.standard) this.winter!.crossingShadow(foot, p.traverse!.id, p.y / FIXED);
      const badge = this.image(
        `badge.${p.id}`,
        "badge.ivory",
        this.ground,
        foot.x,
        foot.y,
      );
      badge.tint = colors[p.team];
      badge.alpha = 0.75;
      badge.visible = !winter;
      // On a crest the roof shadow and raised health pips mark the runner.
      // A ground ring here would stick out below the prop on the wrong bank.
      const groundRing = winter && !airborne && !!(winterAthlete?.health || s.dodge?.athletes[p.id]?.lives);
      if (groundRing) {
        this.winterRings.ellipse(foot.x, foot.y, 13, 6).stroke({ color: 0xf5faff, width: 4 });
        this.winterRings.ellipse(foot.x, foot.y, 13, 6).stroke({ color: accent, width: 2 });
        if (p.immunityTicks > 0)
          this.winterRings.ellipse(foot.x, foot.y, 17, 8).stroke({ color: 0x26799a, width: 2 });
      }
      let cp = this.clips.get(p.id);
      if (!cp) {
        cp = new ClipPlayer();
        cp.sprite.renderable = !this.diorama;
        this.clips.set(p.id, cp);
        this.actors.addChild(cp.sprite);
      }
      const scale = winter ? WINTER_ATHLETE_SCALE : 1;
      const ducking = anim.clip === "duck" && (!winter || !snowballDodgePhase(p));
      let clip = anim.clip, phase = ducking ? 1 : anim.phase;
      let instance = anim.instance;
      const visible = this.view.x <= foot.x && foot.x <= this.view.x + this.view.width &&
        this.view.y <= foot.y && foot.y - 40 <= this.view.y + this.view.height;
      const fake = winter ? this.winterFakes.sample(s, p, renderTime, visible) : undefined;
      const dioramaFake = actors && fake ? snowballFakeDioramaPose(fake.age, fake.tick, reducedMotion) : undefined;
      if (fake) {
        activeFakes.push(p.id);
        ({ clip, phase, instance } = snowballFakePose(fake.age, fake.tick, reducedMotion));
      }
      if (winter && snowballDodgePhase(p)) this.duckTransitions.delete(p.id);
      else if (winter && !fake && !reducedMotion) {
        let transition = this.duckTransitions.get(p.id);
        if (transition?.ducking !== ducking) {
          transition = { ducking, tick: transition ? presentationTick : presentationTick - 5 };
          this.duckTransitions.set(p.id, transition);
        }
        const age = Math.max(0, presentationTick - transition.tick);
        if (ducking) phase = Math.min(1, age / 5);
        else if (age < 5 && (clip === "idle" || clip === "carry")) {
          clip = "duck";
          phase = 1 - age / 5;
          instance = "snowball:stand";
        }
      }
      const finalHeading = fake?.heading ?? facing;
      const heading = spriteHeading(finalHeading, s.sportId, map);
      const skin = this.avatarSkins.get(p.id) ?? (winter ? SNOWBALL_SKINS[Number(p.id.slice(7)) % SNOWBALL_SKINS.length] : undefined);
      cp.sample(this.getClip(athleteClipId(s.sportId, team, p.archetype, clip, heading, skin)), phase, instance);
      cp.sprite.scale.set(scale);
      cp.sprite.visible = true;
      cp.sprite.position.set(Math.round(foot.x), Math.round(foot.y - lift));
      if (winter) {
        const alive = !!(winterAthlete?.health || s.dodge?.athletes[p.id]?.lives);
        const clear = alive && uncoveredFeet[i] !== undefined;
        if (clear && clip === "charged-release" && !reducedMotion && visible)
          this.snapHands.set(p.id, cp);
        this.winterBodies.push({
          x: foot.x, y: raised ? cp.sprite.y : foot.y, ...(raised && { groundY: foot.y }),
          height: Math.min(cp.sampledPivot.y * scale, 44 * scale) * this.cameraBasis.liftScale,
          eligible: clear && p.id !== s.controlledId && (!!p.traverse || !!p.snowMove || !snowballDodgePhase(p)),
        });
        const jumping = p.snowMove === "jump" || p.snowMove === "hop";
        if (!this.diorama) this.winter!.step(p.id, foot, s.tick, p.distance / SNOWBALL_RUN_CYCLE_DISTANCE,
          !p.traverse && (anim.clip === "run" || anim.clip === "carry-run"),
          !p.traverse && !jumping && !!p.slideTicks,
          (clear || alive && !!p.traverse) && !reducedMotion && s.phase === "play" && snowballFriendlySource(s, p.id),
          (p.traverse || jumping) ? { ready: p.slideReady, airborne: !!p.slideTicks } : undefined,
          p.snowMove === "slide");
      }
      const cheer = this.cheers.get(p.id);
      let cheerLift = 0;
      if (cheer !== undefined) {
        const progress = (presentationTick - cheer) / (.65 * RULES.hz);
        if (progress >= 1) this.cheers.delete(p.id);
        else if (!reducedMotion) {
          cheerLift = Math.round(Math.sin(Math.max(0, progress) * Math.PI) * 7);
          cp.sprite.y -= cheerLift;
        }
      }
      const localWinter = localWinterId === p.id;
      if ((playerNames[p.id] || winter) && !localWinter &&
          !(!winter && openingPlayerMarker && p.id === s.controlledId)) {
        const key = winter ? `player-name.winter.${p.id}` : `player-name.${p.id}`;
        const newLabel = !this.labels.has(key);
        const y = cp.sprite.y - (winter ? 14 + 40 * this.cameraBasis.liftScale : 65);
        const label = this.text(key, playerNames[p.id] ?? `P${Number(p.id.slice(7)) + 1}`,
          foot.x, y, winter ? 9 : 10, 0xffffff);
        if (newLabel) {
          if (winter) label.resolution = 2;
          else label.style.dropShadow = { color: 0x080a13, alpha: 1, blur: 0, angle: Math.PI / 2, distance: 2 };
        }
        const half = label.width / 2 + 2;
        const view = this.safeView;
        const center = Math.round(Math.max(view.x + half, Math.min(view.x + view.width - half, foot.x)));
        const alpine = winter && this.diorama;
        const badgeBounds = this.youBadgeBounds;
        const clear = (x: number, cy: number) =>
          this.labelIsClear(x, cy, half) &&
          (!this.youBadge.visible || x + half < badgeBounds.x || x - half > badgeBounds.x + badgeBounds.width ||
            cy + 7 < badgeBounds.y || cy - 7 > badgeBounds.y + badgeBounds.height) &&
          (!winter || !winterFeet.some((ground, j) => {
            // Revealed 3D players can be seen through the cabin and trees.
            const other = alpine ? ground : uncoveredFeet[j];
            if (!other || j === i || Math.abs(x - other.x) >= half + (alpine ? 18 : 14)) return false;
            const bottom = other.y - (alpine ? (winterPoses[j].lift ?? 0) * this.cameraBasis.liftScale : 0);
            return cy + 5 > bottom - 43 && cy - 5 < bottom + (alpine ? 12 : 7);
          })) &&
          !placedNames.some(name => Math.abs(x - name.x) < half + name.width / 2 + 2 && Math.abs(cy - name.y) < 12);
        let x = center;
        let available: number | undefined = clear(x, y) ? y : undefined;
        let side = 0;
        if (alpine && available === undefined) {
          // A label below a tightly stacked player reads as the next player's
          // name. Prefer a short pointer at shoulder height, toward the rail.
          const outside = foot.x < VIEW.originX ? -1 : 1;
          const shoulder = cp.sprite.y - 23;
          for (const dir of [outside, -outside]) {
            const beside = Math.round(foot.x + dir * (half + 19));
            if (!clear(beside, shoulder)) continue;
            x = beside;
            available = shoulder;
            side = dir;
            break;
          }
        }
        available ??= [foot.y + 16, y - 12, foot.y + 28, y - 24, foot.y + 40]
          .find(candidate => clear(x, candidate));
        label.visible = available !== undefined && (!winter || !this.winter?.isHighland || !!uncoveredFeet[i]) &&
          foot.x >= view.x && foot.x <= view.x + view.width &&
          foot.y >= view.y && foot.y <= view.y + view.height;
        if (label.visible) {
          label.position.set(x, Math.round(available!));
          if (winter) this.polish.roundRect(label.x - half, label.y - 6, half * 2, 12, 2)
            .fill({ color: 0x222639, alpha: .83 });
          if (side) {
            const edge = label.x - side * half;
            this.polish.poly([edge, label.y - 4, edge - side * 5, label.y, edge, label.y + 4]).fill(accent);
          }
          placedNames.push({ x, y: label.y, width: label.width });
        }
      }
      const artFoot = actors || !this.cameraBasis.standard ? this.courtArt(p.x / 256, p.y / 256) : foot;
      cp.sprite.zIndex = (!this.cameraBasis.standard
        ? this.cameraBasis.viewDepth(artFoot.x, artFoot.y, artLift)
        : airborne && winter ? this.winter!.crossingDepth(foot, p.traverse!.id) : foot.depth) + i * .001;
      cp.sprite.tint =
        p.immunityTicks > 0 && (reducedMotion || s.tick % 8 < 3) ? 0xd0edff : 0xffffff;
      cp.sprite.alpha = winterAthlete?.health === 0 || s.dodge?.athletes[p.id]?.lives === 0 || s.guardian?.athletes[p.id]?.status !== undefined && s.guardian.athletes[p.id].status !== "active" ? .3 : 1;
      actors?.push({
        snowballMap: map,
        id: p.id, ...artFoot, lift: artLift + cheerLift, heading: finalHeading,
        clip: dioramaFake?.clip ?? clip, phase: dioramaFake?.phase ?? phase,
        winterMotion: dioramaFake?.winterMotion ?? winterPoses[i]?.winterMotion,
        color: accent, skin, alpha: cp.sprite.alpha, flash: cp.sprite.tint !== 0xffffff,
        groundRing: groundRing && uncoveredFeet[i] ? (p.immunityTicks > 0 ? "immune" : "normal") : undefined,
      });
      if (this.debug && s.sportId === "cryptcheck") {
        const tip = cp.sampledAnchors?.weaponTip;
        if (tip) this.polish.circle(foot.x + tip.x - cp.sampledPivot.x, foot.y + tip.y - cp.sampledPivot.y, 2)
          .stroke({color:0xff87d7,width:1,alpha:.9});
        const anchor = bladeAnchor(p, undefined, athleteHeading(p, s));
        const blade = this.project(anchor.x/256, anchor.y/256);
        this.polish.circle(blade.x,blade.y,2).stroke({color:0x96ffb4,width:1,alpha:.9});
      }
      if (p.charging && p.chargeTicks >= (winter ? SNOWBALL_CHARGE_TICKS : 24) &&
          (!winter || !snowballDodgePhase(p))) {
        // A small silhouette halo stays attached to the actual pose and is
        // visible to both teams from replicated charge state. No extra events.
        const pulse = reducedMotion ? 0.4 : 0.32 + 0.12 * Math.sin(presentationTick * 0.12);
        for (const [j, offset] of [[-1, 0], [1, 0], [0, -1], [0, 1]].entries()) {
          const key = `charge.glow.${p.id}.${j}`;
          let glow = this.sprites.get(key);
          if (!glow) {
            glow = new Sprite();
            glow.renderable = !this.diorama;
            this.sprites.set(key, glow);
            this.actors.addChild(glow);
          }
          glow.texture = cp.sprite.texture;
          glow.pivot.copyFrom(cp.sprite.pivot);
          glow.scale.copyFrom(cp.sprite.scale);
          glow.position.set(Math.round(foot.x) + offset[0], Math.round(foot.y) + offset[1]);
          glow.zIndex = cp.sprite.zIndex - 0.0001;
          glow.tint = 0xffdc83;
          glow.blendMode = "add";
          glow.alpha = pulse;
          glow.visible = true;
        }
        for (let j = 0; j < 3; j++) {
          const rise = reducedMotion ? j * 5 : (Math.floor(presentationTick / 3) + j * 7) % 18;
          this.classicPolish.rect(foot.x + (j - 1) * 10, foot.y - 25 - rise, 1, 2)
            .fill({ color: 0xffe7a0, alpha: 0.8 });
        }
      }
      if (!winter && (p.dashTicks > 0 || p.slideTicks > 0) && !reducedMotion) {
        for (let j = 1; j <= 2; j++) {
          const g = this.project(
              (p.x - p.vx * 0.025 * j) / 256,
              (p.y - p.vy * 0.025 * j) / 256,
            ),
            key = `dash.ghost.${p.id}.${j}`;
          let ghost = this.sprites.get(key);
          if (!ghost) {
            ghost = new Sprite();
            ghost.renderable = !this.diorama;
            this.actors.addChild(ghost);
            this.sprites.set(key, ghost);
          }
          ghost.texture = cp.sprite.texture;
          ghost.pivot.copyFrom(cp.sprite.pivot);
          ghost.scale.copyFrom(cp.sprite.scale);
          ghost.position.set(Math.round(g.x), Math.round(g.y));
          ghost.zIndex = g.y - 0.01;
          ghost.alpha = 0.22 / j;
          ghost.tint = colors[p.team];
          ghost.visible = true;
        }
      }
      if (localWinter || !winter && p.id === s.controlledId) {
        if (!winter) this.paintControlRing(foot.x, foot.y, presentationTick, reducedMotion);
        if (winter && s.phase === "play" && (!traversalCue || p.chargeTicks) && !p.slideTicks && !p.slideRecovery && !p.staggerTicks &&
            (winterAthlete ? ["ready", "charge", "throw"].includes(winterAthlete.phase)
              : s.dodge?.balls.some(b => !b.retired && b.mode.holderId === p.id))) {
          const vector = headingVector(athleteHeading(p, s));
          const tip = this.project(p.x / 256 + vector.x / 2048, p.y / 256 + vector.y / 2048);
          const length = Math.hypot(tip.x - foot.x, tip.y - foot.y);
          const dx = (tip.x - foot.x) / length, dy = (tip.y - foot.y) / length;
          const radius = 24 + Math.min(12, p.chargeTicks * .4);
          const x = foot.x + radius * dx, y = foot.y + radius * dy;
          const color = p.chargeTicks >= SNOWBALL_CHARGE_TICKS ? 0xffda69 : 0xf6fdff;
          for (const width of [4, 1.7]) {
            // Keep the tip visible even when the player faces away or into cover.
            const start = dy < -.75 ? radius - 6 : 16;
            this.polish.moveTo(foot.x + start * dx, foot.y + start * dy).lineTo(x, y)
              .moveTo(x - 5 * dx - 4 * dy, y - 5 * dy + 4 * dx).lineTo(x, y)
              .lineTo(x - 5 * dx + 4 * dy, y - 5 * dy - 4 * dx)
              .stroke({ width, color: width === 4 ? 0x203858 : color, join: "round", cap: "round" });
          }
        }
        if (!winter && !openingPlayerMarker) {
          this.image("control.arrow", "arrow", this.actors, foot.x,
            foot.y - 44 - (reducedMotion ? 0 : Math.round(Math.sin(presentationTick * 0.2)))).zIndex = 1000;
          this.sprites.get("control.arrow")!.visible = true;
        }
        const cooldown = winter ? p.slideReady - s.tick : p.dashCooldown;
        if (cooldown > 0 && !airborne) {
          if (winter) this.marks.circle(foot.x, foot.y, 10).stroke({ width: 2, color: 0x234560 });
          this.marks.moveTo(foot.x, foot.y - 10)
            .arc(
              foot.x,
              foot.y,
              10,
              -Math.PI / 2,
              -Math.PI / 2 + (1 - cooldown / (winter ? SNOWBALL_DIVE_REUSE_TICKS : RULES.dashReuse)) * Math.PI * 2,
            )
            .stroke({ width: winter ? 2 : 1, color: winter ? 0xc4f0ff : colors[p.team], alpha: 0.8 });
        }
        if (localWinter && p.charging && s.phase === "play" && !snowballDodgePhase(p)) {
          const standing = !winterAthlete?.ducking && !s.dodge?.athletes[p.id]?.ducking;
          paintWinterCharge(this.polish, foot, p.chargeTicks, standing, accent);
        } else if (!winter && p.charging) {
          const bar = foot.y + 7;
          this.polish.rect(foot.x - 10, bar, 20, 3).fill(0x132c39)
            .rect(foot.x - 9, bar + 1, Math.round(18 * Math.min(1, p.chargeTicks / 24)), 1)
            .fill(p.chargeTicks >= 20 ? 0xffe49b : colors[p.team]);
        }
      }
      if (p.staggerTicks > 0)
        for (let j = 0; j < 3; j++) {
          const angle = (winter && reducedMotion ? 0 : presentationTick * 0.25) + (j * Math.PI * 2) / 3;
          this.polish
            .rect(
              foot.x + Math.cos(angle) * 6,
              foot.y - lift - 38 + Math.sin(angle) * 2,
              2,
              2,
            )
            .fill(0xffe3a0);
        }
      if (!winter && p.charging && p.chargeTicks >= 18) {
        const h = (p.heading * Math.PI) / 128,
          tip = this.project(
            p.x / 256 + Math.cos(h) * 13,
            p.y / 256 + Math.sin(h) * 13,
          );
        const size = reducedMotion ? 1 : 1 + (Math.floor(presentationTick / 3) % 2);
        this.polish
          .moveTo(tip.x - size, tip.y - 12)
          .lineTo(tip.x + size, tip.y - 12)
          .moveTo(tip.x, tip.y - 12 - size)
          .lineTo(tip.x, tip.y - 12 + size)
          .stroke({ color: 0xffefb3, width: 1 });
      }
      if (
        p.action &&
        p.action.elapsed >= p.action.timing.tell &&
        p.action.elapsed < p.action.timing.tell + p.action.timing.active
      ) {
        const h = ((p.action.heading ?? p.heading) * Math.PI) / 128,
          tip = this.project(
            p.x / 256 + Math.cos(h) * 17,
            p.y / 256 + Math.sin(h) * 17,
          );
        this.polish
          .moveTo(foot.x, foot.y - 8)
          .quadraticCurveTo(
            tip.x + (tip.y - foot.y) * 0.4,
            tip.y - 13,
            tip.x,
            tip.y - 2,
          )
          .stroke({
            color: colors[p.team],
            width: p.action.charge ? 2 : 1,
            alpha: 0.8,
          });
      }
    }
    const fakePlayers = activeFakes.join(",");
    if (this.stage.canvas.dataset.snowballFakes !== fakePlayers)
      this.stage.canvas.dataset.snowballFakes = fakePlayers;
    this.stage.canvas.dataset.renderedPlayers = String(
      [...this.clips.values()].filter((clip) => clip.sprite.visible).length,
    );
    const movingClip=this.clips.get(s.controlledId);
    this.stage.canvas.dataset.controlledRunPhase=String(s.players.find(p=>p.id===s.controlledId)?.distance ?? 0);
    const frame = movingClip?.sprite.texture.frame;
    this.stage.canvas.dataset.controlledFrame = frame ? `${frame.x}:${frame.y}:${frame.width}:${frame.height}` : "";
    this.stage.canvas.dataset.poweredPlayers = String(
      [...this.sprites.entries()].filter(([key, sprite]) => key.startsWith("charge.glow.") && key.endsWith(".0") && sprite.visible).length,
    );
    const speed = Math.hypot(s.ball.vx, s.ball.vy) / 256;
    if (winter && this.cameraBasis.standard) {
      const overCover = (winterPoses[localWinterIndex]?.lift ?? 0) > 2;
      this.winter?.fadeCover(winterFeet[localWinterIndex], overCover ? s.players[localWinterIndex].traverse?.id : undefined);
    }
    let warned = false;
    if (s.sportId === "snowball-teams") {
      this.paintNewMode(s, reducedMotion, localWinterId, hiddenKnockouts);
      warned = this.paintTeamSnowballs(s, presentationTick, reducedMotion, localWinterId, balls, ballCorrectionAlpha, hiddenKnockouts);
    } else if (s.snowball) {
      warned = this.paintSnowball(s, presentationTick, reducedMotion, localWinterId, balls, ballCorrectionAlpha);
    } else {
      const visual = ballVisual(s.sportId, this.orbTravel, presentationTick, this.ballContact, reducedMotion);
      const height = Math.max(0, s.ball.z / 256);
      this.paintNewMode(s, reducedMotion);
      const ball = this.project(s.ball.x / 256, s.ball.y / 256);
      this.image(
        "ball.shadow",
        "shadow",
        this.ground,
        ball.x,
        ball.y + 1,
      );
      const ballShadow = this.sprites.get("ball.shadow")!;
      ballShadow.scale.set(visual.shadowScale + Math.min(height, 80) / 300, .65 * visual.radius / 3);
      ballShadow.alpha = Math.max(.3, .8 - height / 160) * ballCorrectionAlpha;
      ballShadow.visible = !s.dodge?.balls[0].retired;
      if (s.sportId === "rift-volley") this.paintLanding(s);
      this.trails.zIndex = ball.y - 0.01;
      const orb = this.image(
        "ball",
        visual.frame,
        this.actors,
        ball.x,
        ball.y - visual.groundLift - height,
      );
      orb.visible = !s.dodge?.balls[0].retired;
      orb.alpha = ballCorrectionAlpha;
      const holderId = s.dodge?.ball.state === "held" ? s.dodge.ball.holderId : s.guardian ? s.possessionId : null;
      if (orb.visible) balls?.push({
        id: s.dodge?.balls[0].id ?? s.guardian?.orbs[0].id ?? "ball",
        ...ball, lift: height + visual.groundLift, radius: visual.radius, holderId, alpha: orb.alpha,
      });
      const holder = this.positionHeldBall(s, holderId, orb);
      orb.zIndex = (holder?.sprite.zIndex ?? ball.y) + (height - visual.radius >= VOLLEY_RULES.netHeight ? 25 : .01);
      const fire = this.paintDodgeBallCues(s, s.dodge?.balls[0], orb, visual.frame, presentationTick, reducedMotion);
      const poweredFlight = !fire && s.dodge?.ball.state === "hostile-flight" && s.dodge.ball.powered;
      const powerTint = winter ? 0xe2f7ff : 0xffb65e;
      const powerCue = winter ? 0x3978b0 : 0xffd071;
      const throwTrail = winter ? 0xb5e3ff : 0xffba7d;
      orb.tint = poweredFlight ? powerTint : 0xffffff;
      if (!fire && !reducedMotion && speed > 45 && orb.visible)
        for (let i = 1; i < this.history.length; i++) {
          const p = this.project(this.history[i].x, this.history[i].y);
          this.trails
            .circle(p.x, p.y - visual.groundLift - this.history[i].z, Math.max(0.6, visual.trailRadius - i * 0.3))
            .fill({ color: poweredFlight ? powerCue : s.dodge?.ball.state === "hostile-flight" ? throwTrail : 0xdaf7ec, alpha: s.dodge?.ball.state === "friendly-pass" ? i % 2 ? .65 : 0 : (5 - i) * 0.1 });
        }
      const dodgePower = !fire && s.dodge && (poweredFlight || s.dodge.ball.state === "held" && s.players.some(p=>p.id===s.dodge!.ball.holderId && (p.chargeTicks>=30 || s.dodge!.athletes[p.id].passAssistUntil>s.tick)));
      if (dodgePower || s.guardian?.orbs[0].ballToken && s.guardian.orbs[0].ballToken.damage >= 10) this.polish.circle(orb.x,orb.y,visual.radius+3).stroke({color:powerCue,width:2});
      if (isNewMode(s.sportId) && orb.visible) this.classicPolish.circle(orb.x,orb.y,visual.radius+2).stroke({color:s.guardian?0xf9da8c:winter?0x225a7e:0xffc9a0,width:1,alpha:s.dodge ? .25 : .7});
      this.stage.canvas.dataset.ballPositions = JSON.stringify(s.dodge?.balls.filter(b=>!b.retired).map(b=>({id:b.id,x:b.physical.x,y:b.physical.y,holder:b.mode.holderId})) ?? s.guardian?.orbs.map(b=>({id:b.id,x:b.ball.x,y:b.ball.y,holder:b.possessionId})) ?? []);
      this.stage.canvas.dataset.ballFrame = visual.frame;
      this.stage.canvas.dataset.ballRadius = String(visual.radius);
      // An outlined locator remains legible while an upright athlete covers the orb.
      if (
        s.players.some((p) => {
          const f = this.project(p.x / 256, p.y / 256);
          return f.y > ball.y && Math.abs(f.x - ball.x) < 10 && f.y - ball.y < 32;
        })
      )
        this.polish
          .circle(ball.x, ball.y - visual.groundLift - height, visual.locatorRadius)
          .stroke({ color: 0xfff5cb, width: 1, alpha: s.dodge ? 0.25 : 0.9 });
      const extraBalls = s.dodge?.balls.slice(1) ?? s.guardian?.orbs.slice(1).map(orb=>({id:orb.id,physical:orb.ball,retired:false,mode:{state:orb.possessionId?'held':s.tick<orb.hostileUntil?'hostile-flight':'dead-loose',holderId:orb.possessionId,powered:(orb.ballToken?.damage ?? 0)>=10}})) ?? [];
      for (const entry of extraBalls) {
        if (entry.retired) continue;
        const extraVisual=ballVisual(s.sportId,this.orbTravel,presentationTick,this.ballContacts.get(entry.id),reducedMotion);
        const b = entry.physical, pos = this.project(b.x / 256, b.y / 256);
        const holderId = entry.mode.state === "held" ? entry.mode.holderId : null;
        balls?.push({
          id: entry.id, ...pos, lift: Math.max(0, b.z / 256) + extraVisual.groundLift,
          radius: extraVisual.radius, holderId, alpha: 1,
        });
        const sprite = this.image(`ball.extra.${entry.id}`, extraVisual.frame, this.actors, pos.x, pos.y - extraVisual.groundLift - b.z / 256);
        const holder = this.positionHeldBall(s, holderId, sprite);
        sprite.zIndex = holder ? holder.sprite.zIndex+.02 : pos.y + .02;
        const fire = this.paintDodgeBallCues(s, s.dodge?.balls.find(ball => ball.id === entry.id), sprite, extraVisual.frame, presentationTick, reducedMotion);
        sprite.tint=!fire && s.dodge && entry.mode.state === "hostile-flight" && entry.mode.powered ? powerTint : 0xffffff;
        this.classicPolish.circle(sprite.x,sprite.y,visual.radius+2).stroke({color:s.guardian?0xf9da8c:winter?0x225a7e:0xffc9a0,width:1,alpha:s.dodge ? .25 : .7});
        const shadow = this.image(`ball.extra.${entry.id}.shadow`, 'shadow', this.ground, pos.x, pos.y + 1);
        shadow.scale.set(visual.shadowScale, .65 * visual.radius / 3);
        const extraPower=s.dodge ? entry.mode.state === "hostile-flight" && entry.mode.powered || entry.mode.state === "held" && s.players.some(p=>p.id===entry.mode.holderId && (p.chargeTicks>=30 || s.dodge!.athletes[p.id].passAssistUntil>s.tick)) : entry.mode.powered;
        if (extraPower && !fire) this.polish.circle(sprite.x, sprite.y, visual.radius + 3).stroke({color:powerCue,width:2});
        if (!fire && !reducedMotion && entry.mode.state === 'hostile-flight') for (let i=1;i<5;i++) {
          const tail=this.project((b.x-b.vx*i/60)/256,(b.y-b.vy*i/60)/256);
          this.trails.circle(tail.x,tail.y-b.z/256,Math.max(.6,visual.trailRadius-i*.2)).fill({color:entry.mode.powered?powerCue:throwTrail,alpha:(5-i)*.12});
        }
      }
      this.stage.canvas.dataset.renderedBalls = String(s.dodge?.balls.filter(b => !b.retired).length ?? s.guardian?.orbs.length ?? 1);
    }
    let duelId = "";
    if (localWinterIndex >= 0 && !warned) {
      const confirmed = snowballAction ? snowballAction.confirmed : s;
      const rival = snowballDuelRival(s, localWinterId);
      if (rival && confirmed && confirmed.sportId === s.sportId && confirmed.dodge?.round === s.dodge?.round &&
          snowballDuelRival(confirmed, localWinterId)?.id === rival.id) {
        const i = s.players.indexOf(rival);
        const rivalFoot = winterFeet[i];
        const localFoot = winterFeet[localWinterIndex];
        // Include the raised pose and the ground ring when checking the visible edge.
        const top = rivalFoot.y - (winterPoses[i].lift ?? 0) * this.cameraBasis.liftScale - 48;
        const masks = this.youBadge.visible ? [...this.exclusions, this.youBadgeBounds] : this.exclusions;
        const bearing = snowballDuelBearing({ x: rivalFoot.x - 18, y: top, width: 36, height: rivalFoot.y + 12 - top },
          { x: localFoot.x, y: localFoot.y - 12 }, this.view, this.safeView, masks);
        if (bearing) {
          this.paintSnowballDuel(bearing);
          duelId = rival.id;
        }
      }
    }
    if (winter || this.stage.canvas.dataset.snowballDuel)
      this.stage.canvas.dataset.snowballDuel = duelId;
    if (winter && this.winter?.isLodge && !this.diorama) {
      const timber = this.winter.isHighland;
      const shots: (ViewportPoint & { depth: number })[] = [];
      // On highland maps only the local runner can request a cutaway.
      if (!timber) for (const [key, sprite] of this.sprites) {
        if (sprite.visible && (key === "ball" || key.startsWith("ball.extra.") && !key.startsWith("ball.extra.held."))) {
          shots.push({ x: sprite.x, y: sprite.y, depth: sprite.zIndex });
        }
      }
      this.winter.revealLodge(winterFeet.flatMap((foot, i) => {
        const player = s.players[i]!;
        if (hiddenKnockouts?.has(player.id) || timber && player.id !== s.controlledId) return [];
        const lift = winterPoses[i]?.lift ?? 0;
        return [{ ...foot, lift, crossing: lift > 2 ? player.traverse?.id : undefined }];
      }), shots);
    }
    if (winter) this.winter?.render(presentationTick, reducedMotion, this.renderDelta, weatherActive, this.cameraBasis);
    else this.animateStadium(presentationTick, reducedMotion);
    this.fx.render(presentationTick, reducedMotion);
    renderSpecialEffects(this.specialMarks, s, reducedMotion);
    this.spriteEffects = this.spriteEffects.filter((e) => {
      const age = s.tick - e.born;
      if (reducedMotion || age < 0 || age >= e.life) {
        e.player.sprite.destroy();
        return false;
      }
      e.player.sample(
        this.getClip(e.clip),
        age / e.life,
        `${e.clip}:${e.born}`,
      );
      e.player.sprite.position.set(Math.round(e.x), Math.round(e.y));
      e.player.sprite.alpha = 1 - age / e.life;
      return true;
    });
    // Accessible DOM scoreboard and status own text; the atlas supplies their painted backing.
    const debug = this.text(
      "debug",
      this.debug
        ? `${this.fps.toFixed(0)} FPS • T${s.tick} • ${speed.toFixed(0)}px/s • ${s.players.map((p) => p.aiRole).join("/")}`
        : "",
      this.view.width / 2,
      this.safeView.y - this.view.y + 92 / this.scale,
      11,
    );
    debug.visible = this.debug;
    debug.scale.set(1 / this.scale);
    if (actors && balls) return { state: s, tick: presentationTick, reduced: reducedMotion,
      weatherSeconds: winter ? this.winter?.weatherSeconds : undefined, events, actors, balls };
  }
  private paintControlRing(x: number, y: number, presentationTick: number, reducedMotion: boolean) {
    const offset = reducedMotion
      ? 0
      : (Math.floor(presentationTick / 8) * Math.PI) / 3;
    for (let segment = 0; segment < 6; segment++) {
      const start = offset + (segment * Math.PI) / 3;
      for (let n = 0; n <= 4; n++) {
        const angle = start + (n * Math.PI) / 18,
          px = x + 10 * Math.cos(angle),
          py = y + 5 * Math.sin(angle);
        if (n === 0) this.marks.moveTo(px, py);
        else this.marks.lineTo(px, py);
      }
      this.marks.stroke({
        color: segment === 0 ? 0xffffff : 0xe8ead7,
        width: 1,
        alpha: segment === 0 ? 1 : 0.7,
      });
    }
  }

  private groundEllipse(g: Graphics, center: ViewportPoint, rx: number, ry: number) {
    const { standard, right, up } = this.cameraBasis;
    if (standard) return g.ellipse(center.x, center.y, rx, ry);
    // Project ground-plane offsets so diagonal views also rotate the marker.
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12;
      const x = rx * Math.cos(angle), z = ry * DEPTH_SCALE * Math.sin(angle);
      const sx = center.x + right[0] * x + right[2] * z;
      const sy = center.y - up[0] * x - up[2] * z;
      if (i === 0) g.moveTo(sx, sy);
      else g.lineTo(sx, sy);
    }
    return g.closePath();
  }

  private paintComboGuide(guide: NonNullable<ReturnType<typeof snowballComboGuide>>, foot: ViewportPoint) {
    const ink = 0x203858, ready = 0x91f3df, gold = 0xffde7b;
    const color = guide.apex ? gold : ready;
    const launch = this.project(guide.start.x / FIXED, guide.start.y / FIXED);
    const points = guide.points.map(({ x, y, z }) => this.project(x / FIXED, y / FIXED, z / FIXED));
    const g = this.polish;
    const first = points[0], tip = points.at(-1)!;
    this.groundEllipse(g, launch, 4.5, 2.5).stroke({ color: ink, width: 2 });
    this.groundEllipse(g, launch, 4.5, 2.5).stroke({ color, width: 1 });
    for (const [stroke, width] of [[ink, 3.25], [color, 1.35]]) {
      // Ground the marker behind the athlete. On a vertical hop the
      // connector would otherwise draw a stripe through the body and hat.
      this.marks.moveTo(launch.x, launch.y - 3).lineTo(first.x, first.y)
        .stroke({ color: stroke, width, cap: "round" });
      g.moveTo(first.x, first.y);
      for (let i = 1; i < points.length; ++i) g.lineTo(points[i].x, points[i].y);
      g.stroke({ color: stroke, width, cap: "round", join: "round" });
    }
    if (guide.blocked) {
      g.moveTo(tip.x - 2.5, tip.y - 2.5).lineTo(tip.x + 2.5, tip.y + 2.5)
        .moveTo(tip.x + 2.5, tip.y - 2.5).lineTo(tip.x - 2.5, tip.y + 2.5)
        .stroke({ color: ink, width: 3.5, cap: "round" });
      g.moveTo(tip.x - 2.5, tip.y - 2.5).lineTo(tip.x + 2.5, tip.y + 2.5)
        .moveTo(tip.x + 2.5, tip.y - 2.5).lineTo(tip.x - 2.5, tip.y + 2.5)
        .stroke({ color: 0xffb799, width: 1.3, cap: "round" });
    }
    const x = Math.round(foot.x) - 13, y = Math.round(foot.y) + 11;
    g.roundRect(x, y, 26, 9, 2).fill(ink)
      .rect(x + 2, y + 2, Math.max(1, Math.round(22 * guide.window)), 2).fill(color);
    const chargeWidth = Math.round(20 * guide.charge / SNOWBALL_COMBO_CAP);
    if (chargeWidth) g.rect(x + 2, y + 5, chargeWidth, 2).fill(guide.charge === SNOWBALL_COMBO_CAP ? gold : 0xeaf8ff);
    g.rect(x + 23, y + 5, 1, 2).fill(gold);
    return Math.min(first.y, tip.y);
  }

  private paintCrossingCue(path: SnowballTraversalCue, approaching: boolean) {
    const start = this.project(path.x / FIXED, path.startY / FIXED);
    const end = this.project(path.x / FIXED, path.endY / FIXED);
    const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
    const dx = (end.x - start.x) / length;
    const dy = (end.y - start.y) / length;
    if (this.labelIsClear(end.x, end.y, 10)) {
      const alpha = approaching ? 1 : .68;
      this.groundEllipse(this.polish, end, 8, 4).fill({ color: WINTER_TRAVERSE_DARK, alpha: .24 })
        .stroke({ color: WINTER_TRAVERSE_DARK, width: 3, alpha });
      this.groundEllipse(this.polish, end, 8, 4).stroke({ color: WINTER_TRAVERSE_LIGHT, width: 1.25, alpha });
      this.polish.circle(end.x, end.y, 1.15).fill({ color: WINTER_TRAVERSE_LIGHT, alpha });
    }
    if (!approaching) return;
    // Flank the landing point so the arrows never run up the athlete's face.
    for (const side of [-1, 1]) {
      const x = end.x + 13 * side * dy + 2 * dx, y = end.y - 13 * side * dx + 2 * dy;
      if (!this.labelIsClear(x, y, 5)) continue;
      for (const width of [3.5, 1.25])
        this.polish.moveTo(x - 2.5 * dy - 2 * dx, y + 2.5 * dx - 2 * dy).lineTo(x + dx, y + dy)
          .lineTo(x + 2.5 * dy - 2 * dx, y - 2.5 * dx - 2 * dy).stroke({
            color: width > 2 ? WINTER_TRAVERSE_DARK : WINTER_TRAVERSE_LIGHT, width, join: "round", cap: "round",
          });
    }
  }

  private paintSnowball(s: Observation, tick: number, reduced: boolean, localId?: string, balls?: CourtBall[], correctionAlpha = 1) {
    const match = s.snowball!;
    const active = s.players.filter(p => match.athletes[p.id]?.health);
    const local = active.find(p => p.id === localId);
    const positions: { id: string; x: number; y: number; holder: string | null }[] = [];
    for (const p of active) {
      const athlete = match.athletes[p.id];
      const point = this.project(p.x / 256, p.y / 256);
      const pipY = p.traverse || p.snowMove === "jump" || p.snowMove === "hop"
        ? this.clips.get(p.id)?.sprite.y ?? point.y : point.y;
      const covered = p.id !== localId && this.winterCovered(point, pipY < point.y - 2 ? p.traverse?.id : undefined);
      if (covered) {
        this.winterRings.ellipse(point.x, point.y, 8, 3)
          .stroke({ color: 0x252d46, width: 3, alpha: .8 });
        this.winterRings.ellipse(point.x, point.y, 8, 3)
          .stroke({ color: 0xeef5ff, width: 1, alpha: .9 });
      }
      // Keep the same tactical information in both views. When feet are
      // occluded, avoid drawing life pips through the cover or over boots.
      if (!covered) for (let i = 0; i < SNOWBALL_HEALTH; i++)
        this.polish.circle(point.x + (i - 1) * 6, pipY + 8, 2.2)
          .fill(i < athlete.health ? 0x175875 : 0xd5e3ed).stroke({ color: 0xf6fbff, width: 1 });
      if (athlete.phase === "gather") {
        const progress = Math.min(1, Math.max(0, (s.tick - athlete.actionStart) / Math.max(1, athlete.actionEnd - athlete.actionStart)));
        this.polish.moveTo(point.x, point.y - 21).arc(point.x, point.y - 14, 7, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * progress)
          .stroke({ color: 0xc0eeff, width: 2 });
      }
      if (!["ready", "charge", "throw"].includes(athlete.phase) ||
          athlete.phase === "throw" && match.shots.some(shot => shot.ownerId === p.id &&
            shot.spawnTick === athlete.actionEnd && shot.sequence === athlete.sequence + 1)) continue;
      const held = this.image(`ball.extra.held.${p.id}`, "winter.snowball", this.actors, point.x, point.y - 13);
      const holder = this.positionHeldBall(s, p.id, held);
      held.zIndex = (holder?.sprite.zIndex ?? point.depth) + .01;
      held.scale.set(.8);
      balls?.push({
        id: `held:${p.id}`, ...this.courtArt(p.x / 256, p.y / 256), lift: Math.max(0, point.y - held.y) / this.cameraBasis.liftScale,
        radius: ballVisual(s.sportId, 0, tick).radius, holderId: p.id, alpha: held.alpha,
      });
      positions.push({ id: `held:${p.id}`, x: p.x, y: p.y, holder: p.id });
    }
    const sampleAge = (shot: typeof match.shots[number]) =>
      s.snowballAges?.[snowballPoseId(shot)] ?? s.tick - shot.spawnTick;
    for (const [slot, shot] of match.shots.entries()) {
      const point = this.project(shot.x / 256, shot.y / 256);
      const displayAge = sampleAge(shot);
      const age = Math.max(0, displayAge);
      const duration = shot.expiresTick - shot.spawnTick;
      const height = snowballHeightAt(shot.z, duration, age);
      if (!snowballProjectileVisible(s, shot.ownerId, shot, height)) continue;
      const lift = height / 256;
      const traveled = age * Math.hypot(shot.vx, shot.vy) / 256;
      const visual = ballVisual("snowball", traveled, tick, undefined, reduced);
      const sprite = this.image(`ball.extra.shot.${slot}`, visual.frame, this.actors, point.x, point.y - lift * this.cameraBasis.liftScale);
      sprite.alpha = correctionAlpha;
      balls?.push({ id: snowballPoseId(shot), ...this.courtArt(shot.x / 256, shot.y / 256), lift, radius: visual.radius, holderId: null, alpha: sprite.alpha });
      sprite.zIndex = point.depth + .02;
      const shadow = this.image(`ball.extra.shot.${slot}.shadow`, "shadow", this.ground, point.x, point.y);
      shadow.scale.set(visual.shadowScale, .6);
      shadow.alpha = correctionAlpha;
      const friendly = snowballFriendlySource(s, shot.ownerId);
      const snap = friendly && this.winterSnaps.sampleRoyale(s, shot, displayAge, reduced);
      if (snap) {
        this.paintSnapFlight(shot, shot.vx, shot.vy, age, duration, sprite, point, reduced);
        if (snap === "hand-and-wake") this.paintSnapRelease(shot.ownerId, shot.spawnTick);
      } else if (friendly && !reduced) for (let i = 1; i <= 4 && i <= age; i++) {
        const tailLift = snowballHeightAt(shot.z, duration, age - i) / 256;
        const tail = this.project((shot.x - shot.vx * i) / 256, (shot.y - shot.vy * i) / 256, tailLift);
        const wake = this.winter?.isHighland ? this.nextSnapGraphics(tail.depth + .015) : this.classicPolish;
        wake.circle(tail.x, tail.y, Math.max(.7, visual.trailRadius - i * .3))
          .fill({ color: 0xb5e3ff, alpha: (5 - i) * .1 });
      }
      positions.push({ id: s.snowballConcealment ? `shot:${slot}` : `${shot.ownerId}:${shot.sequence}`, x: shot.x, y: shot.y, holder: null });
    }
    const warning = (this.following || !!s.snowballConcealment) && local && incomingSnowball(
      match.shots, local, s.tick, this.safeView, this.exclusions, match.athletes[local.id],
      shot => Math.max(0, sampleAge(shot)), this.cameraBasis, this.snowballMap,
      (shot, height) => !snowballProjectileVisible(s, shot.ownerId, shot, height),
    );
    if (warning) this.paintSnowballWarning(warning);
    this.stage.canvas.dataset.ballPositions = JSON.stringify(positions);
    this.stage.canvas.dataset.renderedBalls = String(positions.length);
    this.stage.canvas.dataset.ballFrame = "winter.snowball";
    this.stage.canvas.dataset.ballRadius = String(ballVisual("snowball", 0, tick).radius);
    return !!warning;
  }

  private nextSnapGraphics(depth: number) {
    let g = this.snapGraphics[this.usedSnapGraphics++];
    if (!g) {
      g = new Graphics();
      g.renderable = !this.diorama;
      g.eventMode = "none";
      this.snapGraphics.push(g);
      this.actors.addChild(g);
    }
    g.clear();
    g.zIndex = depth;
    g.visible = true;
    return g;
  }

  private paintSnapFlight(
    ball: { x: number; y: number; z: number }, vx: number, vy: number,
    age: number, duration: number, sprite: Sprite, foot: ViewportPoint, reduced: boolean,
  ) {
    if (age < .5 || sprite.x < this.view.x || sprite.x > this.view.x + this.view.width ||
        sprite.y < this.view.y || sprite.y > this.view.y + this.view.height || this.winterCovered(foot)) return;
    const span = Math.min(age, reduced ? 1.7 : 4);
    const tail = this.project((ball.x - vx * span) / 256, (ball.y - vy * span) / 256);
    const middleAge = span * .55;
    const middle = this.project((ball.x - vx * middleAge) / 256, (ball.y - vy * middleAge) / 256);
    if (this.winterCovered(tail) || this.winterCovered(middle)) return;
    const tailLift = snowballHeightAt(ball.z, duration, age - span) / 256;
    const middleLift = snowballHeightAt(ball.z, duration, age - middleAge) / 256;
    paintSnapRibbon(this.nextSnapGraphics(sprite.zIndex - .005), Math.round(sprite.x), Math.round(sprite.y),
      Math.round(middle.x), Math.round(middle.y - middleLift * this.cameraBasis.liftScale), Math.round(tail.x), Math.round(tail.y - tailLift * this.cameraBasis.liftScale));
  }

  private paintSnapRelease(ownerId: string, launchTick: number) {
    if (this.contacts.get(ownerId)?.tick !== launchTick) return;
    const hand = this.snapHands.get(ownerId);
    const anchor = hand?.sampledAnchors?.hand;
    if (!hand || !anchor) return;
    const point = transformSpriteSocket(anchor, hand.sampledPivot, hand.sprite, hand.sprite.scale);
    paintSnapHand(this.nextSnapGraphics(hand.sprite.zIndex + .005),
      point.x, point.y, point.x < hand.sprite.x ? -1 : 1);
  }

  private paintSnowballWarning({ x, y, angle }: { x: number; y: number; angle: number }) {
    const points = [[9, 0], [-5, 6], [-3, 0], [-5, -6]].flatMap(([u, v]) => [
      x + u * Math.cos(angle) - v * Math.sin(angle), y + u * Math.sin(angle) + v * Math.cos(angle),
    ]);
    this.polish.poly(points).fill(0xf5faff).stroke({ color: 0x24324a, width: 2 });
  }

  private paintSnowballDuel({ x, y, angle }: NonNullable<ReturnType<typeof snowballDuelBearing>>) {
    this.polish.circle(x, y, 9).fill(0x172339).stroke({ color: 0xffda69, width: 2 });
    const points = [[5, 0], [-3, -4], [-1, 0], [-3, 4]].flatMap(([u, v]) => [
      x + u * Math.cos(angle) - v * Math.sin(angle), y + u * Math.sin(angle) + v * Math.cos(angle),
    ]);
    this.polish.poly(points).fill(0xfff7c9);
  }

  private paintTeamSnowballs(s: Observation, tick: number, reduced: boolean, localId?: string, balls?: CourtBall[],
    correctionAlpha = 1, hiddenKnockouts?: ReadonlySet<string>) {
    const positions = [];
    const threats: (SnowballFlight & { ownerId: string })[] = [];
    const local = s.players.find(p => p.id === localId);
    for (const entry of s.dodge!.balls) {
      if (entry.retired) continue;
      const { mode, physical: b } = entry;
      const holderId = mode.state === "held" ? mode.holderId : null;
      if (holderId && hiddenKnockouts?.has(holderId)) continue;
      const point = this.project(b.x / 256, b.y / 256);
      const displayAge = s.snowballAges?.[`ball:${entry.id}`] ?? s.tick - mode.releaseTick;
      const age = Math.max(0, displayAge);
      const flight = mode.state === "hostile-flight" || mode.state === "friendly-pass"
        ? teamSnowballFlight(b, age, { x: mode.lastX, y: mode.lastY }) : undefined;
      const z = flight ? snowballHeightAt(b.z, flight.duration, age) : b.z;
      const height = z / 256;
      if (local && flight && mode.attackingTeam !== local.team && mode.passerId)
        threats.push({ ...flight, ownerId: mode.passerId });
      if (!holderId && !snowballProjectileVisible(s, mode.passerId, b, z)) continue;
      const friendly = snowballFriendlySource(s, mode.passerId);
      const speed = Math.hypot(b.vx, b.vy) / (60 * 256);
      const visual = ballVisual(s.sportId, holderId ? 0 : age * speed, tick, undefined, reduced);
      const key = `ball.extra.team.${entry.id}`;
      const sprite = this.image(key, visual.frame, this.actors, point.x, point.y - height * this.cameraBasis.liftScale);
      const holder = this.positionHeldBall(s, holderId, sprite);
      sprite.zIndex = (holder?.sprite.zIndex ?? point.depth) + .02;
      sprite.scale.set(holderId ? .8 : 1);
      sprite.tint = 0xffffff;
      sprite.alpha = holderId ? 1 : correctionAlpha;
      balls?.push({
        id: entry.id, ...this.courtArt(b.x / 256, b.y / 256),
        lift: holderId ? Math.max(0, point.y - sprite.y) / this.cameraBasis.liftScale : height,
        radius: visual.radius, holderId, alpha: sprite.alpha,
      });
      if (flight) {
        const shadow = this.image(`${key}.shadow`, "shadow", this.ground, point.x, point.y + 1);
        shadow.scale.set(visual.shadowScale, .6);
        shadow.alpha = sprite.alpha;
        // Derive the tail from this flight's velocity and age. A reused record
        // never carries points from the previous owner's shot.
        const snap = friendly && this.winterSnaps.sampleTeams(s, entry, displayAge, flight.duration, reduced);
        if (snap) {
          this.paintSnapFlight(b, b.vx / RULES.hz, b.vy / RULES.hz, age, flight.duration, sprite, point, reduced);
          if (snap === "hand-and-wake" && mode.passerId) this.paintSnapRelease(mode.passerId, mode.releaseTick);
        } else if (friendly && !reduced) for (let i = 1; i <= Math.min(4, age); i++) {
          const tailLift = snowballHeightAt(b.z, flight.duration, age - i) / 256;
          const tail = this.project((b.x - b.vx * i / 60) / 256, (b.y - b.vy * i / 60) / 256, tailLift);
          const wake = this.winter?.isHighland ? this.nextSnapGraphics(tail.depth + .015) : this.classicPolish;
          wake.circle(tail.x, tail.y, Math.max(.7, visual.trailRadius - i * .25))
            .fill({ color: 0xb5e3ff, alpha: (5 - i) * .13 });
        }
      }
      positions.push({ id: entry.id, x: b.x, y: b.y, holder: holderId, throwId: holderId ? null : mode.throwId });
    }
    const warning = (this.following || !!s.snowballConcealment) && local ? incomingSnowballFlight(threats, local, s.tick, s.sportId,
      this.safeView, this.exclusions, {
        ducking: !!s.dodge!.athletes[local.id].ducking, invulnerableUntil: s.tick + local.immunityTicks,
      }, this.cameraBasis, this.snowballMap,
      (shot, height) => !snowballProjectileVisible(s, shot.ownerId, shot, height)) : undefined;
    if (warning) this.paintSnowballWarning(warning);
    this.stage.canvas.dataset.ballPositions = JSON.stringify(positions);
    this.stage.canvas.dataset.renderedBalls = String(positions.length);
    this.stage.canvas.dataset.ballFrame = "winter.snowball";
    this.stage.canvas.dataset.ballRadius = String(ballVisual(s.sportId, 0, tick).radius);
    return !!warning;
  }

  private positionHeldBall(s: Observation, holderId: string | null, ball: Sprite) {
    const holder = holderId ? this.clips.get(holderId) : undefined;
    if (!holder) return;
    const anchors = holder.sampledAnchors as (typeof holder.sampledAnchors & { heldProjectile?: { x: number; y: number } });
    const socket = anchors?.heldProjectile ?? anchors?.hand;
    if (socket) {
      const point = transformSpriteSocket(socket, holder.sampledPivot, holder.sprite, holder.sprite.scale);
      ball.position.set(point.x, point.y);
    } else {
      // Low poses use the visible leading hand when the shared sports art lacks a socket.
      const p = s.players.find(p => p.id === holderId);
      if (p && (p.slideTicks || p.slideRecovery || (s.dodge?.athletes[p.id]?.downUntil ?? 0) > s.tick)) {
        const offsets: Record<string, [number,number]> = {E:[24,-9],SE:[23,-5],S:[0,-6],SW:[-23,-5],W:[-24,-9],NW:[-21,-14],N:[0,-17],NE:[21,-14]};
        const [x, y] = offsets[spriteHeading(athleteHeading(p, s), s.sportId, this.snowballMap)]!;
        ball.position.set(holder.sprite.x + x * holder.sprite.scale.x, holder.sprite.y + y * holder.sprite.scale.y);
      }
    }
    return holder;
  }
  private paintDodgeBallCues(
    s: Observation, entry: DodgeBall | undefined, ball: Sprite, ballFrame: string, tick: number, reducedMotion: boolean,
  ) {
    if (!entry || entry.retired) return false;
    const frame = this.newAtlas.manifest?.frames[ballFrame];
    if (!frame) return false;
    const x = ball.x + frame.width / 2 - ball.pivot.x;
    const y = ball.y + frame.height / 2 - ball.pivot.y;
    const {mode, physical} = entry;
    const holderId = mode.state === "held" ? mode.holderId : null;
    if (holderId) {
      const left = entry.possessionDeadline - s.tick;
      if (left > 0) {
        const fraction = Math.min(1, left / DODGE.possessionTicks);
        this.polish.moveTo(x, y - 7).arc(x, y, 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * fraction)
          .stroke({color: left < 120 ? 0xffa45e : 0xf6d79d, width: 1.5, alpha: left < 120 ? .9 : .35});
      }
    }
    if (s.phase !== "play" || !s.dodge || s.dodge.subphase === "round-end") return false;
    const readiness = holderId ? (s.dodge.athletes[holderId]?.fireReturnUntil ?? 0) - s.tick : 0;
    const flight = mode.state === "hostile-flight" && mode.fireReturn;
    if (!flight && readiness <= 0) return false;
    let angle = 0;
    if (flight) {
      const from = this.project(physical.x / 256, physical.y / 256);
      const to = this.project((physical.x + physical.vx / 60) / 256, (physical.y + physical.vy / 60) / 256);
      const heightChange = physical.vz / (256 * 60);
      angle = Math.atan2(to.y - from.y - heightChange, to.x - from.x);
    } else if (holderId === s.controlledId) {
      const fraction = Math.min(1, readiness / DODGE.fireReturnTicks);
      this.polish.moveTo(x + 10, y).arc(x, y, 10, 0, Math.PI * fraction)
        .stroke({color: 0xff943d, width: 1.5, alpha: .95});
    }
    const index = reducedMotion ? 0 : (Math.floor(Math.max(0, tick) / 5) + mode.throwId) % 4;
    const flame = this.image(`mode.fire.${entry.id}`, `new.object.fire-${flight ? "flight" : "held"}-${index}`,
      this.actors, flight ? x + Math.cos(angle) : x, flight ? y + Math.sin(angle) : ball.y - ball.pivot.y + 2);
    flame.rotation = angle;
    flame.zIndex = ball.zIndex + (flight ? -.001 : .001);
    flame.alpha = ball.alpha;
    return true;
  }
  private paintNewMode(s: Observation, reduced: boolean, localId?: string, hiddenKnockouts?: ReadonlySet<string>) {
    for (const [key, label] of this.labels) if (key.startsWith('mode.')) label.visible = false;
    const diamond = (x: number, y: number, filled: boolean, color: number) => {
      this.polish.poly([x,y-3,x+3,y,x,y+3,x-3,y]).stroke({color,width:1});
      if (filled) this.polish.fill({color,alpha:.95});
    };
    for (const p of s.players) {
      if (hiddenKnockouts?.has(p.id)) continue;
      const d = s.dodge?.athletes[p.id], a = s.guardian?.athletes[p.id];
      if (!d && !a) continue;
      const foot = this.project(p.x/256,p.y/256), count=d?.lives??a!.hp, total=d?3:5;
      const color = s.guardian ? 0xa8eee1 : p.team === 0 ? 0xa8eee1 : 0xffb28e;
      for(let n=0;n<total;n++) {
        const x = foot.x + (n - (total - 1) / 2) * 7;
        if (s.sportId === "snowball-teams") {
          const pipY = p.traverse || p.snowMove === "jump" || p.snowMove === "hop"
            ? this.clips.get(p.id)?.sprite.y ?? foot.y : foot.y;
          if (p.id !== localId &&
              this.winterCovered(foot, pipY < foot.y - 2 ? p.traverse?.id : undefined)) break;
          this.polish.circle(x, pipY + 8, 2.2).fill(count > n ? WINTER_SIDE_COLORS[p.team] : 0xd5e3ed)
            .stroke({ color: 0xf6fbff, width: 1 });
        } else diamond(x, foot.y - 49, count > n, color);
      }

      if ((d && !d.lives && s.sportId !== "snowball-teams") || a && a.status !== 'active') {
        const soul=this.image(`mode.soul.${p.id}`,'new.object.soul',this.actors,foot.x,foot.y-(reduced?7:7+Math.sin(s.tick/12)*2));soul.zIndex=foot.y+1;soul.alpha=a?.status==='down'?1:.55;
        this.polish.ellipse(foot.x,foot.y,11,5).stroke({color:0xc9a2f2,width:1});
        if(a?.reviveTicks) this.polish.arc(foot.x,foot.y-14,9,-Math.PI/2,-Math.PI/2+Math.PI*2*a.reviveTicks/90).stroke({color:0xa8eee1,width:2});
      }
      const packUntil = d?.packUntil ?? 0;
      if (s.sportId === "snowball-teams" && d?.lives && packUntil > 0 && s.phase === "play" &&
          (!this.winter?.isHighland || p.id === s.controlledId)) {
        const progress = teamPackProgress(packUntil, s.tick);
        this.polish.roundRect(foot.x - 6, foot.y + 10, 12, 4, 2).fill({ color: 0x24344d, alpha: .85 });
        if (progress > 0) this.polish.roundRect(foot.x - 5, foot.y + 11, 10 * progress, 2, 1).fill(0xf5faff);
      }
      if (s.sportId !== "snowball-teams" && d?.catchKind && s.tick-d.catchStart<14) this.polish.ellipse(foot.x,foot.y-17,13,8).stroke({color:0xd5f7f0,width:2,alpha:.8});
    }
    const controlled=s.players.find(p=>p.id===s.controlledId);
    const carrying=!!s.dodge?.balls.some(b=>!b.retired && b.mode.holderId===s.controlledId) || !!s.guardian && (s.guardian.orbs?.some(b=>b.possessionId===s.controlledId) ?? s.possessionId===s.controlledId);
    if (controlled && carrying && s.sportId !== "snowball-teams") {
      const ally = s.guardian ? guardianPassTarget(s, controlled) : passReceiver(s, controlled, controlled.heading);
      if (ally) {
        const f = this.project(ally.x / 256, ally.y / 256);
        this.polish.ellipse(f.x, f.y, 15, 7).stroke({ color: 0xaff4dc, width: 2 });
        this.text("mode.pass-target", "PASS", f.x, f.y - 58, 8, 0xaff4dc);
      }

    }
    if(s.dodge) {
      const d=s.dodge;
      this.stage.canvas.dataset.dodgeLives=s.players.map(p=>d.athletes[p.id].lives).join(',');
      if (s.snowballConcealment) delete this.stage.canvas.dataset.dodgeBall;
      else this.stage.canvas.dataset.dodgeBall=d.ball.state;
      this.stage.canvas.dataset.dodgeRound=String(d.round);
      return;
    }
    const g=s.guardian;if(!g)return;
    const d=g.descriptor, foot=this.project(d.x/256,d.y/256), scale=d.size/100;
    if (g.outcome !== "victory") this.defeatElapsed = 0; else this.defeatElapsed += this.renderDelta;
    const pose = g.outcome === "victory" ? reduced ? "rubble" : ["hit", "stun", "defeat", "rubble"][Math.min(3, Math.floor(this.defeatElapsed / 300))]! : guardianPose(s),frame=`new.guardian.${d.palette}.${pose}`;
    const boss=this.image('mode.guardian',frame,this.actors,foot.x,foot.y);boss.scale.set(scale);boss.zIndex=foot.y;boss.tint=s.tick<this.guardianHitUntil && !g.outcome?0xffe1a4:0xffffff;
    if (this.guardianImpact && s.tick<this.guardianImpact.until && !g.outcome) {
      const point=this.project(this.guardianImpact.x/256,this.guardianImpact.y/256);
      const impact=this.image("mode.boss-impact","new.object.impact",this.actors,point.x,point.y-3);
      impact.zIndex=Math.max(foot.y,point.y)+.3;
      impact.tint=this.guardianImpact.blocked?0x9bcfff:0xffdc91;
      impact.scale.set(this.guardianImpact.blocked?.7:1.15);
    }
    const deflectionCues=guardianDeflectionCues(s);
    for(const cue of deflectionCues) {
      const point=this.project(cue.x/256,cue.y/256),pulse=reduced?0:Math.sin(s.tick*Math.PI/6)*2;
      this.polish.circle(point.x,point.y-cue.z/256,11+pulse).stroke({color:0xffe49d,width:3,alpha:1});
      this.text(`mode.deflect.${cue.id}`,'RETURN',point.x,point.y-cue.z/256-21,8,0xffe49d);
    }
    this.stage.canvas.dataset.guardianDeflectionOrbs=deflectionCues.map(cue=>cue.id).join(',');
    const guardAngle = g.guardHeading * Math.PI / 128;
    const guardTip = this.project(d.x / 256 + Math.cos(guardAngle)*34, d.y / 256 + Math.sin(guardAngle)*34);
    this.stage.canvas.dataset.guardianGuarding=String(guardianIsGuarding(s));
    if (guardianIsGuarding(s)) {
      this.polish.moveTo(foot.x,foot.y-28).lineTo(guardTip.x,guardTip.y-28).stroke({color:deflectionCues.length?0xffdf91:0xa0ded6,width:deflectionCues.length?4:2,alpha:.9});
      this.polish.circle(guardTip.x,guardTip.y-28,4+g.guard/25).stroke({color:0xffdf91,width:2});
    }
    const anchors=this.newAtlas.manifest?.frames[frame]?.anchors as Record<string,{x:number;y:number}> | undefined;
    const pivot=this.newAtlas.manifest?.frames[frame]?.pivot??{x:80,y:112};
    if(g.hp>0 && anchors?.weapon) {
      const socket = transformSpriteSocket(anchors.weapon, pivot, foot, { x: scale, y: scale });
      const weaponFrame=`new.object.${d.weapon}`;
      const weapon=this.image('mode.weapon',weaponFrame,this.actors,socket.x,socket.y);
      const meta=this.newAtlas.manifest?.frames[weaponFrame],grip=(meta?.anchors as Record<string,{x:number;y:number}> | undefined)?.grip;
      if(grip)weapon.pivot.set(grip.x-(meta?.trim?.x??0),grip.y-(meta?.trim?.y??0));
      weapon.scale.set(scale*1.35);weapon.zIndex=foot.y+.1;weapon.rotation=0;
      const attack=g.attack,active=attack?attack.elapsed-attack.timing.tell:-1;
      if ((d.weapon === 'cannon' || d.weapon === 'hook') && attack?.shapes.length) {
        const lane = attack.shapes[Math.floor(attack.shapes.length/2)];
        if (lane?.kind === 'lane') { const end=this.project(lane.endX/256,lane.endY/256);weapon.rotation=Math.atan2(end.y-socket.y,end.x-socket.x)-Math.PI/2; }
      }
      if (attack && active < 0) {
        const progress = Math.min(1, attack.elapsed / attack.timing.tell);
        const glow = d.weapon === 'cannon' ? 0xffcf7d : 0xf6bda1;
        this.polish.circle(socket.x,socket.y,3+progress*7).stroke({color:glow,width:1+progress*2,alpha:.7});
      }
      if (d.weapon === 'maul' && attack) {
        const diskTarget=attack.shapes.filter(shape=>shape.kind==='disk').find(shape=>active<shape.at+6);
        if (diskTarget?.kind === 'disk' && attack.locked) {
          const target=this.project(diskTarget.x/256,diskTarget.y/256);
          const contact=attack.timing.tell+diskTarget.at;
          const approach=Math.max(0,Math.min(1,(attack.elapsed-(contact-30))/30));
          weapon.position.set(socket.x+(target.x-socket.x)*approach,socket.y+(target.y-socket.y)*approach-(active<diskTarget.at?maulApproachLift(approach):0));
          weapon.zIndex=target.y+.1;
        }
        weapon.rotation = active < 0 ? -.65 : active < attack.timing.active ? .55 : 0;
        const disk=attack.shapes.filter(shape=>shape.kind==='disk').find(shape=>active>=shape.at&&active<shape.at+6);
        if (disk?.kind === 'disk') {
          const target=this.project(disk.x/256,disk.y/256);
          const impact=this.image('mode.maul-impact','new.object.impact',this.actors,target.x,target.y);impact.scale.set(1.4);impact.zIndex=target.y+.5;
          this.polish.ellipse(target.x,target.y,7,4).stroke({color:0xffdfaf,width:2});
        }
      }
      if(d.weapon==='hook' && attack?.shapes[0]?.kind==='lane' && active>=0 && active<attack.timing.active) {
        const lane=attack.shapes[0],t=active<24?(active+1)/24:(48-active)/24;
        const tip=this.project((lane.x+(lane.endX-lane.x)*t)/256,(lane.y+(lane.endY-lane.y)*t)/256);
        const n=Math.min(32,Math.ceil(Math.hypot(tip.x-socket.x,tip.y-socket.y)/6));
        for(let j=0;j<n;j++){const c=this.image(`mode.chain.${j}`,'new.object.chain',this.actors,socket.x+(tip.x-socket.x)*j/n,socket.y+(tip.y-socket.y)*j/n);c.rotation=Math.atan2(tip.y-socket.y,tip.x-socket.x);c.zIndex=foot.y+.08;}
        weapon.position.set(tip.x,tip.y);weapon.rotation=Math.atan2(tip.y-socket.y,tip.x-socket.x)-Math.PI/2;
      }
      if (anchors.crown) {
        const point = transformSpriteSocket(anchors.crown, pivot, foot, { x: scale, y: scale });
        const crown = this.image("mode.crown", "new.object.crown", this.actors, point.x, point.y);
        crown.scale.set(scale * .7);
        crown.zIndex = foot.y + .2;
      }
    }
    for(const c of g.cover) {
      const p=this.project(c.x/256,c.y/256),sprite=this.image(`mode.cover.${c.id}`,`new.object.${c.hp===3?'pillar':c.hp?'pillar-cracked':'pillar-rubble'}`,this.actors,p.x,p.y);
      sprite.zIndex=p.y; const edge=this.project((c.x+c.radius)/256,c.y/256); sprite.scale.set((edge.x-p.x)*2 / 38);
      if(c.hp) for(let n=0;n<3;n++) diamond(p.x+(n-1)*5,p.y-35,n<c.hp,0xd4bc9f);
    }
    for(const shot of g.projectiles) {
      const p=this.project(shot.x/256,shot.y/256),sprite=this.image(`mode.projectile.${shot.id}`,'new.object.boss-bolt',this.actors,p.x,p.y-7);sprite.zIndex=p.y+1;sprite.scale.set(1.25);
      this.polish.circle(p.x,p.y-7,shot.radius/256+1).stroke({color:0xffd09b,width:1,alpha:.8});
    }
    const attack=g.attack;
    if(attack) {
      const active=attack.elapsed-attack.timing.tell, tell=active<0, recover=active>=attack.timing.active;
      if(s.mode === 'practice' && !recover)for(const shape of attack.shapes) {
        if(!tell && (active<shape.at || active>=shape.at+(['slam','double-slam','proximity'].includes(attack.kind)?6:attack.timing.active)))continue;
        const color=tell?0xffcb78:0xff815e,alpha=tell?.12:.24;
        const point=(x:number,y:number)=>this.project(x/256,y/256);
        if(shape.kind==='disk'||shape.kind==='arc') {
          const start=shape.kind==='arc'?0:0,end=shape.kind==='arc'?Math.PI:Math.PI*2;
          const pts=Array.from({length:49},(_,i)=>{const a=start+(end-start)*i/48;return point(shape.x+Math.cos(a)*shape.radius,shape.y+Math.sin(a)*shape.radius);});
          if(shape.kind==='arc')for(let i=48;i>=0;i--){const a=start+(end-start)*i/48;pts.push(point(shape.x+Math.cos(a)*shape.innerRadius,shape.y+Math.sin(a)*shape.innerRadius));}
          this.marks.poly(pts.flatMap(p=>[p.x,p.y])).fill({color,alpha}).stroke({color,width:2});
        } else {
          const t=attack.kind==='hook'&&!tell?(active<24?(active+1)/24:(48-active)/24):1;
          const ex=shape.x+(shape.endX-shape.x)*t,ey=shape.y+(shape.endY-shape.y)*t;
          const dx=ex-shape.x,dy=ey-shape.y,n=Math.hypot(dx,dy)||1,rx=-dy/n*shape.radius,ry=dx/n*shape.radius;
          this.marks.poly([point(shape.x+rx,shape.y+ry),point(ex+rx,ey+ry),point(ex-rx,ey-ry),point(shape.x-rx,shape.y-ry)].flatMap(p=>[p.x,p.y])).fill({color,alpha}).stroke({color,width:1});
        }
      }
      const target=s.players.find(p=>p.id===attack.targetId);
      if(s.mode === 'practice' && tell&&target){
        const shape=attack.shapes[attack.kind==='double-slam'?0:Math.floor(attack.shapes.length/2)];
        const locked=attack.locked && shape ? shape.kind==='lane' ? {x:shape.endX,y:shape.endY} : {x:shape.x,y:shape.y} : target;
        const p=this.project(locked.x/256,locked.y/256);this.polish.ellipse(p.x,p.y,12,6).stroke({color:0xffce7f,width:2});const lock=this.text('mode.target',attack.locked?'LOCKED':'TARGET',p.x,p.y-22,8,0xffce7f);lock.visible=true;
      }
    }
    if(g.ballResetTicks){const p=this.project(0,26);this.marks.ellipse(p.x,p.y,17,8).stroke({color:0xc0efed,width:2});}
    this.stage.canvas.dataset.guardianGuard=String(g.guard);
    this.stage.canvas.dataset.guardianStagger=String(g.staggerUntil>s.tick);
    this.stage.canvas.dataset.guardianHp=String(g.hp);
    this.stage.canvas.dataset.guardianWeapon=d.weapon;
    this.stage.canvas.dataset.guardianPose=pose;
    this.stage.canvas.dataset.guardianFloorPreviews=String(s.mode==="practice" && !!g.attack);
    this.stage.canvas.dataset.guardianAttack=g.attack?.kind??'idle';
    this.stage.canvas.dataset.guardianHealth=s.players.map(p=>g.athletes[p.id].hp).join(',');
    this.stage.canvas.dataset.guardianCover=g.cover.map(c=>c.hp).join(',');
  }
  private animateStadium(tick: number, reduced: boolean) {
    const sample = (
      id: string,
      clip: string,
      x: number,
      y: number,
      phase: number,
      foreground = false,
      scale = 1,
    ) => {
      let cp = this.ambient.get(id);
      if (!cp) {
        cp = new ClipPlayer();
        cp.sprite.renderable = !this.diorama;
        this.ambient.set(id, cp);
        (foreground ? this.overlay : this.ground).addChild(cp.sprite);
      }
      cp.sample(this.getClip(clip), phase, clip);
      cp.sprite.position.set(x, y);
      cp.sprite.scale.set(scale);
    };
    // Match generated flames to the eight bowls in the registered static painting.
    // Baked flames are masked in arena.polished by the asset importer.
    const fires = [[60,43],[183,57],[267,59],[373,59],[458,57],[580,43],[27,343],[614,343]];
    if (!this.getClip("arena.fire").frames.length) return;
    for (const [i, p] of fires.entries())
      sample(`arena.fire.${i}`, "arena.fire", p[0], p[1],
        reduced ? 0 : ((tick + i * 5) % 48) / 48, i >= 6,
        i < 6 ? Math.min(0.8, (p[1] - 28) / 40) : 1);

  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stage.canvas.dataset.snowballFakes = "";
    this.stage.canvas.dataset.snowballLocal = "";
    this.fx.dispose();
    this.atlas.dispose();
    this.sportAtlas.dispose();
    this.ballAtlas.dispose();
    this.hockeyAtlas.dispose();
    this.hockeyCandidate?.dispose();
    this.hockeyCandidate = undefined;
    this.perimeter?.dispose();
    this.newAtlas.dispose();
    this.winter?.dispose();
    this.winter = undefined;
    this.winterAtlas.dispose();
    this.bannerAtlas.dispose();
    this.bannerSprites.clear();
    for (const node of [this.ground, this.actors, this.overlay, this.hud])
      node.destroy({ children: true });
    this.clips.clear();
    this.clipCache.clear();
    this.sprites.clear();
    this.labels.clear();
  }
}
