import { Container, Graphics, Sprite, type AtlasLoader } from "@onepage/game-runtime/pixi";
import { SNOW_COVER, SNOW_HALF_LENGTH, SNOW_HALF_WIDTH, SNOWBALL_MAX_SHOTS } from "../sim/modes/snowball/spec";
import { VIEW, projectCourt } from "./projection";

const project = (x: number, y: number) => projectCourt(x, y, "snowball");
export const WINTER_SIDE_COLORS = [0x175875, 0x932f49] as const;
export const WINTER_ATHLETE_SCALE = .78;

type Foot = ReturnType<typeof project>;

type YardProp = (typeof SNOW_COVER)[number];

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
      [20, 124, 3, 1.24], [61, 115, 2, .78], [79, 114, 1, .56],
      [151, 114, 1, .53], [192, 116, 3, .66], [216, 113, 2, .49],
      [268, 114, 1, .58], [306, 113, 2, .55], [338, 115, 1, .59],
      [425, 114, 2, .6], [458, 116, 3, .73], [481, 115, 1, .51],
      [549, 113, 1, .61], [591, 119, 2, .92], [628, 127, 3, 1.21],
    ]) {
      const tree = this.add(this.backdrop, `pine-${size}`, x, y);
      tree.scale.set(scale);
      tree.tint = 0xd5c9e8;
    }

    const yard = new Graphics();
    this.backdrop.addChild(yard);
    const half = SNOW_HALF_LENGTH, flank = SNOW_HALF_WIDTH;
    const outline = [project(-half, -flank), project(half, -flank), project(half, flank), project(-half, flank)];
    const bounds = outline.flatMap(({ x, y }) => [x, y]);
    yard.poly(bounds).stroke({ color: 0x8195b1, width: 5, alpha: .55 });
    yard.poly(bounds).stroke({ color: 0xe9f3fc, width: 3, alpha: .93 });

    const mound = SNOW_COVER.find(prop => prop.kind === "yard-mound")!;
    const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
    const crib = SNOW_COVER.find(prop => prop.kind === "yard-crib")!;
    this.tracks(yard, [
      [cabin.x + 7, cabin.y + cabin.depth / 2 + 5], [-15, -18], [-31, -8],
      [-52, 3], [-82, 9], [mound.x + 6, mound.y - mound.depth / 2 - 3],
    ]);
    this.tracks(yard, [
      [crib.x + crib.width / 2 + 3, crib.y + crib.depth / 4], [149, -16], [147, 5], [128, 24],
      [102, 39], [71, 53], [28, 54], [-19, 50], [-63, 53], [-106, 57], [-141, 52],
    ], true);

    for (let x = -half + 15; x < half; x += 30) {
      const point = project(x, -flank);
      const rail = this.add(this.backdrop, "fence", point.x, point.y);
      rail.scale.set(.78, .68);
      rail.tint = 0xe1d4e8;
    }
    for (const [x, y, frame, scale, mirrored] of [
      [-270, -59, "yard-birch", .74, false], [-281, -36, "pine-2", .44, false],
      [-273, 16, "yard-spruce", .69, true], [-263, 57, "shrub", .75, false],
      [271, -64, "yard-spruce", .8, false], [290, -40, "pine-1", .72, false],
      [273, 0, "shrub", .86, false], [276, 24, "yard-birch", .61, true],
      [275, 68, "drift-1", .88, false],
    ] as const) {
      const point = project(x, y);
      const detail = this.add(this.backdrop, frame, point.x, point.y);
      detail.scale.set(mirrored ? -scale : scale, scale);
      detail.tint = 0xe4d8ef;
    }
    for (const side of [-1, 1]) {
      for (let section = 0; section < 8; section++) {
        const y = -flank + 2 * flank * section / 8;
        const a = project(side * half, y);
        const b = project(side * half, y + 2 * flank / 8);
        const rail = this.add(this.backdrop, "fence", (a.x + b.x) / 2, (a.y + b.y) / 2);
        // Shear the rail onto the receding edge, keeping the posts upright.
        rail.scale.set(Math.hypot(b.x - a.x, b.y - a.y) / rail.texture.width, .56);
        rail.skew.y = Math.atan2(b.y - a.y, b.x - a.x);
        rail.tint = 0xe7dcf1;
      }
    }
    // The low front rail carries the perceived boundary through the gaps between shrubs.
    const frontSections = 16;
    for (let section = 0; section < frontSections; section++) {
      const x = -half + (section + .5) * 2 * half / frontSections;
      const point = project(x, flank);
      const rail = this.add(this.backdrop, "fence", point.x, point.y + 5);
      rail.scale.set((VIEW.nearRight - VIEW.nearLeft) / (frontSections * rail.texture.width) + .01, .5);
      rail.tint = 0xecdae8;
    }
    for (const [x, y, size, shrub] of [
      [-224, 89, .67, true], [-204, 89, .52, true], [-128, 98, .64, false],
      [-49, 88, .58, true], [-25, 89, .73, true],
      [123, 88, .67, true], [150, 89, .62, true], [208, 100, .84, false],
    ] as const) {
      const point = project(x, y);
      this.add(this.backdrop, shrub ? "shrub" : "drift-1", point.x, point.y).scale.set(size);
    }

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
      const sprite = this.add(actors, prop.kind, front.x, front.y);
      sprite.label = prop.id;
      sprite.zIndex = front.y;
      this.coverSprites.push(sprite);
    }
    for (let i = 0; i < SNOWBALL_MAX_SHOTS * 2; i++) {
      const splash = this.add(actors, "splat-1", 0, 0);
      splash.visible = false;
      this.snowSplats.push(splash);
    }
  }

  private coverSprites: Sprite[] = [];

  fadeCover(local?: Foot) {
    for (const sprite of this.coverSprites) {
      const left = sprite.x - sprite.pivot.x * sprite.scale.x;
      const right = left + sprite.texture.width * sprite.scale.x;
      const top = sprite.y - sprite.pivot.y * sprite.scale.y;
      const obscured = local && local.y < sprite.zIndex && local.y >= top + 5 &&
        local.x + 6 > left && local.x - 6 < right;
      sprite.alpha = obscured ? .31 : 1;
    }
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
    const depth = winterImpactDepth(x, y, coverId);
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
      sprite.zIndex = impact.depth;
      sprite.alpha = 1 - age / 18;
    }
  }
}
