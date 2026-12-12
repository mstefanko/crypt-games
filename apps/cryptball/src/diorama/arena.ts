import { Group, type Scene } from "three";
import { DEFAULT_TEAM_IDS, type TeamSelection } from "../../sim/team-identities";
import type { SportId } from "../contract";
import { buildBoards, buildGoals, buildVolleyNet } from "./arena-equipment";
import { buildFloor } from "./arena-floor";
import { buildStands } from "./arena-stands";
import type { CourtFrame } from "./types";

export function createArena(scene: Scene, sport: SportId): (frame: CourtFrame) => void {
  if (sport === "snowball" || sport === "snowball-teams")
    throw new Error("Winter sports use the Snowball diorama.");

  const stadium = new Group();
  stadium.name = `hall-${sport}`;
  const stands = buildStands(sport);
  stadium.add(buildFloor(sport).mesh("registered-floor"), buildBoards(sport).mesh("perimeter"), ...stands.objects);
  switch (sport) {
    case "cryptball":
    case "cryptkick":
    case "cryptcheck":
      stadium.add(buildGoals(sport).mesh("registered-goals"));
      break;
    case "rift-volley":
      stadium.add(buildVolleyNet().mesh("registered-volley-net"));
      break;
  }
  scene.add(stadium);

  let left = DEFAULT_TEAM_IDS[0], right = DEFAULT_TEAM_IDS[1];
  const setClubs = (teams: TeamSelection) => {
    [left, right] = teams;
    stands.clubs[0].setTeam(left);
    stands.clubs[1].setTeam(right);
  };
  setClubs(DEFAULT_TEAM_IDS);
  stands.sample(0, true);
  return frame => {
    const teams = frame.state.teamIds ?? DEFAULT_TEAM_IDS;
    if (teams[0] !== left || teams[1] !== right) setClubs(teams);
    stands.sample(frame.tick, frame.reduced);
  };
}
