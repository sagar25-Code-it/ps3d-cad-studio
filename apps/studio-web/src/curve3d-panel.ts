import type { Curve3D, Curve3DDefinition, Curve3DType, DesignSolidFeature, Vec3, WorkbenchProject } from "../../../packages/workbench-core/src/index.js";
import {
  closedLoop, CURVE3D_MAX_COORDINATE_MM, CURVE3D_MAX_POINTS, CURVE3D_MIN_POINTS, curve3dLengthMm, curve3dStrands, designOf, evaluateTextInDesign, isReferenceFeature, strandPolyline
} from "../../../packages/workbench-core/src/index.js";
import { principalPlaneNormal, snapToStep, type ViewportMeasurePoint, type ViewportPointHandle } from "../../../packages/viewport-three/src/index.js";

/**
 * The form behind the 3D path panel (see ui/Curve3DPanel.tsx): the rows of typed or picked points, what a click in the Part view adds,
 * how a dragged marker changes a row, and what the rows come to once their expressions are worked out. Everything here is pure (the
 * panel and the viewport only supply clicks and text), so it is tested without a window.
 *
 * A cell holds text: a number or an expression such as `reach * 2` or `Base.p2x + 5`. A cell that is not a plain number is recorded on the
 * timeline step as an expression for that point's field (`p2x`), so the path follows the parameters like any other step.
 */

export interface PathRow {
  readonly x: string;
  readonly y: string;
  readonly z: string;
  /** The plane the point moves in when its marker is dragged: the face it was picked on, or the grid plane (absent: the plane facing the camera). */
  readonly normal?: Vec3;
  /** True when the point was placed on the grid plane, so a drag snaps to the grid step. */
  readonly grid?: boolean;
}

export interface PathForm {
  readonly name: string;
  readonly type: Curve3DType;
  readonly closed: boolean;
  readonly rows: readonly PathRow[];
}

/** What a click in the Part view picks while the path panel is open. */
export type PathPickMode = "point" | "vertex" | "edge-end";

export const DEFAULT_GRID_STEP_MM = 5;
/** A step keeps at most this many expressions (validFeatureExpressions). */
export const PATH_MAX_EXPRESSIONS = 32;

const AXES = ["x", "y", "z"] as const;

export function blankPathForm(): PathForm {
  return { name: "", type: "polyline", closed: false, rows: [] };
}

const fmt = (value: number): string => String(Number(value.toFixed(4)));

export const rowOfPoint = (point: Vec3, extra: Pick<PathRow, "normal" | "grid"> = {}): PathRow => ({ x: fmt(point[0]), y: fmt(point[1]), z: fmt(point[2]), ...extra });

/** The form a 3D path step is edited with: its points as text, expressions where the step has them. */
export function pathFormOfStep(step: DesignSolidFeature): PathForm | undefined {
  if (!isReferenceFeature(step) || step.reference.kind !== "curve" || step.reference.definition.kind !== "path") return undefined;
  const definition = step.reference.definition;
  return {
    name: step.name,
    type: definition.type,
    closed: definition.closed,
    rows: definition.points.map((point, index): PathRow => ({
      x: step.expressions?.[`p${index + 1}x`] ?? fmt(point[0]),
      y: step.expressions?.[`p${index + 1}y`] ?? fmt(point[1]),
      z: step.expressions?.[`p${index + 1}z`] ?? fmt(point[2])
    }))
  };
}

export type CellValue = { readonly ok: true; readonly value: number; /** The text when it is an expression rather than a number. */ readonly expression?: string } | { readonly ok: false; readonly message: string };

/** A cell's number: plain text such as `12,5` or `-3`, or an expression over the design's parameters that gives a length. */
export function evaluateCell(project: WorkbenchProject, text: string): CellValue {
  const typed = text.trim();
  if (typed === "") return { ok: false, message: "enter a number or an expression" };
  const raw = typed.replace(/,(?=\d)(?!.*,)/u, ".");
  const plain = Number(raw);
  if (Number.isFinite(plain)) return { ok: true, value: plain };
  const evaluated = evaluateTextInDesign(designOf(project), typed);
  if (!evaluated.ok) return { ok: false, message: evaluated.message };
  const quantity = evaluated.quantity;
  if (quantity.angle !== 0 || (quantity.length !== 0 && quantity.length !== 1)) return { ok: false, message: "a coordinate needs a length" };
  return { ok: true, value: quantity.value, expression: typed };
}

export type PathEvaluation =
  | { readonly ok: true; readonly definition: Extract<Curve3DDefinition, { readonly kind: "path" }>; readonly expressions: Readonly<Record<string, string>>; readonly lengthMm: number }
  | { readonly ok: false; readonly message: string; /** The 1-based row at fault, when one is. */ readonly row?: number };

/** What the rows come to: the path definition with its expressions worked out, its length, or the first problem in words that say what to change. */
export function evaluatePathForm(project: WorkbenchProject, form: PathForm): PathEvaluation {
  if (form.rows.length < CURVE3D_MIN_POINTS) return { ok: false, message: `A path needs at least ${CURVE3D_MIN_POINTS} points; it has ${form.rows.length}. Click in the view or add a point.` };
  if (form.rows.length > CURVE3D_MAX_POINTS) return { ok: false, message: `A path holds at most ${CURVE3D_MAX_POINTS} points; it has ${form.rows.length}.` };
  if (form.closed && form.rows.length < 3) return { ok: false, message: "A closed path needs at least 3 points. Add a point or open the path." };
  const points: Vec3[] = [];
  const expressions: Record<string, string> = {};
  for (const [index, row] of form.rows.entries()) {
    const values: number[] = [];
    for (const [axis, text] of [row.x, row.y, row.z].entries()) {
      const cell = evaluateCell(project, text);
      const label = `Point ${index + 1} ${AXES[axis]!.toUpperCase()}`;
      if (!cell.ok) return { ok: false, message: `${label}: ${cell.message}.`, row: index + 1 };
      if (Math.abs(cell.value) > CURVE3D_MAX_COORDINATE_MM) return { ok: false, message: `${label} must be within ${CURVE3D_MAX_COORDINATE_MM} mm of the origin.`, row: index + 1 };
      values.push(cell.value);
      if (cell.expression !== undefined) expressions[`p${index + 1}${AXES[axis]}`] = cell.expression;
    }
    points.push([values[0]!, values[1]!, values[2]!]);
  }
  if (Object.keys(expressions).length > PATH_MAX_EXPRESSIONS) return { ok: false, message: `At most ${PATH_MAX_EXPRESSIONS} values of a path can be expressions; type numbers for the rest.` };
  const definition = { kind: "path" as const, type: form.type, closed: form.closed, points };
  return { ok: true, definition, expressions, lengthMm: curve3dLengthMm(definition) };
}

/** The path as the part holds it, ready for the add-curve3d operation. */
export function newPathCurve(id: string, name: string, evaluation: Extract<PathEvaluation, { readonly ok: true }>): Curve3D {
  return { id, name, visible: true, definition: evaluation.definition };
}

/** The edited step: its new points, type and closed flag, its name, and the expressions the form holds (none when every cell is a number). */
export function editedPathStep(step: DesignSolidFeature, name: string, evaluation: Extract<PathEvaluation, { readonly ok: true }>): DesignSolidFeature {
  const { expressions: _previous, ...plain } = step;
  void _previous;
  const edited: DesignSolidFeature = { ...plain, name, reference: { kind: "curve", definition: evaluation.definition } };
  return Object.keys(evaluation.expressions).length === 0 ? edited : { ...edited, expressions: evaluation.expressions };
}

/** The path as the line segments the view draws while the panel is open: the sampled spline or the polyline, a closed path back to its start. */
export function pathPreviewSegments(definition: Curve3DDefinition): readonly (readonly [Vec3, Vec3])[] {
  const segments: (readonly [Vec3, Vec3])[] = [];
  for (const strand of curve3dStrands(definition)) {
    const line = closedLoop(strand);
    for (let index = 1; index < line.length; index += 1) segments.push([line[index - 1]!, line[index]!]);
  }
  return segments;
}

/** The polyline of a path, for tests and for bounds. */
export function pathPolyline(definition: Curve3DDefinition): readonly Vec3[] {
  return curve3dStrands(definition).flatMap((strand) => strandPolyline(strand));
}

// ---------------------------------------------------------------------------------------------
// Clicks and drags
// ---------------------------------------------------------------------------------------------

export interface PickSettings {
  readonly mode: PathPickMode;
  readonly snap: boolean;
  readonly gridStepMm: number;
  /** The axis plane that faces the camera: a point with no plane of its own moves in it. */
  readonly viewNormal: Vec3;
}

/** The plane a row's marker moves in: its own, or the axis plane facing the camera. */
export function rowPlaneNormal(row: PathRow, viewNormal: Vec3): Vec3 {
  return row.normal ?? viewNormal;
}

export function viewNormalOf(azimuthDeg: number, elevationDeg: number): Vec3 {
  return principalPlaneNormal(azimuthDeg, elevationDeg);
}

const nearestEnd = (segments: readonly { readonly a: readonly number[]; readonly b: readonly number[] }[], near: Vec3): Vec3 | undefined => {
  const first = segments[0];
  const last = segments[segments.length - 1];
  if (first === undefined || last === undefined) return undefined;
  const ends: Vec3[] = [[first.a[0]!, first.a[1]!, first.a[2]!], [last.b[0]!, last.b[1]!, last.b[2]!]];
  const distance = (end: Vec3): number => Math.hypot(end[0] - near[0], end[1] - near[1], end[2] - near[2]);
  return distance(ends[0]!) <= distance(ends[1]!) ? ends[0]! : ends[1]!;
};

/** What a click in the Part view adds as a row, or undefined when the click did not find what the pick mode asks for (said in `reason`). */
export function rowFromPick(pick: ViewportMeasurePoint, settings: PickSettings): { readonly row: PathRow; readonly where: string } | { readonly row?: undefined; readonly reason: string } {
  if (settings.mode === "vertex") {
    const corner = pick.vertexTarget;
    if (corner === undefined || corner.kind !== "vertex") return { reason: "No corner under the pointer. Click close to a corner of a solid, or switch the pick to a point." };
    return { row: rowOfPoint(corner.pointMm), where: "a corner" };
  }
  if (settings.mode === "edge-end") {
    const edge = pick.edgeTarget;
    const end = edge === undefined || edge.kind !== "edge" ? undefined : nearestEnd(edge.segments, pick.pointMm);
    if (end === undefined) return { reason: "No edge under the pointer. Click close to an edge of a solid, or switch the pick to a point." };
    return { row: rowOfPoint(end), where: "an edge end" };
  }
  if (pick.onGrid === true) {
    const normal = (pick.normalMm ?? settings.viewNormal) as Vec3;
    const snapped = [0, 1, 2].map((axis) => Math.abs(normal[axis]!) > 0.5 || !settings.snap ? pick.pointMm[axis]! : snapToStep(pick.pointMm[axis]!, settings.gridStepMm));
    // The coordinate along the plane's normal is the plane's own offset (the anchor's level), not a click position.
    return { row: rowOfPoint([snapped[0]!, snapped[1]!, snapped[2]!], { normal, grid: true }), where: settings.snap ? `the grid (snapped to ${fmt(settings.gridStepMm)} mm)` : "the grid plane" };
  }
  const normal = pick.normalMm === undefined ? undefined : pick.normalMm as Vec3;
  return { row: rowOfPoint(pick.pointMm as Vec3, normal === undefined ? {} : { normal }), where: "a face" };
}

/** The point the grid plane passes through for the next click: the last point of the path, so a path keeps to one level until the view changes. */
export function gridAnchor(project: WorkbenchProject, form: PathForm): Vec3 {
  const last = form.rows[form.rows.length - 1];
  if (last === undefined) return [0, 0, 0];
  const values = [last.x, last.y, last.z].map((text) => { const cell = evaluateCell(project, text); return cell.ok ? cell.value : 0; });
  return [values[0]!, values[1]!, values[2]!];
}

/** The row after its marker was dragged to `pointMm`: only the coordinates that moved are replaced (an expression stays on one that did not). */
export function rowAfterDrag(row: PathRow, was: Vec3, pointMm: Vec3, settings: Pick<PickSettings, "snap" | "gridStepMm" | "viewNormal">): PathRow {
  const normal = rowPlaneNormal(row, settings.viewNormal);
  const texts = [row.x, row.y, row.z];
  const next = [0, 1, 2].map((axis): string => {
    let value = pointMm[axis]!;
    // A grid point snaps in its plane; the coordinate along the normal is the plane's own offset and stays as it was.
    if (row.grid === true && settings.snap && Math.abs(normal[axis]!) <= 0.5) value = snapToStep(value, settings.gridStepMm);
    return Math.abs(value - was[axis]!) < 1e-6 ? texts[axis]! : fmt(value);
  });
  return { ...row, x: next[0]!, y: next[1]!, z: next[2]! };
}

/** The markers of the rows (rows that do not evaluate have none). The id of a marker is its row's index. */
export function pathHandles(project: WorkbenchProject, form: PathForm, viewNormal: Vec3): readonly ViewportPointHandle[] {
  const handles: ViewportPointHandle[] = [];
  form.rows.forEach((row, index) => {
    const cells = [row.x, row.y, row.z].map((text) => evaluateCell(project, text));
    if (cells.some((cell) => !cell.ok)) return;
    const values = cells.map((cell) => (cell as { readonly value: number }).value);
    handles.push({ id: index, pointMm: [values[0]!, values[1]!, values[2]!], planeNormalMm: rowPlaneNormal(row, viewNormal) });
  });
  return handles;
}

/** A new row after the last one (a copy of it moved 10 mm along X), for the Add point button. */
export function nextRow(project: WorkbenchProject, rows: readonly PathRow[]): PathRow {
  const last = rows[rows.length - 1];
  if (last === undefined) return { x: "0", y: "0", z: "0" };
  const x = evaluateCell(project, last.x);
  return { x: x.ok ? fmt(x.value + 10) : "0", y: last.y, z: last.z, ...(last.normal === undefined ? {} : { normal: last.normal }) };
}

/** A short line for the status area: the number of points and the length, or the first problem. */
export function pathStatusText(evaluation: PathEvaluation, rows: number): string {
  return evaluation.ok ? `${rows} points, ${Number(evaluation.lengthMm.toFixed(3))} mm long` : evaluation.message;
}
