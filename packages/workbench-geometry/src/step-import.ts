import { solidEnvelopeProblem } from "../../workbench-core/src/envelope.js";
import { PROJECT_FILE_MAX_BYTES } from "../../workbench-core/src/envelope-limits.js";
import { applyWorkbenchOperation } from "../../workbench-core/src/operations.js";
import type { GeneralSolidBody, WorkbenchOperation, WorkbenchProject } from "../../workbench-core/src/types.js";

/**
 * Puts the solids read from a STEP file into the part as mesh solids, through the same operation every other new body
 * uses. A STEP file holds shapes and not the steps that made them, so the bodies carry no feature history: they can be
 * moved, combined and cut like any mesh body, and they are written back to STEP as triangles.
 */

/** What this needs from one solid the reader returned. */
export interface StepSolidForPart {
  readonly name: string;
  readonly productName: string;
  readonly instanceName: string;
  readonly positionsMm: readonly number[];
  readonly indices: readonly number[];
}

export interface StepPartImport {
  readonly project: WorkbenchProject;
  /** The bodies added, in file order. */
  readonly bodyIds: readonly string[];
  /** One sentence for each solid that was left out, naming it and saying why. */
  readonly leftOut: readonly string[];
}

const BODY_COLOR = "#b9c2c8";
const MAX_NAME_CHARACTERS = 120;
/** Room kept below the project file limit for the steps the user takes after the import. */
const BYTE_HEADROOM = 2_000_000;

export function addStepSolidsToPart(project: WorkbenchProject, solids: readonly StepSolidForPart[], newId: () => string): StepPartImport {
  let next = project;
  let bytes = JSON.stringify(project).length;
  const bodyIds: string[] = [];
  const leftOut: string[] = [];
  const taken = new Set((project.part.generalBodies ?? []).map((body) => body.name));
  for (const solid of solids) {
    const name = uniqueName(nameOf(solid), taken);
    const body: GeneralSolidBody = {
      id: `body:step-${newId()}`,
      name,
      visible: true,
      color: BODY_COLOR,
      // A nanometre is far below any file's own accuracy, and short numbers keep the saved project small.
      positionsMm: solid.positionsMm.map((value) => Math.round(value * 1e6) / 1e6),
      indices: [...solid.indices]
    };
    const problem = solidEnvelopeProblem(undefined, body);
    if (problem !== undefined) {
      leftOut.push(`${name} was left out: ${problem.message}`);
      continue;
    }
    const size = JSON.stringify(body).length;
    if (bytes + size > PROJECT_FILE_MAX_BYTES - BYTE_HEADROOM) {
      leftOut.push(`${name} was left out: with it the project would be too large to save.`);
      continue;
    }
    const applied = applyWorkbenchOperation(next, {
      kind: "add-general-body",
      body,
      operationId: `operation:step-${newId()}`,
      expectedRevision: next.revision
    } as WorkbenchOperation);
    if (!applied.ok) {
      leftOut.push(`${name} was left out: ${applied.diagnostics[0]?.message ?? "the part did not accept it."}`);
      continue;
    }
    next = applied.value.project;
    bytes += size;
    bodyIds.push(body.id);
    taken.add(name);
  }
  return { project: next, bodyIds, leftOut };
}

/** The name the file gave the body: its place in the assembly if it has one, else its product and, when that differs, its solid. */
function nameOf(solid: StepSolidForPart): string {
  const owner = solid.instanceName !== "" ? solid.instanceName : solid.productName;
  const own = solid.name.trim();
  const base = own === "" || own === solid.productName || own === owner ? owner : `${owner} · ${own}`;
  return base.trim() === "" ? "STEP body" : base.trim().slice(0, MAX_NAME_CHARACTERS);
}

function uniqueName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  for (let ordinal = 2; ; ordinal += 1) {
    const suffix = ` ${ordinal}`;
    const candidate = `${name.slice(0, MAX_NAME_CHARACTERS - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}
