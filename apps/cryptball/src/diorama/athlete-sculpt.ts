import { BufferGeometry, Float32BufferAttribute } from "three";

type Contour = (angle: number) => readonly [number, number, number, number];

// Separate bands give the cloth a readable turned edge at court scale. The
// per-vertex value is a finish on top of the shared Lambert light.
function carvedVolume(sides: number, contours: readonly Contour[]) {
  const positions: number[] = [];
  const colors: number[] = [];
  const point = (ring: number, side: number) => contours[ring]!(2 * Math.PI * (side + .5) / sides);
  const triangle = (...vertices: ReturnType<Contour>[]) => {
    for (const [x, y, z, value] of vertices) {
      positions.push(x, y, z);
      colors.push(value * .98, value, value);
    }
  };
  for (let ring = 1; ring < contours.length; ring++) {
    for (let i = 0; i < sides; i++) {
      const low = point(ring - 1, i), lowNext = point(ring - 1, i + 1);
      const high = point(ring, i), highNext = point(ring, i + 1);
      triangle(low, high, lowNext);
      triangle(high, highNext, lowNext);
    }
  }
  for (let i = 1; i < sides - 1; i++) {
    triangle(point(0, 0), point(0, i), point(0, i + 1));
    const last = contours.length - 1;
    triangle(point(last, 0), point(last, i + 1), point(last, i));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function tailoredGeometry() {
  const contour = (y: number, radius: number, value: number): Contour =>
    a => [Math.cos(a) * radius, y, Math.sin(a) * radius, value];
  return carvedVolume(8, [
    contour(-.5, .32, .62), contour(-.34, .44, .83), contour(.21, .54, 1),
    contour(.5, .37, 1),
  ]);
}

export function feltBrimGeometry() {
  const contour = (y: number, radius: number, curl: number, value: number): Contour => a => {
    const x = Math.cos(a), z = Math.sin(a);
    return [x * radius, y + curl * (x * x - .45), z * radius, value];
  };
  return carvedVolume(12, [
    contour(-.19, .31, .15, .64), contour(-.17, .5, .8, .74),
    contour(.02, .5, .8, .96), contour(.13, .31, .18, 1),
  ]);
}
