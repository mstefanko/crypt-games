import { CryptballPresenter } from "../src/presenter";
import type { Observation } from "../src/contract";
import { BUILD, PROTOCOL } from "../protocol";
import { CHECKPOINT_VERSION } from "../sim/contract";
import { localSession } from "./snowball-trial-selection-session";

declare global {
  var __snowballTrialObservation: Pick<Observation, "snowballMap" | "sportId" | "mode" | "phase" | "tick" | "controlledId"> & {
    snowballConcealment: boolean;
    build: string;
    protocol: number;
    checkpointVersion: number;
    revision: string;
    seed: number | undefined;
    sequence: number | undefined;
    roster: Pick<Observation["players"][number], "id" | "team">[];
  };
}

const render = CryptballPresenter.prototype.render;
CryptballPresenter.prototype.render = function (...args) {
  const { snowballMap, snowballConcealment, sportId, mode, phase, tick, controlledId, players } = args[0];
  globalThis.__snowballTrialObservation = {
    snowballMap, snowballConcealment: !!snowballConcealment, sportId, mode, phase, tick, controlledId, build: BUILD, protocol: PROTOCOL,
    checkpointVersion: CHECKPOINT_VERSION, revision: import.meta.env.VITE_CRYPTBALL_REVISION,
    seed: localSession?.seed, sequence: localSession?.sequence,
    roster: players.map(({ id, team }) => ({ id, team })),
  };
  return render.apply(this, args);
};

void import("../src/main");
