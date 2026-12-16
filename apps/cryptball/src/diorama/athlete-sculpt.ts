import { BufferGeometry, Float32BufferAttribute } from "three";

type ProfileRing = readonly [height: number, radius: number, value: number, curl?: number, offset?: number];

// Weld the contours so the normals turn continuously across each ring. At
// the ends a single pole closes the form without coincident cap triangles.
function sculpt(sides: number, profile: readonly ProfileRing[], square = 0, outline = .34) {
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
      // Inky undercuts and warm upper planes are anchored to the model.
      colors.push(value, value, .15 + value * .85);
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
  // Pack the inverted hull into the same draw. Keep its outward normals
  // identical so the two surfaces flex together through a knee or elbow.
  const count = positions.length / 3;
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute([...positions, ...positions], 3));
  geometry.setAttribute("color", new Float32BufferAttribute([...colors, ...colors], 3));
  geometry.setAttribute("contour", new Float32BufferAttribute([
    ...Array(count).fill(0), ...Array(count).fill(outline),
  ], 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute("normal");
  for (let i = 0; i < count; i++) normals.setXYZ(i + count, normals.getX(i), normals.getY(i), normals.getZ(i));
  geometry.setIndex([...indices, ...indices.reverse().map(i => i + count)]);
  return geometry;
}

export function bevelGeometry() {
  return sculpt(8, [
    [-.5, 0, .22], [-.34, .43, .56], [.25, .5, 1], [.5, 0, 1.18],
  ], .52, .29);
}

// Tapered waist, high rib cage and sloping shoulders. A ring at the joint
// carries the full bend when this profile is used for a sleeve or trousers.
export function tailoredGeometry() {
  return sculpt(8, [
    [-.5, 0, .3], [-.42, .38, .6], [-.24, .31, .45], [0, .37, .84],
    [.24, .5, 1], [.37, .48, 1.1], [.5, 0, .68],
  ], .18, .46);
}

// A ridged, swept point for locks of hair, feathers, lapels and torn hems.
// The wide end is at -Y. Roll through pi to hang a panel from the waist.
export function pointGeometry() {
  return sculpt(6, [
    [-.5, 0, .3], [-.38, .5, .65], [-.08, .38, 1.12, .12, -.05], [.5, 0, .93, 0, -.3],
  ], 0, .24);
}

export function feltBrimGeometry() {
  return sculpt(16, [
    [-.22, 0, .24], [-.1, .5, .37, .68], [.04, .5, 1.15, .68], [.21, 0, .48],
  ], 0, .4);
}
