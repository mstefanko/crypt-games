import { isSnowballSport } from "../sim/sports-spec";
import type { SportId } from "./contract";

/** Renderer-owned exhaustive mode policy; adding a mode cannot inherit volley art. */
export const SPORT_ART_PROFILES = {
  cryptball: { athletes: "legacy", floor: null, ball: "orb" },
  cryptkick: { athletes: "sports", floor: null, ball: "kick" },
  "rift-volley": { athletes: "sports", floor: "sports.floor.volley", ball: "volley" },
  "crypt-dodge": { athletes: "dodge", floor: null, ball: "dodge" },
  "crypt-guardian": { athletes: "dodge", floor: null, ball: "orb" },
  "snowball-teams": { athletes: "winter", floor: "winter.ground", ball: "snowball" },
  snowball: { athletes: "winter", floor: "winter.ground", ball: "snowball" },
  cryptcheck: { athletes: "hockey", floor: "hockey.floor", ball: "puck" },
} as const satisfies Record<SportId, { athletes: "legacy" | "sports" | "hockey" | "dodge" | "winter"; floor: string | null; ball: string }>;

const WINTER_DODGE_CLIPS: Record<string, string> = {
  dive: "dodge-low",
  "dive-recover": "dodge-recover",
  "catch-ready": "gather",
  "catch-contact": "carry",
  "pass-release": "throw-release",
};

export function athleteClipId(sport: SportId, team: string, archetype: string, clip: string, heading: string, skin = "knight") {
  if (isSnowballSport(sport)) {
    const winterClip = sport === "snowball-teams" ? WINTER_DODGE_CLIPS[clip] ?? clip : clip;
    return `winter.${skin}.${team}.${winterClip}.${heading}`;
  }
  // Temporary victim poses share the authored body scale, palettes and pivot.
  // Both modes use the weapon-free poses while recovering.
  if (sport === "cryptcheck" || sport === "crypt-dodge") {
    const recovery = clip === "knockdown-fall" ? "slide-launch" : clip === "knockdown" ? "slide" : clip === "get-up" ? "slide-recover" : null;
    if (recovery) return `sports.${team}.${recovery}.${heading}`;
  }
  if (sport === "crypt-dodge" || sport === "crypt-guardian") return ["idle", "run", "dive", "dive-recover"].includes(clip) ? `sports.${team}.${clip}.${heading}` : `new.${team}.${clip}.${heading}`;
  const profile = SPORT_ART_PROFILES[sport];
  return profile.athletes === "legacy" ? `${team}.${archetype}.${clip}.${heading}`
    : `${profile.athletes}.${team}.${clip}.${heading}`;
}
