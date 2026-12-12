import { Matrix4, Vector3, type Scene } from "three";
import { isSnowballSport } from "../../sim/sports-spec";
import { AthleteBatch } from "./athlete-batch";
import { AthleteEffects, loadAthleteAtlas, type AthleteAtlas } from "./athlete-effects";
import { DioramaBalls, fullChargeTicks, visibleSnowFlight, type VisibleFlight } from "./athlete-ball";
import { athleteHasFullCharge } from "./athlete-motion";
import { PoseBounds } from "./pose-bounds";
import { AthleteRig } from "./athlete-rig";
import type { CourtFrame } from "./types";

const identity = new Matrix4();

export async function createAthletes(scene: Scene, signal?: AbortSignal, poses?: Map<string, PoseBounds>): Promise<(frame: CourtFrame) => number> {
  const { atlas, texture } = await loadAthleteAtlas(signal);
  const batch = new AthleteBatch();
  const effects = new AthleteEffects(batch.root, atlas, texture);
  const rig = new AthleteRig(batch);
  const projectiles = new DioramaBalls(batch, effects);
  const sockets = new Map<string, Vector3>();
  const held = new Set<string>();
  const renderedHolders = new Set<string>();
  const flights = new Map<string, VisibleFlight>();
  const releases = new Map<string, VisibleFlight>();
  const accent = new Vector3();
  let lastTick = -1;
  let generation = "";
  scene.add(batch.root);

  return frame => {
    const { state: s, reduced, tick } = frame;
    const { sportId } = s;
    const winter = isSnowballSport(sportId);
    const currentGeneration = `${sportId}:${s.mode}:${s.phase}:${s.score[0]}:${s.score[1]}:${s.dodge?.round ?? ""}:${s.dodge?.drawnRounds ?? ""}:${s.volley?.rally ?? ""}`;
    if (currentGeneration !== generation || tick < lastTick) {
      projectiles.reset();
      sockets.clear();
      generation = currentGeneration;
    }
    lastTick = tick;
    held.clear();
    renderedHolders.clear();
    releases.clear();
    flights.clear();
    batch.reset();
    effects.begin();
    for (const ball of frame.balls) {
      if (ball.alpha <= 0) continue;
      if (ball.holderId) {
        held.add(ball.holderId);
      } else if (winter) {
        const flight = visibleSnowFlight(frame, ball.id);
        if (!flight) continue;
        flights.set(ball.id, flight);
        if (flight.charged && flight.ownerId && flight.age < releaseDuration(atlas)) {
          const prior = releases.get(flight.ownerId);
          if (!prior || flight.age < prior.age) releases.set(flight.ownerId, flight);
        }
      }
    }
    for (const actor of frame.actors) {
      const player = s.players.find(p => p.id === actor.id);
      if (actor.alpha <= 0) {
        sockets.delete(actor.id);
        continue;
      }
      const holding = held.has(actor.id);
      const won = s.snowball ? s.snowball.winnerId === actor.id
        : s.guardian ? s.guardian.outcome === "victory" && s.guardian.athletes[actor.id]?.status === "active"
          : !!player && (s.dodge?.subphase === "round-end" ? s.dodge.roundWinner === player.team
            : s.phase === "results" && s.winner === player.team);
      if (poses) {
        let bounds = poses.get(actor.id);
        if (!bounds) poses.set(actor.id, bounds = new PoseBounds());
        batch.bounds = bounds.reset();
      }
      rig.draw(actor, sportId, tick, reduced, holding, won, player);
      if (holding && batch.bounds) {
        const ball = frame.balls.find(b => b.holderId === actor.id);
        if (ball) batch.bounds.held(rig.socket, ball.radius);
      }
      batch.bounds = undefined;
      if (holding) {
        renderedHolders.add(actor.id);
        let socket = sockets.get(actor.id);
        if (!socket) sockets.set(actor.id, socket = new Vector3());
        socket.copy(rig.socket);
      } else sockets.delete(actor.id);
      // The contact darkness follows the ground projection. Cover and its
      // silhouette can occlude it normally even when the feet are airborne.
      const low = actor.clip.includes("slide") || actor.clip.startsWith("knockdown") || actor.clip.startsWith("dive");
      effects.shadow(actor.x, actor.y, low ? 25 : winter ? 21 : 24, low ? 29 : 18,
        actor.lift, (winter ? .45 : .56) * actor.alpha, winter);

      if (athleteHasFullCharge(sportId, player, fullChargeTicks(sportId))) {
        accent.copy(holding ? rig.socket : rig.hand);
        accent.y += 5;
        accent.z += 2.1;
        effects.cue("charge", accent, tick, actor.alpha, true, reduced);
        for (let i = 0; i < 3; i++) {
          const a = i * Math.PI * 2 / 3 + (reduced ? 0 : tick * .19);
          batch.glow(identity, i === 0 ? 0xffeea3 : 0xffb555,
            accent.x + Math.cos(a) * 6.7, accent.y + Math.sin(a * 2) * 3.3,
            accent.z + Math.sin(a) * 6.7, 2.5, actor.alpha, 1.65);
        }
      }
      const release = releases.get(actor.id);
      // A fake reuses the throwing pose but has no matching visible flight.
      if (!holding && release && actor.clip.includes("release")) {
        accent.copy(rig.hand);
        accent.z += 1.8;
        effects.cue("release", accent, release.age, actor.alpha, false, reduced);
      }
      if (winter && !reduced && !won && actor.alpha > .9 && actor.clip === "idle" && Math.sin(actor.heading * Math.PI / 128) > .25) {
        const breathAge = (tick + Math.floor(actor.x * .37)) % 180;
        accent.copy(rig.face);
        accent.z += 1.2;
        effects.cue("breath", accent, breathAge, .82, false, false);
      }
    }
    for (const id of sockets.keys()) if (!renderedHolders.has(id)) sockets.delete(id);
    projectiles.draw(frame, sockets, flights);
    return effects.finish() + batch.finish();
  };
}

function releaseDuration(atlas: AthleteAtlas) {
  const { frameTicks, frames } = atlas.clips.release;
  return frameTicks * frames;
}
