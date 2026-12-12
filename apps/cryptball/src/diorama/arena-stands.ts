import { Group } from "three";
import { TEAM_IDS, TEAMS, type TeamId } from "../../sim/team-identities";
import { buildAtmosphere, HALL_FIXTURES } from "./arena-atmosphere";
import { HALL_STYLE, type HallSport } from "./arena-floor";
import { art, Batch, mix, variant, type Point } from "./arena-geometry";

const CAST = [0x9c665d, 0xcb957a, 0x73505c, 0x684653, 0xd2a186, 0x7b5867];
const COATS = [0x48446c, 0x46707a, 0x82546c, 0x586483, 0x9a7054, 0x393d56, 0x416158];

function spectator(batch: Batch, sport: HallSport, x: number, depth: number, base: number, seed: number, row: number): void {
  const stance = variant(seed + 34);
  const stature = (stance < 0.23 ? 0.72 : 0.88) + variant(seed + 61) * 0.25;
  const at = (a: number, y: number, z: number) => art(x + a * stature, depth + y, base + z * stature);
  const amber = Math.max(0, 1 - Math.min(Math.abs(x - 112), Math.abs(x - 528)) / 68);
  const cool = Math.max(0, 1 - Math.min(Math.abs(x - 277), Math.abs(x - 363)) / 64);
  const light = (color: number) => mix(color, 0x353349, row * 0.13)
    .lerp(mix(0x765e54, 0xffbd86, amber), amber * 0.31)
    .lerp(mix(0x46586a, HALL_STYLE[sport].fire, cool * 0.55), cool * 0.23);
  const skin = light(CAST[Math.floor(variant(seed + 18) * CAST.length)]);
  const coat = light(COATS[Math.floor(variant(seed + 53) * COATS.length)]);
  const hair = light(variant(seed + 82) > 0.54 ? 0x3c2d3b : 0x725653);
  batch.beam(at(-1.25, 0.7, 0.55), at(-1.25, 2.4, 3), 1.35, 0x30354b);
  batch.beam(at(1.25, 0.7, 0.55), at(1.25, 2.4, 3), 1.35, 0x30354b);
  batch.prism(
    [at(-1.8, -1, 2.2), at(1.8, -1, 2.2), at(2, 1.6, 2.2), at(-2, 1.6, 2.2)],
    [at(-2.65, -1, 6), at(2.65, -1, 6), at(2.5, 1.6, 6), at(-2.5, 1.6, 6)], coat);
  const cheers = stance > 0.72;
  for (const side of [-1, 1]) {
    const up = cheers && (side < 0 || seed % 2 === 0);
    const elbow = at(side * 3.55, 1.2, up ? 7.8 : 4);
    const hand = at(side * (up ? 3.2 : 2.4), up ? 1 : 2.8, up ? 10 : 3.6);
    batch.beam(at(side * 2.05, 0.5, 5.4), up ? elbow : hand, 1.35, coat);
    if (up) batch.beam(elbow, hand, 1.2, coat);
    batch.ring(x + side * (up ? 3.2 : 2.4) * stature, depth + (up ? 1 : 2.8),
      0.81 * stature, base + (up ? 9.9 : 3.7) * stature, base + (up ? 10.7 : 4.5) * stature, skin, 4, 0.8);
  }
  const head = 1.9 * stature;
  batch.ring(x, depth + 0.33, head, base + 6.1 * stature, base + 9.6 * stature, skin, 6, 0.89);
  const hood = seed % 4 === 0;
  batch.ring(x, depth, head * (hood ? 1.27 : 1.06), base + (hood ? 8.75 : 9.25) * stature,
    base + (hood ? 11.4 : 10.35) * stature, hood ? coat : hair, 6, hood ? 0.49 : 0.72);
  if (seed % 3 === 0 || hood) {
    const scarf = light(seed % 2 ? 0xb18e68 : 0x8da699);
    batch.face([at(-2, 1.64, 6), at(2, 1.64, 6), at(1.6, 1.64, 5.2), at(-1.6, 1.64, 5.2)], scarf);
    batch.face([at(0.9, 1.69, 5.5), at(1.8, 1.69, 5.5), at(1.9, 1.69, 3.2), at(1.05, 1.69, 3.4)], scarf);
  }
  for (const side of [-1, 1]) {
    batch.face([at(side * 0.7 - 0.21, 1.4, 8.55), at(side * 0.7 + 0.21, 1.4, 8.55),
      at(side * 0.7 + 0.21, 1.4, 8.05), at(side * 0.7 - 0.21, 1.4, 8.05)], 0x483944);
  }
}

function terraces(batch: Batch, sport: HallSport): void {
  const style = HALL_STYLE[sport];
  for (const [left, width, seed] of [[104, 157, 0], [379, 157, 120]] as const) {
    const facing = mix(style.stone, 0x20243b, 0.62);
    const coping = mix(style.stone, style.trim, 0.29);
    batch.box(left - 6, 99, width + 12, 28, -0.1, 3.4, facing);
    for (let row = 2; row >= 0; row--) {
      const height = 4 + row * 4.2;
      const depth = 117 - row * 5.7;
      const aisle = left + (seed === 0 ? 64 : 85);
      for (const [from, to] of [[left, aisle], [aisle + 8, left + width]]) {
        batch.box(from, depth - 0.7, to - from, 5.9, 0.1, height, facing);
        batch.box(from, depth + 3.9, to - from, 1.6, height - 0.65, height + 0.22, coping);
      }
      for (let step = 0; step < 2; step++) {
        const top = height - 1.8 - step * 1.9;
        batch.box(aisle, depth + step * 2.85, 8, 2.85, 0.08, top, style.stone);
        batch.box(aisle + 0.25, depth + (step + 1) * 2.85 - 0.6, 7.5, 0.6, top, top + 0.22, coping);
      }
      for (let col = 0; col < 15; col++) {
        const index = seed + col + row * 19;
        const x = left + 5 + col * 10.4 + (row % 2 - 0.5) * 2 + variant(index) * 2;
        if ((x > aisle - 3 && x < aisle + 11) || variant(index + 31) < 0.12) continue;
        spectator(batch, sport, x, depth + 0.45 + variant(index + 3) * 1.65, height - 0.03, index, row);
      }
    }
    batch.box(left - 5, 123.5, width + 10, 2.5, 0, 4.7, facing);
    batch.box(left - 5, 123.5, width + 10, 3.5, 4.7, 5.7, coping);
    for (let i = 0; i < 8; i++) {
      const x = left - 4 + i * (width + 6) / 7;
      batch.box(x - 0.7, 123, 2.8, 4.15, 0, 6.6, style.stone);
      batch.box(x - 1.35, 122.7, 4.1, 4.9, 6.6, 7.4, coping);
      if (i === 7) continue;
      const crown = x + (width + 6) / 14;
      const recess = [[-8, 0.7], [-8, 2.15], [-5, 3.3], [0, 4.35], [5, 3.3], [8, 2.15], [8, 0.7]] as const;
      batch.face(recess.map(([a, z]) => art(crown + a, 126.03, z)), 0x202438);
      verticalPath(batch, crown, 126.4, 0, recess, 0.72, style.stone);
    }
  }
}

function verticalPath(batch: Batch, x: number, depth: number, base: number, points: readonly Point[], width: number, paint: number): void {
  for (let i = 1; i < points.length; i++) {
    const [a, z] = points[i - 1], [b, h] = points[i];
    batch.beam(art(x + a, depth, base + z), art(x + b, depth, base + h), width, paint);
  }
}

function heraldry(sport: HallSport, side: 0 | 1, architecture: Batch) {
  const x = side === 0 ? 76 : 564;
  const y = 119;
  const style = HALL_STYLE[sport];
  architecture.ring(x, y, 7.4, 0, 2.1, 0x354055, 8, 0.86);
  architecture.ring(x, y, 4.5, 2.1, 4.6, style.stone, 8, 0.71);
  architecture.ring(x, y, 1.65, 4.6, 42, 0x88819a);
  architecture.beam(art(x - 13, y + 1, 37.5), art(x + 13, y + 1, 37.5), 1.35, style.trim);
  for (const a of [-13, 13]) architecture.ring(x + a, y + 1, 1.5, 36.5, 39, style.trim, 6, 0.48);
  architecture.ring(x, y, 2.5, 42, 45.5, style.trim, 8, 0.06);

  const flag = new Batch();
  const flagFace = (left: number, right: number, depthLeft: number, depthRight: number, baseLeft: number, baseRight: number, light: number) =>
    flag.face([art(x + left, y + depthLeft, 36.7), art(x + right, y + depthRight, 36.7),
      art(x + right, y + depthRight, baseRight), art(x + left, y + depthLeft, baseLeft)], light);
  flagFace(-11, -6, 1.2, 2.7, 11, 13.5, 0x929292);
  flagFace(-6, 0, 2.7, 1.85, 13.5, 16.5, 0xc5c5c5);
  flagFace(0, 5, 1.85, 2.5, 16.5, 14, 0xb2b2b2);
  flagFace(5, 11, 2.5, 1.4, 14, 11, 0xe2e2e2);
  const hemDepths = [1.2, 2.7, 1.85, 2.5, 1.4];
  const hem: Point[] = [[-11, 11], [-6, 13.5], [0, 16.5], [5, 14], [11, 11]];
  for (let i = 1; i < hem.length; i++) {
    flag.beam(art(x + hem[i - 1][0], y + hemDepths[i - 1], hem[i - 1][1]),
      art(x + hem[i][0], y + hemDepths[i], hem[i][1]), 0.65, 0xefefef);
  }
  const cloth = flag.mesh(`club-${side}-cloth`);
  const group = new Group();
  group.name = `club-${side}-pennant`;
  group.add(cloth);

  const marks: Record<TeamId, readonly (readonly Point[])[]> = {
    rams: [[[-3, 2], [-6, 4], [-7, 2], [-7, -1], [-5, -2], [-4, 0]],
      [[3, 2], [6, 4], [7, 2], [7, -1], [5, -2], [4, 0]], [[-3, 2], [3, 2], [3, -2], [0, -6], [-3, -2], [-3, 2]]],
    foxes: [[[-7, 5], [-2, 2], [2, 2], [7, 5], [6, -1], [0, -6], [-6, -1], [-7, 5]], [[-5, 0], [0, -4], [5, 0]]],
    owls: [[[-6, 4], [-1, 3], [1, 3], [6, 4], [5, -3], [0, -6], [-5, -3], [-6, 4]], [[-5, 1], [-2, 0], [0, -3], [2, 0], [5, 1]]],
    gators: [[[-7, -2], [-4, 2], [1, 2], [3, 0], [7, 0], [6, -4], [-5, -4], [-7, -2]], [[-5, -2], [-1, -2], [0, -3], [1, -2], [6, -2]]],
    bats: [[[-7, 4], [-3, 1], [-2, 4], [0, 2], [2, 4], [3, 1], [7, 4], [6, -3], [3, -2], [0, -6], [-3, -2], [-6, -3], [-7, 4]]],
    hornets: [[[0, 3], [4, 0], [2, -4], [0, -6], [-2, -4], [-4, 0], [0, 3]], [[-3, 1], [-7, 4], [-7, 0], [-4, -1]],
      [[3, 1], [7, 4], [7, 0], [4, -1]], [[-3, -1], [3, -1]]],
  };
  for (const id of TEAM_IDS) {
    const symbol = new Batch();
    const z = y + 3.15;
    verticalPath(symbol, x, z, 25.5, [[0, 8], [8, 5], [8, -2], [0, -8], [-8, -2], [-8, 5], [0, 8]], 0.5, 0xf3ddbc);
    for (const path of marks[id]) verticalPath(symbol, x, z + 0.3, 25.5, path, 1.05, 0xffefd4);
    const crest = symbol.mesh(id);
    crest.visible = false;
    group.add(crest);
  }
  return {
    group,
    setTeam(id: TeamId) {
      group.userData.team = id;
      cloth.material.color.set(TEAMS[id].color);
      for (const crest of group.children.slice(1)) crest.visible = crest.name === id;
    },
  };
}

function centerpiece(batch: Batch, sport: HallSport): void {
  const style = HALL_STYLE[sport];
  const x = 320.25, y = 118;
  const plinth = mix(style.stone, 0x20243c, 0.45);
  batch.box(x - 27, y - 7, 54, 16, -0.8, -0.05, plinth);
  batch.box(x - 26, y - 6, 52, 13.5, -0.05, 1.1, mix(style.stone, style.trim, 0.19));
  for (const side of [-1, 1]) {
    const buttress = x + side * 30.5;
    batch.box(buttress - 2.7, y - 8, 5.4, 13, -0.4, 2.7, plinth);
    batch.box(buttress - 1.9, y - 8, 3.8, 8, 2.7, 9.7, style.stone);
    batch.box(buttress - 2.8, y - 9, 5.6, 10, 9.7, 10.6, mix(style.stone, style.fire, 0.23));
  }
  switch (sport) {
    case "cryptball":
      batch.box(x - 19, y - 5, 38, 10, 0, 3, style.stone);
      batch.box(x - 14, y - 4, 28, 8, 3, 7, style.trim);
      for (const side of [-1, 1]) {
        verticalPath(batch, x + side * 7, y + 3, 10, [[0, 0], [side * 9, 4], [side * 13, 11], [side * 15, 18]], 2.4, style.trim);
      }
      batch.ring(x, y, 7, 7, 12, 0x73637f, 8, 1.25);
      batch.ring(x, y, 8.75, 12, 18.7, 0xa591bc, 8, 0.6);
      batch.ring(x, y, 5.25, 18.7, 24, 0xc9b4d2, 8, 0.05);
      break;
    case "cryptkick":
      for (const side of [-1, 1]) {
        const base = x + side * 18;
        batch.ring(base, y, 6.5, 0, 5, style.trim, 8, 0.83);
        for (let i = 0; i < 8; i++) {
          const phase = i * Math.PI / 4;
          const leaf = art(base + Math.cos(phase) * (4 + i % 3), y + Math.sin(phase) * 2.8, 9 + i % 4 * 3);
          batch.face([art(base - 1.2, y, 4.5), leaf, art(base + 1.6, y + 1, 5)], i % 2 ? 0x5b9b76 : 0x88ad82);
        }
      }
      verticalPath(batch, x, y + 0.5, 1, [[-11, 3], [-7, 6], [0, 8], [7, 6], [11, 3]], 2.3, style.trim);
      break;
    case "cryptcheck":
      batch.box(x - 25, y - 4, 50, 11, 0, 5, 0x52617b);
      batch.box(x - 23, y - 3, 46, 8, 5, 7, 0xabc1d2);
      for (const a of [-15, 0, 15]) {
        batch.box(x + a - 5, y - 1, 10, 6.25, 7, 12, 0x527487);
        batch.box(x + a - 4, y + 5.25, 8, 0.6, 8, 10.7, 0x283b58);
        batch.box(x + a - 5.3, y - 1.4, 10.6, 7.4, 12, 12.85, 0x91bbc9);
        batch.face([art(x + a - 3, y + 5.88, 10.25), art(x + a + 2.8, y + 5.88, 10.25),
          art(x + a + 1.9, y + 5.88, 9.45), art(x + a - 2.3, y + 5.88, 9.45)], 0x70bfd7);
      }
      break;
    case "rift-volley":
      for (const side of [-1, 1]) {
        batch.ring(x + side * 20, y, 5.5, 0, 3, style.trim);
        batch.ring(x + side * 20, y, 3.6, 3, 12, 0x686693);
        batch.ring(x + side * 20, y, 3.6, 12, 17, 0x9aa9ce, 5, 0.05);
      }
      verticalPath(batch, x, y, 1, [[-16, 1], [-14, 10], [-8, 18], [0, 22], [8, 18], [14, 10], [16, 1]], 2, 0xa495ba);
      verticalPath(batch, x, y + 1.2, 4, [[-11, 1], [-10, 8], [0, 18], [10, 8], [11, 1]], 1, 0x697aa0);
      break;
    case "crypt-dodge":
      for (const a of [-16, 0, 16]) {
        const base = x + a;
        batch.box(base - 5, y - 3, 10, 8, 0, 3, style.stone);
        const shield = [[-6, 13], [0, 16], [6, 13], [5, 6], [0, 3], [-5, 6], [-6, 13]] as const;
        batch.face(shield.slice(0, -1).map(([p, z]) => art(base + p, y + 2, z)), a ? 0x854852 : 0x9b6552);
        verticalPath(batch, base, y + 2.4, 0, shield, 1.25, style.trim);
        verticalPath(batch, base, y + 2.4, 0, [[0, 6], [-2, 9], [0, 13], [2, 9], [0, 6]], 0.8, 0xe2b685);
      }
      break;
    case "crypt-guardian":
      batch.box(x - 23, y - 6, 46, 12, 0, 3, style.stone);
      batch.box(x - 18, y - 4, 36, 8, 3, 5, 0x526266);
      for (const side of [-1, 1]) {
        const base = x + side * 15;
        batch.box(base - 3, y - 2, 6, 5, 5, 20, 0x44535e);
        batch.ring(base, y, 4.5, 20, 24, 0x648287, 4, 0.74);
      }
      verticalPath(batch, x, y + 1.3, 2, [[-11, 1], [-10, 11], [0, 19], [10, 11], [11, 1]], 2.2, style.trim);
      break;
  }
}

function sideGalleries(batch: Batch, sport: HallSport): void {
  const style = HALL_STYLE[sport];
  for (const side of [-1, 1]) {
    const x = 320 + side * 278;
    const depth = 212;
    batch.box(x - 14, depth - 10, 28, 20, -2, -0.5, mix(style.stone, 0x181c31, 0.58));
    batch.box(x - 13, depth - 9, 26, 18, -0.5, 1.2, style.stone);
    batch.box(x - 12, depth - 8, 24, 16, 1.2, 2.2, mix(style.stone, style.trim, 0.5));
    switch (sport) {
      case "cryptball": {
        const horn = [[-9, 9], [-7, 13], [-3, 13.5], [0, 10], [3, 13.5], [7, 13], [9, 9]] as const;
        batch.box(x - 9, depth - 5, 18, 10, 2.2, 11, 0x4e445a);
        batch.box(x - 10, depth - 6, 20, 12, 11, 12.2, style.trim);
        batch.ring(x, depth, 5.1, 12.2, 17.5, 0x8c627f, 6, 0.76);
        batch.ring(x, depth, 3.85, 17.5, 22.5, 0xb48c9a, 6, 0.06);
        verticalPath(batch, x, depth + 5.5, 0, horn.map(([a, z]) => [a / 1.3, z - 4]), 1.2, 0xc1a27c);
        break;
      }
      case "cryptkick":
        for (const a of [-7, 7]) {
          const post = x + a;
          batch.ring(post, depth, 4.85, 2.2, 7, 0x827356, 8, 0.92);
          batch.ring(post, depth, 4.6, 7, 8.2, style.trim);
          batch.ring(post, depth, 3.7, 8.2, 11.4, 0x476d60, 8, 0.9);
          for (let i = 0; i < 7; i++) {
            const angle = i * 2.399;
            const tip = art(post + Math.cos(angle) * 5, depth + Math.sin(angle) * 4, 12 + 6 * variant(i + a));
            batch.face([art(post - 1.3, depth, 10), tip, art(post + 1, depth + 1, 10)], i % 2 ? 0x91a37a : 0x5a9474);
          }
        }
        break;
      case "cryptcheck":
        batch.box(x - 11, depth - 3, 22, 7, 2.2, 9.2, 0x4d6480);
        batch.box(x - 9, depth + 4.01, 18, 0.45, 3.5, 8.6, 0x222e48);
        for (let i = 0; i < 8; i++)
          batch.beam(art(x - 8 + i * 2.27, depth + 4.5, 4), art(x - 8 + i * 2.27, depth + 4.5, 8.3), 0.64, 0x668094);
        batch.box(x - 12, depth - 4, 24, 9, 9.2, 10.3, 0x8eb4ca);
        for (const a of [-9, 4, 8]) {
          batch.face([art(x + a, depth + 4.8, 10.4), art(x + a + 2.5, depth + 4.8, 10.4),
            art(x + a + 0.8, depth + 4.2, 7.3 - Math.abs(a) * 0.13)], 0x7cb1ce);
        }
        break;
      case "rift-volley":
        for (const a of [-8, 0, 8]) {
          const height = a ? 13 : 22;
          batch.ring(x + a, depth, 3.9, 2.2, 5.4, 0x72618c);
          batch.ring(x + a, depth, 3.25, 5.4, height, a ? 0x7c7fba : 0x9879c0, 5, 0.78);
          batch.ring(x + a, depth, 2.53, height, height + 4, 0xc0aee3, 5, 0.04);
        }
        break;
      case "crypt-dodge":
        batch.box(x - 11, depth - 5, 22, 10, 2.2, 7, 0x684751);
        batch.box(x - 11, depth - 4.5, 22, 1.8, 7, 14, style.stone);
        for (const a of [-8, 0, 8]) {
          batch.ring(x + a, depth, 2.9, 7, 9, 0x9a6158, 8, 1.05);
          batch.ring(x + a, depth, 3.05, 9, 11.2, 0xb47e62, 8, 0.55);
        }
        batch.box(x - 11, depth + 3.5, 22, 1.4, 7, 8.6, style.trim);
        break;
      case "crypt-guardian":
        batch.ring(x, depth, 7, 2.2, 4.3, style.stone, 4);
        batch.ring(x, depth, 5.7, 4.3, 20, 0x495965, 4, 0.82);
        batch.ring(x, depth, 4.67, 20, 25, 0x617a81, 4, 0.07);
        verticalPath(batch, x, depth + 3.9, 12,
          [[0, 5], [-2, 0], [0, -5], [2, 0], [0, 5], [0, -2]], 0.62, 0x6c9d9c);
        break;
    }
  }
}

export function buildStands(sport: HallSport) {
  const style = HALL_STYLE[sport];
  const architecture = new Batch();
  const flames = new Batch();
  terraces(architecture, sport);
  centerpiece(architecture, sport);
  sideGalleries(architecture, sport);
  const clubs = [heraldry(sport, 0, architecture), heraldry(sport, 1, architecture)] as const;

  for (const [i, [x, y]] of HALL_FIXTURES.entries()) {
    const tall = i === 0 || i === 1;
    const base = tall ? 13 : 8;
    const bounce = mix(style.stone, style.fire, 0.18);
    const rim = mix(style.trim, style.fire, 0.29);
    architecture.ring(x, y, 7.3, 0, 1.2, mix(style.stone, 0x14192a, 0.5), 8, 0.9);
    architecture.ring(x, y, 6.57, 1.2, 2.6, bounce, 8, 0.72);
    architecture.ring(x, y, 3.6, 2.6, base - 2, style.stone, 6, 0.77);
    architecture.ring(x, y, 3.1, base - 2, base + 1.8, bounce, 8, 1.54);
    architecture.ring(x, y, 5.05, base + 1.8, base + 2.25, rim);
    if (sport === "cryptcheck" || sport === "rift-volley" || sport === "crypt-guardian") {
      flames.ring(x, y, 2.65, base + 2.5, base + 7, style.fire, 5, 0.75);
      flames.ring(x, y, 1.95, base + 7, base + (tall ? 13 : 10.5), style.core, 5, 0.1);
      for (const a of [-1, 1]) architecture.beam(art(x + a * 4, y, base + 2), art(x + a * 3.2, y, base + 9), 0.72, style.trim);
    } else {
      flames.ring(x, y, 3.7, base + 2.3, base + 5.3, style.fire, 7, 0.73);
      flames.ring(x - 0.8, y - 0.35, 2.6, base + 4.8, base + (tall ? 12.3 : 10), style.fire, 6, 0.12);
      flames.ring(x + 1.7, y, 1.8, base + 4.3, base + 8.6, style.fire, 5, 0.07);
      flames.ring(x - 0.15, y + 0.65, 2.35, base + 2.5, base + 7.4, style.core, 6, 0.02);
    }
  }

  const lamp = flames.mesh("lamp-flames");
  return {
    objects: [architecture.mesh("terraces-and-fixtures"), ...clubs.map(club => club.group), lamp, buildAtmosphere(sport)],
    clubs,
    sample(tick: number, reduced: boolean) {
      const beat = reduced ? 0 : 0.62 * Math.sin(tick * 0.11) + 0.38 * Math.sin(tick * 0.19 + 1.2);
      lamp.material.color.setScalar(0.88 + beat * 0.12);
    },
  };
}
