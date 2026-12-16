// Offline only. Keep the Source archives and their mannequin meshes out of the game.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { AnimationMixer, LoopOnce } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export const sourceDir = join(homedir(), "Documents/GameAssets/Quaternius");

export async function loadUAL(number, directory = sourceDir) {
  const pack = number === 1 ? "Universal Animation Library" : "Universal Animation Library 2";
  const archive = join(directory, pack + "[Source].zip");
  const glb = `Unreal-Godot/UAL${number}.glb`;
  const bytes = execFileSync("unzip", ["-p", archive, glb], { maxBuffer: 64 * 1024 * 1024 });
  const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, "");
  const mixer = new AnimationMixer(scene);
  const source = {
    creator: "Quaternius", pack, archive: basename(archive), glb,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    licenseFile: "License.txt", license: "CC0-1.0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  };

  // World transforms include the mannequin's unit conversion and rest axes.
  // Snapshot the matrices so later samples cannot change an earlier pose.
  function clip(name, names) {
    mixer.stopAllAction();
    const animation = animations.find(a => a.name === name);
    if (!animation) throw Error(`Missing ${name} in ${glb}`);
    const bones = names.map(joint => {
      const node = scene.getObjectByName(joint);
      if (!node) throw Error(`Missing joint ${joint} in ${glb}`);
      return node;
    });
    const snapshot = () => {
      scene.updateMatrixWorld(true);
      return Object.fromEntries(bones.map(bone => [bone.name, bone.matrixWorld.clone()]));
    };
    const bind = snapshot();
    const action = mixer.clipAction(animation).reset().setLoop(LoopOnce, 1);
    action.clampWhenFinished = true;
    const last = Math.round(animation.duration * 30);
    function sample(frame) {
      if (!(frame >= 0 && frame <= last)) throw Error(`${name} frame ${frame} outside 0–${last}`);
      mixer.stopAllAction();
      action.reset().play();
      action.time = frame * animation.duration / last;
      mixer.update(0);
      return snapshot();
    }
    return { bind, last, sample };
  }
  return { source, clip };
}
