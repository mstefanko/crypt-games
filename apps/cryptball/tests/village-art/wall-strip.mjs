// Clip a non-indexed wall mesh on its local X axis, interpolating the UV and
// normal at each cut. The retained faces keep their winding and texel density.
export function wallStrip(geometry, min, max, offset) {
  const attributes = Object.entries(geometry.attributes);
  const vertices = attributes.map(() => []);
  const position = geometry.attributes.position;
  const x = attributes.findIndex(([name]) => name === "position");
  function clip(polygon, edge, sign) {
    if (!Number.isFinite(edge)) return polygon;
    return polygon.flatMap((vertex, i) => {
      const previous = polygon[(i + polygon.length - 1) % polygon.length];
      const a = (previous[x][0] - edge) * sign;
      const b = (vertex[x][0] - edge) * sign;
      const points = [];
      if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
        const t = a / (a - b);
        points.push(previous.map((attr, j) => attr.map((value, k) => value + t * (vertex[j][k] - value))));
      }
      if (b >= 0) points.push(vertex);
      return points;
    });
  }
  for (let i = 0; i < position.count; i += 3) {
    const triangle = [i, i + 1, i + 2].map(vertex => attributes.map(([, attr]) =>
      Array.from({ length: attr.itemSize }, (_, k) => attr.getComponent(vertex, k))));
    const polygon = clip(clip(triangle, min, 1), max, -1);
    for (let j = 1; j < polygon.length - 1; j++) {
      for (const vertex of [polygon[0], polygon[j], polygon[j + 1]]) {
        vertex.forEach((attr, k) => vertices[k].push(...attr));
      }
    }
  }
  attributes.forEach(([name, attr], i) => {
    geometry.setAttribute(name, new attr.constructor(new Float32Array(vertices[i]), attr.itemSize));
  });
  geometry.translate(offset, 0, 0);
}
