import {
  createWorkbenchProject,
  rotationFromEulerDeg,
  type AssemblyIntent,
  type ComponentInstance,
  type Vec3
} from "../packages/workbench-core/src/index.js";
import { findAssemblyInterference } from "../packages/workbench-geometry/src/assembly.js";
import {
  assemblyClearance,
  findAssemblyClashes,
  componentTriangleSoup,
  DEFAULT_CLASH_TOLERANCE_MM
} from "../packages/workbench-geometry/src/assembly-clash.js";
import { buildSurfaceBvh, closestPointOnSurface, pointInsideSurface, classifyTrianglePair, separatedByPlane, triangleDistance, triangleOf } from "../packages/workbench-geometry/src/surface-bvh.js";
import { closestGapBetween } from "../packages/workbench-geometry/src/assembly-clash.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

function box(id: string, translationMm: Vec3, sizeMm: Vec3, rotationDeg: Vec3 = [0, 0, 0]): ComponentInstance {
  return {
    id: `component:${id}`,
    name: id,
    shape: "box",
    grounded: false,
    visible: true,
    color: "#aab2b8",
    translationMm,
    rotationDeg,
    sizeMm,
    explosionDirection: [0, 0, 1]
  };
}

function assemblyOf(components: readonly ComponentInstance[]): AssemblyIntent {
  const base = createWorkbenchProject("project:test-clash").assembly;
  return { ...base, explodeMm: 0, components, mates: [] };
}

/** A closed box of triangles centred on `centre`, as a mesh component, with a chosen number of facets per side. */
function meshGrid(id: string, centre: Vec3, sizeMm: Vec3, cells: number): ComponentInstance {
  const positions: number[] = [];
  const indices: number[] = [];
  const half: Vec3 = [sizeMm[0] / 2, sizeMm[1] / 2, sizeMm[2] / 2];
  // Each of the six faces is a `cells` by `cells` grid, so the triangle count is 12 * cells * cells.
  const faces: readonly (readonly [number, number, number, number])[] = [
    [0, 1, 2, 1], [0, 1, 2, -1],
    [1, 2, 0, 1], [1, 2, 0, -1],
    [2, 0, 1, 1], [2, 0, 1, -1]
  ];
  for (const [u, v, w, sign] of faces) {
    const base = positions.length / 3;
    for (let row = 0; row <= cells; row += 1) {
      for (let column = 0; column <= cells; column += 1) {
        const point: [number, number, number] = [0, 0, 0];
        point[u] = -half[u]! + (column / cells) * sizeMm[u]!;
        point[v] = -half[v]! + (row / cells) * sizeMm[v]!;
        point[w] = half[w]! * sign;
        positions.push(point[0], point[1], point[2]);
      }
    }
    for (let row = 0; row < cells; row += 1) {
      for (let column = 0; column < cells; column += 1) {
        const a = base + row * (cells + 1) + column;
        const b = a + 1;
        const c = a + cells + 1;
        const d = c + 1;
        if (sign > 0) indices.push(a, b, c, b, d, c);
        else indices.push(a, c, b, b, c, d);
      }
    }
  }
  return {
    id: `component:${id}`,
    name: id,
    shape: "mesh",
    grounded: false,
    visible: true,
    color: "#aab2b8",
    translationMm: centre,
    rotationDeg: [0, 0, 0],
    sizeMm,
    explosionDirection: [0, 0, 1],
    mesh: { positionsMm: positions, indices }
  };
}

export const assemblyClashTests: readonly TestCase[] = [
  {
    name: "an angled brace 2.5 mm clear of a wall is reported clear, while the axis-aligned screen calls the same pair a clash",
    run: () => {
      // A 300 mm brace, 20 by 20 in section, runs diagonally at 45 degrees through the origin. A 20 by 20 by 60 post
      // stands beside it, turned the same way so their faces are parallel, 2.5 mm clear of the brace's side: a door
      // brace against a frame member, which is exactly the case the review named. The post sits in the empty corner
      // of the brace's axis-aligned box, so the two boxes overlap while the solids never come closer than 2.5 mm.
      const brace = box("brace", [0, 0, 0], [300, 20, 20], [0, 0, 45]);
      const diagonal = Math.SQRT1_2;
      // 10 mm of brace, 2.5 mm of gap and 10 mm of post, measured across the brace's axis.
      const across = 22.5;
      const along = 50;
      const postCentre: Vec3 = [diagonal * (along - across), diagonal * (along + across), 0];
      const post = box("post", postCentre, [20, 20, 60], [0, 0, 45]);
      const assembly = assemblyOf([brace, post]);

      const screen = findAssemblyInterference(assembly);
      equal(screen.length, 1, "the axis-aligned screen calls this pair a clash, because the turned brace's box swallows the post");

      const report = findAssemblyClashes(assembly);
      equal(report.interferingCount, 0, `the exact check finds no interference: ${report.pairs.map((pair) => `${pair.componentNames.join("/")} ${pair.state}`).join(", ")}`);
      equal(report.touchingCount, 0, "and nothing is touching either at a 0.0001 mm tolerance");
      equal(report.pairs.length, 0, "so the pair list is empty");
      equal(report.pairsClear, 1, "the pair was tested triangle against triangle and came out clear");

      const clearance = assemblyClearance(assembly, "component:brace", "component:post");
      assert(clearance !== undefined, "the clearance between the two is measurable");
      equal(clearance.state, "clear", "and reports them clear");
      near(clearance.distanceMm, 2.5, 1e-9, "the measured gap is the 2.5 mm the post was placed at");
      // Across the brace's axis the brace's face is 10 mm out and the post's face is 12.5 mm out.
      const acrossAxis = (point: Vec3): number => diagonal * (point[1]! - point[0]!);
      near(acrossAxis(clearance.firstPointMm), 10, 1e-9, "the point on the brace is on its own side face");
      near(acrossAxis(clearance.secondPointMm), 12.5, 1e-9, "and the point on the post is 2.5 mm beyond it");
    }
  },
  {
    name: "two faces resting exactly on each other are reported touching, not interfering, and a 2 mm overlap is interfering with its depth",
    run: () => {
      const left = box("left", [0, 0, 0], [20, 20, 20]);
      const flush = box("flush", [20, 0, 0], [20, 20, 20]);
      const touching = findAssemblyClashes(assemblyOf([left, flush]));
      equal(touching.pairs.length, 1, "the pair is reported");
      equal(touching.pairs[0]!.state, "touching", "faces that meet exactly are touching");
      equal(touching.interferingCount, 0, "and not interference");
      near(touching.pairs[0]!.separationMm, 0, 1e-9, "the gap between them is zero");
      equal(touching.pairs[0]!.penetrationMm, 0, "a touching pair has no penetration");

      const overlapping = box("deep", [18, 0, 0], [20, 20, 20]);
      const clash = findAssemblyClashes(assemblyOf([left, overlapping]));
      equal(clash.pairs.length, 1, "the overlapping pair is reported");
      const pair = clash.pairs[0]!;
      equal(pair.state, "interfering", "a 2 mm overlap is interference");
      assert(pair.penetrationMeasured, "the depth of a 2 mm overlap can be measured");
      near(pair.penetrationMm, 2, 1e-6, "and it is 2 mm");
      // The two cubes have the same section, so their four side faces are exactly coplanar and no triangle of one
      // passes transversally through a triangle of the other: the overlap is found by the interface points lying
      // inside the other solid, not by a crossing. The next case is the one that crosses.
      equal(pair.crossingTrianglePairs, 0, "sliding one cube into another of the same section crosses no triangle pair");
      near(pair.contactPointMm[0]!, 10, 1e-6, "the reported contact point is on the shared boundary at x = 10");

      const clearance = assemblyClearance(assemblyOf([left, overlapping]), "component:left", "component:deep");
      assert(clearance !== undefined && clearance.state === "interfering", "the clearance of an interfering pair says so");
      equal(clearance.distanceMm, 0, "and is zero, because the two surfaces share points");
    }
  },
  {
    name: "a turned block driven into a wall crosses triangle pairs and reports where the two surfaces first meet",
    run: () => {
      const wall = box("wall", [0, 0, 0], [20, 200, 200]);
      // A 40 mm cube turned about all three axes and pushed until its nearest corner is 3 mm past the wall face at
      // x = 10. Nothing is coplanar here, so the surfaces genuinely pass through each other. How far the turned cube
      // reaches along X is the first row of its rotation applied to its half sizes, with every term taken positive.
      const turn: Vec3 = [35, 25, 15];
      const rotation = rotationFromEulerDeg(turn);
      const reachX = 20 * (Math.abs(rotation[0]) + Math.abs(rotation[1]) + Math.abs(rotation[2]));
      const corner = box("corner", [10 + reachX - 3, 30, 0], [40, 40, 40], turn);
      const report = findAssemblyClashes(assemblyOf([wall, corner]));
      equal(report.interferingCount, 1, `the turned block interferes with the wall: ${report.pairs.map((pair) => pair.state).join(", ")}`);
      const pair = report.pairs[0]!;
      assert(pair.crossingTrianglePairs > 0, `triangle pairs are found crossing: ${pair.crossingTrianglePairs}`);
      near(pair.contactPointMm[0]!, 10, 1e-6, "the first contact point sits on the wall face the block went through");
      assert(pair.penetrationMeasured && pair.penetrationMm > 0, `the overlap has a measured depth: ${pair.penetrationMm} mm`);
      near(pair.penetrationMm, 3, 1e-6, "and it is the 3 mm the block was pushed in");
    }
  },
  {
    name: "a gap of exactly the tolerance reads as touching and one hair wider reads as clear",
    run: () => {
      const anchor = box("anchor", [0, 0, 0], [20, 20, 20]);
      const atTolerance = box("near", [20 + DEFAULT_CLASH_TOLERANCE_MM, 0, 0], [20, 20, 20]);
      const inside = findAssemblyClashes(assemblyOf([anchor, atTolerance]));
      equal(inside.touchingCount, 1, "a gap of exactly the tolerance is touching");
      near(inside.pairs[0]!.separationMm, DEFAULT_CLASH_TOLERANCE_MM, 1e-12, "and the gap is reported as it is");

      const outside = box("far", [20 + DEFAULT_CLASH_TOLERANCE_MM * 10, 0, 0], [20, 20, 20]);
      const clear = findAssemblyClashes(assemblyOf([anchor, outside]));
      equal(clear.pairs.length, 0, "ten times the tolerance is clear");
      equal(clear.pairsSkippedByBounds, 1, "and the bounding boxes alone already separate it, so no triangle is looked at");
    }
  },
  {
    name: "the clearance between two turned bodies matches the distance worked out by hand",
    run: () => {
      // A 10 mm cube at the origin and a second one centred on (40, 30, 0): the nearest points are the corners
      // (5, 5, z) and (35, 25, z), so the gap is sqrt(30² + 20²) = 36.0555... mm.
      const first = box("first", [0, 0, 0], [10, 10, 10]);
      const second = box("second", [40, 30, 0], [10, 10, 10]);
      const clearance = assemblyClearance(assemblyOf([first, second]), "component:first", "component:second");
      assert(clearance !== undefined, "the measurement is returned");
      near(clearance.distanceMm, Math.sqrt(30 * 30 + 20 * 20), 1e-9, "the gap is the corner-to-corner distance");
      near(clearance.firstPointMm[0]!, 5, 1e-9, "the closest point on the first cube is its +X +Y corner");
      near(clearance.firstPointMm[1]!, 5, 1e-9, "the closest point on the first cube is its +X +Y corner");
      near(clearance.secondPointMm[0]!, 35, 1e-9, "the closest point on the second cube is its -X -Y corner");
      near(clearance.secondPointMm[1]!, 25, 1e-9, "the closest point on the second cube is its -X -Y corner");

      // A Ø20 cylinder with its axis 35 mm from a wall face. The component renders as a 32-sided prism and 32 is a
      // multiple of four, so one of its facet corners sits exactly on the -X side of the axis: the nearest point of
      // the drawn shape really is 25 mm from the wall, with no facet error in between.
      const wall = box("wall", [0, 0, 0], [10, 200, 200]);
      const pin: ComponentInstance = { ...box("pin", [5 + 25 + 10, 0, 0], [20, 20, 40]), shape: "cylinder" };
      const pinGap = assemblyClearance(assemblyOf([wall, pin]), "component:wall", "component:pin");
      assert(pinGap !== undefined, "the cylinder clearance is returned");
      near(pinGap.distanceMm, 25, 1e-9, "the gap to the drawn 32-sided prism is 25 mm");
      near(pinGap.firstPointMm[0]!, 5, 1e-9, "measured from the wall's +X face");
      near(pinGap.secondPointMm[0]!, 30, 1e-9, "to the prism corner that lands on the -X side of its axis");
    }
  },
  {
    name: "a body wholly inside another is interference even though their surfaces never meet, and the report counts the work it did",
    run: () => {
      const shell = box("shell", [0, 0, 0], [100, 100, 100]);
      const core = box("core", [0, 0, 0], [20, 20, 20]);
      const report = findAssemblyClashes(assemblyOf([shell, core]));
      equal(report.pairs.length, 1, "the nested pair is reported");
      equal(report.pairs[0]!.state, "interfering", "a body inside another interferes with it");
      equal(report.pairs[0]!.containment, "second-inside-first", "and the report names which is inside which");
      near(report.pairs[0]!.penetrationMm, 40, 1e-6, "its depth is the distance from its corner to the outer surface");
      equal(report.componentsTested, 2, "both components were tested");
      equal(report.trianglesTested, 24, "two boxes are twelve triangles each");
      equal(report.pairsTested, 1, "one pair");
      equal(report.toleranceMm, DEFAULT_CLASH_TOLERANCE_MM, "at the default tolerance");
    }
  },
  {
    name: "the hierarchy answers nearest-point and inside tests on a real mesh component",
    run: () => {
      const component = meshGrid("cube", [0, 0, 0], [40, 40, 40], 2);
      const soup = componentTriangleSoup(component, 0);
      assert(soup !== undefined, "a mesh component has triangles");
      const bvh = buildSurfaceBvh(soup);
      equal(bvh.triangleCount, 48, "six faces of two-by-two cells are 48 triangles");
      assert(pointInsideSurface(bvh, [0, 0, 0]), "the centre of the cube is inside it");
      assert(!pointInsideSurface(bvh, [100, 0, 0]), "a point well outside is not");
      assert(!pointInsideSurface(bvh, [0, 0, 30]), "a point just beyond a face is not");
      const nearest = closestPointOnSurface(bvh, [30, 0, 0]);
      assert(nearest !== undefined, "the nearest surface point is found");
      near(nearest.distanceMm, 10, 1e-9, "a point 30 mm out from a face 20 mm out is 10 mm from the surface");
      near(nearest.pointMm[0]!, 20, 1e-9, "and the point itself is on that face");
    }
  },
  {
    name: "the triangle test separates crossing, contact and clear, and never calls a shared face a crossing",
    run: () => {
      const tolerance = 1e-4;
      const crossing = classifyTrianglePair(
        [-1, 0, -1], [1, 0, -1], [0, 0, 1],
        [0, -1, 0], [0, 1, 0], [0, 0, 0.5],
        tolerance
      );
      equal(crossing.state, "crossing", "two triangles in perpendicular planes that pass through each other are crossing");

      const shared = classifyTrianglePair(
        [0, 0, 0], [10, 0, 0], [0, 10, 0],
        [0, 0, 0], [10, 0, 0], [0, 10, 0],
        tolerance
      );
      equal(shared.state, "contact", "a triangle laid exactly on another is contact, not a crossing");
      near(shared.distanceMm, 0, 1e-12, "with no gap between them");

      const apart = classifyTrianglePair(
        [0, 0, 0], [10, 0, 0], [0, 10, 0],
        [0, 0, 5], [10, 0, 5], [0, 10, 5],
        tolerance
      );
      equal(apart.state, "clear", "parallel triangles 5 mm apart are clear");
      near(apart.distanceMm, 5, 1e-12, "and the gap is 5 mm");
    }
  },
  {
    name: "a clash scan over about 230,000 triangles finishes, and the report says how many triangle tests it took",
    run: () => {
      // Six 100-by-100-cell boxes: 120,000 triangles each would be past the component mesh limit, so each box is
      // 70 by 70 cells, which is 58,800 triangles; four of them is 235,200. Two pairs overlap and the rest are clear.
      const cells = 70;
      // The overlapping pairs meet corner to corner, not face to face, which is the ordinary case in a real model:
      // a few hundred triangles of each body are near the other, and the hierarchy throws the rest away.
      const components = [
        meshGrid("a", [0, 0, 0], [50, 50, 50], cells),
        meshGrid("b", [45, 45, 45], [50, 50, 50], cells),
        meshGrid("c", [0, 300, 0], [50, 50, 50], cells),
        meshGrid("d", [45, 345, 45], [50, 50, 50], cells)
      ];
      const total = components.reduce((sum, component) => sum + (component.mesh?.indices.length ?? 0) / 3, 0);
      assert(total > 200_000, `the scan runs on more than 200,000 triangles: ${total}`);
      const started = Date.now();
      const report = findAssemblyClashes(assemblyOf(components));
      const elapsed = Date.now() - started;
      equal(report.trianglesTested, total, "every triangle of every component is in the scan");
      equal(report.interferingCount, 2, "the two overlapping pairs are found");
      equal(report.pairsSkippedByBounds, 4, "the four far-apart pairs are thrown out by their bounding boxes alone");
      // Testing every triangle of each body against every triangle of the other would be about 6.9 billion tests for
      // the two overlapping pairs. The hierarchy brings it down to a few hundred thousand.
      const exhaustive = 2 * (total / 4) ** 2;
      assert(report.triangleTests > 0 && report.triangleTests < exhaustive / 1_000, `the hierarchy keeps the exact tests far below the ${exhaustive} an all-against-all scan would need: ${report.triangleTests}`);
      // A generous budget: the point of the check is that the work stays near-linear, not that a particular machine
      // hits a particular time. The measured time is reported in the package notes.
      assert(elapsed < 120_000, `the scan finished in ${elapsed} ms`);
      console.log(`      [clash] ${total} triangles, ${report.triangleTests} triangle tests, ${elapsed} ms`);
    }
  },
  {
    name: "two long beams crossing mid-span, far from every corner, report the full depth they cross by",
    run: () => {
      // The second beam dips 5 mm into the first. No corner of either is within half a metre of the overlap.
      const report = findAssemblyClashes(assemblyOf([box("rail", [0, 0, 0], [1000, 20, 20]), box("cross", [0, 0, 15], [20, 1000, 20])]));
      equal(report.interferingCount, 1, "the beams clash");
      equal(report.pairs[0]!.penetrationMeasured, true, "with a measured depth");
      near(report.pairs[0]!.penetrationMm, 5, 1e-6, "of the 5 mm they really overlap");
    }
  },
  {
    name: "a ray that passes through an edge or a corner does not turn inside into outside",
    run: () => {
      // The first ray direction is aimed straight at a corner of this box from its middle, and at an edge from a second
      // point, which is exactly where counting each triangle would count the one crossing twice.
      const direction = [0.572_364, 0.511_293, 0.641_301] as const;
      const soup = componentTriangleSoup(box("cube", [0, 0, 0], [20, 20, 20]), 0)!;
      const bvh = buildSurfaceBvh(soup);
      const reach = 10 / direction[2];
      const towardsCorner: Vec3 = [10 - direction[0] * reach, 10 - direction[1] * reach, 10 - direction[2] * reach];
      const towardsEdge: Vec3 = [10 - direction[0] * reach, 2 - direction[1] * reach, 10 - direction[2] * reach];
      equal(pointInsideSurface(bvh, towardsCorner), true, "a point aimed at a corner is inside");
      equal(pointInsideSurface(bvh, towardsEdge), true, "and one aimed at an edge");
      equal(pointInsideSurface(bvh, [30, 0, 0]), false, "while a point outside is outside");
    }
  },
  {
    name: "the shortcuts of the clash and clearance walks never change the answer: the same gap as testing every triangle pair",
    run: () => {
      // Two tilted, turned boxes of different sizes, so that no two faces are parallel.
      const first = componentTriangleSoup(box("first", [0, 0, 0], [40, 30, 20], [12, 25, 37]), 0)!;
      const second = componentTriangleSoup(box("second", [61, 17, -9], [10, 50, 8], [-31, 8, 64]), 0)!;
      let exhaustive = Infinity;
      for (let i = 0; i < first.indices.length / 3; i += 1) {
        for (let j = 0; j < second.indices.length / 3; j += 1) {
          const a = triangleOf(first, i);
          const b = triangleOf(second, j);
          const gap = triangleDistance(...a, ...b).distanceMm;
          exhaustive = Math.min(exhaustive, gap);
          assert(!separatedByPlane(...a, ...b, gap + 1e-9), "a plane never claims a pair is further apart than it is");
        }
      }
      near(closestGapBetween(buildSurfaceBvh(first), buildSurfaceBvh(second))!.distanceMm, exhaustive, 1e-9, "the pruned walk finds the same shortest distance");
      const flat = [[0, 0, 0], [10, 0, 0], [0, 10, 0]] as const;
      const above = [[1, 1, 3], [4, 1, 3.5], [1, 4, 4]] as const;
      assert(separatedByPlane(...flat, ...above, 2), "three corners 3 mm or more above a face are more than 2 mm from it");
      assert(!separatedByPlane(...flat, ...above, 5), "but the test cannot say they are more than 5 mm away");
    }
  }
];
