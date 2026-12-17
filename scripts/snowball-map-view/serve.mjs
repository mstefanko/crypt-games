import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const scratch = realpathSync(resolve(homedir(), "Developer/scratch"));
const root = realpathSync(process.cwd());
const [copy, repo, ...rest] = relative(scratch, root).split(sep);
if (!/^mst-207\.[a-zA-Z0-9]+$/.test(copy) || repo !== "repo" || rest.length ||
    existsSync(resolve(root, ".git")) ||
    realpathSync(fileURLToPath(import.meta.url)) !== resolve(root, "scripts/snowball-map-view/serve.mjs")) {
  throw Error("Run from a Git-free Developer/scratch/mst-207.*/repo");
}

function insert(source, marker, replacement) {
  if (source.split(marker).length !== 2) throw Error("Map view harness attachment point changed");
  return source.replace(marker, replacement);
}

const server = await createServer({
  configFile: "vite.cryptball.config.ts",
  server: { host: "127.0.0.1", port: 48207, strictPort: true },
  plugins: [{
    name: "snowball-map-view-probe",
    enforce: "pre",
    transform(source, id) {
      if (id.endsWith("/apps/cryptball/src/host.ts")) {
        source = 'import { getSnowballMap } from "../sim/modes/snowball/maps";\n' + source;
        // Pin only the fixture seed so the lifecycle probe keeps native browser timers.
        source = insert(source, 'let guardianSeed = (Date.now() ^ 0xc7ba11) >>> 0;',
          'let guardianSeed = (1796914800000 ^ 0xc7ba11) >>> 0;');
        source = insert(source, "createCryptballSession({ mode, sportId, teamIds:", `createCryptballSession({
          ...(isSnowballSport(sportId) && { snowballMap: getSnowballMap(globalThis.__mapView.mapId) }),
          mode, sportId, teamIds:`);
        const localStart = /^          mode, sportId, teamIds:.*$/m;
        if (!localStart.test(source)) throw Error("Local start moved");
        source = source.replace(localStart, `$&
    globalThis.__mapView.attach(session, preserveOrigin => {
      observation = session.observe();
      frameInterpolation.reset();
      if (!preserveOrigin) cameraOrigin = undefined;
    });`);
        return insert(source, "  function pause() {", `
  globalThis.__mapView.switchTo = (next, map) => {
    globalThis.__mapView.mapId = map;
    sportId = next;
    return start("match");
  };
$&`);
      }
      if (id.endsWith("/apps/cryptball/src/diorama/court.ts"))
        return insert(source, "stage.render(view, width, height);", "$&\n        globalThis.__mapView.threeStage(stage, frame.state.tick);");
    },
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return insert(html, '<script type="module" src="/src/main.ts"></script>',
          '<script type="module" src="/tests/snowball-map-view-probe.ts"></script>');
      },
    },
  }],
});
await server.listen();
server.printUrls();
