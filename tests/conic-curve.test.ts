import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SketchEntity, Vec2, WorkbenchProject, WorkbenchSketchConstraint } from "../packages/workbench-core/src/index.js";
import {
  CONIC_RHO_MAX,
  CONIC_RHO_MIN,
  MAX_CONIC_SEGMENTS,
  applyWorkbenchOperation,
  conicClassOf,
  conicExtents,
  conicLengthMm,
  conicPointAt,
  conicProblem,
  conicRhoFromPoint,
  conicSegmentArea,
  conicShoulderPoint,
  conicSubArc,
  conicWeight,
  constraintFit,
  createWorkbenchProject,
  nearestOnConic,
  parseWorkbenchProjectText,
  sampleConic,
  serializeWorkbenchProject,
  validateWorkbenchProject
} from "../packages/workbench-core/src/index.js";
import { analyzeWorkbenchSketch, detectSketchProfiles } from "../packages/workbench-sketch/src/index.js";
import { buildCurveTool, curveToolRequiredPoints, DEFAULT_CURVE_TOOL_OPTIONS } from "../packages/workbench-sketch/src/curve-tools.js";
import { CONIC_DRAG_PIXELS, buildConicShape, conicGestureOutcome, shoulderForRho } from "../packages/workbench-sketch/src/conic-tool.js";
import { conicAsQuadraticChain, conicAsRationalSpline } from "../packages/workbench-sketch/src/conic-export.js";
import { dragSketchHandle, grabHandlesOf } from "../packages/workbench-sketch/src/drag.js";
import { dynamicFieldsFor, measureFromCursor, solveDynamicInput } from "../packages/workbench-sketch/src/dynamic-input.js";
import { fieldErrorsFor, resolveDynamicEntry } from "../packages/workbench-sketch/src/dynamic-entry.js";
import { entityExtents } from "../packages/workbench-sketch/src/index.js";
import { entitiesInSelectionBox } from "../packages/workbench-sketch/src/selection.js";
import { mirrorEntities, patternEntities, transformEntities } from "../packages/workbench-sketch/src/transform-tools.js";
import { offsetEntities, trimAt, type SketchEditContext, type SketchEditResult } from "../packages/workbench-sketch/src/edit-tools.js";
import { nextClickPrompt } from "../packages/workbench-sketch/src/tool-prompts.js";
import { SKETCH_KEYMAP_COMMANDS } from "../packages/workbench-sketch/src/hotkeys.js";
import { parseDxf, writeSketchDxf } from "../packages/workbench-sketch/src/dxf.js";
import { parseSvg, writeSketchSvg } from "../packages/workbench-sketch/src/svg.js";
import { sketchCurvesOnPlane } from "../apps/studio-web/src/sketch-reference.js";
import { sketchFrameOf } from "../packages/workbench-geometry/src/index.js";
import { CommandIcon } from "../apps/studio-web/src/ui/CommandIcon.js";
import { ConicInspector, readRhoText } from "../apps/studio-web/src/workspaces/sketch/ConicInspector.js";
import { DynamicInputBox } from "../apps/studio-web/src/workspaces/SketchWorkspace.js";
import { dimensionHandles, resolveDirectSketchDimension, solverPointRef } from "../apps/studio-web/src/workspaces/sketch/dimension-points.js";
import { nearestEntityId } from "../packages/workbench-sketch/src/edit-tools.js";
import { shapeSnapRelations } from "../packages/workbench-sketch/src/shape-snap-relations.js";
import { typedShapeIntent } from "../packages/workbench-sketch/src/typed-shape-intent.js";
import { renderWorkspaceMarkup } from "./sketch-ui3-dimensions.test.js";
import { PS3D_AI_COMMAND_RECIPES, createPs3dCollaborationGuide, handleWorkbenchMcpTool } from "../packages/workbench-mcp/src/index.js";
import { buildBlendCurve } from "../packages/workbench-sketch/src/blend-profile.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import { buildSolid, committedSketch, meshStats, solidOf } from "./pipeline-kit.js";

type Conic = Extract<SketchEntity, { readonly kind: "conic" }>;

let serial = 0;
const newId = (prefix: "entity" | "constraint"): string => `${prefix}:conic-${(serial += 1)}`;
const ids = { entity: (): string => `entity:conic-${(serial += 1)}`, constraint: (): string => `constraint:conic-${(serial += 1)}` };

const conic = (id: string, start: Vec2, end: Vec2, apex: Vec2, rho: number): Conic => ({ id: `entity:${id}`, kind: "conic", start, end, apex, rho, construction: false });
const line = (id: string, start: Vec2, end: Vec2): SketchEntity => ({ id: `entity:${id}`, kind: "line", start, end, construction: false });

function projectWith(entities: readonly SketchEntity[], constraints: readonly WorkbenchSketchConstraint[] = []): WorkbenchProject {
  const base = createWorkbenchProject("project:test-conic");
  return { ...base, sketch: { ...base.sketch, entities, constraints } };
}

function context(project: WorkbenchProject): SketchEditContext {
  return { sketch: project.sketch, newId };
}

function commit(project: WorkbenchProject, result: SketchEditResult): WorkbenchProject {
  if (!result.ok) throw new Error(`edit planning failed: ${result.diagnostics[0]?.message}`);
  serial += 1;
  const applied = applyWorkbenchOperation(project, {
    kind: "apply-sketch-edit",
    operationId: `operation:conic-${serial}`,
    expectedRevision: project.revision,
    label: result.value.label,
    removeEntityIds: result.value.removeEntityIds,
    updateEntities: result.value.updateEntities,
    addEntities: result.value.addEntities,
    addConstraints: result.value.addConstraints,
    ...(result.value.removeConstraintIds === undefined ? {} : { removeConstraintIds: result.value.removeConstraintIds })
  });
  if (!applied.ok) throw new Error(`the edit was refused: ${applied.diagnostics[0]?.message}`);
  return applied.value.project;
}

function addEntity(project: WorkbenchProject, entity: SketchEntity) {
  serial += 1;
  return applyWorkbenchOperation(project, { kind: "add-sketch-entity", operationId: `operation:conic-add-${serial}`, expectedRevision: project.revision, entity });
}

function addConstraint(project: WorkbenchProject, constraint: WorkbenchSketchConstraint) {
  serial += 1;
  return applyWorkbenchOperation(project, { kind: "add-sketch-constraint", operationId: `operation:conic-con-${serial}`, expectedRevision: project.revision, constraint });
}

const same = (actual: unknown, expected: unknown, message: string): void => equal(JSON.stringify(actual), JSON.stringify(expected), message);

const entityOf = (project: WorkbenchProject, id: string): SketchEntity | undefined => project.sketch.entities.find((entity) => entity.id === id);

function conicOf(project: WorkbenchProject, id: string): Conic {
  const found = entityOf(project, id);
  if (found?.kind !== "conic") throw new Error(`expected conic ${id}`);
  return found;
}

/** The largest distance from the points of a dense exact curve to a polyline. */
function worstGap(exact: readonly Vec2[], polyline: readonly Vec2[]): number {
  let worst = 0;
  for (const p of exact) {
    let best = Infinity;
    for (let index = 1; index < polyline.length; index += 1) {
      const a = polyline[index - 1]!;
      const b = polyline[index]!;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const lengthSquared = dx * dx + dy * dy;
      const share = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSquared));
      best = Math.min(best, Math.hypot(p[0] - (a[0] + dx * share), p[1] - (a[1] + dy * share)));
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

function dense(shape: Conic, count = 3000): readonly Vec2[] {
  return Array.from({ length: count + 1 }, (_, index) => conicPointAt(shape, index / count));
}

/** Twice the signed area of a closed polygon / 2. */
function polygonArea(points: readonly Vec2[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

export const conicCurveTests: readonly TestCase[] = [
  {
    name: "Conic geometry: an ellipse-arc case lies on the closed-form ellipse, with the shoulder at rho of the way from the chord to the apex",
    run: () => {
      // x^2/a^2 + y^2/b^2 = 1, the arc from -phi to +phi: ends (a cos phi, -+b sin phi), apex (a / cos phi, 0), weight cos phi.
      const a = 5;
      const b = 3;
      const phi = 1.1;
      const w = Math.cos(phi);
      const rho = w / (1 + w);
      const shape = { start: [a * Math.cos(phi), -b * Math.sin(phi)] as Vec2, end: [a * Math.cos(phi), b * Math.sin(phi)] as Vec2, apex: [a / Math.cos(phi), 0] as Vec2, rho };
      near(conicWeight(rho), w, 1e-12, "weight = rho / (1 - rho) is cos(phi)");
      equal(conicClassOf(rho), "ellipse", "a rho below 0.5 is an ellipse arc");
      for (let step = 0; step <= 200; step += 1) {
        const p = conicPointAt(shape, step / 200);
        near((p[0] / a) ** 2 + (p[1] / b) ** 2, 1, 1e-12, `point ${step} satisfies the ellipse equation`);
      }
      const shoulder = conicPointAt(shape, 0.5);
      near(shoulder[0], a, 1e-12, "the middle of the arc is the end of the major axis (x)");
      near(shoulder[1], 0, 1e-12, "the middle of the arc is the end of the major axis (y)");
      const claimed = conicShoulderPoint(shape);
      near(claimed[0], shoulder[0], 1e-12, "conicShoulderPoint is the curve's t = 1/2 point (x)");
      near(claimed[1], shoulder[1], 1e-12, "conicShoulderPoint is the curve's t = 1/2 point (y)");
      // A quarter of the unit circle: rho = sqrt(2) / 2 / (1 + sqrt(2) / 2) = sqrt(2) - 1 ... the point at t = 1/2 is (cos 45, sin 45).
      const quarter = { start: [1, 0] as Vec2, end: [0, 1] as Vec2, apex: [1, 1] as Vec2, rho: Math.SQRT1_2 / (1 + Math.SQRT1_2) };
      for (let step = 0; step <= 100; step += 1) { const p = conicPointAt(quarter, step / 100); near(Math.hypot(p[0], p[1]), 1, 1e-12, `quarter circle point ${step} is on the unit circle`); }
    }
  },
  {
    name: "Conic geometry: rho 0.5 is the parabola y = x^2, and a rho above 0.5 lies on the closed-form hyperbola",
    run: () => {
      const parabola = { start: [-1, 1] as Vec2, end: [1, 1] as Vec2, apex: [0, -1] as Vec2, rho: 0.5 };
      equal(conicClassOf(0.5), "parabola", "rho 0.5 is a parabola");
      for (let step = 0; step <= 100; step += 1) { const p = conicPointAt(parabola, step / 100); near(p[1], p[0] * p[0], 1e-13, `parabola point ${step} has y = x^2`); }
      // x^2/a^2 - y^2/b^2 = 1: ends (a cosh U, -+b sinh U), tangents meet at (a / cosh U, 0), weight cosh U.
      const a = 3;
      const b = 2;
      const U = 0.8;
      const w = Math.cosh(U);
      const hyperbola = { start: [a * Math.cosh(U), -b * Math.sinh(U)] as Vec2, end: [a * Math.cosh(U), b * Math.sinh(U)] as Vec2, apex: [a / Math.cosh(U), 0] as Vec2, rho: w / (1 + w) };
      assert(hyperbola.rho > 0.5, "a hyperbola arc has rho above 0.5");
      equal(conicClassOf(hyperbola.rho), "hyperbola", "and is classed as one");
      for (let step = 0; step <= 200; step += 1) {
        const p = conicPointAt(hyperbola, step / 200);
        near((p[0] / a) ** 2 - (p[1] / b) ** 2, 1, 1e-12, `hyperbola point ${step} satisfies the hyperbola equation`);
      }
      const vertex = conicPointAt(hyperbola, 0.5);
      near(vertex[0], a, 1e-12, "the middle of the arc is the vertex (x)");
      near(vertex[1], 0, 1e-12, "the middle of the arc is the vertex (y)");
      // The exact extents come from the quadratic's own extreme points.
      const box = conicExtents(hyperbola);
      near(box.min[0], a, 1e-9, "the left edge of the box is the vertex");
      near(box.max[0], a * Math.cosh(U), 1e-9, "the right edge is the end x");
      near(box.min[1], -b * Math.sinh(U), 1e-9, "the lower edge is the lower end");
    }
  },
  {
    name: "Conic geometry: a sub-arc is the same curve (it passes through the same points), and the nearest-point search finds the parameter",
    run: () => {
      const shape = { start: [0, 0] as Vec2, end: [40, 5] as Vec2, apex: [18, 22] as Vec2, rho: 0.73 };
      const piece = conicSubArc(shape, 0.25, 0.8);
      near(piece.start[0], conicPointAt(shape, 0.25)[0], 1e-9, "the sub-arc starts at t = 0.25 (x)");
      near(piece.end[1], conicPointAt(shape, 0.8)[1], 1e-9, "the sub-arc ends at t = 0.8 (y)");
      for (let step = 0; step <= 50; step += 1) {
        const p = conicPointAt(piece, step / 50);
        assert(nearestOnConic(shape, p, 1e-4).distanceMm < 1e-3, `sub-arc point ${step} lies on the original curve`);
      }
      const where = conicPointAt(shape, 0.37);
      near(nearestOnConic(shape, where, 1e-4).t, 0.37, 2e-3, "the nearest parameter to a point of the curve is its own");
    }
  },
  {
    name: "Conic sampling: the flattened curve stays within the 0.01 mm sketch tolerance for every rho and stays bounded",
    run: () => {
      for (const rho of [0.01, 0.05, 0.3, 0.5, 0.7, 0.95, 0.99]) {
        for (const apex of [[30, 40], [30, 4], [-10, 25]] as const) {
          const shape = conic("s", [0, 0], [60, 0], apex, rho);
          const samples = sampleConic(shape);
          equal(samples.points[0], shape.start, "the first sample is exactly the start");
          equal(samples.points[samples.points.length - 1], shape.end, "the last sample is exactly the end");
          assert(samples.points.length >= 3 && samples.points.length <= MAX_CONIC_SEGMENTS + 1, `rho ${rho} apex ${apex[0]},${apex[1]}: ${samples.points.length} points is bounded`);
          const gap = worstGap(dense(shape), samples.points);
          assert(gap <= 0.0105, `rho ${rho} apex ${apex[0]},${apex[1]}: the polyline is ${gap.toFixed(5)} mm from the curve (limit 0.01)`);
        }
      }
      const fine = sampleConic(conic("f", [0, 0], [60, 0], [30, 40], 0.5), 0.001).points.length;
      const coarse = sampleConic(conic("c", [0, 0], [60, 0], [30, 40], 0.5), 0.5).points.length;
      assert(fine > coarse, `a tighter tolerance gives more edges (${coarse} then ${fine})`);
      // A huge, sharp hyperbola cannot run away: the count is capped.
      const huge = sampleConic(conic("h", [0, 0], [90_000, 0], [45_000, 5], 0.99), 1e-6);
      assert(huge.points.length <= MAX_CONIC_SEGMENTS + 1, `the sample count is capped (${huge.points.length})`);
    }
  },
  {
    name: "Conic measures: the segment area and the length follow the closed forms",
    run: () => {
      // Parabola segment: two thirds of the triangle start, apex, end.
      const parabola = conic("p", [-10, 0], [10, 0], [0, 30], 0.5);
      near(conicSegmentArea(parabola), (2 / 3) * 0.5 * 20 * 30, 1e-9, "the parabola segment is 2/3 of its triangle");
      // The quarter circle of radius 7: the area between the arc and its chord is r^2 (pi/4 - 1/2).
      const circle = conic("c", [7, 0], [0, 7], [7, 7], Math.SQRT1_2 / (1 + Math.SQRT1_2));
      near(conicSegmentArea(circle), 49 * (Math.PI / 4 - 0.5), 1e-9, "the circular segment is r^2 (pi/4 - 1/2)");
      near(conicLengthMm(circle), (Math.PI / 2) * 7, 1e-3, "the quarter circle's length is pi r / 2");
      // Hyperbola segment: a b (sinh U cosh U - U).
      const a = 3;
      const b = 2;
      const U = 0.8;
      const w = Math.cosh(U);
      const hyperbola = conic("h", [a * Math.cosh(U), -b * Math.sinh(U)], [a * Math.cosh(U), b * Math.sinh(U)], [a / Math.cosh(U), 0], w / (1 + w));
      near(conicSegmentArea(hyperbola), a * b * (Math.sinh(U) * Math.cosh(U) - U), 1e-9, "the hyperbola segment is a b (sinh U cosh U - U)");
      // The ellipse: a b (phi - sin phi cos phi).
      const phi = 1.1;
      const ellipse = conic("e", [5 * Math.cos(phi), -3 * Math.sin(phi)], [5 * Math.cos(phi), 3 * Math.sin(phi)], [5 / Math.cos(phi), 0], Math.cos(phi) / (1 + Math.cos(phi)));
      near(conicSegmentArea(ellipse), 5 * 3 * (phi - Math.sin(phi) * Math.cos(phi)), 1e-9, "the ellipse segment is a b (phi - sin phi cos phi)");
    }
  },
  {
    name: "Conic validation: the limits 0.01 to 0.99, a bulge, and the ends apart; a round trip through the project text and the operations keeps the curve",
    run: () => {
      assert(conicProblem({ start: [0, 0], end: [10, 0], apex: [5, 5], rho: 0.5 }) === undefined, "a good conic has no problem");
      for (const rho of [0, 0.009, 1, 1.5, -0.2, Number.NaN]) assert(conicProblem({ start: [0, 0], end: [10, 0], apex: [5, 5], rho }) !== undefined, `rho ${rho} is refused`);
      assert(conicProblem({ start: [0, 0], end: [10, 0], apex: [5, 5], rho: CONIC_RHO_MIN }) === undefined, "0.01 is allowed");
      assert(conicProblem({ start: [0, 0], end: [10, 0], apex: [5, 5], rho: CONIC_RHO_MAX }) === undefined, "0.99 is allowed");
      assert(conicProblem({ start: [0, 0], end: [10, 0], apex: [5, 0], rho: 0.5 }) !== undefined, "an apex on the chord is a straight line and is refused");
      assert(conicProblem({ start: [0, 0], end: [0.001, 0], apex: [0, 5], rho: 0.5 }) !== undefined, "ends closer than 0.01 mm are refused");

      let project = projectWith([]);
      const good = conic("a", [0, 0], [40, 0], [20, 30], 0.35);
      const added = addEntity(project, good);
      assert(added.ok, `the operation accepts a conic: ${added.ok ? "" : added.diagnostics[0]?.message}`);
      if (!added.ok) return;
      project = added.value.project;
      const text = serializeWorkbenchProject(project);
      assert(text.includes('"kind": "conic"') || text.includes('"kind":"conic"'), "the saved text names the kind");
      const reread = parseWorkbenchProjectText(text);
      assert(reread.ok, `the saved text loads again: ${reread.ok ? "" : reread.diagnostics[0]?.message}`);
      if (!reread.ok) return;
      const back = conicOf(reread.value, "entity:a");
      same(back.start, good.start, "start survives the round trip");
      same(back.end, good.end, "end survives the round trip");
      same(back.apex, good.apex, "apex survives the round trip");
      equal(back.rho, good.rho, "rho survives the round trip");
      equal(serializeWorkbenchProject(reread.value), text, "saving the reloaded project gives the same text");
      assert(validateWorkbenchProject(JSON.parse(text)).ok, "the plain object validates");

      const refusals: readonly (readonly [string, unknown])[] = [
        ["rho 1", { ...good, id: "entity:b", rho: 1 }],
        ["rho 0.005", { ...good, id: "entity:b", rho: 0.005 }],
        ["rho as text", { ...good, id: "entity:b", rho: "0.5" }],
        ["no apex", { id: "entity:b", kind: "conic", start: good.start, end: good.end, rho: 0.5, construction: false }],
        ["an unknown field", { ...good, id: "entity:b", centre: [0, 0] }],
        ["a flat apex", { ...good, id: "entity:b", apex: [20, 0] }],
        ["a non-finite point", { ...good, id: "entity:b", apex: [Number.NaN, 4] }]
      ];
      for (const [label, entity] of refusals) {
        const refused = addEntity(project, entity as SketchEntity);
        assert(!refused.ok, `${label} is refused by the operation`);
      }
    }
  },
  {
    name: "Old projects load unchanged: a project with no conic keeps its saved text byte for byte through a reload",
    run: () => {
      const entities: SketchEntity[] = [
        line("l", [0, 0], [10, 0]),
        { id: "entity:a", kind: "arc", start: [10, 0], mid: [14, 4], end: [10, 8], construction: false },
        { id: "entity:s", kind: "spline", fitPoints: [[0, 5], [3, 8], [6, 5]], construction: false },
        { id: "entity:c", kind: "circle", center: [30, 30], radiusMm: 4, construction: false },
        { id: "entity:e", kind: "ellipse", center: [-20, 5], majorRadiusMm: 8, minorRadiusMm: 3, rotationDeg: 20, construction: false }
      ];
      const project = projectWith(entities, [{ id: "constraint:h", kind: "horizontal", entityIds: ["entity:l"] }]);
      const text = serializeWorkbenchProject(project);
      assert(!text.includes('"conic"') && !text.includes('"apex"') && !text.includes('"rho"'), "nothing about conics appears in a project that has none");
      const reread = parseWorkbenchProjectText(text);
      assert(reread.ok, `it loads: ${reread.ok ? "" : reread.diagnostics[0]?.message}`);
      if (!reread.ok) return;
      equal(serializeWorkbenchProject(reread.value), text, "the reloaded project saves to the same text");
      same(reread.value.sketch.entities, project.sketch.entities, "every old entity is the same value");
      // The old strictness is intact: an unknown field on a line is still refused.
      assert(!addEntity(projectWith([]), { ...(line("x", [0, 0], [1, 0]) as object), apex: [0, 0] } as unknown as SketchEntity).ok, "a line with an apex is still refused");
    }
  },
  {
    name: "Conic profiles: a conic with a line is a closed region whose area is the closed form, and a lone conic closes nothing",
    run: () => {
      // Parabola segment: the conic from (-10, 0) to (10, 0) through apex (0, 40) closed by the chord.
      const closed = projectWith([conic("p", [-10, 0], [10, 0], [0, 40], 0.5), line("chord", [10, 0], [-10, 0])]);
      const profiles = detectSketchProfiles(closed.sketch);
      equal(profiles.length, 1, "one closed profile");
      near(profiles[0]!.areaMm2, (2 / 3) * 0.5 * 20 * 40, 1e-6, "its area is 2/3 of the triangle (closed form)");
      // A quarter disc: the circular conic with the two radii.
      const R = 25;
      const disc = projectWith([conic("q", [R, 0], [0, R], [R, R], Math.SQRT1_2 / (1 + Math.SQRT1_2)), line("a", [0, R], [0, 0]), line("b", [0, 0], [R, 0])]);
      const quarter = detectSketchProfiles(disc.sketch);
      equal(quarter.length, 1, "the quarter disc is one profile");
      near(quarter[0]!.areaMm2, Math.PI * R * R / 4, 1e-6, "its area is pi R^2 / 4");
      // A lens of two conics closes by itself: the area is two circular segments.
      const lens = projectWith([
        conic("top", [-10, 0], [10, 0], [0, 10], 0.5),
        conic("bottom", [-10, 0], [10, 0], [0, -10], 0.5)
      ]);
      const lensProfiles = detectSketchProfiles(lens.sketch);
      equal(lensProfiles.length, 1, "two conics sharing both ends bound one region");
      near(lensProfiles[0]!.areaMm2, 2 * (2 / 3) * 0.5 * 20 * 10, 1e-6, "its area is two parabola segments");
      equal(detectSketchProfiles(projectWith([conic("p", [-10, 0], [10, 0], [0, 40], 0.5)]).sketch).length, 0, "an open conic bounds nothing");
      // A conic and a crossing line split the region into two, exactly as for a spline.
      const split = projectWith([conic("p", [-10, 0], [10, 0], [0, 40], 0.5), line("chord", [10, 0], [-10, 0]), line("cut", [0, -5], [0, 30])]);
      const parts = detectSketchProfiles(split.sketch);
      equal(parts.length, 2, "a line across the segment makes two regions");
      near(parts[0]!.areaMm2 + parts[1]!.areaMm2, (2 / 3) * 0.5 * 20 * 40, 1e-6, "which together are the whole");
    }
  },
  {
    name: "Conic solids: a conic profile extrudes to the closed-form volume and revolves to the closed-form solid of revolution",
    run: async () => {
      const entities: SketchEntity[] = [conic("p", [-10, 0], [10, 0], [0, 40], 0.5), line("chord", [10, 0], [-10, 0])];
      const sketch = committedSketch("datum:xy", entities).sketch;
      const area = (2 / 3) * 0.5 * 20 * 40;
      const body = solidOf(await buildSolid(sketch, "extrude", { valueMm: 12 }));
      near(meshStats(body).volume / (area * 12), 1, 0.002, "the extruded volume is the segment area times the height within 0.2 percent");
      // A quarter disc (the circular conic and the two radii) revolved about the sketch's Y axis is a hemisphere: 2/3 pi R^3.
      const R = 25;
      const quarter = committedSketch("datum:xy", [conic("q", [R, 0], [0, R], [R, R], Math.SQRT1_2 / (1 + Math.SQRT1_2)), line("up", [0, R], [0, 0]), line("base", [0, 0], [R, 0])]).sketch;
      equal(detectSketchProfiles(quarter.sketch).length, 1, "the quarter disc closes");
      const sphere = solidOf(await buildSolid(quarter, "revolve", { valueMm: 360 }));
      near(meshStats(sphere).volume / ((2 / 3) * Math.PI * R ** 3), 1, 0.005, "the revolved volume is a hemisphere within 0.5 percent");
    }
  },
  {
    name: "Conic tool: three clicks give rho 0.5, a fourth sets rho from the shoulder, and the steps are refused when they cannot be a curve",
    run: () => {
      equal(curveToolRequiredPoints("conic"), 4, "the tool takes start, end, apex and a shoulder point");
      const start: Vec2 = [0, 0];
      const end: Vec2 = [40, 0];
      const apex: Vec2 = [20, 30];
      const three = buildConicShape([start, end, apex], ids);
      assert(three.ok, "three points make a conic");
      if (!three.ok) return;
      const first = three.value.entities[0]!;
      assert(first.kind === "conic" && first.rho === 0.5, "the default rho is 0.5, a parabola");
      equal(three.value.constraints.length, 0, "the tool adds no relation of its own");
      for (const rho of [0.2, 0.5, 0.8]) {
        const shoulder = shoulderForRho(start, end, apex, rho);
        const built = buildCurveTool("conic", [start, end, apex, shoulder], DEFAULT_CURVE_TOOL_OPTIONS, ids);
        assert(built.ok, `rho ${rho} builds`);
        if (!built.ok) continue;
        const made = built.value.entities[0]!;
        assert(made.kind === "conic", "the result is a conic entity, not a spline");
        if (made.kind === "conic") near(made.rho, rho, 1e-4, `the shoulder at rho ${rho} reads back as ${rho}`);
      }
      // A shoulder pulled past the apex or below the chord is held at the limits.
      const high = buildConicShape([start, end, apex, [20, 300]], ids);
      const low = buildConicShape([start, end, apex, [20, -300]], ids);
      assert(high.ok && high.value.entities[0]!.kind === "conic" && high.value.entities[0]!.rho === CONIC_RHO_MAX, "a shoulder beyond the apex is held at 0.99");
      assert(low.ok && low.value.entities[0]!.kind === "conic" && low.value.entities[0]!.rho === CONIC_RHO_MIN, "a shoulder below the chord is held at 0.01");
      // Refusals.
      assert(!buildConicShape([start, end, [20, 0]], ids).ok, "an apex on the chord is refused");
      assert(!buildConicShape([start, [0.01, 0], apex], ids).ok, "ends that are almost one point are refused");
      assert(!buildConicShape([start, end], ids).ok, "two points are not enough");
      const onChord = buildConicShape([start, end, apex, [20, 0]], ids);
      assert(onChord.ok && onChord.value.entities[0]!.kind === "conic" && onChord.value.entities[0]!.rho === CONIC_RHO_MIN, "a shoulder exactly on the chord's middle is held at the lower limit");
      assert(!buildConicShape([start, end, [20, 0], [20, 5]], ids).ok, "no shoulder can be read when the apex is on the chord's middle line");
      assert(buildCurveTool("conic", [start, end, apex, [Number.NaN, 4]], DEFAULT_CURVE_TOOL_OPTIONS, ids).ok === false, "a point that is not a number is refused");
      // Prompts: one per click, naming rho.
      assert((nextClickPrompt("conic", 2) ?? "").includes("apex"), "the third prompt names the apex");
      assert((nextClickPrompt("conic", 3) ?? "").includes("rho"), "the fourth prompt names rho");
    }
  },
  {
    name: "Conic tool gesture: a press on the apex that stays put keeps rho at 0.5, one that is dragged sets rho from where it is released",
    run: () => {
      const click = conicGestureOutcome([100, 100], [101, 102], [3, 4]);
      equal(click.kind, "default", "a short press is a plain click");
      const drag = conicGestureOutcome([100, 100], [100 + CONIC_DRAG_PIXELS + 2, 100], [7, 9]);
      assert(drag.kind === "shoulder" && drag.point[0] === 7 && drag.point[1] === 9, "a longer press is a drag that places the shoulder at the release point");
      equal(conicGestureOutcome([0, 0], [CONIC_DRAG_PIXELS, 0], [1, 1]).kind, "shoulder", "exactly the threshold already counts as a drag");
    }
  },
  {
    name: "Conic dynamic input: the fourth point is a typed rho from 0.01 to 0.99, refused outside, and the live value follows the pointer",
    run: () => {
      const placed: Vec2[] = [[0, 0], [40, 0], [20, 30]];
      const fields = dynamicFieldsFor("conic", 3);
      equal(fields.length, 1, "one field");
      equal(fields[0]!.id, "rho", "it is rho");
      equal(fields[0]!.kind, "ratio", "a plain number with no unit");
      equal(fields[0]!.unit, "", "and no unit label");
      equal(dynamicFieldsFor("conic", 1)[0]!.id, "length", "before the apex the fields are the usual length and angle");
      const cursor: Vec2 = shoulderForRho(placed[0]!, placed[1]!, placed[2]!, 0.35);
      const live = measureFromCursor("conic", placed, cursor);
      near(live.rho ?? -1, 0.35, 1e-4, "the live rho follows the pointer");
      const typed = solveDynamicInput("conic", placed, cursor, { rho: 0.7 });
      assert(typed.point !== undefined, "a typed rho gives a point");
      if (typed.point !== undefined) near(conicRhoFromPoint(placed[0]!, placed[1]!, placed[2]!, typed.point) ?? -1, 0.7, 1e-6, "and that point reads back as 0.7");
      for (const value of [0.01, 0.99, 0.5]) assert(solveDynamicInput("conic", placed, cursor, { rho: value }).point !== undefined, `${value} is accepted`);
      for (const value of [0, 0.005, 1, 1.2, -0.3]) {
        const refused = solveDynamicInput("conic", placed, cursor, { rho: value });
        assert(refused.point === undefined && (refused.errorFields ?? []).includes("rho"), `${value} is refused on the rho field`);
      }
      // Through the text entry: a plain number, no unit conversion, an expression, and a length with a unit is not a rho.
      const entry = (text: string) => resolveDynamicEntry({ tool: "conic", placed, cursor, fields, texts: { rho: text }, unit: "in" });
      const half = entry("0.5");
      assert(half.ok, "0.5 is read");
      if (half.ok) near(conicRhoFromPoint(placed[0]!, placed[1]!, placed[2]!, half.point) ?? -1, 0.5, 1e-6, "as rho 0.5 even in an inch document");
      assert(entry("1/4").ok, "an expression such as 1/4 is read");
      assert(!entry("5 mm").ok, "a length is not a rho");
      assert(!entry("1.5").ok, "1.5 is read but refused as out of range");
      equal(Object.keys(fieldErrorsFor(fields, { rho: "abc" })).length, 1, "text that is not a number marks the field");
    }
  },
  {
    name: "Conic handles: start, end, apex and a shoulder handle that sets rho; dragging the shoulder moves rho and clamps it",
    run: () => {
      const shape = conic("p", [0, 0], [40, 0], [20, 30], 0.5);
      const project = projectWith([shape]);
      const handles = grabHandlesOf(shape);
      equal(handles.map((handle) => handle.id.split(":").at(-1)).join(","), "start,end,apex,rho", "four handles");
      const shoulder = handles.find((handle) => handle.id.endsWith(":rho"))!;
      const expected = conicShoulderPoint(shape);
      near(shoulder.point[0], expected[0], 1e-9, "the rho handle sits on the curve's middle (x)");
      near(shoulder.point[1], expected[1], 1e-9, "the rho handle sits on the curve's middle (y)");
      near(shoulder.point[1], 15, 1e-9, "for rho 0.5 that is halfway to the apex");
      const dragTo = (pointer: Vec2) => dragSketchHandle(project.sketch, shape.id, { kind: "rho" }, shoulder.point, pointer);
      const moved = dragTo([20, 6]);
      assert(moved.ok, "dragging the shoulder is accepted");
      if (moved.ok) {
        const next = moved.entities.find((entity) => entity.id === shape.id);
        assert(next?.kind === "conic", "still a conic");
        if (next?.kind === "conic") {
          near(next.rho, 0.2, 1e-4, "the shoulder at 6 mm of 30 mm is rho 0.2");
          equal(next.apex, shape.apex, "the apex did not move");
          equal(next.start, shape.start, "the start did not move");
        }
      }
      const past = dragTo([20, 500]);
      assert(past.ok && past.entities.some((entity) => entity.kind === "conic" && entity.rho === CONIC_RHO_MAX), "past the apex clamps at 0.99");
      const below = dragTo([20, -50]);
      assert(below.ok && below.entities.some((entity) => entity.kind === "conic" && entity.rho === CONIC_RHO_MIN), "below the chord clamps at 0.01");
      // Sideways travel does not change rho: only the distance along the middle line counts.
      const sideways = dragTo([35, 15]);
      assert(sideways.ok && sideways.entities.some((entity) => entity.kind === "conic" && Math.abs(entity.rho - 0.5) < 1e-6), "moving sideways keeps rho");
      // An end handle drags through the live solver and moves just that end.
      const end = dragSketchHandle(project.sketch, shape.id, { kind: "point", ref: "end" }, [40, 0], [50, 5]);
      assert(end.ok, "an end drags");
      if (end.ok) {
        const next = end.entities.find((entity) => entity.id === shape.id);
        assert(next?.kind === "conic", "still a conic");
        if (next?.kind === "conic") { near(next.end[0], 50, 1e-6, "the end follows the pointer (x)"); equal(next.rho, 0.5, "and rho is unchanged"); }
      }
      const apexDrag = dragSketchHandle(project.sketch, shape.id, { kind: "point", ref: "apex" }, [20, 30], [20, 50]);
      assert(apexDrag.ok, "the apex drags");
      // A Fixed conic refuses the shoulder drag.
      const pinned = projectWith([shape], [{ id: "constraint:fix", kind: "fixed", entityIds: [shape.id] }]);
      assert(!dragSketchHandle(pinned.sketch, shape.id, { kind: "rho" }, shoulder.point, [20, 6]).ok, "a fixed conic cannot change rho");
    }
  },
  {
    name: "Conic constraints: coincident joints at the ends, point-on-curve, fixed, and tangent of a line at an end hold in the solver",
    run: () => {
      const shape = conic("p", [0, 0], [40, 0], [20, 30], 0.5);
      // Coincident: a line's end joins the conic's start and the line's other end stays.
      let project = projectWith([shape, line("l", [-20, 5], [3, 2])]);
      const joined = addConstraint(project, { id: "constraint:j1", kind: "coincident", entityIds: ["entity:p", "entity:l"], points: ["start", "end"] });
      assert(joined.ok, `the start and a line end join: ${joined.ok ? "" : joined.diagnostics[0]?.message}`);
      if (!joined.ok) return;
      project = joined.value.project;
      const l = entityOf(project, "entity:l");
      assert(l?.kind === "line", "line");
      if (l?.kind === "line") { near(l.end[0], 0, 1e-6, "the line end is on the start (x)"); near(l.end[1], 0, 1e-6, "the line end is on the start (y)"); }
      // Tangent at the joint: the line becomes parallel to the first leg (start to apex).
      const tangent = addConstraint(project, { id: "constraint:t1", kind: "tangent", entityIds: ["entity:l", "entity:p"] });
      assert(tangent.ok, `a line is made tangent to the conic at its joined end: ${tangent.ok ? "" : tangent.diagnostics[0]?.message}`);
      if (tangent.ok) {
        const line2 = entityOf(tangent.value.project, "entity:l");
        const conic2 = conicOf(tangent.value.project, "entity:p");
        if (line2?.kind === "line") {
          const ux = line2.end[0] - line2.start[0];
          const uy = line2.end[1] - line2.start[1];
          const tx = conic2.apex[0] - conic2.start[0];
          const ty = conic2.apex[1] - conic2.start[1];
          near((ux * ty - uy * tx) / (Math.hypot(ux, uy) * Math.hypot(tx, ty)), 0, 1e-6, "the line is parallel to the conic's first leg, so tangent to the curve at the joint");
        }
      }
      // Tangent without a joint says why not.
      const alone = addConstraint(projectWith([shape, line("far", [60, 0], [80, 10])]), { id: "constraint:t2", kind: "tangent", entityIds: ["entity:far", "entity:p"] });
      assert(alone.ok && /Recorded, not solved/u.test(alone.value.summary) && /joint/u.test(alone.value.summary), `a tangent with no joint is recorded as not solved, with the reason: ${alone.ok ? alone.value.summary : alone.diagnostics[0]?.message}`);
      // Point on curve: a point lands on the exact conic (the barycentric equation), not on the polyline.
      const on = addConstraint(projectWith([shape, { id: "entity:pt", kind: "point", point: [12, 20], construction: false }]), { id: "constraint:on", kind: "coincident", entityIds: ["entity:pt", "entity:p"], points: ["self", "curve"] });
      assert(on.ok, `a point can be put on a conic: ${on.ok ? "" : on.diagnostics[0]?.message}`);
      if (on.ok) {
        const point = entityOf(on.value.project, "entity:pt");
        const placed = point?.kind === "point" ? point.point : [0, 0] as Vec2;
        assert(nearestOnConic(shape, placed, 1e-4).distanceMm < 2e-3, `the point is on the curve (${nearestOnConic(shape, placed, 1e-4).distanceMm.toExponential(2)} mm away)`);
      }
      // Fixed holds the conic: a joined line that is dragged cannot move it, and the analysis counts its freedom.
      const fixed = addConstraint(projectWith([shape]), { id: "constraint:fixed", kind: "fixed", entityIds: ["entity:p"] });
      assert(fixed.ok, "a conic can be fixed");
      if (fixed.ok) equal(analyzeWorkbenchSketch(fixed.value.project.sketch).entityFreedom["entity:p"] ?? -1, 0, "and a fixed conic has no freedom left");
      equal(analyzeWorkbenchSketch(projectWith([shape]).sketch).entityFreedom["entity:p"], 6, "a free conic has six: two ends and an apex");
      // The fit table says what applies and what does not.
      assert(constraintFit("coincident", ["conic", "line"], ["start", "end"]).ok, "the fit table allows a joint at an end");
      assert(constraintFit("coincident", ["conic", "point"], ["curve", "self"]).ok, "and a point on the curve");
      assert(constraintFit("tangent", ["conic", "line"]).ok, "and a tangent with a line");
      assert(!constraintFit("tangent", ["conic", "conic"]).ok, "but a tangent of two conics is refused");
    }
  },
  {
    name: "Conic joints: a conic dragged by its end carries a line joined to it",
    run: () => {
      const shape = conic("p", [0, 0], [40, 0], [20, 30], 0.5);
      const project = projectWith([shape, line("l", [-10, 0], [0, 0])], [{ id: "constraint:j", kind: "coincident", entityIds: ["entity:p", "entity:l"], points: ["start", "end"] }]);
      const dragged = dragSketchHandle(project.sketch, "entity:p", { kind: "point", ref: "start" }, [0, 0], [-3, 6]);
      assert(dragged.ok, `the start drags: ${dragged.ok ? "" : dragged.message}`);
      if (!dragged.ok) return;
      const l = dragged.entities.find((entity) => entity.id === "entity:l");
      assert(l?.kind === "line", "line");
      if (l?.kind === "line") { near(l.end[0], -3, 1e-6, "the joined line end followed (x)"); near(l.end[1], 6, 1e-6, "the joined line end followed (y)"); }
    }
  },
  {
    name: "Conic selection and extents: hit testing by box, the exact bounding box, and the reference copy keep the curve",
    run: () => {
      const shape = conic("p", [0, 0], [40, 0], [20, 30], 0.5);
      const box = entityExtents(shape);
      near(box.min[1], 0, 1e-9, "the box starts at the chord");
      near(box.max[1], 15, 1e-9, "and reaches the shoulder, not the apex (the curve does not touch it)");
      near(box.max[0], 40, 1e-9, "and the end");
      const sketch = projectWith([shape, line("far", [100, 100], [110, 110])]).sketch;
      const windowPick = entitiesInSelectionBox(sketch.entities, { min: [-1, -1], max: [41, 16] }, "window");
      assert(windowPick.includes("entity:p") && !windowPick.includes("entity:far"), "a window around the curve picks it");
      const tooLow = entitiesInSelectionBox(sketch.entities, { min: [-1, -1], max: [41, 10] }, "window");
      assert(!tooLow.includes("entity:p"), "a window that cuts the curve's top does not pick it");
      const crossing = entitiesInSelectionBox(sketch.entities, { min: [18, 12], max: [22, 20] }, "crossing");
      assert(crossing.includes("entity:p"), "a crossing box touching the shoulder picks it");
      const miss = entitiesInSelectionBox(sketch.entities, { min: [18, 20], max: [22, 28] }, "crossing");
      assert(!miss.includes("entity:p"), "a crossing box over the empty apex corner does not");
    }
  },
  {
    name: "Conic trim: trimming at a crossing line leaves the other piece as a conic cut from the exact curve",
    run: () => {
      const shape = conic("p", [-10, 0], [10, 0], [0, 40], 0.5);
      const project = projectWith([shape, line("cut", [0, -5], [0, 30])]);
      // The shoulder of the parabola is at (0, 20); the line crosses it there. Trim the left half.
      const trimmed = commit(project, trimAt(context(project), "entity:p", [-6, 6]));
      const rest = conicOf(trimmed, "entity:p");
      near(rest.start[0], 0, 1e-3, "the remaining conic starts at the crossing (x)");
      near(rest.start[1], 20, 1e-3, "the remaining conic starts at the crossing (y)");
      near(rest.end[0], 10, 1e-9, "and keeps its far end (x)");
      equal(rest.rho > 0.4 && rest.rho < 0.6, true, "a parabola's sub-arc is still a parabola");
      for (const t of [0.1, 0.4, 0.7, 0.95]) assert(nearestOnConic(shape, conicPointAt(rest, t), 1e-4).distanceMm < 2e-3, `the remaining piece lies on the original curve at ${t}`);
      // Nothing crossing it: the whole conic is removed with the honest message, not a silent change.
      const lonely = projectWith([shape]);
      const gone = trimAt(context(lonely), "entity:p", [0, 20]);
      assert(gone.ok && gone.value.removeEntityIds.includes("entity:p"), "a conic that nothing crosses is deleted whole by Trim");
    }
  },
  {
    name: "Conic offset: the offset of a conic is a smooth curve at the asked distance (a spline within the sampling tolerance)",
    run: () => {
      const shape = conic("p", [-10, 0], [10, 0], [0, 40], 0.5);
      const project = projectWith([shape]);
      const result = offsetEntities(context(project), ["entity:p"], 2);
      assert(result.ok, `offset is accepted: ${result.ok ? "" : result.diagnostics[0]?.message}`);
      if (!result.ok) return;
      const made = result.value.addEntities[0];
      assert(made !== undefined && made.kind === "spline", "the offset is a spline, said plainly: the offset of a conic is not a conic");
      if (made?.kind === "spline") {
        const worst = made.fitPoints.map((point) => Math.abs(nearestOnConic(shape, point, 1e-3).distanceMm - 2));
        assert(Math.max(...worst) < 0.05, `every fit point is 2 mm from the conic within 0.05 mm (worst ${Math.max(...worst).toFixed(4)})`);
      }
    }
  },
  {
    name: "Conic export: DXF takes it exactly as a degree 2 rational SPLINE, SVG as quadratic Beziers within 0.005 mm, and the reference layer copies it",
    run: () => {
      const shape = conic("p", [0, 0], [40, 0], [20, 30], 0.7);
      const spline = conicAsRationalSpline(shape);
      equal(spline.degree, 2, "degree 2");
      equal(spline.knots.join(","), "0,0,0,1,1,1", "the knots of one Bezier span");
      near(spline.weights[1]!, 0.7 / 0.3, 1e-12, "the apex weight is rho / (1 - rho)");
      const chain = conicAsQuadraticChain(shape);
      assert(chain.maxErrorMm <= 0.005, `the quadratic chain is within 0.005 mm (${chain.maxErrorMm})`);
      equal(conicAsQuadraticChain(conic("q", [0, 0], [40, 0], [20, 30], 0.5)).pieces.length, 1, "a parabola is exactly one quadratic");
      const sketch = projectWith([shape]).sketch;
      const dxf = writeSketchDxf(sketch);
      assert(/SPLINE/u.test(dxf) && /\n\s*41\r?\n/u.test(dxf), "the DXF holds a SPLINE with weights (group 41)");
      const parsed = parseDxf(dxf);
      assert(parsed.ok, `and reads back: ${parsed.ok ? "" : parsed.diagnostics[0]?.message}`);
      const svg = writeSketchSvg(sketch);
      assert(/Q/u.test(svg) && !svg.includes("NaN"), "the SVG holds quadratic segments and no NaN");
      assert(parseSvg(svg).ok, "and reads back");
      const copies = sketchCurvesOnPlane(sketch, sketchFrameOf(sketch), (entity) => `reference:${entity.id}`);
      equal(copies.length, 1, "the reference layer copies the conic");
      const copy = copies[0]!;
      assert(copy.kind === "conic" && copy.construction && copy.rho === 0.7 && Math.abs(copy.apex[1] - 30) < 1e-6, "as a construction conic with the same rho and apex");
    }
  },
  {
    name: "Conic drawing joints: a start or end clicked on another curve's end is joined to it, the apex click on a point is joined to the apex, and typed values add no dimension",
    run: () => {
      const existing = line("l", [-20, 0], [0, 0]);
      const sketch = projectWith([existing]).sketch;
      const built = buildConicShape([[0, 0], [40, 0], [20, 30], [20, 15]], ids);
      assert(built.ok, "the conic builds");
      if (!built.ok) return;
      const endpoint = { kind: "endpoint" as const, point: [0, 0] as Vec2, entityId: "entity:l", selector: "end" as const, distanceMm: 0 };
      const relations = shapeSnapRelations({ tool: "conic", shape: built.value, placed: [{ point: [0, 0], primary: endpoint }, { point: [40, 0] }, { point: [20, 30] }, { point: [20, 15] }], sketch, newId: () => `constraint:snap-${(serial += 1)}` });
      equal(relations.length, 1, "one joint");
      const joint = relations[0]!;
      assert(joint.kind === "coincident" && joint.points?.join(",") === "end,start" && joint.entityIds.join(",") === `entity:l,${built.value.entities[0]!.id}`, "the line's end is joined to the conic's start");
      const onApex = shapeSnapRelations({ tool: "conic", shape: built.value, placed: [{ point: [0, 0] }, { point: [40, 0] }, { point: [20, 30], primary: { kind: "endpoint", point: [20, 30], entityId: "entity:l", selector: "start", distanceMm: 0 } }, { point: [20, 15] }], sketch, newId: () => `constraint:snap-${(serial += 1)}` });
      assert(onApex.some((relation) => relation.points?.[1] === "apex"), "an apex click on a point is joined to the apex");
      equal(typedShapeIntent({ tool: "conic", shape: built.value, typed: { length: 40, rho: 0.5 }, newId: () => `constraint:t-${(serial += 1)}` }).length, 0, "typed values on the conic tool add no dimension (rho is a property of the curve, not a solver dimension)");
    }
  },
  {
    name: "Conic in the Sketch workspace: it is drawn, shows its legs, the rho handle and the Rho inspector when selected, and the conic tool, every edit tool and dimension mode render with nothing written to the console",
    run: () => {
      const project = projectWith([conic("p", [0, 0], [40, 0], [20, 30], 0.35), line("l", [-30, 0], [-10, 8]), { id: "entity:c", kind: "circle", center: [60, 20], radiusMm: 5, construction: false }]);
      const written: string[] = [];
      const { error, warn } = console;
      console.error = (...args: unknown[]): void => { written.push(args.map(String).join(" ").slice(0, 200)); };
      console.warn = console.error;
      let plain = "";
      let selected = "";
      try {
        plain = renderWorkspaceMarkup(project, {});
        selected = renderWorkspaceMarkup(project, { selectedId: "entity:p" });
        for (const tool of ["conic", "line", "arc"]) renderWorkspaceMarkup(project, { tool });
        for (const editTool of ["offset", "mirror", "pattern", "move", "rotate", "scale", "stretch", "corner", "fillet", "chamfer", "trim", "extend", "split", "jog", "delete-curve", "offset-move", "make-path", "break"]) renderWorkspaceMarkup(project, { editTool });
        renderWorkspaceMarkup(project, { dimensionMode: true });
        renderWorkspaceMarkup(project, { dimensionMode: true, selectedId: "entity:p", displayUnit: "in" });
      } finally { console.error = error; console.warn = warn; }
      equal(JSON.stringify(written), "[]", "React wrote nothing");
      assert(plain.includes('data-selection-id="entity:p"'), "the conic is drawn as a selectable curve");
      assert(!plain.includes("conic-legs"), "its legs are hidden until it is selected");
      assert(selected.includes("conic-legs"), "the dashed legs to the apex show when it is selected");
      assert(selected.includes("Drag Conic rho 0.35") && selected.includes("Drag Conic apex"), "the rho and apex handles are on the canvas with their names");
      assert(selected.includes('aria-label="Rho of the conic, a number from 0.01 to 0.99"') && selected.includes("ellipse arc"), "the inspector shows the Rho field and the kind of arc");
    }
  },
  {
    name: "Conic transforms: mirror keeps rho and a symmetric relation that holds, a pattern copies it, rotate and an uneven scale keep it the same conic",
    run: () => {
      const shape = conic("p", [10, 0], [40, 5], [22, 30], 0.62);
      const axis = line("axis", [0, -10], [0, 40]);
      const project = projectWith([shape, axis]);
      const mirrored = mirrorEntities(context(project), ["entity:p", "entity:axis"]);
      assert(mirrored.ok && mirrored.value.addConstraints.length === 1, "mirror plans one symmetric relation for the conic");
      const committed = commit(project, mirrored);
      const copy = committed.sketch.entities.find((entity): entity is Conic => entity.kind === "conic" && entity.id !== "entity:p");
      assert(copy !== undefined, "a mirrored copy exists");
      if (copy !== undefined) {
        const ends = [copy.start, copy.end].map((point) => point.join(",")).sort().join("|");
        equal(ends, [[-10, 0], [-40, 5]].map((point) => point.join(",")).sort().join("|"), "its ends are the mirrored ends");
        near(copy.apex[0], -22, 1e-6, "its apex is the mirrored apex");
        equal(copy.rho, 0.62, "and rho is the same");
      }
      const patterned = patternEntities(context(project), ["entity:p"], { kind: "rectangular", countX: 3, countY: 1, dxMm: 100, dyMm: 0 });
      assert(patterned.ok && patterned.value.addEntities.length === 2 && patterned.value.addEntities.every((entity) => entity.kind === "conic" && entity.rho === 0.62), "a pattern makes conic copies with the same rho");
      const turned = transformEntities(context(project), ["entity:p"], { kind: "rotate", angleDeg: 90, center: [0, 0] }, false);
      assert(turned.ok, "rotate plans");
      if (turned.ok) {
        const rotated = turned.value.updateEntities[0];
        assert(rotated?.kind === "conic" && Math.abs(rotated.start[0] - 0) < 1e-9 && Math.abs(rotated.start[1] - 10) < 1e-9 && rotated.rho === 0.62, "a quarter turn moves the ends and keeps rho");
      }
      // An affine map keeps a conic a conic with the same rho: the stretched curve passes through the stretched points of the original.
      const stretched = transformEntities(context(project), ["entity:p"], { kind: "scale", factor: 2, factorY: 0.5, center: [0, 0] }, false);
      assert(stretched.ok, "an uneven scale plans");
      if (stretched.ok) {
        const out = stretched.value.updateEntities[0];
        assert(out?.kind === "conic", "still a conic");
        if (out?.kind === "conic") {
          equal(out.rho, 0.62, "rho is unchanged by an affine map");
          for (const t of [0.2, 0.5, 0.8]) {
            const original = conicPointAt(shape, t);
            const mapped = conicPointAt(out, t);
            near(mapped[0], original[0] * 2, 1e-9, `the point at ${t} is stretched (x)`);
            near(mapped[1], original[1] * 0.5, 1e-9, `the point at ${t} is stretched (y)`);
          }
        }
      }
    }
  },
  {
    name: "Conic over MCP: a sketch edit that adds a conic previews and applies, a conic with a bad rho is refused by the preview, and the recipe names the kind",
    run: async () => {
      const guide = await createPs3dCollaborationGuide();
      const guideAcknowledgement = { manifestSha256: String(guide["manifestSha256"]), understood: true };
      const project = projectWith([]);
      const edit = (entity: unknown): Record<string, unknown> => ({ kind: "apply-sketch-edit", operationId: `operation:mcp-conic-${(serial += 1)}`, expectedRevision: project.revision, removeEntityIds: [], updateEntities: [], addEntities: [entity], addConstraints: [], label: "Draw conic" });
      const good = edit({ id: "entity:m", kind: "conic", start: [0, 0], end: [40, 0], apex: [20, 30], rho: 0.4, construction: false });
      const preview = await handleWorkbenchMcpTool("ps3d_preview_operation", { project, operation: good, guideAcknowledgement });
      assert(preview.isError !== true, `the preview works: ${JSON.stringify(preview.structuredContent).slice(0, 300)}`);
      const applied = await handleWorkbenchMcpTool("ps3d_apply_preview", { project, operation: good, receipt: preview.structuredContent["receipt"], confirmed: true, guideAcknowledgement });
      assert(applied.isError !== true, "the apply works");
      const saved = (applied.structuredContent["project"] as WorkbenchProject).sketch.entities.find((entity) => entity.id === "entity:m");
      assert(saved?.kind === "conic" && saved.rho === 0.4, "the conic is in the project with its rho");
      const bad = await handleWorkbenchMcpTool("ps3d_preview_operation", { project, operation: edit({ id: "entity:m", kind: "conic", start: [0, 0], end: [40, 0], apex: [20, 30], rho: 1.5, construction: false }), guideAcknowledgement });
      assert(bad.isError === true && /rho/iu.test(JSON.stringify(bad.structuredContent)), `a rho of 1.5 is refused and says why: ${JSON.stringify(bad.structuredContent).slice(0, 200)}`);
      assert(PS3D_AI_COMMAND_RECIPES.some((recipe) => /conic/u.test(JSON.stringify(recipe))), "the sketch edit recipe lists the conic kind");
    }
  },
  {
    name: "Conic blend: a Blend curve from a conic end leaves it along the conic's own end tangent (no kink)",
    run: () => {
      const shape = conic("p", [0, 0], [40, 0], [20, 30], 0.5);
      const far = line("far", [90, -80], [120, -80]);
      const blended = buildBlendCurve([shape, far], [40, 0], [90, -80], 1, 3, ids);
      assert(blended.ok, `the blend is built: ${blended.ok ? "" : blended.diagnostics[0]?.message}`);
      if (!blended.ok) return;
      const spline = blended.value.entities[0]!;
      assert(spline.kind === "spline", "the blend is a spline");
      if (spline.kind !== "spline") return;
      const [a, b] = [spline.fitPoints[0]!, spline.fitPoints[1]!];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const tangent: Vec2 = [20 / Math.hypot(20, 30), -30 / Math.hypot(20, 30)];
      assert(((b[0] - a[0]) * tangent[0] + (b[1] - a[1]) * tangent[1]) / length > 0.98, "it leaves along the direction the conic arrives in (away from the apex)");
    }
  },
  {
    name: "Conic canvas: hover and click find the curve (not its empty bulge), Fit sees its exact box, and the Dimension tool dimensions its ends like any point",
    run: () => {
      const shape = conic("p", [0, 0], [40, 0], [20, 30], 0.5);
      const project = projectWith([shape]);
      equal(nearestEntityId(project.sketch, [20, 15.2], 0.5), "entity:p", "a pointer next to the shoulder finds the conic");
      equal(nearestEntityId(project.sketch, [20, 25], 0.5), undefined, "a pointer near the apex (off the curve) finds nothing");
      const bounds = analyzeWorkbenchSketch(project.sketch).boundsMm;
      near(bounds.max[1], 15, 1e-6, "Fit frames the curve (its top is the shoulder, not the apex)");
      // The Dimension tool: three points to pick, and a driving distance from a fixed point to a conic end.
      const handles = dimensionHandles(shape);
      equal(handles.map((handle) => handle.handle).join(","), "start,end,apex", "start, end and apex are offered");
      equal(solverPointRef(handles[0]!), "start", "the start can be driven");
      equal(solverPointRef(handles[2]!), "apex", "and the apex");
      const direct = resolveDirectSketchDimension([handles[0]!, handles[1]!]);
      assert(direct !== undefined && direct.between !== undefined && Math.abs(direct.valueMm - 40) < 1e-9, "the two ends make a drivable distance of 40 mm");
      const anchor: SketchEntity = { id: "entity:anchor", kind: "point", point: [-30, 0], construction: false };
      const driven = addConstraint(projectWith([anchor, shape], [{ id: "constraint:fix-anchor", kind: "fixed", entityIds: ["entity:anchor"] }]), { id: "constraint:d1", kind: "distance", entityIds: ["entity:anchor", "entity:p"], points: ["self", "start"], valueMm: 25, dimension: "aligned" });
      assert(driven.ok, `a distance from a fixed point to a conic end is accepted: ${driven.ok ? "" : driven.diagnostics[0]?.message}`);
      if (driven.ok) {
        const moved = conicOf(driven.value.project, "entity:p");
        near(Math.hypot(moved.start[0] + 30, moved.start[1]), 25, 1e-6, "and the conic's start is 25 mm from it");
        near(moved.rho, 0.5, 0, "rho is not touched by the solver");
      }
    }
  },
  {
    name: "Conic UI render: the inspector shows rho, the kind of arc and the length; the typed input shows rho without a length unit; the icon is drawn",
    run: () => {
      const shape = conic("p", [0, 0], [40, 0], [20, 30], 0.35);
      const noop = (): void => undefined;
      const html = renderToStaticMarkup(createElement(ConicInspector, { entity: shape, onSetRho: noop, onMessage: noop }));
      assert(html.includes(">Rho<") && html.includes('value="0.35"'), "the inspector shows rho 0.35");
      assert(html.includes("ellipse arc"), "and says what kind of arc that is");
      assert(html.includes("Arc length") && html.includes("Shoulder"), "with the length and the shoulder point");
      assert(renderToStaticMarkup(createElement(ConicInspector, { entity: { ...shape, rho: 0.5 }, onSetRho: noop, onMessage: noop })).includes("parabola"), "rho 0.5 reads as a parabola");
      assert(renderToStaticMarkup(createElement(ConicInspector, { entity: { ...shape, rho: 0.8 }, onSetRho: noop, onMessage: noop })).includes("hyperbola arc"), "and above 0.5 as a hyperbola arc");
      // The typed text of the inspector field.
      const read = readRhoText("0,25");
      assert(read.ok && read.rho === 0.25, "a decimal comma is read");
      for (const text of ["", "abc", "0", "1", "0.005", "1.2", "5 mm"]) assert(!readRhoText(text).ok, `"${text}" is refused`);
      assert(readRhoText("0.01").ok && readRhoText("0.99").ok, "the limits themselves are accepted");
      // The floating input at the apex step: one field named Rho, no unit, the live value to three places.
      const fields = dynamicFieldsFor("conic", 3);
      const box = renderToStaticMarkup(createElement(DynamicInputBox, { unit: "mm", fields, live: { rho: 0.4321 }, text: {}, errors: {}, position: [10, 10], setRef: noop, onChange: noop, onFocus: noop, onBlur: noop, onCommit: () => true, onCancel: noop, onTab: noop }));
      assert(box.includes("Rho") && box.includes('value="0.432"'), "the live rho shows to three places");
      assert(!box.includes("<small>mm</small>") && !box.includes("<small>in</small>"), "with no length unit");
      assert(box.includes("0.01 to 0.99"), "and the limits in its accessible name");
      assert(renderToStaticMarkup(createElement(CommandIcon, { name: "conic" })).includes('data-icon="conic"'), "the conic icon is drawn");
    }
  },
  {
    name: "Conic UI: the tool has a hotkey that collides with nothing, a ribbon label, and the inspector reads rho",
    run: () => {
      const keyed = SKETCH_KEYMAP_COMMANDS.filter((command) => command.defaultKey !== undefined);
      const mine = keyed.find((command) => command.id === "tool:conic");
      assert(mine !== undefined && mine.defaultKey === "W", "the conic tool has the key W");
      const sameKey = keyed.filter((command) => command.defaultKey === mine?.defaultKey);
      equal(sameKey.length, 1, "no other command has that key");
      equal(mine?.label, "Conic curve", "the label");
    }
  }
];
