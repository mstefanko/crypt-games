import type { Observation, Player } from "../contract";

type DodgeMode = NonNullable<Observation["dodge"]>["ball"];
type DodgeBallPose = NonNullable<Observation["dodge"]>["balls"][number]["physical"];

function confirmSnowballMotion(player: Player, known: Player, stagger: number, alive: boolean, live: boolean,
  useKnownBody = false) {
  // A predicted elimination may already have moved the body to the exit.
  if (useKnownBody && known.traverse && live && alive) {
    const { x, y, vx, vy, heading, slideHeading, slideReady, slideTicks, slideRecovery, traverse } = known;
    return { ...player, x, y, vx, vy, heading, slideHeading, slideReady, slideTicks, slideRecovery, traverse,
      snowMove: undefined };
  }
  if ((!alive || (player.traverse ? !live : stagger)) && (player.slideTicks || player.slideRecovery)) {
    const stopped = { ...player, vx: 0, vy: 0, slideTicks: 0, slideRecovery: 0 };
    if (player.traverse) Object.assign(stopped, { x: known.x, y: known.y });
    delete stopped.traverse;
    delete stopped.snowMove;
    return stopped;
  }
  return player;
}

const snowballImpact = (predictedLives: number, confirmedLives: number, stagger: number) =>
  !confirmedLives || !!stagger || confirmedLives < predictedLives;

function sameSnowballLaunch(a: DodgeBallPose, b: DodgeBallPose) {
  return a.z === b.z && a.vx === b.vx && a.vy === b.vy;
}

function usePredictedBallPose(local: DodgeMode, known: DodgeMode) {
  if (
    local.throwId !== known.throwId ||
    local.releaseTick !== known.releaseTick ||
    local.holderId !== known.holderId ||
    local.fireReturn !== known.fireReturn
  )
    return false;
  if (local.state === known.state) return true;
  // The confirmed throw has reached a surface or athlete in the prediction.
  // Reusing the older airborne position here would replay its approach.
  return (
    (known.state === "hostile-flight" || known.state === "friendly-pass") &&
    local.state === "dead-loose"
  );
}

/** Only drawing state is merged. Prediction checkpoints retain their complete
 * resources so reconciliation can replay normally; cues come from authority. */
export function confirmedCombatPresentation(
  predicted: Observation,
  authority: Observation,
  scheduledOpening = false,
): Observation {
  if (predicted.sportId !== authority.sportId) return predicted;
  const elapsed = Math.max(0, predicted.tick - authority.tick);
  if (predicted.snowball && authority.snowball) {
    const local = predicted.snowball;
    const known = authority.snowball;
    const players = new Map(authority.players.map(player => [player.id, player]));
    return {
      ...predicted,
      snowball: {
        ...local,
        clock: known.clock,
        winnerId: known.winnerId,
        placements: known.placements,
        finishReason: known.finishReason,
        tiebreakReason: known.tiebreakReason,
        athletes: Object.fromEntries(Object.entries(known.athletes).map(([id, athlete]) => {
          const predictedAthlete = local.athletes[id] ?? athlete;
          const stagger = Math.max(0, (players.get(id)?.staggerTicks ?? 0) - elapsed);
          return [id, {
            ...(snowballImpact(predictedAthlete.health, athlete.health, stagger) ? athlete : predictedAthlete),
            health: athlete.health,
            hits: athlete.hits,
            eliminatedTick: athlete.eliminatedTick,
            eliminatedBy: athlete.eliminatedBy,
            invulnerableUntil: athlete.invulnerableUntil,
          }];
        })),
      },
      players: predicted.players.map(player => {
        const confirmed = players.get(player.id);
        const athlete = known.athletes[player.id];
        if (!confirmed || !athlete) return player;
        const staggerTicks = Math.max(0, confirmed.staggerTicks - elapsed);
        const interrupted = snowballImpact(local.athletes[player.id]?.health ?? athlete.health, athlete.health, staggerTicks);
        return {
          ...confirmSnowballMotion(player, confirmed, interrupted ? 1 : 0, !!athlete.health,
            scheduledOpening || authority.phase === "play", !local.athletes[player.id]?.health),
          ...(interrupted && { charging: false, chargeTicks: 0 }),
          staggerTicks,
          immunityTicks: Math.max(0, athlete.invulnerableUntil - predicted.tick),
        };
      }),
    };
  }
  if (predicted.dodge && authority.dodge) {
    const winter = predicted.sportId === "snowball-teams";
    const a = authority.dodge,
      p = predicted.dodge;
    // A kickoff can replace the lobby preview or the previous match's roster.
    if (winter && (predicted.players.length !== authority.players.length ||
        predicted.players.some((player, i) => player.id !== authority.players[i].id)))
      return structuredClone(authority);
    const predictedBalls = new Map(p.balls.map((ball) => [ball.id, ball]));
    const authorityPlayers = new Map(authority.players.map(player => [player.id, player]));
    const snowballAges: Record<string, number> = {};
    const balls = a.balls.map((known) => {
      const local = predictedBalls.get(known.id);
      const useLocal = local &&
        local.retired === known.retired &&
        usePredictedBallPose(local.mode, known.mode) &&
        (!winter || known.mode.state !== "hostile-flight" || sameSnowballLaunch(local.physical, known.physical));
      const physical = useLocal ? local.physical : known.physical;
      if (winter && known.mode.state === "hostile-flight") {
        const key = `ball:${known.id}`;
        snowballAges[key] = useLocal
          ? predicted.snowballAges?.[key] ?? predicted.tick - known.mode.releaseTick
          : authority.tick - known.mode.releaseTick;
      }
      return {
        ...known,
        mode: { ...known.mode },
        physical: { ...physical },
      };
    });
    return {
      ...predicted,
      ...(winter && { snowballAges }),
      possessionId: authority.possessionId,
      ball: balls[0]?.physical ?? { ...authority.ball },
      dodge: {
        ...p,
        subphase: scheduledOpening ? "live" : a.subphase,
        round: a.round,
        openingTeam: a.openingTeam,
        roundWinner: a.roundWinner,
        drawnRounds: a.drawnRounds,
        suddenDeathTicks: a.suddenDeathTicks,
        settleTicks: a.settleTicks,
        balls,
        ball: balls[0]?.mode ?? { ...a.ball },
        possessionTeam: a.possessionTeam,
        possessionDeadline: a.possessionDeadline,
        transferAt: a.transferAt,
        athletes: Object.fromEntries(
          Object.entries(p.athletes).map(([id, athlete]) => {
            const known = a.athletes[id];
            const stagger = Math.max(0, (authorityPlayers.get(id)?.staggerTicks ?? 0) - elapsed);
            const interrupted = winter && snowballImpact(athlete.lives, known.lives, stagger);
            const predictsPack = id === predicted.controlledId &&
              p.round === a.round && p.subphase === a.subphase &&
              known.lives > 0 && known.lives === athlete.lives &&
              known.downUntil <= predicted.tick;
            let packUntil = known.packUntil;
            if (predicted.sportId === "snowball-teams" && predictsPack) {
              packUntil = athlete.packUntil;
              // Inventory is confirmed. Keep the meter full between the predicted
              // completion and the snapshot that actually puts the ball in hand.
              if (!packUntil && p.balls.some(b => b.mode.holderId === id) &&
                  !balls.some(b => b.mode.holderId === id))
                packUntil = predicted.tick;
            }
            return [
              id,
              {
                ...athlete,
                lives: known.lives,
                ...(predicted.sportId === "snowball-teams" && {
                  packUntil,
                  ...(interrupted && { pendingThrow: null, ducking: false }),
                }),
                fireReturnUntil: known.fireReturnUntil,
                downUntil: known.downUntil,
                downHeading: known.downHeading,
              },
            ];
          }),
        ),
      },
      players: predicted.players.map((player) => {
        const known = authorityPlayers.get(player.id)!;
        const local = p.athletes[player.id];
        const confirmed = a.athletes[player.id];
        const outChanged = (local.lives === 0) !== (confirmed.lives === 0);
        const predictedDown = local.downUntil > predicted.tick;
        const confirmedDown = confirmed.downUntil > predicted.tick;
        const stagger = winter ? Math.max(0, known.staggerTicks - elapsed) : known.staggerTicks;
        const immunity = winter ? Math.max(0, known.immunityTicks - elapsed) : known.immunityTicks;
        // Existing crossings continue while the last in-flight shots settle.
        const live = scheduledOpening || authority.phase === "play" &&
          (a.subphase === "live" || a.subphase === "sudden-death" || a.subphase === "settling");
        const crossedThroughHit = winter && player.traverse && confirmed.lives && live;
        const interrupted = winter && snowballImpact(local.lives, confirmed.lives, stagger);
        return {
          ...(winter ? confirmSnowballMotion(player, known, interrupted ? 1 : 0, !!confirmed.lives, live, outChanged) : player),
          ...(interrupted && { charging: false, chargeTicks: 0 }),
          ...(outChanged || predictedDown !== confirmedDown && !crossedThroughHit
            ? { x: known.x, y: known.y }
            : {}),
          immunityTicks: immunity,
          staggerTicks: stagger,
        };
      }),
    };
  }
  if (predicted.guardian && authority.guardian) {
    const a = authority.guardian,
      p = predicted.guardian;
    return {
      ...predicted,
      possessionId: authority.possessionId,
      ball:
        authority.possessionId !== predicted.possessionId
          ? { ...authority.ball }
          : predicted.ball,
      guardian: {
        ...p,
        hp: a.hp,
        maxHp: a.maxHp,
        outcome: a.outcome,
        stage: a.stage,
        transitionTicks: a.transitionTicks,
        orbs: a.orbs.map((known) => {
          const local = p.orbs.find((b) => b.id === known.id);
          return {
            ...known,
            ballToken: known.ballToken && {
              ...known.ballToken,
              ...(known.ballToken.origin
                ? { origin: { ...known.ballToken.origin } }
                : {}),
            },
            ball: {
              ...(local &&
              local.possessionId === known.possessionId &&
              local.ballToken?.id === known.ballToken?.id
                ? local.ball
                : known.ball),
            },
          };
        }),
        descriptor: { ...a.descriptor },
        guardHeading: a.guardHeading,
        guard: a.guard,
        staggerUntil: a.staggerUntil,
        deflectUntil: a.deflectUntil,
        hostileUntil: a.hostileUntil,
        reboundCount: a.reboundCount,
        athletes: Object.fromEntries(
          Object.entries(a.athletes).map(([id, athlete]) => [
            id,
            { ...athlete },
          ]),
        ),
        cover: a.cover.map((c) => ({ ...c })),
        attack: a.attack
          ? {
              ...a.attack,
              timing: { ...a.attack.timing },
              hits: [...a.attack.hits],
              shapes: a.attack.shapes.map((shape) => ({ ...shape })),
            }
          : null,
        projectiles: a.projectiles.map((known) => {
          const local = p.projectiles.find(
            (q) => q.id === known.id && q.attackId === known.attackId,
          );
          return { ...known, ...(local ? { x: local.x, y: local.y } : {}) };
        }),
      },
      players: predicted.players.map((player) => {
        const known = authority.players.find((q) => q.id === player.id)!,
          status = a.athletes[player.id].status;
        const changed = p.athletes[player.id].status !== status;
        return {
          ...player,
          ...(changed ? { x: known.x, y: known.y } : {}),
          immunityTicks: known.immunityTicks,
          staggerTicks: known.staggerTicks,
          ...(status !== "active"
            ? {
                action: null,
                charging: false,
                slideTicks: 0,
                slideRecovery: 0,
                dashTicks: 0,
              }
            : {}),
        };
      }),
    };
  }
  return predicted;
}

/** Runs once on the submitted frame, never while prediction replays. Confirmed
 * contact modes release the hold; an unconfirmed catch/reset cannot rewind an
 * already drawn flight back to an older checkpoint. No trajectory is invented. */
export class DodgeFlightPresentation {
  private scene = "";
  private flights = new Map<
    string,
    {
      key: string;
      physical: NonNullable<Observation["dodge"]>["balls"][number]["physical"];
      vx: number;
      vy: number;
      tick: number;
      snowballAge?: number;
    }
  >();
  reset() {
    this.scene = "";
    this.flights.clear();
  }
  draw(state: Observation, authority?: Observation): Observation {
    if (!state.dodge) {
      this.reset();
      return state;
    }
    const scene = JSON.stringify([
      state.sportId,
      state.phase,
      state.score,
      state.dodge.round,
      state.dodge.subphase,
    ]);
    if (scene !== this.scene) {
      this.flights.clear();
      this.scene = scene;
    }
    let changed = false;
    const snowballAges = { ...state.snowballAges };
    const present = new Set<string>();
    const knownBalls = new Map(authority?.dodge?.balls.map((ball) => [ball.id, ball]));
    const balls = state.dodge.balls.map((ball) => {
      present.add(ball.id);
      if (
        ball.retired ||
        (ball.mode.state !== "hostile-flight" &&
          ball.mode.state !== "friendly-pass")
      ) {
        this.flights.delete(ball.id);
        return ball;
      }
      const key = JSON.stringify([
        ball.mode.state,
        ball.mode.throwId,
        ball.mode.releaseTick,
        ball.mode.holderId,
        ball.mode.fireReturn,
      ]);
      let prior = this.flights.get(ball.id);
      const p = ball.physical;
      // Once authority has reached the held render tick, its corrected path wins.
      // A changed authoritative direction also ends the speculative hold.
      const known = knownBalls.get(ball.id);
      if (
        prior &&
        authority &&
        (authority.tick >= prior.tick ||
          (known &&
            known.mode.throwId === ball.mode.throwId &&
            (known.mode.fireReturn !== ball.mode.fireReturn ||
              known.physical.vx * prior.vx + known.physical.vy * prior.vy < 0 ||
              (state.sportId === "snowball-teams" && !sameSnowballLaunch(known.physical, prior.physical)))))
      )
        prior = undefined;
      if (
        prior?.key === key &&
        (p.x - prior.physical.x) * prior.vx +
          (p.y - prior.physical.y) * prior.vy <
          0
      ) {
        changed = true;
        if (prior.snowballAge !== undefined) snowballAges[`ball:${ball.id}`] = prior.snowballAge;
        return { ...ball, physical: { ...prior.physical } };
      }
      this.flights.set(ball.id, {
        key,
        physical: { ...p },
        vx: prior?.key === key ? prior.vx : p.vx,
        vy: prior?.key === key ? prior.vy : p.vy,
        tick: state.tick,
        snowballAge: state.snowballAges?.[`ball:${ball.id}`],
      });
      return ball;
    });
    for (const id of this.flights.keys()) if (!present.has(id)) this.flights.delete(id);
    return changed
      ? {
          ...state,
          ...(state.snowballAges && { snowballAges }),
          ball: { ...balls[0].physical },
          dodge: { ...state.dodge, balls },
        }
      : state;
  }
}
