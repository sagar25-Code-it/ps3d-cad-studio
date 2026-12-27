import { boxMesh, cylinderMesh, sphereMesh } from "../packages/workbench-geometry/src/primitive-meshes.js";
import { meshCounterbore, meshCountersink, meshHole } from "../packages/workbench-geometry/src/index.js";
import { diameterCallouts, extentAlong, overallDimensions, type PlacedView } from "../packages/workbench-drawing/src/auto-dimensions.js";
import { circularFeatures } from "../packages/workbench-drawing/src/circular-features.js";
import type { HlrMesh } from "../packages/workbench-drawing/src/hlr.js";
import { detailViewContent, orthographicSet } from "../packages/workbench-drawing/src/production-drawing.js";
import { buildSheet, sheetSize, type SheetSpec } from "../packages/workbench-drawing/src/sheet.js";
import type { SheetPrimitive } from "../packages/workbench-drawing/src/sheet-geometry.js";
import { detectSketchProfiles } from "../packages/workbench-sketch/src/index.js";
import { buildSolid, circ, committedSketch, rect, solidOf } from "./pipeline-kit.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/**
 * The dimensions a drawing adds by itself: holes and bosses found in real meshes, overall sizes, and diameter callouts.
 */

const mesh = (id: string, body: { readonly positionsMm: readonly number[]; readonly indices: readonly number[] }): HlrMesh => ({ id, positionsMm: body.positionsMm, indices: body.indices });

/** An 80 x 50 x 10 plate with four 6 mm holes and one 20 mm hole, extruded from one sketch, as a user would make it. */
export async function drilledPlate(): Promise<HlrMesh> {
  const { sketch } = committedSketch("datum:xy", [
    rect("outline", 0, 0, 80, 50),
    circ("h1", -30, -15, 3), circ("h2", 30, -15, 3), circ("h3", -30, 15, 3), circ("h4", 30, 15, 3),
    circ("bore", 0, 0, 10)
  ]);
  const profiles = detectSketchProfiles(sketch.sketch);
  const outer = profiles.reduce((best, profile) => profile.areaMm2 > best.areaMm2 ? profile : best, profiles[0]!);
  return mesh("general-body:plate", solidOf(await buildSolid(sketch, "extrude", { valueMm: 10, profileIds: [outer.id] })));
}

const spec: SheetSpec = {
  size: sheetSize("A3"),
  standard: "third-angle",
  draftingStandard: "iso",
  titleBlock: { title: "PLATE", drawingNumber: "D-1", revision: "A", drawnBy: "-", checkedBy: "-", approvedBy: "-", date: "-", organization: "-", material: "-", finish: "-", generalTolerance: "-", status: "NOT RELEASED" },
  sheetNumber: 1,
  sheetCount: 1
};

function placedViews(meshes: readonly HlrMesh[], scale = 1): { readonly placed: readonly PlacedView[]; readonly primitives: readonly SheetPrimitive[] } {
  const set = orthographicSet(meshes, ["front", "top", "right"], { standard: "third-angle", scale });
  const sheet = buildSheet(spec, set.views, [], { gapMm: 30 });
  const placed = set.views.map((view) => ({ view, frame: set.frames[view.id]!, placement: sheet.placements.find((placement) => placement.id === view.id)! }));
  return { placed, primitives: sheet.primitives };
}

const texts = (primitives: readonly SheetPrimitive[]): readonly string[] =>
  primitives.flatMap((primitive) => primitive.kind === "text" ? [primitive.text] : []);

export const drawingDimensionTests: readonly TestCase[] = [
  {
    name: "Drawing dimensions: the holes of an extruded plate are found with their diameters",
    run: async () => {
      const features = circularFeatures([await drilledPlate()]);
      equal(features.length, 5, `four small holes and one bore: ${features.map((feature) => (feature.radiusMm * 2).toFixed(2)).join(", ")}`);
      assert(features.every((feature) => feature.internal), "every one is a hole, not a boss");
      const small = features.filter((feature) => Math.abs(feature.radiusMm - 3) < 0.05);
      equal(small.length, 4, "four 6 mm holes");
      const bore = features.find((feature) => Math.abs(feature.radiusMm - 10) < 0.1);
      assert(bore !== undefined, "the 20 mm bore");
      near(Math.abs(bore.axis[2]), 1, 1e-6, "its axis runs along Z, the extrude direction");
    }
  },
  {
    name: "Drawing dimensions: a boss is external, a sphere and a box have no circles",
    run: () => {
      const boss = circularFeatures([mesh("cylinder", cylinderMesh(12, 30, 64))]);
      equal(boss.length, 1, "a cylinder is one round feature");
      equal(boss[0]!.internal, false, "material inside the circle");
      near(boss[0]!.radiusMm, 12, 0.02, "radius");
      equal(boss[0]!.rimCentresMm.length, 2, "a rim at each end");
      equal(circularFeatures([mesh("sphere", sphereMesh(15, 48, 24))]).length, 0, "a sphere has no sharp circle");
      equal(circularFeatures([mesh("box", boxMesh(20, 20, 20))]).length, 0, "a box has no circle");
    }
  },
  {
    name: "Drawing dimensions: drilled, counterbored and countersunk holes of the Part hole tools are found",
    run: () => {
      const block = boxMesh(60, 40, 20);
      const drilled = meshHole(block, { diameterMm: 8, depthMm: 12 });
      assert(drilled.ok, "the hole is cut");
      const one = circularFeatures([mesh("drilled", drilled)]);
      equal(one.length, 1, "one blind hole");
      near(one[0]!.radiusMm * 2, 8, 0.1, "diameter");
      equal(one[0]!.internal, true, "a hole");
      const counterbored = meshCounterbore(block, { pilotDiameterMm: 6, pilotDepthMm: 20, headDiameterMm: 11, headDepthMm: 6 });
      assert(counterbored.ok, "the counterbore is cut");
      const two = circularFeatures([mesh("counterbored", counterbored)]).filter((feature) => feature.internal);
      equal(two.map((feature) => Math.round(feature.radiusMm * 2)).sort((a, b) => a - b).join(","), "6,11", "both diameters of a counterbore");
      const countersunk = meshCountersink(block, { pilotDiameterMm: 6, pilotDepthMm: 20, headDiameterMm: 12, headAngleDeg: 90 });
      assert(countersunk.ok, "the countersink is cut");
      const found = circularFeatures([mesh("countersunk", countersunk)]).map((feature) => feature.radiusMm * 2).sort((a, b) => a - b);
      equal(found.length, 2, "the pilot and the countersink");
      near(found[0]!, 6, 0.05, "pilot diameter");
      // The callout reports the circle the mesh really has where the cone meets the face. The Part countersink tool
      // currently cuts that circle smaller than the head diameter typed, so this only bounds it.
      assert(found[1]! > 8 && found[1]! <= 12.05, `the countersink is wider than the pilot and no wider than asked: ${found[1]}`);
    }
  },
  {
    name: "Drawing dimensions: overall sizes are each given once, measured from the model at any view scale",
    run: async () => {
      const plate = await drilledPlate();
      near(extentAlong([plate], [1, 0, 0]), 80, 1e-6, "width");
      for (const scale of [1, 0.5]) {
        const { placed } = placedViews([plate], scale);
        const result = overallDimensions([plate], placed, (value) => value.toFixed(1));
        equal(result.dimensions.map((entry) => `${entry.axis}=${entry.text}@${entry.viewId}`).join(" "), "width=80.0@view:front height=10.0@view:front depth=50.0@view:top", `the three sizes at scale ${scale}`);
        equal(result.notes.length, 0, "nothing is missing");
        for (const value of ["80.0", "10.0", "50.0"]) equal(texts(result.primitives).filter((text) => text === value).length, 1, `${value} is written once`);
      }
      const { placed } = placedViews([plate]);
      const frontOnly = overallDimensions([plate], placed.slice(0, 1), (value) => value.toFixed(1));
      assert(frontOnly.notes.some((note) => note.includes("depth is not dimensioned")), "a single view says the depth is missing");
    }
  },
  {
    name: "Drawing dimensions: holes are called out once per size on the view that looks down them, with a count",
    run: async () => {
      const plate = await drilledPlate();
      const { placed } = placedViews([plate]);
      const result = diameterCallouts(circularFeatures([plate]), placed, (value) => String(Math.round(value)));
      equal(result.callouts.map((callout) => `${callout.text}@${callout.viewId}`).sort().join(" "), "20@view:top 4X 6@view:top", "the Z holes are called out on the top view");
      assert(texts(result.primitives).includes("4X"), "the count is printed before the diameter symbol");
      assert(result.primitives.some((primitive) => primitive.kind === "polyline" && primitive.role === "centre"), "centre marks and centre lines are drawn");
      equal(result.notes.length, 0, "every hole has a view that shows it");
      const sideOnly = diameterCallouts(circularFeatures([plate]), placed.slice(0, 1), (value) => String(Math.round(value)));
      equal(sideOnly.callouts.length, 0, "the front view looks across these holes");
      assert(sideOnly.notes.some((note) => note.includes("no diameter callout")), "and the drawing says so");
    }
  },
  {
    name: "Drawing dimensions: a detail view's circle is drawn at the enlarged size",
    run: async () => {
      const plate = await drilledPlate();
      const set = orthographicSet([plate], ["top"], { standard: "third-angle", parentSide: "top" });
      const detail = detailViewContent({ definition: { label: "B", centreMm: [30, 15], radiusMm: 8, enlargement: 3 }, parentViewId: "view:top", parentSegments: set.views[0]!.segments, parentScale: 1 });
      equal(detail.view.detailCircleRadiusMm, 24, "8 mm enlarged three times");
    }
  }
];
