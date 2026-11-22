import {
  applyWorkbenchOperation,
  curve3dLengthMm,
  curve3dProblem,
  curve3dStrands,
  CURVE3D_DEFAULT_SAMPLES,
  CURVE3D_DEFAULT_TOLERANCE_MM,
  CURVE3D_MAX_COORDINATE_MM,
  CURVE3D_MAX_POINTS,
  CURVE3D_MAX_SAMPLES,
  CURVE3D_MAX_TOLERANCE_MM,
  CURVE3D_MIN_POINTS,
  CURVE3D_MIN_SAMPLES,
  CURVE3D_MIN_TOLERANCE_MM,
  designOf,
  isReferenceFeature,
  validCurve3DDefinition,
  type Curve3D,
  type Curve3DDefinition,
  type Curve3DProjection,
  type DesignSolidFeature,
  type WorkbenchOperation,
  type WorkbenchProject
} from "../../workbench-core/src/index.js";
import { missedReport, newProjectedCurve, resolveProjection } from "../../../apps/studio-web/src/curve3d-follow.js";

/**
 * The MCP route to 3D curves: a typed 3D path, or a projection of a finished sketch (or another 3D curve) onto a plane, a cylinder, a face
 * or a body. The caller describes the curve; this works the projection out (the part a client without a browser cannot do: casting the
 * sampled curves onto the target) and returns the ready `add-curve3d` operation, or an `update-design-reference` for a curve step that
 * exists, with the report of what landed and what missed. It goes through the same preview, receipt and apply steps as every other
 * operation (ps3d_prepare_design_solid takes it as solid.kind "curve3d").
 */

export type Curve3DBuild =
  | { readonly ok: true; readonly operation: WorkbenchOperation; readonly solid: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly code: string; readonly message: string };

const SPEC_KEYS = ["kind", "name", "featureId", "path", "projection", "operationId"] as const;
const PATH_KEYS = ["points", "type", "closed"] as const;
const PROJECTION_KEYS = ["source", "target", "direction", "toleranceMm", "maxSamples"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const unknownKeys = (value: Record<string, unknown>, allowed: readonly string[]): string[] => Object.keys(value).filter((key) => !allowed.includes(key));
const round = (value: number): number => Number(value.toFixed(3));

const VEC3 = { type: "array", minItems: 3, maxItems: 3, items: { type: "number", minimum: -CURVE3D_MAX_COORDINATE_MM, maximum: CURVE3D_MAX_COORDINATE_MM } } as const;

/** JSON schemas of what the MCP route and the add-curve3d operation accept (point counts 2 to 500, finite values within reach). */
export const CURVE3D_SPEC_SCHEMA = {
  type: "object",
  description: `A 3D curve of the timeline. kind "curve3d". Give path (points, type polyline or spline, closed) OR projection (source, target, direction, toleranceMm, maxSamples); add featureId of an existing 3D curve step to change that step instead of adding one. Points: ${CURVE3D_MIN_POINTS} to ${CURVE3D_MAX_POINTS}, each three finite numbers in mm within ${CURVE3D_MAX_COORDINATE_MM} of the origin; a closed path needs 3. The projection is worked out here: its result lists the curves that landed and, by name, how many samples missed the target.`,
  required: ["kind"],
  additionalProperties: false,
  properties: {
    kind: { const: "curve3d" },
    name: { type: "string", minLength: 1, maxLength: 120 },
    featureId: { type: "string", description: "The timeline step of an existing 3D curve to change." },
    operationId: { type: "string" },
    path: {
      type: "object", additionalProperties: false, required: ["points"],
      properties: {
        points: { type: "array", minItems: CURVE3D_MIN_POINTS, maxItems: CURVE3D_MAX_POINTS, items: VEC3 },
        type: { enum: ["polyline", "spline"], description: "Straight segments (default) or a smooth curve through the points." },
        closed: { type: "boolean", description: "The last point joins the first (default false)." }
      }
    },
    projection: {
      type: "object", additionalProperties: false, required: ["source", "target", "direction"],
      properties: {
        source: { oneOf: [
          { type: "object", additionalProperties: false, required: ["kind", "sketchFeatureId"], properties: { kind: { const: "sketch" }, sketchFeatureId: { type: "string" }, entityIds: { type: "array", minItems: 1, maxItems: 64, items: { type: "string" } } } },
          { type: "object", additionalProperties: false, required: ["kind", "curveId"], properties: { kind: { const: "curve3d" }, curveId: { type: "string", description: "The id of a 3D curve of the part (curve3d:...)." } } }
        ] },
        target: { oneOf: [
          { type: "object", additionalProperties: false, required: ["kind", "originMm", "normalMm"], properties: { kind: { const: "plane" }, originMm: VEC3, normalMm: VEC3 } },
          { type: "object", additionalProperties: false, required: ["kind", "originMm", "axisMm", "radiusMm"], properties: { kind: { const: "cylinder" }, originMm: VEC3, axisMm: VEC3, radiusMm: { type: "number", exclusiveMinimum: 0 } } },
          { type: "object", additionalProperties: false, required: ["kind", "bodyId", "faceKey"], properties: { kind: { const: "face" }, bodyId: { type: "string" }, faceKey: { type: "string" } } },
          { type: "object", additionalProperties: false, required: ["kind", "bodyId"], properties: { kind: { const: "body" }, bodyId: { type: "string" } } }
        ] },
        direction: { oneOf: [
          { type: "object", additionalProperties: false, required: ["kind"], properties: { kind: { const: "sketch-normal" } } },
          { type: "object", additionalProperties: false, required: ["kind", "axis"], properties: { kind: { const: "axis" }, axis: { enum: ["x", "y", "z"] } } },
          { type: "object", additionalProperties: false, required: ["kind", "pointMm"], properties: { kind: { const: "toward-point" }, pointMm: VEC3 } }
        ] },
        toleranceMm: { type: "number", minimum: CURVE3D_MIN_TOLERANCE_MM, maximum: CURVE3D_MAX_TOLERANCE_MM, default: CURVE3D_DEFAULT_TOLERANCE_MM },
        maxSamples: { type: "integer", minimum: CURVE3D_MIN_SAMPLES, maximum: CURVE3D_MAX_SAMPLES, default: CURVE3D_DEFAULT_SAMPLES }
      }
    }
  }
} as const;

const fail = (code: string, message: string): Curve3DBuild => ({ ok: false, code, message });

function uniqueCurveId(project: WorkbenchProject): string {
  const taken = new Set((project.part.curves3d ?? []).map((curve) => curve.id));
  for (let serial = project.revision + 1; ; serial += 1) {
    const id = `curve3d:mcp-${serial}`;
    if (!taken.has(id)) return id;
  }
}

/** Builds the operation for a 3D curve described by `specInput`, or says what is wrong with the request. */
export function buildCurve3dOperation(project: WorkbenchProject, specInput: unknown): Curve3DBuild {
  if (!isRecord(specInput)) return fail("INVALID_PARAMS", "solid must be an object with kind \"curve3d\" and a path or a projection.");
  const extra = unknownKeys(specInput, SPEC_KEYS);
  if (extra.length > 0) return fail("INVALID_PARAMS", `A 3D curve has unsupported field${extra.length === 1 ? "" : "s"}: ${extra.join(", ")}. Supported: ${SPEC_KEYS.join(", ")}.`);
  const hasPath = specInput["path"] !== undefined;
  const hasProjection = specInput["projection"] !== undefined;
  const history = designOf(project);
  const existing = typeof specInput["featureId"] === "string" ? history.features.find((feature) => feature.id === specInput["featureId"]) : undefined;
  if (specInput["featureId"] !== undefined && (existing === undefined || !isReferenceFeature(existing) || existing.reference.kind !== "curve")) {
    const curves = history.features.filter((feature) => isReferenceFeature(feature) && feature.reference.kind === "curve").map((feature) => `${feature.id} (${feature.name})`);
    return fail("BROKEN_REFERENCE", `featureId must be the timeline step of a 3D curve. 3D curves: ${curves.join(", ") || "none"}.`);
  }
  if (hasPath === hasProjection) return fail("INVALID_PARAMS", "Give exactly one of path (typed points) or projection (a sketch or 3D curve cast onto a surface).");
  const name = typeof specInput["name"] === "string" && specInput["name"].trim() !== "" ? specInput["name"].trim().slice(0, 120) : undefined;

  let definition: Curve3DDefinition;
  let report: Record<string, unknown>;
  if (hasPath) {
    const path = specInput["path"];
    if (!isRecord(path)) return fail("INVALID_PARAMS", "path must be an object with points (and optionally type and closed).");
    const bad = unknownKeys(path, PATH_KEYS);
    if (bad.length > 0) return fail("INVALID_PARAMS", `path has unsupported field${bad.length === 1 ? "" : "s"}: ${bad.join(", ")}. Supported: ${PATH_KEYS.join(", ")}.`);
    const candidate = { kind: "path", type: path["type"] ?? "polyline", closed: path["closed"] ?? false, points: path["points"] };
    const problem = curve3dProblem(candidate);
    if (problem !== undefined) return fail("INVALID_PARAMS", problem);
    definition = candidate as Curve3DDefinition;
    report = { type: "path", points: (definition as { points: readonly unknown[] }).points.length };
  } else {
    const projection = specInput["projection"];
    if (!isRecord(projection)) return fail("INVALID_PARAMS", "projection must be an object with source, target and direction.");
    const bad = unknownKeys(projection, PROJECTION_KEYS);
    if (bad.length > 0) return fail("INVALID_PARAMS", `projection has unsupported field${bad.length === 1 ? "" : "s"}: ${bad.join(", ")}. Supported: ${PROJECTION_KEYS.join(", ")}.`);
    const full = { ...projection, toleranceMm: projection["toleranceMm"] ?? CURVE3D_DEFAULT_TOLERANCE_MM, maxSamples: projection["maxSamples"] ?? CURVE3D_DEFAULT_SAMPLES };
    const shape = curve3dProblem({ kind: "projection", projection: full, strands: [], missed: [] });
    if (shape !== undefined) return fail("INVALID_PARAMS", shape);
    const resolved = resolveProjection(project, full as unknown as Curve3DProjection);
    if (!resolved.ok) return fail("CURVE_NOT_PROJECTED", resolved.message);
    if (resolved.strands.length === 0) {
      const missed = resolved.missed.reduce((total, entry) => total + entry.missed, 0);
      return fail("CURVE_NOT_PROJECTED", `Nothing landed on the target: ${missed} samples missed it (${missedReport(resolved.missed).join("; ")}). Check the direction and the target.`);
    }
    definition = { kind: "projection", projection: full as unknown as Curve3DProjection, strands: resolved.strands, missed: resolved.missed };
    report = { type: "projection", curves: resolved.strands.length, missedSamples: resolved.missed.reduce((total, entry) => total + entry.missed, 0), missed: missedReport(resolved.missed) };
  }
  if (!validCurve3DDefinition(definition)) return fail("INVALID_PARAMS", "The curve is not well formed (point counts 2 to 500, finite values within reach).");
  const lengthMm = round(curve3dLengthMm(definition));
  const strands = curve3dStrands(definition).map((strand) => ({ name: strand.name, closed: strand.closed, points: strand.points.length }));

  let operation: WorkbenchOperation;
  let curveId: string;
  if (existing !== undefined && isReferenceFeature(existing) && existing.reference.kind === "curve") {
    const was = existing.reference.definition.kind;
    if (was !== definition.kind) return fail("INVALID_PARAMS", `${existing.name} is a ${was === "path" ? "typed 3D path" : "projected curve"}; send a ${was === "path" ? "path" : "projection"}, or add a new curve instead.`);
    const { expressions: _expressions, ...plain } = existing as DesignSolidFeature;
    void _expressions;
    const feature: DesignSolidFeature = { ...plain, name: name ?? existing.name, reference: { kind: "curve", definition } };
    curveId = existing.bodyId;
    operation = { operationId: typeof specInput["operationId"] === "string" ? specInput["operationId"] : `operation:mcp-curve3d-r${project.revision}`, expectedRevision: project.revision, kind: "update-design-reference", feature } as WorkbenchOperation;
  } else {
    curveId = uniqueCurveId(project);
    const curve: Curve3D = { id: curveId, name: name ?? (definition.kind === "path" ? "3D path" : "Projected curve"), visible: true, definition };
    operation = { operationId: typeof specInput["operationId"] === "string" ? specInput["operationId"] : `operation:mcp-curve3d-r${project.revision}`, expectedRevision: project.revision, kind: "add-curve3d", curve } as WorkbenchOperation;
  }
  // The same checks as the preview applies, so a refusal names its reason here, before the receipt.
  const staged = applyWorkbenchOperation(project, operation);
  if (!staged.ok) return fail(staged.diagnostics[0]?.code ?? "INVALID_OPERATION", staged.diagnostics[0]?.message ?? "The 3D curve was refused.");
  return { ok: true, operation, solid: { kind: "curve3d", curveId, ...(existing === undefined ? {} : { featureId: existing.id }), ...report, lengthMm, strands } };
}
