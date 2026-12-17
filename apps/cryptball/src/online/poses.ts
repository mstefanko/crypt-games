import type { Observation, Ball } from "../contract";

export type EntityPose = {
  id: string;
  generation: readonly (string | number | boolean | null | undefined)[];
  x: number;
  y: number;
  z: number;
  owner?: string | null;
  /** Fixed-coordinate displacement per 60 Hz simulation tick. */
  speed: number;
  heading?: number;
  snowballAge?: number;
  traversing?: boolean;
};
/** Generations contain only primitive lifecycle markers; compare without serializing. */
export function sameGeneration(a: EntityPose, b: EntityPose): boolean {
  if (a.generation.length !== b.generation.length) return false;
  for (let i = 0; i < a.generation.length; i++)
    if (a.generation[i] !== b.generation[i]) return false;
  return true;
}
export type PoseFrame = {
  tick: number;
  key: string;
  entities: Map<string, EntityPose>;
};
export const snowballPoseId = (shot: { ownerId: string; sequence: number }) =>
  `snowball:${shot.ownerId}:${shot.sequence}`;

const sceneKey = (s: Observation) =>
  JSON.stringify([
    s.sportId,
    s.phase,
    s.score,
    s.volley?.rally,
    s.hockey?.faceoffLead,
    s.dodge?.round,
    s.dodge?.subphase,
    s.guardian?.stage,
    s.guardian?.outcome,
    s.snowball?.activeIds,
    s.snowball?.winnerId,
    ...(s.snowballConcealment ? [s.controlledId] : []),
  ]);
/** Stable transport IDs, plus lifecycle/contact markers. No simulation objects are retained. */
export function extractPoses(s: Observation): PoseFrame {
  const entities = new Map<string, EntityPose>();
  const add = (
    id: string,
    value: {
      x: number;
      y: number;
      z?: number;
      vx?: number;
      vy?: number;
      vz?: number;
      heading?: number;
      snowballAge?: number;
      traverse?: Observation["players"][number]["traverse"];
    },
    generation: EntityPose["generation"],
    owner?: string | null,
  ) =>
    entities.set(id, {
      id,
      x: value.x,
      y: value.y,
      z: value.z ?? 0,
      generation,
      owner,
      speed: Math.hypot(value.vx ?? 0, value.vy ?? 0, value.vz ?? 0) / 60,
      heading: value.heading,
      snowballAge: value.snowballAge,
      ...(value.traverse && { traversing: true }),
    });
  for (const p of s.players) {
    const generation: EntityPose["generation"][number][] = [
      s.dodge?.athletes[p.id]?.lives === 0,
      (s.dodge?.athletes[p.id]?.downUntil ?? 0) > s.tick,
      s.guardian?.athletes[p.id]?.status,
      s.snowball?.athletes[p.id]?.eliminatedTick,
    ];
    if (p.traverse) generation.push(p.traverse.id, p.traverse.startY, p.slideHeading, p.slideReady, p.x);
    add(`player:${p.id}`, p, generation);
  }
  const ball = (
    id: string,
    b: Ball & { snowballAge?: number },
    markers: EntityPose["generation"],
    owner?: string | null,
  ) =>
    add(
      id,
      b,
      [
        ...markers,
        b.lastTouch,
        b.passTick,
        b.powerActionKey,
        Math.sign(b.vx),
        Math.sign(b.vy),
        Math.sign(b.vz),
      ],
      owner,
    );
  if (s.snowball) {
    for (const shot of s.snowball.shots) {
      const id = snowballPoseId(shot);
      add(id, { ...shot, vx: shot.vx * 60, vy: shot.vy * 60, snowballAge: s.snowballAges?.[id] ?? s.tick - shot.spawnTick }, [shot.spawnTick]);
    }
  } else if (s.dodge)
    for (const b of s.dodge.balls)
      ball(
        `ball:${b.id}`,
        s.sportId === "snowball-teams" && b.mode.state === "hostile-flight"
          ? { ...b.physical, snowballAge: s.snowballAges?.[`ball:${b.id}`] ?? s.tick - b.mode.releaseTick }
          : b.physical,
        [
          b.retired,
          b.mode.state,
          b.mode.throwId,
          b.mode.holderId,
          b.mode.fireReturn,
        ],
        b.mode.holderId,
      );
  else if (s.guardian) {
    for (const orb of s.guardian.orbs)
      ball(
        `ball:${orb.id}`,
        orb.ball,
        [
          orb.possessionId,
          orb.ballToken?.id,
          orb.ballResetTicks > 0,
          orb.reboundCount,
        ],
        orb.possessionId,
      );
    add("guardian:boss", s.guardian.descriptor, [
      s.guardian.stage,
      s.guardian.outcome,
    ]);
    for (const p of s.guardian.projectiles)
      add(`projectile:${p.id}`, p, [p.attackId]);
  } else {
    // Volley attaches the waiting serve to the first athlete on the serving
    // team in stepVolley. Keep that ball attached to the rendered server too.
    const owner = s.volley?.serving
      ? s.players.find((p) => p.team === s.volley!.serveTeam)?.id
      : s.possessionId;
    ball(
      "ball:primary",
      s.ball,
      [s.possessionId, s.volley?.serving, s.volley?.serveTeam],
      owner,
    );
  }
  return { tick: s.tick, key: sceneKey(s), entities };
}
export function interpolatedSnowballAge(previous: EntityPose, next: EntityPose, fraction: number) {
  return previous.snowballAge !== undefined && next.snowballAge !== undefined
    ? previous.snowballAge + (next.snowballAge - previous.snowballAge) * fraction
    : next.snowballAge;
}

/** Copy only modified drawing branches. Authoritative resources and timing are untouched. */
export function applyPoses(
  s: Observation,
  poses: Map<string, EntityPose>,
): Observation {
  const players = s.players.map((p) => {
    const v = poses.get(`player:${p.id}`);
    return v ? { ...p, x: v.x, y: v.y } : p;
  });
  const physical = (id: string, b: Ball): Ball => {
    const v = poses.get(id);
    if (!v) return b;
    const holder = v.owner && players.find((p) => p.id === v.owner),
      original = v.owner && s.players.find((p) => p.id === v.owner);
    return {
      ...b,
      x: holder && original ? b.x + holder.x - original.x : v.x,
      y: holder && original ? b.y + holder.y - original.y : v.y,
      z: v.snowballAge === undefined ? v.z : b.z,
    };
  };
  const dodge = s.dodge && {
    ...s.dodge,
    balls: s.dodge.balls.map((b) => ({
      ...b,
      physical: physical(`ball:${b.id}`, b.physical),
    })),
  };
  const guardian = s.guardian && {
    ...s.guardian,
    orbs: s.guardian.orbs.map((o) => ({
      ...o,
      ball: physical(`ball:${o.id}`, o.ball),
    })),
    descriptor: {
      ...s.guardian.descriptor,
      ...(() => {
        const v = poses.get("guardian:boss");
        return v ? { x: v.x, y: v.y } : {};
      })(),
    },
    projectiles: s.guardian.projectiles.map((p) => {
      const v = poses.get(`projectile:${p.id}`);
      return v ? { ...p, x: v.x, y: v.y } : p;
    }),
  };
  const ball =
    dodge?.balls[0]?.physical ??
    guardian?.orbs.find((o) => o.id === guardian.activeOrbId)?.ball ??
    physical("ball:primary", s.ball);
  const snowball = s.snowball && {
    ...s.snowball,
    shots: s.snowball.shots.map((shot) => {
      const pose = poses.get(snowballPoseId(shot));
      return pose && pose.generation[0] === shot.spawnTick
        ? { ...shot, x: pose.x, y: pose.y }
        : shot;
    }),
  };
  const snowballAges = s.snowball || s.sportId === "snowball-teams"
    ? Object.fromEntries([...poses].flatMap(([id, pose]) => pose.snowballAge === undefined ? [] : [[id, pose.snowballAge]]))
    : undefined;
  return { ...s, players, ball, dodge, guardian, snowball, ...(snowballAges && { snowballAges }) };
}
