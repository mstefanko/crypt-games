import type { SportId, Team } from "./sim/contract";
import type { RoomPhase, SnowballSkin } from "./protocol";
export type CourtIntent = "play" | "watch" | "queue";
export interface CourtMember {
  memberId: string;
  name: string;
  connected: boolean;
}
export interface CourtWatcher extends CourtMember {
  /** One-based FIFO position, including reconnecting watchers. */
  queuePosition?: number;
}
export interface FriendsDirectory {
  groupKey: string;
  revision: number;
  members: { memberId: string; name: string }[];
  courts: {
    courtId: string;
    number: number;
    watcherCapacity: number;
    sportId: SportId;
    phase: RoomPhase;
    capacity: number;
    spectators: number;
    watchers: CourtWatcher[];
    participants: CourtMember[];
  }[];
}
export interface FriendsCourtRequest {
  requestId: string;
  sportId: SportId;
  courtId?: string;
  intent: CourtIntent;
  newCourt?: boolean;
  avatar?: { skin: SnowballSkin };
  preferredSide?: Team;
}
export interface FriendsDirectoryError {
  requestId?: string;
  message: string;
}
