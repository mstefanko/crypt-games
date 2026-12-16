import {
  Euler, AnimationMixer, Box3, Color, DoubleSide, Matrix4, MeshBasicMaterial, MeshStandardMaterial,
  Quaternion, SkinnedMesh, Vector3, Vector4, type AnimationClip, type Group, type Texture, type WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import type { AthleteMotion } from "./athlete-motion";
import type { PoseBounds } from "./pose-bounds";
import type { CourtActor } from "./types";

import { SNOWBALL_SKINS, type SnowballSkin } from "../../protocol";

export async function loadRoster(signal?: AbortSignal) {
  return parseRoster(async skin => {
    const response = await fetch(`${import.meta.env.BASE_URL}assets/diorama/${skin}.glb`, { signal });
    if (!response.ok) throw Error(`Could not load ${skin}`);
    return response.arrayBuffer();
  });
}

export async function parseRoster(read: (skin: SnowballSkin) => Promise<ArrayBuffer>, skins: readonly SnowballSkin[] = SNOWBALL_SKINS) {
  const loader = new GLTFLoader();
  const pools = await Promise.all(skins.map(async skin => {
    const { scene, animations } = await loader.parseAsync(await read(skin), "");
    const mesh = scene.getObjectByProperty("isSkinnedMesh", true);
    const idle = animations.find(clip => clip.name === "At ease");
    if (!(mesh instanceof SkinnedMesh) || mesh.name.toLowerCase() !== skin ||
        !(mesh.material instanceof MeshStandardMaterial) || !mesh.material.map || !idle ||
        !mesh.geometry.hasAttribute("color")) throw Error(`Incomplete ${skin} rig`);
    const map = mesh.material.map;
    map.addEventListener("dispose", () => {
      if (typeof ImageBitmap !== "undefined" && map.image instanceof ImageBitmap) map.image.close();
    });
    return [skin, new SkinPool(scene, idle, map, boneBoxes(mesh))] as const;
  }));
  return new AlpineRoster(new Map(pools));
}

export class AlpineRoster {
  constructor(private readonly pools: Map<SnowballSkin, SkinPool>) {}
  async upload(renderer: WebGLRenderer, signal?: AbortSignal) {
    // On a live Classic → 3D retry, uploading eight atlases and building
    // their mip chains during the first draw can stall the match clock.
    for (const pool of this.pools.values()) {
      signal?.throwIfAborted();
      renderer.initTexture(pool.map);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  attach(parent: Group) {
    for (const pool of this.pools.values()) pool.attach(parent);
  }
  reset() {
    for (const pool of this.pools.values()) pool.reset();
  }
  next(skin: SnowballSkin, parent: Group) {
    return this.pools.get(skin)?.next(parent);
  }
}

// Precompute one local box per influence. Their projected union encloses every
// blended vertex, including the animated pennant, without per-frame skin reads.
function boneBoxes(mesh: SkinnedMesh) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const boxes = mesh.skeleton.bones.map(() => new Box3());
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    for (let j = 0; j < 4; j++) {
      if (!skinWeight.getComponent(i, j)) continue;
      const index = skinIndex.getComponent(i, j);
      boxes[index].expandByPoint(point.fromBufferAttribute(position, i)
        .applyMatrix4(mesh.bindMatrix).applyMatrix4(mesh.skeleton.boneInverses[index]));
    }
  }
  return boxes.map(box => new Matrix4().makeScale(...box.getSize(point).toArray()).setPosition(box.getCenter(point)));
}

function paintedSilk(map: Texture) {
  const material = new MeshBasicMaterial({ map, vertexColors: true, side: DoubleSide, alphaToCoverage: true });
  const team = { value: new Color() };
  const expression = { value: 0 };
  const flash = { value: 0 };
  const grip = { value: new Vector4(0, 0, 0, 0) };
  material.onBeforeCompile = (shader, renderer) => {
    shader.uniforms.team = team;
    shader.uniforms.flash = flash;
    shader.uniforms.expression = expression;
    shader.uniforms.grip = grip;
    shader.vertexShader = "varying vec3 brushNormal; varying vec3 fromGrip; uniform vec4 grip;\n" + shader.vertexShader
      .replace("#include <defaultnormal_vertex>", "#include <defaultnormal_vertex>\nbrushNormal = transformedNormal;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nfromGrip = mvPosition.xyz - (viewMatrix * vec4(grip.xyz, 1.)).xyz;");
    // The fourth tile of row two is the only dyed silk. Preserve the painted
    // folds even for pale uniforms. Gold gets a narrower, warmer highlight.
    shader.fragmentShader = `varying vec3 brushNormal;
      varying vec3 fromGrip;
      uniform vec4 grip;
      uniform vec3 team;
      uniform float flash;
      uniform float expression;
    ` + shader.fragmentShader.replace("#include <map_fragment>", `
      vec2 sampleUv = vMapUv;
      // Packed painted portraits share a UV island. Shift one third of a
      // tile to blink or brace for impact, without a second draw.
      if (floor(vMapUv * 4.) == vec2(0.,1.)) sampleUv.y += expression / 12.;
      diffuseColor *= texture2D(map, sampleUv);
    `).replace("#include <color_fragment>", `
      #include <color_fragment>
      vec3 n = normalize(brushNormal) * (gl_FrontFacing ? 1. : -1.);
      vec2 tile = floor(vMapUv * 4.);
      vec3 pigment = diffuseColor.rgb;
      if (tile == vec2(3.,1.)) {
        pigment = team * (pigment.g * 1.7 + .06) + vec3(.35,.38,.55) * pigment.r;
      }
      bool skin = tile == vec2(0.,1.) || tile == vec2(1.,3.);
      bool gilt = tile == vec2(3.,0.);
      float key = dot(n, normalize(vec3(-.62,.69,.42)));
      float light = skin ? smoothstep(-.46,.12,key) : smoothstep(-.12,.08,key);
      vec3 base = pigment * mix(vec3(.46,.43,.66),vec3(1.10,1.,.94),light);
      // Blue snow bounce and a narrow peach edge on sky-facing planes.
      base += pigment * max(-n.y,0.) * vec3(.08,.14,.28);
      base += smoothstep(.64,.96,n.y-.35*n.x) * vec3(.034,.019,.014);
      float glint = smoothstep(.79,.84,key);
      base += glint * (gilt ? vec3(.46,.27,.08) : pigment * vec3(.13,.09,.07));
      base = mix(vec3(.009,.006,.023),base,smoothstep(.015,.20,abs(n.z)));
      diffuseColor.rgb = mix(base,vec3(.64,.88,1.),flash);
      // Show a frosted silhouette only on the holder's own occluding fabric.
      // The actual ball, other players and cover keep their normal depth.
      if (grip.w > 0. && fromGrip.z > 0.) {
        float d = length(fromGrip.xy) / grip.w;
        float rim = smoothstep(.42,.72,d);
        vec3 frost = mix(vec3(.72,.93,1.),vec3(.04,.09,.19),smoothstep(.83,1.,d));
        diffuseColor.rgb = mix(diffuseColor.rgb,frost,(.13+.74*rim)*(1.-smoothstep(1.,1.16,d)));
      }
    `).replace("#include <opaque_fragment>", `#include <opaque_fragment>
      ${renderer.getContext().getContextAttributes()?.antialias ? "gl_FragColor.a = opacity;" : `
        if (opacity < 1. && opacity <= fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))))) discard;
      `}
    `);
  };
  return { material, team, flash, expression, grip };
}

// Match the solver's targets even on fully extended releases. The local -Y
// axes of the bind pose point down each limb. Place the child pivots at the
// solved distances so the hands and boots stay registered through deep bends.
const down = new Vector3(0, -1, 0);
class AlpinePlayer {
  private readonly mesh: SkinnedMesh;
  private readonly mixer: AnimationMixer;
  private readonly paint;
  private readonly delta = new Vector3();
  private readonly chest = new Matrix4();
  private readonly torsoSpace = new Matrix4();
  private readonly shoulder = new Vector3();
  private readonly flex = new Euler();
  private readonly lower = new Matrix4();
  private readonly scale = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly transform = new Matrix4();
  private readonly joints;
  private atEase = false;

  constructor(readonly root: Group, clip: AnimationClip, map: Texture, private readonly boxes: Matrix4[]) {
    this.mesh = root.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh;
    this.paint = paintedSilk(map);
    this.mesh.material = this.paint.material;
    this.mesh.frustumCulled = false;
    this.joints = Object.fromEntries(this.mesh.skeleton.bones.map(b => [b.name, b]));
    this.mixer = new AnimationMixer(root);
    this.mixer.clipAction(clip).play();
    root.matrixAutoUpdate = false;
  }

  pose(actor: CourtActor, root: Matrix4, m: AthleteMotion, tick: number, reduced: boolean, atEase: boolean) {
    this.root.visible = true;
    this.root.matrix.copy(root);
    this.root.matrixWorldNeedsUpdate = true;
    this.paint.team.value.setHex(actor.color);
    this.paint.flash.value = actor.flash ? .35 : 0;
    this.paint.material.opacity = actor.alpha;
    this.paint.expression.value = m.exert ? 2 : m.blink && !reduced ? 1 : 0;
    const { Torso, Chest, Head, Neck, Sash, TailL, TailR, HemL, HemR, Tip } = this.joints;
    this.atEase = atEase;
    this.mixer.setTime(reduced || actor.clip.startsWith("knockdown") ? 0 : (tick % 120) / 60);
    Torso.position.y = m.hip;
    // Keep the authored idle. During actions arc the spine across the
    // waist and upper chest, then solve the arms back to the ball targets.
    const release = actor.clip.includes("release");
    const coil = actor.clip.includes("coil");
    const brace = actor.clip.startsWith("catch") || actor.clip === "hit-recoil" && m.roll === undefined;
    const roll = m.roll ?? (coil ? -.16 : release ? .23 : brace ? -.09 : 0);

    Torso.matrixAutoUpdate = false;
    Torso.updateMatrix();
    if (atEase) Torso.matrix.multiply(this.transform.makeRotationY(m.twist - .18));
    else Torso.matrix.makeRotationFromEuler(this.flex.set(m.pitch * .72, m.twist * .6, 0, "YXZ")).setPosition(Torso.position);
    Chest.matrixAutoUpdate = Neck.matrixAutoUpdate = false;
    Chest.updateMatrix();
    Neck.updateMatrix();
    if (!atEase) {
      Chest.matrix.makeRotationFromEuler(this.flex.set(m.pitch * .28 + (brace ? .12 : 0),
        m.twist * .4, roll, "YXZ")).setPosition(Chest.position);
      Neck.matrix.makeRotationZ(-roll * .6).setPosition(Neck.position);
    }
    this.chest.multiplyMatrices(Torso.matrix, Chest.matrix);
    this.torsoSpace.makeRotationFromEuler(this.flex.set(m.pitch, m.twist, 0, "YXZ")).setPosition(Torso.position);
    this.torsoSpace.invert().multiply(this.chest);
    this.chest.copy(this.torsoSpace).invert();
    // Lift the brim toward the viewer only on front views.
    Head.position.set(0, 1.6, .95);
    const gaze = m.headTilt + .34 - .52 * Math.max(0, Math.cos(m.yaw));
    Head.matrixAutoUpdate = false;
    Head.matrix.makeRotationY(-m.twist * .72).multiply(this.transform.makeRotationX(gaze));
    if (atEase) Head.matrix.multiply(this.transform.makeRotationFromQuaternion(Head.quaternion));
    Head.matrix.setPosition(Head.position);
    const sweep = Math.max(0, m.scarf);
    // Phase offsets are sampled from the clip rather than integrated per
    // frame, so a replay, pause or rollback always reproduces the same pose.
    const follow = reduced ? 0 : (release ? 1 : coil ? -.45 : 0) * (1 - actor.phase);
    Tip.matrixAutoUpdate = false;
    Tip.updateMatrix();
    Tip.matrix.multiply(this.transform.makeRotationZ(-.15 * follow - .24 * sweep));
    for (const hem of [HemL, HemR]) {
      hem.matrixAutoUpdate = false;
      hem.updateMatrix();
      hem.matrix.multiply(this.transform.makeRotationX(.44 * sweep + .16 * follow));
    }
    // Leave clip quaternions untouched. A repeated tick (pause, reduced
    // motion) can skip track writes and would otherwise accumulate rotation.
    Sash.matrixAutoUpdate = false;
    Sash.updateMatrix();
    Sash.matrix.multiply(this.transform.makeRotationY(sweep * .55));
    for (const tail of [TailL, TailR]) {
      tail.scale.y = Math.min(1, Math.max(.22, (m.hip - 2) / 24));
      tail.matrixAutoUpdate = false;
      tail.updateMatrix();
      tail.matrix.multiply(this.transform.makeRotationX(sweep * .7 - m.pitch * .7));
    }
  }

  heldBall(socket: Vector3, radius: number) {
    this.paint.grip.value.set(socket.x, socket.y, socket.z, radius);
  }

  limb(arm: boolean, side: number, start: Vector3, mid: Vector3, end: Vector3, yaw: number) {
    const suffix = side < 0 ? "L" : "R";
    const a = this.joints[(arm ? "Arm" : "Thigh") + suffix];
    const b = this.joints[(arm ? "Fore" : "Shin") + suffix];
    const c = this.joints[(arm ? "Hand" : "Foot") + suffix];
    if (arm && this.atEase) {
      // Use the authored glove and sleeve performance between actions.
      a.matrixAutoUpdate = b.matrixAutoUpdate = c.matrixAutoUpdate = true;
      return;
    }
    a.matrixAutoUpdate = b.matrixAutoUpdate = c.matrixAutoUpdate = false;
    if (arm) start = this.shoulder.copy(a.position).applyMatrix4(this.torsoSpace);
    this.segment(a.matrix, start, mid, arm ? 8.5 : 12.35);
    this.segment(this.lower, mid, end, arm ? 9 : 12.35);
    // Cancel the parent's stretch before rotating its child. Otherwise the
    // sleeve shears on extension and the glove separates from the cuff.
    b.matrix.copy(a.matrix).invert().multiply(this.lower);
    if (arm) a.matrix.premultiply(this.chest);
    if (!arm) this.rotation.setFromAxisAngle(down, -yaw);
    this.transform.compose(end, this.rotation, this.scale.setScalar(1));
    c.matrix.copy(this.lower).invert().multiply(this.transform);
  }

  private segment(matrix: Matrix4, from: Vector3, to: Vector3, length: number) {
    const distance = this.delta.subVectors(to, from).length();
    this.rotation.setFromUnitVectors(down, this.delta.normalize());
    matrix.compose(from, this.rotation, this.scale.set(1, Math.max(.01, distance / length), 1));
  }

  bounds(bounds?: PoseBounds) {
    if (!bounds) return;
    this.root.updateMatrixWorld(true);
    const bones = this.mesh.skeleton.bones;
    for (let i = 0; i < bones.length; i++) bounds.part(this.transform.multiplyMatrices(bones[i].matrixWorld, this.boxes[i]));
  }
}

// Reuse one skeleton per simultaneous wearer. The atlas and geometry are
// shared, while pose, hit flash, opacity and uniform color are independent.
class SkinPool {
  private readonly models: AlpinePlayer[] = [];
  private used = 0;

  constructor(private readonly source: Group, private readonly clip: AnimationClip,
    readonly map: Texture, private readonly boxes: Matrix4[]) {}

  attach(parent: Group) {
    const model = new AlpinePlayer(this.models.length ? clone(this.source) as Group : this.source,
      this.clip, this.map, this.boxes);
    parent.add(model.root);
    model.root.visible = false;
    this.models.push(model);
    return model;
  }
  reset() {
    for (const model of this.models) model.root.visible = false;
    this.used = 0;
  }
  next(parent: Group) {
    return this.models[this.used++] ?? this.attach(parent);
  }
}
