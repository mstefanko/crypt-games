import { test } from "node:test";
import assert from "node:assert/strict";
import { BufferAttribute, BufferGeometry } from "three";
import { bodyRadius, cast, cover, doors, jambDepth, jambInset, lane, localPoint, opening, roster, stove, wallRectangles } from "./layout.mjs";

import { wallStrip } from "./wall-strip.mjs";

for (const [id, door] of Object.entries(doors)) {
  test(`${id}: two authored body sweeps clear both jambs and fixed blockers`, () => {
    const blockers = [...wallRectangles(), cover, stove];
    assert.ok(opening >= 32 && opening <= 40);
    for (let frame = 0; frame <= 100; frame++) {
      const t = frame / 100;
      const a = lane(door, 0, t), b = lane(door, 1, t);
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= bodyRadius * 2);
      for (const p of [a, b]) {
        for (const box of blockers) {
          const dx = Math.max(0, Math.abs(p.x - box.x) - box.width / 2);
          const dz = Math.max(0, Math.abs(p.z - box.z) - box.depth / 2);
          assert.ok(Math.hypot(dx, dz) >= bodyRadius, JSON.stringify({ id, t, p, box }));
        }
      }
    }
    const actors = cast(door, .5);
    assert.deepEqual(actors.map(p => p.skin), roster.map(p => p.skin));
    assert.deepEqual(actors.filter(p => p.moving).map(p => p.skin), ["knight", "keeper"]);
    for (const u of [-opening / 2 - 1, opening / 2 + 1]) {
      const center = localPoint(door, u, jambInset);
      assert.equal(blockers.filter(box => Math.abs(center.x - box.x) < box.width / 2 &&
        Math.abs(center.z - box.z) < box.depth / 2).length, 1);
      const outside = localPoint(door, u, jambInset + jambDepth / 2 + .01);
      assert.ok(blockers.every(box => Math.abs(outside.x - box.x) >= box.width / 2 ||
        Math.abs(outside.z - box.z) >= box.depth / 2));
    }
  });
}


test("wall strip inserts translated geometry while preserving UV scale and winding", () => {
  const geometry = new BufferGeometry();
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0]), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1]), 2));
  wallStrip(geometry, -.5, .5, 2);
  const { position, uv } = geometry.attributes;
  assert.equal(position.count, 6);
  for (let i = 0; i < position.count; i++) {
    assert.ok(position.getX(i) >= 1.5 && position.getX(i) <= 2.5);
    assert.equal((position.getX(i) - 1) / 2, uv.getX(i));
  }
  for (let i = 0; i < position.count; i += 3) {
    const ax = position.getX(i + 1) - position.getX(i);
    const ay = position.getY(i + 1) - position.getY(i);
    const bx = position.getX(i + 2) - position.getX(i);
    const by = position.getY(i + 2) - position.getY(i);
    assert.ok(ax * by - ay * bx > 0);
  }
});
