// Consume parse-time fetches once. Interactive profile switches can use the
// ordinary browser cache without retaining response bodies in this map.
export function fetchAsset(url) {
  const href = new URL(url, location.href).href;
  const prefetched = window.villageFetches?.get(href);
  window.villageFetches?.delete(href);
  return (prefetched ?? fetch(href)).then(response => {
    if (!response.ok) throw Error(`Could not load ${href}: ${response.status}`);
    return response;
  });
}

// Stage-only payload. The shared game GLB remains the fallback for browsers
// without gzip streams or if the optional packed copy fails to load/decode.
export async function fetchRig(url) {
  const packed = window.villagePackedRig?.(new URL(url).pathname.split("/").at(-1));
  if (packed) {
    try {
      const response = await fetchAsset(packed);
      return { bytes: await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
        transport: "packed" };
    } catch {}
  }
  return { bytes: await (await fetchAsset(url)).arrayBuffer(), transport: "raw" };
}
