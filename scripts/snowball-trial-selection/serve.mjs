import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createServer } from "vite";

const scratch = realpathSync(resolve(homedir(), "Developer/scratch"));
const root = realpathSync(process.cwd());
const [copy, repo, ...rest] = relative(scratch, root).split(sep);
if (!/^mst-208-selection\.[a-zA-Z0-9]+$/.test(copy) || repo !== "repo" || rest.length ||
    existsSync(resolve(root, ".git")) || existsSync(resolve(root, "../.git"))) {
  throw Error("Run from a Git-free Developer/scratch/mst-208-selection.*/repo");
}

const port = Number(process.env.SNOWBALL_TRIAL_SELECTION_PORT ?? 48218);
if (!Number.isInteger(port) || port < 1024 || port >= 65535) throw Error("Invalid selection port");

if (process.argv[2] === "online") {
  const outfile = resolve(root, "dist/cryptball-server/main.mjs");
  await build({
    absWorkingDir: root,
    entryPoints: ["apps/cryptball-server/src/main.ts"],
    outfile,
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    external: ["@colyseus/*", "msgpackr", "ws"],
  });
  process.env.PORT = String(port + 1);
  process.env.HOST = "127.0.0.1";
  process.env.CRYPTBALL_ORIGINS = `http://127.0.0.1:${port}`;
  await import(pathToFileURL(outfile).href);
} else {
  const server = await createServer({
    configFile: "vite.cryptball.config.ts",
    server: { host: "127.0.0.1", port, strictPort: true, hmr: false },
    plugins: [{
      name: "snowball-trial-selection-reporting",
      transform(source, id) {
        if (!id.endsWith("/apps/cryptball/src/session.ts")) return;
        return `${source}\nexport { createCryptballSession } from "../tests/snowball-trial-selection-session";`;
      },
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          const entry = '<script type="module" src="/src/main.ts"></script>';
          if (!html.includes(entry)) throw Error("Game entry moved");
          return html.replace(entry, '<script type="module" src="/tests/snowball-trial-selection-probe.ts"></script>');
        },
      },
    }],
  });
  await server.listen();
  server.printUrls();
}
