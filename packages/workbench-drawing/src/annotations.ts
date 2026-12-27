import type { Vec2 } from "../../workbench-core/src/index.js";
import {
  characteristicSymbol,
  diameterSymbol,
  frameRows,
  frameWidthMm,
  surfaceTextureStrokes,
  weldSymbolStrokes,
  weldSymbolText,
  type DatumTarget,
  type FeatureControlFrame,
  type SurfaceTextureSymbol,
  type SymbolStroke,
  type WeldSymbol
} from "./gdt.js";
import type { Balloon, TableLayout } from "./bom.js";
import { arrowHead, fitText, lineTo, rectangle, textWidthMm, type LineRole, type SheetPrimitive } from "./sheet-geometry.js";

/**
 * Drawing annotations as sheet primitives: dimensions, feature control frames, datum features and targets, balloons, parts
 * lists, surface texture symbols and weld symbols.
 *
 * Every emitter takes a position in sheet millimetres and returns primitives in the same coordinates, so a caller places
 * an annotation by choosing where it goes and never by nudging the drawing around it. Character heights follow ISO 3098:
 * 3.5 mm is the usual size on an A3 sheet, and a feature control frame is twice the character height tall, which is where
 * the default of 7 mm for the frame comes from.
 */

export const DEFAULT_TEXT_HEIGHT_MM = 3.5;
export const DEFAULT_FRAME_HEIGHT_MM = 7;
const ARROW_LENGTH_MM = 3.5;

/** Maps strokes drawn in a unit box onto the sheet, scaled to `sizeMm` with its lower-left corner at `atMm`. */
export function symbolStrokePrimitives(strokes: readonly SymbolStroke[], atMm: Vec2, sizeMm: number, role: LineRole = "annotation"): readonly SheetPrimitive[] {
  const place = (point: Vec2): Vec2 => [atMm[0] + point[0] * sizeMm, atMm[1] + point[1] * sizeMm];
  return strokes.map((stroke): SheetPrimitive => {
    if (stroke.kind === "polyline") return { kind: "polyline", points: stroke.points.map(place), closed: stroke.closed, role };
    if (stroke.kind === "circle") return { kind: "circle", centreMm: place(stroke.centreMm), radiusMm: stroke.radiusMm * sizeMm, role };
    return { kind: "arc", centreMm: place(stroke.centreMm), radiusMm: stroke.radiusMm * sizeMm, startDeg: stroke.startDeg, endDeg: stroke.endDeg, role };
  });
}

/** A letter in a circle, which is how every GD&T modifier is written. */
export function circledLetterPrimitives(letter: string, centreMm: Vec2, heightMm: number): readonly SheetPrimitive[] {
  const radius = Math.max(heightMm * 0.62, textWidthMm(letter, heightMm) * 0.62);
  return [
    { kind: "circle", centreMm, radiusMm: radius, role: "annotation" },
    { kind: "text", atMm: centreMm, text: letter, heightMm: heightMm * 0.78, anchor: "middle", baseline: "middle", role: "annotation" }
  ];
}

export interface FramePlacement {
  /** Lower-left corner of the frame on the sheet. */
  readonly atMm: Vec2;
  readonly heightMm?: number;
  /** Where a leader from the frame lands on the feature. Omitted when the frame hangs off an extension line instead. */
  readonly leaderToMm?: Vec2;
}

/**
 * A feature control frame: the outer box, the dividers, the characteristic symbol, the tolerance with its zone symbol and
 * modifiers, and the datum compartments. A composite frame draws two rows with the characteristic box shared between them,
 * the way ASME Y14.5 draws it.
 */
export function featureControlFramePrimitives(frame: FeatureControlFrame, placement: FramePlacement): readonly SheetPrimitive[] {
  const heightMm = placement.heightMm ?? DEFAULT_FRAME_HEIGHT_MM;
  const textHeight = heightMm * 0.5;
  const rows = frameRows(frame);
  const widthMm = frameWidthMm(frame, heightMm);
  const totalHeight = heightMm * rows.length;
  const [x, y] = placement.atMm;
  const primitives: SheetPrimitive[] = [rectangle(x, y, widthMm, totalHeight, "annotation")];
  rows.forEach((row, rowIndex) => {
    // Rows are drawn top down, so the first tier of a composite frame is the upper one.
    const rowBottom = y + totalHeight - heightMm * (rowIndex + 1);
    if (rowIndex > 0) primitives.push(lineTo([x, rowBottom + heightMm], [x + widthMm, rowBottom + heightMm], "annotation"));
    let cursor = x;
    row.forEach((compartment, index) => {
      const cellWidth = compartment.widthFactor * heightMm;
      if (index > 0) {
        // The characteristic box is shared by both tiers, so its divider runs the whole height of the frame.
        const dividerBottom = index === 1 ? y : rowBottom;
        const dividerTop = index === 1 ? y + totalHeight : rowBottom + heightMm;
        primitives.push(lineTo([cursor, dividerBottom], [cursor, dividerTop], "annotation"));
      }
      let inner = cursor + heightMm * 0.18;
      if (compartment.leadingSymbols.length > 0) {
        const size = heightMm * 0.64;
        primitives.push(...symbolStrokePrimitives(compartment.leadingSymbols, [inner, rowBottom + (heightMm - size) / 2], size));
        inner += size + heightMm * 0.1;
      }
      if (compartment.text.length > 0) {
        primitives.push({ kind: "text", atMm: [inner, rowBottom + heightMm / 2], text: compartment.text, heightMm: textHeight, anchor: "start", baseline: "middle", role: "annotation" });
        inner += textWidthMm(compartment.text, textHeight) + heightMm * 0.12;
      }
      for (const letter of compartment.circledLetters) {
        const radius = Math.max(textHeight * 0.62, textWidthMm(letter, textHeight) * 0.62);
        primitives.push(...circledLetterPrimitives(letter, [inner + radius, rowBottom + heightMm / 2], textHeight));
        inner += radius * 2 + heightMm * 0.08;
      }
      cursor += cellWidth;
    });
  });
  const leaderTo = placement.leaderToMm;
  if (leaderTo !== undefined) {
    // The leader leaves the side of the frame nearest the feature and ends in an arrowhead on it.
    const fromX = leaderTo[0] < x ? x : x + widthMm;
    const fromY = y + totalHeight / 2;
    primitives.push(lineTo([fromX, fromY], leaderTo, "annotation"), arrowHead(leaderTo, [fromX, fromY], ARROW_LENGTH_MM, "annotation"));
  }
  return primitives;
}

export type DatumDirection = "up" | "down" | "left" | "right";

/**
 * A datum feature symbol: the letter in a box, a short leader, and the filled triangle that sits on the feature. ASME
 * Y14.5 and ISO 5459 both put the triangle on the surface itself, or on an extension line from it.
 */
export function datumFeaturePrimitives(label: string, onFeatureMm: Vec2, direction: DatumDirection, options: { readonly heightMm?: number; readonly leaderMm?: number } = {}): readonly SheetPrimitive[] {
  const heightMm = options.heightMm ?? DEFAULT_FRAME_HEIGHT_MM;
  const leaderMm = options.leaderMm ?? heightMm * 0.9;
  const step: Vec2 = direction === "up" ? [0, 1] : direction === "down" ? [0, -1] : direction === "left" ? [-1, 0] : [1, 0];
  const triangleHalf = heightMm * 0.32;
  const triangleTip = onFeatureMm;
  const base: Vec2 = [onFeatureMm[0] + step[0] * triangleHalf * 1.7, onFeatureMm[1] + step[1] * triangleHalf * 1.7];
  const across: Vec2 = [-step[1], step[0]];
  const boxWidth = Math.max(heightMm, textWidthMm(label, heightMm * 0.55) + heightMm * 0.5);
  const boxCentre: Vec2 = [base[0] + step[0] * leaderMm + step[0] * (heightMm / 2), base[1] + step[1] * leaderMm + step[1] * (heightMm / 2)];
  return [
    { kind: "filled", points: [triangleTip, [base[0] + across[0] * triangleHalf, base[1] + across[1] * triangleHalf], [base[0] - across[0] * triangleHalf, base[1] - across[1] * triangleHalf]], role: "annotation" },
    lineTo(base, [base[0] + step[0] * leaderMm, base[1] + step[1] * leaderMm], "annotation"),
    rectangle(boxCentre[0] - boxWidth / 2, boxCentre[1] - heightMm / 2, boxWidth, heightMm, "annotation"),
    { kind: "text", atMm: boxCentre, text: label, heightMm: heightMm * 0.55, anchor: "middle", baseline: "middle", role: "annotation" }
  ];
}

/**
 * A datum target: the circle split across the middle, with the target size above and the target label below, plus the
 * target itself drawn on the feature as an X, a line of Xs, or a hatched area.
 */
export function datumTargetPrimitives(target: DatumTarget, options: { readonly heightMm?: number; readonly labelOffsetMm?: Vec2 } = {}): readonly SheetPrimitive[] {
  const heightMm = options.heightMm ?? DEFAULT_FRAME_HEIGHT_MM;
  const offset = options.labelOffsetMm ?? [heightMm * 2, heightMm * 2];
  const radius = heightMm * 0.8;
  const centre: Vec2 = [target.atMm[0] + offset[0], target.atMm[1] + offset[1]];
  const label = `${target.datumLabel}${target.index}`;
  const sizeText = sizeTextOf(target);
  const primitives: SheetPrimitive[] = [
    { kind: "circle", centreMm: centre, radiusMm: radius, role: "annotation" },
    lineTo([centre[0] - radius, centre[1]], [centre[0] + radius, centre[1]], "annotation"),
    { kind: "text", atMm: [centre[0], centre[1] - radius * 0.52], text: label, heightMm: heightMm * 0.5, anchor: "middle", baseline: "middle", role: "annotation" },
    lineTo(centre, target.atMm, "annotation")
  ];
  if (sizeText.length > 0) primitives.push({ kind: "text", atMm: [centre[0], centre[1] + radius * 0.5], text: sizeText, heightMm: heightMm * 0.45, anchor: "middle", baseline: "middle", role: "annotation" });
  const cross = heightMm * 0.45;
  if (target.form === "point") {
    primitives.push(
      lineTo([target.atMm[0] - cross, target.atMm[1] - cross], [target.atMm[0] + cross, target.atMm[1] + cross], "annotation"),
      lineTo([target.atMm[0] - cross, target.atMm[1] + cross], [target.atMm[0] + cross, target.atMm[1] - cross], "annotation")
    );
  } else if (target.form === "line") {
    primitives.push(lineTo([target.atMm[0] - cross * 2, target.atMm[1]], [target.atMm[0] + cross * 2, target.atMm[1]], "annotation"));
  } else if (target.form === "circular-area") {
    const diameter = typeof target.sizeMm === "number" ? target.sizeMm : 0;
    primitives.push({ kind: "circle", centreMm: target.atMm, radiusMm: Math.max(diameter / 2, cross), role: "phantom" });
  } else {
    const size = Array.isArray(target.sizeMm) ? target.sizeMm : [cross * 2, cross * 2];
    const width = size[0] ?? cross * 2;
    const height = size[1] ?? cross * 2;
    primitives.push(rectangle(target.atMm[0] - width / 2, target.atMm[1] - height / 2, width, height, "phantom"));
  }
  return primitives;
}

function sizeTextOf(target: DatumTarget): string {
  if (target.form === "circular-area" && typeof target.sizeMm === "number") return `${target.sizeMm}`;
  if (target.form === "rectangular-area" && Array.isArray(target.sizeMm)) return `${target.sizeMm[0] ?? 0}x${target.sizeMm[1] ?? 0}`;
  return "";
}

/** A balloon with its leader: the outline, the item number, and a dot where the leader lands on the component. */
export function balloonPrimitives(balloon: Balloon): readonly SheetPrimitive[] {
  const radius = balloon.diameterMm / 2;
  const outline: SheetPrimitive = balloon.shape === "circle"
    ? { kind: "circle", centreMm: balloon.centreMm, radiusMm: radius, role: "annotation" }
    : { kind: "polyline", points: regularPolygon(balloon.centreMm, radius, balloon.shape === "square" ? 4 : balloon.shape === "triangle" ? 3 : 6), closed: true, role: "annotation" };
  // The leader stops on the balloon outline rather than at its centre, so the number stays clear.
  const dx = balloon.leaderToMm[0] - balloon.centreMm[0];
  const dy = balloon.leaderToMm[1] - balloon.centreMm[1];
  const length = Math.hypot(dx, dy);
  const start: Vec2 = length < 1e-9
    ? balloon.centreMm
    : [balloon.centreMm[0] + (dx / length) * radius, balloon.centreMm[1] + (dy / length) * radius];
  return [
    outline,
    { kind: "text", atMm: balloon.centreMm, text: String(balloon.itemNumber), heightMm: balloon.diameterMm * 0.5, anchor: "middle", baseline: "middle", role: "annotation" },
    lineTo(start, balloon.leaderToMm, "annotation"),
    { kind: "filled", points: regularPolygon(balloon.leaderToMm, balloon.diameterMm * 0.1, 8), role: "annotation" }
  ];
}

function regularPolygon(centreMm: Vec2, radiusMm: number, sides: number): readonly Vec2[] {
  const points: Vec2[] = [];
  for (let index = 0; index < sides; index += 1) {
    const angle = (Math.PI * 2 * index) / sides + Math.PI / 2;
    points.push([centreMm[0] + Math.cos(angle) * radiusMm, centreMm[1] + Math.sin(angle) * radiusMm]);
  }
  return points;
}

/**
 * A parts list drawn upwards from its lower-left corner, with the header row on top, which is how a parts list reads when
 * it sits above the title block.
 */
export function partsListPrimitives(table: TableLayout, atMm: Vec2, options: { readonly textHeightMm?: number; readonly title?: string } = {}): readonly SheetPrimitive[] {
  const textHeightMm = options.textHeightMm ?? Math.min(DEFAULT_TEXT_HEIGHT_MM, table.rowHeightMm * 0.55);
  const primitives: SheetPrimitive[] = [];
  const [x, y] = atMm;
  const rowCount = table.rows.length;
  const totalHeight = table.rowHeightMm * (rowCount + 1);
  primitives.push(rectangle(x, y, table.widthMm, totalHeight, "annotation"));
  for (let row = 1; row <= rowCount; row += 1) {
    const lineY = y + table.rowHeightMm * row;
    primitives.push(lineTo([x, lineY], [x + table.widthMm, lineY], "annotation"));
  }
  let columnX = x;
  for (const column of table.columns) {
    if (columnX > x) primitives.push(lineTo([columnX, y], [columnX, y + totalHeight], "annotation"));
    const headerCentre: Vec2 = [columnX + column.widthMm / 2, y + totalHeight - table.rowHeightMm / 2];
    primitives.push({ kind: "text", atMm: headerCentre, text: column.heading, heightMm: textHeightMm, anchor: "middle", baseline: "middle", role: "annotation", bold: true });
    columnX += column.widthMm;
  }
  // Rows are listed from the bottom up, item 1 nearest the title block, as a parts list is read.
  table.rows.forEach((cells, index) => {
    const centreY = y + table.rowHeightMm * index + table.rowHeightMm / 2;
    let cellX = x;
    table.columns.forEach((column, columnIndex) => {
      const text = fitText(cells[columnIndex] ?? "", column.widthMm - textHeightMm, textHeightMm);
      const anchor = column.align === "left" ? "start" : column.align === "right" ? "end" : "middle";
      const textX = column.align === "left" ? cellX + textHeightMm * 0.6 : column.align === "right" ? cellX + column.widthMm - textHeightMm * 0.6 : cellX + column.widthMm / 2;
      primitives.push({ kind: "text", atMm: [textX, centreY], text, heightMm: textHeightMm, anchor, baseline: "middle", role: "annotation" });
      cellX += column.widthMm;
    });
  });
  if (options.title !== undefined) {
    primitives.push({ kind: "text", atMm: [x, y + totalHeight + textHeightMm * 0.6], text: options.title, heightMm: textHeightMm, anchor: "start", baseline: "bottom", role: "annotation", bold: true });
  }
  return primitives;
}

/** A surface texture symbol with its values, placed with the point of the tick on the surface. */
export function surfaceTexturePrimitives(symbol: SurfaceTextureSymbol, atMm: Vec2, options: { readonly heightMm?: number } = {}): readonly SheetPrimitive[] {
  const heightMm = options.heightMm ?? DEFAULT_FRAME_HEIGHT_MM;
  const primitives: SheetPrimitive[] = [...symbolStrokePrimitives(surfaceTextureStrokes(symbol), atMm, heightMm)];
  const textHeight = heightMm * 0.45;
  if (symbol.roughnessRaUm !== undefined) {
    primitives.push({ kind: "text", atMm: [atMm[0] + heightMm * 0.72, atMm[1] + heightMm * 0.42], text: `Ra ${symbol.roughnessRaUm}`, heightMm: textHeight, anchor: "start", baseline: "bottom", role: "annotation" });
  }
  if (symbol.productionMethod !== undefined) {
    primitives.push(lineTo([atMm[0] + heightMm, atMm[1] + heightMm], [atMm[0] + heightMm * 2.2, atMm[1] + heightMm], "annotation"));
    primitives.push({ kind: "text", atMm: [atMm[0] + heightMm * 1.1, atMm[1] + heightMm * 1.1], text: symbol.productionMethod, heightMm: textHeight, anchor: "start", baseline: "bottom", role: "annotation" });
  }
  if (symbol.machiningAllowanceMm !== undefined) {
    primitives.push({ kind: "text", atMm: [atMm[0] - heightMm * 0.15, atMm[1] + heightMm * 0.42], text: `${symbol.machiningAllowanceMm}`, heightMm: textHeight, anchor: "end", baseline: "bottom", role: "annotation" });
  }
  if (symbol.lay !== undefined) {
    primitives.push({ kind: "text", atMm: [atMm[0] + heightMm * 0.78, atMm[1] + heightMm * 0.04], text: symbol.lay, heightMm: textHeight, anchor: "start", baseline: "bottom", role: "annotation" });
  }
  return primitives;
}

/**
 * A weld symbol: the arrow, the reference line, the weld glyph on the arrow side (below the line) or the other side (above
 * it), and the size and pitch text either side of the glyph.
 */
export function weldSymbolPrimitives(symbol: WeldSymbol, arrowAtMm: Vec2, elbowMm: Vec2, options: { readonly heightMm?: number; readonly referenceLengthMm?: number } = {}): readonly SheetPrimitive[] {
  const heightMm = options.heightMm ?? DEFAULT_TEXT_HEIGHT_MM * 1.2;
  const referenceLengthMm = options.referenceLengthMm ?? heightMm * 7;
  const textHeight = heightMm * 0.8;
  const endMm: Vec2 = [elbowMm[0] + referenceLengthMm, elbowMm[1]];
  const primitives: SheetPrimitive[] = [
    lineTo(arrowAtMm, elbowMm, "annotation"),
    arrowHead(arrowAtMm, elbowMm, ARROW_LENGTH_MM, "annotation"),
    lineTo(elbowMm, endMm, "annotation")
  ];
  const glyphX = elbowMm[0] + referenceLengthMm * 0.35;
  const { before, after } = weldSymbolText(symbol);
  const drawGlyph = (above: boolean): void => {
    const bottom = above ? elbowMm[1] : elbowMm[1] - heightMm;
    primitives.push(...symbolStrokePrimitives(weldSymbolStrokes(symbol.kind), [glyphX, bottom], heightMm));
    if (before.length > 0) primitives.push({ kind: "text", atMm: [glyphX - heightMm * 0.2, bottom + heightMm / 2], text: before, heightMm: textHeight, anchor: "end", baseline: "middle", role: "annotation" });
    if (after.length > 0) primitives.push({ kind: "text", atMm: [glyphX + heightMm * 1.2, bottom + heightMm / 2], text: after, heightMm: textHeight, anchor: "start", baseline: "middle", role: "annotation" });
  };
  if (symbol.side === "arrow-side" || symbol.side === "both-sides") drawGlyph(false);
  if (symbol.side === "other-side" || symbol.side === "both-sides") drawGlyph(true);
  if (symbol.allAround === true) primitives.push({ kind: "circle", centreMm: elbowMm, radiusMm: heightMm * 0.42, role: "annotation" });
  if (symbol.fieldWeld === true) {
    primitives.push(
      lineTo([elbowMm[0] + referenceLengthMm * 0.78, elbowMm[1]], [elbowMm[0] + referenceLengthMm * 0.78, elbowMm[1] + heightMm * 1.6], "annotation"),
      { kind: "filled", points: [[elbowMm[0] + referenceLengthMm * 0.78, elbowMm[1] + heightMm * 1.6], [elbowMm[0] + referenceLengthMm * 0.78 + heightMm * 0.9, elbowMm[1] + heightMm * 1.25], [elbowMm[0] + referenceLengthMm * 0.78, elbowMm[1] + heightMm * 0.9]], role: "annotation" }
    );
  }
  if (symbol.tailNote !== undefined) {
    primitives.push(
      lineTo(endMm, [endMm[0] + heightMm, endMm[1] + heightMm * 0.8], "annotation"),
      lineTo(endMm, [endMm[0] + heightMm, endMm[1] - heightMm * 0.8], "annotation"),
      { kind: "text", atMm: [endMm[0] + heightMm * 1.3, endMm[1]], text: symbol.tailNote, heightMm: textHeight, anchor: "start", baseline: "middle", role: "annotation" }
    );
  }
  return primitives;
}

// ---------------------------------------------------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------------------------------------------------

export interface LinearDimension {
  /** The two points being dimensioned, in sheet millimetres. */
  readonly fromMm: Vec2;
  readonly toMm: Vec2;
  /** How far the dimension line is offset from the points, along the perpendicular. Negative puts it the other side. */
  readonly offsetMm: number;
  /** The value written on the dimension line, already formatted. */
  readonly text: string;
  /** "aligned" runs the dimension line parallel to the two points; "horizontal" and "vertical" project onto an axis. */
  readonly direction?: "aligned" | "horizontal" | "vertical";
  /** Draw the box that marks a basic (theoretically exact) dimension. */
  readonly basic?: boolean;
  readonly textHeightMm?: number;
}

/** A linear dimension: extension lines, the dimension line with its arrowheads, and the value. */
export function linearDimensionPrimitives(dimension: LinearDimension): readonly SheetPrimitive[] {
  const textHeightMm = dimension.textHeightMm ?? DEFAULT_TEXT_HEIGHT_MM;
  const direction = dimension.direction ?? "aligned";
  const from = dimension.fromMm;
  const to = dimension.toMm;
  let axis: Vec2;
  if (direction === "horizontal") axis = [1, 0];
  else if (direction === "vertical") axis = [0, 1];
  else {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    axis = length < 1e-9 ? [1, 0] : [dx / length, dy / length];
  }
  const normal: Vec2 = [-axis[1], axis[0]];
  const shift = (point: Vec2, amount: number): Vec2 => [point[0] + normal[0] * amount, point[1] + normal[1] * amount];
  // The dimension line sits at a fixed offset from whichever of the two points is further out, so it never crosses the part.
  const baseFrom = (from[0] * normal[0] + from[1] * normal[1]);
  const baseTo = (to[0] * normal[0] + to[1] * normal[1]);
  const outer = dimension.offsetMm >= 0 ? Math.max(baseFrom, baseTo) : Math.min(baseFrom, baseTo);
  const lineA = shift(from, outer - baseFrom + dimension.offsetMm);
  const lineB = shift(to, outer - baseTo + dimension.offsetMm);
  const overrunMm = textHeightMm * 0.6;
  const extendA = shift(lineA, Math.sign(dimension.offsetMm || 1) * overrunMm);
  const extendB = shift(lineB, Math.sign(dimension.offsetMm || 1) * overrunMm);
  const primitives: SheetPrimitive[] = [
    lineTo(shift(from, Math.sign(dimension.offsetMm || 1) * overrunMm * 0.35), extendA, "dimension"),
    lineTo(shift(to, Math.sign(dimension.offsetMm || 1) * overrunMm * 0.35), extendB, "dimension"),
    lineTo(lineA, lineB, "dimension"),
    arrowHead(lineA, lineB, ARROW_LENGTH_MM),
    arrowHead(lineB, lineA, ARROW_LENGTH_MM)
  ];
  const centre: Vec2 = [(lineA[0] + lineB[0]) / 2, (lineA[1] + lineB[1]) / 2];
  const textAt = shift(centre, textHeightMm * 0.45);
  const rotationDeg = (Math.atan2(axis[1], axis[0]) * 180) / Math.PI;
  const upright = rotationDeg > 90 ? rotationDeg - 180 : rotationDeg < -90 ? rotationDeg + 180 : rotationDeg;
  if (dimension.basic === true) {
    const width = textWidthMm(dimension.text, textHeightMm) + textHeightMm * 0.6;
    primitives.push(rectangle(textAt[0] - width / 2, textAt[1] - textHeightMm * 0.15, width, textHeightMm * 1.35, "dimension"));
  }
  primitives.push({ kind: "text", atMm: textAt, text: dimension.text, heightMm: textHeightMm, anchor: "middle", baseline: "bottom", role: "dimension", rotationDeg: upright });
  return primitives;
}

export interface RadialDimension {
  readonly centreMm: Vec2;
  readonly radiusMm: number;
  /** Where the leader text sits, in sheet millimetres. */
  readonly textAtMm: Vec2;
  readonly text: string;
  readonly kind: "radius" | "diameter";
  /** Written before the diameter symbol, such as "4X" for four holes of one size. */
  readonly prefix?: string;
  readonly textHeightMm?: number;
}

/** A radius or diameter dimension drawn as a leader from the circle to its value. */
export function radialDimensionPrimitives(dimension: RadialDimension): readonly SheetPrimitive[] {
  const textHeightMm = dimension.textHeightMm ?? DEFAULT_TEXT_HEIGHT_MM;
  const dx = dimension.textAtMm[0] - dimension.centreMm[0];
  const dy = dimension.textAtMm[1] - dimension.centreMm[1];
  const length = Math.hypot(dx, dy);
  const unit: Vec2 = length < 1e-9 ? [1, 0] : [dx / length, dy / length];
  const onCircle: Vec2 = [dimension.centreMm[0] + unit[0] * dimension.radiusMm, dimension.centreMm[1] + unit[1] * dimension.radiusMm];
  const shelf = textHeightMm * 1.2;
  const shelfEnd: Vec2 = [dimension.textAtMm[0] + (unit[0] >= 0 ? shelf : -shelf), dimension.textAtMm[1]];
  const primitives: SheetPrimitive[] = [
    lineTo(onCircle, dimension.textAtMm, "dimension"),
    lineTo(dimension.textAtMm, shelfEnd, "dimension"),
    arrowHead(onCircle, dimension.textAtMm, ARROW_LENGTH_MM)
  ];
  const symbolSize = textHeightMm * 0.9;
  const textX = unit[0] >= 0 ? shelfEnd[0] + textHeightMm * 0.3 : shelfEnd[0] - textHeightMm * 0.3;
  const anchor = unit[0] >= 0 ? "start" : "end";
  if (dimension.kind === "diameter") {
    // Prefix, symbol and value are laid out left to right, so a leader that runs leftwards shifts the whole row back.
    const prefix = dimension.prefix === undefined ? "" : `${dimension.prefix} `;
    const prefixWidth = textWidthMm(prefix, textHeightMm);
    const rowWidth = prefixWidth + symbolSize * 1.15 + textWidthMm(dimension.text, textHeightMm);
    const startX = anchor === "start" ? textX : textX - rowWidth;
    const baselineY = shelfEnd[1] + textHeightMm * 0.25;
    if (dimension.prefix !== undefined) primitives.push({ kind: "text", atMm: [startX, baselineY], text: dimension.prefix, heightMm: textHeightMm, anchor: "start", baseline: "bottom", role: "dimension" });
    primitives.push(...symbolStrokePrimitives(diameterSymbol(), [startX + prefixWidth, shelfEnd[1] + textHeightMm * 0.2], symbolSize, "dimension"));
    primitives.push({ kind: "text", atMm: [startX + prefixWidth + symbolSize * 1.15, baselineY], text: dimension.text, heightMm: textHeightMm, anchor: "start", baseline: "bottom", role: "dimension" });
  } else {
    primitives.push({ kind: "text", atMm: [textX, shelfEnd[1] + textHeightMm * 0.25], text: `R${dimension.text}`, heightMm: textHeightMm, anchor, baseline: "bottom", role: "dimension" });
  }
  return primitives;
}

/** A centre mark, with the optional long centre lines a hole or a circular feature carries. */
export function centreMarkPrimitives(centreMm: Vec2, radiusMm: number, options: { readonly extendMm?: number } = {}): readonly SheetPrimitive[] {
  const armMm = Math.max(radiusMm * 0.25, 1.5);
  const reach = radiusMm + (options.extendMm ?? radiusMm * 0.2);
  return [
    lineTo([centreMm[0] - armMm, centreMm[1]], [centreMm[0] + armMm, centreMm[1]], "centre"),
    lineTo([centreMm[0], centreMm[1] - armMm], [centreMm[0], centreMm[1] + armMm], "centre"),
    lineTo([centreMm[0] - reach, centreMm[1]], [centreMm[0] - armMm * 1.6, centreMm[1]], "centre"),
    lineTo([centreMm[0] + armMm * 1.6, centreMm[1]], [centreMm[0] + reach, centreMm[1]], "centre"),
    lineTo([centreMm[0], centreMm[1] - reach], [centreMm[0], centreMm[1] - armMm * 1.6], "centre"),
    lineTo([centreMm[0], centreMm[1] + armMm * 1.6], [centreMm[0], centreMm[1] + reach], "centre")
  ];
}

/** The symbol of a geometric characteristic on its own, for a legend or a palette. */
export function characteristicSymbolPrimitives(frame: Pick<FeatureControlFrame, "characteristic">, atMm: Vec2, sizeMm: number): readonly SheetPrimitive[] {
  return symbolStrokePrimitives(characteristicSymbol(frame.characteristic), atMm, sizeMm);
}
