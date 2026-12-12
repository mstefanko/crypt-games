import { spawnSync } from "node:child_process";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
for (const project of [
  "tsconfig.engine.json", "tsconfig.engine-headless.json", "tsconfig.engine-three.json", "tsconfig.engine-tests.json",
]) {
  const result = spawnSync("tsc", ["--project", project, "--listFiles", "--pretty", "false"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error) throw result.error;
  const files = result.stdout.split(/\r?\n/);
  if (result.status !== 0) {
    console.error(files.filter(line => !line.startsWith(root)).join("\n"));
    process.exit(result.status ?? 1);
  }
  // The compiler includes type-only imports, which the runtime bundler erases.
  const sources = files.map(file => relative(root, file));
  const apps = sources.filter(file => file.startsWith("apps/"));
  if (apps.length) {
    throw new Error(`${project} imports app sources:\n${apps.join("\n")}`);
  }
  if (project === "tsconfig.engine.json" || project === "tsconfig.engine-headless.json") {
    const three = sources.filter(file => /(?:^|\/)(?:three|game-runtime-three)(?:\/|$)/.test(file));
    if (three.length) throw new Error(`${project} imports Three types:\n${three.join("\n")}`);
  }
  console.log(`Checked types and import boundaries for ${project}`);
}
