import { ball, bodyRadius, cast, cover, doors, stove, wallRectangles } from "./layout.mjs";

import { visiblePixels } from "./visible-pixels.mjs";
import { fetchAsset } from "./assets-fetch.mjs";

export async function classicView(canvas, assets, status) {
  const context = canvas.getContext("2d", { alpha: true });
  const response = await fetchAsset(assets + "classic.json");
  const atlas = await response.json();
  const imageResponse = await fetchAsset(assets + atlas.image);
  const sheet = await createImageBitmap(await imageResponse.blob());
  status.assetsReady = performance.now();
  status.shaderWaitMs = 0;
  const blockers = wallRectangles();
  let width, height, zoom, center;
  let canvasOps = 0;
  const decodedBytes = sheet.width * sheet.height * 4;

  function project(x, y, z) {
    return { x: width / 2 + x * zoom, y: center + (z * .71 - y * .84) * zoom };
  }

  function polygon(points, color) {
    const [first, ...rest] = points.map(p => project(...p));
    context.beginPath();
    context.moveTo(first.x, first.y);
    for (const point of rest) context.lineTo(point.x, point.y);
    context.closePath();
    context.fillStyle = color;
    context.fill();
    canvasOps++;
  }

  function area({ x, z, width, depth }, y, color) {
    polygon([
      [x - width / 2, y, z - depth / 2], [x + width / 2, y, z - depth / 2],
      [x + width / 2, y, z + depth / 2], [x - width / 2, y, z + depth / 2],
    ], color);
  }

  function solid(rect, h, top, side) {
    const { x, z, width, depth } = rect;
    const l = x - width / 2, r = x + width / 2, front = z + depth / 2;
    polygon([[l, h, front], [r, h, front], [r, 0, front], [l, 0, front]], side);
    area(rect, h, top);
  }

  function ellipse(x, y, z, rx, rz, color, stroke) {
    const p = project(x, y, z);
    context.beginPath();
    context.ellipse(p.x, p.y, rx * zoom, rz * zoom, 0, 0, 2 * Math.PI);
    if (stroke) {
      context.strokeStyle = color;
      context.lineWidth = 1;
      context.stroke();
    } else {
      context.fillStyle = color;
      context.fill();
    }
    canvasOps++;
  }

  function sprite(actor, i, current) {
    const p = project(actor.x, 0, actor.z);
    const clip = actor.moving ? "run" : "idle";
    const frames = atlas.clips[`winter.${actor.skin}.${actor.uniform}.${clip}.E`];
    const image = atlas.frames[frames[Math.min(frames.length - 1, Math.floor(current.time * frames.length))]];
    const scale = .62 * zoom;
    context.save();
    context.translate(p.x, p.y);
    const flip = actor.moving && i === 0;
    context.scale(flip ? -1 : 1, 1);
    context.imageSmoothingEnabled = false;
    context.drawImage(sheet, image.x, image.y, image.width, image.height,
      (image.trim.x - image.pivot.x) * scale, (image.trim.y - image.pivot.y) * scale,
      image.width * scale, image.height * scale);
    context.restore();
    canvasOps++;
  }

  function frame(current, omitted, perturb = {}) {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio, 1.75);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    canvasOps = 0;
    zoom = Math.min(width / 271, height / (current.roof === "closed" ? 185 : 154));
    center = height * .53;
    const day = current.light === "day";
    const treated = current.treatment;
    const actors = cast(doors[current.door], current.time);
    area({ x: 0, z: 17, width: 254, depth: 164 }, 0, day ? "#d0dbf0" : "#9baed5");
    for (let i = 0; i < 12; i++) {
      ellipse(-110 + i * 21, .1, 59 + Math.sin(i * 1.4) * 22, 4 + i % 3, 1.2,
        day ? "#e1ebfc" : "#aabce0");
    }
    area({ x: 0, z: 0, width: 140, depth: 108 }, 0, "#725464");
    for (let i = 0; i < 12; i++) {
      area({ x: 0, z: -50 + i * 9, width: 140, depth: .65 }, 0, "#553c4d");
    }
    for (const x of [-110, -95, 78, 115]) {
      ellipse(x, 0, -61, 9, 5, "#667da9");
      polygon([[x - 8, 2, -61], [x, 37, -61], [x + 8, 2, -61]], "#304f59");
      polygon([[x - 6, 17, -61], [x, 37, -61], [x + 5, 18, -61]], "#c6d5ed");
    }
    const roof = current.roof === "closed";
    for (const [i, wall] of blockers.entries()) {
      const height = i < 2 ? 35 : roof ? 35 : 9;
      solid(wall, height, treated ? "#dce6fb" : "#916755", "#715467");
    }
    area({ x: -20, z: -50, width: 22, depth: 2 }, 17, treated ? "#ffbd6d" : "#7f716e");
    const objects = [
      { z: stove.z, draw() {
        solid(stove, stove.height, "#394252", "#252d3c");
        area({ x: stove.x, z: stove.z + 11, width: 10, depth: 1.2 }, 8, "#f3a254");
      } },
      { z: cover.z, draw() { solid(cover, cover.height, "#bed4ef", "#755862"); } },
      ...actors.map((actor, i) => ({ z: actor.z, draw() {
        if (treated) ellipse(actor.x + 1, .2, actor.z + 1, 8, 3, "#3446797a");
        if (current.collision) ellipse(actor.x, .1, actor.z, bodyRadius, bodyRadius * .71, "#d34c73", true);
        if (actor.skin === omitted || actor.skin === perturb.hidden) return;
        if (!roof || Math.abs(actor.x) > 70 || Math.abs(actor.z) > 54) {
          sprite(actor.skin === perturb.offscreen ? { ...actor, x: 10000 } : actor, i, current);
        }
      } })),
      { z: ball.z + .1, draw() {
        if (treated) ellipse(ball.x, 0, ball.z, 4, 2, "#34467975");
        ellipse(ball.x, ball.y, ball.z, ball.radius + .8, ball.radius + .8, treated ? "#282964" : "#829ac4");
        ellipse(ball.x - .3, ball.y + .3, ball.z, ball.radius, ball.radius, "#f2f7ff");
        ellipse(ball.x, ball.y, ball.z, ball.radius + 2.2, ball.radius + 2.2, "#efb75d", true);
      } },
    ];
    for (const item of objects.sort((a, b) => a.z - b.z)) item.draw();
    if (current.roof !== "cut") {
      context.globalAlpha = roof ? 1 : .27;
      polygon([[-77, 37, -60], [0, 55, -60], [0, 55, 60], [-77, 37, 60]], treated ? "#cedcf6" : "#624655");
      polygon([[0, 55, -60], [77, 37, -60], [77, 37, 60], [0, 55, 60]], treated ? "#9eacd1" : "#594054");
      context.globalAlpha = 1;
    }
    return actors;
  }

  return {
    frame, project,
    auditVisibility(current, perturb) {
      const actors = frame(current);
      // Let Chromium settle its readback backend before recording the baseline.
      for (let i = 0; i < 3; i++) {
        frame(current, undefined, perturb);
        context.getImageData(0, 0, 1, 1);
      }
      try {
        return visiblePixels(canvas, actors, omitted => frame(current, omitted, perturb), pixels => {
          pixels.set(context.getImageData(0, 0, canvas.width, canvas.height).data);
        });
      } finally {
        frame(current);
      }
    },
    dispose() { sheet.close(); },
    getMetrics() {
      return { canvasOps, textures: 1, decodedBytes, drawingBufferBytes: canvas.width * canvas.height * 4 };
    },
  };
}
