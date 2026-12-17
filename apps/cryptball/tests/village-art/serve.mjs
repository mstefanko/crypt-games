// Serve the already staged scratch site. Keep assets and scripts cacheable
// within one run; capture.mjs uses a fresh context and disables its cache.
import { createServer } from "node:http";
import { appendFileSync, createReadStream, realpathSync, statSync } from "node:fs";
import { extname, join, sep } from "node:path";
const root = realpathSync(process.argv[2]);
const trace = process.argv[3];
const cwd = realpathSync(process.cwd());
if (root.startsWith(cwd + sep) || root === cwd) throw Error("Use the staged scratch site");
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json",
  ".webp": "image/webp", ".png": "image/png", ".glb": "model/gltf-binary", ".wav": "audio/wav",
  ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".svg": "image/svg+xml",
};
createServer((request, response) => {
  if (request.url === "/favicon.ico") {
    response.writeHead(204).end();
    return;
  }
  let path, stat;
  try {
    const url = new URL(request.url, "http://localhost");
    let name = decodeURIComponent(url.pathname);
    if (name.endsWith("/")) name += "index.html";
    path = realpathSync(join(root, name));
    if (!path.startsWith(root + sep)) throw Error("Outside staged site");
    stat = statSync(path);
    if (!stat.isFile()) throw Error("Missing file");
  } catch {
    response.writeHead(404).end();
    return;
  }
  const gzipPath = path + ".gz";
  const compressed = request.headers["x-village-encoding"] === "gzip" &&
    /(?:^|,\s*)gzip(?:,|$)/.test(request.headers["accept-encoding"] ?? "") &&
    /\.(glb|html|js|css|json)$/.test(path) && statSync(gzipPath, { throwIfNoEntry: false })?.isFile();
  const served = compressed ? gzipPath : path;
  const bytes = compressed ? statSync(served).size : stat.size;
  response.writeHead(200, {
    "Content-Type": mime[extname(path)] ?? "application/octet-stream",
    "Content-Length": bytes,
    "Vary": "X-Village-Encoding, Accept-Encoding",
    ...(compressed ? { "Content-Encoding": "gzip" } : {}),
    "Cache-Control": "public, max-age=600",
  });
  if (request.method === "HEAD") response.end();
  else {
    if (trace) response.once("finish", () => appendFileSync(trace, JSON.stringify({
      at: Date.now(), path: request.url, bytes, encoding: compressed ? "gzip" : "identity",
    }) + "\n"));
    createReadStream(served).pipe(response);
  }
}).listen(48202, "127.0.0.1", () => console.log("Scratch village and Yard on 127.0.0.1:48202"));
