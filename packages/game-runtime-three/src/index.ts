import { OrthographicCamera, Scene, Vector3, WebGLRenderer } from "three";

import { disposeTree } from "./resources";
export { disposeTree } from "./resources";

import { DEPTH_SCALE, LIFT_SCALE, STANDARD_CAMERA, type CameraBasis } from "./camera-basis";
export { DEPTH_SCALE, LIFT_SCALE } from "./camera-basis";

const CAMERA_DISTANCE = 2048;

/** Convert absolute art pixels and an upward visual lift to world coordinates. */
export function artPoint(x: number, y: number, lift = 0, out = new Vector3()): Vector3 {
  return out.set(x, lift * LIFT_SCALE, y * DEPTH_SCALE);
}

export interface DioramaView {
  x: number;
  y: number;
  width: number;
  height: number;
  basis?: CameraBasis;
}

/** One host-driven world pass. The stage owns its dedicated WebGL2 canvas context. */
export class DioramaStage {
  readonly scene = new Scene();
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 1, CAMERA_DISTANCE * 2);
  readonly renderer: WebGLRenderer;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, options?: Pick<WebGLContextAttributes, "alpha" | "antialias">) {
    // Three always allocates an alpha channel when it creates the context.
    // Opaque worlds using sample coverage need alpha for the sample mask only,
    // otherwise the browser composites the covered edges a second time.
    const context = options && canvas.getContext("webgl2", { ...options });
    if (context === null) throw new Error("Could not create the diorama WebGL2 context");
    this.renderer = new WebGLRenderer({ canvas, context, antialias: options?.antialias ?? false });
    this.camera.rotation.x = -STANDARD_CAMERA.pitch;
  }

  render(view: DioramaView, width: number, height: number): void {
    if (this.disposed) throw new Error("The diorama stage has been disposed");
    if (this.renderer.getContext().isContextLost()) throw new Error("The diorama WebGL context was lost");
    if (!Number.isFinite(view.x) || !Number.isFinite(view.y) ||
        !Number.isFinite(view.width) || view.width <= 0 ||
        !Number.isFinite(view.height) || view.height <= 0 ||
        !Number.isSafeInteger(width) || width <= 0 ||
        !Number.isSafeInteger(height) || height <= 0) {
      throw new RangeError("Invalid diorama viewport or backing dimensions");
    }

    const { renderer, camera } = this;
    if (renderer.domElement.width !== width || renderer.domElement.height !== height) {
      // The host passes the actual bounded backing size. Three starts at pixel ratio 1.
      renderer.setSize(width, height, false);
    }
    const halfWidth = view.width / 2;
    const halfHeight = view.height / 2;
    if (camera.right !== halfWidth || camera.top !== halfHeight) {
      camera.left = -halfWidth;
      camera.right = halfWidth;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.updateProjectionMatrix();
    }
    const basis = view.basis ?? STANDARD_CAMERA;
    const center = basis.ground(view.x + halfWidth, view.y + halfHeight);
    camera.rotation.set(-basis.pitch, basis.turn, 0, "YXZ");
    camera.position.set(
      center.x + CAMERA_DISTANCE * basis.depth[0],
      CAMERA_DISTANCE * basis.depth[1],
      center.y * DEPTH_SCALE + CAMERA_DISTANCE * basis.depth[2],
    );
    renderer.render(this.scene, camera);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      disposeTree(this.scene);
    } finally {
      this.scene.clear();
      this.scene.background = null;
      this.scene.environment = null;
      this.scene.overrideMaterial = null;
      this.renderer.dispose();
      if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
    }
  }
}
