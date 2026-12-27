import {
  add,
  cross,
  dot,
  length3,
  normalize,
  scale,
  subtract,
  type StepBrepSolid,
  type StepCurve,
  type StepEdge,
  type StepFace,
  type StepLoop,
  type StepOrientedEdge,
  type StepPlacement,
  type StepSurface,
  type StepVec3
} from "./step-geometry.js";

/**
 * Exact B-reps from a planar profile.
 *
 * A profile that comes out of the sketch solver is a chain of lines, circular arcs, ellipse arcs and splines. Extruding
 * or revolving such a chain gives a shape whose every face has an exact description, and these two builders write it
 * down: an extrusion turns a straight edge into a PLANE, a circular arc into a CYLINDRICAL_SURFACE and a spline or conic
 * into a SURFACE_OF_LINEAR_EXTRUSION; a revolve turns a straight edge into a PLANE, a CYLINDRICAL_SURFACE or a
 * CONICAL_SURFACE depending on how it lies to the axis, a circular arc into a TOROIDAL_SURFACE (or a SPHERICAL_SURFACE
 * when its centre is on the axis) and a spline or conic into a SURFACE_OF_REVOLUTION.
 *
 * Two rules keep the shells valid and are worth stating once, because every loop below follows them.
 *
 * 1. Loop winding. ISO 10303-42 asks that a face's outer bound run counter-clockwise seen from the side the face's
 *    outward normal points to. Every loop handed in here runs with the material on its left in the profile plane (the
 *    outer loop counter-clockwise, holes clockwise), which fixes the outward direction of each swept face and so fixes
 *    the winding of every loop this module builds.
 * 2. No closed edges and no degenerate loops. A full circle is split into two half arcs and a full revolve into two half
 *    turns, so no edge ever starts and ends at the same vertex and no bound collapses to a point.
 */

export type Point2 = readonly [number, number];

/** One exact piece of a closed profile boundary, in sketch millimetres, running from `start` to `end`. */
export type ProfileSegment =
  | { readonly kind: "line"; readonly start: Point2; readonly end: Point2 }
  | {
      readonly kind: "arc";
      readonly center: Point2;
      readonly radiusMm: number;
      readonly start: Point2;
      readonly end: Point2;
      /** True when the arc turns counter-clockwise about its centre as it runs from `start` to `end`. */
      readonly counterClockwise: boolean;
    }
  | {
      readonly kind: "ellipse";
      readonly center: Point2;
      readonly majorRadiusMm: number;
      readonly minorRadiusMm: number;
      readonly rotationDeg: number;
      readonly start: Point2;
      readonly end: Point2;
      readonly counterClockwise: boolean;
    }
  | {
      /** A B-spline, rational when `weights` is present; a conic is exactly a rational quadratic. */
      readonly kind: "curve";
      readonly start: Point2;
      readonly end: Point2;
      readonly degree: number;
      readonly controls: readonly Point2[];
      readonly knots: readonly number[];
      readonly multiplicities: readonly number[];
      readonly weights?: readonly number[];
    };

export interface ProfileLoop {
  readonly segments: readonly ProfileSegment[];
}

/** Where the profile plane sits in the model. `normal` must be `uAxis x vAxis`. */
export interface ProfilePlane {
  readonly originMm: StepVec3;
  readonly uAxis: StepVec3;
  readonly vAxis: StepVec3;
  readonly normal: StepVec3;
}

export interface PrismaticRequest {
  readonly name: string;
  readonly plane: ProfilePlane;
  readonly outer: ProfileLoop;
  readonly holes: readonly ProfileLoop[];
  readonly heightMm: number;
}

export interface RevolveRequest {
  readonly name: string;
  readonly plane: ProfilePlane;
  readonly outer: ProfileLoop;
  readonly holes: readonly ProfileLoop[];
  /** A point of the revolve axis, in sketch millimetres. */
  readonly axisPointMm: Point2;
  /** The axis direction in sketch millimetres; it does not have to be a unit vector. */
  readonly axisDirection: Point2;
  readonly startAngleDeg: number;
  readonly totalAngleDeg: number;
}

export type BuildOutcome = { readonly ok: true; readonly solid: StepBrepSolid } | { readonly ok: false; readonly reason: string };

const ON_AXIS_MM = 1e-7;
const FLAT_MM = 1e-9;
const VERTEX_KEY_SCALE = 1e7;

// ---------------------------------------------------------------------------------------------------------------------
// Profile helpers
// ---------------------------------------------------------------------------------------------------------------------

/** A closed circle as two half arcs, so no edge of the shell ever starts and ends at the same vertex. */
export function circleLoop(center: Point2, radiusMm: number, counterClockwise = true): ProfileLoop {
  const right: Point2 = [center[0] + radiusMm, center[1]];
  const left: Point2 = [center[0] - radiusMm, center[1]];
  const first = counterClockwise ? right : left;
  const second = counterClockwise ? left : right;
  return {
    segments: [
      { kind: "arc", center, radiusMm, start: first, end: second, counterClockwise },
      { kind: "arc", center, radiusMm, start: second, end: first, counterClockwise }
    ]
  };
}

/** A closed ellipse as two half arcs. `rotationDeg` turns the major axis away from sketch X. */
export function ellipseLoop(center: Point2, majorRadiusMm: number, minorRadiusMm: number, rotationDeg: number, counterClockwise = true): ProfileLoop {
  const radians = (rotationDeg * Math.PI) / 180;
  const at = (angle: number): Point2 => [
    center[0] + majorRadiusMm * Math.cos(angle) * Math.cos(radians) - minorRadiusMm * Math.sin(angle) * Math.sin(radians),
    center[1] + majorRadiusMm * Math.cos(angle) * Math.sin(radians) + minorRadiusMm * Math.sin(angle) * Math.cos(radians)
  ];
  const first = at(0);
  const second = at(Math.PI);
  const base = { kind: "ellipse", center, majorRadiusMm, minorRadiusMm, rotationDeg, counterClockwise } as const;
  const order: readonly [Point2, Point2] = counterClockwise ? [first, second] : [second, first];
  return { segments: [{ ...base, start: order[0], end: order[1] }, { ...base, start: order[1], end: order[0] }] };
}

/** A closed polygon as straight segments. */
export function polygonLoop(points: readonly Point2[]): ProfileLoop {
  const segments: ProfileSegment[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index]!;
    const end = points[(index + 1) % points.length]!;
    if (Math.hypot(end[0] - start[0], end[1] - start[1]) > FLAT_MM) segments.push({ kind: "line", start, end });
  }
  return { segments };
}

/** Points along a segment, dense enough to measure the area a curved segment encloses. */
export function sampleSegment(segment: ProfileSegment, steps = 24): readonly Point2[] {
  if (segment.kind === "line") return [segment.start, segment.end];
  const points: Point2[] = [];
  if (segment.kind === "arc") {
    const startAngle = Math.atan2(segment.start[1] - segment.center[1], segment.start[0] - segment.center[0]);
    const sweep = arcSweep(segment);
    for (let index = 0; index <= steps; index += 1) {
      const angle = startAngle + (sweep * index) / steps;
      points.push([segment.center[0] + segment.radiusMm * Math.cos(angle), segment.center[1] + segment.radiusMm * Math.sin(angle)]);
    }
    return points;
  }
  if (segment.kind === "ellipse") {
    const radians = (segment.rotationDeg * Math.PI) / 180;
    const parameterOf = (point: Point2): number => {
      const dx = point[0] - segment.center[0];
      const dy = point[1] - segment.center[1];
      const local: Point2 = [dx * Math.cos(radians) + dy * Math.sin(radians), -dx * Math.sin(radians) + dy * Math.cos(radians)];
      return Math.atan2(local[1] / segment.minorRadiusMm, local[0] / segment.majorRadiusMm);
    };
    const startParameter = parameterOf(segment.start);
    let sweep = parameterOf(segment.end) - startParameter;
    if (segment.counterClockwise) { while (sweep <= 1e-9) sweep += Math.PI * 2; } else { while (sweep >= -1e-9) sweep -= Math.PI * 2; }
    for (let index = 0; index <= steps; index += 1) {
      const parameter = startParameter + (sweep * index) / steps;
      const x = segment.majorRadiusMm * Math.cos(parameter);
      const y = segment.minorRadiusMm * Math.sin(parameter);
      points.push([segment.center[0] + x * Math.cos(radians) - y * Math.sin(radians), segment.center[1] + x * Math.sin(radians) + y * Math.cos(radians)]);
    }
    return points;
  }
  const expanded: number[] = [];
  segment.knots.forEach((knot, index) => {
    for (let repeat = 0; repeat < Math.max(1, Math.trunc(segment.multiplicities[index] ?? 1)); repeat += 1) expanded.push(knot);
  });
  const first = expanded[segment.degree] ?? 0;
  const last = expanded[segment.controls.length] ?? 1;
  for (let index = 0; index <= steps; index += 1) {
    const parameter = first + ((last - first) * index) / steps;
    points.push(bsplinePoint2(segment, expanded, parameter));
  }
  return points;
}

function bsplinePoint2(segment: Extract<ProfileSegment, { kind: "curve" }>, knots: readonly number[], parameter: number): Point2 {
  const degree = segment.degree;
  const last = segment.controls.length - 1;
  let span = degree;
  while (span < last && parameter >= knots[span + 1]!) span += 1;
  const working: [number, number, number][] = [];
  for (let offset = 0; offset <= degree; offset += 1) {
    const index = Math.min(last, Math.max(0, span - degree + offset));
    const control = segment.controls[index]!;
    const weight = segment.weights?.[index] ?? 1;
    working.push([control[0] * weight, control[1] * weight, weight]);
  }
  for (let round = 1; round <= degree; round += 1) {
    for (let slot = degree; slot >= round; slot -= 1) {
      const left = knots[span - degree + slot]!;
      const right = knots[span + 1 + slot - round]!;
      const alpha = right - left < 1e-14 ? 0 : (parameter - left) / (right - left);
      const before = working[slot - 1]!;
      const here = working[slot]!;
      working[slot] = [before[0] + (here[0] - before[0]) * alpha, before[1] + (here[1] - before[1]) * alpha, before[2] + (here[2] - before[2]) * alpha];
    }
  }
  const result = working[degree]!;
  return Math.abs(result[2]) < 1e-15 ? [result[0], result[1]] : [result[0] / result[2], result[1] / result[2]];
}

function arcSweep(segment: Extract<ProfileSegment, { kind: "arc" }>): number {
  const startAngle = Math.atan2(segment.start[1] - segment.center[1], segment.start[0] - segment.center[0]);
  const endAngle = Math.atan2(segment.end[1] - segment.center[1], segment.end[0] - segment.center[0]);
  let sweep = endAngle - startAngle;
  if (segment.counterClockwise) { while (sweep <= 1e-9) sweep += Math.PI * 2; } else { while (sweep >= -1e-9) sweep -= Math.PI * 2; }
  return sweep;
}

/** The signed area a loop encloses, measured on a dense sample so a circle split into two arcs still reads as an area. */
export function loopSignedArea(loop: ProfileLoop): number {
  const points: Point2[] = [];
  for (const segment of loop.segments) {
    const sampled = sampleSegment(segment);
    for (let index = 0; index + 1 < sampled.length; index += 1) points.push(sampled[index]!);
  }
  let twice = 0;
  for (let index = 0; index < points.length; index += 1) {
    const here = points[index]!;
    const next = points[(index + 1) % points.length]!;
    twice += here[0] * next[1] - next[0] * here[1];
  }
  return twice / 2;
}

/** The same loop walked the other way round, with every segment reversed. */
export function reverseLoop(loop: ProfileLoop): ProfileLoop {
  const segments = [...loop.segments].reverse().map((segment): ProfileSegment => {
    switch (segment.kind) {
      case "line":
        return { kind: "line", start: segment.end, end: segment.start };
      case "arc":
        return { ...segment, start: segment.end, end: segment.start, counterClockwise: !segment.counterClockwise };
      case "ellipse":
        return { ...segment, start: segment.end, end: segment.start, counterClockwise: !segment.counterClockwise };
      case "curve": {
        const controls = [...segment.controls].reverse();
        const span = (segment.knots[segment.knots.length - 1] ?? 1) + (segment.knots[0] ?? 0);
        const knots = [...segment.knots].reverse().map((knot) => span - knot);
        const multiplicities = [...segment.multiplicities].reverse();
        const reversed: Extract<ProfileSegment, { kind: "curve" }> = {
          kind: "curve",
          start: segment.end,
          end: segment.start,
          degree: segment.degree,
          controls,
          knots,
          multiplicities,
          ...(segment.weights === undefined ? {} : { weights: [...segment.weights].reverse() })
        };
        return reversed;
      }
    }
  });
  return { segments };
}

/** The loop oriented so the material is on its left: counter-clockwise for an outline, clockwise for a hole. */
export function orientedLoop(loop: ProfileLoop, counterClockwise: boolean): ProfileLoop {
  const area = loopSignedArea(loop);
  if (Math.abs(area) <= FLAT_MM) return loop;
  return area > 0 === counterClockwise ? loop : reverseLoop(loop);
}

// ---------------------------------------------------------------------------------------------------------------------
// Shell assembly
// ---------------------------------------------------------------------------------------------------------------------

class ShellBuilder {
  readonly vertices: StepVec3[] = [];
  readonly edges: StepEdge[] = [];
  readonly faces: StepFace[] = [];
  private readonly vertexIndex = new Map<string, number>();

  vertex(point: StepVec3): number {
    const key = `${Math.round(point[0] * VERTEX_KEY_SCALE)},${Math.round(point[1] * VERTEX_KEY_SCALE)},${Math.round(point[2] * VERTEX_KEY_SCALE)}`;
    const existing = this.vertexIndex.get(key);
    if (existing !== undefined) return existing;
    const index = this.vertices.length;
    this.vertices.push(point);
    this.vertexIndex.set(key, index);
    return index;
  }

  edge(startVertex: number, endVertex: number, curve: StepCurve): number {
    const index = this.edges.length;
    this.edges.push({ startVertex, endVertex, curve });
    return index;
  }

  face(face: StepFace): void {
    this.faces.push(face);
  }

  solid(name: string): StepBrepSolid {
    return { kind: "brep", name, vertices: this.vertices, edges: this.edges, faces: this.faces };
  }
}

function loopOf(edges: readonly StepOrientedEdge[]): StepLoop {
  return { edges };
}

// ---------------------------------------------------------------------------------------------------------------------
// Extrusion
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The exact solid of a profile swept straight along the plane normal. `heightMm` may be negative, which sweeps the other
 * way; the caps and side faces are oriented from the signed height so the shell always faces outwards.
 */
export function prismaticSolid(request: PrismaticRequest): BuildOutcome {
  if (!(Math.abs(request.heightMm) > FLAT_MM)) return { ok: false, reason: "The extrusion distance is zero, so there is no solid to describe." };
  // A negative height sweeps the other way. Flipping the frame's normal (and letting the loop orientation follow) keeps
  // every face below written once: the walls come out with the same outward direction either way.
  const plane: ProfilePlane = request.heightMm >= 0 ? request.plane : { ...request.plane, normal: scale(request.plane.normal, -1) };
  const height = Math.abs(request.heightMm);
  const loops = [orientedLoopFor(plane, request.outer, true), ...request.holes.map((hole) => orientedLoopFor(plane, hole, false))];
  for (const loop of loops) if (loop.segments.length === 0) return { ok: false, reason: "A profile loop has no segments." };

  const builder = new ShellBuilder();
  const point3 = (point: Point2, lift: number): StepVec3 => add(plane.originMm, add(add(scale(plane.uAxis, point[0]), scale(plane.vAxis, point[1])), scale(plane.normal, lift)));
  const topBounds: StepLoop[] = [];
  const bottomBounds: StepLoop[] = [];

  for (const loop of loops) {
    const bottomEdges: StepOrientedEdge[] = [];
    const topEdges: StepOrientedEdge[] = [];
    const nodes = loop.segments.map((segment) => segment.start);
    const bottomVertices = nodes.map((node) => builder.vertex(point3(node, 0)));
    const topVertices = nodes.map((node) => builder.vertex(point3(node, height)));
    const seams = nodes.map((node, index) => builder.edge(bottomVertices[index]!, topVertices[index]!, {
      kind: "line",
      origin: point3(node, 0),
      direction: plane.normal
    }));
    loop.segments.forEach((segment, index) => {
      const next = (index + 1) % loop.segments.length;
      const bottom = builder.edge(bottomVertices[index]!, bottomVertices[next]!, segmentCurve(segment, plane, 0));
      const top = builder.edge(topVertices[index]!, topVertices[next]!, segmentCurve(segment, plane, height));
      bottomEdges.push({ edge: bottom, forward: true });
      topEdges.push({ edge: top, forward: true });
      // The side wall: up the seam at the far end, back along the top, down the seam at the near end.
      builder.face({
        surface: sideSurface(segment, plane, height),
        sameSense: sideSameSense(segment, plane),
        outer: loopOf([
          { edge: bottom, forward: true },
          { edge: seams[next]!, forward: true },
          { edge: top, forward: false },
          { edge: seams[index]!, forward: false }
        ]),
        inner: [],
        role: `side.${segment.kind}.${index}`
      });
    });
    topBounds.push(loopOf(topEdges));
    // The far cap walks the loop forward; the near cap faces the other way, so it walks the same edges backwards.
    bottomBounds.push(loopOf([...bottomEdges].reverse().map((entry) => ({ edge: entry.edge, forward: false }))));
  }

  const capPlacement = (lift: number, axis: StepVec3): StepPlacement => ({ origin: add(plane.originMm, scale(plane.normal, lift)), axis, refDirection: plane.uAxis });
  builder.face({
    surface: { kind: "plane", placement: capPlacement(height, plane.normal) },
    sameSense: true,
    outer: topBounds[0]!,
    inner: topBounds.slice(1),
    role: "cap.top"
  });
  builder.face({
    surface: { kind: "plane", placement: capPlacement(0, scale(plane.normal, -1)) },
    sameSense: true,
    outer: bottomBounds[0]!,
    inner: bottomBounds.slice(1),
    role: "cap.bottom"
  });
  return { ok: true, solid: builder.solid(request.name) };
}

/** True when the frame's normal is its u axis crossed into its v axis, so counter-clockwise means the same in both. */
function isRightHanded(plane: ProfilePlane): boolean {
  return dot(cross(plane.uAxis, plane.vAxis), plane.normal) >= 0;
}

/** Orients a loop for the plane's own handedness. A flipped frame reverses what counter-clockwise means in sketch coordinates. */
function orientedLoopFor(plane: ProfilePlane, loop: ProfileLoop, outer: boolean): ProfileLoop {
  return orientedLoop(loop, isRightHanded(plane) === outer);
}

/**
 * The axis an arc of the sketch turns about, counter-clockwise, from its start to its end. A datum plane or a downward
 * extrusion can give a frame whose normal opposes u cross v; taking the normal regardless would write the other arc.
 */
function turningAxis(plane: ProfilePlane, counterClockwise: boolean): StepVec3 {
  return counterClockwise === isRightHanded(plane) ? plane.normal : scale(plane.normal, -1);
}

function segmentCurve(segment: ProfileSegment, plane: ProfilePlane, lift: number): StepCurve {
  const point3 = (point: Point2): StepVec3 => add(plane.originMm, add(add(scale(plane.uAxis, point[0]), scale(plane.vAxis, point[1])), scale(plane.normal, lift)));
  switch (segment.kind) {
    case "line": {
      const direction = normalize(subtract(point3(segment.end), point3(segment.start))) ?? plane.uAxis;
      return { kind: "line", origin: point3(segment.start), direction };
    }
    case "arc": {
      const center = point3(segment.center);
      const refDirection = normalize(subtract(point3(segment.start), center)) ?? plane.uAxis;
      return { kind: "circle", placement: { origin: center, axis: turningAxis(plane, segment.counterClockwise), refDirection }, radiusMm: segment.radiusMm };
    }
    case "ellipse": {
      const radians = (segment.rotationDeg * Math.PI) / 180;
      const major = normalize(add(scale(plane.uAxis, Math.cos(radians)), scale(plane.vAxis, Math.sin(radians)))) ?? plane.uAxis;
      return {
        kind: "ellipse",
        placement: { origin: point3(segment.center), axis: turningAxis(plane, segment.counterClockwise), refDirection: major },
        semiAxis1Mm: segment.majorRadiusMm,
        semiAxis2Mm: segment.minorRadiusMm
      };
    }
    case "curve":
      return {
        kind: "bspline",
        degree: segment.degree,
        controls: segment.controls.map((control) => point3(control)),
        knots: segment.knots,
        multiplicities: segment.multiplicities,
        ...(segment.weights === undefined ? {} : { weights: segment.weights })
      };
  }
}

function sideSurface(segment: ProfileSegment, plane: ProfilePlane, heightMm: number): StepSurface {
  const point3 = (point: Point2): StepVec3 => add(plane.originMm, add(scale(plane.uAxis, point[0]), scale(plane.vAxis, point[1])));
  if (segment.kind === "line") {
    const tangent = normalize(subtract(point3(segment.end), point3(segment.start))) ?? plane.uAxis;
    const outward = normalize(cross(tangent, plane.normal)) ?? plane.uAxis;
    return { kind: "plane", placement: { origin: point3(segment.start), axis: outward, refDirection: tangent } };
  }
  if (segment.kind === "arc") {
    const center = point3(segment.center);
    const refDirection = normalize(subtract(point3(segment.start), center)) ?? plane.uAxis;
    return { kind: "cylinder", placement: { origin: center, axis: plane.normal, refDirection }, radiusMm: segment.radiusMm };
  }
  return { kind: "linear-extrusion", curve: segmentCurve(segment, plane, 0), direction: plane.normal, lengthMm: heightMm };
}

/**
 * Whether the swept face's outward normal is the surface's own. A cylinder's normal always points away from its axis, so
 * an arc that bulges outward (it turns counter-clockwise with the material on its left) agrees with it and an arc that
 * cuts inward does not. The plane and extrusion surfaces are built with their normal already pointing outward.
 */
function sideSameSense(segment: ProfileSegment, plane: ProfilePlane): boolean {
  return segment.kind === "arc" ? segment.counterClockwise === isRightHanded(plane) : true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Revolution
// ---------------------------------------------------------------------------------------------------------------------

interface AxisFrame {
  readonly origin: StepVec3;
  readonly direction: StepVec3;
  readonly reference: StepVec3;
  /** Sketch-plane coordinates: the radial and axial unit directions the profile is measured in. */
  readonly radial2: Point2;
  readonly axial2: Point2;
  readonly axisPointMm: Point2;
}

/** The (radius, height) of a sketch point in the axis frame. */
function axisCoordinates(frame: AxisFrame, point: Point2): Point2 {
  const dx = point[0] - frame.axisPointMm[0];
  const dy = point[1] - frame.axisPointMm[1];
  return [dx * frame.radial2[0] + dy * frame.radial2[1], dx * frame.axial2[0] + dy * frame.axial2[1]];
}

export function revolvedSolid(request: RevolveRequest): BuildOutcome {
  const total = request.totalAngleDeg;
  if (!(total > 0.001)) return { ok: false, reason: "The revolve angle is zero, so there is no solid to describe." };
  if (total > 360.001) return { ok: false, reason: "A revolve cannot turn more than 360 degrees." };
  const axisLength = Math.hypot(request.axisDirection[0], request.axisDirection[1]);
  if (!(axisLength > FLAT_MM)) return { ok: false, reason: "The revolve axis has no direction." };
  const axial2: Point2 = [request.axisDirection[0] / axisLength, request.axisDirection[1] / axisLength];
  if (request.outer.segments.length === 0) return { ok: false, reason: "A profile loop has no segments." };
  for (const hole of request.holes) if (hole.segments.length === 0) return { ok: false, reason: "A profile loop has no segments." };

  // The radial direction points at the side of the axis the profile is on; a profile on both sides would sweep through itself.
  const sideProbe: Point2 = [-axial2[1], axial2[0]];
  const probe: AxisFrame = { origin: [0, 0, 0], direction: [0, 0, 1], reference: [1, 0, 0], radial2: sideProbe, axial2, axisPointMm: request.axisPointMm };
  const radii = [request.outer, ...request.holes].flatMap((loop) => loop.segments.flatMap((segment) => sampleSegment(segment, 8).map((point) => axisCoordinates(probe, point)[0])));
  const smallest = Math.min(...radii);
  const largest = Math.max(...radii);
  if (largest > ON_AXIS_MM && smallest < -ON_AXIS_MM) return { ok: false, reason: "The profile lies on both sides of the revolve axis, so the revolve would pass through itself." };
  const radial2: Point2 = smallest < -ON_AXIS_MM ? [axial2[1], -axial2[0]] : sideProbe;

  // A counter-clockwise loop in sketch coordinates reads as clockwise in (radius, height) when that pair is left-handed
  // against the sketch axes, and every winding below is worked out in (radius, height).
  const handed = radial2[0] * axial2[1] - radial2[1] * axial2[0] > 0;
  const loops = [orientedLoop(request.outer, handed), ...request.holes.map((hole) => orientedLoop(hole, !handed))];
  const plane = request.plane;
  const direction3 = normalize(add(scale(plane.uAxis, axial2[0]), scale(plane.vAxis, axial2[1])));
  const reference3 = normalize(add(scale(plane.uAxis, radial2[0]), scale(plane.vAxis, radial2[1])));
  if (direction3 === undefined || reference3 === undefined) return { ok: false, reason: "The revolve axis could not be placed in the model." };
  const frame: AxisFrame = {
    origin: add(plane.originMm, add(scale(plane.uAxis, request.axisPointMm[0]), scale(plane.vAxis, request.axisPointMm[1]))),
    direction: direction3,
    reference: reference3,
    radial2,
    axial2,
    axisPointMm: request.axisPointMm
  };
  // The turning direction must be right-handed about the axis so that an increasing angle and the (radius, height)
  // winding agree; the tangential direction below is what every loop's winding was worked out from.
  const tangential = cross(frame.direction, frame.reference);
  if (!(length3(tangential) > 0.5)) return { ok: false, reason: "The revolve axis is not perpendicular to the profile's radial direction." };

  const spans = Math.max(1, Math.ceil(total / 180 - 1e-9));
  const startRad = (request.startAngleDeg * Math.PI) / 180;
  const stations: number[] = [];
  for (let index = 0; index <= spans; index += 1) stations.push(startRad + ((total * Math.PI) / 180) * (index / spans));
  const closed = Math.abs(total - 360) < 1e-6;

  const builder = new ShellBuilder();
  const point3 = (point: Point2): StepVec3 => add(plane.originMm, add(scale(plane.uAxis, point[0]), scale(plane.vAxis, point[1])));
  const turn = (point: StepVec3, angle: number): StepVec3 => rotateAboutFrame(point, frame, angle);
  const capBounds: StepLoop[][] = stations.map(() => []);
  // A segment lying on the axis traces the same curve at every station, so its edge is made once and shared.
  const onAxisEdges = new Map<string, number>();

  for (const loop of loops) {
    const nodes = loop.segments.map((segment) => segment.start);
    const nodeRadii = nodes.map((node) => axisCoordinates(frame, node)[0]);
    // A point on the axis stays put, so every station shares one vertex there and the circle it would trace vanishes.
    const vertices = stations.map((angle) => nodes.map((node, index) => builder.vertex(nodeRadii[index]! <= ON_AXIS_MM ? point3(node) : turn(point3(node), angle))));
    const circles = stations.slice(0, spans).map((angle, span) => nodes.map((node, index) => {
      if (nodeRadii[index]! <= ON_AXIS_MM) return undefined;
      const here = turn(point3(node), angle);
      const center = add(frame.origin, scale(frame.direction, dot(subtract(here, frame.origin), frame.direction)));
      const refDirection = normalize(subtract(here, center)) ?? frame.reference;
      return builder.edge(vertices[span]![index]!, vertices[span + 1]![index]!, { kind: "circle", placement: { origin: center, axis: frame.direction, refDirection }, radiusMm: nodeRadii[index]! });
    }));
    const onAxisSegments = loop.segments.map((segment) => segment.kind === "line" && Math.abs(axisCoordinates(frame, segment.start)[0]) <= ON_AXIS_MM && Math.abs(axisCoordinates(frame, segment.end)[0]) <= ON_AXIS_MM);
    const profileEdges = stations.map((angle, station) => loop.segments.map((segment, index) => {
      const next = (index + 1) % loop.segments.length;
      const key = `${loopKeyOf(loop)}:${index}`;
      if (onAxisSegments[index] === true && station > 0) return onAxisEdges.get(key)!;
      const edge = builder.edge(vertices[station]![index]!, vertices[station]![next]!, turnedCurve(segmentCurve(segment, plane, 0), frame, angle));
      if (onAxisSegments[index] === true) onAxisEdges.set(key, edge);
      return edge;
    }));

    loop.segments.forEach((segment, index) => {
      const next = (index + 1) % loop.segments.length;
      const start = axisCoordinates(frame, segment.start);
      const end = axisCoordinates(frame, segment.end);
      const surface = revolvedSurface(segment, start, end, frame, plane);
      if (surface === undefined) return;
      for (let span = 0; span < spans; span += 1) {
        const edges: StepOrientedEdge[] = [];
        const circleStart = circles[span]![index];
        const circleEnd = circles[span]![next];
        if (circleStart !== undefined) edges.push({ edge: circleStart, forward: true });
        edges.push({ edge: profileEdges[span + 1]![index]!, forward: true });
        if (circleEnd !== undefined) edges.push({ edge: circleEnd, forward: false });
        edges.push({ edge: profileEdges[span]![index]!, forward: false });
        if (edges.length < 2) continue;
        builder.face({ surface: surface.surface, sameSense: surface.sameSense, outer: loopOf(edges), inner: [], role: `revolved.${surface.surface.kind}.${index}.${span}` });
      }
    });

    if (!closed) {
      capBounds[0]!.push(loopOf(loop.segments.map((_, index) => ({ edge: profileEdges[0]![index]!, forward: true }))));
      capBounds[spans]!.push(loopOf(loop.segments.map((_, index) => ({ edge: profileEdges[spans]![loop.segments.length - 1 - index]!, forward: false }))));
    }
  }

  if (!closed) {
    for (const [station, bounds] of [[0, capBounds[0]!], [spans, capBounds[spans]!]] as const) {
      if (bounds.length === 0) continue;
      const angle = stations[station]!;
      // The first cut faces backwards along the turn and the last one forwards, so each faces out of the solid.
      const normalDirection = normalize(turnDirection(tangential, frame, angle)) ?? tangential;
      const axis = station === 0 ? scale(normalDirection, -1) : normalDirection;
      builder.face({
        surface: { kind: "plane", placement: { origin: frame.origin, axis, refDirection: turnDirection(frame.reference, frame, angle) } },
        sameSense: true,
        outer: bounds[0]!,
        inner: bounds.slice(1),
        role: station === 0 ? "revolve.start-face" : "revolve.end-face"
      });
    }
  }
  if (builder.faces.length === 0) return { ok: false, reason: "Every face of the revolve collapsed onto the axis." };
  return { ok: true, solid: builder.solid(request.name) };
}

function loopKeyOf(loop: ProfileLoop): string {
  const first = loop.segments[0];
  return first === undefined ? "empty" : `${loop.segments.length}@${first.start[0]},${first.start[1]}`;
}

function rotateAboutFrame(point: StepVec3, frame: AxisFrame, angle: number): StepVec3 {
  const offset = subtract(point, frame.origin);
  const along = scale(frame.direction, dot(offset, frame.direction));
  const radial = subtract(offset, along);
  const tangential = cross(frame.direction, radial);
  return add(frame.origin, add(along, add(scale(radial, Math.cos(angle)), scale(tangential, Math.sin(angle)))));
}

function turnDirection(direction: StepVec3, frame: AxisFrame, angle: number): StepVec3 {
  const along = scale(frame.direction, dot(direction, frame.direction));
  const radial = subtract(direction, along);
  const tangential = cross(frame.direction, radial);
  return add(along, add(scale(radial, Math.cos(angle)), scale(tangential, Math.sin(angle))));
}

function turnedCurve(curve: StepCurve, frame: AxisFrame, angle: number): StepCurve {
  if (Math.abs(angle) < 1e-12) return curve;
  switch (curve.kind) {
    case "line":
      return { kind: "line", origin: rotateAboutFrame(curve.origin, frame, angle), direction: turnDirection(curve.direction, frame, angle) };
    case "circle":
      return { kind: "circle", placement: turnedPlacement(curve.placement, frame, angle), radiusMm: curve.radiusMm };
    case "ellipse":
      return { kind: "ellipse", placement: turnedPlacement(curve.placement, frame, angle), semiAxis1Mm: curve.semiAxis1Mm, semiAxis2Mm: curve.semiAxis2Mm };
    case "bspline":
      return { ...curve, controls: curve.controls.map((control) => rotateAboutFrame(control, frame, angle)) };
  }
}

function turnedPlacement(placement: StepPlacement, frame: AxisFrame, angle: number): StepPlacement {
  return {
    origin: rotateAboutFrame(placement.origin, frame, angle),
    axis: turnDirection(placement.axis, frame, angle),
    refDirection: turnDirection(placement.refDirection, frame, angle)
  };
}

/**
 * The surface one profile segment sweeps, and whether its own normal faces out of the solid. `start` and `end` are the
 * segment's ends in (radius, height). Undefined means the swept face has no area, which happens when the segment lies on
 * the axis; the shell stays closed without it because the circles at its ends have collapsed too.
 */
function revolvedSurface(segment: ProfileSegment, start: Point2, end: Point2, frame: AxisFrame, plane: ProfilePlane): { readonly surface: StepSurface; readonly sameSense: boolean } | undefined {
  const axisPointAt = (height: number): StepVec3 => add(frame.origin, scale(frame.direction, height));
  const placementAt = (height: number, flipped = false): StepPlacement => ({
    origin: axisPointAt(height),
    axis: flipped ? scale(frame.direction, -1) : frame.direction,
    refDirection: frame.reference
  });
  if (segment.kind === "line") {
    const deltaRadius = end[0] - start[0];
    const deltaHeight = end[1] - start[1];
    if (Math.abs(deltaRadius) <= ON_AXIS_MM && Math.abs(deltaHeight) <= ON_AXIS_MM) return undefined;
    if (Math.abs(deltaRadius) <= ON_AXIS_MM) {
      if (start[0] <= ON_AXIS_MM) return undefined;
      return { surface: { kind: "cylinder", placement: placementAt(0), radiusMm: start[0] }, sameSense: deltaHeight > 0 };
    }
    if (Math.abs(deltaHeight) <= ON_AXIS_MM) {
      // A radial segment sweeps a flat annulus; the plane is written with its normal already facing out of the solid.
      return { surface: { kind: "plane", placement: placementAt(start[1], deltaRadius > 0) }, sameSense: true };
    }
    const slope = deltaRadius / deltaHeight;
    const smallerAtStart = deltaRadius > 0;
    const smallRadius = smallerAtStart ? start[0] : end[0];
    const smallHeight = smallerAtStart ? start[1] : end[1];
    // ISO 10303-42 wants a half-angle between zero and a right angle, so the cone's axis points the way its radius grows
    // and its placement sits at the end with the smaller radius.
    const axisTowardsGrowth = slope > 0;
    return {
      surface: {
        kind: "cone",
        placement: { origin: axisPointAt(smallHeight), axis: axisTowardsGrowth ? frame.direction : scale(frame.direction, -1), refDirection: frame.reference },
        radiusMm: smallRadius,
        semiAngleRad: Math.atan(Math.abs(slope))
      },
      sameSense: deltaHeight > 0
    };
  }
  if (segment.kind === "arc") {
    const center = axisCoordinates(frame, segment.center);
    const counterClockwise = arcTurnsCounterClockwise(segment, frame);
    if (Math.abs(center[0]) <= ON_AXIS_MM) {
      return { surface: { kind: "sphere", placement: placementAt(center[1]), radiusMm: segment.radiusMm }, sameSense: counterClockwise };
    }
    if (center[0] > segment.radiusMm + ON_AXIS_MM) {
      return { surface: { kind: "torus", placement: placementAt(center[1]), majorRadiusMm: center[0], minorRadiusMm: segment.radiusMm }, sameSense: counterClockwise };
    }
    // A tube wider than its ring is not a valid toroidal surface; the same shape as a surface of revolution is exact too.
    return { surface: { kind: "revolution", curve: segmentCurve(segment, plane, 0), axisOrigin: frame.origin, axisDirection: frame.direction }, sameSense: true };
  }
  return { surface: { kind: "revolution", curve: segmentCurve(segment, plane, 0), axisOrigin: frame.origin, axisDirection: frame.direction }, sameSense: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// Triangles as planar faces
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A closed triangle mesh written as a B-rep of planar faces, one per triangle, with every edge shared by its two
 * triangles. The shape is the same tessellation, not an exact surface, so a caller must keep saying that it is
 * approximated; what this buys is a file that every B-rep processor reads, where an AP242 tessellated shape may not be.
 */
export function facetedSolidFromMesh(name: string, positionsMm: readonly number[], indices: readonly number[]): BuildOutcome {
  const builder = new ShellBuilder();
  const vertexOf = new Map<number, number>();
  const pointAt = (index: number): StepVec3 => [positionsMm[index * 3] ?? 0, positionsMm[index * 3 + 1] ?? 0, positionsMm[index * 3 + 2] ?? 0];
  const vertex = (index: number): number => {
    const existing = vertexOf.get(index);
    if (existing !== undefined) return existing;
    const made = builder.vertex(pointAt(index));
    vertexOf.set(index, made);
    return made;
  };
  const edgeOf = new Map<string, { readonly edge: number; readonly from: number }>();
  const edge = (from: number, to: number): StepOrientedEdge => {
    const key = from < to ? `${from}:${to}` : `${to}:${from}`;
    const existing = edgeOf.get(key);
    if (existing !== undefined) return { edge: existing.edge, forward: existing.from === from };
    const direction = normalize(subtract(builder.vertices[to]!, builder.vertices[from]!)) ?? [0, 0, 1];
    const made = builder.edge(from, to, { kind: "line", origin: builder.vertices[from]!, direction });
    edgeOf.set(key, { edge: made, from });
    return { edge: made, forward: true };
  };
  let skipped = 0;
  for (let triangle = 0; triangle + 2 < indices.length; triangle += 3) {
    const corners = [indices[triangle]!, indices[triangle + 1]!, indices[triangle + 2]!];
    const points = corners.map((corner) => pointAt(corner));
    const normal = normalize(cross(subtract(points[1]!, points[0]!), subtract(points[2]!, points[0]!)));
    if (normal === undefined) { skipped += 1; continue; }
    const vertices = corners.map((corner) => vertex(corner));
    if (vertices[0] === vertices[1] || vertices[1] === vertices[2] || vertices[0] === vertices[2]) { skipped += 1; continue; }
    const tangent = normalize(subtract(points[1]!, points[0]!)) ?? [1, 0, 0];
    builder.face({
      surface: { kind: "plane", placement: { origin: points[0]!, axis: normal, refDirection: tangent } },
      sameSense: true,
      outer: loopOf([edge(vertices[0]!, vertices[1]!), edge(vertices[1]!, vertices[2]!), edge(vertices[2]!, vertices[0]!)]),
      inner: [],
      role: `facet.${triangle / 3}`
    });
  }
  if (builder.faces.length === 0) return { ok: false, reason: `The mesh has no triangle with any area (${skipped} were skipped as degenerate).` };
  return { ok: true, solid: builder.solid(name) };
}

/** Whether an arc turns counter-clockwise in the axis frame's (radius, height) plane as it runs from its start to its end. */
function arcTurnsCounterClockwise(segment: Extract<ProfileSegment, { kind: "arc" }>, frame: AxisFrame): boolean {
  const samples = sampleSegment(segment, 8).map((point) => axisCoordinates(frame, point));
  const center = axisCoordinates(frame, segment.center);
  let turned = 0;
  for (let index = 0; index + 1 < samples.length; index += 1) {
    const here = samples[index]!;
    const next = samples[index + 1]!;
    const before = Math.atan2(here[1] - center[1], here[0] - center[0]);
    const after = Math.atan2(next[1] - center[1], next[0] - center[0]);
    let step = after - before;
    while (step > Math.PI) step -= Math.PI * 2;
    while (step < -Math.PI) step += Math.PI * 2;
    turned += step;
  }
  return turned > 0;
}
