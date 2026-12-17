import { snowballCameraControls, type SnowballCameraValues } from "./snowball-camera";

type Setting = keyof SnowballCameraValues;
const settings = Object.keys(snowballCameraControls) as Setting[];

export function snowballCameraEditor(
  opening: SnowballCameraValues,
  change: (setting: Setting, value: number) => void,
  actions: readonly HTMLButtonElement[],
) {
  const element = document.createElement("section");
  element.className = "snowball-camera-editor";
  const title = document.createElement("h2");
  title.id = "snowball-camera-editor-title";
  title.textContent = "Adjust camera";
  element.append(title);

  const sliders = settings.map(setting => {
    const { label, min, max, unit } = snowballCameraControls[setting];
    const row = document.createElement("div");
    const caption = document.createElement("label");
    const input = document.createElement("input");
    input.type = "range";
    input.id = `snowball-camera-${setting}`;
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    caption.htmlFor = input.id;
    caption.textContent = label;
    const value = document.createElement("span");
    value.setAttribute("aria-hidden", "true");
    const update = () => {
      value.textContent = `${input.value}${unit}`;
      input.setAttribute("aria-valuetext", value.textContent);
    };
    input.addEventListener("input", () => {
      update();
      change(setting, input.valueAsNumber);
    });
    row.append(caption, value, input);
    element.append(row);
    return { setting, input, update };
  });
  const footer = document.createElement("footer");
  footer.append(...actions);
  element.append(footer);

  function show(values: SnowballCameraValues) {
    for (const { setting, input, update } of sliders) {
      input.valueAsNumber = values[setting];
      update();
    }
  }
  show(opening);
  return { element, show, controls: [...sliders.map(({ input }) => input), ...actions] };
}
