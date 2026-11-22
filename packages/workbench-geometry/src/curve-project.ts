import { TriangleBvh } from "./mesh-bvh.js";

/**
 * Projecting curves onto a surface by ray casting. Each sample of a curve is a point; a line through it (along a direction) is cast
 * at the target and the nearest crossing, in either sense along the line, is where the sample lands. The target is a plane or a
 * cylinder (exact), or the triangles of a body or of one of its faces (the mesh code of mesh-bvh.ts). Samples whose line meets nothing
 * are misses: they are counted, never guessed. Runs of consecutive landed samples become strands (a curve that leaves the target and
 * comes back gives several), and each strand is simplified until no point is further than the tolerance from the line through its
 * neighbours.
 *
 * Pure geometry in world millimetres; no knowledge of sketches or of the timeline (the app resolves those, see curve3d-follow.ts).
 */

type V3 = readonly [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: V3, factor: number): V3 => [a[0] * factor, a[1] * factor, a[2] * factor];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const length = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export function unitOf(a: V3): V3 | undefined {
  const size = length(a);
  return size < 1e-12 ? undefined : scale(a, 1 / size);
}

/** A target ready to be hit. A mesh target holds the BVH built for it, so many samples cost one build. */
export type ProjectionSurface =
  | { readonly kind: "plane"; readonly originMm: V3; readonly normal: V3 }
  | { readonly kind: "cylinder"; readonly originMm: V3; readonly axis: V3; readonly radiusMm: number }
  | { readonly kind: "mesh"; readonly bvh: TriangleBvh; readonly positionsMm: readonly number[]; readonly triangleCount: number };

export function planeSurface(originMm: V3, normalMm: V3): ProjectionSurface | undefined {
  const normal = unitOf(normalMm);
  return normal === undefined ? undefined : { kind: "plane", originMm, normal };
}

export function cylinderSurface(originMm: V3, axisMm: V3, radiusMm: number): ProjectionSurface | undefined {
  const axis = unitOf(axisMm);
  return axis === undefined || !(radiusMm > 0) ? undefined : { kind: "cylinder", originMm, axis, radiusMm };
}

const bvhCache = new WeakMap<object, Map<string, TriangleBvh>>();

/**
 * A mesh target. `triangles` limits it to some triangles (the triangles of one face); absent means the whole mesh. The BVH is cached per
 * positions array and selection, so projecting again onto an unchanged body does not rebuild it.
 */
export function meshSurface(positionsMm: readonly number[], indices: readonly number[], triangles?: readonly number[]): ProjectionSurface | undefined {
  const picked = triangles === undefined ? undefined : triangles.filter((triangle) => triangle >= 0 && triangle * 3 + 2 < indices.length);
  if (picked !== undefined && picked.length === 0) return undefined;
  const selection = picked === undefined ? undefined : indices.length > 0 ? picked.flatMap((triangle) => [indices[triangle * 3]!, indices[triangle * 3 + 1]!, indices[triangle * 3 + 2]!]) : [];
  const useIndices = selection ?? indices;
  if (useIndices.length < 3) return undefined;
  const key = picked === undefined ? "all" : `${picked.length}:${picked[0]}:${picked[picked.length - 1]}:${picked.reduce((sum, triangle) => (sum * 31 + triangle) % 2147483647, 7)}`;
  let perMesh = bvhCache.get(positionsMm);
  if (perMesh === undefined) { perMesh = new Map(); bvhCache.set(positionsMm, perMesh); }
  let bvh = perMesh.get(key);
  if (bvh === undefined) {
    if (perMesh.size > 8) perMesh.clear();
    bvh = new TriangleBvh(positionsMm, useIndices);
    perMesh.set(key, bvh);
  }
  return { kind: "mesh", bvh, positionsMm, triangleCount: Math.floor(useIndices.length / 3) };
}

/** How near a start the surface counts as already reached (a sample lying on the surface is a hit at distance 0). */
const REACH_MM = 1e-7;

/**
 * Where the line through `point` along the unit `direction` first meets the surface, nearest in either sense (a tie goes forward).
 * Undefined when it meets nothing, or runs parallel to a plane or to a cylinder's axis.
 */
export function projectPoint(point: V3, direction: V3, surface: ProjectionSurface): V3 | undefined {
  if (surface.kind === "plane") {
    const denominator = dot(direction, surface.normal);
    if (Math.abs(denominator) < 1e-9) return undefined;
    return add(point, scale(direction, dot(sub(surface.originMm, point), surface.normal) / denominator));
  }
  if (surface.kind === "cylinder") {
    const w = sub(point, surface.originMm);
    const across = (v: V3): V3 => sub(v, scale(surface.axis, dot(v, surface.axis)));
    const wp = across(w);
    const dp = across(direction);
    const a = dot(dp, dp);
    if (a < 1e-12) return undefined;
    const b = 2 * dot(wp, dp);
    const c = dot(wp, wp) - surface.radiusMm * surface.radiusMm;
    const discriminant = b * b - 4 * a * c;
    if (discriminant < -1e-9 * a) return undefined;
    const root = Math.sqrt(Math.max(0, discriminant));
    const t1 = (-b - root) / (2 * a);
    const t2 = (-b + root) / (2 * a);
    const t = Math.abs(t1) < Math.abs(t2) - 1e-12 ? t1 : Math.abs(t2) < Math.abs(t1) - 1e-12 ? t2 : Math.max(t1, t2);
    return add(point, scale(direction, t));
  }
  const forward = surface.bvh.nearestHit(point, direction, -REACH_MM);
  const backward = surface.bvh.nearestHit(point, [-direction[0], -direction[1], -direction[2]], -REACH_MM);
  if (forward === undefined && backward === undefined) return undefined;
  if (backward === undefined || (forward !== undefined && forward.distance <= backward.distance + 1e-12)) return add(point, scale(direction, forward!.distance));
  return add(point, scale(direction, -backward.distance));
}

// ---------------------------------------------------------------------------------------------
// Simplifying
// ---------------------------------------------------------------------------------------------

function distanceToSegment(point: V3, a: V3, b: V3): number {
  const ab = sub(b, a);
  const size = dot(ab, ab);
  if (size < 1e-18) return length(sub(point, a));
  const t = Math.max(0, Math.min(1, dot(sub(point, a), ab) / size));
  return length(sub(point, add(a, scale(ab, t))));
}

/** Indices (ascending) of the points that stay when an open polyline is simplified within `toleranceMm` (Douglas-Peucker; ends always stay). */
function keepIndices(points: readonly V3[], first: number, last: number, toleranceMm: number, keep: Set<number>): void {
  const stack: [number, number][] = [[first, last]];
  keep.add(first);
  keep.add(last);
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    let worst = -1;
    let farthest = toleranceMm;
    for (let index = from + 1; index < to; index += 1) {
      const distance = distanceToSegment(points[index]!, points[from]!, points[to]!);
      if (distance > farthest) { farthest = distance; worst = index; }
    }
    if (worst >= 0) { keep.add(worst); stack.push([from, worst], [worst, to]); }
  }
}

/** The polyline with every point removed that lies within the tolerance of the line through its neighbours. A closed loop keeps at least 3 points. */
export function simplifyPolyline(points: readonly V3[], toleranceMm: number, closed: boolean): readonly V3[] {
  if (points.length <= (closed ? 3 : 2)) return points;
  const keep = new Set<number>();
  if (!closed) {
    keepIndices(points, 0, points.length - 1, toleranceMm, keep);
  } else {
    // A loop is split at its first point and the point furthest from it, and each half is an open polyline.
    let far = 1;
    let best = -1;
    for (let index = 1; index < points.length; index += 1) {
      const distance = length(sub(points[index]!, points[0]!));
      if (distance > best) { best = distance; far = index; }
    }
    keepIndices(points, 0, far, toleranceMm, keep);
    // The second half runs from `far` back to the first point (which is repeated at the end for the walk).
    const second = [...points.slice(far), points[0]!];
    const keepSecond = new Set<number>();
    keepIndices(second, 0, second.length - 1, toleranceMm, keepSecond);
    for (const index of keepSecond) if (index < second.length - 1) keep.add(far + index);
  }
  const kept = [...keep].sort((a, b) => a - b).map((index) => points[index]!);
  return closed && kept.length < 3 ? points.slice(0, 3) : kept;
}

// ---------------------------------------------------------------------------------------------
// A whole curve
// ---------------------------------------------------------------------------------------------

export interface SourceCurve {
  readonly name: string;
  readonly closed: boolean;
  /** The sampled curve in order; a closed curve does not repeat its first point. */
  readonly samples: readonly V3[];
}

export interface ProjectedStrand {
  readonly name: string;
  readonly closed: boolean;
  readonly points: readonly V3[];
}

export interface ProjectedCurves {
  readonly strands: readonly ProjectedStrand[];
  /** One entry for each curve that had samples with nothing to land on. */
  readonly missed: readonly { readonly curve: string; readonly missed: number; readonly of: number }[];
}

/** The unit line direction for a sample: a fixed vector, or from the sample towards a point (a sample at the point itself has none, so it misses). */
export type SampleDirection = { readonly kind: "fixed"; readonly vector: V3 } | { readonly kind: "toward"; readonly pointMm: V3 };

function directionAt(sample: V3, direction: SampleDirection): V3 | undefined {
  return direction.kind === "fixed" ? unitOf(direction.vector) : unitOf(sub(direction.pointMm, sample));
}

/** Projects every curve onto the surface and returns the simplified strands and the misses by curve. */
export function projectCurves(curves: readonly SourceCurve[], direction: SampleDirection, surface: ProjectionSurface, toleranceMm: number): ProjectedCurves {
  const strands: ProjectedStrand[] = [];
  const missed: { curve: string; missed: number; of: number }[] = [];
  for (const curve of curves) {
    const landed = curve.samples.map((sample) => {
      const along = directionAt(sample, direction);
      return along === undefined ? undefined : projectPoint(sample, along, surface);
    });
    const misses = landed.filter((point) => point === undefined).length;
    if (misses > 0) missed.push({ curve: curve.name, missed: misses, of: curve.samples.length });
    // Runs of consecutive landed samples; a closed curve's last and first runs are one run when both ends landed.
    const runs: V3[][] = [];
    let current: V3[] = [];
    for (const point of landed) {
      if (point === undefined) { if (current.length > 0) runs.push(current); current = []; } else current.push(point);
    }
    if (current.length > 0) runs.push(current);
    if (curve.closed && misses === 0) {
      const loop = simplifyPolyline(runs[0] ?? [], toleranceMm, true);
      if (loop.length >= 3) strands.push({ name: curve.name, closed: true, points: loop });
      continue;
    }
    if (curve.closed && runs.length > 1 && landed[0] !== undefined && landed[landed.length - 1] !== undefined) {
      const last = runs.pop()!;
      runs[0] = [...last, ...runs[0]!];
    }
    const usable = runs.filter((run) => run.length >= 2);
    usable.forEach((run, index) => {
      const points = simplifyPolyline(run, toleranceMm, false);
      if (points.length >= 2) strands.push({ name: usable.length === 1 ? curve.name : `${curve.name} part ${index + 1}`, closed: false, points });
    });
  }
  return { strands, missed };
}

/** Samples a polyline densely: every original vertex stays, and each segment is split so that no piece is longer than the total length over `budget`. */
export function densifyPolyline(points: readonly V3[], closed: boolean, budget: number): readonly V3[] {
  if (points.length < 2) return points;
  const loop = closed ? [...points, points[0]!] : points;
  let total = 0;
  for (let index = 1; index < loop.length; index += 1) total += length(sub(loop[index]!, loop[index - 1]!));
  if (total < 1e-9) return points;
  const pitch = total / Math.max(1, budget - points.length);
  const out: V3[] = [];
  for (let index = 0; index < loop.length - 1; index += 1) {
    const a = loop[index]!;
    const b = loop[index + 1]!;
    const pieces = Math.max(1, Math.ceil(length(sub(b, a)) / pitch));
    for (let piece = 0; piece < pieces; piece += 1) out.push(add(a, scale(sub(b, a), piece / pieces)));
  }
  if (!closed) out.push(points[points.length - 1]!);
  return out;
}
