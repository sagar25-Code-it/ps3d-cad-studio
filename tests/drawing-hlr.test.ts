import { boxMesh, latheMesh } from "../packages/workbench-geometry/src/primitive-meshes.js";
import { hiddenLineRemoval, segmentBounds, type HlrMesh, type HlrSegment } from "../packages/workbench-drawing/src/hlr.js";
import { frameForSide } from "../packages/workbench-drawing/src/view-frame.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/**
 * Hidden-line removal is checked against solids whose drawing can be worked out by hand: a cube from an isometric
 * direction, a tube seen from the side and along its axis, and a stepped block from the front and from the left. The counts
 * below are the counts a drafter would draw, which is the point of the merging step.
 */

/** A prism: a triangulated profile in the world XZ plane, swept along +Y between two depths. */
function prismMesh(profile: readonly (readonly [number, number])[], triangles: readonly (readonly [number, number, number])[], y0: number, y1: number): HlrMesh {
  const positionsMm: number[] = [];
  for (const [x, z] of profile) positionsMm.push(x, y0, z);
  for (const [x, z] of profile) positionsMm.push(x, y1, z);
  const count = profile.length;
  const indices: number[] = [];
  // The front cap faces -Y, so its triangles run the other way round than the triangulation order.
  for (const [a, b, c] of triangles) indices.push(a, c, b);
  for (const [a, b, c] of triangles) indices.push(count + a, count + b, count + c);
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    indices.push(index, next, count + next, index, count + next, count + index);
  }
  return { id: "prism", positionsMm, indices };
}

const L_PROFILE: readonly (readonly [number, number])[] = [[0, 0], [40, 0], [40, 10], [20, 10], [20, 20], [0, 20]];
const L_TRIANGLES: readonly (readonly [number, number, number])[] = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]];

/** A tube: an outer wall of radius 20 and a coaxial through hole of radius 6, 40 mm tall, centred on the origin. */
function tubeMesh(): HlrMesh {
  const mesh = latheMesh([[6, -20], [20, -20], [20, 20], [6, 20], [6, -20]], 64);
  return { id: "tube", positionsMm: mesh.positionsMm, indices: mesh.indices };
}

function countKind(segments: readonly HlrSegment[], kind: HlrSegment["kind"]): number {
  return segments.filter((segment) => segment.kind === kind).length;
}

function lengthOf(segment: HlrSegment): number {
  return Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1]);
}

export const drawingHlrTests: readonly TestCase[] = [
  {
    name: "hidden-line removal of a cube from an isometric direction draws nine visible and three hidden edges",
    run: () => {
      const cube = boxMesh(20, 20, 20);
      const result = hiddenLineRemoval([{ id: "cube", positionsMm: cube.positionsMm, indices: cube.indices }], frameForSide("iso-front-top-right"));
      assert(!result.refused, "a twelve-triangle cube is far below the triangle limit");
      equal(result.segments.length, 12, "a cube has twelve edges and every one of them is drawn from an isometric direction");
      equal(result.visibleCount, 9, "three faces of a cube face the eye, so nine of its edges are visible");
      equal(result.hiddenCount, 3, "the three edges meeting at the far corner are hidden by the three near faces");
      equal(countKind(result.segments, "silhouette"), 6, "the hexagonal outline is six silhouette edges");
      equal(countKind(result.segments, "crease"), 6, "the three near and three far edges are ninety-degree feature edges");
      equal(countKind(result.segments, "boundary"), 0, "a closed cube has no open boundary");
      for (const segment of result.segments) near(lengthOf(segment), 20 * Math.sqrt(2 / 3), 1e-9, "every edge of a cube foreshortens to the same length from an isometric direction");
      const hidden = result.segments.filter((segment) => segment.visibility === "hidden");
      for (const segment of hidden) {
        const touchesCentre = Math.hypot(segment.a[0], segment.a[1]) < 1e-9 || Math.hypot(segment.b[0], segment.b[1]) < 1e-9;
        assert(touchesCentre, "each hidden edge runs from the far corner, which projects to the centre of the hexagon");
      }
    }
  },
  {
    name: "a hidden edge disappears when hidden lines are switched off, and the visible set does not change",
    run: () => {
      const cube = boxMesh(20, 20, 20);
      const meshes: readonly HlrMesh[] = [{ id: "cube", positionsMm: cube.positionsMm, indices: cube.indices }];
      const withHidden = hiddenLineRemoval(meshes, frameForSide("iso-front-top-right"));
      const withoutHidden = hiddenLineRemoval(meshes, frameForSide("iso-front-top-right"), { includeHidden: false });
      equal(withoutHidden.hiddenCount, 0, "switching hidden lines off must leave none behind");
      equal(withoutHidden.visibleCount, withHidden.visibleCount, "switching hidden lines off must not change which edges are visible");
    }
  },
  {
    name: "a cube seen square on draws one square and nothing hidden",
    run: () => {
      const cube = boxMesh(20, 20, 20);
      const result = hiddenLineRemoval([{ id: "cube", positionsMm: cube.positionsMm, indices: cube.indices }], frameForSide("front"));
      equal(result.segments.length, 4, "the far face's edges coincide with the near face's and are drawn once");
      equal(result.hiddenCount, 0, "nothing of a cube is hidden when it is seen square on");
      const bounds = segmentBounds(result.segments);
      assert(bounds !== undefined, "a square has bounds");
      near(bounds.min[0], -10, 1e-9, "the square runs from -10 mm");
      near(bounds.max[1], 10, 1e-9, "the square runs to +10 mm");
    }
  },
  {
    name: "a cylinder with a through hole draws a rectangle and two hidden hole lines from the side",
    run: () => {
      const result = hiddenLineRemoval([tubeMesh()], frameForSide("front"), { creaseAngleDeg: 15 });
      equal(result.visibleCount, 4, "the side view of a tube is a rectangle: two rims and two silhouette lines");
      equal(result.hiddenCount, 2, "the bore shows as two hidden lines, one each side of the axis");
      const hidden = result.segments.filter((segment) => segment.visibility === "hidden");
      const columns = hidden.map((segment) => segment.a[0]).sort((left, right) => left - right);
      near(columns[0] ?? 0, -6, 1e-9, "the left hidden line sits on the bore wall at -6 mm");
      near(columns[1] ?? 0, 6, 1e-9, "the right hidden line sits on the bore wall at +6 mm");
      for (const segment of hidden) near(Math.abs(lengthOf(segment)), 40, 0.01, "each hidden bore line runs the full 40 mm height");
      const bounds = segmentBounds(result.segments);
      assert(bounds !== undefined, "the view has bounds");
      near(bounds.min[0], -20, 1e-9, "the outline is 40 mm across");
      near(bounds.max[0], 20, 1e-9, "the outline is 40 mm across");
    }
  },
  {
    name: "a tube seen along its axis draws both rims as closed runs of chords and hides nothing",
    run: () => {
      const result = hiddenLineRemoval([tubeMesh()], frameForSide("top"));
      equal(result.hiddenCount, 0, "seen along the axis, the far rims fall exactly on the near rims and are drawn once");
      equal(result.visibleCount, 128, "two 64-chord rims are drawn, each chord once");
      const radii = result.segments.map((segment) => Math.hypot(segment.a[0], segment.a[1]));
      const outer = radii.filter((radius) => radius > 10).length;
      equal(outer, 64, "the outer rim contributes 64 chords");
      equal(radii.length - outer, 64, "the bore rim contributes 64 chords");
    }
  },
  {
    name: "the crease angle decides whether a tessellated wall shows its facet lines",
    run: () => {
      const coarse = hiddenLineRemoval([tubeMesh()], frameForSide("front"), { creaseAngleDeg: 15 });
      const fine = hiddenLineRemoval([tubeMesh()], frameForSide("front"), { creaseAngleDeg: 1 });
      equal(coarse.creaseAngleDeg, 15, "the requested crease angle is reported back");
      assert(fine.segments.length > coarse.segments.length, "a crease angle below the 5.6-degree facet bend of a 64-segment wall draws every facet line");
      const clamped = hiddenLineRemoval([tubeMesh()], frameForSide("front"), { creaseAngleDeg: 400 });
      equal(clamped.creaseAngleDeg, 89, "an out-of-range crease angle is clamped, not obeyed");
    }
  },
  {
    name: "a stepped block draws its L outline from the front and one hidden step line from the left",
    run: () => {
      const block = prismMesh(L_PROFILE, L_TRIANGLES, 0, 20);
      const front = hiddenLineRemoval([block], frameForSide("front"));
      equal(front.visibleCount, 6, "the front view of an L-shaped block is its six-sided outline");
      equal(front.hiddenCount, 0, "nothing of a straight prism is hidden from the front");
      const left = hiddenLineRemoval([block], frameForSide("left"));
      equal(left.visibleCount, 4, "the left view is a rectangle, because the tall part covers the step");
      equal(left.hiddenCount, 1, "the step edge behind the near face is the one hidden line");
      const hidden = left.segments.find((segment) => segment.visibility === "hidden");
      assert(hidden !== undefined, "the hidden step line exists");
      near(hidden.a[1], 10, 1e-9, "the hidden step line sits at the 10 mm step height");
      near(hidden.b[1], 10, 1e-9, "the hidden step line is horizontal");
      near(Math.abs(lengthOf(hidden)), 20, 1e-9, "the hidden step line runs the full 20 mm depth of the block");
    }
  },
  {
    name: "a view with more triangles than its limit is refused instead of drawn half way",
    run: () => {
      const cube = boxMesh(20, 20, 20);
      const result = hiddenLineRemoval([{ id: "cube", positionsMm: cube.positionsMm, indices: cube.indices }], frameForSide("front"), { maxTriangles: 4 });
      assert(result.refused, "a view over the triangle limit is refused");
      equal(result.segments.length, 0, "a refused view draws nothing");
      assert(result.notes.some((note) => note.includes("12 triangles") && note.includes("limit is 4")), "the note must name both the count and the limit");
      equal(hiddenLineRemoval([], frameForSide("front")).segments.length, 0, "an empty view is empty, not an error");
    }
  }
];
