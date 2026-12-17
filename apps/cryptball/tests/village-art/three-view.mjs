import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { ball, cast, bodyRadius, cover, doors, jambDepth, jambInset, jambShift, kitScale, opening, rigScale, room, splitHalf, stove, wallRectangles } from "./layout.mjs";

import { fetchAsset, fetchRig } from "./assets-fetch.mjs";
import { fitRoofShell } from "./roof-shell.mjs";
import { visiblePixels } from "./visible-pixels.mjs";
import { wallStrip } from "./wall-strip.mjs";

const wallPivotZ = .1107943058013916 * kitScale; // centers the measured plaster depth
const horizontal = new T.Vector3(1, 0, 0);
const up = new T.Vector3(0, 1, 0);

export async function threeView(canvas, options, roster, assets, gameAssets, status) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.localClippingEnabled = true;
  renderer.debug.onShaderError = (gl, program) => { throw Error(gl.getProgramInfoLog(program)); };
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera();
  const geometries = new Set(), materials = new Set(), textures = new Set();
  const imageBitmaps = new Set(), imagesByURL = new Map(), kitBitmaps = new Map();
  const instanceMeshes = new Set(), rigs = [];
  const snow = { value: options.treatment ? 1 : 0 };
  const wallSnow = { value: snow.value };
  const frontWalls = [];
  const eastWalls = [];
  const cutWalls = [];
  const roofMaterials = [];
  const windowMaterials = [];
  const batches = new Map();
  const doorSurfaces = { west: [], south: [] };
  const lanternMaterials = [];
  const nativeDoor = [];
  const memory = { decodedBytes: 0, gpuTextureBytes: 0 };
  const maxMemory = { decodedBytes: 0, gpuTextureBytes: 0 };

  function material(mat) { materials.add(mat); return mat; }
  function mesh(geometry, mat, parent = scene) {
    geometries.add(geometry);
    const object = new T.Mesh(geometry, material(mat));
    parent.add(object);
    return object;
  }

  function ownTexture(texture) {
    if (!texture?.isTexture || textures.has(texture)) return;
    textures.add(texture);
    const image = texture.image;
    const bytes = image.width * image.height * 4;
    // RGBA8 plus the full mip chain. Excludes driver copies and backing stores.
    if (!imageBitmaps.has(image)) memory.decodedBytes += bytes;
    memory.gpuTextureBytes += bytes * (texture.generateMipmaps ? 4 / 3 : 1);
    imageBitmaps.add(image);
  }

  function ownGLTF(gltf) {
    const parser = gltf.parser;
    gltf.scene.traverse(object => {
      if (!object.isMesh) return;
      geometries.add(object.geometry);
      for (const mat of [object.material].flat()) {
        material(mat);
        for (const [slot, tex] of Object.entries(mat)) {
          if (!tex?.isTexture) continue;
          const association = parser.associations.get(tex);
          const descriptor = parser.json.textures?.[association?.textures];
          const source = descriptor?.extensions?.EXT_texture_webp?.source ?? descriptor?.source;
          const uri = parser.json.images?.[source]?.uri;
          // Some source ORM slots deliberately share one texture object.
          // Preserve sampler semantics, including UV channel and color space.
          if (uri) {
            const resolved = new URL(uri, parser.options.path).href;
            const key = JSON.stringify([resolved, tex.colorSpace, tex.channel, tex.wrapS, tex.wrapT,
              tex.magFilter, tex.minFilter, tex.offset.toArray(), tex.repeat.toArray(), tex.rotation]);
            const shared = imagesByURL.get(key);
            if (shared && shared !== tex) {
              if (shared.image !== tex.image) tex.image.close?.();
              tex.dispose();
              mat[slot] = shared;
              continue;
            }
            imagesByURL.set(key, tex);
          }
          ownTexture(tex);
        }
      }
    });
    return gltf;
  }

  function dispose() {
    for (const { mixer, root, skeleton } of rigs) {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      skeleton?.dispose();
    }
    for (const item of instanceMeshes) item.dispose();
    for (const item of geometries) item.dispose();
    for (const item of materials) item.dispose();
    for (const item of textures) item.dispose();
    for (const item of imageBitmaps) item.close?.();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  function applySnow(mat, type, bottom) {
    const amount = type === "roof" ? ".90" : ".83";
    mat.onBeforeCompile = shader => {
      shader.uniforms.winterTreatment = type === "roof" ? snow : wallSnow;
      shader.vertexShader = "varying float lodgeHeight;\n" + shader.vertexShader.replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nlodgeHeight = (modelMatrix * vec4(transformed, 1.)).y;");
      shader.fragmentShader = "uniform float winterTreatment; varying float lodgeHeight;\n" +
        shader.fragmentShader.replace("#include <normal_fragment_maps>", `
          vec3 worldNormal = inverseTransformDirection(normal, viewMatrix);
          float cap = smoothstep(.56,.83,worldNormal.y) *
                      smoothstep(${bottom.toFixed(2)},${(bottom + 4).toFixed(2)},lodgeHeight);
          #include <normal_fragment_maps>
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.77,.85,.98), cap * ${amount} * winterTreatment);
        `);
    };
    mat.customProgramCacheKey = () => `lodge-cap-${type}-${bottom}`;
  }

  function place(models, id, x, y, z, sx, sy, sz, angle = 0, region = "fixed", groupName, strip, centerWall = false, excludeMaterial) {
    const source = models[id].scene;
    source.updateMatrixWorld(true);
    const matrix = new T.Matrix4().compose(new T.Vector3(x + (centerWall ? wallPivotZ * Math.sin(angle) : 0), y,
      z + (centerWall ? wallPivotZ * Math.cos(angle) : 0)),
      new T.Quaternion().setFromAxisAngle(up, angle), new T.Vector3(sx, sy, sz));
    const parts = [];
    source.traverse(object => {
      if (!object.isMesh || object.material.name === excludeMaterial) return;
      const original = object.material;
      const style = ["stall", "lantern"].includes(id) ? id : "";
      const key = `${region}:${style}:${original.name}:${original.map?.uuid ?? original.color.getHexString()}`;
      const vertices = object.geometry;
      const geometry = vertices.index ? vertices.toNonIndexed() : vertices.clone();
      geometry.applyMatrix4(object.matrixWorld);
      // All kit shader inputs use the first UV set. Removing any unused
      // attributes makes cross-piece merge dependent only on the material.
      const attrs = original.map ? ["position", "normal", "uv"] : ["position", "normal"];
      for (const name of Object.keys(geometry.attributes)) if (!attrs.includes(name)) geometry.deleteAttribute(name);
      if (strip) wallStrip(geometry, ...strip);
      if (!geometry.attributes.position.count) { geometry.dispose(); return; }
      geometry.applyMatrix4(matrix);
      let batch = batches.get(key);
      if (!batch) {
        const mat = material(original.clone());
        mat.side = T.DoubleSide; // Standard walls expose their back faces indoors.
        if (region === "roof") {
          applySnow(mat, "roof", room.height - 7);
          roofMaterials.push(mat);
        } else if (region === "cap" || region === "front" || region === "east") {
          applySnow(mat, "wall", room.height - 5);
        }
        if (mat.name === "MI_WindowGlass") {
          mat.emissive = new T.Color("#e8953b");
          mat.color.set("#a66739");
          windowMaterials.push(mat);
        }
        if (mat.name.startsWith("MI_Trim_") || mat.name === "MI_Banner") {
          mat.metalness *= .22;
          mat.roughness = .83;
        }
        if (id === "stall") {
          mat.color.multiply(new T.Color(mat.name === "MI_Banner" ? "#ffc9b4" : "#ffe0b8"));
          mat.emissive.set(mat.name === "MI_Banner" ? "#913b36" : "#69432e");
          mat.emissiveIntensity = .45;
        }
        if (id === "lantern") {
          mat.metalness = .05;
          mat.emissive.set("#b06e32");
          lanternMaterials.push(mat);
        }
        batch = { mat, region, geometries: [] };
        batches.set(key, batch);
      }
      batch.geometries.push(geometry);
      parts.push({ geometry, material: batch.mat });
      if (groupName) doorSurfaces[groupName].push({ geometry, material: batch.mat });
    });
    return parts;
  }

  function module(models, id, x, z, angle, region, groupName, strip) {
    place(models, id, x, 0, z, kitScale, kitScale, kitScale, angle, region, groupName, strip, true);
  }

  function wallRun(models, a, b, fixed, alongZ, angle, region, groupName) {
    for (let start = a; start < b; start += 2 * kitScale) {
      const half = Math.min(2 * kitScale, b - start) / 2;
      const midpoint = start + half;
      module(models, "wall", alongZ ? fixed : midpoint, alongZ ? midpoint : fixed,
        angle, region, groupName, half < kitScale ? [-half / kitScale, half / kitScale, 0] : undefined);
    }
  }

  function setDressing(models, manifest) {
    const { west, east, north, south } = room;
    for (const id of ["doorway", "door-trim"]) {
      models[id].scene.updateMatrixWorld(true);
      models[id].scene.traverse(object => {
        if (!object.isMesh) return;
        const geometry = object.geometry.clone().applyMatrix4(object.matrixWorld)
          .scale(kitScale, kitScale, kitScale);
        geometries.add(geometry);
        nativeDoor.push(geometry);
      });
    }
    const windowCentre = -20;
    wallRun(models, west, windowCentre - kitScale, north, false, 0, "cap");
    module(models, "window-wall", windowCentre, north, 0, "cap");
    module(models, "window", windowCentre, north, 0, "cap");
    wallRun(models, windowCentre + kitScale, east, north, false, 0, "cap");
    wallRun(models, north, south, east, true, -Math.PI / 2, "east");
    for (const [id, door] of Object.entries(doors)) {
      const alongZ = id === "west";
      const [a, b, center, fixed] = alongZ ? [north, south, door.z, door.x] : [west, east, door.x, door.z];
      wallRun(models, a, center - splitHalf, fixed, alongZ, door.angle, "front", id);
      wallRun(models, center + splitHalf, b, fixed, alongZ, door.angle, "front", id);
      for (const piece of ["doorway", "door-trim"]) {
        module(models, piece, door.x, door.z, door.angle, "front", id, [-Infinity, 0, -jambShift / kitScale]);
        module(models, piece, door.x, door.z, door.angle, "front", id, [0, Infinity, jambShift / kitScale]);
        // Repeat the 2-unit trim/header sample across the authored 10-unit insertion.
        for (let tile = -4; tile <= 4; tile += 2) {
          module(models, piece, door.x, door.z, door.angle, "front", id, [-1 / kitScale, 1 / kitScale, tile / kitScale]);
        }
      }
    }
    for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) {
      place(models, "floor", -56 + i * 28, .02, -40.5 + j * 27, 14, 1, 13.5);
    }
    const wallParts = [...batches.values()].flatMap(({ geometries }) => geometries);
    const roof = place(models, "roof", 0, 77.6, -1.082, 17.2, 5.3, 13.3, 0, "roof");
    // Retain the kit's gable timbers over the custom-fitted plaster face.
    const trim = [north, south].flatMap(z =>
      place(models, "gable", 0, 74.4, z, 17.3, 4.65, 10, z === north ? 0 : Math.PI,
        "roof", undefined, undefined, false, "MI_Plaster"));
    const materialFrom = (id, name) => {
      let found;
      models[id].scene.traverse(object => {
        if (object.material?.name === name) found = object.material;
      });
      return found.clone();
    };
    const plaster = materialFrom("gable", "MI_Plaster");
    plaster.side = T.DoubleSide;
    const timber = materialFrom("wall", "MI_WoodTrim");
    timber.side = T.DoubleSide;
    const shell = fitRoofShell(roof, trim, wallParts, (geometry, mat, region) => {
      const key = `shell:${region}:${mat.name}`;
      if (!batches.has(key)) batches.set(key, { mat, region, geometries: [] });
      batches.get(key).geometries.push(geometry);
      if (region === "roof" && !roofMaterials.includes(mat)) roofMaterials.push(mat);
    }, plaster, timber);
    place(models, "chimney", 25, room.height - 5, -18, 16, 10, 16, 0, "roof");
    place(models, "chimney", stove.x, 0, stove.z, 18, stove.height / manifest.assets.chimney.bounds[1][1], 18);
    place(models, "stall", 101, 0, -48, 16, 16, 16, -.15, "cap");
    place(models, "barrel", 49, 0, -36, 18, 18, 18);
    place(models, "stool", -11, 0, -26, 15, 15, 15);
    place(models, "lantern", 43, 22, -48, 12, 12, 12);
    // The step and railing form a display landing outside the east wall.
    place(models, "stair", 83, 0, -41, 8, 6, 11, -Math.PI / 2, "cap");
    place(models, "balcony", 89, 6, -44, 11, 9, 8, -Math.PI / 2, "cap");
    place(models, "rock", -102, 0, -36, 29, 24, 27, .7);
    // The authored log is asymmetric about its pivot. Rotate its measured
    // bounds into the same footprint drawn in Classic and checked by the fixture.
    const [lo, hi] = manifest.assets.log.bounds;
    const sx = cover.depth / (hi[0] - lo[0]), sz = cover.width / (hi[2] - lo[2]);
    place(models, "log", cover.x - (lo[2] + hi[2]) / 2 * sz, 0,
      cover.z + (lo[0] + hi[0]) / 2 * sx, sx, cover.height / (hi[1] - lo[1]), sz, Math.PI / 2);
    const roofs = [];
    for (const { geometries: parts, mat, region } of batches.values()) {
      const merged = mergeGeometries(parts);
      if (!merged) throw Error("Incompatible static geometry");
      const object = mesh(merged, mat);
      if (region === "roof") roofs.push(object);
      if (region === "east") eastWalls.push(object);
      if (region === "front" || region === "post") frontWalls.push(object);
      for (const part of parts) {
        if (!Object.values(doorSurfaces).some(surfaces => surfaces.some(surface => surface.geometry === part))) {
          part.dispose();
        } else geometries.add(part);
      }
    }
    for (const [i, wall] of wallRectangles().entries()) {
      if (i === 0) continue;
      const height = i === 1 ? 13 : 9;
      cutWalls.push(box(wall.x, 0, wall.z, wall.width, height, wall.depth, "#6c6474"));
      cutWalls.push(box(wall.x, height, wall.z, wall.width, 1.2, wall.depth, "#987364"));
    }
    const treePositions = [[-111, -47, 19], [-92, -62, 16], [77, -67, 15], [121, -50, 17]];
    models.pine.scene.traverse(object => {
      if (!object.isMesh) return;
      const trees = new T.InstancedMesh(object.geometry, object.material, treePositions.length);
      const dummy = new T.Object3D();
      treePositions.forEach(([x, z, scale], i) => {
        dummy.position.set(x, 0, z);
        dummy.rotation.y = i * 1.45;
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        trees.setMatrixAt(i, dummy.matrix);
      });
      scene.add(trees);
      instanceMeshes.add(trees);
    });
    return { roofs, shell };
  }

  function contact(x, z, width, depth) {
    const mat = new T.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `varying vec2 point; void main() {
        point = uv * 2. - 1.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
      fragmentShader: `varying vec2 point; void main() {
        float a = pow(1. - smoothstep(.04,1.,dot(point,point)),1.6);
        gl_FragColor = vec4(.075,.09,.29,a * .44);
        #include <colorspace_fragment>
      }`,
    });
    const object = mesh(new T.PlaneGeometry(width, depth), mat);
    object.quaternion.setFromAxisAngle(horizontal, -Math.PI / 2);
    object.position.set(x, .24, z);
    return object;
  }

  function box(x, y, z, width, height, depth, color) {
    const object = mesh(new T.BoxGeometry(width, height, depth), new T.MeshStandardMaterial({ color }));
    object.position.set(x, y + height / 2, z);
    return object;
  }

  function ground() {
    const floor = mesh(new T.CircleGeometry(1, 100),
      new T.MeshStandardMaterial({ color: "#d5e7ff", roughness: 1, vertexColors: true }));
    const { position } = floor.geometry.attributes;
    const colors = [];
    const light = new T.Color("#f1f4ff"), dark = new T.Color("#9eb4db");
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), z = position.getY(i);
      const edge = Math.hypot(x, z);
      const drift = 1 + .025 * Math.sin(x * 9 + z * 11) + .022 * Math.sin(z * 14);
      position.setXY(i, x * 171 * drift, z * 122 * drift);
      const wind = .13 + edge * .16 + Math.sin(x * 5 + z * 12) * .075;
      colors.push(...light.clone().lerp(dark, wind).toArray());
    }
    floor.geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -.6, 17);
  }

  function ballCue() {
    const material = new T.MeshStandardMaterial({ color: "#edfaff", roughness: .68, emissive: "#152241" });
    material.onBeforeCompile = shader => {
      shader.uniforms.winterTreatment = snow;
      shader.fragmentShader = "uniform float winterTreatment;\n" + shader.fragmentShader.replace(
        "#include <opaque_fragment>", `
          float rim = smoothstep(.50,.79,1. - clamp(dot(normalize(vViewPosition),normal),0.,1.));
          outgoingLight = mix(outgoingLight, vec3(.035,.045,.20), rim * winterTreatment);
          #include <opaque_fragment>
        `);
    };
    mesh(new T.SphereGeometry(ball.radius, 24, 16), material).position.set(ball.x, ball.y, ball.z);
    const ring = mesh(new T.TorusGeometry(ball.radius + 1.9, .26, 8, 40),
      new T.MeshBasicMaterial({ color: "#ffc86b" }));
    ring.position.set(ball.x, ball.y, ball.z);
    const shadow = contact(ball.x, ball.z, 11, 8);
    return { ring, shadow };
  }

  function getMetrics() {
    return {
      calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
      textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries,
      decodedBytes: maxMemory.decodedBytes,
      gpuTextureBytes: Math.round(maxMemory.gpuTextureBytes),
      drawingBufferBytes: canvas.width * canvas.height * 8,
      renderer: renderer.getContext().getParameter(
        renderer.getContext().getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ??
        renderer.getContext().RENDERER),
    };
  }

  function auditDoor(id) {
    // Probe the actual converted triangles, including the separate hardwood
    // frame, with no clipping. The 6-unit clear strip on each side is sampled
    // independently of the SVG/Canvas or declared collision footprints.
    const probeMaterial = new T.MeshBasicMaterial({ side: T.DoubleSide });
    const surfaces = doorSurfaces[id].map(({ geometry }) => new T.Mesh(geometry, probeMaterial));
    const door = doors[id];
    const ray = new T.Raycaster();
    const direction = new T.Vector3(Math.sin(door.angle), 0, Math.cos(door.angle));
    const across = new T.Vector3(Math.cos(door.angle), 0, -Math.sin(door.angle));
    const center = new T.Vector3(door.x, 0, door.z);
    function intersections(u, y, meshes = surfaces) {
      ray.set(center.clone().addScaledVector(across, u).add(new T.Vector3(0, y, 0))
        .addScaledVector(direction, -14), direction);
      ray.far = 28;
      return ray.intersectObjects(meshes);
    }
    function aperture(y, meshes) {
      const clear = u => intersections(u, y, meshes).length === 0;
      if (!clear(0)) return { y, clearWidth: 0 };
      let left = 0, right = 0;
      for (let i = .125; i < 28 && clear(-i); i += .125) left = i;
      for (let i = .125; i < 28 && clear(i); i += .125) right = i;
      return { y, clearWidth: left + right, bounds: [-left, right] };
    }
    const probes = [1, 3, 8, 16, 24, 30, 36, 39, 42].map(y => aperture(y, surfaces));
    const native = nativeDoor.map(geometry => {
      const mesh = new T.Mesh(geometry, probeMaterial);
      mesh.rotation.y = door.angle;
      mesh.position.copy(center).addScaledVector(direction, wallPivotZ);
      mesh.updateMatrixWorld();
      return mesh;
    });
    const nativeWidth = aperture(30, native).clearWidth;
    const depth = [3, 16, 30].flatMap(y => [-24, 24].map(u => {
      const hits = intersections(u, y);
      return { u, y, bounds: hits.length ? [hits[0].distance - 14, hits.at(-1).distance - 14] : [] };
    }));
    const meshBounds = new T.Box3();
    for (const surface of surfaces) meshBounds.expandByObject(surface, true);
    probeMaterial.dispose();
    const depthAxis = id === "west" ? "x" : "z";
    const depthSign = id === "west" ? 1 : -1;
    const meshDepth = [meshBounds.min, meshBounds.max]
      .map(point => depthSign * (point[depthAxis] - center[depthAxis])).sort((a, b) => a - b);
    return { probes, nativeWidth, depth, meshDepth, meshBounds: [meshBounds.min.toArray(), meshBounds.max.toArray()],
      overlayDepth: jambDepth, overlayInset: jambInset, overlayWidth: opening };
  }

  function auditCrossing(id, current) {
    const door = doors[id];
    const { probes } = auditDoor(id);
    const bounds = [Math.max(...probes.map(p => p.bounds[0])), Math.min(...probes.map(p => p.bounds[1]))];
    const side = new T.Vector3(Math.cos(door.angle), 0, -Math.sin(door.angle));
    const travel = new T.Vector3(Math.sin(door.angle), 0, Math.cos(door.angle));
    const origin = new T.Vector3(door.x, 0, door.z);
    const measures = rigs.slice(0, 2).map(({ skin }) => ({
      skin, bodyDiameter: bodyRadius * 2, maxHeight: 0, maxWidth: 0, maxDepth: 0,
      clearanceAtWall: Infinity, samplesAtWall: 0, bootTravel: [Infinity, -Infinity],
    }));
    let minimumSeparation = Infinity;
    for (let i = 0; i <= 100; i++) {
      frame({ ...current, door: id, time: i / 100 }, false);
      const spans = measures.map((measure, j) => {
        const { root } = rigs[j];
        root.updateMatrixWorld(true);
        const box = new T.Box3().setFromObject(root, true);
        const min = box.min.clone().sub(origin), max = box.max.clone().sub(origin);
        const project = axis => {
          const points = [min, max].flatMap(a => [min, max].map(b => axis.x * a.x + axis.z * b.z));
          return [Math.min(...points), Math.max(...points)];
        };
        const span = project(side), along = project(travel);
        const foot = root.getObjectByName("FootL").getWorldPosition(new T.Vector3()).sub(root.position).dot(travel);
        measure.bootTravel = [Math.min(measure.bootTravel[0], foot), Math.max(measure.bootTravel[1], foot)];
        measure.maxHeight = Math.max(measure.maxHeight, box.max.y);
        measure.maxWidth = Math.max(measure.maxWidth, span[1] - span[0]);
        measure.maxDepth = Math.max(measure.maxDepth, along[1] - along[0]);
        if (along[0] <= jambInset + jambDepth / 2 && along[1] >= jambInset - jambDepth / 2) {
          measure.samplesAtWall++;
          measure.clearanceAtWall = Math.min(measure.clearanceAtWall, span[0] - bounds[0], bounds[1] - span[1]);
        }
        return span;
      }).sort((a, b) => a[0] - b[0]);
      minimumSeparation = Math.min(minimumSeparation, spans[1][0] - spans[0][1]);
    }
    frame(current);
    return { samples: 101, minimumSeparation, measures };
  }

  try {
    const manager = new T.LoadingManager();
    manager.addHandler(/\.webp$/, {
      isImageBitmapLoader: true,
      load(uri, ready, _progress, failed) {
        const url = new URL(uri).href.replace("/full/textures/", `/${options.profile}/textures/`);
        if (!kitBitmaps.has(url)) {
          kitBitmaps.set(url, fetchAsset(url).then(response => response.blob()).then(blob => createImageBitmap(blob, {
            colorSpaceConversion: "none", premultiplyAlpha: "none",
          })).then(image => {
            if (!imageBitmaps.has(image)) memory.decodedBytes += image.width * image.height * 4;
            imageBitmaps.add(image);
            return image;
          }));
        }
        kitBitmaps.get(url).then(ready, failed);
      },
    });
    const loader = new GLTFLoader(manager);
    const loadModel = async url => {
      const response = await fetchAsset(url);
      return ownGLTF(await loader.parseAsync(await response.arrayBuffer(), new URL(".", url).href));
    };
    const firstFailure = [];
    const playerLoads = Promise.all(roster.map(async ({ skin }) => {
      try {
        const url = gameAssets + "diorama/" + skin + ".glb";
        const { bytes, transport } = await fetchRig(url);
        const player = ownGLTF(await loader.parseAsync(bytes, new URL(".", url).href));
        return { ...player, skin, transport };
      }
      catch (error) { firstFailure.push(error); }
    }));
    const manifest = await (window.villageManifest ?? fetchAsset(assets + "manifest.json").then(response => response.json())).catch(async error => { await playerLoads; throw error; });
    const [models, players] = await Promise.all([
      Promise.all(Object.entries(manifest.assets).map(async ([key, data]) => {
        try {
          return [key, await loadModel(assets + data.uri)];
        } catch (error) { firstFailure.push(error); }
      })).then(entries => Object.fromEntries(entries.filter(Boolean))),
      playerLoads,
    ]);
    if (firstFailure.length) throw firstFailure[0];
    await Promise.all(kitBitmaps.values());
    if (kitBitmaps.size !== Object.keys(manifest.textures).length) throw Error("Incomplete material textures");
    status.rigTransports = Object.fromEntries(players.map(({ skin, transport }) => [skin, transport]));
    status.assetsReady = performance.now();
    players.forEach(({ scene: root, animations, skin }) => {
      const standard = root.getObjectByProperty("isSkinnedMesh", true);
      standard.frustumCulled = false;
      standard.material.side = T.DoubleSide;
      standard.material.roughness = .9;
      root.scale.setScalar(rigScale);
      const mixer = new T.AnimationMixer(root);
      const idle = animations.find(clip => clip.name === "At ease");
      if (!idle) throw Error("Missing Alpine idle animation");
      mixer.clipAction(idle).play();
      scene.add(root);
      const limbs = ["ThighL", "ThighR", "ShinL", "ShinR", "FootL", "FootR", "ArmL", "ArmR", "ForeL", "ForeR", "Torso"]
        .map(name => {
          const bone = root.getObjectByName(name);
          return { bone, rest: bone.quaternion.clone() };
        });
      rigs.push({ root, mixer, limbs, skin, skeleton: standard.skeleton });
    });
    const fill = new T.HemisphereLight("#b9c9ff", "#536cbb", 2);
    const key = new T.DirectionalLight("#ffd4a8", 1.8);
    key.position.set(-110, 140, -60);
    const windowFill = new T.PointLight("#ffc070", 550, 63, 1.6);
    windowFill.position.set(-20, 25, -47);
    const bounce = new T.DirectionalLight("#ffce9c", .75);
    bounce.position.set(130, 75, 120);
    const lanternFill = new T.PointLight("#ffac52", 165, 35, 1.5);
    lanternFill.position.set(43, 31, -34);
    scene.add(fill, key, bounce, windowFill, lanternFill);
    ground();
    const { roofs, shell } = setDressing(models, manifest);
    let exteriorBounds;
    let exteriorAngle;
    function fitExterior() {
      const bounds = new T.Vector2();
      for (const object of [...roofs, ...frontWalls, ...eastWalls]) {
        const vertices = object.geometry.attributes.position;
        for (let i = 0; i < vertices.count; i++) {
          point.fromBufferAttribute(vertices, i).applyMatrix4(camera.matrixWorldInverse);
          bounds.set(Math.max(bounds.x, Math.abs(point.x)), Math.max(bounds.y, Math.abs(point.y)));
        }
      }
      return bounds;
    }
    // A warm pane sits within the kit's wall-mounted lantern cage.
    const lanternPane = new T.MeshStandardMaterial({ color: "#ffb861", emissive: "#ff993c", roughness: .65 });
    mesh(new T.SphereGeometry(1.25, 12, 8), lanternPane).position.set(43, 31, -35);
    // Cast iron stove front, door, fire slits and flue on the kit stone chimney.
    box(stove.x, 0, stove.z, stove.width, 18, stove.depth - 1, "#28303b");
    box(stove.x, 18, stove.z, stove.width, 2, stove.depth, "#283544");
    box(stove.x, 20, stove.z - 1, 6, 9, 6, "#252c38");
    box(stove.x, 7, stove.z + 11.20, 14, 7, .46, "#111521");
    for (const dx of [-4, 0, 4]) box(stove.x + dx, 8, stove.z + 11.46, 2.5, 4, .07, "#db6c3c");
    const contactShadows = roster.map(() => contact(0, 0, 20, 15));
    const coverShadow = contact(cover.x + 1, cover.z + 3, 39, 25);
    const stoveShadow = contact(stove.x + 2, stove.z + 4, 39, 33);
    const cue = ballCue();
    const footprints = roster.map(() => {
      const object = mesh(new T.RingGeometry(6.65, 7, 32),
        new T.MeshBasicMaterial({ color: "#a42e55", side: T.DoubleSide }));
      object.rotation.x = -Math.PI / 2;
      return object;
    });
    const point = new T.Vector3();
    const stepRotation = new T.Quaternion();
    let width, height;
    function frame(current, render = true) {
      const widthPx = canvas.clientWidth, heightPx = canvas.clientHeight;
      if (widthPx !== width || heightPx !== height) {
        width = widthPx;
        height = heightPx;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
        renderer.setSize(width, height, false);
      }
      const aspect = width / height;
      const closed = current.roof === "closed";
      const angles = { nw: [-139, -230], ne: [139, -230], se: [139, 230] };
      const [eyeX, eyeZ] = (closed && angles[current.exterior]) || [-139, 230];
      camera.position.set(eyeX, 192, eyeZ);
      camera.lookAt(0, closed ? 49 : aspect < .8 || current.roof !== "cut" ? 32 : 25, closed ? 0 : 8);
      camera.updateMatrixWorld();
      let viewWidth = Math.max(aspect < .8 ? 249 : 323, 177 * aspect);
      if (closed) {
        // Fit every visible roof and exterior wall vertex, including both ridge ends.
        const angle = current.exterior ?? "sw";
        if (angle !== exteriorAngle) {
          exteriorBounds = fitExterior();
          exteriorAngle = angle;
        }
        viewWidth = Math.max(viewWidth, 2 * exteriorBounds.x / .89, 2 * aspect * exteriorBounds.y / .89);
      }
      const viewHeight = viewWidth / aspect;
      camera.left = -viewWidth / 2; camera.right = viewWidth / 2;
      camera.top = viewHeight / 2; camera.bottom = -viewHeight / 2;
      camera.near = 1; camera.far = 650;
      camera.updateProjectionMatrix();
      const day = current.light === "day";
      fill.color.set(day ? "#d1e5ff" : "#b5c4ff");
      fill.intensity = day ? 2.5 : current.treatment ? 1.65 : 1.3;
      fill.groundColor.set(current.treatment ? "#637ec6" : "#8b8e96");
      key.color.set(day ? "#fff3dc" : "#ffe1bb");
      key.intensity = day ? 2.25 : 1.3;
      windowFill.intensity = current.treatment && !day ? 550 : 0;
      lanternFill.intensity = current.treatment && !day ? 165 : 0;
      lanternPane.emissiveIntensity = current.treatment ? day ? .55 : 1.25 : 0;
      for (const mat of lanternMaterials) mat.emissiveIntensity = current.treatment ? .65 : .17;
      snow.value = Number(current.treatment);
      wallSnow.value = Number(current.treatment && !closed);
      for (const mat of windowMaterials) {
        mat.opacity = current.treatment ? day ? .7 : .98 : .095;
        mat.emissiveIntensity = current.treatment ? day ? .65 : 1.4 : 0;
      }
      for (const wall of [...frontWalls, ...eastWalls]) wall.visible = current.roof === "closed";
      for (const wall of cutWalls) wall.visible = current.roof !== "closed";
      for (const object of roofs) object.visible = current.roof !== "cut";
      for (const mat of roofMaterials) {
        const transparent = current.roof === "fade";
        if (mat.transparent !== transparent) mat.needsUpdate = true;
        mat.transparent = transparent;
        mat.opacity = transparent ? .24 : 1;
        mat.depthWrite = !transparent;
      }
      const actors = cast(doors[current.door], current.time);
      actors.forEach(({ x, z, moving }, i) => {
        const { root, mixer, limbs } = rigs[i];
        root.position.set(x, .18, z);
        root.rotation.y = moving ? doors[current.door].angle + (i ? 0 : Math.PI) : -.44 + i * .13;
        if (moving) {
          // The shipped GLBs contain only an idle clip. Pose a fixture jog
          // around the authored rest rig with two strides per 44-unit track.
          const phase = current.time * 4 * Math.PI + i * Math.PI;
          const stride = Math.sin(phase);
          const [l, r, sl, sr, fl, fr, al, ar, el, er, torso] = limbs;
          const pitch = (limb, angle) => limb.bone.quaternion.copy(limb.rest)
            .multiply(stepRotation.setFromAxisAngle(horizontal, angle));
          pitch(l, stride * .48); pitch(r, -stride * .48);
          pitch(sl, Math.max(0, -stride) * .62); pitch(sr, Math.max(0, stride) * .62);
          pitch(fl, -stride * .21); pitch(fr, stride * .21);
          pitch(al, -stride * .38); pitch(ar, stride * .38);
          pitch(el, -.36); pitch(er, -.36);
          pitch(torso, .08);
          root.position.y += .5 * Math.abs(Math.cos(phase));
        } else mixer.setTime(.06 + i * .11);
        contactShadows[i].position.set(x + 1.5, .24, z + 2);
        contactShadows[i].visible = current.treatment;
        footprints[i].position.set(x, .3, z);
        footprints[i].visible = current.collision;
      });
      cue.ring.quaternion.copy(camera.quaternion);
      cue.shadow.visible = coverShadow.visible = stoveShadow.visible = current.treatment;
      if (render) renderer.render(scene, camera);
      maxMemory.decodedBytes = Math.max(maxMemory.decodedBytes, memory.decodedBytes);
      maxMemory.gpuTextureBytes = Math.max(maxMemory.gpuTextureBytes, memory.gpuTextureBytes);
      return actors;
    }
    frame(options, false);
    const precompile = performance.now();
    await renderer.compileAsync(scene, camera);
    status.shaderWaitMs = performance.now() - precompile;
    function project(x, y, z) {
      point.set(x, y, z).project(camera);
      return { x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2 };
    }
    function auditVisibility(current, perturb = {}) {
      const actors = frame(current, false);
      const gl = renderer.getContext();
      rigs.find(rig => rig.skin === perturb.offscreen)?.root.position.set(10000, 0, 0);
      try {
        return visiblePixels(canvas, actors, omitted => {
          for (const { skin, root } of rigs) root.visible = skin !== omitted && skin !== perturb.hidden;
          renderer.render(scene, camera);
        }, pixels => gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels), true);
      } finally {
        for (const { root } of rigs) root.visible = true;
        frame(current);
      }
    }
    function auditShell(current) {
      const measured = shell.audit();
      if (current.roof === "closed") {
        measured.viewportMarginCssPx = [
          (1 - exteriorBounds.x / camera.right) * width / 2,
          (1 - exteriorBounds.y / camera.top) * height / 2,
        ];
      }
      return measured;
    }
    return { frame, project, getMetrics, auditDoor, auditCrossing, auditVisibility, auditShell, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
