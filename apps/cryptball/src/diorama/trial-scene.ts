import {
  AmbientLight, BoxGeometry, CircleGeometry, Color, CylinderGeometry, DirectionalLight, Fog,
  Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera,
  PerspectiveCamera, RingGeometry, Scene, Shape, ShapeGeometry, SphereGeometry, Vector3,
  type BufferGeometry, type WebGLRenderer,
} from "three";
import { disposeTree } from "@onepage/game-runtime-three";
import { DODGE } from "../../sim/modes/crypt-dodge/spec";
import { FIXED } from "../../sim/rules";
import { COURT } from "../../sim/spec";
import { isSnowballSport } from "../../sim/sports-spec";
import { SNOWBALL_CHARGE_TICKS } from "../../sim/modes/snowball/spec";
import type { CompiledSnowballMap } from "../../sim/modes/snowball/maps";
import { predictVolleyLanding } from "../../sim/modes/rift-volley";
import type { Player, SportId } from "../contract";
import { unprojectCourt } from "../projection";
import { createTrialField } from "./trial-field";
import type { CourtActor, CourtFrame, CourtView } from "./types";

type Trial = NonNullable<CourtView["trial"]>;

const BODY_HEIGHT = 32;
const ORBIT_PITCH = 38 * Math.PI / 180;
const ORBIT_HALF_SPAN = 112;
const TRIM_LIGHT = new Color(0xffe4bd);
const TRIM_FLASH = new Color(0xbbeaff);
const BALL_COLORS: Record<SportId, number> = {
  cryptball: 0xffce64,
  cryptkick: 0xf1f1e9,
  cryptcheck: 0x202b38,
  "rift-volley": 0xffeab9,
  "crypt-dodge": 0xfb744b,
  "crypt-guardian": 0xfad363,
  snowball: 0xebf9ff,
  "snowball-teams": 0xebf9ff,
};

export function createTrialScene(renderer: WebGLRenderer, sport: SportId, map: CompiledSnowballMap) {
  const scene = new Scene();
  try {
    return populateTrialScene(scene, renderer, sport, map);
  } catch (error) {
    disposeTree(scene);
    throw error;
  }
}

function populateTrialScene(scene: Scene, renderer: WebGLRenderer, sport: SportId, map: CompiledSnowballMap) {
  const winter = isSnowballSport(sport);
  const ice = sport === "cryptcheck";
  const sky = winter ? 0xabc6da : 0x303e54;
  scene.background = new Color(sky);
  scene.fog = new Fog(sky, winter ? 530 : 345, winter ? 1250 : 940);
  const sunlight = new DirectionalLight(winter ? 0xffecd5 : 0xffdfbf, 2.15);
  sunlight.position.set(-120, 190, -95);
  scene.add(sunlight, new HemisphereLight(0xe3f2ff, 0x6f788d, 1.95), new AmbientLight(0xbad6ff, .35));

  const field = createTrialField(scene, sport, map);
  const orbit = new OrthographicCamera(-ORBIT_HALF_SPAN, ORBIT_HALF_SPAN, ORBIT_HALF_SPAN, -ORBIT_HALF_SPAN, .4, 1500);
  const chase = new PerspectiveCamera(60, 1, .35, 1500);
  const first = new PerspectiveCamera(75, 1, .25, 1500);
  const sphere = new SphereGeometry(1, 12, 8);
  const box = new BoxGeometry(2, 2, 2);
  const disc = new CircleGeometry(1, 24).rotateX(-Math.PI / 2);
  const halo = new RingGeometry(.79, 1, 24).rotateX(-Math.PI / 2);
  const puck = ice ? new CylinderGeometry(1, 1, 2, 16) : sphere;
  const athletes: ReturnType<typeof createFigure>[] = [];
  const balls: ReturnType<typeof createBall>[] = [];
  const visibleAthletes = new Map<string, ReturnType<typeof createFigure>>();
  const ballHolders = new Set<string>();
  const forward = new Vector3();
  const right = new Vector3();
  const anchor = new Vector3();
  const aim = new Vector3();
  const eye = new Vector3();
  const offset = new Vector3();
  const projected = new Vector3();
  const viewDirection = new Vector3();

  const makeMark = (geometry: BufferGeometry, color: number, opacity: number) =>
    new Mesh(geometry, new MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false }));
  const landing = makeMark(halo, 0xffdc80, .83);
  landing.scale.setScalar(9);
  landing.visible = false;
  scene.add(landing);

  const arrow = new Shape().moveTo(0, 1).lineTo(-.75, -.58).lineTo(0, -.23).lineTo(.75, -.58).closePath();
  const arrowGeometry = new ShapeGeometry(arrow);
  const arrowMaterial = { depthTest: false, depthWrite: false, fog: false, transparent: true };
  const arrowEdge = new Mesh(arrowGeometry, new MeshBasicMaterial({ ...arrowMaterial, color: 0x152437 }));
  const arrowFace = new Mesh(arrowGeometry, new MeshBasicMaterial({ ...arrowMaterial, color: 0xfff2bc }));
  arrowFace.scale.setScalar(.77);
  arrowFace.renderOrder = 101;
  arrowEdge.renderOrder = 100;
  arrowEdge.add(arrowFace);
  scene.add(arrowEdge);

  function createFigure() {
    const root = new Group();
    const body = new Group();
    root.add(body);
    const jersey = new MeshStandardMaterial({ roughness: .76, flatShading: true });
    const trim = new MeshStandardMaterial({ roughness: .7, flatShading: true });
    const gear = new MeshStandardMaterial({ color: winter ? 0x29344d : 0x232b3f, roughness: .88, flatShading: true });
    const face = new MeshStandardMaterial({ color: 0xe0ac86, roughness: .84, flatShading: true });
    const materials = [jersey, trim, gear, face];
    // The model faces -Z. Its boots sit on the root's ground plane.
    function part(parent: Group, geometry: BufferGeometry, material: MeshStandardMaterial,
      x: number, y: number, z: number, sx: number, sy: number, sz: number) {
      const mesh = new Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);
      parent.add(mesh);
      return mesh;
    }
    part(body, sphere, jersey, 0, 18.6, 0, 6.5, 8.3, 4.6);
    part(body, sphere, gear, 0, 13.1, 0, 5.75, 3.2, 4);
    part(body, box, trim, 0, 20.1, -4.15, 4.05, 1.05, .44);
    part(body, box, trim, 0, 21.4, 4.32, 1.6, 2.1, .36);
    part(body, sphere, face, 0, 26.6, -.4, 4.05, 4.35, 3.72);
    part(body, sphere, jersey, 0, 28.65, .3, 4.72, 3.45, 4.25);
    part(body, box, trim, 0, 27.8, -3.35, 3.47, .75, 1.35);
    part(body, box, gear, 0, 26.6, -3.9, 2.65, .55, .5);
    const arms = [-1, 1].map(side => {
      const arm = new Group();
      arm.position.set(side * 6.15, 23, 0);
      body.add(arm);
      part(arm, sphere, trim, 0, -.8, 0, 2.55, 2.8, 2.55);
      part(arm, sphere, jersey, side * .4, -4.9, -.35, 2.25, 4.4, 2.15);
      part(arm, sphere, winter || ice ? gear : face, side * .5, -8.25, -.9, 2.1, 2.32, 2.08);
      return arm;
    });
    const legs = [-1, 1].map(side => {
      const leg = new Group();
      leg.position.set(side * 3.15, 13.15, 0);
      body.add(leg);
      part(leg, sphere, gear, 0, -5.15, 0, 2.8, 6.15, 2.82);
      part(leg, box, trim, 0, -6.7, -2.1, 2, 1.22, .7);
      part(leg, sphere, gear, 0, -11.1, -1.2, 3.05, 2.05, 4.05);
      if (ice) part(leg, box, trim, 0, -12.65, -.85, .72, .45, 3.82);
      return leg;
    });
    if (ice || sport === "cryptball") {
      const stick = part(arms[1], box, gear, .4, -9.6, -7.5, .65, .72, 12.15);
      stick.rotation.x = -.46;
      part(arms[1], box, trim, -1.15, -15, -17.9, 2.65, .8, 1.35);
    }
    const shadow = makeMark(disc, 0x152238, .23);
    shadow.scale.set(9.5, 1, 7);
    const ring = makeMark(halo, 0x9df8e2, .94);
    ring.scale.setScalar(11.8);
    scene.add(shadow, ring, root);

    function pose(actor: CourtActor, player: Player, ground: number, local: boolean, hidden: boolean,
      held: boolean, reduced: boolean, tick: number) {
      const { clip, alpha, lift, heading, phase, winterMotion } = actor;
      const down = clip.startsWith("knockdown") || clip === "get-up";
      const low = /duck|dive|slide|gather|dig/.test(clip);
      const winding = player.charging || /windup|coil|tell|prepare/.test(clip) || winterMotion?.kind === "commit";
      const striking = /strike|pass|power|kick|spike|slap|poke|wrist|shoulder/.test(clip);
      const release = /release|follow/.test(clip) ? 1 : striking ? Math.sin(phase * Math.PI) : 0;
      const receiving = /catch|set|receive/.test(clip);
      const moving = Math.hypot(player.vx, player.vy) > FIXED;
      const stridePhase = player.distance / (FIXED * (ice ? 54 : 42));
      const stride = moving && !down && !low && !reduced ? Math.sin(stridePhase * 2 * Math.PI) : 0;
      const x = player.x / FIXED;
      const z = player.y / FIXED;
      root.position.set(x, ground + lift, z);
      root.rotation.y = -(heading * Math.PI / 128 + Math.PI / 2);
      root.visible = !hidden;
      jersey.color.setHex(actor.color);
      trim.color.copy(jersey.color).lerp(actor.flash ? TRIM_FLASH : TRIM_LIGHT, actor.flash ? .78 : .48);
      jersey.emissive.copy(jersey.color);
      jersey.emissiveIntensity = actor.flash ? .3 : .08;
      for (const material of materials) {
        if (material.transparent !== (alpha < 1)) {
          material.transparent = alpha < 1;
          material.needsUpdate = true;
        }
        material.opacity = alpha;
      }

      const fall = clip === "knockdown-fall" ? phase : clip === "get-up" ? 1 - phase : 1;
      body.scale.y = low ? .72 : 1;
      body.rotation.x = down ? 1.38 * fall : low ? -.27 : moving ? -.13 : 0;
      body.position.set(0, down ? 4 * fall : Math.abs(stride) * .75, 0);
      legs[0].rotation.x = low ? .35 : stride * -.62;
      legs[1].rotation.x = low ? -.37 : stride * .62;
      arms[0].rotation.set(receiving ? 1.15 : stride * .48, 0, -.13);
      arms[1].rotation.set(winding ? -.8 : receiving ? 1.25 : held ? .84 : stride * -.48 + 1.55 * release, 0, .17);
      if (sport === "cryptkick" && striking) legs[1].rotation.x = 1.2 * release;
      shadow.visible = !hidden;
      shadow.position.set(x, ground + .32, z);
      shadow.material.opacity = alpha * .31 / (1 + lift / 24);
      ring.visible = !hidden && (local || player.charging || actor.groundRing === "immune");
      ring.position.set(x, ground + .39, z);
      ring.material.color.setHex(player.charging ? 0xffce68 : actor.groundRing === "immune" ? 0xaadfff : 0x9df8e2);
      const charge = winter ? SNOWBALL_CHARGE_TICKS : sport === "crypt-dodge" ? DODGE.chargeTicks : 24;
      ring.material.opacity = player.charging ? .48 + .48 * Math.min(1, player.chargeTicks / charge) : .85;
      ring.scale.setScalar(player.charging && !reduced ? 12.5 + Math.sin(tick * .3) * .8 : 11.8);
    }

    return { root, body, hand: arms[1], shadow, ring, pose };
  }

  function createBall() {
    const root = new Group();
    const surface = new MeshStandardMaterial({ color: BALL_COLORS[sport], roughness: .68, flatShading: true });
    const seam = new MeshStandardMaterial({
      color: ice ? 0x8295a5 : winter ? 0x9dbbd5 : sport === "cryptkick" ? 0x202c3f : 0xffae51,
      roughness: .69, flatShading: true,
    });
    const model = new Mesh(puck, surface);
    root.add(model);
    if (ice) {
      const rim = new Mesh(puck, seam);
      rim.scale.set(1.016, .17, 1.016);
      rim.position.y = .55;
      root.add(rim);
    } else if (sport === "cryptkick") {
      for (const point of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const patch = new Mesh(sphere, seam);
        patch.position.set(point[0] * .94, point[1] * .94, point[2] * .94);
        patch.scale.set(.34, .34, .093);
        patch.lookAt(point[0], point[1], point[2]);
        root.add(patch);
      }
    } else {
      const band = new Mesh(sphere, seam);
      band.scale.set(1.02, .14, 1.02);
      band.rotation.z = .45;
      root.add(band);
    }
    const shadow = makeMark(disc, 0x152238, .31);
    const ring = makeMark(halo, 0xffe9a9, .94);
    scene.add(shadow, ring, root);
    return { root, surface, seam, shadow, ring };
  }

  function draw(frame: CourtFrame, trial: Trial, controlled: Player, width: number, height: number) {
    const { state, reduced, tick } = frame;
    const { mode, yaw } = trial;
    field.update(frame);
    forward.set(Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(Math.cos(yaw), 0, Math.sin(yaw));
    const x = controlled.x / FIXED;
    const z = controlled.y / FIXED;
    const ground = field.ground(x, z);
    anchor.set(x, ground, z);
    const camera = mode === "orbit" ? orbit : mode === "chase" ? chase : first;
    if (mode === "orbit") {
      aim.copy(anchor).addScaledVector(forward, 36);
      eye.copy(aim).addScaledVector(forward, -440 * Math.cos(ORBIT_PITCH));
      eye.y += 440 * Math.sin(ORBIT_PITCH);
    } else if (mode === "chase") {
      aim.copy(anchor).addScaledVector(forward, 36);
      aim.y += 14;
      eye.copy(anchor).addScaledVector(forward, -4 * BODY_HEIGHT);
      eye.y += 2 * BODY_HEIGHT;
      offset.copy(anchor);
      offset.y += BODY_HEIGHT;
      eye.copy(field.boom(offset, eye));
    } else {
      const crouched = state.snowball?.athletes[controlled.id]?.ducking || state.dodge?.athletes[controlled.id]?.ducking;
      const sliding = controlled.slideTicks > 0 && !controlled.traverse &&
        controlled.snowMove !== "jump" && controlled.snowMove !== "hop";
      eye.copy(anchor).y += crouched || sliding ? 22 : 29;
      aim.copy(eye).addScaledVector(forward, 50);
      aim.y -= 10;
    }
    const aspect = width / height;
    if (camera === orbit) {
      const halfWidth = ORBIT_HALF_SPAN * aspect;
      if (orbit.right !== halfWidth) {
        orbit.left = -halfWidth;
        orbit.right = halfWidth;
        orbit.updateProjectionMatrix();
      }
    } else if (camera instanceof PerspectiveCamera && camera.aspect !== aspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    camera.position.copy(eye);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    camera.getWorldDirection(viewDirection);

    visibleAthletes.clear();
    ballHolders.clear();
    for (const ball of frame.balls) {
      const guardian = state.guardian?.orbs.find(orb => orb.id === ball.id);
      const holderId = guardian ? guardian.possessionId : ball.holderId;
      if (holderId && ball.alpha > 0) ballHolders.add(holderId);
    }
    if (state.possessionId) ballHolders.add(state.possessionId);
    for (const actor of frame.actors) {
      const player = state.players.find(entry => entry.id === actor.id);
      if (!player || actor.alpha <= 0 || visibleAthletes.has(actor.id)) continue;
      const figureIndex = visibleAthletes.size;
      const figure = athletes[figureIndex] ?? (athletes[figureIndex] = createFigure());
      const local = actor.id === controlled.id;
      figure.pose(actor, player, field.ground(player.x / FIXED, player.y / FIXED), local,
        local && mode === "first", ballHolders.has(actor.id), reduced, tick);
      visibleAthletes.set(actor.id, figure);
    }
    for (let i = visibleAthletes.size; i < athletes.length; i++) {
      const { root, shadow, ring } = athletes[i];
      root.visible = shadow.visible = ring.visible = false;
    }

    arrowEdge.visible = false;
    let nearest = Infinity;
    let ballIndex = 0;
    for (const [index, ball] of frame.balls.entries()) {
      if (ball.alpha <= 0) continue;
      const dodge = state.dodge?.balls.find(entry => entry.id === ball.id);
      const guardian = state.guardian?.orbs.find(orb => orb.id === ball.id);
      const holderId = guardian ? guardian.possessionId : ball.holderId;
      const holder = holderId ? visibleAthletes.get(holderId) : undefined;
      if (holderId && !holder) continue;
      const visual = balls[ballIndex] ?? (balls[ballIndex] = createBall());
      ballIndex++;
      // Frozen art feet for winter projectiles already reflect concealment and shot age.
      // Indoor poses include the ground-ball carry pocket. Guardian's shared
      // state.ball aliases the active orb, which can differ from the first orb.
      const physical = winter ? undefined : guardian?.ball ?? (index === 0 ? state.ball : dodge?.physical);
      const radius = holder && winter ? .8 * ball.radius : ball.radius;
      const center = visual.root.position;
      let ballGround = 0;
      if (holder) {
        if (mode === "first" && holderId === controlled.id) {
          center.copy(eye).addScaledVector(forward, 22).addScaledVector(right, 7);
          center.y -= 11.5;
        } else {
          holder.hand.localToWorld(center.set(.45, -8.9, -2.9));
        }
      } else {
        const horizontal = physical ? { x: physical.x / FIXED, y: physical.y / FIXED }
          : unprojectCourt(ball.x, ball.y, sport, map);
        ballGround = field.ground(horizontal.x, horizontal.y);
        const lift = physical ? physical.z / FIXED : ball.lift;
        center.set(horizontal.x, ballGround + (ice ? 1.32 : Math.max(radius, lift)), horizontal.y);
      }
      const powered = !!(dodge?.mode.powered || (guardian?.ballToken?.damage ?? 0) >= 10 ||
        !dodge && !guardian && state.ball.powerTeam !== null);
      const fire = sport === "crypt-dodge" && !!dodge?.mode.fireReturn;
      const cueColor = fire ? 0xff9360 : powered ? 0xffd36a : winter || ice ? 0x8deaff : 0xffebad;
      visual.root.visible = true;
      visual.root.scale.set(radius, ice ? 1.12 : radius, radius);
      visual.root.rotation.set(!reduced && !holder && !ice ? tick * .11 : 0, !reduced && !holder ? tick * .085 : 0, 0);
      for (const material of [visual.surface, visual.seam]) {
        if (material.transparent !== (ball.alpha < 1)) {
          material.transparent = ball.alpha < 1;
          material.needsUpdate = true;
        }
        material.opacity = ball.alpha;
      }
      visual.surface.emissive.setHex(powered || fire ? cueColor : BALL_COLORS[sport]);
      visual.surface.emissiveIntensity = powered || fire ? .43 : .12;
      visual.shadow.visible = visual.ring.visible = !holder;
      const shadowSize = radius * (1.45 + .008 * (center.y - ballGround));
      visual.shadow.position.set(center.x, ballGround + .43, center.z);
      visual.shadow.scale.setScalar(shadowSize);
      visual.shadow.material.opacity = .38 * ball.alpha;
      visual.ring.position.set(center.x, ballGround + .49, center.z);
      visual.ring.scale.setScalar(shadowSize + 1);
      visual.ring.material.color.setHex(cueColor);
      visual.ring.material.opacity = .78 * ball.alpha;

      if (holderId === controlled.id) continue;
      const distance = center.distanceToSquared(anchor);
      if (distance >= nearest) continue;
      nearest = distance;
      projected.copy(center).project(camera);
      const behind = offset.subVectors(center, eye).dot(viewDirection) <= 0;
      arrowEdge.visible = behind || Math.abs(projected.x) > .94 || Math.abs(projected.y) > .9 || projected.z < -1;
      if (!arrowEdge.visible) continue;

      // Perspective divides by a negative W behind the eye. Use camera-space
      // directions there so the arrow still points toward the correct edge.
      if (behind || projected.z < -1 || !Number.isFinite(projected.x) || !Number.isFinite(projected.y)) {
        offset.copy(center).applyMatrix4(camera.matrixWorldInverse);
        projected.set(offset.x / aspect, offset.y, 0);
        if (Math.abs(projected.x) + Math.abs(projected.y) < .001) projected.y = -.1;
      }
      const edge = Math.max(Math.abs(projected.x) / .86, Math.abs(projected.y) / .78, .001);
      const distanceInFront = 2;
      const halfHeight = camera instanceof PerspectiveCamera
        ? Math.tan(camera.fov * Math.PI / 360) * distanceInFront : orbit.top;
      arrowEdge.position.set(projected.x * halfHeight * aspect / edge, projected.y * halfHeight / edge, -distanceInFront);
      camera.localToWorld(arrowEdge.position);
      arrowEdge.quaternion.copy(camera.quaternion);
      arrowEdge.rotateZ(Math.atan2(-projected.x * aspect, projected.y));
      arrowEdge.scale.setScalar(halfHeight * .052);
      arrowFace.material.color.setHex(cueColor);
    }
    for (let i = ballIndex; i < balls.length; i++) {
      const { root, shadow, ring } = balls[i];
      root.visible = shadow.visible = ring.visible = false;
    }

    landing.visible = false;
    if (sport === "rift-volley" && state.phase === "play" && state.ball.z > 6 * FIXED) {
      const next = predictVolleyLanding(state.ball);
      const landingX = next.x / FIXED;
      const landingZ = next.y / FIXED;
      landing.visible = next.landed && Math.abs(landingX) <= COURT.halfLength && Math.abs(landingZ) <= COURT.halfWidth;
      landing.position.set(landingX, field.ground(landingX, landingZ) + .53, landingZ);
    }
    if (renderer.domElement.width !== width || renderer.domElement.height !== height) renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  }

  return {
    draw,
    dispose() {
      disposeTree(scene);
      scene.clear();
    },
  };
}
