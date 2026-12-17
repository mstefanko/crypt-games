import { createCryptballSession as create } from "../sim/session";

export let localSession: { seed: number; sequence: number } | undefined;

declare global {
  var __finishSnowballTrial: (() => void) | undefined;
}

export function createCryptballSession(options: Parameters<typeof create>[0]) {
  const session = create(options);
  // Title and local play specify a seed. Online asset prewarm has its own session.
  if (options?.seed === undefined) return session;
  localSession = { seed: options.seed, sequence: (localSession?.sequence ?? 0) + 1 };
  globalThis.__finishSnowballTrial = () => {
    if (session.getPhase() !== "play") throw Error("Royale must be in play");
    const checkpoint = session.capture();
    if (!checkpoint.state.snowball) throw Error("The finish fixture requires Royale");
    // Advance the real simulation through its final clock tick on the next host step.
    checkpoint.state.snowball.clock = checkpoint.state.remainingTicks = 1;
    session.restore(checkpoint);
  };
  return session;
}
