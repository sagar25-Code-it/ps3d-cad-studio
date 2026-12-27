/**
 * The arrow that drags a joint in the 3D view: which joint it works, where it sits, which way it points and what a
 * millimetre of drag is worth.
 *
 * Kept apart from the React hook that draws it so the geometry can be tested without a viewport.
 */

import {
  applyPose,
  axisAngleRotation,
  clampJointMotion,
  composePoses,
  frameFromAxis,
  jointFreedoms,
  jointOriginPose,
  multiplyRotations,
  poseOfPlacement,
  rotateVector,
  solveAssemblyJoints,
  WORKBENCH_LIMITS,
  type AssemblyIntent,
  type AssemblyJoint,
  type Vec3
} from "../../../packages/workbench-core/src/index.js";

export interface JointDragHandle {
  readonly anchorMm: Vec3;
  readonly directionMm: Vec3;
  readonly tipDistanceMm: number;
  /** How much the freedom changes for each millimetre the arrow is pulled: 1 for a travel, degrees for a turn. */
  readonly motionPerMm: number;
}

/** The joint the arrow works: the selected joint, or the one that is holding the selected component. */
export function draggableJoint(assembly: AssemblyIntent, selectedId: string | null): AssemblyJoint | undefined {
  const joints = assembly.joints ?? [];
  if (selectedId === null || joints.length === 0) return undefined;
  const placedBy = solveAssemblyJoints(assembly).drivenBy;
  const joint = joints.find((candidate) => candidate.id === selectedId) ?? joints.find((candidate) => candidate.id === placedBy.get(selectedId));
  // A joint that is not being applied has nothing to drag, and a rigid one has no freedom to drag.
  return joint !== undefined && jointFreedoms(joint.kind).length > 0 && placedBy.get(joint.componentIds[1] ?? "") === joint.id ? joint : undefined;
}

/**
 * The arrow for one freedom of a joint. A travel's arrow lies along the travel. A turn's arrow is the tangent at a point
 * of the child, so pulling it swings that point the way the arrow points.
 */
export function jointDragHandle(assembly: AssemblyIntent, joint: AssemblyJoint, freedomIndex: number): JointDragHandle | undefined {
  const freedom = jointFreedoms(joint.kind)[freedomIndex];
  const parent = assembly.components.find((component) => component.id === joint.componentIds[0]);
  const child = assembly.components.find((component) => component.id === joint.componentIds[1]);
  if (freedom === undefined || parent === undefined || child === undefined) return undefined;
  const frame = composePoses(poseOfPlacement({ translationMm: parent.translationMm, rotationDeg: parent.rotationDeg }), jointOriginPose(joint.first));
  const column = (index: number): Vec3 => [frame.rotation[index]!, frame.rotation[3 + index]!, frame.rotation[6 + index]!];
  const size = Math.max(...child.sizeMm);
  const tipDistanceMm = Math.min(1_500, Math.max(30, size * 0.5));
  if (freedom.unit === "mm") {
    const directionMm = joint.kind === "planar" ? column(freedomIndex) : column(2);
    return { anchorMm: child.translationMm, directionMm, tipDistanceMm, motionPerMm: 1 };
  }
  // A ball joint's tilts turn about directions that move with the turns already made.
  let axis = column(2);
  if (joint.kind === "ball" && freedomIndex > 0) {
    const spin = axisAngleRotation([0, 0, 1], joint.motion[0] ?? 0);
    const turned = freedomIndex === 1
      ? rotateVector(spin, [1, 0, 0])
      : rotateVector(multiplyRotations(spin, axisAngleRotation([1, 0, 0], joint.motion[1] ?? 0)), [0, 1, 0]);
    axis = rotateVector(frame.rotation, turned);
  }
  const pivot = applyPose(poseOfPlacement({ translationMm: child.translationMm, rotationDeg: child.rotationDeg }), joint.second.pointMm);
  const across = (point: Vec3): Vec3 => {
    const arm: Vec3 = [point[0] - pivot[0], point[1] - pivot[1], point[2] - pivot[2]];
    const along = arm[0] * axis[0] + arm[1] * axis[1] + arm[2] * axis[2];
    return [arm[0] - axis[0] * along, arm[1] - axis[1] * along, arm[2] - axis[2] * along];
  };
  let anchorMm = child.translationMm;
  let arm = across(anchorMm);
  if (Math.hypot(...arm) < 1) {
    // The child's origin is on the axis, where a turn moves nothing, so the arrow is set out to one side of it.
    const side = frameFromAxis(axis);
    const reach = Math.max(20, size / 2);
    anchorMm = [pivot[0] + side[0] * reach, pivot[1] + side[3] * reach, pivot[2] + side[6] * reach];
    arm = across(anchorMm);
  }
  const radius = Math.hypot(...arm);
  const tangent: Vec3 = [axis[1] * arm[2] - axis[2] * arm[1], axis[2] * arm[0] - axis[0] * arm[2], axis[0] * arm[1] - axis[1] * arm[0]];
  const length = Math.hypot(...tangent);
  if (length === 0) return undefined;
  return {
    anchorMm,
    directionMm: [tangent[0] / length, tangent[1] / length, tangent[2] / length],
    tipDistanceMm,
    motionPerMm: 180 / (Math.PI * radius)
  };
}

/**
 * The joint's motion after the arrow has been pulled `deltaMm` from a press at `startMotion`: rounded to a whole degree
 * or millimetre (a tenth with Shift held) and stopped at the joint's limits.
 */
export function draggedMotion(joint: AssemblyJoint, freedomIndex: number, startMotion: readonly number[], motionPerMm: number, deltaMm: number, fine: boolean): readonly number[] {
  const freedom = jointFreedoms(joint.kind)[freedomIndex];
  if (freedom === undefined) return startMotion;
  const step = fine ? 0.1 : 1;
  const bound = freedom.unit === "deg" ? 360 : WORKBENCH_LIMITS.maxCoordinateMm;
  const wanted = Math.round(((startMotion[freedomIndex] ?? 0) + deltaMm * motionPerMm) / step) * step;
  const value = Math.round(Math.min(bound, Math.max(-bound, wanted)) * 1e6) / 1e6;
  return clampJointMotion(joint, startMotion.map((entry, index) => index === freedomIndex ? value : entry)).motion;
}
