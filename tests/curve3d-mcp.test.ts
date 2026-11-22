import type { WorkbenchProject } from "../packages/workbench-core/src/index.js";
import { designOf, referenceStepOf } from "../packages/workbench-core/src/index.js";
import { PS3D_AI_COMMAND_RECIPES, WORKBENCH_MCP_TOOLS, createPs3dCollaborationGuide, handleWorkbenchMcpTool } from "../packages/workbench-mcp/src/index.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import { blockProject, bodyOf } from "./body-edit-timeline.test.js";
import { circ, committedSketch } from "./pipeline-kit.js";

type Json = Record<string, unknown>;

/**
 * The MCP route to 3D curves: ps3d_prepare_design_solid with solid.kind "curve3d" builds a typed path or a projection (worked out on the
 * server, the part a client without a browser cannot do), returns the ready operation with a report, and the usual receipt and apply steps
 * take it. Point counts, finite values within the envelope, unknown fields and missing references are refused with the reason.
 */

async function ack(): Promise<{ readonly manifestSha256: string; readonly understood: true }> {
  const guide = await createPs3dCollaborationGuide();
  return { manifestSha256: String(guide["manifestSha256"]), understood: true };
}

async function prepare(project: WorkbenchProject, solid: Json): Promise<Awaited<ReturnType<typeof handleWorkbenchMcpTool>>> {
  return handleWorkbenchMcpTool("ps3d_prepare_design_solid", { project, solid, guideAcknowledgement: await ack() });
}

async function prepareAndApply(project: WorkbenchProject, solid: Json): Promise<{ readonly project: WorkbenchProject; readonly report: Json; readonly operation: Json }> {
  const prepared = await prepare(project, solid);
  assert(prepared.isError !== true, `the curve is prepared: ${JSON.stringify(prepared.structuredContent).slice(0, 400)}`);
  const operation = prepared.structuredContent["operation"] as Json;
  const applied = await handleWorkbenchMcpTool("ps3d_apply_preview", { project, operation, receipt: prepared.structuredContent["receipt"], confirmed: true, guideAcknowledgement: await ack() });
  assert(applied.isError !== true, `the prepared curve applies: ${JSON.stringify(applied.structuredContent).slice(0, 400)}`);
  return { project: applied.structuredContent["project"] as WorkbenchProject, report: prepared.structuredContent["solid"] as Json, operation };
}

const message = (result: Awaited<ReturnType<typeof handleWorkbenchMcpTool>>): string => JSON.stringify(result.structuredContent);

export const curve3dMcpTests: readonly TestCase[] = [
  {
    name: "MCP a 3D path is prepared with its length, applies as a timeline step, and a later call changes that step",
    run: async () => {
      const base = committedSketch("datum:xy", [circ("c", 0, 0, 10)]).project;
      const made = await prepareAndApply(base, { kind: "curve3d", name: "Cable run", path: { points: [[0, 0, 0], [30, 0, 0], [30, 40, 0], [30, 40, 50]], type: "polyline" } });
      equal(made.operation["kind"], "add-curve3d", "the tool returns the add-curve3d operation");
      near(made.report["lengthMm"] as number, 120, 1e-6, "the report gives the length");
      equal(made.report["points"], 4, "and the number of points");
      const curves = made.project.part.curves3d ?? [];
      assert(curves.length === 1 && curves[0]!.name === "Cable run", "the curve is in the returned project");
      const step = referenceStepOf(designOf(made.project), curves[0]!.id);
      assert(step !== undefined && step.kind === "curve3d" && step.name === "Cable run", "and it is a timeline step of the curve3d kind");
      const changed = await prepareAndApply(made.project, { kind: "curve3d", featureId: step!.id, path: { points: [[0, 0, 0], [30, 0, 0], [30, 40, 0]], type: "spline" } });
      equal(changed.operation["kind"], "update-design-reference", "a featureId changes the existing step");
      const after = (changed.project.part.curves3d ?? [])[0]!;
      assert(after.definition.kind === "path" && after.definition.type === "spline" && after.definition.points.length === 3 && after.name === "Cable run", "the step has the new points and type and keeps its name");
      equal(designOf(changed.project).features.filter((feature) => feature.kind === "curve3d").length, 1, "still one step");
      const wrongKind = await prepare(changed.project, { kind: "curve3d", featureId: step!.id, projection: { source: { kind: "curve3d", curveId: after.id }, target: { kind: "plane", originMm: [0, 0, 0], normalMm: [0, 0, 1] }, direction: { kind: "axis", axis: "z" } } });
      assert(wrongKind.isError === true && /typed 3D path/u.test(message(wrongKind)), `a path step is not turned into a projection: ${message(wrongKind)}`);
    }
  },
  {
    name: "MCP point counts 2 to 500, finite values within the envelope, closed paths, unknown fields and a missing reference are refused with the reason",
    run: async () => {
      const base = committedSketch("datum:xy", [circ("c", 0, 0, 10)]).project;
      const refused = async (solid: Json, pattern: RegExp, what: string): Promise<void> => {
        const result = await prepare(base, solid);
        assert(result.isError === true && pattern.test(message(result)), `${what}: ${message(result).slice(0, 300)}`);
      };
      await refused({ kind: "curve3d", path: { points: [[0, 0, 0]] } }, /at least 2 points/u, "one point is refused");
      await refused({ kind: "curve3d", path: { points: Array.from({ length: 501 }, (_, index) => [index, 0, 0]) } }, /at most 500 points/u, "501 points are refused");
      await refused({ kind: "curve3d", path: { points: [[0, 0, 0], [100001, 0, 0]] } }, /Point 2 must be three finite numbers/u, "a point beyond the envelope is refused, naming it");
      await refused({ kind: "curve3d", path: { points: [[0, 0, 0], [1, "x", 0]] } }, /Point 2/u, "a non-number is refused");
      await refused({ kind: "curve3d", path: { points: [[0, 0, 0], [1, 0, 0]], closed: true } }, /at least 3 points/u, "a closed path of two points is refused");
      await refused({ kind: "curve3d", path: { points: [[0, 0, 0], [1, 0, 0]], type: "bezier" } }, /polyline|spline/u, "an unknown type is refused");
      await refused({ kind: "curve3d", path: { points: [[0, 0, 0], [1, 0, 0]], colour: "red" } }, /unsupported field/u, "an unknown field of the path is refused");
      await refused({ kind: "curve3d", name: "x", colour: "red", path: { points: [[0, 0, 0], [1, 0, 0]] } }, /unsupported field/u, "an unknown field of the request is refused");
      await refused({ kind: "curve3d" }, /exactly one of path/u, "neither a path nor a projection is refused");
      await refused({ kind: "curve3d", path: { points: [[0, 0, 0], [1, 0, 0]] }, projection: {} }, /exactly one of path/u, "both are refused");
      await refused({ kind: "curve3d", featureId: "feature:nowhere", path: { points: [[0, 0, 0], [1, 0, 0]] } }, /featureId must be the timeline step of a 3D curve/u, "a step that is not there is refused");
      await refused({ kind: "curve3d", projection: { source: { kind: "sketch", sketchFeatureId: "feature:nowhere" }, target: { kind: "plane", originMm: [0, 0, 0], normalMm: [0, 0, 1] }, direction: { kind: "sketch-normal" } } }, /no longer in the timeline/u, "a sketch that is not there is refused");
      await refused({ kind: "curve3d", projection: { source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target: { kind: "plane", originMm: [0, 0, 0], normalMm: [0, 0, 0] }, direction: { kind: "sketch-normal" } } }, /not well formed/u, "a plane with no normal is refused");
      await refused({ kind: "curve3d", projection: { source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target: { kind: "plane", originMm: [0, 0, 0], normalMm: [0, 0, 1] }, direction: { kind: "sketch-normal" }, maxSamples: 5 } }, /not well formed/u, "too few samples are refused");
      await refused({ kind: "curve3d", projection: { source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target: { kind: "plane", originMm: [0, 0, 0], normalMm: [0, 0, 1] }, direction: { kind: "sketch-normal" }, toleranceMm: 50 } }, /not well formed/u, "a tolerance beyond 10 mm is refused");
      await refused({ kind: "curve3d", projection: { source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target: { kind: "body", bodyId: "general-body:none" }, direction: { kind: "sketch-normal" } } }, /no longer in the part/u, "a body that is not there is refused");
      // Not shown in the shape of a solid: the solid route is untouched.
      const solid = await prepare(base, { kind: "extrude", sketchFeatureId: "feature:s1", valueMm: 5 });
      assert(solid.isError !== true, "a solid is still prepared the way it was");
    }
  },
  {
    name: "MCP a circle is projected onto a tilted plane as an exact ellipse, onto a cylinder, and a projection that partly misses reports the misses by curve name",
    run: async () => {
      const base = committedSketch("datum:xy", [circ("c", 0, 0, 10)]).project;
      const tilt = 30 * Math.PI / 180;
      const ellipse = await prepareAndApply(base, { kind: "curve3d", name: "Circle on slope", projection: { source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target: { kind: "plane", originMm: [0, 0, 0], normalMm: [0, -Math.sin(tilt), Math.cos(tilt)] }, direction: { kind: "sketch-normal" }, toleranceMm: 0.005, maxSamples: 360 } });
      equal(ellipse.operation["kind"], "add-curve3d", "the projection is added as a 3D curve");
      const curve = (ellipse.project.part.curves3d ?? [])[0]!;
      assert(curve.definition.kind === "projection" && curve.definition.strands.length === 1 && curve.definition.missed.length === 0, "one closed curve lands and nothing missed");
      const points = curve.definition.kind === "projection" ? curve.definition.strands[0]!.points : [];
      const inPlane = [0, Math.cos(tilt), Math.sin(tilt)] as const;
      for (const point of points) near((point[0] / 10) ** 2 + ((point[1] * inPlane[1] + point[2] * inPlane[2]) / (10 / Math.cos(tilt))) ** 2, 1, 1e-9, "every point is on the ellipse of semi-axes 10 and 10 / cos(tilt)");
      assert(ellipse.report["curves"] === 1 && ellipse.report["missedSamples"] === 0, "the report counts the curves that landed and the misses");

      const cylinder = await prepareAndApply(base, { kind: "curve3d", projection: { source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target: { kind: "cylinder", originMm: [0, 0, 0], axisMm: [0, 1, 0], radiusMm: 8 }, direction: { kind: "sketch-normal" }, maxSamples: 120 } });
      const missed = cylinder.report["missed"] as string[];
      assert((cylinder.report["missedSamples"] as number) > 0 && missed.length === 1 && /^Circle 1: \d+ of 120 samples missed$/u.test(missed[0]!), `the misses are named by curve: ${missed.join("; ")}`);
      assert((cylinder.report["strands"] as Json[]).length === 2, "the two arcs that landed are separate curves");

      const parallel = await prepare(base, { kind: "curve3d", projection: { source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target: { kind: "cylinder", originMm: [0, 0, 0], axisMm: [0, 0, 1], radiusMm: 20 }, direction: { kind: "sketch-normal" } } });
      assert(parallel.isError === true && /Nothing landed/u.test(message(parallel)) && /Circle 1: 120 of 120 samples missed/u.test(message(parallel)), `a projection that meets nothing says so, with the counts: ${message(parallel)}`);
    }
  },
  {
    name: "MCP a projection onto a face of a solid is prepared and applies, and a sweep along the 3D curve is prepared with the existing solid route",
    run: async () => {
      const { project: blockOnly } = await blockProject(20);
      const withSketch = committedSketch("datum:xy", [circ("ring", 0, 0, 5)], { project: blockOnly, featureId: "feature:ring" }).project;
      const body = bodyOf(withSketch);
      const top = body.brep!.faces.find((face) => /top/iu.test(face.role) || /top/iu.test(face.key))!;
      const onTop = await prepareAndApply(withSketch, { kind: "curve3d", name: "Ring on top", projection: { source: { kind: "sketch", sketchFeatureId: "feature:ring" }, target: { kind: "face", bodyId: body.id, faceKey: top.key }, direction: { kind: "sketch-normal" } } });
      const curve = (onTop.project.part.curves3d ?? [])[0]!;
      assert(curve.definition.kind === "projection" && curve.definition.strands[0]!.points.every((point) => Math.abs(point[2] - 20) < 1e-9), "the circle lands on the top face at z = 20");
      const step = referenceStepOf(designOf(onTop.project), curve.id)!;
      // A sweep along a typed 3D path, through the unchanged solid route.
      const profile = committedSketch("datum:xy", [circ("p", 0, 0, 3)], { project: onTop.project, featureId: "feature:profile" }).project;
      const railed = await prepareAndApply(profile, { kind: "curve3d", name: "Rail", path: { points: [[0, 0, 0], [0, 0, 30], [0, 40, 30]], type: "polyline" } });
      const rail = referenceStepOf(designOf(railed.project), (railed.project.part.curves3d ?? []).find((entry) => entry.name === "Rail")!.id)!;
      const sweep = await handleWorkbenchMcpTool("ps3d_prepare_design_solid", { project: railed.project, solid: { kind: "sweep", sketchFeatureId: "feature:profile", valueMm: 1, sweepPath: { sketchFeatureId: rail.id, entityIds: [], curve3d: true } }, guideAcknowledgement: await ack() });
      assert(sweep.isError !== true, `the sweep along the 3D path is prepared: ${message(sweep).slice(0, 300)}`);
      const solid = sweep.structuredContent["solid"] as Json;
      near(solid["volumeMm3"] as number, Math.PI * 9 * 70, Math.PI * 9 * 70 * 0.01, "its volume is the section area times the path length");
      assert(step.kind === "curve3d", "the projected curve is a step as well");
    }
  },
  {
    name: "MCP the tool, its schema, the recipe and the capability list describe 3D curves, and the timeline summary reports them with their length",
    run: async () => {
      const tool = WORKBENCH_MCP_TOOLS.find((entry) => entry.name === "ps3d_prepare_design_solid")!;
      const solid = ((tool.inputSchema["properties"] as Json)["solid"]) as Json;
      const variants = solid["oneOf"] as Json[];
      assert(Array.isArray(variants) && variants.length === 2, "the solid argument is a solid or a 3D curve");
      const schema = JSON.stringify(variants[1]);
      for (const needle of ["curve3d", "minItems\":2", "maxItems\":500", "sketch-normal", "toward-point", "cylinder", "maxSamples", "toleranceMm"]) assert(schema.includes(needle), `the 3D curve schema mentions ${needle}`);
      assert(/curve3d/u.test(tool.description), "the tool description says it also builds 3D curves");
      const recipe = PS3D_AI_COMMAND_RECIPES.find((entry) => entry.id === "ai-command:part-curve3d");
      assert(recipe !== undefined && recipe.mcpTool === "ps3d_prepare_design_solid" && /sweepPath/u.test(recipe.note) && /constraints/u.test(recipe.note), "there is a recipe that names the route, the sweep path and the limit");
      const base = committedSketch("datum:xy", [circ("c", 0, 0, 10)]).project;
      const made = await prepareAndApply(base, { kind: "curve3d", name: "Route", path: { points: [[0, 0, 0], [30, 0, 0], [30, 40, 50]] } });
      const inspected = await handleWorkbenchMcpTool("ps3d_inspect_project", { project: made.project });
      const features = (inspected.structuredContent["timeline"] as { features?: Json[] } | undefined)?.features ?? [];
      const listed = features.find((row) => row["name"] === "Route");
      assert(listed !== undefined && listed["kind"] === "curve3d" && /\d+(\.\d+)? mm long/u.test(String(listed["definition"])), `inspect lists the curve with its length: ${JSON.stringify(listed)}`);
    }
  }
];
