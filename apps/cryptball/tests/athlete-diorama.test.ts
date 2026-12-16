import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { artPoint, DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { Color, InstancedMesh, Matrix4, Scene, ShaderLib, Texture, Vector3, type Material } from "three";
import { describe, expect, it, vi } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { createCryptballSession } from "../sim/session";
import { SNOWBALL_STANDING_HEIGHT, SNOWBALL_CHARGE_TICKS, SNOWBALL_MAX_SHOTS } from "../sim/modes/snowball/spec";
import { snowballHeightAt, snowballLaunch } from "../sim/modes/snowball/flight";
import { DEFAULT_TEAM_IDS, TEAMS } from "../sim/team-identities";
import { isSnowballSport, SPORT_IDS } from "../sim/sports-spec";
import { ballCentre, DioramaBalls, snowTracePosition, visibleSnowFlight } from "../src/diorama/athlete-ball";
import { AthleteEffects, motionFrame, parseAthleteAtlas } from "../src/diorama/athlete-effects";
import * as athleteEffects from "../src/diorama/athlete-effects";
import { AthleteBatch } from "../src/diorama/athlete-batch";
import { createAthletes } from "../src/diorama/athletes";
import { AthleteRig } from "../src/diorama/athlete-rig";
import { SCULPT_COURT } from "../src/diorama/lighting";
import { athleteHasFullCharge, createAthleteMotion, sampleAthleteMotion } from "../src/diorama/athlete-motion";
import type { CourtActor, CourtBall, CourtFrame } from "../src/diorama/types";
import { projectCourt } from "../src/projection";

const actor: CourtActor = {
  id: "player-0", x: 320, y: 220, lift: 0, skin: "pilot", heading: 64, alpha: 1, flash: false,
  color: 0x46babc, clip: "idle", phase: 0,
};
const ball: CourtBall = { id: "ball", x: 336, y: 221, lift: 0, radius: 5, holderId: null, alpha: 1 };

const asset = (name: string) => readFileSync(new URL(`../public/assets/diorama/${name}`, import.meta.url));
const atlas = () => parseAthleteAtlas(JSON.parse(asset("motion.json").toString("utf8")));
const triangles = (mesh: InstancedMesh) =>
  ((mesh.geometry.index?.count ?? mesh.geometry.getAttribute("position").count) / 3) * mesh.count;

describe("diorama rig and motion atlas", () => {
  it("gives each skin a different ready pose while keeping the carry and release sockets consistent", () => {
    const batch = new AthleteBatch();
    const rig = new AthleteRig(batch);
    const poses = new Set<string>();
    const carry = new Vector3(), release = new Vector3();
    for (const [index, skin] of SNOWBALL_SKINS.entries()) {
      const motion = createAthleteMotion();
      sampleAthleteMotion(motion, { ...actor, skin }, "snowball", 0, true, false);
      expect(motion.leftFoot.z).toBeGreaterThan(motion.rightFoot.z);
      poses.add([...motion.left.toArray(), ...motion.right.toArray()].join(","));

      batch.reset();
      rig.draw({ ...actor, skin, clip: "carry" }, "snowball", 0, true, true, false);
      if (!index) carry.copy(rig.socket);
      expect(rig.socket, skin).toEqual(carry);
      batch.reset();
      rig.draw({ ...actor, skin, clip: "throw-release" }, "snowball", 0, true, false, false);
      if (!index) release.copy(rig.socket);
      expect(rig.socket, skin).toEqual(release);
    }
    expect(poses.size).toBe(SNOWBALL_SKINS.length);
    expect(release.distanceTo(carry)).toBeGreaterThan(5);
  });

  it("swings the opposite arm forward at each footfall", () => {
    const motion = createAthleteMotion();
    for (const phase of [0, .5]) {
      sampleAthleteMotion(motion, { ...actor, clip: "run", phase }, "snowball", 0, false, false);
      const stride = motion.leftFoot.z - motion.rightFoot.z;
      expect(stride * (motion.left.z - motion.right.z)).toBeLessThan(0);
    }
  });

  it("renders a distinct silhouette with a live hand socket for every winter outfit", () => {
    const batch = new AthleteBatch();
    const rig = new AthleteRig(batch);
    const matrix = new Matrix4();
    const position = new Vector3();
    const costumeSignatures = SNOWBALL_SKINS.map(skin => {
      batch.reset();
      rig.draw({ ...actor, skin, clip: "carry" }, "snowball", 64, true, true, false);
      const meshes = batch.root.children as InstancedMesh[];
      const vertices = meshes.flatMap(mesh => Array.from({ length: mesh.count }, (_, i) => {
        mesh.getMatrixAt(i, matrix);
        return position.setFromMatrixPosition(matrix).y;
      }));
      expect(vertices.length).toBeGreaterThan(35);
      expect(meshes.reduce((total, mesh) => total + triangles(mesh), 0), skin).toBeLessThanOrEqual(5_000);
      expect(Math.max(...vertices)).toBeGreaterThan(39);
      expect(rig.socket.y).toBeGreaterThan(20);
      expect(rig.socket.distanceTo(rig.hand)).toBeLessThan(8);
      return vertices.map(x => Math.round(x * 100)).join(",");
    });
    expect(new Set(costumeSignatures).size).toBe(SNOWBALL_SKINS.length);
    expect(batch.root.children.length).toBe(10);
  });

  it("keeps standing silhouettes within the cover reveal width and height across headings", () => {
    const batch = new AthleteBatch();
    const rig = new AthleteRig(batch);
    const matrix = new Matrix4();
    const position = new Vector3();
    const foot = artPoint(actor.x, actor.y);
    for (const skin of SNOWBALL_SKINS) {
      let width = 0, height = 0;
      for (let heading = 0; heading < 256; heading += 4) {
        batch.reset();
        rig.draw({ ...actor, skin, heading }, "snowball", 64, true, false, false);
        for (const mesh of batch.root.children as InstancedMesh[]) {
          const vertices = mesh.geometry.getAttribute("position");
          const bend = mesh.geometry.getAttribute("partBend");
          for (let i = 0; i < mesh.count; i++) {
            mesh.getMatrixAt(i, matrix);
            for (let j = 0; j < vertices.count; j++) {
              position.fromBufferAttribute(vertices, j);
              if (bend) {
                const curve = 1 - 4 * position.y * position.y;
                position.x += curve * bend.getX(i);
                position.z += curve * bend.getY(i);
              }
              position.applyMatrix4(matrix).sub(foot);
              width = Math.max(width, Math.abs(position.x));
              height = Math.max(height, position.y / LIFT_SCALE - position.z / DEPTH_SCALE);
            }
          }
        }
      }
      expect(width, skin).toBeLessThanOrEqual(14.5);
      expect(height, skin).toBeLessThanOrEqual(47);
    }
  });

  it("submits the right court grade and a broad rear team panel in every sport", () => {
    const batch = new AthleteBatch();
    const rig = new AthleteRig(batch);
    const mesh = batch.root.getObjectByName("athlete-bevel") as InstancedMesh;
    const matrix = new Matrix4();
    const tint = new Color();
    const white = new Color(0xd1f2ff);
    for (const sport of SPORT_IDS) {
      const winter = isSnowballSport(sport);
      const origin = artPoint(actor.x, actor.y);
      const court = winter ? SCULPT_COURT.snow : sport === "cryptcheck" ? SCULPT_COURT.ice : SCULPT_COURT.hall;
      const skins = winter ? SNOWBALL_SKINS : [undefined];
      const state = createCryptballSession({ sportId: sport }).observe();
      const athlete = state.players.find(player => player.role === "keeper") ?? state.players[0];
      for (const skin of skins) {
        for (const team of DEFAULT_TEAM_IDS) {
          batch.reset();
          const teamColor = new Color(TEAMS[team].color);
          rig.draw({ ...actor, heading: 64, skin, color: teamColor.getHex(), alpha: .57, flash: true },
            sport, 64, true, false, false, athlete);
          teamColor.lerp(white, .35);
          const opacity = mesh.geometry.getAttribute("partAlpha");
          const palette = mesh.geometry.getAttribute("partCourt");
          let panels = 0;
          for (let i = 0; i < mesh.count; i++) {
            expect(opacity.getX(i)).toBeCloseTo(.57);
            expect(palette.getX(i)).toBe(court);
            mesh.getColorAt(i, tint);
            mesh.getMatrixAt(i, matrix);
            const sameColor = Math.hypot(tint.r - teamColor.r, tint.g - teamColor.g, tint.b - teamColor.b) < .00001;
            const broad = Math.hypot(...matrix.elements.slice(0, 3)) > 13;
            if (sameColor && broad && matrix.elements[13] - origin.y > 20 && matrix.elements[14] < origin.z - 2) panels++;
          }
          expect(panels, sport + " " + skin).toBeGreaterThan(0);
          const solidMeshes = batch.root.children as InstancedMesh[];
          expect(solidMeshes.reduce((total, solid) => total + triangles(solid), 0)).toBeLessThanOrEqual(5_000);
          expect(batch.finish()).toBe(0);
        }
      }
    }
  });

  it.each([false, true])("binds view normals and preserves opaque depth with MSAA %s", antialias => {
    const batch = new AthleteBatch();
    const material = (batch.root.getObjectByName("athlete-tailored") as InstancedMesh).material as Material;
    const shader = { ...ShaderLib.basic } as Parameters<Material["onBeforeCompile"]>[0];
    const renderer = { getContext: () => ({ getContextAttributes: () => ({ antialias }) }) };
    material.onBeforeCompile(shader, renderer as Parameters<Material["onBeforeCompile"]>[1]);
    // The assignment alone can still be inside MeshBasic's disabled normal block.
    expect(shader.vertexShader).toMatch(/#if 1\s+#include <beginnormal_vertex>/);
    expect(shader.vertexShader).toContain("vSculptNormal = normalize(transformedNormal);");
    expect(shader.vertexShader).toContain("transformed.xz += partBend");
    expect(shader.fragmentShader).toContain("diffuseColor.rgb = paintSculpt");
    expect(shader.fragmentShader.includes("gl_FragColor.a = vPartAlpha")).toBe(antialias);
    expect(shader.fragmentShader.includes("if (vPartAlpha <= threshold) discard;")).toBe(!antialias);
    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(true);
  });

  it("keeps grounded feet during independent charge aim and preserves the supplied jump lift", () => {
    const player = createCryptballSession({ sportId: "snowball" }).observe().players[0];
    player.vx = 50 * 256;
    player.vy = 0;
    player.distance = 21 * 256;
    player.charging = true;
    player.chargeTicks = SNOWBALL_CHARGE_TICKS;
    const movement = createAthleteMotion();
    sampleAthleteMotion(movement, { ...actor, clip: "throw-coil" }, "snowball", 64, true, true, player);
    expect(Math.abs(movement.stepYaw)).toBeGreaterThan(.1);
    expect(Math.abs(movement.stepYaw)).toBeLessThanOrEqual(.22);
    expect(Math.min(movement.leftFoot.y, movement.rightFoot.y)).toBeCloseTo(2.3);
    expect(movement.right.z).toBeLessThan(0);
    expect(athleteHasFullCharge("snowball", player, SNOWBALL_CHARGE_TICKS)).toBe(true);
    player.slideTicks = 4;
    expect(athleteHasFullCharge("snowball", player, SNOWBALL_CHARGE_TICKS)).toBe(false);

    const rig = new AthleteRig(new AthleteBatch());
    const jump = { ...actor, clip: "jump-release" };
    rig.draw(jump, "snowball", 64, true, false, false);
    const groundHand = rig.hand.y;
    rig.draw({ ...jump, lift: 16 }, "snowball", 64, true, false, false);
    expect(rig.hand.y - groundHand).toBeCloseTo(16 * LIFT_SCALE);
  });

  it("fits every animated cue into a distinct nonempty tile with a valid pivot and timing", () => {
    const sheet = atlas();
    const png = asset(sheet.texture);
    expect(png.readUInt32BE(16)).toBe(sheet.width);
    expect(png.readUInt32BE(20)).toBe(sheet.height);
    const compressed: Buffer[] = [];
    for (let at = 8; at + 12 <= png.length;) {
      const size = png.readUInt32BE(at);
      if (png.toString("ascii", at + 4, at + 8) === "IDAT") compressed.push(png.subarray(at + 8, at + 8 + size));
      at += size + 12;
    }
    const raster = inflateSync(Buffer.concat(compressed));
    const rows = Object.values(sheet.clips).map(clip => clip.row);
    expect(new Set(rows).size).toBe(rows.length);
    for (const clip of Object.values(sheet.clips)) {
      const tiles = new Set<string>();
      for (let frame = 0; frame < clip.frames; frame++) {
        const tile: number[] = [];
        for (let y = 0; y < sheet.cell; y++) {
          const start = (clip.row * sheet.cell + y) * (1 + sheet.width * 4) + 1 + frame * sheet.cell * 4;
          tile.push(...raster.subarray(start, start + sheet.cell * 4));
        }
        expect(tile.some((channel, index) => index % 4 === 3 && channel > 0)).toBe(true);
        tiles.add(tile.join(","));
        expect(motionFrame(clip, clip.frameTicks * frame, false, false)).toBe(frame);
        expect(motionFrame(clip, clip.frameTicks * frame, false, true)).toBe(0);
      }
      expect(tiles.size).toBe(clip.frames);
      expect(motionFrame(clip, clip.frameTicks * clip.frames, false, false)).toBe(-1);
      expect(motionFrame(clip, clip.frameTicks * clip.frames, true, false)).toBe(0);
    }
  });
});

describe("diorama athlete capacity", () => {
  async function renderer() {
    const load = vi.spyOn(athleteEffects, "loadAthleteAtlas").mockResolvedValue({ atlas: atlas(), texture: new Texture() });
    const scene = new Scene();
    try {
      const draw = await createAthletes(scene);
      const mesh = (name: string) => scene.getObjectByName(`athlete-${name}`) as InstancedMesh;
      const solids = (scene.getObjectByName("athletes-and-projectiles")?.children as InstancedMesh[])
        .filter(m => m.geometry.hasAttribute("partAlpha") && !["athlete-shadow", "athlete-cue"].includes(m.name));
      return { draw, count: (name: string) => mesh(name).count, capacity: (name: string) => mesh(name).instanceMatrix.count,
        solidMeshes: () => solids.filter(m => m.count > 0) };
    } finally {
      load.mockRestore();
    }
  }

  it("draws eight matching skins, eight charges and every trail piece at the shot limit", async () => {
    const { draw, count, capacity, solidMeshes } = await renderer();
    const state = createCryptballSession({ sportId: "snowball" }).observe();
    state.phase = "play";
    state.tick = 110;
    expect(state.players).toHaveLength(8);
    const actors = state.players.map((player, i) => {
      player.charging = true;
      player.chargeTicks = SNOWBALL_CHARGE_TICKS;
      player.vx = 45 * 256;
      player.distance = i * 5 * 256;
      return { ...actor, id: player.id, x: actor.x + i * 14, heading: i * 32, phase: i / 8,
        clip: ["throw-coil", "throw-follow", "jump-coil", "carry-run"][i % 4],
        flash: i % 2 === 1, alpha: i % 2 ? .6 : 1 };
    });
    const launch = snowballLaunch(0, SNOWBALL_CHARGE_TICKS, 60);
    const shots = Array.from({ length: SNOWBALL_MAX_SHOTS }, (_, i) => {
      const ownerId = actors[i % 8].id;
      state.snowball!.shots.push({
        ownerId, sequence: i, spawnTick: 100, expiresTick: 184, x: 5500 + 256 * i, y: 1600,
        z: SNOWBALL_STANDING_HEIGHT, vx: launch.velocity.x, vy: launch.velocity.y,
      });
      return { ...ball, id: `snowball:${ownerId}:${i}`, lift: 24 };
    });
    expect(shots).toHaveLength(24);
    const held = actors.map(a => ({ ...ball, id: `held:${a.id}`, holderId: a.id }));
    for (const skin of SNOWBALL_SKINS) {
      const frame: CourtFrame = { state, tick: 110, reduced: false, events: [],
        actors: actors.map(a => ({ ...a, skin })), balls: [...held, ...shots] };
      expect(draw(frame), skin).toBe(0);
      expect(capacity("tailored") - count("tailored"), skin).toBeGreaterThanOrEqual(actors.length * 2);
      expect(count("light"), skin).toBe(8 * 3 + shots.length * 9);
      expect(count("round"), skin).toBe(held.length + shots.length);
      expect(count("shadow"), skin).toBe(actors.length + shots.length);
      expect(count("cue"), skin).toBe(8);
      expect(solidMeshes().length, skin).toBeLessThanOrEqual(10);
      expect(solidMeshes().reduce((total, m) => total + triangles(m), 0), skin).toBeLessThan(53_000);
      expect(draw({ ...frame, reduced: true }), skin).toBe(0);
      expect(count("light"), skin).toBe(8 * 3 + shots.length * 3);
    }
  });

  it("reports effect and solid overflow and resets the count for the next frame", async () => {
    const { draw, count } = await renderer();
    const state = createCryptballSession({ sportId: "snowball" }).observe();
    const frame: CourtFrame = { state, tick: 0, reduced: false, actors: [], events: [],
      balls: Array.from({ length: 105 }, (_, i) => ({ ...ball, id: `loose:${i}` })) };
    expect(draw(frame)).toBe((105 - 64) + (105 - 100) + (105 * 4 - 224));
    expect(count("shadow")).toBe(64);
    expect(count("round")).toBe(100);
    expect(draw({ ...frame, balls: [ball] })).toBe(0);
    expect(count("shadow")).toBe(1);
  });
});

// Read the colors submitted by the production rig. The coat is the largest
// tailored piece on the torso, independent of the order of the leg instances.
function winterCoats() {
  const batch = new AthleteBatch();
  const rig = new AthleteRig(batch);
  const tailored = batch.root.getObjectByName("athlete-tailored") as InstancedMesh;
  const matrix = new Matrix4();
  return SNOWBALL_SKINS.map(skin => {
    batch.reset();
    rig.draw({ ...actor, skin }, "snowball-teams", 64, true, false, false);
    const coat = new Color();
    let volume = 0;
    for (let i = 0; i < tailored.count; i++) {
      tailored.getMatrixAt(i, matrix);
      const size = Math.abs(matrix.determinant());
      if (size <= volume) continue;
      volume = size;
      tailored.getColorAt(i, coat);
    }
    return coat.getHex();
  });
}

it("gives every outfit a distinct dark coat against the snow and team accents", () => {
  const coats = winterCoats();
  expect(new Set(coats).size).toBe(SNOWBALL_SKINS.length);
  const luminance = (c: Color) => .2126 * c.r + .7152 * c.g + .0722 * c.b;
  for (const [index, hex] of coats.entries()) {
    const coat = luminance(new Color(hex));
    expect((luminance(new Color(0xbac6e9)) + .05) / (coat + .05), SNOWBALL_SKINS[index]).toBeGreaterThan(3.75);
    for (const id of DEFAULT_TEAM_IDS) {
      expect((luminance(new Color(TEAMS[id].color)) + .05) / (coat + .05), id).toBeGreaterThan(1.95);
    }
  }
});

// The normal unit suite runs without a browser installation. This opt-in
// probe uses the same Chromium dependency as the release diorama tests.
it.runIf(process.env.CRYPTBALL_TEST_WEBGL === "1")("lights the actual materials and keeps faded depth order in WebGL", async () => {
  const fixture = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL("..", import.meta.url)),
      contents: `
        import { Color, Group, Matrix4, OrthographicCamera, PlaneGeometry, Scene, WebGLRenderer } from "three";
        import { athleteMaterial } from "./src/diorama/athlete-material";
        import { PartInstances } from "./src/diorama/athlete-batch";
        window.probe = async (antialias, plates, coats) => {
          const renderer = new WebGLRenderer({ antialias, preserveDrawingBuffer: true });
          const size = 32;
          renderer.setSize(size, size);
          const gl = renderer.getContext();
          const rear = new Color(0x72d9d6), front = new Color(0xf08b59), neutral = new Color(0x6f6f6f);
          const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 10);
          camera.position.z = 4;
          const scene = new Scene();
          scene.background = new Color(0x303953);
          const group = new Group();
          scene.add(group);
          const shape = new PlaneGeometry(2, 2);
          const normals = shape.getAttribute("normal");
          const parts = new PartInstances(group, shape, athleteMaterial(false), 2, true);
          const position = new Matrix4();
          function normal(x, y, z) {
            for (let i = 0; i < normals.count; i++) normals.setXYZ(i, x, y, z);
            normals.needsUpdate = true;
          }
          function render() {
            parts.finish();
            renderer.render(scene, camera);
            const pixel = new Uint8Array(size * size * 4);
            gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            return pixel;
          }
          function grade(court, direction, color = neutral) {
            normal(...direction);
            parts.reset();
            parts.push(position.identity(), color, 1, court);
            return Array.from(render().slice(0, 3));
          }
          const headOn = [0, 0, 1];
          const edge = [1, 0, .03];
          const light = grade(0, [-.48, .72, .50]);
          const shade = grade(0, [0, -.93, .36]);
          const paintedCoats = coats.map(hex => grade(0, [-.48, .72, .50], new Color(hex)));
          const grades = [0, 1, 2].map(court => ({
            edge: grade(court, edge),
            cyan: grade(court, headOn, rear),
            orange: grade(court, headOn, front),
          }));
          const plateSamples = await Promise.all(plates.map(async src => {
            const image = new Image();
            image.src = src;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 48;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(image, 0, 0, 48, 48);
            return [12, 24, 36].map(x => Array.from(ctx.getImageData(x, 24, 1, 1).data.slice(0, 3)));
          }));
          normal(...headOn);
          function overlay(nearFirst, alpha) {
            parts.reset();
            const near = () => parts.push(position.makeTranslation(0, 0, 1), front, alpha);
            const far = () => parts.push(position.identity(), rear, 1);
            if (nearFirst) { near(); far(); } else { far(); near(); }
            return render();
          }
          const faded = overlay(true, .55);
          const reversed = overlay(false, .55);
          const opaque = overlay(false, 1);
          const clear = overlay(false, 0);
          let changed = 0, ordered = true;
          for (let i = 0; i < faded.length; i += 4) {
            changed += (faded[i] - clear[i]) / (opaque[i] - clear[i]);
            ordered &&= faded[i] === reversed[i] && faded[i + 1] === reversed[i + 1];
          }
          const result = { light, shade, paintedCoats, grades, plateSamples, ordered, coverage: changed / (size ** 2),
            full: opaque[0] > clear[0], samples: gl.getParameter(gl.SAMPLES) };
          renderer.dispose();
          renderer.forceContextLoss();
          return result;
        };
      `,
    },
    platform: "browser", bundle: true, write: false,
  });
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.addScriptTag({ content: fixture.outputFiles[0].text });
    const plates = ["snow", "slate", "ice"].map(name => `data:image/webp;base64,${asset(name + ".webp").toString("base64")}`);
    const distance = (a: number[], b: number[]) => Math.hypot(...a.map((channel, i) => channel - b[i]));
    const luma = (c: number[]) => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
    for (const antialias of [false, true]) {
      const result = await page.evaluate(({ antialias, plates, coats }) => {
        const probe = (window as unknown as { probe(antialias: boolean, plates: string[], coats: number[]): Promise<{
          light: number[]; shade: number[]; paintedCoats: number[][];
          grades: { edge: number[]; cyan: number[]; orange: number[] }[];
          plateSamples: number[][][]; ordered: boolean; coverage: number; full: boolean; samples: number;
        }> }).probe;
        return probe(antialias, plates, coats);
      }, { antialias, plates, coats: winterCoats() });
      const snow = Math.min(...result.plateSamples[SCULPT_COURT.snow].map(luma));
      for (const [index, coat] of result.paintedCoats.entries()) {
        expect(snow - luma(coat), SNOWBALL_SKINS[index]).toBeGreaterThan(45);
      }
      expect(result.samples > 0).toBe(antialias);
      expect(luma(result.light) - luma(result.shade)).toBeGreaterThan(26);
      expect(result.light[0]).toBeGreaterThan(result.light[2]);
      expect(result.shade[2]).toBeGreaterThan(result.shade[0]);
      expect(result.ordered).toBe(true);
      expect(result.full).toBe(true);
      expect(result.coverage).toBeGreaterThan(.35);
      expect(result.coverage).toBeLessThan(.75);
      for (const [court, grade] of result.grades.entries()) {
        expect(distance(grade.cyan, grade.orange)).toBeGreaterThan(100);
        const backgrounds = result.plateSamples[court].map(luma).sort((a, b) => a - b);
        expect(Math.abs(luma(grade.edge) - backgrounds[1]), `court ${court}, edge ${grade.edge}, floor ${backgrounds[1]}`).toBeGreaterThan(14);
      }
      expect(luma(result.grades[SCULPT_COURT.hall].edge)).toBeGreaterThan(luma(result.grades[SCULPT_COURT.snow].edge) + 14);
    }
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 15_000);

describe("diorama projectile registration", () => {
  it("draws one ball at the final hand socket or authoritative position with correction coverage", () => {
    const batch = new AthleteBatch();
    const state = createCryptballSession({ sportId: "snowball" }).observe();
    const projectiles = new DioramaBalls(batch, new AthleteEffects(batch.root, atlas(), new Texture()));
    const stamped = { ...ball, holderId: actor.id, alpha: .65 };
    const frame: CourtFrame = { state, tick: 0, reduced: false, actors: [actor], balls: [stamped, stamped], events: [] };
    const socket = new Vector3(104, 15, 110);
    const sockets = new Map([[actor.id, socket]]);
    const draws = () => {
      // The filled snowball is the only round instance. Faceted snow marks
      // and the received shadow occupy separate batches.
      const round = batch.root.getObjectByName("athlete-round") as InstancedMesh;
      expect(round.count).toBe(1);
      const transform = new Matrix4();
      round.getMatrixAt(0, transform);
      expect(round.geometry.getAttribute("partAlpha").getX(0)).toBeCloseTo(.65);
      return new Vector3().setFromMatrixPosition(transform);
    };
    projectiles.draw(frame, sockets, new Map());
    expect(draws()).toEqual(socket);
    batch.reset();
    const released = { ...stamped, holderId: null, lift: 20 };
    projectiles.draw({ ...frame, balls: [released] }, sockets, new Map());
    expect(draws().distanceTo(ballCentre(released, "snowball"))).toBeLessThan(.0001);
  });

  it("uses the supplied air lift while keeping a puck on the ice", () => {
    const raised = { ...ball, lift: 21 };
    expect(ballCentre(raised, "rift-volley").y).toBeCloseTo(21 * LIFT_SCALE);
    expect(ballCentre(raised, "cryptcheck")).toEqual(ballCentre(ball, "cryptcheck"));
    expect(ballCentre(ball, "snowball").y).toBe(ball.radius);
  });

  it("uses stable Royale flight age and native Teams carry for depth-correct tails", () => {
    const launch = snowballLaunch(0, 30, 60);
    const royale = createCryptballSession({ sportId: "snowball" }).observe();
    royale.tick = 111;
    royale.snowball!.shots.push({
      ownerId: "player-0", sequence: 4, spawnTick: 100, expiresTick: 184, x: 5500, y: 1600,
      z: SNOWBALL_STANDING_HEIGHT, vx: launch.velocity.x, vy: launch.velocity.y,
    });
    const royaleFrame: CourtFrame = {
      state: { ...royale, snowballAges: { "snowball:player-0:4": 7.5 } }, tick: 112,
      reduced: false, events: [], actors: [], balls: [],
    };
    const royaleFlight = visibleSnowFlight(royaleFrame, "snowball:player-0:4")!;
    expect(royaleFlight.age).toBe(7.5);
    expect(royaleFlight.charged).toBe(true);
    expect(visibleSnowFlight(royaleFrame, "snowball:player-0:5")).toBeUndefined();
    const trace = snowTracePosition({ ...ball, lift: 16 }, royaleFlight, "snowball", 2);
    expect(trace.x).toBeLessThan(ball.x);
    expect(trace.y).toBeCloseTo(ball.y);
    expect(trace.lift).toBeCloseTo(16 + (snowballHeightAt(royaleFlight.z, 84, 5.5) -
      snowballHeightAt(royaleFlight.z, 84, 7.5)) / 256);

    const teams = createCryptballSession({ sportId: "snowball-teams" }).observe();
    teams.tick = 111;
    const record = teams.dodge!.balls[0];
    Object.assign(record.mode, { state: "hostile-flight", releaseTick: 100, passerId: "player-0" });
    Object.assign(record.physical, { x: 5400, y: 560, z: SNOWBALL_STANDING_HEIGHT, vx: 88877, vy: 0, rx: 235, ry: 0 });
    const teamsFrame: CourtFrame = { ...royaleFrame, state: { ...teams, snowballAges: { [`ball:${record.id}`]: 8 } } };
    const flight = visibleSnowFlight(teamsFrame, record.id)!;
    expect(flight.carry?.rx).toBe(235);
    expect(flight.age).toBe(8);
    const expected = (flight.x + Math.trunc((235 - 88877 * 4) / 240)) / 256;
    const projectedHead = projectCourt(flight.x / 256, flight.y / 256, "snowball-teams");
    expect(snowTracePosition(ball, flight, "snowball-teams", 1).x).toBeCloseTo(
      ball.x + projectCourt(expected, flight.y / 256, "snowball-teams").x - projectedHead.x, 8,
    );
    record.mode.state = "dead-loose";
    expect(visibleSnowFlight(teamsFrame, record.id)).toBeUndefined();
  });
});
