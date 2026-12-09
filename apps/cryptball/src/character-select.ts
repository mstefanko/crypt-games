import { SNOWBALL_SKINS, type SnowballSkin } from "../protocol";
import { isTeamId, TEAM_IDS, TEAMS, type TeamId } from "../sim/team-identities";

const characterNames = {
  knight: "Crypt Knight",
  keeper: "Lantern Keeper",
  groundskeeper: "Graveyard Groundskeeper",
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
  onSkin: (skin: SnowballSkin) => void;
  onColor: (color: TeamId) => void;
  announce: (message: string) => void;
};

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
    portrait.src = `${import.meta.env.BASE_URL}assets/snowball/select/${skin}-${TEAMS[color].assetPrefix}.png`;
    name.textContent = characterNames[skin];
    position.textContent = `${index + 1} of ${count}`;
    label.style.setProperty("--snow-uniform-color", TEAMS[color].color);
  }
  function step(offset: number) {
    index = (index + offset + count) % count;
    skin = SNOWBALL_SKINS[index]!;
    render();
    announce(`${characterNames[skin]}, ${position.textContent}.`);
    onSkin(skin);
  }
  function arrow(direction: "previous" | "next", symbol: string, offset: number) {
    const control = document.createElement("button");
    control.type = "button";
    control.className = "snow-character-arrow";
    control.textContent = symbol;
    control.setAttribute("aria-label", direction === "previous" ? "Previous character" : "Next character");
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
    color = palette.value;
    render();
    announce(`${colorNames[color]} uniform.`);
    onColor(color);
  });
  card.append(stage, caption, label);
  render();
  return card;
}
