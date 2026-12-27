import { boxMesh, latheMesh } from "../packages/workbench-geometry/src/primitive-meshes.js";
import { hiddenLineRemoval, segmentBounds, type HlrMesh } from "../packages/workbench-drawing/src/hlr.js";
import { cutPlaneFacing, hatchLoops, sectionCut, evenOddArea } from "../packages/workbench-drawing/src/section.js";
import { brokenView, detailView, breakLines } from "../packages/workbench-drawing/src/view-ops.js";
import { auxiliaryFrame, frameForSide, placementForSide, sideForPlacement } from "../packages/workbench-drawing/src/view-frame.js";
import { arrangeViews, sheetSize, type SheetSpec } from "../packages/workbench-drawing/src/sheet.js";
import { auxiliaryViewContent, orthographicSet, sectionViewContent } from "../packages/workbench-drawing/src/production-drawing.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/**
 * Section, detail, auxiliary, broken and projected views, checked against solids whose answers are arithmetic: the cut area
 * of a tube, the true length of an inclined face, the part of a view a detail circle takes in.
 */

function prismMesh(profile: readonly (readonly [number, number])[], triangles: readonly (readonly [number, number, number])[], y0: number, y1: number, id = "prism"): HlrMesh {
  const positionsMm: number[] = [];
  for (const [x, z] of profile) positionsMm.push(x, y0, z);
  for (const [x, z] of profile) positionsMm.push(x, y1, z);
  const count = profile.length;
  const indices: number[] = [];
  for (const [a, b, c] of triangles) indices.push(a, c, b);
  for (const [a, b, c] of triangles) indices.push(count + a, count + b, count + c);
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    indices.push(index, next, count + next, index, count + next, count + index);
  }
  return { id, positionsMm, indices };
}

const L_PROFILE: readonly (readonly [number, number])[] = [[0, 0], [40, 0], [40, 10], [20, 10], [20, 20], [0, 20]];
const L_TRIANGLES: readonly (readonly [number, number, number])[] = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]];
/** A wedge whose top face is inclined, for the auxiliary view: it runs from (40, 10) up to (0, 30) in the XZ plane. */
const WEDGE_PROFILE: readonly (readonly [number, number])[] = [[0, 0], [40, 0], [40, 10], [0, 30]];
const WEDGE_TRIANGLES: readonly (readonly [number, number, number])[] = [[0, 1, 2], [0, 2, 3]];

function tubeMesh(): HlrMesh {
  const mesh = latheMesh([[6, -20], [20, -20], [20, 20], [6, 20], [6, -20]], 64);
  return { id: "tube", positionsMm: mesh.positionsMm, indices: mesh.indices };
}

function testSpec(): SheetSpec {
  return {
    size: sheetSize("A3"),
    standard: "third-angle",
    draftingStandard: "asme",
    sheetNumber: 1,
    sheetCount: 1,
    titleBlock: {
      title: "TEST PART", drawingNumber: "PS3D-TEST-001", revision: "A", drawnBy: "PS3D", checkedBy: "-", approvedBy: "-",
      date: "2026-01-01", organization: "PS3D", material: "NOT SPECIFIED", finish: "NOT SPECIFIED",
      generalTolerance: "LINEAR +/-0.2 mm", status: "NOT RELEASED"
    }
  };
}

function lengthOf(segment: { readonly a: readonly [number, number]; readonly b: readonly [number, number] }): number {
  return Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1]);
}

export const drawingViewTests: readonly TestCase[] = [
  {
    name: "a full section cuts exactly where it says and the cut area matches the solid it passed through",
    run: () => {
      const frame = frameForSide("front");
      const cut = sectionCut([tubeMesh()], frame, { label: "A-A", plane: cutPlaneFacing(frame, [0, 0, 0]), depth: "full" });
      equal(cut.loops.length, 2, "a plane through the axis of a tube cuts two rectangles, one each side of the bore");
      equal(cut.openChains.length, 0, "a closed solid gives closed cut outlines");
      near(cut.areaMm2, 2 * 14 * 40, 1e-6, "each cut rectangle is 14 mm of wall by 40 mm of height");
      for (const loop of cut.loops) {
        equal(loop.length, 4, "each cut rectangle has four corners");
        for (const point of loop) {
          assert(Math.abs(point[0]) >= 6 - 1e-9 && Math.abs(point[0]) <= 20 + 1e-9, "the cut face runs from the bore wall to the outside wall and nowhere else");
          near(Math.abs(point[1]), 20, 1e-9, "the cut face is the full height of the tube");
        }
      }
      for (const mesh of cut.meshes) {
        for (let index = 1; index < mesh.positionsMm.length; index += 3) {
          assert((mesh.positionsMm[index] ?? 0) >= -1e-9, "nothing in front of the cut plane is left in the section view");
        }
      }
    }
  },
  {
    name: "section hatching stays inside the cut material and keeps out of the bore",
    run: () => {
      const frame = frameForSide("front");
      const cut = sectionCut([tubeMesh()], frame, { label: "A-A", plane: cutPlaneFacing(frame, [0, 0, 0]), depth: "full" });
      const hatch = hatchLoops(cut.loops, { angleDeg: 45, spacingMm: 2.5 });
      assert(hatch.length > 20, "a 1120 mm2 cut face at 2.5 mm spacing takes many hatch lines");
      for (const [a, b] of hatch) {
        for (const point of [a, b]) {
          assert(Math.abs(point[0]) >= 6 - 1e-6, "no hatch line reaches into the bore");
          assert(Math.abs(point[0]) <= 20 + 1e-6 && Math.abs(point[1]) <= 20 + 1e-6, "no hatch line runs outside the cut face");
        }
        near(Math.abs((b[1] - a[1]) / (b[0] - a[0])), 1, 1e-6, "every hatch line follows the 45 degree angle it was given");
      }
      const sparse = hatchLoops(cut.loops, { angleDeg: 45, spacingMm: 10 });
      assert(sparse.length < hatch.length, "wider spacing draws fewer hatch lines");
    }
  },
  {
    name: "a half section cuts half the part and leaves the other half whole",
    run: () => {
      const frame = frameForSide("front");
      const cut = sectionCut([tubeMesh()], frame, {
        label: "B-B",
        plane: cutPlaneFacing(frame, [0, 0, 0]),
        depth: "half",
        halfPlane: { pointMm: [0, 0, 0], normalMm: [1, 0, 0] }
      });
      equal(cut.loops.length, 1, "a half section cuts only the half the second plane allows");
      near(cut.areaMm2, 14 * 40, 1e-6, "the cut face is one 14 by 40 mm rectangle");
      for (const point of cut.loops[0] ?? []) assert((point[0] ?? 0) >= 6 - 1e-9, "the cut face is wholly on the cut side");
      let frontMaterial = 0;
      for (const mesh of cut.meshes) {
        for (let index = 0; index + 2 < mesh.positionsMm.length; index += 3) {
          if ((mesh.positionsMm[index + 1] ?? 0) < -1e-6 && (mesh.positionsMm[index] ?? 0) < 0) frontMaterial += 1;
        }
      }
      assert(frontMaterial > 0, "the half that is not cut keeps the material in front of the plane");
      const missing = sectionCut([tubeMesh()], frame, { label: "C-C", plane: cutPlaneFacing(frame, [0, 0, 0]), depth: "half" });
      assert(missing.notes.some((note) => note.includes("without a second plane")), "a half section with no second plane says so instead of guessing one");
    }
  },
  {
    name: "a section view through a tube draws the cut outline, the hatch and the wall behind the cut",
    run: () => {
      const frame = frameForSide("front");
      const result = sectionViewContent([tubeMesh()], {
        definition: { label: "A-A", plane: cutPlaneFacing(frame, [0, 0, 0]), depth: "full" },
        parentViewId: "view:top",
        frame,
        hatch: { angleDeg: 45, spacingMm: 3 }
      });
      near(result.cutAreaMm2, 1120, 1e-6, "the section view reports the area it cut");
      equal(result.view.kind, "section", "the view is a section view");
      equal(result.view.label, "SECTION A-A", "the caption names the section the cutting line does");
      equal(result.view.cutLoops?.length ?? 0, 2, "both cut rectangles are outlined");
      assert((result.view.hatch?.length ?? 0) > 0, "the cut face is hatched");
      const bounds = segmentBounds(result.view.segments);
      assert(bounds !== undefined, "the remaining wall is projected");
      near(bounds.max[0], 20, 1e-6, "the projected wall is still 40 mm across");
    }
  },
  {
    name: "a detail view enlarges the region its circle covers and nothing else",
    run: () => {
      const block = prismMesh(L_PROFILE, L_TRIANGLES, 0, 20);
      const front = hiddenLineRemoval([block], frameForSide("front"));
      const detail = detailView(front.segments, { label: "B", centreMm: [20, 10], radiusMm: 8, enlargement: 2 });
      equal(detail.sourceSegmentCount, 2, "only the two edges that meet at the step corner reach inside an 8 mm circle there");
      equal(detail.segments.length, 2, "the detail draws those two edges and no others");
      near(detail.radiusMm, 16, 1e-9, "the circle round the detail view is the detail circle at the enlargement");
      const lengths = detail.segments.map(lengthOf).sort((left, right) => left - right);
      near(lengths[0] ?? 0, 16, 1e-9, "an 8 mm reach drawn at twice the size is 16 mm long on the sheet");
      near(lengths[1] ?? 0, 16, 1e-9, "both clipped edges reach the circle");
      for (const segment of detail.segments) {
        near(Math.hypot(segment.a[0], segment.a[1]), 0, 1e-9, "the detail is centred on the circle centre, so both edges start at its origin");
      }
      const empty = detailView(front.segments, { label: "C", centreMm: [200, 200], radiusMm: 5, enlargement: 2 });
      equal(empty.segments.length, 0, "a detail circle away from the part is empty");
      assert(empty.notes.some((note) => note.includes("no geometry")), "an empty detail says why it is empty");
      assert(detailView(front.segments, { label: "D", centreMm: [20, 10], radiusMm: 0, enlargement: 2 }).notes.length > 0, "a detail with no radius is refused with a reason");
    }
  },
  {
    name: "an auxiliary view shows an inclined face at true shape where a square view foreshortens it",
    run: () => {
      const wedge = prismMesh(WEDGE_PROFILE, WEDGE_TRIANGLES, 0, 20, "wedge");
      const trueLength = Math.hypot(40, 20);
      const auxiliary = auxiliaryViewContent([wedge], { label: "A", faceNormalMm: [20, 0, 40], aboutMm: [0, 0, 0] });
      /*
       * The inclined face is bounded in the auxiliary view by two lines that run the full 20 mm depth of the prism. How far
       * apart those two lines are is the width of the face, and in a view taken normal to the face that width is its true
       * width. Comparing the same pair in the top view, which looks down the Z axis, shows the foreshortening the auxiliary
       * view undoes.
       */
      const acrossLines = (segments: readonly { readonly a: readonly [number, number]; readonly b: readonly [number, number] }[], depthMm: number): readonly number[] =>
        segments
          .filter((segment) => Math.abs(segment.b[1] - segment.a[1]) < 1e-9 && Math.abs(Math.abs(segment.b[0] - segment.a[0]) - depthMm) < 1e-6)
          .map((segment) => segment.a[1])
          .sort((left, right) => left - right);
      const auxiliaryLines = acrossLines(auxiliary.view.segments, 20);
      assert(auxiliaryLines.length >= 2, "the auxiliary view draws the lines that bound the inclined face");
      const widest = (auxiliaryLines[auxiliaryLines.length - 1] ?? 0) - (auxiliaryLines[0] ?? 0);
      assert(auxiliaryLines.some((low) => auxiliaryLines.some((high) => Math.abs(high - low - trueLength) < 1e-6)), `the inclined face comes out ${trueLength.toFixed(4)} mm wide, its true width, and the lines found were at ${auxiliaryLines.map((value) => value.toFixed(4)).join(", ")}`);
      assert(widest >= trueLength - 1e-6, "the whole wedge is at least as wide as its inclined face");
      const top = hiddenLineRemoval([wedge], frameForSide("top"));
      const topBounds = segmentBounds(top.segments);
      assert(topBounds !== undefined, "the wedge projects into the top view");
      near(topBounds.max[0] - topBounds.min[0], 40, 1e-9, "the top view foreshortens the inclined face to the 40 mm it covers in plan");
      for (const segment of top.segments) {
        assert(lengthOf(segment) <= 40 + 1e-6, "nothing in the top view is longer than the plan the part covers");
      }
      const frame = auxiliaryFrame([20, 0, 40]);
      near(Math.hypot(frame.towardViewer[0], frame.towardViewer[1], frame.towardViewer[2]), 1, 1e-12, "the auxiliary frame looks along a unit normal");
      near(frame.towardViewer[0] * frame.up[0] + frame.towardViewer[1] * frame.up[1] + frame.towardViewer[2] * frame.up[2], 0, 1e-12, "the auxiliary frame is square");
    }
  },
  {
    name: "a broken view takes the length it says out of the middle and marks both breaks",
    run: () => {
      const bar = boxMesh(200, 20, 20);
      const front = hiddenLineRemoval([{ id: "bar", positionsMm: bar.positionsMm, indices: bar.indices }], frameForSide("front"));
      const before = segmentBounds(front.segments);
      assert(before !== undefined, "the bar projects to a rectangle");
      near(before.max[0] - before.min[0], 200, 1e-9, "the bar is 200 mm long before the break");
      const broken = brokenView(front.segments, { axis: "horizontal", fromMm: -20, toMm: 60, gapMm: 10 });
      near(broken.removedMm, 70, 1e-9, "an 80 mm break that leaves a 10 mm gap removes 70 mm");
      const after = segmentBounds(broken.segments);
      assert(after !== undefined, "the broken view still has geometry");
      near(after.max[0] - after.min[0], 130, 1e-9, "the drawn length is the full length less what the break removed");
      const lines = breakLines(broken.breakAtMm, "horizontal", -12, 12);
      equal(lines.length, 2, "a break is marked by a line each side of the gap");
      for (const line of lines) assert(line.length >= 5, "a break line is drawn as a zig-zag, not a single stroke");
      const notBroken = brokenView(front.segments, { axis: "horizontal", fromMm: 0, toMm: 5, gapMm: 10 });
      equal(notBroken.removedMm, 0, "a break shorter than its own gap removes nothing");
      assert(notBroken.notes.length > 0, "a break that does nothing says so");
    }
  },
  {
    name: "third-angle and first-angle layouts put the same views on opposite sides and keep them aligned",
    run: () => {
      const block = prismMesh(L_PROFILE, L_TRIANGLES, 0, 20);
      for (const standard of ["third-angle", "first-angle"] as const) {
        const set = orthographicSet([block], ["front", "top", "right"], { standard });
        const spec: SheetSpec = { ...testSpec(), standard };
        const arranged = arrangeViews(set.views, spec);
        const byId = new Map(arranged.placements.map((placement) => [placement.id, placement]));
        const front = byId.get("view:front");
        const top = byId.get("view:top");
        const right = byId.get("view:right");
        assert(front !== undefined && top !== undefined && right !== undefined, "all three views were placed");
        const centre = (placement: { readonly boundsMm: { readonly min: readonly [number, number]; readonly max: readonly [number, number] } }): readonly [number, number] =>
          [(placement.boundsMm.min[0] + placement.boundsMm.max[0]) / 2, (placement.boundsMm.min[1] + placement.boundsMm.max[1]) / 2];
        const frontCentre = centre(front);
        const topCentre = centre(top);
        const rightCentre = centre(right);
        near(topCentre[0], frontCentre[0], 1e-6, "the top view stays vertically aligned with the view it is projected from");
        near(rightCentre[1], frontCentre[1], 1e-6, "the side view stays horizontally aligned with the view it is projected from");
        if (standard === "third-angle") {
          assert(topCentre[1] > frontCentre[1], "third angle places the top view above the front view");
          assert(rightCentre[0] > frontCentre[0], "third angle places the right view to the right");
        } else {
          assert(topCentre[1] < frontCentre[1], "first angle places the top view below the front view");
          assert(rightCentre[0] < frontCentre[0], "first angle places the right view to the left");
        }
      }
    }
  },
  {
    name: "every orthographic side has a placement under both standards, and the two standards mirror each other",
    run: () => {
      const sides = ["front", "rear", "top", "bottom", "left", "right"] as const;
      for (const side of sides) {
        const third = placementForSide(side, "third-angle");
        const first = placementForSide(side, "first-angle");
        if (side === "front") { equal(third, "base", "the front view is the base view"); equal(first, "base", "the front view is the base view in both standards"); continue; }
        assert(third !== "base" && first !== "base", `${side} must be placed somewhere other than the base slot`);
        assert(third !== first, `${side} must sit on opposite sides of the base under the two standards`);
        equal(sideForPlacement(third, "third-angle"), side, "a third-angle placement names the side it holds");
        equal(sideForPlacement(first, "first-angle"), side, "a first-angle placement names the side it holds");
      }
    }
  },
  {
    name: "an arrangement that will not fit the sheet says so with the sizes",
    run: () => {
      const bar = boxMesh(900, 20, 500);
      const set = orthographicSet([{ id: "bar", positionsMm: bar.positionsMm, indices: bar.indices }], ["front", "top", "right"], { standard: "third-angle" });
      const arranged = arrangeViews(set.views, { ...testSpec(), size: sheetSize("A4") });
      assert(arranged.notes.some((note) => note.includes("drawing area is")), "an overfull sheet is reported with the room it has");
      const fitted = arrangeViews(set.views.map((view) => ({ ...view, scale: 0.2 })), { ...testSpec(), size: sheetSize("A1") });
      equal(fitted.notes.length, 0, "the same views at a smaller scale on a bigger sheet fit without a complaint");
    }
  },
  {
    name: "even-odd area treats a loop inside another as a hole",
    run: () => {
      const outer: readonly (readonly [number, number])[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
      const inner: readonly (readonly [number, number])[] = [[3, 3], [7, 3], [7, 7], [3, 7]];
      near(evenOddArea([outer]), 100, 1e-9, "a 10 by 10 loop is 100 mm2");
      near(evenOddArea([outer, inner]), 100 - 16, 1e-9, "a 4 by 4 loop inside it takes 16 mm2 away");
    }
  }
];
