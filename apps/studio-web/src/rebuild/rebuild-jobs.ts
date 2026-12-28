/**
 * The geometry work that runs off the page's thread. Every job carries plain data only, so it can be copied to a worker,
 * and `runRebuildJob` is the same function whether a worker runs it or the page does.
 */
import type { DesignHistory, DesignSketchFeature, DesignSolidFeature, GeneralSolidBody, AssemblyIntent, WorkbenchProject } from "../../../../packages/workbench-core/src/index.js";
import { assemblyClearance, findAssemblyClashes } from "../../../../packages/workbench-geometry/src/index.js";
import { flatPatternForBody, rebuildDependentsOfAll, rebuildSolidFeature, replayAllBodies, replayBodyState, sketchLookupOf } from "../design-regeneration.js";
import { trimToFace } from "../extent-resolve.js";
import { combineGeneralBodies, type CombineGeneralBodiesRequest } from "../general-modeling.js";

export type TrimPlane = Parameters<typeof trimToFace>[1];

export type RebuildJob =
  | { readonly op: "replay-all"; readonly project: WorkbenchProject }
  | { readonly op: "replay-dependents"; readonly project: WorkbenchProject; readonly featureIds: readonly string[] }
  | { readonly op: "replay-body"; readonly project: WorkbenchProject; readonly bodyId: string; readonly limitIndex?: number }
  /** `history` is what a sweep or loft looks other sketches and 3D curves up in; without it only the step's own sketch is known. */
  | { readonly op: "build-step"; readonly feature: DesignSolidFeature; readonly sketchFeature: DesignSketchFeature; readonly color?: string; readonly history?: DesignHistory }
  | { readonly op: "combine"; readonly request: CombineGeneralBodiesRequest }
  | { readonly op: "trim"; readonly body: GeneralSolidBody; readonly plane: TrimPlane }
  | { readonly op: "flat-pattern"; readonly project: WorkbenchProject; readonly bodyId: string }
  | { readonly op: "clash"; readonly assembly: AssemblyIntent }
  | { readonly op: "clearance"; readonly assembly: AssemblyIntent; readonly firstId: string; readonly secondId: string };

export function runRebuildJob(job: RebuildJob): Promise<unknown> {
  switch (job.op) {
    case "replay-all": return replayAllBodies(job.project);
    case "replay-dependents": return rebuildDependentsOfAll(job.project, job.featureIds);
    case "replay-body": return replayBodyState(job.project, job.bodyId, job.limitIndex);
    case "build-step": return rebuildSolidFeature(job.feature, job.sketchFeature, job.color, job.history === undefined ? undefined : sketchLookupOf(job.history));
    case "combine": return combineGeneralBodies(job.request);
    case "trim": return trimToFace(job.body, job.plane);
    case "flat-pattern": return flatPatternForBody(job.project, job.bodyId);
    case "clash": return Promise.resolve().then(() => findAssemblyClashes(job.assembly));
    case "clearance": return Promise.resolve().then(() => assemblyClearance(job.assembly, job.firstId, job.secondId));
  }
}
