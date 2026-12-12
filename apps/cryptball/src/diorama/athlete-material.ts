import { MeshBasicMaterial, type Material } from "three";

// The court draws straight to its default framebuffer. Use sample coverage
// when available and one-pixel interleaved coverage at the same depth otherwise.
export function addPartCoverage(material: Material) {
  material.alphaToCoverage = true;
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    const sampled = renderer.getContext().getContextAttributes()?.antialias ?? false;
    shader.vertexShader = `attribute float partAlpha; varying float vPartAlpha;
    ${shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvPartAlpha = partAlpha;")}`;
    shader.fragmentShader = `varying float vPartAlpha;
    ${shader.fragmentShader.replace("#include <opaque_fragment>", `#include <opaque_fragment>
      ${sampled ? "gl_FragColor.a = vPartAlpha;" : `
        if (vPartAlpha < 1.0) {
          float threshold = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (vPartAlpha <= threshold) discard;
        }
      `}
    `)}`;
  };
}

export function athleteMaterial(vertexColors: boolean, bent = false) {
  const material = new MeshBasicMaterial({ vertexColors });
  material.customProgramCacheKey = () => bent ? "athlete-sweep" : "athlete-sculpt";
  material.onBeforeCompile = shader => {
    // MeshBasic only computes normals when it needs environment mapping or
    // skinning. Request the same instanced inverse scale and view transform.
    shader.vertexShader = `
      attribute float partCourt;
      varying float vPartCourt;
      varying vec3 vSculptNormal;
      ${bent ? "attribute vec2 partBend;" : ""}
    ` + shader.vertexShader
      .replace("#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )", "#if 1")
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
        ${bent ? "objectNormal.y += 8.0 * position.y * dot(objectNormal.xz, partBend);" : ""}
      `)
      .replace("#include <defaultnormal_vertex>", `#include <defaultnormal_vertex>
        vSculptNormal = normalize(transformedNormal);
        vPartCourt = partCourt;
      `)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        ${bent ? "transformed.xz += partBend * (1.0 - 4.0 * position.y * position.y);" : ""}
      `);
    shader.fragmentShader = `
      varying float vPartCourt;
      varying vec3 vSculptNormal;

      vec3 paintSculpt(vec3 color, vec3 n) {
        float upper = dot(n, normalize(vec3(-0.48, 0.72, 0.50)));
        float light = smoothstep(-0.45, 0.28, upper);
        float gleam = smoothstep(0.46, 0.94, upper);
        float edge = 1.0 - smoothstep(0.07, 0.38, n.z);
        float darkHall = step(0.5, vPartCourt) * (1.0 - step(1.5, vPartCourt));
        float ice = step(1.5, vPartCourt);
        vec3 blue = mix(vec3(0.51, 0.60, 0.82), vec3(0.59, 0.67, 0.94), darkHall);
        blue = mix(blue, vec3(0.46, 0.63, 0.88), ice);
        vec3 shade = color * mix(blue, vec3(1.09, 0.98, 0.86), light);
        shade += gleam * vec3(0.075, 0.044, 0.022);
        vec3 rim = mix(shade * vec3(0.60, 0.66, 0.80),
          shade + vec3(0.018, 0.027, 0.047), darkHall);
        return mix(shade, rim, edge * 0.76);
      }
    ` + shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
      diffuseColor.rgb = paintSculpt(diffuseColor.rgb, normalize(vSculptNormal));`);
  };
  addPartCoverage(material);
  return material;
}
