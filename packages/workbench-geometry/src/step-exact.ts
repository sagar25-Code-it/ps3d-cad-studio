import {
  circleLoop,
  ellipseLoop,
  polygonLoop,
  prismaticSolid,
  revolvedSolid,
  type ProfileLoop,
  type ProfilePlane,
  type ProfileSegment
} from "../../exchange-3d/src/step-build.js";
import type { StepPlacement, StepSolid, StepVec3 } from "../../exchange-3d/src/step-geometry.js";
import { conicPointAt, conicShapeOf, conicSubArc, conicVelocityAt, conicWeight, sampleConic, type ConicShape } from "../../workbench-core/src/conic-curve.js";
import { isPeriodicSpline, splineDerivativesAt, splineSpanHermite } from "../../workbench-core/src/spline-curvature.js";
import type { AssemblyIntent, ComponentInstance, GeneralSolidBody, PartIntent, PartPreviewBody, SketchEntity, Vec2, Vec3 } from "../../workbench-core/src/types.js";
import { arcCircle } from "../../workbench-sketch/src/curve-sampling.js";
import type { SketchProfile, SketchProfileBoundary, SketchProfileSegment } from "../../workbench-sketch/src/index.js";
import { buildAssemblyPreview } from "./assembly.js";
import { previewBodyMeshMm } from "./part.js";

/**
 * Turns what the workspace holds into the neutral exact-shape model the STEP writer takes. The rule everywhere here is
 * that a solid is written as exact faces only when whatever made it says what those faces are; a body whose shape is
 * only known as triangles is handed over as triangles, with the reason in plain words, and the writer and the app both
 * repeat that reason so nobody is told a mesh is a surface.
 */

/** One exact solid, or the reason there is none. */
export type ExactOutcome = { readonly solid: StepSolid } | { readonly reason: string };

export interface MeshData {
  readonly positionsMm: readonly number[];
  readonly indices: readonly number[];
}

const RADIANS_PER_DEGREE = Math.PI / 180;
/** Two sketch points closer than this are one point. */
const SAME_POINT_MM = 1e-7;
/** A region's outline may sit this far from the curve it was traced from (gaps the sketch closes), and no further. */
const ON_CURVE_MM = 0.02;

/**
 * The same intrinsic XYZ Euler matrix the preview renderer uses, written out here rather than shared from assembly.ts
 * so the exported shape of that file does not change: a body has to reach the file where the viewport shows it.
 */
function previewRotation(rotationDeg: Vec3): readonly (readonly [number, number, number])[] {
  const [x, y, z] = [rotationDeg[0] * RADIANS_PER_DEGREE, rotationDeg[1] * RADIANS_PER_DEGREE, rotationDeg[2] * RADIANS_PER_DEGREE];
  const a = Math.cos(x);
  const b = Math.sin(x);
  const c = Math.cos(y);
  const d = Math.sin(y);
  const e = Math.cos(z);
  const f = Math.sin(z);
  return [
    [c * e, -c * f, d],
    [a * f + b * e * d, a * e - b * f * d, -b * c],
    [b * f - a * e * d, b * e + a * f * d, a * c]
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Analytic primitives: preview bodies, the template plate and assembly components
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The exact solid of one analytic preview body, or the reason there is none. Every primitive here is written through
 * the two general builders: a straight extrusion of its cross-section, or a profile turned about its own Z axis. The
 * options follow the order the preview mesher reads them in, so what is written is what the viewport shows.
 */
export function exactSolidOfPreviewBody(body: PartPreviewBody): ExactOutcome {
  const refusal = unsupportedPreviewFeature(body);
  if (refusal !== undefined) return { reason: refusal };
  const [sizeX, sizeY, sizeZ] = body.sizeMm;
  const frame = placedFrame(body.translationMm, body.rotationDeg);
  const bore = body.boreDiameterMm !== undefined && body.boreDiameterMm > 0 ? [circleLoop([0, 0], body.boreDiameterMm / 2)] : [];
  switch (body.shape) {
    case "block":
      return extruded(body.name, frame, rectangle(sizeX, sizeY), bore, sizeZ);
    case "cylinder":
      return extruded(body.name, frame, circleLoop([0, 0], sizeX / 2), bore, sizeZ);
    case "prism":
      return extruded(body.name, frame, regularPolygon(sizeX / 2, body.primitiveParams?.sides ?? 6, 0), [], sizeZ);
    case "tube": {
      // A tube holds its outer diameter, inner diameter and height.
      if (!(sizeY > 0 && sizeY < sizeX)) return { reason: "the tube's inner diameter is not inside its outer diameter" };
      return extruded(body.name, frame, circleLoop([0, 0], sizeX / 2), [circleLoop([0, 0], sizeY / 2)], sizeZ);
    }
    case "cone":
      return turnedCone(body.name, frame, sizeX / 2, sizeY / 2, sizeZ);
    case "sphere":
      return turnedSphere(body.name, frame, sizeX / 2);
    case "torus":
      // A preview torus holds the diameter of the circle its tube runs along in X, and the tube's own diameter in Z.
      return turnedTorus(body.name, frame, sizeX / 2, sizeZ / 2);
    case "ellipsoid": {
      if (Math.abs(sizeX - sizeY) > 1e-9) return { reason: "an ellipsoid whose two base diameters differ is not a surface of revolution" };
      const radial = sizeX / 2;
      const axial = sizeZ / 2;
      return turned(body.name, frame, {
        segments: [
          { kind: "ellipse", center: [0, 0], majorRadiusMm: radial, minorRadiusMm: axial, rotationDeg: 0, start: [0, -axial], end: [0, axial], counterClockwise: true },
          { kind: "line", start: [0, axial], end: [0, -axial] }
        ]
      }, 360);
    }
    case "revolved": {
      // A revolved preview body holds its outer diameter, inner diameter and height, and sweeps from its own +X axis.
      const outer = sizeX / 2;
      const inner = sizeY / 2;
      if (!(inner > 0 && inner < outer)) return { reason: "the revolved body's inner diameter is not inside its outer diameter" };
      const half = sizeZ / 2;
      return turned(body.name, frame, polygonLoop([[inner, -half], [outer, -half], [outer, half], [inner, half]]), body.revolveAngleDeg ?? 360);
    }
    default:
      return { reason: `a ${body.shape} body has no exact surface description` };
  }
}

/** The preview options this writer has no exact face for; each is named so the message can say which one stopped it. */
function unsupportedPreviewFeature(body: PartPreviewBody): string | undefined {
  if (body.shape === "spiral" || body.shape === "wedge") return `a ${body.shape} body has no exact surface description`;
  if (body.edgeTreatment !== undefined) return `the ${body.edgeTreatment.kind} on its vertical edges is not rebuilt as exact faces`;
  if (body.draftAngleDeg !== undefined && Math.abs(body.draftAngleDeg) > 1e-9) return "its draft is not rebuilt as exact faces";
  if (body.shellThicknessMm !== undefined && (body.shape === "block" || body.shape === "cylinder")) return "its open-top shell is not rebuilt as exact faces";
  return undefined;
}

/** The centred-bore template plate, which the part view shows unless the design turned it off. */
export function templatePlateSolid(part: Pick<PartIntent, "name" | "widthMm" | "heightMm" | "thicknessMm" | "holeDiameterMm">): ExactOutcome {
  const holes = part.holeDiameterMm > 0 ? [circleLoop([0, 0], part.holeDiameterMm / 2)] : [];
  return extruded(part.name, placedFrame([0, 0, 0], [0, 0, 0]), rectangle(part.widthMm, part.heightMm), holes, part.thicknessMm);
}

/**
 * One assembly component about its own origin; the assembly in the file places it. A component that is not an analytic
 * shape is returned as the triangles the assembly view draws.
 */
export function solidOfComponent(component: ComponentInstance, assembly: AssemblyIntent): StepSolid {
  const exact = exactSolidOfComponent(component);
  return "solid" in exact ? exact.solid : tessellatedSolidOf(component.name, componentMesh(component, assembly), exact.reason);
}

function exactSolidOfComponent(component: ComponentInstance): ExactOutcome {
  const [sizeX, sizeY, sizeZ] = component.sizeMm;
  const frame = placedFrame([0, 0, 0], [0, 0, 0]);
  switch (component.shape) {
    case "plate":
    case "box":
      return extruded(component.name, frame, rectangle(sizeX, sizeY), [], sizeZ);
    case "cylinder":
    case "spacer":
    case "pin":
    case "cap":
      return extruded(component.name, frame, circleLoop([0, 0], sizeX / 2), [], sizeZ);
    case "hex-prism":
      // The viewport's six-sided cylinder has its first corner pointing along -Y.
      return extruded(component.name, frame, regularPolygon(sizeX / 2, 6, -90), [], sizeZ);
    case "cone":
      return turnedCone(component.name, frame, sizeX / 2, sizeY / 2, sizeZ);
    case "sphere":
      return turnedSphere(component.name, frame, sizeX / 2);
    case "ring": {
      const inner = sizeY / 2;
      const outer = Math.max(inner * 1.06, sizeX / 2);
      return extruded(component.name, frame, circleLoop([0, 0], outer), inner > 0 ? [circleLoop([0, 0], inner)] : [], sizeZ);
    }
    case "torus": {
      const tube = sizeY / 2;
      return turnedTorus(component.name, frame, Math.max(tube * 1.1, (sizeX - sizeY) / 2), tube);
    }
    case "gear":
      return { reason: "a gear component is a drawn approximation of its teeth, not an involute surface" };
    default:
      return { reason: "the component holds a snapshot mesh of a part, not its features" };
  }
}

/** The triangles the assembly view draws for a component, about the component's own origin. */
function componentMesh(component: ComponentInstance, assembly: AssemblyIntent): MeshData {
  if (component.shape === "mesh" && component.mesh !== undefined) return { positionsMm: component.mesh.positionsMm, indices: component.mesh.indices };
  const alone: AssemblyIntent = { ...assembly, explodeMm: 0, components: [{ ...component, visible: true, translationMm: [0, 0, 0], rotationDeg: [0, 0, 0] }] };
  const primitive = buildAssemblyPreview(alone).primitives.find((candidate) => candidate.id === component.id);
  return primitive !== undefined && primitive.kind === "mesh" ? { positionsMm: primitive.positionsMm, indices: primitive.indices } : { positionsMm: [], indices: [] };
}

function rectangle(widthMm: number, depthMm: number): ProfileLoop {
  return polygonLoop([[-widthMm / 2, -depthMm / 2], [widthMm / 2, -depthMm / 2], [widthMm / 2, depthMm / 2], [-widthMm / 2, depthMm / 2]]);
}

function regularPolygon(radiusMm: number, sides: number, firstCornerDeg: number): ProfileLoop {
  const corners: Vec2[] = [];
  for (let index = 0; index < sides; index += 1) {
    const angle = firstCornerDeg * RADIANS_PER_DEGREE + (index / sides) * Math.PI * 2;
    corners.push([radiusMm * Math.cos(angle), radiusMm * Math.sin(angle)]);
  }
  return polygonLoop(corners);
}

/** A body's own axes, turned and moved the way the body is. */
interface Frame {
  readonly origin: StepVec3;
  readonly x: StepVec3;
  readonly y: StepVec3;
  readonly z: StepVec3;
}

function placedFrame(translationMm: Vec3, rotationDeg: Vec3): Frame {
  const matrix = previewRotation(rotationDeg);
  const column = (index: 0 | 1 | 2): StepVec3 => [matrix[0]![index]!, matrix[1]![index]!, matrix[2]![index]!];
  return { origin: [translationMm[0], translationMm[1], translationMm[2]], x: column(0), y: column(1), z: column(2) };
}

/** A cross-section in the frame's X and Y, extruded so that it is centred on the frame's origin along Z. */
function extruded(name: string, frame: Frame, outer: ProfileLoop, holes: readonly ProfileLoop[], heightMm: number): ExactOutcome {
  const half = heightMm / 2;
  const plane: ProfilePlane = {
    originMm: [frame.origin[0] - frame.z[0] * half, frame.origin[1] - frame.z[1] * half, frame.origin[2] - frame.z[2] * half],
    uAxis: frame.x,
    vAxis: frame.y,
    normal: frame.z
  };
  const outcome = prismaticSolid({ name, plane, outer, holes, heightMm });
  return outcome.ok ? { solid: outcome.solid } : { reason: outcome.reason };
}

/** A profile in (radius, height), turned about the frame's Z axis starting from its X axis. */
function turned(name: string, frame: Frame, outer: ProfileLoop, sweepDeg: number): ExactOutcome {
  const plane: ProfilePlane = { originMm: frame.origin, uAxis: frame.x, vAxis: frame.z, normal: [-frame.y[0], -frame.y[1], -frame.y[2]] };
  const outcome = revolvedSolid({ name, plane, outer, holes: [], axisPointMm: [0, 0], axisDirection: [0, 1], startAngleDeg: 0, totalAngleDeg: sweepDeg });
  return outcome.ok ? { solid: outcome.solid } : { reason: outcome.reason };
}

function turnedCone(name: string, frame: Frame, baseRadius: number, topRadius: number, heightMm: number): ExactOutcome {
  const half = heightMm / 2;
  const corners: Vec2[] = topRadius <= 0
    ? [[0, -half], [baseRadius, -half], [0, half]]
    : [[0, -half], [baseRadius, -half], [topRadius, half], [0, half]];
  return turned(name, frame, polygonLoop(corners), 360);
}

function turnedSphere(name: string, frame: Frame, radius: number): ExactOutcome {
  return turned(name, frame, {
    segments: [
      { kind: "arc", center: [0, 0], radiusMm: radius, start: [0, -radius], end: [0, radius], counterClockwise: true },
      { kind: "line", start: [0, radius], end: [0, -radius] }
    ]
  }, 360);
}

function turnedTorus(name: string, frame: Frame, ringRadius: number, tubeRadius: number): ExactOutcome {
  if (!(tubeRadius > 0 && ringRadius > tubeRadius)) return { reason: "the torus ring is not wider than its tube, which has no toroidal surface" };
  return turned(name, frame, circleLoop([ringRadius, 0], tubeRadius), 360);
}

// ---------------------------------------------------------------------------------------------------------------------
// Sketch profiles
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The exact loop of one sketch region's boundary, or the reason the boundary cannot be named exactly. A curve loop is
 * rebuilt from the entities it was detected on, because the detector stores curves as sampled points and writing those
 * points as straight faces would turn a hole into a many-sided well without saying so.
 */
export function exactLoopOfBoundary(
  boundary: SketchProfileBoundary,
  entities: ReadonlyMap<string, SketchEntity>
): ProfileLoop | { readonly reason: string } {
  switch (boundary.kind) {
    case "rectangle": {
      const half: Vec2 = [boundary.widthMm / 2, boundary.heightMm / 2];
      const turn = boundary.rotationDeg * RADIANS_PER_DEGREE;
      const [cosine, sine] = [Math.cos(turn), Math.sin(turn)];
      const corner = (x: number, y: number): Vec2 => [
        boundary.center[0] + x * cosine - y * sine,
        boundary.center[1] + x * sine + y * cosine
      ];
      return polygonLoop([corner(-half[0], -half[1]), corner(half[0], -half[1]), corner(half[0], half[1]), corner(-half[0], half[1])]);
    }
    case "circle":
      return circleLoop(boundary.center, boundary.radiusMm);
    case "ellipse":
      return ellipseLoop(boundary.center, boundary.majorRadiusMm, boundary.minorRadiusMm, boundary.rotationDeg);
    case "line-loop":
      return boundary.points.length >= 3 ? polygonLoop(boundary.points) : { reason: "the region's outline has fewer than three corners" };
    case "curve-loop":
      return curveLoop(boundary.points, boundary.segments, entities);
  }
}

/** Rebuilds a detected curve loop from its entities, so an arc is written as an arc and a spline as a spline. */
function curveLoop(
  points: readonly Vec2[],
  segments: readonly SketchProfileSegment[],
  entities: ReadonlyMap<string, SketchEntity>
): ProfileLoop | { readonly reason: string } {
  const rebuilt: ProfileSegment[] = [];
  let cursor = 0;
  for (const segment of segments) {
    const at = (offset: number): Vec2 | undefined => points[(cursor + offset) % points.length];
    const half = Math.floor(segment.edgeCount / 2);
    const start = at(0);
    const next = at(1);
    const middle = at(half);
    const afterMiddle = at(half + 1);
    const end = at(segment.edgeCount);
    if (start === undefined || next === undefined || middle === undefined || afterMiddle === undefined || end === undefined) return { reason: "the region's outline and its entities do not line up" };
    cursor += segment.edgeCount;
    if (segment.kind === "line") {
      rebuilt.push({ kind: "line", start, end });
      continue;
    }
    const entity = entities.get(segment.entityId);
    if (entity === undefined) return { reason: "a curve of the region is no longer in its sketch" };
    // A piece that closes on itself is written as two halves, so that no edge starts and ends at one vertex.
    const stretches: readonly (readonly [Vec2, Vec2, Vec2])[] = distance(start, end) <= SAME_POINT_MM
      ? [[start, next, middle], [middle, afterMiddle, end]]
      : [[start, next, end]];
    for (const [from, towards, to] of stretches) {
      const made = curvePiece(entity, from, towards, to);
      if ("reason" in made) return made;
      rebuilt.push(made);
    }
  }
  if (rebuilt.length === 0) return { reason: "the region's outline has no segments" };
  return { segments: rebuilt };
}

/** The part of one entity from `start` to `end`, leaving `start` in the direction of `towards`. */
function curvePiece(entity: SketchEntity, start: Vec2, towards: Vec2, end: Vec2): ProfileSegment | { readonly reason: string } {
  switch (entity.kind) {
    case "circle":
      return arcPiece(entity.center, entity.radiusMm, start, towards, end);
    case "arc": {
      const circle = arcCircle(entity.start, entity.mid, entity.end);
      return circle === undefined ? { reason: "an arc of the region is too flat to write as a circle" } : arcPiece(circle.center, circle.radiusMm, start, towards, end);
    }
    case "ellipse":
      // Stretching an ellipse back into its circle keeps which way round a point lies, so the same sign test holds.
      return {
        kind: "ellipse",
        center: entity.center,
        majorRadiusMm: entity.majorRadiusMm,
        minorRadiusMm: entity.minorRadiusMm,
        rotationDeg: entity.rotationDeg,
        start,
        end,
        counterClockwise: turnsLeft(entity.center, start, towards)
      };
    case "conic":
      return conicPiece(conicShapeOf(entity), start, end);
    case "spline":
      return splinePiece(entity.fitPoints, start, towards, end);
    default:
      return { reason: `the region runs along a ${entity.kind}, which is not rebuilt as an exact curve` };
  }
}

function arcPiece(center: Vec2, radiusMm: number, start: Vec2, towards: Vec2, end: Vec2): ProfileSegment {
  return { kind: "arc", center, radiusMm, start, end, counterClockwise: turnsLeft(center, start, towards) };
}

function turnsLeft(center: Vec2, from: Vec2, to: Vec2): boolean {
  return (from[0] - center[0]) * (to[1] - center[1]) - (from[1] - center[1]) * (to[0] - center[0]) > 0;
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** A conic, or a stretch of one, as the rational quadratic B-spline it is exactly. */
function conicPiece(conic: ConicShape, start: Vec2, end: Vec2): ProfileSegment | { readonly reason: string } {
  const from = conicParameterAt(conic, start);
  const to = conicParameterAt(conic, end);
  if (from === undefined || to === undefined || Math.abs(from - to) < 1e-9) return { reason: "part of a conic in the outline could not be located on the curve" };
  // The weight and the apex of a stretch do not depend on which way it is walked.
  const stretch = conicSubArc(conic, Math.min(from, to), Math.max(from, to));
  return {
    kind: "curve",
    start,
    end,
    degree: 2,
    controls: [start, stretch.apex, end],
    knots: [0, 1],
    multiplicities: [3, 3],
    weights: [1, conicWeight(stretch.rho), 1]
  };
}

function conicParameterAt(conic: ConicShape, point: Vec2): number | undefined {
  const { points, params } = sampleConic(conic, 0.01);
  let t = 0;
  let best = Infinity;
  for (let index = 0; index < points.length; index += 1) {
    const gap = distance(points[index]!, point);
    if (gap < best) {
      best = gap;
      t = params[index]!;
    }
  }
  // Newton's method on the distance, from the nearest sample.
  for (let round = 0; round < 20; round += 1) {
    const here = conicPointAt(conic, t);
    const speed = conicVelocityAt(conic, t);
    const squared = speed[0] * speed[0] + speed[1] * speed[1];
    if (squared < 1e-18) break;
    t = Math.min(1, Math.max(0, t - ((here[0] - point[0]) * speed[0] + (here[1] - point[1]) * speed[1]) / squared));
  }
  return distance(conicPointAt(conic, t), point) <= ON_CURVE_MM ? t : undefined;
}

/**
 * A stretch of a fit-point spline as a cubic B-spline. The sketch's spline is a cubic on each span between two fit
 * points, so each span is a Bezier curve exactly; the spans are strung together with a triple knot at each join.
 */
function splinePiece(fit: readonly Vec2[], start: Vec2, towards: Vec2, end: Vec2): ProfileSegment | { readonly reason: string } {
  const missed = { reason: "part of a spline in the outline could not be located on the curve" };
  if (fit.length < 3) return { kind: "line", start, end };
  const spans = fit.length - 1;
  const closed = isPeriodicSpline(fit);
  const from = splineParameterAt(fit, start);
  const to = splineParameterAt(fit, end);
  const near = splineParameterAt(fit, towards);
  if (from === undefined || to === undefined || near === undefined) return missed;
  const wrap = (value: number): number => ((value % spans) + spans) % spans;
  // Which way the outline leaves `start`, and how far it then has to go to reach `end`.
  let step = near - from;
  if (closed) step = wrap(step) <= spans / 2 ? wrap(step) : wrap(step) - spans;
  const forward = step > 0;
  let length = forward ? to - from : from - to;
  if (closed) length = wrap(length) < 1e-9 || spans - wrap(length) < 1e-9 ? spans : wrap(length);
  if (!(length > 1e-9)) return missed;
  const low = forward ? from : closed ? wrap(from - length) : to;
  const pieces = bezierPieces(fit, low, low + length);
  if (pieces.length === 0) return missed;
  const controls: Vec2[] = [...pieces[0]!];
  for (const piece of pieces.slice(1)) controls.push(piece[1], piece[2], piece[3]);
  if (!forward) controls.reverse();
  controls[0] = start;
  controls[controls.length - 1] = end;
  const knots = Array.from({ length: pieces.length + 1 }, (_, index) => index);
  const multiplicities = knots.map((index) => (index === 0 || index === pieces.length ? 4 : 3));
  return { kind: "curve", start, end, degree: 3, controls, knots, multiplicities };
}

type Bezier = readonly [Vec2, Vec2, Vec2, Vec2];

/** The cubic Bezier pieces of a spline from parameter `low` to `high`, where whole numbers are the fit points. */
function bezierPieces(fit: readonly Vec2[], low: number, high: number): readonly Bezier[] {
  const spans = fit.length - 1;
  const pieces: Bezier[] = [];
  for (let index = Math.floor(low + 1e-9); index < high - 1e-9; index += 1) {
    const first = Math.max(0, low - index);
    const last = Math.min(1, high - index);
    if (last - first < 1e-9) continue;
    const { p1, p2, m1, m2 } = splineSpanHermite(fit, ((index % spans) + spans) % spans);
    const whole: Bezier = [
      [p1[0], p1[1]],
      [p1[0] + m1[0] / 3, p1[1] + m1[1] / 3],
      [p2[0] - m2[0] / 3, p2[1] - m2[1] / 3],
      [p2[0], p2[1]]
    ];
    const tail = first > 1e-9 ? splitBezier(whole, first)[1] : whole;
    pieces.push(last < 1 - 1e-9 ? splitBezier(tail, (last - first) / (1 - first))[0] : tail);
  }
  return pieces;
}

/** De Casteljau: the two halves of a cubic Bezier cut at `t`. */
function splitBezier(curve: Bezier, t: number): readonly [Bezier, Bezier] {
  const mix = (a: Vec2, b: Vec2): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const [a, b, c, d] = curve;
  const ab = mix(a, b);
  const bc = mix(b, c);
  const cd = mix(c, d);
  const abc = mix(ab, bc);
  const bcd = mix(bc, cd);
  const cut = mix(abc, bcd);
  return [[a, ab, abc, cut], [cut, bcd, cd, d]];
}

/** The spline parameter at a point (whole numbers are the fit points), or nothing when the point is not on the curve. */
function splineParameterAt(fit: readonly Vec2[], point: Vec2): number | undefined {
  const spans = fit.length - 1;
  let bestSpan = 0;
  let bestS = 0;
  let best = Infinity;
  for (let span = 0; span < spans; span += 1) {
    for (let step = 0; step <= 32; step += 1) {
      const gap = distance(splineDerivativesAt(fit, span, step / 32).point, point);
      if (gap < best) {
        best = gap;
        bestSpan = span;
        bestS = step / 32;
      }
    }
  }
  let s = bestS;
  for (let round = 0; round < 20; round += 1) {
    const { point: here, d1, d2 } = splineDerivativesAt(fit, bestSpan, s);
    const slope = d1[0] * d1[0] + d1[1] * d1[1] + (here[0] - point[0]) * d2[0] + (here[1] - point[1]) * d2[1];
    if (Math.abs(slope) < 1e-18) break;
    s = Math.min(1, Math.max(0, s - ((here[0] - point[0]) * d1[0] + (here[1] - point[1]) * d1[1]) / slope));
  }
  return distance(splineDerivativesAt(fit, bestSpan, s).point, point) <= ON_CURVE_MM ? bestSpan + s : undefined;
}

/** One selected region, its outline and its holes, as the builder's loops, or the reason it has no exact boundary. */
export function exactRegionOf(
  region: { readonly outer: SketchProfile; readonly holes: readonly SketchProfile[] },
  entities: ReadonlyMap<string, SketchEntity>
): { readonly outer: ProfileLoop; readonly holes: readonly ProfileLoop[] } | { readonly reason: string } {
  const outer = exactLoopOfBoundary(region.outer.boundary, entities);
  if ("reason" in outer) return outer;
  const holes: ProfileLoop[] = [];
  for (const hole of region.holes) {
    const loop = exactLoopOfBoundary(hole.boundary, entities);
    if ("reason" in loop) return loop;
    holes.push(loop);
  }
  return { outer, holes };
}

// ---------------------------------------------------------------------------------------------------------------------
// Bodies of a part
// ---------------------------------------------------------------------------------------------------------------------

/** A body whose shape is only known as triangles, handed over as triangles with the reason said plainly. */
export function tessellatedSolidOf(name: string, mesh: MeshData, reason: string): StepSolid {
  return { kind: "tessellated", name, positionsMm: mesh.positionsMm, indices: mesh.indices, reason };
}

/** The exact solids of a mesh body, worked out from whatever made it, or the reason there are none. */
export type ExactOfGeneralBody = (body: GeneralSolidBody) => { readonly solids: readonly StepSolid[] } | { readonly reason: string };

/** What a part shows, as solids: the template plate, the analytic bodies and the mesh bodies, each exact or tessellated. */
export function solidsOfPart(part: PartIntent, exactOfGeneralBody: ExactOfGeneralBody): readonly StepSolid[] {
  const solids: StepSolid[] = [];
  if (part.templateVisible !== false) {
    const plate = templatePlateSolid(part);
    if ("solid" in plate) solids.push(plate.solid);
  }
  for (const body of part.previewBodies ?? []) {
    if (!body.visible) continue;
    const exact = exactSolidOfPreviewBody(body);
    solids.push("solid" in exact ? exact.solid : tessellatedSolidOf(body.name, previewBodyMeshMm(body), exact.reason));
  }
  for (const body of part.generalBodies ?? []) {
    if (!body.visible) continue;
    const exact = exactOfGeneralBody(body);
    if ("solids" in exact) solids.push(...exact.solids);
    else solids.push(tessellatedSolidOf(body.name, body, exact.reason));
  }
  return solids;
}

/** The placement of one assembly component, in the same frame the preview renderer places it. */
export function placementOfComponent(component: Pick<ComponentInstance, "translationMm" | "rotationDeg">): StepPlacement {
  const frame = placedFrame(component.translationMm, component.rotationDeg);
  return { origin: frame.origin, axis: frame.z, refDirection: frame.x };
}
