import {
  angleBetweenDeg,
  axisAngleRotation,
  axisIndex,
  dotProduct,
  eulerDegFromRotation,
  frameFromAxis,
  localAxisVector,
  multiplyRotations,
  normalizeDirection,
  rotateVector,
  rotationFromEulerDeg,
  shortestArcRotation,
  type Mat3
} from "./assembly-transform.js";
import { ROTATING_MATE_KINDS } from "./assembly-mate-kinds.js";
import type { AssemblyIntent, AssemblyMate, ComponentInstance, Vec3 } from "./types.js";

export interface MateSolveResult {
  /** Components with solved placements; unchanged components keep their identity. */
  readonly components: readonly ComponentInstance[];
  /** Mates with freshly derived statuses. */
  readonly mates: readonly AssemblyMate[];
  readonly movedIds: readonly string[];
  /** Short human-readable lines describing what moved. */
  readonly notes: readonly string[];
}

const TOLERANCE_MM = 1e-6;
/** Two directions this far apart in degrees count as parallel. Euler angles round-trip to about 1e-11 degrees. */
const TOLERANCE_DEG = 1e-4;

/**
 * Mate solver.
 *
 * `fixed`, `coincident-origin` and `aligned-axis` say that some coordinates of two components are equal: coincident
 * origins equalises X, Y and Z, an aligned axis puts both origins on one line parallel to its axis (the two other
 * coordinates are equal, so a pin stays coaxial with its base whatever its height), and `fixed` pins its component
 * where it is. `concentric`, `flush`, `distance` and `angle` are the Fusion-style mates; `assembly-mate-kinds.ts`
 * states exactly what each one holds and which freedoms it removes.
 *
 * Solving runs in three passes, in this order, which is what makes the result the same every time:
 *
 * 1. Turns: `concentric`, `flush` and `angle` are applied in list order, each turning whichever of its two components
 *    is not an anchor. A component named by two turning mates is turned by the later one; the earlier one is then
 *    reported as a conflict rather than silently dropped.
 * 2. Equal coordinates: every axis is solved on its own by grouping the components an equality links. Grounded and
 *    fixed components are anchors and never move; the other components in a connected group take the anchor's
 *    coordinate, or the first-listed component's when the group has no anchor. Two anchors that disagree make every
 *    mate in that group a conflict and nothing in the group moves.
 * 3. Gaps: each `distance` mate is applied in list order, moving its non-anchor component along the named axis.
 *
 * Statuses are then derived from the placements that came out, so a mate the three passes could not satisfy together
 * reports `conflict` instead of claiming to hold. This is not a kinematic solver: motion and limits live on joints,
 * in `assembly-joints.ts`.
 *
 * With `move: false` nothing is placed and only the statuses are derived from the current placements.
 */
export function solveAssemblyMates(assembly: AssemblyIntent, options: { readonly move: boolean }): MateSolveResult {
  const positions = new Map<string, [number, number, number]>(assembly.components.map((component) => [component.id, [...component.translationMm] as [number, number, number]]));
  const rotations = new Map<string, Mat3>(assembly.components.map((component) => [component.id, rotationFromEulerDeg(component.rotationDeg)]));
  const anchored = new Set(assembly.components.filter((component) => component.grounded).map((component) => component.id));
  for (const mate of assembly.mates) if (mate.kind === "fixed") for (const id of mate.componentIds) anchored.add(id);

  if (options.move) applyTurningMates(assembly, rotations, anchored);

  const edges = assembly.mates.flatMap((mate, mateIndex) => {
    if (mate.kind === "fixed" || mate.componentIds.length !== 2) return [];
    const [first, second] = mate.componentIds as readonly [string, string];
    if (!positions.has(first) || !positions.has(second)) return [];
    return mateAxes(mate).map((axis) => ({ mateIndex, first, second, axis }));
  });

  const conflictedMates = new Set<number>();
  for (let axis = 0; axis < 3; axis += 1) {
    const parent = new Map<string, string>();
    const find = (id: string): string => {
      let root = id;
      while ((parent.get(root) ?? root) !== root) root = parent.get(root)!;
      parent.set(id, root);
      return root;
    };
    const axisEdges = edges.filter((edge) => edge.axis === axis);
    for (const edge of axisEdges) parent.set(find(edge.first), find(edge.second));
    const groups = new Map<string, { members: Set<string>; leader: string; edgeMates: number[] }>();
    for (const edge of axisEdges) {
      const root = find(edge.first);
      const group = groups.get(root) ?? { members: new Set<string>(), leader: edge.first, edgeMates: [] };
      group.members.add(edge.first).add(edge.second);
      group.edgeMates.push(edge.mateIndex);
      groups.set(root, group);
    }
    for (const group of groups.values()) {
      const anchors = [...group.members].filter((id) => anchored.has(id));
      const anchorValues = anchors.map((id) => positions.get(id)![axis]!);
      if (anchorValues.some((value) => Math.abs(value - anchorValues[0]!) > TOLERANCE_MM)) {
        for (const mateIndex of group.edgeMates) conflictedMates.add(mateIndex);
        continue;
      }
      if (!options.move) continue;
      const target = anchors.length > 0 ? anchorValues[0]! : positions.get(group.leader)![axis]!;
      for (const id of group.members) if (!anchored.has(id)) positions.get(id)![axis] = target;
    }
  }

  if (options.move) applyDistanceMates(assembly, positions, anchored);

  const movedIds: string[] = [];
  const notes: string[] = [];
  const components = assembly.components.map((component) => {
    const next = positions.get(component.id)!;
    const turnedTo = eulerDegFromRotation(rotations.get(component.id)!).map(round6) as unknown as Vec3;
    const moved = !next.every((value, axis) => Math.abs(value - component.translationMm[axis]!) <= TOLERANCE_MM);
    const turned = !turnedTo.every((value, axis) => Math.abs(value - component.rotationDeg[axis]!) <= TOLERANCE_DEG);
    if (!moved && !turned) return component;
    movedIds.push(component.id);
    if (moved && turned) notes.push(`Moved ${component.name} to ${next.map(short).join(", ")} mm and turned it to ${turnedTo.map(short).join(", ")} degrees`);
    else if (moved) notes.push(`Moved ${component.name} to ${next.map(short).join(", ")} mm`);
    else notes.push(`Turned ${component.name} to ${turnedTo.map(short).join(", ")} degrees`);
    return { ...component, translationMm: next as unknown as Vec3, rotationDeg: turnedTo };
  });

  const seen = new Set<string>();
  const mates = assembly.mates.map((mate, mateIndex): AssemblyMate => {
    const key = `${mate.kind}|${mate.axis ?? ""}|${mate.valueMm ?? ""}|${mate.valueDeg ?? ""}|${[...mate.componentIds].sort().join("|")}`;
    const duplicate = seen.has(key);
    seen.add(key);
    const satisfied = !conflictedMates.has(mateIndex) && mateHolds(mate, positions, rotations);
    const status: AssemblyMate["status"] = !satisfied ? "conflict" : duplicate ? "redundant" : "satisfied";
    return mate.status === status ? mate : { ...mate, status };
  });
  return { components, mates, movedIds, notes };
}

/** Turns the non-anchor component of each `concentric`, `flush` or `angle` mate, in list order. */
function applyTurningMates(assembly: AssemblyIntent, rotations: Map<string, Mat3>, anchored: ReadonlySet<string>): void {
  for (const mate of assembly.mates) {
    if (!ROTATING_MATE_KINDS.includes(mate.kind) || mate.axis === undefined || mate.componentIds.length !== 2) continue;
    const [firstId, secondId] = mate.componentIds as readonly [string, string];
    if (!rotations.has(firstId) || !rotations.has(secondId)) continue;
    // The component that turns is the one that is not an anchor. With neither anchored the second one turns, which is
    // the rule the translation pass already uses; with both anchored nothing turns and the status reports a conflict.
    const turnedId = !anchored.has(secondId) ? secondId : !anchored.has(firstId) ? firstId : undefined;
    if (turnedId === undefined) continue;
    const heldId = turnedId === secondId ? firstId : secondId;
    const local = localAxisVector(mate.axis);
    const heldAxis = rotateVector(rotations.get(heldId)!, local);
    const turnedAxis = rotateVector(rotations.get(turnedId)!, local);
    const delta = turnFor(mate, heldAxis, turnedAxis);
    if (delta === undefined) continue;
    rotations.set(turnedId, multiplyRotations(delta, rotations.get(turnedId)!));
  }
}

/** Moves the non-anchor component of each `distance` mate along its axis so the gap is exactly the one asked for. */
function applyDistanceMates(assembly: AssemblyIntent, positions: ReadonlyMap<string, [number, number, number]>, anchored: ReadonlySet<string>): void {
  for (const mate of assembly.mates) {
    if (mate.kind !== "distance" || mate.axis === undefined || mate.valueMm === undefined || mate.componentIds.length !== 2) continue;
    const [firstId, secondId] = mate.componentIds as readonly [string, string];
    const first = positions.get(firstId);
    const second = positions.get(secondId);
    if (first === undefined || second === undefined) continue;
    const index = axisIndex(mate.axis);
    if (!anchored.has(secondId)) second[index] = first[index]! + mate.valueMm;
    else if (!anchored.has(firstId)) first[index] = second[index]! - mate.valueMm;
  }
}

/** The world-space turn one mate asks of its moving component. */
function turnFor(mate: AssemblyMate, heldAxis: Vec3, turnedAxis: Vec3): Mat3 | undefined {
  if (mate.kind === "flush") return shortestArcRotation(turnedAxis, heldAxis);
  if (mate.kind === "concentric") {
    // Either direction of the axis makes two bores coaxial, so the nearer one is used and the part does not flip over.
    const target: Vec3 = dotProduct(turnedAxis, heldAxis) < 0 ? [-heldAxis[0], -heldAxis[1], -heldAxis[2]] : heldAxis;
    return shortestArcRotation(turnedAxis, target);
  }
  if (mate.kind !== "angle" || mate.valueDeg === undefined) return undefined;
  const current = angleBetweenDeg(turnedAxis, heldAxis);
  if (current === undefined) return undefined;
  // Turning the moving axis about cross(moving, held) by the current angle lands it on the held axis, so turning it by
  // the current angle less the wanted one leaves exactly the wanted angle between the two.
  const perpendicular = normalizeDirection(crossOf(turnedAxis, heldAxis)) ?? firstCrossDirection(heldAxis);
  return axisAngleRotation(perpendicular, current - mate.valueDeg);
}

function crossOf(left: Vec3, right: Vec3): Vec3 {
  return [left[1] * right[2] - left[2] * right[1], left[2] * right[0] - left[0] * right[2], left[0] * right[1] - left[1] * right[0]];
}

/** A repeatable direction across an axis, used when two axes are already parallel and so have no common perpendicular. */
function firstCrossDirection(axis: Vec3): Vec3 {
  const frame = frameFromAxis(axis);
  return [frame[0], frame[3], frame[6]];
}

/** Whether a mate holds at the placements the solve produced. */
function mateHolds(mate: AssemblyMate, positions: ReadonlyMap<string, readonly number[]>, rotations: ReadonlyMap<string, Mat3>): boolean {
  if (mate.kind === "fixed") return true;
  // A one-sided record of a two-sided kind can only come from a file written before the validator required both
  // components. There is nothing to check, so it is left alone rather than turned into a conflict on open.
  if (mate.componentIds.length !== 2) return true;
  const [firstId, secondId] = mate.componentIds as readonly [string, string];
  const first = positions.get(firstId);
  const second = positions.get(secondId);
  if (first === undefined || second === undefined) return false;
  if (!mateAxes(mate).every((axis) => Math.abs(first[axis]! - second[axis]!) <= TOLERANCE_MM)) return false;
  if (mate.kind === "distance") {
    if (mate.axis === undefined || mate.valueMm === undefined) return false;
    return Math.abs(second[axisIndex(mate.axis)]! - first[axisIndex(mate.axis)]! - mate.valueMm) <= TOLERANCE_MM;
  }
  if (!ROTATING_MATE_KINDS.includes(mate.kind)) return true;
  if (mate.axis === undefined) return false;
  const local = localAxisVector(mate.axis);
  const heldAxis = rotateVector(rotations.get(firstId)!, local);
  const otherAxis = rotateVector(rotations.get(secondId)!, local);
  const angle = angleBetweenDeg(heldAxis, otherAxis);
  if (angle === undefined) return false;
  if (mate.kind === "angle") return mate.valueDeg !== undefined && Math.abs(angle - mate.valueDeg) <= TOLERANCE_DEG;
  if (mate.kind === "flush") return angle <= TOLERANCE_DEG;
  return angle <= TOLERANCE_DEG || angle >= 180 - TOLERANCE_DEG;
}

/** The coordinate indices a mate forces to be equal between its two components. */
export function mateAxes(mate: AssemblyMate): readonly number[] {
  if (mate.kind === "coincident-origin") return [0, 1, 2];
  if (mate.kind === "fixed" || mate.kind === "angle" || mate.kind === "distance") return [];
  if (mate.kind === "flush") return mate.axis === undefined ? [] : [axisIndex(mate.axis)];
  // Aligned axis and concentric both put the two origins on one line parallel to the axis, so the other two match.
  return mate.axis === "x" ? [1, 2] : mate.axis === "y" ? [0, 2] : [0, 1];
}

function round6(value: number): number {
  const scaled = Math.round(value * 1e6) / 1e6;
  return scaled === 0 ? 0 : scaled;
}

function short(value: number): string {
  return String(Math.round(value * 1_000) / 1_000);
}
