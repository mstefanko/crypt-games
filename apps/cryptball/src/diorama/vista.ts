import {
  LinearFilter, LinearMipmapLinearFilter, NearestFilter, Mesh, MirroredRepeatWrapping, PlaneGeometry, ShaderMaterial,
  SRGBColorSpace, Texture, Vector4, type Scene,
} from "three";
import type { CourtView } from "./types";

export async function loadVista(winter: boolean, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const img = new Image();
  img.src = `${import.meta.env.BASE_URL}assets/diorama/${winter ? "alpenglow" : "hall"}.webp`;
  const cancel = () => img.removeAttribute("src");
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    await img.decode();
    signal?.throwIfAborted();
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
  const texture = new Texture(img);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = winter ? LinearMipmapLinearFilter : NearestFilter;
  texture.magFilter = winter ? LinearFilter : NearestFilter;
  texture.generateMipmaps = winter;
  if (!winter) texture.wrapS = MirroredRepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Fix the treeline or balcony to the far edge. In tall portrait views the sky
 * continues above the painted region and the hall floor fades to shadow.
 * Never stretch a row of texture pixels across the rest of the display. */
export function addVista(scene: Scene, texture: Texture, winter: boolean) {
  const rect = new Vector4();
  const material = new ShaderMaterial({
    uniforms: { vista: { value: texture }, view: { value: rect } },
    defines: winter ? { ALPINE: 1 } : {},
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
      varying vec2 art;
      void main() {
        vec2 point;
        vec3 edge = vec3(.005, .008, .025);
        #ifdef ALPINE
          // The meadow meets the 3:1 painting at two texels per art unit.
          point = vec2((art.x + 16.) / 672., (120. - art.y) / 224.);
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
          const float rail = 119.;
          float span = art.y > rail ? 525. : 292.;
          point = vec2((art.x + 40.) / 720., .539 + (rail - art.y) / span);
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
          if (art.y > 100.) {
            float shoulder = smoothstep(155., 325., abs(art.x - 320.));
            float crest = 117. - shoulder * 7. + 1.8 * sin(art.x * .061) + .7 * sin(art.x * .153);
            float depth = art.y - crest;
            vec3 ridge = mix(vec3(.52, .51, .76), vec3(.23, .26, .54), smoothstep(0., 7., depth));
            paint = mix(paint, ridge, smoothstep(-1.5, .8, depth));
          }
        #else
          paint = mix(vec3(.008, .019, .047), paint, smoothstep(0., .24, point.y));
        #endif
        gl_FragColor = vec4(paint, 1.);
        #include <colorspace_fragment>
      }`,
  });
  const backdrop = new Mesh(new PlaneGeometry(2, 2), material);
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -10000;
  scene.add(backdrop);
  return (view: CourtView) => rect.set(view.x, view.y, view.width, view.height);
}
