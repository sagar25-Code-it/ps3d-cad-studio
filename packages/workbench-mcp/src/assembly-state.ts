/**
 * The assembly as ps3d_inspect_project reports it: which components follow their part, what joints and mates hold
 * them, what is still free, and, when asked, the same exact clash and clearance the Assembly workspace measures.
 */

import {
  assemblyFreedoms,
  assemblyLinkReport,
  linkableBodies,
  solveAssemblyJoints,
  type WorkbenchProject
} from "../../workbench-core/src/index.js";
import { assemblyClearance, findAssemblyClashes } from "../../workbench-geometry/src/assembly-clash.js";

const MAX_LISTED_PAIRS = 50;

export interface AssemblyCheckRequest {
  readonly clash: boolean;
  readonly clearanceBetween?: readonly [string, string];
}

export const ASSEMBLY_CHECK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    clash: { type: "boolean", description: "Run the exact triangle-against-triangle clash over every visible component." },
    clearanceBetween: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2, description: "Two component IDs to measure the shortest gap between." }
  }
} as const;

/** The request in its checked form, or undefined when it is not one this tool understands. */
export function readAssemblyCheck(value: unknown): AssemblyCheckRequest | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Readonly<Record<string, unknown>>;
  if (Object.keys(input).some((key) => key !== "clash" && key !== "clearanceBetween")) return undefined;
  if (input["clash"] !== undefined && typeof input["clash"] !== "boolean") return undefined;
  const between = input["clearanceBetween"];
  if (between === undefined) return { clash: input["clash"] === true };
  if (!Array.isArray(between) || between.length !== 2 || between.some((id) => typeof id !== "string") || between[0] === between[1]) return undefined;
  return { clash: input["clash"] === true, clearanceBetween: [between[0] as string, between[1] as string] };
}

export function assemblyState(project: WorkbenchProject): Readonly<Record<string, unknown>> {
  const assembly = project.assembly;
  const links = new Map(assemblyLinkReport(assembly.components, linkableBodies(project.part)).map((row) => [row.componentId, row]));
  const freedoms = new Map(assemblyFreedoms(assembly).map((row) => [row.componentId, row]));
  return {
    schema: "ps3d-assembly-state/1",
    components: assembly.components.map((component) => {
      const link = links.get(component.id);
      const freedom = freedoms.get(component.id);
      return {
        id: component.id,
        name: component.name,
        grounded: component.grounded,
        visible: component.visible,
        translationMm: component.translationMm,
        rotationDeg: component.rotationDeg,
        partLink: link?.state ?? "unlinked",
        ...(link?.bodyId === undefined ? {} : { bodyId: link.bodyId }),
        ...(freedom === undefined ? {} : { freedom: { translation: freedom.translation, rotation: freedom.rotation, state: freedom.state, explanation: freedom.explanation } })
      };
    }),
    joints: (assembly.joints ?? []).map((joint) => ({ id: joint.id, name: joint.name, kind: joint.kind, componentIds: joint.componentIds, motion: joint.motion, limits: joint.limits ?? null })),
    jointProblems: solveAssemblyJoints(assembly).problems.map((problem) => ({ jointId: problem.jointId, kind: problem.kind, message: problem.message })),
    mates: assembly.mates.map((mate) => ({ id: mate.id, name: mate.name, kind: mate.kind, componentIds: mate.componentIds, status: mate.status }))
  };
}

/** The measurements that were asked for. A pair that cannot be measured is said to be so rather than left out. */
export function assemblyChecks(project: WorkbenchProject, request: AssemblyCheckRequest): Readonly<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  if (request.clash) {
    const report = findAssemblyClashes(project.assembly);
    result["clash"] = { ...report, pairs: report.pairs.slice(0, MAX_LISTED_PAIRS), pairsListed: Math.min(report.pairs.length, MAX_LISTED_PAIRS) };
  }
  if (request.clearanceBetween !== undefined) {
    const [first, second] = request.clearanceBetween;
    result["clearance"] = assemblyClearance(project.assembly, first, second)
      ?? { componentIds: request.clearanceBetween, error: "Both IDs must name visible components of this assembly that have geometry to measure." };
  }
  return result;
}
