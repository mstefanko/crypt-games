import { YARD_MAP } from "../../sim/modes/snowball/maps";
import { snowballStandardBlend, snowballVistaRear } from "../snowball-camera";
import { TIMBER_PASS_MAP_ID } from "../snowball-lodge-layout";
import { Vector3 } from "three";
import { STANDARD_CAMERA, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { paintingAdjustment, paintingVertex } from "./winter-painting";
import { DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import {
  DoubleSide, Float32BufferAttribute, MeshBasicMaterial, type Group, type Texture,
} from "three";
import { SNOW_COVER } from "../../sim/modes/snowball/spec";
import { projectCourt, unprojectCourt } from "../projection";
import { timberGround } from "../../sim/modes/snowball/terrain";
import { slopeSnow } from "./timber-relief";
import { clearingBanks, TRAIL_LAMPS, trailBulb } from "../winter-clearing";
import { addWinterLanterns } from "./winter-lanterns";
import type { WinterPaint } from "./court-paint";
import { lodgePoint, paintedFir } from "./winter-painting";
import { randomSequence, tint, WinterMesh, type Point } from "./winter-mesh";
import { SnowPrints, castCover, castFir } from "./winter-snow-light";

const horizon = 0x9699d1;
const snow = 0xbac6e9;
const light = 0xdce5f5;
const crust = 0x99a7d4;

export function winterMaterial() {
  return new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, toneMapped: false });
}

function ground(y: number) {
  return tint(horizon, snow, Math.min(1, Math.max(0, (y - 118) / 100)));
}

const bands = [119, 124, 131, 144, 161, 181, 204, 229, 253, 278, 302, 325, 349, 380, 425, 490, 560, 680, 790, 4096];
const columns = [-4096, -120, -28, 65, 154, 241, 325, 409, 496, 573, 660, 770, 4096];
function snowColor(x: number, y: number) {
  const wave = .5 + .5 * Math.cos((y - x * .21) * .051);
  const sweep = .5 + .5 * Math.sin(x * .012 + y * .022);
  const base = y <= 305 ? ground(y) : tint(snow, horizon, Math.min(.42, (y - 305) / 490));
  const hollow = .5 + .5 * Math.sin(x * .028 + y * .037 + Math.cos(y * .047) * 1.6);
  const surface = tint(tint(base, 0x788bc6, (.15 + .24 * hollow) * wave), 0xf8e2ee, .42 * sweep);
  // The extra foreground on portrait screens falls into blue twilight.
  return tint(surface, 0x394678, Math.min(1, Math.max(0, (y - 360) / 370)));
}

function snowAt(x: number, y: number) {
  const col = columns.findIndex(value => value > x), row = bands.findIndex(value => value > y);
  const left = columns[col - 1]!, right = columns[col]!;
  const near = bands[row - 1]!, far = bands[row]!;
  const u = (x - left) / (right - left), v = (y - near) / (far - near);
  // Sample the same triangle as the snowfield, using its vertex gradient.
  return u >= v
    ? tint(tint(snowColor(left, near), snowColor(right, near), (u - v) / (1 - v)), snowColor(right, far), v)
    : tint(tint(snowColor(left, near), snowColor(left, far), (v - u) / (1 - u)), snowColor(right, far), u);
}

function surface(paint?: Texture, map = YARD_MAP) {
  const terrain = new WinterMesh();
  const timber = map.identity.id === TIMBER_PASS_MAP_ID;
  // Snow bands are already in art space. Bypass the tapered court mapping,
  // whose inverse becomes singular far beyond the playable rear edge.
  const snowPlane = ([x, y, lift]: Point): Point => [x, lift * LIFT_SCALE, y * DEPTH_SCALE];
  // Fill beyond the original rear edge when the view turns across the yard.
  // The extra bands use the same plane, snow tint and texture as the clearing.
  const fieldBands = [-300, -155, -30, 60, 95, ...bands];
  if (timber) {
    // Keep the apron in art space and subdivide only where there is relief.
    const west = projectCourt(-520, -90, "snowball", map);
    const east = projectCourt(520, -90, "snowball", map);
    const grid = (a: number, b: number) => {
      const segments = Math.ceil((b - a) / 5);
      return Array.from({ length: segments + 1 }, (_, i) => a + (b - a) * i / segments);
    };
    const xSamples = [...new Set([...columns, ...grid(west.x, east.x)])].sort((a, b) => a - b);
    const ySamples = [...new Set([...fieldBands, ...grid(fieldBands[0]!, west.y)])].sort((a, b) => a - b);
    const rows = ySamples.map(y => xSamples.map(x => {
      const world = unprojectCourt(x, y, "snowball", map);
      const color = snowColor(x, y);
      return {
        point: [x, y, timberGround(world.x, world.y)] as Point,
        color: slopeSnow(color, world.x, world.y),
      };
    }));
    for (let row = 1; row < rows.length; row++) {
      const near = rows[row - 1]!, far = rows[row]!;
      for (let col = 1; col < xSamples.length; col++) {
        const a = near[col - 1]!, b = near[col]!, c = far[col]!, d = far[col - 1]!;
        terrain.shadedQuad(a.point, b.point, c.point, d.point, [a.color, b.color, c.color, d.color], snowPlane);
      }
    }
  } else {
    for (let row = 1; row < fieldBands.length; row++) {
      const a = fieldBands[row - 1]!, b = fieldBands[row]!;
      for (let i = 1; i < columns.length; i++) {
        const left = columns[i - 1]!, right = columns[i]!;
        terrain.shadedQuad([left, a, 0], [right, a, 0], [right, b, 0], [left, b, 0],
          [snowColor(left, a), snowColor(right, a), snowColor(right, b), snowColor(left, b)], snowPlane);
      }
    }
  }
  if (map === YARD_MAP) {
    sculptBanks(terrain);
    packedTracks(terrain);
  }
  const material = winterMaterial();
  material.map = paint ?? null;
  // The first seven art units of snow overlap the distant treeline in haze.
  material.transparent = material.forceSinglePass = true;
  const standardSnow = { value: 1 };
  const screenUp = { value: new Vector3() };
  const snowSeam = { value: 0 };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { standardSnow, screenUp, snowSeam });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
        uniform float standardSnow;
        uniform vec3 screenUp;
        uniform float snowSeam;
        varying float snowDepth;
        varying vec2 snowPoint;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        snowPoint = vec2(position.x, position.z / ${DEPTH_SCALE});
        snowDepth = mix(snowSeam - dot(screenUp, position), snowPoint.y - 119., standardSnow);`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float standardSnow;\nvarying float snowDepth;\nvarying vec2 snowPoint;")
      .replace("#include <map_fragment>", `
        #ifdef USE_MAP
          vec3 snow = texture2D(map, vMapUv).rgb;
          vec2 edge = min(vMapUv, 1.0 - vMapUv);
          float blend = smoothstep(-0.06, 0.055, min(edge.x, edge.y));
          diffuseColor.rgb *= mix(vec3(1.0), 0.35 + snow * vec3(1.16, 1.17, 0.85), blend);
        #endif`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        if (snowDepth <= 0.) discard;
        diffuseColor.a *= smoothstep(0., 10., snowDepth);
        if (standardSnow < 1.) {
          float apron = 1. - smoothstep(25., 119., snowPoint.y);
          float wind = sin(snowPoint.x * .023 + snowPoint.y * .038) * cos(snowPoint.y * .066 - snowPoint.x * .012);
          diffuseColor.rgb *= 1. + apron * wind * .1 * (1. - standardSnow);
        }`);
  };
  const field = terrain.mesh(material, "alpine snowfield");
  const positions = field.geometry.getAttribute("position");
  const uv: number[] = [];
  for (let i = 0; i < positions.count; i++) {
    uv.push(positions.getX(i) / 640, 1 - (positions.getZ(i) / DEPTH_SCALE - 112) / 329);
  }
  field.geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  field.renderOrder = -3;
  return {
    field,
    align(basis: CameraBasis) {
      standardSnow.value = timber ? 0 : snowballStandardBlend(basis);
      screenUp.value.fromArray(basis.up);
      snowSeam.value = basis.offsetY - snowballVistaRear(basis, map) + 1;
    },
  };
}

function sculptBanks(mesh: WinterMesh) {
  const banks = clearingBanks();
  const rows = banks.map(section => section.map(({ x, y, lift, lee }, row) => {
    const foot = projectCourt(x, y, "snowball");
    const base = snowAt(foot.x, Math.max(119, foot.y));
    const colors = [
      base, tint(base, 0x585c95, .50 * lee), tint(base, 0x8a9acc, .34 * lee),
      tint(base, 0xf5e8f5, .74 * lee), tint(base, 0xdddaf1, .44 * lee), base,
    ];
    let color = colors[row]!;
    for (const lamp of TRAIL_LAMPS) {
      const bulb = trailBulb(lamp);
      const distance = Math.hypot((x - bulb.x) * .067, (y - bulb.y - 2) * .104);
      color = tint(color, 0xffc998, Math.max(0, 1 - distance) * .34 * Math.min(1, lift));
    }
    return { point: [x, y, lift + .046] as Point, color };
  }));
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i]!, b = rows[(i + 1) % rows.length]!;
    for (let j = 1; j < a.length; j++) {
      const nearA = a[j - 1]!, nearB = b[j - 1]!, farA = a[j]!, farB = b[j]!;
      mesh.shadedQuad(nearA.point, nearB.point, farB.point, farA.point,
        [nearA.color, nearB.color, farB.color, farA.color]);
    }
  }
}

function pathPoint(path: readonly (readonly [number, number])[], i: number, t: number) {
  const a = path[Math.max(0, i - 1)]!, b = path[i]!, c = path[i + 1]!, d = path[Math.min(path.length - 1, i + 2)]!;
  const at = (a: number, b: number, c: number, d: number) =>
    .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  return { x: at(a[0], b[0], c[0], d[0]), y: at(a[1], b[1], c[1], d[1]) };
}

function packedTracks(mesh: WinterMesh) {
  const runner = [[270, 13], [240, 17], [206, 22], [158, 38], [112, 48], [54, 55], [-22, 57], [-80, 58], [-114, 59]] as const;
  const boots = [[-40, -28], [-45, -13], [-59, -1], [-82, 13], [-104, 21], [-132, 24]] as const;
  let lastX = 0, lastY = 0, spacing = 0, step = 0;
  for (let i = 0; i < boots.length - 1; i++) {
    for (let j = 0; j <= 18; j++) {
      const { x, y } = pathPoint(boots, i, j / 18);
      if (i === 0 && j === 0) { lastX = x; lastY = y; continue; }
      const dx = x - lastX, dy = y - lastY;
      const distance = Math.hypot(dx, dy);
      spacing += distance;
      if (spacing > 6.25 && distance > .01) {
        const side = step++ % 2 ? -1.95 : 1.95;
        const bx = x + side * dy / distance, by = y - side * dx / distance;
        const foot = projectCourt(bx, by, "snowball");
        const base = snowAt(foot.x, foot.y);
        mesh.block(bx, by + .56, .034, 2.55, 1.7, .006, base, tint(base, light, .23));
        mesh.block(bx, by, .038, 2.12, 1.45, .01, base, tint(base, 0x807cb5, .24), .004);
        spacing -= 6.25;
      }
      lastX = x; lastY = y;
    }
  }
  for (const offset of [-2.1, 2.1]) {
    let previous: Point | undefined;
    for (let i = 0; i < runner.length - 1; i++) {
      for (let j = 0; j <= 9; j++) {
        const { x, y } = pathPoint(runner, i, j / 9);
        const current: Point = [x, y + offset, .043];
        if (previous) {
          const alpha = .23 + Math.sin(i * 1.3 + j * .42) * .10;
          const foot = projectCourt(x, y, "snowball");
          const base = snowAt(foot.x, foot.y);
          const rgb = tint(base, 0x767bad, alpha);
          mesh.quad(previous, current, [x, y + offset + .67, .043],
            [previous[0], previous[1] + .67, .043], rgb, tint(base, light, .16));
        }
        previous = current;
      }
    }
  }
}

type Tree = readonly [x: number, y: number, width: number, depth: number, height: number];

function drift(mesh: WinterMesh, x: number, y: number, width: number, depth: number, height: number, seed: number) {
  const foot = projectCourt(x, y, "snowball");
  const base = snowAt(foot.x, foot.y);
  mesh.rings(x, y, width, depth, 11, [[.04, 1, base], [height * .27, .84, tint(base, 0x839acb, .23)],
    [height * .86, .47, tint(base, 0xe3ddf1, .37)], [height, 0, tint(base, 0xe3e7f5, .51)]], seed, .11);
}

function woodpile(mesh: WinterMesh, x: number, y: number) {
  const rear = y - 5, front = y + 5;
  const bark = [0x704c56, 0xa16856, 0x825455, 0x583f55];
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 5 - row; i++) {
      const a = x + (i - 2 + row * .5) * 4.4;
      const h = 2.3 + row * 3.35;
      const end = front + Math.sin(i * 7 + row) * 1.65;
      mesh.beam([a, rear + i * .4, h + .22], [a + .45, end, h],
        2.35, 2.2, 7, bark, 0xc79069);
      mesh.beam([a + .45, end, h], [a + .45, end + .07, h], 1.38, 1.36, 6,
        [0xa5705e], 0xa5705e);
      mesh.beam([a + .45, end + .07, h], [a + .45, end + .14, h], .77, .76, 5,
        [0xc99774], 0xc99774);
    }
  }
  mesh.rings(x, y + 2.25, 8.9, 5.8, 9, [[9.35, 1, 0x8e9dc7], [10.75, .92, 0xc8d8ee],
    [11.7, .49, light], [11.8, 0, light]], 88);
}

function trailSign(mesh: WinterMesh, x: number, y: number) {
  mesh.block(x, y, 0, 3.6, 3, 19, 0x7f5a65, 0xb48070, .35);
  mesh.block(x + 2.7, y + 1.1, 11.5, 15.4, 1.7, 5.55, 0x2e6265, 0x749e98, .25);
  const a = x + 10.2, b = y + 2;
  mesh.triangle([a, b, 11.5], [a + 4.2, b, 14.4], [a, b, 17.05], 0x568c84, 0x85ae9b, 0x669b8b);
  mesh.quad([x - .7, b, 13.45], [x + 7, b, 13.45], [x + 7, b, 14.6], [x - .7, b, 14.6], 0xe3e4db);
  mesh.triangle([x + 5.9, b, 12.37], [x + 8.9, b, 14.02], [x + 5.9, b, 15.67], 0xe3e4db);
  mesh.rings(x + 1.75, y + 1.1, 7.2, 1.6, 9,
    [[16.85, 1, crust], [18.1, .88, light], [18.35, 0, light]], 91);
}

function sled(mesh: WinterMesh, x: number, y: number) {
  for (const edge of [-1, 1]) {
    const a = x + edge * 4.5;
    mesh.beam([a, y - 8, 1.3], [a + 2, y + 6, 1.3], .59, .56, 5, [0x454359, 0x72758b]);
    mesh.beam([a - 1, y - 10, 3.85], [a, y - 8, 1.3], .56, .59, 5, [0x454359, 0x777590]);
    for (const row of [-4, 3]) mesh.block(a + .85, y + row, 1.05, 1.15, 1.35, 2.85, 0x634756, 0xb4826d);
  }
  for (let i = 0; i < 5; i++) {
    const a = x - 3.6 + i * 2.1;
    mesh.beam([a, y - 7.8, 4], [a + 2, y + 5.7, 4], .97, .95, 4,
      [0xa35355, 0xb9675c, 0xcd866c, 0x8e505c]);
  }
}

function rockyBank(mesh: WinterMesh, shadows: SnowPrints, x: number, y: number, span: number, seed: number) {
  const random = randomSequence(seed);
  for (let i = 0; i < 5; i++) {
    const left = x + (i - 2) * span * .36 + (random() - .5) * 7;
    const depth = y + (random() - .5) * 8;
    const width = span * (.25 + random() * .26);
    const height = 1.6 + random() * 4.2;
    const cap = height + .9 + random();
    mesh.rings(left, depth, width, width * .61, 6, [
      [.02, 1, 0x797795], [height * .42, .96, 0x827d96], [height, .67, 0x9d95aa],
    ], seed + i, .24);
    mesh.rings(left - 1, depth - .4, width, width * .64, 7, [
      [height * .5, .84, 0xacb3d8], [height, .8, 0xdad9ef], [cap, .39, 0xede5f3], [cap + .23, 0, 0xefedf7],
    ], seed ^ (53 + i), .23);
    shadows.pool(left, depth + 1.25, width, width * .55, 0x515482, .24);
    shadows.cast([[left - width * .76, depth, .3], [left + width * .76, depth + .5, .3],
      [left, depth + width * .51, height]], 2, .24);
  }
  for (let tuft = 0; tuft < 3; tuft++) {
    const a = x + (random() - .5) * span * 2, b = y + 5 + random() * 4;
    const red = tuft % 2 ? 0xb96d64 : 0x9b737a;
    for (let stem = 0; stem < 6; stem++) {
      const dx = (random() - .5) * 5, dy = (random() - .5) * 2.6, top = 2.1 + random() * 3.7;
      mesh.beam([a, b, 0], [a + dx, b + dy, top], .24, .1, 3, [0x7e5b75, 0xb08585]);
      if (stem === 3) {
        mesh.rings(a + dx, b + dy, .59, .56, 5, [[top - .35, .63, 0x8e4c59], [top + .18, 1, red],
          [top + .52, 0, 0xe29a86]], seed + stem);
      }
    }
  }
}

export function buildWinterYard(group: Group, paint?: WinterPaint) {
  const mesh = new WinterMesh();
  const grove = new WinterMesh();
  const shadows = new SnowPrints(.069);
  const lamps = new SnowPrints(.082);

  // Each bank has its own silhouette and a foreground gap beside the players.
  const trees: readonly Tree[] = [
    [-302, -80, 15, 9, 43], [-330, -72, 19, 10, 63],
    [-319, 8, 20, 11, 70], [-292, 19, 15, 9, 46],
    [-284, 133, 14, 8, 48],
    [309, -83, 20, 12, 69], [288, -76, 12, 8, 42],
    [291, 32, 17, 9, 54], [317, 56, 21, 13, 72],
    [291, 89, 13, 8, 36], [284, 134, 15, 8, 49],
  ];
  for (const [i, [a, b, w, d, h]] of trees.entries()) {
    paintedFir(grove, a, b, w, d, h, 124 + i, 0xe0e5f4);
    castFir(shadows, a, b, w, d, h);
    drift(mesh, a - 2, b + 1, w * .58, d * .65, 2.4, 314 + i);
  }
  // Frame the lower corners and the extra snow visible on tall displays.
  // Perspective widens the near trees. Set their roots farther down the
  // slope so they stay tall without raising the crowns into a playable lane.
  for (const sign of [-1, 1]) {
    for (const [a, b, w, d, h, seed] of [
      [195, 211, 23, 14, 99, 296], [128, 258, 24, 15, 108, 117],
    ]) {
      paintedFir(grove, sign * a, b, w, d, h, seed + sign, 0xd8deef);
      castFir(shadows, sign * a, b, w, d, h);
    }
  }
  addWinterLanterns(group, mesh, shadows);
  for (const lamp of TRAIL_LAMPS) {
    const bulb = trailBulb(lamp);
    lamps.pool(bulb.x - lamp.arm * 3, bulb.y + 2.7, 21, 12, 0xffad71, .30);
    lamps.pool(bulb.x, bulb.y + .8, 9, 5.5, 0xffd3a0, .36);
  }
  rockyBank(mesh, shadows, -295, -45, 7.2, 389);
  rockyBank(mesh, shadows, 286, 49, 10, 433);
  rockyBank(mesh, shadows, -217, 124, 9.5, 120);
  rockyBank(mesh, shadows, 224, 140, 10.5, 172);
  rockyBank(mesh, shadows, 107, 118, 7.3, 251);
  const random = randomSequence(10131);
  for (let i = 0; i < 24; i++) {
    const side = i % 2 ? -1 : 1;
    const a = i < 14 ? side * (273 + random() * 76) : -230 + random() * 460;
    const b = i < 14 ? -87 + random() * 180 : 119 + random() * 54;
    drift(mesh, a, b, 5 + random() * 22, 2 + random() * 6.2, 1.1 + random() * 3.1, 548 + i);
  }
  for (const [a, b, w, d, height] of [[-286, -18, 27, 8, 4], [278, -49, 21, 7, 4],
    [-213, 118, 27, 8, 4.5], [200, 127, 34, 8, 5.2], [299, 81, 32, 9, 5.5]]) {
    drift(mesh, a, b, w, d, height, 91 + a);
  }
  trailSign(mesh, -268, -43);
  woodpile(mesh, 275, -51);
  sled(mesh, 268, 8);
  shadows.cast([[-269, -43, 0], [-267, -43, 0], [-270, -43, 19], [-255, -42, 16]], 1.5, .27);
  shadows.cast([[264, 1, 4], [272, 1, 4], [276, 14, 3], [265, 14, 3]], 1.9, .24);
  shadows.cast([[266, -49, 10], [283, -48, 10], [286, -46, 2], [265, -45, 2]], 1.8, .26);

  for (const prop of SNOW_COVER) castCover(shadows, prop);
  const cabin = SNOW_COVER.find(prop => prop.kind === "yard-cabin")!;
  for (const [sourceX, offset, width, depth, alpha] of [[379, 7.7, 19, 9, .20], [1161, 8.8, 21, 10, .22],
    [767, 4.1, 9, 7, .19]]) {
    const [x, y] = lodgePoint(cabin, sourceX, 964);
    lamps.pool(x, y + offset, width, depth, 0xffb77b, alpha);
  }
  const firMaterial = winterMaterial();
  firMaterial.map = paint?.grove ?? null;
  firMaterial.alphaTest = .38;
  firMaterial.alphaToCoverage = true;
  const adjustment = { value: paintingAdjustment(STANDARD_CAMERA, new Vector3()) };
  firMaterial.onBeforeCompile = shader => {
    shader.uniforms.paintAdjustment = adjustment;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\n" + paintingVertex)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed = adjustedPainting(transformed);");
  };
  const treesBatch = grove.mesh(firMaterial, "alpine painted grove");
  treesBatch.visible = Boolean(paint);
  const { field, align } = surface(paint?.snow);
  group.add(field, mesh.mesh(winterMaterial(), "alpine trails and sideline woods"), treesBatch,
    shadows.mesh(winterMaterial(), "alpine cast shadows", -2),
    lamps.mesh(winterMaterial(), "amber reflections on snow", -1));
  let previousBasis: CameraBasis | undefined;
  return (basis: CameraBasis) => {
    if (basis === previousBasis) return;
    previousBasis = basis;
    align(basis);
    paintingAdjustment(basis, adjustment.value);
  };
}

export function buildTrialField(group: Group, paint: WinterPaint | undefined, map: typeof YARD_MAP) {
  const { field, align } = surface(paint?.snow, map);
  group.add(field);
  if (paint && map.identity.id !== TIMBER_PASS_MAP_ID) {
    const grove = new WinterMesh(([x, y, h]) => {
      const foot = projectCourt(x, y, "snowball", map);
      return [foot.x, h * LIFT_SCALE, foot.y * DEPTH_SCALE];
    });
    const edge = map.bounds.halfLength / 256;
    const rear = -map.bounds.halfWidth / 256;
    for (const [i, [x, y, h]] of [[-17, -17, 55], [4, -9, 68], [24, 17, 72], [42, 43, 94]].entries()) {
      for (const side of [-1, 1]) {
        paintedFir(grove, side * (edge + x), rear + y, 19, 11, h, i, 0xd8dbee, false, map);
      }
    }
    const material = winterMaterial();
    material.map = paint.grove;
    material.alphaTest = .36;
    group.add(grove.mesh(material, "trial alpine treeline"));
  }
  let previous: CameraBasis | undefined;
  return (basis: CameraBasis) => {
    if (basis !== previous) align(basis);
    previous = basis;
  };
}
