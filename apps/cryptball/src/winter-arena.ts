import { Container, Graphics, Sprite, type AtlasLoader } from "@onepage/game-runtime/pixi";
import { SNOW_COVER, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH, SNOWBALL_MAX_SHOTS } from "../sim/modes/snowball/spec";
import { VIEW, projectCourt } from "./projection";

const project = (x: number, y: number) => projectCourt(x, y, "snowball");
export const WINTER_SIDE_COLORS = [0x175875, 0x932f49] as const;
export const WINTER_ATHLETE_SCALE = .78;


export class WinterArena {
  readonly backdrop = new Container();
  readonly weather = new Graphics();
  private impacts: { x: number; y: number; lift: number; tick: number; depth: number }[] = [];
  private snowSplats: Sprite[] = [];

  constructor(private atlas: AtlasLoader, actors: Container) {
    const sky = new Graphics();
    const sunset = [0xa984d8, 0xc586c9, 0xee8f9d, 0xf6a48c];
    for (let y = 0; y < 116; y++) {
      const t = y / 116 * (sunset.length - 1);
      const a = sunset[Math.floor(t)], b = sunset[Math.ceil(t)], blend = t % 1;
      const color = [16, 8, 0].reduce((rgb, shift) =>
        rgb | (Math.round(((a >> shift) & 255) * (1 - blend) + ((b >> shift) & 255) * blend) << shift), 0);
      sky.rect(0, y, VIEW.width, 1).fill(color);
    }
    this.backdrop.addChild(sky);
    for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++)
      this.add(this.backdrop, "ground", 80 + 160 * col, 189 + row * 80);
    this.add(this.backdrop, "hills", 320, 122).scale.set(VIEW.width / 480, .84);

    for (const [x, y, size, scale] of [
      [24, 125, 3, 1.4], [69, 115, 2, .8], [91, 112, 1, .65], [174, 114, 1, .64],
      [210, 113, 2, .55], [255, 114, 1, .7], [310, 112, 2, .55], [353, 114, 1, .6],
      [540, 113, 1, .85], [574, 116, 3, .92], [624, 128, 3, 1.3],
    ])
      this.add(this.backdrop, `pine-${size}`, x, y).scale.set(scale);
    for (const frame of ["cabin", "cabin-lights"])
      this.add(this.backdrop, frame, 449, 130).scale.set(.53);
    for (const [x, y] of [[22, 224], [614, 247], [124, 330], [481, 353]])
      this.add(this.backdrop, "drift-1", x, y).scale.set(.86);

    const yard = new Graphics();
    this.backdrop.addChild(yard);
    const half = SNOW_HALF_LENGTH, flank = SNOW_HALF_WIDTH;
    const outline = [project(-half, -flank), project(half, -flank), project(half, flank), project(-half, flank)];
    const bounds = outline.flatMap(({ x, y }) => [x, y]);
    yard.poly(bounds).stroke({ color: 0x95a7bd, width: 5, alpha: .7 });
    yard.poly(bounds).stroke({ color: 0xe9f3fc, width: 3 });

    for (let x = -half + 15; x < half; x += 30) {
      const point = project(x, -flank);
      this.add(this.backdrop, "fence", point.x, point.y).scale.set(.78, .68);
    }
    for (const side of [-1, 1]) {
      for (const [index, y] of [-67, -37, -11, 27, 48, 75].entries()) {
        const point = project(side * (half + (index % 2 ? 15 : 10)), y);
        this.add(this.backdrop, index % 3 ? "pine-2" : "pine-3", point.x, point.y).scale.set(.63 + index % 3 * .12);
      }
      for (let section = 0; section < 8; section++) {
        const y = -flank + 2 * flank * section / 8;
        const a = project(side * half, y);
        const b = project(side * half, y + 2 * flank / 8);
        const rail = this.add(this.backdrop, "fence", (a.x + b.x) / 2, (a.y + b.y) / 2);
        // Shear the horizontal rail onto the receding edge, keeping posts upright.
        rail.scale.set(Math.hypot(b.x - a.x, b.y - a.y) / rail.texture.width, .64);
        rail.skew.y = Math.atan2(b.y - a.y, b.x - a.x);
      }
    }
    for (let x = -half + 9, segment = 0; x < half; x += 28, segment++) {
      const point = project(x, flank);
      const shrub = segment % 3 !== 0 && this.atlas.manifest?.frames["winter.shrub"];
      this.add(this.backdrop, shrub ? "shrub" : "fence", point.x, point.y + 5).scale.set(.7, shrub ? .68 : .55);
    }

    // Two rows of packed snow or logs give the solid footprint visible depth.
    for (const prop of SNOW_COVER) {
      const frontY = prop.y + prop.depth / 2, backY = prop.y - prop.depth / 2;
      const left = prop.x - prop.width / 2, right = prop.x + prop.width / 2;
      const base = project(prop.x, prop.y), front = project(prop.x, frontY);
      const halfWidth = (project(right, frontY).x - project(left, frontY).x) / 2;
      yard.ellipse(base.x, base.y + 1, halfWidth + 1, front.y - base.y + 1)
        .fill({ color: 0x677396, alpha: .22 });
      if (prop.kind === "pine") {
        const trunk = new Graphics();
        const leftX = project(left, frontY).x, rightX = project(right, frontY).x;
        trunk.roundRect(leftX, front.y - 13, rightX - leftX, 13, 2)
          .fill(0x66514d).stroke({ color: 0x463c42, width: 1 })
          .moveTo(front.x + 2, front.y - 10).lineTo(front.x + 1, front.y - 1)
          .stroke({ color: 0xb48d74, width: 1 });
        trunk.zIndex = front.y - .001;
        actors.addChild(trunk);
        this.coverSprites.push(trunk);
        const sprite = this.add(actors, "pine-1", front.x, front.y);
        sprite.scale.set(.8, prop.height / sprite.texture.height);
        sprite.zIndex = front.y;
        this.coverSprites.push(sprite);
        this.pines.push(sprite);
        continue;
      }
      for (const y of [backY + prop.depth * .35, frontY]) {
        const foot = project(prop.x, y);
        const sprite = this.add(actors, prop.kind, foot.x, foot.y + 1);
        sprite.scale.set((project(right, y).x - project(left, y).x) / sprite.texture.width);
        sprite.zIndex = foot.y;
        this.coverSprites.push(sprite);
      }
    }
    for (let i = 0; i < SNOWBALL_MAX_SHOTS * 2; i++) {
      const splash = this.add(actors, "splat-1", 0, 0);
      splash.visible = false;
      this.snowSplats.push(splash);
    }
  }

  private coverSprites: (Sprite | Graphics)[] = [];
  private pines: Sprite[] = [];

  fadePines(foot?: { x: number; y: number }) {
    for (const pine of this.pines) {
      const width = pine.texture.width * pine.scale.x;
      const height = pine.texture.height * pine.scale.y;
      pine.alpha = foot && Math.abs(foot.x - pine.x) < width / 2 + 12 &&
        foot.y <= pine.y && foot.y >= pine.y - height ? .3 : 1;
    }
  }

  private add(parent: Container, name: string, x: number, y: number) {
    const id = `winter.${name}`;
    const sprite = new Sprite(this.atlas.texture(id));
    const meta = this.atlas.manifest!.frames[id]!;
    sprite.pivot.set((meta.pivot?.x ?? 0) - (meta.trim?.x ?? 0), (meta.pivot?.y ?? 0) - (meta.trim?.y ?? 0));
    sprite.position.set(x, y);
    parent.addChild(sprite);
    return sprite;
  }

  show(visible: boolean) {
    this.backdrop.visible = this.weather.visible = visible;
    for (const prop of this.coverSprites) prop.visible = visible;
    if (!visible) this.clear();
  }

  clear() {
    this.impacts.length = 0;
    for (const sprite of this.snowSplats) sprite.visible = false;
    this.weather.clear();
  }

  impact(x: number, y: number, lift: number, tick: number, coverId?: string) {
    const point = project(x, y);
    const prop = SNOW_COVER.find(prop => prop.id === coverId);
    const depth = prop ? project(prop.x, prop.y + prop.depth / 2).y : point.y;
    this.impacts.push({ ...point, lift, tick, depth });
    if (this.impacts.length > this.snowSplats.length) this.impacts.shift();
  }

  render(tick: number, reducedMotion: boolean) {
    const g = this.weather;
    g.clear();
    if (!reducedMotion) {
      for (let i = 0; i < 42; i++) {
        const x = ((i * 138.7 + tick * (.23 + i % 4 * .12)) % VIEW.width + VIEW.width) % VIEW.width;
        const y = ((i * 91.3 + tick * (.4 + i % 5 * .13)) % VIEW.height + VIEW.height) % VIEW.height;
        g.rect(Math.floor(x), Math.floor(y), i % 6 ? 1 : 2, i % 6 ? 1 : 2)
          .fill({ color: 0xf5faff, alpha: .28 + i % 4 * .11 });
      }
    }
    this.impacts = this.impacts.filter(impact => tick - impact.tick >= 0 && tick - impact.tick < 18);
    for (const [i, sprite] of this.snowSplats.entries()) {
      const impact = this.impacts[i];
      sprite.visible = !!impact;
      if (!impact) continue;
      const age = tick - impact.tick;
      const frame = Math.min(4, Math.floor(age / 4) + 1);
      const id = `winter.splat-${reducedMotion ? 2 : frame}`;
      const meta = this.atlas.manifest!.frames[id]!;
      sprite.texture = this.atlas.texture(id);
      sprite.pivot.set(meta.width / 2, meta.height / 2);
      sprite.position.set(impact.x, impact.y - impact.lift);
      sprite.zIndex = impact.depth + 1;
      sprite.alpha = 1 - age / 18;
    }
  }
}
