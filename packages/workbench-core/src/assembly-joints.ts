/**
 * Assembly joints: the six rigid-body joint kinds, their limits, and what they leave a component free to do.
 *
 * A joint names two components. The first is the parent and holds the joint still; the second is the child and the
 * joint decides where it goes. Each component carries one joint origin, a point and an axis in its own local frame.
 * `frameFromAxis` turns each axis into a full right-handed frame, and the child is placed so its frame lands on the
 * parent's frame moved by the joint's motion:
 *
 *   childPose = parentPose * firstFrame * motion * secondFrame⁻¹
 *
 * Every freedom the joint's kind does not name is therefore removed, which is the difference between a joint and the
 * mates in `assembly-solve.ts`: a revolute joint fixes the child's position and orientation apart from one turn, a
 * slider fixes everything apart from one travel, and a rigid joint fixes everything.
 *
 * `motion` holds one number per freedom, in the order `jointFreedoms` lists them, in that freedom's unit. Limits are
 * in the same unit and are clamped, never wrapped: a hinge with a 0 to 95 degree limit stops at 95 degrees.
 *
 * Degrees of freedom are reported as a nominal count: this file counts the freedoms each joint and each mate removes.
 * It does not rank a constraint Jacobian, so two constraints that remove the same freedom are counted twice and the
 * component is reported over-constrained with both named. That is deliberate — an inflated warning is honest, a
 * silently satisfied double constraint is not.
 */

import {
  applyPose,
  composePoses,
  frameFromAxis,
  invertPose,
  IDENTITY_POSE,
  IDENTITY_ROTATION,
  multiplyRotations,
  axisAngleRotation,
  placementOfPose,
  poseOfPlacement,
  roundPlacement,
  rotateVector,
  rotationFromEulerDeg,
  sameRotation,
  transposeRotation,
  type Pose
} from "./assembly-transform.js";
import { mateFollowerIds, mateFreedomCost } from "./assembly-mate-kinds.js";
import { ASSEMBLY_JOINT_KINDS, type AssemblyIntent, type AssemblyJoint, type AssemblyJointKind, type AssemblyJointLimit, type AssemblyJointOrigin, type ComponentInstance, type Vec3 } from "./types.js";

/** Placements that differ by less than this are the same placement, in millimetres and in degrees. */
const PLACEMENT_TOLERANCE = 1e-6;

/** One freedom of a joint: what it does and what its number means. */
export interface JointFreedom {
  /** Plain-English name, used in the panel and in diagnostics. */
  readonly label: string;
  readonly unit: "deg" | "mm";
}

const FREEDOMS: Readonly<Record<AssemblyJointKind, readonly JointFreedom[]>> = {
  rigid: [],
  revolute: [{ label: "Turn about the joint axis", unit: "deg" }],
  slider: [{ label: "Slide along the joint axis", unit: "mm" }],
  cylindrical: [{ label: "Turn about the joint axis", unit: "deg" }, { label: "Slide along the joint axis", unit: "mm" }],
  planar: [
    { label: "Slide across the axis, first direction", unit: "mm" },
    { label: "Slide across the axis, second direction", unit: "mm" },
    { label: "Turn about the joint axis", unit: "deg" }
  ],
  ball: [
    { label: "Turn about the joint axis", unit: "deg" },
    { label: "Tilt about the first cross direction", unit: "deg" },
    { label: "Tilt about the second cross direction", unit: "deg" }
  ]
};

/** The freedoms of a joint kind, in the order its `motion` numbers are stored. */
export function jointFreedoms(kind: AssemblyJointKind): readonly JointFreedom[] {
  return FREEDOMS[kind];
}

/** How many of a kind's freedoms are turns and how many are travels. */
export function jointFreedomCount(kind: AssemblyJointKind): { readonly rotation: number; readonly translation: number } {
  const freedoms = FREEDOMS[kind];
  return {
    rotation: freedoms.filter((freedom) => freedom.unit === "deg").length,
    translation: freedoms.filter((freedom) => freedom.unit === "mm").length
  };
}

/** The motion of a joint that has not been driven yet: every freedom at zero. */
export function zeroJointMotion(kind: AssemblyJointKind): readonly number[] {
  return FREEDOMS[kind].map(() => 0);
}

/** The motion a joint's limits call rest; a freedom with no limit rests at zero. */
export function restJointMotion(joint: AssemblyJoint): readonly number[] {
  return FREEDOMS[joint.kind].map((_freedom, index) => joint.limits?.[index]?.rest ?? 0);
}

export interface ClampedMotion {
  readonly motion: readonly number[];
  /** The freedoms whose requested value was outside the limit, with what was asked and what was used. */
  readonly stops: readonly { readonly index: number; readonly requested: number; readonly used: number; readonly label: string; readonly unit: "deg" | "mm" }[];
}

/**
 * Brings a requested motion inside the joint's limits. A value past a stop is held at the stop, so dragging a hinge
 * past its limit leaves the hinge at the limit instead of refusing the drag or letting it through.
 */
export function clampJointMotion(joint: AssemblyJoint, requested: readonly number[]): ClampedMotion {
  const freedoms = FREEDOMS[joint.kind];
  const stops: { index: number; requested: number; used: number; label: string; unit: "deg" | "mm" }[] = [];
  const motion = freedoms.map((freedom, index) => {
    const asked = requested[index] ?? joint.motion[index] ?? 0;
    const limit = joint.limits?.[index];
    if (limit === undefined || limit === null) return asked;
    const used = Math.min(limit.maximum, Math.max(limit.minimum, asked));
    if (Math.abs(used - asked) > PLACEMENT_TOLERANCE) stops.push({ index, requested: asked, used, label: freedom.label, unit: freedom.unit });
    return used;
  });
  return { motion, stops };
}

/** The pose a joint's motion applies, in the joint frame's own coordinates: the axis is +Z and the cross directions are +X and +Y. */
export function jointMotionPose(kind: AssemblyJointKind, motion: readonly number[]): Pose {
  const z: Vec3 = [0, 0, 1];
  if (kind === "rigid") return IDENTITY_POSE;
  if (kind === "revolute") return { rotation: axisAngleRotation(z, motion[0] ?? 0), translationMm: [0, 0, 0] };
  if (kind === "slider") return { rotation: IDENTITY_ROTATION, translationMm: [0, 0, motion[0] ?? 0] };
  if (kind === "cylindrical") return { rotation: axisAngleRotation(z, motion[0] ?? 0), translationMm: [0, 0, motion[1] ?? 0] };
  if (kind === "planar") return { rotation: axisAngleRotation(z, motion[2] ?? 0), translationMm: [motion[0] ?? 0, motion[1] ?? 0, 0] };
  // Ball: turn about the axis, then tilt about the frame's first cross direction, then about its second.
  const spin = axisAngleRotation(z, motion[0] ?? 0);
  const tiltFirst = axisAngleRotation([1, 0, 0], motion[1] ?? 0);
  const tiltSecond = axisAngleRotation([0, 1, 0], motion[2] ?? 0);
  return { rotation: multiplyRotations(multiplyRotations(spin, tiltFirst), tiltSecond), translationMm: [0, 0, 0] };
}

/** The joint-origin frame of one side, in that component's own local coordinates. */
export function jointOriginPose(origin: AssemblyJointOrigin): Pose {
  return { rotation: frameFromAxis(origin.axisDirection, origin.referenceDirection), translationMm: origin.pointMm };
}

/** The world axis a joint turns about or slides along, taken from the parent side. */
export function jointWorldAxis(joint: AssemblyJoint, parent: ComponentInstance): Vec3 {
  const parentPose = poseOfPlacement({ translationMm: parent.translationMm, rotationDeg: parent.rotationDeg });
  const frame = jointOriginPose(joint.first).rotation;
  return rotateVector(parentPose.rotation, [frame[2], frame[5], frame[8]]);
}

/** The world point a joint turns about, taken from the parent side. */
export function jointWorldPointMm(joint: AssemblyJoint, parent: ComponentInstance): Vec3 {
  const parentPose = poseOfPlacement({ translationMm: parent.translationMm, rotationDeg: parent.rotationDeg });
  return applyPose(parentPose, joint.first.pointMm);
}

/** Something about a joint that the solver could not honour, named so the panel can say it in words. */
export interface JointProblem {
  readonly jointId: string;
  readonly jointName: string;
  readonly kind: "missing-component" | "same-component" | "grounded-child" | "over-constrained" | "closed-loop";
  readonly message: string;
}

export interface JointSolveResult {
  readonly components: readonly ComponentInstance[];
  /** The joints with their motion brought inside their limits. */
  readonly joints: readonly AssemblyJoint[];
  readonly movedIds: readonly string[];
  readonly notes: readonly string[];
  readonly problems: readonly JointProblem[];
  /** For every component a joint actually placed, the id of that joint. A component missing here is free to be moved. */
  readonly drivenBy: ReadonlyMap<string, string>;
}

/**
 * Places every component a joint drives.
 *
 * Grounded components are roots and are never moved. A component that no joint drives is also a root and keeps the
 * placement it has. From each root the solver walks the joints outwards, so a chain of joints carries a whole
 * sub-assembly. Joints are taken in list order, which makes the result the same every time; the first joint to claim
 * a component drives it and any later joint on the same component is reported as over-constrained instead of
 * silently fighting it.
 */
export function solveAssemblyJoints(assembly: AssemblyIntent): JointSolveResult {
  const joints = (assembly.joints ?? []).map((joint): AssemblyJoint => {
    const clamped = clampJointMotion(joint, joint.motion);
    return sameMotion(clamped.motion, joint.motion) ? joint : { ...joint, motion: clamped.motion };
  });
  const byId = new Map(assembly.components.map((component) => [component.id, component]));
  const problems: JointProblem[] = [];
  const driver = new Map<string, AssemblyJoint>();
  const childrenOf = new Map<string, AssemblyJoint[]>();
  for (const joint of joints) {
    const parentId = joint.componentIds[0];
    const childId = joint.componentIds[1];
    if (parentId === undefined || childId === undefined || !byId.has(parentId) || !byId.has(childId)) {
      problems.push({ jointId: joint.id, jointName: joint.name, kind: "missing-component", message: `${joint.name} names a component that is not in the assembly, so it was not applied.` });
      continue;
    }
    if (parentId === childId) {
      problems.push({ jointId: joint.id, jointName: joint.name, kind: "same-component", message: `${joint.name} names the same component twice, so it was not applied.` });
      continue;
    }
    const child = byId.get(childId)!;
    if (child.grounded) {
      problems.push({
        jointId: joint.id,
        jointName: joint.name,
        kind: "grounded-child",
        message: `${joint.name} would move ${child.name}, but ${child.name} is grounded, so the joint was not applied. Release ${child.name}, or swap the two components so the grounded one is first.`
      });
      continue;
    }
    const existing = driver.get(childId);
    if (existing !== undefined) {
      problems.push({
        jointId: joint.id,
        jointName: joint.name,
        kind: "over-constrained",
        message: `${child.name} is already held by ${existing.name}, so ${joint.name} over-constrains it and was not applied. Delete one of the two joints.`
      });
      continue;
    }
    driver.set(childId, joint);
    const siblings = childrenOf.get(parentId) ?? [];
    siblings.push(joint);
    childrenOf.set(parentId, siblings);
  }

  const placed = new Map<string, Pose>();
  const drivenBy = new Map<string, string>();
  const queue: string[] = [];
  for (const component of assembly.components) {
    if (component.grounded || !driver.has(component.id)) {
      placed.set(component.id, poseOfPlacement({ translationMm: component.translationMm, rotationDeg: component.rotationDeg }));
      queue.push(component.id);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const parentId = queue[head]!;
    const parentPose = placed.get(parentId)!;
    for (const joint of childrenOf.get(parentId) ?? []) {
      const childId = joint.componentIds[1]!;
      if (placed.has(childId)) continue;
      placed.set(childId, childPoseOf(parentPose, joint));
      drivenBy.set(childId, joint.id);
      queue.push(childId);
    }
  }
  // Whatever is left is driven by a joint but was never reached from a grounded component, which means it sits in a
  // ring. Each ring is reported once, naming every component in it, rather than once per component: one ring is one
  // thing to fix, and a list of three near-identical messages reads like three separate faults.
  for (const component of assembly.components) {
    if (placed.has(component.id)) continue;
    const joint = driver.get(component.id);
    if (joint === undefined) continue;
    const ring: string[] = [];
    let cursor: string | undefined = component.id;
    while (cursor !== undefined && !placed.has(cursor)) {
      const member = byId.get(cursor);
      if (member === undefined) break;
      ring.push(member.name);
      placed.set(cursor, poseOfPlacement({ translationMm: member.translationMm, rotationDeg: member.rotationDeg }));
      cursor = driver.get(cursor)?.componentIds[0];
    }
    const ringNames = ring.join(", ");
    problems.push({
      jointId: joint.id,
      jointName: joint.name,
      kind: "closed-loop",
      message: `${joint.name} is part of a ring of joints with no grounded component in it (${ringNames}), so PS3D cannot decide where those components go and has left them where they were. Ground one component of the ring or delete one of its joints.`
    });
  }

  const movedIds: string[] = [];
  const notes: string[] = [];
  const components = assembly.components.map((component): ComponentInstance => {
    const pose = placed.get(component.id);
    if (pose === undefined) return component;
    const placement = roundPlacement(placementOfPose(pose));
    // The turn is compared as a turn, not as three angles: one orientation has several Euler triples, and rewriting a
    // component to an equivalent one would report a move that never happened.
    if (samePlacement(placement.translationMm, component.translationMm) && sameRotation(pose.rotation, rotationFromEulerDeg(component.rotationDeg))) return component;
    movedIds.push(component.id);
    notes.push(`Placed ${component.name} at ${placement.translationMm.map(short).join(", ")} mm, turned ${placement.rotationDeg.map(short).join(", ")} degrees`);
    return { ...component, translationMm: placement.translationMm, rotationDeg: placement.rotationDeg };
  });
  return { components, joints, movedIds, notes, problems, drivenBy };
}

/** Where a joint puts its child, given where its parent ended up. */
export function childPoseOf(parentPose: Pose, joint: AssemblyJoint): Pose {
  const first = jointOriginPose(joint.first);
  const second = jointOriginPose(joint.second);
  const motion = jointMotionPose(joint.kind, joint.motion);
  return composePoses(composePoses(composePoses(parentPose, first), motion), invertPose(second));
}

/**
 * Drives one joint to a new motion and re-solves the assembly.
 *
 * The requested motion is brought inside the joint's limits first, so a drag that runs past a stop leaves the joint
 * resting on the stop. `stops` says which freedoms were held back, with the value that was asked for and the value
 * that was used, so the panel can tell the user rather than silently ignoring the drag.
 */
export function driveAssemblyJoint(assembly: AssemblyIntent, jointId: string, motion: readonly number[]): JointSolveResult & { readonly stops: ClampedMotion["stops"] } {
  const joints = assembly.joints ?? [];
  const target = joints.find((joint) => joint.id === jointId);
  if (target === undefined) {
    const solved = solveAssemblyJoints(assembly);
    return { ...solved, stops: [] };
  }
  const clamped = clampJointMotion(target, motion);
  const driven = joints.map((joint) => joint.id === jointId ? { ...joint, motion: clamped.motion } : joint);
  const solved = solveAssemblyJoints({ ...assembly, joints: driven });
  return { ...solved, stops: clamped.stops };
}

export interface JointPlacement {
  readonly parent: ComponentInstance;
  readonly child: ComponentInstance;
  /** The joint axis as a world direction, for example [0, 0, 1] for world Z. */
  readonly worldAxis: Vec3;
  /** The joint point on the child, in the child's own local frame. */
  readonly childPointMm: Vec3;
  /**
   * Where the child's joint point is to go, in the parent's local frame. Omitted keeps it exactly where it is now, so
   * creating the joint moves nothing.
   */
  readonly parentPointMm?: Vec3;
}

/**
 * The two joint origins that make a joint between two components as they are placed now.
 *
 * The child keeps its orientation: both sides are given the same world axis and the same world direction across it, so
 * the joint's zero is the pose the child is already in. Without this, two parts turned differently would be twisted
 * into line the moment a joint was made between them.
 */
export function jointOriginsFor(placement: JointPlacement): { readonly first: AssemblyJointOrigin; readonly second: AssemblyJointOrigin } {
  const parentPose = poseOfPlacement({ translationMm: placement.parent.translationMm, rotationDeg: placement.parent.rotationDeg });
  const childPose = poseOfPlacement({ translationMm: placement.child.translationMm, rotationDeg: placement.child.rotationDeg });
  const world = frameFromAxis(placement.worldAxis);
  const axis: Vec3 = [world[2], world[5], world[8]];
  const across: Vec3 = [world[0], world[3], world[6]];
  const intoParent = transposeRotation(parentPose.rotation);
  const intoChild = transposeRotation(childPose.rotation);
  const pointInWorld = applyPose(childPose, placement.childPointMm);
  const clean = (value: Vec3): Vec3 => value.map((entry) => {
    const rounded = Math.round(entry * 1e9) / 1e9;
    return rounded === 0 ? 0 : rounded;
  }) as unknown as Vec3;
  return {
    first: {
      pointMm: clean(placement.parentPointMm ?? applyPose(invertPose(parentPose), pointInWorld)),
      axisDirection: clean(rotateVector(intoParent, axis)),
      referenceDirection: clean(rotateVector(intoParent, across))
    },
    second: {
      pointMm: clean(placement.childPointMm),
      axisDirection: clean(rotateVector(intoChild, axis)),
      referenceDirection: clean(rotateVector(intoChild, across))
    }
  };
}

/**
 * The motion that takes a joint's child as near as its freedoms allow to a requested position, before limits.
 *
 * A slider takes the part of the move that lies along its axis, a planar joint the part that lies in its plane, a
 * revolute joint the turn that carries the child's origin towards the request, and a cylindrical joint both. A rigid
 * joint has nothing to give and a ball joint cannot say from one point which way it should turn, so both answer
 * undefined.
 */
export function jointMotionTowards(assembly: AssemblyIntent, jointId: string, requestedTranslationMm: Vec3): readonly number[] | undefined {
  const joint = (assembly.joints ?? []).find((candidate) => candidate.id === jointId);
  if (joint === undefined || joint.kind === "rigid" || joint.kind === "ball") return undefined;
  const parent = assembly.components.find((component) => component.id === joint.componentIds[0]);
  if (parent === undefined) return undefined;
  const parentPose = poseOfPlacement({ translationMm: parent.translationMm, rotationDeg: parent.rotationDeg });
  const frame = composePoses(parentPose, jointOriginPose(joint.first));
  const column = (index: number): Vec3 => [frame.rotation[index]!, frame.rotation[3 + index]!, frame.rotation[6 + index]!];
  const [u, v, axis] = [column(0), column(1), column(2)];
  const now = childPoseOf(parentPose, joint).translationMm;
  const dot = (left: Vec3, right: Vec3): number => left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
  const minus = (left: Vec3, right: Vec3): Vec3 => [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
  const delta = minus(requestedTranslationMm, now);
  // The turn that carries the child's origin towards the request, seen down the axis. A child whose origin is on the
  // axis has no such turn: every angle leaves it in the same place.
  const turn = (): number => {
    const radial = (point: Vec3): Vec3 => {
      const arm = minus(point, frame.translationMm);
      const along = dot(arm, axis);
      return [arm[0] - axis[0] * along, arm[1] - axis[1] * along, arm[2] - axis[2] * along];
    };
    const from = radial(now);
    const to = radial(requestedTranslationMm);
    if (Math.hypot(...from) < 1e-6 || Math.hypot(...to) < 1e-6) return 0;
    const sine = dot([from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]], axis);
    return Math.atan2(sine, dot(from, to)) * 180 / Math.PI;
  };
  const wrap = (degrees: number): number => degrees > 360 ? degrees - 360 : degrees < -360 ? degrees + 360 : degrees;
  const current = (index: number): number => joint.motion[index] ?? 0;
  const round = (value: number): number => Math.round(value * 1e6) / 1e6;
  if (joint.kind === "slider") return [round(current(0) + dot(delta, axis))];
  if (joint.kind === "revolute") return [round(wrap(current(0) + turn()))];
  if (joint.kind === "cylindrical") return [round(wrap(current(0) + turn())), round(current(1) + dot(delta, axis))];
  return [round(current(0) + dot(delta, u)), round(current(1) + dot(delta, v)), current(2)];
}

/** What a component is still free to do, and what holds it. */
export interface ComponentFreedomReport {
  readonly componentId: string;
  readonly componentName: string;
  /** Translational freedoms left, 0 to 3. */
  readonly translation: number;
  /** Rotational freedoms left, 0 to 3. */
  readonly rotation: number;
  readonly state: "grounded" | "free" | "constrained" | "over-constrained";
  /** What holds the component, in plain words, naming every joint and mate that acts on it. */
  readonly explanation: string;
}

/**
 * The nominal degrees of freedom of every component.
 *
 * A free component has six: three translations and three rotations. Grounding takes all six. A joint leaves exactly
 * the freedoms of its kind, measured relative to the joint's parent. Every mate removes the freedoms listed in
 * `assembly-mate-kinds.ts` from the component it holds (its second one, unless that one cannot move); the other
 * component is only the reference and loses nothing. The counts are added up, not ranked: when the constraints on one
 * component remove more freedoms than it has, or when a joint and a mate both hold it, the component is reported
 * over-constrained and the explanation names what acts on it, because this file cannot tell a genuinely redundant
 * constraint from a harmless repeat.
 */
export function assemblyFreedoms(assembly: AssemblyIntent): readonly ComponentFreedomReport[] {
  const joints = assembly.joints ?? [];
  const solved = solveAssemblyJoints(assembly);
  const byId = new Map(assembly.components.map((component) => [component.id, component]));
  const followers = assembly.mates.map((mate) => mateFollowerIds(mate, assembly));
  return assembly.components.map((component): ComponentFreedomReport => {
    const holding = assembly.mates.filter((_mate, index) => followers[index]!.includes(component.id));
    const referenced = assembly.mates.filter((mate, index) => mate.componentIds.includes(component.id) && !followers[index]!.includes(component.id));
    const mateCost = holding.reduce((total, mate) => {
      const cost = mateFreedomCost(mate);
      return { translation: total.translation + cost.translation, rotation: total.rotation + cost.rotation };
    }, { translation: 0, rotation: 0 });
    const own = joints.filter((joint) => joint.componentIds[1] === component.id && joint.componentIds[0] !== component.id && byId.has(joint.componentIds[0] ?? ""));
    const report = (translation: number, rotation: number, state: ComponentFreedomReport["state"], explanation: string): ComponentFreedomReport =>
      ({ componentId: component.id, componentName: component.name, translation, rotation, state, explanation });
    if (component.grounded) {
      return report(0, 0, "grounded", `Grounded: it cannot move.${own.length === 0 ? "" : ` The joint ${own.map((joint) => joint.name).join(" and ")} would move it, so that joint is not applied.`}`);
    }
    const driverId = solved.drivenBy.get(component.id);
    const driver = joints.find((joint) => joint.id === driverId);
    if (driver !== undefined) {
      const count = jointFreedomCount(driver.kind);
      const parentName = byId.get(driver.componentIds[0]!)?.name ?? "its parent";
      const held = `Held by the ${driver.kind} joint ${driver.name}, which leaves ${describeFreedoms(count.translation, count.rotation)} relative to ${parentName}.`;
      const conflicts = [...own.filter((joint) => joint.id !== driver.id).map((joint) => joint.name), ...holding.map((mate) => mate.name)];
      return conflicts.length === 0
        ? report(count.translation, count.rotation, "constrained", held)
        : report(count.translation, count.rotation, "over-constrained", `${held} ${conflicts.join(" and ")} also act${conflicts.length === 1 ? "s" : ""} on it, so it is over-constrained: remove all but one.`);
    }
    // A joint that names this component as its child but does not place it is part of a closed ring of joints.
    const ring = own.length === 0 ? "" : ` The joint ${own.map((joint) => joint.name).join(" and ")} is in a ring with nothing grounded in it, so it is not applied.`;
    const reference = referenced.length === 0 ? "" : ` It is the reference for ${referenced.map((mate) => mate.name).join(", ")}, which hold${referenced.length === 1 ? "s" : ""} another component to it.`;
    if (holding.length === 0) {
      return report(3, 3, "free", `Nothing holds it: free to move and turn in every direction.${reference}${ring}`);
    }
    const translation = 3 - mateCost.translation;
    const rotation = 3 - mateCost.rotation;
    if (translation < 0 || rotation < 0) {
      return report(Math.max(0, translation), Math.max(0, rotation), "over-constrained", `${holding.length} mates act on it (${holding.map((mate) => mate.name).join(", ")}) and together they remove ${mateCost.translation} of its 3 directions and ${mateCost.rotation} of its 3 turns, which is more than it has. Delete the mates it does not need.${ring}`);
    }
    return report(translation, rotation, translation + rotation === 6 ? "free" : "constrained", `${holding.length === 1 ? "One mate holds" : `${holding.length} mates hold`} it (${holding.map((mate) => mate.name).join(", ")}), leaving ${describeFreedoms(translation, rotation)}.${reference}${ring}`);
  });
}

/** A short, exact phrase for a freedom count, used in the panel and in diagnostics. */
export function describeFreedoms(translation: number, rotation: number): string {
  if (translation === 0 && rotation === 0) return "no freedom at all";
  const parts: string[] = [];
  if (translation > 0) parts.push(`${translation} ${translation === 1 ? "direction" : "directions"} to move in`);
  if (rotation > 0) parts.push(`${rotation} ${rotation === 1 ? "turn" : "turns"}`);
  return parts.join(" and ");
}

/** True when the joint kind is one PS3D can name, so a saved file with an unknown kind is rejected rather than guessed at. */
export function isAssemblyJointKind(value: unknown): value is AssemblyJointKind {
  return typeof value === "string" && (ASSEMBLY_JOINT_KINDS as readonly string[]).includes(value);
}

/** A limit whose rest value sits inside its own range. */
export function validJointLimit(limit: AssemblyJointLimit): boolean {
  return Number.isFinite(limit.minimum) && Number.isFinite(limit.maximum) && Number.isFinite(limit.rest)
    && limit.minimum <= limit.maximum && limit.rest >= limit.minimum && limit.rest <= limit.maximum;
}

function sameMotion(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((value, index) => Math.abs(value - (right[index] ?? 0)) <= PLACEMENT_TOLERANCE);
}

function samePlacement(left: Vec3, right: Vec3): boolean {
  return left.every((value, index) => Math.abs(value - (right[index] ?? 0)) <= PLACEMENT_TOLERANCE);
}

function short(value: number): string {
  return String(Math.round(value * 1_000) / 1_000);
}
