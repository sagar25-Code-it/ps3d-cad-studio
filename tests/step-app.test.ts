/**
 * STEP as the app uses it: bodies built by real timeline operations are exported and read back, and solids read from a
 * file are put into a part. Each exact export is compared with the body the user sees.
 */
import type {
  DesignSketchFeature,
  DesignSolidFeature,
  GeneralSolidBody,
  PartPreviewBody,
  SketchEntity,
  WorkbenchOperation,
  WorkbenchProject
} from "../packages/workbench-core/src/index.js";
import { applyWorkbenchOperation, createBlankWorkbenchProject, createWorkbenchProject, designOf, validateWorkbenchProject } from "../packages/workbench-core/src/index.js";
import { conicWeight } from "../packages/workbench-core/src/conic-curve.js";
import type { StepVec3 } from "../packages/exchange-3d/src/step-geometry.js";
import { readStepFile, type StepImportReport } from "../packages/exchange-3d/src/step-read.js";
import { argOf, numbersOf, parseStepText, partNamed } from "../packages/exchange-3d/src/step-part21.js";
import { writeStepFile } from "../packages/exchange-3d/src/step-write.js";
import { importReferenceModel } from "../packages/exchange-3d/src/importers.js";
import { buildAssemblyPreview } from "../packages/workbench-geometry/src/assembly.js";
import { checkMesh } from "../packages/workbench-geometry/src/mesh-check.js";
import { previewBodyMeshMm } from "../packages/workbench-geometry/src/part.js";
import { exactSolidOfPreviewBody, solidsOfPart } from "../packages/workbench-geometry/src/step-exact.js";
import { addStepSolidsToPart } from "../packages/workbench-geometry/src/step-import.js";
import { stepSolidsMatchMesh } from "../packages/workbench-geometry/src/step-verify.js";
import { rebuildSolidFeature } from "../apps/studio-web/src/design-regeneration.js";
import { describeStepExport, exactSolidsOfBody, planStepExport } from "../apps/studio-web/src/step-export.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

let serial = 0;
type Op = WorkbenchOperation extends infer T ? T extends { readonly kind: infer K } ? Omit<T, "operationId" | "expectedRevision"> & { readonly kind: K } : never : never;

function run(project: WorkbenchProject, operation: Op): WorkbenchProject {
  serial += 1;
  const result = applyWorkbenchOperation(project, { ...operation, operationId: `operation:test-step-${serial}`, expectedRevision: project.revision } as WorkbenchOperation);
  assert(result.ok, `${operation.kind} is accepted: ${result.ok ? "" : result.diagnostics[0]?.message ?? ""}`);
  return result.value.project;
}

interface SketchPlace {
  readonly plane?: "datum:xy" | "datum:xz" | "datum:yz";
  readonly offsetMm?: number;
  readonly tilt?: { readonly axis: "x" | "y" | "z"; readonly angleDeg: number };
}

/** A new design with one committed sketch holding `entities`, then one solid feature built from it as the app builds it. */
async function built(entities: readonly SketchEntity[], feature: Partial<DesignSolidFeature> & { readonly kind: DesignSolidFeature["kind"]; readonly valueMm: number }, place: SketchPlace = {}): Promise<{ readonly project: WorkbenchProject; readonly body: GeneralSolidBody }> {
  serial += 1;
  let project = run(createBlankWorkbenchProject(`project:test-step-${serial}`), {
    kind: "new-design-sketch",
    plane: place.plane ?? "datum:xy",
    ...(place.offsetMm === undefined ? {} : { offsetMm: place.offsetMm }),
    ...(place.tilt === undefined ? {} : { tilt: place.tilt })
  });
  for (const entity of entities) project = run(project, { kind: "add-sketch-entity", entity });
  project = run(project, { kind: "commit-design-sketch", featureId: "feature:sketch-1", name: "Sketch 1" });
  const step: DesignSolidFeature = { id: "feature:solid-1", name: "Solid 1", suppressed: false, sketchFeatureId: "feature:sketch-1", profileIds: [], bodyId: "general-body:one", ...feature };
  const rebuilt = await rebuildSolidFeature(step, designOf(project).features[0] as DesignSketchFeature);
  assert(rebuilt.ok, `the ${feature.kind} builds: ${rebuilt.ok ? "" : rebuilt.message}`);
  if (!rebuilt.ok) throw new Error("unreachable");
  project = run(project, { kind: "add-design-solid", feature: step, body: rebuilt.body });
  return { project, body: project.part.generalBodies![0]! };
}

const rectangle = (id: string, center: readonly [number, number], widthMm: number, heightMm: number): SketchEntity => ({ id: `entity:${id}`, kind: "rectangle", center, widthMm, heightMm, rotationDeg: 0, construction: false });
const circle = (id: string, center: readonly [number, number], radiusMm: number): SketchEntity => ({ id: `entity:${id}`, kind: "circle", center, radiusMm, construction: false });
const line = (id: string, start: readonly [number, number], end: readonly [number, number]): SketchEntity => ({ id: `entity:${id}`, kind: "line", start, end, construction: false });

function facts(positionsMm: readonly number[], indices: readonly number[]): { readonly min: number[]; readonly max: number[]; readonly volume: number } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positionsMm.length; index += 1) {
    min[index % 3] = Math.min(min[index % 3]!, positionsMm[index]!);
    max[index % 3] = Math.max(max[index % 3]!, positionsMm[index]!);
  }
  let volume = 0;
  for (let index = 0; index + 2 < indices.length; index += 3) {
    const corner = (slot: number): StepVec3 => {
      const at = indices[index + slot]! * 3;
      return [positionsMm[at]!, positionsMm[at + 1]!, positionsMm[at + 2]!];
    };
    const [a, b, c] = [corner(0), corner(1), corner(2)];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return { min, max, volume };
}

/** Writes the workspace's STEP file and reads it back, checking that every solid comes back closed. */
function exported(project: WorkbenchProject): { readonly text: string; readonly tessellated: readonly { readonly name: string; readonly reason: string }[]; readonly read: StepImportReport } {
  const plan = planStepExport(project, "mm");
  assert(plan !== undefined, "there is something to export");
  const written = writeStepFile(plan!.model);
  const result = readStepFile(written.text, { chordToleranceMm: 0.01 });
  assert(result.ok, `the file reads back: ${result.ok ? "" : result.message}`);
  if (!result.ok) throw new Error("unreachable");
  for (const solid of result.value.solids) {
    const check = checkMesh(solid.positionsMm, solid.indices, { selfIntersection: false });
    equal(check.counts.openEdges + check.counts.nonManifoldEdges + check.counts.inconsistentWindingEdges, 0, `${solid.name} reads back closed and facing one way`);
  }
  return { text: written.text, tessellated: written.tessellatedBodies, read: result.value };
}

/** The exported body, read back, sits where the shown body is and encloses the same volume. */
function sameShape(read: StepImportReport, body: { readonly positionsMm: readonly number[]; readonly indices: readonly number[] }, label: string): void {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const solid of read.solids) {
    const first = positions.length / 3;
    positions.push(...solid.positionsMm);
    for (const index of solid.indices) indices.push(first + index);
  }
  const got = facts(positions, indices);
  const shown = facts(body.positionsMm, body.indices);
  near(got.volume, Math.abs(shown.volume), Math.abs(shown.volume) * 0.01, `${label}: same volume, facing outwards`);
  for (let axis = 0; axis < 3; axis += 1) {
    near(got.min[axis]!, shown.min[axis]!, 0.2, `${label}: same lower bound on axis ${axis}`);
    near(got.max[axis]!, shown.max[axis]!, 0.2, `${label}: same upper bound on axis ${axis}`);
  }
}

export const stepAppTests: readonly TestCase[] = [
  {
    name: "step: an extrusion drawn on any datum plane, any way it reaches, is exported as exact faces where it is shown",
    run: async () => {
      const entities = [rectangle("plate", [12, 7], 40, 24), circle("hole", [18, 9], 5)];
      const places: readonly SketchPlace[] = [{}, { plane: "datum:xz" }, { plane: "datum:yz" }, { offsetMm: 15 }, { tilt: { axis: "x", angleDeg: 30 } }, { plane: "datum:yz", offsetMm: -8 }];
      for (const place of places) {
        const { project, body } = await built(entities, { kind: "extrude", valueMm: 10 }, place);
        const out = exported(project);
        equal(out.tessellated.length, 0, `${JSON.stringify(place)}: the body is exact (${out.tessellated[0]?.reason ?? ""})`);
        assert(out.text.includes("CYLINDRICAL_SURFACE") && out.text.includes("PLANE("), "the hole is a cylinder and the faces are planes");
        sameShape(out.read, body, JSON.stringify(place));
      }
      const directions: readonly Partial<DesignSolidFeature>[] = [{ direction: "flipped" }, { direction: "symmetric" }, { direction: "two-side", secondValueMm: 4 }];
      for (const extra of directions) {
        const { project, body } = await built(entities, { kind: "extrude", valueMm: 10, ...extra }, { plane: "datum:xz" });
        const out = exported(project);
        equal(out.tessellated.length, 0, `${extra.direction}: the body is exact`);
        sameShape(out.read, body, extra.direction!);
      }
    }
  },
  {
    name: "step: a revolve is exported as surfaces of revolution, turning the way the body turns",
    run: async () => {
      const ring = [rectangle("section", [15, 6], 6, 8)];
      const cases: readonly Partial<DesignSolidFeature>[] = [{ valueMm: 360 }, { valueMm: 90 }, { valueMm: 120, direction: "symmetric" }, { valueMm: 100, direction: "flipped" }, { valueMm: 90, direction: "two-side", secondValueMm: 30 }];
      for (const place of [{}, { plane: "datum:xz" as const }, { plane: "datum:yz" as const, offsetMm: 6 }]) {
        for (const extra of cases) {
          const { project, body } = await built(ring, { kind: "revolve", valueMm: 360, ...extra }, place);
          const out = exported(project);
          equal(out.tessellated.length, 0, `revolve ${JSON.stringify({ ...place, ...extra })}: exact (${out.tessellated[0]?.reason ?? ""})`);
          assert(out.text.includes("CYLINDRICAL_SURFACE"), "the walls of the turned section are cylinders");
          sameShape(out.read, body, `revolve ${JSON.stringify({ ...place, ...extra })}`);
        }
      }
      const torus = await built([circle("tube", [20, 0], 4)], { kind: "revolve", valueMm: 270 });
      const out = exported(torus.project);
      equal(out.tessellated.length, 0, "a turned circle is exact");
      assert(out.text.includes("TOROIDAL_SURFACE"), "a turned circle is a toroidal surface");
      sameShape(out.read, torus.body, "torus");
    }
  },
  {
    name: "step: a conic edge of a sketch is written as a rational quadratic with the conic's own weight",
    run: async () => {
      const conic: SketchEntity = { id: "entity:roof", kind: "conic", start: [30, 10], end: [0, 10], apex: [15, 28], rho: 0.35, construction: false };
      const outline = [conic, line("left", [0, 10], [0, 0]), line("base", [0, 0], [30, 0]), line("right", [30, 0], [30, 10])];
      const { project, body } = await built(outline, { kind: "extrude", valueMm: 6 });
      const out = exported(project);
      equal(out.tessellated.length, 0, `the conic body is exact (${out.tessellated[0]?.reason ?? ""})`);
      sameShape(out.read, body, "conic");
      const parsed = parseStepText(out.text);
      assert(parsed.ok, "the file parses");
      if (!parsed.ok) return;
      const rational = parsed.entities.get((parsed.byName.get("RATIONAL_B_SPLINE_CURVE") ?? [])[0]!);
      assert(rational !== undefined, "the conic is a rational B-spline");
      const weights = numbersOf(argOf(partNamed(rational, "RATIONAL_B_SPLINE_CURVE")!, 0));
      equal(weights.length, 3, "three control points");
      near(weights[1]!, conicWeight(0.35), 1e-9, "the apex weight is the conic's own, so the arc is the same ellipse");
      const knots = partNamed(rational, "B_SPLINE_CURVE_WITH_KNOTS")!;
      equal(numbersOf(argOf(knots, 0)).join(","), "3,3", "clamped at both ends");
    }
  },
  {
    name: "step: a spline edge of a sketch is written as a cubic B-spline, whole, cut by a line, or closed on itself",
    run: async () => {
      const wave: SketchEntity = { id: "entity:wave", kind: "spline", fitPoints: [[40, 10], [30, 18], [18, 12], [0, 16]], construction: false };
      const open = [wave, line("left", [0, 16], [0, 0]), line("base", [0, 0], [40, 0]), line("right", [40, 0], [40, 10])];
      const whole = await built(open, { kind: "extrude", valueMm: 5 });
      const out = exported(whole.project);
      equal(out.tessellated.length, 0, `the spline body is exact (${out.tessellated[0]?.reason ?? ""})`);
      sameShape(out.read, whole.body, "spline");
      const parsed = parseStepText(out.text);
      assert(parsed.ok, "the file parses");
      if (!parsed.ok) return;
      assert(!parsed.byName.has("RATIONAL_B_SPLINE_CURVE"), "a fit-point spline needs no weights");
      const knotted = parsed.entities.get((parsed.byName.get("B_SPLINE_CURVE_WITH_KNOTS") ?? [])[0]!)!;
      const part = partNamed(knotted, "B_SPLINE_CURVE_WITH_KNOTS")!;
      const offset = part.args.length > 5 ? 6 : 0;
      equal(numbersOf(argOf(part, offset)).join(","), "4,3,3,4", "three spans strung together, clamped at the ends");
      equal(numbersOf(argOf(part, offset + 1)).join(","), "0,1,2,3", "one knot value for each fit point");

      // A line across the spline cuts it: the region under the cut uses only a stretch of the curve.
      const cut = await built([...open, line("cut", [22, -5], [22, 30])], { kind: "extrude", valueMm: 5, profileIds: [] });
      const cutOut = exported(cut.project);
      equal(cutOut.tessellated.length, 0, `the cut spline body is exact (${cutOut.tessellated[0]?.reason ?? ""})`);
      sameShape(cutOut.read, cut.body, "cut spline");

      const loop: SketchEntity = { id: "entity:loop", kind: "spline", fitPoints: [[20, 0], [0, 14], [-18, 0], [0, -11], [20, 0]], construction: false };
      const closed = await built([loop], { kind: "extrude", valueMm: 4 });
      const closedOut = exported(closed.project);
      equal(closedOut.tessellated.length, 0, `the closed spline body is exact (${closedOut.tessellated[0]?.reason ?? ""})`);
      sameShape(closedOut.read, closed.body, "closed spline");
    }
  },
  {
    name: "step: arcs and an ellipse in a sketch outline come out as circles and ellipses",
    run: async () => {
      const slot = [
        line("top", [-10, 6], [10, 6]),
        { id: "entity:right-end", kind: "arc", start: [10, 6], mid: [16, 0], end: [10, -6], construction: false } as SketchEntity,
        line("bottom", [10, -6], [-10, -6]),
        { id: "entity:left-end", kind: "arc", start: [-10, -6], mid: [-16, 0], end: [-10, 6], construction: false } as SketchEntity,
        { id: "entity:window", kind: "ellipse", center: [0, 0], majorRadiusMm: 7, minorRadiusMm: 3, rotationDeg: 20, construction: false } as SketchEntity
      ];
      const { project, body } = await built(slot, { kind: "extrude", valueMm: 8 });
      const out = exported(project);
      equal(out.tessellated.length, 0, `the slot is exact (${out.tessellated[0]?.reason ?? ""})`);
      assert(out.text.includes("CIRCLE(") && out.text.includes("ELLIPSE("), "arcs stay circles and the window stays an ellipse");
      sameShape(out.read, body, "slot");
    }
  },
  {
    name: "step: a body whose history does not give its faces is written as triangles and says why",
    run: async () => {
      const entities = [rectangle("plate", [0, 0], 30, 20)];
      const chamfered = await built(entities, { kind: "extrude", valueMm: 8, edge: { kind: "chamfer", sizeMm: 2 } });
      const out = exported(chamfered.project);
      equal(out.tessellated.length, 1, "the chamfered body is not claimed exact");
      assert(out.tessellated[0]!.reason.includes("chamfer"), "the reason names the chamfer");
      assert(out.text.includes("TESSELLATED_SOLID"), "it is an AP242 tessellated solid");
      assert(describeStepExport("a.step", "mm", { exactBodies: [], tessellatedBodies: out.tessellated }).includes("written as triangles, not surfaces"), "the app says so too");
      sameShape(out.read, chamfered.body, "chamfered");

      const plain = await built(entities, { kind: "extrude", valueMm: 8 });
      const noHistory: WorkbenchProject = { ...plain.project, design: undefined } as unknown as WorkbenchProject;
      const lost = exactSolidsOfBody(noHistory, plain.body);
      assert("reason" in lost && lost.reason.includes("no step"), "a mesh body with no history has no faces to name");

      // A body that no longer matches its history (a failed rebuild leaves the old shape) is written as it is shown.
      const moved: GeneralSolidBody = { ...plain.body, positionsMm: plain.body.positionsMm.map((value, index) => (index % 3 === 0 ? value + 3 : value)) };
      const stale = exactSolidsOfBody(plain.project, moved);
      assert("reason" in stale && stale.reason.includes("do not match"), "surfaces that are not the shown shape are never written");

      // A surface (an open mesh) is a shell in the file, never a solid.
      const sheet = writeStepFile({ name: "s", unit: "mm", notes: [], parts: [{ id: "part:s", name: "s", solids: [{ kind: "tessellated", name: "Sheet", positionsMm: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 10, 0, 0, 10, 0], indices: [0, 1, 2, 3, 4, 5], reason: "it is a surface" }] }] });
      assert(sheet.text.includes("TESSELLATED_SHELL") && !sheet.text.includes("TESSELLATED_SOLID"), "an open mesh is written as a tessellated shell");
      const sheetBack = readStepFile(sheet.text);
      assert(sheetBack.ok && sheetBack.value.solids[0]!.positionsMm.length === 12, "with its four points shared between the two triangles");
    }
  },
  {
    name: "step: the exact-or-not check tells apart two shapes of one volume and one box",
    run: async () => {
      const left = await built([rectangle("plate", [0, 0], 40, 20), circle("hole", [-10, 0], 4)], { kind: "extrude", valueMm: 6 });
      const right = await built([rectangle("plate", [0, 0], 40, 20), circle("hole", [10, 0], 4)], { kind: "extrude", valueMm: 6 });
      const exact = exactSolidsOfBody(left.project, left.body);
      assert("solids" in exact, "the plate with a hole is exact");
      if (!("solids" in exact)) return;
      assert(stepSolidsMatchMesh(exact.solids, left.body), "it matches its own body");
      assert(!stepSolidsMatchMesh(exact.solids, right.body), "a hole on the other side is a different shape");
    }
  },
  {
    name: "step: the template plate and every analytic body are written where and as the part view draws them",
    run: () => {
      const template = createWorkbenchProject("project:test-step-plate");
      const out = exported(template);
      equal(out.read.solids.length, 1, "the centred-bore plate is one solid");
      equal(out.tessellated.length, 0, "and it is exact");
      const plate = facts(out.read.solids[0]!.positionsMm, out.read.solids[0]!.indices);
      near(plate.volume, 60 * 40 * 10 - Math.PI * 25 * 10, 5, "60 x 40 x 10 with a 10 mm bore");
      equal(planStepExport(createBlankWorkbenchProject("project:test-step-blank"), "mm"), undefined, "an empty design has nothing to write");

      const shapes: readonly Partial<PartPreviewBody>[] = [
        { shape: "block", sizeMm: [20, 12, 8] },
        { shape: "block", sizeMm: [20, 12, 8], boreDiameterMm: 5 },
        { shape: "cylinder", sizeMm: [10, 10, 14] },
        { shape: "cylinder", sizeMm: [10, 10, 14], boreDiameterMm: 4 },
        { shape: "cone", sizeMm: [12, 6, 10] },
        { shape: "cone", sizeMm: [12, 0, 10] },
        { shape: "sphere", sizeMm: [11, 11, 11] },
        { shape: "torus", sizeMm: [30, 30, 6] },
        { shape: "ellipsoid", sizeMm: [14, 14, 22] },
        { shape: "prism", sizeMm: [16, 16, 9], primitiveParams: { sides: 5 } },
        { shape: "tube", sizeMm: [18, 11, 12] },
        { shape: "revolved", sizeMm: [26, 14, 7], revolveAngleDeg: 135 }
      ];
      for (const shape of shapes) {
        const body = { id: "body:test", name: `Test ${shape.shape}`, visible: true, color: "#b9c2c8", translationMm: [7, -4, 11], rotationDeg: [25, -40, 65], ...shape } as unknown as PartPreviewBody;
        const exact = exactSolidOfPreviewBody(body);
        assert("solid" in exact, `${shape.shape} has an exact shape: ${"reason" in exact ? exact.reason : ""}`);
        if (!("solid" in exact)) continue;
        assert(stepSolidsMatchMesh([exact.solid], previewBodyMeshMm(body)), `${shape.shape} is written where it is drawn`);
      }
      const wedge = { id: "body:wedge", name: "Wedge", visible: true, color: "#b9c2c8", shape: "wedge", sizeMm: [10, 8, 6], translationMm: [0, 0, 0], rotationDeg: [0, 0, 0] } as unknown as PartPreviewBody;
      const solids = solidsOfPart({ ...template.part, templateVisible: false, previewBodies: [wedge] }, () => ({ reason: "unused" }));
      equal(solids[0]?.kind, "tessellated", "a wedge is written as triangles");
    }
  },
  {
    name: "step: an assembly is exported with one part and one placement for each shown component",
    run: () => {
      const base = createWorkbenchProject("project:test-step-assembly");
      const spec = (id: string, shape: string, sizeMm: readonly [number, number, number], at: readonly [number, number, number]): unknown =>
        ({ id: `component:${id}`, name: id, shape, grounded: false, visible: true, color: "#1d8dc5", translationMm: at, rotationDeg: [30, 0, 45], sizeMm, explosionDirection: [0, 0, 1] });
      const components = [
        spec("block", "box", [20, 10, 6], [0, 0, 0]),
        spec("cone", "cone", [12, 5, 9], [40, 0, 0]),
        spec("ball", "sphere", [8, 8, 8], [80, 0, 0]),
        spec("hex", "hex-prism", [10, 10, 7], [0, 40, 0]),
        spec("ring", "ring", [20, 12, 4], [40, 40, 0]),
        spec("donut", "torus", [30, 6, 6], [80, 40, 0]),
        spec("cog", "gear", [24, 8, 5], [0, 80, 0]),
        { ...(spec("hidden", "box", [5, 5, 5], [0, 0, 50]) as Record<string, unknown>), visible: false }
      ];
      const project = { ...base, activeWorkspace: "assembly", assembly: { ...base.assembly, explodeMm: 25, components } } as unknown as WorkbenchProject;
      const out = exported(project);
      equal(out.read.solids.length, 7, "seven shown components, the hidden one left out");
      equal(out.read.occurrences.length, 7, "each placed by its own occurrence");
      equal(out.tessellated.map((body) => body.name).join(","), "cog", "only the gear is written as triangles");
      // The file places parts as assembled, never exploded.
      const shown = buildAssemblyPreview({ ...project.assembly!, explodeMm: 0 });
      for (const solid of out.read.solids) {
        const primitive = shown.primitives.find((candidate) => candidate.name === solid.productName)!;
        const got = facts(solid.positionsMm, solid.indices);
        const centre = [0, 1, 2].map((axis) => (got.min[axis]! + got.max[axis]!) / 2);
        const where = primitive.id;
        const component = project.assembly!.components.find((candidate) => candidate.id === where)!;
        for (let axis = 0; axis < 3; axis += 1) near(centre[axis]!, component.translationMm[axis]!, component.shape === "cone" || component.shape === "hex-prism" ? 6 : 0.3, `${solid.productName} sits at its placement on axis ${axis}`);
        if (primitive.kind === "mesh") {
          const drawn = facts(primitive.positionsMm, primitive.indices);
          for (let axis = 0; axis < 3; axis += 1) near(got.max[axis]!, drawn.max[axis]!, 0.3, `${solid.productName} is turned as it is drawn`);
        }
      }
    }
  },
  {
    name: "step: solids read from a file are put into the part as mesh bodies through the ordinary operation",
    run: async () => {
      const source = await built([rectangle("plate", [0, 0], 30, 20), circle("hole", [0, 0], 4)], { kind: "extrude", valueMm: 8 });
      const read = exported(source.project).read;
      let counter = 0;
      const target = createBlankWorkbenchProject("project:test-step-into");
      const added = addStepSolidsToPart(target, read.solids, () => `test-${(counter += 1)}`);
      equal(added.bodyIds.length, 1, "one body is added");
      equal(added.leftOut.length, 0, "nothing is left out");
      const body = added.project.part.generalBodies![0]!;
      near(facts(body.positionsMm, body.indices).volume, 30 * 20 * 8 - Math.PI * 16 * 8, 2, "with the shape the file held");
      assert(body.feature === undefined && body.name.length > 0, "a mesh body with the file's name and no invented history");
      assert(validateWorkbenchProject(JSON.parse(JSON.stringify(added.project)) as unknown).ok, "the project saves and reopens");
      const again = addStepSolidsToPart(added.project, read.solids, () => `test-${(counter += 1)}`);
      assert(again.project.part.generalBodies![1]!.name !== body.name, "a second copy gets a name of its own");
      const exactAgain = exported(again.project);
      equal(exactAgain.tessellated.length, 2, "imported bodies go back out as triangles, and say so");

      const many = Array.from({ length: 66 }, () => read.solids[0]!);
      const full = addStepSolidsToPart(target, many, () => `test-${(counter += 1)}`);
      equal(full.bodyIds.length, 64, "a part holds 64 mesh bodies");
      equal(full.leftOut.length, 2, "and the rest are named as left out");
      const tiny = addStepSolidsToPart(target, [{ name: "flat", productName: "flat", instanceName: "", positionsMm: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }], () => "test-flat");
      equal(tiny.bodyIds.length, 0, "a single triangle is not a body");
    }
  },
  {
    name: "step: importing a file hands over its solids, keeps the file's own unit and says what is exact",
    run: async () => {
      const source = await built([rectangle("plate", [0, 0], 25.4, 25.4)], { kind: "extrude", valueMm: 25.4 });
      const plan = planStepExport(source.project, "in")!;
      const text = writeStepFile(plan.model).text;
      const file = new File([text], "inch-cube.step");
      const result = await importReferenceModel([file], { unit: "m" });
      equal(result.sourceUnit, "mm", "the file states its unit, so the unit choice is not applied");
      near(result.metrics.bounds.sizeMeters[0]!, 0.0254, 1e-6, "one inch stays one inch");
      equal(result.solids?.length, 1, "the solid is there to be added to the part");
      near(facts(result.solids![0]!.positionsMm, result.solids![0]!.indices).volume, 25.4 ** 3, 0.01, "in millimetres");
      assert(result.warnings.some((note) => note.includes("evaluated on the surfaces themselves")), "the import says what was exact");
      assert(result.warnings.some((note) => note.includes("triangle meshes")), "and what PS3D keeps");
      assert(result.warnings.some((note) => note.includes("source-unit choice was not applied")), "and that the unit choice was ignored");
      result.releaseResources();
    }
  }
];
