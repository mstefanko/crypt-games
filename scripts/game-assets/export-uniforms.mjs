// Render the same instanced outfits as the court without loading Three.js in menus.
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = root + "apps/cryptball/public/assets/snowball/select/illustrated/";
const result = await build({
  stdin: {
    resolveDir: root + "apps/cryptball",
    contents: `
      import { OrthographicCamera, Scene, WebGLRenderer } from "three";
      import { SNOWBALL_SKINS } from "./protocol";
      import { SNOWBALL_COLORS, SNOWBALL_UNIFORMS } from "./sim/snowball-colors";
      import { AthleteBatch } from "./src/diorama/athlete-batch";
      import { AthleteRig } from "./src/diorama/athlete-rig";
      import { addCourtLights } from "./src/diorama/lighting";
      const renderer = new WebGLRenderer({ alpha: true, antialias: true });
      renderer.setSize(144, 192);
      const camera = new OrthographicCamera(-25.5, 25.5, 34, -34, 1, 500);
      camera.position.set(0, 108, 180);
      camera.lookAt(0, 26, 0);
      const scene = new Scene();
      addCourtLights(scene, true);
      const batch = new AthleteBatch(), rig = new AthleteRig(batch);
      scene.add(batch.root);
      window.renderUniforms = () => {
        const images = {};
        for (const skin of SNOWBALL_SKINS) {
          for (const team of SNOWBALL_COLORS) {
            const uniform = SNOWBALL_UNIFORMS[team];
            batch.reset();
            rig.draw({id: 'player-0', x: 320, y: 221, lift: 0, heading: 43, clip: "idle",
              phase: 0, skin, color: parseInt(uniform.color.slice(1), 16), alpha: 1, flash: false},
              "snowball", 0, true, false, false);
            if (batch.finish()) throw Error("Uniform overflow");
            batch.root.position.copy(rigOrigin).negate();
            renderer.render(scene, camera);
            images[skin + "-" + uniform.assetPrefix + ".png"] = renderer.domElement.toDataURL().split(",")[1];
          }
        }
        return images;
      };
      import { artPoint } from "@onepage/game-runtime-three";
      const rigOrigin = artPoint(320, 221);
    `,
  },
  bundle: true, write: false, platform: "browser",
});
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("console", entry => { if (entry.type() === "error") errors.push(entry.text()); });
  await page.addScriptTag({ content: result.outputFiles[0].text });
  const images = await page.evaluate(() => window.renderUniforms());
  if (errors.length) throw Error(errors.join("\n"));
  await mkdir(output, { recursive: true });
  for (const [name, data] of Object.entries(images))
    await writeFile(output + name, Buffer.from(data, "base64"));
} finally {
  await browser.close();
}
