import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { LIFT_SCALE } from "@onepage/game-runtime-three";
import { InstancedMesh, Matrix4, Texture, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { SNOWBALL_SKINS } from "../protocol";
import { createCryptballSession } from "../sim/session";
import { SNOWBALL_STANDING_HEIGHT, SNOWBALL_CHARGE_TICKS } from "../sim/modes/snowball/spec";
import { snowballHeightAt, snowballLaunch } from "../sim/modes/snowball/flight";
import { ballCentre, DioramaBalls, snowTracePosition, visibleSnowFlight } from "../src/diorama/athlete-ball";
import { AthleteEffects, motionFrame, parseAthleteAtlas } from "../src/diorama/athlete-effects";
import { AthleteBatch } from "../src/diorama/athlete-batch";
import { AthleteRig } from "../src/diorama/athlete-rig";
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

describe("diorama rig and motion atlas", () => {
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
      expect(Math.max(...vertices)).toBeGreaterThan(39);
      expect(rig.socket.y).toBeGreaterThan(20);
      expect(rig.socket.distanceTo(rig.hand)).toBeLessThan(8);
      return vertices.map(x => Math.round(x * 100)).join(",");
    });
    expect(new Set(costumeSignatures).size).toBe(SNOWBALL_SKINS.length);
    expect(batch.root.children.length).toBe(8);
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
    expect(Math.abs(movement.stepYaw)).toBeGreaterThan(.9);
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
