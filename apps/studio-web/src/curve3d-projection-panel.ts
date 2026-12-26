import type { Curve3DDirection, Curve3DProjection, Curve3DTarget, DesignSolidFeature, Vec3, WorkbenchProject } from "../../../packages/workbench-core/src/index.js";
import {
  CURVE3D_DEFAULT_SAMPLES, CURVE3D_DEFAULT_TOLERANCE_MM, CURVE3D_MAX_SAMPLES, CURVE3D_MAX_TOLERANCE_MM, CURVE3D_MIN_SAMPLES, CURVE3D_MIN_TOLERANCE_MM, designOf, isReferenceFeature
} from "../../../packages/workbench-core/src/index.js";
import { evaluateCell } from "./curve3d-panel.js";
import { projectableSketchCurves, sketchCurveNames } from "./curve3d-follow.js";
import { planeSketchFrame } from "./reference-follow.js";

/**
 * The form behind the Project to surface panel (see ui/ProjectCurvePanel.tsx): what to project (the curves of a finished sketch, or a 3D
 * curve), what to project onto (a datum or construction plane or a typed plane, a cylinder, a face or a whole body) and along which
 * direction, turned into the `Curve3DProjection` the timeline step records. Pure; the panel supplies text and picks.
 *
 * A number typed as an expression is evaluated once when the step is made; only the simplification tolerance stays bound to its
 * expression (the step's `tolerance` field), because the rest of a projection's numbers are not fields a step can bind.
 */

export type ProjectionTargetKind = "datum-plane" | "construction-plane" | "typed-plane" | "cylinder" | "face" | "body";
export type ProjectionDirectionKind = "sketch-normal" | "x" | "y" | "z" | "point";

export interface ProjectionForm {
  readonly name: string;
  readonly sourceKind: "sketch" | "curve3d";
  readonly sketchFeatureId: string;
  /** The ids of the sketch curves to project; empty means every drawn curve. */
  readonly entityIds: readonly string[];
  readonly curveId: string;
  readonly targetKind: ProjectionTargetKind;
  readonly datum: "xy" | "xz" | "yz";
  readonly offset: string;
  readonly planeId: string;
  readonly planeOrigin: readonly [string, string, string];
  readonly planeNormal: readonly [string, string, string];
  readonly cylinderOrigin: readonly [string, string, string];
  readonly cylinderAxis: readonly [string, string, string];
  readonly cylinderRadius: string;
  readonly bodyId: string;
  readonly faceKey: string;
  readonly direction: ProjectionDirectionKind;
  readonly towardPoint: readonly [string, string, string];
  readonly samples: string;
  readonly tolerance: string;
}

const text = (value: number): string => String(Number(value.toFixed(4)));
const triple = (value: Vec3): readonly [string, string, string] => [text(value[0]), text(value[1]), text(value[2])];

/** The sketches of the timeline that have curves to project. */
export function projectableSketches(project: WorkbenchProject): readonly { readonly id: string; readonly name: string; readonly curves: readonly { readonly id: string; readonly name: string }[] }[] {
  const out: { id: string; name: string; curves: { id: string; name: string }[] }[] = [];
  for (const feature of designOf(project).features) {
    if (feature.kind !== "sketch") continue;
    const names = sketchCurveNames(feature.sketch);
    const curves = projectableSketchCurves(feature.sketch).map((entity) => ({ id: entity.id, name: names.get(entity.id) ?? entity.id }));
    if (curves.length > 0) out.push({ id: feature.id, name: feature.name, curves });
  }
  return out;
}

/** The 3D curves of the part a projection can take as its source. */
export function projectableCurves(project: WorkbenchProject): readonly { readonly id: string; readonly name: string }[] {
  return (project.part.curves3d ?? []).map((curve) => ({ id: curve.id, name: curve.name }));
}

export function blankProjectionForm(project: WorkbenchProject, preferSketchId?: string): ProjectionForm {
  const sketches = projectableSketches(project);
  const sketch = sketches.find((candidate) => candidate.id === preferSketchId) ?? sketches[sketches.length - 1];
  const curves = projectableCurves(project);
  const body = (project.part.generalBodies ?? [])[0];
  return {
    name: "", sourceKind: sketch !== undefined || curves.length === 0 ? "sketch" : "curve3d", sketchFeatureId: sketch?.id ?? "", entityIds: [], curveId: curves[0]?.id ?? "",
    targetKind: "datum-plane", datum: "xy", offset: "0", planeId: (project.part.construction ?? [])[0]?.id ?? "",
    planeOrigin: ["0", "0", "0"], planeNormal: ["0", "0", "1"], cylinderOrigin: ["0", "0", "0"], cylinderAxis: ["0", "0", "1"], cylinderRadius: "20",
    bodyId: body?.id ?? "", faceKey: "", direction: "sketch-normal", towardPoint: ["0", "0", "100"],
    samples: String(CURVE3D_DEFAULT_SAMPLES), tolerance: String(CURVE3D_DEFAULT_TOLERANCE_MM)
  };
}

/** The form a projected curve step is edited with. */
export function projectionFormOfStep(step: DesignSolidFeature, project: WorkbenchProject): ProjectionForm | undefined {
  if (!isReferenceFeature(step) || step.reference.kind !== "curve" || step.reference.definition.kind !== "projection") return undefined;
  const projection = step.reference.definition.projection;
  const base = blankProjectionForm(project);
  const source = projection.source;
  const target = projection.target;
  const direction = projection.direction;
  return {
    ...base,
    name: step.name,
    sourceKind: source.kind === "sketch" ? "sketch" : "curve3d",
    sketchFeatureId: source.kind === "sketch" ? source.sketchFeatureId : base.sketchFeatureId,
    entityIds: source.kind === "sketch" ? source.entityIds ?? [] : [],
    curveId: source.kind === "curve3d" ? source.curveId : base.curveId,
    targetKind: target.kind === "plane" ? "typed-plane" : target.kind,
    planeOrigin: target.kind === "plane" ? triple(target.originMm) : base.planeOrigin,
    planeNormal: target.kind === "plane" ? triple(target.normalMm) : base.planeNormal,
    cylinderOrigin: target.kind === "cylinder" ? triple(target.originMm) : base.cylinderOrigin,
    cylinderAxis: target.kind === "cylinder" ? triple(target.axisMm) : base.cylinderAxis,
    cylinderRadius: target.kind === "cylinder" ? text(target.radiusMm) : base.cylinderRadius,
    bodyId: target.kind === "face" || target.kind === "body" ? target.bodyId : base.bodyId,
    faceKey: target.kind === "face" ? target.faceKey : "",
    direction: direction.kind === "axis" ? direction.axis : direction.kind === "toward-point" ? "point" : "sketch-normal",
    towardPoint: direction.kind === "toward-point" ? triple(direction.pointMm) : base.towardPoint,
    samples: String(projection.maxSamples),
    tolerance: step.expressions?.["tolerance"] ?? text(projection.toleranceMm)
  };
}

export type ProjectionEvaluation =
  | { readonly ok: true; readonly projection: Curve3DProjection; /** The tolerance's expression when it is one. */ readonly expressions: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly message: string };

function vectorOf(project: WorkbenchProject, label: string, cells: readonly [string, string, string]): { readonly ok: true; readonly value: Vec3 } | { readonly ok: false; readonly message: string } {
  const values: number[] = [];
  for (const [index, cell] of cells.entries()) {
    const evaluated = evaluateCell(project, cell);
    if (!evaluated.ok) return { ok: false, message: `${label} ${"XYZ"[index]}: ${evaluated.message}.` };
    values.push(evaluated.value);
  }
  return { ok: true, value: [values[0]!, values[1]!, values[2]!] };
}

const DATUM_PLANES = { xy: { normal: [0, 0, 1], axis: 2 }, xz: { normal: [0, 1, 0], axis: 1 }, yz: { normal: [1, 0, 0], axis: 0 } } as const;

/** What the form records, or the first thing to change, said in a sentence. */
export function evaluateProjectionForm(project: WorkbenchProject, form: ProjectionForm): ProjectionEvaluation {
  let source: Curve3DProjection["source"];
  if (form.sourceKind === "sketch") {
    const sketch = designOf(project).features.find((feature) => feature.id === form.sketchFeatureId && feature.kind === "sketch");
    if (sketch === undefined) return { ok: false, message: "Choose a finished sketch to project. Finish a sketch first if there is none." };
    source = form.entityIds.length === 0 ? { kind: "sketch", sketchFeatureId: form.sketchFeatureId } : { kind: "sketch", sketchFeatureId: form.sketchFeatureId, entityIds: form.entityIds };
  } else {
    if (!(project.part.curves3d ?? []).some((curve) => curve.id === form.curveId)) return { ok: false, message: "Choose a 3D curve to project." };
    source = { kind: "curve3d", curveId: form.curveId };
  }

  let target: Curve3DTarget;
  if (form.targetKind === "datum-plane") {
    const offset = evaluateCell(project, form.offset);
    if (!offset.ok) return { ok: false, message: `Plane offset: ${offset.message}.` };
    const datum = DATUM_PLANES[form.datum];
    const origin: [number, number, number] = [0, 0, 0];
    origin[datum.axis] = offset.value;
    target = { kind: "plane", originMm: origin, normalMm: datum.normal };
  } else if (form.targetKind === "construction-plane") {
    const frame = planeSketchFrame(project, form.planeId);
    if (frame === undefined) return { ok: false, message: "Choose a construction plane that can be worked out right now." };
    target = { kind: "plane", originMm: frame.originMm, normalMm: frame.normal };
  } else if (form.targetKind === "typed-plane") {
    const origin = vectorOf(project, "Plane point", form.planeOrigin);
    if (!origin.ok) return origin;
    const normal = vectorOf(project, "Plane normal", form.planeNormal);
    if (!normal.ok) return normal;
    if (Math.hypot(...normal.value) < 1e-9) return { ok: false, message: "The plane normal cannot be zero." };
    target = { kind: "plane", originMm: origin.value, normalMm: normal.value };
  } else if (form.targetKind === "cylinder") {
    const origin = vectorOf(project, "Cylinder axis point", form.cylinderOrigin);
    if (!origin.ok) return origin;
    const axis = vectorOf(project, "Cylinder axis direction", form.cylinderAxis);
    if (!axis.ok) return axis;
    if (Math.hypot(...axis.value) < 1e-9) return { ok: false, message: "The cylinder axis direction cannot be zero." };
    const radius = evaluateCell(project, form.cylinderRadius);
    if (!radius.ok) return { ok: false, message: `Cylinder radius: ${radius.message}.` };
    if (!(radius.value > 0)) return { ok: false, message: "The cylinder radius must be above zero." };
    target = { kind: "cylinder", originMm: origin.value, axisMm: axis.value, radiusMm: radius.value };
  } else {
    const body = (project.part.generalBodies ?? []).find((candidate) => candidate.id === form.bodyId);
    if (body === undefined) return { ok: false, message: form.targetKind === "face" ? "Click a face of a solid in the view, or choose a solid." : "Choose the solid to project onto." };
    if (form.targetKind === "face") {
      if (form.faceKey === "") return { ok: false, message: `Click a face of ${body.name} in the view.` };
      target = { kind: "face", bodyId: body.id, faceKey: form.faceKey };
    } else {
      target = { kind: "body", bodyId: body.id };
    }
  }

  let direction: Curve3DDirection;
  if (form.direction === "point") {
    const point = vectorOf(project, "Point", form.towardPoint);
    if (!point.ok) return point;
    direction = { kind: "toward-point", pointMm: point.value };
  } else {
    direction = form.direction === "sketch-normal" ? { kind: "sketch-normal" } : { kind: "axis", axis: form.direction };
  }
  if (form.sourceKind === "curve3d" && direction.kind === "sketch-normal") return { ok: false, message: "A 3D curve has no sketch normal to project along. Choose the X, Y or Z direction, or a point." };

  const samples = Number(form.samples.trim());
  if (!Number.isInteger(samples) || samples < CURVE3D_MIN_SAMPLES || samples > CURVE3D_MAX_SAMPLES) return { ok: false, message: `Samples per curve: a whole number from ${CURVE3D_MIN_SAMPLES} to ${CURVE3D_MAX_SAMPLES}.` };
  const tolerance = evaluateCell(project, form.tolerance);
  if (!tolerance.ok) return { ok: false, message: `Tolerance: ${tolerance.message}.` };
  if (!(tolerance.value >= CURVE3D_MIN_TOLERANCE_MM) || tolerance.value > CURVE3D_MAX_TOLERANCE_MM) return { ok: false, message: `Tolerance: from ${CURVE3D_MIN_TOLERANCE_MM} to ${CURVE3D_MAX_TOLERANCE_MM} mm.` };
  return { ok: true, projection: { source, target, direction, toleranceMm: tolerance.value, maxSamples: samples }, expressions: tolerance.expression === undefined ? {} : { tolerance: tolerance.expression } };
}

/** A name for a new projected curve: "Projection of Sketch 1 onto the top face" in short. */
export function projectionName(project: WorkbenchProject, projection: Curve3DProjection): string {
  const source = projection.source.kind === "sketch" ? designOf(project).features.find((feature) => feature.id === (projection.source as { readonly sketchFeatureId: string }).sketchFeatureId)?.name ?? "sketch" : (project.part.curves3d ?? []).find((curve) => projection.source.kind === "curve3d" && curve.id === projection.source.curveId)?.name ?? "curve";
  const target = projection.target;
  const body = target.kind === "face" || target.kind === "body" ? (project.part.generalBodies ?? []).find((candidate) => candidate.id === target.bodyId)?.name : undefined;
  const onto = target.kind === "plane" ? "plane" : target.kind === "cylinder" ? "cylinder" : target.kind === "face" ? `a face of ${body ?? "a solid"}` : body ?? "a solid";
  return `Projection of ${source} onto ${onto}`.slice(0, 100);
}
