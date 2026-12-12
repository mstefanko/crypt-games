import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { artPoint } from "@onepage/game-runtime-three";

export type Point = readonly [number, number];
type Paint = number | Color;

export function mix(from: number, to: number, fraction: number): Color {
  return new Color(from).lerp(new Color(to), fraction);
}

export function variant(index: number): number {
  const wave = Math.sin(index * 12.9898 + 78.233) * 43758.5453;
  return wave - Math.floor(wave);
}

export function ellipse(x: number, y: number, rx: number, ry: number, count = 32, start = 0, sweep = 2 * Math.PI): Point[] {
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = start + i * sweep / count;
    return [x + rx * Math.cos(angle), y + ry * Math.sin(angle)];
  });
}

export function art(x: number, depth: number, lift = 0): Vector3 {
  return artPoint(x, depth, lift);
}

/** Small opaque meshes share one vertex-color draw per batch. Bevels, hems and
 * recessed faces carry their own shading, so lamps need no scene lights. */
export class Batch {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private uvs?: number[];

  constructor(private readonly vertexAlpha = false) {}

  triangle(a: Vector3, b: Vector3, c: Vector3, paint: Paint): void {
    this.gradient(a, b, c, paint, paint, paint);
  }

  gradient(a: Vector3, b: Vector3, c: Vector3, ca: Paint, cb: Paint, cc: Paint,
    alphaA = 1, alphaB = 1, alphaC = 1): void {
    this.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.uvs?.push(-1, 0, -1, 0, -1, 0);
    const paint = (value: Paint, alpha: number) => {
      const color = value instanceof Color ? value : new Color(value);
      this.colors.push(color.r, color.g, color.b);
      if (this.vertexAlpha) this.colors.push(alpha);
    };
    paint(ca, alphaA);
    paint(cb, alphaB);
    paint(cc, alphaC);
  }

  shadedQuad(points: readonly [Vector3, Vector3, Vector3, Vector3], colors: readonly [Paint, Paint, Paint, Paint]): void {
    const [a, b, c, d] = points;
    const [ca, cb, cc, cd] = colors;
    this.gradient(a, b, c, ca, cb, cc);
    this.gradient(a, c, d, ca, cc, cd);
  }

  paintedQuad(points: readonly [Vector3, Vector3, Vector3, Vector3], colors: readonly [Paint, Paint, Paint, Paint],
    left: number, top: number, right: number, bottom: number): void {
    // A negative U keeps neighboring trim and markings untextured in the same draw.
    this.uvs ??= Array.from({ length: this.positions.length / 3 * 2 }, (_, i) => i % 2 === 0 ? -1 : 0);
    const offset = this.uvs.length;
    this.shadedQuad(points, colors);
    this.uvs.splice(offset, 12, left, top, right, top, right, bottom, left, top, right, bottom, left, bottom);
  }

  face(points: readonly Vector3[], paint: Paint): void {
    for (let i = 1; i + 1 < points.length; i++)
      this.triangle(points[0], points[i], points[i + 1], paint);
  }

  prism(bottom: readonly Vector3[], top: readonly Vector3[], paint: Paint): void {
    this.face(top, paint);
    for (let i = 0; i < bottom.length; i++) {
      const next = (i + 1) % bottom.length;
      const color = new Color(paint).multiplyScalar([0.71, 0.53, 0.83, 0.64][i % 4]);
      this.face([bottom[i], bottom[next], top[next], top[i]], color);
    }
  }

  box(left: number, near: number, width: number, depth: number, low: number, high: number, paint: Paint): void {
    const points = [[left, near], [left + width, near], [left + width, near + depth], [left, near + depth]] as const;
    this.prism(points.map(([x, y]) => art(x, y, low)), points.map(([x, y]) => art(x, y, high)), paint);
  }

  ring(x: number, depth: number, radius: number, low: number, high: number, paint: Paint, sides = 8, taper = 1): void {
    const points = ellipse(x, depth, radius, radius * 0.58, sides).slice(0, -1);
    this.prism(points.map(([a, b]) => art(a, b, low)),
      points.map(([a, b]) => art(x + (a - x) * taper, depth + (b - depth) * taper, high)), paint);
  }

  beam(a: Vector3, b: Vector3, width: number, paint: Paint): void {
    const direction = new Vector3().subVectors(b, a).normalize();
    const reference = Math.abs(direction.y) > 0.95 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
    const tangent = new Vector3().crossVectors(direction, reference).normalize().multiplyScalar(width / 2);
    const bitangent = new Vector3().crossVectors(direction, tangent).normalize().multiplyScalar(width / 2);
    const offsets = [
      tangent.clone().add(bitangent),
      tangent.clone().sub(bitangent),
      tangent.clone().negate().sub(bitangent),
      bitangent.clone().sub(tangent),
    ];
    this.prism(offsets.map(offset => a.clone().add(offset)), offsets.map(offset => b.clone().add(offset)), paint);
  }

  mesh(name: string, material = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })): Mesh<BufferGeometry, MeshBasicMaterial> {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, this.vertexAlpha ? 4 : 3));
    if (this.uvs) geometry.setAttribute("uv", new Float32BufferAttribute(this.uvs, 2));
    geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  }
}
