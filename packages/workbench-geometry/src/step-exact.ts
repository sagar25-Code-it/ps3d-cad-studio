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
import type { StepAssembly, StepModel, StepPart, StepPlacement, StepSolid, StepUnit, StepVec3 } from "../../exchange-3d/src/step-geometry.js";
import { datumAxesOf } from "../../workbench-core/src/plane-convention.js";
import type { ComponentInstance, GeneralSolidBody, PartPreviewBody, SketchEntity, Vec2, Vec3, WorkbenchSketch } from "../../workbench-core/src/types.js";
import type { SketchProfile, SketchProfileBoundary, SketchProfileSegment } from "../../workbench-sketch/src/index.js";

/**
 * Turns what the workspace holds into the neutral exact-shape model the STEP writer takes. The rule everywhere here is
 * that a solid is written as exact faces only when the feature that made it says what those faces are; a body whose
 * shape is only known as triangles is handed over as triangles, with the reason in plain words, and the writer and the
 * app both repeat that reason so nobody is told a mesh is a surface.
 */

/** What one body became, so the caller can tell the user how much of the file is exact. */
export interface ExactBodyOutcome {
  readonly solid: StepSolid;
  /** Absent when the body is exact; otherwise why its faces could not be named. */
  readonly approximationReason?: string;
}

const RADIANS_PER_DEGREE = Math.PI / 180;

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
// Analytic primitives
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The exact solid of one analytic preview body, or the reason there is none. Every primitive here is written through
 * the two general builders: a straight extrusion of its cross-section, or a profile turned about an axis. That keeps
 * one set of face rules for the whole file rather than a hand-written cage per shape.
 */
export function exactSolidOfPreviewBody(body: PartPreviewBody): ExactBodyOutcome | { readonly reason: string } {
  const refusal = unsupportedPreviewFeature(body);
  if (refusal !== undefined) return { reason: refusal };
  const [sizeX, sizeY, sizeZ] = body.sizeMm;
  const plane = placedPlane(body.translationMm, body.rotationDeg);
  const bore = body.boreDiameterMm !== undefined && body.boreDiameterMm > 0 ? [circleLoop([0, 0], body.boreDiameterMm / 2)] : [];
  switch (body.shape) {
    case "block": {
      // A preview block is centred on its own origin, so its profile is centred too and the extrusion starts half low.
      const outer = polygonLoop([[-sizeX / 2, -sizeY / 2], [sizeX / 2, -sizeY / 2], [sizeX / 2, sizeY / 2], [-sizeX / 2, sizeY / 2]]);
      return built(prismaticSolid({ name: body.name, plane: loweredBy(plane, sizeZ / 2), outer, holes: bore, heightMm: sizeZ }));
    }
    case "prism": {
      const sides = body.primitiveParams?.sides;
      if (sides === undefined || sides < 3) return { reason: "the prism does not say how many sides it has" };
      const radius = Math.max(sizeX, sizeY) / 2;
      const corners: Vec2[] = [];
      for (let index = 0; index < sides; index += 1) {
        const angle = (index / sides) * Math.PI * 2;
        corners.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
      }
      return built(prismaticSolid({ name: body.name, plane: loweredBy(plane, sizeZ / 2), outer: polygonLoop(corners), holes: bore, heightMm: sizeZ }));
    }
    case "cylinder": {
      const outer = circleLoop([0, 0], sizeX / 2);
      return built(prismaticSolid({ name: body.name, plane: loweredBy(plane, sizeZ / 2), outer, holes: bore, heightMm: sizeZ }));
    }
    case "tube": {
      const wall = body.shellThicknessMm ?? body.boreDiameterMm;
      if (wall === undefined || wall <= 0) return { reason: "the tube does not say how thick its wall is" };
      const inner = sizeX / 2 - wall;
      if (inner <= 0) return { reason: "the tube's wall is thicker than the tube" };
      return built(prismaticSolid({
        name: body.name,
        plane: loweredBy(plane, sizeZ / 2),
        outer: circleLoop([0, 0], sizeX / 2),
        holes: [circleLoop([0, 0], inner)],
        heightMm: sizeZ
      }));
    }
    case "cone": {
      // sizeMm holds base diameter, top diameter and height, so the turned profile is the trapezoid between the two.
      const baseRadius = sizeX / 2;
      const topRadius = sizeY / 2;
      const half = sizeZ / 2;
      const corners: Vec2[] = topRadius <= 0
        ? [[0, -half], [baseRadius, -half], [0, half]]
        : [[0, -half], [baseRadius, -half], [topRadius, half], [0, half]];
      return turned(body.name, plane, polygonLoop(corners), 360);
    }
    case "sphere": {
      const radius = sizeX / 2;
      const outline: ProfileLoop = {
        segments: [
          { kind: "arc", center: [0, 0], radiusMm: radius, start: [0, -radius], end: [0, radius], counterClockwise: false },
          { kind: "line", start: [0, radius], end: [0, -radius] }
        ]
      };
      return turned(body.name, plane, outline, 360);
    }
    case "torus": {
      // sizeMm holds the overall diameter in X and the tube diameter in Z for a preview torus.
      const tube = sizeZ / 2;
      const centre = sizeX / 2 - tube;
      if (tube <= 0 || centre <= tube) return { reason: "the torus ring is not wider than its tube, which has no toroidal surface" };
      return turned(body.name, plane, circleLoop([centre, 0], tube), 360);
    }
    case "ellipsoid": {
      if (Math.abs(sizeX - sizeY) > 1e-9) return { reason: "an ellipsoid whose two base diameters differ has no surface of revolution about its own axis" };
      const radial = sizeX / 2;
      const axial = sizeZ / 2;
      const outline: ProfileLoop = {
        segments: [
          { kind: "ellipse", center: [0, 0], majorRadiusMm: radial, minorRadiusMm: axial, rotationDeg: 0, start: [0, -axial], end: [0, axial], counterClockwise: false },
          { kind: "line", start: [0, axial], end: [0, -axial] }
        ]
      };
      return turned(body.name, plane, outline, 360);
    }
    case "revolved": {
      const sweep = body.revolveAngleDeg ?? 360;
      const wall = body.shellThicknessMm;
      if (wall === undefined || wall <= 0) return { reason: "the revolved body does not say how thick its wall is" };
      const outerRadius = sizeX / 2;
      const inner = outerRadius - wall;
      if (inner <= 0) return { reason: "the revolved wall is thicker than the body" };
      const half = sizeZ / 2;
      return turned(body.name, plane, polygonLoop([[inner, -half], [outerRadius, -half], [outerRadius, half], [inner, half]]), sweep);
    }
    default:
      return { reason: `a ${body.shape} body has no exact description in the feature history` };
  }
}

/** The preview options this writer has no exact face for; each is named so the message can say which one stopped it. */
function unsupportedPreviewFeature(body: PartPreviewBody): string | undefined {
  if (body.edgeTreatment !== undefined) return `the ${body.edgeTreatment.kind} on its vertical edges is not rebuilt as an exact face`;
  if (body.draftAngleDeg !== undefined && Math.abs(body.draftAngleDeg) > 1e-9) return "its draft is not rebuilt as an exact face";
  if (body.shape !== "revolved" && body.shape !== "tube" && body.shellThicknessMm !== undefined) return "its open-top shell is not rebuilt as exact faces";
  if (body.shape === "spiral" || body.shape === "wedge") return `a ${body.shape} body has no exact description in the feature history`;
  return undefined;
}

function built(outcome: ReturnType<typeof prismaticSolid>): ExactBodyOutcome | { readonly reason: string } {
  return outcome.ok ? { solid: outcome.solid } : { reason: outcome.reason };
}

function turned(name: string, plane: ProfilePlane, outer: ProfileLoop, sweepDeg: number): ExactBodyOutcome | { readonly reason: string } {
  const outcome = revolvedSolid({
    name,
    plane,
    outer,
    holes: [],
    axisPointMm: [0, 0],
    axisDirection: [0, 1],
    startAngleDeg: 0,
    totalAngleDeg: sweepDeg
  });
  return outcome.ok ? { solid: outcome.solid } : { reason: outcome.reason };
}

/** The sketch plane a preview body's own profile sits on: its local X and Y, turned and moved the way the body is. */
function placedPlane(translationMm: Vec3, rotationDeg: Vec3): ProfilePlane {
  const matrix = previewRotation(rotationDeg);
  const column = (index: 0 | 1 | 2): StepVec3 => [matrix[0]![index]!, matrix[1]![index]!, matrix[2]![index]!];
  return {
    originMm: [translationMm[0], translationMm[1], translationMm[2]],
    uAxis: column(0),
    vAxis: column(1),
    normal: column(2)
  };
}

/** The same plane moved back along its own normal, which is how a centred primitive becomes an extrusion from a face. */
function loweredBy(plane: ProfilePlane, distanceMm: number): ProfilePlane {
  return {
    ...plane,
    originMm: [
      plane.originMm[0] - plane.normal[0] * distanceMm,
      plane.originMm[1] - plane.normal[1] * distanceMm,
      plane.originMm[2] - plane.normal[2] * distanceMm
    ]
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Sketch profiles
// ---------------------------------------------------------------------------------------------------------------------

/** The plane a sketch sits on, in the frame the preview renderer uses, so an exact face lands where the body is drawn. */
export function sketchProfilePlane(sketch: WorkbenchSketch): ProfilePlane {
  const axes = datumAxesOf(sketch);
  const offset = sketch.planeOffsetMm ?? 0;
  return {
    originMm: [axes.n[0] * offset, axes.n[1] * offset, axes.n[2] * offset],
    uAxis: [axes.u[0], axes.u[1], axes.u[2]],
    vAxis: [axes.v[0], axes.v[1], axes.v[2]],
    normal: [axes.n[0], axes.n[1], axes.n[2]]
  };
}

/**
 * The exact loop of one sketch region's boundary, or the reason the boundary cannot be named exactly. A curve loop is
 * rebuilt from the entities it was detected on, because the detector stores arcs as sampled points and writing those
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
      return curveLoopSegments(boundary.points, boundary.segments, entities);
  }
}

/** Rebuilds a detected curve loop from its entities, so an arc is written as an arc rather than as the chords it was sampled into. */
function curveLoopSegments(
  points: readonly Vec2[],
  segments: readonly SketchProfileSegment[],
  entities: ReadonlyMap<string, SketchEntity>
): ProfileLoop | { readonly reason: string } {
  const rebuilt: ProfileSegment[] = [];
  let cursor = 0;
  for (const segment of segments) {
    const start = points[cursor % points.length];
    const end = points[(cursor + segment.edgeCount) % points.length];
    if (start === undefined || end === undefined) return { reason: "the region's outline and its entities do not line up" };
    if (segment.kind === "line") {
      rebuilt.push({ kind: "line", start, end });
    } else if (segment.kind === "arc") {
      const middle = points[(cursor + Math.max(1, Math.floor(segment.edgeCount / 2))) % points.length];
      if (middle === undefined) return { reason: "an arc in the outline has no sampled midpoint to rebuild it from" };
      const arc = arcThrough(start, middle, end);
      if (arc === undefined) return { reason: "an arc in the outline is too flat to rebuild as a circle" };
      rebuilt.push(arc);
    } else {
      const entity = entities.get(segment.entityId);
      return { reason: `the region runs along a ${entity?.kind ?? "spline"}, which this writer does not rebuild as an exact curve` };
    }
    cursor += segment.edgeCount;
  }
  if (rebuilt.length === 0) return { reason: "the region's outline has no segments" };
  return { segments: rebuilt };
}

/** The circular arc through three points, as the profile builder states one: centre, radius and which way it turns. */
function arcThrough(start: Vec2, middle: Vec2, end: Vec2): ProfileSegment | undefined {
  const [ax, ay] = start;
  const [bx, by] = middle;
  const [cx, cy] = end;
  const twiceArea = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(twiceArea) < 1e-12) return undefined;
  const aSquared = ax * ax + ay * ay;
  const bSquared = bx * bx + by * by;
  const cSquared = cx * cx + cy * cy;
  const centre: Vec2 = [
    (aSquared * (by - cy) + bSquared * (cy - ay) + cSquared * (ay - by)) / twiceArea,
    (aSquared * (cx - bx) + bSquared * (ax - cx) + cSquared * (bx - ax)) / twiceArea
  ];
  const radius = Math.hypot(ax - centre[0], ay - centre[1]);
  if (!(radius > 0)) return undefined;
  // The sign of the triangle's area says which way start, middle and end wind, which is which way the arc turns.
  return { kind: "arc", center: centre, radiusMm: radius, start, end, counterClockwise: twiceArea > 0 };
}

/** One sketch region as the builder's outer loop and holes, or the reason the region has no exact boundary. */
export function exactRegionOf(
  profile: SketchProfile,
  entities: ReadonlyMap<string, SketchEntity>
): { readonly outer: ProfileLoop; readonly holes: readonly ProfileLoop[] } | { readonly reason: string } {
  const outer = exactLoopOfBoundary(profile.boundary, entities);
  if ("reason" in outer) return outer;
  const holes: ProfileLoop[] = [];
  for (const hole of profile.holes ?? []) {
    const loop = exactLoopOfBoundary(hole.boundary, entities);
    if ("reason" in loop) return loop;
    holes.push(loop);
  }
  return { outer, holes };
}

/** The entities of a sketch, by id, which is what the loop rebuilders need to name what stopped them. */
export function sketchEntityIndex(sketch: WorkbenchSketch): ReadonlyMap<string, SketchEntity> {
  return new Map(sketch.entities.map((entity) => [entity.id, entity] as const));
}

// ---------------------------------------------------------------------------------------------------------------------
// Whole models
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A local-frame mesh moved to where the body sits, which a tessellated fallback needs: a primitive mesh is built about
 * its own origin, while a STEP file places every solid in the one coordinate system the assembly shares.
 */
export function placedMeshPositions(positionsMm: readonly number[], translationMm: Vec3, rotationDeg: Vec3): readonly number[] {
  const matrix = previewRotation(rotationDeg);
  const moved: number[] = [];
  for (let index = 0; index + 2 < positionsMm.length; index += 3) {
    const point = [positionsMm[index]!, positionsMm[index + 1]!, positionsMm[index + 2]!] as const;
    for (let axis = 0; axis < 3; axis += 1) {
      const row = matrix[axis]!;
      moved.push(row[0] * point[0] + row[1] * point[1] + row[2] * point[2] + translationMm[axis]!);
    }
  }
  return moved;
}

/** A body whose shape is only known as triangles, handed over as triangles with the reason said plainly. */
export function tessellatedSolidOf(name: string, body: Pick<GeneralSolidBody, "positionsMm" | "indices">, reason: string): StepSolid {
  return { kind: "tessellated", name, positionsMm: body.positionsMm, indices: body.indices, reason };
}

/** What a part's bodies become: the exact ones first, then the ones written as triangles, each with its reason. */
export function solidsOfPart(
  previewBodies: readonly PartPreviewBody[],
  generalBodies: readonly GeneralSolidBody[],
  meshOfPreviewBody: (body: PartPreviewBody) => { readonly positionsMm: readonly number[]; readonly indices: readonly number[] } | undefined
): readonly StepSolid[] {
  const solids: StepSolid[] = [];
  for (const body of previewBodies) {
    if (!body.visible) continue;
    const exact = exactSolidOfPreviewBody(body);
    if ("solid" in exact) {
      solids.push(exact.solid);
      continue;
    }
    const mesh = meshOfPreviewBody(body);
    if (mesh === undefined) continue;
    solids.push(tessellatedSolidOf(body.name, { positionsMm: mesh.positionsMm, indices: mesh.indices }, exact.reason));
  }
  for (const body of generalBodies) {
    if (!body.visible) continue;
    const reason = body.feature === undefined
      ? "the body has no feature history to name its faces from"
      : `a ${body.feature.operation} body is held as a triangle mesh, not as surfaces`;
    solids.push(tessellatedSolidOf(body.name, body, reason));
  }
  return solids;
}

/** One part, ready for the writer. */
export function stepPartOf(id: string, name: string, solids: readonly StepSolid[]): StepPart {
  return { id, name, solids };
}

/** The placement of one assembly component, in the same frame the preview renderer places it. */
export function placementOfComponent(component: Pick<ComponentInstance, "translationMm" | "rotationDeg">): StepPlacement {
  const matrix = previewRotation(component.rotationDeg);
  return {
    origin: [component.translationMm[0], component.translationMm[1], component.translationMm[2]],
    axis: [matrix[0]![2]!, matrix[1]![2]!, matrix[2]![2]!],
    refDirection: [matrix[0]![0]!, matrix[1]![0]!, matrix[2]![0]!]
  };
}

/** The whole model: its parts, and the assembly that places them, when there is one. */
export function stepModelOf(
  name: string,
  unit: StepUnit,
  parts: readonly StepPart[],
  assembly: StepAssembly | undefined,
  notes: readonly string[]
): StepModel {
  return { name, unit, parts, ...(assembly === undefined ? {} : { assembly }), notes };
}
