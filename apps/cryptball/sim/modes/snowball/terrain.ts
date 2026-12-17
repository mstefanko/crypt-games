export const TIMBER_PEAK = 24;

function smoothStep(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/** Timber Pass snow elevation in world units. The Lodge apron stays flat.
 * Two broad shoulders flank a lower crossing above the Market. Heights
 * for jumps, cover and arcade throws are relative to this surface. */
export function timberGround(x: number, y: number): number {
  if (y >= -90) return 0;
  const ascent = smoothStep((-90 - y) / 130);
  const distance = Math.abs(x);
  const shoulder = smoothStep(distance / 220) * smoothStep((520 - distance) / 210);
  return ascent * (10 + (TIMBER_PEAK - 10) * shoulder);
}
