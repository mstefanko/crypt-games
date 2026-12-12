import { execFileSync } from "node:child_process";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
for (const project of ["tsconfig.engine.json", "tsconfig.engine-headless.json", "tsconfig.engine-tests.json"]) {
  const files = execFileSync("tsc", ["--project", project, "--listFiles", "--pretty", "false"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).split(/\r?\n/);
  // The compiler includes type-only imports, which the runtime bundler erases.
  const apps = files.map((file) => relative(root, file)).filter((file) => file.startsWith("apps/"));
  if (apps.length) {
    throw new Error(`${project} imports app sources:\n${apps.join("\n")}`);
  }
  console.log(`Checked types and import boundaries for ${project}`);
}
