import { isHighlandMap } from "../../sim/modes/snowball/maps/types";
import { artPoint } from "@onepage/game-runtime-three";
import { DEPTH_SCALE, type CameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { Box3, Color, Group, Mesh, Plane, Vector3, Vector4, type Material, type MeshStandardMaterial } from "three";
import type { CompiledSnowballMap, SnowballCover } from "../../sim/modes/snowball/maps";
import { timberGround } from "../../sim/modes/snowball/terrain";
import { SNOW_TEAM_BALL_LIMIT } from "../../sim/modes/crypt-dodge/spec";
import { SNOWBALL_MAX_SHOTS, SNOWBALL_SEATS } from "../../sim/modes/snowball/spec";
import { FIXED } from "../../sim/rules";
import { lodgeCoverType, lodgeLayout, lodgeWallSections, LODGE_WALL_HEIGHT, timberCoverType } from "../snowball-lodge-layout";
import { paintTimberCover, paintTimberFir, paintTimberGround, timberEdgeFirs } from "../snowball-lodge-timber";
import { snowballOpeningFootprint } from "../snowball-map-view";
import { ballCentre } from "./athlete-ball";
import type { LodgeKit } from "./lodge-kit";
import type { PoseBounds } from "./pose-bounds";
import type { CourtFrame } from "./types";
import { WinterMesh, type Point } from "./winter-mesh";
import { winterMaterial } from "./winter-yard";
import { slopeSnow } from "./timber-relief";

type Project = (point: Point) => Point;
type ScreenBounds = Pick<PoseBounds, "left" | "right" | "top" | "bottom">;

function drawBlock(parent: Group, project: Project, prop: SnowballCover, height: number, side: number, top: number) {
  const mesh = new WinterMesh(project);
  mesh.block(prop.x, prop.y, 0, prop.width, prop.depth, height, side, top,
    Math.min(1, prop.width / 9, prop.depth / 9));
  parent.add(mesh.mesh(winterMaterial(), prop.id));
}

function kitFinish(material: MeshStandardMaterial) {
  material.color.multiplyScalar(.62);
  if (material.name === "MI_WindowGlass") {
    material.emissive.set(0xbd783c);
    material.emissiveIntensity = .55;
    material.color.set(0x845b47);
  }
}

function timberFinish(material: MeshStandardMaterial) {
  switch (material.name) {
    case "Snow": material.color.setHex(0xd3e2ef); break;
    case "Green": material.color.setHex(0x567c74); break;
    case "Rock": material.color.setHex(0x768299); break;
    case "MI_Banner": material.color.setHex(0xf2bc94); break;
    default: material.color.multiplyScalar(.78);
  }
}

function meshFaces(mesh: WinterMesh) {
  return (points: readonly Point[], color: number) => {
    for (let i = 2; i < points.length; i++) mesh.triangle(points[0]!, points[i - 1]!, points[i]!, color);
  };
}

function timberScenery(group: Group, map: CompiledSnowballMap, project: Project, kit?: LodgeKit) {
  const ground = new WinterMesh(([x, y, h]) => {
    const lift = timberGround(x, y);
    // Separate overlapping trail layers enough to clear the triangulated slope.
    return project([x, y, lift + h + Math.min(1, lift) * (h - .015) * 28]);
  });
  const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const span = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const drape = (a: Point, b: Point, c: Point, color: number) => {
    if (Math.min(a[1], b[1], c[1]) < -90 && Math.max(span(a, b), span(b, c), span(c, a)) > 8) {
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
      drape(a, ab, ca, color); drape(ab, b, bc, color); drape(ca, bc, c, color); drape(ab, bc, ca, color);
      return;
    }
    ground.triangle(a, b, c, slopeSnow(color, a[0], a[1]), slopeSnow(color, b[0], b[1]), slopeSnow(color, c[0], c[1]));
  };
  paintTimberGround(map, (points, color) => {
    for (let i = 2; i < points.length; i++) drape(points[0]!, points[i - 1]!, points[i]!, color);
  });
  group.add(ground.mesh(winterMaterial(), "highland ground details"));
  const trees = new Group();
  group.add(trees);
  const grounded: Project = ([x, y, h]) => project([x, y, h + timberGround(x, y)]);
  const fallback = new WinterMesh(grounded);
  for (const fir of timberEdgeFirs(map)) {
    if (kit?.has("pine")) kit.place(trees, "pine", fir, grounded, timberFinish);
    else paintTimberFir(meshFaces(fallback), fir);
  }
  if (kit?.has("pine")) kit.batch(trees);
  else trees.add(fallback.mesh(winterMaterial(), "spruce clusters beyond the snow edge"));
}

const maskLimit = SNOWBALL_SEATS + Math.max(SNOWBALL_MAX_SHOTS, SNOW_TEAM_BALL_LIMIT);

// Mask only the face fragments in front of an intersecting silhouette.
// Compare depth at the fragment so a long wall cannot hide a player at one end.
function cutaway(group: Group, clippedBounds?: Box3) {
  const bounds = clippedBounds ?? new Box3().setFromObject(group);
  const materials = new Set<Material>();
  group.traverse(child => {
    if (child instanceof Mesh) {
      for (const material of [child.material].flat() as Material[]) materials.add(material);
    }
  });
  const maskCount = { value: 0 };
  const cutMasks = { value: Array.from({ length: maskLimit }, () => new Vector4()) };
  const cutDepths = { value: new Float32Array(maskLimit) };
  const cutRight = { value: new Vector3() }, cutUp = { value: new Vector3() };
  const cutOffset = { value: new Vector3() };
  for (const material of materials) {
    const originalCompile = material.onBeforeCompile.bind(material);
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      originalCompile(shader, renderer);
      Object.assign(shader.uniforms, { maskCount, cutMasks, cutDepths, cutRight, cutUp, cutOffset });
      shader.vertexShader = "varying vec3 lodgePosition;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\nlodgePosition = transformed;");
      shader.fragmentShader = `
        varying vec3 lodgePosition;
        uniform int maskCount;
        uniform vec4 cutMasks[${maskLimit}];
        uniform float cutDepths[${maskLimit}];
        uniform vec3 cutRight, cutUp, cutOffset;
      ` + shader.fragmentShader.replace("#include <color_fragment>", `
        #include <color_fragment>
        if (maskCount > 0) {
          vec2 screen = cutOffset.xy + vec2(dot(cutRight, lodgePosition), -dot(cutUp, lodgePosition));
          float depth = dot(vec2(-cutRight.z, cutRight.x), lodgePosition.xz);
          float cover = 1.0;
          for (int i = 0; i < ${maskLimit}; i++) {
            if (i >= maskCount) break;
            if (depth <= cutDepths[i]) continue;
            vec4 area = cutMasks[i];
            vec2 delta = (screen - area.xy) / area.zw;
            cover = min(cover, mix(.12, 1.0, smoothstep(.63, 1., dot(delta, delta))));
          }
          float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(.06711056, .00583715))));
          if (noise > cover) discard;
        }
      `);
    };
    material.customProgramCacheKey = () => key + "-lodge-reveal";
  }
  let previous: CameraBasis | undefined;
  let screen: ScreenBounds;
  let nearest = 0;
  const overlap = (p: ScreenBounds) =>
    p.left < screen.right && p.right > screen.left && p.top < screen.bottom && p.bottom > screen.top;
  return (frame: CourtFrame, basis: CameraBasis, poses: ReadonlyMap<string, PoseBounds>) => {
    const depth = (u: number, v: number) => -u * basis.right[2] + v * basis.right[0];
    if (basis !== previous) {
      cutRight.value.fromArray(basis.right);
      cutUp.value.fromArray(basis.up);
      cutOffset.value.set(basis.offsetX, basis.offsetY, 0);
      screen = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
      nearest = -Infinity;
      for (const u of [bounds.min.x, bounds.max.x]) {
        for (const v of [bounds.min.y, bounds.max.y]) {
          for (const w of [bounds.min.z, bounds.max.z]) {
            const p = basis.projectWorld(u, v, w);
            nearest = Math.max(nearest, depth(u, w));
            screen.left = Math.min(screen.left, p.x); screen.right = Math.max(screen.right, p.x);
            screen.top = Math.min(screen.top, p.y); screen.bottom = Math.max(screen.bottom, p.y);
          }
        }
      }
      previous = basis;
    }
    maskCount.value = 0;
    const mask = ({ left, right, top, bottom }: ScreenBounds, layer: number) => {
      if (maskCount.value >= maskLimit || layer >= nearest || !overlap({ left, right, top, bottom })) return;
      cutMasks.value[maskCount.value]!.set((left + right) / 2, (top + bottom) / 2, (right - left) / 2 + 4, (bottom - top) / 2 + 4);
      cutDepths.value[maskCount.value++] = layer;
    };
    // Opponents and their shots must not punch holes in Timber cover.
    const timber = isHighlandMap(frame.state.snowballMap?.id);
    for (const actor of frame.actors) {
      if (actor.alpha <= .08 || timber && actor.id !== frame.state.controlledId) continue;
      const pose = poses.get(actor.id);
      if (pose && pose.left < pose.right && pose.top < pose.bottom)
        mask(pose, depth(actor.x, actor.y * DEPTH_SCALE));
    }
    if (timber) return;
    for (const ball of frame.balls) {
      if (ball.holderId || ball.alpha <= .08) continue;
      const center = ballCentre(ball, frame.state.sportId);
      const p = basis.projectWorld(center.x, center.y, center.z);
      const r = ball.radius + 2;
      mask({ left: p.x - r, right: p.x + r, top: p.y - r, bottom: p.y + r }, depth(center.x, center.z));
    }
  };
}

function roomFloor(group: Group, project: Project, layout: NonNullable<ReturnType<typeof lodgeLayout>>, kit?: LodgeKit) {
  const floor = new WinterMesh(project);
  const { west, east, north, south } = layout.interior;
  const width = east - west, depth = south - north;
  // Staggered joins leave a visible seam between the calibrated dark wood tiles.
  floor.block((west + east) / 2, (north + south) / 2, .003, width, depth, .014, 0x684e51, 0x6e504d);
  for (let i = 0; i < 8; i++) {
    const top = north + depth * i / 8;
    const split = west + width * (.32 + (i * 7 % 9) * .044);
    for (const [left, right] of [[west, split - .35], [split + .35, east]]) {
      const base = { x: (left + right) / 2, y: top + depth / 16, width: right - left, depth: depth / 8 - .44 };
      if (kit) kit.place(group, "floor", { ...base, height: .11, base: .022 }, project, kitFinish);
      else floor.block(base.x, base.y, .027, base.width, base.depth, .055, 0x745463, i % 2 ? 0x896d6a : 0x98766c);
    }
  }
  for (const opening of layout.openings) {
    const [a, b, c, d] = snowballOpeningFootprint(opening).map(({ x, y }): Point => [x, y, .14]);
    floor.quad(a!, b!, c!, d!, 0xd2a581, 0xb28b80);
    const span = opening.width / FIXED / 2 - 2;
    for (const sign of [-1, 1]) {
      const x = opening.center.x / FIXED + sign * span * opening.outward.y;
      const y = opening.center.y / FIXED + sign * span * opening.outward.x;
      floor.block(x, y, .14, 3, 3, .09, 0x805b4d, 0xffd690);
    }
  }
  kit?.batch(group);
  group.add(floor.mesh(winterMaterial(), "warm lodge floor and two open thresholds"));
}

function lodgeWall(court: Group, prop: SnowballCover, project: Project, kit?: LodgeKit) {
  const rear = prop.id === "lodge/north" || prop.id === "lodge/east";
  const height = rear ? LODGE_WALL_HEIGHT : prop.height;
  const across = prop.depth > prop.width;
  return lodgeWallSections(prop).map((piece, i) => {
    const segment = new Group();
    segment.name = `${prop.id} section ${i + 1}`;
    court.add(segment);
    if (kit) kit.place(segment, "wall", { ...piece, height, angle: across ? Math.PI / 2 : 0 }, project, kitFinish);
    else {
      drawBlock(segment, project, piece, height, 0xa8908f, 0x9f7569);
      const trim = new WinterMesh(project);
      for (const h of [2, height - 3.2]) {
        trim.block(piece.x, piece.y, h, piece.width + .11, piece.depth + .11, 2.65, 0x775755, 0xb48f7e);
      }
      segment.add(trim.mesh(winterMaterial(), "fallback timber frame"));
    }
    return cutaway(segment);
  });
}

function snowCover(mesh: WinterMesh, prop: SnowballCover, crossing: boolean, timber: boolean) {
  const { x, y, width, depth, height } = prop;
  const points = Array.from({ length: 12 }, (_, i) => {
    const a = i * Math.PI / 6;
    return [Math.cos(a), Math.sin(a)] as const;
  });
  const rings = [1, .9, .65, .31].map((scale, ring) => points.map(([u, v]): Point =>
    [x + u * width / 2 * scale, y + v * depth / 2 * scale, [0, height * .43, height * .82, height][ring]!]));
  for (let j = 0; j < points.length; j++) {
    const k = (j + 1) % points.length;
    for (let i = 1; i < rings.length; i++) {
      mesh.quad(rings[i - 1]![j]!, rings[i - 1]![k]!, rings[i]![k]!, rings[i]![j]!,
        [0x9caacb, 0xbdcbe5, 0xe0e4f2][i - 1]!, [0xc2cee9, 0xd3ddef, 0xf2eef9][i - 1]!);
    }
    mesh.triangle(rings[3]![j]!, rings[3]![k]!, [x, y, height], 0xe9e9f4);
  }
  if (crossing) {
    const side = !timber && width < depth;
    const a: Point = side ? [x - width * .16, y, height + .08] : [x, y - depth * .16, height + .08];
    const b: Point = side ? [x + width * .16, y, height + .08] : [x, y + depth * .16, height + .08];
    mesh.beam(a, b, Math.min(width, depth) * .13, Math.min(width, depth) * .13, 6, [0x8caad0, 0xb8d6e8]);
  }
}

function outsideCover(group: Group, prop: SnowballCover, project: Project, crossing: boolean, timber: boolean, kit?: LodgeKit) {
  const style = lodgeCoverType(prop);
  const timberStyle = timberCoverType(prop);
  const { x, y, width, depth, height } = prop;
  const mesh = new WinterMesh(project);
  if (style !== "stove") {
    mesh.block(x, y, .03, width, depth, .48, 0x9daac7, 0xb7c4de, .2);
  }
  if (timberStyle) {
    const model = timberStyle !== "ridge" && kit?.has(timberStyle) ? timberStyle : undefined;
    paintTimberCover(prop, meshFaces(mesh), !!model);
    if (model && kit) {
      const rotated = model === "stall" && width < depth;
      kit.place(group, model, { ...prop, angle: rotated ? Math.PI / 2 : 0 }, project, timberFinish);
      if (model === "stall" && kit.has("barrel")) {
        kit.place(group, "barrel", {
          x: x - width * .25, y: y + depth * .16, width: width * .15, depth: depth * .22,
          base: height * .55, height: height * .17,
        }, project, timberFinish);
      }
    }
  } else if (style === "snow") snowCover(mesh, prop, crossing, timber);
  else if (style === "sled") {
    for (const sign of [-1, 1]) {
      const offset = sign * depth * .36;
      mesh.block(x, y + offset, 1.5, width, depth * .14, 3.5, 0x704649, 0xb18569, .55);
      mesh.block(x, y + offset, 7.4, width * .91, depth * .13, height - 7.4, 0x784b4f, 0xc87f61, .45);
    }
    for (let i = -2; i <= 2; i++) {
      mesh.block(x + i * width * .173, y, 8, width * .164, depth * .66, 8,
        0x88595a, i === 0 ? 0xf3bd63 : 0xb6785b, .5);
    }
  } else if (style === "woodpile" && kit) {
    const angle = width > depth ? Math.PI / 2 : 0;
    const span = (width > depth ? depth : width) / 2;
    for (let row = 0; row < 3; row++) {
      for (const side of [-1, 1]) {
        kit.place(group, "log", {
          x: x + (angle ? 0 : side * span * .49), y: y + (angle ? side * span * .49 : 0),
          width: angle ? width : span, depth: angle ? span : depth,
          height: height / 3, base: row * height / 3, angle,
        }, project, kitFinish);
      }
    }
  } else if (style === "trunk") {
    const bark = [0x65505c, 0x83645d, 0xa18370, 0x76606c, 0x52465a];
    for (const sign of [-1, 1]) {
      const center = y + sign * depth * .23;
      const rx = width * .49, ry = depth * .25;
      const cap = height * (sign === -1 ? 1 : .88);
      mesh.rings(x, center, rx, ry, 12, [[0, 1, 0x62505c], [cap * .69, .95, bark[1]!],
        [cap - .4, .91, 0xae8c7b], [cap, .86, 0xd8c1ad], [cap, 0, 0xd1a888]], 107 + sign, .06);
      mesh.rings(x, center, rx, ry, 12, [[cap + .04, .58, 0xb18873], [cap + .05, .52, 0xb18873]], 82, 0);
      mesh.rings(x, center, rx, ry, 12, [[cap + .05, .30, 0xb18873], [cap + .08, .26, 0xcb9f85]], 83, 0);
    }
    const strip = Math.min(width * .29, 5);
    mesh.block(x, y, 0, strip, depth * .19, height * .69, 0x76615f, 0xaa8f7f, .5);
  } else if (style === "screen") {
    const count = Math.ceil(depth / 7);
    for (let i = 0; i < count; i++) {
      const span = depth / count;
      const center = y + (i + .5 - count / 2) * span;
      const rise = height - (i % 3) * .75;
      mesh.block(x, center, 0, width, span - .07, rise, i % 2 ? 0x705b60 : 0x85665f, 0xb29b90, .55);
      mesh.block(x, center, rise - .2, width, span, .7, 0xb8b8d3, 0xeae8f3, .25);
    }
    for (const sign of [-1, 1]) {
      for (const lift of [8, height - 10]) {
        mesh.block(x + sign * (width * .5 - .4), y, lift, 1, depth, 2.1, 0x644b55, 0xa5836d);
      }
    }
  } else if (style === "stove" && kit) {
    kit.place(group, "chimney", prop, project, kitFinish);
    mesh.block(x, y + depth * .49, height * .28, width * .43, depth * .02, height * .34, 0x2d2936, 0x59413b);
    mesh.block(x, y + depth * .507, height * .37, width * .28, depth * .014, height * .135, 0xe79b55, 0xffce82);
  } else {
    const color = style === "stove" ? 0x594c57 : 0x856659;
    mesh.block(x, y, 0, width, depth, height - 2, color, 0xb38168, 1);
    if (style !== "stove") mesh.block(x, y, height - 2, width, depth, 2, 0xb5b8cf, 0xe1dfed, .6);
    for (let h = 4; h < height - 3; h += 7) {
      mesh.block(x, y + depth / 2 - .1, h, width - .6, .3, .85, 0x534047, 0xa57d62);
      mesh.block(x + width / 2 - .1, y, h, .3, depth - .6, .85, 0x5c4247, 0xa57d62);
    }
  }
  kit?.batch(group);
  group.add(mesh.mesh(winterMaterial(), prop.kind));
}

export function buildLanternLodge(court: Group, map: CompiledSnowballMap, project: Project,
  poses: ReadonlyMap<string, PoseBounds>, kit?: LodgeKit) {
  const layout = lodgeLayout(map)!;
  const timber = isHighlandMap(map.identity.id);
  const fixed = new Group();
  fixed.name = "Lantern Lodge floor and paths";
  court.add(fixed);
  kit?.attach(court);
  if (timber) timberScenery(fixed, map, project, kit);
  roomFloor(fixed, project, layout, kit);
  const updates = map.cover.flatMap(prop => {
    if (lodgeCoverType(prop) === "wall") return lodgeWall(court, prop, project, kit);
    const group = new Group();
    group.name = prop.id;
    court.add(group);
    const grounded: Project = timber ? ([x, y, h]) => project([x, y, h + timberGround(x, y)]) : project;
    outsideCover(group, prop, grounded, map.vaults.some(vault => vault.id === prop.id), timber, kit);
    return [cutaway(group)];
  });

  const { west, east, north, south } = layout.shell;
  const windows = new Group();
  windows.name = "solid shutter on the north wall";
  court.add(windows);
  const windowX = west + (east - west) * .38;
  kit?.place(windows, "window", {
    x: windowX, y: north + layout.north.depth / 2, width: 31, depth: 4.5, base: 21, height: 31,
  }, project, kitFinish);
  const shutters = new WinterMesh(project);
  if (!kit) shutters.block(windowX, north + 7.1, 24, 29, .9, 23, 0xc29470, 0xddad72, .25);
  for (const sign of [-1, 1]) {
    const x = windowX + sign * 6.7;
    shutters.block(x, north + 7.4, 26, 11.7, .85, 18.8, 0x7e5a45, 0xbc8b5d, .18);
    for (let h = 29; h < 44; h += 3) shutters.block(x, north + 7.94, h, 10.2, .3, .42, 0x513d3d, 0x97735a);
  }
  windows.add(shutters.mesh(winterMaterial(), "closed timber shutters"));
  updates.push(cutaway(windows));

  for (const opening of layout.openings) {
    const trim = new Group();
    trim.name = opening.id + " open arch";
    const westward = opening.outward.x < 0;
    const x = opening.center.x / FIXED, y = opening.center.y / FIXED;
    // The native clear gap is 26.75 of the 37.78 units at the measured scale.
    // Fit the source trim's open interval to the compiled gap. No leaf or lintel collider.
    const span = opening.width / FIXED * (37.7758 / 26.75);
    const dimensions = { x, y, width: westward ? opening.depth / FIXED : span,
      depth: westward ? span : opening.depth / FIXED, height: 54, angle: westward ? Math.PI / 2 : Math.PI };
    if (kit) kit.place(trim, "door-trim", dimensions, project, kitFinish);
    else {
      const frame = new WinterMesh(project);
      const jamb = opening.width / FIXED / 2 + 1.5;
      for (const side of [-1, 1]) {
        frame.block(x + opening.outward.y * jamb * side, y + opening.outward.x * jamb * side,
          0, westward ? 5.5 : 3, westward ? 3 : 5.5, 49, 0x614348, 0xd09f71, .35);
      }
      frame.block(x, y, 49, westward ? 5.5 : span, westward ? span : 5.5, 4, 0x67494b, 0xd6ad80, .45);
      trim.add(frame.mesh(winterMaterial(), "fallback open doorframe"));
    }
    court.add(trim);
    updates.push(cutaway(trim));
  }

  if (kit) {
    const eave = new Group();
    eave.name = "Lantern Lodge roof cutaway";
    const planeZ = project([0, north + 13, 0])[2];
    const plane = new Plane(new Vector3(0, 0, -1), planeZ);
    kit.place(eave, "roof", { x: (west + east) / 2, y: (north + south) / 2,
      width: east - west + 20, depth: south - north + 18, height: 37, base: LODGE_WALL_HEIGHT - 2 }, project, material => {
      kitFinish(material);
      material.clippingPlanes = [plane];
      if (material.name === "MI_RoundTiles") {
        material.color.copy(new Color(0xc8bac4));
        material.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `
            #include <map_fragment>
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.65, .71, .86), .73);
          `);
        };
      }
    });
    const roofBounds = new Box3().setFromObject(eave);
    roofBounds.max.z = planeZ;
    // The narrow retained cross-section needs a gable face under the tiles.
    const gable = new WinterMesh(project);
    const center = (west + east) / 2;
    gable.triangle([west - 3, north - 4, LODGE_WALL_HEIGHT - 1],
      [east + 3, north - 4, LODGE_WALL_HEIGHT - 1],
      [center, north - 4, LODGE_WALL_HEIGHT + 25], 0x9e8480, 0xc4a39a, 0xc9ae9e);
    for (const [a, b] of [[west - 3, center], [east + 3, center]]) {
      gable.beam([a, north - 4.2, LODGE_WALL_HEIGHT - 1], [b, north - 4.2, LODGE_WALL_HEIGHT + 25],
        .85, .85, 4, [0x765157, 0x9d6e67]);
    }
    gable.beam([center, north - 4.2, LODGE_WALL_HEIGHT - 1], [center, north - 4.2, LODGE_WALL_HEIGHT + 24],
      .8, .8, 4, [0x725256, 0x96716a]);
    eave.add(gable.mesh(winterMaterial(), "retained roof gable"));
    court.add(eave);
    updates.push(cutaway(eave, roofBounds));
  }
  return (frame: CourtFrame, basis: CameraBasis) => {
    for (const update of updates) update(frame, basis, poses);
  };
}

export function lodgeWorldProject(mapProject: (x: number, y: number) => { x: number; y: number }) {
  return ([x, y, h]: Point): Point => {
    const foot = mapProject(x, y);
    return artPoint(foot.x, foot.y, h).toArray();
  };
}
