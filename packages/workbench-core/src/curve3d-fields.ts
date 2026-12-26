import type { BindableField } from "./feature-bindings.js";
import { CURVE3D_MAX_COORDINATE_MM, CURVE3D_MAX_POINTS, CURVE3D_MAX_TOLERANCE_MM, CURVE3D_MIN_TOLERANCE_MM, type Curve3DDefinition } from "./curve3d.js";
import type { DesignSolidFeature, Vec3 } from "./types.js";

/**
 * The numbers of a 3D curve step that an expression can drive: the three coordinates of each point of a typed path (`Path1.p2x`, the
 * second point's X) and the simplification tolerance of a projection (`Projection1.tolerance`). They are the fields the curve panel
 * shows, so one name means one thing in the panel, in an expression and in a saved project. A step keeps at most 32 expressions.
 */

const definitionOf = (feature: DesignSolidFeature): Curve3DDefinition | undefined => feature.reference?.kind === "curve" ? feature.reference.definition : undefined;

const AXES = ["x", "y", "z"] as const;

function pointField(index: number, axis: 0 | 1 | 2): BindableField {
  return {
    id: `p${index + 1}${AXES[axis]}`, label: `Point ${index + 1} ${AXES[axis].toUpperCase()}`, dimension: "length", min: -CURVE3D_MAX_COORDINATE_MM, max: CURVE3D_MAX_COORDINATE_MM,
    applies: (feature) => { const definition = definitionOf(feature); return definition?.kind === "path" && index < definition.points.length; },
    read: (feature) => { const definition = definitionOf(feature); return definition?.kind === "path" ? definition.points[index]?.[axis] : undefined; },
    write: (feature, value) => {
      const definition = definitionOf(feature);
      if (definition?.kind !== "path" || index >= definition.points.length) return feature;
      const points = definition.points.map((point, at): Vec3 => at === index ? [axis === 0 ? value : point[0], axis === 1 ? value : point[1], axis === 2 ? value : point[2]] : point);
      return { ...feature, reference: { kind: "curve", definition: { ...definition, points } } };
    }
  };
}

const TOLERANCE: BindableField = {
  id: "tolerance", label: "Simplification tolerance", dimension: "length", min: CURVE3D_MIN_TOLERANCE_MM, max: CURVE3D_MAX_TOLERANCE_MM,
  applies: (feature) => definitionOf(feature)?.kind === "projection",
  read: (feature) => { const definition = definitionOf(feature); return definition?.kind === "projection" ? definition.projection.toleranceMm : undefined; },
  write: (feature, value) => {
    const definition = definitionOf(feature);
    return definition?.kind === "projection" ? { ...feature, reference: { kind: "curve", definition: { ...definition, projection: { ...definition.projection, toleranceMm: value } } } } : feature;
  }
};

export const CURVE3D_FIELDS: readonly BindableField[] = [
  ...Array.from({ length: CURVE3D_MAX_POINTS }, (_, index) => ([0, 1, 2] as const).map((axis) => pointField(index, axis))).flat(),
  TOLERANCE
];
