import type { Vec2, Vec3 } from "../../workbench-core/src/index.js";

/**
 * View frames for 2D production drawings.
 *
 * A drawing view is an orthographic projection of the model onto a plane. The frame below names that projection with three
 * orthonormal directions: `towardViewer` (the direction a ray travels from the model to the eye, so depth grows toward the
 * viewer), `right` (what maps to +u, rightwards on the sheet) and `up` (what maps to +v, upwards on the sheet). The three are
 * kept right-handed with `right x up = towardViewer`, which is what makes the projected image read the right way round rather
 * than mirrored.
 *
 * The world is Z-up, matching the sketch-plane convention: X runs right, Y runs away from the front of the part, Z runs up.
 * The front view therefore looks along -Y.
 *
 * First- and third-angle layouts differ only in WHERE a view is placed, never in what it shows: a right-side view shows the
 * right side under both standards, but third angle places it right of the base view and first angle places it left. That
 * split is kept here (`frameForSide` says what a view shows, `placementForSide` says where it goes) so a sheet can switch
 * standard without regenerating any projection.
 */

export type OrthographicSide = "front" | "rear" | "top" | "bottom" | "left" | "right";
export type PictorialSide = "iso-front-top-right" | "iso-front-top-left" | "iso-rear-top-right";
export type ViewSide = OrthographicSide | PictorialSide;
export type ProjectionStandard = "first-angle" | "third-angle";

/** Where a projected view sits relative to its base view on the sheet. */
export type SheetPlacement = "base" | "above" | "below" | "left" | "right" | "second-right" | "second-left";

export interface ViewFrame {
  /** The model point that maps to view coordinate (0, 0). */
  readonly originMm: Vec3;
  /** Unit direction from the model toward the eye. Projected depth grows toward the viewer. */
  readonly towardViewer: Vec3;
  /** Unit direction that maps to +u (rightwards on the sheet). */
  readonly right: Vec3;
  /** Unit direction that maps to +v (upwards on the sheet). */
  readonly up: Vec3;
}

/** A model point in view coordinates: millimetres on the view plane plus the depth that decides what hides what. */
export interface ProjectedPoint {
  readonly u: number;
  readonly v: number;
  readonly depth: number;
}

const ORIGIN: Vec3 = [0, 0, 0];

export function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** The unit vector along `a`, or undefined when `a` is too short to have a direction. */
export function unit3(a: Vec3): Vec3 | undefined {
  const length = Math.hypot(a[0], a[1], a[2]);
  return length < 1e-12 ? undefined : [a[0] / length, a[1] / length, a[2] / length];
}

/** The six orthographic sides, as `towardViewer` / `right` / `up` triples in the Z-up world. */
const ORTHOGRAPHIC_AXES: Readonly<Record<OrthographicSide, { readonly towardViewer: Vec3; readonly right: Vec3; readonly up: Vec3 }>> = {
  front: { towardViewer: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] },
  rear: { towardViewer: [0, 1, 0], right: [-1, 0, 0], up: [0, 0, 1] },
  top: { towardViewer: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
  bottom: { towardViewer: [0, 0, -1], right: [1, 0, 0], up: [0, -1, 0] },
  left: { towardViewer: [-1, 0, 0], right: [0, -1, 0], up: [0, 0, 1] },
  right: { towardViewer: [1, 0, 0], right: [0, 1, 0], up: [0, 0, 1] }
};

const PICTORIAL_DIRECTIONS: Readonly<Record<PictorialSide, Vec3>> = {
  "iso-front-top-right": [1, -1, 1],
  "iso-front-top-left": [-1, -1, 1],
  "iso-rear-top-right": [1, 1, 1]
};

/**
 * The frame of a named view, centred on `originMm`.
 *
 * The isometric frames keep world +Z pointing as near straight up the sheet as the direction allows, which is what makes a
 * pictorial view read as a standing part rather than a tilted one.
 */
export function frameForSide(side: ViewSide, originMm: Vec3 = ORIGIN): ViewFrame {
  const axes = ORTHOGRAPHIC_AXES[side as OrthographicSide];
  if (axes !== undefined) return { originMm, towardViewer: axes.towardViewer, right: axes.right, up: axes.up };
  const direction = unit3(PICTORIAL_DIRECTIONS[side as PictorialSide]) ?? [0, -1, 0];
  return frameLookingAlong(direction, originMm);
}

/**
 * A frame that looks along `towardViewer`, with world +Z as near up the sheet as possible. When the direction is itself
 * vertical there is no "up" to keep, so world +Y takes that job (the behaviour of a top or bottom view).
 */
export function frameLookingAlong(towardViewer: Vec3, originMm: Vec3 = ORIGIN): ViewFrame {
  const direction = unit3(towardViewer) ?? [0, -1, 0];
  const reference: Vec3 = Math.abs(dot3(direction, [0, 0, 1])) > 0.999 ? [0, 1, 0] : [0, 0, 1];
  const up = unit3(subtract(reference, scale3(direction, dot3(reference, direction)))) ?? [0, 0, 1];
  const right = cross3(up, direction);
  return { originMm, towardViewer: direction, right, up };
}

/**
 * The frame of an auxiliary view taken normal to a face: the eye sits on the face's outward normal, so the face appears in
 * true shape. `upHintMm` picks which way the face turns on the sheet; it is projected onto the view plane, and a hint that
 * is parallel to the normal (so it says nothing about rotation) falls back to the world-up rule.
 */
export function auxiliaryFrame(faceNormalMm: Vec3, originMm: Vec3 = ORIGIN, upHintMm?: Vec3): ViewFrame {
  const direction = unit3(faceNormalMm);
  if (direction === undefined) return frameForSide("front", originMm);
  if (upHintMm === undefined) return frameLookingAlong(direction, originMm);
  const projected = subtract(upHintMm, scale3(direction, dot3(upHintMm, direction)));
  const up = unit3(projected);
  if (up === undefined) return frameLookingAlong(direction, originMm);
  return { originMm, towardViewer: direction, right: cross3(up, direction), up };
}

export function scale3(a: Vec3, factor: number): Vec3 {
  return [a[0] * factor, a[1] * factor, a[2] * factor];
}

/** Projects a model point into the frame's view coordinates, in millimetres at 1:1. */
export function projectPoint(frame: ViewFrame, pointMm: Vec3): ProjectedPoint {
  const relative = subtract(pointMm, frame.originMm);
  return { u: dot3(relative, frame.right), v: dot3(relative, frame.up), depth: dot3(relative, frame.towardViewer) };
}

/** Takes a view coordinate back to the model point on the view plane through the frame origin. */
export function unprojectPoint(frame: ViewFrame, point: Vec2): Vec3 {
  const u = scale3(frame.right, point[0]);
  const v = scale3(frame.up, point[1]);
  return [frame.originMm[0] + u[0] + v[0], frame.originMm[1] + u[1] + v[1], frame.originMm[2] + u[2] + v[2]];
}

/**
 * Where a side's view belongs relative to the base front view.
 *
 * Third angle (ASME default) places each view on the side of the base it is seen from; first angle (ISO default) places it on
 * the opposite side, because the part is imagined projected through to a plane behind it. The rear view has no single
 * convention: it is placed beyond the left or right view, on the side that keeps it aligned with the base.
 */
export function placementForSide(side: ViewSide, standard: ProjectionStandard): SheetPlacement {
  if (side === "front") return "base";
  const third = standard === "third-angle";
  switch (side) {
    case "top": return third ? "above" : "below";
    case "bottom": return third ? "below" : "above";
    case "right": return third ? "right" : "left";
    case "left": return third ? "left" : "right";
    case "rear": return third ? "second-right" : "second-left";
    default: return "base";
  }
}

/** The side a placement holds, the inverse of `placementForSide`. A pictorial view never has a placement of its own. */
export function sideForPlacement(placement: SheetPlacement, standard: ProjectionStandard): OrthographicSide | undefined {
  const sides: readonly OrthographicSide[] = ["front", "rear", "top", "bottom", "left", "right"];
  return sides.find((side) => placementForSide(side, standard) === placement);
}

/** Whether a placement keeps the base view's height (a horizontal row) or its width (a vertical column). */
export function placementAxis(placement: SheetPlacement): "horizontal" | "vertical" | "none" {
  if (placement === "left" || placement === "right" || placement === "second-left" || placement === "second-right") return "horizontal";
  if (placement === "above" || placement === "below") return "vertical";
  return "none";
}

/** How many view slots a placement sits from the base, with the sign saying which way (+1 right or up). */
export function placementStep(placement: SheetPlacement): number {
  switch (placement) {
    case "right": return 1;
    case "second-right": return 2;
    case "left": return -1;
    case "second-left": return -2;
    case "above": return 1;
    case "below": return -1;
    default: return 0;
  }
}
