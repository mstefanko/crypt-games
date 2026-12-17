import { cameraBasis } from "@onepage/game-runtime-three/camera-basis";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BoxGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, Scene, ShaderMaterial, Texture, Uniform, Vector3,
} from "three";
import { artPoint, DEPTH_SCALE, DioramaStage, disposeTree, LIFT_SCALE } from "@onepage/game-runtime-three";
import type { DioramaView } from "@onepage/game-runtime-three";

const webgl = vi.hoisted(() => ({
  construct: vi.fn(),
  setSize: vi.fn(),
  render: vi.fn(),
  setAnimationLoop: vi.fn(),
  dispose: vi.fn(),
  forceContextLoss: vi.fn(),
  isContextLost: vi.fn(() => false),
}));

vi.mock("three", async importOriginal => ({
  ...await importOriginal<typeof import("three")>(),
  WebGLRenderer: class {
    readonly domElement: HTMLCanvasElement;
    constructor(options: { canvas: HTMLCanvasElement }) {
      this.domElement = options.canvas;
      webgl.construct(options);
    }
    getContext() { return webgl; }
    setSize(width: number, height: number, updateStyle: boolean) {
      webgl.setSize(width, height, updateStyle);
      this.domElement.width = width;
      this.domElement.height = height;
    }
    render = webgl.render;
    setAnimationLoop = webgl.setAnimationLoop;
    dispose = webgl.dispose;
    forceContextLoss = webgl.forceContextLoss;
  },
}));

function createStage() {
  const canvas = {
    width: 300, height: 150, style: { width: "480px", height: "320px" },
  } as HTMLCanvasElement;
  return { canvas, stage: new DioramaStage(canvas) };
}

function disposalSpy(resource: { dispose(): void }) {
  return vi.spyOn(resource, "dispose");
}

beforeEach(() => vi.clearAllMocks());

describe("DioramaStage", () => {
  it("can request antialiasing at context creation without changing backing size", () => {
    const getContext = vi.fn(() => webgl);
    const canvas = { width: 640, height: 400, getContext } as unknown as HTMLCanvasElement;
    const stage = new DioramaStage(canvas, { antialias: true, alpha: false });
    expect(getContext).toHaveBeenCalledExactlyOnceWith("webgl2", { antialias: true, alpha: false });
    expect(webgl.construct).toHaveBeenCalledExactlyOnceWith({ canvas, context: webgl, antialias: true });
    stage.render({ x: 0, y: 0, width: 640, height: 400 }, 640, 400);
    expect(webgl.setSize).not.toHaveBeenCalled();
    stage.dispose();
  });

  it("reports a failed explicit WebGL2 context before constructing a renderer", () => {
    const canvas = { getContext: () => null } as unknown as HTMLCanvasElement;
    expect(() => new DioramaStage(canvas, { alpha: false })).toThrow(/WebGL2/);
    expect(webgl.construct).not.toHaveBeenCalled();
  });

  it("projects art corners, shared seams and lift after camera and backing changes", () => {
    const { stage } = createStage();
    const point = new Vector3();
    expect(artPoint(10, 20, 3, point)).toBe(point);
    expect(point.toArray()).toEqual([10, 3 * LIFT_SCALE, 20 * DEPTH_SCALE]);

    function check(view: DioramaView, width: number, height: number) {
      stage.render(view, width, height);
      stage.camera.updateMatrixWorld();
      for (const [x, y, lift] of [
        [120, 95, 0], [520, 95, 0], [47, 325, 0], [596, 325, 0],
        [83.5, 210, 0], [83.5, 210, 24], [319.25, 211.625, 18.5],
      ]) {
        artPoint(x, y, lift, point).project(stage.camera);
        expect((point.x + 1) * width / 2).toBeCloseTo((x - view.x) * width / view.width, 10);
        expect((1 - point.y) * height / 2).toBeCloseTo((y - lift - view.y) * height / view.height, 10);
      }
    }

    check({ x: 0, y: 0, width: 640, height: 400 }, 640, 400);
    check({ x: -38.5, y: 86.25, width: 368.5, height: 480 }, 737, 960);
    check({ x: -37.75, y: 85.5, width: 368.5, height: 480 }, 737, 960);
    check({ x: 52.125, y: -16.75, width: 712.5, height: 580.25 }, 960, 782);
    check({ x: 0, y: 0, width: 640, height: 400 }, 640, 400);
  });

  it("projects elevated and clipped points onto a panned, rotated camera", () => {
    const { stage } = createStage();
    for (const [elevation, yaw] of [[68, 0], [38, 0], [45, 35], [52, 0]]) {
      const basis = cameraBasis(elevation, yaw, 320, 221);
      const view = { x: 104.5, y: 15, width: 390, height: 440, basis };
      stage.render(view, 780, 880);
      stage.camera.updateMatrixWorld();
      for (const [x, y, lift] of [[31, 316, 0], [609, 316, 0], [112, 126, 0],
        [528, 126, 0], [320, 221, 32], [310, 200, 18], [850, 450, 64]]) {
        const screen = basis.project(x, y, lift);
        const ndc = artPoint(x, y, lift).project(stage.camera);
        expect(ndc.x).toBeCloseTo(2 * (screen.x - view.x) / view.width - 1, 10);
        expect(ndc.y).toBeCloseTo(1 - 2 * (screen.y - view.y) / view.height, 10);
        expect(Math.abs(ndc.z)).toBeLessThan(1);
      }
      expect(Math.abs(artPoint(850, 450, 64).project(stage.camera).x)).toBeGreaterThan(1);
    }
  });

  it("uses a single draw per request and leaves CSS and scheduling to the host", () => {
    const { canvas, stage } = createStage();
    const view = { x: 13, y: -8, width: 380, height: 420 };
    expect(webgl.construct).toHaveBeenCalledWith({ canvas, antialias: false });
    expect(webgl.render).not.toHaveBeenCalled();
    stage.render(view, 760, 840);
    stage.render(view, 760, 840);
    expect(webgl.setSize).toHaveBeenCalledExactlyOnceWith(760, 840, false);
    expect(canvas.style).toEqual({ width: "480px", height: "320px" });
    expect(webgl.render).toHaveBeenCalledTimes(2);
    expect(webgl.render).toHaveBeenLastCalledWith(stage.scene, stage.camera);
    expect(webgl.setAnimationLoop).not.toHaveBeenCalled();
  });

  it("rejects malformed dimensions and detects context loss before issuing a draw", () => {
    const { stage } = createStage();
    const view = { x: 0, y: 0, width: 640, height: 400 };
    expect(() => stage.render({ ...view, x: NaN }, 640, 400)).toThrow(RangeError);
    expect(() => stage.render(view, 640, 0)).toThrow(RangeError);
    webgl.isContextLost.mockReturnValueOnce(true);
    expect(() => stage.render(view, 640, 400)).toThrow("WebGL context was lost");
    expect(webgl.render).not.toHaveBeenCalled();
  });

  it("releases the scene and dedicated context once and rejects further draws", () => {
    const { stage } = createStage();
    const background = new Texture();
    const disposeBackground = disposalSpy(background);
    stage.scene.background = background;
    stage.scene.add(new Group());

    stage.dispose();
    stage.dispose();
    expect(disposeBackground).toHaveBeenCalledTimes(1);
    expect(stage.scene.background).toBeNull();
    expect(stage.scene.children).toHaveLength(0);
    expect(webgl.dispose).toHaveBeenCalledTimes(1);
    expect(webgl.forceContextLoss).toHaveBeenCalledTimes(1);
    expect(() => stage.render({ x: 0, y: 0, width: 640, height: 400 }, 640, 400)).toThrow("disposed");
  });
});

it("disposes nested geometry, instance buffers, and material and scene textures once", () => {
  const scene = new Scene();
  const geometry = new BoxGeometry();
  const shared = new Texture();
  const uniform = new Texture();
  const material = new MeshBasicMaterial({ map: shared, alphaMap: shared });
  const shader = new ShaderMaterial({ uniforms: { layers: new Uniform([{ shadowMap: uniform }, shared]) } });
  const main = new Mesh(geometry, [material, shader]);
  const instances = new InstancedMesh(geometry, material, 3);
  const group = new Group().add(main, instances);
  scene.background = shared;
  scene.environment = shared;
  scene.overrideMaterial = shader;
  scene.add(group);

  const spies = [geometry, shared, uniform, material, shader, instances].map(disposalSpy);
  disposeTree(scene);
  for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
});
