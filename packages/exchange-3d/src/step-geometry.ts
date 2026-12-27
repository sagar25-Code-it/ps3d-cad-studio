/**
 * The neutral exact-shape model that the STEP writer puts on paper and the STEP reader builds up.
 *
 * It is deliberately a small B-rep: analytic surfaces (plane, cylinder, cone, sphere, torus) plus the two swept forms
 * (linear extrusion and revolution) over analytic or B-spline curves. That is exactly the set of surfaces a feature
 * timeline of extrudes, revolves, holes, fillets and chamfers produces, so a part built from such a history can be
 * written as exact faces instead of triangles. Anything outside the set is written as the AP242 tessellated shape and
 * said to be tessellated, never dressed up as exact.
 *
 * Every length in this module is millimetres and every angle is radians, which is also what the written file declares,
 * so no scaling happens between the model and the file.
 */

export type StepVec3 = readonly [number, number, number];

/** A right-handed frame: the origin, the local Z (`axis`) and the local X (`refDirection`). Local Y is `axis x refDirection`. */
export interface StepPlacement {
  readonly origin: StepVec3;
  readonly axis: StepVec3;
  readonly refDirection: StepVec3;
}

export type StepCurve =
  | { readonly kind: "line"; readonly origin: StepVec3; readonly direction: StepVec3 }
  | { readonly kind: "circle"; readonly placement: StepPlacement; readonly radiusMm: number }
  | { readonly kind: "ellipse"; readonly placement: StepPlacement; readonly semiAxis1Mm: number; readonly semiAxis2Mm: number }
  | {
      readonly kind: "bspline";
      readonly degree: number;
      readonly controls: readonly StepVec3[];
      /** Distinct knot values, in step with `multiplicities`. */
      readonly knots: readonly number[];
      readonly multiplicities: readonly number[];
      /** Present only for a rational curve (a conic written exactly); one weight per control point. */
      readonly weights?: readonly number[];
    };

export type StepSurface =
  | { readonly kind: "plane"; readonly placement: StepPlacement }
  | { readonly kind: "cylinder"; readonly placement: StepPlacement; readonly radiusMm: number }
  | { readonly kind: "cone"; readonly placement: StepPlacement; readonly radiusMm: number; readonly semiAngleRad: number }
  | { readonly kind: "sphere"; readonly placement: StepPlacement; readonly radiusMm: number }
  | { readonly kind: "torus"; readonly placement: StepPlacement; readonly majorRadiusMm: number; readonly minorRadiusMm: number }
  | { readonly kind: "linear-extrusion"; readonly curve: StepCurve; readonly direction: StepVec3; readonly lengthMm: number }
  | { readonly kind: "revolution"; readonly curve: StepCurve; readonly axisOrigin: StepVec3; readonly axisDirection: StepVec3 };

/** An edge of the shell: two vertex indices and the curve between them, parametrised from the start vertex to the end vertex. */
export interface StepEdge {
  readonly startVertex: number;
  readonly endVertex: number;
  readonly curve: StepCurve;
}

export interface StepOrientedEdge {
  readonly edge: number;
  /** True when the edge runs start-to-end in this loop, false when the loop walks it backwards. */
  readonly forward: boolean;
}

export interface StepLoop {
  readonly edges: readonly StepOrientedEdge[];
}

/**
 * One face. `sameSense` says whether the face's outward normal is the surface's own normal; the loops always run
 * counter-clockwise seen from the outward side, which is what ISO 10303-42 asks of an advanced face.
 */
export interface StepFace {
  readonly surface: StepSurface;
  readonly sameSense: boolean;
  readonly outer: StepLoop;
  readonly inner: readonly StepLoop[];
  /** A short name for the face, carried into the file as the face's name so a reader can see where it came from. */
  readonly role: string;
}

export interface StepBrepSolid {
  readonly kind: "brep";
  readonly name: string;
  readonly vertices: readonly StepVec3[];
  readonly edges: readonly StepEdge[];
  readonly faces: readonly StepFace[];
}

export interface StepTessellatedSolid {
  readonly kind: "tessellated";
  readonly name: string;
  /** Flat [x,y,z,...] in millimetres. */
  readonly positionsMm: readonly number[];
  /** Flat triangle vertex indices. */
  readonly indices: readonly number[];
  /** Why there is no exact shape for this body, in plain words, repeated in the file header and to the user. */
  readonly reason: string;
}

export type StepSolid = StepBrepSolid | StepTessellatedSolid;

export const STEP_UNITS = ["mm", "in"] as const;
export type StepUnit = (typeof STEP_UNITS)[number];

export interface StepPart {
  /** A stable identifier; it becomes the PRODUCT id in the file. */
  readonly id: string;
  readonly name: string;
  readonly solids: readonly StepSolid[];
}

/** One placement of a part inside the assembly: the frame the part's own origin is moved to. */
export interface StepOccurrence {
  readonly id: string;
  readonly name: string;
  readonly partId: string;
  readonly placement: StepPlacement;
}

export interface StepAssembly {
  readonly id: string;
  readonly name: string;
  readonly occurrences: readonly StepOccurrence[];
}

export interface StepModel {
  readonly name: string;
  readonly unit: StepUnit;
  readonly parts: readonly StepPart[];
  /** Present when the file carries assembly structure; absent for a single part. */
  readonly assembly?: StepAssembly;
  /** What a person should know about this file: which bodies are exact and which are tessellated, and why. */
  readonly notes: readonly string[];
}

// ---------------------------------------------------------------------------------------------------------------------
// Vector helpers
// ---------------------------------------------------------------------------------------------------------------------

export function add(a: StepVec3, b: StepVec3): StepVec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function subtract(a: StepVec3, b: StepVec3): StepVec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale(a: StepVec3, factor: number): StepVec3 {
  return [a[0] * factor, a[1] * factor, a[2] * factor];
}

export function dot(a: StepVec3, b: StepVec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: StepVec3, b: StepVec3): StepVec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function length3(a: StepVec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

/** A unit vector, or undefined when the input is too short to have a direction. */
export function normalize(a: StepVec3): StepVec3 | undefined {
  const magnitude = length3(a);
  if (!(magnitude > 1e-12)) return undefined;
  return [a[0] / magnitude, a[1] / magnitude, a[2] / magnitude];
}

/** Any unit vector perpendicular to `axis`; used when a placement needs a reference direction and none is meaningful. */
export function perpendicularTo(axis: StepVec3): StepVec3 {
  const candidate: StepVec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return normalize(cross(axis, candidate)) ?? [1, 0, 0];
}

/** The local Y of a placement. */
export function placementY(placement: StepPlacement): StepVec3 {
  return cross(placement.axis, placement.refDirection);
}

// ---------------------------------------------------------------------------------------------------------------------
// Curve and surface evaluation
// ---------------------------------------------------------------------------------------------------------------------

/** The point of a B-spline at parameter `u` (de Boor, rational when weights are present). */
export function evaluateBspline(curve: Extract<StepCurve, { kind: "bspline" }>, u: number): StepVec3 {
  const knots = expandedKnots(curve);
  const degree = curve.degree;
  const controls = curve.controls;
  const last = controls.length - 1;
  let span = degree;
  while (span < last && u >= knots[span + 1]!) span += 1;
  const working: [number, number, number, number][] = [];
  for (let offset = 0; offset <= degree; offset += 1) {
    const index = span - degree + offset;
    const control = controls[index] ?? controls[last]!;
    const weight = curve.weights?.[index] ?? 1;
    working.push([control[0] * weight, control[1] * weight, control[2] * weight, weight]);
  }
  for (let round = 1; round <= degree; round += 1) {
    for (let slot = degree; slot >= round; slot -= 1) {
      const left = knots[span - degree + slot]!;
      const right = knots[span + 1 + slot - round]!;
      const alpha = right - left < 1e-14 ? 0 : (u - left) / (right - left);
      const before = working[slot - 1]!;
      const here = working[slot]!;
      working[slot] = [
        before[0] + (here[0] - before[0]) * alpha,
        before[1] + (here[1] - before[1]) * alpha,
        before[2] + (here[2] - before[2]) * alpha,
        before[3] + (here[3] - before[3]) * alpha
      ];
    }
  }
  const result = working[degree]!;
  const weight = result[3];
  return Math.abs(weight) < 1e-15 ? [result[0], result[1], result[2]] : [result[0] / weight, result[1] / weight, result[2] / weight];
}

/** The knot vector written out one entry per multiplicity, which is what de Boor needs. */
export function expandedKnots(curve: Extract<StepCurve, { kind: "bspline" }>): readonly number[] {
  const knots: number[] = [];
  curve.knots.forEach((knot, index) => {
    const multiplicity = Math.max(1, Math.trunc(curve.multiplicities[index] ?? 1));
    for (let repeat = 0; repeat < multiplicity; repeat += 1) knots.push(knot);
  });
  return knots;
}

/** The parameter range a curve is evaluated over: angles in radians for the analytic curves, the knot span for a B-spline. */
export function curveDomain(curve: StepCurve): readonly [number, number] {
  if (curve.kind === "bspline") {
    const knots = expandedKnots(curve);
    return [knots[curve.degree] ?? 0, knots[curve.controls.length] ?? 1];
  }
  if (curve.kind === "line") return [0, 1];
  return [0, Math.PI * 2];
}

export function evaluateCurve(curve: StepCurve, u: number): StepVec3 {
  switch (curve.kind) {
    case "line":
      return add(curve.origin, scale(curve.direction, u));
    case "circle": {
      const y = placementY(curve.placement);
      return add(curve.placement.origin, add(scale(curve.placement.refDirection, curve.radiusMm * Math.cos(u)), scale(y, curve.radiusMm * Math.sin(u))));
    }
    case "ellipse": {
      const y = placementY(curve.placement);
      return add(curve.placement.origin, add(scale(curve.placement.refDirection, curve.semiAxis1Mm * Math.cos(u)), scale(y, curve.semiAxis2Mm * Math.sin(u))));
    }
    case "bspline":
      return evaluateBspline(curve, wrappedParameter(curve, u));
  }
}

/** A closed B-spline goes round again past its end; a face whose boundary crosses the join asks for such parameters. */
function wrappedParameter(curve: Extract<StepCurve, { kind: "bspline" }>, u: number): number {
  const [start, end] = curveDomain(curve);
  if ((u >= start && u <= end) || !(end > start)) return u;
  if (length3(subtract(evaluateBspline(curve, start), evaluateBspline(curve, end))) > 1e-6) return u;
  return start + ((((u - start) % (end - start)) + (end - start)) % (end - start));
}

/** Rotates `point` about the line through `origin` along the unit `axis` by `angle` radians (Rodrigues). */
export function rotateAbout(point: StepVec3, origin: StepVec3, axis: StepVec3, angle: number): StepVec3 {
  const offset = subtract(point, origin);
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const parallel = scale(axis, dot(offset, axis));
  const perpendicular = subtract(offset, parallel);
  const turned = add(scale(perpendicular, cosine), scale(cross(axis, perpendicular), sine));
  return add(origin, add(parallel, turned));
}

export function evaluateSurface(surface: StepSurface, u: number, v: number): StepVec3 {
  switch (surface.kind) {
    case "plane":
      return add(surface.placement.origin, add(scale(surface.placement.refDirection, u), scale(placementY(surface.placement), v)));
    case "cylinder": {
      const radial = radialDirection(surface.placement, u);
      return add(surface.placement.origin, add(scale(radial, surface.radiusMm), scale(surface.placement.axis, v)));
    }
    case "cone": {
      const radial = radialDirection(surface.placement, u);
      const radius = surface.radiusMm + v * Math.tan(surface.semiAngleRad);
      return add(surface.placement.origin, add(scale(radial, radius), scale(surface.placement.axis, v)));
    }
    case "sphere": {
      const radial = radialDirection(surface.placement, u);
      return add(surface.placement.origin, add(scale(radial, surface.radiusMm * Math.cos(v)), scale(surface.placement.axis, surface.radiusMm * Math.sin(v))));
    }
    case "torus": {
      const radial = radialDirection(surface.placement, u);
      const distance = surface.majorRadiusMm + surface.minorRadiusMm * Math.cos(v);
      return add(surface.placement.origin, add(scale(radial, distance), scale(surface.placement.axis, surface.minorRadiusMm * Math.sin(v))));
    }
    case "linear-extrusion":
      return add(evaluateCurve(surface.curve, u), scale(surface.direction, v));
    case "revolution":
      return rotateAbout(evaluateCurve(surface.curve, v), surface.axisOrigin, surface.axisDirection, u);
  }
}

function radialDirection(placement: StepPlacement, u: number): StepVec3 {
  const y = placementY(placement);
  return add(scale(placement.refDirection, Math.cos(u)), scale(y, Math.sin(u)));
}

/**
 * The (u, v) of a point that lies on a surface. The angular coordinate comes back in (-pi, pi]; a caller walking a face
 * boundary has to unwrap it, because a face may span the seam.
 */
export function surfaceParametersOf(surface: StepSurface, point: StepVec3): readonly [number, number] {
  switch (surface.kind) {
    case "plane": {
      const offset = subtract(point, surface.placement.origin);
      return [dot(offset, surface.placement.refDirection), dot(offset, placementY(surface.placement))];
    }
    case "cylinder":
    case "cone": {
      const offset = subtract(point, surface.placement.origin);
      return [angleIn(surface.placement, offset), dot(offset, surface.placement.axis)];
    }
    case "sphere": {
      const offset = subtract(point, surface.placement.origin);
      const height = dot(offset, surface.placement.axis);
      const radial = Math.hypot(dot(offset, surface.placement.refDirection), dot(offset, placementY(surface.placement)));
      return [angleIn(surface.placement, offset), Math.atan2(height, radial)];
    }
    case "torus": {
      const offset = subtract(point, surface.placement.origin);
      const height = dot(offset, surface.placement.axis);
      const radial = Math.hypot(dot(offset, surface.placement.refDirection), dot(offset, placementY(surface.placement)));
      return [angleIn(surface.placement, offset), Math.atan2(height, radial - surface.majorRadiusMm)];
    }
    case "linear-extrusion": {
      const height = dot(subtract(point, evaluateCurve(surface.curve, curveDomain(surface.curve)[0])), surface.direction);
      const base = subtract(point, scale(surface.direction, height));
      return [closestCurveParameter(surface.curve, base), height];
    }
    case "revolution": {
      // The angle is measured from the plane the swept curve itself lies in, so parameter 0 is the curve as written.
      const placement: StepPlacement = { origin: surface.axisOrigin, axis: surface.axisDirection, refDirection: revolutionReference(surface) };
      const angle = angleIn(placement, subtract(point, surface.axisOrigin));
      return [angle, closestCurveParameter(surface.curve, rotateAbout(point, surface.axisOrigin, surface.axisDirection, -angle))];
    }
  }
}

function angleIn(placement: StepPlacement, offset: StepVec3): number {
  return Math.atan2(dot(offset, placementY(placement)), dot(offset, placement.refDirection));
}

/**
 * A reference direction perpendicular to a surface of revolution's axis and pointing at the swept curve, so the angle of a
 * point on the surface is zero where the curve itself is. A curve that sits on the axis has no such direction; any
 * perpendicular will do there, because every point of that (degenerate) surface is on the axis anyway.
 */
function revolutionReference(surface: Extract<StepSurface, { kind: "revolution" }>): StepVec3 {
  const [start, end] = curveDomain(surface.curve);
  for (const u of [start, (start + end) / 2, end]) {
    const point = evaluateCurve(surface.curve, u);
    const offset = subtract(point, surface.axisOrigin);
    const radial = normalize(subtract(offset, scale(surface.axisDirection, dot(offset, surface.axisDirection))));
    if (radial !== undefined) return radial;
  }
  return perpendicularTo(surface.axisDirection);
}

/** The curve parameter whose point is nearest `target`, found by sampling and then bisecting; good to about 1e-6 of the span. */
export function closestCurveParameter(curve: StepCurve, target: StepVec3): number {
  // A line has no ends of its own, so its parameter is the projection rather than a search over a range.
  if (curve.kind === "line") return dot(subtract(target, curve.origin), curve.direction) / (dot(curve.direction, curve.direction) || 1);
  const [start, end] = curveDomain(curve);
  const samples = 64;
  let best = start;
  let bestDistance = Infinity;
  for (let index = 0; index <= samples; index += 1) {
    const u = start + ((end - start) * index) / samples;
    const distance = length3(subtract(evaluateCurve(curve, u), target));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = u;
    }
  }
  let window = (end - start) / samples;
  for (let round = 0; round < 40 && window > (end - start) * 1e-9; round += 1) {
    const left = Math.max(start, best - window);
    const right = Math.min(end, best + window);
    const leftDistance = length3(subtract(evaluateCurve(curve, left), target));
    const rightDistance = length3(subtract(evaluateCurve(curve, right), target));
    if (leftDistance < bestDistance) {
      bestDistance = leftDistance;
      best = left;
    }
    if (rightDistance < bestDistance) {
      bestDistance = rightDistance;
      best = right;
    }
    window /= 2;
  }
  return best;
}
