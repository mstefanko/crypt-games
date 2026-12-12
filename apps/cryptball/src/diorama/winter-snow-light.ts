import { BufferGeometry, Color, Float32BufferAttribute, Mesh, type MeshBasicMaterial } from "three";
import { artPoint } from "@onepage/game-runtime-three";
import type { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { projectCourt } from "../projection";
import { ALPINE_LIGHT } from "./lighting";
import { birchBend } from "./winter-cover-shapes";
import type { Point } from "./winter-mesh";

type Foot = readonly [x: number, y: number];
type Cover = (typeof SNOW_COVER)[number];

const blue = 0x413d73;
const contact = 0x373452;

function castPoint([x, y, height]: Point): Foot {
  const foot = projectCourt(x, y, "snowball");
  return [foot.x + height * ALPINE_LIGHT.shadow[0], foot.y + height * ALPINE_LIGHT.shadow[1]];
}

function convexHull(points: Foot[]) {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const chain = (points: Foot[]) => {
    const chain: Foot[] = [];
    for (const p of points) {
      while (chain.length > 1) {
        const [ax, ay] = chain[chain.length - 2]!;
        const [bx, by] = chain[chain.length - 1]!;
        if ((bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax) > 0) break;
        chain.pop();
      }
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...chain(points), ...chain(points.reverse())];
}

function rectangle(x: number, y: number, halfWidth: number, halfDepth: number, h: number): Point[] {
  return [[x - halfWidth, y - halfDepth, h], [x + halfWidth, y - halfDepth, h],
    [x + halfWidth, y + halfDepth, h], [x - halfWidth, y + halfDepth, h]];
}

/** Each ground pass has one material and varies opacity per vertex. */
export class SnowPrints {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly rgb = new Color();

  constructor(private readonly lift: number) {}

  private vertex([x, y]: Foot, alpha: number) {
    this.positions.push(...artPoint(x, y, this.lift).toArray());
    this.colors.push(this.rgb.r, this.rgb.g, this.rgb.b, alpha);
  }

  private patch(ring: readonly Foot[], center: Foot, rgb: number, opacity: number, edge: number, feather: number) {
    this.rgb.setHex(rgb);
    const outside = ring.map(([x, y]) => {
      const dx = x - center[0], dy = y - center[1];
      const t = feather / Math.max(1, Math.hypot(dx, dy));
      return [x + dx * t, y + dy * t] as const;
    });
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const a = ring[i]!, b = ring[j]!, c = outside[j]!, d = outside[i]!;
      this.vertex(center, opacity); this.vertex(a, edge); this.vertex(b, edge);
      if (!feather) continue;
      this.vertex(a, edge); this.vertex(b, edge); this.vertex(c, 0);
      this.vertex(a, edge); this.vertex(c, 0); this.vertex(d, 0);
    }
  }

  pool(x: number, y: number, width: number, depth: number, rgb: number, opacity: number) {
    const ring = Array.from({ length: 18 }, (_, i) => {
      const angle = i * Math.PI / 9;
      return castPoint([x + Math.cos(angle) * width, y + Math.sin(angle) * depth, 0]);
    });
    this.patch(ring, castPoint([x, y, 0]), rgb, opacity, 0, 0);
  }

  cast(profile: readonly Point[], feather: number, opacity: number) {
    const ring = convexHull(profile.map(castPoint));
    const center: Foot = [ring.reduce((sum, p) => sum + p[0], 0) / ring.length,
      ring.reduce((sum, p) => sum + p[1], 0) / ring.length];
    this.patch(ring, center, blue, opacity, opacity * .72, feather);
  }

  mesh(material: MeshBasicMaterial, name: string, order: number) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 4));
    material.transparent = material.forceSinglePass = true;
    material.depthWrite = false;
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.renderOrder = order;
    return mesh;
  }
}

export function castFir(shadows: SnowPrints, x: number, y: number, width: number, depth: number, height: number) {
  shadows.cast([[x - 2, y, 0], [x + 2, y, 0], [x, y, height * .43]], 1.5, .24);
  // A soft taper from the lowest boughs to the crown. Overlapping
  // translucent tiers otherwise leave dark, straight bars in the snow.
  const skirt = Array.from({ length: 9 }, (_, i): Point => {
    const a = i * 2 * Math.PI / 9;
    return [x + Math.cos(a) * width * .7, y + Math.sin(a) * depth * .64, height * .24];
  });
  shadows.cast([...skirt, [x - width * .07, y, height]], 4, .42);
  shadows.pool(x, y, width * .4, depth * .5, contact, .4);
}

export function castCover(shadows: SnowPrints, p: Cover) {
  const { x, y, height } = p, w = p.width / 2, d = p.depth / 2;
  switch (p.kind) {
    case "yard-cabin":
      shadows.cast([...rectangle(x, y, w, d, 0), ...rectangle(x, y, w + 1.8, d + 2.2, 56),
        [x - w, y, 90], [x + w, y, 90]], 6.6, .40);
      break;
    case "yard-spruce":
      castFir(shadows, x, y, 26, 18, height);
      break;
    case "yard-birch": {
      const point = (offset: number, depth: number, lift: number): Point =>
        [x + offset + birchBend(lift), y + depth, lift];
      shadows.cast([point(-3.7, 0, 0), point(3.7, 0, 0), point(3, .9, 75),
        point(4.6, .1, height), point(-2.1, -.6, 57)], 2.2, .38);
      for (const [h, endX, endY, tip] of [[27, -22, .35, 52], [44, 16, 2.57, 75],
        [56, -11.89, 0, 80], [68, 12.94, -5.36, 88.5]]) {
        shadows.cast([point(-1.85, 0, h), point(1.85, 0, h), point(endX, endY, tip)], 1.55, .31);
      }
      break;
    }
    case "yard-snowman":
      shadows.cast([[x - w, y, 10], [x + w, y, 10], [x + 5.3, y, 41], [x + 3.9, y, height],
        [x - 2.6, y, height], [x - 5.1, y, 38]], 3.2, .38);
      break;
    case "yard-crib":
      shadows.cast(rectangle(x, y, w * .85, 2.6, height * .83), 1.8, .31);
      for (const side of [-1, 1]) {
        const end = x + side * (w - 3);
        shadows.cast([...rectangle(end, y, 2.8, 4.2, 0), ...rectangle(end, y, 2.9, 4.4, height)], 1.6, .25);
      }
      break;
    case "yard-shed":
      shadows.cast(rectangle(x, y, w * .96, d * .74, height), 2.4, .31);
      for (const side of [-1, 1]) for (const face of [-1, 1]) {
        const foot = x + side * w * .86;
        shadows.cast([[foot - 1.7, y + face * d * .78, 0], [foot + 1.7, y + face * d * .78, 0],
          [x + side * w * .8, y + face * d * .32, height]], 1.6, .24);
      }
      break;
    case "yard-mound":
      shadows.cast([[x - w, y, 2], [x - w * .7, y + d * .64, 4.4], [x + w * .73, y + d * .66, 5.2],
        [x + w, y, 3.5], [x + w * .58, y, height * .9], [x - w * .58, y, height * .94]], 2.8, .29);
      break;
  }
  shadows.pool(x, y + d * .36, w * 1.15, d * 1.05, contact, .43);
}
