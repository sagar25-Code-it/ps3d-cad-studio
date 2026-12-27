import {
  applyWorkbenchOperation,
  createBlankWorkbenchProject,
  createWorkbenchProject,
  defaultProductionDrawing,
  drawingSheetModeOf,
  validateWorkbenchProject,
  type ProductionDrawing,
  type WorkbenchOperation,
  type WorkbenchProject
} from "../packages/workbench-core/src/index.js";
import { PS3D_AI_COMMAND_RECIPES, projectSummary } from "../packages/workbench-mcp/src/index.js";
import { buildDesignHealthReport } from "../packages/workbench-health/src/index.js";
import { boxMesh } from "../packages/workbench-geometry/src/primitive-meshes.js";
import { assert, equal, type TestCase } from "./test-kit.js";
import { message, pipelineApply, pipelineRun } from "./pipeline-kit.js";

/**
 * The saved production drawing: it is written by one operation, survives saving and reopening, keeps older projects as
 * they were, and refuses a tolerance the engine would refuse.
 */

/** A project with the built-in plate hidden and one 40 x 30 x 10 mm solid, as after drawing a part from scratch. */
export function projectWithBody(): WorkbenchProject {
  const blank = createBlankWorkbenchProject("project:drawing-test", "Bracket");
  const box = boxMesh(40, 30, 10);
  const body = { id: "general-body:block", name: "Block", visible: true, color: "#888888", positionsMm: box.positionsMm, indices: box.indices };
  const project = { ...blank, part: { ...blank.part, generalBodies: [body] } };
  const checked = validateWorkbenchProject(project);
  assert(checked.ok, `the test project is valid: ${message(checked)}`);
  return checked.value;
}

export const reopen = (project: WorkbenchProject): WorkbenchProject => {
  const result = validateWorkbenchProject(JSON.parse(JSON.stringify(project)));
  assert(result.ok, `the saved project opens again: ${message(result)}`);
  return result.value;
};

function savedDrawing(project: WorkbenchProject): ProductionDrawing {
  const production = project.drawing.production;
  assert(production !== undefined && production !== null, "the project holds a production drawing");
  return production;
}

export const drawingDocumentTests: readonly TestCase[] = [
  {
    name: "Saved drawing: an older project keeps the plate sheet, a project with bodies gets a production drawing",
    run: () => {
      const template = createWorkbenchProject("project:drawing-old");
      equal(template.drawing.production, undefined, "nothing is saved until something is chosen");
      equal(drawingSheetModeOf(template), "plate", "the built-in plate keeps its sheet");
      equal(drawingSheetModeOf(reopen(template)), "plate", "and still does after reopening");
      equal(drawingSheetModeOf(projectWithBody()), "production", "a part of one's own gets a production drawing");
      equal(defaultProductionDrawing(projectWithBody(), projectWithBody().drawing).source.kind, "part", "of the part");
    }
  },
  {
    name: "Saved drawing: one operation saves it, reopening keeps it and the previous state is untouched for undo",
    run: () => {
      const before = projectWithBody();
      const chosen: ProductionDrawing = {
        ...defaultProductionDrawing(before, before.drawing),
        source: { kind: "body", bodyId: "general-body:block" },
        sheetSize: "A2",
        scale: 2,
        sections: [{ label: "A", cut: "vertical", atMm: 4, depth: "full" }],
        details: [{ label: "B", centreMm: [10, 0], radiusMm: 6, enlargement: 4 }],
        datums: [{ label: "A", featureId: "face:-z", description: "bottom face", featureOfSize: false }],
        frames: [{ id: "frame:1", characteristic: "flatness", toleranceMm: 0.05, zone: "linear", datumReferences: [], featureId: "face:+z" }]
      };
      const result = pipelineApply(before, { kind: "set-drawing-production", production: chosen, label: "Added section A." });
      assert(result.ok, `the drawing is accepted: ${message(result)}`);
      equal(result.value.summary, "Added section A.", "the history says what was done");
      equal(before.drawing.production, undefined, "the previous state is unchanged, so undo returns to it");
      const after = reopen(result.value.project);
      equal(JSON.stringify(savedDrawing(after)), JSON.stringify(chosen), "every choice survives saving and reopening");
      equal(after.revision, before.revision + 1, "one step");
      const plate = pipelineRun(after, { kind: "set-drawing-production", production: null });
      equal(drawingSheetModeOf(reopen(plate)), "plate", "choosing the plate sheet is remembered");
    }
  },
  {
    name: "Saved drawing: tolerances the engine refuses are refused in plain words and nothing is saved",
    run: () => {
      const project = projectWithBody();
      const base = defaultProductionDrawing(project, project.drawing);
      const refuse = (drawing: ProductionDrawing): string => {
        const result = applyWorkbenchOperation(project, { kind: "set-drawing-production", production: drawing, operationId: "operation:test-drawing-refuse", expectedRevision: project.revision });
        assert(!result.ok, "it must be refused");
        return result.diagnostics[0]!.message;
      };
      const flatnessWithDatum = refuse({ ...base, datums: [{ label: "A", featureId: "face:-z", description: "bottom face", featureOfSize: false }], frames: [{ id: "frame:1", characteristic: "flatness", toleranceMm: 0.1, zone: "linear", datumReferences: [{ label: "A" }], featureId: "face:+z" }] });
      assert(flatnessWithDatum.includes("form characteristic"), flatnessWithDatum);
      const undeclared = refuse({ ...base, frames: [{ id: "frame:1", characteristic: "perpendicularity", toleranceMm: 0.1, zone: "linear", datumReferences: [{ label: "A" }], featureId: "face:+x" }] });
      assert(undeclared.includes("does not identify a datum feature A"), undeclared);
      const zero = refuse({ ...base, frames: [{ id: "frame:1", characteristic: "flatness", toleranceMm: 0, zone: "linear", datumReferences: [], featureId: "face:+z" }] });
      assert(zero.includes("wider than zero"), zero);
      const twice = refuse({ ...base, datums: [{ label: "A", featureId: "face:-z", description: "a", featureOfSize: false }, { label: "A", featureId: "face:+x", description: "b", featureOfSize: false }] });
      assert(twice.includes("more than one feature"), twice);
      const missingBody = refuse({ ...base, source: { kind: "body", bodyId: "general-body:none" } });
      assert(missingBody.includes("does not exist"), missingBody);
      assert(refuse({ ...base, sections: [{ label: "I", cut: "vertical", atMm: 0, depth: "full" }] }).includes("other than I, O and Q"), "view letters follow drafting practice");
      assert(refuse({ ...base, scale: 0 }).includes("scale"), "a zero scale");
      equal(project.drawing.production, undefined, "nothing was saved");
    }
  },
  {
    name: "Saved drawing: the ribbon's sheet, scale, view and section commands act on the production drawing",
    run: () => {
      let project = projectWithBody();
      project = pipelineRun(project, { kind: "set-drawing-scale", scale: 2 });
      equal(savedDrawing(project).scale, 0.5, "1:2");
      project = pipelineRun(project, { kind: "set-drawing-sheet", sheet: "A4" });
      equal(savedDrawing(project).sheetSize, "A4", "sheet");
      project = pipelineRun(project, { kind: "set-drawing-view-preset", preset: "front-only" });
      equal(savedDrawing(project).projected.length, 0, "front only");
      equal(savedDrawing(project).isometric, false, "no isometric");
      project = pipelineRun(project, { kind: "set-drawing-section-view", show: true });
      equal(savedDrawing(project).sections.map((section) => section.label).join(), "A", "a section is added");
      project = pipelineRun(project, { kind: "set-drawing-section-view", show: false });
      equal(savedDrawing(project).sections.length, 0, "and removed");
      reopen(project);
      const template = createWorkbenchProject("project:drawing-old");
      const scaled = pipelineRun(template, { kind: "set-drawing-scale", scale: 2 });
      equal(scaled.drawing.production, undefined, "the plate sheet is left as it was");
      equal(scaled.drawing.scale, 2, "and takes the scale itself");
    }
  },
  {
    name: "Saved drawing: a damaged file is refused with the reason",
    run: () => {
      const project = projectWithBody();
      const damaged = { ...project, drawing: { ...project.drawing, production: { ...defaultProductionDrawing(project, project.drawing), sheetSize: "A9" } } };
      const result = validateWorkbenchProject(JSON.parse(JSON.stringify(damaged)));
      assert(!result.ok && message(result).includes("sheet size"), message(result));
    }
  },
  {
    name: "Saved drawing: the MCP recipe's operation is accepted as written",
    run: () => {
      const recipe = PS3D_AI_COMMAND_RECIPES.find((candidate) => candidate.id === "ai-command:drawing-production");
      assert(recipe !== undefined, "there is a recipe for the production drawing");
      const template = (recipe.argumentTemplate as { readonly operation: Record<string, unknown> }).operation;
      const project = projectWithBody();
      const operation = { ...template, operationId: "operation:test-drawing-recipe", expectedRevision: project.revision } as unknown as WorkbenchOperation;
      const applied = applyWorkbenchOperation(project, operation);
      assert(applied.ok, `the recipe applies: ${message(applied)}`);
      equal(applied.value.project.drawing.production?.frames.length, 1, "with its control");
      const summary = projectSummary(applied.value.project) as { readonly drawing: { readonly mode: string } };
      equal(summary.drawing.mode, "production", "and inspection says which sheet the project shows");
    }
  },
  {
    name: "Saved drawing: design health reviews the sheet the project shows",
    run: () => {
      const link = (project: WorkbenchProject, id: string) => buildDesignHealthReport(project).dependencies.find((dependency) => dependency.id === id)!;
      const part = projectWithBody();
      equal(link(part, "dependency:part-drawing").mode, "associative", "the part is on its drawing");
      equal(link(part, "dependency:assembly-drawing").mode, "detached", "the assembly is not");
      assert(!link(part, "dependency:assembly-drawing").detail.includes("does not currently create"), "and nothing claims it cannot be");
      const project = createWorkbenchProject("project:drawing-health");
      const assembly = pipelineRun(project, { kind: "set-drawing-production", production: { ...defaultProductionDrawing(project, project.drawing), source: { kind: "assembly" }, projected: [] } });
      equal(link(assembly, "dependency:assembly-drawing").mode, "associative", "an assembly drawing follows the assembly");
      equal(link(assembly, "dependency:part-drawing").mode, "detached", "and does not claim the part");
      // The unconnected sources are listed as dependency notes of their own; these are the reviews of the sheet.
      const findings = buildDesignHealthReport(assembly).findings.filter((finding) => finding.workspace === "drawing" && !finding.id.startsWith("health:dependency:")).map((finding) => finding.id);
      equal(findings.join(" "), "health:drawing-view-coverage", "a base view alone is pointed out, with no plate datum warning");
    }
  }
];
