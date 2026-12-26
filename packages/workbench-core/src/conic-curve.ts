import { chordErrorBoundMm } from "./tessellation.js";
import type { SketchEntity, Vec2 } from "./types.js";

/**
 * The Conic Curve: an exact rational quadratic Bezier arc.
 *
 * A conic is stored as its start point, its end point, its apex (the point where the two end tangents meet) and rho. The curve is
 *
 *     C(t) = ((1-t)^2 P0 + 2 w t (1-t) P1 + t^2 P2) / ((1-t)^2 + 2 w t (1-t) + t^2),   w = rho / (1 - rho)
 *
 * with P0 the start, P1 the apex and P2 the end. At t = 1/2 the curve is at M + rho (P1 - M), where M is the middle of the chord, so
 * rho is how far the "shoulder" of the curve sits between the chord (0) and the apex (1). Below 0.5 the arc is an ellipse arc, at
 * exactly 0.5 a parabola and above 0.5 a hyperbola arc. Nothing here approximates the curve except `sampleConic`, which flattens it
 * to straight edges that stay within a stated distance of it.
 *
 * Everything in this file depends on nothing but plain numbers, so the sketch, the solver bridge, the profile engine and the export
 * writers can all share one definition of the curve.
 */

export type ConicEntity = Extract<SketchEntity, { readonly kind: "conic" }>;

/** The geometry that defines a conic arc, without the entity wrapper. */
export interface ConicShape {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly apex: Vec2;
  readonly rho: number;
}

export const CONIC_RHO_MIN = 0.01;
export const CONIC_RHO_MAX = 0.99;
export const CONIC_RHO_DEFAULT = 0.5;

/** The most straight edges one conic is flattened into. */
export const MAX_CONIC_SEGMENTS = 2048;
/** The sagitta (distance from a drawn edge to the true curve) the display and hit-testing keep: the same 0.01 mm the other sketch curves use. */
export const CONIC_CHORD_TOLERANCE_MM = 0.01;

export type ConicClass = "ellipse" | "parabola" | "hyperbola";

/** Which kind of conic arc a rho gives: below 0.5 an ellipse arc, exactly 0.5 a parabola, above 0.5 a hyperbola arc. */
export function conicClassOf(rho: number): ConicClass {
  return rho < 0.5 - 1e-12 ? "ellipse" : rho > 0.5 + 1e-12 ? "hyperbola" : "parabola";
}

/** The weight of the apex in the rational Bezier form: 1 for a parabola, below 1 an ellipse, above 1 a hyperbola. */
export function conicWeight(rho: number): number {
  return rho / (1 - rho);
}

/** Whether a rho is one a conic may hold (0.01 to 0.99). */
export function isValidConicRho(rho: number): boolean {
  return Number.isFinite(rho) && rho >= CONIC_RHO_MIN - 1e-12 && rho <= CONIC_RHO_MAX + 1e-12;
}

/** The part of a conic entity that defines its curve. */
export function conicShapeOf(entity: ConicShape): ConicShape {
  return { start: entity.start, end: entity.end, apex: entity.apex, rho: entity.rho };
}

const lerp2 = (a: Vec2, b: Vec2, s: number): Vec2 => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];

/** The middle of the chord from start to end. */
export function conicChordMid(conic: ConicShape): Vec2 {
  return [(conic.start[0] + conic.end[0]) / 2, (conic.start[1] + conic.end[1]) / 2];
}

/** The point of the curve at t = 1/2: between the middle of the chord and the apex, rho of the way. The handle that sets rho sits here. */
export function conicShoulderPoint(conic: ConicShape): Vec2 {
  return lerp2(conicChordMid(conic), conic.apex, conic.rho);
}

/**
 * The rho that puts the shoulder as near to `point` as the curve allows: the projection of the point onto the line from the middle of
 * the chord to the apex, clamped to the range a conic may hold. Undefined when the apex is on the chord's middle (no direction to measure along).
 */
export function conicRhoFromPoint(start: Vec2, end: Vec2, apex: Vec2, point: Vec2): number | undefined {
  const mid: Vec2 = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const dx = apex[0] - mid[0];
  const dy = apex[1] - mid[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared < 1e-18) return undefined;
  const rho = ((point[0] - mid[0]) * dx + (point[1] - mid[1]) * dy) / lengthSquared;
  return Math.min(CONIC_RHO_MAX, Math.max(CONIC_RHO_MIN, rho));
}

/** Twice the signed area of the triangle start, apex, end (positive when it runs counter-clockwise); zero when the three are in line. */
export function conicTurn(conic: Pick<ConicShape, "start" | "apex" | "end">): number {
  return (conic.apex[0] - conic.start[0]) * (conic.end[1] - conic.start[1]) - (conic.apex[1] - conic.start[1]) * (conic.end[0] - conic.start[0]);
}

/**
 * Why a conic cannot be drawn, or undefined when it can: ends too close together, an apex in line with the ends (the curve would be a
 * straight line, with no bulge to be a conic), or a rho outside 0.01 to 0.99.
 */
export function conicProblem(conic: ConicShape, minimumMm = 0.01): string | undefined {
  const points = [conic.start, conic.end, conic.apex];
  if (points.some((point) => !Number.isFinite(point[0]) || !Number.isFinite(point[1]))) return "has a point that is not a finite number.";
  if (!isValidConicRho(conic.rho)) return `has rho = ${conic.rho}; a conic needs rho between ${CONIC_RHO_MIN} and ${CONIC_RHO_MAX} (below 0.5 an ellipse arc, 0.5 a parabola, above 0.5 a hyperbola arc).`;
  const chord = Math.hypot(conic.end[0] - conic.start[0], conic.end[1] - conic.start[1]);
  if (chord < minimumMm) return `has its start and end ${chord} mm apart; they must be at least ${minimumMm} mm apart.`;
  // The apex's distance from the chord, against the chord's own length: a curve with no bulge is a straight line.
  const height = Math.abs(conicTurn(conic)) / chord;
  if (height < Math.max(minimumMm, 1e-6 * chord)) return "has its apex in line with its start and end, so the curve would be a straight line. Move the apex off the chord.";
  return undefined;
}

// ---------------------------------------------------------------- evaluation

interface Polynomial3 { readonly c0: number; readonly c1: number; readonly c2: number }

/** The numerator of C(t) as a polynomial in t, for one coordinate (index 0 or 1), and the shared denominator. */
function polynomials(conic: ConicShape, axis: 0 | 1): { readonly n: Polynomial3; readonly d: Polynomial3 } {
  const w = conicWeight(conic.rho);
  const p0 = conic.start[axis];
  const p1 = conic.apex[axis];
  const p2 = conic.end[axis];
  // (1-t)^2 = 1 - 2t + t^2;  2 w t (1-t) = 2 w t - 2 w t^2;  t^2.
  return {
    n: { c0: p0, c1: -2 * p0 + 2 * w * p1, c2: p0 - 2 * w * p1 + p2 },
    d: { c0: 1, c1: 2 * w - 2, c2: 2 - 2 * w }
  };
}

/** The point of the conic at parameter t (0 to 1): exact for the rational quadratic form. */
export function conicPointAt(conic: ConicShape, t: number): Vec2 {
  if (t <= 0) return conic.start;
  if (t >= 1) return conic.end;
  const w = conicWeight(conic.rho);
  const b0 = (1 - t) * (1 - t);
  const b1 = 2 * w * t * (1 - t);
  const b2 = t * t;
  const sum = b0 + b1 + b2;
  return [(b0 * conic.start[0] + b1 * conic.apex[0] + b2 * conic.end[0]) / sum, (b0 * conic.start[1] + b1 * conic.apex[1] + b2 * conic.end[1]) / sum];
}

/** The velocity C'(t) of the curve (not unit length); at the ends it points along the end tangents, 2w times the leg. */
export function conicVelocityAt(conic: ConicShape, t: number): Vec2 {
  const w = conicWeight(conic.rho);
  const b0 = (1 - t) * (1 - t);
  const b1 = 2 * w * t * (1 - t);
  const b2 = t * t;
  const sum = b0 + b1 + b2;
  const d0 = -2 * (1 - t);
  const d1 = 2 * w * (1 - 2 * t);
  const d2 = 2 * t;
  const dSum = d0 + d1 + d2;
  const x = (b0 * conic.start[0] + b1 * conic.apex[0] + b2 * conic.end[0]) / sum;
  const y = (b0 * conic.start[1] + b1 * conic.apex[1] + b2 * conic.end[1]) / sum;
  return [
    (d0 * conic.start[0] + d1 * conic.apex[0] + d2 * conic.end[0] - x * dSum) / sum,
    (d0 * conic.start[1] + d1 * conic.apex[1] + d2 * conic.end[1] - y * dSum) / sum
  ];
}

/** The unit tangent at parameter t, in the direction the curve runs (start to end). Undefined where the curve has no direction. */
export function conicTangentAt(conic: ConicShape, t: number): Vec2 | undefined {
  const v = conicVelocityAt(conic, Math.min(1, Math.max(0, t)));
  const length = Math.hypot(v[0], v[1]);
  return length < 1e-15 ? undefined : [v[0] / length, v[1] / length];
}

/** The unit direction the curve leaves its start in (toward the apex) and arrives at its end in (away from the apex). */
export function conicEndTangents(conic: ConicShape): { readonly start: Vec2; readonly end: Vec2 } {
  const unit = (from: Vec2, to: Vec2): Vec2 => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return length < 1e-15 ? [0, 0] : [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  };
  return { start: unit(conic.start, conic.apex), end: unit(conic.apex, conic.end) };
}

/** The part of the conic from parameter t0 to t1 as a conic of its own (a rational quadratic sub-arc, found by blossoming). */
export function conicSubArc(conic: ConicShape, t0: number, t1: number): ConicShape {
  if (t0 <= 0 && t1 >= 1) return conicShapeOf(conic);
  const w = conicWeight(conic.rho);
  // Homogeneous control points (w P, w): the blossom b(u, v) = (1-u)(1-v) H0 + ((1-u) v + u (1-v)) H1 + u v H2.
  const blossom = (u: number, v: number): { readonly x: number; readonly y: number; readonly weight: number } => {
    const a = (1 - u) * (1 - v);
    const b = (1 - u) * v + u * (1 - v);
    const c = u * v;
    return {
      x: a * conic.start[0] + b * w * conic.apex[0] + c * conic.end[0],
      y: a * conic.start[1] + b * w * conic.apex[1] + c * conic.end[1],
      weight: a + b * w + c
    };
  };
  const q0 = blossom(t0, t0);
  const q1 = blossom(t0, t1);
  const q2 = blossom(t1, t1);
  const start: Vec2 = [q0.x / q0.weight, q0.y / q0.weight];
  const end: Vec2 = [q2.x / q2.weight, q2.y / q2.weight];
  const apex: Vec2 = [q1.x / q1.weight, q1.y / q1.weight];
  const weight = q1.weight / Math.sqrt(q0.weight * q2.weight);
  return { start, end, apex, rho: weight / (1 + weight) };
}

/** The parameters t in (0, 1) where the curve's x or y is at an extreme: the roots of a quadratic, exact. */
function extremeParameters(conic: ConicShape): readonly number[] {
  const found: number[] = [];
  for (const axis of [0, 1] as const) {
    const { n, d } = polynomials(conic, axis);
    // (N' D - N D') as a quadratic: c0 + c1 t + c2 t^2.
    const q0 = n.c1 * d.c0 - n.c0 * d.c1;
    const q1 = 2 * (n.c2 * d.c0 - n.c0 * d.c2);
    const q2 = n.c2 * d.c1 - n.c1 * d.c2;
    const scale = Math.max(Math.abs(q0), Math.abs(q1), Math.abs(q2), 1e-300);
    if (Math.abs(q2) <= 1e-12 * scale) {
      if (Math.abs(q1) > 1e-12 * scale) found.push(-q0 / q1);
      continue;
    }
    const discriminant = q1 * q1 - 4 * q2 * q0;
    if (discriminant < 0) continue;
    const root = Math.sqrt(discriminant);
    found.push((-q1 - root) / (2 * q2), (-q1 + root) / (2 * q2));
  }
  return found.filter((t) => t > 0 && t < 1);
}

/** The exact bounding box of the curve: the ends and the points where x or y is extreme. */
export function conicExtents(conic: ConicShape): { readonly min: Vec2; readonly max: Vec2 } {
  const points = [conic.start, conic.end, ...extremeParameters(conic).map((t) => conicPointAt(conic, t))];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point[0] < minX) minX = point[0];
    if (point[0] > maxX) maxX = point[0];
    if (point[1] < minY) minY = point[1];
    if (point[1] > maxY) maxY = point[1];
  }
  return { min: [minX, minY], max: [maxX, maxY] };
}

// ---------------------------------------------------------------- sampling

export interface ConicSamples {
  /** The points along the curve, the first exactly the start and the last exactly the end. */
  readonly points: readonly Vec2[];
  /** The curve parameter t (0 to 1) of every point. */
  readonly params: readonly number[];
  /** How far along the curve each point is, 0 to 1 by length. */
  readonly fractions: readonly number[];
}

/**
 * The conic flattened into straight edges that stay within `chordTolMm` of it (the largest distance between an edge and the curve it
 * stands for, measured at a quarter, a half and three quarters of every edge), never more than MAX_CONIC_SEGMENTS edges. Edges
 * crowd where the curve bends: at rho near 0 or 1 the curve turns sharply near its middle or near its ends.
 */
export function sampleConic(conic: ConicShape, chordTolMm: number = CONIC_CHORD_TOLERANCE_MM): ConicSamples {
  const tolerance = Math.max(chordTolMm, 1e-9);
  const points: Vec2[] = [conic.start];
  const params: number[] = [0];
  const maxDepth = Math.round(Math.log2(MAX_CONIC_SEGMENTS));
  const deviation = (a: Vec2, b: Vec2, t0: number, t1: number): number => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const chord = Math.hypot(dx, dy);
    let worst = 0;
    for (const s of [0.25, 0.5, 0.75]) {
      const p = conicPointAt(conic, t0 + (t1 - t0) * s);
      const gap = chord < 1e-12 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs(dx * (a[1] - p[1]) - (a[0] - p[0]) * dy) / chord;
      if (gap > worst) worst = gap;
    }
    return worst;
  };
  const split = (t0: number, a: Vec2, t1: number, b: Vec2, depth: number): void => {
    if (depth < 2 || (depth < maxDepth && deviation(a, b, t0, t1) > tolerance)) {
      const tm = (t0 + t1) / 2;
      const m = conicPointAt(conic, tm);
      split(t0, a, tm, m, depth + 1);
      split(tm, m, t1, b, depth + 1);
      return;
    }
    points.push(b);
    params.push(t1);
  };
  split(0, conic.start, 1, conic.end, 0);
  const cumulative: number[] = [0];
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    cumulative.push(cumulative[index - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cumulative[cumulative.length - 1]! > 0 ? cumulative[cumulative.length - 1]! : 1;
  return { points, params, fractions: cumulative.map((value) => value / total) };
}

/** The conic flattened to the shared relative chord-error rule (1/2,000 of its size, at most 0.01 mm): what geometry that becomes a solid follows. */
export function sampleConicToBound(conic: ConicShape, options: { readonly capMm?: number; readonly relative?: number } = {}): ConicSamples {
  const extents = conicExtents(conic);
  const size = Math.max(extents.max[0] - extents.min[0], extents.max[1] - extents.min[1]);
  return sampleConic(conic, chordErrorBoundMm(size, options.capMm, options.relative));
}

/** Just the points of the flattened curve. */
export function conicPolyline(conic: ConicShape, chordTolMm: number = CONIC_CHORD_TOLERANCE_MM): readonly Vec2[] {
  return sampleConic(conic, chordTolMm).points;
}

/** The length of the curve, from a flattening fine enough that the error is far below any dimension a sketch shows. */
export function conicLengthMm(conic: ConicShape): number {
  const samples = sampleConic(conic, 1e-4).points;
  let total = 0;
  for (let index = 1; index < samples.length; index += 1) total += Math.hypot(samples[index]![0] - samples[index - 1]![0], samples[index]![1] - samples[index - 1]![1]);
  return total;
}

/** The curve parameter t for a position along the flattened curve given as a fraction of its length (inverse of `fractions`). */
export function conicParamAtFraction(samples: Pick<ConicSamples, "params" | "fractions">, fraction: number): number {
  const { params, fractions } = samples;
  if (fraction <= 0) return 0;
  if (fraction >= 1) return 1;
  let low = 0;
  let high = fractions.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (fractions[middle]! <= fraction) low = middle; else high = middle;
  }
  const f0 = fractions[low]!;
  const f1 = fractions[high]!;
  const share = f1 > f0 ? (fraction - f0) / (f1 - f0) : 0;
  return params[low]! + (params[high]! - params[low]!) * share;
}

/** The distance from a point to the flattened curve (within the flattening tolerance of the true distance), and the nearest parameter. */
export function nearestOnConic(conic: ConicShape, point: Vec2, chordTolMm: number = CONIC_CHORD_TOLERANCE_MM): { readonly distanceMm: number; readonly t: number; readonly point: Vec2 } {
  const { points, params } = sampleConic(conic, chordTolMm);
  let best = { distanceMm: Infinity, t: 0, point: conic.start as Vec2 };
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSquared = dx * dx + dy * dy;
    const share = lengthSquared < 1e-18 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared));
    const foot: Vec2 = [a[0] + dx * share, a[1] + dy * share];
    const gap = Math.hypot(point[0] - foot[0], point[1] - foot[1]);
    if (gap < best.distanceMm) best = { distanceMm: gap, t: params[index - 1]! + (params[index]! - params[index - 1]!) * share, point: foot };
  }
  return best;
}

// ---------------------------------------------------------------- area

/**
 * I(w) = integral over s from 0 to infinity of s^2 / (s^2 + 2 w s + 1)^2 ds, the shape factor of a conic's segment. In closed form
 * (theta = acos w for an ellipse arc, eta = acosh w for a hyperbola arc): (theta - sin theta cos theta) / (2 sin^3 theta), and
 * (sinh eta cosh eta - eta) / (2 sinh^3 eta). It is 1/3 at w = 1, the parabola.
 */
function segmentShapeFactor(w: number): number {
  const gap = w - 1;
  if (Math.abs(gap) < 1e-6) return 1 / 3 - gap / 5;
  if (w < 1) {
    const theta = Math.acos(Math.max(-1, w));
    const sin = Math.sin(theta);
    return (theta - sin * Math.cos(theta)) / (2 * sin * sin * sin);
  }
  const eta = Math.acosh(w);
  const sinh = Math.sinh(eta);
  return (sinh * Math.cosh(eta) - eta) / (2 * sinh * sinh * sinh);
}

/**
 * The signed area between the curve and its chord, exactly: positive when the curve bulges to the right of the chord's direction
 * (the loop "curve out, chord back" then runs counter-clockwise). It equals (twice the triangle's area) * w * I(w): for a parabola two
 * thirds of the triangle start-apex-end, and for a circular quarter arc pi/4 - 1/2 of the unit square's corner.
 */
export function conicSegmentSignedArea(conic: ConicShape): number {
  const w = conicWeight(conic.rho);
  return conicTurn(conic) * w * segmentShapeFactor(w);
}

/** The area between the curve and its chord (always positive). */
export function conicSegmentArea(conic: ConicShape): number {
  return Math.abs(conicSegmentSignedArea(conic));
}

/**
 * Twice the integral of (x dy - y dx) along the curve from t0 to t1, about `origin`, exactly. The chord part is a cross product;
 * the part between the chord and the curve is twice the signed segment area of the sub-arc. A closed outline's area is half the sum of these over its edges.
 */
export function conicCross2(conic: ConicShape, t0: number, t1: number, origin: Vec2): number {
  const piece = conicSubArc(conic, t0, t1);
  const ax = piece.start[0] - origin[0];
  const ay = piece.start[1] - origin[1];
  const bx = piece.end[0] - origin[0];
  const by = piece.end[1] - origin[1];
  return ax * by - bx * ay + 2 * conicSegmentSignedArea(piece);
}
