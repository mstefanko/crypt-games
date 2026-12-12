import { BufferGeometry, Color, Float32BufferAttribute, Mesh, type MeshBasicMaterial } from "three";
import { artPoint } from "@onepage/game-runtime-three";
import type { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { projectCourt } from "../projection";
import { ALPINE_LIGHT } from "./lighting";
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

export function castFence(shadows: SnowPrints, start: Point, end: Point, count: number, height: number) {
  const dx = end[0] - start[0], dy = end[1] - start[1], length = Math.hypot(dx, dy);
  for (const [t, opacity] of [[.38, .13], [.76, .19]]) {
    const w = 1.4, nx = -dy / length * w, ny = dx / length * w;
    shadows.cast([[start[0] + nx, start[1] + ny, height * t], [start[0] - nx, start[1] - ny, height * t],
      [end[0] + nx, end[1] + ny, height * t], [end[0] - nx, end[1] - ny, height * t]], 1.65, opacity);
  }
  for (let i = 0; i <= count; i++) {
    const x = start[0] + dx * i / count, y = start[1] + dy * i / count;
    shadows.cast([...rectangle(x, y, 1.65, 1.65, 0), ...rectangle(x, y, 1.65, 1.65, height)], 1.4, .29);
  }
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
    case "yard-birch":
      shadows.cast([[x - 3.7, y, 0], [x + 3.7, y, 0], [x + 2.5, y + .9, 75], [x + .1, y + 1.35, height],
        [x - 2.1, y - .6, 60]], 2.2, .38);
      for (const [h, endX, endY, rise] of [[22, -16, -1, 16], [43, 21, 3, 16], [60, -18, -.5, 16], [75, 13, -2.5, 13]]) {
        shadows.cast([[x - 1.85, y, h], [x + 1.85, y, h], [x + endX, y + endY, h + rise]], 1.55, .31);
      }
      break;
    case "yard-snowman":
      shadows.cast([[x - w, y, 10], [x + w, y, 10], [x + 5.3, y, 41], [x + 3.9, y, height],
        [x - 2.6, y, height], [x - 5.1, y, 38]], 3.2, .38);
      break;
    default:
      shadows.cast([...rectangle(x, y, w * .99, d, 0), ...rectangle(x, y, w * .92, d * .86, height)], 2.8, .32);
  }
  shadows.pool(x, y + d * .36, w * 1.15, d * 1.05, contact, .43);
}
