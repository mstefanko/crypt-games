import { TEAM_IDS, TEAMS } from "./team-identities";

/** Uniforms are assigned by stable Battle Royale seat. Team matches use club colors. */
export const SNOWBALL_COLORS = [...TEAM_IDS, "rose", "silver"] as const;
export type SnowballColor = (typeof SNOWBALL_COLORS)[number];

export const SNOWBALL_UNIFORMS = {
  rams: { ...TEAMS.rams, name: "Teal" },
  foxes: { ...TEAMS.foxes, name: "Ember" },
  owls: { ...TEAMS.owls, name: "Blue" },
  gators: { ...TEAMS.gators, name: "Green" },
  bats: { ...TEAMS.bats, name: "Violet" },
  hornets: { ...TEAMS.hornets, name: "Gold" },
  rose: { name: "Rose", color: "#f478ad", assetPrefix: "rose" },
  silver: { name: "Silver", color: "#cbd1dc", assetPrefix: "silver" },
} as const;

export function snowballSeatColor(slot: number): SnowballColor {
  return SNOWBALL_COLORS[slot] ?? SNOWBALL_COLORS[0];
}

export function isSnowballColor(value: unknown): value is SnowballColor {
  return SNOWBALL_COLORS.some(color => color === value);
}
