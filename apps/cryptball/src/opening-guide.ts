import { isSnowballSport, SPORTS } from "../sim/sports-spec";
import type { SnowballSkin } from "../protocol";
import { SNOWBALL_UNIFORMS, type SnowballColor } from "../sim/snowball-colors";
import type { SportId } from "./contract";

type Device = "keyboard" | "gamepad" | "touch";
type Hint = readonly [action: string, ...keys: string[]];
type Identity = {
  label: string;
  color: string;
  portrait?: { skin: SnowballSkin; uniform: SnowballColor };
};

function keyboardHints(sport: SportId): Hint[] {
  const move: Hint = ["Move", "WASD", "↑←↓→"];
  if (isSnowballSport(sport))
    return [move, ["Pack standing still", "E"],
      [sport === "snowball" ? "Hold / release to throw" : "Tap / charge throw", "J", "Left click"],
      ["Crouch behind cover", "C"], ["Dive", "Space"]];
  if (sport === "crypt-dodge")
    return [move, ["Catch / hold to throw", "J", "Left click"], ["Pass", "K"], ["Dive", "Shift"]];
  const { strike, pass, slide } = SPORTS[sport].controls;
  return [move, [strike, "J", "Left click"], [pass, "K"], [slide, "Shift"]];
}

function gamepadHints(sport: SportId): Hint[] {
  return [
    ["Move / aim", "L stick", "R stick"], ["Pack standing still", "X"],
    sport === "snowball" ? ["Hold / release to throw", "A"] : ["Tap / charge throw", "A"],
    ["Crouch behind cover", "LB"], ["Dive", "RB"],
  ];
}

const touchActions: Record<SportId, readonly [tap: string, hold: string, extra: Hint]> = {
  cryptball: ["Pass / slide", "Shoot", ["Slide", "Flick"]],
  cryptkick: ["Pass / tackle", "Shoot", ["Slide tackle", "Flick"]],
  cryptcheck: ["Pass / poke", "Shoot", ["Body-check", "Flick"]],
  "rift-volley": ["Serve / set / dig", "Attack", ["Dig", "Flick"]],
  "crypt-dodge": ["Catch / pass", "Throw", ["Dive", "Flick"]],
  "crypt-guardian": ["Evade / pass", "Catch / throw", ["Revive downed ally", "Hold nearby"]],
  snowball: ["Pack standing still", "Release to throw", ["Hold behind cover", "Duck"]],
  "snowball-teams": ["Pack / quick-throw", "Charge throw", ["Hold behind cover", "Duck"]],
};

function touchHints(sport: SportId, leftHanded: boolean): Hint[] {
  const [tap, hold, extra] = touchActions[sport];
  return [
    ["Drag to move", leftHanded ? "Right half" : "Left half"],
    [tap, leftHanded ? "Left half" : "Right half", "Tap"],
    [hold, "Hold / release"], extra,
    ...(isSnowballSport(sport) ? [["Dive", "Dive button"] as const] : []),
  ];
}

type Side = "left" | "right";
type Edges = Pick<DOMRectReadOnly, "left" | "right" | "top" | "bottom">;
type CourtPoint = { x: number; y: number; scale: number };
type Placement = {
  center: number;
  countdown: Edges;
  guide: Edges;
  preferredSide: Side;
};

export function openingPlacement(point: CourtPoint, placement: Placement) {
  const xPadding = 20 * point.scale;
  const intersects = (rect: Edges) =>
    point.x + xPadding > rect.left && point.x - xPadding < rect.right &&
    point.y + 12 * point.scale > rect.top && point.y - 41 * point.scale - 25 < rect.bottom;
  const farSide = point.x < placement.center ? "right" : "left";
  return {
    countdown: intersects(placement.countdown) ? farSide : "center",
    guide: intersects(placement.guide) ? farSide : placement.preferredSide,
  };
}

export function createOpeningGuide(game: HTMLElement, status: HTMLElement) {
  const countdown = document.createElement("div");
  countdown.id = "opening-countdown";
  countdown.hidden = true;
  countdown.setAttribute("role", "timer");
  const digit = document.createElement("span");
  digit.setAttribute("aria-hidden", "true");
  countdown.append(digit);
  status.append(countdown);

  const controls = document.createElement("aside");
  controls.id = "opening-controls";
  controls.setAttribute("aria-label", "Opening controls");
  controls.hidden = true;
  const heading = document.createElement("strong");
  const image = document.createElement("img");
  image.alt = "";
  image.draggable = false;
  const hints = document.createElement("ul");
  controls.append(image, heading, hints);
  const marker = document.createElement("span");
  marker.id = "opening-you";
  marker.textContent = "You";
  marker.setAttribute("aria-hidden", "true");
  marker.hidden = true;
  game.append(controls, marker);
  let guideKey = "";
  let lastDigit = 0;
  let preferredSide: Side = "right";
  let measured: (Placement & { bounds: DOMRect }) | undefined;
  let markerX: number | undefined, markerY: number | undefined;

  function update(remaining: number, sport: SportId, device: Device, leftHanded: boolean, identity?: Identity) {
    const value = Math.ceil(remaining / 60);
    const active = value > 0;
    if (active !== (lastDigit > 0)) {
      game.dataset.opening = String(active);
      countdown.hidden = !active;
      measured = undefined;
      status.dataset.openingSide = "center";
      controls.dataset.side = leftHanded ? "left" : "right";
    }
    const hidePlayerGuide = !active || !identity;
    if (controls.hidden !== hidePlayerGuide) {
      controls.hidden = marker.hidden = hidePlayerGuide;
      measured = undefined;
    }
    if (value !== lastDigit) {
      digit.textContent = active ? String(value) : "";
      countdown.setAttribute("aria-label", `Match starts in ${value} ${value === 1 ? "second" : "seconds"}`);
      lastDigit = value;
    }
    if (!value || !identity) return;
    const key = JSON.stringify([sport, device, leftHanded, identity]);
    if (key === guideKey) return;
    guideKey = key;
    preferredSide = leftHanded ? "left" : "right";
    measured = undefined;
    controls.dataset.device = device;
    controls.style.setProperty("--opening-uniform", identity.color);
    marker.style.setProperty("--opening-uniform", identity.color);
    heading.textContent = identity.label;
    image.hidden = !identity.portrait;
    if (identity.portrait) {
      const { skin, uniform } = identity.portrait;
      image.src = `${import.meta.env.BASE_URL}assets/snowball/select/${skin}-${SNOWBALL_UNIFORMS[uniform].assetPrefix}.png`;
    }
    const rows = device === "touch" ? touchHints(sport, leftHanded)
      : device === "gamepad" && isSnowballSport(sport) ? gamepadHints(sport) : keyboardHints(sport);
    hints.replaceChildren(...rows.map(([action, ...keys]) => {
      const row = document.createElement("li");
      const caps = document.createElement("div");
      for (const key of keys) {
        const cap = document.createElement("kbd");
        cap.textContent = key;
        caps.append(cap);
      }
      const label = document.createElement("span");
      label.textContent = action;
      row.append(caps, label);
      return row;
    }));
  }

  function position(point: CourtPoint, bounds: DOMRect) {
    // Host replaces the cached bounds on resize, rotation and HUD layout changes.
    // Measure the preferred positions so overlap checks never chase the last side.
    if (measured?.bounds !== bounds) {
      status.dataset.openingSide = "center";
      controls.dataset.side = preferredSide;
      measured = {
        bounds,
        center: bounds.left + bounds.width / 2,
        countdown: countdown.getBoundingClientRect(),
        guide: controls.getBoundingClientRect(),
        preferredSide,
      };
    }
    const side = openingPlacement(point, measured);
    if (status.dataset.openingSide !== side.countdown) status.dataset.openingSide = side.countdown;
    if (controls.dataset.side !== side.guide) controls.dataset.side = side.guide;

    const x = point.x - bounds.left;
    const y = point.y - bounds.top - 41 * point.scale;
    if (x !== markerX || y !== markerY) {
      marker.style.setProperty("--opening-you-x", `${x}px`);
      marker.style.setProperty("--opening-you-y", `${y}px`);
      markerX = x;
      markerY = y;
    }
  }

  return {
    update,
    position,
    get hasPlayerMarker() { return !marker.hidden; },
    dispose() {
      countdown.remove();
      controls.remove();
      marker.remove();
      delete game.dataset.opening;
    },
  };
}
