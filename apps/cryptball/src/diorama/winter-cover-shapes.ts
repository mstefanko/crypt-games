import { tint, type Point, type WinterMesh } from "./winter-mesh";

export type Vertex = readonly [position: Point, color: number];

/** Keep the crown and its shadow aligned in the gap between the crossings. */
export const birchBend = (height: number) => Math.max(0, height - 29) * .23;

/** Connect shaded loft sections, using a single triangle per segment at each pole. */
export function loft(mesh: WinterMesh, sections: readonly (readonly Vertex[])[]) {
  for (let row = 1; row < sections.length; row++) {
    const a = sections[row - 1]!, b = sections[row]!;
    const sides = Math.max(a.length, b.length);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const [p, pc] = a[i % a.length]!, [q, qc] = a[j % a.length]!;
      const [r, rc] = b[j % b.length]!, [s, sc] = b[i % b.length]!;
      if (a.length === 1) mesh.triangle(p, r, s, pc, rc, sc);
      else if (b.length === 1) mesh.triangle(p, q, s, pc, qc, sc);
      else mesh.shadedQuad(p, q, r, s, [pc, qc, rc, sc]);
    }
  }
}

/** Round masses with a broad violet bounce and warm, off-center key light. */
export function oval(mesh: WinterMesh, [x, y, h]: Point, [rx, ry, rz]: Point,
  dark: number, light: number, sides = 12, bands = 6) {
  const sections: Vertex[][] = [[[[x, y, h - rz], dark]]];
  for (let row = 1; row < bands; row++) {
    const latitude = Math.PI * row / bands;
    const radius = Math.sin(latitude), up = -Math.cos(latitude);
    sections.push(Array.from({ length: sides }, (_, i): Vertex => {
      const angle = (i + .5) * 2 * Math.PI / sides;
      const across = Math.cos(angle) * radius, forward = Math.sin(angle) * radius;
      const key = Math.max(0, -.55 * across + .33 * forward + .76 * up);
      const shade = .12 + .16 * (up + 1) + .55 * key;
      return [[x + rx * across, y + ry * forward, h + rz * up], tint(dark, light, shade)];
    }));
  }
  sections.push([[[x, y, h + rz], tint(dark, light, .87)]]);
  loft(mesh, sections);
}
