import { YARD_MAP } from "../../sim/modes/snowball/maps";
import { snowballVistaRear } from "../snowball-camera";
import { Mesh, MirroredRepeatWrapping, PlaneGeometry, ShaderMaterial, Vector4, type Scene, type Texture } from "three";
import { VIEW } from "../projection";
import { loadPainting } from "./court-paint";
import type { CourtView } from "./types";

export async function loadVista(winter: boolean, signal?: AbortSignal) {
  const texture = await loadPainting(winter ? "alpenglow" : "vault", signal);
  if (!winter) texture.wrapS = MirroredRepeatWrapping;
  return texture;
}

/** Fix the treeline or balcony to the far edge. In tall portrait views the sky
 * continues above the painted region and the hall floor fades to shadow.
 * Never stretch a row of texture pixels across the rest of the display. */
export function addVista(scene: Scene, texture: Texture, winter: boolean, map = YARD_MAP) {
  const rect = new Vector4();
  const rear = { value: 120 };
  let previousBasis: CourtView["basis"];
  const material = new ShaderMaterial({
    uniforms: { vista: { value: texture }, view: { value: rect }, rear },
    defines: winter ? { ALPINE: 1 } : { HALL_RAIL: (VIEW.farY - 13).toFixed(1) },
    depthTest: false, depthWrite: false,
    vertexShader: `
      uniform vec4 view;
      varying vec2 art;
      void main() {
        art = view.xy + vec2(uv.x, 1.0 - uv.y) * view.zw;
        gl_Position = vec4(position.xy, 1., 1.);
      }`,
    fragmentShader: `
      uniform sampler2D vista;
      uniform float rear;
      varying vec2 art;
      void main() {
        vec2 point;
        vec3 edge = vec3(.005, .008, .025);
        #ifdef ALPINE
          vec2 landscape = vec2(art.x, art.y + 120. - rear);
          // The meadow meets the 3:1 painting at two texels per art unit.
          point = vec2((art.x + 16.) / 672., (120. - landscape.y) / 224.);
          if (point.y > .93) {
            float dusk = smoothstep(1., 2.4, point.y);
            edge = mix(vec3(.0003, .0044, .099), edge, dusk);
            // A faint second aurora above the painted peaks fills the extra
            // portrait sky. Sample in world space so it stays put on follow.
            float arc = point.y - 1.42 - .21 * sin(point.x * 7.) - .06 * sin(point.x * 16.);
            float veil = smoothstep(-.025, .04, arc) * (1. - smoothstep(.04, .42, arc));
            float ray = .78 + .12 * sin(art.x * .19) + .1 * sin(art.x * .41);
            edge += vec3(.002, .10, .115) * veil * ray * (1. - smoothstep(.15, .8, point.x));
            vec2 cell = floor(art);
            float star = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
            edge += vec3(.53, .6, .74) * step(.9986, star) * smoothstep(1., 1.5, point.y);
          }
        #else
          // The 44% wall/floor seam sits at the base of the rear stands.
          float span = mix(292., 675., smoothstep(HALL_RAIL - 5., HALL_RAIL + 5., art.y));
          point = vec2((art.x + 40.) / 720., .56 + (HALL_RAIL - art.y) / span);
        #endif
        vec2 sampleAt = point;
        #ifdef ALPINE
          // On landscape phones the view reaches just past the painting.
          // Fold only the outer treetops into the haze instead of smearing
          // the last texture column horizontally across the margin.
          sampleAt.x = clamp(point.x, 0., 1.) * 2. - point.x;
        #endif
        vec3 paint = texture2D(vista, sampleAt).rgb;
        paint = mix(paint, edge, smoothstep(.93, 1., point.y));
        #ifdef ALPINE
          // Fade out past the edges on ultrawide displays. Repeating this
          // asymmetric landscape would produce a second village and tower.
          float side = smoothstep(.48, .53, abs(point.x - .5));
          vec3 haze = mix(vec3(.008, .013, .064), vec3(.026, .066, .26), smoothstep(.0, .25, point.y));
          paint = mix(paint, mix(haze, edge, smoothstep(.25, .94, point.y)), side);
          // A distant ridge hides the bottom of the painting where the open
          // banks fall away. Keep the skyline anchored during a follow pan.
          if (landscape.y > 100.) {
            float shoulder = smoothstep(155., 325., abs(art.x - 320.));
            float crest = 117. - shoulder * 7. + 1.8 * sin(art.x * .061) + .7 * sin(art.x * .153);
            float depth = landscape.y - crest;
            vec3 ridge = mix(vec3(.52, .51, .76), vec3(.23, .26, .54), smoothstep(0., 7., depth));
            paint = mix(paint, ridge, smoothstep(-1.5, .8, depth));

          }
        #else
          // Lower the window highlights where high balls cross the gallery.
          float windowShade = smoothstep(.5, .68, point.y);
          float luminance = dot(paint, vec3(.2126, .7152, .0722));
          paint = mix(paint, vec3(luminance), .18 * windowShade) * (1. - .24 * windowShade);
          float margin = smoothstep(.52, .88, abs(point.x - .5));
          paint = mix(vec3(.008, .013, .032), paint, smoothstep(-.04, .19, point.y) * (1. - margin));
        #endif
        gl_FragColor = vec4(paint, 1.);
        #include <colorspace_fragment>
      }`,
  });
  const backdrop = new Mesh(new PlaneGeometry(2, 2), material);
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -10000;
  scene.add(backdrop);
  return (view: CourtView) => {
    rect.set(view.x, view.y, view.width, view.height);
    if (winter && view.basis !== previousBasis) {
      previousBasis = view.basis;
      const basis = view.basis;
      rear.value = basis ? snowballVistaRear(basis, map) : 120;
    }
  };
}
