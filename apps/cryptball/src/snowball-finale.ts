import type { AtlasLoader } from "@onepage/game-runtime/pixi";
import { isSnowballSkin, SNOWBALL_SKINS, type SnowballSkin } from "../protocol";
import type { SnowballState } from "../sim/modes/snowball/types";
import { isSnowballColor, SNOWBALL_UNIFORMS, snowballSeatColor, type SnowballColor } from "../sim/snowball-colors";
import { athleteClipId } from "./sport-presentation";

type FinaleContestant = { name: string; skin: SnowballSkin; color: SnowballColor };
type Finale = { champion: FinaleContestant; runnerUp?: FinaleContestant };
const assets = `${import.meta.env.BASE_URL}assets/snowball/`;

export function snowballFinale(
  snow: SnowballState,
  contestant: (id: string) => { name: string; skin?: SnowballSkin; avatarColor?: SnowballColor },
): Finale | null {
  const { winnerId } = snow;
  if (!winnerId) return null;
  const resolve = (id: string): FinaleContestant => {
    const { name, skin, avatarColor } = contestant(id);
    const seat = Number(id.slice(7));
    return {
      name,
      skin: isSnowballSkin(skin) ? skin : SNOWBALL_SKINS[seat % SNOWBALL_SKINS.length]!,
      color: isSnowballColor(avatarColor) ? avatarColor : snowballSeatColor(seat),
    };
  };
  const second = snow.placements.filter(({ place }) => place === 2);
  const runnerId = second.length === 1 ? second[0]!.playerId : undefined;
  const runnerUp = snow.finishReason === "survivor" && runnerId &&
    snow.athletes[runnerId]?.eliminatedBy === winnerId ? resolve(runnerId) : undefined;
  return { champion: resolve(winnerId), runnerUp };
}

export function snowballFinishLabel(snow: SnowballState): string {
  const { finishReason, tiebreakReason } = snow;
  return [
    finishReason && { timeout: "Time expired", simultaneous: "Simultaneous elimination", survivor: "Last survivor" }[finishReason],
    tiebreakReason && { health: "Health tiebreak", hits: "Hits tiebreak", seed: "Kickoff order tiebreak" }[tiebreakReason],
  ].filter(Boolean).join(" · ");
}

export function renderSnowballFinale(
  { champion, runnerUp }: Finale,
  reduceMotion = false,
  loadAtlas?: () => Promise<AtlasLoader>,
) {
  const stage = document.createElement("figure");
  stage.className = "snowball-finale";
  const field = document.createElement("div");
  field.className = "snowball-finale-field";
  field.style.setProperty("--finale-clearing", `url("${assets}select/clearing.webp")`);
  field.setAttribute("aria-hidden", "true");
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 144;
  const labels = document.createElement("figcaption");
  labels.className = "snowball-finale-labels";
  for (const [athlete, place] of [[champion, "Champion"], [runnerUp, "Runner-up"]] as const) {
    if (!athlete) continue;
    const uniform = SNOWBALL_UNIFORMS[athlete.color];
    const image = document.createElement("img");
    image.src = `${assets}select/${athlete.skin}-${uniform.assetPrefix}.png`;
    image.alt = "";
    field.append(image);
    const label = document.createElement("span");
    label.style.setProperty("--finale-uniform", uniform.color);
    const rank = document.createElement("small");
    rank.textContent = place;
    const name = document.createElement("strong");
    name.textContent = athlete.name;
    label.append(rank, name);
    labels.append(label);
  }
  stage.append(field, labels);
  stage.dataset.finale = runnerUp ? "duel" : "champion";
  void animate().catch(() => { /* The roster portraits keep the scene readable if the atlas fails. */ });
  return stage;

  async function animate() {
    const context = canvas.getContext("2d");
    if (!context) return;
    const loader = await loadAtlas?.();
    const atlas = loader?.manifest;
    if (!loader || !atlas) return;
    const ids = (athlete: FinaleContestant, clip: string, direction: string) =>
      atlas.clips?.[athleteClipId("snowball", SNOWBALL_UNIFORMS[athlete.color].assetPrefix, "", clip, direction, athlete.skin)] ?? [];
    const front = ids(champion, "idle", "S")[0]!;
    const left = ids(champion, "run", "SW")[0]!;
    const right = ids(champion, "run", "SE")[1]!;
    const [windup] = ids(champion, "throw-windup", "E");
    const [release] = ids(champion, "throw-release", "E");
    const [follow] = ids(champion, "throw-follow", "E");
    const waiting = runnerUp && ids(runnerUp, "idle", "W")[0]!;
    const runnerFront = runnerUp && ids(runnerUp, "idle", "S")[0]!;
    const recoil = runnerUp && ids(runnerUp, "hit-recoil", "W")[0]!;
    const down = runnerUp && ids(runnerUp, "knockdown", "W")[0]!;
    const splats = [1, 2, 3, 4].map(frame => `winter.splat-${frame}`);
    const frames = [front, left, right, "winter.ground"];
    if (runnerUp) frames.push(windup!, release!, follow!, waiting!, runnerFront!, recoil!, down!,
      "winter.snowball", ...splats);
    const images = new Map<string, CanvasImageSource>();
    for (const id of frames) {
      const frame = atlas.frames[id];
      const image = loader.texture(id).source.resource;
      if (!frame?.trim || !frame.pivot || !image) return;
      images.set(frame.pageId, image);
    }
    if (!stage.isConnected || stage.closest<HTMLElement>("#overlay")?.hidden) return;
    context.imageSmoothingEnabled = false;
    field.replaceChildren(canvas);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const motionReduced = () => reduceMotion || reduced.matches;
    const overlay = stage.closest<HTMLElement>("#overlay");
    let started: number | undefined;
    let skipDuel = motionReduced();
    let request = 0;
    const onMotionChange = () => {
      if (motionReduced()) skipDuel = true;
      cancelAnimationFrame(request);
      request = requestAnimationFrame(paint);
    };
    reduced.addEventListener("change", onMotionChange);
    const lifetime = new MutationObserver(() => {
      if (stage.isConnected && !overlay?.hidden) return;
      lifetime.disconnect();
      reduced.removeEventListener("change", onMotionChange);
      cancelAnimationFrame(request);
    });
    // Lobby patches and whole-screen transitions both happen inside the overlay.
    lifetime.observe(overlay ?? document.body, { childList: true, subtree: true, attributeFilter: ["hidden"] });

    function paint(now: number) {
      if (!stage.isConnected) return;
      started ??= now;
      const time = now - started;
      const duel = !!runnerUp && !skipDuel && time < 1000;
      const danceTime = Math.max(0, time - (runnerUp && !skipDuel ? 1000 : 0));
      const step = motionReduced() || duel ? 0 : Math.floor(danceTime / 150) % 8;
      const offset = [0, -7, -7, 0, 0, 7, 7, 0][step]!;
      const lift = [0, 7, 3, 0, 0, 7, 3, 0][step]!;
      const championX = runnerUp ? 80 : 160;
      context!.clearRect(0, 0, 320, 144);
      context!.save();
      context!.beginPath();
      context!.rect(0, 116, 320, 28);
      context!.clip();
      draw("winter.ground", 160, 144, 2);
      context!.restore();
      podium(championX, 120, 18, "#527d92");
      if (runnerUp) podium(240, 120, 10, "#688b9b");
      const pose = duel && time < 350 ? windup! : duel && time < 480 ? release! :
        duel ? follow! : offset < 0 ? left : offset > 0 ? right : front;
      draw(pose, championX + offset, 102 - lift, 2);
      if (runnerUp) {
        const reaction = motionReduced() || skipDuel ? runnerFront! :
          time < 570 ? waiting! : time < 715 ? recoil! : down!;
        draw(reaction, 240, 110, 2);
      }
      if (duel && time >= 350 && time < 570) {
        const progress = (time - 350) / 220;
        draw("winter.snowball", 107 + Math.round(progress * 119), 66 - Math.round(10 * Math.sin(progress * Math.PI)));
      }
      if (duel && time >= 570 && time < 850) {
        draw(splats[Math.floor((time - 570) / 70)]!, 233, 82, 2);
      }
      if (!motionReduced()) request = requestAnimationFrame(paint);
    }
    function draw(id: string, x: number, y: number, scale = 1) {
      const frame = atlas!.frames[id]!;
      context!.drawImage(images.get(frame.pageId)!, frame.x, frame.y, frame.width, frame.height,
        x + (frame.trim!.x - frame.pivot!.x) * scale, y + (frame.trim!.y - frame.pivot!.y) * scale,
        frame.width * scale, frame.height * scale);
    }
    function podium(x: number, y: number, height: number, color: string) {
      context!.fillStyle = "#6e9cb2";
      context!.fillRect(x - 45, y - height + 4, 90, height);
      context!.fillStyle = color;
      context!.fillRect(x - 45, y - height + 8, 90, height - 4);
      context!.fillStyle = "#e4f7fa";
      context!.fillRect(x - 45, y - height, 90, 5);
    }
    request = requestAnimationFrame(paint);
  }
}
