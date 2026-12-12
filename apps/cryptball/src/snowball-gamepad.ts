const PRIMARY = 0;
const TRIGGER = 7;
const TRIGGER_PRESS = 0.55;
const TRIGGER_RELEASE = 0.40;

/** Standard mapping. Poll on simulation ticks, emitting one edge per action. */
export class SnowballGamepad {
  private previous = new Set<number>();
  private armed = false;
  private identity?: string;
  private unavailable = false;

  reset() {
    this.unavailable = false;
    this.armed = false;
    this.previous.clear();
    this.identity = undefined;
  }

  private loseDevice() {
    const lost = this.identity !== undefined;
    const cancel = this.previous.has(PRIMARY) || this.previous.has(TRIGGER);
    this.reset();
    if (!lost) return;
    return {
      move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, lost, cancel,
      strikeHeld: false, strikePressed: false, strikeReleased: false,
      pack: false, duckHeld: false, slide: false, fake: false,
    };
  }

  sample() {
    if (this.unavailable) return;
    let pads: (Gamepad | null)[];
    try {
      pads = Array.from(navigator.getGamepads?.() ?? []);
    } catch {
      const loss = this.loseDevice();
      this.unavailable = true;
      return loss;
    }
    const standard = pads.filter((p): p is Gamepad => !!p?.connected && p.mapping === "standard");
    const identity = (p: Gamepad) => JSON.stringify([p.index, p.id]);
    const pad = standard.find(p => identity(p) === this.identity) ?? standard[0];
    if (!pad || (this.identity !== undefined && identity(pad) !== this.identity)) {
      return this.loseDevice();
    }
    this.identity = identity(pad);
    const down = new Set(pad.buttons.flatMap((button, index) => index !== TRIGGER && button.pressed ? [index] : []));
    const trigger = pad.buttons[TRIGGER]?.value ?? 0;
    if (trigger >= (this.previous.has(TRIGGER) || !this.armed ? TRIGGER_RELEASE : TRIGGER_PRESS)) down.add(TRIGGER);
    // Suspended buttons must go neutral before an action, but the sticks
    // continue to work while a trigger or shoulder button is held.
    if (!this.armed && down.size) down.clear();
    else this.armed = true;
    const previousPrimary = this.previous.has(PRIMARY) || this.previous.has(TRIGGER);
    const strikeHeld = down.has(PRIMARY) || down.has(TRIGGER);
    const pressed = (index: number) => down.has(index) && !this.previous.has(index);
    const axis = (index: number) => Math.abs(pad.axes[index] ?? 0) > .18 ? pad.axes[index] : 0;
    const input = {
      lost: false,
      cancel: false,
      move: { x: axis(0), y: axis(1) }, aim: { x: axis(2), y: axis(3) },
      strikeHeld, strikePressed: strikeHeld && !previousPrimary, strikeReleased: previousPrimary && !strikeHeld,
      pack: pressed(2), duckHeld: down.has(4), slide: pressed(5), fake: pressed(3),
    };
    this.previous = down;
    return input;
  }
}
