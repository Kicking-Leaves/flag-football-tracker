// When a logged gain lands exactly on the line to gain, or reaches the goal
// line without Touchdown picked, the play may have come up just short. The
// play entry form asks instead of assuming; "short" spots the ball a yard back.

import { FIELD_MAX } from "./game-engine";

export type Reach = "firstDown" | "touchdown";

export interface ReachInput {
  yards: number;
  /** The situation before the snap. */
  yardsToGo: number;
  lineOfScrimmage: number;
  /** The play can't gain ground to a spot (punt, sack, incompletion, pick, safety, lost fumble). */
  noSpot: boolean;
  touchdownPicked: boolean;
  /** 1st Down picked, or (when editing) the play was already logged as one. */
  firstDownPicked: boolean;
}

export function reachToConfirm(p: ReachInput): Reach | null {
  if (p.noSpot || p.touchdownPicked || p.yards <= 0) return null;
  if (p.yards >= FIELD_MAX - p.lineOfScrimmage) return "touchdown";
  if (!p.firstDownPicked && p.yardsToGo > 0 && p.yards === p.yardsToGo) return "firstDown";
  return null;
}

/** The yards to record when the scorer says the ball was just short. */
export function shortYards(reach: Reach, yards: number, lineOfScrimmage: number): number {
  return (reach === "touchdown" ? FIELD_MAX - lineOfScrimmage : yards) - 1;
}
