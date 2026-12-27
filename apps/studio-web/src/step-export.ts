import type { StepModel, StepOccurrence, StepPart, StepSolid, StepUnit } from "../../../packages/exchange-3d/src/step-geometry.js";
import { prismaticSolid, revolvedSolid, type ProfilePlane } from "../../../packages/exchange-3d/src/step-build.js";
import { baseFeatureOf, designOf, isFeatureActive, isSolidFeature } from "../../../packages/workbench-core/src/design.js";
import type { DesignSketchFeature, DesignSolidFeature, GeneralSolidBody, WorkbenchProject } from "../../../packages/workbench-core/src/index.js";
import { isPlaced, placePositions } from "../../../packages/workbench-geometry/src/sketch-placement.js";
import { exactRegionOf, placementOfComponent, solidOfComponent, solidsOfPart } from "../../../packages/workbench-geometry/src/step-exact.js";
import { stepSolidsMatchMesh } from "../../../packages/workbench-geometry/src/step-verify.js";
import { detectSketchProfiles, lostProfileRefs, profileOutlineMm, resolveProfileRegion } from "../../../packages/workbench-sketch/src/index.js";
import { buildPlaneOf, extrudeStartOffsetMm, NORMALS, revolveSpan } from "./design-regeneration.js";

/**
 * What the STEP export writes for the workspace on screen. In the Assembly workspace that is the assembly, one part for
 * each shown component and the occurrence that places it; everywhere else it is what the Part view shows. A mesh body
 * made by an extrude or a revolve, and not changed since, is written from its sketch as exact faces.
 */

export interface StepExportPlan {
  readonly model: StepModel;
  readonly source: "part" | "assembly";
}

/** Undefined when nothing is shown that could be written. */
export function planStepExport(project: WorkbenchProject, unit: StepUnit): StepExportPlan | undefined {
  if (project.activeWorkspace === "assembly") return assemblyPlan(project, unit);
  const solids = solidsOfPart(project.part, (body) => exactSolidsOfBody(project, body));
  if (solids.length === 0) return undefined;
  const part: StepPart = { id: "part:main", name: project.part.name || project.name, solids };
  return { source: "part", model: { name: project.name, unit, parts: [part], notes: [] } };
}

function assemblyPlan(project: WorkbenchProject, unit: StepUnit): StepExportPlan | undefined {
  const assembly = project.assembly;
  const parts: StepPart[] = [];
  const occurrences: StepOccurrence[] = [];
  for (const component of assembly?.components ?? []) {
    if (!component.visible) continue;
    const solid = solidOfComponent(component, assembly!);
    if (solid.kind === "tessellated" && solid.indices.length === 0) continue;
    const id = `part:component-${parts.length}`;
    parts.push({ id, name: component.name, solids: [solid] });
    occurrences.push({ id: `occurrence:${component.id}`, name: component.name, partId: id, placement: placementOfComponent(component) });
  }
  if (parts.length === 0) return undefined;
  return { source: "assembly", model: { name: project.name, unit, parts, assembly: { id: "assembly:project", name: assembly!.name, occurrences }, notes: [] } };
}

/**
 * The exact solids of one mesh body, one for each separate region it was built from, or the reason it has none. The
 * reasons are read by the person exporting, so each says what about the body stands in the way.
 */
export function exactSolidsOfBody(project: WorkbenchProject, body: GeneralSolidBody): { readonly solids: readonly StepSolid[] } | { readonly reason: string } {
  const history = designOf(project);
  const base = baseFeatureOf(history, body.id);
  if (base === undefined) return { reason: "no step of the timeline made it, so there are no surfaces to name" };
  const later = history.features.find((step) => isSolidFeature(step) && step !== base && step.bodyId === body.id && isFeatureActive(history, step.id));
  if (later !== undefined) return { reason: `the step "${later.name}" changes it afterwards, and that change is not rebuilt as exact faces` };
  const refusal = unsupportedStep(base);
  if (refusal !== undefined) return { reason: refusal };
  const sketchFeature = history.features.find((step): step is DesignSketchFeature => step.kind === "sketch" && step.id === base.sketchFeatureId);
  if (sketchFeature === undefined) return { reason: "the sketch it was built from is no longer in the timeline" };
  const sketch = sketchFeature.sketch;
  const profiles = detectSketchProfiles(sketch);
  const region = lostProfileRefs(profiles, base.profileIds).length > 0 ? undefined : resolveProfileRegion(profiles, base.profileIds, { includeIslands: true });
  if (region === undefined || !region.ok) return { reason: "its sketch no longer holds the profile it was built from" };

  const entities = new Map(sketch.entities.map((entity) => [entity.id, entity] as const));
  const solids: StepSolid[] = [];
  for (const [index, group] of region.value.groups.entries()) {
    const loops = exactRegionOf(group, entities);
    if ("reason" in loops) return { reason: loops.reason };
    const name = index === 0 ? body.name : `${body.name} (region ${index + 1})`;
    if (base.kind === "extrude") {
      const height = base.direction === "two-side" ? Math.abs(base.valueMm) + (base.secondValueMm ?? 0) : Math.abs(base.valueMm);
      const built = prismaticSolid({ name, plane: profilePlaneOf(sketchFeature, extrudeStartOffsetMm(base)), outer: loops.outer, holes: loops.holes, heightMm: height });
      if (!built.ok) return { reason: built.reason };
      solids.push(built.solid);
    } else {
      // The revolve is built from the positive side of the sketch Y axis, turning from sketch X towards the plane's normal.
      if (profileOutlineMm(group.outer.boundary).some(([x]) => x < -1e-6)) return { reason: "its profile is on the negative side of the axis or across it, which is not rebuilt as exact faces yet" };
      const span = revolveSpan(base);
      const built = revolvedSolid({ name, plane: profilePlaneOf(sketchFeature, 0), outer: loops.outer, holes: loops.holes, axisPointMm: [0, 0], axisDirection: [0, -1], startAngleDeg: span.startDeg, totalAngleDeg: span.totalDeg });
      if (!built.ok) return { reason: built.reason };
      solids.push(built.solid);
    }
  }
  if (!stepSolidsMatchMesh(solids, body)) return { reason: "the surfaces worked out from its history do not match the shape on screen, so the shape on screen was written" };
  return { solids };
}

/** Why the step that made a body cannot be written from its sketch, or undefined when it can. */
function unsupportedStep(base: DesignSolidFeature): string | undefined {
  if (base.kind !== "extrude" && base.kind !== "revolve") return `it was made by a ${base.kind.replace(/-/gu, " ")} step, which is not yet rebuilt as exact faces`;
  if (base.edge !== undefined) return `its ${base.edge.kind} is not rebuilt as exact faces`;
  if (base.extent !== undefined && base.extent !== "distance") return "its length is measured to other geometry, which is not rebuilt as exact faces";
  if (base.kind === "revolve" && base.thinWallMm !== undefined) return "a thin-wall revolve is not rebuilt as exact faces";
  const axis = base.revolveAxis;
  if (base.kind === "revolve" && axis !== undefined && !(axis.kind === "sketch-axis" && axis.axis === "y")) return "it turns about a chosen axis, which is not yet rebuilt as exact faces";
  return undefined;
}

/** The sketch's plane in the model, `startMm` along its normal from the sketch, where the builders and the body agree. */
function profilePlaneOf(sketchFeature: DesignSketchFeature, startMm: number): ProfilePlane {
  const sketch = sketchFeature.sketch;
  const plane = buildPlaneOf(sketch);
  const normal = NORMALS[plane];
  const offset = startMm + (sketch.planeOffsetMm ?? 0);
  // The same mapping of sketch X and Y that the solid builders use for each datum plane.
  const u: readonly [number, number, number] = plane === "yz" ? [0, 0, -1] : plane === "yz-zup" ? [0, 1, 0] : [1, 0, 0];
  const v: readonly [number, number, number] = plane === "xz" || plane === "yz-zup" ? [0, 0, 1] : [0, 1, 0];
  const origin: [number, number, number] = [normal[0] * offset, normal[1] * offset, normal[2] * offset];
  if (!isPlaced(sketch)) return { originMm: origin, uAxis: u, vAxis: v, normal };
  // A tilted or three-point sketch plane: the builders move the finished solid, so the frame is moved the same way.
  const tip = (direction: readonly [number, number, number]): [number, number, number] => [origin[0] + direction[0], origin[1] + direction[1], origin[2] + direction[2]];
  const moved = placePositions([...origin, ...tip(u), ...tip(v), ...tip(normal)], sketch);
  const from = (at: number): [number, number, number] => [moved[at]! - moved[0]!, moved[at + 1]! - moved[1]!, moved[at + 2]! - moved[2]!];
  return { originMm: [moved[0]!, moved[1]!, moved[2]!], uAxis: from(3), vAxis: from(6), normal: from(9) };
}

/** What the person is told once the file is written: how much of it is exact, and why the rest is not. */
export function describeStepExport(
  fileName: string,
  unit: StepUnit,
  written: { readonly exactBodies: readonly string[]; readonly tessellatedBodies: readonly { readonly name: string; readonly reason: string }[] }
): string {
  const count = (total: number): string => `${total} ${total === 1 ? "body is" : "bodies are"}`;
  const exact = written.exactBodies.length === 0 ? "No body in it is exact." : `${count(written.exactBodies.length)} written as exact surfaces.`;
  const tessellated = written.tessellatedBodies.length === 0
    ? ""
    : ` ${count(written.tessellatedBodies.length)} written as triangles, not surfaces: ${written.tessellatedBodies.map((body) => `${body.name} (${body.reason})`).join("; ")}.`;
  return `Exported ${fileName} in ${unit === "in" ? "inches" : "millimetres"}. ${exact}${tessellated} No file from this writer has yet been opened in another CAD system, so check it where you open it.`;
}
