import { STANDARD_CAMERA } from "@onepage/game-runtime-three/camera-basis";
import { Container, Graphics, Sprite, Texture, type AtlasFrame, type AtlasLoader } from "@onepage/game-runtime/pixi";
import { SNOW_TEAM_BALL_LIMIT } from "../sim/modes/crypt-dodge/spec";
import { SNOW_COVER, SNOWBALL_MAX_SHOTS } from "../sim/modes/snowball/spec";
import { VIEW, projectCourt, unprojectCourt } from "./projection";
import { TilingSprite } from "pixi.js";
import type { WinterContact } from "./snowball-visuals";
import { paintClassicBanks, paintClassicCrossing, paintClassicLamps } from "./winter-arena-art";
import type { ViewportRect } from "./viewport";

const project = (x: number, y: number) => projectCourt(x, y, "snowball");
export const WINTER_SIDE_COLORS = [0x175875, 0x932f49] as const;
export const WINTER_ATHLETE_SCALE = .82;
export const WINTER_TRAVERSE_DARK = 0x164e54;
export const WINTER_TRAVERSE_LIGHT = 0xaaf7d9;
const SNOWFLAKE_COUNT = 72;

type Foot = ReturnType<typeof project>;

type YardProp = (typeof SNOW_COVER)[number];
type YardFrame = AtlasFrame & {
  anchors: Record<string, Foot>;
  occlusion: readonly (readonly [x: number, y: number, width: number, height: number])[];
};

function coverFront(prop: YardProp) {
  return project(prop.x, prop.y + prop.depth / 2);
}

/** Sort rear contacts behind cover, and expose impacts on the visible faces. */
export function winterImpactDepth(x: number, y: number, coverId?: string) {
  const prop = SNOW_COVER.find(prop => prop.id === coverId);
  if (!prop) return project(x, y).y + 1;

  const behind = y < prop.y - prop.depth / 2;
  const hiddenCabinWall = prop.kind === "yard-cabin" && x < prop.x - prop.width / 2 &&
    y < prop.y + prop.depth / 2;
  return coverFront(prop).y + (behind || hiddenCabinWall ? -1 : 1);
}

export class WinterArena {
  readonly backdrop = new Container();
  readonly weather = new Container();
  private readonly sky = new Graphics();
  private readonly snow: TilingSprite;
  private readonly hills: TilingSprite;
  private scenery = { x: 0, y: 0, width: 0, height: 0 };
  private readonly flakes = Array.from({ length: SNOWFLAKE_COUNT }, (_, index) => {
    const near = index % 6 === 0;
    const flake = new Sprite(Texture.WHITE);
    flake.width = flake.height = near ? 2 : 1;
    flake.tint = near ? 0xf5faff : 0xe2f0ff;
    flake.alpha = near ? .67 : .55 + (index % 3) * .08;
    this.weather.addChild(flake);
    // Spread one flake per band on each axis, with offsets to break up the pattern.
    const column = (index * 13) % SNOWFLAKE_COUNT;
    const offsetX = .2 + ((index * 7) % 11) * .06;
    const offsetY = .2 + ((index * 5) % 13) * .05;
    return {
      flake,
      x: (column + offsetX) * (VIEW.width / SNOWFLAKE_COUNT),
      y: (index + offsetY) * (VIEW.height / SNOWFLAKE_COUNT),
      drift: 4 + (index % 4) * 2,
      fall: (near ? 38 : 19) + index % 7,
      near,
    };
  });
  private snowfallSeconds = 0;
  private snowfallActive = false;
  private readonly steam: Sprite[] = [];
  private chimney!: Foot;
  private readonly imprints = new Graphics();
  private readonly prints: (Foot & { tick: number; angle: number; dive: boolean })[] = [];
  private readonly steps = new Map<string, Foot & {
    tick: number; plant: number; running: boolean; diving: boolean; facing: number;
    airborneMove?: { ready: number; airborne: boolean };
  }>();
  private readonly sprays: (Foot & { tick: number; facing: number; size: number; centered?: boolean })[] = [];
  private readonly spraySprites: Sprite[] = [];
  private readonly impacts: (Foot & { lift: number; tick: number; depth: number; kind: WinterContact })[] = [];
  private snowSplats: Sprite[] = [];

  constructor(private atlas: AtlasLoader, actors: Container) {
    this.snow = new TilingSprite({ texture: atlas.texture("winter.ground") });
    this.hills = new TilingSprite({ texture: atlas.texture("winter.hills") });
    this.hills.tileScale.set(VIEW.width / 480, 0.84);
    this.backdrop.addChild(this.sky, this.snow, this.hills);
    this.cover({ x: 0, y: 0, width: VIEW.width, height: VIEW.height });

    const yard = new Graphics();
    const trailLights = new Graphics();
    this.backdrop.addChild(yard);
    paintClassicBanks(yard);
    paintClassicLamps(yard, trailLights);

    for (const [x, y, size, scale] of [
      [14, 135, 3, 1.24], [42, 129, 2, .78], [68, 123, 1, .56], [92, 121, 1, .64],
      [169, 123, 1, .55], [217, 122, 2, .58], [291, 121, 1, .53], [416, 122, 2, .61],
      [465, 121, 1, .55], [555, 123, 1, .63], [593, 130, 2, .91], [627, 137, 3, 1.18],
    ]) {
      const tree = this.add(this.backdrop, `pine-${size}`, x, y);
      tree.scale.set(scale);
      tree.tint = 0xd5c9e8;
    }

    const mound = SNOW_COVER.find(prop => prop.kind === "yard-mound")!;
    const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
    const door = this.groundMark(cabin, "door");
    this.tracks(yard, [
      [door.x, door.y + 5], [-38, -18], [-56, -6],
      [-77, 4], [-105, 17], [mound.x + 8, mound.y - mound.depth / 2 - 3],
    ]);
    this.tracks(yard, [
      [262, 14], [232, 19], [187, 29], [141, 40],
      [102, 49], [58, 58], [16, 57], [-28, 56], [-72, 58],
      [mound.x + 10, mound.y + mound.depth / 2 + 10],
    ], true);

    for (const [x, y, frame, scale, tint] of [
      [-299, -78, "woodland-balsam-fir", .66, 0xbeb5dc],
      [290, -75, "woodland-scots-pine", -.73, 0xc9c1e3],
      [314, -53, "woodland-balsam-fir", .73, 0xc3b9dd],
      [-270, -39, "woodland-birch", .83, 0xe7d9ed],
      [263, -19, "shrub", .65, 0xe4d8ef],
      [-292, -8, "woodland-scots-pine", 1, 0xe3d6ec],
      [278, 2, "woodland-scots-pine", .95, 0xe3d6ec],
      [-263, 19, "drift-1", .64, 0xe4d8ef],
      [280, 23, "shrub", .87, 0xd8cde8],
      [-279, 35, "woodland-balsam-fir", 1, 0xe2d8f0],
      [-274, 58, "shrub", -.75, 0xe4d8ef],
      [271, 66, "woodland-balsam-fir", 1, 0xe2d8f0],
      [268, 74, "drift-1", .88, 0xebe1f3],
    ] as const) {
      const point = project(x, y);
      const detail = this.add(this.backdrop, frame, point.x, point.y);
      detail.scale.set(scale, Math.abs(scale));
      detail.tint = tint;
    }
    for (const [x, y, size, shrub] of [
      [-268, 104, .55, true], [-235, 117, .72, false], [-177, 116, .8, false],
      [-113, 124, .49, true], [103, 119, .61, false], [163, 128, .63, true],
      [195, 117, .76, false], [281, 116, .68, true],
    ] as const) {
      const point = project(x, y);
      this.add(this.backdrop, shrub ? "shrub" : "drift-1", point.x, point.y).scale.set(size);
    }
    this.backdrop.addChild(trailLights);

    this.backdrop.addChild(this.imprints);
    for (const prop of SNOW_COVER) {
      const frontY = prop.y + prop.depth / 2;
      const left = prop.x - prop.width / 2, right = prop.x + prop.width / 2;
      const base = project(prop.x, prop.y), front = coverFront(prop);
      const width = project(right, frontY).x - project(left, frontY).x;
      const radius = front.y - base.y;
      const shadowY = base.y + 1;
      yard.ellipse(base.x + 1, shadowY + 1, width / 2 + 2, radius)
        .fill({ color: 0x767394, alpha: .13 });
      yard.ellipse(base.x, shadowY, width / 2, radius * .9)
        .fill({ color: 0x585c80, alpha: .19 });
      const art = new Container();
      art.position.set(front.x, front.y);
      art.label = prop.id;
      actors.addChild(art);
      const crossing = prop.kind === "yard-mound" || prop.kind === "yard-crib" || prop.kind === "yard-shed";
      let occlusion: YardFrame["occlusion"];
      if (crossing) {
        occlusion = paintClassicCrossing(art.addChild(new Graphics()), prop);
      } else {
        const frame = this.yardFrame(prop.kind);
        const sprite = this.add(art, prop.kind, 0, 0);
        if (prop.kind === "yard-birch") sprite.scale.y = .63;
        // Store both painted and atlas masks relative to the projected front foot.
        occlusion = frame.occlusion.map(([x, y, w, h]) => [
          x - frame.pivot!.x, (y - frame.pivot!.y) * sprite.scale.y, w, h * sprite.scale.y,
        ]);
        if (prop === cabin) {
          this.chimney = { x: art.x - sprite.pivot.x + 104, y: art.y - sprite.pivot.y + 5 };
          for (let i = 0; i < 3; i++) this.steam.push(this.add(this.backdrop, "steam-1", 0, 0));
        }
      }
      art.zIndex = front.y;
      const crossingShadow = crossing ? art.addChild(new Graphics()) : undefined;
      this.coverSprites.push({ art, prop, crossingShadow, occlusion });
    }
    for (let i = 0; i < 16; i++) {
      const spray = this.add(actors, "spray-1", 0, 0);
      spray.visible = false;
      this.spraySprites.push(spray);
    }
    for (let i = 0; i < Math.max(SNOWBALL_MAX_SHOTS, SNOW_TEAM_BALL_LIMIT) * 2; i++) {
      const splash = this.add(actors, "splat-1", 0, 0);
      splash.visible = false;
      this.snowSplats.push(splash);
    }
  }

  cover(view: ViewportRect) {
    const x = Math.min(0, Math.floor(view.x)), y = Math.min(0, Math.floor(view.y));
    const width = Math.max(VIEW.width, Math.ceil(view.x + view.width) + 1) - x;
    const height = Math.max(VIEW.height, Math.ceil(view.y + view.height) + 1) - y;
    const previous = this.scenery;
    if (x === previous.x && y === previous.y && width === previous.width && height === previous.height) return;
    this.scenery = { x, y, width, height };
    this.sky.clear().rect(x, y, width, -y).fill(0xa984d8);
    const sunset = [0xa984d8, 0xc586c9, 0xee8f9d, 0xf6a48c];
    for (let row = 0; row < 116; row++) {
      const t = row / 116 * (sunset.length - 1);
      const a = sunset[Math.floor(t)], b = sunset[Math.ceil(t)], blend = t % 1;
      const color = [16, 8, 0].reduce((rgb, shift) =>
        rgb | (Math.round(((a >> shift) & 255) * (1 - blend) + ((b >> shift) & 255) * blend) << shift), 0);
      this.sky.rect(x, row, width, 1).fill(color);
    }
    this.snow.position.set(x, 110);
    this.snow.tilePosition.x = -x;
    this.snow.width = width;
    this.snow.height = height + y - 110;
    // Trim the wrapped top row of the tile while preserving its treeline registration.
    this.hills.position.set(x, 122 - 85 * .84);
    this.hills.tilePosition.set(-x, -.84);
    this.hills.width = width;
    this.hills.height = 85 * .84;
    this.positionFlakes();
  }

  private coverSprites: {
    art: Container;
    prop: YardProp;
    crossingShadow?: Graphics;
    occlusion: YardFrame["occlusion"];
  }[] = [];

  private occludes({ art, occlusion }: (typeof this.coverSprites)[number], foot: Foot) {
    if (foot.y >= art.zIndex) return false;
    const x = foot.x - art.x, y = foot.y - art.y;
    return occlusion.some(([left, top, width, height]) =>
      x + 11 * WINTER_ATHLETE_SCALE > left && x - 11 * WINTER_ATHLETE_SCALE < left + width &&
      y > top && y - 44 * WINTER_ATHLETE_SCALE < top + height);
  }

  isCovered(foot: Foot, crossing?: string) {
    return this.coverSprites.some(cover => cover.art.label !== crossing && this.occludes(cover, foot));
  }

  fadeCover(local?: Foot, crossing?: string) {
    for (const cover of this.coverSprites)
      cover.art.alpha = local && cover.art.label !== crossing && this.occludes(cover, local) ? .31 : 1;
  }

  crossingDepth(foot: Foot, id: string) {
    const cover = this.coverSprites.find(entry => entry.art.label === id);
    return Math.max(foot.y, (cover?.art.zIndex ?? foot.y) + .03);
  }

  clearCrossingShadows() {
    for (const cover of this.coverSprites) cover.crossingShadow?.clear();
  }

  crossingShadow(foot: Foot, id: string, groundY: number) {
    const cover = this.coverSprites.find(entry => entry.art.label === id);
    if (!cover?.crossingShadow || Math.abs(groundY - cover.prop.y) >= cover.prop.depth / 2) return;
    const roof = cover.prop.height;
    const edge = Math.min(1, (cover.prop.depth / 2 - Math.abs(groundY - cover.prop.y)) / 4);
    cover.crossingShadow.ellipse(foot.x - cover.art.x, foot.y - cover.art.y - roof, 5, 1.7)
      .fill({ color: 0x3a4b69, alpha: .28 * edge });
  }

  private yardFrame(kind: YardProp["kind"]): YardFrame {
    return this.atlas.manifest!.frames[`winter.${kind}`]! as YardFrame;
  }

  private groundMark(prop: YardProp, name: string) {
    const frame = this.yardFrame(prop.kind);
    const mark = frame.anchors[name]!;
    const front = coverFront(prop);
    return unprojectCourt(front.x + mark.x - frame.pivot!.x, front.y + mark.y - frame.pivot!.y, "snowball");
  }

  private tracks(yard: Graphics, path: readonly (readonly [number, number])[], sled = false) {
    if (sled) {
      // Two faint runners arc from the sled to the foot of the shoveled mound.
      for (const offset of [-3, 3]) {
        const points = path.map(([x, y], i) => {
          const [ax, ay] = path[Math.max(0, i - 1)]!;
          const [bx, by] = path[Math.min(path.length - 1, i + 1)]!;
          const dx = bx - ax, dy = by - ay;
          const length = Math.hypot(dx, dy);
          return project(x - dy / length * offset, y + dx / length * offset);
        });
        yard.moveTo(points[0]!.x, points[0]!.y);
        for (const [i, point] of points.slice(1, -1).entries()) {
          const next = points[i + 2]!;
          yard.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
        }
        const end = points.at(-1)!;
        yard.lineTo(end.x, end.y).stroke({ color: 0x9393b6, width: 1, alpha: .36 });
      }
      return;
    }
    let stride = 5, step = 0;
    for (let i = 1; i < path.length; i++) {
      const [x, y] = path[i - 1]!, [nextX, nextY] = path[i]!;
      const length = Math.hypot(nextX - x, nextY - y);
      const dx = (nextX - x) / length, dy = (nextY - y) / length;
      for (; stride < length; stride += 7) {
        const side = step++ % 2 ? 1 : -1;
        const foot = project(x + dx * stride - side * dy * 2, y + dy * stride + side * dx * 2);
        yard.ellipse(foot.x, foot.y, 1.8, 1.15).fill({ color: 0x8b90b0, alpha: .38 });
        yard.ellipse(foot.x, foot.y + 1, 1.45, .65).fill({ color: 0xf2edf8, alpha: .62 });
      }
      stride -= length;
    }
  }

  private readonly currentFrames = new WeakMap<Sprite, string>();
  private frame(sprite: Sprite, id: string) {
    if (this.currentFrames.get(sprite) === id) return;
    this.currentFrames.set(sprite, id);
    const meta = this.atlas.manifest!.frames[id]!;
    sprite.texture = this.atlas.texture(id);
    sprite.pivot.set((meta.pivot?.x ?? 0) - (meta.trim?.x ?? 0), (meta.pivot?.y ?? 0) - (meta.trim?.y ?? 0));
  }

  private add(parent: Container, name: string, x: number, y: number) {
    const id = `winter.${name}`;
    const sprite = new Sprite();
    this.frame(sprite, id);
    sprite.position.set(x, y);
    parent.addChild(sprite);
    return sprite;
  }

  show(visible: boolean) {
    this.backdrop.visible = this.weather.visible = visible;
    for (const { art } of this.coverSprites) art.visible = visible;
    if (!visible) {
      this.clearImpacts();
      this.suspendWeather();
      this.snowfallSeconds = 0;
      this.positionFlakes();
    }
  }

  setDiorama(active: boolean) {
    if (this.backdrop.renderable === !active) return;
    this.backdrop.renderable = !active;
    this.weather.renderable = !active;
    for (const { art } of this.coverSprites) art.renderable = !active;
    this.clearTracks();
    if (!active) {
      this.positionFlakes();
      this.drawSteam();
    }
  }

  clearImpacts() {
    this.clearTracks();
    this.impacts.length = 0;
    for (const sprite of this.snowSplats) sprite.visible = false;
  }

  private clearTracks() {
    this.trackFrame = -1;
    this.steps.clear();
    this.prints.length = this.sprays.length = 0;
    this.imprints.clear();
    for (const sprite of this.spraySprites) sprite.visible = false;
  }

  step(id: string, foot: Foot, tick: number, stride: number, running: boolean, diving: boolean, visible: boolean,
    airborneMove?: { ready: number; airborne: boolean }, feetFirst = false) {
    if (!this.backdrop.renderable) return;
    if (!visible) {
      this.steps.delete(id);
      return;
    }
    const previous = this.steps.get(id);
    if (previous && tick === previous.tick) return;
    const plant = Math.floor(stride * 2);
    const dx = foot.x - (previous?.x ?? foot.x), dy = foot.y - (previous?.y ?? foot.y);
    const facing = Math.abs(dx) > .1 ? Math.sign(dx) : previous?.facing ?? 1;
    this.steps.set(id, { ...foot, plant, tick, running, diving, facing, airborneMove });
    if (!previous || tick < previous.tick || tick - previous.tick > 4) return;
    if (airborneMove || previous.airborneMove) {
      if (airborneMove && !airborneMove.airborne && previous.airborneMove?.airborne &&
          airborneMove.ready === previous.airborneMove.ready) {
        this.sprays.push({ ...foot, facing, tick, size: .72, centered: true });
        if (this.sprays.length > this.spraySprites.length) this.sprays.shift();
      }
      return;
    }
    const travel = Math.hypot(dx, dy);
    if (travel > (diving ? 9 : 3) * (tick - previous.tick)) return;
    const landing = previous.diving && !diving;
    const skidSpray = feetFirst && diving && travel >= .35 && tick % 5 < tick - previous.tick;
    if (skidSpray || landing || diving && !previous.diving || previous.running && !running && !diving) {
      this.sprays.push({ ...foot, facing: skidSpray ? facing : previous.facing, tick,
        size: landing ? 1.15 : skidSpray ? .7 : diving ? .9 : .62 });
      if (this.sprays.length > this.spraySprites.length) this.sprays.shift();
    }
    if (travel < .35 || !(diving || running && previous.plant !== plant)) return;
    const side = diving ? 0 : plant % 2 ? 2 : -2;
    this.prints.push({ x: foot.x - dy * side / travel, y: foot.y + dx * side / travel,
      angle: Math.atan2(dy, dx), tick, dive: diving });
    if (this.prints.length > 96) this.prints.shift();
  }

  private trackFrame = -1;
  private drawTracks(tick: number) {
    // Fading marks only need 30 Hz, independent of the display refresh rate.
    const frame = Math.floor(tick / 2);
    if (frame !== this.trackFrame) {
      this.trackFrame = frame;
      this.drawPrints(tick);
    }
    this.drawSpray(tick);
  }

  private drawPrints(tick: number) {
    const g = this.imprints.clear();
    while (this.prints.length && tick - this.prints[0].tick > 90) this.prints.shift();
    for (const mark of this.prints) {
      const fade = Math.min(1, (90 - tick + mark.tick) / 45);
      const length = mark.dive ? 4 : 1.7;
      const dx = Math.cos(mark.angle) * length, dy = Math.sin(mark.angle) * length;
      const width = mark.dive ? 6 : 2.5;
      g.moveTo(mark.x - dx, mark.y - dy + 1).lineTo(mark.x + dx, mark.y + dy + 1)
        .stroke({ width, cap: "round", color: 0xf9fdff, alpha: .45 * fade });
      g.moveTo(mark.x - dx, mark.y - dy).lineTo(mark.x + dx, mark.y + dy)
        .stroke({ width, cap: "round", color: 0x6d769a, alpha: (mark.dive ? .13 : .32) * fade });
    }
  }

  private drawSpray(tick: number) {
    while (this.sprays.length && tick - this.sprays[0].tick >= 14) this.sprays.shift();
    for (const [i, sprite] of this.spraySprites.entries()) {
      const spray = this.sprays[i];
      sprite.visible = !!spray;
      if (!spray) continue;
      const t = Math.max(0, tick - spray.tick) / 14;
      this.frame(sprite, `winter.spray-${1 + Math.floor(t * 4)}`);
      const travel = spray.centered ? 0 : (7 + 4 * t) * spray.size;
      sprite.position.set(spray.x - spray.facing * travel, spray.y - 6 * spray.size);
      sprite.scale.set(spray.size * spray.facing, spray.size);
      sprite.zIndex = spray.y + .02;
      sprite.alpha = 1 - t * .72;
    }
  }

  get weatherSeconds() { return this.snowfallSeconds; }

  suspendWeather() {
    this.snowfallActive = false;
  }

  private positionFlakes() {
    const t = this.snowfallSeconds;
    for (const { flake, x, y, drift, fall, near } of this.flakes) {
      const area = this.scenery;
      const sway = (near ? 7 : 3) * Math.sin(t * 1.3 + y * .17);
      flake.position.set(
        area.x + Math.floor((x * area.width / VIEW.width + t * drift + sway + area.width) % area.width),
        area.y + Math.floor((y * area.height / VIEW.height + this.snowfallSeconds * fall) % area.height),
      );
      // Keep the fighting lane quiet. Flakes stand out against the tree line.
      const lane = flake.y > 125 && flake.y < 310 && flake.x > 60 && flake.x < 580;
      flake.alpha = lane ? (near ? .52 : .36) : (near ? .91 : .72);
    }
  }

  impact(x: number, y: number, lift: number, tick: number, coverId?: string, kind: WinterContact = "powder") {
    const point = project(x, y);
    const depth = winterImpactDepth(x, y, coverId);
    this.impacts.push({ ...point, lift, tick, depth, kind });
    if (this.impacts.length > this.snowSplats.length) this.impacts.shift();
  }

  render(tick: number, reducedMotion: boolean, weatherDelta: number, weatherActive: boolean, basis = STANDARD_CAMERA) {
    this.weather.visible = this.backdrop.visible && !reducedMotion;
    const active = this.weather.visible && weatherActive;
    if (active && this.snowfallActive && weatherDelta > 0) {
      this.snowfallSeconds += Math.min(weatherDelta, 50) / 1000;
      if (this.weather.renderable) this.positionFlakes();
    }
    this.snowfallActive = active;
    if (this.backdrop.renderable) {
      this.drawSteam();
      if (reducedMotion) this.clearTracks();
      else this.drawTracks(tick);
    }
    while (this.impacts.length && tick - this.impacts[0].tick >= 18) this.impacts.shift();
    for (const [i, sprite] of this.snowSplats.entries()) {
      const impact = this.impacts[i];
      sprite.visible = !!impact;
      if (!impact) continue;
      const age = Math.max(0, tick - impact.tick);
      const frame = Math.min(4, Math.floor(age / 4) + 1);
      const fx = impact.kind === "wood" ? "chip" : impact.kind === "powder" ? "splat" : "burst";
      const id = `winter.${fx}-${reducedMotion ? 2 : frame}`;
      sprite.scale.set(impact.kind === "out" ? 1.52 : impact.kind === "hit" ? 1.1 : impact.kind === "deflection" ? .78 : 1);
      sprite.tint = impact.kind === "deflection" ? 0x52d6ff : impact.kind === "out" ? 0xffdf9a : 0xffffff;
      this.frame(sprite, id);
      const point = basis.project(impact.x, impact.y, impact.lift);
      sprite.position.set(point.x, point.y);
      sprite.zIndex = basis.standard ? impact.depth : basis.viewDepth(impact.x, impact.y, impact.lift);
      sprite.alpha = reducedMotion ? .84 : Math.min(1, (18 - age) / 10);
    }
  }

  private drawSteam() {
    for (const [i, puff] of this.steam.entries()) {
      puff.visible = this.weather.visible;
      if (!puff.visible) continue;
      const t = (this.snowfallSeconds / 3.8 + i / this.steam.length) % 1;
      this.frame(puff, `winter.steam-${1 + Math.floor(t * 4)}`);
      puff.position.set(Math.round(this.chimney.x + t * t * 19), Math.round(this.chimney.y - 3 - t * 29));
      puff.scale.set(.5 + .68 * t);
      puff.alpha = .6 * Math.sin(t * Math.PI);
    }
  }
}
