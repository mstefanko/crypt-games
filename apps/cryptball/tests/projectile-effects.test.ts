import { readFileSync } from "node:fs";
import { artPoint, DEPTH_SCALE, LIFT_SCALE } from "@onepage/game-runtime-three";
import { InstancedMesh, Matrix4, Texture, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { SNOWBALL_MAX_SHOTS } from "../sim/modes/snowball/spec";
import { createCryptballSession } from "../sim/session";
import type { SportId } from "../src/contract";
import { DioramaBalls, ballCentre, snowTracePosition, type VisibleFlight } from "../src/diorama/athlete-ball";
import { AthleteBatch } from "../src/diorama/athlete-batch";
import { AthleteEffects, parseAthleteAtlas } from "../src/diorama/athlete-effects";
import type { CourtBall, CourtFrame } from "../src/diorama/types";

const atlas = parseAthleteAtlas(JSON.parse(readFileSync(new URL("../public/assets/diorama/motion.json", import.meta.url), "utf8")));
const ball: CourtBall = { id: "ball", x: 336, y: 221, lift: 24, radius: 5, holderId: null, alpha: 1 };
const flight: VisibleFlight = { x: 8000, y: 2200, z: 2300, vx: 1800, vy: 700,
  age: 11, duration: 84, ownerId: null, charged: true };

function fixture(sportId: SportId) {
  const state = createCryptballSession({ sportId }).observe();
  state.phase = "play";
  const batch = new AthleteBatch();
  const effects = new AthleteEffects(batch.root, atlas, new Texture());
  const balls = new DioramaBalls(batch, effects);
  const frame: CourtFrame = { state, tick: 11, reduced: false, events: [], actors: [], balls: [ball] };
  return {
    frame,
    draw(next = frame, flights = new Map<string, VisibleFlight>()) {
      batch.reset();
      effects.begin();
      balls.draw(next, new Map(), flights);
      expect(batch.finish() + effects.finish()).toBe(0);
    },
    mesh: (name: string) => batch.root.getObjectByName(`athlete-${name}`) as InstancedMesh,
  };
}

function matrixAt(mesh: InstancedMesh, index: number) {
  const matrix = new Matrix4();
  mesh.getMatrixAt(index, matrix);
  return matrix;
}

describe("illustrated projectile effects", () => {
  it("tapers strokes along the existing high-shot path and bounds the shot-limit batch", () => {
    const { draw, frame, mesh } = fixture("snowball");
    const shots = Array.from({ length: SNOWBALL_MAX_SHOTS }, (_, i) => ({ ...ball, id: `shot:${i}` }));
    const flights = new Map(shots.map(shot => [shot.id, flight]));
    draw({ ...frame, balls: shots }, flights);
    const light = mesh("light");
    expect(light.count).toBe(SNOWBALL_MAX_SHOTS * 9);
    const first = matrixAt(light, 1), last = matrixAt(light, 8);
    const tail = snowTracePosition(ball, flight, "snowball", 4.7 / 8);
    const expected = artPoint(tail.x, tail.y, tail.lift);
    expect(new Vector3().setFromMatrixPosition(first).distanceTo(expected)).toBeLessThan(.0001);
    const tangent = artPoint(ball.x, ball.y, ball.lift).sub(expected);
    const axis = new Vector3().setFromMatrixColumn(first, 1);
    const projected = (point: Vector3) => new Vector3(point.x, point.y / LIFT_SCALE - point.z / DEPTH_SCALE, 0).normalize();
    expect(projected(axis).dot(projected(tangent))).toBeCloseTo(1);
    const width = (matrix: Matrix4) => new Vector3().setFromMatrixColumn(matrix, 0).length();
    expect(width(last)).toBeLessThan(width(first) / 2);

    draw({ ...frame, balls: shots, reduced: true }, flights);
    expect(light.count).toBe(SNOWBALL_MAX_SHOTS * 3);
    draw({ ...frame, reduced: true }, new Map([[ball.id, { ...flight, charged: false }]]));
    expect(light.count).toBe(1); // The ground marker still tracks the ball.
  });

  it("keeps the puck grounded and draws a centered outline behind the high volley ball", () => {
    const hockey = fixture("cryptcheck");
    hockey.draw();
    const puck = hockey.mesh("disc");
    expect(puck.count).toBe(4);
    expect(new Vector3().setFromMatrixPosition(matrixAt(puck, 0)).distanceTo(ballCentre(ball, "cryptcheck"))).toBeLessThan(.0001);

    const volley = fixture("rift-volley");
    volley.draw();
    const rim = matrixAt(volley.mesh("disc"), 0);
    const centre = new Vector3().setFromMatrixPosition(matrixAt(volley.mesh("round"), 0));
    expect(new Vector3().setFromMatrixPosition(rim)).toEqual(centre);
    const rimNormal = new Vector3().setFromMatrixColumn(rim, 1).normalize();
    expect(rimNormal.y).toBeCloseTo(1 / DEPTH_SCALE);
    expect(rimNormal.z).toBeCloseTo(1 / LIFT_SCALE);
  });

  it("keeps the Fire Return cue when reduced motion suppresses its tracked strokes", () => {
    const { frame, draw, mesh } = fixture("crypt-dodge");
    const entry = frame.state.dodge!.balls[0]!;
    entry.mode.state = "hostile-flight";
    entry.mode.fireReturn = true;
    const start = { ...ball, id: entry.id };
    draw({ ...frame, balls: [start] });
    draw({ ...frame, tick: 12, balls: [{ ...start, x: start.x + 7 }] });
    expect(mesh("light").count).toBe(1);
    const stroke = matrixAt(mesh("light"), 0);
    expect(new Vector3().setFromMatrixPosition(stroke).distanceTo(ballCentre(start, "crypt-dodge"))).toBeLessThan(.0001);
    expect(new Vector3().setFromMatrixColumn(stroke, 1).normalize().x).toBeCloseTo(1);
    const cue = mesh("cue");
    expect(cue.count).toBe(1);

    draw({ ...frame, tick: 13, balls: [{ ...start, x: start.x + 14 }], reduced: true });
    expect(mesh("light").count).toBe(0);
    expect(cue.count).toBe(1);
    expect(cue.geometry.getAttribute("tile").getX(0)).toBe(0);
  });
});
