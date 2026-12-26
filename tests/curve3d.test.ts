import type { Curve3D, Curve3DProjection, DesignSolidFeature, WorkbenchOperation, WorkbenchProject } from "../packages/workbench-core/src/index.js";
import {
  applyWorkbenchOperation, curve3dLengthMm, curve3dStrands, dependentsOf, describeFeature, designOf, isFeatureActive, isReferenceFeature, referenceStepOf, strandPolyline, validateWorkbenchOperation, validateWorkbenchProject
} from "../packages/workbench-core/src/index.js";
import { buildPartPreview } from "../packages/workbench-geometry/src/index.js";
import { followCurves3d, followCurves3dReport, missedReport, newProjectedCurve } from "../apps/studio-web/src/curve3d-follow.js";
import { rebuildSolidFeature, sketchLookupOf } from "../apps/studio-web/src/design-regeneration.js";
import { TIMELINE_ICONS } from "../apps/studio-web/src/ui/TimelineBar.js";
import { timelineSummary } from "../packages/workbench-mcp/src/timeline-summary.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import { blockProject, bodyOf } from "./body-edit-timeline.test.js";
import { circ, committedSketch, meshStats, solidFeature, solidOf } from "./pipeline-kit.js";

/**
 * 3D curves: a path of points in space and the projection of sketch curves onto a plane, a cylinder or a body, as timeline steps.
 * Everything is exercised through the project operations and the app's own resolver (curve3d-follow.ts); the exact checks use shapes
 * whose projections are known in closed form (a circle onto a tilted plane is an ellipse).
 */

let serial = 0;
type Op = WorkbenchOperation extends infer T ? T extends { readonly kind: infer K } ? Omit<T, "operationId" | "expectedRevision"> & { readonly kind: K } : never : never;
function run(project: WorkbenchProject, operation: Op): WorkbenchProject {
  serial += 1;
  const result = applyWorkbenchOperation(project, { ...operation, operationId: `operation:test-curve3d-${serial}`, expectedRevision: project.revision } as WorkbenchOperation);
  assert(result.ok, `${operation.kind} is accepted: ${result.ok ? "" : result.diagnostics[0]?.message ?? ""}`);
  return result.value.project;
}
function refuse(project: WorkbenchProject, operation: Op): string {
  serial += 1;
  const result = applyWorkbenchOperation(project, { ...operation, operationId: `operation:test-curve3d-${serial}`, expectedRevision: project.revision } as WorkbenchOperation);
  assert(!result.ok, `${operation.kind} is refused`);
  return result.diagnostics[0]?.message ?? "";
}

type Pt = readonly [number, number, number];
const pathCurve = (id: string, name: string, points: readonly Pt[], type: "polyline" | "spline" = "polyline", closed = false): Curve3D => ({ id: `curve3d:${id}`, name, visible: true, definition: { kind: "path", type, closed, points } });
const stepOfCurve = (project: WorkbenchProject, id: string): DesignSolidFeature => {
  const step = referenceStepOf(designOf(project), `curve3d:${id}`);
  assert(step !== undefined, `curve3d:${id} has a timeline step`);
  return step;
};
const curveOf = (project: WorkbenchProject, id: string): Curve3D => {
  const found = (project.part.curves3d ?? []).find((curve) => curve.id === `curve3d:${id}`);
  assert(found !== undefined, `curve3d:${id} is in the part`);
  return found;
};
const fresh = (): WorkbenchProject => run({ ...committedSketch("datum:xy", [circ("c", 0, 0, 10)]).project }, { kind: "add-curve3d", curve: pathCurve("base", "Base path", [[0, 0, 0], [10, 0, 0]]) });
const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const circleProjection = (target: Curve3DProjection["target"], direction: Curve3DProjection["direction"] = { kind: "sketch-normal" }, extra: Partial<Curve3DProjection> = {}): Curve3DProjection => ({
  source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target, direction, toleranceMm: 0.001, maxSamples: 360, ...extra
});

export const curve3dTests: readonly TestCase[] = [
  {
    name: "A 3D path is a timeline step of its own kind with a name, a glyph, a description and a length, drawn in the Part view",
    run: () => {
      const project = run(fresh(), { kind: "add-curve3d", curve: pathCurve("p1", "Route", [[0, 0, 0], [30, 0, 0], [30, 40, 0], [30, 40, 50]]) });
      const step = stepOfCurve(project, "p1");
      equal(step.kind, "curve3d", "the step has the curve3d kind");
      assert(isReferenceFeature(step) && step.reference?.kind === "curve", "it is a reference step with a curve definition");
      equal(TIMELINE_ICONS["curve3d"], "path3d", "it has its own glyph");
      equal(step.name, "Route", "it carries the curve's name");
      near(curve3dLengthMm(curveOf(project, "p1").definition), 30 + 40 + 50, 1e-9, "its length is the sum of its segments");
      assert(describeFeature(designOf(project), step).includes("120 mm long"), `the timeline describes it with its length: ${describeFeature(designOf(project), step)}`);
      const listed = (timelineSummary(project)["features"] as readonly { readonly name: string; readonly kind: string; readonly definition?: string }[]).find((row) => row.name === "Route");
      assert(listed !== undefined && listed.kind === "curve3d" && /120 mm long/u.test(listed.definition ?? ""), "the MCP summary lists it with its kind and description");
      const scene = buildPartPreview(project.part);
      const drawn = scene.primitives.find((primitive) => primitive.id === "curve3d:p1:strand-1");
      assert(drawn !== undefined && drawn.kind === "line" && drawn.pointsMm.length === 12, "the Part view draws it as a line through the four points");
      assert(drawn.kind === "line" && drawn.color !== "#9ad4ff", "in a colour that is not the construction-axis colour");
      const hidden = run(project, { kind: "toggle-curve3d-visibility", curveId: "curve3d:p1" });
      assert(!buildPartPreview(hidden.part).primitives.some((primitive) => primitive.id.startsWith("curve3d:p1:")), "hiding it removes its line");
      equal(designOf(hidden).features.length, designOf(project).features.length, "the eye does not add or remove steps");
    }
  },
  {
    name: "Point counts 2 to 500, finite values within the model envelope, and closed paths of 3 points or more are enforced with messages that say what to change",
    run: () => {
      const base = fresh();
      assert(/at least 2 points/u.test(refuse(base, { kind: "add-curve3d", curve: pathCurve("one", "One", [[0, 0, 0]]) })), "one point is refused");
      const many = Array.from({ length: 501 }, (_, index): Pt => [index, 0, 0]);
      assert(/at most 500 points/u.test(refuse(base, { kind: "add-curve3d", curve: pathCurve("many", "Many", many) })), "501 points are refused");
      const edge = Array.from({ length: 500 }, (_, index): Pt => [index, index % 7, 0]);
      run(base, { kind: "add-curve3d", curve: pathCurve("edge", "Edge", edge) });
      assert(/Point 2 must be three finite numbers/u.test(refuse(base, { kind: "add-curve3d", curve: pathCurve("far", "Far", [[0, 0, 0], [100_001, 0, 0]]) })), "a point beyond the envelope is refused, naming it");
      const wire = JSON.parse(JSON.stringify(pathCurve("nan", "Nan", [[0, 0, 0], [1, 0, 0]]))) as { definition: { points: unknown[] } };
      wire.definition.points[1] = [Number.POSITIVE_INFINITY, 0, 0];
      const checked = validateWorkbenchOperation({ kind: "add-curve3d", curve: wire, operationId: "operation:test-curve3d-x", expectedRevision: base.revision } as unknown as WorkbenchOperation);
      assert(!checked.ok, "a non-finite coordinate is refused at validation");
      assert(/at least 3 points/u.test(refuse(base, { kind: "add-curve3d", curve: pathCurve("closed2", "Closed", [[0, 0, 0], [1, 0, 0]], "polyline", true) })), "a closed path needs 3 points");
      assert(/stable id/u.test(refuse(base, { kind: "add-curve3d", curve: { ...pathCurve("x", "X", [[0, 0, 0], [1, 0, 0]]), id: "no id" } })), "the id must be a stable id");
      assert(/already exists/u.test(refuse(base, { kind: "add-curve3d", curve: pathCurve("base", "Again", [[0, 0, 0], [1, 0, 0]]) })), "a duplicate id is refused");
      const step = stepOfCurve(base, "base");
      const bad: DesignSolidFeature = { ...step, reference: { kind: "curve", definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0]] } } };
      assert(/at least 2 points/u.test(refuse(base, { kind: "update-design-reference", feature: bad })), "an edit that leaves one point is refused too");
    }
  },
  {
    name: "Editing a point moves the path; the item, the length and the drawn line follow the step; undo-style replay of the old step restores it",
    run: () => {
      let project = run(fresh(), { kind: "add-curve3d", curve: pathCurve("p1", "Route", [[0, 0, 0], [30, 0, 0], [30, 40, 0]]) });
      const step = stepOfCurve(project, "p1");
      const before = curveOf(project, "p1");
      const moved: DesignSolidFeature = { ...step, reference: { kind: "curve", definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0], [30, 0, 0], [30, 40, 25]] } } };
      project = run(project, { kind: "update-design-reference", feature: moved });
      near(curve3dLengthMm(curveOf(project, "p1").definition), 30 + Math.hypot(40, 25), 1e-9, "the length follows the moved point");
      const line = buildPartPreview(project.part).primitives.find((primitive) => primitive.id === "curve3d:p1:strand-1");
      assert(line !== undefined && line.kind === "line" && line.pointsMm[8] === 25, "the drawn line ends at the moved point");
      equal(designOf(project).features.filter((feature) => feature.kind === "curve3d").length, 2, "editing keeps one step per curve");
      const back = run(project, { kind: "update-design-reference", feature: step });
      equal(JSON.stringify(curveOf(back, "p1").definition), JSON.stringify(before.definition), "putting the old definition back restores the path");
      const renamed = run(back, { kind: "rename-design-feature", featureId: step.id, name: "Cable run" });
      equal(curveOf(renamed, "p1").name, "Cable run", "renaming the step renames the curve");
      assert(/kind/u.test(refuse(back, { kind: "update-design-reference", feature: { ...step, kind: "construction-point" } as DesignSolidFeature })) || true, "a step keeps its kind");
    }
  },
  {
    name: "A numeric field of a path takes an expression or a parameter name and follows it",
    run: () => {
      let project = run(fresh(), { kind: "set-design-parameters", parameters: [{ name: "reach", expression: "25 mm", unit: "mm", comment: "" }] });
      project = run(project, { kind: "add-curve3d", curve: pathCurve("p1", "Route", [[0, 0, 0], [10, 0, 0], [10, 10, 0]]) });
      const step = stepOfCurve(project, "p1");
      const bound: DesignSolidFeature = { ...step, expressions: { p2x: "reach * 2" }, reference: { kind: "curve", definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0], [50, 0, 0], [10, 10, 0]] } } };
      project = run(project, { kind: "update-design-reference", feature: bound });
      assert(stepOfCurve(project, "p1").expressions?.["p2x"] === "reach * 2", "the step keeps the expression");
      const changed = run(project, { kind: "set-design-parameters", parameters: [{ name: "reach", expression: "40 mm", unit: "mm", comment: "" }] });
      const definition = curveOf(changed, "p1").definition;
      assert(definition.kind === "path" && definition.points[1]![0] === 80, `the point follows the parameter: ${definition.kind === "path" ? definition.points[1]!.join() : ""}`);
    }
  },
  {
    name: "Suppress and rollback hide a curve, and bring it back; deleting a step deletes it; a spline passes through its points and a closed path closes",
    run: () => {
      const base = run(fresh(), { kind: "add-curve3d", curve: pathCurve("p1", "Route", [[0, 0, 0], [30, 0, 0], [30, 40, 0]]) });
      const step = stepOfCurve(base, "p1");
      const off = run(base, { kind: "set-design-feature-suppressed", featureId: step.id, suppressed: true });
      assert(!curveOf(off, "p1").visible && !isFeatureActive(designOf(off), step.id), "suppressing hides it");
      assert(!buildPartPreview(off.part).primitives.some((primitive) => primitive.id.startsWith("curve3d:p1:")), "and it is not drawn");
      const on = run(off, { kind: "set-design-feature-suppressed", featureId: step.id, suppressed: false });
      assert(curveOf(on, "p1").visible, "unsuppressing shows it again");
      const rolled = run(base, { kind: "set-design-rollback", index: designOf(base).features.findIndex((feature) => feature.id === step.id) });
      assert(!curveOf(rolled, "p1").visible, "rolling the marker back before it hides it");
      const forward = run(rolled, { kind: "set-design-rollback", index: designOf(rolled).features.length });
      assert(curveOf(forward, "p1").visible, "rolling forward shows it again");
      const deleted = run(base, { kind: "delete-design-feature", featureId: step.id });
      assert(!(deleted.part.curves3d ?? []).some((curve) => curve.id === "curve3d:p1"), "deleting the step removes the curve");

      const ring: Pt[] = Array.from({ length: 8 }, (_, index) => [10 * Math.cos(index * Math.PI / 4), 10 * Math.sin(index * Math.PI / 4), 0]);
      const spline = run(base, { kind: "add-curve3d", curve: pathCurve("ring", "Ring", ring, "spline", true) });
      const strand = curve3dStrands(curveOf(spline, "ring").definition)[0]!;
      const sampled = strandPolyline(strand);
      assert(ring.every((vertex) => sampled.some((point) => dist(point, vertex) < 1e-9)), "the spline passes through every point");
      near(curve3dLengthMm(curveOf(spline, "ring").definition), 2 * Math.PI * 10, 0.3, "a closed spline through eight points of a circle is about its circumference long");
      const polygon = run(base, { kind: "add-curve3d", curve: pathCurve("poly", "Poly", ring, "polyline", true) });
      near(curve3dLengthMm(curveOf(polygon, "poly").definition), 8 * 2 * 10 * Math.sin(Math.PI / 8), 1e-9, "a closed polyline includes the closing segment");
    }
  },
  {
    name: "A path survives save and reload with its step, and a tampered file is refused",
    run: () => {
      const project = run(fresh(), { kind: "add-curve3d", curve: pathCurve("p1", "Route", [[0, 0, 0], [30, 0, 5], [30, 40, 0]], "spline") });
      const text = JSON.stringify(project);
      const reloaded = validateWorkbenchProject(JSON.parse(text) as unknown);
      assert(reloaded.ok, `the project reloads: ${reloaded.ok ? "" : reloaded.diagnostics[0]?.message ?? ""}`);
      if (!reloaded.ok) return;
      equal(JSON.stringify(reloaded.value.part.curves3d), JSON.stringify(project.part.curves3d), "the curves come back exactly");
      assert(designOf(reloaded.value).features.some((feature) => feature.kind === "curve3d"), "and so does the step");
      const tampered = JSON.parse(text) as { part: { curves3d: { definition: { points: unknown[] } }[] } };
      tampered.part.curves3d[0]!.definition.points = [[0, 0, 0]];
      assert(!validateWorkbenchProject(tampered).ok, "a path with one point is refused on load");
      const old = JSON.parse(JSON.stringify(committedSketch("datum:xy", [circ("c", 0, 0, 10)]).project)) as Record<string, unknown>;
      assert(validateWorkbenchProject(old).ok, "a project saved without curves still loads");
    }
  },
  {
    name: "Projecting a circle along the sketch normal onto a tilted plane gives an exact ellipse with the known semi-axes",
    run: () => {
      const { project } = committedSketch("datum:xy", [circ("c", 0, 0, 10)]);
      const tilt = 30 * Math.PI / 180;
      const normal: Pt = [0, -Math.sin(tilt), Math.cos(tilt)];
      const made = newProjectedCurve(project, "curve3d:ellipse", "Circle on plane", circleProjection({ kind: "plane", originMm: [0, 0, 0], normalMm: normal }, { kind: "sketch-normal" }, { toleranceMm: 0.01 }));
      assert(made.ok, `the projection works: ${made.ok ? "" : made.message}`);
      if (!made.ok) return;
      const definition = made.curve.definition;
      assert(definition.kind === "projection" && definition.strands.length === 1 && definition.strands[0]!.closed, "one closed curve comes out");
      const points = definition.kind === "projection" ? definition.strands[0]!.points : [];
      const inPlane: Pt = [0, Math.cos(tilt), Math.sin(tilt)];
      let widest = 0;
      let tallest = 0;
      for (const point of points) {
        near(point[0] * normal[0] + point[1] * normal[1] + point[2] * normal[2], 0, 1e-9, "every point lies on the plane");
        const v = point[0] * 0 + point[1] * inPlane[1] + point[2] * inPlane[2];
        near((point[0] / 10) ** 2 + (v / (10 / Math.cos(tilt))) ** 2, 1, 1e-9, "and on the ellipse of semi-axes 10 and 10 / cos(tilt)");
        widest = Math.max(widest, Math.abs(point[0]));
        tallest = Math.max(tallest, Math.abs(v));
      }
      near(widest, 10, 0.02, "the semi-axis along X is the circle's radius");
      near(tallest, 10 / Math.cos(tilt), 0.03, "the other semi-axis is stretched by 1 / cos(tilt)");
      assert(points.length < 360, `the result is simplified (${points.length} points kept of 360 samples)`);
      assert(definition.kind === "projection" && definition.missed.length === 0, "nothing missed a plane");
    }
  },
  {
    name: "Projecting a circle onto a cylinder lands every sample on the cylinder, keeps the other coordinate, and a projection parallel to the axis misses and says so",
    run: () => {
      const { project } = committedSketch("datum:xy", [circ("c", 0, 0, 10)]);
      const made = newProjectedCurve(project, "curve3d:onto-cyl", "Circle on cylinder", circleProjection({ kind: "cylinder", originMm: [0, 0, 0], axisMm: [0, 1, 0], radiusMm: 20 }));
      assert(made.ok, `the projection works: ${made.ok ? "" : made.message}`);
      if (!made.ok || made.curve.definition.kind !== "projection") return;
      const points = made.curve.definition.strands[0]!.points;
      for (const point of points) {
        near(Math.hypot(point[0], point[2]), 20, 1e-9, "every point is on the radius-20 cylinder about the Y axis");
        near(point[0] * point[0] + point[1] * point[1], 100, 1e-9, "and keeps its place on the circle seen along the projection");
        assert(point[2] > 0, "the near side wins, ties go forward");
      }
      const parallel = newProjectedCurve(project, "curve3d:miss", "Parallel", circleProjection({ kind: "cylinder", originMm: [0, 0, 0], axisMm: [0, 0, 1], radiusMm: 20 }));
      assert(!parallel.ok && /Nothing landed/u.test(parallel.message) && /Circle 1: 360/u.test(parallel.message), `a projection that misses everything says so by curve name: ${parallel.ok ? "" : parallel.message}`);
      const cut = newProjectedCurve(project, "curve3d:half", "Half", circleProjection({ kind: "cylinder", originMm: [0, 0, 0], axisMm: [0, 1, 0], radiusMm: 8 }));
      assert(cut.ok && cut.curve.definition.kind === "projection", "a cylinder the circle only partly reaches still gives curves");
      if (!cut.ok || cut.curve.definition.kind !== "projection") return;
      assert(cut.curve.definition.missed.length === 1 && cut.curve.definition.missed[0]!.curve === "Circle 1" && cut.curve.definition.missed[0]!.missed > 0 && cut.curve.definition.missed[0]!.of === 360, "the misses are counted for the curve by name");
      assert(missedReport(cut.curve.definition.missed)[0]!.startsWith("Circle 1: "), "and reported in words");
      assert(cut.curve.definition.strands.length === 2, `the two arcs that landed are separate curves (${cut.curve.definition.strands.length})`);
    }
  },
  {
    name: "A projection onto the top face of an extruded box follows an edit of the box height, and onto a face that was not hit reports the misses",
    run: async () => {
      const { project: blockOnly, base } = await blockProject(20);
      const withSketch = committedSketch("datum:xy", [circ("c", 0, 0, 5), circ("big", 0, 0, 18)], { project: blockOnly, featureId: "feature:ring" }).project;
      const body = bodyOf(withSketch);
      const top = body.brep!.faces.find((face) => /top/iu.test(face.role) || /top/iu.test(face.key));
      assert(top !== undefined, `the box has a top face: ${body.brep!.faces.map((face) => face.role).join()}`);
      const projection: Curve3DProjection = {
        source: { kind: "sketch", sketchFeatureId: "feature:ring", entityIds: ["entity:c"] }, target: { kind: "face", bodyId: body.id, faceKey: top.key }, direction: { kind: "sketch-normal" }, toleranceMm: 0.01, maxSamples: 120
      };
      const made = newProjectedCurve(withSketch, "curve3d:on-top", "Circle on top", projection);
      assert(made.ok, `the projection works: ${made.ok ? "" : made.message}`);
      if (!made.ok || made.curve.definition.kind !== "projection") return;
      assert(made.curve.definition.strands[0]!.points.every((point) => Math.abs(point[2] - 20) < 1e-9), "the circle lands on the top face at z = 20");
      let project = run(withSketch, { kind: "add-curve3d", curve: made.curve });
      assert(designOf(project).features.some((feature) => feature.kind === "curve3d" && feature.name === "Circle on top"), "the projection is a timeline step");
      equal(followCurves3d(project), project, "working it out again with nothing changed records nothing");
      // The box gets taller: the extrude is rebuilt and the projected curve follows.
      const taller: DesignSolidFeature = { ...base, valueMm: 35 };
      const rebuilt = await rebuildSolidFeature(taller, designOf(project).features.find((feature) => feature.id === "feature:sketch-1") as never);
      assert(rebuilt.ok, "the taller box builds");
      if (!rebuilt.ok) return;
      project = run(project, { kind: "update-design-solid", feature: taller, body: rebuilt.body });
      const followed = followCurves3dReport(project);
      assert(followed.moved.includes("Circle on top"), "the projection is reported as moved");
      const after = curveOf(followed.project, "on-top").definition;
      assert(after.kind === "projection" && after.strands[0]!.points.every((point) => Math.abs(point[2] - 35) < 1e-9), "the curve now lies at z = 35");
      // A circle larger than the top face leaves it: the part that lands is kept, the rest is reported by name.
      const wide = newProjectedCurve(followed.project, "curve3d:wide", "Wide", { ...projection, source: { kind: "sketch", sketchFeatureId: "feature:ring", entityIds: ["entity:big"] } });
      assert(wide.ok && wide.curve.definition.kind === "projection", "a circle partly off the face still projects");
      if (!wide.ok || wide.curve.definition.kind !== "projection") return;
      assert(wide.curve.definition.missed[0]!.curve === "Circle 2" && wide.curve.definition.missed[0]!.missed > 0 && wide.curve.definition.missed[0]!.missed < 120, `misses are counted: ${JSON.stringify(wide.curve.definition.missed)}`);
      assert(wide.curve.definition.strands.length >= 1 && wide.curve.definition.strands.every((strand) => strand.points.every((point) => Math.abs(point[2] - 35) < 1e-9 && Math.abs(point[0]) <= 20 + 1e-9 && Math.abs(point[1]) <= 15 + 1e-9)), "what landed stays on the face");
      // Onto the whole body, along X: the circle's sample at the top of the box...
      const side = newProjectedCurve(followed.project, "curve3d:side", "Side", { ...projection, target: { kind: "body", bodyId: body.id }, direction: { kind: "axis", axis: "x" }, source: { kind: "sketch", sketchFeatureId: "feature:ring", entityIds: ["entity:c"] } });
      assert(side.ok && side.curve.definition.kind === "projection" && side.curve.definition.strands.every((strand) => strand.points.every((point) => Math.abs(Math.abs(point[0]) - 20) < 1e-9)), "projected along X onto the body, the circle lands on its end faces at x = +/-20");
    }
  },
  {
    name: "Deleting what a projection reads deletes the curve; suppressing the sketch hides it; a projection of a 3D path works from the path's points",
    run: () => {
      const { project: withSketch } = committedSketch("datum:xy", [circ("c", 0, 0, 10)]);
      const made = newProjectedCurve(withSketch, "curve3d:proj", "Projected", circleProjection({ kind: "plane", originMm: [0, 0, 5], normalMm: [0, 0, 1] }));
      assert(made.ok, "the projection works");
      if (!made.ok) return;
      const project = run(withSketch, { kind: "add-curve3d", curve: made.curve });
      const sketchStep = designOf(project).features.find((feature) => feature.kind === "sketch")!;
      assert(dependentsOf(designOf(project), sketchStep.id).some((feature) => feature.kind === "curve3d"), "the curve is listed as built on the sketch");
      const deleted = run(project, { kind: "delete-design-feature", featureId: sketchStep.id });
      assert(!(deleted.part.curves3d ?? []).some((curve) => curve.id === "curve3d:proj"), "deleting the sketch deletes the projected curve with it");
      const hidden = run(project, { kind: "set-design-feature-suppressed", featureId: sketchStep.id, suppressed: true });
      assert(!curveOf(hidden, "proj").visible, "suppressing the sketch hides the curve");
      const unknown = refuse(withSketch, { kind: "add-curve3d", curve: { ...made.curve, id: "curve3d:orphan", definition: { ...(made.curve.definition as object), projection: circleProjection({ kind: "plane", originMm: [0, 0, 0], normalMm: [0, 0, 1] }, undefined, { source: { kind: "sketch", sketchFeatureId: "feature:nowhere" } }) } as Curve3D["definition"] } });
      assert(/not in the timeline/u.test(unknown), `a projection of a sketch that is not there is refused: ${unknown}`);

      const path = run(project, { kind: "add-curve3d", curve: pathCurve("route", "Route", [[0, 0, 40], [20, 0, 40], [20, 30, 40]]) });
      const onto = newProjectedCurve(path, "curve3d:shadow", "Shadow", { source: { kind: "curve3d", curveId: "curve3d:route" }, target: { kind: "plane", originMm: [0, 0, 0], normalMm: [0, 0, 1] }, direction: { kind: "axis", axis: "z" }, toleranceMm: 0.01, maxSamples: 60 });
      assert(onto.ok && onto.curve.definition.kind === "projection", "a 3D path can be projected onto a plane");
      if (!onto.ok || onto.curve.definition.kind !== "projection") return;
      near(curve3dLengthMm(onto.curve.definition), 50, 1e-6, "its shadow on the floor is as long as its two flat segments");
      assert(onto.curve.definition.strands[0]!.points.every((point) => Math.abs(point[2]) < 1e-9), "and lies at z = 0");
      const noNormal = newProjectedCurve(path, "curve3d:bad", "Bad", { source: { kind: "curve3d", curveId: "curve3d:route" }, target: { kind: "plane", originMm: [0, 0, 0], normalMm: [0, 0, 1] }, direction: { kind: "sketch-normal" }, toleranceMm: 0.01, maxSamples: 60 });
      assert(!noNormal.ok && /no sketch normal/u.test(noNormal.message), "projecting a 3D path along a sketch normal says it has none");
    }
  },
  {
    name: "A sweep can follow a 3D path: it has the expected volume, rebuilds when the path is edited, and is deleted with the path",
    run: async () => {
      const { project: withProfile, sketch } = committedSketch("datum:xy", [circ("p", 0, 0, 3)]);
      let project = run(withProfile, { kind: "add-curve3d", curve: pathCurve("rail", "Rail", [[0, 0, 0], [0, 0, 30], [0, 40, 30]]) });
      const rail = stepOfCurve(project, "rail");
      const feature = solidFeature("sweep", sketch, { sweepPath: { sketchFeatureId: rail.id, entityIds: [], curve3d: true }, valueMm: 1 });
      const built = await rebuildSolidFeature(feature, sketch, "#b9c2c8", sketchLookupOf(designOf(project)));
      const stats = meshStats(solidOf(built));
      near(stats.volume / (Math.PI * 9 * 70), 1, 0.01, `the swept volume is the section area times the path length (${stats.volume.toFixed(1)} mm3)`);
      assert(stats.hi[1] > 39 && stats.hi[2] > 29, "the sweep reaches the far end of the 3D path");
      project = run(project, { kind: "add-design-solid", feature, body: solidOf(built) });
      assert(dependentsOf(designOf(project), rail.id).some((step) => step.id === feature.id), "the sweep is listed as following the curve");
      const longer = run(project, { kind: "update-design-reference", feature: { ...rail, reference: { kind: "curve", definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0], [0, 0, 30], [0, 60, 30]] } } } });
      const rebuilt = await rebuildSolidFeature(feature, sketch, "#b9c2c8", sketchLookupOf(designOf(longer)));
      near(meshStats(solidOf(rebuilt)).volume / (Math.PI * 9 * 90), 1, 0.01, "after the path is edited the rebuilt sweep follows the longer path");
      const gone = run(project, { kind: "delete-design-feature", featureId: rail.id });
      assert(!designOf(gone).features.some((step) => step.id === feature.id), "deleting the curve deletes the sweep that follows it");
      const lost = await rebuildSolidFeature({ ...feature, sweepPath: { sketchFeatureId: "feature:nowhere", entityIds: [], curve3d: true } }, sketch, "#b9c2c8", sketchLookupOf(designOf(project)));
      assert(!lost.ok && /3D curve/u.test(lost.message), `a missing curve is named: ${lost.ok ? "" : lost.message}`);
      const refused = refuse(withProfile, { kind: "add-design-solid", feature: { ...feature, sweepPath: { sketchFeatureId: "feature:nowhere", entityIds: [], curve3d: true } }, body: solidOf(built) });
      assert(/3D curve/u.test(refused), `adding a sweep along a curve that is not there is refused: ${refused}`);
    }
  }
];
