/**
 * Which hand does which job. The dominant hand is the pointer, the support hand is the camera and the modifier.
 *
 * Two hands: the handedness label decides, but a hand keeps its role by id, so a label that flips for a few frames does not swap the roles
 * (a swap needs the label to disagree for SWAP_AFTER_MS). One hand: it is the dominant hand in tool mode and the support hand in view mode.
 * The pressed dominant hand keeps its job whatever the labels say.
 */
import type { GestureHandedness, GestureMode, GestureRole } from "./contract.js";

/** A label must disagree this long before two hands swap roles. */
export const ROLE_SWAP_AFTER_MS = 500;

export interface RoleHand {
  readonly id: number;
  readonly handedness: GestureHandedness;
  /** Palm centre x as the user sees it (mirrored, 0 left to 1 right): the tie-break when the labels cannot tell the hands apart. */
  readonly screenX: number;
}

export interface RoleAssignment {
  readonly dominantId: number | undefined;
  readonly supportId: number | undefined;
}

export class RoleResolver {
  #previous = new Map<number, GestureRole>();
  #disagreeSinceMs: number | undefined;

  reset(): void {
    this.#previous = new Map();
    this.#disagreeSinceMs = undefined;
  }

  resolve(
    hands: readonly RoleHand[],
    dominantHand: "left" | "right",
    mode: GestureMode,
    timeMs: number,
    pinnedDominantId?: number
  ): RoleAssignment {
    const first = hands[0];
    const second = hands[1];
    if (first === undefined) {
      this.reset();
      return { dominantId: undefined, supportId: undefined };
    }
    if (second === undefined) {
      this.reset();
      return mode === "tool" ? { dominantId: first.id, supportId: undefined } : { dominantId: undefined, supportId: first.id };
    }

    const desired = desiredDominant(first, second, dominantHand);
    const pinned = pinnedDominantId === first.id || pinnedDominantId === second.id ? pinnedDominantId : undefined;
    let dominantId = pinned ?? desired;
    const previousFirst = this.#previous.get(first.id);
    const previousSecond = this.#previous.get(second.id);
    if (pinned === undefined && previousFirst !== undefined && previousSecond !== undefined && previousFirst !== previousSecond) {
      const previousDominant = previousFirst === "dominant" ? first.id : second.id;
      if (previousDominant === desired) {
        this.#disagreeSinceMs = undefined;
        dominantId = previousDominant;
      } else {
        this.#disagreeSinceMs ??= timeMs;
        dominantId = timeMs - this.#disagreeSinceMs >= ROLE_SWAP_AFTER_MS ? desired : previousDominant;
      }
    } else {
      this.#disagreeSinceMs = undefined;
    }
    if (dominantId === desired) this.#disagreeSinceMs = undefined;
    const supportId = dominantId === first.id ? second.id : first.id;
    this.#previous = new Map<number, GestureRole>([[dominantId, "dominant"], [supportId, "support"]]);
    return { dominantId, supportId };
  }
}

function labelRole(hand: RoleHand, dominantHand: "left" | "right"): GestureRole | undefined {
  if (hand.handedness === "unknown") return undefined;
  return hand.handedness === dominantHand ? "dominant" : "support";
}

/** The id of the dominant hand for a pair, from the labels where they agree on a split, else from where the hands are. */
function desiredDominant(a: RoleHand, b: RoleHand, dominantHand: "left" | "right"): number {
  const roleA = labelRole(a, dominantHand);
  const roleB = labelRole(b, dominantHand);
  if (roleA !== undefined && roleB !== undefined && roleA !== roleB) return roleA === "dominant" ? a.id : b.id;
  if (roleA !== undefined && roleB === undefined) return roleA === "dominant" ? a.id : b.id;
  if (roleB !== undefined && roleA === undefined) return roleB === "dominant" ? b.id : a.id;
  if (a.screenX === b.screenX) return Math.min(a.id, b.id);
  const rightmost = a.screenX > b.screenX ? a : b;
  const leftmost = rightmost === a ? b : a;
  return dominantHand === "right" ? rightmost.id : leftmost.id;
}
