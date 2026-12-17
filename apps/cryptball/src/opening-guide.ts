import { SPORTS } from "../sim/sports-spec";
import type { SportId } from "./contract";

export type ControlDevice = "keyboard" | "gamepad" | "touch";
type Hint = readonly [action: string, ...keys: string[]];
type Identity = { label: string; color: string };

function keyboardHints(sport: SportId): Hint[] {
  const move: Hint = ["Move", "WASD", "↑←↓→"];
  if (sport === "crypt-dodge")
    return [move, ["Catch / hold to throw", "J", "Left click"], ["Pass", "K"], ["Dive", "Shift"]];
  const { strike, pass, slide } = SPORTS[sport].controls;
  return [move, [strike, "J", "Left click"], [pass, "K"], [slide, "Shift"]];
}

export function snowballOpeningHints(device: ControlDevice, leftHanded: boolean): Hint[] {
  if (device === "touch") {
    return [
      ["to move", leftHanded ? "Drag right half" : "Drag left half"],
      ["to throw", leftHanded ? "Tap left half" : "Tap right half"],
      ["to sprint", "Outer stick"],
    ];
  }
  return device === "gamepad"
    ? [["to move", "Left stick"], ["to throw", "Tap RT"], ["to sprint", "Hold L3"]]
    : [["to move", "WASD"], ["to throw", "J / Click"], ["to sprint", "Hold Shift"]];
}

const touchActions: Record<Exclude<SportId, "snowball" | "snowball-teams">, readonly [tap: string, hold: string, extra: Hint]> = {
  cryptball: ["Pass / slide", "Shoot", ["Slide", "Flick"]],
  cryptkick: ["Pass / tackle", "Shoot", ["Slide tackle", "Flick"]],
  cryptcheck: ["Pass / poke", "Shoot", ["Body-check", "Flick"]],
  "rift-volley": ["Serve / set / dig", "Attack", ["Dig", "Flick"]],
  "crypt-dodge": ["Catch / pass", "Throw", ["Dive", "Flick"]],
  "crypt-guardian": ["Evade / pass", "Catch / throw", ["Revive downed ally", "Hold nearby"]],
};

function touchHints(sport: keyof typeof touchActions, leftHanded: boolean): Hint[] {
  const [tap, hold, extra] = touchActions[sport];
  return [
    ["Drag to move", leftHanded ? "Right half" : "Left half"],
    [tap, leftHanded ? "Left half" : "Right half", "Tap"],
    [hold, "Hold / release"], extra,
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
  const hints = document.createElement("ul");
  controls.append(heading, hints);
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

  function update(remaining: number, sport: SportId, device: ControlDevice, leftHanded: boolean, identity?: Identity) {
    const value = Math.ceil(remaining / 60);
    const active = value > 0;
    if (active !== (lastDigit > 0)) {
      game.dataset.opening = String(active);
      countdown.hidden = !active;
      measured = undefined;
      status.dataset.openingSide = "center";
      controls.dataset.side = leftHanded ? "left" : "right";
    }
    const winter = sport === "snowball" || sport === "snowball-teams";
    const hidePlayerGuide = !active || !identity;
    if (controls.hidden !== hidePlayerGuide) {
      controls.hidden = hidePlayerGuide;
      measured = undefined;
    }
    const hideMarker = hidePlayerGuide || winter;
    if (marker.hidden !== hideMarker) marker.hidden = hideMarker;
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
    controls.dataset.winter = String(winter);
    controls.style.setProperty("--opening-uniform", identity.color);
    marker.style.setProperty("--opening-uniform", identity.color);
    heading.hidden = winter;
    heading.textContent = identity.label;
    const rows = winter ? snowballOpeningHints(device, leftHanded)
      : device === "touch" ? touchHints(sport, leftHanded)
      : keyboardHints(sport);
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

    if (marker.hidden) return;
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
    get hasPlayerGuide() { return !controls.hidden; },
    get hasPlayerMarker() { return !marker.hidden; },
    dispose() {
      countdown.remove();
      controls.remove();
      marker.remove();
      delete game.dataset.opening;
    },
  };
}
