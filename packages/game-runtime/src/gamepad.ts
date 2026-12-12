export type GamepadSource = () => ArrayLike<Gamepad | null>;

export interface GamepadTrigger {
  index: number;
  press: number;
  release: number;
}

export interface GamepadFrame {
  slot: number;
  axes: readonly number[];
  held: ReadonlySet<number>;
  previous: ReadonlySet<number>;
}

interface PadIdentity {
  slot: number;
  index: number;
  id: string;
}

interface TrackedPad extends PadIdentity {
  armed: boolean;
  held: ReadonlySet<number>;
}

export interface GamepadLoss {
  slot: number;
  held: ReadonlySet<number>;
}

export interface GamepadPoll {
  frames: GamepadFrame[];
  lost: GamepadLoss[];
  failure?: { error: unknown };
}

const browserGamepads: GamepadSource = () =>
  globalThis.navigator?.getGamepads?.() ?? [];

function samePad(a: PadIdentity, b: PadIdentity) {
  return a.slot === b.slot && a.index === b.index && a.id === b.id;
}

/** Polls standard pads by default. Device loss and failed reads never emit button releases. */
export class StandardGamepadReader {
  private tracked = new Map<number, TrackedPad>();
  private unavailable = false;
  private triggers = new Map<number, GamepadTrigger>();

  constructor(
    private readonly options: {
      source?: GamepadSource;
      selection?: "first" | "slots";
      slots?: number;
      standardOnly?: boolean;
      deadZones?: readonly number[];
      neutralAxis?: number;
      triggers?: readonly GamepadTrigger[];
    } = {},
  ) {
    for (const trigger of options.triggers ?? [])
      this.triggers.set(trigger.index, { ...trigger });
  }

  /** Clear held state while preserving any blocked polling state. */
  suspend() {
    this.tracked.clear();
  }

  /** Deliberately retry a device read, with neutral rearming. */
  reset() {
    this.suspend();
    this.unavailable = false;
  }

  poll(): GamepadPoll {
    if (this.unavailable) return { frames: [], lost: [] };
    try {
      return this.read();
    } catch (error) {
      const lost = [...this.tracked.values()].map(({ slot, held }) => ({
        slot,
        held,
      }));
      this.suspend();
      this.unavailable = true;
      return { frames: [], lost, failure: { error } };
    }
  }

  private read(): GamepadPoll {
    const pads = (this.options.source ?? browserGamepads)();
    if (!pads || !Number.isSafeInteger(pads.length) || pads.length < 0)
      throw new Error("Invalid controller list");
    const candidates = new Map<
      number,
      { identity: PadIdentity; pad: Gamepad }
    >();
    for (
      let slot = 0;
      slot < Math.min(pads.length, this.options.slots ?? pads.length);
      slot++
    ) {
      const pad = pads[slot];
      if (pad == null) continue;
      if (typeof pad.connected !== "boolean")
        throw new Error("Invalid controller connection");
      if (
        !pad.connected ||
        (this.options.standardOnly !== false && pad.mapping !== "standard")
      )
        continue;
      if (
        !Number.isSafeInteger(pad.index) ||
        pad.index < 0 ||
        typeof pad.id !== "string"
      )
        throw new Error("Invalid controller identity");
      candidates.set(slot, {
        identity: { slot, index: pad.index, id: pad.id },
        pad,
      });
    }

    const next = new Map<number, TrackedPad>();
    const lost: GamepadLoss[] = [];
    for (const previous of this.tracked.values()) {
      const candidate = candidates.get(previous.slot);
      if (!candidate || !samePad(previous, candidate.identity))
        lost.push({ slot: previous.slot, held: previous.held });
    }

    const first = this.options.selection === "first";
    const preferredSlot = first
      ? (this.tracked.keys().next().value ?? candidates.keys().next().value)
      : undefined;
    const frames: GamepadFrame[] = [];
    for (const [slot, { identity, pad }] of candidates) {
      if (
        (first && slot !== preferredSlot) ||
        lost.some((loss) => loss.slot === slot)
      )
        continue;
      const previous = this.tracked.get(slot);
      if (!Array.isArray(pad.axes) || !Array.isArray(pad.buttons))
        throw new Error("Invalid controller controls");
      const axes = Array.from(pad.axes, (value) => {
        if (!Number.isFinite(value)) throw new Error("Invalid controller axis");
        return Math.max(-1, Math.min(1, value));
      });
      const held = new Set<number>();
      for (const [index, button] of pad.buttons.entries()) {
        if (
          typeof button?.pressed !== "boolean" ||
          !Number.isFinite(button.value)
        )
          throw new Error("Invalid controller button");
        const trigger = this.triggers.get(index);
        const down = trigger
          ? button.value >=
            (!previous?.armed || previous.held.has(index)
              ? trigger.release
              : trigger.press)
          : button.pressed;
        if (down) held.add(index);
      }

      const neutralAxis = this.options.neutralAxis;
      const armed =
        !!previous?.armed ||
        (held.size === 0 &&
          (neutralAxis === undefined ||
            axes.every((axis) => Math.abs(axis) < neutralAxis)));
      if (!armed) {
        held.clear();
        if (neutralAxis !== undefined) axes.fill(0);
      }
      next.set(slot, { ...identity, armed, held });
      frames.push({
        slot,
        axes: axes.map((value, index) =>
          Math.abs(value) > (this.options.deadZones?.[index] ?? 0) ? value : 0,
        ),
        held,
        previous: previous?.held ?? new Set<number>(),
      });
      if (first) break;
    }
    this.tracked = next;
    return { frames, lost };
  }
}

/** Collapse overlapping physical aliases before deriving one semantic action edge. */
export function gamepadButtonAction(frame: GamepadFrame, ...buttons: number[]) {
  const held = buttons.some((index) => frame.held.has(index));
  const previous = buttons.some((index) => frame.previous.has(index));
  return { held, pressed: held && !previous, released: previous && !held };
}
