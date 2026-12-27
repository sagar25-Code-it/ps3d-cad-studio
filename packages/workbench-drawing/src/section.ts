import type { Vec2, Vec3 } from "../../workbench-core/src/index.js";
import type { HlrMesh } from "./hlr.js";
import { dot3, projectPoint, subtract, unit3, type ViewFrame } from "./view-frame.js";

/**
 * Section views: cutting a solid open and hatching what the cut passes through.
 *
 * A cut plane is given as a point and a normal, and the material on the POSITIVE side of that normal is the material taken
 * away. A full section removes everything in front of the plane; a half section removes it only on one side of a second
 * plane, so half the part stays whole.
 *
 * The clip works by splitting every triangle against every plane first, so each piece lies wholly on one side of each of
 * them, and only then deciding whether to keep a piece by where its centre falls. That ordering is what makes a half
 * section come out right: in the half that is not cut, the pieces either side of the cut plane are both kept, and because
 * hidden-line removal welds them back together and measures the bend across the shared edge, the plane leaves no line
 * where it did not remove anything.
 *
 * The cut outline is taken from the original mesh, not the clipped one: the intersection of each triangle with the plane
 * is a segment, the segments are chained into closed loops, and those loops are both the cut outline drawn with a thick
 * line and the region the hatch is clipped to. Hatching is filled by even-odd parity along each hatch line, so a bore or a
 * pocket inside the cut face stays unhatched without anyone having to know which way a loop winds.
 */

export interface CutPlane {
  readonly pointMm: Vec3;
  /** Unit normal. Material on the positive side of this normal is what the section removes. */
  readonly normalMm: Vec3;
}

export type SectionDepth = "full" | "half";

export interface SectionDefinition {
  /** The letter pair a drafter writes on the cutting line, such as "A-A". */
  readonly label: string;
  readonly plane: CutPlane;
  readonly depth: SectionDepth;
  /** Required by a half section: the cut acts only where this plane's signed distance is positive. */
  readonly halfPlane?: CutPlane;
}

export interface HatchOptions {
  /** Direction of the hatch lines in the view plane. Default 45 degrees. */
  readonly angleDeg?: number;
  /** Perpendicular distance between hatch lines, in millimetres on the sheet. Default 2.5. */
  readonly spacingMm?: number;
  /** Most hatch lines to generate before the spacing is widened to fit. Default 2000. */
  readonly maxLines?: number;
}

export interface SectionResult {
  /** The material that stays, ready to be projected by hidden-line removal. */
  readonly meshes: readonly HlrMesh[];
  /** The cut outline in view coordinates, as closed loops. */
  readonly loops: readonly (readonly Vec2[])[];
  /** Cut outline runs that did not close, which an open shell produces. */
  readonly openChains: readonly (readonly Vec2[])[];
  /** Area of the cut face, holes taken out. */
  readonly areaMm2: number;
  readonly notes: readonly string[];
}

const CHAIN_WELD_MM = 1e-4;

/** The signed distance of a point from a plane; positive is the side the section removes. */
export function planeDistance(plane: CutPlane, pointMm: Vec3): number {
  return dot3(subtract(pointMm, plane.pointMm), plane.normalMm);
}

/** A cut plane through a point, facing the viewer of a frame, which is the plane a section view is normally taken on. */
export function cutPlaneFacing(frame: ViewFrame, throughMm: Vec3): CutPlane {
  return { pointMm: throughMm, normalMm: frame.towardViewer };
}

/**
 * Splits a mesh's triangles so that no piece straddles the plane, keeping every piece. Used before the keep decision, and
 * on its own when a cut has to leave the geometry whole.
 */
export function splitMeshByPlane(mesh: HlrMesh, plane: CutPlane): HlrMesh {
  const positionsMm: number[] = [];
  const indices: number[] = [];
  const pushVertex = (point: Vec3): number => {
    positionsMm.push(point[0], point[1], point[2]);
    return positionsMm.length / 3 - 1;
  };
  const triangleCount = Math.floor(mesh.indices.length / 3);
  for (let index = 0; index < triangleCount; index += 1) {
    const corners = triangleCorners(mesh, index);
    if (corners === undefined) continue;
    for (const piece of splitTriangle(corners, plane)) {
      const a = pushVertex(piece[0]);
      const b = pushVertex(piece[1]);
      const c = pushVertex(piece[2]);
      indices.push(a, b, c);
    }
  }
  return { id: mesh.id, positionsMm, indices };
}

/**
 * The part of a mesh a region keeps. `planes` are every plane the region is built from; each triangle is split against all
 * of them, and a piece stays when `keep` accepts its centre.
 */
export function clipMeshToRegion(mesh: HlrMesh, planes: readonly CutPlane[], keep: (centreMm: Vec3) => boolean): HlrMesh {
  let current = mesh;
  for (const plane of planes) current = splitMeshByPlane(current, plane);
  const positionsMm: number[] = [];
  const indices: number[] = [];
  const triangleCount = Math.floor(current.indices.length / 3);
  for (let index = 0; index < triangleCount; index += 1) {
    const corners = triangleCorners(current, index);
    if (corners === undefined) continue;
    const centre: Vec3 = [
      (corners[0][0] + corners[1][0] + corners[2][0]) / 3,
      (corners[0][1] + corners[1][1] + corners[2][1]) / 3,
      (corners[0][2] + corners[1][2] + corners[2][2]) / 3
    ];
    if (!keep(centre)) continue;
    for (const corner of corners) positionsMm.push(corner[0], corner[1], corner[2]);
    const base = positionsMm.length / 3 - 3;
    indices.push(base, base + 1, base + 2);
  }
  return { id: mesh.id, positionsMm, indices };
}

/** Cuts a set of meshes open and returns what stays plus the outline of the cut face, in the view's own coordinates. */
export function sectionCut(meshes: readonly HlrMesh[], frame: ViewFrame, definition: SectionDefinition): SectionResult {
  const notes: string[] = [];
  const normal = unit3(definition.plane.normalMm);
  if (normal === undefined) {
    return { meshes, loops: [], openChains: [], areaMm2: 0, notes: [`Section ${definition.label} has no cut direction, so nothing was cut.`] };
  }
  const plane: CutPlane = { pointMm: definition.plane.pointMm, normalMm: normal };
  let half: CutPlane | undefined;
  if (definition.depth === "half") {
    const halfNormal = definition.halfPlane === undefined ? undefined : unit3(definition.halfPlane.normalMm);
    if (definition.halfPlane === undefined || halfNormal === undefined) {
      notes.push(`Section ${definition.label} asked for a half section without a second plane to stop the cut, so it was taken as a full section.`);
    } else {
      half = { pointMm: definition.halfPlane.pointMm, normalMm: halfNormal };
    }
  }
  const planes = half === undefined ? [plane] : [plane, half];
  /** The cut removes material in front of the plane, and in a half section only where the second plane is positive too. */
  const removed = (point: Vec3): boolean => planeDistance(plane, point) > 0 && (half === undefined || planeDistance(half, point) > 0);
  const clipped = meshes.map((mesh) => clipMeshToRegion(mesh, planes, (centre) => !removed(centre)));

  const segments: (readonly [Vec2, Vec2])[] = [];
  for (const mesh of meshes) {
    const triangleCount = Math.floor(mesh.indices.length / 3);
    for (let index = 0; index < triangleCount; index += 1) {
      const corners = triangleCorners(mesh, index);
      if (corners === undefined) continue;
      const crossing = trianglePlaneSegment(corners, plane);
      if (crossing === undefined) continue;
      const trimmed = half === undefined ? crossing : trimToHalf(crossing, half);
      if (trimmed === undefined) continue;
      const a = projectPoint(frame, trimmed[0]);
      const b = projectPoint(frame, trimmed[1]);
      if (Math.hypot(b.u - a.u, b.v - a.v) <= CHAIN_WELD_MM) continue;
      segments.push([[a.u, a.v], [b.u, b.v]]);
    }
  }
  const chained = chainSegments(segments);
  const areaMm2 = evenOddArea(chained.loops);
  if (chained.openChains.length > 0) notes.push(`Section ${definition.label} found ${chained.openChains.length} cut outline run${chained.openChains.length === 1 ? "" : "s"} that did not close; the body is not a closed solid there, so that part of the cut face is not hatched.`);
  return { meshes: clipped, loops: chained.loops, openChains: chained.openChains, areaMm2, notes };
}

/** Hatch lines filling the loops by even-odd parity, so holes inside the cut face stay clear. */
export function hatchLoops(loops: readonly (readonly Vec2[])[], options: HatchOptions = {}): readonly (readonly [Vec2, Vec2])[] {
  if (loops.length === 0) return [];
  const angleDeg = options.angleDeg ?? 45;
  const maxLines = Math.max(1, options.maxLines ?? 2000);
  const radians = (angleDeg * Math.PI) / 180;
  const dirU = Math.cos(radians);
  const dirV = Math.sin(radians);
  // Hatch lines run along the direction and are stacked along its perpendicular, so one number per line places it.
  let minAcross = Infinity; let maxAcross = -Infinity;
  let minAlong = Infinity; let maxAlong = -Infinity;
  for (const loop of loops) {
    for (const point of loop) {
      const across = point[0] * dirV - point[1] * dirU;
      const along = point[0] * dirU + point[1] * dirV;
      if (across < minAcross) minAcross = across;
      if (across > maxAcross) maxAcross = across;
      if (along < minAlong) minAlong = along;
      if (along > maxAlong) maxAlong = along;
    }
  }
  if (!Number.isFinite(minAcross) || !Number.isFinite(maxAcross)) return [];
  let spacing = options.spacingMm !== undefined && options.spacingMm > 0 ? options.spacingMm : 2.5;
  const needed = Math.ceil((maxAcross - minAcross) / spacing) + 1;
  if (needed > maxLines) spacing = (maxAcross - minAcross) / maxLines;
  const output: (readonly [Vec2, Vec2])[] = [];
  const first = Math.ceil(minAcross / spacing) * spacing;
  for (let across = first; across <= maxAcross; across += spacing) {
    const crossings: number[] = [];
    for (const loop of loops) {
      for (let index = 0; index < loop.length; index += 1) {
        const a = loop[index];
        const b = loop[(index + 1) % loop.length];
        if (a === undefined || b === undefined) continue;
        const aAcross = a[0] * dirV - a[1] * dirU;
        const bAcross = b[0] * dirV - b[1] * dirU;
        // A vertex exactly on the line is counted once, by taking the span as half open.
        if ((aAcross <= across && bAcross > across) || (bAcross <= across && aAcross > across)) {
          const t = (across - aAcross) / (bAcross - aAcross);
          const u = a[0] + (b[0] - a[0]) * t;
          const v = a[1] + (b[1] - a[1]) * t;
          crossings.push(u * dirU + v * dirV);
        }
      }
    }
    if (crossings.length < 2) continue;
    crossings.sort((left, right) => left - right);
    for (let index = 0; index + 1 < crossings.length; index += 2) {
      const start = crossings[index] ?? 0;
      const end = crossings[index + 1] ?? 0;
      if (end - start <= 1e-9) continue;
      output.push([
        [dirU * start + dirV * across, dirV * start - dirU * across],
        [dirU * end + dirV * across, dirV * end - dirU * across]
      ]);
    }
  }
  return output;
}

/**
 * The hatch angle for one component of an assembly section. ISO 128 and ASME Y14.3 both ask that parts meeting at a cut
 * face hatch differently, so neighbouring parts read apart: the angle alternates and then the spacing widens.
 */
export function assemblyHatchAngleDeg(componentIndex: number): number {
  const pattern = [45, 135, 30, 120, 60, 150];
  return pattern[componentIndex % pattern.length] ?? 45;
}

function triangleCorners(mesh: HlrMesh, triangle: number): readonly [Vec3, Vec3, Vec3] | undefined {
  const corners: Vec3[] = [];
  for (let corner = 0; corner < 3; corner += 1) {
    const vertex = mesh.indices[triangle * 3 + corner];
    if (vertex === undefined) return undefined;
    const x = mesh.positionsMm[vertex * 3];
    const y = mesh.positionsMm[vertex * 3 + 1];
    const z = mesh.positionsMm[vertex * 3 + 2];
    if (x === undefined || y === undefined || z === undefined) return undefined;
    corners.push([x, y, z]);
  }
  return [corners[0] as Vec3, corners[1] as Vec3, corners[2] as Vec3];
}

/** A triangle cut by a plane, as one, two or three triangles that each lie wholly on one side. */
function splitTriangle(corners: readonly [Vec3, Vec3, Vec3], plane: CutPlane): readonly (readonly [Vec3, Vec3, Vec3])[] {
  const distances = corners.map((corner) => planeDistance(plane, corner));
  const tolerance = 1e-9;
  const above = distances.filter((value) => value > tolerance).length;
  const below = distances.filter((value) => value < -tolerance).length;
  if (above === 0 || below === 0) return [corners];
  // One corner alone on its side cuts the triangle into a corner triangle and a quad; the quad becomes two triangles.
  let lone = 0;
  for (let index = 0; index < 3; index += 1) {
    const value = distances[index] ?? 0;
    const next = distances[(index + 1) % 3] ?? 0;
    const previous = distances[(index + 2) % 3] ?? 0;
    if ((value > tolerance && next <= tolerance && previous <= tolerance) || (value < -tolerance && next >= -tolerance && previous >= -tolerance)) { lone = index; break; }
  }
  const p0 = corners[lone] as Vec3;
  const p1 = corners[(lone + 1) % 3] as Vec3;
  const p2 = corners[(lone + 2) % 3] as Vec3;
  const d0 = distances[lone] ?? 0;
  const d1 = distances[(lone + 1) % 3] ?? 0;
  const d2 = distances[(lone + 2) % 3] ?? 0;
  const q1 = mix(p0, p1, d0 / (d0 - d1));
  const q2 = mix(p0, p2, d0 / (d0 - d2));
  return [[p0, q1, q2], [q1, p1, p2], [q1, p2, q2]];
}

function mix(a: Vec3, b: Vec3, t: number): Vec3 {
  const clamped = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0.5;
  return [a[0] + (b[0] - a[0]) * clamped, a[1] + (b[1] - a[1]) * clamped, a[2] + (b[2] - a[2]) * clamped];
}

/** Where a triangle crosses a plane, as a segment; undefined when it does not cross or only touches at a point. */
function trianglePlaneSegment(corners: readonly [Vec3, Vec3, Vec3], plane: CutPlane): readonly [Vec3, Vec3] | undefined {
  const distances = [planeDistance(plane, corners[0]), planeDistance(plane, corners[1]), planeDistance(plane, corners[2])];
  const tolerance = 1e-9;
  const points: Vec3[] = [];
  for (let index = 0; index < 3; index += 1) {
    const a = corners[index] as Vec3;
    const b = corners[(index + 1) % 3] as Vec3;
    const da = distances[index] ?? 0;
    const db = distances[(index + 1) % 3] ?? 0;
    if (Math.abs(da) <= tolerance) { points.push(a); continue; }
    if ((da > 0 && db < -tolerance) || (da < 0 && db > tolerance)) points.push(mix(a, b, da / (da - db)));
  }
  if (points.length < 2) return undefined;
  const first = points[0] as Vec3;
  let farthest = points[1] as Vec3;
  let best = -1;
  for (let index = 1; index < points.length; index += 1) {
    const candidate = points[index] as Vec3;
    const distance = Math.hypot(candidate[0] - first[0], candidate[1] - first[1], candidate[2] - first[2]);
    if (distance > best) { best = distance; farthest = candidate; }
  }
  return best <= tolerance ? undefined : [first, farthest];
}

/** The part of a cut segment that lies in the half a half section actually cuts. */
function trimToHalf(segment: readonly [Vec3, Vec3], half: CutPlane): readonly [Vec3, Vec3] | undefined {
  const da = planeDistance(half, segment[0]);
  const db = planeDistance(half, segment[1]);
  if (da >= 0 && db >= 0) return segment;
  if (da < 0 && db < 0) return undefined;
  const crossing = mix(segment[0], segment[1], da / (da - db));
  return da >= 0 ? [segment[0], crossing] : [crossing, segment[1]];
}

/** Chains cut segments end to end into closed loops, leaving anything that does not close as an open run. */
export function chainSegments(input: readonly (readonly [Vec2, Vec2])[]): { readonly loops: readonly (readonly Vec2[])[]; readonly openChains: readonly (readonly Vec2[])[] } {
  if (input.length === 0) return { loops: [], openChains: [] };
  const keyOf = (point: Vec2): string => `${Math.round(point[0] / CHAIN_WELD_MM)},${Math.round(point[1] / CHAIN_WELD_MM)}`;
  /*
   * The same cut edge can arrive twice. When the plane passes exactly through a vertex of the mesh, both triangles that
   * share the edge through that vertex lie on the plane along that whole edge and each reports it. A duplicate would make
   * the chain walk double back on itself and close a two-sided loop, so identical and zero-length segments are dropped
   * before any chaining begins.
   */
  const seen = new Set<string>();
  const segments: (readonly [Vec2, Vec2])[] = [];
  for (const segment of input) {
    const first = keyOf(segment[0]);
    const second = keyOf(segment[1]);
    if (first === second) continue;
    const key = first < second ? `${first}|${second}` : `${second}|${first}`;
    if (seen.has(key)) continue;
    seen.add(key);
    segments.push(segment);
  }
  if (segments.length === 0) return { loops: [], openChains: [] };
  const byPoint = new Map<string, number[]>();
  segments.forEach((segment, index) => {
    for (const point of segment) {
      const key = keyOf(point);
      const bucket = byPoint.get(key);
      if (bucket === undefined) byPoint.set(key, [index]); else bucket.push(index);
    }
  });
  const used = new Array<boolean>(segments.length).fill(false);
  const loops: Vec2[][] = [];
  const openChains: Vec2[][] = [];
  for (let start = 0; start < segments.length; start += 1) {
    if (used[start] === true) continue;
    const seed = segments[start];
    if (seed === undefined) continue;
    used[start] = true;
    const points: Vec2[] = [seed[0], seed[1]];
    let closed = false;
    // Walk forward from the tail until the run closes on its own start or runs out of neighbours.
    for (let guard = 0; guard < segments.length + 1; guard += 1) {
      const tail = points[points.length - 1];
      const head = points[0];
      if (tail === undefined || head === undefined) break;
      if (points.length > 2 && keyOf(tail) === keyOf(head)) { points.pop(); closed = true; break; }
      const bucket = byPoint.get(keyOf(tail)) ?? [];
      let advanced = false;
      for (const candidate of bucket) {
        if (used[candidate] === true) continue;
        const segment = segments[candidate];
        if (segment === undefined) continue;
        used[candidate] = true;
        points.push(keyOf(segment[0]) === keyOf(tail) ? segment[1] : segment[0]);
        advanced = true;
        break;
      }
      if (!advanced) break;
    }
    if (closed) loops.push(points); else openChains.push(points);
  }
  return { loops, openChains };
}

/** True when the point is inside the loop, by the even-odd rule. */
export function pointInLoop(point: Vec2, loop: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0; index < loop.length; index += 1) {
    const a = loop[index];
    const b = loop[(index + 1) % loop.length];
    if (a === undefined || b === undefined) continue;
    if ((a[1] > point[1]) !== (b[1] > point[1])) {
      const x = a[0] + ((point[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      if (point[0] < x) inside = !inside;
    }
  }
  return inside;
}

export function loopArea(loop: readonly Vec2[]): number {
  let twice = 0;
  for (let index = 0; index < loop.length; index += 1) {
    const a = loop[index];
    const b = loop[(index + 1) % loop.length];
    if (a === undefined || b === undefined) continue;
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(twice) / 2;
}

/** Total area of a loop set by the even-odd rule: a loop inside an odd number of others is a hole and comes off. */
export function evenOddArea(loops: readonly (readonly Vec2[])[]): number {
  let total = 0;
  loops.forEach((loop, index) => {
    const sample = loop[0];
    if (sample === undefined) return;
    let depth = 0;
    loops.forEach((other, otherIndex) => {
      if (otherIndex === index) return;
      if (pointInLoop(sample, other)) depth += 1;
    });
    total += depth % 2 === 0 ? loopArea(loop) : -loopArea(loop);
  });
  return total;
}
