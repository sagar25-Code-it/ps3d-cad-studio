/**
 * Rigid placements for assembly components.
 *
 * A component stores a translation and three Euler angles. The rotation matrix built here is the same one the assembly
 * preview renders with (`workbench-geometry/src/assembly.ts`) and the one part features rotate face normals with
 * (`part-features.ts`), so a joint solver that writes `rotationDeg` back onto a component puts it exactly where the
 * viewport then draws it. Everything in this file is pure and deterministic; no tolerance is assumed beyond the one a
 * caller passes in.
 *
 * Joint and mate maths needs to compose and invert rotations, which Euler angles cannot do without wrapping, so the
 * working form here is `Pose`: a 3x3 rotation matrix and a translation. `placementOfPose` converts back to the Euler
 * angles a `ComponentInstance` stores.
 */

import type { Vec3 } from "./types.js";

/** A 3x3 rotation, row-major: [r00, r01, r02, r10, r11, r12, r20, r21, r22]. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

/** The placement a `ComponentInstance` stores: Euler angles in degrees and a translation in millimetres. */
export interface Placement {
  readonly translationMm: Vec3;
  readonly rotationDeg: Vec3;
}

/** A placement with an explicit rotation matrix, so it can be composed and inverted without Euler-angle wrap. */
export interface Pose {
  readonly rotation: Mat3;
  readonly translationMm: Vec3;
}

export const IDENTITY_ROTATION: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const IDENTITY_POSE: Pose = { rotation: IDENTITY_ROTATION, translationMm: [0, 0, 0] };

/**
 * The rotation matrix of a component's Euler angles, in the project's convention: R = Rx * Ry * Rz, which is three.js's
 * "XYZ" order and what the assembly preview's own `rotationMatrix` builds.
 */
export function rotationFromEulerDeg(rotationDeg: Vec3): Mat3 {
  const x = rotationDeg[0] * Math.PI / 180;
  const y = rotationDeg[1] * Math.PI / 180;
  const z = rotationDeg[2] * Math.PI / 180;
  const a = Math.cos(x); const b = Math.sin(x);
  const c = Math.cos(y); const d = Math.sin(y);
  const e = Math.cos(z); const f = Math.sin(z);
  return [
    c * e, -c * f, d,
    a * f + b * e * d, a * e - b * f * d, -b * c,
    b * f - a * e * d, b * e + a * f * d, a * c
  ];
}

/**
 * The Euler angles of a rotation matrix, inverting `rotationFromEulerDeg`. When the matrix is at the convention's
 * singularity (the Y angle is a quarter turn, so the X and Z rotations act about the same line) the X angle is
 * reported as zero and the whole turn is put in Z; that is one of the infinitely many equivalent answers and it
 * rebuilds the same matrix.
 */
export function eulerDegFromRotation(rotation: Mat3): Vec3 {
  const sinY = Math.min(1, Math.max(-1, rotation[2]));
  const cosY = Math.sqrt(Math.max(0, 1 - sinY * sinY));
  const y = Math.asin(sinY);
  if (cosY < 1e-9) {
    const sum = Math.atan2(rotation[3], rotation[4]);
    return [0, y * 180 / Math.PI, sum * 180 / Math.PI];
  }
  const z = Math.atan2(-rotation[1], rotation[0]);
  const x = Math.atan2(-rotation[5], rotation[8]);
  return [x * 180 / Math.PI, y * 180 / Math.PI, z * 180 / Math.PI];
}

export function multiplyRotations(left: Mat3, right: Mat3): Mat3 {
  const out: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      out.push(left[row * 3]! * right[column]! + left[row * 3 + 1]! * right[3 + column]! + left[row * 3 + 2]! * right[6 + column]!);
    }
  }
  return out as unknown as Mat3;
}

/** The inverse of a rotation, which for an orthonormal matrix is its transpose. */
export function transposeRotation(rotation: Mat3): Mat3 {
  return [rotation[0], rotation[3], rotation[6], rotation[1], rotation[4], rotation[7], rotation[2], rotation[5], rotation[8]];
}

export function rotateVector(rotation: Mat3, vector: Vec3): Vec3 {
  return [
    rotation[0] * vector[0] + rotation[1] * vector[1] + rotation[2] * vector[2],
    rotation[3] * vector[0] + rotation[4] * vector[1] + rotation[5] * vector[2],
    rotation[6] * vector[0] + rotation[7] * vector[1] + rotation[8] * vector[2]
  ];
}

/** The rotation of `angleDeg` about `axis` through the origin (Rodrigues). The axis is normalised first. */
export function axisAngleRotation(axis: Vec3, angleDeg: number): Mat3 {
  const unit = normalizeDirection(axis);
  if (unit === undefined) return IDENTITY_ROTATION;
  const angle = angleDeg * Math.PI / 180;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const rest = 1 - cos;
  const [x, y, z] = unit;
  return [
    cos + x * x * rest, x * y * rest - z * sin, x * z * rest + y * sin,
    y * x * rest + z * sin, cos + y * y * rest, y * z * rest - x * sin,
    z * x * rest - y * sin, z * y * rest + x * sin, cos + z * z * rest
  ];
}

export function poseOfPlacement(placement: Placement): Pose {
  return { rotation: rotationFromEulerDeg(placement.rotationDeg), translationMm: placement.translationMm };
}

export function placementOfPose(pose: Pose): Placement {
  return { translationMm: pose.translationMm, rotationDeg: eulerDegFromRotation(pose.rotation) };
}

/** `outer` applied after `inner`: the pose that maps a point through `inner` and then through `outer`. */
export function composePoses(outer: Pose, inner: Pose): Pose {
  return {
    rotation: multiplyRotations(outer.rotation, inner.rotation),
    translationMm: addVectors(rotateVector(outer.rotation, inner.translationMm), outer.translationMm)
  };
}

export function invertPose(pose: Pose): Pose {
  const rotation = transposeRotation(pose.rotation);
  const moved = rotateVector(rotation, pose.translationMm);
  return { rotation, translationMm: [-moved[0], -moved[1], -moved[2]] };
}

export function applyPose(pose: Pose, point: Vec3): Vec3 {
  return addVectors(rotateVector(pose.rotation, point), pose.translationMm);
}

/** A pose that only moves, with no turn. */
export function translationPose(translationMm: Vec3): Pose {
  return { rotation: IDENTITY_ROTATION, translationMm };
}

export function addVectors(left: Vec3, right: Vec3): Vec3 {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

export function subtractVectors(left: Vec3, right: Vec3): Vec3 {
  return [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
}

export function dotProduct(left: Vec3, right: Vec3): number {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

export function crossProduct(left: Vec3, right: Vec3): Vec3 {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0]
  ];
}

export function vectorLength(vector: Vec3): number {
  return Math.sqrt(dotProduct(vector, vector));
}

/** The unit vector of a direction, or undefined when the direction has no length to normalise. */
export function normalizeDirection(vector: Vec3): Vec3 | undefined {
  const length = vectorLength(vector);
  if (!(length > 1e-12)) return undefined;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

/**
 * A right-handed orthonormal frame whose third column is `axis`.
 *
 * When `reference` is given, the first column is the part of it that lies across the axis, which fixes the roll about
 * the axis. Without one (or when it runs along the axis and so says nothing about roll) the first column is built from
 * whichever world axis is least aligned with `axis`, so the same axis always yields the same frame: joints and mates
 * that need a direction across the axis get a repeatable one without the caller having to supply it.
 */
export function frameFromAxis(axis: Vec3, reference?: Vec3): Mat3 {
  const w = normalizeDirection(axis) ?? [0, 0, 1];
  let u: Vec3 | undefined;
  if (reference !== undefined) {
    const along = dotProduct(reference, w);
    u = normalizeDirection([reference[0] - w[0] * along, reference[1] - w[1] * along, reference[2] - w[2] * along]);
  }
  if (u === undefined) {
    const absolute: Vec3 = [Math.abs(w[0]), Math.abs(w[1]), Math.abs(w[2])];
    const smallest = absolute[0] <= absolute[1] && absolute[0] <= absolute[2] ? 0 : absolute[1] <= absolute[2] ? 1 : 2;
    const seed: Vec3 = [smallest === 0 ? 1 : 0, smallest === 1 ? 1 : 0, smallest === 2 ? 1 : 0];
    u = normalizeDirection(crossProduct(seed, w)) ?? [1, 0, 0];
  }
  const v = crossProduct(w, u);
  // Columns are u, v, w: the matrix maps frame coordinates into the coordinates the axis was given in.
  return [u[0], v[0], w[0], u[1], v[1], w[1], u[2], v[2], w[2]];
}

/** Whether two rotations are the same turn. Euler angles are not compared, because one turn has many triples. */
export function sameRotation(left: Mat3, right: Mat3, tolerance = 1e-6): boolean {
  return left.every((value, index) => Math.abs(value - right[index]!) <= tolerance);
}

/**
 * The rotation that turns `from` onto `to` by the shortest arc. When the two are already parallel the result is the
 * identity; when they are exactly opposite the turn is a half turn about a perpendicular picked by `frameFromAxis`,
 * so the answer stays deterministic.
 */
export function shortestArcRotation(from: Vec3, to: Vec3): Mat3 {
  const start = normalizeDirection(from);
  const end = normalizeDirection(to);
  if (start === undefined || end === undefined) return IDENTITY_ROTATION;
  const cosine = Math.min(1, Math.max(-1, dotProduct(start, end)));
  if (cosine > 1 - 1e-12) return IDENTITY_ROTATION;
  if (cosine < -1 + 1e-12) {
    const frame = frameFromAxis(start);
    return axisAngleRotation([frame[0], frame[3], frame[6]], 180);
  }
  const axis = crossProduct(start, end);
  return axisAngleRotation(axis, Math.acos(cosine) * 180 / Math.PI);
}

/** The angle between two directions in degrees, 0 to 180. Returns undefined when either has no length. */
export function angleBetweenDeg(left: Vec3, right: Vec3): number | undefined {
  const a = normalizeDirection(left);
  const b = normalizeDirection(right);
  if (a === undefined || b === undefined) return undefined;
  return Math.acos(Math.min(1, Math.max(-1, dotProduct(a, b)))) * 180 / Math.PI;
}

/** The local axis a mate or joint names on a component: X, Y or Z of the component's own frame. */
export function localAxisVector(axis: "x" | "y" | "z"): Vec3 {
  return axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1];
}

/** The index into a translation that an axis name selects. */
export function axisIndex(axis: "x" | "y" | "z"): 0 | 1 | 2 {
  return axis === "x" ? 0 : axis === "y" ? 1 : 2;
}

/** Rounds a placement's numbers to the project's stored precision so solving twice does not drift the values. */
export function roundPlacement(placement: Placement, decimals = 6): Placement {
  const factor = 10 ** decimals;
  const round = (value: number): number => {
    const scaled = Math.round(value * factor) / factor;
    // -0 and 0 are the same number but print differently, and a project file should not change because of a sign bit.
    return scaled === 0 ? 0 : scaled;
  };
  return {
    translationMm: [round(placement.translationMm[0]), round(placement.translationMm[1]), round(placement.translationMm[2])],
    rotationDeg: [round(placement.rotationDeg[0]), round(placement.rotationDeg[1]), round(placement.rotationDeg[2])]
  };
}
