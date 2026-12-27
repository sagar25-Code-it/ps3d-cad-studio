/**
 * Meshing one face of a B-rep so that the whole solid comes out closed.
 *
 * The rule that keeps it closed is that a face never moves or splits its own boundary. Every edge is sampled once, the two
 * faces that share it are handed the very same points, and each face fills in only its own interior: the boundary is laid
 * out in the surface's two parameters, triangulated, turned into a constrained Delaunay triangulation, and refined by
 * splitting interior edges until the triangles sit within the chord tolerance of the real surface.
 *
 * The awkward part is surfaces that close on themselves. A face that goes all the way round a cylinder has no boundary
 * polygon in parameter space until it is cut open along a seam, and a face that reaches a pole or an apex has a whole side
 * of its rectangle collapsed into one point. Both are handled here rather than meshed over, because they are what other
 * CAD systems write for an ordinary bore or ball.
 */

import { triangulateLoops, type Point2 } from "../../occt-kernel-adapter/src/polygon.js";
import {
  add,
  cross,
  curveDomain,
  dot,
  evaluateCurve,
  evaluateSurface,
  length3,
  normalize,
  perpendicularTo,
  scale,
  subtract,
  surfaceParametersOf,
  type StepCurve,
  type StepSurface,
  type StepVec3
} from "./step-geometry.js";

export interface StepFaceLoop {
  /** Boundary points in walking order; the first point is not repeated at the end. */
  readonly points: readonly StepVec3[];
  readonly outer: boolean;
}

export interface StepFaceMeshRequest {
  /** Undefined when the reader cannot evaluate the face's surface. */
  readonly surface: StepSurface | undefined;
  readonly loops: readonly StepFaceLoop[];
  /** True when the face's normal is the surface's own normal, which fixes which way round its loops run. */
  readonly sameSense: boolean;
  /** False for a face of a shell that is used inside out, such as the wall of a void. */
  readonly shellForward: boolean;
  readonly toleranceMm: number;
  readonly maxTriangles: number;
}

export interface StepFaceMesh {
  readonly points: readonly StepVec3[];
  readonly triangles: readonly number[];
  /** True when the triangles are not known to sit on the real surface within the tolerance. */
  readonly approximated: boolean;
}

interface Vertex {
  readonly u: number;
  readonly v: number;
  readonly p: StepVec3;
}

const TURN = Math.PI * 2;
const POLE_STEP = TURN / 96;

export function meshStepFace(request: StepFaceMeshRequest): StepFaceMesh | undefined {
  const surface = request.surface;
  if (surface !== undefined) {
    const rings = parameterDomain(surface, request.loops, request.sameSense, request.toleranceMm);
    const mesh = rings === undefined ? undefined : meshDomain(surface, rings, request.toleranceMm, request.maxTriangles);
    if (mesh !== undefined) {
      // The triangles run counter-clockwise in parameter space, which is along the surface normal.
      return request.sameSense === request.shellForward ? mesh : { ...mesh, triangles: reversed(mesh.triangles) };
    }
  }
  return flatMesh(request);
}

function reversed(triangles: readonly number[]): number[] {
  const turned: number[] = [];
  for (let index = 0; index + 2 < triangles.length; index += 3) turned.push(triangles[index]!, triangles[index + 2]!, triangles[index + 1]!);
  return turned;
}

/**
 * The fallback for a face whose surface cannot be evaluated or laid flat: the boundary triangulated on the plane that fits
 * it best. It uses the shared boundary points, so the solid stays closed, and it is always reported as approximated.
 */
function flatMesh(request: StepFaceMeshRequest): StepFaceMesh | undefined {
  const loops = [...request.loops].sort((left, right) => Number(right.outer) - Number(left.outer));
  const outer = loops[0];
  if (outer === undefined || outer.points.length < 3) return undefined;
  const count = outer.points.length;
  const centre = scale(outer.points.reduce((total, point) => add(total, point), [0, 0, 0] as StepVec3), 1 / count);
  let area: StepVec3 = [0, 0, 0];
  for (let index = 0; index < count; index += 1) {
    area = add(area, cross(subtract(outer.points[index]!, centre), subtract(outer.points[(index + 1) % count]!, centre)));
  }
  const axis = normalize(area);
  const points: StepVec3[] = loops.flatMap((loop) => [...loop.points]);
  let triangles: number[] | undefined;
  if (axis !== undefined) {
    const across = perpendicularTo(axis);
    const up = cross(axis, across);
    const flat = loops.map((loop) => loop.points.map((point): Point2 => [dot(subtract(point, centre), across), dot(subtract(point, centre), up)]));
    try {
      triangles = [...triangulateLoops(flat[0]!, flat.slice(1))];
    } catch {
      triangles = undefined;
    }
  }
  if (triangles === undefined) {
    // A boundary that crosses itself on every plane is closed with a fan about its middle, which at least leaves no hole.
    const middle = points.length;
    points.push(centre);
    triangles = [];
    let start = 0;
    for (const loop of loops) {
      for (let index = 0; index < loop.points.length; index += 1) triangles.push(start + index, start + ((index + 1) % loop.points.length), middle);
      start += loop.points.length;
    }
  }
  if (triangles.length === 0) return undefined;
  return { points, triangles: request.shellForward ? triangles : reversed(triangles), approximated: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// Laying the boundary out in parameter space
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The period of each of a surface's two parameters, or zero where the parameter does not repeat. A swept curve's
 * parameter repeats too when the curve closes on itself, which is how an extruded circle comes back to its own start.
 */
function parameterPeriods(surface: StepSurface): readonly [number, number] {
  switch (surface.kind) {
    case "plane":
      return [0, 0];
    case "cylinder":
    case "cone":
    case "sphere":
      return [TURN, 0];
    case "torus":
      return [TURN, TURN];
    case "linear-extrusion":
      return [closedCurvePeriod(surface.curve), 0];
    case "revolution":
      return [TURN, closedCurvePeriod(surface.curve)];
  }
}

/** The parameter length of a curve that returns to its own start, or zero for one that does not. */
function closedCurvePeriod(curve: StepCurve): number {
  if (curve.kind === "circle" || curve.kind === "ellipse") return TURN;
  if (curve.kind !== "bspline") return 0;
  const [start, end] = curveDomain(curve);
  return length3(subtract(evaluateCurve(curve, start), evaluateCurve(curve, end))) <= 1e-6 ? end - start : 0;
}

/** Whether a point sits where the first parameter has no value of its own: a pole, an apex, or the axis. */
function atPole(surface: StepSurface, point: StepVec3): boolean {
  const distanceFromAxis = (origin: StepVec3, axis: StepVec3): number => {
    const offset = subtract(point, origin);
    return length3(subtract(offset, scale(axis, dot(offset, axis))));
  };
  switch (surface.kind) {
    case "plane":
    case "linear-extrusion":
    case "torus":
      return false;
    case "cylinder":
    case "cone":
    case "sphere":
      return distanceFromAxis(surface.placement.origin, surface.placement.axis) <= 1e-6;
    case "revolution":
      return distanceFromAxis(surface.axisOrigin, surface.axisDirection) <= 1e-6;
  }
}

function unwrapNext(previous: number, value: number, period: number): number {
  return value + Math.round((previous - value) / period) * period;
}

/** The value equal to `value` modulo the period that lies strictly on one side of `previous`, at most a period away. */
function strictlyBeyond(previous: number, value: number, period: number, direction: 1 | -1): number {
  let next = unwrapNext(previous, value, period);
  while ((next - previous) * direction <= 1e-7) next += period * direction;
  while ((next - previous) * direction > period + 1e-7) next -= period * direction;
  return next;
}

interface UnwrappedLoop {
  readonly ring: readonly Vertex[];
  /** How many times the loop goes round each parameter; zero for an ordinary loop that encloses an area. */
  readonly windingU: number;
  readonly windingV: number;
  readonly outer: boolean;
}

/**
 * One loop in parameter space, made continuous across the seam. At a pole the first parameter has no value, so the loop's
 * own direction decides which way round it goes there: a face's outer boundary runs counter-clockwise about its normal,
 * which means leftwards along the top side of its parameter rectangle and rightwards along the bottom.
 */
function unwrapLoop(surface: StepSurface, loop: StepFaceLoop, sameSense: boolean): UnwrappedLoop | undefined {
  const [periodU, periodV] = parameterPeriods(surface);
  const raw = loop.points.map((p) => ({ uv: surfaceParametersOf(surface, p), pole: atPole(surface, p), p }));
  const anchor = raw.findIndex((entry) => !entry.pole);
  if (anchor < 0) return undefined;
  const count = raw.length;
  const first: Vertex = { u: raw[anchor]!.uv[0], v: raw[anchor]!.uv[1], p: raw[anchor]!.p };
  const ring: Vertex[] = [first];
  let previous = first;
  for (let step = 1; step <= count; step += 1) {
    const entry = raw[(anchor + step) % count]!;
    if (entry.pole) {
      let ahead = step + 1;
      while (raw[(anchor + ahead) % count]!.pole) ahead += 1;
      const next = raw[(anchor + ahead) % count]!;
      // A turned ellipse or closed curve repeats in this parameter too, so the pole is taken on the turn nearest the point before it.
      const v = periodV > 0 ? unwrapNext(previous.v, entry.uv[1], periodV) : entry.uv[1];
      const direction = ((v > previous.v ? -1 : 1) * (sameSense ? 1 : -1)) as 1 | -1;
      const u = periodU > 0 ? strictlyBeyond(previous.u, next.uv[0], periodU, direction) : next.uv[0];
      ring.push({ u: previous.u, v, p: entry.p });
      // The side of the rectangle that sits on the pole is stepped finely: every point of it is the same point of the
      // surface, and it is what lets the triangles around the pole stay narrow.
      const pieces = Math.ceil(Math.abs(u - previous.u) / POLE_STEP - 1e-9);
      for (let piece = 1; piece < pieces; piece += 1) ring.push({ u: previous.u + ((u - previous.u) * piece) / pieces, v, p: entry.p });
      if (Math.abs(u - previous.u) > 1e-9) ring.push({ u, v, p: entry.p });
      previous = { u, v, p: entry.p };
      step = ahead - 1;
      continue;
    }
    const u = periodU > 0 ? unwrapNext(previous.u, entry.uv[0], periodU) : entry.uv[0];
    const v = periodV > 0 ? unwrapNext(previous.v, entry.uv[1], periodV) : entry.uv[1];
    previous = { u, v, p: entry.p };
    if (step < count) ring.push(previous);
  }
  // `previous` is the first point again, reached by walking the whole loop: any whole periods left over are the winding.
  const windingU = periodU > 0 ? Math.round((previous.u - first.u) / periodU) : 0;
  const windingV = periodV > 0 ? Math.round((previous.v - first.v) / periodV) : 0;
  return { ring: withoutRepeats(ring), windingU, windingV, outer: loop.outer };
}

function withoutRepeats(ring: readonly Vertex[]): Vertex[] {
  const same = (a: Vertex, b: Vertex): boolean => Math.abs(a.u - b.u) < 1e-9 && Math.abs(a.v - b.v) < 1e-9;
  const kept: Vertex[] = [];
  for (const vertex of ring) if (kept.length === 0 || !same(kept[kept.length - 1]!, vertex)) kept.push(vertex);
  while (kept.length > 1 && same(kept[0]!, kept[kept.length - 1]!)) kept.pop();
  return kept;
}

function signedArea(ring: readonly Vertex[]): number {
  let twice = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const here = ring[index]!;
    const next = ring[(index + 1) % ring.length]!;
    twice += here.u * next.v - next.u * here.v;
  }
  return twice / 2;
}

function middleOf(values: readonly number[]): number {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return (low + high) / 2;
}

/** The face's region of parameter space: an outer ring first, then its holes. */
function parameterDomain(surface: StepSurface, loops: readonly StepFaceLoop[], sameSense: boolean, tolerance: number): Vertex[][] | undefined {
  if (loops.length === 0) return wholeSurface(surface, tolerance);
  const periods = parameterPeriods(surface);
  const unwrapped: UnwrappedLoop[] = [];
  for (const loop of loops) {
    const result = unwrapLoop(surface, loop, sameSense);
    if (result === undefined || result.ring.length < 2) return undefined;
    unwrapped.push(result);
  }
  const wrapping = unwrapped.filter((loop) => loop.windingU !== 0 || loop.windingV !== 0);
  const enclosing = unwrapped.filter((loop) => loop.windingU === 0 && loop.windingV === 0);
  if (wrapping.length === 0) {
    const sorted = [...enclosing].sort((left, right) => Number(right.outer) - Number(left.outer) || Math.abs(signedArea(right.ring)) - Math.abs(signedArea(left.ring)));
    const outer = sorted[0]?.ring;
    if (outer === undefined || outer.length < 3) return undefined;
    const centreU = middleOf(outer.map((vertex) => vertex.u));
    const centreV = middleOf(outer.map((vertex) => vertex.v));
    const holes = sorted.slice(1).map((loop) => shifted(loop.ring, periods, centreU, centreV));
    return [[...outer], ...holes];
  }
  if (wrapping.length > 2) return undefined;
  if (wrapping.every((loop) => loop.windingV === 0)) return bandDomain(surface, wrapping, enclosing, sameSense, tolerance, false);
  if (wrapping.every((loop) => loop.windingU === 0)) return bandDomain(surface, wrapping, enclosing, sameSense, tolerance, true);
  return undefined;
}

/** A hole moved by whole periods so that it lies where the outer boundary is. */
function shifted(ring: readonly Vertex[], periods: readonly [number, number], centreU: number, centreV: number): Vertex[] {
  const [periodU, periodV] = periods;
  const shiftU = periodU > 0 ? Math.round((centreU - middleOf(ring.map((vertex) => vertex.u))) / periodU) * periodU : 0;
  const shiftV = periodV > 0 ? Math.round((centreV - middleOf(ring.map((vertex) => vertex.v))) / periodV) * periodV : 0;
  return ring.map((vertex) => ({ u: vertex.u + shiftU, v: vertex.v + shiftV, p: vertex.p }));
}

/** Points strictly between two ends of a straight line in parameter space, as many as the surface's curvature needs. */
function between(surface: StepSurface, from: Vertex, to: Vertex, tolerance: number): Vertex[] {
  const at = (t: number): Vertex => {
    const u = from.u + (to.u - from.u) * t;
    const v = from.v + (to.v - from.v) * t;
    return { u, v, p: evaluateSurface(surface, u, v) };
  };
  let steps = 1;
  while (steps < 256) {
    let worst = 0;
    for (let index = 0; index < steps; index += 1) {
      const a = at(index / steps).p;
      const b = at((index + 1) / steps).p;
      worst = Math.max(worst, length3(subtract(at((index + 0.5) / steps).p, scale(add(a, b), 0.5))));
    }
    if (worst <= tolerance) break;
    steps *= 2;
  }
  return Array.from({ length: steps - 1 }, (_, index) => at((index + 1) / steps));
}

/** Where to cut a closed face open: as far as possible from every hole, so the seam crosses none of them. */
function seamPosition(holes: readonly (readonly Vertex[])[], period: number, fallback: number): number {
  if (holes.length === 0) return fallback;
  let best = fallback;
  let clearance = -1;
  for (let slot = 0; slot < 720; slot += 1) {
    const candidate = fallback + (period * slot) / 720;
    let nearest = Infinity;
    for (const hole of holes) {
      const centre = middleOf(hole.map((vertex) => vertex.u));
      let half = 0;
      for (const vertex of hole) half = Math.max(half, Math.abs(vertex.u - centre));
      nearest = Math.min(nearest, Math.abs(unwrapNext(0, candidate - centre, period)) - half);
    }
    if (nearest > clearance) {
      clearance = nearest;
      best = candidate;
    }
  }
  return best;
}

/** A wrapping loop as an open chain that starts at the seam and ends one period further on. */
function chainFrom(ring: readonly Vertex[], seam: number, period: number, winding: number): Vertex[] {
  const offset = (value: number): number => ((((value - seam) % period) + period) % period);
  let start = 0;
  for (let index = 1; index < ring.length; index += 1) if (offset(ring[index]!.u) < offset(ring[start]!.u)) start = index;
  const first = ring[start]!;
  const chain: Vertex[] = [{ u: seam + offset(first.u), v: first.v, p: first.p }];
  for (let step = 1; step < ring.length; step += 1) {
    const vertex = ring[(start + step) % ring.length]!;
    chain.push({ u: unwrapNext(chain[step - 1]!.u, vertex.u, period), v: vertex.v, p: vertex.p });
  }
  chain.push({ u: chain[0]!.u + winding * period, v: first.v, p: first.p });
  // A chain that runs backwards is moved along one period so that both chains span the same stretch.
  return winding > 0 ? chain : chain.map((vertex) => ({ u: vertex.u + period, v: vertex.v, p: vertex.p }));
}

/**
 * A face that goes all the way round: between two loops that each wrap the surface, or from one wrapping loop to a pole.
 * It is cut open along a seam, whose two copies carry identical points, so the mesh closes up again when they are welded.
 */
function bandDomain(
  surface: StepSurface,
  wrapping: readonly UnwrappedLoop[],
  enclosing: readonly UnwrappedLoop[],
  sameSense: boolean,
  tolerance: number,
  swapped: boolean
): Vertex[][] | undefined {
  // Working with the parameters exchanged when the face wraps in the second one keeps this to one set of rules.
  const exchange = (vertex: Vertex): Vertex => (swapped ? { u: vertex.v, v: vertex.u, p: vertex.p } : vertex);
  const periods = parameterPeriods(surface);
  const period = swapped ? periods[1] : periods[0];
  if (!(period > 0)) return undefined;
  const windingOf = (loop: UnwrappedLoop): number => (swapped ? loop.windingV : loop.windingU);
  if (wrapping.some((loop) => Math.abs(windingOf(loop)) !== 1)) return undefined;
  const forward = wrapping.find((loop) => windingOf(loop) > 0) ?? wrapping[0]!;
  const back = wrapping.find((loop) => loop !== forward);
  if (back !== undefined && windingOf(back) === windingOf(forward)) return undefined;
  const holes = enclosing.map((loop) => loop.ring.map(exchange));
  const seam = seamPosition(holes, period, exchange(forward.ring[0]!).u);
  const first = chainFrom(forward.ring.map(exchange), seam, period, windingOf(forward));
  const winding = windingOf(forward);
  let second: Vertex[];
  if (back !== undefined) {
    second = chainFrom(back.ring.map(exchange), seam, period, windingOf(back));
  } else {
    if (swapped) return undefined;
    const towardsPositive = (winding > 0) === sameSense;
    const poleV = poleParameter(surface, towardsPositive, first.map((vertex) => vertex.v));
    if (poleV === undefined) return undefined;
    const end = first[first.length - 1]!.u;
    const pole = evaluateSurface(surface, end, poleV);
    const steps = Math.max(16, first.length - 1);
    // The pole side of the rectangle runs back the other way, every point of it the same point of the surface.
    second = Array.from({ length: steps + 1 }, (_, index) => ({ u: end - (winding * period * index) / steps, v: poleV, p: pole }));
  }
  // `between` works in the surface's own parameter order, so the seam is sampled unexchanged and exchanged back.
  const right = between(surface, exchange(first[first.length - 1]!), exchange(second[0]!), tolerance).map(exchange);
  const left = [...right].reverse().map((vertex) => ({ u: vertex.u - winding * period, v: vertex.v, p: vertex.p }));
  const outer = withoutRepeats([...first, ...right, ...second, ...left]);
  const centre = seam + period / 2;
  const placed = holes.map((hole) => {
    const shift = Math.round((centre - middleOf(hole.map((vertex) => vertex.u))) / period) * period;
    return hole.map((vertex) => ({ u: vertex.u + shift, v: vertex.v, p: vertex.p }));
  });
  return [outer, ...placed].map((ring) => ring.map(exchange));
}

/** The second parameter of the pole or apex a face runs to, if the surface has one on that side of its boundary. */
function poleParameter(surface: StepSurface, towardsPositive: boolean, boundary: readonly number[]): number | undefined {
  if (surface.kind === "sphere") return towardsPositive ? Math.PI / 2 : -Math.PI / 2;
  if (surface.kind !== "cone" || Math.abs(Math.tan(surface.semiAngleRad)) < 1e-12) return undefined;
  const apex = -surface.radiusMm / Math.tan(surface.semiAngleRad);
  const beyond = towardsPositive ? apex > Math.max(...boundary) : apex < Math.min(...boundary);
  return beyond ? apex : undefined;
}

/** A whole sphere or torus written with no edges at all: its full parameter rectangle. */
function wholeSurface(surface: StepSurface, tolerance: number): Vertex[][] | undefined {
  if (surface.kind !== "sphere" && surface.kind !== "torus") return undefined;
  const low = surface.kind === "sphere" ? -Math.PI / 2 : 0;
  const high = surface.kind === "sphere" ? Math.PI / 2 : TURN;
  const corner = (u: number, v: number): Vertex => ({ u, v, p: evaluateSurface(surface, u, v) });
  const bottomLeft = corner(0, low);
  const topLeft = corner(0, high);
  const left = between(surface, bottomLeft, topLeft, tolerance);
  // Opposite sides are the same curve on the surface, so each is sampled once and its points reused.
  const right = left.map((vertex) => ({ u: TURN, v: vertex.v, p: vertex.p }));
  const steps = surface.kind === "sphere" ? between(surface, corner(0, 0), corner(TURN, 0), tolerance).length + 1 : 0;
  const along = surface.kind === "torus"
    ? between(surface, bottomLeft, corner(TURN, low), tolerance)
    : Array.from({ length: steps - 1 }, (_, index) => ({ u: (TURN * (index + 1)) / steps, v: low, p: bottomLeft.p }));
  const top = [...along].reverse().map((vertex) => ({ u: vertex.u, v: high, p: surface.kind === "torus" ? vertex.p : topLeft.p }));
  return [[
    bottomLeft, ...along, { u: TURN, v: low, p: bottomLeft.p }, ...right,
    { u: TURN, v: high, p: topLeft.p }, ...top, topLeft, ...[...left].reverse()
  ]];
}

// ---------------------------------------------------------------------------------------------------------------------
// Triangulating and refining the region
// ---------------------------------------------------------------------------------------------------------------------

/** About how many steps one parameter direction needs so the straight chord between two steps stays within the tolerance. */
function axisCells(surface: StepSurface, box: readonly [number, number, number, number], axis: 0 | 1, tolerance: number): number {
  const [minU, maxU, minV, maxV] = box;
  const span = axis === 0 ? maxU - minU : maxV - minV;
  if (!(span > 0)) return 1;
  const at = (along: number, across: number): StepVec3 => (axis === 0 ? evaluateSurface(surface, along, across) : evaluateSurface(surface, across, along));
  const start = axis === 0 ? minU : minV;
  const acrossValues = [0, 0.5, 1].map((fraction) => (axis === 0 ? minV + (maxV - minV) * fraction : minU + (maxU - minU) * fraction));
  for (let cells = 1; cells < 512; cells *= 2) {
    let worst = 0;
    for (const across of acrossValues) {
      for (let cell = 0; cell < cells && worst <= tolerance; cell += 1) {
        const a = start + (span * cell) / cells;
        const b = start + (span * (cell + 1)) / cells;
        worst = Math.max(worst, length3(subtract(at((a + b) / 2, across), scale(add(at(a, across), at(b, across)), 0.5))));
      }
    }
    // The gap between a chord and its arc grows with the square of the step, which turns a measurement into an estimate.
    if (worst <= tolerance) return Math.max(1, cells * Math.sqrt(worst / tolerance));
  }
  return 512;
}

/** A triangulation with its adjacency, in coordinates where one unit is one chord-tolerance step in either direction. */
class Triangulation {
  private readonly owners = new Map<number, number>();
  private readonly corners: (readonly [number, number, number] | undefined)[] = [];
  private readonly fixed = new Set<number>();
  private live = 0;

  constructor(readonly x: number[], readonly y: number[]) {}

  get size(): number {
    return this.live;
  }

  private static key(a: number, b: number): number {
    return a * 16_777_216 + b;
  }

  constrain(a: number, b: number): void {
    this.fixed.add(Triangulation.key(a, b));
    this.fixed.add(Triangulation.key(b, a));
  }

  add(a: number, b: number, c: number): void {
    const id = this.corners.length;
    this.corners.push([a, b, c]);
    this.owners.set(Triangulation.key(a, b), id);
    this.owners.set(Triangulation.key(b, c), id);
    this.owners.set(Triangulation.key(c, a), id);
    this.live += 1;
  }

  private remove(id: number): void {
    const triangle = this.corners[id];
    if (triangle === undefined) return;
    const [a, b, c] = triangle;
    this.owners.delete(Triangulation.key(a, b));
    this.owners.delete(Triangulation.key(b, c));
    this.owners.delete(Triangulation.key(c, a));
    this.corners[id] = undefined;
    this.live -= 1;
  }

  /** The third corner of the triangle that runs along a then b, if there is one. */
  private opposite(a: number, b: number): { readonly id: number; readonly corner: number } | undefined {
    const id = this.owners.get(Triangulation.key(a, b));
    const triangle = id === undefined ? undefined : this.corners[id];
    if (id === undefined || triangle === undefined) return undefined;
    return { id, corner: triangle[0] !== a && triangle[0] !== b ? triangle[0] : triangle[1] !== a && triangle[1] !== b ? triangle[1] : triangle[2] };
  }

  private area(a: number, b: number, c: number): number {
    return (this.x[b]! - this.x[a]!) * (this.y[c]! - this.y[a]!) - (this.y[b]! - this.y[a]!) * (this.x[c]! - this.x[a]!);
  }

  private inCircle(a: number, b: number, c: number, d: number): number {
    const ax = this.x[a]! - this.x[d]!;
    const ay = this.y[a]! - this.y[d]!;
    const bx = this.x[b]! - this.x[d]!;
    const by = this.y[b]! - this.y[d]!;
    const cx = this.x[c]! - this.x[d]!;
    const cy = this.y[c]! - this.y[d]!;
    return (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
  }

  /** Flips edges until each is as good as the constraints allow (Lawson's method). */
  legalize(edges: [number, number][], touched?: [number, number][]): void {
    let budget = 200_000 + edges.length * 64;
    while (edges.length > 0 && budget > 0) {
      budget -= 1;
      const [a, b] = edges.pop()!;
      if (this.fixed.has(Triangulation.key(a, b))) continue;
      const left = this.opposite(a, b);
      const right = this.opposite(b, a);
      if (left === undefined || right === undefined) continue;
      const c = left.corner;
      const d = right.corner;
      // The other diagonal is only usable when both triangles it makes have area and turn the same way.
      if (this.area(a, d, c) <= 1e-12 || this.area(d, b, c) <= 1e-12) continue;
      const flat = this.area(a, b, c) <= 1e-12 || this.area(b, a, d) <= 1e-12;
      if (!flat && this.inCircle(a, b, c, d) <= 1e-10) continue;
      this.remove(left.id);
      this.remove(right.id);
      this.add(a, d, c);
      this.add(d, b, c);
      edges.push([a, d], [d, b], [b, c], [c, a]);
      touched?.push([c, d], [a, d], [d, b], [b, c], [c, a]);
    }
  }

  isEdge(a: number, b: number): boolean {
    return !this.fixed.has(Triangulation.key(a, b)) && (this.owners.has(Triangulation.key(a, b)) || this.owners.has(Triangulation.key(b, a)));
  }

  /** Puts vertex `m` on the interior edge a-b and returns the edges whose shape changed. */
  splitEdge(a: number, b: number, m: number): [number, number][] {
    const left = this.opposite(a, b);
    const right = this.opposite(b, a);
    const around: [number, number][] = [];
    if (left !== undefined) {
      this.remove(left.id);
      this.add(a, m, left.corner);
      this.add(m, b, left.corner);
      around.push([a, left.corner], [left.corner, b], [m, left.corner]);
    }
    if (right !== undefined) {
      this.remove(right.id);
      this.add(b, m, right.corner);
      this.add(m, a, right.corner);
      around.push([b, right.corner], [right.corner, a], [m, right.corner]);
    }
    const touched: [number, number][] = [...around, [a, m], [m, b]];
    this.legalize(around, touched);
    return touched;
  }

  splitTriangle(id: number, m: number): [number, number][] {
    const triangle = this.corners[id];
    if (triangle === undefined) return [];
    const [a, b, c] = triangle;
    this.remove(id);
    this.add(a, b, m);
    this.add(b, c, m);
    this.add(c, a, m);
    const around: [number, number][] = [[a, b], [b, c], [c, a]];
    const touched: [number, number][] = [...around, [a, m], [b, m], [c, m]];
    this.legalize(around, touched);
    return touched;
  }

  *triangles(): IterableIterator<readonly [number, readonly [number, number, number]]> {
    for (let id = 0; id < this.corners.length; id += 1) {
      const triangle = this.corners[id];
      if (triangle !== undefined) yield [id, triangle];
    }
  }
}

function meshDomain(surface: StepSurface, rings: readonly (readonly Vertex[])[], tolerance: number, maxTriangles: number): StepFaceMesh | undefined {
  const vertices: Vertex[] = rings.flatMap((ring) => [...ring]);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const { u, v } of vertices) {
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  if (!(maxU > minU) || !(maxV > minV)) return undefined;
  const box = [minU, maxU, minV, maxV] as const;
  // Scaling each parameter by the steps it needs makes a well-shaped triangle one that is also close to the surface.
  const isotropic = 1 / Math.max(maxU - minU, maxV - minV);
  const scaleU = surface.kind === "plane" ? isotropic * 64 : axisCells(surface, box, 0, tolerance) / (maxU - minU);
  const scaleV = surface.kind === "plane" ? isotropic * 64 : axisCells(surface, box, 1, tolerance) / (maxV - minV);
  const x = vertices.map((vertex) => (vertex.u - minU) * scaleU);
  const y = vertices.map((vertex) => (vertex.v - minV) * scaleV);
  const flat = rings.map((ring) => ring.map((vertex): Point2 => [(vertex.u - minU) * scaleU, (vertex.v - minV) * scaleV]));
  let initial: readonly number[];
  try {
    initial = triangulateLoops(flat[0]!, flat.slice(1));
  } catch {
    return undefined;
  }
  if (initial.length === 0) return undefined;
  const mesh = new Triangulation(x, y);
  let offset = 0;
  for (const ring of rings) {
    for (let index = 0; index < ring.length; index += 1) mesh.constrain(offset + index, offset + ((index + 1) % ring.length));
    offset += ring.length;
  }
  const edges: [number, number][] = [];
  for (let index = 0; index + 2 < initial.length; index += 3) {
    const [a, b, c] = [initial[index]!, initial[index + 1]!, initial[index + 2]!];
    mesh.add(a, b, c);
    edges.push([a, b], [b, c], [c, a]);
  }
  mesh.legalize([...edges]);

  const points: StepVec3[] = vertices.map((vertex) => vertex.p);
  const parameters: (readonly [number, number])[] = vertices.map((vertex) => [vertex.u, vertex.v] as const);
  let approximated = false;
  const addVertex = (u: number, v: number, p: StepVec3): number => {
    const index = points.length;
    points.push(p);
    parameters.push([u, v]);
    x.push((u - minU) * scaleU);
    y.push((v - minV) * scaleV);
    poles.push(false);
    return index;
  };
  const poles = points.map((point) => atPole(surface, point));
  /**
   * Where to add a vertex when an edge or a triangle stands further than the tolerance off the surface. A corner that sits
   * on a pole has no first parameter of its own, so the distance is measured along the other corners' one; otherwise a
   * perfectly straight side of a cone, running into its apex, would look far from the surface and be split without end.
   */
  const bulge = (indices: readonly number[]): { readonly u: number; readonly v: number; readonly p: StepVec3 } | undefined => {
    let u = 0;
    let v = 0;
    let measured = 0;
    let defined = 0;
    let chord: StepVec3 = [0, 0, 0];
    for (const index of indices) {
      u += parameters[index]![0] / indices.length;
      v += parameters[index]![1] / indices.length;
      chord = add(chord, scale(points[index]!, 1 / indices.length));
      if (!poles[index]) {
        measured += parameters[index]![0];
        defined += 1;
      }
    }
    const under = evaluateSurface(surface, defined > 0 ? measured / defined : u, v);
    return length3(subtract(under, chord)) > tolerance ? { u, v, p: evaluateSurface(surface, u, v) } : undefined;
  };

  if (surface.kind !== "plane") {
    let queue: [number, number][] = edges;
    for (let pass = 0; pass < 6; pass += 1) {
      while (queue.length > 0) {
        const [a, b] = queue.pop()!;
        if (!mesh.isEdge(a, b)) continue;
        const split = bulge([a, b]);
        if (split === undefined) continue;
        if (mesh.size >= maxTriangles) {
          approximated = true;
          queue = [];
          break;
        }
        for (const edge of mesh.splitEdge(a, b, addVertex(split.u, split.v, split.p))) queue.push(edge);
      }
      // A triangle can bulge in the middle while all three of its edges are close enough.
      for (const [id, triangle] of [...mesh.triangles()]) {
        if (mesh.size >= maxTriangles) break;
        const split = bulge(triangle);
        if (split === undefined) continue;
        for (const edge of mesh.splitTriangle(id, addVertex(split.u, split.v, split.p))) queue.push(edge);
      }
      if (queue.length === 0) break;
    }
  }

  const triangles: number[] = [];
  for (const [, triangle] of mesh.triangles()) triangles.push(...triangle);
  return { points, triangles, approximated };
}

/**
 * Joins the points two faces share into one vertex each and drops the triangles that collapse at a pole, which is what
 * turns a set of separately meshed faces into one closed solid.
 */
export function weldMesh(positions: readonly number[], indices: readonly number[], toleranceMm = 1e-6): { readonly positions: number[]; readonly indices: number[] } {
  const cell = toleranceMm * 16;
  const grid = new Map<string, number[]>();
  const welded: number[] = [];
  const map: number[] = [];
  for (let index = 0; index < positions.length / 3; index += 1) {
    const px = positions[index * 3]!;
    const py = positions[index * 3 + 1]!;
    const pz = positions[index * 3 + 2]!;
    const cx = Math.floor(px / cell);
    const cy = Math.floor(py / cell);
    const cz = Math.floor(pz / cell);
    let found = -1;
    // A point close to a cell wall may have its twin in the neighbouring cell.
    const near = (value: number, at: number): number[] => (value - at * cell < toleranceMm ? [at, at - 1] : (at + 1) * cell - value < toleranceMm ? [at, at + 1] : [at]);
    for (const x of near(px, cx)) {
      for (const y of near(py, cy)) {
        for (const z of near(pz, cz)) {
          for (const other of grid.get(`${x},${y},${z}`) ?? []) {
            if (Math.abs(welded[other * 3]! - px) <= toleranceMm && Math.abs(welded[other * 3 + 1]! - py) <= toleranceMm && Math.abs(welded[other * 3 + 2]! - pz) <= toleranceMm) found = other;
          }
        }
      }
    }
    if (found < 0) {
      found = welded.length / 3;
      welded.push(px, py, pz);
      const key = `${cx},${cy},${cz}`;
      const bucket = grid.get(key);
      if (bucket === undefined) grid.set(key, [found]);
      else bucket.push(found);
    }
    map.push(found);
  }
  const triangles: number[] = [];
  for (let index = 0; index + 2 < indices.length; index += 3) {
    const a = map[indices[index]!]!;
    const b = map[indices[index + 1]!]!;
    const c = map[indices[index + 2]!]!;
    if (a !== b && b !== c && c !== a) triangles.push(a, b, c);
  }
  // Only the points a triangle still uses are kept, so a body put into a part carries nothing it does not draw.
  const kept = new Array<number>(welded.length / 3).fill(-1);
  const compact: number[] = [];
  const renumbered = triangles.map((index) => {
    if (kept[index]! < 0) {
      kept[index] = compact.length / 3;
      compact.push(welded[index * 3]!, welded[index * 3 + 1]!, welded[index * 3 + 2]!);
    }
    return kept[index]!;
  });
  return { positions: compact, indices: renumbered };
}
