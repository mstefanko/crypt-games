import { expect, it } from "vitest";

it("rejects malformed Settlement presentation restores before mutation", async () => {
  const { SettlementPresenter } = await import("./settlement-presenter");
  const { SettlementSession } = await import(
    "@onepage/game-simulation/settlement-session"
  );
  const { winterContent } = await import(
    "../../../../apps/audio-arcade/src/games/winter/content"
  );
  const presenter = new SettlementPresenter(
    new SettlementSession(winterContent, 17),
  );
  const before = presenter.snapshot();
  for (const invalid of [
    { ...before, zoom: NaN },
    { ...before, zoom: 5 },
    { ...before, panX: Infinity },
    {
      ...before,
      ghostSpring: {
        ...before.ghostSpring,
        target: { ...before.ghostSpring.target, x: NaN },
      },
    },
    {
      ...before,
      queue: {
        ...before.queue,
        pending: [{ id: "bad", time: NaN, started: false }],
      },
    },
  ]) {
    expect(() => presenter.restore(invalid)).toThrow();
    expect(presenter.snapshot()).toEqual(before);
  }
  expect(() => presenter.restore(structuredClone(before))).not.toThrow();
  expect(presenter.snapshot()).toEqual(before);
  for (const zoom of [0.5, 2]) {
    const authored = new SettlementPresenter(
      new SettlementSession(winterContent, 17),
      {
        manifestUrl: "test-manifest",
        initialCamera: { x: 123, y: -45, zoom },
        buildings: {},
      },
    );
    const saved = authored.snapshot();
    expect(saved).toMatchObject({ panX: 123, panY: -45, zoom });
    authored.restore(structuredClone(saved));
    expect(authored.snapshot()).toEqual(saved);
  }
});
