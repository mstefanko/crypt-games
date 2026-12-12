import {
  NearestFilter, Mesh, MirroredRepeatWrapping, PlaneGeometry, ShaderMaterial,
  SRGBColorSpace, Texture, Vector4, type Scene,
} from "three";
import type { CourtView } from "./types";

export async function loadVista(winter: boolean, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const img = new Image();
  img.src = `${import.meta.env.BASE_URL}assets/diorama/${winter ? "winter" : "hall"}.webp`;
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
  texture.minFilter = texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.wrapS = MirroredRepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Fix the treeline/balcony to the back rail. In tall portrait views the sky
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
        #ifdef ALPINE
          const float horizon = 0.433;
          const float rail = 118.;
        #else
          const float horizon = 0.461;
          const float rail = 119.;
        #endif
        float span = art.y > rail ? 525. : 292.;
        vec2 point = vec2((art.x + 40.) / 720., 1. - horizon + (rail - art.y) / span);
        vec3 paint = texture2D(vista, point).rgb;
        vec3 edge = vec3(.005, .008, .025);
        #ifdef ALPINE
          float dusk = smoothstep(0., 315., -art.y);
          edge = mix(vec3(.171, .074, .44), edge, dusk);
          vec2 cell = floor(art);
          float star = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
          edge += vec3(.53, .6, .74) * step(.9986, star) * smoothstep(0., 70., -art.y);
        #endif
        paint = mix(paint, edge, smoothstep(.93, 1., point.y));
        paint = mix(vec3(.008, .019, .047), paint, smoothstep(0., .24, point.y));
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
