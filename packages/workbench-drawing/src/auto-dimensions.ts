import type { Vec2, Vec3 } from "../../workbench-core/src/index.js";
import { centreMarkPrimitives, linearDimensionPrimitives, radialDimensionPrimitives } from "./annotations.js";
import type { CircularFeature } from "./circular-features.js";
import type { HlrMesh } from "./hlr.js";
import type { DrawingViewContent, ViewPlacementResult } from "./sheet.js";
import { lineTo, type SheetPrimitive } from "./sheet-geometry.js";
import { cross3, dot3, projectPoint, subtract, type ViewFrame } from "./view-frame.js";

/**
 * The dimensions a drawing carries without being asked: the three overall sizes of the model and the diameters of its
 * holes and bosses.
 *
 * Everything here is produced in SHEET millimetres, after the views have been arranged, because a dimension's text must
 * stay the same size whatever the view scale is. The values are measured from the model and not from the drawn lines, so a
 * view at 1:5 prints the same numbers as a view at 2:1. Each size is given once, on one view, as drafting practice asks.
 */

export type LengthFormatter = (valueMm: number) => string;

/** A view with the frame it was projected through and the place it was given on the sheet. */
export interface PlacedView {
  readonly view: DrawingViewContent;
  readonly frame: ViewFrame;
  readonly placement: ViewPlacementResult;
}

export type OverallAxis = "width" | "height" | "depth";

export interface OverallDimension {
  readonly viewId: string;
  readonly axis: OverallAxis;
  readonly valueMm: number;
  readonly text: string;
}

export interface OverallDimensionResult {
  readonly primitives: readonly SheetPrimitive[];
  readonly dimensions: readonly OverallDimension[];
  readonly notes: readonly string[];
}

const DIMENSION_OFFSET_MM = 8;

function sheetPoint(placed: PlacedView, point: Vec2): Vec2 {
  const scale = placed.view.scale > 0 ? placed.view.scale : 1;
  return [placed.placement.originMm[0] + point[0] * scale, placed.placement.originMm[1] + point[1] * scale];
}

function modelPointOnSheet(placed: PlacedView, pointMm: Vec3): Vec2 {
  const projected = projectPoint(placed.frame, pointMm);
  return sheetPoint(placed, [projected.u, projected.v]);
}

function parallel(a: Vec3, b: Vec3): boolean {
  return Math.abs(dot3(a, b)) > 0.999;
}

/** The size of the model along one direction. */
export function extentAlong(meshes: readonly HlrMesh[], direction: Vec3): number {
  let min = Infinity;
  let max = -Infinity;
  for (const mesh of meshes) {
    for (const index of mesh.indices) {
      const value = (mesh.positionsMm[index * 3] ?? 0) * direction[0] + (mesh.positionsMm[index * 3 + 1] ?? 0) * direction[1] + (mesh.positionsMm[index * 3 + 2] ?? 0) * direction[2];
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  return max >= min ? max - min : 0;
}

/**
 * Width and height on the base view, and depth on the first other view that shows it. `views` must hold the base view
 * first and then only views that show the whole model (not sections, details or pictorial views).
 */
export function overallDimensions(meshes: readonly HlrMesh[], views: readonly PlacedView[], format: LengthFormatter): OverallDimensionResult {
  const base = views[0];
  const primitives: SheetPrimitive[] = [];
  const dimensions: OverallDimension[] = [];
  const notes: string[] = [];
  if (base === undefined) return { primitives, dimensions, notes };

  const add = (placed: PlacedView, axis: OverallAxis, direction: Vec3): boolean => {
    const horizontal = parallel(placed.frame.right, direction);
    if (!horizontal && !parallel(placed.frame.up, direction)) return false;
    const valueMm = extentAlong(meshes, direction);
    if (!(valueMm > 1e-6)) return false;
    const { min, max } = placed.placement.boundsMm;
    const text = format(valueMm);
    primitives.push(...linearDimensionPrimitives(horizontal
      ? { fromMm: [min[0], max[1]], toMm: [max[0], max[1]], offsetMm: DIMENSION_OFFSET_MM, text, direction: "horizontal" }
      : { fromMm: [min[0], min[1]], toMm: [min[0], max[1]], offsetMm: DIMENSION_OFFSET_MM, text, direction: "vertical" }));
    dimensions.push({ viewId: placed.view.id, axis, valueMm, text });
    return true;
  };

  add(base, "width", base.frame.right);
  add(base, "height", base.frame.up);
  const shown = views.slice(1).some((placed) => add(placed, "depth", base.frame.towardViewer));
  if (!shown) notes.push("The depth is not dimensioned, because no view on this sheet shows it. Add a top or a side view.");
  return { primitives, dimensions, notes };
}

export interface DiameterCallout {
  readonly viewId: string;
  /** How many holes or bosses of this size the callout covers. */
  readonly count: number;
  readonly diameterMm: number;
  readonly internal: boolean;
  /** What is printed beside the diameter symbol, such as "4X 6". */
  readonly text: string;
  /** Where the value starts on the sheet, so a tolerance frame or datum for the hole can hang under it. */
  readonly textAtMm: Vec2;
}

export interface DiameterCalloutResult {
  readonly primitives: readonly SheetPrimitive[];
  readonly callouts: readonly DiameterCallout[];
  readonly notes: readonly string[];
}

function sameAxisLine(a: CircularFeature, b: CircularFeature): boolean {
  if (!parallel(a.axis, b.axis)) return false;
  const across = cross3(subtract(b.centreMm, a.centreMm), a.axis);
  return Math.hypot(across[0], across[1], across[2]) < 0.05;
}

/**
 * A chamfered or stepped boss has a smaller rim on the same axis, which would call out the same boss twice; only the
 * largest outside diameter on an axis is given. Every inside diameter is kept, because a counterbore needs both.
 */
function calledOut(features: readonly CircularFeature[]): readonly CircularFeature[] {
  return features.filter((feature) => feature.internal
    || !features.some((other) => other !== feature && !other.internal && other.meshId === feature.meshId && other.radiusMm > feature.radiusMm && sameAxisLine(feature, other)));
}

export interface CalloutOptions {
  /** Room to leave under a callout for what will hang from it. */
  readonly roomBelowMm?: (diameterMm: number, internal: boolean) => number;
}

/**
 * Centre marks, centre lines and diameter callouts. A diameter is called out on the first view that looks straight down its
 * axis; views seen from the side get a centre line along the axis instead.
 */
export function diameterCallouts(features: readonly CircularFeature[], views: readonly PlacedView[], format: LengthFormatter, options: CalloutOptions = {}): DiameterCalloutResult {
  const primitives: SheetPrimitive[] = [];
  const callouts: DiameterCallout[] = [];
  const notes: string[] = [];
  const wanted = calledOut(features);

  interface Group { readonly placed: PlacedView; readonly members: CircularFeature[] }
  const groups = new Map<string, Group>();
  const unseen: CircularFeature[] = [];
  for (const feature of wanted) {
    const placed = views.find((candidate) => parallel(candidate.frame.towardViewer, feature.axis));
    if (placed === undefined) { unseen.push(feature); continue; }
    const key = `${placed.view.id}|${feature.internal ? "in" : "out"}|${feature.radiusMm.toFixed(2)}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { placed, members: [feature] });
    else group.members.push(feature);
  }
  if (unseen.length > 0) {
    notes.push(`${unseen.length} round feature${unseen.length === 1 ? " has" : "s have"} no diameter callout, because no view on this sheet looks along ${unseen.length === 1 ? "its" : "their"} axis. Add a view that does, or an auxiliary view of the face.`);
  }

  for (const placed of views) {
    const radiusAt = new Map<string, { readonly centre: Vec2; radius: number }>();
    const here = [...groups.values()].filter((group) => group.placed === placed);
    const scale = placed.view.scale > 0 ? placed.view.scale : 1;
    for (const group of here) {
      for (const member of group.members) {
        const centre = modelPointOnSheet(placed, member.centreMm);
        const key = `${centre[0].toFixed(2)},${centre[1].toFixed(2)}`;
        const mark = radiusAt.get(key);
        if (mark === undefined) radiusAt.set(key, { centre, radius: member.radiusMm * scale });
        else mark.radius = Math.max(mark.radius, member.radiusMm * scale);
      }
    }
    for (const mark of radiusAt.values()) primitives.push(...centreMarkPrimitives(mark.centre, mark.radius));

    // The leader starts at the upper right circle of each size, and the values are stacked to the right of the view.
    const leaders = here.map((group) => {
      const points = group.members.map((member) => modelPointOnSheet(placed, member.centreMm));
      const centre = points.reduce((best, point) => point[0] + point[1] > best[0] + best[1] ? point : best, points[0]!);
      return { group, centre };
    }).sort((a, b) => a.centre[1] - b.centre[1] || a.group.members[0]!.radiusMm - b.group.members[0]!.radiusMm);
    let previousY = -Infinity;
    for (const leader of leaders) {
      const member = leader.group.members[0]!;
      const diameterMm = member.radiusMm * 2;
      const count = leader.group.members.length;
      const y = Math.max(leader.centre[1] + 5, previousY + 8 + (options.roomBelowMm?.(diameterMm, member.internal) ?? 0));
      previousY = y;
      const textAt: Vec2 = [placed.placement.boundsMm.max[0] + 6, y];
      const value = format(diameterMm);
      primitives.push(...radialDimensionPrimitives({
        centreMm: leader.centre,
        radiusMm: member.radiusMm * scale,
        textAtMm: textAt,
        text: value,
        kind: "diameter",
        ...(count > 1 ? { prefix: `${count}X` } : {})
      }));
      callouts.push({ viewId: placed.view.id, count, diameterMm, internal: member.internal, text: count > 1 ? `${count}X ${value}` : value, textAtMm: textAt });
    }
  }

  for (const placed of views) {
    for (const feature of wanted) {
      if (Math.abs(dot3(placed.frame.towardViewer, feature.axis)) > 0.001 || feature.rimCentresMm.length < 2) continue;
      const along = feature.rimCentresMm.map((point) => dot3(point, feature.axis));
      const low = feature.rimCentresMm[along.indexOf(Math.min(...along))]!;
      const high = feature.rimCentresMm[along.indexOf(Math.max(...along))]!;
      const a = modelPointOnSheet(placed, low);
      const b = modelPointOnSheet(placed, high);
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.1) continue;
      const unit: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      primitives.push(lineTo([a[0] - unit[0] * 2.5, a[1] - unit[1] * 2.5], [b[0] + unit[0] * 2.5, b[1] + unit[1] * 2.5], "centre"));
    }
  }
  return { primitives, callouts, notes };
}
