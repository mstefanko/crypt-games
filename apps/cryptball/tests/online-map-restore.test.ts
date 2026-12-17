import { afterEach, expect, it, vi } from "vitest";
import { MatchAuthority } from "../../cryptball-server/src/model";
import { encodeSnapshot } from "../protocol";
import { createOnlineSession } from "../src/online/session";

const transport = vi.hoisted(() => ({
  handlers: new Map<string, (value: unknown) => void>(),
}));

vi.mock("@colyseus/sdk", () => ({
  Client: class {
    async joinById() {
      return {
        roomId: "room",
        sessionId: "p0",
        reconnectionToken: "room:token",
        reconnection: {},
        onMessage: (type: string, receive: (value: unknown) => void) => transport.handlers.set(type, receive),
        onDrop: () => {},
        onReconnect: () => {},
        onLeave: () => {},
        onError: () => {},
        send: () => {},
        leave: async () => {},
      };
    }
  },
}));

afterEach(() => {
  transport.handlers.clear();
  vi.unstubAllGlobals();
});

it.each([
  ["snowball", "cryptball"],
  ["snowball-teams", "crypt-dodge"],
  ["cryptball", "snowball"],
  ["crypt-dodge", "snowball-teams"],
] as const)("hydrates a %s client from a joined %s court", async (initialSport, roomSport) => {
  vi.stubGlobal("sessionStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
  const authority = new MatchAuthority("room", true, roomSport);
  authority.join("p0", "Player");
  const onError = vi.fn();
  const client = createOnlineSession({ endpoint: "ws://test", sportId: initialSport, onError });
  expect(client.rawObserve().sportId).toBe(initialSport);

  await client.connect("join", "room");
  transport.handlers.get("lobby")!(authority.lobby());
  transport.handlers.get("snapshot")!(encodeSnapshot(authority.snapshot("p0", [])));

  expect(onError).not.toHaveBeenCalled();
  expect(client.status).toBe("joined");
  expect(client.rawObserve().sportId).toBe(roomSport);
  expect(client.rawObserve().snowballMap).toEqual(authority.session.observe().snowballMap);
  await client.leave();
});
