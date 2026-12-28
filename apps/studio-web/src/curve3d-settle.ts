import type { WorkbenchOperation, WorkbenchProject } from "../../../packages/workbench-core/src/index.js";
import { applyWorkbenchOperation, designOf } from "../../../packages/workbench-core/src/index.js";
import { followCurves3dReport } from "./curve3d-follow.js";
import { replayAllBodies } from "./rebuild/rebuild-client.js";

/**
 * After the solids of a timeline were rebuilt, the projected 3D curves that read them are worked out again (a curve projected onto the top
 * face of a box follows the box's new height). A sweep that follows such a curve was built before the curve moved, so when a curve changed
 * and some sweep follows a curve, the solids are rebuilt once more with the new curves. A project with no projected curve comes back as it
 * is, at no cost.
 */
export async function settleCurves3d(project: WorkbenchProject): Promise<WorkbenchProject> {
  const followed = followCurves3dReport(project);
  if (followed.moved.length === 0) return followed.project;
  const followsCurve = designOf(followed.project).features.some((feature) => feature.kind !== "sketch" && feature.sweepPath?.curve3d === true);
  if (!followsCurve) return followed.project;
  const results = await replayAllBodies(followed.project);
  if (results.length === 0) return followed.project;
  const applied = applyWorkbenchOperation(followed.project, { kind: "regenerate-design", results, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: followed.project.revision } as WorkbenchOperation);
  return applied.ok ? applied.value.project : followed.project;
}
