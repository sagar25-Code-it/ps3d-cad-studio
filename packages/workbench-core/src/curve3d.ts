import type { Vec3 } from "./types.js";

/**
 * 3D curves: a path of points in space, or the projection of sketch curves onto a surface. Both are one kind of timeline step ("curve3d",
 * built with the reference-step machinery of reference-feature.ts), so a curve is renamed, suppressed, rolled back, reordered, edited and
 * deleted like a construction plane, and it is saved with the project.
 *
 * What this is and is not: the path is a list of 3D points joined by straight segments or by a smooth spline through them. It is drawn
 * in the Part view, has a length, can be the path of a sweep, and can be projected onto surfaces. It is not a sketch: it has no 3D
 * constraints or dimensions (the sketch solver is two-dimensional), so its points are placed by typing, picking or dragging them.
 *
 * This file is pure (no geometry beyond the curve's own sampling): the types, the limits, the sampling of a spline through points, the
 * length and the checks of a saved or incoming curve. Ray casting a curve onto a surface is in workbench-geometry (curve-project.ts).
 */

export const CURVE3D_MIN_POINTS = 2;
export const CURVE3D_MAX_POINTS = 500;
/** The most curves of this kind a part holds. */
export const CURVE3D_MAX_CURVES = 128;
/** The most separate strands (runs of a projected curve) one projection step keeps. */
export const CURVE3D_MAX_STRANDS = 64;
/** Coordinates of a point: the same reach as construction points (millimetres, either sign). */
export const CURVE3D_MAX_COORDINATE_MM = 100_000;
export const CURVE3D_MIN_SAMPLES = 8;
export const CURVE3D_MAX_SAMPLES = 500;
export const CURVE3D_MIN_TOLERANCE_MM = 0.001;
export const CURVE3D_MAX_TOLERANCE_MM = 10;
export const CURVE3D_DEFAULT_SAMPLES = 120;
export const CURVE3D_DEFAULT_TOLERANCE_MM = 0.01;

export type Curve3DType = "polyline" | "spline";

/** One run of a curve: its points in order, and whether it closes back on its first point (the closing segment is not stored). */
export interface Curve3DStrand {
  /** The sketch curve it came from ("Circle 1"), or "Path" for a typed path. */
  readonly name: string;
  readonly closed: boolean;
  readonly points: readonly Vec3[];
  /** True when a smooth spline passes through the points; false when they are joined by straight segments. */
  readonly smooth: boolean;
}

/** What a projection takes its curves from: the curves of a finished sketch, or another 3D curve of the timeline (by its item id). */
export type Curve3DSource =
  | { readonly kind: "sketch"; readonly sketchFeatureId: string; /** The curves to project (all drawn, non-construction curves when absent). */ readonly entityIds?: readonly string[] }
  | { readonly kind: "curve3d"; readonly curveId: string };

/** What a projection lands on. */
export type Curve3DTarget =
  | { readonly kind: "plane"; readonly originMm: Vec3; readonly normalMm: Vec3 }
  | { readonly kind: "cylinder"; readonly originMm: Vec3; readonly axisMm: Vec3; readonly radiusMm: number }
  /** One face of a body by the name its B-rep gives it, ray cast against that face's triangles. */
  | { readonly kind: "face"; readonly bodyId: string; readonly faceKey: string }
  /** The whole mesh of a body. */
  | { readonly kind: "body"; readonly bodyId: string };

/** The line each sample is projected along: the sketch normal, a world axis, or the line through the sample and a point. */
export type Curve3DDirection =
  | { readonly kind: "sketch-normal" }
  | { readonly kind: "axis"; readonly axis: "x" | "y" | "z" }
  | { readonly kind: "toward-point"; readonly pointMm: Vec3 };

export interface Curve3DProjection {
  readonly source: Curve3DSource;
  readonly target: Curve3DTarget;
  readonly direction: Curve3DDirection;
  /** The result is simplified until no point is further than this from the line through its neighbours. */
  readonly toleranceMm: number;
  /** How many points each source curve is sampled at (before simplifying). */
  readonly maxSamples: number;
}

/** A curve that had samples with nothing to land on: how many of its samples missed. */
export interface Curve3DMiss {
  readonly curve: string;
  readonly missed: number;
  readonly of: number;
}

export type Curve3DDefinition =
  | { readonly kind: "path"; readonly type: Curve3DType; readonly closed: boolean; readonly points: readonly Vec3[] }
  /** `strands` and `missed` are the result of the last time the projection was worked out; they are replaced whenever its inputs change. */
  | { readonly kind: "projection"; readonly projection: Curve3DProjection; readonly strands: readonly Curve3DStrand[]; readonly missed: readonly Curve3DMiss[] };

/** A 3D curve as the part holds it. */
export interface Curve3D {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly definition: Curve3DDefinition;
}

// ---------------------------------------------------------------------------------------------
// Strands and sampling
// ---------------------------------------------------------------------------------------------

/** The strands a curve is made of: one for a path, the projected runs for a projection. */
export function curve3dStrands(definition: Curve3DDefinition): readonly Curve3DStrand[] {
  if (definition.kind === "path") return [{ name: "Path", closed: definition.closed, points: definition.points, smooth: definition.type === "spline" }];
  return definition.strands;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Points of a smooth curve per span between two neighbouring points, and the most points one sampled curve is given. */
const SAMPLES_PER_SPAN = 16;
const MAX_SAMPLED_POINTS = 4000;

/**
 * A centripetal Catmull-Rom spline through the points: it passes through every one, does not loop or overshoot at uneven spacing, and is
 * defined per span from the four points around it, so moving one point changes only the neighbouring spans.
 */
function splineSpan(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const knot = (a: Vec3, b: Vec3, previous: number): number => previous + Math.max(Math.sqrt(norm(sub(b, a))), 1e-6);
  const t0 = 0;
  const t1 = knot(p0, p1, t0);
  const t2 = knot(p1, p2, t1);
  const t3 = knot(p2, p3, t2);
  const u = t1 + (t2 - t1) * t;
  const a1 = lerp(p0, p1, (u - t0) / (t1 - t0));
  const a2 = lerp(p1, p2, (u - t1) / (t2 - t1));
  const a3 = lerp(p2, p3, (u - t2) / (t3 - t2));
  const b1 = lerp(a1, a2, (u - t0) / (t2 - t0));
  const b2 = lerp(a2, a3, (u - t1) / (t3 - t1));
  return lerp(b1, b2, (u - t1) / (t2 - t1));
}

/**
 * The strand as a polyline: its own points when it is straight, a sampled spline through them when it is smooth. A closed strand does not
 * repeat its first point at the end (use `closedLoop` for that). A smooth strand of two points is a straight segment.
 */
export function strandPolyline(strand: Curve3DStrand): readonly Vec3[] {
  const points = strand.points;
  if (!strand.smooth || points.length < 3) return points;
  const spans = strand.closed ? points.length : points.length - 1;
  const perSpan = Math.max(2, Math.min(SAMPLES_PER_SPAN, Math.floor(MAX_SAMPLED_POINTS / spans)));
  const at = (index: number): Vec3 => {
    if (strand.closed) return points[((index % points.length) + points.length) % points.length]!;
    if (index < 0) { const a = points[0]!; const b = points[1]!; return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]]; }
    if (index >= points.length) { const a = points[points.length - 1]!; const b = points[points.length - 2]!; return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]]; }
    return points[index]!;
  };
  const out: Vec3[] = [];
  for (let span = 0; span < spans; span += 1) {
    for (let step = 0; step < perSpan; step += 1) out.push(splineSpan(at(span - 1), at(span), at(span + 1), at(span + 2), step / perSpan));
  }
  if (!strand.closed) out.push(points[points.length - 1]!);
  return out;
}

/** The polyline of a strand with a closed strand's first point repeated at the end, so it reads as a path with two ends. */
export function closedLoop(strand: Curve3DStrand): readonly Vec3[] {
  const line = strandPolyline(strand);
  return strand.closed && line.length > 0 ? [...line, line[0]!] : line;
}

export function polylineLengthMm(points: readonly Vec3[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) total += norm(sub(points[index]!, points[index - 1]!));
  return total;
}

/** The length of a curve in millimetres: along its sampled polyline (and the closing segment of a closed one), summed over its strands. */
export function curve3dLengthMm(definition: Curve3DDefinition): number {
  return curve3dStrands(definition).reduce((total, strand) => total + polylineLengthMm(closedLoop(strand)), 0);
}

/** How many points a curve holds (typed points of a path, or the stored points of all projected strands). */
export function curve3dPointCount(definition: Curve3DDefinition): number {
  return curve3dStrands(definition).reduce((total, strand) => total + strand.points.length, 0);
}

/** Every point of every strand, for bounds. */
export function curve3dBoundsPoints(definition: Curve3DDefinition): readonly Vec3[] {
  return curve3dStrands(definition).flatMap((strand) => strandPolyline(strand));
}

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

const num = (value: number): string => String(Number(value.toFixed(3)));

export function describeCurve3D(definition: Curve3DDefinition): string {
  if (definition.kind === "path") {
    return `${definition.type === "spline" ? "Smooth" : "Straight-segment"} ${definition.closed ? "closed " : ""}path through ${definition.points.length} points, ${num(curve3dLengthMm(definition))} mm long`;
  }
  const projection = definition.projection;
  const target = projection.target.kind === "plane" ? "a plane" : projection.target.kind === "cylinder" ? "a cylinder" : projection.target.kind === "face" ? "a face" : "a body";
  const missed = definition.missed.reduce((total, entry) => total + entry.missed, 0);
  return `Projection onto ${target}, ${definition.strands.length} ${definition.strands.length === 1 ? "curve" : "curves"}, ${num(curve3dLengthMm(definition))} mm long${missed > 0 ? `, ${missed} samples missed` : ""}`;
}

// ---------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(value).every((key) => keys.includes(key));

export function validCurvePoint(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every((component) => typeof component === "number" && Number.isFinite(component) && Math.abs(component) <= CURVE3D_MAX_COORDINATE_MM);
}

const validDirectionVector = (value: unknown): value is Vec3 => validCurvePoint(value) && norm(value) > 1e-9;

const validId = (value: unknown): value is string => typeof value === "string" && value.length >= 1 && value.length <= 160;

function validTarget(value: unknown): boolean {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "plane": return onlyKeys(value, ["kind", "originMm", "normalMm"]) && validCurvePoint(value.originMm) && validDirectionVector(value.normalMm);
    case "cylinder": return onlyKeys(value, ["kind", "originMm", "axisMm", "radiusMm"]) && validCurvePoint(value.originMm) && validDirectionVector(value.axisMm)
      && typeof value.radiusMm === "number" && Number.isFinite(value.radiusMm) && value.radiusMm > 0 && value.radiusMm <= CURVE3D_MAX_COORDINATE_MM;
    case "face": return onlyKeys(value, ["kind", "bodyId", "faceKey"]) && validId(value.bodyId) && typeof value.faceKey === "string" && value.faceKey.length >= 1 && value.faceKey.length <= 200;
    case "body": return onlyKeys(value, ["kind", "bodyId"]) && validId(value.bodyId);
    default: return false;
  }
}

function validDirection(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.kind === "sketch-normal") return onlyKeys(value, ["kind"]);
  if (value.kind === "axis") return onlyKeys(value, ["kind", "axis"]) && (value.axis === "x" || value.axis === "y" || value.axis === "z");
  if (value.kind === "toward-point") return onlyKeys(value, ["kind", "pointMm"]) && validCurvePoint(value.pointMm);
  return false;
}

function validSource(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.kind === "sketch") {
    if (!onlyKeys(value, ["kind", "sketchFeatureId", "entityIds"]) || !validId(value.sketchFeatureId)) return false;
    return !Object.hasOwn(value, "entityIds") || (Array.isArray(value.entityIds) && value.entityIds.length >= 1 && value.entityIds.length <= 64 && value.entityIds.every(validId));
  }
  return value.kind === "curve3d" && onlyKeys(value, ["kind", "curveId"]) && validId(value.curveId);
}

function validStrand(value: unknown): boolean {
  return isRecord(value) && onlyKeys(value, ["name", "closed", "points", "smooth"]) && typeof value.name === "string" && value.name.length >= 1 && value.name.length <= 120
    && typeof value.closed === "boolean" && typeof value.smooth === "boolean"
    && Array.isArray(value.points) && value.points.length >= 2 && value.points.length <= CURVE3D_MAX_POINTS && value.points.every(validCurvePoint);
}

/** Whether a stored or incoming definition is well formed: point counts 2 to 500, finite values within reach, and nothing but the known fields. */
export function validCurve3DDefinition(value: unknown): value is Curve3DDefinition {
  if (!isRecord(value)) return false;
  if (value.kind === "path") {
    return onlyKeys(value, ["kind", "type", "closed", "points"]) && (value.type === "polyline" || value.type === "spline") && typeof value.closed === "boolean"
      && Array.isArray(value.points) && value.points.length >= CURVE3D_MIN_POINTS && value.points.length <= CURVE3D_MAX_POINTS && value.points.every(validCurvePoint)
      && (!value.closed || value.points.length >= 3);
  }
  if (value.kind !== "projection" || !onlyKeys(value, ["kind", "projection", "strands", "missed"])) return false;
  const projection = value.projection;
  if (!isRecord(projection) || !onlyKeys(projection, ["source", "target", "direction", "toleranceMm", "maxSamples"])) return false;
  if (!validSource(projection.source) || !validTarget(projection.target) || !validDirection(projection.direction)) return false;
  if (typeof projection.toleranceMm !== "number" || !(projection.toleranceMm >= CURVE3D_MIN_TOLERANCE_MM) || projection.toleranceMm > CURVE3D_MAX_TOLERANCE_MM) return false;
  if (typeof projection.maxSamples !== "number" || !Number.isInteger(projection.maxSamples) || projection.maxSamples < CURVE3D_MIN_SAMPLES || projection.maxSamples > CURVE3D_MAX_SAMPLES) return false;
  if (!Array.isArray(value.strands) || value.strands.length > CURVE3D_MAX_STRANDS || !value.strands.every(validStrand)) return false;
  if (!Array.isArray(value.missed) || value.missed.length > CURVE3D_MAX_STRANDS) return false;
  return value.missed.every((entry) => isRecord(entry) && onlyKeys(entry, ["curve", "missed", "of"]) && typeof entry.curve === "string" && entry.curve.length >= 1 && entry.curve.length <= 120
    && Number.isInteger(entry.missed) && Number.isInteger(entry.of) && (entry.missed as number) >= 0 && (entry.of as number) >= (entry.missed as number) && (entry.of as number) <= CURVE3D_MAX_SAMPLES);
}

/** The reason a definition cannot be used, in a sentence that says what to change; undefined when it is fine. */
export function curve3dProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return "A 3D curve needs a definition.";
  if (value.kind === "path") {
    const points = value.points;
    if (!Array.isArray(points)) return "A 3D path needs a list of points.";
    if (points.length < CURVE3D_MIN_POINTS) return `A 3D path needs at least ${CURVE3D_MIN_POINTS} points; it has ${points.length}.`;
    if (points.length > CURVE3D_MAX_POINTS) return `A 3D path holds at most ${CURVE3D_MAX_POINTS} points; it has ${points.length}.`;
    const bad = points.findIndex((point) => !validCurvePoint(point));
    if (bad >= 0) return `Point ${bad + 1} must be three finite numbers, each within ${CURVE3D_MAX_COORDINATE_MM} mm of the origin.`;
    if (value.closed === true && points.length < 3) return "A closed path needs at least 3 points.";
    if (value.type !== "polyline" && value.type !== "spline") return "The path type is polyline (straight segments) or spline (smooth through the points).";
    if (typeof value.closed !== "boolean") return "Say whether the path is closed.";
    return validCurve3DDefinition(value) ? undefined : "The 3D path has fields it should not have.";
  }
  if (value.kind === "projection") return validCurve3DDefinition(value) ? undefined : "The projection is not well formed: it needs a source, a target, a direction, a tolerance of 0.001 to 10 mm and 8 to 500 samples.";
  return "A 3D curve is a path or a projection.";
}

/** The sketch features, curve items and bodies a definition reads, for ordering and for what goes when they go. */
export function curve3dDependencies(definition: Curve3DDefinition): { readonly sketchIds: readonly string[]; readonly curveIds: readonly string[]; readonly bodyIds: readonly string[] } {
  if (definition.kind === "path") return { sketchIds: [], curveIds: [], bodyIds: [] };
  const { source, target } = definition.projection;
  return {
    sketchIds: source.kind === "sketch" ? [source.sketchFeatureId] : [],
    curveIds: source.kind === "curve3d" ? [source.curveId] : [],
    bodyIds: target.kind === "face" || target.kind === "body" ? [target.bodyId] : []
  };
}

/** A point of the path, replaced (a new definition; the others are shared). Undefined for a projection, which has no typed points. */
export function withPathPoint(definition: Curve3DDefinition, index: number, point: Vec3): Curve3DDefinition | undefined {
  if (definition.kind !== "path" || index < 0 || index >= definition.points.length) return undefined;
  return { ...definition, points: definition.points.map((existing, at) => at === index ? point : existing) };
}
