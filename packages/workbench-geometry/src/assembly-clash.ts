/**
 * Exact clash detection and clearance measurement between assembly components.
 *
 * The axis-aligned screen in `findAssemblyInterference` is a conservative first look: it calls a clash whenever two
 * component boxes overlap, which on an angled brace or a close-packed container is wrong far more often than it is
 * right. This file answers the real question. Every visible component is turned into the same triangles the viewport
 * draws, each gets a bounding-volume hierarchy over those triangles, and every pair the hierarchies cannot separate
 * is tested triangle against triangle.
 *
 * A tolerance band separates three answers, and they are not the same thing:
 *
 * - **interfering**: the two surfaces genuinely pass through each other, or one body is wholly inside the other.
 * - **touching**: the surfaces come within the tolerance of each other but do not cross. Two faces resting flush
 *   against each other are touching, not interference, however exactly they meet.
 * - **clear**: the nearest the two surfaces come is more than the tolerance.
 *
 * For an interfering pair the report carries the first contact point found, how deep the overlap goes, and whether
 * that depth could be measured at all. For any pair, `assemblyClearance` measures the shortest distance between two
 * components and the two points where it is taken.
 */

import { rotationFromEulerDeg, rotateVector, type AssemblyIntent, type ComponentInstance, type Vec3 } from "../../workbench-core/src/index.js";
import { componentPrimitive } from "./assembly.js";
import type { PreviewPrimitive } from "./types.js";
import {
  buildSurfaceBvh,
  surfaceBvhBounds,
  classifyTrianglePair,
  closestPointOnSurface,
  pointInsideSurface,
  triangleDistance,
  triangleOf,
  visitCloseTrianglePairs,
  type SurfaceBvh,
  type TriangleGap,
  type TriangleSoup,
  separatedByPlane,
  triangleBoxGap
} from "./surface-bvh.js";

/**
 * How close two surfaces have to come before they count as touching. A tenth of a micrometre is far below anything
 * PS3D models and well above the rounding of a rigid transform, so a face placed exactly on another reads as touching
 * rather than as a hair of interference.
 */
export const DEFAULT_CLASH_TOLERANCE_MM = 1e-4;

export interface ClashOptions {
  /** Surfaces within this of each other are touching rather than clear (default `DEFAULT_CLASH_TOLERANCE_MM`). */
  readonly toleranceMm?: number;
  /** Interfering and touching pairs to report before the scan stops (default 64). */
  readonly maxPairs?: number;
  /** Crossing triangle pairs kept per component pair when measuring how deep the overlap goes (default 128). */
  readonly maxDepthSamples?: number;
}

export interface ClashPair {
  readonly componentIds: readonly [string, string];
  readonly componentNames: readonly [string, string];
  readonly state: "interfering" | "touching";
  /** A point the two surfaces share: the first contact the scan found, not necessarily the deepest. */
  readonly contactPointMm: Vec3;
  /**
   * How far a corner of either body reaches inside the other, measured to the nearest point of that other body's
   * surface. Zero for a touching pair.
   */
  readonly penetrationMm: number;
  /**
   * False when no corner of either body lies inside the other, so the two surfaces cross in a sliver thinner than
   * their triangles can measure and `penetrationMm` is reported as zero rather than guessed at.
   */
  readonly penetrationMeasured: boolean;
  /** The gap for a touching pair, in millimetres. Zero for an interfering pair. */
  readonly separationMm: number;
  /** How many triangle pairs were found crossing, capped at `maxDepthSamples`. */
  readonly crossingTrianglePairs: number;
  readonly containment: "none" | "first-inside-second" | "second-inside-first";
}

export interface ClashReport {
  readonly toleranceMm: number;
  readonly componentsTested: number;
  readonly trianglesTested: number;
  readonly pairsTested: number;
  /** Pairs the component bounding boxes already separated, so no triangle was looked at. */
  readonly pairsSkippedByBounds: number;
  readonly pairsClear: number;
  readonly interferingCount: number;
  readonly touchingCount: number;
  /** Triangle-against-triangle tests actually run, so the cost of the scan can be stated rather than guessed. */
  readonly triangleTests: number;
  readonly pairs: readonly ClashPair[];
  /** True when the scan stopped at `maxPairs`, so the list is not the whole picture. */
  readonly truncated: boolean;
}

/** One component ready for testing: its world triangles and the hierarchy over them. */
export interface ClashBody {
  readonly id: string;
  readonly name: string;
  readonly bvh: SurfaceBvh;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly masterCartInstanceId?: string;
}

/**
 * The bounds of a component's drawn geometry in its own local frame: what its faces and middle are for placing a joint
 * point. Undefined for a component that has no triangles.
 */
export function componentLocalBounds(component: ComponentInstance): { readonly min: Vec3; readonly max: Vec3 } | undefined {
  const soup = componentTriangleSoup({ ...component, translationMm: [0, 0, 0], rotationDeg: [0, 0, 0] }, 0);
  if (soup === undefined || soup.positionsMm.length < 3) return undefined;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 2 < soup.positionsMm.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis]!, soup.positionsMm[index + axis]!);
      max[axis] = Math.max(max[axis]!, soup.positionsMm[index + axis]!);
    }
  }
  return { min, max };
}

/**
 * The world triangles of one component, at the assembly's current exploded distance.
 *
 * The triangles come from the very primitive the viewport renders, so the clash check and the picture agree. A
 * component that renders as a line, which is only the conductor guides, has no triangles and no body.
 */
export function componentTriangleSoup(component: ComponentInstance, explodeMm: number): TriangleSoup | undefined {
  return primitiveTriangleSoup(componentPrimitive(component, explodeMm));
}

/** The world triangles of one preview primitive. */
export function primitiveTriangleSoup(primitive: PreviewPrimitive): TriangleSoup | undefined {
  if (primitive.kind === "line") return undefined;
  if (primitive.kind === "mesh") return { positionsMm: primitive.positionsMm, indices: primitive.indices };
  const place = (local: Vec3): Vec3 => {
    const turned = rotateVector(rotationFromEulerDeg(primitive.rotationDeg), local);
    return [turned[0] + primitive.positionMm[0], turned[1] + primitive.positionMm[1], turned[2] + primitive.positionMm[2]];
  };
  if (primitive.kind === "box") return boxSoup(primitive.sizeMm, place);
  if (primitive.kind === "sphere") return sphereSoup(primitive.radiusMm, primitive.widthSegments, primitive.heightSegments, place);
  if (primitive.kind === "cone") return barrelSoup(primitive.baseRadiusMm, primitive.topRadiusMm, primitive.heightMm, primitive.radialSegments, place);
  // A cylinder is a barrel with the same radius at both ends; the hex prism and the pin are the same shape with
  // different facet counts, which is exactly how the component turns into this primitive in the first place.
  return barrelSoup(primitive.radiusMm, primitive.radiusMm, primitive.heightMm, primitive.radialSegments, place);
}

function boxSoup(sizeMm: Vec3, place: (local: Vec3) => Vec3): TriangleSoup {
  const x = sizeMm[0] / 2;
  const y = sizeMm[1] / 2;
  const z = sizeMm[2] / 2;
  const corners: readonly Vec3[] = [
    [-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
    [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]
  ];
  const positionsMm: number[] = [];
  for (const corner of corners) positionsMm.push(...place(corner));
  const indices = [
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7
  ];
  return { positionsMm, indices };
}

function barrelSoup(bottomRadiusMm: number, topRadiusMm: number, heightMm: number, segments: number, place: (local: Vec3) => Vec3): TriangleSoup {
  const sides = Math.max(3, Math.floor(segments));
  const half = heightMm / 2;
  const positionsMm: number[] = [];
  for (let index = 0; index < sides; index += 1) {
    const angle = index / sides * Math.PI * 2;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    positionsMm.push(...place([cosine * bottomRadiusMm, sine * bottomRadiusMm, -half]));
    positionsMm.push(...place([cosine * topRadiusMm, sine * topRadiusMm, half]));
  }
  const bottomCentre = sides * 2;
  const topCentre = sides * 2 + 1;
  positionsMm.push(...place([0, 0, -half]));
  positionsMm.push(...place([0, 0, half]));
  const indices: number[] = [];
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides;
    const a = index * 2; const b = index * 2 + 1;
    const c = next * 2; const d = next * 2 + 1;
    indices.push(a, c, b, c, d, b);
    indices.push(bottomCentre, a, c);
    indices.push(topCentre, d, b);
  }
  return { positionsMm, indices };
}

function sphereSoup(radiusMm: number, widthSegments: number, heightSegments: number, place: (local: Vec3) => Vec3): TriangleSoup {
  const columns = Math.max(3, Math.floor(widthSegments));
  const rows = Math.max(2, Math.floor(heightSegments));
  const positionsMm: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    const polar = row / rows * Math.PI;
    const ringRadius = Math.sin(polar) * radiusMm;
    const z = Math.cos(polar) * radiusMm;
    for (let column = 0; column < columns; column += 1) {
      const angle = column / columns * Math.PI * 2;
      positionsMm.push(...place([Math.cos(angle) * ringRadius, Math.sin(angle) * ringRadius, z]));
    }
  }
  const indices: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const next = (column + 1) % columns;
      const a = row * columns + column;
      const b = row * columns + next;
      const c = (row + 1) * columns + column;
      const d = (row + 1) * columns + next;
      indices.push(a, c, b, b, c, d);
    }
  }
  return { positionsMm, indices };
}

/**
 * Every visible component of an assembly (or only the named ones), ready for testing. Parts are measured where the
 * design puts them: an exploded view is a way of looking at an assembly, and measuring it would report every clash
 * as gone.
 */
export function assemblyClashBodies(assembly: AssemblyIntent, onlyIds?: readonly string[]): readonly ClashBody[] {
  const bodies: ClashBody[] = [];
  for (const component of assembly.components) {
    if (!component.visible || (onlyIds !== undefined && !onlyIds.includes(component.id))) continue;
    const soup = componentTriangleSoup(component, 0);
    if (soup === undefined || soup.indices.length < 3) continue;
    const bvh = buildSurfaceBvh(soup);
    const bounds = surfaceBvhBounds(bvh);
    bodies.push({
      id: component.id,
      name: component.name,
      bvh,
      min: bounds.min,
      max: bounds.max,
      ...(component.masterCart === undefined ? {} : { masterCartInstanceId: component.masterCart.instanceId })
    });
  }
  return bodies;
}

/** Exact clash over every visible component pair of an assembly. */
export function findAssemblyClashes(assembly: AssemblyIntent, options: ClashOptions = {}): ClashReport {
  const toleranceMm = options.toleranceMm ?? DEFAULT_CLASH_TOLERANCE_MM;
  const maxPairs = Math.max(1, options.maxPairs ?? 64);
  const bodies = assemblyClashBodies(assembly);
  const pairs: ClashPair[] = [];
  let pairsTested = 0;
  let pairsSkippedByBounds = 0;
  let pairsClear = 0;
  let triangleTests = 0;
  let truncated = false;
  for (let left = 0; left < bodies.length && !truncated; left += 1) {
    for (let right = left + 1; right < bodies.length; right += 1) {
      const first = bodies[left]!;
      const second = bodies[right]!;
      // The bodies of one grouped catalog item are modelled to sit inside each other, so they are not clashes.
      if (first.masterCartInstanceId !== undefined && first.masterCartInstanceId === second.masterCartInstanceId) continue;
      pairsTested += 1;
      if (!boundsWithin(first, second, toleranceMm)) { pairsSkippedByBounds += 1; continue; }
      const result = clashBetween(first, second, toleranceMm, options.maxDepthSamples ?? 128);
      triangleTests += result.triangleTests;
      if (result.pair === undefined) { pairsClear += 1; continue; }
      pairs.push(result.pair);
      if (pairs.length >= maxPairs) { truncated = true; break; }
    }
  }
  // Interference first, then touching, then by name, so the list reads the same way every time it is produced.
  const ordered = [...pairs].sort((a, b) => {
    if (a.state !== b.state) return a.state === "interfering" ? -1 : 1;
    return a.componentIds.join(":").localeCompare(b.componentIds.join(":"));
  });
  return {
    toleranceMm,
    componentsTested: bodies.length,
    trianglesTested: bodies.reduce((total, body) => total + body.bvh.triangleCount, 0),
    pairsTested,
    pairsSkippedByBounds,
    pairsClear,
    interferingCount: ordered.filter((pair) => pair.state === "interfering").length,
    touchingCount: ordered.filter((pair) => pair.state === "touching").length,
    triangleTests,
    pairs: ordered,
    truncated
  };
}

function boundsWithin(first: ClashBody, second: ClashBody, toleranceMm: number): boolean {
  for (let axis = 0; axis < 3; axis += 1) {
    const gap = Math.max(first.min[axis]! - second.max[axis]!, second.min[axis]! - first.max[axis]!);
    if (gap > toleranceMm) return false;
  }
  return true;
}

/** The exact relation between two prepared bodies. `pair` is undefined when they are clear of each other. */
export function clashBetween(first: ClashBody, second: ClashBody, toleranceMm: number, maxDepthSamples: number): { readonly pair?: ClashPair; readonly triangleTests: number } {
  let triangleTests = 0;
  let contactPointMm: Vec3 | undefined;
  let crossingPointMm: Vec3 | undefined;
  let crossingTrianglePairs = 0;
  let separationMm = Infinity;
  const interfaceFirst = new Set<number>();
  const interfaceSecond = new Set<number>();
  visitCloseTrianglePairs(first.bvh, second.bvh, toleranceMm, (leftTriangle, rightTriangle) => {
    triangleTests += 1;
    const [a0, a1, a2] = triangleOf(first.bvh.soup, leftTriangle);
    const [b0, b1, b2] = triangleOf(second.bvh.soup, rightTriangle);
    if (separatedByPlane(a0, a1, a2, b0, b1, b2, toleranceMm)) return true;
    const result = classifyTrianglePair(a0, a1, a2, b0, b1, b2, toleranceMm);
    if (result.state === "clear") return true;
    if (interfaceFirst.size < maxDepthSamples) interfaceFirst.add(leftTriangle);
    if (interfaceSecond.size < maxDepthSamples) interfaceSecond.add(rightTriangle);
    if (result.state === "crossing") {
      crossingTrianglePairs += 1;
      if (crossingPointMm === undefined) crossingPointMm = result.pointMm;
      // Once enough crossings are in hand the answer cannot change, so the rest of the walk is work for nothing.
      return crossingTrianglePairs < maxDepthSamples;
    }
    if (result.distanceMm < separationMm) {
      separationMm = result.distanceMm;
      contactPointMm = result.pointMm;
    }
    return true;
  });

  if (interfaceFirst.size === 0 && interfaceSecond.size === 0) {
    // No triangle of either body comes near a triangle of the other, which still leaves one case: one body wholly
    // inside the other, where the two surfaces never meet at all. A single corner settles it.
    const containment = containmentBetween(first, second);
    if (containment === "none") return { triangleTests };
    const inner = containment === "first-inside-second" ? first : second;
    const outer = containment === "first-inside-second" ? second : first;
    const corner = triangleOf(inner.bvh.soup, inner.bvh.order[0]!)[0];
    const nearest = closestPointOnSurface(outer.bvh, corner);
    return {
      pair: {
        componentIds: [first.id, second.id],
        componentNames: [first.name, second.name],
        state: "interfering",
        contactPointMm: corner,
        penetrationMm: nearest?.distanceMm ?? 0,
        penetrationMeasured: nearest !== undefined,
        separationMm: 0,
        crossingTrianglePairs: 0,
        containment
      },
      triangleTests
    };
  }

  const depth = overlapDepth(first, second, interfaceFirst, interfaceSecond, toleranceMm, maxDepthSamples);
  if (crossingPointMm !== undefined || depth.measured) {
    return {
      pair: {
        componentIds: [first.id, second.id],
        componentNames: [first.name, second.name],
        state: "interfering",
        contactPointMm: crossingPointMm ?? contactPointMm ?? depth.insidePointMm ?? first.min,
        penetrationMm: depth.depthMm,
        penetrationMeasured: depth.measured,
        separationMm: 0,
        crossingTrianglePairs,
        containment: "none"
      },
      triangleTests
    };
  }
  if (contactPointMm !== undefined) {
    return {
      pair: {
        componentIds: [first.id, second.id],
        componentNames: [first.name, second.name],
        state: "touching",
        contactPointMm,
        penetrationMm: 0,
        penetrationMeasured: true,
        separationMm,
        crossingTrianglePairs: 0,
        containment: "none"
      },
      triangleTests
    };
  }
  return { triangleTests };
}

/** Whether one body's bounds nest inside the other's and a corner of it really is inside. */
function containmentBetween(first: ClashBody, second: ClashBody): ClashPair["containment"] {
  const firstNests = [0, 1, 2].every((axis) => first.min[axis]! >= second.min[axis]! && first.max[axis]! <= second.max[axis]!);
  const secondNests = [0, 1, 2].every((axis) => second.min[axis]! >= first.min[axis]! && second.max[axis]! <= first.max[axis]!);
  if (firstNests && first.bvh.triangleCount > 0 && pointInsideSurface(second.bvh, triangleOf(first.bvh.soup, first.bvh.order[0]!)[0])) return "first-inside-second";
  if (secondNests && second.bvh.triangleCount > 0 && pointInsideSurface(first.bvh, triangleOf(second.bvh.soup, second.bvh.order[0]!)[0])) return "second-inside-first";
  return "none";
}

/**
 * How deep the overlap goes, and whether there is an overlap at all.
 *
 * Points are taken at the interface — the corners and the middle of every triangle that was found crossing or in
 * contact, and the part of each of those triangles that lies inside the box the two bodies share (which is what finds
 * the overlap of two long bodies crossing mid-span, far from any corner) — together with the middle of that box. A point that lies inside the other body by more
 * than the tolerance proves the two solids overlap, however their surfaces happen to meet, and its distance to that
 * other surface is how deep the overlap is there. The largest of those distances is the reported penetration.
 *
 * `measured` is false when no interface point lies inside the other body. That happens when two surfaces meet only
 * where they touch (no overlap at all) and when they cross in a sliver thinner than their triangles can sample; in
 * the second case the pair is still reported as interfering, on the strength of the crossing itself, with the depth
 * given as zero rather than guessed at.
 */
function overlapDepth(
  first: ClashBody,
  second: ClashBody,
  interfaceFirst: ReadonlySet<number>,
  interfaceSecond: ReadonlySet<number>,
  toleranceMm: number,
  maxProbes: number
): { readonly depthMm: number; readonly measured: boolean; readonly insidePointMm?: Vec3 } {
  let depthMm = 0;
  let insidePointMm: Vec3 | undefined;
  const sharedCentre = sharedBoxCentre(first, second);
  const shared = sharedBox(first, second);
  for (const [body, other, triangles] of [[first, second, interfaceFirst], [second, first, interfaceSecond]] as const) {
    let probes = 0;
    const seen = new Set<string>();
    for (const point of interfacePoints(body, triangles, shared)) {
      if (probes >= maxProbes) break;
      const key = `${Math.round(point[0] * 1e4)},${Math.round(point[1] * 1e4)},${Math.round(point[2] * 1e4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      probes += 1;
      const nearest = closestPointOnSurface(other.bvh, point);
      if (nearest === undefined || nearest.distanceMm <= toleranceMm) continue;
      if (!pointInsideSurface(other.bvh, point)) continue;
      if (insidePointMm === undefined) insidePointMm = point;
      depthMm = Math.max(depthMm, nearest.distanceMm);
    }
  }
  if (insidePointMm === undefined && sharedCentre !== undefined) {
    const inFirst = closestPointOnSurface(first.bvh, sharedCentre);
    const inSecond = closestPointOnSurface(second.bvh, sharedCentre);
    if (inFirst !== undefined && inSecond !== undefined
      && inFirst.distanceMm > toleranceMm && inSecond.distanceMm > toleranceMm
      && pointInsideSurface(first.bvh, sharedCentre) && pointInsideSurface(second.bvh, sharedCentre)) {
      insidePointMm = sharedCentre;
      depthMm = Math.max(depthMm, Math.min(inFirst.distanceMm, inSecond.distanceMm));
    }
  }
  return insidePointMm === undefined
    ? { depthMm: 0, measured: false }
    : { depthMm, measured: true, insidePointMm };
}

/**
 * The points of each interface triangle worth testing, in the order the clash scan found them: first the middle of the
 * part inside the shared box and points between it and that part's corners, then the triangle's own middle and corners.
 */
function* interfacePoints(body: ClashBody, triangles: ReadonlySet<number>, shared: SharedBox | undefined): Generator<Vec3> {
  for (const triangle of triangles) {
    const [a, b, c] = triangleOf(body.bvh.soup, triangle);
    const clipped = shared === undefined ? [] : clipToBox([a, b, c], shared);
    if (clipped.length > 0) {
      const middle = meanOf(clipped);
      yield middle;
      for (const corner of clipped) yield [(middle[0] + corner[0]) / 2, (middle[1] + corner[1]) / 2, (middle[2] + corner[2]) / 2];
    }
    yield meanOf([a, b, c]);
    yield a;
    yield b;
    yield c;
  }
}

function meanOf(points: readonly Vec3[]): Vec3 {
  const sum: [number, number, number] = [0, 0, 0];
  for (const point of points) for (let axis = 0; axis < 3; axis += 1) sum[axis] = sum[axis]! + point[axis]!;
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length];
}

/** The part of a polygon inside a box, by cutting it against each of the box's six sides in turn. */
function clipToBox(polygon: readonly Vec3[], box: SharedBox): readonly Vec3[] {
  let current = polygon;
  for (let axis = 0; axis < 3 && current.length > 0; axis += 1) {
    for (const [limit, side] of [[box.min[axis]!, 1], [box.max[axis]!, -1]] as const) {
      const next: Vec3[] = [];
      for (let index = 0; index < current.length; index += 1) {
        const from = current[index]!;
        const to = current[(index + 1) % current.length]!;
        const fromInside = (from[axis]! - limit) * side;
        const toInside = (to[axis]! - limit) * side;
        if (fromInside >= 0) next.push(from);
        if ((fromInside > 0 && toInside < 0) || (fromInside < 0 && toInside > 0)) {
          const along = fromInside / (fromInside - toInside);
          next.push([from[0] + (to[0] - from[0]) * along, from[1] + (to[1] - from[1]) * along, from[2] + (to[2] - from[2]) * along]);
        }
      }
      current = next;
      if (current.length === 0) break;
    }
  }
  return current;
}

interface SharedBox {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** The box the two bodies' bounds share, or undefined when the bounds do not meet. */
function sharedBox(first: ClashBody, second: ClashBody): SharedBox | undefined {
  const min: [number, number, number] = [0, 0, 0];
  const max: [number, number, number] = [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    min[axis] = Math.max(first.min[axis]!, second.min[axis]!);
    max[axis] = Math.min(first.max[axis]!, second.max[axis]!);
    if (max[axis]! < min[axis]!) return undefined;
  }
  return { min, max };
}

/** The middle of the box the two bodies' bounds share, or undefined when the bounds do not meet. */
function sharedBoxCentre(first: ClashBody, second: ClashBody): Vec3 | undefined {
  const box = sharedBox(first, second);
  return box === undefined ? undefined : meanOf([box.min, box.max]);
}

export interface ClearanceMeasurement {
  readonly componentIds: readonly [string, string];
  readonly componentNames: readonly [string, string];
  /** The shortest distance between the two surfaces. Zero when they touch or interfere. */
  readonly distanceMm: number;
  readonly firstPointMm: Vec3;
  readonly secondPointMm: Vec3;
  readonly state: "clear" | "touching" | "interfering";
  readonly toleranceMm: number;
}

/**
 * The shortest distance between two components and the two points where it is taken.
 *
 * The pair is classified first, because two surfaces that cross share points and so have no positive distance to
 * measure. When they are clear of each other the hierarchies are walked together and pruned against the best
 * distance found so far, which is what keeps the measurement exact without testing every triangle against every
 * other one. Returns undefined when either component is missing, hidden or has no triangles.
 */
export function assemblyClearance(assembly: AssemblyIntent, firstId: string, secondId: string, options: ClashOptions = {}): ClearanceMeasurement | undefined {
  if (firstId === secondId) return undefined;
  const toleranceMm = options.toleranceMm ?? DEFAULT_CLASH_TOLERANCE_MM;
  const bodies = assemblyClashBodies(assembly, [firstId, secondId]);
  const first = bodies.find((body) => body.id === firstId);
  const second = bodies.find((body) => body.id === secondId);
  if (first === undefined || second === undefined) return undefined;
  const clash = clashBetween(first, second, toleranceMm, options.maxDepthSamples ?? 128);
  if (clash.pair !== undefined) {
    return {
      componentIds: [first.id, second.id],
      componentNames: [first.name, second.name],
      distanceMm: clash.pair.state === "interfering" ? 0 : clash.pair.separationMm,
      firstPointMm: clash.pair.contactPointMm,
      secondPointMm: clash.pair.contactPointMm,
      state: clash.pair.state,
      toleranceMm
    };
  }
  const gap = closestGapBetween(first.bvh, second.bvh);
  if (gap === undefined) return undefined;
  return {
    componentIds: [first.id, second.id],
    componentNames: [first.name, second.name],
    distanceMm: gap.distanceMm,
    firstPointMm: gap.firstMm,
    secondPointMm: gap.secondMm,
    state: "clear",
    toleranceMm
  };
}

/** The nearest pair of points on two bodies that do not cross, by walking both hierarchies and pruning on distance. */
export function closestGapBetween(left: SurfaceBvh, right: SurfaceBvh): TriangleGap | undefined {
  if (left.triangleCount === 0 || right.triangleCount === 0) return undefined;
  let best: TriangleGap | undefined;
  let bestDistance = Infinity;
  const stack: number[] = [0, 0];
  while (stack.length > 0) {
    const rightNode = stack.pop()!;
    const leftNode = stack.pop()!;
    if (nodeGap(left, leftNode, right, rightNode) >= bestDistance) continue;
    const leftChild = left.nodeChild[leftNode]!;
    const rightChild = right.nodeChild[rightNode]!;
    if (leftChild < 0 && rightChild < 0) {
      const leftStart = left.nodeStart[leftNode]!;
      const rightStart = right.nodeStart[rightNode]!;
      for (let i = 0; i < left.nodeCount[leftNode]!; i += 1) {
        const [a0, a1, a2] = triangleOf(left.soup, left.order[leftStart + i]!);
        for (let j = 0; j < right.nodeCount[rightNode]!; j += 1) {
          const [b0, b1, b2] = triangleOf(right.soup, right.order[rightStart + j]!);
          // Neither test can exceed the true distance, so a pair they rule out could not have been nearer.
          if (triangleBoxGap(a0, a1, a2, b0, b1, b2) >= bestDistance) continue;
          if (bestDistance < Infinity && separatedByPlane(a0, a1, a2, b0, b1, b2, bestDistance)) continue;
          const gap = triangleDistance(a0, a1, a2, b0, b1, b2);
          if (gap.distanceMm < bestDistance) { bestDistance = gap.distanceMm; best = gap; }
        }
      }
      continue;
    }
    // The nearer half goes on last so that it is opened first: a good distance found early prunes far more.
    if (rightChild < 0 || (leftChild >= 0 && nodeSpan(left, leftNode) >= nodeSpan(right, rightNode))) {
      const nearer = nodeGap(left, leftChild, right, rightNode) <= nodeGap(left, leftChild + 1, right, rightNode) ? leftChild : leftChild + 1;
      stack.push(nearer === leftChild ? leftChild + 1 : leftChild, rightNode, nearer, rightNode);
    } else {
      const nearer = nodeGap(left, leftNode, right, rightChild) <= nodeGap(left, leftNode, right, rightChild + 1) ? rightChild : rightChild + 1;
      stack.push(leftNode, nearer === rightChild ? rightChild + 1 : rightChild, leftNode, nearer);
    }
  }
  return best;
}

function nodeGap(left: SurfaceBvh, leftNode: number, right: SurfaceBvh, rightNode: number): number {
  let total = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    const gap = Math.max(
      0,
      left.nodeMin[leftNode * 3 + axis]! - right.nodeMax[rightNode * 3 + axis]!,
      right.nodeMin[rightNode * 3 + axis]! - left.nodeMax[leftNode * 3 + axis]!
    );
    total += gap * gap;
  }
  return Math.sqrt(total);
}

function nodeSpan(bvh: SurfaceBvh, node: number): number {
  return (bvh.nodeMax[node * 3]! - bvh.nodeMin[node * 3]!)
    + (bvh.nodeMax[node * 3 + 1]! - bvh.nodeMin[node * 3 + 1]!)
    + (bvh.nodeMax[node * 3 + 2]! - bvh.nodeMin[node * 3 + 2]!);
}
