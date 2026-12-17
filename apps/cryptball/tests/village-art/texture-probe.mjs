// In-page instrumentation. Count WebGL texture allocations, excluding
// renderbuffers, browser/driver copies and allocator overhead. Decode bytes
// are an upper envelope for observed source images until ImageBitmap.close().
export function instrumentTextures() {
  const contexts = new Map();
  const decoded = new WeakMap();
  let liveDecode = 0, peakDecode = 0, decodeCount = 0, peakTexture = 0;
  let windowCalls = 0;
  let collecting = true;

  function decode(image, width, height) {
    if (!(width > 0 && height > 0) || decoded.has(image)) return;
    const bytes = width * height * 4;
    decoded.set(image, bytes);
    liveDecode += bytes;
    peakDecode = Math.max(liveDecode, peakDecode);
    decodeCount++;
  }
  const bitmap = window.createImageBitmap;
  window.createImageBitmap = async function (...args) {
    const image = await bitmap.apply(this, args);
    decode(image, image.width, image.height);
    return image;
  };
  const close = ImageBitmap.prototype.close;
  ImageBitmap.prototype.close = function () {
    liveDecode -= decoded.get(this) ?? 0;
    decoded.delete(this);
    return close.call(this);
  };
  const imageSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...imageSrc,
    set(value) {
      this.addEventListener("load", () => decode(this, this.naturalWidth, this.naturalHeight), { once: true });
      imageSrc.set.call(this, value);
    },
  });

  function state(gl) {
    if (!contexts.has(gl)) {
      contexts.set(gl, { unit: gl.TEXTURE0, bound: new Map(), textures: new Map() });
      gl.canvas.addEventListener("webglcontextlost", () => contexts.delete(gl), { once: true });
    }
    return contexts.get(gl);
  }
  function texture(gl, target) {
    const data = state(gl);
    const family = target >= gl.TEXTURE_CUBE_MAP_POSITIVE_X && target <= gl.TEXTURE_CUBE_MAP_NEGATIVE_Z ?
      gl.TEXTURE_CUBE_MAP : target;
    const handle = data.bound.get(data.unit)?.get(family);
    if (!handle) return;
    if (!data.textures.has(handle)) data.textures.set(handle, new Map());
    return data.textures.get(handle);
  }
  const sum = values => [...values].reduce((n, value) => n + value, 0);
  function total() {
    return sum([...contexts.values()].flatMap(c =>
      [...c.textures.values()].map(levels => sum([...levels.values()].map(level => level.bytes)))));
  }
  function record(gl, target, level, width, height, stride) {
    const levels = texture(gl, target);
    if (!levels || !width || !height) return;
    levels.set(`${target}:${level}`, { target, level, width, height, stride, bytes: width * height * stride });
    peakTexture = Math.max(peakTexture, total());
  }
  function bytes(gl, internal, type) {
    if ([gl.R8, gl.RED, gl.ALPHA, gl.LUMINANCE].includes(internal)) return 1;
    if ([gl.RG8, gl.RG, gl.LUMINANCE_ALPHA, gl.DEPTH_COMPONENT16].filter(Number.isFinite).includes(internal)) return 2;
    // Count logical RGB8 payload. Drivers may pad to four bytes per texel.
    if ([gl.RGB, gl.RGB8, gl.SRGB8].filter(Number.isFinite).includes(internal)) return 3;
    if (internal === gl.RGBA16F || type === gl.HALF_FLOAT) return 8;
    if (internal === gl.RGBA32F || type === gl.FLOAT) return 16;
    return 4;
  }
  function install(proto, method, after) {
    if (!Object.hasOwn(proto, method)) return;
    const original = proto[method];
    proto[method] = function (...args) {
      const result = original.apply(this, args);
      after(this, args);
      return result;
    };
  }
  for (const api of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const p = api.prototype;
    install(p, "activeTexture", (gl, [unit]) => { state(gl).unit = unit; });
    install(p, "bindTexture", (gl, [target, handle]) => {
      const data = state(gl);
      if (!data.bound.has(data.unit)) data.bound.set(data.unit, new Map());
      data.bound.get(data.unit).set(target, handle);
    });
    install(p, "deleteTexture", (gl, [handle]) => state(gl).textures.delete(handle));
    install(p, "texImage2D", (gl, args) => {
      const [target, level, internal] = args;
      const source = args.length === 6 ? args[5] : args[8];
      if (source?.naturalWidth) decode(source, source.naturalWidth, source.naturalHeight);
      const w = args.length === 6 ? source?.videoWidth || source?.naturalWidth || source?.width : args[3];
      const h = args.length === 6 ? source?.videoHeight || source?.naturalHeight || source?.height : args[4];
      record(gl, target, level, w, h, bytes(gl, internal, args.length === 6 ? args[4] : args[7]));
    });
    install(p, "texStorage2D", (gl, [target, count, internal, width, height]) => {
      for (let i = 0; i < count; i++) record(gl, target, i, Math.max(1, width >> i),
        Math.max(1, height >> i), bytes(gl, internal));
    });
    install(p, "generateMipmap", (gl, [target]) => {
      const levels = texture(gl, target);
      const base = levels?.get(`${target}:0`);
      if (!base) return;
      const count = Math.floor(Math.log2(Math.max(base.width, base.height)));
      for (let i = 1; i <= count; i++) record(gl, target, i, Math.max(1, base.width >> i),
        Math.max(1, base.height >> i), base.stride);
    });
    for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
      install(p, name, () => { if (collecting) windowCalls++; });
    }
  }
  function tick() {
    window.textureProbe.lastFrameCalls = windowCalls;
    windowCalls = 0;
    requestAnimationFrame(tick);
  }
  window.textureProbe = {
    lastFrameCalls: 0,
    stopCalls() { collecting = false; },
    sample: () => ({ peakDecodeBytes: peakDecode, currentDecodeBytes: liveDecode, observedDecodedImages: decodeCount,
      currentGpuTextures: sum([...contexts.values()].map(c => c.textures.size)),
      peakGpuTextureBytes: peakTexture, currentGpuTextureBytes: total(),
      calls: window.textureProbe.lastFrameCalls }),
  };
  requestAnimationFrame(tick);
}
