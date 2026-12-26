import { closedLoop, curve3dStrands, strandPolyline, type Curve3D, type Vec3 } from "../../workbench-core/src/index.js";
import type { PreviewPrimitive } from "./types.js";

/** A typed or picked 3D path is drawn in amber and a projection in violet, so neither is taken for a sketch (grey, blue) or a construction axis (cyan). */
export const CURVE3D_PATH_COLOR = "#ff9f1c";
export const CURVE3D_PROJECTION_COLOR = "#c77dff";

/** The Part view's lines for a 3D curve (one per strand) and the points that bound them. */
export function curve3dPrimitives(curve: Curve3D): { readonly primitives: readonly PreviewPrimitive[]; readonly bounds: readonly Vec3[] } {
  const primitives: PreviewPrimitive[] = [];
  const bounds: Vec3[] = [];
  curve3dStrands(curve.definition).forEach((strand, index) => {
    const line = closedLoop(strand);
    if (line.length < 2) return;
    bounds.push(...strandPolyline(strand));
    primitives.push({
      id: `${curve.id}:strand-${index + 1}`,
      name: `${curve.name} · 3D curve`,
      color: curve.definition.kind === "path" ? CURVE3D_PATH_COLOR : CURVE3D_PROJECTION_COLOR,
      opacity: 1,
      selectable: false,
      kind: "line",
      pointsMm: line.flatMap((point) => [point[0], point[1], point[2]]),
      dashed: false
    });
  });
  return { primitives, bounds };
}
