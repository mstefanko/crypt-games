import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const scratch = realpathSync(resolve(homedir(), "Developer/scratch"));
const root = realpathSync(process.cwd());
const [copy, repo, ...rest] = relative(scratch, root).split(sep);
if (process.env.PORTRAIT_ISOLATED !== "1" || !/^mst-203\.[a-zA-Z0-9]+$/.test(copy) ||
    repo !== "repo" || rest.length || existsSync(resolve(root, ".git")) ||
    dirname(dirname(realpathSync(fileURLToPath(import.meta.url)))) !== resolve(root, "scripts")) {
  throw Error("Run through run.sh in a Git-free Developer/scratch/mst-203.*/repo");
}

const server = await createServer({
  configFile: "vite.cryptball.config.ts",
  server: { host: "127.0.0.1", port: 48203, strictPort: true },
  plugins: [{
    name: "snowball-portrait-probe",
    enforce: "pre",
    transform(source, id) {
      if (id.endsWith("/apps/cryptball/src/host.ts")) {
        const start = /^    session = createCryptballSession\(\{ mode, sportId,.*$/gm;
        if (Array.from(source.matchAll(start)).length !== 1) throw Error("Yard session attachment point changed");
        return source.replace(start, `$&
    globalThis.__portrait.attach(session, preserveOrigin => {
      observation = session.observe();
      frameInterpolation.reset();
      if (!preserveOrigin) cameraOrigin = undefined;
    });`);
      }
      if (id.endsWith("/apps/cryptball/src/diorama/court.ts")) {
        const draw = "stage.render(view, width, height);";
        if (source.split(draw).length !== 2) throw Error("Yard Three camera attachment point changed");
        return source.replace(draw, "$&\n        globalThis.__portrait.threeStage(stage, frame.state.tick);");
      }
    },
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        const main = '<script type="module" src="/src/main.ts"></script>';
        if (!html.includes(main)) throw Error("Cryptball bootstrap updated");
        return html.replace(main, '<script type="module" src="/tests/snowball-portrait-probe.ts"></script>');
      },
    },
  }],
});
await server.listen();
server.printUrls();
