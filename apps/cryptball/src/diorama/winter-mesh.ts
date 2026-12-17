import { BufferGeometry, Color, Float32BufferAttribute, Mesh, type Material } from "three";
import { artPoint } from "@onepage/game-runtime-three";
import { projectCourt } from "../projection";

// Author in simulation X/depth and projected lift. Applying the trapezoid to
// each vertex keeps walls, rails and roof edges in the same space as the actors.
export type Point = readonly [x: number, depth: number, lift: number];
export type UV = readonly [u: number, v: number];
type Project = (point: Point) => Point;

export function winterPoint(x: number, depth: number, lift = 0) {
  const foot = projectCourt(x, depth, "snowball");
  return artPoint(foot.x, foot.y, lift);
}

const courtSpace = ([x, depth, lift]: Point): Point => winterPoint(x, depth, lift).toArray();

export function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const color = new Color();
const secondColor = new Color();

export function tint(a: number, b: number, t: number) {
  return color.setHex(a).lerp(secondColor.setHex(b), t).getHex();
}

export class WinterMesh {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly uvs: number[] = [];
  private readonly paintAnchors: number[] = [];

  constructor(private readonly project: Project = courtSpace) {}

  triangle(a: Point, b: Point, c: Point, rgb: number, rgbB = rgb, rgbC = rgb, project = this.project) {
    this.positions.push(...project(a), ...project(b), ...project(c));
    for (const hex of [rgb, rgbB, rgbC]) {
      color.setHex(hex);
      this.colors.push(color.r, color.g, color.b);
    }
  }

  quad(a: Point, b: Point, c: Point, d: Point, rgb: number, far = rgb) {
    this.triangle(a, b, c, rgb, rgb, far);
    this.triangle(a, c, d, rgb, far, far);
  }

  shadedQuad(a: Point, b: Point, c: Point, d: Point, colors: readonly [number, number, number, number],
    project = this.project) {
    this.triangle(a, b, c, colors[0], colors[1], colors[2], project);
    this.triangle(a, c, d, colors[0], colors[2], colors[3], project);
  }

  paintedQuad(a: Point, b: Point, c: Point, d: Point, uv: readonly [UV, UV, UV, UV], rgb: number, anchor: Point) {
    // Untouched UVs mark sculpted trim that shares a draw with the painting.
    const first = this.positions.length / 3;
    while (this.uvs.length < first * 2) this.uvs.push(-1, -1);
    this.quad(a, b, c, d, rgb);
    while (this.paintAnchors.length < first * 2) this.paintAnchors.push(0, 0);
    const [x, , z] = this.project(anchor);
    for (let i = 0; i < 6; i++) this.paintAnchors.push(x, z);
    this.uvs.push(...uv[0], ...uv[1], ...uv[2], ...uv[0], ...uv[2], ...uv[3]);
  }

  /** A timber, block of ice or sill with a broad top and a stepped bevel. */
  block(x: number, y: number, z: number, width: number, depth: number, height: number,
    side: number, top: number, bevel = 0) {
    const ring = (h: number, inset: number): Point[] => [
      [x - width / 2 + inset, y - depth / 2 + inset, h], [x + width / 2 - inset, y - depth / 2 + inset, h],
      [x + width / 2 - inset, y + depth / 2 - inset, h], [x - width / 2 + inset, y + depth / 2 - inset, h],
    ];
    const bottom = ring(z, 0), shoulder = ring(z + height - bevel, 0), lid = ring(z + height, bevel);
    const sides = [tint(side, 0x302643, .21), tint(side, 0x302643, .34), side, tint(side, top, .14)];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(bottom[i]!, bottom[j]!, shoulder[j]!, shoulder[i]!, sides[i]!);
      if (bevel) this.quad(shoulder[i]!, shoulder[j]!, lid[j]!, lid[i]!, tint(sides[i]!, top, .66));
    }
    this.quad(lid[0]!, lid[1]!, lid[2]!, lid[3]!, top);
  }

  /** A tapered branch, rung, log or metal bar. */
  beam(from: Point, to: Point, radius: number, endRadius: number, sides: number,
    bark: readonly number[], cap = bark[0]!) {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
    const length = Math.hypot(dx, dy, dz);
    const along: Point = [dx / length, dy / length, dz / length];
    const flat = Math.hypot(dx, dy);
    const u: Point = flat > .0001 ? [-dy / flat, dx / flat, 0] : [1, 0, 0];
    const v: Point = [along[1] * u[2] - along[2] * u[1], along[2] * u[0] - along[0] * u[2],
      along[0] * u[1] - along[1] * u[0]];
    const ring = (p: Point, r: number) => Array.from({ length: sides }, (_, i) => {
      const a = 2 * Math.PI * (i + .5) / sides;
      const c = Math.cos(a) * r, s = Math.sin(a) * r;
      return [p[0] + c * u[0] + s * v[0], p[1] + c * u[1] + s * v[1], p[2] + c * u[2] + s * v[2]] as Point;
    });
    const start = ring(from, radius), end = ring(to, endRadius);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.quad(start[i]!, start[j]!, end[j]!, end[i]!, bark[i % bark.length]!);
      this.triangle(from, start[i]!, start[j]!, cap);
      this.triangle(to, end[j]!, end[i]!, cap);
    }
  }

  /** Irregular rings give packed snow, foliage and rocks their cut facets. */
  rings(x: number, y: number, width: number, depth: number, sides: number,
    levels: readonly (readonly [lift: number, scale: number, color: number])[], seed: number, varied = .13) {
    const random = randomSequence(seed);
    const rings = levels.map(([z, r]) => Array.from({ length: sides }, (_, i) => {
      const angle = (i + .5) * 2 * Math.PI / sides;
      const radius = r * (1 + (random() - .5) * varied);
      return [x + Math.cos(angle) * width * radius, y + Math.sin(angle) * depth * radius, z] as Point;
    }));
    for (let row = 1; row < rings.length; row++) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        const shade = (Math.sin((i + .5) * 2 * Math.PI / sides) * .5 + .5) * varied + random() * varied * .32;
        const a = tint(levels[row - 1]![2], 0x565783, shade);
        const b = tint(levels[row]![2], 0x7175a6, shade * .74);
        this.quad(rings[row - 1]![i]!, rings[row - 1]![j]!, rings[row]![j]!, rings[row]![i]!, a, b);
      }
    }
  }

  mesh(material: Material, name: string) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 3));
    if (this.uvs.length) {
      while (this.uvs.length < this.positions.length / 3 * 2) this.uvs.push(-1, -1);
      geometry.setAttribute("uv", new Float32BufferAttribute(this.uvs, 2));
      while (this.paintAnchors.length < this.positions.length / 3 * 2) this.paintAnchors.push(0, 0);
      geometry.setAttribute("paintAnchor", new Float32BufferAttribute(this.paintAnchors, 2));
    }
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  }
}
