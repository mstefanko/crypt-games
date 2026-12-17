import { classicView } from "./classic-view.mjs";
import { roster, doors, opening, stove, cover } from "./layout.mjs";

const params = new URLSearchParams(location.search);
const form = document.querySelector("#controls");
for (const field of form.elements) {
  const value = params.get(field.name);
  if (value === null) continue;
  if (field.type === "checkbox") field.checked = value === "1";
  else if (field.type === "range" || [...field.options].some(option => option.value === value)) field.value = value;
}
const stage = document.querySelector("#stage");
const labels = document.querySelector("#labels");
const statusElement = document.querySelector("#status");
const gameAssets = new URL("../games/cryptball/assets/", location.href).href;
const assets = new URL("./assets/", location.href).href;
const status = window.calibration = { ready: false, start: performance.now() };
let canvas = document.querySelector("#scene");
let view, request, generation = 0;
const options = () => {
  const values = Object.fromEntries(new FormData(form));
  return {
    ...values, exterior: params.get("exterior"),
    profile: values.profile === "auto" ? (innerWidth < 900 ? "mobile" : "full") : values.profile,
    time: Number(values.time) / 100, collision: !!values.collision, treatment: !!values.treatment,
  };
};
const vista = new Image();
const vistaReady = new Promise((resolve, reject) => {
  vista.onload = resolve;
  vista.onerror = reject;
});
vista.src = gameAssets + "diorama/alpenglow.webp";

function draw(current) {
  const actors = view.frame(current);
  const labelPlayer = actor => [
    actor.skin[0].toUpperCase() + actor.skin.slice(1), actor.x,
    current.view === "classic" ? 40 : 42, actor.z, "player",
  ];
  const visibleActors = actors.filter(actor => current.roof !== "closed" ||
    Math.abs(actor.x) > 70 || Math.abs(actor.z) > 54);
  const markers = [
    ...visibleActors.map(labelPlayer),
    [`West · ${opening}`, doors.west.x - 17, 0, doors.west.z - 13, "door"],
    [`South · ${opening}`, doors.south.x, 0, doors.south.z + 13, "door"],
  ];
  if (current.collision && current.roof !== "closed") {
    markers.push(["Stove", stove.x, 30, stove.z, "prop"], ["Low cover · 16", cover.x, 18, cover.z, "prop"]);
  }
  if (current.roof === "closed" && current.exterior) markers.length = 0;
  const occupied = [];
  labels.replaceChildren(...markers.map(([name, x, y, z, marker]) => {
    const p = view.project(x, y, z);
    const label = document.createElement("span");
    label.textContent = name;
    label.dataset.marker = marker;
    const halfWidth = name.length * (canvas.clientWidth < 600 ? 2.5 : 2.9) + 5;
    const left = Math.max(halfWidth, Math.min(canvas.clientWidth - halfWidth, p.x));
    let top = p.y;
    for (const dy of [0, -14, 14, -28, 28, -42, 42]) {
      const candidate = p.y + dy;
      if (occupied.some(other => Math.abs(other.top - candidate) < 13 &&
          Math.abs(other.left - left) < other.halfWidth + halfWidth)) continue;
      top = candidate;
      break;
    }
    occupied.push({ top, left, halfWidth });
    label.style.left = `${left}px`;
    label.style.top = `${top}px`;
    return label;
  }));
  return actors;
}

async function load() {
  const current = options();
  const sequence = ++generation;
  status.ready = false;
  delete status.error;
  statusElement.hidden = false;
  statusElement.textContent = "Loading Lantern Lodge…";
  view?.dispose();
  view = undefined;
  const next = document.createElement("canvas");
  next.id = "scene";
  canvas.replaceWith(next);
  canvas = next;
  const phases = { rigTransports: {} };
  try {
    const created = current.view === "three"
      ? await (await import("./three-view.mjs")).threeView(canvas, current, roster, assets, gameAssets, phases)
      : await classicView(canvas, assets, phases);
    try { await vistaReady; } catch (error) { created.dispose(); throw error; }
    if (sequence !== generation) {
      created.dispose();
      return;
    }
    view = created;
    const vistaStyle = current.light === "day" ? "linear-gradient(#abc3e3a1,#bac9e300)" : "linear-gradient(#212e5300,#29345226)";
    stage.style.backgroundImage = `${vistaStyle}, url("${vista.src}")`;
    const start = performance.now();
    draw(current);
    phases.renderSubmissionMs = performance.now() - start;
    // Report after the browser has had a paint opportunity.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (sequence !== generation) return;
    Object.assign(status, phases, {
      mode: current.view, profile: current.profile,
      firstFrame: performance.now(), ready: true,
      metrics: () => view.getMetrics(),
      auditVisibility: perturb => view.auditVisibility(options(), perturb),
      auditShell: () => view.auditShell?.(options()),
      auditDoor: id => view.auditDoor?.(id),
      auditCrossing: id => view.auditCrossing?.(id, options()),
      sample: () => draw(options()),
    });
    statusElement.hidden = true;
  } catch (error) {
    if (sequence !== generation) return;
    status.error = String(error);
    statusElement.textContent = status.error;
    throw error;
  }
}

function redraw() {
  if (!view) return;
  const current = options();
  stage.style.backgroundImage = current.light === "day" ?
    `linear-gradient(#abc3e3a1,#bac9e300), url("${vista.src}")` :
    `linear-gradient(#212e5300,#29345226), url("${vista.src}")`;
  cancelAnimationFrame(request);
  request = requestAnimationFrame(() => draw(current));
}

form.addEventListener("submit", event => event.preventDefault());
form.addEventListener("input", event => {
  if (["view", "profile"].includes(event.target.name)) void load();
  else redraw();
});
window.addEventListener("resize", () => {
  if (view && options().view === "three" && options().profile !== status.profile) void load();
  else redraw();
});
window.addEventListener("pagehide", event => {
  if (!event.persisted) {
    generation++;
    view?.dispose();
  }
});
void load();
