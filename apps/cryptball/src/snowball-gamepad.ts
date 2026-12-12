import {
  gamepadButtonAction,
  StandardGamepadReader,
  type GamepadSource,
} from "@onepage/game-runtime/input/gamepad";

const PRIMARY = 0;
const TRIGGER = 7;

/** Standard mapping. Poll on simulation ticks, emitting one edge per action. */
export class SnowballGamepad {
  private failures = 0;
  get readFailures() { return this.failures; }
  private readonly reader: StandardGamepadReader;

  constructor(source?: GamepadSource) {
    this.reader = new StandardGamepadReader({
      source,
      selection: "first",
      deadZones: [.18, .18, .18, .18],
      triggers: [{ index: TRIGGER, press: .55, release: .40 }],
    });
  }

  reset() {
    this.reader.reset();
  }

  suspend() {
    this.reader.suspend();
  }

  sample() {
    const { frames: [frame], lost: [loss], failure } = this.reader.poll();
    if (failure) this.failures++;
    if (loss) return {
      move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, lost: true,
      cancel: loss.held.has(PRIMARY) || loss.held.has(TRIGGER),
      strikeHeld: false, strikePressed: false, strikeReleased: false,
      pack: false, duckHeld: false, slide: false, fake: false,
    };
    if (!frame) return;
    const strike = gamepadButtonAction(frame, PRIMARY, TRIGGER);
    const [moveX = 0, moveY = 0, aimX = 0, aimY = 0] = frame.axes;
    return {
      lost: false, cancel: false,
      move: { x: moveX, y: moveY }, aim: { x: aimX, y: aimY },
      strikeHeld: strike.held, strikePressed: strike.pressed, strikeReleased: strike.released,
      pack: gamepadButtonAction(frame, 2).pressed,
      duckHeld: frame.held.has(4),
      slide: gamepadButtonAction(frame, 5).pressed,
      fake: gamepadButtonAction(frame, 3).pressed,
    };
  }
}
