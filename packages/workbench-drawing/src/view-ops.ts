import type { Vec2 } from "../../workbench-core/src/index.js";
import type { HlrSegment } from "./hlr.js";

/**
 * Operations on a view that has already been projected: a detail view (a circled part of a parent view, enlarged), and a
 * broken view (a long part with a length taken out of the middle so it fits the sheet at a useful scale).
 *
 * Both work on the projected segments rather than on the model, which is what makes them cheap and keeps them exactly
 * consistent with the parent view: a detail view can never show an edge the parent view does not, and a broken view can
 * never disagree with the view it was broken from.
 */

export interface DetailDefinition {
  /** The letter a drafter writes in the circle on the parent view, such as "B". */
  readonly label: string;
  /** Centre of the detail circle, in the parent view's coordinates. */
  readonly centreMm: Vec2;
  readonly radiusMm: number;
  /** How much larger than the parent view the detail is drawn. 2 means twice the size. */
  readonly enlargement: number;
}

export interface DetailResult {
  /** The clipped and enlarged segments, centred on the origin so the view can be placed anywhere on the sheet. */
  readonly segments: readonly HlrSegment[];
  /** The enlarged radius, which is the radius of the circle drawn around the detail view itself. */
  readonly radiusMm: number;
  /** How many of the parent view's segments contributed something. */
  readonly sourceSegmentCount: number;
  readonly notes: readonly string[];
}

export type BreakAxis = "horizontal" | "vertical";

export interface BreakDefinition {
  /** "horizontal" takes a length out along u, which shortens a part that runs across the sheet. */
  readonly axis: BreakAxis;
  /** Where the removed length starts and ends, in the view's coordinates. */
  readonly fromMm: number;
  readonly toMm: number;
  /** The gap left between the two halves on the sheet. Default 6 mm. */
  readonly gapMm?: number;
}

export interface BrokenResult {
  readonly segments: readonly HlrSegment[];
  /** Where the two break lines go, as the coordinate along the break axis. */
  readonly breakAtMm: readonly [number, number];
  /** How much length the break removed from the drawn view. */
  readonly removedMm: number;
  readonly notes: readonly string[];
}

/**
 * The part of a parent view inside the detail circle, enlarged about the circle centre.
 *
 * A segment that runs out of the circle is cut at the circle, not dropped, so the detail shows every edge that reaches it.
 */
export function detailView(segments: readonly HlrSegment[], definition: DetailDefinition): DetailResult {
  const notes: string[] = [];
  const radius = definition.radiusMm;
  const enlargement = definition.enlargement;
  if (!(radius > 0) || !Number.isFinite(radius)) {
    return { segments: [], radiusMm: 0, sourceSegmentCount: 0, notes: [`Detail ${definition.label} has no radius, so there is nothing to enlarge.`] };
  }
  if (!(enlargement > 0) || !Number.isFinite(enlargement)) {
    return { segments: [], radiusMm: 0, sourceSegmentCount: 0, notes: [`Detail ${definition.label} has no enlargement factor, so there is nothing to draw.`] };
  }
  const centre = definition.centreMm;
  const output: HlrSegment[] = [];
  let sourceSegmentCount = 0;
  for (const segment of segments) {
    const clipped = clipToCircle(segment.a, segment.b, centre, radius);
    if (clipped === undefined) continue;
    sourceSegmentCount += 1;
    const [t0, t1] = clipped;
    const at = (t: number): Vec2 => [
      (segment.a[0] + (segment.b[0] - segment.a[0]) * t - centre[0]) * enlargement,
      (segment.a[1] + (segment.b[1] - segment.a[1]) * t - centre[1]) * enlargement
    ];
    output.push({
      ...segment,
      a: at(t0),
      b: at(t1),
      depthA: segment.depthA + (segment.depthB - segment.depthA) * t0,
      depthB: segment.depthA + (segment.depthB - segment.depthA) * t1
    });
  }
  if (output.length === 0) notes.push(`Detail ${definition.label} is centred where the parent view has no geometry, so it is empty.`);
  return { segments: output, radiusMm: radius * enlargement, sourceSegmentCount, notes };
}

/** A broken view: the band between `fromMm` and `toMm` is removed and the far half is brought up to leave `gapMm`. */
export function brokenView(segments: readonly HlrSegment[], definition: BreakDefinition): BrokenResult {
  const gapMm = definition.gapMm !== undefined && definition.gapMm >= 0 ? definition.gapMm : 6;
  const low = Math.min(definition.fromMm, definition.toMm);
  const high = Math.max(definition.fromMm, definition.toMm);
  const removedMm = Math.max(0, high - low - gapMm);
  if (removedMm <= 0) {
    return { segments, breakAtMm: [low, high], removedMm: 0, notes: ["The break is no longer than the gap it would leave, so the view was not broken."] };
  }
  const axisIndex = definition.axis === "horizontal" ? 0 : 1;
  const coordinate = (point: Vec2): number => point[axisIndex] ?? 0;
  const shifted = (point: Vec2): Vec2 => {
    const value = coordinate(point);
    const moved = value >= high ? value - removedMm : value;
    return axisIndex === 0 ? [moved, point[1]] : [point[0], moved];
  };
  const output: HlrSegment[] = [];
  for (const segment of segments) {
    for (const piece of splitAcrossBand(segment, axisIndex, low, high)) {
      const a = coordinate(piece.a);
      const b = coordinate(piece.b);
      // A piece wholly inside the removed band is not drawn at all.
      if (a > low + 1e-9 && b > low + 1e-9 && a < high - 1e-9 && b < high - 1e-9) continue;
      output.push({ ...piece, a: shifted(piece.a), b: shifted(piece.b) });
    }
  }
  return { segments: output, breakAtMm: [low, low + gapMm], removedMm, notes: [] };
}

/**
 * The two zig-zag break lines of a broken view, each drawn across the view at the break. A drafter draws these freehand or
 * as a zig-zag; the zig-zag is used here because it reproduces exactly and reads the same at any scale.
 */
export function breakLines(atMm: readonly [number, number], axis: BreakAxis, acrossMinMm: number, acrossMaxMm: number, amplitudeMm = 1.5): readonly (readonly Vec2[])[] {
  const span = acrossMaxMm - acrossMinMm;
  const steps = Math.max(4, Math.min(24, Math.round(span / 4)));
  return atMm.map((at) => {
    const points: Vec2[] = [];
    for (let step = 0; step <= steps; step += 1) {
      const across = acrossMinMm + (span * step) / steps;
      const zig = step === 0 || step === steps ? 0 : (step % 2 === 0 ? amplitudeMm : -amplitudeMm);
      points.push(axis === "horizontal" ? [at + zig, across] : [across, at + zig]);
    }
    return points;
  });
}

/** Where a segment enters and leaves a circle, as parameters along it; undefined when it misses the circle. */
function clipToCircle(a: Vec2, b: Vec2, centre: Vec2, radius: number): readonly [number, number] | undefined {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const fx = a[0] - centre[0];
  const fy = a[1] - centre[1];
  const qa = dx * dx + dy * dy;
  if (qa < 1e-18) return Math.hypot(fx, fy) <= radius ? [0, 1] : undefined;
  const qb = 2 * (fx * dx + fy * dy);
  const qc = fx * fx + fy * fy - radius * radius;
  const discriminant = qb * qb - 4 * qa * qc;
  if (discriminant < 0) return undefined;
  const root = Math.sqrt(discriminant);
  const t0 = Math.max(0, (-qb - root) / (2 * qa));
  const t1 = Math.min(1, (-qb + root) / (2 * qa));
  return t1 - t0 <= 1e-12 ? undefined : [t0, t1];
}

/** A segment cut at the two edges of a band, so each piece is wholly inside or wholly outside it. */
function splitAcrossBand(segment: HlrSegment, axisIndex: number, low: number, high: number): readonly HlrSegment[] {
  const a = segment.a[axisIndex] ?? 0;
  const b = segment.b[axisIndex] ?? 0;
  const span = b - a;
  if (Math.abs(span) < 1e-12) return [segment];
  const cuts = [0, 1];
  for (const edge of [low, high]) {
    const t = (edge - a) / span;
    if (t > 1e-9 && t < 1 - 1e-9) cuts.push(t);
  }
  cuts.sort((left, right) => left - right);
  const pieces: HlrSegment[] = [];
  for (let index = 0; index + 1 < cuts.length; index += 1) {
    const t0 = cuts[index] ?? 0;
    const t1 = cuts[index + 1] ?? 0;
    if (t1 - t0 <= 1e-9) continue;
    const at = (t: number): Vec2 => [segment.a[0] + (segment.b[0] - segment.a[0]) * t, segment.a[1] + (segment.b[1] - segment.a[1]) * t];
    pieces.push({
      ...segment,
      a: at(t0), b: at(t1),
      depthA: segment.depthA + (segment.depthB - segment.depthA) * t0,
      depthB: segment.depthA + (segment.depthB - segment.depthA) * t1
    });
  }
  return pieces.length === 0 ? [segment] : pieces;
}
