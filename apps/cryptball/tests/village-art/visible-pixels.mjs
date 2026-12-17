// Compare the same full-quality frame with and without each actor. Keep the
// depth buffer, painter order, shadows and all other scene inputs in both passes.
export function visiblePixels(canvas, actors, draw, read, bottomUp = false) {
  const { width, height } = canvas;
  const rect = canvas.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
  const right = left + (viewport?.width ?? innerWidth);
  const bottom = top + (viewport?.height ?? innerHeight);
  const labelRects = [...canvas.parentElement.querySelectorAll("#labels span")]
    .map(label => label.getBoundingClientRect());
  const radius = parseFloat(getComputedStyle(canvas.parentElement).borderTopLeftRadius);
  const mask = new Uint8Array(width * height);
  let viewportPixels = 0;
  // Use pixel centers in CSS coordinates, including the stage's rounded clip.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x + .5) * rect.width / width;
    const v = (y + .5) * rect.height / height;
    if (rect.left + u < left || rect.left + u >= right ||
        rect.top + v < top || rect.top + v >= bottom) continue;
    if (Math.hypot(Math.max(0, radius - u, u - rect.width + radius),
      Math.max(0, radius - v, v - rect.height + radius)) > radius) continue;
    const px = rect.left + u, py = rect.top + v;
    if (labelRects.some(r => px >= r.left && px < r.right && py >= r.top && py < r.bottom)) continue;
    mask[(bottomUp ? height - 1 - y : y) * width + x] = 1;
    viewportPixels++;
  }
  const colors = new Uint8Array(width * height * 4);
  const omitted = new Uint8Array(colors.length);
  try {
    draw();
    read(colors);
    function difference() {
      let count = 0;
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const p = i * 4;
        if (Math.max(Math.abs(colors[p] - omitted[p]), Math.abs(colors[p + 1] - omitted[p + 1]),
          Math.abs(colors[p + 2] - omitted[p + 2]), Math.abs(colors[p + 3] - omitted[p + 3])) >= 8) count++;
      }
      return count;
    }
    draw();
    read(omitted);
    const controlPixels = difference();
    if (controlPixels) throw Error(`Identical frames differ at ${controlPixels} viewport pixels`);
    const pixels = Object.fromEntries(actors.map(actor => {
      draw(actor.skin);
      read(omitted);
      return [actor.skin, difference()];
    }));
    draw();
    read(omitted);
    if (difference()) throw Error("Unchanged frame drifted during the silhouette audit");
    return { width, height, viewportPixels, controlPixels, cssAreaPerPixel: rect.width * rect.height / mask.length, pixels };
  } finally {
    draw();
  }
}
