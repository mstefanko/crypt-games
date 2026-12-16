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
  if (vertexColors) material.defines = { ATHLETE_CONTOUR: 1 };
  material.customProgramCacheKey = () => bent ? "athlete-sweep" : "athlete-sculpt";
  material.onBeforeCompile = shader => {
    // MeshBasic only computes normals when it needs environment mapping or
    // skinning. Request the same instanced inverse scale and view transform.
    shader.vertexShader = `
      attribute float partCourt;
      #ifdef ATHLETE_CONTOUR
        attribute float contour;
        varying float vInk;
      #endif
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
    // Extrude in view units, so wide plates and thin trim get the same line
    // weight. Recess the ink to keep it off the faces of adjoining pieces.
    shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
      #ifdef ATHLETE_CONTOUR
        vInk = contour;
        mvPosition.xyz += contour * (vSculptNormal - vec3(0., 0., 1.35));
        gl_Position = projectionMatrix * mvPosition;
      #endif
    `);
    shader.fragmentShader = `
      #ifdef ATHLETE_CONTOUR
        varying float vInk;
      #endif
      varying float vPartCourt;
      varying vec3 vSculptNormal;

      vec3 paintSculpt(vec3 color, vec3 n) {
        float key = dot(n, normalize(vec3(-0.48, 0.72, 0.50)));
        float hall = step(0.5, vPartCourt) - step(1.5, vPartCourt);
        float ice = step(1.5, vPartCourt);
        vec3 shadow = mix(vec3(.24, .22, .45), vec3(.24, .34, .58), ice);
        float light = smoothstep(.02, .15, key);
        float high = smoothstep(.73, .82, key);
        vec3 paint = color * mix(shadow, vec3(1.04, .94, .91), light);
        paint += high * (color * vec3(.38, .26, .16) + vec3(.034, .019, .014));
        float edge = 1.0 - smoothstep(.06, .29, n.z);
        vec3 rim = mix(vec3(.009, .006, .024), vec3(.43, .60, .88), hall);
        return mix(paint, rim, edge * .81);
      }
    ` + shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
      diffuseColor.rgb = paintSculpt(diffuseColor.rgb, normalize(vSculptNormal));
      #ifdef ATHLETE_CONTOUR
        if (vInk > 0.) diffuseColor.rgb = vec3(.009, .006, .023);
      #endif`);
  };
  addPartCoverage(material);
  return material;
}
