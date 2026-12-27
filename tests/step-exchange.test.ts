import {
  circleLoop,
  ellipseLoop,
  facetedSolidFromMesh,
  polygonLoop,
  prismaticSolid,
  revolvedSolid,
  type ProfileLoop,
  type ProfilePlane
} from "../packages/exchange-3d/src/step-build.js";
import type { StepModel, StepSolid, StepVec3 } from "../packages/exchange-3d/src/step-geometry.js";
import { readStepFile, stepReferencesResolve, type StepImportReport } from "../packages/exchange-3d/src/step-read.js";
import { parseStepText, partNamed, argOf, numbersOf, refsOf, stringOf } from "../packages/exchange-3d/src/step-part21.js";
import { writeStepFile } from "../packages/exchange-3d/src/step-write.js";
import { checkMesh } from "../packages/workbench-geometry/src/mesh-check.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

const XY_PLANE: ProfilePlane = { originMm: [0, 0, 0], uAxis: [1, 0, 0], vAxis: [0, 1, 0], normal: [0, 0, 1] };

function must<T>(result: { readonly ok: true; readonly solid: T } | { readonly ok: false; readonly reason: string }): T {
  if (!result.ok) throw new Error(`the exact shape was refused: ${result.reason}`);
  return result.solid;
}

function modelOf(solids: readonly StepSolid[], name = "Test part"): StepModel {
  return { name, unit: "mm", parts: [{ id: "part:test", name, solids }], notes: [] };
}

/** The axis-aligned box and the closed-mesh volume of a triangle soup, which is what a round trip is compared on. */
function meshFacts(positionsMm: readonly number[], indices: readonly number[]): {
  readonly min: StepVec3;
  readonly max: StepVec3;
  readonly volumeMm3: number;
  readonly areaMm2: number;
} {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 2 < positionsMm.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positionsMm[index + axis]!;
      min[axis] = Math.min(min[axis]!, value);
      max[axis] = Math.max(max[axis]!, value);
    }
  }
  let volume = 0;
  let area = 0;
  for (let index = 0; index + 2 < indices.length; index += 3) {
    const corner = (slot: number): StepVec3 => {
      const base = indices[index + slot]! * 3;
      return [positionsMm[base]!, positionsMm[base + 1]!, positionsMm[base + 2]!];
    };
    const [a, b, c] = [corner(0), corner(1), corner(2)];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    const ab: StepVec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac: StepVec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    area += Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]) / 2;
  }
  return { min, max, volumeMm3: volume, areaMm2: area };
}

/** A solid that came back with a crack or a flipped face is not a solid, however good its volume looks. */
function assertClosed(report: StepImportReport): void {
  for (const solid of report.solids) {
    const check = checkMesh(solid.positionsMm, solid.indices, { selfIntersection: false });
    equal(check.counts.openEdges, 0, `${solid.name}: no edge is left open where two faces meet`);
    equal(check.counts.nonManifoldEdges, 0, `${solid.name}: no edge is shared by more than two triangles`);
    equal(check.counts.inconsistentWindingEdges, 0, `${solid.name}: every triangle faces the same way out`);
  }
}

function readBack(text: string): StepImportReport {
  const result = readStepFile(text, { chordToleranceMm: 0.01 });
  if (!result.ok) throw new Error(`the written STEP did not read back: ${result.message}`);
  assertClosed(result.value);
  return result.value;
}

/**
 * A STEP file as another system would write it, entity by entity. Only what the reader needs is here: the point is the
 * topology, in particular the seams, poles and full turns that this writer never produces but other CAD systems do.
 */
class ForeignFile {
  private readonly lines: string[] = [];
  private next = 100;

  add(entity: string): string {
    const id = `#${this.next++}`;
    this.lines.push(`${id}=${entity};`);
    return id;
  }

  private static numbers(values: readonly number[]): string {
    return `(${values.map((value) => (Number.isInteger(value) ? `${value}.` : String(value))).join(",")})`;
  }

  point(at: StepVec3): string {
    return this.add(`CARTESIAN_POINT('',${ForeignFile.numbers(at)})`);
  }

  private direction(along: StepVec3): string {
    return this.add(`DIRECTION('',${ForeignFile.numbers(along)})`);
  }

  placement(origin: StepVec3, axis: StepVec3, reference: StepVec3): string {
    return this.add(`AXIS2_PLACEMENT_3D('',${this.point(origin)},${this.direction(axis)},${this.direction(reference)})`);
  }

  vertex(at: StepVec3): string {
    return this.add(`VERTEX_POINT('',${this.point(at)})`);
  }

  circle(origin: StepVec3, axis: StepVec3, reference: StepVec3, radius: number): string {
    return this.add(`CIRCLE('',${this.placement(origin, axis, reference)},${radius})`);
  }

  line(origin: StepVec3, along: StepVec3): string {
    return this.add(`LINE('',${this.point(origin)},${this.add(`VECTOR('',${this.direction(along)},1.)`)})`);
  }

  edge(start: string, end: string, curve: string): string {
    return this.add(`EDGE_CURVE('',${start},${end},${curve},.T.)`);
  }

  loop(...walk: readonly (readonly [string, boolean])[]): string {
    const oriented = walk.map(([edge, forward]) => this.add(`ORIENTED_EDGE('',*,*,${edge},${forward ? ".T." : ".F."})`));
    return this.add(`EDGE_LOOP('',(${oriented.join(",")}))`);
  }

  face(surface: string, sameSense: boolean, ...loops: readonly string[]): string {
    const bounds = loops.map((loop, index) => this.add(`${index === 0 ? "FACE_OUTER_BOUND" : "FACE_BOUND"}('',${loop},.T.)`));
    return this.add(`ADVANCED_FACE('',(${bounds.join(",")}),${surface},${sameSense ? ".T." : ".F."})`);
  }

  solid(name: string, faces: readonly string[]): string {
    return this.add(`MANIFOLD_SOLID_BREP('${name}',${this.add(`CLOSED_SHELL('',(${faces.join(",")}))`)})`);
  }

  text(angleUnit: "radian" | "degree" = "radian"): string {
    const units = [
      "#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));",
      "#2=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));",
      "#3=PLANE_ANGLE_MEASURE_WITH_UNIT(PLANE_ANGLE_MEASURE(0.0174532925199433),#2);",
      "#4=DIMENSIONAL_EXPONENTS(0.,0.,0.,0.,0.,0.,0.);",
      "#5=(CONVERSION_BASED_UNIT('DEGREE',#3)NAMED_UNIT(#4)PLANE_ANGLE_UNIT());",
      `#6=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNIT_ASSIGNED_CONTEXT((#1,${angleUnit === "degree" ? "#5" : "#2"}))REPRESENTATION_CONTEXT('',''));`
    ];
    return ["ISO-10303-21;", "HEADER;", "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));", "ENDSEC;", "DATA;", ...units, ...this.lines, "ENDSEC;", "END-ISO-10303-21;", ""].join("\n");
  }
}

/** A radius 5, height 10 cylinder with flat ends, its round face written one of the two ways CAD systems write it. */
function foreignCylinder(style: "seam" | "two-bounds", window = false): string {
  const file = new ForeignFile();
  const low = file.vertex([5, 0, 0]);
  const high = file.vertex([5, 0, 10]);
  const bottom = file.edge(low, low, file.circle([0, 0, 0], [0, 0, 1], [1, 0, 0], 5));
  const top = file.edge(high, high, file.circle([0, 0, 10], [0, 0, 1], [1, 0, 0], 5));
  const seam = file.edge(low, high, file.line([5, 0, 0], [0, 0, 1]));
  const loops = style === "seam"
    ? [file.loop([bottom, true], [seam, true], [top, false], [seam, false])]
    : [file.loop([bottom, true]), file.loop([top, false])];
  if (window) {
    // An opening from 150 to 210 degrees, straight across the place a seam would naively go.
    const at = (degrees: number, z: number): StepVec3 => [5 * Math.cos((degrees * Math.PI) / 180), 5 * Math.sin((degrees * Math.PI) / 180), z];
    const corners = [file.vertex(at(150, 3)), file.vertex(at(210, 3)), file.vertex(at(210, 7)), file.vertex(at(150, 7))] as const;
    const lower = file.edge(corners[0], corners[1], file.circle([0, 0, 3], [0, 0, 1], [1, 0, 0], 5));
    const upper = file.edge(corners[3], corners[2], file.circle([0, 0, 7], [0, 0, 1], [1, 0, 0], 5));
    const right = file.edge(corners[1], corners[2], file.line(at(210, 3), [0, 0, 1]));
    const left = file.edge(corners[0], corners[3], file.line(at(150, 3), [0, 0, 1]));
    loops.push(file.loop([left, true], [upper, true], [right, false], [lower, false]));
  }
  const faces = [
    file.face(file.add(`CYLINDRICAL_SURFACE('',${file.placement([0, 0, 0], [0, 0, 1], [1, 0, 0])},5.)`), true, ...loops),
    file.face(file.add(`PLANE('',${file.placement([0, 0, 0], [0, 0, -1], [1, 0, 0])})`), true, file.loop([bottom, false])),
    file.face(file.add(`PLANE('',${file.placement([0, 0, 10], [0, 0, 1], [1, 0, 0])})`), true, file.loop([top, true]))
  ];
  file.solid("Foreign cylinder", faces);
  return file.text();
}

/** Every surface keyword that appears in a written file, so a test can insist a cylinder really was written as one. */
function surfaceKeywords(text: string): ReadonlySet<string> {
  const parsed = parseStepText(text);
  if (!parsed.ok) throw new Error(parsed.message);
  const names = new Set<string>();
  for (const entity of parsed.entities.values()) for (const part of entity.parts) names.add(part.name);
  return names;
}

const plateWithHole = (): { readonly outer: ProfileLoop; readonly holes: readonly ProfileLoop[] } => ({
  outer: polygonLoop([[0, 0], [60, 0], [60, 40], [0, 40]]),
  holes: [circleLoop([30, 20], 8)]
});

export const stepExchangeTests: readonly TestCase[] = [
  {
    name: "step: an extruded rectangle is written as six planar faces and reads back as the same box",
    run: () => {
      const solid = must(prismaticSolid({ name: "Block", plane: XY_PLANE, outer: polygonLoop([[0, 0], [20, 0], [20, 10], [0, 10]]), holes: [], heightMm: 5 }));
      equal(solid.faces.length, 6, "a rectangle extruded straight has four walls and two caps");
      assert(solid.faces.every((face) => face.surface.kind === "plane"), "every face of a box is a plane");
      const written = writeStepFile(modelOf([solid]), { generatedAt: new Date("2026-01-02T03:04:05Z") });
      const resolved = stepReferencesResolve(written.text);
      assert(resolved.ok, `every reference in the file must resolve: ${resolved.ok ? "" : resolved.message}`);
      const report = readBack(written.text);
      equal(report.solids.length, 1, "one body comes back");
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      near(facts.volumeMm3, 20 * 10 * 5, 1e-6, "the box volume survives the round trip");
      near(facts.areaMm2, 2 * (20 * 10 + 20 * 5 + 10 * 5), 1e-6, "the box surface area survives the round trip");
      near(facts.min[0], 0, 1e-9, "the box starts at the origin");
      near(facts.max[2], 5, 1e-9, "the box is as tall as it was extruded");
    }
  },
  {
    name: "step: an extruded circle becomes cylindrical faces and round-trips to the right volume",
    run: () => {
      const solid = must(prismaticSolid({ name: "Pin", plane: XY_PLANE, outer: circleLoop([0, 0], 6), holes: [], heightMm: 12 }));
      const walls = solid.faces.filter((face) => face.surface.kind === "cylinder");
      equal(walls.length, 2, "a full circle is written as two half cylinders, so no edge closes on itself");
      assert(walls.every((face) => face.sameSense), "an outward bulging arc agrees with the cylinder's own normal");
      const written = writeStepFile(modelOf([solid]));
      assert(surfaceKeywords(written.text).has("CYLINDRICAL_SURFACE"), "the file carries a cylindrical surface, not triangles");
      const report = readBack(written.text);
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      // A 0.01 mm chord tolerance on a 6 mm radius allows the meshed circle to fall short by about 0.22 percent of its area.
      near(facts.volumeMm3, Math.PI * 36 * 12, Math.PI * 36 * 12 * 0.0025, "the cylinder volume comes back as close as the chord tolerance allows");
      equal(report.solids[0]!.approximatedFaces, 0, "every face of a cylinder sits on its own surface");
    }
  },
  {
    name: "step: a plate with a bore keeps the hole, and the bore face faces into the hole",
    run: () => {
      const { outer, holes } = plateWithHole();
      const solid = must(prismaticSolid({ name: "Plate", plane: XY_PLANE, outer, holes, heightMm: 10 }));
      const bores = solid.faces.filter((face) => face.surface.kind === "cylinder");
      equal(bores.length, 2, "the bore is two half cylinders");
      assert(bores.every((face) => !face.sameSense), "a bore cuts inward, so the face normal is the reverse of the cylinder's");
      const caps = solid.faces.filter((face) => face.role.startsWith("cap."));
      equal(caps.length, 2, "the plate has two caps");
      assert(caps.every((face) => face.inner.length === 1), "each cap carries the bore as an inner bound");
      const report = readBack(writeStepFile(modelOf([solid])).text);
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      near(facts.volumeMm3, (60 * 40 - Math.PI * 64) * 10, 60 * 40 * 10 * 0.001, "the bore is subtracted from the plate volume");
    }
  },
  {
    name: "step: a revolved rectangle becomes a cylinder with planar ends",
    run: () => {
      // A 10 by 30 rectangle sitting 20 away from the sketch Y axis, turned all the way round: a tube.
      const solid = must(revolvedSolid({
        name: "Tube",
        plane: XY_PLANE,
        outer: polygonLoop([[20, 0], [30, 0], [30, 30], [20, 30]]),
        holes: [],
        axisPointMm: [0, 0],
        axisDirection: [0, 1],
        startAngleDeg: 0,
        totalAngleDeg: 360
      }));
      const kinds = solid.faces.map((face) => face.surface.kind).sort();
      equal(kinds.filter((kind) => kind === "cylinder").length, 4, "the inner and outer walls are two half turns each");
      equal(kinds.filter((kind) => kind === "plane").length, 4, "the two flat ends are two half turns each");
      const written = writeStepFile(modelOf([solid]));
      const report = readBack(written.text);
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      const expected = Math.PI * (30 * 30 - 20 * 20) * 30;
      near(facts.volumeMm3, expected, expected * 0.003, "the tube volume survives the revolve and the round trip");
      near(facts.max[0], 30, 0.02, "the tube reaches its outer radius");
    }
  },
  {
    name: "step: a revolved arc becomes a torus and a revolved slant becomes a cone",
    run: () => {
      const torus = must(revolvedSolid({
        name: "Ring",
        plane: XY_PLANE,
        outer: circleLoop([40, 0], 6),
        holes: [],
        axisPointMm: [0, 0],
        axisDirection: [0, 1],
        startAngleDeg: 0,
        totalAngleDeg: 360
      }));
      assert(torus.faces.every((face) => face.surface.kind === "torus"), "a circle turned about a far axis is a torus and nothing else");
      const torusText = writeStepFile(modelOf([torus])).text;
      assert(surfaceKeywords(torusText).has("TOROIDAL_SURFACE"), "the file carries a toroidal surface");
      const torusFacts = meshFacts(readBack(torusText).solids[0]!.positionsMm, readBack(torusText).solids[0]!.indices);
      const torusVolume = 2 * Math.PI * Math.PI * 40 * 36;
      near(torusFacts.volumeMm3, torusVolume, torusVolume * 0.01, "the torus volume is within one percent of the exact figure");

      const cone = must(revolvedSolid({
        name: "Cone",
        plane: XY_PLANE,
        outer: polygonLoop([[0, 0], [10, 0], [0, 25]]),
        holes: [],
        axisPointMm: [0, 0],
        axisDirection: [0, 1],
        startAngleDeg: 0,
        totalAngleDeg: 360
      }));
      const coneKinds = cone.faces.map((face) => face.surface.kind);
      equal(coneKinds.filter((kind) => kind === "cone").length, 2, "the slanted edge sweeps two half cones");
      equal(coneKinds.filter((kind) => kind === "plane").length, 2, "the base sweeps two half discs");
      const coneText = writeStepFile(modelOf([cone])).text;
      assert(surfaceKeywords(coneText).has("CONICAL_SURFACE"), "the file carries a conical surface");
      const coneReport = readBack(coneText);
      const coneFacts = meshFacts(coneReport.solids[0]!.positionsMm, coneReport.solids[0]!.indices);
      const coneVolume = (Math.PI * 100 * 25) / 3;
      near(coneFacts.volumeMm3, coneVolume, coneVolume * 0.01, "the cone volume is within one percent of the exact figure");
    }
  },
  {
    name: "step: a revolved semicircle becomes a spherical surface",
    run: () => {
      const half: ProfileLoop = {
        segments: [
          { kind: "arc", center: [0, 0], radiusMm: 15, start: [0, -15], end: [0, 15], counterClockwise: false },
          { kind: "line", start: [0, 15], end: [0, -15] }
        ]
      };
      const sphere = must(revolvedSolid({
        name: "Ball",
        plane: XY_PLANE,
        outer: half,
        holes: [],
        axisPointMm: [0, 0],
        axisDirection: [0, 1],
        startAngleDeg: 0,
        totalAngleDeg: 360
      }));
      equal(sphere.faces.length, 2, "the straight edge on the axis sweeps nothing, so a ball is two lunes");
      assert(sphere.faces.every((face) => face.surface.kind === "sphere"), "the arc about a centre on the axis is a spherical surface");
      const text = writeStepFile(modelOf([sphere])).text;
      assert(surfaceKeywords(text).has("SPHERICAL_SURFACE"), "the file carries a spherical surface");
      const facts = meshFacts(readBack(text).solids[0]!.positionsMm, readBack(text).solids[0]!.indices);
      const volume = (4 / 3) * Math.PI * 15 ** 3;
      near(facts.volumeMm3, volume, volume * 0.01, "the ball volume is within one percent of the exact figure");
    }
  },
  {
    name: "step: an ellipse and a spline edge keep their exact curve, and a conic keeps its weights",
    run: () => {
      const elliptical = must(prismaticSolid({ name: "Oval", plane: XY_PLANE, outer: ellipseLoop([0, 0], 20, 12, 30), holes: [], heightMm: 4 }));
      const ovalText = writeStepFile(modelOf([elliptical])).text;
      assert(surfaceKeywords(ovalText).has("SURFACE_OF_LINEAR_EXTRUSION"), "an extruded ellipse is a surface of linear extrusion");
      assert(surfaceKeywords(ovalText).has("ELLIPSE"), "the ellipse itself is written as an ellipse");
      const ovalFacts = meshFacts(readBack(ovalText).solids[0]!.positionsMm, readBack(ovalText).solids[0]!.indices);
      near(ovalFacts.volumeMm3, Math.PI * 20 * 12 * 4, Math.PI * 20 * 12 * 4 * 0.01, "the elliptical prism keeps its volume");

      // A quarter circle as a rational quadratic: the middle weight is cos(45 degrees), which is what makes it exact.
      const weight = Math.SQRT1_2;
      const conic: ProfileLoop = {
        segments: [
          { kind: "curve", start: [10, 0], end: [0, 10], degree: 2, controls: [[10, 0], [10, 10], [0, 10]], knots: [0, 1], multiplicities: [3, 3], weights: [1, weight, 1] },
          { kind: "line", start: [0, 10], end: [0, 0] },
          { kind: "line", start: [0, 0], end: [10, 0] }
        ]
      };
      const quarter = must(prismaticSolid({ name: "Quarter", plane: XY_PLANE, outer: conic, holes: [], heightMm: 3 }));
      const conicText = writeStepFile(modelOf([quarter])).text;
      assert(conicText.includes("RATIONAL_B_SPLINE_CURVE"), "a conic is written as a rational B-spline, not sampled");
      const parsed = parseStepText(conicText);
      assert(parsed.ok, "the conic file parses");
      if (parsed.ok) {
        const rationalId = (parsed.byName.get("RATIONAL_B_SPLINE_CURVE") ?? [])[0];
        assert(rationalId !== undefined, "the file holds a rational B-spline curve");
        const entity = parsed.entities.get(rationalId!);
        const weights = numbersOf(argOf(partNamed(entity, "RATIONAL_B_SPLINE_CURVE")!, 0));
        equal(weights.length, 3, "three control points carry three weights");
        near(weights[1]!, weight, 1e-12, "the middle weight is written exactly, so the arc is a true quarter circle");
        const knotted = partNamed(entity, "B_SPLINE_CURVE_WITH_KNOTS")!;
        equal(numbersOf(argOf(knotted, 0)).join(","), "3,3", "the knot multiplicities clamp both ends of the quadratic");
        equal(numbersOf(argOf(knotted, 1)).join(","), "0,1", "the knot values are the ones the segment carries");
        const degree = numbersOf(argOf(partNamed(entity, "B_SPLINE_CURVE")!, 0))[0];
        equal(degree, 2, "a conic is a quadratic");
      }
      const quarterFacts = meshFacts(readBack(conicText).solids[0]!.positionsMm, readBack(conicText).solids[0]!.indices);
      near(quarterFacts.volumeMm3, (Math.PI * 100 * 3) / 4, 0.3, "the quarter-round prism has a quarter circle's volume, so the weight was honoured");
    }
  },
  {
    name: "step: units and part names survive, in millimetres and in inches",
    run: () => {
      const solid = must(prismaticSolid({ name: "Spacer body", plane: XY_PLANE, outer: polygonLoop([[0, 0], [25.4, 0], [25.4, 25.4], [0, 25.4]]), holes: [], heightMm: 25.4 }));
      const metric = readBack(writeStepFile(modelOf([solid], "Spacer")).text);
      equal(metric.mmPerUnit, 1, "a millimetre file reads back as millimetres");
      equal(metric.solids[0]!.productName, "Spacer", "the product name comes back");
      equal(metric.solids[0]!.name, "Spacer body", "the body name comes back");
      const inchModel: StepModel = { ...modelOf([solid], "Spacer"), unit: "in" };
      const inchText = writeStepFile(inchModel).text;
      assert(inchText.includes("CONVERSION_BASED_UNIT('INCH'"), "an inch file declares the inch as a conversion based unit");
      const imperial = readBack(inchText);
      near(imperial.mmPerUnit, 25.4, 1e-9, "an inch file reads back with 25.4 mm per unit");
      const imperialFacts = meshFacts(imperial.solids[0]!.positionsMm, imperial.solids[0]!.indices);
      near(imperialFacts.volumeMm3, 25.4 ** 3, 1e-3, "the cube is the same size whichever unit the file used");
    }
  },
  {
    name: "step: a body with no exact shape is written as a tessellated solid and said to be one",
    run: () => {
      const positions = [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10];
      const indices = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];
      const tessellated: StepSolid = { kind: "tessellated", name: "Scanned body", positionsMm: positions, indices, reason: "the feature history has a mesh Boolean, which has no exact surface" };
      const written = writeStepFile(modelOf([tessellated], "Scan"));
      equal(written.exactBodies.length, 0, "nothing in this file is exact");
      equal(written.tessellatedBodies.length, 1, "the one body is reported as tessellated");
      assert(written.text.includes("TRIANGULATED_FACE("), "the body is an AP242 triangulated face");
      assert(written.text.includes("TESSELLATED_SHAPE_REPRESENTATION"), "its representation says it is tessellated");
      const descriptionSaysSo = written.text.includes("tessellated shape, not exact faces") && written.text.includes("mesh Boolean");
      assert(descriptionSaysSo, "the file header names the body and the reason it is not exact");
      const report = readBack(written.text);
      equal(report.solids[0]!.source, "tessellated", "the reader says the shape came from triangles");
      equal(report.solids[0]!.indices.length, 12, "all four triangles come back");
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      near(Math.abs(facts.volumeMm3), (10 * 10 * 10) / 6, 1e-6, "the tetrahedron keeps its volume");
      const parsedDescription = parseStepText(written.text);
      assert(parsedDescription.ok && parsedDescription.description.some((line) => line.includes("tessellated")), "the description a reader sees mentions the tessellation");
    }
  },
  {
    name: "step: triangles can be written as planar faces instead, for processors that read no tessellated shape",
    run: () => {
      const positions = [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10];
      const indices = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];
      const faceted = must(facetedSolidFromMesh("Scanned body", positions, indices));
      equal(faceted.faces.length, 4, "each triangle is one planar face");
      equal(faceted.edges.length, 6, "a tetrahedron has six edges, each shared by two faces");
      const tessellated: StepSolid = { kind: "tessellated", name: "Scanned body", positionsMm: positions, indices, reason: "no exact surface" };
      const written = writeStepFile(modelOf([tessellated]), { tessellatedAs: "faceted-brep" });
      assert(!written.text.includes("TRIANGULATED_FACE("), "this form writes no tessellated face");
      assert(written.text.includes("MANIFOLD_SOLID_BREP"), "it writes a manifold B-rep of planar faces");
      equal(written.tessellatedBodies.length, 1, "it is still reported as an approximation, not as exact faces");
      const report = readBack(written.text);
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      near(Math.abs(facts.volumeMm3), (10 * 10 * 10) / 6, 1e-6, "the shape is unchanged");
    }
  },
  {
    name: "step: an assembly of several parts keeps its structure and its placements",
    run: () => {
      const block = must(prismaticSolid({ name: "Block body", plane: XY_PLANE, outer: polygonLoop([[0, 0], [20, 0], [20, 20], [0, 20]]), holes: [], heightMm: 10 }));
      const pin = must(prismaticSolid({ name: "Pin body", plane: XY_PLANE, outer: circleLoop([0, 0], 4), holes: [], heightMm: 30 }));
      const model: StepModel = {
        name: "Fixture",
        unit: "mm",
        parts: [{ id: "part:block", name: "Base block", solids: [block] }, { id: "part:pin", name: "Dowel pin", solids: [pin] }],
        assembly: {
          id: "assembly:fixture",
          name: "Fixture",
          occurrences: [
            { id: "occurrence:1", name: "Base block 1", partId: "part:block", placement: { origin: [0, 0, 0], axis: [0, 0, 1], refDirection: [1, 0, 0] } },
            { id: "occurrence:2", name: "Dowel pin 1", partId: "part:pin", placement: { origin: [10, 10, 10], axis: [0, 0, 1], refDirection: [1, 0, 0] } }
          ]
        },
        notes: []
      };
      const written = writeStepFile(model);
      const resolved = stepReferencesResolve(written.text);
      assert(resolved.ok, `an assembly file must resolve every reference: ${resolved.ok ? "" : resolved.message}`);
      const parsed = parseStepText(written.text);
      assert(parsed.ok, "the assembly file parses");
      if (parsed.ok) {
        equal((parsed.byName.get("NEXT_ASSEMBLY_USAGE_OCCURRENCE") ?? []).length, 2, "two placements become two usage occurrences");
        equal((parsed.byName.get("PRODUCT") ?? []).length, 3, "two parts and the assembly are three products");
        const products = (parsed.byName.get("PRODUCT") ?? []).map((id) => stringOf(argOf(partNamed(parsed.entities.get(id), "PRODUCT")!, 1)));
        assert(products.includes("Base block") && products.includes("Dowel pin") && products.includes("Fixture"), `the product names are written: ${products.join(", ")}`);
        const transforms = parsed.byName.get("ITEM_DEFINED_TRANSFORMATION") ?? [];
        equal(transforms.length, 2, "each occurrence carries its own transform");
      }
      const report = readBack(written.text);
      equal(report.occurrences.length, 2, "the reader finds both occurrences");
      const pinOccurrence = report.occurrences.find((occurrence) => occurrence.childName === "Dowel pin");
      assert(pinOccurrence !== undefined, "the pin occurrence names its child product");
      equal(pinOccurrence?.parentName, "Fixture", "and its parent is the assembly");
      equal(report.solids.length, 2, "both bodies come back");
      const names = report.solids.map((solid) => solid.productName).sort();
      equal(names.join(","), "Base block,Dowel pin", "each body is attributed to its own product");
    }
  },
  {
    name: "step: a full cylinder written by another system, with a seam edge or with two bare circles, reads back closed",
    run: () => {
      for (const style of ["seam", "two-bounds"] as const) {
        const report = readBack(foreignCylinder(style));
        const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
        near(facts.volumeMm3, Math.PI * 25 * 10, Math.PI * 25 * 10 * 0.005, `${style}: the cylinder has its volume`);
        near(facts.areaMm2, 2 * Math.PI * 5 * 10 + 2 * Math.PI * 25, 2, `${style}: the round face is meshed once, not twice`);
        equal(report.solids[0]!.approximatedFaces, 0, `${style}: no face had to be approximated`);
      }
    }
  },
  {
    name: "step: an opening across the seam of a full cylinder stays an opening",
    run: () => {
      const result = readStepFile(foreignCylinder("two-bounds", true), { chordToleranceMm: 0.01 });
      assert(result.ok, "the file reads");
      if (!result.ok) return;
      const solid = result.value.solids[0]!;
      const facts = meshFacts(solid.positionsMm, solid.indices);
      const opening = 5 * (Math.PI / 3) * 4;
      near(facts.areaMm2, 2 * Math.PI * 5 * 10 + 2 * Math.PI * 25 - opening, 2, "the opening is missing from the area");
      equal(solid.approximatedFaces, 0, "the face with the opening is still evaluated on its own surface");
      const check = checkMesh(solid.positionsMm, solid.indices, { selfIntersection: false });
      assert(check.counts.openEdges > 0, "the walls of the opening were not given, so its rim is open");
      equal(check.counts.inconsistentWindingEdges, 0, "and nothing is inside out");
    }
  },
  {
    name: "step: a ball written with only a seam, or with no edge at all, reads back as a closed ball",
    run: () => {
      for (const style of ["seam", "vertex-loop"] as const) {
        const file = new ForeignFile();
        const south = file.vertex([0, 0, -8]);
        const north = file.vertex([0, 0, 8]);
        const surface = file.add(`SPHERICAL_SURFACE('',${file.placement([0, 0, 0], [0, 0, 1], [1, 0, 0])},8.)`);
        let loop: string;
        if (style === "seam") {
          const meridian = file.edge(south, north, file.circle([0, 0, 0], [0, -1, 0], [1, 0, 0], 8));
          loop = file.loop([meridian, true], [meridian, false]);
        } else {
          loop = file.add(`VERTEX_LOOP('',${north})`);
        }
        file.solid("Ball", [file.face(surface, true, loop)]);
        const report = readBack(file.text());
        const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
        const volume = (4 / 3) * Math.PI * 8 ** 3;
        near(facts.volumeMm3, volume, volume * 0.01, `${style}: the ball has its volume`);
        equal(report.solids[0]!.approximatedFaces, 0, `${style}: the sphere is evaluated exactly`);
      }
    }
  },
  {
    name: "step: a cone that runs to its apex reads back closed, with its angle written in degrees",
    run: () => {
      const file = new ForeignFile();
      const rim = file.vertex([10, 0, 0]);
      const apex = file.vertex([0, 0, 25]);
      const circle = file.edge(rim, rim, file.circle([0, 0, 0], [0, 0, 1], [1, 0, 0], 10));
      const slant = file.edge(rim, apex, file.line([10, 0, 0], [-10 / Math.hypot(10, 25), 0, 25 / Math.hypot(10, 25)]));
      // The axis points away from the apex, so the radius grows along it, as the standard's positive semi-angle asks.
      const degrees = (Math.atan(10 / 25) * 180) / Math.PI;
      const surface = file.add(`CONICAL_SURFACE('',${file.placement([0, 0, 0], [0, 0, -1], [1, 0, 0])},10.,${degrees})`);
      file.solid("Cone", [
        file.face(surface, true, file.loop([circle, true], [slant, true], [slant, false])),
        file.face(file.add(`PLANE('',${file.placement([0, 0, 0], [0, 0, -1], [1, 0, 0])})`), true, file.loop([circle, false]))
      ]);
      const report = readBack(file.text("degree"));
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      const volume = (Math.PI * 100 * 25) / 3;
      near(facts.volumeMm3, volume, volume * 0.01, "the cone has its volume, so the degrees were read as degrees");
      near(facts.max[2], 25, 1e-6, "it reaches its apex");
      assert(report.solids[0]!.indices.length / 3 < 600, `a cone needs no thousands of triangles: ${report.solids[0]!.indices.length / 3}`);
    }
  },
  {
    name: "step: a whole ring written as one face with two seams reads back closed",
    run: () => {
      const file = new ForeignFile();
      const start = file.vertex([25, 0, 0]);
      const around = file.edge(start, start, file.circle([0, 0, 0], [0, 0, 1], [1, 0, 0], 25));
      const tube = file.edge(start, start, file.circle([20, 0, 0], [0, -1, 0], [1, 0, 0], 5));
      const surface = file.add(`TOROIDAL_SURFACE('',${file.placement([0, 0, 0], [0, 0, 1], [1, 0, 0])},20.,5.)`);
      file.solid("Ring", [file.face(surface, true, file.loop([around, true], [tube, true], [around, false], [tube, false]))]);
      const report = readBack(file.text());
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      const volume = 2 * Math.PI * Math.PI * 20 * 25;
      near(facts.volumeMm3, volume, volume * 0.01, "the ring has its volume");
    }
  },
  {
    name: "step: an extrusion against its plane's normal, or on a left-handed datum, keeps its arcs",
    run: () => {
      // A square with a half disc on one side and a round hole: the arcs are what a flipped frame would turn inside out.
      const outer: ProfileLoop = {
        segments: [
          { kind: "line", start: [0, 0], end: [10, 0] },
          { kind: "arc", center: [10, 5], radiusMm: 5, start: [10, 0], end: [10, 10], counterClockwise: true },
          { kind: "line", start: [10, 10], end: [0, 10] },
          { kind: "line", start: [0, 10], end: [0, 0] }
        ]
      };
      const holes = [circleLoop([5, 5], 2)];
      const volume = (100 + (Math.PI * 25) / 2 - Math.PI * 4) * 4;
      // The XZ datum: u is X, v is Z and the normal is -Y or +Y depending on the app's convention, so both are tried.
      const frames: readonly (readonly [string, ProfilePlane, number])[] = [
        ["upwards", XY_PLANE, 4],
        ["downwards", XY_PLANE, -4],
        ["right-handed datum", { originMm: [0, 0, 0], uAxis: [1, 0, 0], vAxis: [0, 0, 1], normal: [0, -1, 0] }, 4],
        ["left-handed datum", { originMm: [0, 0, 0], uAxis: [1, 0, 0], vAxis: [0, 0, 1], normal: [0, 1, 0] }, 4]
      ];
      for (const [label, plane, heightMm] of frames) {
        const solid = must(prismaticSolid({ name: label, plane, outer, holes, heightMm }));
        const report = readBack(writeStepFile(modelOf([solid])).text);
        const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
        near(facts.volumeMm3, volume, volume * 0.002, `${label}: the half disc bulges out and the hole is a hole`);
      }
      const oval = must(prismaticSolid({ name: "Oval down", plane: XY_PLANE, outer: ellipseLoop([0, 0], 20, 12, 30), holes: [], heightMm: -4 }));
      const report = readBack(writeStepFile(modelOf([oval])).text);
      near(meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices).volumeMm3, Math.PI * 240 * 4, Math.PI * 240 * 4 * 0.005, "a downward elliptical prism faces outwards");
    }
  },
  {
    name: "step: parts read back where the assembly puts them, turned, moved and repeated",
    run: () => {
      // A 10 x 4 x 2 bar used twice: once moved along X, once turned a quarter about Z and lifted.
      const bar = must(prismaticSolid({ name: "Bar body", plane: XY_PLANE, outer: polygonLoop([[0, 0], [10, 0], [10, 4], [0, 4]]), holes: [], heightMm: 2 }));
      const model: StepModel = {
        name: "Frame",
        unit: "mm",
        parts: [{ id: "part:bar", name: "Bar", solids: [bar] }],
        assembly: {
          id: "assembly:frame",
          name: "Frame",
          occurrences: [
            { id: "occurrence:1", name: "Bar near", partId: "part:bar", placement: { origin: [100, 0, 0], axis: [0, 0, 1], refDirection: [1, 0, 0] } },
            { id: "occurrence:2", name: "Bar turned", partId: "part:bar", placement: { origin: [0, 0, 50], axis: [0, 0, 1], refDirection: [0, 1, 0] } }
          ]
        },
        notes: []
      };
      for (const unit of ["mm", "in"] as const) {
        const report = readBack(writeStepFile({ ...model, unit }).text);
        equal(report.solids.length, 2, `${unit}: a part used twice comes back twice`);
        const byName = new Map(report.solids.map((solid) => [solid.instanceName, meshFacts(solid.positionsMm, solid.indices)]));
        const near1 = byName.get("Bar near")!;
        const turned = byName.get("Bar turned")!;
        assert(near1 !== undefined && turned !== undefined, `${unit}: each body carries the name of its occurrence`);
        near(near1.min[0], 100, 1e-6, `${unit}: the first bar starts where it was put`);
        near(near1.max[1], 4, 1e-6, `${unit}: and is not turned`);
        near(turned.min[0], -4, 1e-6, `${unit}: a quarter turn swings the bar's width to negative X`);
        near(turned.max[1], 10, 1e-6, `${unit}: and its length along Y`);
        near(turned.min[2], 50, 1e-6, `${unit}: at the height of its placement`);
        near(turned.volumeMm3, 80, 1e-6, `${unit}: a placed body keeps its shape and faces outwards`);
      }
    }
  },
  {
    name: "step: a damaged or foreign file is refused with a reason, never half read",
    run: () => {
      const notStep = readStepFile("solid test\nfacet normal 0 0 1\nendsolid\n");
      assert(!notStep.ok, "an STL is not a STEP file");
      if (!notStep.ok) assert(notStep.message.includes("ISO-10303-21"), `the message says what was expected: ${notStep.message}`);
      const headerOnly = readStepFile("ISO-10303-21;\nHEADER;\nENDSEC;\n");
      assert(!headerOnly.ok, "a file with no DATA section is refused");
      const dangling = readStepFile("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=MANIFOLD_SOLID_BREP('x',#2);\nENDSEC;\nEND-ISO-10303-21;\n");
      assert(!dangling.ok, "a file that refers to an entity it does not hold is refused");
      if (!dangling.ok) assert(dangling.message.includes("#2"), `the message names the missing entity: ${dangling.message}`);
      const noSolid = readStepFile("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT('',(0.,0.,0.));\nENDSEC;\nEND-ISO-10303-21;\n");
      assert(!noSolid.ok, "a file with points but no solid is refused with a reason rather than opening empty");
    }
  },
  {
    name: "step: the written file is plain ISO 10303-21 with a schema, a description and numbered entities in order",
    run: () => {
      const solid = must(prismaticSolid({ name: "Body", plane: XY_PLANE, outer: polygonLoop([[0, 0], [5, 0], [5, 5], [0, 5]]), holes: [], heightMm: 2 }));
      const written = writeStepFile(modelOf([solid], "Named part"), { fileName: "named-part.step", generatedAt: new Date("2026-03-04T05:06:07Z") });
      assert(written.text.startsWith("ISO-10303-21;\nHEADER;\n"), "the file starts the way the standard says");
      assert(written.text.trimEnd().endsWith("END-ISO-10303-21;"), "and ends the way the standard says");
      assert(written.text.includes("FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF"), "it declares the AP242 schema");
      assert(written.text.includes("'2026-03-04T05:06:07'"), "it carries the timestamp it was given");
      assert(written.text.includes("'named-part.step'"), "it carries the file name it was given");
      const parsed = parseStepText(written.text);
      assert(parsed.ok, "the file parses");
      if (parsed.ok) {
        const ids = [...parsed.entities.keys()];
        equal(ids.length, written.entityCount, "the writer counted the entities it wrote");
        assert(ids.every((id, index) => id === index + 1), "entity numbers run from one without gaps");
        const context = (parsed.byName.get("GEOMETRIC_REPRESENTATION_CONTEXT") ?? [])[0];
        assert(context !== undefined, "there is a geometric representation context");
        const brepId = (parsed.byName.get("ADVANCED_BREP_SHAPE_REPRESENTATION") ?? [])[0];
        assert(brepId !== undefined, "an all-exact part gets an advanced B-rep shape representation");
        const items = refsOf(argOf(partNamed(parsed.entities.get(brepId!), "ADVANCED_BREP_SHAPE_REPRESENTATION")!, 1));
        assert(items.length >= 2, "the representation holds the solid and its placement");
      }
    }
  },
  {
    name: "step: text values are escaped, so a part name with a quote or an accent still parses",
    run: () => {
      const solid = must(prismaticSolid({ name: "O'Brien's bracket \u00e9", plane: XY_PLANE, outer: polygonLoop([[0, 0], [4, 0], [4, 4], [0, 4]]), holes: [], heightMm: 1 }));
      const written = writeStepFile(modelOf([solid], "Caf\u00e9 plate"));
      const report = readBack(written.text);
      equal(report.solids[0]!.name, "O'Brien's bracket \u00e9", "the apostrophes and the accent come back unchanged");
      equal(report.solids[0]!.productName, "Caf\u00e9 plate", "so does the product name");
      assert(written.text.includes("\\X2\\"), "a character outside printable ASCII is written with the standard escape");
    }
  },
  {
    name: "step: a half turn is one span and a part turn gets its two cut faces",
    run: () => {
      const quarter = must(revolvedSolid({
        name: "Quarter tube",
        plane: XY_PLANE,
        outer: polygonLoop([[10, 0], [20, 0], [20, 10], [10, 10]]),
        holes: [],
        axisPointMm: [0, 0],
        axisDirection: [0, 1],
        startAngleDeg: 0,
        totalAngleDeg: 90
      }));
      const cuts = quarter.faces.filter((face) => face.role.startsWith("revolve."));
      equal(cuts.length, 2, "a part turn is closed by the face at each end of the sweep");
      const report = readBack(writeStepFile(modelOf([quarter])).text);
      const facts = meshFacts(report.solids[0]!.positionsMm, report.solids[0]!.indices);
      const expected = (Math.PI * (400 - 100) * 10) / 4;
      near(facts.volumeMm3, expected, expected * 0.01, "a quarter turn holds a quarter of the ring's volume");
      near(facts.min[1], 0, 1e-6, "the quarter turn starts on the sketch X axis");
    }
  },
  {
    name: "step: a profile that straddles the revolve axis is refused instead of sweeping through itself",
    run: () => {
      const across = revolvedSolid({
        name: "Bad",
        plane: XY_PLANE,
        outer: polygonLoop([[-10, 0], [10, 0], [10, 10], [-10, 10]]),
        holes: [],
        axisPointMm: [0, 0],
        axisDirection: [0, 1],
        startAngleDeg: 0,
        totalAngleDeg: 360
      });
      assert(!across.ok, "a profile on both sides of the axis has no revolve");
      if (!across.ok) assert(across.reason.includes("both sides"), `the reason says what is wrong: ${across.reason}`);
      const flat = prismaticSolid({ name: "Flat", plane: XY_PLANE, outer: polygonLoop([[0, 0], [5, 0], [5, 5]]), holes: [], heightMm: 0 });
      assert(!flat.ok, "an extrusion of no distance has no solid");
    }
  }
];
