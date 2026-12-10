/** Standard mapping. Poll on simulation ticks, emitting one edge per press. */
export class SnowballGamepad {
  private previous = new Set<number>();
  private armed = false;
  private index?: number;
  reset() {
    this.armed = false;
    this.previous.clear();
    this.index = undefined;
  }
  sample() {
    const pad = Array.from(navigator.getGamepads?.() ?? []).find(p => p?.connected && p.mapping === "standard");
    const disconnected = !pad || (this.index !== undefined && pad.index !== this.index);
    if (disconnected) {
      const cancel = this.previous.has(0);
      this.reset();
      if (!cancel) return;
      return {
        move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, cancel: true,
        strikeHeld: false, strikePressed: false, strikeReleased: false,
        pack: false, dash: false, duckHeld: false, slide: false,
      };
    }
    this.index = pad.index;
    const down = new Set(pad.buttons.flatMap((button, index) => button.pressed ? [index] : []));
    if (!this.armed && down.size) return;
    this.armed = true;
    const pressed = (index: number) => down.has(index) && !this.previous.has(index);
    const axis = (index: number) => Math.abs(pad.axes[index] ?? 0) > .18 ? pad.axes[index] : 0;
    const input = {
      cancel: false,
      move: { x: axis(0), y: axis(1) }, aim: { x: axis(2), y: axis(3) },
      strikeHeld: down.has(0), strikePressed: pressed(0), strikeReleased: this.previous.has(0) && !down.has(0),
      pack: pressed(2), dash: pressed(5), duckHeld: down.has(4), slide: pressed(4),
    };
    this.previous = down;
    return input;
  }
}
