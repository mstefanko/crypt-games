import { Container, Graphics, Texture } from "@onepage/game-runtime/pixi";
import { ImageSource, MeshSimple } from "pixi.js";
import type { CompiledSnowballMap, SnowballCover } from "../sim/modes/snowball/maps";
import { timberGround } from "../sim/modes/snowball/terrain";
import { FIXED } from "../sim/rules";
import { projectCourt } from "./projection";
import { snowballCoverFootprint, snowballOpeningFootprint } from "./snowball-map-view";
import { lodgeAsset, lodgeCoverType, lodgeLayout, timberCoverType, villageProjection } from "./snowball-lodge-layout";
import { paintTimberCover, type TimberVertex } from "./snowball-lodge-timber";

type Point = { x: number; y: number };
type Corner = readonly [x: number, y: number, lift: number];
const swatches = ["plaster", "wood", "tiles", "brick"] as const;
type Swatch = typeof swatches[number];
type Occlusion = readonly (readonly [number, number, number, number])[];

function graphics(parent: Container) {
  const result = parent.addChild(new Graphics());
  result.context.batchMode = "batch";
  return result;
}

export function classicTimberFace(g: Graphics, project: ReturnType<typeof villageProjection>,
  vertices: readonly TimberVertex[], color: number, origin: Point = { x: 0, y: 0 }, cull = false) {
  const projected = vertices.map(([x, y, lift]) => project(x, y, lift));
  if (cull && projected.reduce((area, a, i) => {
    const b = projected[(i + 1) % projected.length]!;
    return area + a.x * b.y - a.y * b.x;
  }, 0) <= 0) return;
  g.poly(projected.flatMap(p => [p.x - origin.x, p.y - origin.y])).fill(color);
}

export function shadeClassicTimberSnow(g: Graphics, map: CompiledSnowballMap, project: ReturnType<typeof villageProjection>) {
  const { halfLength, halfWidth, cornerCut } = map.bounds;
  const east = halfLength / FIXED, south = halfWidth / FIXED, cut = cornerCut / FIXED;
  const edge = (y: number) => east - Math.max(0, Math.abs(y) - (south - cut));
  const rows = [-south];
  for (let y = -south + cut; y < south - cut; y += 16) rows.push(y);
  rows.push(south - cut, south);
  const columns = Math.ceil(east * 2 / 28);
  for (let row = 1; row < rows.length; row++) {
    const rear = rows[row - 1]!, front = rows[row]!;
    const y = (rear + front) / 2;
    for (let i = 0; i < columns; i++) {
      const left = 2 * i / columns - 1, right = 2 * (i + 1) / columns - 1;
      const x = (left + right) * edge(y) / 2;
      const height = timberGround(x, y);
      if (height === 0) continue;
      const slopeSouth = (timberGround(x, rear) - timberGround(x, front)) / (front - rear);
      const slopeEast = (timberGround(x + 8, y) - timberGround(x - 8, y)) / 16;
      const alpha = Math.max(0, height * .007 + slopeSouth * .52 + slopeEast * .58);
      const points = [
        project(left * edge(rear), rear), project(right * edge(rear), rear),
        project(right * edge(front), front), project(left * edge(front), front),
      ];
      g.poly(points.flatMap(p => [p.x, p.y])).fill({ color: 0x8199bc, alpha });
    }
  }
}

const woodUv = new Float32Array([.04, .33, .93, .33, .93, .54, .04, .54]);
const fullUv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);

export class ClassicLodgeArt {
  private readonly controller = new AbortController();
  private readonly meshes: { mesh: MeshSimple; swatch: Swatch }[] = [];
  private readonly textures: Texture[] = [];
  private load?: Promise<string>;
  private readonly project: ReturnType<typeof villageProjection>;
  private readonly layout: NonNullable<ReturnType<typeof lodgeLayout>>;

  constructor(private readonly map: CompiledSnowballMap, ground: Container) {
    this.project = villageProjection(map);
    this.layout = lodgeLayout(map)!;
    this.paintFloor(ground);
  }

  ready() {
    return this.load ??= this.loadSwatches();
  }

  private async loadSwatches() {
    const { signal } = this.controller;
    try {
      const urls: Partial<Record<Swatch, string>> = await (await lodgeAsset("classic.json", signal)).json();
      const byName = new Map<Swatch, Texture>();
      const results = await Promise.allSettled(swatches.map(async name => {
        const url = urls[name];
        if (typeof url !== "string" || !/^mobile\/textures\/sRGB-[a-f0-9]+\.webp$/.test(url))
          throw Error(`Missing Classic Lodge swatch ${name}`);
        const bitmap = await createImageBitmap(await (await lodgeAsset(url, signal)).blob());
        try {
          signal.throwIfAborted();
          const texture = new Texture({ source: new ImageSource({ resource: bitmap }) });
          this.textures.push(texture);
          byName.set(name, texture);
        } catch (error) {
          bitmap.close();
          throw error;
        }
      }));
      signal.throwIfAborted();
      for (const { mesh, swatch } of this.meshes) mesh.texture = byName.get(swatch) ?? Texture.WHITE;
      return results.every(result => result.status === "fulfilled") ? "ready" : "fallback";
    } catch {
      return signal.aborted ? "aborted" : "fallback";
    }
  }

  dispose() {
    this.controller.abort();
    for (const { mesh } of this.meshes) {
      const { geometry } = mesh;
      mesh.destroy();
      geometry.destroy();
    }
    for (const texture of this.textures) {
      const bitmap = texture.source.resource as ImageBitmap;
      texture.destroy(true);
      bitmap.close();
    }
  }

  private face(parent: Container, origin: Point, corners: readonly Corner[], tint: number, swatch: Swatch) {
    const mesh = parent.addChild(new MeshSimple({
      texture: Texture.WHITE,
      vertices: new Float32Array(corners.flatMap(([x, y, h]) => {
        const p = this.project(x, y, h);
        return [p.x - origin.x, p.y - origin.y];
      })),
      uvs: swatch === "wood" ? woodUv : fullUv,
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    }));
    mesh.autoUpdate = false;
    mesh.tint = tint;
    this.meshes.push({ mesh, swatch });
  }

  private plank(parent: Container, color: number, x0: number, y0: number, x1: number, y1: number, h = 0) {
    this.face(parent, { x: 0, y: 0 }, [[x0, y0, h], [x1, y0, h], [x1, y1, h], [x0, y1, h]], color, "wood");
  }

  private paintFloor(parent: Container) {
    const { west, east, north, south } = this.layout.interior;
    const floor = graphics(parent);
    const outline = [[west, north], [east, north], [east, south], [west, south]]
      .flatMap(([x, y]) => {
        const point = this.project(x!, y!);
        return [point.x, point.y];
      });
    floor.poly(outline).fill(0x573b3b);
    const rows = Math.ceil((south - north) / 6);
    for (let i = 0; i < rows; i++) {
      const top = north + i * (south - north) / rows;
      const bottom = north + (i + 1) * (south - north) / rows;
      const seam = west + (east - west) * (.31 + ((i * 7) % 9) * .048);
      const tint = [0xc39483, 0xb6877b, 0xbe9b88, 0xaa7d71][i % 4]!;
      this.plank(parent, tint, west, top, seam - .18, bottom - .24);
      this.plank(parent, tint, seam + .18, top, east, bottom - .24);
    }
    const light = graphics(parent);
    for (const opening of this.layout.openings) {
      const threshold = snowballOpeningFootprint(opening);
      light.poly(threshold.flatMap(({ x, y }) => {
        const p = this.project(x, y);
        return [p.x, p.y];
      })).fill(0xd8b599).stroke({ color: 0x4d4a60, width: 1.25 });
      const x = opening.center.x / FIXED, y = opening.center.y / FIXED;
      const half = opening.width / FIXED / 2;
      for (const side of [-1, 1]) {
        const dx = opening.outward.y * (half - 2) * side;
        const dy = opening.outward.x * (half - 2) * side;
        const p = this.project(x + dx, y + dy);
        light.ellipse(p.x, p.y, 4, 2).fill(0xffcc84).stroke({ color: 0x805640, width: .8 });
      }
    }
  }

  cover(parent: Container, prop: SnowballCover, origin: Point, crossing: boolean) {
    const style = lodgeCoverType(prop);
    const timber = timberCoverType(prop);
    const floor = snowballCoverFootprint(prop);
    const rearWall = prop.id === "lodge/north" || prop.id === "lodge/east";
    const height = rearWall ? Math.max(52, prop.height) : prop.height;
    const top = floor.map(({ x, y }) => this.project(x, y, height));
    const shadow = graphics(parent);
    const polygon = (shape: readonly Point[]) => shape.flatMap(p => [p.x - origin.x, p.y - origin.y]);
    const corners = floor.map(({ x, y }): Corner => [x, y, height]);
    const base = floor.map(({ x, y }): Corner => [x, y, 0]);
    const face = (i: number, tint: number, texture: Swatch) => {
      const next = (i + 1) % 4;
      this.face(parent, origin, [corners[i]!, corners[next]!, base[next]!, base[i]!], tint, texture);
    };
    const foot = floor.map(({ x, y }) => this.project(x, y));
    shadow.poly(polygon(foot.map(({ x, y }) => ({ x: x + 3, y: y + 2 })))).fill({ color: 0x3e426a, alpha: .24 });
    if (style !== "wall" && style !== "stove") shadow.poly(polygon(foot)).fill(0xb7c4de);
    const side = prop.x < 0 ? 1 : 3;
    if (style === "wall" || style === "stove") {
      const swatch = style === "wall" ? "plaster" : "brick";
      const shade = style === "wall" ? 0xd9c9be : 0x716878;
      face(side, shade, swatch);
      face(2, shade, swatch);
      this.face(parent, origin, corners, 0xa097ae, style === "wall" ? "wood" : "brick");
    } else if (!timber && style !== "snow" && style !== "trunk" && style !== "sled") {
      face(side, 0x928091, "wood");
      face(2, 0xb38c82, "wood");
      this.face(parent, origin, corners, 0xbea5b6, "wood");
    }
    const g = graphics(parent);
    if (timber) {
      paintTimberCover(prop, (vertices, color) => classicTimberFace(g, this.project, vertices, color, origin, true));
    } else if (style === "wall") {
      const a = prop.width > prop.depth ? floor[3]! : floor[1]!;
      const b = floor[2]!;
      const line = (t: number, lift: number) => this.project(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, lift);
      const rail = (lift: number, width: number, color: number) => {
        const p = line(0, lift), q = line(1, lift);
        g.moveTo(p.x - origin.x, p.y - origin.y).lineTo(q.x - origin.x, q.y - origin.y).stroke({ width, color });
      };
      rail(.8, 2.8, 0x5e3e49);
      rail(height - .9, 3.1, 0x78504c);
      const spans = Math.max(1, Math.ceil(Math.max(prop.width, prop.depth) / 31));
      for (let i = 0; i <= spans; i++) {
        const t = Math.min(.996, Math.max(.004, i / spans));
        const p = line(t, 0), q = line(t, height);
        g.moveTo(p.x - origin.x, p.y - origin.y).lineTo(q.x - origin.x, q.y - origin.y)
          .stroke({ width: 2.8, color: 0x63434c });
      }
    } else if (style === "stove") {
      const p = this.project(prop.x, prop.y + prop.depth / 2, 12);
      const x = p.x - origin.x, y = p.y - origin.y;
      g.roundRect(x - 7, y - 5, 14, 10, 2).fill(0x343241).stroke({ color: 0xc29676, width: 1.2 });
      g.roundRect(x - 4.4, y - 2.5, 8.8, 5, 1).fill(0xf4a659);
      g.ellipse(x, y + 2.5, 16, 9).fill({ color: 0xffb35c, alpha: .13 });
    } else if (style === "sled") {
      const plank = (x0: number, x1: number, y0: number, y1: number, h: number, tint: number) => {
        this.face(parent, origin, [[x0, y0, h], [x1, y0, h], [x1, y1, h], [x0, y1, h]], tint, "wood");
      };
      const left = prop.x - prop.width * .5, right = prop.x + prop.width * .5;
      for (const sign of [-1, 1]) {
        const y = prop.y + prop.depth * .37 * sign;
        const a = this.project(left, y, 2), b = this.project(right - 4, y, 2), c = this.project(right, y, 5);
        g.moveTo(a.x - origin.x, a.y - origin.y).lineTo(b.x - origin.x, b.y - origin.y)
          .lineTo(c.x - origin.x, c.y - origin.y).stroke({ color: 0x654656, width: 3.5 });
        for (const x of [left + 6, right - 8]) {
          const bottom = this.project(x, y, 2), high = this.project(x, y, prop.height - 1);
          g.moveTo(bottom.x - origin.x, bottom.y - origin.y).lineTo(high.x - origin.x, high.y - origin.y)
            .stroke({ color: 0x965f53, width: 3.3 });
        }
      }
      const row = prop.depth * .74 / 5;
      for (let i = 0; i < 5; i++) {
        const y = prop.y + (i - 2.5) * row;
        plank(left + 2, right - 2, y, y + row - .43, prop.height, i % 2 ? 0xd6aa89 : 0xc4957a);
      }
    } else if (style === "trunk") {
      for (const sign of [-1, 1]) {
        const y = prop.y + sign * prop.depth * .23;
        const base = this.project(prop.x, y);
        const cap = base.y - height * (sign === -1 ? 1 : .88) - origin.y;
        const x = base.x - origin.x, bottom = base.y - origin.y;
        const radius = (foot[2]!.x - foot[3]!.x) * .46;
        const depth = prop.depth * .15;
        g.roundRect(x - radius, cap, radius * 2, bottom - cap + depth, radius * .28).fill(0x795c5d);
        for (let i = -2; i <= 2; i++) {
          const groove = x + i * radius * .34;
          g.moveTo(groove, cap + 3).lineTo(groove - 1.1, bottom + depth * .46)
            .stroke({ color: i % 2 === 0 ? 0x9e7c6a : 0x624c58, width: 1.3 });
        }
        g.ellipse(x, cap, radius, depth).fill(0xd9b298).stroke({ color: 0x694d57, width: 1.3 });
        for (const r of [.36, .67]) g.ellipse(x, cap, radius * r, depth * r).stroke({ color: 0xa57563, width: .72 });
      }
    } else if (style === "snow") {
      const p = this.project(prop.x, prop.y);
      const r = Math.max(6, (foot[2]!.x - foot[3]!.x) / 2), d = Math.max(2, (foot[2]!.y - foot[1]!.y) / 2);
      const x = p.x - origin.x, y = p.y - origin.y;
      g.ellipse(x, y - 3, r, d + 3).fill(0x9faacc);
      g.ellipse(x - r * .02, y - height * .49, r * .9, d + height * .32).fill(0xc9cee9);
      g.ellipse(x + r * .06, y - height * .64, r * .74, d + height * .24).fill(0xefedf8);
    } else if (style === "screen") {
      for (let i = 1; i < 8; i++) {
        const f = floor[1]!, b = floor[2]!;
        const y = f.y + (b.y - f.y) * i / 8;
        const a = this.project(f.x, y), z = this.project(f.x, y, height);
        g.moveTo(a.x - origin.x, a.y - origin.y).lineTo(z.x - origin.x, z.y - origin.y)
          .stroke({ color: 0x5b454d, width: 1 });
      }
      g.poly(polygon(top)).fill({ color: 0xdde3f1, alpha: .64 });
    } else {
      for (let lift = 5; lift < height; lift += 7) {
        const a = this.project(floor[3]!.x, floor[3]!.y, lift);
        const b = this.project(floor[2]!.x, floor[2]!.y, lift);
        g.moveTo(a.x - origin.x, a.y - origin.y).lineTo(b.x - origin.x, b.y - origin.y)
          .stroke({ color: 0x5f4349, width: 1.1 });
      }
      const count = 3;
      const across = prop.width > prop.depth;
      for (let row = 0; row < count; row++) {
        for (let i = 0; i < 3; i++) {
          const step = (i - 1) / 3;
          const x = across ? prop.x - prop.width / 2 : prop.x + prop.width * step;
          const y = across ? prop.y + prop.depth * step : prop.y + prop.depth / 2;
          const p = this.project(x, y, (row + .47) * height / count);
          const r = Math.min(prop.width, prop.depth, height) * .105;
          g.ellipse(p.x - origin.x, p.y - origin.y, r, r * .91).fill(0xba9071)
            .stroke({ color: 0x6c4f54, width: .6 });
          g.ellipse(p.x - origin.x, p.y - origin.y, r * .57, r * .49).stroke({ color: 0x876156, width: .56 });
        }
      }
      g.poly(polygon(top)).fill({ color: 0xdde3f1, alpha: .57 });
    }
    if (crossing) {
      const band = prop.height + .25;
      const a = this.project(prop.x, prop.y - prop.depth * .38, band);
      const b = this.project(prop.x, prop.y + prop.depth * .38, band);
      graphics(parent).moveTo(a.x - origin.x, a.y - origin.y).lineTo(b.x - origin.x, b.y - origin.y)
        .stroke({ color: style === "sled" ? 0xffcf73 : 0x779bbd, width: Math.min(7, prop.width * .17) });
    }
    const left = Math.min(...foot.map(p => p.x)) - origin.x;
    const right = Math.max(...foot.map(p => p.x)) - origin.x;
    const upper = Math.min(...top.map(p => p.y)) - origin.y;
    const lower = Math.max(...foot.map(p => p.y)) - origin.y;
    return [[left, upper, right - left, lower - upper]] as Occlusion;
  }

  ornaments() {
    const { west, east, north } = this.layout.shell;
    const span = east - west;
    const northWall = this.layout.north;
    const y = north + northWall.depth / 2 + .1;
    const height = Math.max(52, northWall.height);
    const origin = this.project(northWall.x, y);
    const details = new Container();
    details.label = "lodge-window-and-roof";
    details.position.set(origin.x, origin.y);
    details.zIndex = projectCourt(northWall.x, y, "snowball", this.map).y + .02;
    const g = graphics(details);
    const p = (x: number, h: number, z = y) => {
      const point = this.project(x, z, h);
      return { x: point.x - origin.x, y: point.y - origin.y };
    };
    const poly = (corners: readonly Point[]) => corners.flatMap(({ x, y }) => [x, y]);
    const cx = west + span * .38;
    for (const x of [cx - 14, cx + 2]) {
      g.poly(poly([p(x, 17), p(x + 12, 17), p(x + 12, 38), p(x, 38)]))
        .fill(0x704a44).stroke({ color: 0xe9b676, width: 1.4 });
      for (const h of [21, 26, 31, 36]) {
        const a = p(x + 1, h), b = p(x + 11, h);
        g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: 0xab763e, width: .8 });
      }
    }
    const cap = height + 8;
    this.face(details, origin, [
      [west - 5, north - 8, cap], [east + 5, north - 8, cap],
      [east + 5, north + 4, height + 1], [west - 5, north + 4, height + 1],
    ], 0xc1b5c7, "tiles");
    graphics(details).poly(poly([p(west - 5, cap + 1, north - 8), p(east + 5, cap + 1, north - 8),
      p(east + 5, cap - 2, north - 1), p(west - 5, cap - 2, north - 1)]))
      .fill({ color: 0xf2eafa, alpha: .76 });
    const roofLeft = p(west - 5, cap, north - 8), roofRight = p(east + 5, cap, north - 8);
    const roofBounds: Occlusion = [[roofLeft.x, roofLeft.y, roofRight.x - roofLeft.x, 18]];
    const window = p(cx - 15, 38), sill = p(cx + 15, 16);
    const garnish = [{ art: details, prop: northWall, occlusion: [...roofBounds,
      [window.x, window.y, sill.x - window.x, sill.y - window.y] as const] }];
    for (const opening of this.layout.openings) {
      const trim = new Container();
      trim.label = opening.id + "-trim";
      const [a, b, c, d] = snowballOpeningFootprint(opening);
      const side = opening.outward.x < 0;
      const v = side ? b! : d!, w = c!;
      const step = side ? { x: 0, y: 1.5 } : { x: 1.5, y: 0 };
      const ends = [{ x: v.x - step.x, y: v.y - step.y }, { x: w.x + step.x, y: w.y + step.y }];
      const x = opening.center.x / FIXED, y = Math.max(a!.y, b!.y, c!.y, d!.y);
      const origin = this.project(x, y);
      trim.position.set(origin.x, origin.y);
      trim.zIndex = projectCourt(x, y, "snowball", this.map).y + .03;
      const g = graphics(trim);
      const local = (x: number, y: number, h: number) => {
        const p = this.project(x, y, h);
        return { x: p.x - origin.x, y: p.y - origin.y };
      };
      const top = ends.map(({ x, y }) => local(x, y, 47));
      for (const [i, { x, y }] of ends.entries()) {
        const foot = local(x, y, 0), high = top[i]!;
        g.moveTo(foot.x, foot.y).lineTo(high.x, high.y).stroke({ color: 0x5d4045, width: 3.2 });
        g.circle(high.x, high.y + 1.6, 2.2).fill(0xe9b16e);
      }
      g.moveTo(top[0]!.x, top[0]!.y).lineTo(top[1]!.x, top[1]!.y)
        .stroke({ color: 0x7e574c, width: 3.5 });
      const left = Math.min(...top.map(point => point.x)) - 2;
      const right = Math.max(...top.map(point => point.x)) + 2;
      const upper = Math.min(...top.map(point => point.y)) - 2;
      garnish.push({ art: trim, prop: northWall, occlusion: [[left, upper, right - left, 5 + Math.abs(top[0]!.y - top[1]!.y)]] });
    }
    return garnish;
  }
}
