import type { Vec2, Vec3 } from "../../workbench-core/src/index.js";
import { projectPoint, type ViewFrame } from "./view-frame.js";

/**
 * General hidden-line removal for drawing views, from the triangle meshes the project already builds.
 *
 * The pipeline is the classical one, in five steps:
 *
 *  1. WELD. Every mesh is welded by position (1e-4 mm, the tolerance the edge picker uses) into one vertex set, so edges
 *     shared between triangles are found even when the mesh repeats its vertices per face.
 *  2. SELECT EDGES. Only three kinds of edge belong in a line drawing. A BOUNDARY edge borders one triangle (an open shell)
 *     or three or more (a non-manifold join). A CREASE edge is one where the surface bends by more than `creaseAngleDeg`;
 *     the default of 15 degrees is chosen because a lathe surface tessellated at the project's 64 segments bends by 5.6
 *     degrees per facet, so 15 degrees drops every facet line of a cylinder, cone or sphere while still keeping a real
 *     feature such as a 90-degree step, a chamfer or a fillet runout. A SILHOUETTE edge is one whose two faces disagree
 *     about facing the eye; that is what draws the outline of a curved body, which has no crease anywhere along it.
 *     Facing is read after the winding of the second triangle is corrected against the first, so a mesh whose winding is
 *     globally inverted gives the same answer, and a coplanar triangulation diagonal is never mistaken for an edge.
 *  3. PROJECT. Each welded vertex is projected into the view frame: u, v on the sheet and a depth that grows toward the eye.
 *  4. CLASSIFY VISIBILITY. The visibility of an edge can only change where its projection crosses the projected outline of
 *     some triangle, so each edge is split at those crossings and the midpoint of every resulting interval is tested
 *     against the triangles that cover it. A triangle hides the midpoint when the point is inside its projection by a
 *     clear margin and the triangle's interpolated depth there is in front of the edge's. The margin is what keeps an edge
 *     from being hidden by the very face it bounds.
 *  5. RESOLVE AND MERGE. Segments that share a support line are gathered, turned into 1-D intervals, and unioned: collinear
 *     runs of facet edges become one line, two bodies whose edges coincide in the view draw once, and where a visible edge
 *     and a hidden edge fall on the same line the hidden part is cut away, as a drafter would draw it. This is the step
 *     that turns a few thousand triangle edges into a line drawing.
 *
 * The projection is orthographic, which is what an engineering view is; depth therefore interpolates linearly along an edge
 * and across a triangle, and no perspective divide is needed anywhere.
 */

export interface HlrMesh {
  /** Identifies the body or component this mesh came from; carried through to every segment it produces. */
  readonly id: string;
  /** Flat [x, y, z, ...] vertex positions in millimetres. */
  readonly positionsMm: readonly number[];
  /** Flat triangle vertex indices. */
  readonly indices: readonly number[];
}

export type HlrEdgeKind = "boundary" | "crease" | "silhouette";
export type HlrVisibility = "visible" | "hidden";

export interface HlrSegment {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly kind: HlrEdgeKind;
  readonly visibility: HlrVisibility;
  /** The id of the mesh the edge came from; a segment merged across meshes keeps the first id in input order. */
  readonly meshId: string;
  /** View depth at `a` and `b`; larger is nearer the eye. Kept so a caller can order coincident work by depth. */
  readonly depthA: number;
  readonly depthB: number;
}

export interface HlrOptions {
  /** Surface bend, in degrees, at which an edge counts as a feature edge. Default 15; clamped to 1...89. */
  readonly creaseAngleDeg?: number;
  /** Return hidden segments as well as visible ones. Default true. */
  readonly includeHidden?: boolean;
  /** Position welding tolerance in millimetres. Default 1e-4. */
  readonly weldToleranceMm?: number;
  /** Most triangles the view will accept. Above this the view is refused rather than left half drawn. Default 120000. */
  readonly maxTriangles?: number;
}

export interface HlrResult {
  readonly segments: readonly HlrSegment[];
  readonly visibleCount: number;
  readonly hiddenCount: number;
  /** The crease angle actually used, after clamping. */
  readonly creaseAngleDeg: number;
  readonly triangleCount: number;
  /** True when the meshes hold more triangles than `maxTriangles`; no segments are returned in that case. */
  readonly refused: boolean;
  /** Plain statements about what the view did or could not do. */
  readonly notes: readonly string[];
}

export const DEFAULT_CREASE_ANGLE_DEG = 15;
const MIN_CREASE_ANGLE_DEG = 1;
const MAX_CREASE_ANGLE_DEG = 89;
const DEFAULT_WELD_MM = 1e-4;
const DEFAULT_MAX_TRIANGLES = 120_000;
const MAX_GRID_AXIS = 192;

interface Triangle {
  /** Welded vertex indices. */
  readonly a: number;
  readonly b: number;
  readonly c: number;
  /** Unit face normal from the stored winding. */
  readonly normal: Vec3;
  readonly meshIndex: number;
}

interface EdgeUse {
  readonly triangle: number;
  /** True when the triangle walks this edge from the lower welded index to the higher one. */
  readonly forward: boolean;
}

interface CandidateEdge {
  readonly lo: number;
  readonly hi: number;
  readonly kind: HlrEdgeKind;
  readonly meshIndex: number;
}

/** A 1-D span of a support line, used when coincident and collinear segments are resolved. */
interface Span {
  start: number;
  end: number;
  readonly kind: HlrEdgeKind;
  readonly meshIndex: number;
  readonly order: number;
}

export function clampCreaseAngleDeg(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_CREASE_ANGLE_DEG;
  return Math.min(MAX_CREASE_ANGLE_DEG, Math.max(MIN_CREASE_ANGLE_DEG, value));
}

/** The hidden-line drawing of any set of triangle meshes, seen through one view frame. */
export function hiddenLineRemoval(meshes: readonly HlrMesh[], frame: ViewFrame, options: HlrOptions = {}): HlrResult {
  const creaseAngleDeg = clampCreaseAngleDeg(options.creaseAngleDeg);
  const includeHidden = options.includeHidden !== false;
  const weldMm = options.weldToleranceMm !== undefined && options.weldToleranceMm > 0 ? options.weldToleranceMm : DEFAULT_WELD_MM;
  const maxTriangles = options.maxTriangles ?? DEFAULT_MAX_TRIANGLES;
  const notes: string[] = [];

  let triangleTotal = 0;
  for (const mesh of meshes) triangleTotal += Math.floor(mesh.indices.length / 3);
  if (triangleTotal === 0) {
    return { segments: [], visibleCount: 0, hiddenCount: 0, creaseAngleDeg, triangleCount: 0, refused: false, notes: ["The view has no triangles to project."] };
  }
  if (triangleTotal > maxTriangles) {
    return {
      segments: [], visibleCount: 0, hiddenCount: 0, creaseAngleDeg, triangleCount: triangleTotal, refused: true,
      notes: [`The view holds ${triangleTotal} triangles and the limit is ${maxTriangles}. Simplify the model or raise maxTriangles before drawing this view.`]
    };
  }

  // Step 1: weld every mesh into one vertex set.
  const weldKeys = new Map<string, number>();
  const weldX: number[] = [];
  const weldY: number[] = [];
  const weldZ: number[] = [];
  const triangles: Triangle[] = [];
  let degenerate = 0;
  meshes.forEach((mesh, meshIndex) => {
    const vertexCount = Math.floor(mesh.positionsMm.length / 3);
    const weldOf = new Array<number>(vertexCount);
    for (let index = 0; index < vertexCount; index += 1) {
      const x = mesh.positionsMm[index * 3] ?? 0;
      const y = mesh.positionsMm[index * 3 + 1] ?? 0;
      const z = mesh.positionsMm[index * 3 + 2] ?? 0;
      const key = `${Math.round(x / weldMm)},${Math.round(y / weldMm)},${Math.round(z / weldMm)}`;
      let welded = weldKeys.get(key);
      if (welded === undefined) {
        welded = weldX.length;
        weldKeys.set(key, welded);
        weldX.push(x); weldY.push(y); weldZ.push(z);
      }
      weldOf[index] = welded;
    }
    const triangleCount = Math.floor(mesh.indices.length / 3);
    for (let index = 0; index < triangleCount; index += 1) {
      const a = weldOf[mesh.indices[index * 3] ?? -1];
      const b = weldOf[mesh.indices[index * 3 + 1] ?? -1];
      const c = weldOf[mesh.indices[index * 3 + 2] ?? -1];
      if (a === undefined || b === undefined || c === undefined || a === b || b === c || a === c) { degenerate += 1; continue; }
      const normal = faceNormal(weldX, weldY, weldZ, a, b, c);
      if (normal === undefined) { degenerate += 1; continue; }
      triangles.push({ a, b, c, normal, meshIndex });
    }
  });
  if (degenerate > 0) notes.push(`${degenerate} triangle${degenerate === 1 ? " was" : "s were"} degenerate after welding and could not be projected.`);
  if (triangles.length === 0) {
    return { segments: [], visibleCount: 0, hiddenCount: 0, creaseAngleDeg, triangleCount: triangleTotal, refused: false, notes: [...notes, "No triangle survived welding, so the view is empty."] };
  }

  // Step 3 (before 2, because the facing test needs the view direction only): project every welded vertex.
  const count = weldX.length;
  const pu = new Float64Array(count);
  const pv = new Float64Array(count);
  const pd = new Float64Array(count);
  let minU = Infinity; let maxU = -Infinity; let minV = Infinity; let maxV = -Infinity;
  for (let index = 0; index < count; index += 1) {
    const point: Vec3 = [weldX[index] ?? 0, weldY[index] ?? 0, weldZ[index] ?? 0];
    const projected = projectPoint(frame, point);
    pu[index] = projected.u; pv[index] = projected.v; pd[index] = projected.depth;
    if (projected.u < minU) minU = projected.u;
    if (projected.u > maxU) maxU = projected.u;
    if (projected.v < minV) minV = projected.v;
    if (projected.v > maxV) maxV = projected.v;
  }
  const extent = Math.max(maxU - minU, maxV - minV, 1e-6);
  /** The margin that keeps a face from hiding the edge it bounds, and keeps grazing contact out of the depth test. */
  const margin = extent * 1e-6;
  const depthMargin = extent * 1e-6;

  // Step 2: select the edges a line drawing shows.
  const uses = new Map<number, EdgeUse[]>();
  triangles.forEach((triangle, index) => {
    const corners: readonly [number, number, number] = [triangle.a, triangle.b, triangle.c];
    for (let side = 0; side < 3; side += 1) {
      const from = corners[side] ?? 0;
      const to = corners[(side + 1) % 3] ?? 0;
      const forward = from < to;
      const key = forward ? from * count + to : to * count + from;
      const bucket = uses.get(key);
      const use: EdgeUse = { triangle: index, forward };
      if (bucket === undefined) uses.set(key, [use]); else bucket.push(use);
    }
  });
  const cosCrease = Math.cos((creaseAngleDeg * Math.PI) / 180);
  const candidates: CandidateEdge[] = [];
  for (const [key, bucket] of uses) {
    const lo = Math.floor(key / count);
    const hi = key - lo * count;
    const first = bucket[0];
    if (first === undefined) continue;
    const meshIndex = triangles[first.triangle]?.meshIndex ?? 0;
    if (bucket.length !== 2) {
      candidates.push({ lo, hi, kind: "boundary", meshIndex });
      continue;
    }
    const second = bucket[1];
    if (second === undefined) continue;
    const n1 = triangles[first.triangle]?.normal;
    const raw = triangles[second.triangle]?.normal;
    if (n1 === undefined || raw === undefined) continue;
    // Two triangles that walk their shared edge the same way are wound against each other: read the second one flipped.
    const consistent = first.forward !== second.forward;
    const n2: Vec3 = consistent ? raw : [-raw[0], -raw[1], -raw[2]];
    const facing1 = n1[0] * frame.towardViewer[0] + n1[1] * frame.towardViewer[1] + n1[2] * frame.towardViewer[2];
    const facing2 = n2[0] * frame.towardViewer[0] + n2[1] * frame.towardViewer[1] + n2[2] * frame.towardViewer[2];
    if (facing1 > 0 !== facing2 > 0) { candidates.push({ lo, hi, kind: "silhouette", meshIndex }); continue; }
    const alignment = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
    if (alignment < cosCrease) candidates.push({ lo, hi, kind: "crease", meshIndex });
  }
  if (candidates.length === 0) {
    return { segments: [], visibleCount: 0, hiddenCount: 0, creaseAngleDeg, triangleCount: triangles.length, refused: false, notes: [...notes, "No silhouette, feature or boundary edge was found at this crease angle."] };
  }

  // A uniform grid over the projected triangles, for the crossing and occlusion queries of step 4.
  const axis = Math.min(MAX_GRID_AXIS, Math.max(1, Math.ceil(Math.sqrt(triangles.length))));
  const cellU = Math.max((maxU - minU) / axis, extent * 1e-9);
  const cellV = Math.max((maxV - minV) / axis, extent * 1e-9);
  const cells: number[][] = Array.from({ length: axis * axis }, () => []);
  const cellOf = (u: number, v: number): readonly [number, number] => [
    Math.min(axis - 1, Math.max(0, Math.floor((u - minU) / cellU))),
    Math.min(axis - 1, Math.max(0, Math.floor((v - minV) / cellV)))
  ];
  triangles.forEach((triangle, index) => {
    const us = [pu[triangle.a] ?? 0, pu[triangle.b] ?? 0, pu[triangle.c] ?? 0];
    const vs = [pv[triangle.a] ?? 0, pv[triangle.b] ?? 0, pv[triangle.c] ?? 0];
    const [u0, v0] = cellOf(Math.min(...us), Math.min(...vs));
    const [u1, v1] = cellOf(Math.max(...us), Math.max(...vs));
    for (let cv = v0; cv <= v1; cv += 1) for (let cu = u0; cu <= u1; cu += 1) cells[cv * axis + cu]?.push(index);
  });

  /** Whether any triangle hides the given view point at the given depth. */
  const occluded = (u: number, v: number, depth: number): boolean => {
    const [cu, cv] = cellOf(u, v);
    const bucket = cells[cv * axis + cu];
    if (bucket === undefined) return false;
    for (const index of bucket) {
      const triangle = triangles[index];
      if (triangle === undefined) continue;
      const u1 = pu[triangle.a] ?? 0; const v1 = pv[triangle.a] ?? 0;
      const u2 = pu[triangle.b] ?? 0; const v2 = pv[triangle.b] ?? 0;
      const u3 = pu[triangle.c] ?? 0; const v3 = pv[triangle.c] ?? 0;
      const den = (v2 - v3) * (u1 - u3) + (u3 - u2) * (v1 - v3);
      if (Math.abs(den) < 1e-15) continue;
      const l1 = ((v2 - v3) * (u - u3) + (u3 - u2) * (v - v3)) / den;
      const l2 = ((v3 - v1) * (u - u3) + (u1 - u3) * (v - v3)) / den;
      const l3 = 1 - l1 - l2;
      if (l1 <= 0 || l2 <= 0 || l3 <= 0) continue;
      // The barycentric weight times the matching height is the distance to that edge; the point must be inside by `margin`.
      const area2 = Math.abs(den);
      if (l1 * area2 < margin * Math.hypot(u2 - u3, v2 - v3)) continue;
      if (l2 * area2 < margin * Math.hypot(u3 - u1, v3 - v1)) continue;
      if (l3 * area2 < margin * Math.hypot(u1 - u2, v1 - v2)) continue;
      const faceDepth = l1 * (pd[triangle.a] ?? 0) + l2 * (pd[triangle.b] ?? 0) + l3 * (pd[triangle.c] ?? 0);
      if (faceDepth > depth + depthMargin) return true;
    }
    return false;
  };

  // Step 4: split every candidate edge where it crosses a projected triangle outline, then test each interval.
  interface RawSegment { readonly u1: number; readonly v1: number; readonly u2: number; readonly v2: number; readonly d1: number; readonly d2: number; readonly kind: HlrEdgeKind; readonly meshIndex: number; readonly visibility: HlrVisibility }
  const rawSegments: RawSegment[] = [];
  for (const candidate of candidates) {
    const au = pu[candidate.lo] ?? 0; const av = pv[candidate.lo] ?? 0; const ad = pd[candidate.lo] ?? 0;
    const bu = pu[candidate.hi] ?? 0; const bv = pv[candidate.hi] ?? 0; const bd = pd[candidate.hi] ?? 0;
    const length = Math.hypot(bu - au, bv - av);
    // An edge seen end-on projects to a point and has no line to draw.
    if (length <= margin) continue;
    const cuts = edgeCrossings(au, av, bu, bv, length, margin, triangles, pu, pv, cells, axis, cellOf);
    // The sample is taken a hair to each side of the edge rather than on it. An edge that is hidden often projects exactly
    // onto a seam of the triangulation that hides it (the far edges of a cube land on the diagonals of its near faces), and a
    // point on a seam is inside neither triangle. Both sides must be covered, so an edge that merely runs along the outline
    // of a nearer face keeps its line.
    const sideU = (-(bv - av) / length) * margin * 4;
    const sideV = ((bu - au) / length) * margin * 4;
    for (let index = 0; index + 1 < cuts.length; index += 1) {
      const t0 = cuts[index] ?? 0;
      const t1 = cuts[index + 1] ?? 0;
      if (t1 - t0 <= margin / length) continue;
      const tm = (t0 + t1) / 2;
      const mu = au + (bu - au) * tm;
      const mv = av + (bv - av) * tm;
      const md = ad + (bd - ad) * tm;
      const hidden = occluded(mu + sideU, mv + sideV, md) && occluded(mu - sideU, mv - sideV, md);
      if (hidden && !includeHidden) continue;
      rawSegments.push({
        u1: au + (bu - au) * t0, v1: av + (bv - av) * t0, d1: ad + (bd - ad) * t0,
        u2: au + (bu - au) * t1, v2: av + (bv - av) * t1, d2: ad + (bd - ad) * t1,
        kind: candidate.kind, meshIndex: candidate.meshIndex, visibility: hidden ? "hidden" : "visible"
      });
    }
  }

  // Step 5: gather the segments that share a support line, union them, and cut hidden where visible already draws.
  const meshIds = meshes.map((mesh) => mesh.id);
  const segments = resolveSupportLines(rawSegments, margin, extent, meshIds);
  let visibleCount = 0;
  let hiddenCount = 0;
  for (const segment of segments) if (segment.visibility === "visible") visibleCount += 1; else hiddenCount += 1;
  return { segments, visibleCount, hiddenCount, creaseAngleDeg, triangleCount: triangles.length, refused: false, notes };
}

function faceNormal(x: readonly number[], y: readonly number[], z: readonly number[], a: number, b: number, c: number): Vec3 | undefined {
  const ax = x[a] ?? 0; const ay = y[a] ?? 0; const az = z[a] ?? 0;
  const ux = (x[b] ?? 0) - ax; const uy = (y[b] ?? 0) - ay; const uz = (z[b] ?? 0) - az;
  const vx = (x[c] ?? 0) - ax; const vy = (y[c] ?? 0) - ay; const vz = (z[c] ?? 0) - az;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  return length < 1e-18 ? undefined : [nx / length, ny / length, nz / length];
}

/**
 * The sorted parameters along an edge at which its visibility can change: 0, 1, every crossing with a projected triangle
 * outline, and every projected triangle vertex that lands on the edge (which is where a collinear outline starts or stops
 * covering it).
 */
function edgeCrossings(
  au: number, av: number, bu: number, bv: number, length: number, margin: number,
  triangles: readonly Triangle[], pu: Float64Array, pv: Float64Array,
  cells: readonly (readonly number[])[], axis: number,
  cellOf: (u: number, v: number) => readonly [number, number]
): readonly number[] {
  const du = bu - au;
  const dv = bv - av;
  const tEps = margin / length;
  const values: number[] = [0, 1];
  const seen = new Set<number>();
  const [u0, v0] = cellOf(Math.min(au, bu), Math.min(av, bv));
  const [u1, v1] = cellOf(Math.max(au, bu), Math.max(av, bv));
  for (let cv = v0; cv <= v1; cv += 1) {
    for (let cu = u0; cu <= u1; cu += 1) {
      const bucket = cells[cv * axis + cu];
      if (bucket === undefined) continue;
      for (const index of bucket) {
        if (seen.has(index)) continue;
        seen.add(index);
        const triangle = triangles[index];
        if (triangle === undefined) continue;
        const corners: readonly [number, number, number] = [triangle.a, triangle.b, triangle.c];
        for (let side = 0; side < 3; side += 1) {
          const from = corners[side] ?? 0;
          const to = corners[(side + 1) % 3] ?? 0;
          const cu1 = pu[from] ?? 0; const cv1 = pv[from] ?? 0;
          const cu2 = pu[to] ?? 0; const cv2 = pv[to] ?? 0;
          const ex = cu2 - cu1; const ey = cv2 - cv1;
          const den = du * ey - dv * ex;
          if (Math.abs(den) > 1e-15) {
            const t = ((cu1 - au) * ey - (cv1 - av) * ex) / den;
            const s = ((cu1 - au) * dv - (cv1 - av) * du) / den;
            if (t > tEps && t < 1 - tEps && s >= -1e-9 && s <= 1 + 1e-9) values.push(t);
          }
          // A triangle vertex sitting on the edge is where a collinear outline begins or ends covering it.
          const toVertexU = cu1 - au; const toVertexV = cv1 - av;
          const across = Math.abs(toVertexU * dv - toVertexV * du) / length;
          if (across <= margin) {
            const t = (toVertexU * du + toVertexV * dv) / (length * length);
            if (t > tEps && t < 1 - tEps) values.push(t);
          }
        }
      }
    }
  }
  values.sort((left, right) => left - right);
  const unique: number[] = [];
  for (const value of values) {
    const last = unique[unique.length - 1];
    if (last === undefined || value - last > tEps) unique.push(value);
  }
  if (unique.length < 2) return [0, 1];
  const lastIndex = unique.length - 1;
  if ((unique[lastIndex] ?? 1) < 1) unique[lastIndex] = 1;
  return unique;
}

/**
 * Turns raw segments into the drawn line set: segments on a common support line become 1-D spans, visible spans are unioned,
 * and hidden spans have the visible union subtracted from them. This merges collinear runs, draws coincident edges once, and
 * follows the drafting rule that a visible line wins wherever a hidden line falls on it.
 */
function resolveSupportLines(
  raw: readonly { readonly u1: number; readonly v1: number; readonly u2: number; readonly v2: number; readonly d1: number; readonly d2: number; readonly kind: HlrEdgeKind; readonly meshIndex: number; readonly visibility: HlrVisibility }[],
  margin: number, extent: number, meshIds: readonly string[]
): readonly HlrSegment[] {
  interface Keyed {
    readonly angle: number;
    readonly dirU: number;
    readonly dirV: number;
    readonly index: number;
  }
  const keyed: Keyed[] = [];
  raw.forEach((segment, index) => {
    let dirU = segment.u2 - segment.u1;
    let dirV = segment.v2 - segment.v1;
    const length = Math.hypot(dirU, dirV);
    if (length <= 0) return;
    dirU /= length; dirV /= length;
    // One direction per line, so a segment and its reverse land in the same group. An all-but-vertical or all-but-horizontal
    // direction is snapped first: without that, two halves of the same axis-aligned line can end up at opposite ends of the
    // angle range and never meet.
    if (Math.abs(dirU) < 1e-12) { dirU = 0; dirV = 1; }
    else if (Math.abs(dirV) < 1e-12) { dirU = 1; dirV = 0; }
    else if (dirU < 0) { dirU = -dirU; dirV = -dirV; }
    keyed.push({ angle: Math.atan2(dirV, dirU), dirU, dirV, index });
  });

  // Two passes, direction before position: segments are first clustered by the direction they run in, then, within one
  // direction, by how far the line they lie on sits from the origin. Doing it the other way round lets a line whose angle
  // differs in the last floating-point bit sort between the two halves of another line and keep them apart.
  const angleTolerance = 1e-6;
  const offsetTolerance = Math.max(1e-7, extent * 1e-6);
  keyed.sort((left, right) => (left.angle - right.angle) || (left.index - right.index));
  const output: HlrSegment[] = [];
  let clusterStart = 0;
  while (clusterStart < keyed.length) {
    const direction = keyed[clusterStart];
    if (direction === undefined) break;
    let clusterEnd = clusterStart + 1;
    while (clusterEnd < keyed.length && Math.abs((keyed[clusterEnd]?.angle ?? Infinity) - direction.angle) <= angleTolerance) clusterEnd += 1;
    // Every offset inside a cluster is measured against the cluster's own direction, so members cannot disagree about it.
    const offsetOf = (member: Keyed): number => {
      const segment = raw[member.index];
      return segment === undefined ? 0 : segment.u1 * direction.dirV - segment.v1 * direction.dirU;
    };
    const cluster = keyed.slice(clusterStart, clusterEnd).map((member) => ({ member, offset: offsetOf(member) }));
    cluster.sort((left, right) => (left.offset - right.offset) || (left.member.index - right.member.index));
    let groupStart = 0;
    while (groupStart < cluster.length) {
      const head = cluster[groupStart];
      if (head === undefined) break;
      let groupEnd = groupStart + 1;
      while (groupEnd < cluster.length && Math.abs((cluster[groupEnd]?.offset ?? Infinity) - head.offset) <= offsetTolerance) groupEnd += 1;
      emitGroup(cluster.slice(groupStart, groupEnd).map((entry) => entry.member), direction, raw, margin, meshIds, output);
      groupStart = groupEnd;
    }
    clusterStart = clusterEnd;
  }
  output.sort((left, right) =>
    (left.visibility === right.visibility ? 0 : left.visibility === "visible" ? -1 : 1)
    || (left.a[0] - right.a[0]) || (left.a[1] - right.a[1]) || (left.b[0] - right.b[0]) || (left.b[1] - right.b[1]));
  return output;
}

function emitGroup(
  group: readonly { readonly dirU: number; readonly dirV: number; readonly index: number }[],
  head: { readonly dirU: number; readonly dirV: number },
  raw: readonly { readonly u1: number; readonly v1: number; readonly u2: number; readonly v2: number; readonly d1: number; readonly d2: number; readonly kind: HlrEdgeKind; readonly meshIndex: number; readonly visibility: HlrVisibility }[],
  margin: number, meshIds: readonly string[], output: HlrSegment[]
): void {
  const base = raw[group[0]?.index ?? 0];
  if (base === undefined) return;
  const originU = base.u1;
  const originV = base.v1;
  const along = (u: number, v: number): number => (u - originU) * head.dirU + (v - originV) * head.dirV;
  const visible: Span[] = [];
  const hidden: Span[] = [];
  // Depth is linear along the line, so the two ends of the group's first segment give the line's depth gradient.
  const depthSamples: { readonly at: number; readonly depth: number }[] = [];
  for (const member of group) {
    const segment = raw[member.index];
    if (segment === undefined) continue;
    const s1 = along(segment.u1, segment.v1);
    const s2 = along(segment.u2, segment.v2);
    depthSamples.push({ at: s1, depth: segment.d1 }, { at: s2, depth: segment.d2 });
    const span: Span = { start: Math.min(s1, s2), end: Math.max(s1, s2), kind: segment.kind, meshIndex: segment.meshIndex, order: member.index };
    if (segment.visibility === "visible") visible.push(span); else hidden.push(span);
  }
  const visibleUnion = unionSpans(visible, margin);
  const hiddenUnion = subtractSpans(unionSpans(hidden, margin), visibleUnion, margin);
  const depthAt = (at: number): number => {
    let best = depthSamples[0];
    if (best === undefined) return 0;
    let bestGap = Math.abs(best.at - at);
    for (const sample of depthSamples) {
      const gap = Math.abs(sample.at - at);
      if (gap < bestGap) { best = sample; bestGap = gap; }
    }
    return best.depth;
  };
  const push = (span: Span, visibility: HlrVisibility): void => {
    const a: Vec2 = [originU + head.dirU * span.start, originV + head.dirV * span.start];
    const b: Vec2 = [originU + head.dirU * span.end, originV + head.dirV * span.end];
    output.push({ a, b, kind: span.kind, visibility, meshId: meshIds[span.meshIndex] ?? "", depthA: depthAt(span.start), depthB: depthAt(span.end) });
  };
  for (const span of visibleUnion) push(span, "visible");
  for (const span of hiddenUnion) push(span, "hidden");
}

/** The union of 1-D spans, keeping the kind and mesh of the earliest input span in each run. */
function unionSpans(spans: readonly Span[], margin: number): readonly Span[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((left, right) => (left.start - right.start) || (left.order - right.order));
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && span.start <= last.end + margin) {
      if (span.end > last.end) last.end = span.end;
      continue;
    }
    merged.push({ start: span.start, end: span.end, kind: span.kind, meshIndex: span.meshIndex, order: span.order });
  }
  return merged;
}

/** `spans` with every part that `cut` already covers removed. Spans shorter than the margin afterwards are dropped. */
function subtractSpans(spans: readonly Span[], cut: readonly Span[], margin: number): readonly Span[] {
  if (cut.length === 0) return spans;
  const result: Span[] = [];
  for (const span of spans) {
    let pieces: { start: number; end: number }[] = [{ start: span.start, end: span.end }];
    for (const hole of cut) {
      const next: { start: number; end: number }[] = [];
      for (const piece of pieces) {
        if (hole.end <= piece.start + margin || hole.start >= piece.end - margin) { next.push(piece); continue; }
        if (hole.start > piece.start + margin) next.push({ start: piece.start, end: hole.start });
        if (hole.end < piece.end - margin) next.push({ start: hole.end, end: piece.end });
      }
      pieces = next;
    }
    for (const piece of pieces) {
      if (piece.end - piece.start <= margin) continue;
      result.push({ start: piece.start, end: piece.end, kind: span.kind, meshIndex: span.meshIndex, order: span.order });
    }
  }
  return result;
}

/** The bounding box of a segment set in view coordinates, or undefined when there is nothing to bound. */
export function segmentBounds(segments: readonly HlrSegment[]): { readonly min: Vec2; readonly max: Vec2 } | undefined {
  if (segments.length === 0) return undefined;
  let minU = Infinity; let minV = Infinity; let maxU = -Infinity; let maxV = -Infinity;
  for (const segment of segments) {
    for (const point of [segment.a, segment.b]) {
      if (point[0] < minU) minU = point[0];
      if (point[0] > maxU) maxU = point[0];
      if (point[1] < minV) minV = point[1];
      if (point[1] > maxV) maxV = point[1];
    }
  }
  return { min: [minU, minV], max: [maxU, maxV] };
}
