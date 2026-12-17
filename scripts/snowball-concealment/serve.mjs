import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createServer } from "vite";

const scratch = realpathSync(resolve(homedir(), "Developer/scratch"));
const root = realpathSync(process.cwd());
const [copy, repo, ...remaining] = relative(scratch, root).split(sep);
if (!/^mst-209-presentation\.[a-zA-Z0-9]+$/.test(copy) || repo !== "repo" || remaining.length ||
    existsSync(resolve(root, ".git")) || existsSync(resolve(root, "../.git"))) {
  throw Error("Run from a Git-free Developer/scratch/mst-209-presentation.*/repo");
}

function insert(source, marker, text) {
  if (source.split(marker).length !== 2) throw Error(`Concealment probe attachment changed: ${marker}`);
  return source.replace(marker, text);
}

if (process.argv[2] === "online") {
  const outfile = resolve(root, "dist/cryptball-server/main.mjs");
  await build({
    absWorkingDir: root, entryPoints: ["apps/cryptball-server/src/main.ts"], outfile,
    bundle: true, platform: "node", target: "node24", format: "esm",
    external: ["@colyseus/*", "msgpackr", "ws"],
  });
  process.env.PORT = "48250";
  process.env.HOST = "127.0.0.1";
  process.env.CRYPTBALL_ORIGINS = "http://127.0.0.1:48249";
  await import(pathToFileURL(outfile).href);
} else {
  const server = await createServer({
    configFile: "vite.cryptball.config.ts",
    server: { host: "127.0.0.1", port: 48249, strictPort: true, hmr: false },
    plugins: [{
      name: "concealment-presentation-probe",
      enforce: "pre",
      transform(source, id) {
        if (id.endsWith("/apps/cryptball/src/host.ts")) {
          source = insert(source, "let guardianSeed = (Date.now() ^ 0xc7ba11) >>> 0;",
            "let guardianSeed = 209;");
          return insert(source, '    practicePrompt =\n      sportId === "rift-volley"', `
    globalThis.__concealment.attach(session, events => {
      observation = session.observe();
      capturePresentation();
      const view = presentationView(observation);
      const visible = snowballViewEvents(view, events);
      pendingEvents.push(...visible);
      audio.tick(view, visible);
      updateHud();
      return visible;
    });
$&`);
        }
        if (id.endsWith("/apps/cryptball/src/diorama/court.ts"))
          return insert(source, "stage.render(view, width, height);", "$&\n        globalThis.__concealment.three(frame);");
      },
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          return insert(html, '<script type="module" src="/src/main.ts"></script>',
            '<script type="module" src="/tests/snowball-concealment-probe.ts"></script>');
        },
      },
    }],
  });
  await server.listen();
}
