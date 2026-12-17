import {
  gamepadButtonAction,
  StandardGamepadReader,
  type GamepadSource,
} from "@onepage/game-runtime/input/gamepad";

const PRIMARY = 0;
const START = 9;
const LEFT_STICK = 10;
const LEFT_TRIGGER = 6;
const RIGHT_TRIGGER = 7;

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
      triggers: [LEFT_TRIGGER, RIGHT_TRIGGER].map(index => ({ index, press: .55, release: .40 })),
    });
  }

  reset() {
    this.reader.reset();
  }

  suspend() {
    this.reader.suspend();
  }

  private poll() {
    const result = this.reader.poll();
    if (result.failure) this.failures++;
    return result;
  }

  private nextMenuRepeat = 0;

  sampleMenu(repeatSlider = false) {
    const { frames: [frame] } = this.poll();
    if (!frame) return;
    const left = gamepadButtonAction(frame, 14), right = gamepadButtonAction(frame, 15);
    const now = performance.now();
    const repeat = repeatSlider && this.nextMenuRepeat > 0 && now >= this.nextMenuRepeat;
    if (!repeatSlider || (!left.held && !right.held)) this.nextMenuRepeat = 0;
    else if (left.pressed || right.pressed) this.nextMenuRepeat = now + 350;
    else if (repeat) this.nextMenuRepeat = now + 60;
    return {
      back: gamepadButtonAction(frame, 1, START).pressed,
      select: gamepadButtonAction(frame, PRIMARY).pressed,
      previous: gamepadButtonAction(frame, 12).pressed,
      next: gamepadButtonAction(frame, 13).pressed,
      left: left.pressed || repeat && left.held,
      right: right.pressed || repeat && right.held,
    };
  }

  sample() {
    const { frames: [frame], lost: [loss] } = this.poll();
    if (loss) return {
      move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, lost: true,
      cancel: loss.held.has(PRIMARY) || loss.held.has(RIGHT_TRIGGER), pause: false,
      strikeHeld: false, strikePressed: false, strikeReleased: false,
      pack: false, duckHeld: false, sprintHeld: false, slide: false, skid: false, jump: false, fake: false,
    };
    if (!frame) return;
    const strike = gamepadButtonAction(frame, PRIMARY, RIGHT_TRIGGER);
    const [moveX = 0, moveY = 0, aimX = 0, aimY = 0] = frame.axes;
    return {
      lost: false, cancel: false, pause: gamepadButtonAction(frame, START).pressed,
      move: { x: moveX, y: moveY }, aim: { x: aimX, y: aimY },
      strikeHeld: strike.held, strikePressed: strike.pressed, strikeReleased: strike.released,
      pack: gamepadButtonAction(frame, 2).pressed,
      duckHeld: frame.held.has(4),
      sprintHeld: frame.held.has(LEFT_STICK),
      slide: gamepadButtonAction(frame, 5).pressed,
      skid: gamepadButtonAction(frame, LEFT_TRIGGER).pressed,
      jump: gamepadButtonAction(frame, 1).pressed,
      fake: gamepadButtonAction(frame, 3).pressed,
    };
  }
}
