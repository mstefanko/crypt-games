import type { Lobby } from "../protocol";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { Client, type Room } from "@colyseus/sdk";
let server: ChildProcess,
  endpoint = "",
  output = "",
  BUILD: string,
  PROTOCOL: number;
let rooms: Room[] = [];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(test: () => boolean | Promise<boolean>, timeout = 8000) {
  const end = Date.now() + timeout;
  while (!(await test())) {
    if (Date.now() > end) throw Error(`Timed out: ${output}`);
    await pause(20);
  }
}
async function start(viewersPerCourt = 8) {
  endpoint = "";
  output = "";
  server = spawn(process.execPath, ["dist/cryptball-server/main.mjs"], {
    env: {
      ...process.env,
      PORT: "0",
      CRYPTBALL_FRIENDS_VIEWERS_PER_COURT: String(viewersPerCourt),
      CRYPTBALL_GROUP_SECRET: "persistent-lifecycle-test-secret",
      CRYPTBALL_METRICS_TOKEN: "lifecycle",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout!.on("data", (c) => {
    output += c;
    const m = output.match(/"port":(\d+)/);
    if (m) endpoint = `http://127.0.0.1:${m[1]}`;
  });
  server.stderr!.on("data", (c) => (output += c));
  await until(() => !!endpoint);
}
async function stop() {
  const old = server;
  if (old?.exitCode === null) {
    const done = new Promise((r) => old.once("exit", r));
    old.kill("SIGKILL");
    await done;
  }
  rooms = [];
}
beforeAll(async () => {
  await promisify(execFile)(process.execPath, [
    "apps/cryptball-server/build.mjs",
  ]);
  vi.resetModules();
  ({ BUILD, PROTOCOL } = await import("../protocol"));
  await start();
}, 12000);
afterAll(stop);
async function directory(groupKey?: string, name = "Sam") {
  const client = new Client(endpoint),
    options = {
      build: BUILD,
      protocol: PROTOCOL,
      name,
      ...(groupKey ? { groupKey } : { foundingKey: crypto.randomUUID() }),
    };
  const room = groupKey
    ? await client.joinOrCreate("friends", options)
    : await client.create("friends", options);
  rooms.push(room);
  let state: any;
  room.onMessage("directory", (v) => (state = v));
  room.send("refresh");
  await until(() => !!state);
  return {
    client,
    room,
    get state() {
      return state;
    },
  };
}
async function reserve(
  group: Awaited<ReturnType<typeof directory>>,
  extra: Record<string, unknown> = {},
) {
  const requestId = crypto.randomUUID();
  return await new Promise<any>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("court request timed out")),
      8000,
    );
    group.room.onMessage("court-reservation", (v) => {
      if (v.requestId === requestId) {
        clearTimeout(timer);
        resolve(v.reservation);
      }
    });
    group.room.onMessage("directory-error", (v) => {
      if (v.requestId === requestId) {
        clearTimeout(timer);
        reject(Error(v.message));
      }
    });
    group.room.send("court", {
      requestId,
      sportId: "cryptball",
      intent: "play",
      ...extra,
    });
  });
}
async function join(
  group: Awaited<ReturnType<typeof directory>>,
  extra: Record<string, unknown> = {},
) {
  const room = await group.client.consumeSeatReservation(
    await reserve(group, extra),
  );
  rooms.push(room);
  room.onMessage("snapshot", () => {});
  room.onMessage("lobby", () => {});
  return room;
}
async function metrics() {
  return await (
    await fetch(`${endpoint}/metrics`, {
      headers: { authorization: "Bearer lifecycle" },
    })
  ).json();
}
it.skipIf(process.platform === "win32")(
  "keeps discovery and existing admission available during real event-loop overload, then recovers",
  async () => {
    const host = await directory(),
      court = await join(host),
      second = await directory(host.state.groupKey);
    await join(second, { courtId: court.roomId });
    court.send("start");
    server.kill("SIGSTOP");
    await pause(420);
    server.kill("SIGCONT");
    await until(async () => (await metrics()).simulationOverloaded === true);
    expect((await fetch(`${endpoint}/readyz`)).status).toBe(200);
    const newcomer = await directory(host.state.groupKey);
    expect(newcomer.room.roomId).toBe(host.room.roomId);
    await join(newcomer, { courtId: court.roomId, intent: "watch" });
    const fresh = await directory();
    expect(fresh.state.courts).toHaveLength(0);
    await expect(reserve(fresh, { newCourt: true })).rejects.toThrow(
      /busy|unavailable/i,
    );
    await until(
      async () => (await metrics()).simulationOverloaded === false,
      10000,
    );
    await reserve(fresh, { newCourt: true });
  },
  20000,
);
it.skipIf(process.platform === "win32")(
  "reopens the same signed link across process restart and clears overload when the final court retires",
  async () => {
    const old = await directory(),
      key = old.state.groupKey;
    await stop();
    await start();
    const reopened = await directory(key);
    expect(reopened.state.groupKey).toBe(key);
    expect(reopened.state.courts).toHaveLength(0);
    const court = await join(reopened);
    court.onMessage("interrupted", () => {});
    server.kill("SIGSTOP");
    await pause(1200);
    server.kill("SIGCONT");
    await until(async () => {
      const m = await metrics();
      return m.rooms === 0 && m.simulationOverloaded === false;
    });
    await reserve(reopened, { newCourt: true });
  },
  15000,
);
it.each([["cryptball", 4], ["snowball", 8], ["snowball-teams", 8]] as const)(
  "%s fills %i player seats and eight watcher seats with reconnect and directed departures",
  async (sportId, capacity) => {
  await stop();
  await start();
  const host = await directory(),
    court = await join(host, { sportId }),
    groupKey = host.state.groupKey;
  const players = [court];
  const full = capacity + 8;
  for (let i = 1; i < full; i++) {
    const member = await directory(groupKey);
    const reservation = sportId === "cryptball" ? { courtId: court.roomId, sportId } : { sportId };
    const joined = await join(member, reservation);
    expect(joined.roomId).toBe(court.roomId);
    players.push(joined);
  }
  const extra = await directory(groupKey);
  expect(new Set(extra.state.members.map((m: any) => m.name)).size).toBe(full + 1);
  await until(() => extra.state.courts.some((entry: any) => entry.courtId === court.roomId && entry.capacity === capacity && entry.participants.length === capacity && entry.spectators === 8));
  if (sportId !== "cryptball") {
    const queuePositions = () => extra.state.courts[0].watchers.map((w: { queuePosition?: number }) => w.queuePosition);
    expect(queuePositions()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    players[capacity]!.send("leave-queue");
    await until(() => queuePositions()[0] === undefined);
    expect(queuePositions()).toEqual([undefined, 1, 2, 3, 4, 5, 6, 7]);
    players[capacity]!.send("play-next");
    await until(() => queuePositions()[0] === 8);
  }
  await expect(reserve(extra, { courtId: court.roomId, sportId })).rejects.toThrow();
  const token = players[0]!.reconnectionToken;
  players[0]!.connection.close(4010, "reload");
  await pause(80);
  await expect(reserve(extra, { courtId: court.roomId, sportId })).rejects.toThrow();
  const restored = await host.client.reconnect(token);
  rooms.push(restored);
  restored.onMessage("snapshot", () => {});
  restored.onMessage("lobby", () => {});
  restored.connection.close(4001, "server-directed departure");
  await pause(80);
  const replacement = await join(extra, { courtId: court.roomId, sportId });
  expect(replacement.roomId).toBe(court.roomId);
  await expect(
    host.client.reconnect(restored.reconnectionToken),
  ).rejects.toThrow();
}, 20000);

it("uses preferred sides, seats a queued viewer, and starts balanced four-player Snowball teams", async () => {
  const host = await directory();
  const sportId = "snowball-teams";
  const court = await join(host, { sportId, preferredSide: 1, avatar: { skin: "pilot" } });
  let lobby: Lobby | undefined;
  court.onMessage("lobby", value => { lobby = value; });
  const friend = await directory(host.state.groupKey);
  const options = { sportId, courtId: court.roomId, intent: "watch" };
  await expect(reserve(friend, { ...options, preferredSide: 2 })).rejects.toThrow("Unknown Snowball side");
  const watcher = await join(friend, { ...options, preferredSide: 0, avatar: { skin: "captain" } });
  await until(() => lobby?.spectators?.some(member => member.id === watcher.sessionId) === true);
  expect(lobby!.seats).toEqual([
    expect.objectContaining({ id: court.sessionId, playerId: "player-4", team: 1, skin: "pilot", avatarColor: "foxes" }),
  ]);
  watcher.send("play-next");
  await until(() => lobby?.seats.length === 2);
  expect(lobby!.seats).toContainEqual(
    expect.objectContaining({ id: watcher.sessionId, playerId: "player-0", team: 0, skin: "captain", avatarColor: "rams" }),
  );
  watcher.send("side", { side: 1 });
  await until(() => lobby?.seats.every(seat => seat.team === 1) === true);
  expect(lobby!.seats).toContainEqual(
    expect.objectContaining({ id: watcher.sessionId, playerId: "player-5", skin: "captain", avatarColor: "foxes" }),
  );
  const teamZero = await directory(host.state.groupKey);
  const teamOne = await directory(host.state.groupKey);
  const extra = await join(teamZero, { sportId, courtId: court.roomId, preferredSide: 0 });
  const last = await join(teamOne, { sportId, courtId: court.roomId, preferredSide: 1 });
  for (const member of [court, watcher, extra, last]) member.send("ready");
  await until(() => lobby?.seats.length === 4 && lobby.seats.every(seat => seat.ready));
  court.send("start");
  watcher.send("side", { side: 0 });
  await until(() => lobby?.seats.find(seat => seat.id === watcher.sessionId)?.team === 0);
  expect(lobby!.phase).toBe("waiting");
  expect(lobby!.seats.find(seat => seat.id === watcher.sessionId)?.ready).toBe(false);
  watcher.send("ready");
  await until(() => lobby?.seats.every(seat => seat.ready) === true);
  expect(lobby!.phase).toBe("waiting");
  expect(lobby!.host).toBe(court.sessionId);
  court.send("start");
  await until(() => lobby?.phase === "playing");
  const lineup = lobby!.lineup;
  expect(lineup?.map(entry => entry.participantId).sort()).toEqual([court, watcher, extra, last].map(member => member.sessionId).sort());
  await extra.leave();
  await until(() => lobby?.seats.length === 3);
  expect(lobby!.lineup).toEqual(lineup);

  const late = await join(await directory(host.state.groupKey), { sportId });
  expect(late.roomId).toBe(court.roomId);
  await until(() => lobby?.queue?.includes(late.sessionId) === true);
  expect(lobby!.lineup).toEqual(lineup);

  const newCourt = await join(await directory(host.state.groupKey), { sportId, courtId: court.roomId, newCourt: true });
  expect(newCourt.roomId).not.toBe(court.roomId);
  const waiting = await join(await directory(host.state.groupKey), { sportId });
  expect(waiting.roomId).toBe(newCourt.roomId);
});

it("rejects superseded transfers and tickets issued to members who explicitly left", async () => {
  const member = await directory(),
    source = await join(member);
  let sourceLeft = false;
  source.onLeave(() => (sourceLeft = true));
  const stale = await reserve(member, { newCourt: true }),
    latest = await reserve(member, { newCourt: true });
  await expect(member.client.consumeSeatReservation(stale)).rejects.toThrow();
  expect(sourceLeft).toBe(false);
  const destination = await member.client.consumeSeatReservation(latest);
  rooms.push(destination);
  destination.onMessage("snapshot", () => {});
  destination.onMessage("lobby", () => {});
  await until(() => sourceLeft);
  let destinationLeft = false;
  destination.onLeave(() => (destinationLeft = true));
  const abandoned = await reserve(member, { newCourt: true });
  await member.room.leave();
  await expect(
    member.client.consumeSeatReservation(abandoned),
  ).rejects.toThrow();
  expect(destinationLeft).toBe(false);
});

it("can roll out the directory and manual starts with viewing disabled", async () => {
  await stop();
  await start(0);
  const mike = await directory(),
    jeff = await directory(mike.state.groupKey);
  const a = await join(mike);
  const b = await join(jeff, { courtId: a.roomId });
  expect(b.roomId).toBe(a.roomId);
  await until(() =>
    mike.state.courts.some(
      (c: { watcherCapacity: number }) => c.watcherCapacity === 0,
    ),
  );
  const viewer = await directory(mike.state.groupKey);
  await expect(
    join(viewer, { courtId: a.roomId, intent: "watch" }),
  ).rejects.toThrow();
  let started = false;
  a.onMessage("lobby", (lobby: { phase: string }) => {
    if (lobby.phase === "countdown") started = true;
  });
  a.send("start");
  await until(() => started);
});
