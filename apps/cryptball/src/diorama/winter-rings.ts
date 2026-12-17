import { Color, InstancedMesh, Matrix4, MeshBasicMaterial, RingGeometry, type Group } from "three";
import { artPoint, DEPTH_SCALE } from "@onepage/game-runtime-three";
import { SNOWBALL_SEATS } from "../../sim/modes/snowball/spec";
import type { CourtFrame } from "./types";
import { groundMark, type GroundLift } from "./timber-relief";

/** Registered ground marks must pass the same depth test as the boots. */
export function addWinterRings(group: Group, ground?: GroundLift) {
  const matrix = new Matrix4();
  const color = new Color();
  const point = artPoint(0, 0);
  function band(name: string, radius: number, halfWidth: number, depth: number, tint: number) {
    const geometry = new RingGeometry(radius - halfWidth, radius + halfWidth, 40)
      .rotateX(-Math.PI / 2).scale(1, 1, DEPTH_SCALE * depth / radius);
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial({ color: tint }), SNOWBALL_SEATS);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  }
  // Ink the white edges in the same pass as the uniform. RingGeometry
  // supplies circular UVs before the depth squash, even on the oblique court.
  const uniform = band("uniform ring", 13, 2, 6, 0xffffff);
  uniform.material.onBeforeCompile = shader => {
    shader.vertexShader = "varying float bandRadius;\n" + shader.vertexShader.replace(
      "#include <uv_vertex>", "#include <uv_vertex>\nbandRadius = length(uv - .5) * 30.;");
    shader.fragmentShader = "varying float bandRadius;\n" + shader.fragmentShader.replace(
      "#include <color_fragment>", `#include <color_fragment>
        float edge = abs(bandRadius - 13.);
        float aa = .5 * fwidth(bandRadius);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.913, .956, 1.), smoothstep(1. - aa, 1. + aa, edge));`);
  };
  const immunity = band("immunity ring", 17, 1, 8, 0x26799a);
  uniform.setColorAt(0, color);
  return (frame: CourtFrame) => {
    uniform.count = immunity.count = 0;
    for (const actor of frame.actors) {
      if (!actor.groundRing || uniform.count >= SNOWBALL_SEATS) continue;
      uniform.setColorAt(uniform.count, color.setHex(actor.color));
      groundMark(matrix.identity(), point, actor.x, actor.y, ground ? .55 : .19, ground);
      uniform.setMatrixAt(uniform.count++, matrix);
      if (actor.groundRing === "immune") immunity.setMatrixAt(immunity.count++, matrix);
    }
    for (const mesh of [uniform, immunity]) mesh.instanceMatrix.needsUpdate = true;
    uniform.instanceColor!.needsUpdate = true;
  };
}
