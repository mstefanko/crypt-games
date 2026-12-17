import { LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace, Texture } from "three";
import { isSnowballSport } from "../../sim/sports-spec";
import type { SportId } from "../contract";

export interface WinterPaint {
  snow: Texture;
  grove: Texture;
  lodge?: Texture;
}

export interface HallPaint {
  floor: Texture;
  gallery: Texture;
}

export function hallSurface(sport: SportId) {
  switch (sport) {
    case "cryptcheck": return "ice";
    case "cryptkick": return "turf";
    case "rift-volley": return "wood";
    default: return "slate";
  }
}

// Decode before allocating GPU resources. The stage owns each texture once
// it is assigned to a mesh. Keep alpha for cutouts and filter painted edges.
export async function loadPainting(name: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const image = new Image();
  const cancel = () => image.removeAttribute("src");
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    image.src = `${import.meta.env.BASE_URL}assets/diorama/${name}.webp`;
    await image.decode();
    signal?.throwIfAborted();
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
  const texture = new Texture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export async function loadWinterPaint(signal?: AbortSignal, paintedCabin = true): Promise<WinterPaint> {
  const [snow, grove, lodge] = await Promise.all([
    loadPainting("snow", signal), loadPainting("grove", signal), paintedCabin ? loadPainting("lodge", signal) : undefined,
  ]);
  return { snow, grove, lodge };
}

export async function loadCourtPaint(sport: SportId, signal?: AbortSignal): Promise<WinterPaint | HallPaint> {
  if (isSnowballSport(sport)) return loadWinterPaint(signal);
  const [floor, gallery] = await Promise.all([loadPainting(hallSurface(sport), signal), loadPainting("gallery", signal)]);
  return { floor, gallery };
}
