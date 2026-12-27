import type { Vec2 } from "../../workbench-core/src/index.js";
import { segmentBounds, type HlrSegment } from "./hlr.js";
import { DEFAULT_TEXT_HEIGHT_MM } from "./annotations.js";
import {
  arrowHead,
  fitText,
  lineTo,
  primitiveBounds,
  rectangle,
  textWidthMm,
  translatePrimitive,
  type SheetPrimitive
} from "./sheet-geometry.js";
import { placementAxis, placementStep, type ProjectionStandard, type SheetPlacement } from "./view-frame.js";

/**
 * Sheets: paper sizes, where each view goes on the paper, and the furniture around them.
 *
 * View placement is driven by the projection standard rather than by stored coordinates. A projected view states which
 * side of its parent it belongs on, and the arrangement puts it there, aligned with the parent on the axis they share, at
 * a gap that leaves room for dimensions. Because the views share an axis by construction, a top view is always vertically
 * aligned with its front view and a side view always horizontally aligned, which is the property that makes the drawing
 * readable; nothing has to be nudged to achieve it.
 *
 * Everything else on the sheet is in millimetres from the bottom-left corner. The border follows ISO 5457: a 20 mm margin
 * on the filing edge and 10 mm on the other three, with the zone grid lettered along the top and bottom and numbered up the
 * sides so a reviewer can say "the chamfer in C3".
 */

export type SheetSizeName = "A4" | "A3" | "A2" | "A1" | "A0" | "ANSI-A" | "ANSI-B" | "ANSI-C" | "ANSI-D" | "ANSI-E";

export interface SheetSize {
  readonly name: string;
  readonly widthMm: number;
  readonly heightMm: number;
}

const LANDSCAPE_SIZES: Readonly<Record<SheetSizeName, readonly [number, number]>> = {
  A4: [297, 210],
  A3: [420, 297],
  A2: [594, 420],
  A1: [841, 594],
  A0: [1189, 841],
  "ANSI-A": [279.4, 215.9],
  "ANSI-B": [431.8, 279.4],
  "ANSI-C": [558.8, 431.8],
  "ANSI-D": [863.6, 558.8],
  "ANSI-E": [1117.6, 863.6]
};

export function sheetSize(name: SheetSizeName, orientation: "landscape" | "portrait" = "landscape"): SheetSize {
  const pair = LANDSCAPE_SIZES[name];
  const width = pair[0];
  const height = pair[1];
  return orientation === "landscape" ? { name, widthMm: width, heightMm: height } : { name, widthMm: height, heightMm: width };
}

export interface TitleBlockFields {
  readonly title: string;
  readonly drawingNumber: string;
  readonly revision: string;
  readonly drawnBy: string;
  readonly checkedBy: string;
  readonly approvedBy: string;
  readonly date: string;
  readonly organization: string;
  readonly material: string;
  readonly finish: string;
  /** The general tolerance note, written in full, such as "LINEAR +/-0.2 mm, ANGULAR +/-0.5 deg". */
  readonly generalTolerance: string;
  /** What the sheet is: "NOT RELEASED", "FOR REVIEW", "RELEASED". Printed where a reader cannot miss it. */
  readonly status: string;
}

export interface RevisionRow {
  readonly revision: string;
  readonly description: string;
  readonly date: string;
  readonly by: string;
}

export interface SheetSpec {
  readonly size: SheetSize;
  readonly standard: ProjectionStandard;
  /** The drafting basis the sheet is dimensioned to. */
  readonly draftingStandard: "iso" | "asme";
  readonly titleBlock: TitleBlockFields;
  readonly sheetNumber: number;
  readonly sheetCount: number;
  readonly revisions?: readonly RevisionRow[];
  /** General notes printed up the left of the drawing area, numbered. */
  readonly notes?: readonly string[];
  readonly unitsText?: string;
  /** The scale of the drawing's views, such as "1:2", printed in the title block beside the sheet size. */
  readonly scaleText?: string;
}

export type DrawingViewKind = "base" | "projected" | "section" | "detail" | "auxiliary" | "broken" | "pictorial";

export interface DrawingViewContent {
  readonly id: string;
  /** The caption under the view, such as "SECTION A-A" or "DETAIL B (2:1)". */
  readonly label: string;
  readonly kind: DrawingViewKind;
  readonly segments: readonly HlrSegment[];
  /** Hatch lines of a section view, in the view's own coordinates. */
  readonly hatch?: readonly (readonly [Vec2, Vec2])[];
  /** Cut outline loops of a section view, drawn with a thick line. */
  readonly cutLoops?: readonly (readonly Vec2[])[];
  /** Break lines of a broken view. */
  readonly breakLines?: readonly (readonly Vec2[])[];
  /** Radius of the circle drawn around a detail view. */
  readonly detailCircleRadiusMm?: number;
  /** Drawing scale: 0.5 draws the part at half size, which a title block prints as 1:2. */
  readonly scale: number;
  readonly parentId?: string;
  readonly placement?: SheetPlacement;
  /** Extra primitives in the view's own coordinates: dimensions, frames, balloons placed against the geometry. */
  readonly annotations?: readonly SheetPrimitive[];
  /** Draw hidden lines. Default true; a pictorial view normally sets it false. */
  readonly showHidden?: boolean;
}

export interface ViewPlacementResult {
  readonly id: string;
  /** Where the view's own origin lands on the sheet, in sheet millimetres. */
  readonly originMm: Vec2;
  /** The view's extent on the sheet after scaling. */
  readonly boundsMm: { readonly min: Vec2; readonly max: Vec2 };
}

export interface SheetResult {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly primitives: readonly SheetPrimitive[];
  readonly placements: readonly ViewPlacementResult[];
  readonly notes: readonly string[];
}

const MARGIN_FILING_MM = 20;
const MARGIN_MM = 10;
const VIEW_GAP_MM = 18;

/** The drawing area left once the border and the title block are taken out. */
export function drawingArea(spec: SheetSpec): { readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly heightMm: number } {
  const title = titleBlockBox(spec);
  const x = MARGIN_FILING_MM;
  const y = MARGIN_MM;
  return {
    xMm: x,
    yMm: y + title.heightMm,
    widthMm: spec.size.widthMm - MARGIN_FILING_MM - MARGIN_MM,
    heightMm: spec.size.heightMm - MARGIN_MM * 2 - title.heightMm
  };
}

function titleBlockBox(spec: SheetSpec): { readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly heightMm: number } {
  const widthMm = Math.min(180, spec.size.widthMm - MARGIN_FILING_MM - MARGIN_MM);
  const heightMm = 42;
  return { xMm: spec.size.widthMm - MARGIN_MM - widthMm, yMm: MARGIN_MM, widthMm, heightMm };
}

/** The bounds of a view's drawn content in its own coordinates, before scaling. */
export function viewContentBounds(view: DrawingViewContent): { readonly min: Vec2; readonly max: Vec2 } {
  let min: Vec2 = [Infinity, Infinity];
  let max: Vec2 = [-Infinity, -Infinity];
  const include = (point: Vec2): void => {
    min = [Math.min(min[0], point[0]), Math.min(min[1], point[1])];
    max = [Math.max(max[0], point[0]), Math.max(max[1], point[1])];
  };
  const segments = segmentBounds(view.segments);
  if (segments !== undefined) { include(segments.min); include(segments.max); }
  for (const loop of view.cutLoops ?? []) for (const point of loop) include(point);
  for (const line of view.hatch ?? []) { include(line[0]); include(line[1]); }
  for (const line of view.breakLines ?? []) for (const point of line) include(point);
  if (view.detailCircleRadiusMm !== undefined) { include([-view.detailCircleRadiusMm, -view.detailCircleRadiusMm]); include([view.detailCircleRadiusMm, view.detailCircleRadiusMm]); }
  if (!Number.isFinite(min[0])) return { min: [0, 0], max: [0, 0] };
  return { min, max };
}

export interface ArrangeOptions {
  /** Room between neighbouring views. Default 18 mm. */
  readonly gapMm?: number;
  /** How far the column of free views stands in from the top right of the drawing area, to leave room for balloons. */
  readonly freeInsetMm?: number;
  /** The least room to leave left of the projected views, for what is written beside them. Default none. */
  readonly leadMm?: number;
}

/**
 * Where each view goes.
 *
 * Views with a parent are put on the side their placement names, aligned with the parent on the shared axis. Views with no
 * parent and no placement are stacked down the right of the drawing area, which is where a section, a detail or a
 * pictorial view goes when it is not projected from anything.
 */
export function arrangeViews(views: readonly DrawingViewContent[], spec: SheetSpec, options: ArrangeOptions = {}): { readonly placements: readonly ViewPlacementResult[]; readonly notes: readonly string[] } {
  const gapMm = options.gapMm ?? VIEW_GAP_MM;
  const inset = options.freeInsetMm ?? 0;
  const area = drawingArea(spec);
  const notes: string[] = [];
  interface Sized { readonly view: DrawingViewContent; readonly halfWidth: number; readonly halfHeight: number; readonly centreOffset: Vec2 }
  const sized = new Map<string, Sized>();
  for (const view of views) {
    const bounds = viewContentBounds(view);
    const scale = view.scale > 0 && Number.isFinite(view.scale) ? view.scale : 1;
    const width = (bounds.max[0] - bounds.min[0]) * scale;
    const height = (bounds.max[1] - bounds.min[1]) * scale;
    // The offset from the view's own origin to the centre of its content, on the sheet.
    const centreOffset: Vec2 = [((bounds.min[0] + bounds.max[0]) / 2) * scale, ((bounds.min[1] + bounds.max[1]) / 2) * scale];
    sized.set(view.id, { view, halfWidth: width / 2, halfHeight: height / 2, centreOffset });
  }
  // Positions are worked out as the sheet position of each view's content centre, in a local frame, then shifted as a group.
  const centres = new Map<string, Vec2>();
  const roots = views.filter((view) => view.parentId === undefined || sized.get(view.parentId) === undefined);
  const free: DrawingViewContent[] = [];
  for (const root of roots) {
    if (root.parentId !== undefined && sized.get(root.parentId) === undefined) {
      notes.push(`View ${root.id} names parent ${root.parentId}, which is not on this sheet, so it was placed on its own.`);
    }
    if (centres.size === 0 && root.kind !== "detail" && root.kind !== "pictorial") centres.set(root.id, [0, 0]);
    else free.push(root);
  }
  if (centres.size === 0) {
    const first = roots[0];
    if (first !== undefined) {
      centres.set(first.id, [0, 0]);
      const index = free.indexOf(first);
      if (index >= 0) free.splice(index, 1);
    }
  }
  // Children are placed once their parent has a place, however deep the chain goes.
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const view of views) {
      if (centres.has(view.id)) continue;
      const parentId = view.parentId;
      if (parentId === undefined) continue;
      const parentCentre = centres.get(parentId);
      const parent = sized.get(parentId);
      const self = sized.get(view.id);
      if (parentCentre === undefined || parent === undefined || self === undefined) continue;
      const placement = view.placement ?? "base";
      const axis = placementAxis(placement);
      const step = placementStep(placement);
      if (axis === "none" || step === 0) { continue; }
      if (axis === "horizontal") {
        const distance = parent.halfWidth + gapMm + self.halfWidth + (Math.abs(step) - 1) * (gapMm + self.halfWidth * 2);
        centres.set(view.id, [parentCentre[0] + Math.sign(step) * distance, parentCentre[1]]);
      } else {
        const distance = parent.halfHeight + gapMm + self.halfHeight + (Math.abs(step) - 1) * (gapMm + self.halfHeight * 2);
        centres.set(view.id, [parentCentre[0], parentCentre[1] + Math.sign(step) * distance]);
      }
      progressed = true;
    }
  }
  for (const view of views) {
    if (!centres.has(view.id) && view.parentId !== undefined) free.push(view);
  }

  // The projected cluster is centred in the left part of the drawing area; free views stack down the right of it.
  let clusterMinX = Infinity; let clusterMaxX = -Infinity; let clusterMinY = Infinity; let clusterMaxY = -Infinity;
  for (const [id, centre] of centres) {
    const self = sized.get(id);
    if (self === undefined) continue;
    clusterMinX = Math.min(clusterMinX, centre[0] - self.halfWidth);
    clusterMaxX = Math.max(clusterMaxX, centre[0] + self.halfWidth);
    clusterMinY = Math.min(clusterMinY, centre[1] - self.halfHeight);
    clusterMaxY = Math.max(clusterMaxY, centre[1] + self.halfHeight);
  }
  const freeWidth = free.reduce((widest, view) => Math.max(widest, (sized.get(view.id)?.halfWidth ?? 0) * 2), 0);
  const clusterWidth = Number.isFinite(clusterMinX) ? clusterMaxX - clusterMinX : 0;
  const clusterHeight = Number.isFinite(clusterMinY) ? clusterMaxY - clusterMinY : 0;
  const columnWidth = freeWidth > 0 ? freeWidth + gapMm + inset : 0;
  const clusterCentreX = area.xMm + (area.widthMm - columnWidth) / 2;
  const clusterCentreY = area.yMm + area.heightMm / 2;
  let shiftX = clusterCentreX - (Number.isFinite(clusterMinX) ? (clusterMinX + clusterMaxX) / 2 : 0);
  // Centring alone can leave less than the room asked for on the left. The views move right only into space the free
  // column does not use.
  const short = Number.isFinite(clusterMinX) ? area.xMm + (options.leadMm ?? 0) - (clusterMinX + shiftX) : 0;
  if (short > 0) {
    const columnLeft = freeWidth > 0 ? area.xMm + area.widthMm - inset - freeWidth : area.xMm + area.widthMm;
    shiftX += Math.min(short, Math.max(0, columnLeft - gapMm - (clusterMaxX + shiftX)));
  }
  const shiftY = clusterCentreY - (Number.isFinite(clusterMinY) ? (clusterMinY + clusterMaxY) / 2 : 0);
  if (clusterWidth + columnWidth > area.widthMm || clusterHeight > area.heightMm) {
    notes.push(`The views need ${Math.ceil(clusterWidth + columnWidth)} by ${Math.ceil(clusterHeight)} mm and the drawing area is ${Math.floor(area.widthMm)} by ${Math.floor(area.heightMm)} mm. Reduce the view scale or move to a larger sheet.`);
  }
  const placements: ViewPlacementResult[] = [];
  const emit = (view: DrawingViewContent, centreMm: Vec2): void => {
    const self = sized.get(view.id);
    if (self === undefined) return;
    const originMm: Vec2 = [centreMm[0] - self.centreOffset[0], centreMm[1] - self.centreOffset[1]];
    placements.push({
      id: view.id,
      originMm,
      boundsMm: { min: [centreMm[0] - self.halfWidth, centreMm[1] - self.halfHeight], max: [centreMm[0] + self.halfWidth, centreMm[1] + self.halfHeight] }
    });
  };
  for (const view of views) {
    const centre = centres.get(view.id);
    if (centre === undefined) continue;
    emit(view, [centre[0] + shiftX, centre[1] + shiftY]);
  }
  let columnY = area.yMm + area.heightMm - inset;
  const columnX = area.xMm + area.widthMm - inset - freeWidth / 2;
  for (const view of free) {
    const self = sized.get(view.id);
    if (self === undefined) continue;
    columnY -= self.halfHeight;
    emit(view, [columnX, columnY]);
    columnY -= self.halfHeight + gapMm;
  }
  return { placements, notes };
}

/** The scale a title block prints, from the factor a view is drawn at. */
export function scaleText(scale: number): string {
  if (!Number.isFinite(scale) || scale <= 0) return "1:1";
  if (Math.abs(scale - 1) < 1e-9) return "1:1";
  if (scale > 1) {
    const rounded = Math.round(scale * 100) / 100;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)}:1`;
  }
  const inverse = 1 / scale;
  const rounded = Math.round(inverse * 100) / 100;
  return `1:${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)}`;
}

/** Everything drawn on one sheet, in sheet millimetres. */
export function buildSheet(spec: SheetSpec, views: readonly DrawingViewContent[], sheetAnnotations: readonly SheetPrimitive[] = [], options: ArrangeOptions = {}): SheetResult {
  const arrangement = arrangeViews(views, spec, options);
  const byId = new Map(arrangement.placements.map((placement) => [placement.id, placement]));
  const primitives: SheetPrimitive[] = [...sheetFurniture(spec)];
  for (const view of views) {
    const placement = byId.get(view.id);
    if (placement === undefined) continue;
    primitives.push(...viewPrimitives(view, placement));
  }
  primitives.push(...sheetAnnotations);
  return {
    widthMm: spec.size.widthMm,
    heightMm: spec.size.heightMm,
    primitives,
    placements: arrangement.placements,
    notes: arrangement.notes
  };
}

/** One view's geometry, scaled and moved to its place on the sheet, with its caption. */
export function viewPrimitives(view: DrawingViewContent, placement: ViewPlacementResult): readonly SheetPrimitive[] {
  const scale = view.scale > 0 && Number.isFinite(view.scale) ? view.scale : 1;
  const showHidden = view.showHidden !== false;
  const place = (point: Vec2): Vec2 => [placement.originMm[0] + point[0] * scale, placement.originMm[1] + point[1] * scale];
  const primitives: SheetPrimitive[] = [];
  for (const segment of view.segments) {
    if (segment.visibility === "hidden" && !showHidden) continue;
    primitives.push(lineTo(place(segment.a), place(segment.b), segment.visibility === "hidden" ? "hidden" : "visible"));
  }
  for (const loop of view.cutLoops ?? []) {
    if (loop.length < 2) continue;
    primitives.push({ kind: "polyline", points: loop.map(place), closed: true, role: "cut-outline" });
  }
  for (const line of view.hatch ?? []) primitives.push(lineTo(place(line[0]), place(line[1]), "hatch"));
  for (const line of view.breakLines ?? []) {
    if (line.length < 2) continue;
    primitives.push({ kind: "polyline", points: line.map(place), closed: false, role: "break" });
  }
  if (view.detailCircleRadiusMm !== undefined) {
    primitives.push({ kind: "circle", centreMm: place([0, 0]), radiusMm: view.detailCircleRadiusMm * scale, role: "thin" });
  }
  for (const annotation of view.annotations ?? []) primitives.push(translatePrimitive(scalePrimitive(annotation, scale), placement.originMm));
  if (view.label.length > 0) {
    primitives.push({
      kind: "text",
      atMm: [(placement.boundsMm.min[0] + placement.boundsMm.max[0]) / 2, placement.boundsMm.min[1] - DEFAULT_TEXT_HEIGHT_MM * 1.6],
      text: view.label,
      heightMm: DEFAULT_TEXT_HEIGHT_MM,
      anchor: "middle",
      baseline: "bottom",
      role: "annotation",
      bold: true
    });
  }
  return primitives;
}

/** Scales a primitive about the view origin. Text height scales with it, which is what a detail view wants. */
function scalePrimitive(primitive: SheetPrimitive, scale: number): SheetPrimitive {
  if (scale === 1) return primitive;
  const grow = (point: Vec2): Vec2 => [point[0] * scale, point[1] * scale];
  switch (primitive.kind) {
    case "polyline": return { ...primitive, points: primitive.points.map(grow) };
    case "filled": return { ...primitive, points: primitive.points.map(grow) };
    case "circle": return { ...primitive, centreMm: grow(primitive.centreMm), radiusMm: primitive.radiusMm * scale };
    case "arc": return { ...primitive, centreMm: grow(primitive.centreMm), radiusMm: primitive.radiusMm * scale };
    case "text": return { ...primitive, atMm: grow(primitive.atMm) };
  }
}

/**
 * The cutting-plane line a section view is taken on, drawn on the PARENT view: the long-dash line along the cut, an
 * arrowhead at each end pointing the way the section is viewed, and the section letter beside each arrow.
 */
export function cuttingPlanePrimitives(label: string, fromMm: Vec2, toMm: Vec2, viewDirectionMm: Vec2, options: { readonly textHeightMm?: number; readonly arrowLengthMm?: number } = {}): readonly SheetPrimitive[] {
  const textHeightMm = options.textHeightMm ?? DEFAULT_TEXT_HEIGHT_MM;
  const arrowLengthMm = options.arrowLengthMm ?? textHeightMm * 2.4;
  const length = Math.hypot(viewDirectionMm[0], viewDirectionMm[1]);
  const unit: Vec2 = length < 1e-9 ? [0, 1] : [viewDirectionMm[0] / length, viewDirectionMm[1] / length];
  const letter = label.includes("-") ? (label.split("-")[0] ?? label) : label;
  const primitives: SheetPrimitive[] = [lineTo(fromMm, toMm, "cutting-plane")];
  for (const end of [fromMm, toMm]) {
    // The arrow starts at the cutting line and points the way the cut is looked at, so its tail is the far side.
    const tail: Vec2 = [end[0] - unit[0] * arrowLengthMm, end[1] - unit[1] * arrowLengthMm];
    primitives.push(lineTo(end, tail, "cutting-plane"));
    primitives.push(arrowHead(tail, end, textHeightMm, "cutting-plane"));
    primitives.push({
      kind: "text",
      atMm: [tail[0] - unit[0] * textHeightMm * 1.4, tail[1] - unit[1] * textHeightMm * 1.4],
      text: letter,
      heightMm: textHeightMm * 1.2,
      anchor: "middle",
      baseline: "middle",
      role: "annotation",
      bold: true
    });
  }
  return primitives;
}

/** The circle and letter a detail view is taken from, drawn on the parent view. */
export function detailCirclePrimitives(label: string, centreMm: Vec2, radiusMm: number, options: { readonly textHeightMm?: number } = {}): readonly SheetPrimitive[] {
  const textHeightMm = options.textHeightMm ?? DEFAULT_TEXT_HEIGHT_MM;
  return [
    { kind: "circle", centreMm, radiusMm, role: "thin" },
    lineTo([centreMm[0] + radiusMm * 0.707, centreMm[1] + radiusMm * 0.707], [centreMm[0] + radiusMm * 1.3, centreMm[1] + radiusMm * 1.3], "thin"),
    { kind: "text", atMm: [centreMm[0] + radiusMm * 1.4, centreMm[1] + radiusMm * 1.4], text: label, heightMm: textHeightMm * 1.2, anchor: "start", baseline: "bottom", role: "annotation", bold: true }
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Sheet furniture
// ---------------------------------------------------------------------------------------------------------------------

function sheetFurniture(spec: SheetSpec): readonly SheetPrimitive[] {
  const primitives: SheetPrimitive[] = [];
  const { widthMm, heightMm } = spec.size;
  primitives.push(rectangle(MARGIN_FILING_MM, MARGIN_MM, widthMm - MARGIN_FILING_MM - MARGIN_MM, heightMm - MARGIN_MM * 2, "frame"));
  primitives.push(...zoneGrid(spec));
  primitives.push(...titleBlock(spec));
  primitives.push(...revisionTable(spec));
  primitives.push(...generalNotes(spec));
  return primitives;
}

/** The lettered and numbered zone grid around the border, as ISO 5457 lays it out. */
function zoneGrid(spec: SheetSpec): readonly SheetPrimitive[] {
  const { widthMm, heightMm } = spec.size;
  const innerX = MARGIN_FILING_MM;
  const innerWidth = widthMm - MARGIN_FILING_MM - MARGIN_MM;
  const innerHeight = heightMm - MARGIN_MM * 2;
  const columns = Math.max(2, Math.round(innerWidth / 70));
  const rows = Math.max(2, Math.round(innerHeight / 70));
  const letters = "ABCDEFGHJKLMNPRSTUVWXYZ";
  const primitives: SheetPrimitive[] = [];
  const textHeightMm = 3;
  for (let column = 0; column < columns; column += 1) {
    const x = innerX + (innerWidth * (column + 0.5)) / columns;
    const label = letters[column] ?? String(column + 1);
    primitives.push({ kind: "text", atMm: [x, heightMm - MARGIN_MM + 1.5], text: label, heightMm: textHeightMm, anchor: "middle", baseline: "bottom", role: "thin" });
    primitives.push({ kind: "text", atMm: [x, MARGIN_MM - 1.5], text: label, heightMm: textHeightMm, anchor: "middle", baseline: "top", role: "thin" });
    if (column > 0) {
      const edge = innerX + (innerWidth * column) / columns;
      primitives.push(lineTo([edge, heightMm - MARGIN_MM], [edge, heightMm - MARGIN_MM + 4], "thin"));
      primitives.push(lineTo([edge, MARGIN_MM], [edge, MARGIN_MM - 4], "thin"));
    }
  }
  for (let row = 0; row < rows; row += 1) {
    const y = MARGIN_MM + (innerHeight * (row + 0.5)) / rows;
    const label = String(rows - row);
    primitives.push({ kind: "text", atMm: [MARGIN_FILING_MM - 1.5, y], text: label, heightMm: textHeightMm, anchor: "end", baseline: "middle", role: "thin" });
    primitives.push({ kind: "text", atMm: [widthMm - MARGIN_MM + 1.5, y], text: label, heightMm: textHeightMm, anchor: "start", baseline: "middle", role: "thin" });
    if (row > 0) {
      const edge = MARGIN_MM + (innerHeight * row) / rows;
      primitives.push(lineTo([MARGIN_FILING_MM, edge], [MARGIN_FILING_MM - 4, edge], "thin"));
      primitives.push(lineTo([widthMm - MARGIN_MM, edge], [widthMm - MARGIN_MM + 4, edge], "thin"));
    }
  }
  return primitives;
}

/** The first- or third-angle projection symbol: the truncated cone, seen in two views, placed as the standard draws it. */
export function projectionSymbolPrimitives(standard: ProjectionStandard, centreMm: Vec2, heightMm = 9): readonly SheetPrimitive[] {
  const half = heightMm / 2;
  const coneHalfSmall = half * 0.45;
  const gap = heightMm * 0.6;
  // The circle view sits on the side the standard projects it to: right of the cone in third angle, left in first.
  const coneX = standard === "third-angle" ? centreMm[0] - gap - half : centreMm[0] + gap + half;
  const circleX = standard === "third-angle" ? centreMm[0] + gap + half * 0.8 : centreMm[0] - gap - half * 0.8;
  return [
    { kind: "polyline", points: [[coneX - half * 0.9, centreMm[1] - half], [coneX + half * 0.9, centreMm[1] - coneHalfSmall], [coneX + half * 0.9, centreMm[1] + coneHalfSmall], [coneX - half * 0.9, centreMm[1] + half]], closed: true, role: "thin" },
    { kind: "circle", centreMm: [circleX, centreMm[1]], radiusMm: half, role: "thin" },
    { kind: "circle", centreMm: [circleX, centreMm[1]], radiusMm: coneHalfSmall, role: "thin" }
  ];
}

function titleBlock(spec: SheetSpec): readonly SheetPrimitive[] {
  const box = titleBlockBox(spec);
  const fields = spec.titleBlock;
  const { xMm: x, yMm: y, widthMm: width, heightMm: height } = box;
  const textHeightMm = 2.5;
  const primitives: SheetPrimitive[] = [rectangle(x, y, width, height, "frame")];
  const rowTops = [height - 11, height - 18, height - 25, height - 32];
  for (const top of rowTops) primitives.push(lineTo([x, y + top], [x + width, y + top], "thin"));
  const columnX = x + width * 0.55;
  primitives.push(lineTo([columnX, y], [columnX, y + height - 11], "thin"));
  const label = (atX: number, atY: number, text: string, anchor: "start" | "middle" | "end" = "start"): SheetPrimitive =>
    ({ kind: "text", atMm: [atX, atY], text, heightMm: textHeightMm, anchor, baseline: "middle", role: "annotation" });
  primitives.push({ kind: "text", atMm: [x + 2.5, y + height - 5.5], text: fitText(fields.title, width * 0.62, 4.5), heightMm: 4.5, anchor: "start", baseline: "middle", role: "annotation", bold: true });
  primitives.push(label(x + width - 2.5, y + height - 5.5, fields.organization, "end"));
  primitives.push(label(x + 2.5, y + height - 14.5, `DWG ${fields.drawingNumber}`));
  primitives.push(label(columnX + 2.5, y + height - 14.5, `REV ${fields.revision}`));
  primitives.push(label(x + width - 2.5, y + height - 14.5, `SHEET ${spec.sheetNumber} OF ${spec.sheetCount}`, "end"));
  primitives.push(label(x + 2.5, y + height - 21.5, `MATERIAL ${fields.material}`));
  primitives.push(label(columnX + 2.5, y + height - 21.5, `FINISH ${fields.finish}`));
  primitives.push(label(x + 2.5, y + height - 28.5, `UNITS ${spec.unitsText ?? "mm"} · ${spec.draftingStandard.toUpperCase()} · ${spec.standard.toUpperCase()}`));
  primitives.push(label(columnX + 2.5, y + height - 28.5, `SIZE ${spec.size.name}${spec.scaleText === undefined ? "" : ` · SCALE ${spec.scaleText}`}`));
  primitives.push(label(x + 2.5, y + height - 35, `UNLESS OTHERWISE SPECIFIED: ${fields.generalTolerance}`));
  primitives.push(label(x + 2.5, y + 3.5, `DRAWN ${fields.drawnBy} · CHECKED ${fields.checkedBy} · APPROVED ${fields.approvedBy}${fields.date === "" ? "" : ` · ${fields.date}`}`));
  const statusWidth = textWidthMm(fields.status, 3.4) + 5;
  primitives.push(rectangle(x + width - statusWidth - 2, y + 1.5, statusWidth, 6.5, "thin"));
  primitives.push({ kind: "text", atMm: [x + width - statusWidth / 2 - 2, y + 4.75], text: fields.status, heightMm: 3.4, anchor: "middle", baseline: "middle", role: "annotation", bold: true });
  // Beside the sheet size, clear of the status box in the corner below it.
  primitives.push(...projectionSymbolPrimitives(spec.standard, [x + width - 14, y + height - 28.5], 5));
  return primitives;
}

function revisionTable(spec: SheetSpec): readonly SheetPrimitive[] {
  const rows = spec.revisions ?? [];
  if (rows.length === 0) return [];
  const box = titleBlockBox(spec);
  const widthMm = box.widthMm;
  const rowHeightMm = 5;
  const x = box.xMm;
  const y = box.yMm + box.heightMm;
  const height = rowHeightMm * (rows.length + 1);
  const primitives: SheetPrimitive[] = [rectangle(x, y, widthMm, height, "thin")];
  const columns = [10, 24, widthMm - 10 - 24 - 20, 20];
  let cursor = x;
  for (let index = 0; index < columns.length - 1; index += 1) {
    cursor += columns[index] ?? 0;
    primitives.push(lineTo([cursor, y], [cursor, y + height], "thin"));
  }
  const headings = ["REV", "DATE", "DESCRIPTION", "BY"];
  const textHeightMm = 2.3;
  let headingX = x;
  headings.forEach((heading, index) => {
    primitives.push({ kind: "text", atMm: [headingX + 1.5, y + height - rowHeightMm / 2], text: heading, heightMm: textHeightMm, anchor: "start", baseline: "middle", role: "annotation", bold: true });
    headingX += columns[index] ?? 0;
  });
  rows.forEach((row, index) => {
    const centreY = y + height - rowHeightMm * (index + 2) + rowHeightMm / 2;
    primitives.push(lineTo([x, centreY + rowHeightMm / 2], [x + widthMm, centreY + rowHeightMm / 2], "thin"));
    const values = [row.revision, row.date, row.description, row.by];
    let cellX = x;
    values.forEach((value, column) => {
      primitives.push({ kind: "text", atMm: [cellX + 1.5, centreY], text: value, heightMm: textHeightMm, anchor: "start", baseline: "middle", role: "annotation" });
      cellX += columns[column] ?? 0;
    });
  });
  return primitives;
}

function generalNotes(spec: SheetSpec): readonly SheetPrimitive[] {
  const notes = spec.notes ?? [];
  if (notes.length === 0) return [];
  const area = drawingArea(spec);
  const textHeightMm = 2.8;
  const primitives: SheetPrimitive[] = [{
    kind: "text",
    atMm: [area.xMm + 3, area.yMm + area.heightMm - 3],
    text: "NOTES:",
    heightMm: textHeightMm,
    anchor: "start",
    baseline: "top",
    role: "annotation",
    bold: true
  }];
  notes.forEach((note, index) => {
    primitives.push({
      kind: "text",
      atMm: [area.xMm + 3, area.yMm + area.heightMm - 3 - textHeightMm * 1.8 * (index + 1)],
      text: `${index + 1}. ${note}`,
      heightMm: textHeightMm,
      anchor: "start",
      baseline: "top",
      role: "annotation"
    });
  });
  return primitives;
}

/** The area a set of primitives actually occupies, for a caller that wants to check a sheet is not overfull. */
export function sheetBounds(result: SheetResult): { readonly min: Vec2; readonly max: Vec2 } | undefined {
  return primitiveBounds(result.primitives);
}
