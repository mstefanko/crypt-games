import { moveIcon } from "./move-icons";
import type { MoveSlot } from "./move-model";
import type { ControlDevice } from "./opening-guide";

function keycap(label: string) {
  const key = document.createElement("kbd");
  key.className = "move-key";
  key.textContent = label;
  return key;
}

function writeText(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

function createSlot(id: string) {
  const element = document.createElement("li");
  element.className = "move-slot";
  element.dataset.move = id;

  const icon = document.createElement("span");
  icon.className = "move-icon";
  const key = keycap("");
  const name = document.createElement("strong");
  name.className = "move-name";
  const status = document.createElement("span");
  status.className = "move-status";
  const meter = document.createElement("span");
  meter.className = "move-meter";
  meter.setAttribute("aria-hidden", "true");
  const fill = document.createElement("span");
  fill.className = "move-fill";
  const band = document.createElement("span");
  band.className = "move-band";
  meter.append(fill, band);
  element.append(icon, key, name, status, meter);

  let currentIcon: MoveSlot["icon"] | undefined;
  let currentFill: number | undefined;
  let bandStart: number | undefined;
  let bandEnd: number | undefined;

  function update(slot: MoveSlot) {
    if (element.dataset.state !== slot.state) element.dataset.state = slot.state;
    if (currentIcon !== slot.icon) {
      currentIcon = slot.icon;
      icon.replaceChildren(moveIcon(slot.icon));
    }
    writeText(key, slot.key);
    writeText(name, slot.name);
    writeText(status, slot.status);
    if (meter.hidden !== (slot.fill === undefined)) meter.hidden = slot.fill === undefined;
    if (currentFill !== slot.fill) {
      currentFill = slot.fill;
      fill.style.transform = `scaleX(${currentFill ?? 0})`;
    }
    const [start, end] = slot.band ?? [];
    if (bandStart !== start || bandEnd !== end) {
      bandStart = start;
      bandEnd = end;
      band.style.transform = start === undefined || end === undefined
        ? "scaleX(0)"
        : `translateX(${start * 100}%) scaleX(${end - start})`;
    }
  }

  return { element, update };
}

const menuBinding: Record<ControlDevice, string> = {
  keyboard: "Esc",
  gamepad: "Esc",
  touch: "Tap score",
};

export function createMoveHud(game: HTMLElement) {
  const element = document.createElement("aside");
  element.id = "move-hud";
  element.hidden = true;
  element.setAttribute("aria-hidden", "true");
  const list = document.createElement("ul");
  list.className = "move-slots";
  const hint = document.createElement("span");
  hint.className = "move-hint";
  const binding = keycap("");
  hint.append(binding, "Moves");
  element.append(list, hint);
  game.append(element);

  let order: string[] = [];
  let views: ReturnType<typeof createSlot>[] = [];

  function hide() {
    if (!element.hidden) element.hidden = true;
  }

  function update(slots: readonly MoveSlot[], device: ControlDevice) {
    if (!slots.length) {
      hide();
      return;
    }
    if (element.dataset.device !== device) {
      element.dataset.device = device;
      writeText(binding, menuBinding[device]);
    }
    if (slots.length !== order.length || slots.some((slot, index) => order[index] !== slot.id)) {
      const previous = new Map(order.map((id, index) => [id, views[index]!] as const));
      order = slots.map(slot => slot.id);
      views = order.map(id => previous.get(id) ?? createSlot(id));
      list.replaceChildren(...views.map(view => view.element));
    }
    slots.forEach((slot, index) => views[index]!.update(slot));
    if (element.hidden) element.hidden = false;
  }

  return { element, update, hide };
}

function guideMovement(device: ControlDevice, leftHanded: boolean, winter: boolean) {
  if (device === "gamepad") return "Move with the left stick and aim with the right stick. Press Esc or click the score to pause.";
  if (device === "touch") {
    const movement = leftHanded ? "right" : "left";
    const action = leftHanded ? "left" : "right";
    return winter
      ? `Drag on the ${movement} half to move and on the ${action} half to aim. Duck, Dive, Slide and Jump have their own buttons. Tap the score to pause.`
      : `Drag on the ${movement} half to move. Tap, hold or flick on the ${action} half to act, and drag there to aim. Tap the score to pause.`;
  }
  return "Move with WASD or the arrow keys. Aim with the mouse or face your target using movement keys. Press Esc or click the score to pause.";
}

export function moveGuide(slots: readonly MoveSlot[], device: ControlDevice, leftHanded: boolean): HTMLDetailsElement {
  const details = document.createElement("details");
  details.className = "move-guide";
  const summary = document.createElement("summary");
  summary.textContent = "Moves";
  const content = document.createElement("div");
  content.className = "move-guide-content";
  const winter = slots.some(slot => slot.id === "duck");
  const movement = document.createElement("p");
  movement.textContent = guideMovement(device, leftHanded, winter);
  const list = document.createElement("ul");
  list.className = "move-guide-list";
  list.setAttribute("role", "list");
  for (const slot of slots) {
    const entry = document.createElement("li");
    const title = document.createElement("div");
    title.className = "move-guide-title";
    const name = document.createElement("strong");
    name.textContent = slot.guideName ?? slot.name;
    title.append(moveIcon(slot.guideIcon ?? slot.icon), name, keycap(slot.guideKey ?? slot.key));
    const tip = document.createElement("p");
    tip.textContent = slot.tip;
    entry.append(title, tip);
    list.append(entry);
  }
  content.append(movement, list);
  if (winter) {
    const timing = document.createElement("p");
    timing.textContent = "Release upright in the blue band for a snap throw. Moving throws stop just below it. Dive, Slide and Jump share a 1.1-second cooldown.";
    content.append(timing);
  }
  details.append(summary, content);
  details.addEventListener("toggle", () => {
    if (details.open) summary.scrollIntoView({ block: "nearest" });
  });
  return details;
}
