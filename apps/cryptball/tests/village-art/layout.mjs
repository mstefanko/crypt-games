// X points east, Z south, Y up. All dimensions below are game units.
// The fixture samples authored positions. There is no input or gameplay clock.
export const room = { west: -70, east: 70, north: -54, south: 54, height: 75 };
export const bodyRadius = 7;
export const opening = 36;
export const laneOffset = 9;
export const kitScale = 24; // game units per source metre for the wall kit
export const rigScale = .5;
export const jambShift = 5; // authored extension on each side of the split header
export const wallDepth = 9.76;
export const jambDepth = 11.03;
export const jambInset = .632;
export const splitHalf = kitScale + jambShift;
export const doors = {
  west: { x: room.west, z: 2, angle: Math.PI / 2 },
  south: { x: 12, z: room.south, angle: Math.PI },
};

export const roster = [
  { skin: "knight", uniform: "silver", x: -103, z: 28 },
  { skin: "keeper", uniform: "ember", x: -51, z: 31 },
  { skin: "groundskeeper", uniform: "ivory", x: -32, z: -31 },
  { skin: "cowboy", uniform: "ember", x: 46, z: -25 },
  { skin: "pilot", uniform: "silver", x: -94, z: 61 },
  { skin: "gentleman", uniform: "ivory", x: 112, z: 41 },
  { skin: "witch", uniform: "rose", x: -41, z: 75 },
  { skin: "captain", uniform: "ember", x: 57, z: 78 },
];
export const stove = { x: 18, z: 4, width: 27, depth: 23, height: 29 };
export const cover = { x: 104, z: 23, width: 27, depth: 11, height: 16 };
export const ball = { x: 47, y: 23, z: 4, radius: 3.4 };
export const rect = (x, z, width, depth) => ({ x, z, width, depth });

export function localPoint(door, u, v) {
  const c = Math.cos(door.angle), s = Math.sin(door.angle);
  return { x: door.x + c * u + s * v, z: door.z - s * u + c * v };
}

export function lane(door, index, t) {
  const direction = index === 0 ? -1 : 1;
  return localPoint(door, direction * laneOffset, direction * (t - .5) * 44);
}

export function cast(door, t) {
  return roster.map((entry, i) => i < 2
    ? { ...entry, ...lane(door, i, t), moving: true }
    : entry);
}

export function wallRectangles() {
  const result = [rect(0, room.north, 140, wallDepth), rect(room.east, 0, wallDepth, 108)];
  for (const [id, door] of Object.entries(doors)) {
    const west = id === "west";
    const midpoint = west ? door.z : door.x;
    const [start, end] = west ? [room.north, room.south] : [room.west, room.east];
    const strips = [
      [start, midpoint - splitHalf, wallDepth, 0],
      [midpoint - splitHalf, midpoint - opening / 2, jambDepth, jambInset],
      [midpoint + opening / 2, midpoint + splitHalf, jambDepth, jambInset],
      [midpoint + splitHalf, end, wallDepth, 0],
    ];
    for (const [a, b, depth, inset] of strips) {
      result.push(west ? rect(door.x + inset, (a + b) / 2, depth, b - a)
        : rect((a + b) / 2, door.z - inset, b - a, depth));
    }
  }
  return result;
}
