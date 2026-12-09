import { SNOWBALL_SKINS, type SnowballSkin } from "../protocol";
import { isTeamId, TEAM_IDS, TEAMS, type TeamId } from "../sim/team-identities";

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

const colorNames = {
  rams: "Teal",
  foxes: "Ember",
  owls: "Blue",
  gators: "Green",
  bats: "Violet",
  hornets: "Gold",
} satisfies Record<TeamId, string>;

type CharacterSelectOptions = {
  skin: SnowballSkin;
  color: TeamId;
  onSkin: (skin: SnowballSkin) => boolean | void;
  onColor: (color: TeamId) => boolean | void;
  announce: (message: string) => void;
};

let nextCaption = 0;

export function characterSelect({ skin, color, onSkin, onColor, announce }: CharacterSelectOptions): HTMLElement {
  const card = document.createElement("div");
  card.className = "snow-character-select";
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", "Character selection");

  const stage = document.createElement("div");
  stage.className = "snow-character-stage";
  stage.style.setProperty("--snow-stage-art", `url("${import.meta.env.BASE_URL}assets/snowball/select/clearing.webp")`);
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

  const label = document.createElement("label");
  label.className = "snow-uniform";
  label.textContent = "Uniform color";
  const palette = document.createElement("select");
  palette.dataset.focusKey = "snow-uniform-color";
  for (const id of TEAM_IDS) palette.append(new Option(colorNames[id], id));
  palette.value = color;
  label.append(palette);

  const count = SNOWBALL_SKINS.length;
  let index = SNOWBALL_SKINS.indexOf(skin);
  function render() {
    card.dataset.skin = skin;
    card.dataset.color = color;
    portrait.src = `${import.meta.env.BASE_URL}assets/snowball/select/${skin}-${TEAMS[color].assetPrefix}.png`;
    name.textContent = characterNames[skin];
    position.textContent = `${index + 1} of ${count}`;
    label.style.setProperty("--snow-uniform-color", TEAMS[color].color);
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
  stage.append(previous, portrait, next);
  stage.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  });
  palette.addEventListener("change", () => {
    if (!isTeamId(palette.value) || palette.value === color) return;
    if (onColor(palette.value) === false) {
      palette.value = color;
      return;
    }
    color = palette.value;
    render();
    announce(`${colorNames[color]} uniform.`);
  });
  card.append(stage, caption, label);
  render();
  return card;
}
