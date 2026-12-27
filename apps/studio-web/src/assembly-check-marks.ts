/**
 * What the last clash and clearance found, drawn over the assembly: a cross at each contact point, and the line
 * across the measured gap.
 */

import type { PreviewPrimitive, PreviewScene } from "../../../packages/workbench-geometry/src/types.js";
import type { Vec3 } from "../../../packages/workbench-core/src/index.js";
import type { AssemblyClashState, AssemblyClearanceState } from "./workspaces/AssemblyInspector.js";

const CLASH_COLOR = "#e0313f";
const TOUCH_COLOR = "#e0a11f";
const GAP_COLOR = "#1f8fe0";

type LinePrimitive = Extract<PreviewPrimitive, { readonly kind: "line" }>;

function line(id: string, name: string, color: string, radiusMm: number, pointsMm: readonly number[]): LinePrimitive {
  // On top: a contact point lies inside or between the parts, where the parts themselves would hide its mark.
  return { id, name, color, opacity: 1, selectable: false, kind: "line", pointsMm, dashed: false, radiusMm, onTop: true };
}

/** Three short strokes through a point, one along each axis. */
function cross(id: string, name: string, color: string, atMm: Vec3, armMm: number): PreviewPrimitive {
  const segmentsMm = [0, 1, 2].flatMap((axis) => [-armMm, armMm].flatMap((offset) => atMm.map((value, index) => index === axis ? value + offset : value)));
  return { ...line(id, name, color, armMm / 10, segmentsMm), segmentsMm };
}

/** The scene with the marks of any result taken at this revision; the scene itself when there is nothing to mark. */
export function withAssemblyCheckMarks(
  scene: PreviewScene,
  clash: AssemblyClashState | undefined,
  clearance: AssemblyClearanceState | undefined,
  revision: number
): PreviewScene {
  const armMm = Math.min(200, Math.max(4, Math.max(0, ...scene.boundsMm.size.filter(Number.isFinite)) * 0.012));
  const marks: PreviewPrimitive[] = [];
  if (clash !== undefined && clash.revision === revision) {
    // Past a few dozen crosses the view is all marks and no model; the panel still lists every pair.
    clash.report.pairs.slice(0, 40).forEach((pair, index) => {
      marks.push(cross(`check:clash-${index}`, `${pair.state === "interfering" ? "Clash" : "Touch"}: ${pair.componentNames.join(" / ")}`, pair.state === "interfering" ? CLASH_COLOR : TOUCH_COLOR, pair.contactPointMm, armMm));
    });
  }
  if (clearance !== undefined && clearance.revision === revision) {
    const { firstPointMm, secondPointMm, componentNames } = clearance.measurement;
    const name = `Clearance: ${componentNames.join(" / ")}`;
    marks.push(line("check:gap", name, GAP_COLOR, armMm / 12, [...firstPointMm, ...secondPointMm]));
    marks.push(cross("check:gap-first", name, GAP_COLOR, firstPointMm, armMm), cross("check:gap-second", name, GAP_COLOR, secondPointMm, armMm));
  }
  return marks.length === 0 ? scene : { ...scene, primitives: [...scene.primitives, ...marks] };
}
