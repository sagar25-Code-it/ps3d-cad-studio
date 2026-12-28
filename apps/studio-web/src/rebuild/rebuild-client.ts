/**
 * The page's side of the geometry worker: functions with the same shapes as the ones they stand in for, which run in a
 * worker so the page keeps drawing and answering while a solid is being built.
 *
 * There are two lanes. `modelRebuild` carries work that will change the design: it is shown to the user and can be
 * cancelled. `previewRebuild` carries ghosts and probes, so a slow preview never makes the OK button wait behind it.
 */
import type { DesignSketchFeature, DesignSolidFeature, GeneralSolidBody, AssemblyIntent, WorkbenchProject } from "../../../../packages/workbench-core/src/index.js";
import type { assemblyClearance, findAssemblyClashes } from "../../../../packages/workbench-geometry/src/index.js";
import type { FlatPatternOutcome, RebuildResult, SolidRebuild } from "../design-regeneration.js";
import type { CombineGeneralBodiesRequest, CreateGeneralSolidResult } from "../general-modeling.js";
import type { SketchLookup } from "../sweep-loft-feature.js";
import { runRebuildJob, type RebuildJob, type TrimPlane } from "./rebuild-jobs.js";
import { createRebuildLane, type RebuildLane, type RebuildWorkerLike } from "./rebuild-lane.js";

export { RebuildStoppedError } from "./rebuild-lane.js";

const spawn = typeof Worker === "undefined"
  ? undefined
  : (): RebuildWorkerLike => new Worker(new URL("./rebuild-worker.ts", import.meta.url), { type: "module", name: "ps3d-rebuild-worker" }) as unknown as RebuildWorkerLike;

const lane = (timeoutMs: number): RebuildLane<RebuildJob> => createRebuildLane<RebuildJob>({ spawn, runHere: runRebuildJob, timeoutMs });

export const modelRebuild = lane(180_000);
export const previewRebuild = lane(60_000);

function buildStepJob(feature: DesignSolidFeature, sketchFeature: DesignSketchFeature, color: string | undefined, lookup: SketchLookup | undefined): RebuildJob {
  return { op: "build-step", feature, sketchFeature, ...(color === undefined ? {} : { color }), ...(lookup?.history === undefined ? {} : { history: lookup.history }) };
}

export const replayAllBodies = (project: WorkbenchProject): Promise<readonly RebuildResult[]> =>
  modelRebuild.run({ op: "replay-all", project });

export const rebuildDependentsOfAll = (project: WorkbenchProject, featureIds: readonly string[]): Promise<readonly RebuildResult[]> =>
  modelRebuild.run({ op: "replay-dependents", project, featureIds });

export const replayBodyState = (project: WorkbenchProject, bodyId: string, limitIndex?: number): Promise<{ readonly results: readonly RebuildResult[]; readonly current?: GeneralSolidBody }> =>
  modelRebuild.run({ op: "replay-body", project, bodyId, ...(limitIndex === undefined ? {} : { limitIndex }) });

export const rebuildSolidFeature = (feature: DesignSolidFeature, sketchFeature: DesignSketchFeature, color?: string, lookup?: SketchLookup): Promise<SolidRebuild> =>
  modelRebuild.run(buildStepJob(feature, sketchFeature, color, lookup));

export const combineGeneralBodies = (request: CombineGeneralBodiesRequest): Promise<CreateGeneralSolidResult> =>
  modelRebuild.run({ op: "combine", request });

export const trimToFace = (body: GeneralSolidBody, plane: TrimPlane): Promise<SolidRebuild> =>
  modelRebuild.run({ op: "trim", body, plane });

export const flatPatternForBody = (project: WorkbenchProject, bodyId: string): Promise<FlatPatternOutcome> =>
  modelRebuild.run({ op: "flat-pattern", project, bodyId });

export const findClashes = (assembly: AssemblyIntent): Promise<ReturnType<typeof findAssemblyClashes>> =>
  modelRebuild.run({ op: "clash", assembly });

export const measureClearance = (assembly: AssemblyIntent, firstId: string, secondId: string): Promise<ReturnType<typeof assemblyClearance>> =>
  modelRebuild.run({ op: "clearance", assembly, firstId, secondId });

export const previewBodyState = (project: WorkbenchProject, bodyId: string): Promise<{ readonly results: readonly RebuildResult[]; readonly current?: GeneralSolidBody }> =>
  previewRebuild.run({ op: "replay-body", project, bodyId });

export const previewStepBuild = (feature: DesignSolidFeature, sketchFeature: DesignSketchFeature, color?: string, lookup?: SketchLookup): Promise<SolidRebuild> =>
  previewRebuild.run(buildStepJob(feature, sketchFeature, color, lookup));
