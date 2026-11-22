import type { Curve3D, Curve3DDirection, Curve3DMiss, Curve3DProjection, Curve3DStrand, DesignSketchFeature, SketchEntity, WorkbenchOperation, WorkbenchProject } from "../../../packages/workbench-core/src/index.js";
import {
  applyWorkbenchOperation, closedLoop, CURVE3D_MAX_POINTS, designOf, isFeatureActive, isReferenceFeature, sameValue, strandPolyline
} from "../../../packages/workbench-core/src/index.js";
import { sampleArcToBound, sampleSplineToBound } from "../../../packages/workbench-sketch/src/index.js";
import {
  cylinderSurface, densifyPolyline, meshSurface, planeSurface, projectCurves, unitOf, type ProjectionSurface, type SampleDirection, type SourceCurve
} from "../../../packages/workbench-geometry/src/index.js";
import { sketchToWorld, sketchWorldNormal, type V3 } from "./sketch-world.js";

/**
 * Working out a projected 3D curve: the curves of a sketch (or of another 3D curve) are sampled, cast onto the target along the chosen
 * direction, and the landed runs are stored as the curve's strands (see curve-project.ts for the geometry). The projection is a timeline
 * step that records only what it projects, onto what and along what; its strands are the result of the last time it was worked out.
 * `followCurves3d` works every projection out again from the sketches and bodies as they are now, so a curve projected onto the top
 * face of a box follows an edit of the box's height, and the app calls it each time a new project state is recorded.
 */

export type ProjectionOutcome =
  | { readonly ok: true; readonly strands: readonly Curve3DStrand[]; readonly missed: readonly Curve3DMiss[] }
  | { readonly ok: false; readonly message: string };

const KIND_LABEL: Readonly<Record<string, string>> = { line: "Line", rectangle: "Rectangle", circle: "Circle", ellipse: "Ellipse", arc: "Arc", spline: "Spline" };

/** Names for the curves of a sketch ("Circle 2" is the second circle in drawing order), the same whichever of them are projected. */
export function sketchCurveNames(sketch: { readonly entities: readonly SketchEntity[] }): ReadonlyMap<string, string> {
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  for (const entity of sketch.entities) {
    const label = KIND_LABEL[entity.kind];
    if (label === undefined) continue;
    const ordinal = (counts.get(entity.kind) ?? 0) + 1;
    counts.set(entity.kind, ordinal);
    names.set(entity.id, `${label} ${ordinal}`);
  }
  return names;
}

/** The curves a projection takes from a sketch when none are named: the drawn (not construction, not hidden) lines, rectangles, circles, ellipses, arcs and splines. */
export function projectableSketchCurves(sketch: { readonly entities: readonly SketchEntity[] }): readonly SketchEntity[] {
  return sketch.entities.filter((entity) => KIND_LABEL[entity.kind] !== undefined && !entity.construction && entity.visible !== false);
}

function thin(points: readonly V3[], budget: number): readonly V3[] {
  if (points.length <= budget) return points;
  const step = (points.length - 1) / (budget - 1);
  return Array.from({ length: budget }, (_, index) => points[Math.round(index * step)]!);
}

/** One sketch curve as a world polyline of at most `budget` samples (closed curves do not repeat their first point). */
function sampleEntity(sketch: DesignSketchFeature["sketch"], entity: SketchEntity, budget: number): { readonly closed: boolean; readonly samples: readonly V3[] } | undefined {
  const world = (point: readonly [number, number]): V3 => sketchToWorld(sketch, point[0], point[1]);
  switch (entity.kind) {
    case "line": return { closed: false, samples: densifyPolyline([world(entity.start), world(entity.end)], false, budget) };
    case "rectangle": {
      const half = [entity.widthMm / 2, entity.heightMm / 2] as const;
      const turn = entity.rotationDeg * Math.PI / 180;
      const corner = (dx: number, dy: number): V3 => world([entity.center[0] + dx * Math.cos(turn) - dy * Math.sin(turn), entity.center[1] + dx * Math.sin(turn) + dy * Math.cos(turn)]);
      return { closed: true, samples: densifyPolyline([corner(-half[0], -half[1]), corner(half[0], -half[1]), corner(half[0], half[1]), corner(-half[0], half[1])], true, budget) };
    }
    case "circle": return { closed: true, samples: Array.from({ length: budget }, (_, index) => { const angle = index / budget * 2 * Math.PI; return world([entity.center[0] + entity.radiusMm * Math.cos(angle), entity.center[1] + entity.radiusMm * Math.sin(angle)]); }) };
    case "ellipse": {
      const turn = entity.rotationDeg * Math.PI / 180;
      return { closed: true, samples: Array.from({ length: budget }, (_, index) => {
        const angle = index / budget * 2 * Math.PI;
        const x = entity.majorRadiusMm * Math.cos(angle);
        const y = entity.minorRadiusMm * Math.sin(angle);
        return world([entity.center[0] + x * Math.cos(turn) - y * Math.sin(turn), entity.center[1] + x * Math.sin(turn) + y * Math.cos(turn)]);
      }) };
    }
    case "arc": return { closed: false, samples: densifyPolyline(thin(sampleArcToBound(entity.start, entity.mid, entity.end, { fine: true }).map(world), budget), false, budget) };
    case "spline": {
      const first = entity.fitPoints[0];
      const last = entity.fitPoints[entity.fitPoints.length - 1];
      const closed = first !== undefined && last !== undefined && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9 && entity.fitPoints.length > 3;
      const flat = thin(sampleSplineToBound(entity.fitPoints, { fine: true }).map(world), budget);
      return { closed, samples: closed ? flat.slice(0, -1) : flat };
    }
    default: return undefined;
  }
}

function sourceCurves(project: WorkbenchProject, projection: Curve3DProjection): { readonly ok: true; readonly curves: readonly SourceCurve[]; readonly sketchNormal?: V3 } | { readonly ok: false; readonly message: string } {
  const budget = projection.maxSamples;
  const source = projection.source;
  if (source.kind === "sketch") {
    const feature = designOf(project).features.find((candidate) => candidate.id === source.sketchFeatureId);
    if (feature === undefined || feature.kind !== "sketch") return { ok: false, message: "The sketch to project is no longer in the timeline." };
    const names = sketchCurveNames(feature.sketch);
    const chosen = source.entityIds === undefined ? projectableSketchCurves(feature.sketch) : source.entityIds.flatMap((id) => feature.sketch.entities.filter((entity) => entity.id === id));
    if (source.entityIds !== undefined && chosen.length !== source.entityIds.length) return { ok: false, message: `${feature.name} no longer has all the curves that were projected.` };
    if (chosen.length === 0) return { ok: false, message: `${feature.name} has no drawn curves to project (construction curves and points are not projected unless picked).` };
    const curves: SourceCurve[] = [];
    for (const entity of chosen) {
      const sampled = sampleEntity(feature.sketch, entity, budget);
      if (sampled !== undefined && sampled.samples.length >= 2) curves.push({ name: names.get(entity.id) ?? entity.id, closed: sampled.closed, samples: sampled.samples });
    }
    if (curves.length === 0) return { ok: false, message: `${feature.name} has no curve that can be projected.` };
    return { ok: true, curves, sketchNormal: sketchWorldNormal(feature.sketch) };
  }
  const item = (project.part.curves3d ?? []).find((candidate) => candidate.id === source.curveId);
  if (item === undefined) return { ok: false, message: "The 3D curve to project is no longer in the part." };
  const strands = item.definition.kind === "path" ? [{ name: item.name, closed: item.definition.closed, points: item.definition.points, smooth: item.definition.type === "spline" }] : item.definition.strands;
  const curves = strands.map((strand): SourceCurve => {
    const line = strandPolyline(strand);
    return { name: strands.length === 1 ? item.name : `${item.name} ${strand.name}`, closed: strand.closed, samples: densifyPolyline(thin(line, budget), strand.closed, budget) };
  });
  return { ok: true, curves };
}

function surfaceOf(project: WorkbenchProject, projection: Curve3DProjection): { readonly ok: true; readonly surface: ProjectionSurface } | { readonly ok: false; readonly message: string } {
  const target = projection.target;
  if (target.kind === "plane") {
    const surface = planeSurface(target.originMm, target.normalMm);
    return surface === undefined ? { ok: false, message: "The plane to project onto has no direction." } : { ok: true, surface };
  }
  if (target.kind === "cylinder") {
    const surface = cylinderSurface(target.originMm, target.axisMm, target.radiusMm);
    return surface === undefined ? { ok: false, message: "The cylinder to project onto needs an axis direction and a radius above zero." } : { ok: true, surface };
  }
  const body = (project.part.generalBodies ?? []).find((candidate) => candidate.id === target.bodyId);
  if (body === undefined) return { ok: false, message: "The body to project onto is no longer in the part." };
  if (target.kind === "body") {
    const surface = meshSurface(body.positionsMm, body.indices);
    return surface === undefined ? { ok: false, message: `${body.name} has no surface to project onto.` } : { ok: true, surface };
  }
  const faces = body.brep?.faces;
  const index = faces === undefined ? -1 : faces.findIndex((face) => face.key === target.faceKey);
  if (faces === undefined || body.brep === undefined) return { ok: false, message: `${body.name} has no named faces, so a face of it cannot be projected onto. Project onto the whole body instead.` };
  if (index < 0) return { ok: false, message: `${body.name} no longer has the face ${target.faceKey}. Pick the face again.` };
  const triangles: number[] = [];
  body.brep.faceTriangles.forEach((face, triangle) => { if (face === index) triangles.push(triangle); });
  const surface = meshSurface(body.positionsMm, body.indices, triangles);
  return surface === undefined ? { ok: false, message: `The face ${target.faceKey} of ${body.name} has no triangles to project onto.` } : { ok: true, surface };
}

function directionOf(direction: Curve3DDirection, sketchNormal: V3 | undefined): SampleDirection | string {
  if (direction.kind === "axis") return { kind: "fixed", vector: direction.axis === "x" ? [1, 0, 0] : direction.axis === "y" ? [0, 1, 0] : [0, 0, 1] };
  if (direction.kind === "toward-point") return { kind: "toward", pointMm: direction.pointMm };
  if (sketchNormal === undefined) return "A 3D curve has no sketch normal to project along. Choose the X, Y or Z axis, or a point.";
  const normal = unitOf(sketchNormal);
  return normal === undefined ? "The sketch has no normal to project along." : { kind: "fixed", vector: normal };
}

/** Works a projection out from the sketches, curves and bodies of the project as they are now. */
export function resolveProjection(project: WorkbenchProject, projection: Curve3DProjection): ProjectionOutcome {
  const source = sourceCurves(project, projection);
  if (!source.ok) return source;
  const target = surfaceOf(project, projection);
  if (!target.ok) return target;
  const direction = directionOf(projection.direction, source.sketchNormal);
  if (typeof direction === "string") return { ok: false, message: direction };
  const result = projectCurves(source.curves, direction, target.surface, projection.toleranceMm);
  if (result.strands.length > 64) return { ok: false, message: `The projection has ${result.strands.length} separate curves; at most 64 are kept. Project fewer curves, or choose a target the curves stay on.` };
  if (result.strands.some((strand) => strand.points.length > CURVE3D_MAX_POINTS)) return { ok: false, message: "A projected curve has more than 500 points. Use a larger tolerance or fewer samples." };
  return { ok: true, strands: result.strands.map((strand): Curve3DStrand => ({ name: strand.name, closed: strand.closed, points: strand.points, smooth: false })), missed: result.missed };
}

/** A new projected curve ready to be added, or the reason it cannot be made (nothing lands on the target, a source is missing...). */
export function newProjectedCurve(project: WorkbenchProject, id: string, name: string, projection: Curve3DProjection): { readonly ok: true; readonly curve: Curve3D } | { readonly ok: false; readonly message: string } {
  const outcome = resolveProjection(project, projection);
  if (!outcome.ok) return outcome;
  if (outcome.strands.length === 0) {
    const missed = outcome.missed.reduce((total, entry) => total + entry.missed, 0);
    return { ok: false, message: `Nothing landed on the target: ${missed} of the samples missed it (${outcome.missed.map((entry) => `${entry.curve}: ${entry.missed}`).join(", ")}). Check the direction and the target.` };
  }
  return { ok: true, curve: { id, name, visible: true, definition: { kind: "projection", projection, strands: outcome.strands, missed: outcome.missed } } };
}

/** The plain-words list of what missed, one line per curve: "Circle 1: 12 of 120 samples missed". */
export function missedReport(missed: readonly Curve3DMiss[]): readonly string[] {
  return missed.map((entry) => `${entry.curve}: ${entry.missed} of ${entry.of} samples missed`);
}

export interface FollowedCurves {
  readonly project: WorkbenchProject;
  /** Names of the steps that were worked out again and changed. */
  readonly moved: readonly string[];
  /** Steps that could not be worked out (their stored result stays) with the reason. */
  readonly stale: readonly { readonly name: string; readonly message: string }[];
}

/**
 * Works every live projected 3D curve out again, in timeline order (a projection of a projection sees the first one's new result), and
 * stores the ones that changed with the follow-curves3d operation. A project without projections is returned as it is, at no cost.
 */
export function followCurves3dReport(project: WorkbenchProject): FollowedCurves {
  const history = project.design;
  if (history === undefined || (project.part.curves3d ?? []).every((curve) => curve.definition.kind !== "projection")) return { project, moved: [], stale: [] };
  let current = project;
  const moved: string[] = [];
  const stale: { name: string; message: string }[] = [];
  for (const step of history.features) {
    if (!isReferenceFeature(step) || step.reference.kind !== "curve" || step.reference.definition.kind !== "projection") continue;
    const live = designOf(current);
    if (!isFeatureActive(live, step.id)) continue;
    const definition = step.reference.definition;
    const outcome = resolveProjection(current, definition.projection);
    if (!outcome.ok) { stale.push({ name: step.name, message: outcome.message }); continue; }
    if (sameValue(outcome.strands, definition.strands) && sameValue(outcome.missed, definition.missed)) continue;
    const applied = applyWorkbenchOperation(current, { kind: "follow-curves3d", results: [{ featureId: step.id, strands: outcome.strands, missed: outcome.missed }], operationId: `operation:curve3d-${crypto.randomUUID()}`, expectedRevision: current.revision } as WorkbenchOperation);
    if (!applied.ok) { stale.push({ name: step.name, message: applied.diagnostics[0]?.message ?? "The result was refused." }); continue; }
    current = applied.value.project;
    moved.push(step.name);
  }
  return { project: current, moved, stale };
}

/** `followCurves3dReport` without the report: what the app records every time a new project state is pushed. */
export function followCurves3d(project: WorkbenchProject): WorkbenchProject {
  return followCurves3dReport(project).project;
}

/** The points of a 3D curve step as a sweep or pipe path, in the order they are followed: the sampled strand (closed ones come back to their start). */
export function curveStepPath(project: { readonly design?: WorkbenchProject["design"] }, stepId: string, strandName?: string): { readonly ok: true; readonly points: readonly V3[] } | { readonly ok: false; readonly message: string } {
  const step = project.design?.features.find((candidate) => candidate.id === stepId);
  if (step === undefined || !isReferenceFeature(step) || step.reference.kind !== "curve") return { ok: false, message: "The 3D curve this path follows is no longer in the timeline." };
  const definition = step.reference.definition;
  const strands: readonly Curve3DStrand[] = definition.kind === "path" ? [{ name: "Path", closed: definition.closed, points: definition.points, smooth: definition.type === "spline" }] : definition.strands;
  const chosen = strandName === undefined ? (strands.length === 1 ? strands[0] : undefined) : strands.find((strand) => strand.name === strandName);
  if (chosen === undefined) return { ok: false, message: strands.length === 0 ? `${step.name} has no curve left to follow (nothing landed on its target).` : `${step.name} has ${strands.length} separate curves; a sweep follows one. Pick the path again and choose which.` };
  return { ok: true, points: closedLoop(chosen) };
}

/** Names of the strands a 3D curve step offers as a path. */
export function curveStepStrandNames(project: { readonly design?: WorkbenchProject["design"] }, stepId: string): readonly string[] {
  const step = project.design?.features.find((candidate) => candidate.id === stepId);
  if (step === undefined || !isReferenceFeature(step) || step.reference.kind !== "curve") return [];
  return step.reference.definition.kind === "path" ? ["Path"] : step.reference.definition.strands.map((strand) => strand.name);
}
