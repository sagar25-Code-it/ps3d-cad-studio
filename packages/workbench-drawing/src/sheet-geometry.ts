import type { Vec2 } from "../../workbench-core/src/index.js";

/**
 * One geometry model for a drawing sheet, which SVG, PDF and DXF all write out.
 *
 * Everything on a sheet is reduced to a handful of primitives in sheet millimetres, with the origin at the bottom-left
 * corner and +y upwards, the way a drafting sheet is measured. Each primitive carries a ROLE rather than a colour or a
 * width: "visible", "hidden", "centre" and so on. The role is what the standards talk about, and each writer turns a role
 * into whatever it needs (a stroke width and a dash array in SVG and PDF, a layer and a line type in DXF), so the three
 * exports cannot drift apart.
 *
 * Line widths follow the ISO 128 two-to-one rule with a 0.5 mm wide line group: thick lines are 0.5 mm, thin lines 0.25 mm.
 * Dash lengths are the ISO 128 patterns in millimetres, which is why they are stated in millimetres here and not in
 * multiples of the stroke width.
 */

export type LineRole =
  | "visible"
  | "hidden"
  | "centre"
  | "phantom"
  | "cut-outline"
  | "hatch"
  | "thin"
  | "dimension"
  | "annotation"
  | "frame"
  | "cutting-plane"
  | "break"
  | "construction";

export interface LineStyle {
  readonly widthMm: number;
  /** Dash and gap lengths in millimetres; empty for a continuous line. */
  readonly dashMm: readonly number[];
  /** A grey value from 0 (black) to 1 (white). Drawings are monochrome, so only the grey matters. */
  readonly grey: number;
  /** The DXF layer and line type a writer puts this role on. */
  readonly layer: string;
  readonly lineType: string;
}

const THICK = 0.5;
const THIN = 0.25;

const STYLES: Readonly<Record<LineRole, LineStyle>> = {
  visible: { widthMm: THICK, dashMm: [], grey: 0, layer: "PS3D-VISIBLE", lineType: "CONTINUOUS" },
  hidden: { widthMm: THIN, dashMm: [3, 1.5], grey: 0, layer: "PS3D-HIDDEN", lineType: "HIDDEN" },
  centre: { widthMm: THIN, dashMm: [12, 1.5, 2, 1.5], grey: 0, layer: "PS3D-CENTRE", lineType: "CENTER" },
  phantom: { widthMm: THIN, dashMm: [12, 1.5, 2, 1.5, 2, 1.5], grey: 0, layer: "PS3D-PHANTOM", lineType: "PHANTOM" },
  "cut-outline": { widthMm: THICK, dashMm: [], grey: 0, layer: "PS3D-SECTION", lineType: "CONTINUOUS" },
  hatch: { widthMm: THIN, dashMm: [], grey: 0.25, layer: "PS3D-HATCH", lineType: "CONTINUOUS" },
  thin: { widthMm: THIN, dashMm: [], grey: 0, layer: "PS3D-THIN", lineType: "CONTINUOUS" },
  dimension: { widthMm: THIN, dashMm: [], grey: 0, layer: "PS3D-DIMENSION", lineType: "CONTINUOUS" },
  annotation: { widthMm: THIN, dashMm: [], grey: 0, layer: "PS3D-ANNOTATION", lineType: "CONTINUOUS" },
  frame: { widthMm: THICK, dashMm: [], grey: 0, layer: "PS3D-FRAME", lineType: "CONTINUOUS" },
  "cutting-plane": { widthMm: THICK, dashMm: [12, 1.5, 2, 1.5], grey: 0, layer: "PS3D-CUTTING-PLANE", lineType: "CENTER" },
  break: { widthMm: THIN, dashMm: [], grey: 0, layer: "PS3D-BREAK", lineType: "CONTINUOUS" },
  construction: { widthMm: THIN, dashMm: [], grey: 0.5, layer: "PS3D-CONSTRUCTION", lineType: "DASHED" }
};

export function lineStyle(role: LineRole): LineStyle {
  return STYLES[role];
}

/** Every role a sheet can use, so a writer can declare its layers up front. */
export const LINE_ROLES: readonly LineRole[] = [
  "visible", "hidden", "centre", "phantom", "cut-outline", "hatch", "thin",
  "dimension", "annotation", "frame", "cutting-plane", "break", "construction"
];

export type TextAnchor = "start" | "middle" | "end";
export type TextBaseline = "bottom" | "middle" | "top";

export type SheetPrimitive =
  | { readonly kind: "polyline"; readonly points: readonly Vec2[]; readonly closed: boolean; readonly role: LineRole }
  | { readonly kind: "circle"; readonly centreMm: Vec2; readonly radiusMm: number; readonly role: LineRole }
  | { readonly kind: "arc"; readonly centreMm: Vec2; readonly radiusMm: number; readonly startDeg: number; readonly endDeg: number; readonly role: LineRole }
  | { readonly kind: "filled"; readonly points: readonly Vec2[]; readonly role: LineRole }
  | {
      readonly kind: "text";
      readonly atMm: Vec2;
      readonly text: string;
      readonly heightMm: number;
      readonly anchor: TextAnchor;
      readonly baseline: TextBaseline;
      readonly role: LineRole;
      /** Rotation in degrees, anticlockwise about `atMm`. */
      readonly rotationDeg?: number;
      readonly bold?: boolean;
    };

/** A line as a primitive. */
export function lineTo(a: Vec2, b: Vec2, role: LineRole): SheetPrimitive {
  return { kind: "polyline", points: [a, b], closed: false, role };
}

/** An axis-aligned rectangle as a closed polyline. */
export function rectangle(xMm: number, yMm: number, widthMm: number, heightMm: number, role: LineRole): SheetPrimitive {
  return { kind: "polyline", points: [[xMm, yMm], [xMm + widthMm, yMm], [xMm + widthMm, yMm + heightMm], [xMm, yMm + heightMm]], closed: true, role };
}

/** A solid arrowhead pointing from `fromMm` toward `atMm`, as the standards draw a dimension or a section arrow. */
export function arrowHead(atMm: Vec2, fromMm: Vec2, lengthMm: number, role: LineRole = "dimension"): SheetPrimitive {
  const dx = atMm[0] - fromMm[0];
  const dy = atMm[1] - fromMm[1];
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) return { kind: "filled", points: [atMm], role };
  const ux = dx / length;
  const uy = dy / length;
  // A drafting arrowhead is about three times as long as it is wide.
  const half = lengthMm / 6;
  return {
    kind: "filled",
    points: [
      atMm,
      [atMm[0] - ux * lengthMm - uy * half, atMm[1] - uy * lengthMm + ux * half],
      [atMm[0] - ux * lengthMm + uy * half, atMm[1] - uy * lengthMm - ux * half]
    ],
    role
  };
}

/** Moves a primitive by an offset, which is how a view's own coordinates are put in their place on the sheet. */
export function translatePrimitive(primitive: SheetPrimitive, offsetMm: Vec2): SheetPrimitive {
  const move = (point: Vec2): Vec2 => [point[0] + offsetMm[0], point[1] + offsetMm[1]];
  switch (primitive.kind) {
    case "polyline": return { ...primitive, points: primitive.points.map(move) };
    case "filled": return { ...primitive, points: primitive.points.map(move) };
    case "circle": return { ...primitive, centreMm: move(primitive.centreMm) };
    case "arc": return { ...primitive, centreMm: move(primitive.centreMm) };
    case "text": return { ...primitive, atMm: move(primitive.atMm) };
  }
}

/** The bounding box of a set of primitives, or undefined when there is nothing to bound. Text is measured by its box. */
export function primitiveBounds(primitives: readonly SheetPrimitive[]): { readonly min: Vec2; readonly max: Vec2 } | undefined {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  const include = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  for (const primitive of primitives) {
    switch (primitive.kind) {
      case "polyline": case "filled":
        for (const point of primitive.points) include(point[0], point[1]);
        break;
      case "circle": case "arc":
        include(primitive.centreMm[0] - primitive.radiusMm, primitive.centreMm[1] - primitive.radiusMm);
        include(primitive.centreMm[0] + primitive.radiusMm, primitive.centreMm[1] + primitive.radiusMm);
        break;
      case "text": {
        const width = textWidthMm(primitive.text, primitive.heightMm);
        const left = primitive.anchor === "start" ? primitive.atMm[0] : primitive.anchor === "middle" ? primitive.atMm[0] - width / 2 : primitive.atMm[0] - width;
        const bottom = primitive.baseline === "bottom" ? primitive.atMm[1] : primitive.baseline === "middle" ? primitive.atMm[1] - primitive.heightMm / 2 : primitive.atMm[1] - primitive.heightMm;
        include(left, bottom);
        include(left + width, bottom + primitive.heightMm);
        break;
      }
    }
  }
  return Number.isFinite(minX) ? { min: [minX, minY], max: [maxX, maxY] } : undefined;
}

/**
 * How wide a string is, for laying text out and for fitting it in a table cell.
 *
 * Drawing text is written in a near-monospaced technical font, and all three writers fall back to a plain sans face, so a
 * fixed ratio of 0.6 of the character height is close enough to place a label and to decide when a cell has to be cut
 * short. It is deliberately not a font metric: there is no font file in this project to measure.
 */
export function textWidthMm(text: string, heightMm: number): number {
  return text.length * heightMm * 0.6;
}

/** Text cut to fit a width, with an ellipsis, so a long description cannot run out of its cell. */
export function fitText(text: string, widthMm: number, heightMm: number): string {
  const perCharacter = heightMm * 0.6;
  const maximum = Math.max(1, Math.floor(widthMm / perCharacter));
  return text.length <= maximum ? text : `${text.slice(0, Math.max(1, maximum - 3))}...`;
}
