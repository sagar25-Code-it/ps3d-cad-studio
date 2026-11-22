import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Curve3D, Curve3DProjection, DesignSolidFeature, WorkbenchOperation, WorkbenchProject } from "../packages/workbench-core/src/index.js";
import { applyWorkbenchOperation, dependentsOf, describeFeature, designOf, referenceStepOf, validateWorkbenchProject } from "../packages/workbench-core/src/index.js";
import { hitPointHandle, principalPlaneNormal, rayPlanePoint, snapToStep, type ViewportMeasurePoint } from "../packages/viewport-three/src/index.js";
import {
  blankPathForm, editedPathStep, evaluateCell, evaluatePathForm, gridAnchor, newPathCurve, nextRow, pathFormOfStep, pathHandles, pathPreviewSegments, rowAfterDrag, rowFromPick, type PathForm, type PathRow
} from "../apps/studio-web/src/curve3d-panel.js";
import { blankProjectionForm, evaluateProjectionForm, projectableCurves, projectableSketches, projectionFormOfStep, projectionName } from "../apps/studio-web/src/curve3d-projection-panel.js";
import { editedProjectionStep } from "../apps/studio-web/src/curve3d-tools.js";
import { followCurves3d, newProjectedCurve, resolveProjection } from "../apps/studio-web/src/curve3d-follow.js";
import { settleCurves3d } from "../apps/studio-web/src/curve3d-settle.js";
import { hasModifiers, rebuildSolidFeature, sketchLookupOf } from "../apps/studio-web/src/design-regeneration.js";
import { curveChoiceRuns, describeCurvePath, pathChoiceLabel, pathSketchChoices, sweepCurveChoices, sweepPathParams } from "../apps/studio-web/src/sweep-path-ui.js";
import { Curve3DPanel } from "../apps/studio-web/src/ui/Curve3DPanel.js";
import { ProjectCurvePanel } from "../apps/studio-web/src/ui/ProjectCurvePanel.js";
import { WorkbenchRibbon } from "../apps/studio-web/src/ui/WorkbenchRibbon.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import { blockProject, bodyOf } from "./body-edit-timeline.test.js";
import { circ, committedSketch, line, meshStats, solidFeature, solidOf } from "./pipeline-kit.js";

/**
 * The 3D path and Project to surface panels, without a window: the form model (typed and picked points, expressions, drags), the
 * viewport arithmetic behind the markers, the projection form, the choices a sweep path offers, the panels' markup, and the chain from
 * a solid's edit to a swept solid that follows a curve projected onto it.
 */

let serial = 0;
function run(project: WorkbenchProject, operation: { readonly kind: string } & Record<string, unknown>): WorkbenchProject {
  serial += 1;
  const result = applyWorkbenchOperation(project, { ...operation, operationId: `operation:test-curve3d-ui-${serial}`, expectedRevision: project.revision } as unknown as WorkbenchOperation);
  assert(result.ok, `${operation.kind} is accepted: ${result.ok ? "" : result.diagnostics[0]?.message ?? ""}`);
  return result.value.project;
}

const row = (x: string, y: string, z: string, extra: Partial<PathRow> = {}): PathRow => ({ x, y, z, ...extra });
const form = (rows: readonly PathRow[], extra: Partial<PathForm> = {}): PathForm => ({ ...blankPathForm(), rows, ...extra });
const empty = (): WorkbenchProject => committedSketch("datum:xy", [circ("c", 0, 0, 10)]).project;
const pick = (extra: Partial<ViewportMeasurePoint> & { readonly pointMm: readonly [number, number, number] }): ViewportMeasurePoint => ({ semanticId: null, ...extra });
const settings = { mode: "point" as const, snap: true, gridStepMm: 5, viewNormal: [0, 0, 1] as const };

export const curve3dUiTests: readonly TestCase[] = [
  {
    name: "Marker maths: the nearest marker within the pick radius is hit, a ray meets its plane, the plane facing the camera is chosen from the view, and grid snapping rounds to the step",
    run: () => {
      const handles = [{ id: 0, pointMm: [0, 0, 0] as const, planeNormalMm: [0, 0, 1] as const }, { id: 1, pointMm: [10, 0, 0] as const, planeNormalMm: [0, 0, 1] as const }];
      const toScreen = (point: readonly [number, number, number]): readonly [number, number] => [100 + point[0] * 4, 100 + point[1] * 4];
      equal(hitPointHandle(handles, toScreen, [141, 101])?.id, 1, "a click 1 px from the second marker takes it");
      equal(hitPointHandle(handles, toScreen, [120, 100]), undefined, "a click 20 px away from both takes none");
      equal(hitPointHandle(handles, () => undefined, [100, 100]), undefined, "a marker behind the camera cannot be hit");
      const hit = rayPlanePoint({ originMm: [3, 4, 100], directionMm: [0, 0, -1] }, [0, 0, 5], [0, 0, 2]);
      assert(hit !== undefined && hit[0] === 3 && hit[1] === 4 && hit[2] === 5, "a ray down Z meets the plane z = 5 straight below its origin");
      equal(rayPlanePoint({ originMm: [0, 0, 10], directionMm: [1, 0, 0] }, [0, 0, 0], [0, 0, 1]), undefined, "a ray parallel to the plane never meets it");
      equal(rayPlanePoint({ originMm: [0, 0, 10], directionMm: [0, 0, 1] }, [0, 0, 0], [0, 0, 1]), undefined, "a plane behind the ray is not met");
      equal(principalPlaneNormal(-45, 80).join(), "0,0,1", "looking down gives the XY plane");
      equal(principalPlaneNormal(0, 10).join(), "1,0,0", "from the +X side gives the YZ plane, facing the camera");
      equal(principalPlaneNormal(-90, 5).join(), "0,-1,0", "from the front (-Y) gives the XZ plane facing -Y");
      equal(snapToStep(12.4, 5), 10, "12.4 snaps to 10");
      equal(snapToStep(12.6, 5), 15, "12.6 snaps to 15");
      equal(snapToStep(-0.4, 5), 0, "a tiny negative value snaps to a plain zero");
      equal(snapToStep(7.3, 0), 7.3, "a step of zero leaves the value alone");
    }
  },
  {
    name: "A cell is a number, a decimal comma, or an expression over the parameters; the rows come to a path with the expressions recorded, the length, and a message naming the point and the fix",
    run: () => {
      const project = run(empty(), { kind: "set-design-parameters", parameters: [{ name: "reach", expression: "25 mm", unit: "mm", comment: "" }] });
      equal((evaluateCell(project, "12,5") as { value: number }).value, 12.5, "a decimal comma reads as a point");
      const expr = evaluateCell(project, "reach * 2");
      assert(expr.ok && expr.value === 50 && expr.expression === "reach * 2", "an expression is evaluated and kept as text");
      assert(!evaluateCell(project, "").ok && !evaluateCell(project, "reach +").ok, "blank and broken text are refused");
      const angle = evaluateCell(project, "90 deg");
      assert(!angle.ok && /length/u.test(angle.message), `an angle is not a coordinate: ${angle.ok ? "" : angle.message}`);
      const good = evaluatePathForm(project, form([row("0", "0", "0"), row("reach * 2", "0", "0"), row("50", "30", "reach")]));
      assert(good.ok && good.definition.points[1]![0] === 50 && good.definition.points[2]![2] === 25, "the points are worked out");
      assert(good.ok && good.expressions["p2x"] === "reach * 2" && good.expressions["p3z"] === "reach" && Object.keys(good.expressions).length === 2, "and the expressions are kept by field");
      near(good.ok ? good.lengthMm : 0, 50 + Math.hypot(30, 25), 1e-9, "the length is the sum of the segments");
      const one = evaluatePathForm(project, form([row("0", "0", "0")]));
      assert(!one.ok && /at least 2 points/u.test(one.message), "one point is refused");
      const closed = evaluatePathForm(project, form([row("0", "0", "0"), row("1", "0", "0")], { closed: true }));
      assert(!closed.ok && /closed path needs at least 3/u.test(closed.message), "a closed path of two points is refused");
      const bad = evaluatePathForm(project, form([row("0", "0", "0"), row("1", "abc", "0")]));
      assert(!bad.ok && /Point 2 Y/u.test(bad.message) && bad.row === 2, `the bad cell is named: ${bad.ok ? "" : bad.message}`);
      const far = evaluatePathForm(project, form([row("0", "0", "0"), row("100001", "0", "0")]));
      assert(!far.ok && /Point 2 X must be within 100000 mm/u.test(far.message), "a point beyond the envelope is refused with its limit");
      const many = evaluatePathForm(project, form(Array.from({ length: 501 }, (_, index) => row(String(index), "0", "0"))));
      assert(!many.ok && /at most 500/u.test(many.message), "501 points are refused");
      const tooMany = evaluatePathForm(project, form(Array.from({ length: 17 }, (_, index) => row("reach", String(index), "reach"))));
      assert(!tooMany.ok && /At most 32 values/u.test(tooMany.message), `more than 32 expressions are refused: ${tooMany.ok ? "" : tooMany.message}`);
    }
  },
  {
    name: "A path is created with its expressions as one step, edited through the form with expressions kept, and follows a parameter change",
    run: () => {
      let project = run(empty(), { kind: "set-design-parameters", parameters: [{ name: "reach", expression: "25 mm", unit: "mm", comment: "" }] });
      const evaluation = evaluatePathForm(project, form([row("0", "0", "0"), row("reach * 2", "0", "0"), row("50", "30", "10")], { name: "Cable", type: "spline" }));
      assert(evaluation.ok, "the form evaluates");
      if (!evaluation.ok) return;
      // The same two operations the panel chains into one project: add the curve, then bind its expressions.
      const added = run(project, { kind: "add-curve3d", curve: newPathCurve("curve3d:cable", "Cable", evaluation) });
      const step = referenceStepOf(designOf(added), "curve3d:cable")!;
      project = run(added, { kind: "update-design-reference", feature: { ...step, expressions: evaluation.expressions } });
      const reopened = pathFormOfStep(referenceStepOf(designOf(project), "curve3d:cable")!);
      assert(reopened !== undefined && reopened.rows[1]!.x === "reach * 2" && reopened.rows[0]!.x === "0" && reopened.type === "spline" && reopened.name === "Cable", "reopening the step shows the expression text, the type and the name");
      const changed = run(project, { kind: "set-design-parameters", parameters: [{ name: "reach", expression: "40 mm", unit: "mm", comment: "" }] });
      const definition = (changed.part.curves3d ?? [])[0]!.definition;
      assert(definition.kind === "path" && definition.points[1]![0] === 80, "the point follows the parameter");
      // Edit: move the third point, keep the expression, close the path.
      const second = evaluatePathForm(changed, { ...reopened!, closed: true, rows: reopened!.rows.map((entry, index) => index === 2 ? { ...entry, y: "45" } : entry) });
      assert(second.ok, "the edited form evaluates");
      if (!second.ok) return;
      const edited = editedPathStep(referenceStepOf(designOf(changed), "curve3d:cable")!, "Cable run", second);
      assert(edited.expressions?.["p2x"] === "reach * 2" && edited.name === "Cable run", "the edited step keeps the expression and takes the new name");
      const done = run(changed, { kind: "update-design-reference", feature: edited });
      const item = (done.part.curves3d ?? [])[0]!;
      assert(item.definition.kind === "path" && item.definition.closed && item.definition.points[2]![1] === 45 && item.name === "Cable run", "the part's curve follows the edited step");
      const plain = editedPathStep(referenceStepOf(designOf(done), "curve3d:cable")!, "Plain", { ...second, expressions: {} });
      assert(plain.expressions === undefined, "a form with only numbers leaves no expressions behind");
      assert(pathPreviewSegments(item.definition).length > 3, "the preview of a closed smooth path is its sampled loop");
    }
  },
  {
    name: "A click adds the row the pick mode asks for: a face point with its normal, a corner, the nearer end of an edge, or the grid plane with snapping; a click that misses says why",
    run: () => {
      const face = rowFromPick(pick({ pointMm: [12.34567, 8, 20], semanticId: "body:a", faceIndex: 3, normalMm: [0, 0, 1] }), settings);
      assert(face.row !== undefined && face.row.x === "12.3457" && face.row.z === "20" && face.row.normal?.join() === "0,0,1" && face.row.grid !== true, "a face point keeps its hit point and its face normal, and is not snapped");
      const grid = rowFromPick(pick({ pointMm: [12.4, 7.6, 3], normalMm: [0, 0, 1], onGrid: true }), settings);
      assert(grid.row !== undefined && grid.row.x === "10" && grid.row.y === "10" && grid.row.z === "3" && grid.row.grid === true, "a grid point snaps in its plane and keeps its level");
      const free = rowFromPick(pick({ pointMm: [12.4, 7.6, 3], normalMm: [0, 0, 1], onGrid: true }), { ...settings, snap: false });
      assert(free.row !== undefined && free.row.x === "12.4" && free.row.y === "7.6", "with snapping off the grid point is where the ray met the plane");
      const wall = rowFromPick(pick({ pointMm: [12.4, 7.6, 3], normalMm: [1, 0, 0], onGrid: true }), settings);
      assert(wall.row !== undefined && wall.row.x === "12.4" && wall.row.y === "10" && wall.row.z === "5", "on a plane facing X the in-plane coordinates Y and Z snap and X stays");
      const corner = rowFromPick(pick({ pointMm: [1, 1, 1], vertexTarget: { kind: "vertex", bodyId: "body:a", pointMm: [20, 15, 20], distancePx: 2 } }), { ...settings, mode: "vertex" });
      assert(corner.row !== undefined && corner.row.x === "20" && corner.row.y === "15", "a corner is taken exactly");
      const noCorner = rowFromPick(pick({ pointMm: [1, 1, 1] }), { ...settings, mode: "vertex" });
      assert(noCorner.row === undefined && /No corner/u.test(noCorner.reason), "no corner under the pointer is said so");
      const edge = rowFromPick(pick({ pointMm: [18, 15, 20], edgeTarget: { kind: "edge", bodyId: "body:a", chain: 1, segments: [{ a: [-20, 15, 20], b: [20, 15, 20], chain: 1 }], distanceMm: 0.1, concave: false } }), { ...settings, mode: "edge-end" });
      assert(edge.row !== undefined && edge.row.x === "20" && edge.row.y === "15", "the end of the edge nearer the click is taken");
      const other = rowFromPick(pick({ pointMm: [-17, 15, 20], edgeTarget: { kind: "edge", bodyId: "body:a", chain: 1, segments: [{ a: [-20, 15, 20], b: [20, 15, 20], chain: 1 }], distanceMm: 0.1, concave: false } }), { ...settings, mode: "edge-end" });
      assert(other.row !== undefined && other.row.x === "-20", "and the other end when the click is nearer to it");
      const noEdge = rowFromPick(pick({ pointMm: [0, 0, 0] }), { ...settings, mode: "edge-end" });
      assert(noEdge.row === undefined && /No edge/u.test(noEdge.reason), "no edge under the pointer is said so");
      const project = empty();
      const anchor = gridAnchor(project, form([row("1", "2", "3"), row("4", "5", "6")]));
      assert(anchor.join() === "4,5,6" && gridAnchor(project, blankPathForm()).join() === "0,0,0", "the next grid click lands in the plane through the last point (or the origin)");
      const next = nextRow(project, [row("4", "5", "6", { normal: [0, 0, 1] })]);
      assert(next.x === "14" && next.y === "5" && next.z === "6" && next.normal?.join() === "0,0,1", "Add point copies the last row 10 mm along X");
    }
  },
  {
    name: "Dragging a marker moves the point inside its plane: only the coordinates that moved change, a grid point snaps, an expression stays on a coordinate that did not move, and the markers carry the right planes",
    run: () => {
      const project = run(empty(), { kind: "set-design-parameters", parameters: [{ name: "reach", expression: "25 mm", unit: "mm", comment: "" }] });
      const start = row("reach", "10", "7", { grid: true, normal: [0, 0, 1] });
      const moved = rowAfterDrag(start, [25, 10, 7], [31.2, 18.9, 7], { snap: true, gridStepMm: 5, viewNormal: [0, 0, 1] });
      assert(moved.x === "30" && moved.y === "20" && moved.z === "7", "x and y snap to the step; z stays");
      const same = rowAfterDrag(start, [25, 10, 7], [25, 18.9, 7], { snap: true, gridStepMm: 5, viewNormal: [0, 0, 1] });
      assert(same.x === "reach" && same.y === "20", "a coordinate that did not move keeps its expression");
      const free = rowAfterDrag(row("1", "2", "3"), [1, 2, 3], [1.23456, 2, 9], { snap: true, gridStepMm: 5, viewNormal: [0, 0, 1] });
      assert(free.x === "1.2346" && free.z === "9", "a point that was not placed on the grid is not snapped");
      const handles = pathHandles(project, form([row("reach", "0", "0", { normal: [1, 0, 0] }), row("1", "x?", "3"), row("2", "2", "2")]), [0, 0, 1]);
      assert(handles.length === 2 && handles[0]!.id === 0 && handles[0]!.pointMm[0] === 25 && handles[0]!.planeNormalMm.join() === "1,0,0", "a row with a plane keeps it");
      assert(handles[1]!.id === 2 && handles[1]!.planeNormalMm.join() === "0,0,1", "a row without one moves in the plane facing the camera, and a row that does not evaluate has no marker");
    }
  },
  {
    name: "The projection form turns each target and direction into a projection, refuses what is missing with a sentence, and a projected step reopens as the form it was made from",
    run: () => {
      const { project, sketch } = committedSketch("datum:xy", [circ("c", 0, 0, 10), line("l", [0, 0], [30, 0])]);
      const base = blankProjectionForm(project);
      equal(base.sketchFeatureId, sketch.id, "the form starts on the newest finished sketch");
      const names = projectableSketches(project)[0]!.curves.map((curve) => curve.name).join();
      equal(names, "Circle 1,Line 1", "its curves are named by kind and order");
      const datum = evaluateProjectionForm(project, { ...base, datum: "xz", offset: "12" });
      assert(datum.ok && datum.projection.target.kind === "plane" && datum.projection.target.originMm.join() === "0,12,0" && datum.projection.target.normalMm.join() === "0,1,0", "an offset XZ plane is the plane y = 12");
      const typed = evaluateProjectionForm(project, { ...base, targetKind: "typed-plane", planeOrigin: ["0", "0", "5"], planeNormal: ["0", "0", "0"] });
      assert(!typed.ok && /normal cannot be zero/u.test(typed.message), "a zero normal is refused");
      const cyl = evaluateProjectionForm(project, { ...base, targetKind: "cylinder", cylinderAxis: ["0", "1", "0"], cylinderRadius: "-3" });
      assert(!cyl.ok && /radius must be above zero/u.test(cyl.message), "a negative radius is refused");
      const noFace = evaluateProjectionForm(project, { ...base, targetKind: "face" });
      assert(!noFace.ok && /Click a face/u.test(noFace.message), "a face target asks for the click");
      const toward = evaluateProjectionForm(project, { ...base, direction: "point", towardPoint: ["0", "0", "100"], samples: "64", tolerance: "0.05" });
      assert(toward.ok && toward.projection.direction.kind === "toward-point" && toward.projection.maxSamples === 64 && toward.projection.toleranceMm === 0.05, "a direction towards a point, the samples and the tolerance are kept");
      assert(!evaluateProjectionForm(project, { ...base, samples: "7" }).ok && !evaluateProjectionForm(project, { ...base, samples: "501" }).ok && !evaluateProjectionForm(project, { ...base, samples: "12.5" }).ok, "samples outside 8 to 500 or not whole are refused");
      assert(!evaluateProjectionForm(project, { ...base, tolerance: "0.0001" }).ok && !evaluateProjectionForm(project, { ...base, tolerance: "11" }).ok, "a tolerance outside 0.001 to 10 mm is refused");
      const some = evaluateProjectionForm(project, { ...base, entityIds: ["entity:l"], tolerance: "0.5 mm" });
      assert(some.ok && some.projection.source.kind === "sketch" && some.projection.source.entityIds?.join() === "entity:l" && some.expressions["tolerance"] === "0.5 mm", "chosen curves are recorded by id and an expression tolerance is kept as one");
      assert(!evaluateProjectionForm(project, { ...base, sketchFeatureId: "feature:nowhere" }).ok, "a sketch that is not there is refused");
      // A 3D curve source cannot project along a sketch normal.
      const withPath = run(project, { kind: "add-curve3d", curve: { id: "curve3d:p", name: "Route", visible: true, definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 40], [30, 0, 40]] } } });
      assert(projectableCurves(withPath).length === 1, "a 3D curve is offered as a source");
      const fromCurve = evaluateProjectionForm(withPath, { ...blankProjectionForm(withPath), sourceKind: "curve3d", curveId: "curve3d:p" });
      assert(!fromCurve.ok && /no sketch normal/u.test(fromCurve.message), "projecting a 3D curve along a sketch normal is refused with the reason");
      const ok = evaluateProjectionForm(withPath, { ...blankProjectionForm(withPath), sourceKind: "curve3d", curveId: "curve3d:p", direction: "z" });
      assert(ok.ok, "along Z it is fine");
      // The projected step reopens as its form.
      const floor = evaluateProjectionForm(project, { ...base, datum: "xy", offset: "12" });
      const made = newProjectedCurve(project, "curve3d:proj", "Shadow", (floor as { projection: Curve3DProjection }).projection);
      assert(made.ok, "the projection is made");
      if (!made.ok) return;
      const stepped = run(project, { kind: "add-curve3d", curve: made.curve });
      const reopened = projectionFormOfStep(referenceStepOf(designOf(stepped), "curve3d:proj")!, stepped);
      assert(reopened !== undefined && reopened.targetKind === "typed-plane" && reopened.planeOrigin.join() === "0,0,12" && reopened.name === "Shadow" && reopened.direction === "sketch-normal" && reopened.samples === "120", "the target becomes a typed plane, the rest is as it was");
      assert(projectionFormOfStep(referenceStepOf(designOf(run(stepped, { kind: "add-curve3d", curve: { id: "curve3d:q", name: "Q", visible: true, definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0], [1, 0, 0]] } } })), "curve3d:q")!, stepped) === undefined, "a typed path is not a projection form");
      const edit = evaluateProjectionForm(stepped, { ...reopened!, offset: "0", targetKind: "datum-plane", datum: "xy", name: "Floor" });
      assert(edit.ok, "the edited form evaluates");
      if (!edit.ok) return;
      const outcome = resolveProjection(stepped, edit.projection);
      assert(outcome.ok, "and resolves");
      if (!outcome.ok) return;
      const step = referenceStepOf(designOf(stepped), "curve3d:proj")!;
      const next = editedProjectionStep(step, "Floor", edit.projection, outcome.strands, outcome.missed, edit.expressions);
      const updated = run(stepped, { kind: "update-design-reference", feature: next });
      const curve = (updated.part.curves3d ?? []).find((entry) => entry.id === "curve3d:proj")!;
      assert(curve.name === "Floor" && curve.definition.kind === "projection" && curve.definition.projection.target.kind === "plane" && curve.definition.strands.every((strand) => strand.points.every((point) => point[2] === 0)), "the edit replaces the recipe and the result");
      equal(projectionName(project, edit.projection), "Projection of Sketch s1 onto plane", "a new projection is named from its sketch and its target");
    }
  },
  {
    name: "A sweep path can be a 3D curve: the menu offers it with its length, a curve in several runs asks which, and the path reference carries the curve flag",
    run: () => {
      const { project, sketch } = committedSketch("datum:xy", [circ("c", 0, 0, 10)]);
      const withPath = run(project, { kind: "add-curve3d", curve: { id: "curve3d:rail", name: "Rail", visible: true, definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0], [0, 0, 30], [0, 40, 30]] } } });
      const choices = sweepCurveChoices(withPath);
      assert(choices.length === 1 && choices[0]!.name === "Rail" && choices[0]!.strands.length === 1, "the 3D path is a choice");
      near(choices[0]!.strands[0]!.lengthMm, 70, 1e-9, "with its length");
      const offered = pathSketchChoices([sketch], sketch.sketch, null, choices);
      const rail = offered.find((choice) => choice.curve3d !== undefined)!;
      equal(rail.id, choices[0]!.stepId, "its id is the timeline step's id");
      equal(pathChoiceLabel(rail, (mm) => `${mm} mm`), "Rail (3D curve, 70 mm)", "it reads as a 3D curve with its length");
      assert(describeCurvePath(rail.curve3d!, []).ok, "a curve of one run needs no pick");
      equal(curveChoiceRuns(rail.curve3d!).length, 1, "and offers its run");
      const split = { stepId: "feature:x", name: "Split", strands: [{ name: "A part 1", lengthMm: 5 }, { name: "A part 2", lengthMm: 8 }] };
      const ask = describeCurvePath(split, []);
      assert(!ask.ok && /Tick the run/u.test(ask.message), "a curve in two runs asks which to follow");
      const chosen = describeCurvePath(split, ["A part 2"]);
      assert(chosen.ok && chosen.lengthMm === 8, "and reports the length of the run picked");
      const params = sweepPathParams(rail.id, [], "feature:working", true);
      assert(params.sweepPath?.curve3d === true && params.sweepPath.sketchFeatureId === rail.id && params.sweepPath.entityIds.length === 0, "the path reference names the step and carries the flag");
      const run2 = sweepPathParams(rail.id, ["A part 2", "extra"], "feature:working", true);
      assert(run2.sweepPath?.entityIds.join() === "A part 2", "at most one run is kept");
      const sketchParams = sweepPathParams("feature:s9", ["entity:a"], "feature:working");
      assert(sketchParams.sweepPath?.curve3d === undefined, "a sketch path carries no curve flag");
      const hidden = run(withPath, { kind: "set-design-feature-suppressed", featureId: rail.id, suppressed: true });
      equal(sweepCurveChoices(hidden).length, 0, "a suppressed curve is not offered");
    }
  },
  {
    name: "Edits that change what a projection reads are replayed: a projected curve or a sweep along a 3D curve makes the timeline replay on every change",
    run: () => {
      const { project } = committedSketch("datum:xy", [circ("c", 0, 0, 10)]);
      equal(hasModifiers(project), false, "a plain sketch needs no replay");
      const projection = run(project, { kind: "add-curve3d", curve: (() => { const made = newProjectedCurve(project, "curve3d:floor", "Floor", { source: { kind: "sketch", sketchFeatureId: "feature:s1" }, target: { kind: "plane", originMm: [0, 0, 5], normalMm: [0, 0, 1] }, direction: { kind: "sketch-normal" }, toleranceMm: 0.01, maxSamples: 64 }); assert(made.ok, "made"); return (made as { readonly curve: Curve3D }).curve; })() });
      equal(hasModifiers(projection), true, "a projected curve is replayed with every change");
      const path = run(project, { kind: "add-curve3d", curve: { id: "curve3d:rail", name: "Rail", visible: true, definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0], [0, 0, 30]] } } });
      equal(hasModifiers(path), false, "a typed path alone needs none");
      const feature = solidFeature("sweep", committedSketch("datum:xy", [circ("p", 0, 0, 3)]).sketch, { sweepPath: { sketchFeatureId: referenceStepOf(designOf(path), "curve3d:rail")!.id, entityIds: [], curve3d: true }, valueMm: 1 });
      equal(hasModifiers({ ...path, design: { ...designOf(path), features: [...designOf(path).features, feature] } }), true, "a sweep along a 3D curve is replayed when the curve is edited");
    }
  },
  {
    name: "A sweep along a curve projected onto a box follows an edit of the box: the curve is worked out again, the sweep is rebuilt from it, and an unchanged design records nothing",
    run: async () => {
      const { project: blockOnly, base } = await blockProject(20);
      // A vertical rail 30 mm tall in the XZ plane, projected along Y onto the box (20 mm tall): the part of it within the box lands on the front face.
      const railSketch = committedSketch("datum:xz", [line("rail", [0, 0], [0, 30])], { project: blockOnly, featureId: "feature:rail" }).project;
      const body = bodyOf(railSketch);
      const projection: Curve3DProjection = { source: { kind: "sketch", sketchFeatureId: "feature:rail" }, target: { kind: "body", bodyId: body.id }, direction: { kind: "axis", axis: "y" }, toleranceMm: 0.01, maxSamples: 32 };
      const made = newProjectedCurve(railSketch, "curve3d:rail-on-box", "Rail on box", projection);
      assert(made.ok, `the projection works: ${made.ok ? "" : made.message}`);
      if (!made.ok) return;
      let project = run(railSketch, { kind: "add-curve3d", curve: made.curve });
      equal(await settleCurves3d(project), project, "nothing changed, so nothing is recorded");
      const rail = referenceStepOf(designOf(project), "curve3d:rail-on-box")!;
      const withProfile = committedSketch("datum:xy", [circ("p", 0, 15, 1)], { project, featureId: "feature:profile" });
      project = withProfile.project;
      const sweep: DesignSolidFeature = { ...solidFeature("sweep", withProfile.sketch, { sweepPath: { sketchFeatureId: rail.id, entityIds: [], curve3d: true }, valueMm: 1 }), id: "feature:rail-sweep", bodyId: "body:rail-sweep" };
      const built = await rebuildSolidFeature(sweep, withProfile.sketch, "#b9c2c8", sketchLookupOf(designOf(project)));
      assert(built.ok, `the sweep along the projected curve builds: ${built.ok ? "" : built.message}`);
      if (!built.ok) return;
      project = run(project, { kind: "add-design-solid", feature: sweep, body: solidOf(built) });
      const before = meshStats(project.part.generalBodies!.find((entry) => entry.id === "body:rail-sweep")!);
      assert(before.hi[2] > 18 && before.hi[2] < 20.5, `the tube reaches the box's top, 20 mm, and no further (${before.hi[2].toFixed(2)})`);
      // The box gets taller: the extrude is rebuilt, then the curve follows and the sweep is rebuilt from it.
      const taller: DesignSolidFeature = { ...base, valueMm: 35 };
      const rebuilt = await rebuildSolidFeature(taller, designOf(project).features.find((feature) => feature.id === "feature:sketch-1") as never);
      assert(rebuilt.ok, "the taller box builds");
      if (!rebuilt.ok) return;
      project = run(project, { kind: "update-design-solid", feature: taller, body: rebuilt.body });
      const settled = await settleCurves3d(project);
      const curve = (settled.part.curves3d ?? []).find((entry) => entry.id === "curve3d:rail-on-box")!;
      assert(curve.definition.kind === "projection" && curve.definition.missed.length === 0 && Math.max(...curve.definition.strands[0]!.points.map((point) => point[2])) > 29.9, "the whole 30 mm rail now lands on the box, and nothing missed");
      const after = meshStats(settled.part.generalBodies!.find((entry) => entry.id === "body:rail-sweep")!);
      assert(after.hi[2] > 29 && after.hi[2] < 31, `and the sweep was rebuilt on it (${after.hi[2].toFixed(2)})`);
      assert(followCurves3d(settled) === settled, "followed again, the project is unchanged");
    }
  },
  {
    name: "The path and projection panels render bounded and docked with labelled fields, expression feedback, the pick settings, the readout with the misses by curve, and the right button text",
    run: () => {
      const project = run(empty(), { kind: "set-design-parameters", parameters: [{ name: "reach", expression: "25 mm", unit: "mm", comment: "" }] });
      const noop = (): void => undefined;
      const pathHtml = renderToStaticMarkup(createElement(Curve3DPanel, {
        open: true, editing: false, project, form: form([row("0", "0", "0"), row("reach * 2", "0", "0"), row("50", "30", "10")], { name: "Cable" }), onForm: noop, picking: true, onPicking: noop, pickMode: "point", onPickMode: noop, snap: true, onSnap: noop, gridStep: "5", onGridStep: noop,
        note: "Point 3 placed on a face.", busy: false, onAddPoint: noop, onApply: noop, onClose: noop
      }));
      assert(/class="[^"]*feature-edit-dock/u.test(pathHtml) && /role="region"/u.test(pathHtml), "it is the docked frame the Edit panel uses, not a modal");
      for (const label of ["Path name", "Path type", "Closed path", "Point 1 X", "Point 3 Z", "Remove point 2", "Click in the view adds points", "What a click takes", "Snap grid clicks to the step", "Grid step in millimetres"]) assert(pathHtml.includes(`aria-label="${label}"`), `the field "${label}" is labelled`);
      assert(pathHtml.includes("= 50 mm"), "an expression shows what it comes to");
      assert(/3 points, 81\.6\d* mm long/u.test(pathHtml), "the length is shown");
      assert(pathHtml.includes("Create path") && !pathHtml.includes("Update path"), "a new path says Create path");
      assert(pathHtml.includes("Point 3 placed on a face."), "the last click's note is shown");
      const bad = renderToStaticMarkup(createElement(Curve3DPanel, { open: true, editing: true, project, form: form([row("0", "0", "0")], { name: "Cable" }), onForm: noop, picking: false, onPicking: noop, pickMode: "point", onPickMode: noop, snap: false, onSnap: noop, gridStep: "5", onGridStep: noop, note: "", busy: false, onAddPoint: noop, onApply: noop, onClose: noop }));
      assert(bad.includes("Update path") && /at least 2 points/u.test(bad) && /<button class="primary" disabled/u.test(bad), "an edit says Update path, and with one point the button is off and the reason is shown");
      assert(renderToStaticMarkup(createElement(Curve3DPanel, { open: false, editing: false, project, form: blankPathForm(), onForm: noop, picking: false, onPicking: noop, pickMode: "point", onPickMode: noop, snap: false, onSnap: noop, gridStep: "5", onGridStep: noop, note: "", busy: false, onAddPoint: noop, onApply: noop, onClose: noop })) === "", "closed, it renders nothing");

      const withSketch = committedSketch("datum:xy", [circ("c", 0, 0, 10), line("l", [0, 0], [30, 0])]).project;
      const projectHtml = renderToStaticMarkup(createElement(ProjectCurvePanel, {
        open: true, editing: false, project: withSketch, form: blankProjectionForm(withSketch), onForm: noop,
        readout: { ok: true, summary: "2 curves landed, 14 points, 91.4 mm long; 12 samples missed the surface.", missed: ["Circle 1: 12 of 120 samples missed"] }, pickingTarget: false, onPickTarget: noop, busy: false, onApply: noop, onClose: noop
      }));
      for (const label of ["Projection name", "What to project", "Sketch to project", "Circle 1", "Surface to project onto", "Origin plane", "Plane offset in millimetres", "Projection direction", "Samples per curve", "Simplification tolerance in millimetres"]) assert(projectHtml.includes(`aria-label="${label}"`), `the field "${label}" is labelled`);
      assert(projectHtml.includes("Circle 1: 12 of 120 samples missed") && projectHtml.includes("12 samples missed the surface"), "the misses are listed by curve with their counts");
      assert(projectHtml.includes(">Project<") || projectHtml.includes("Project</button>"), "the button says Project");
      const faceHtml = renderToStaticMarkup(createElement(ProjectCurvePanel, { open: true, editing: true, project: withSketch, form: { ...blankProjectionForm(withSketch), targetKind: "cylinder" }, onForm: noop, readout: { ok: false, summary: "Nothing landed on the target: 120 samples missed it.", missed: [] }, pickingTarget: false, onPickTarget: noop, busy: false, onApply: noop, onClose: noop }));
      assert(faceHtml.includes("Cylinder radius in millimetres") && faceHtml.includes("Update projection") && /<button class="primary" disabled/u.test(faceHtml), "a cylinder target shows its fields; an edit says Update projection; nothing landed turns the button off");
    }
  },
  {
    name: "The 3D curve commands are in the Part toolbar's Construct panel, the panels are bounded by the window, and nothing in them prompts, logs or goes below 12 px",
    run: () => {
      const ribbon = renderToStaticMarkup;
      assert(typeof ribbon === "function" && typeof WorkbenchRibbon === "function", "the ribbon module loads");
      const source = readFileSync("apps/studio-web/src/ui/WorkbenchRibbon.tsx", "utf8");
      const construct = source.slice(source.indexOf('<RibbonPanel label="Construct"'), source.indexOf('<RibbonPanel label="Inspect"'));
      assert(construct.includes('label="3D Path"') && construct.includes('label="Project to Surface"') && !/label="Project to Surface"[^\n]*disabled/u.test(construct), "both commands are large buttons of Construct, and start instead of sitting disabled");
      const css = readFileSync("apps/studio-web/src/styles/curve3d.css", "utf8");
      assert(!/font-size:\s*(?:[0-9]|1[01])(?:\.\d+)?px/u.test(css) && !/\d+(?:dvh|vh|vw)/u.test(css), "no text under 12 px and no layout rule keyed on a share of the window in the panel styles");
      assert(css.includes("overflow-y: auto"), "the panel content scrolls inside the bounded dock");
      for (const file of ["curve3d-tools.tsx", "curve3d-panel.ts", "curve3d-projection-panel.ts", "curve3d-follow.ts", "curve3d-settle.ts", "ui/Curve3DPanel.tsx", "ui/ProjectCurvePanel.tsx"]) {
        const text = readFileSync(`apps/studio-web/src/${file}`, "utf8");
        assert(!/window\.prompt|window\.confirm|console\.|eval\(/u.test(text), `${file} has no browser prompt, console output or eval`);
      }
    }
  }
];

/** A pipe has no command of its own in PS3D: a ring profile swept along a 3D curve is the pipe, and its volume is the ring's area times the length. */
export const curve3dPipeTests: readonly TestCase[] = [
  {
    name: "A ring profile swept along a typed 3D path is a pipe of the expected volume that follows an edit of the path",
    run: async () => {
      const { project: withProfile, sketch } = committedSketch("datum:xy", [circ("o", 0, 0, 4), circ("i", 0, 0, 3)]);
      let project = run(withProfile, { kind: "add-curve3d", curve: { id: "curve3d:centre", name: "Centre line", visible: true, definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0], [0, 0, 30], [0, 40, 30]] } } });
      const centre = referenceStepOf(designOf(project), "curve3d:centre")!;
      const feature = solidFeature("sweep", sketch, { sweepPath: { sketchFeatureId: centre.id, entityIds: [], curve3d: true }, valueMm: 1 }, 1);
      const built = await rebuildSolidFeature(feature, sketch, "#b9c2c8", sketchLookupOf(designOf(project)));
      assert(built.ok, `the pipe builds: ${built.ok ? "" : built.message}`);
      if (!built.ok) return;
      near(meshStats(solidOf(built)).volume / (Math.PI * (16 - 9) * 70), 1, 0.01, "the pipe's volume is the ring's area times the centre line's length");
      project = run(project, { kind: "add-design-solid", feature, body: solidOf(built) });
      const longer = run(project, { kind: "update-design-reference", feature: { ...centre, reference: { kind: "curve", definition: { kind: "path", type: "polyline", closed: false, points: [[0, 0, 0], [0, 0, 30], [0, 60, 30]] } } } });
      const rebuilt = await rebuildSolidFeature(feature, sketch, "#b9c2c8", sketchLookupOf(designOf(longer)));
      assert(rebuilt.ok, "the pipe rebuilds on the edited path");
      if (!rebuilt.ok) return;
      near(meshStats(solidOf(rebuilt)).volume / (Math.PI * 7 * 90), 1, 0.01, "and follows the longer centre line");
    }
  }
];

export const curve3dProjectionHistoryTests: readonly TestCase[] = [
  {
    name: "A projected curve is deleted with the solid it lands on, listed as built on it, hidden when that solid's step is suppressed, and survives save and reload with its misses",
    run: async () => {
      const { project: blockOnly } = await blockProject(20);
      const withSketch = committedSketch("datum:xy", [circ("wide", 0, 0, 18)], { project: blockOnly, featureId: "feature:wide" }).project;
      const body = bodyOf(withSketch);
      const top = body.brep!.faces.find((face) => /top/iu.test(face.role) || /top/iu.test(face.key))!;
      const made = newProjectedCurve(withSketch, "curve3d:wide-top", "Wide on top", { source: { kind: "sketch", sketchFeatureId: "feature:wide" }, target: { kind: "face", bodyId: body.id, faceKey: top.key }, direction: { kind: "sketch-normal" }, toleranceMm: 0.01, maxSamples: 120 });
      assert(made.ok, "the projection works");
      if (!made.ok) return;
      const project = run(withSketch, { kind: "add-curve3d", curve: made.curve });
      const history = designOf(project);
      const curveStep = referenceStepOf(history, "curve3d:wide-top")!;
      const baseStep = history.features.find((feature) => feature.kind === "extrude")!;
      const dependants = dependentsOf(history, baseStep.id);
      assert(dependants.some((feature) => feature.id === curveStep.id), "the curve is listed as built on the solid's step");
      const deleted = run(project, { kind: "delete-design-feature", featureId: baseStep.id });
      assert(!(deleted.part.curves3d ?? []).some((curve) => curve.id === "curve3d:wide-top"), "deleting the solid deletes the curve projected onto it");
      const hidden = run(project, { kind: "set-design-feature-suppressed", featureId: baseStep.id, suppressed: true });
      assert((hidden.part.curves3d ?? []).every((curve) => !curve.visible), "suppressing the solid's step hides the curve that follows it");
      const reloaded = validateWorkbenchProject(JSON.parse(JSON.stringify(project)) as unknown);
      assert(reloaded.ok, `the project reloads: ${reloaded.ok ? "" : reloaded.diagnostics[0]?.message ?? ""}`);
      if (!reloaded.ok) return;
      const before = (project.part.curves3d ?? [])[0]!.definition;
      const after = (reloaded.value.part.curves3d ?? [])[0]!.definition;
      equal(JSON.stringify(after), JSON.stringify(before), "the projection comes back exactly, strands and misses included");
      assert(after.kind === "projection" && after.missed.length === 1 && after.missed[0]!.curve === "Circle 1" && after.missed[0]!.missed > 0, "with its misses named by curve");
      assert(describeFeature(designOf(reloaded.value), referenceStepOf(designOf(reloaded.value), "curve3d:wide-top")!).includes("samples missed"), "the timeline describes the misses");
    }
  }
];
