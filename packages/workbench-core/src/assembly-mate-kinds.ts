/**
 * What each mate kind holds, in one place, so the solver, the degrees-of-freedom report and the panel all say the
 * same thing about it.
 *
 * The three original kinds act on translation alone and line up with the world axes, as they always have. The four
 * Fusion-style kinds added with joints are measured along the first component's own axis, so they stay right when the
 * first component is turned, and they turn the second component where their definition needs it:
 *
 * - `fixed`            pins the component where it is. Translation only: it does not stop a turn.
 * - `coincident-origin` puts the two component origins at the same point.
 * - `aligned-axis`     puts both origins on one line parallel to the named axis.
 * - `concentric`       turns the second component so its named local axis is parallel to the first's, then puts its
 *                      origin on the first's axis line. What is left is the slide along the axis and the spin about it.
 * - `flush`            turns the second component so its named local axis points the same way as the first's, then
 *                      sets its origin coordinate along that axis equal to the first's, which is what makes two faces
 *                      coplanar and facing the same way.
 * - `distance`         sets the second origin's coordinate along the named axis to the first's plus `valueMm`.
 * - `angle`            holds the angle between the two named local axes at `valueDeg`.
 */

import type { AssemblyIntent, AssemblyMate } from "./types.js";

export const ASSEMBLY_MATE_KINDS = ["fixed", "coincident-origin", "aligned-axis", "concentric", "flush", "distance", "angle"] as const;

export type AssemblyMateKind = (typeof ASSEMBLY_MATE_KINDS)[number];

/** The mate kinds that need an axis. A mate of one of these kinds without an axis is not a valid record. */
export const AXIS_MATE_KINDS: readonly AssemblyMateKind[] = ["aligned-axis", "concentric", "flush", "distance", "angle"];

/** The mate kinds that turn the second component as well as moving it. */
export const ROTATING_MATE_KINDS: readonly AssemblyMateKind[] = ["concentric", "flush", "angle"];

/**
 * The components a mate actually holds. A mate has a reference and a follower: the second component is moved to the
 * first, unless the second is grounded or pinned by a `fixed` mate, in which case the first one moves. With neither
 * able to move there is no follower. A `fixed` mate holds whatever it names.
 */
export function mateFollowerIds(mate: AssemblyMate, assembly: Pick<AssemblyIntent, "components" | "mates">): readonly string[] {
  if (mate.kind === "fixed") return mate.componentIds;
  const [first, second] = mate.componentIds;
  if (mate.componentIds.length !== 2 || first === undefined || second === undefined) return [];
  const anchored = (id: string): boolean => assembly.components.some((component) => component.id === id && component.grounded)
    || assembly.mates.some((other) => other.kind === "fixed" && other.componentIds.includes(id));
  return !anchored(second) ? [second] : !anchored(first) ? [first] : [];
}

/** How many freedoms a mate removes from the component it holds. A nominal count; see `assemblyFreedoms`. */
export function mateFreedomCost(mate: AssemblyMate): { readonly translation: number; readonly rotation: number } {
  switch (mate.kind) {
    case "fixed": return { translation: 3, rotation: 0 };
    case "coincident-origin": return { translation: 3, rotation: 0 };
    case "aligned-axis": return { translation: 2, rotation: 0 };
    case "concentric": return { translation: 2, rotation: 2 };
    case "flush": return { translation: 1, rotation: 2 };
    case "distance": return { translation: 1, rotation: 0 };
    case "angle": return { translation: 0, rotation: 1 };
  }
}

/** One line a panel can show under a mate, naming exactly what it holds. */
export function describeMateKind(kind: AssemblyMateKind): string {
  switch (kind) {
    case "fixed": return "Pins the component where it is. It holds position only, not orientation.";
    case "coincident-origin": return "Puts the two component origins at the same point.";
    case "aligned-axis": return "Puts both origins on one line parallel to the chosen axis.";
    case "concentric": return "Makes the two chosen axes parallel and puts the second origin on the first's axis line. The slide along the axis and the spin about it stay free.";
    case "flush": return "Makes the two chosen axes point the same way and levels the second origin with the first along the first's axis. It levels origins, not picked faces.";
    case "distance": return "Holds a set gap between the two origins, measured along the first component's chosen axis.";
    case "angle": return "Holds a set angle between the two chosen axes.";
  }
}
