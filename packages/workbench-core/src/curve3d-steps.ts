import { curve3dProblem, CURVE3D_MAX_CURVES, validCurve3DDefinition, type Curve3D, type Curve3DMiss, type Curve3DStrand } from "./curve3d.js";
import { designOf, withHistory, type DesignChange } from "./design.js";
import { isReferenceFeature, sameValue } from "./reference-feature.js";
import type { DesignFeature, WorkbenchDiagnostic, WorkbenchProject } from "./types.js";

/**
 * The operations on 3D curves (see curve3d.ts): adding one, showing or hiding it, and storing what a projection gave when it was worked
 * out again. Adding and hiding act on the part's list of curves; reference-history.ts then keeps the timeline step in step with it.
 * Renaming, suppressing, rolling back, reordering, editing the definition and deleting go through the timeline operations every
 * construction step already has (rename-design-feature, set-design-feature-suppressed, update-design-reference, delete-design-feature).
 */

function fail(message: string, relatedIds: readonly string[], recovery: string, code: WorkbenchDiagnostic["code"] = "INVALID_OPERATION"): DesignChange {
  return { ok: false, diagnostics: [{ code, message, relatedIds, recovery }] };
}

const ID_PATTERN = /^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9._-]*$/u;

/** Why an incoming curve (as an item of the part) is refused, or undefined. Used by the operation validator and the saved-project validator. */
export function curve3dItemProblem(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "A 3D curve needs an id, a name, a visible flag and a definition.";
  const item = value as Record<string, unknown>;
  if (Object.keys(item).some((key) => !["id", "name", "visible", "definition"].includes(key))) return "A 3D curve has only an id, a name, a visible flag and a definition.";
  if (typeof item.id !== "string" || item.id.length > 128 || !ID_PATTERN.test(item.id)) return "The 3D curve's id must be a stable id such as curve3d:path-1.";
  if (typeof item.name !== "string" || item.name.trim() === "" || item.name.length > 120) return "The 3D curve needs a name of 1 to 120 characters.";
  if (typeof item.visible !== "boolean") return "Say whether the 3D curve is visible.";
  return curve3dProblem(item.definition);
}

/** Adds a curve to the part; the timeline step for it is made when the operation is reconciled. */
export function addCurve3D(project: WorkbenchProject, curve: Curve3D): DesignChange {
  const current = project.part.curves3d ?? [];
  if (current.length >= CURVE3D_MAX_CURVES) return fail(`The part reached its limit of ${CURVE3D_MAX_CURVES} 3D curves.`, [project.part.id], "Delete a 3D curve before adding another.", "RESOURCE_LIMIT");
  if (current.some((existing) => existing.id === curve.id)) return fail("A 3D curve with this id already exists.", [curve.id], "Use a new id.");
  if (curve.definition.kind === "projection") {
    const { source, target } = curve.definition.projection;
    const history = designOf(project);
    if (source.kind === "sketch" && !history.features.some((feature) => feature.id === source.sketchFeatureId && feature.kind === "sketch")) return fail(`The sketch to project (${source.sketchFeatureId}) is not in the timeline.`, [source.sketchFeatureId], "Finish the sketch first, or pick another one.", "BROKEN_REFERENCE");
    if (source.kind === "curve3d" && !current.some((existing) => existing.id === source.curveId)) return fail(`The 3D curve to project (${source.curveId}) does not exist.`, [source.curveId], "Pick an existing 3D curve.", "BROKEN_REFERENCE");
    if ((target.kind === "face" || target.kind === "body") && !(project.part.generalBodies ?? []).some((body) => body.id === target.bodyId)) return fail(`The body to project onto (${target.bodyId}) does not exist.`, [target.bodyId], "Pick an existing body.", "BROKEN_REFERENCE");
  }
  return { ok: true, value: { project: { ...project, part: { ...project.part, curves3d: [...current, curve] } }, changedIds: [curve.id], summary: `Created ${curve.name}.` } };
}

/** Shows or hides a curve. */
export function toggleCurve3DVisibility(project: WorkbenchProject, curveId: string): DesignChange {
  const current = project.part.curves3d ?? [];
  const target = current.find((curve) => curve.id === curveId);
  if (target === undefined) return fail(`The 3D curve does not exist (${curveId}).`, [curveId], "Refresh the project and select an existing stable ID.", "BROKEN_REFERENCE");
  return { ok: true, value: { project: { ...project, part: { ...project.part, curves3d: current.map((curve) => curve.id === curveId ? { ...curve, visible: !curve.visible } : curve) } }, changedIds: [curveId], summary: `${target.visible ? "Hid" : "Showed"} ${target.name}.` } };
}

export interface CurveProjectionResult {
  readonly featureId: string;
  readonly strands: readonly Curve3DStrand[];
  readonly missed: readonly Curve3DMiss[];
}

/**
 * Stores what projections give now (worked out by the app from the sketches and bodies as they are, see curve3d-follow.ts in the app). A
 * result for a step that is not a projection, or one that is not well formed, is refused with nothing changed. Steps whose result did
 * not change are left as they are, so an unchanged design records no new version.
 */
export function followCurveProjections(project: WorkbenchProject, results: readonly CurveProjectionResult[]): DesignChange {
  const history = designOf(project);
  const moved: string[] = [];
  for (const result of results) {
    const step = history.features.find((feature) => feature.id === result.featureId);
    if (step === undefined || !isReferenceFeature(step) || step.reference.kind !== "curve" || step.reference.definition.kind !== "projection") {
      return fail("Only the result of a projected 3D curve can be stored this way.", [result.featureId], "Pick a 3D curve made with Project to surface.", "BROKEN_REFERENCE");
    }
  }
  const features = history.features.map((feature): DesignFeature => {
    const result = results.find((entry) => entry.featureId === feature.id);
    if (result === undefined || !isReferenceFeature(feature) || feature.reference.kind !== "curve" || feature.reference.definition.kind !== "projection") return feature;
    const definition = { ...feature.reference.definition, strands: result.strands, missed: result.missed };
    if (sameValue(definition, feature.reference.definition)) return feature;
    moved.push(feature.id);
    return { ...feature, reference: { kind: "curve", definition } };
  });
  for (const id of moved) {
    const step = features.find((feature) => feature.id === id);
    if (step !== undefined && isReferenceFeature(step) && step.reference.kind === "curve" && !validCurve3DDefinition(step.reference.definition)) {
      return fail(`The projected curve ${step.name} is not well formed (point counts 2 to 500, finite values within reach).`, [id], "Use fewer samples or a larger tolerance.");
    }
  }
  if (moved.length === 0) return { ok: true, value: { project, changedIds: [], summary: "The projected curves are already up to date." } };
  return { ok: true, value: { project: withHistory(project, { ...history, features }), changedIds: moved, summary: `Followed ${moved.length} projected ${moved.length === 1 ? "curve" : "curves"}.` } };
}
