import { BufferGeometry, Float32BufferAttribute } from "three";

type ProfileRing = readonly [height: number, radius: number, value: number, curl?: number, offset?: number];

// Weld the contours so the normals turn continuously across each ring. At
// the ends a single pole closes the form without coincident cap triangles.
function sculpt(sides: number, profile: readonly ProfileRing[], square = 0) {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const offsets: number[] = [];
  for (const [height, radius, value, curl = 0, offset = 0] of profile) {
    offsets.push(positions.length / 3);
    const count = radius ? sides : 1;
    for (let i = 0; i < count; i++) {
      const angle = Math.PI * 2 * i / sides;
      const x = Math.cos(angle), z = Math.sin(angle);
      const stretch = 1 + square * (1 - Math.max(Math.abs(x), Math.abs(z)));
      positions.push(offset + x * radius * stretch, height + curl * (x * x - .45), z * radius * stretch);
      colors.push(value, value, value);
    }
  }
  for (let ring = 1; ring < profile.length; ring++) {
    const lower = offsets[ring - 1], upper = offsets[ring];
    for (let side = 0; side < sides; side++) {
      const next = (side + 1) % sides;
      if (!profile[ring - 1][1]) indices.push(lower, upper + side, upper + next);
      else if (!profile[ring][1]) indices.push(lower + side, upper, lower + next);
      else indices.push(lower + side, upper + side, lower + next, upper + side, upper + next, lower + next);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Compact pieces for leather, boots, eyelids and other trim. The squared
// section gives the compressed form a broader face than an ellipsoid.
export function roundedGeometry() {
  return sculpt(8, [
    [-.5, 0, .82], [-.43, .31, .88], [-.23, .47, .96], [.23, .48, 1],
    [.43, .32, 1], [.5, 0, 1],
  ], .24);
}

// A single tailored form carries the coat's rolled hem, waist and shoulders.
// The same rings give the continuous sleeves and trousers their taper.
export function tailoredGeometry() {
  return sculpt(12, [
    [-.5, 0, .75], [-.47, .36, .83], [-.31, .47, .94], [-.13, .43, .94],
    [.06, .45, .97], [.25, .5, 1], [.38, .45, 1], [.48, .28, 1], [.5, 0, 1],
  ]);
}

// A bent felt crown and a soft hood share this tapered silhouette.
// The top folds back on itself, staying inside the same unit pose bounds.
export function foldedCrownGeometry() {
  return sculpt(12, [
    [-.5, 0, .72], [-.47, .49, .77], [-.29, .43, .97, .04, .01],
    [-.18, .37, .89, -.04], [.08, .29, 1, 0, -.04], [.33, .2, .94, 0, -.12],
    [.44, .13, 1, 0, -.23], [.48, .064, 1, 0, -.34], [.38, 0, .78, 0, -.5],
  ]);
}

export function feltBrimGeometry() {
  return sculpt(16, [
    [-.22, 0, .71], [-.19, .32, .76, .25], [-.12, .5, .8, .63],
    [.02, .5, 1, .63], [.12, .32, 1, .25], [.16, 0, 1],
  ]);
}
