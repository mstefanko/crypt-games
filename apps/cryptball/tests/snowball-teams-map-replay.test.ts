import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { getSnowballMap } from "../sim/modes/snowball/maps";
import { createCryptballSession } from "../sim/session";

const cases = [
  { size: "2v2", seats: [1, 3, 5, 7], events: 134, digest: "eef6a93c78432899e304670dc7040ce3ae45407c5957d425f8fbee34d1a48a15" },
  { size: "3v3", seats: [0, 2, 3, 4, 6, 7], events: 190, digest: "35a6ac66da7ac7a4735e9c492dce6b798fb78ac575fd11cdfa7e201a76b0b3ca" },
  { size: "4v4", seats: [0, 1, 2, 3, 4, 5, 6, 7], events: 283, digest: "101099e5643ab895f88b5ca9d45f1ca661213ef73626d121e1935fbbdbe4e5d0" },
  { size: "bots", seats: undefined, events: 248, digest: "1f6295abb976dbebc91112e13855a7ee33ee9a9f592b504c47c8d02ed5288816" },
];

const scriptedAlternates = [
  { map: "expanded-yard", size: "sparse 2v2", seats: [1, 3, 5, 7], events: 134, digest: "9ca288f51077c88d301f711a1630d566e212854c54ce5440a392bbeca276d743" },
  { map: "expanded-yard", size: "sparse 3v3", seats: [0, 2, 3, 4, 6, 7], events: 204, digest: "72d3ebd0e1bb57c680fdc51340c6697c9b639c24ea0be90b2824da0867f34251" },
  { map: "expanded-yard", size: "full 4v4", seats: [0, 1, 2, 3, 4, 5, 6, 7], events: 280, digest: "96c39c09a293d2041c6e15cf3f58f22fc7466fcff5a08b1e114967bfd7c765b6" },
  { map: "c-lite", size: "sparse 2v2", seats: [1, 3, 5, 7], events: 130, digest: "d20ab1bc2ae45f14b760e49cfeed653866fb67b5edd2e514c91be841d4235703" },
  { map: "c-lite", size: "sparse 3v3", seats: [0, 2, 3, 4, 6, 7], events: 214, digest: "a369155fc2756601c37cf5c1ed21471e59472a65ea18f1e52fbc0274b38be664" },
  { map: "c-lite", size: "full 4v4", seats: [0, 1, 2, 3, 4, 5, 6, 7], events: 278, digest: "4a8f4cec0aa50aba56c46edb1c153b518336535dafa5988c93714b8b930f9748" },
] as const;

// The Yard tapes were frozen on the reviewed MST-204 checkout before migrating Teams.
it.each([...cases.map(replay => ({ ...replay, map: "yard" as const })), ...scriptedAlternates])(
  "preserves the $map $size replay checkpoints, RNG and ordered events", ({ map, seats, events, digest }) => {
    const snowballActiveIds = seats?.map(seat => `player-${seat}`);
    const session = createCryptballSession({
      sportId: "snowball-teams", seed: 205, snowballActiveIds, snowballMap: map === "yard" ? undefined : getSnowballMap(map),
    });
    session.setParticipants(snowballActiveIds
      ? session.observe().players.map(p => ({ id: p.id, playerId: p.id, team: p.team }))
      : []);
    const hash = createHash("sha256");
    let count = 0;
    for (let tick = 0; tick <= 960; tick++) {
      // Full checkpoints include RNG streams. Hash each tick's event batch in order.
      if (tick % 120 === 0) hash.update(JSON.stringify(session.capture()) + "\n");
      if (tick === 960) break;
      const phase = tick % 120;
      const commands = Object.fromEntries((snowballActiveIds ?? []).map(id => {
        const left = Number(id.slice(7)) < 4;
        return [id, {
          moveX: phase < 72 ? (left ? 1 : -1) : 0,
          moveY: phase < 72 && Number(id.slice(7)) % 2 ? 0.6 : 0,
          aim: left ? 0 : 128,
          slide: phase === 20,
          pack: phase === 100,
          strikePressed: phase === 72,
          strikeHeld: phase >= 72 && phase < 89,
          strikeReleased: phase === 89,
        }];
      }));
      session.stepParticipants(commands);
      const batch = session.drainEvents();
      count += batch.length;
      hash.update(JSON.stringify(batch) + "\n");
    }
    expect({ events: count, digest: hash.digest("hex") }).toEqual({ events, digest });
  },
);

const botCases = [
  { map: "yard", digest: "ddd51f8b46eb1417833d50b295433dda6f7821e46227ca21784602361dc0248b" },
  { map: "expanded-yard", digest: "61f6c3b73f633cd89f2006efbd97bde52e08ec2479cac972312782d36ec090f2" },
  { map: "c-lite", digest: "bfdf5d8e2665e6ed31d8771494c1880e89ea67f068a4491ec86fb2670285fb1d" },
] as const;

it.each(botCases)("finishes a seeded all-bot round on $map within 3600 ticks", ({ map, digest }) => {
  const session = createCryptballSession({ sportId: "snowball-teams", snowballMap: getSnowballMap(map), seed: 7 });
  session.setParticipants([]);
  const hash = createHash("sha256");
  let throws = 0;
  for (let tick = 0; tick < 3600; tick++) {
    if (tick % 120 === 0) hash.update(JSON.stringify(session.capture()) + "\n");
    session.stepParticipants();
    const batch = session.drainEvents();
    hash.update(JSON.stringify(batch) + "\n");
    throws += batch.filter(event => event.type === "dodge-throw").length;
    if (batch.some(event => event.type === "dodge-round-end")) {
      hash.update(JSON.stringify(session.capture()) + "\n");
      expect(throws).toBeGreaterThan(0);
      expect(hash.digest("hex")).toBe(digest);
      return;
    }
  }
  expect.fail(`${map} round did not finish within 3600 ticks (${throws} throws)`);
});
