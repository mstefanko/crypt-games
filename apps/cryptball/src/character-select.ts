import "./diorama/roster.css";
import { SNOWBALL_SKINS, type SnowballSkin } from "../protocol";
import { SNOWBALL_UNIFORMS, type SnowballColor } from "../sim/snowball-colors";

const characterNames = {
  knight: "Crypt Knight",
  keeper: "Lantern Keeper",
  groundskeeper: "Graveyard Groundskeeper",
  cowboy: "Snow Cowboy",
  pilot: "Snow Pilot",
  gentleman: "Snow Gentleman",
  witch: "Crypt Witch",
  captain: "Pirate Captain",
} satisfies Record<SnowballSkin, string>;

type CharacterSelectOptions = {
  skin: SnowballSkin;
  color: SnowballColor;
  uniformLabel?: string;
  onSkin: (skin: SnowballSkin) => boolean | void;
  announce: (message: string) => void;
};

let nextCaption = 0;

export function characterSelect({ skin, color, uniformLabel, onSkin, announce }: CharacterSelectOptions): HTMLElement {
  const card = document.createElement("div");
  card.className = "snow-character-select";
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", "Character selection");

  const stage = document.createElement("div");
  stage.className = "snow-character-stage";
  stage.style.setProperty("--snow-stage-art", `url("${import.meta.env.BASE_URL}assets/snowball/select/clearing.webp")`);
  const preview = document.createElement("div");
  preview.className = "snow-character-preview";
  const bust = document.createElement("span");
  bust.setAttribute("aria-hidden", "true");
  bust.style.backgroundImage = `url("${import.meta.env.BASE_URL}assets/diorama/portraits.webp")`;
  const portrait = document.createElement("img");
  portrait.className = "snow-character-portrait";
  portrait.alt = "";
  portrait.draggable = false;

  const caption = document.createElement("div");
  caption.id = `snow-character-caption-${++nextCaption}`;
  caption.className = "snow-character-caption";
  const name = document.createElement("strong");
  const position = document.createElement("span");
  position.className = "snow-character-position";
  caption.append(name, position);

  const label = document.createElement("span");
  label.className = "snow-uniform";

  const count = SNOWBALL_SKINS.length;
  let index = SNOWBALL_SKINS.indexOf(skin);
  function render() {
    card.dataset.skin = skin;
    card.dataset.color = color;
    // Two rows of four close-ups, in the same order as SNOWBALL_SKINS.
    bust.style.backgroundPosition = `${(index % 4) * 100 / 3}% ${index >= 4 ? 100 : 0}%`;
    portrait.src = `${import.meta.env.BASE_URL}assets/snowball/select/illustrated/${skin}-${SNOWBALL_UNIFORMS[color].assetPrefix}.png`;
    name.textContent = characterNames[skin];
    position.textContent = `${index + 1} of ${count}`;
    label.textContent = uniformLabel ?? `${SNOWBALL_UNIFORMS[color].name} uniform`;
    label.style.setProperty("--snow-uniform-color", SNOWBALL_UNIFORMS[color].color);
  }
  function step(offset: number) {
    const nextIndex = (index + offset + count) % count;
    const nextSkin = SNOWBALL_SKINS[nextIndex]!;
    if (onSkin(nextSkin) === false) return;
    index = nextIndex;
    skin = nextSkin;
    render();
    announce(`${characterNames[skin]}, ${position.textContent}.`);
  }
  function arrow(direction: "previous" | "next", symbol: string, offset: number) {
    const control = document.createElement("button");
    control.type = "button";
    control.className = "snow-character-arrow";
    control.textContent = symbol;
    control.setAttribute("aria-label", direction === "previous" ? "Previous character" : "Next character");
    control.setAttribute("aria-describedby", caption.id);
    control.dataset.focusKey = `snow-character-${direction}`;
    control.addEventListener("click", () => step(offset));
    return control;
  }
  const previous = arrow("previous", "‹", -1);
  const next = arrow("next", "›", 1);
  preview.append(bust, portrait);
  stage.append(previous, preview, next);
  stage.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  });
  card.append(stage, caption, label);
  render();
  return card;
}
