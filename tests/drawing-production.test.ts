import {
  createWorkbenchProject,
  defaultProductionDrawing,
  designOf,
  type DesignSketchFeature,
  type DesignSolidFeature,
  type GeneralSolidBody,
  type ProductionDrawing,
  type WorkbenchProject
} from "../packages/workbench-core/src/index.js";
import { detectSketchProfiles } from "../packages/workbench-sketch/src/index.js";
import { boxMesh } from "../packages/workbench-geometry/src/primitive-meshes.js";
import { buildProductionDrawing, drawingDxfFiles, drawingPdfText, drawingSheetSvg, projectedFrame, viewPositionAt, type BuiltDrawing } from "../apps/studio-web/src/drawing-production.js";
import { rebuildSolidFeature } from "../apps/studio-web/src/design-regeneration.js";
import { frameForSide } from "../packages/workbench-drawing/src/view-frame.js";
import type { SheetPrimitive } from "../packages/workbench-drawing/src/sheet-geometry.js";
import { blockProject, bodyOf } from "./body-edit-timeline.test.js";
import { projectWithBody } from "./drawing-document.test.js";
import { circ, committedSketch, pipelineRun, rect, solidOf } from "./pipeline-kit.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/**
 * The production drawing the app shows, built from real parts: what is on the sheet, that it follows the model, and that
 * the three exports carry what is on screen.
 */

export const textsOf = (built: BuiltDrawing, sheet = 0): readonly string[] =>
  built.sheets[sheet]!.primitives.flatMap((primitive: SheetPrimitive) => primitive.kind === "text" ? [primitive.text] : []);

const drawingOf = (project: WorkbenchProject, change: Partial<ProductionDrawing> = {}): ProductionDrawing =>
  ({ ...defaultProductionDrawing(project, project.drawing), ...change });

const build = (project: WorkbenchProject, change: Partial<ProductionDrawing> = {}): BuiltDrawing =>
  buildProductionDrawing({ project, drawing: drawingOf(project, change) });

const dimensionsOf = (built: BuiltDrawing): string => built.dimensions.map((entry) => `${entry.axis}=${entry.text}`).join(" ");

/** An 80 x 50 x 10 plate with four 6 mm holes and a 20 mm bore, drawn and extruded through the timeline. */
export async function drilledPlateProject(): Promise<WorkbenchProject> {
  const committed = committedSketch("datum:xy", [
    rect("outline", 0, 0, 80, 50),
    circ("h1", -30, -15, 3), circ("h2", 30, -15, 3), circ("h3", -30, 15, 3), circ("h4", 30, 15, 3),
    circ("bore", 0, 0, 10)
  ]);
  const sketch = designOf(committed.project).features[0] as DesignSketchFeature;
  const outer = detectSketchProfiles(sketch.sketch).reduce((best, profile) => profile.areaMm2 > best.areaMm2 ? profile : best);
  const feature: DesignSolidFeature = { id: "feature:extrude-1", name: "Extrude 1", kind: "extrude", suppressed: false, sketchFeatureId: sketch.id, profileIds: [outer.id], valueMm: 10, bodyId: "general-body:plate" };
  const body: GeneralSolidBody = solidOf(await rebuildSolidFeature(feature, sketch));
  const added = pipelineRun(committed.project, { kind: "add-design-solid", feature, body });
  return { ...added, part: { ...added.part, templateVisible: false } };
}

export const drawingProductionTests: readonly TestCase[] = [
  {
    name: "Production drawing: an extruded block gets front, top, right and isometric views with its three sizes",
    run: async () => {
      const { project } = await blockProject();
      const hidden = { ...project, part: { ...project.part, templateVisible: false } };
      const built = build(hidden);
      equal(built.views.map((view) => view.id).join(" "), "view:base view:top view:right view:pictorial", "the views on sheet 1");
      equal(built.views.map((view) => view.label).join(", "), "FRONT VIEW, TOP VIEW, RIGHT VIEW, ISOMETRIC VIEW", "their captions");
      equal(dimensionsOf(built), "width=40 height=20 depth=30", "overall sizes");
      equal(built.sheets.length, 1, "one sheet");
      assert([10, 5, 2, 1, 0.5].includes(built.scale), `a standard scale: ${built.scale}`);
      equal(built.notes.length, 0, `nothing is left out: ${built.notes.join(" | ")}`);
      const texts = textsOf(built);
      for (const expected of ["40", "20", "30", "FRONT VIEW", "UNITS mm · ASME · THIRD-ANGLE", "NOT RELEASED"]) assert(texts.includes(expected), `the sheet says ${expected}`);
      const [base, top] = [built.views[0]!, built.views[1]!];
      assert(top.boundsMm.min[1] > base.boundsMm.max[1], "third angle puts the top view above");
      near(top.originMm[0], base.originMm[0], 1e-6, "and in line with the front view");
      const first = buildProductionDrawing({ project: { ...hidden, drawing: { ...hidden.drawing, projection: "first-angle" } }, drawing: drawingOf(hidden) });
      assert(first.views[1]!.boundsMm.max[1] < first.views[0]!.boundsMm.min[1], "first angle puts it below");
    }
  },
  {
    name: "Production drawing: a saved drawing follows the model when the part changes",
    run: async () => {
      const { project, base } = await blockProject();
      const saved = pipelineRun({ ...project, part: { ...project.part, templateVisible: false } }, { kind: "set-drawing-production", production: drawingOf(project, { source: { kind: "part" }, scale: 2 }) });
      const before = buildProductionDrawing({ project: saved, drawing: saved.drawing.production! });
      equal(dimensionsOf(before), "width=40 height=20 depth=30", "before the edit");
      const taller: DesignSolidFeature = { ...base, valueMm: 35 };
      const sketch = designOf(saved).features[0] as DesignSketchFeature;
      const edited = pipelineRun(saved, { kind: "update-design-solid", feature: taller, body: solidOf(await rebuildSolidFeature(taller, sketch)) });
      assert(bodyOf(edited) !== bodyOf(saved), "the solid was rebuilt");
      const after = buildProductionDrawing({ project: edited, drawing: edited.drawing.production! });
      equal(dimensionsOf(after), "width=40 height=35 depth=30", "the same saved drawing shows the new height");
      equal(JSON.stringify(edited.drawing), JSON.stringify(saved.drawing), "without the drawing being edited");
      assert(textsOf(after).includes("35") && !textsOf(after).includes("20"), "and the sheet is redrawn");
    }
  },
  {
    name: "Production drawing: holes are called out, and sections, details, datums and controls are drawn",
    run: async () => {
      const project = await drilledPlateProject();
      const plain = build(project, { baseSide: "top", projected: ["bottom", "right"] });
      equal(plain.callouts.map((callout) => callout.text).sort().join(" "), "20 4X 6", "one callout per size");
      equal(plain.features.map((feature) => feature.featureId).join(" "), "face:+z face:-z face:-y face:+y face:-x face:+x hole:6 hole:20", "the faces and holes a tolerance can name");
      const full = build(project, {
        baseSide: "top",
        projected: ["bottom"],
        sections: [{ label: "A", cut: "horizontal", atMm: 0, depth: "full" }],
        details: [{ label: "B", centreMm: [30, 15], radiusMm: 7, enlargement: 3 }],
        datums: [{ label: "A", featureId: "face:-z", description: "the bottom face", featureOfSize: false }, { label: "B", featureId: "hole:20", description: "the 20 mm hole", featureOfSize: true }],
        frames: [
          { id: "frame:1", characteristic: "flatness", toleranceMm: 0.05, zone: "linear", datumReferences: [], featureId: "face:+z" },
          { id: "frame:2", characteristic: "position", toleranceMm: 0.2, zone: "diametral", materialCondition: "mmc", datumReferences: [{ label: "A" }, { label: "B" }], featureId: "hole:6" }
        ]
      });
      const ids = full.views.map((view) => view.id);
      assert(ids.includes("view:section-a") && ids.includes("view:detail-b"), `section and detail views: ${ids.join(" ")}`);
      const texts = textsOf(full);
      assert(texts.includes("SECTION A-A"), "the section is captioned");
      assert(texts.some((text) => text.startsWith("DETAIL B (")), "the detail states its own scale");
      assert(texts.includes("0.05") && texts.includes("0.2") && texts.includes("A") && texts.includes("B"), "the frames and datums are written");
      assert(full.sheets[0]!.primitives.some((primitive) => primitive.kind === "polyline" && primitive.role === "hatch"), "the cut face is hatched");
      assert(full.sheets[0]!.primitives.some((primitive) => primitive.kind === "polyline" && primitive.role === "cutting-plane"), "the cutting line is on the base view");
      equal(full.notes.filter((note) => note.includes("no longer") || note.includes("not drawn")).join(" | "), "", "every control found its feature");
      const gone = build(project, { baseSide: "top", datums: [], frames: [{ id: "frame:1", characteristic: "position", toleranceMm: 0.1, zone: "diametral", datumReferences: [], featureId: "hole:42" }] });
      assert(gone.notes.some((note) => note.includes("the 42 mm hole") && note.includes("no longer has")), gone.notes.join(" | "));
    }
  },
  {
    name: "Production drawing: an inclined face can be drawn in true shape",
    run: () => {
      const blank = projectWithBody();
      // A wedge: the top of a box sheared so that one face is inclined.
      const box = boxMesh(40, 30, 20);
      const positionsMm = [...box.positionsMm];
      for (let index = 0; index < positionsMm.length; index += 3) if (positionsMm[index + 2]! > 0 && positionsMm[index]! > 0) positionsMm[index + 2] = 0;
      const body = { id: "general-body:wedge", name: "Wedge", visible: true, color: "#888888", positionsMm, indices: box.indices };
      const project = { ...blank, part: { ...blank.part, generalBodies: [body] } };
      const face = build(project).auxiliaryFaces;
      assert(face.length === 1 && face[0]!.label.includes("top-right"), JSON.stringify(face));
      const built = build(project, { auxiliaries: [{ label: "C", normal: face[0]!.normal }] });
      assert(built.views.some((view) => view.id === "view:auxiliary-c"), "the auxiliary view is on the sheet");
      assert(textsOf(built).includes("VIEW C (TRUE SHAPE)"), "captioned");
    }
  },
  {
    name: "Production drawing: the assembly is drawn with a parts list and balloons",
    run: () => {
      const project = createWorkbenchProject("project:drawing-assembly");
      const built = build(project, { source: { kind: "assembly" }, sheetSize: "A1", projected: ["top"] });
      const visible = project.assembly.components.filter((component) => component.visible).length;
      assert(built.partsList.length > 0, "a parts list");
      equal(built.partsList.reduce((sum, row) => sum + row.quantity, 0), visible, "every visible component is counted once");
      const all = built.sheets.flatMap((_, index) => textsOf(built, index));
      assert(all.includes("PARTS LIST") && all.includes("ITEM"), "the list is on a sheet");
      for (const row of built.partsList) assert(all.filter((text) => text === String(row.itemNumber)).length >= 2, `item ${row.itemNumber} is in the list and ballooned`);
      assert(built.dimensions.length === 3 && built.callouts.length === 0, "envelope sizes only");
    }
  },
  {
    name: "Production drawing: SVG, multi-page PDF and DXF are written from the sheets on screen",
    run: () => {
      const project = createWorkbenchProject("project:drawing-exports");
      const source = { ...project, assembly: { ...project.assembly, components: Array.from({ length: 40 }, (_, index) => ({ ...project.assembly.components[0]!, id: `component:block-${index}`, name: `Block ${index}`, translationMm: [index * 30, 0, 0] as const })) } };
      const built = build(source, { source: { kind: "assembly" }, sheetSize: "A4" });
      assert(built.sheets.length >= 2, `a list too long for the sheet continues: ${built.sheets.length}`);
      const svg = drawingSheetSvg(built, 0);
      assert(svg.startsWith("<?xml") || svg.startsWith("<svg"), "an SVG document");
      assert(svg.includes("ISOMETRIC VIEW") && svg.includes(`sheet 1 of ${built.sheets.length}`), "of sheet 1");
      assert(drawingSheetSvg(built, 1).includes("PARTS LIST"), "and of the sheet being looked at");
      const pdf = drawingPdfText(built);
      assert(pdf.startsWith("%PDF-"), "a PDF");
      equal((pdf.match(/\/Type \/Page\b(?!s)/gu) ?? []).length, built.sheets.length, "one page per sheet");
      const dxf = drawingDxfFiles(built);
      equal(dxf.length, built.sheets.length, "one DXF per sheet");
      assert(dxf.every((file) => file.fileName.endsWith(".dxf") && file.text.includes("PS3D-") && file.text.trimEnd().endsWith("EOF")), "complete DXF files");
    }
  },
  {
    name: "Production drawing: inches, a chosen body, a missing body and a scale that does not fit are all said plainly",
    run: async () => {
      const { project } = await blockProject(25.4);
      const hidden: WorkbenchProject = { ...project, part: { ...project.part, templateVisible: false }, displayUnit: "in" };
      const inches = build(hidden, { source: { kind: "body", bodyId: "general-body:block" } });
      equal(dimensionsOf(inches), "width=1.575 height=1 depth=1.181", "inch values");
      assert(textsOf(inches).includes("UNITS in · ASME · THIRD-ANGLE"), "the unit is stated once");
      const missing = build(hidden, { source: { kind: "body", bodyId: "general-body:none" } });
      assert(missing.empty && missing.notes.some((note) => note.includes("no longer in the part")), missing.notes.join(" | "));
      const big = build(hidden, { scale: 20, sheetSize: "A4" });
      assert(big.notes.some((note) => note.includes("do not fit on A4 at 20:1")), big.notes.join(" | "));
    }
  },
  {
    name: "Production drawing: projected views are quarter turns of the base view, and clicks map back to the view",
    run: () => {
      const front = frameForSide("front");
      for (const [side, expected] of [["top", "top"], ["bottom", "bottom"], ["right", "right"], ["left", "left"], ["rear", "rear"]] as const) {
        const frame = projectedFrame(front, side);
        const truth = frameForSide(expected);
        for (const axis of ["towardViewer", "right", "up"] as const) assert(frame[axis].every((value, index) => Math.abs(value - truth[axis][index]!) < 1e-12), `${side} ${axis}`);
      }
      const at = viewPositionAt({ originMm: [100, 50], scale: 0.5 }, [110, 45]);
      equal(at.join(","), "20,-10", "sheet millimetres back to view millimetres");
    }
  },
  {
    name: "Production drawing: a large assembly is fitted as large as it can be and no balloon leader crosses another",
    run: () => {
      const blank = createWorkbenchProject("project:drawing-bess");
      const project = pipelineRun(blank, { kind: "apply-assembly-template", template: "bess-20ft-hc" });
      const built = build(project, { source: { kind: "assembly" } });
      equal(built.scale, 0.02, "1:50 fits on A3 beside the ballooned pictorial");
      equal(built.notes.filter((note) => note.startsWith("Balloon")).join(" "), "", "every balloon has a clear place");
      const base = built.views.find((view) => view.kind === "base")!;
      // A3 keeps 20 mm clear on the filing edge, and the overall height is written in the 16 mm inside that.
      assert(base.boundsMm.min[0] >= 36 - 1e-6, `the base view leaves room for its height (${base.boundsMm.min[0]} mm)`);
      const primitives = built.sheets[0]!.primitives;
      const leaders = primitives.flatMap((primitive, index) => {
        const leader = primitives[index + 2];
        return primitive.kind === "circle" && primitive.role === "annotation" && primitive.radiusMm === 3.5 && leader?.kind === "polyline" ? [leader.points] : [];
      });
      equal(leaders.length, built.partsList.length, "one leader for each item");
      const side = (a: readonly number[], b: readonly number[], c: readonly number[]): number => Math.sign((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!));
      const crossing = leaders.flatMap((first, index) => leaders.slice(index + 1).filter((second) =>
        side(first[0]!, first[1]!, second[0]!) * side(first[0]!, first[1]!, second[1]!) < 0 && side(second[0]!, second[1]!, first[0]!) * side(second[0]!, second[1]!, first[1]!) < 0));
      equal(crossing.length, 0, "no two leaders cross");
    }
  }
];
