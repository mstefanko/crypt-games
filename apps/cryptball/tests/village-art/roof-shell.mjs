import * as T from "three";
import { kitScale, room } from "./layout.mjs";

const postHalf = 5.55;
const wallTop = 3.1226887702941895 * kitScale;
const bearing = wallTop - .7;
const roofOverlap = .65;
const xOuter = room.east + postHalf;
const zOuter = room.south + postHalf;
const range = (min, max, intervals) => Array.from({ length: intervals + 1 },
  (_, i) => min + (max - min) * i / intervals);

function probeMeshes(parts, material) {
  return parts.map(({ geometry }) => new T.Mesh(geometry, material));
}

// Close a rectangular timber or plaster section against the actual roof deck.
function shellSection(xs, zs, underside, timber = false) {
  const positions = [], uv = [];
  function quad(a, b, c, d, acrossX) {
    for (const [x, y, z] of [a, b, c, a, c, d]) {
      positions.push(x, y, z);
      const along = acrossX ? x : z;
      uv.push(...(timber ? [.025 + .95 * (along + zOuter) / (2 * zOuter), .35 + .24 * (y - bearing) / 8] :
        [along / kitScale, y / kitScale]));
    }
  }
  for (let i = 1; i < xs.length; i++) for (let j = 1; j < zs.length; j++) {
    const [l, r] = [xs[i - 1], xs[i]], [n, s] = [zs[j - 1], zs[j]];
    const top = (x, z) => [x, underside(x, z) + roofOverlap, z];
    const a = top(l, n), b = top(r, n), c = top(r, s), d = top(l, s);
    quad(a, d, c, b, true);
    if (j === 1) quad(a, b, [r, bearing, n], [l, bearing, n], true);
    if (j === zs.length - 1) quad(c, d, [l, bearing, s], [r, bearing, s], true);
    if (i === 1) quad(d, a, [l, bearing, n], [l, bearing, s], false);
    if (i === xs.length - 1) quad(b, c, [r, bearing, s], [r, bearing, n], false);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return geometry;
}

export function fitRoofShell(roof, trim, wallParts, add, plaster, wood) {
  const probe = new T.MeshBasicMaterial({ side: T.DoubleSide });
  const deck = probeMeshes(roof.filter(part => part.material.name === "MI_WoodTrim"), probe);
  const tile = probeMeshes(roof.filter(part => part.material.name === "MI_RoundTiles"), probe);
  const trimMeshes = probeMeshes(trim, probe);
  const walls = probeMeshes(wallParts.map(geometry => ({ geometry })), probe);
  const ray = new T.Raycaster();
  const up = new T.Vector3(0, 1, 0);
  const roofBounds = new T.Box3();
  for (const { geometry } of roof) {
    geometry.computeBoundingBox();
    roofBounds.union(geometry.boundingBox);
  }
  function heightAt(x, z, surfaces) {
    ray.set(new T.Vector3(x, 65, z), up);
    return ray.intersectObjects(surfaces)[0]?.point.y;
  }
  function underside(x, z) {
    const y = heightAt(x, z, deck);
    if (y === undefined) throw Error(`Roof deck missing above ${x}, ${z}`);
    return y;
  }
  const supports = [];
  const corners = [];
  // The profiled gables overlap the original wall plate. The original timber
  // facing sits slightly proud of the plaster and below the roof tiles.
  for (const sign of [-1, 1]) {
    const gable = shellSection(range(-xOuter, xOuter, 40), range(sign * 55.7 - 2.2, sign * 55.7 + 2.2, 4), underside);
    const eave = shellSection(range(sign * room.east - postHalf, sign * room.east + postHalf, 4),
      range(-55, 55, 28), underside, true);
    supports.push(gable, eave);
    add(gable, plaster, "roof");
    add(eave, wood, "roof");
    for (const z of [room.north, room.south]) {
      const x = sign * room.east;
      const post = new T.BoxGeometry(postHalf * 2, wallTop, postHalf * 2).toNonIndexed();
      const uv = post.attributes.uv;
      // Turn the grain upright and stay in the atlas's dark board swatch.
      for (let i = 0; i < uv.count; i++) uv.setXY(i, .025 + .95 * uv.getY(i), .35 + .24 * uv.getX(i));
      post.translate(x, wallTop / 2, z);
      add(post, wood, "post");
      corners.push({ x, z, post: new T.Mesh(post, probe) });
    }
  }

  function audit() {
    let minWallToTiles = Infinity, minTrimToTiles = Infinity;
    let minSupportOverlap = Infinity, maxSupportOverlap = -Infinity, minSupportToTiles = Infinity;
    let samples = 0, missingTileSamples = 0;
    const supportMeshes = probeMeshes(supports.map(geometry => ({ geometry })), probe);
    for (const support of supportMeshes) {
      support.geometry.computeBoundingBox();
      const { min, max } = support.geometry.boundingBox;
      for (const x of range(min.x + .02, max.x - .02, 40)) for (const z of range(min.z + .02, max.z - .02, 28)) {
        const y = heightAt(x, z, [support]);
        const tiles = heightAt(x, z, tile);
        if (tiles === undefined) { missingTileSamples++; continue; }
        const gap = y - underside(x, z);
        minSupportOverlap = Math.min(minSupportOverlap, gap);
        maxSupportOverlap = Math.max(maxSupportOverlap, gap);
        minSupportToTiles = Math.min(minSupportToTiles, tiles - y);
        samples++;
      }
    }
    for (const surface of trimMeshes) {
      const p = surface.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const tiles = heightAt(p.getX(i), p.getZ(i), tile);
        if (tiles === undefined) { missingTileSamples++; continue; }
        minTrimToTiles = Math.min(minTrimToTiles, tiles - p.getY(i));
      }
    }
    let wallTopSamples = 0;
    for (const { geometry } of walls) {
      const p = geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        if (p.getY(i) < 70) continue;
        const tiles = heightAt(p.getX(i), p.getZ(i), tile);
        if (tiles === undefined) { missingTileSamples++; continue; }
        minWallToTiles = Math.min(minWallToTiles, tiles - p.getY(i));
        wallTopSamples++;
      }
    }
    const cornerSeals = corners.map(({ x, z, post }) => {
      let hits = 0, joins = 0;
      for (const y of [1, 16, 32, 48, 64, 74]) {
        for (const offset of [-4.9, 0, 4.9]) {
          const dx = Math.sign(x), dz = Math.sign(z);
          ray.set(new T.Vector3(x + dx * 15, y, z + offset), new T.Vector3(-dx, 0, 0));
          if (ray.intersectObject(post)[0]?.distance < 15) hits++;
          ray.set(new T.Vector3(x + offset, y, z + dz * 15), new T.Vector3(0, 0, -dz));
          if (ray.intersectObject(post)[0]?.distance < 15) hits++;
        }
        const dx = Math.sign(x), dz = Math.sign(z);
        ray.far = 18;
        ray.set(new T.Vector3(x + dx * 15, y, z - dz * 4.5), new T.Vector3(-dx, 0, 0));
        if (ray.intersectObject(post).length && ray.intersectObjects(walls).length) joins++;
        ray.set(new T.Vector3(x - dx * 4.5, y, z + dz * 15), new T.Vector3(0, 0, -dz));
        if (ray.intersectObject(post).length && ray.intersectObjects(walls).length) joins++;
        ray.far = Infinity;
      }
      return { corner: `${z < 0 ? "n" : "s"}${x < 0 ? "w" : "e"}`, hits, samples: 36, joins, joinSamples: 12 };
    });
    const { min, max } = roofBounds;
    return { samples, wallTopSamples, missingTileSamples, minWallToTiles, minTrimToTiles,
      minSupportOverlap, maxSupportOverlap, minSupportToTiles, cornerSeals,
      overhang: [-min.x - xOuter, max.x - xOuter, -min.z - zOuter, max.z - zOuter] };
  }
  return { audit };
}
