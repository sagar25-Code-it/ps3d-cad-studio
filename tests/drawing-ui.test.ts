import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createWorkbenchProject, defaultProductionDrawing, drawingSheetModeOf, type ProductionDrawing, type WorkbenchProject } from "../packages/workbench-core/src/index.js";
import { createDrawingSvg } from "../packages/workbench-drawing/src/index.js";
import {
  buildProductionDrawing,
  drawingExportFiles,
  drawingSheetSvg,
  drawingSourceFromValue,
  drawingSourceOptions,
  drawingSourceValue,
  sheetPointFromClient,
  type BuiltDrawing
} from "../apps/studio-web/src/drawing-production.js";
import { DrawingWorkspace, type DrawingWorkspaceProps } from "../apps/studio-web/src/workspaces/DrawingWorkspace.js";
import { drilledPlateProject } from "./drawing-production.test.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/**
 * The Drawing workspace without a window: its markup for a real part, an assembly and the built-in plate, the Draw list,
 * the files each export writes, and the rules its stylesheet keeps.
 */

const nothing = (): void => {};

function workspaceProps(project: WorkbenchProject, built: { readonly drawing: ProductionDrawing; readonly built: BuiltDrawing } | undefined, sheetIndex = 0): DrawingWorkspaceProps {
  return {
    settings: project.drawing,
    artifact: createDrawingSvg(project.part, project.drawing),
    sources: drawingSourceOptions(project, built === undefined),
    onSource: nothing,
    onSheet: nothing, onProjection: nothing, onScale: nothing, onDimensions: nothing, onViewPreset: nothing, onDisplayStyle: nothing, onSectionView: nothing,
    onDraftingStandard: nothing, onGdt: nothing, onDatumScheme: nothing, onGdtSpecification: nothing, onGeneralTolerance: nothing, onNotes: nothing, onTitleBlock: nothing,
    ...(built === undefined ? {} : { production: { drawing: built.drawing, built: built.built, sheetIndex, onSheetIndex: nothing, onChange: () => true, onExport: nothing } })
  };
}

const render = (props: DrawingWorkspaceProps): string => renderToStaticMarkup(createElement(DrawingWorkspace, props));

const produce = (project: WorkbenchProject, change: Partial<ProductionDrawing> = {}): { readonly drawing: ProductionDrawing; readonly built: BuiltDrawing } => {
  const drawing = { ...defaultProductionDrawing(project, project.drawing), ...change };
  return { drawing, built: buildProductionDrawing({ project, drawing }) };
};

export const drawingUiTests: readonly TestCase[] = [
  {
    name: "Drawing workspace: a real part is shown on the sheet with every view control, and nothing floats over it",
    run: async () => {
      const project = await drilledPlateProject();
      equal(drawingSheetModeOf(project), "production", "a part with its own body gets a production drawing");
      const produced = produce(project, {
        sections: [{ label: "A", cut: "vertical", atMm: 0, depth: "full" }],
        datums: [{ label: "A", featureId: "face:-z", description: "the bottom face", featureOfSize: false }],
        frames: [{ id: "frame:1", characteristic: "flatness", toleranceMm: 0.05, zone: "linear", datumReferences: [], featureId: "face:+z" }]
      });
      const markup = render(workspaceProps(project, produced));
      for (const caption of ["FRONT VIEW", "TOP VIEW", "RIGHT VIEW", "ISOMETRIC VIEW", "SECTION A-A"]) assert(markup.includes(caption), `the sheet shows the ${caption}`);
      for (const control of [
        "What to draw", "Sheet size", "Drawing scale", "Base view side", "Projected from the base view", "Projection angle", "Drafting standard",
        "Add section view", "Add detail view", "Pick the centre on the sheet", "Add datum B", "Add feature control frame", "Geometric characteristic",
        "Save SVG (this sheet)", "Save PDF (all sheets)", "Save DXF (all sheets)", "Sheet 1 of 1", "Apply title block", "Apply general tolerance"
      ]) assert(markup.includes(control), `there is a control: ${control}`);
      for (const feature of ["6 mm hole (4)", "20 mm hole", "Top face", "Bottom face"]) assert(markup.includes(feature), `the model's ${feature} can be named`);
      assert(markup.includes("Remove section A") && markup.includes("Remove datum A") && markup.includes("Flatness 0.05 mm on Top face"), "what is on the drawing can be taken off");
      assert(!markup.includes("canvas-hud"), "no panel lies over the preview");
      assert(!markup.includes("centered bore"), "nothing speaks of the plate template");
      const inches = produce({ ...project, displayUnit: "in" }, { frames: [{ id: "frame:1", characteristic: "flatness", toleranceMm: 0.127, zone: "linear", datumReferences: [], featureId: "face:+z" }] });
      assert(render(workspaceProps({ ...project, displayUnit: "in" }, inches)).includes("Flatness 0.005 in on Top face"), "inch zones are listed in inches");
      assert(inches.built.sheets[0]!.primitives.some((primitive) => primitive.kind === "text" && primitive.text === "0.005"), "and written in inches on the sheet");
    }
  },
  {
    name: "Drawing workspace: the built-in plate sheet stays, with a list to draw something else",
    run: () => {
      const project = createWorkbenchProject("project:drawing-ui-plate");
      equal(drawingSheetModeOf(project), "plate", "a new project shows the plate sheet it always had");
      const markup = render(workspaceProps(project, undefined));
      for (const text of ["What to draw", "Built-in plate sheet (centred bore)", "The part (all visible bodies)", "parts list and balloons", "Apply explicit GD&amp;T values"]) assert(markup.includes(text), text);
      const options = drawingSourceOptions(project, true);
      equal(options.map((option) => option.value).join(" "), "plate part assembly", "what a new project can be drawn from");
      for (const option of options.slice(1)) equal(drawingSourceValue(drawingSourceFromValue(option.value)), option.value, "each choice survives being saved");
      equal(drawingSourceValue(drawingSourceFromValue("body:general-body:one")), "body:general-body:one", "a body keeps its ID");
    }
  },
  {
    name: "Drawing workspace: the exports are the sheets on screen",
    run: async () => {
      const project = createWorkbenchProject("project:drawing-ui-assembly");
      const source = { ...project, assembly: { ...project.assembly, components: Array.from({ length: 40 }, (_, index) => ({ ...project.assembly.components[0]!, id: `component:block-${index}`, name: `Block ${index}`, translationMm: [index * 30, 0, 0] as const })) } };
      const produced = produce(source, { source: { kind: "assembly" }, sheetSize: "A4" });
      const count = produced.built.sheets.length;
      assert(count >= 2, "a long parts list continues on further sheets");
      const second = render(workspaceProps(source, produced, 1));
      assert(second.includes(`Sheet 2 of ${count}`) && second.includes("PARTS LIST"), "the pager shows the sheet asked for");
      const [svg] = drawingExportFiles(produced.built, "svg", 1);
      equal(svg!.text, drawingSheetSvg(produced.built, 1), "the SVG is the sheet being looked at");
      assert(second.includes(svg!.text.slice(svg!.text.indexOf("<rect"), svg!.text.indexOf("<rect") + 120)), "and is what the preview holds");
      const [pdf] = drawingExportFiles(produced.built, "pdf", 1);
      equal(pdf!.extension, "pdf", "one PDF");
      assert([...pdf!.text].every((character) => character.charCodeAt(0) < 256), "of single bytes");
      equal((pdf!.text.match(/\/Type \/Page\b(?!s)/gu) ?? []).length, count, "with every sheet in it");
      equal(drawingExportFiles(produced.built, "dxf", 0).map((file) => file.suffix).join(" "), produced.built.sheets.map((_, index) => `drawing-sheet-${index + 1}`).join(" "), "one DXF per sheet");
    }
  },
  {
    name: "Drawing workspace: a click on the fitted picture becomes sheet millimetres",
    run: () => {
      // A 420 x 297 sheet in a box twice as wide as it needs: the picture is centred, with margins left and right.
      const box = { left: 100, top: 50, width: 1680, height: 594 };
      const middle = sheetPointFromClient(box, 100 + 840, 50 + 297, 420, 297);
      near(middle[0], 210, 1e-9, "the middle across");
      near(middle[1], 148.5, 1e-9, "and up");
      const corner = sheetPointFromClient(box, 100 + 420, 50 + 594, 420, 297);
      near(corner[0], 0, 1e-9, "the lower left corner of the paper, not of the box");
      near(corner[1], 0, 1e-9, "measured up from the bottom");
    }
  },
  {
    name: "Drawing workspace: its stylesheet is loaded before the responsive rules, sets no text under 12 px and floats nothing over the sheet",
    run: () => {
      const root = readFileSync("apps/studio-web/src/styles.css", "utf8");
      assert(root.indexOf("drawing.css") > 0 && root.indexOf("drawing.css") < root.indexOf("responsive.css"), "imported in order");
      const css = readFileSync("apps/studio-web/src/styles/drawing.css", "utf8");
      assert(!/font-size:\s*(?:\d*\.\d+rem|(?:[0-9]|1[01])(?:\.\d+)?px)/u.test(css), "no small text");
      assert(!/\d+(?:dvh|vh|vw)\b/u.test(css), "sized by its column, not by a share of the window");
      assert(!/position:\s*fixed/u.test(css), "nothing is fixed over the page");
    }
  }
];
