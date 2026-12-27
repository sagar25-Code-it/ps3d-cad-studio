import type { DrawingSettings, PartIntent, Vec2 } from "../../workbench-core/src/index.js";
import type { FlatLayout } from "../../workbench-geometry/src/flat-pattern.js";
import { createAutomaticDrawingPlan, drawingSheetMetrics, type DrawingGenerationPlan, type DrawingViewId, type Point } from "./index.js";

/**
 * A drawing sheet and a sheet-metal flat pattern as ASCII DXF R2000 (AC1015), which is what a drawing office, a laser
 * cutter and a press brake all read. The structure, the handle seeding and the unit handling follow the sketch writer
 * in packages/workbench-sketch/src/dxf.ts, so a file from either side of the app opens the same way.
 *
 * Everything on a sheet is written as plain geometry and text: a dimension is its witness lines, its dimension line,
 * its arrowheads and its text, not an associative DIMENSION entity. That is deliberate and is said in the app: an
 * associative dimension would claim a measurement the receiving program would recompute from geometry we did not give
 * it, and a wrong recomputed number on a drawing is worse than a correct piece of text.
 */

export type SheetUnits = "mm" | "in";

/** The layers a drawing sheet uses, in the order a drawing office expects to find them. */
export const SHEET_LAYERS: readonly { readonly name: string; readonly color: number; readonly lineType: string }[] = [
  { name: "0", color: 7, lineType: "CONTINUOUS" },
  { name: "OUTLINE", color: 7, lineType: "CONTINUOUS" },
  { name: "HIDDEN", color: 8, lineType: "DASHED" },
  { name: "CENTER", color: 4, lineType: "CENTER" },
  { name: "SECTION", color: 3, lineType: "CONTINUOUS" },
  { name: "DIMENSIONS", color: 1, lineType: "CONTINUOUS" },
  { name: "TEXT", color: 2, lineType: "CONTINUOUS" },
  { name: "GDT", color: 5, lineType: "CONTINUOUS" },
  { name: "FRAME", color: 7, lineType: "CONTINUOUS" }
];

/** The layers a flat pattern uses: the cut contour, and the bend lines a press brake reads separately. */
export const FLAT_PATTERN_LAYERS: readonly { readonly name: string; readonly color: number; readonly lineType: string }[] = [
  { name: "0", color: 7, lineType: "CONTINUOUS" },
  { name: "OUTLINE", color: 7, lineType: "CONTINUOUS" },
  { name: "BEND", color: 1, lineType: "DASHED" },
  { name: "TEXT", color: 2, lineType: "CONTINUOUS" }
];

export type SheetEntity =
  | { readonly kind: "line"; readonly layer: string; readonly start: Vec2; readonly end: Vec2 }
  | { readonly kind: "circle"; readonly layer: string; readonly center: Vec2; readonly radius: number }
  | { readonly kind: "arc"; readonly layer: string; readonly center: Vec2; readonly radius: number; readonly startAngleDeg: number; readonly endAngleDeg: number }
  | { readonly kind: "polyline"; readonly layer: string; readonly points: readonly Vec2[]; readonly closed: boolean }
  | { readonly kind: "text"; readonly layer: string; readonly at: Vec2; readonly heightMm: number; readonly value: string; readonly align?: "left" | "center" | "right"; readonly rotationDeg?: number };

export interface SheetModel {
  readonly title: string;
  readonly units: SheetUnits;
  /** The sheet itself in millimetres, which is what $EXTMAX carries after the unit conversion. */
  readonly widthMm: number;
  readonly heightMm: number;
  readonly layers: readonly { readonly name: string; readonly color: number; readonly lineType: string }[];
  readonly entities: readonly SheetEntity[];
}

const MODEL_SPACE_RECORD = "1F";
const OWNER_ROOT = "0";
const MM_PER_INCH = 25.4;

/** Number text with at most 9 decimals and no trailing zeros, the same shape the sketch writer uses. */
function num(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const text = value.toFixed(9);
  const trimmed = text.includes(".") ? text.replace(/0+$/u, "").replace(/\.$/u, "") : text;
  return trimmed === "-0" ? "0" : trimmed;
}

class SheetWriter {
  private readonly lines: string[] = [];
  private nextHandle = 0x100;

  pair(code: number, value: string | number): void {
    this.lines.push(String(code), typeof value === "number" ? num(value) : value);
  }

  intPair(code: number, value: number): void {
    this.lines.push(String(code), String(Math.trunc(value)));
  }

  handle(): string {
    const text = this.nextHandle.toString(16).toUpperCase();
    this.nextHandle += 1;
    return text;
  }

  get handleSeed(): string {
    return this.nextHandle.toString(16).toUpperCase();
  }

  text(): string {
    return `${this.lines.join("\n")}\n`;
  }
}

/** A drawing sheet or a flat pattern as DXF text. */
export function writeSheetDxf(model: SheetModel): string {
  const factor = model.units === "in" ? 1 / MM_PER_INCH : 1;
  const at = (point: Vec2): Vec2 => [point[0] * factor, point[1] * factor];
  const layerNames = new Set(model.layers.map((layer) => layer.name));
  const body = new SheetWriter();
  const common = (type: string, subclass: string, layer: string, lineType: string | undefined): void => {
    body.pair(0, type);
    body.pair(5, body.handle());
    body.pair(330, MODEL_SPACE_RECORD);
    body.pair(100, "AcDbEntity");
    // An entity on a layer the file does not define would open with no layer at all, so it falls back to layer 0.
    body.pair(8, layerNames.has(layer) ? layer : "0");
    if (lineType !== undefined && lineType !== "CONTINUOUS") body.pair(6, lineType);
    body.pair(100, subclass);
  };
  const lineTypeOf = (layer: string): string | undefined => model.layers.find((entry) => entry.name === layer)?.lineType;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const note = (point: Vec2): void => {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
  };

  for (const entity of model.entities) {
    const lineType = lineTypeOf(entity.layer);
    switch (entity.kind) {
      case "line": {
        common("LINE", "AcDbLine", entity.layer, lineType);
        const a = at(entity.start);
        const b = at(entity.end);
        note(a);
        note(b);
        body.pair(10, a[0]); body.pair(20, a[1]); body.pair(30, 0);
        body.pair(11, b[0]); body.pair(21, b[1]); body.pair(31, 0);
        break;
      }
      case "circle": {
        common("CIRCLE", "AcDbCircle", entity.layer, lineType);
        const c = at(entity.center);
        const r = entity.radius * factor;
        note([c[0] - r, c[1] - r]);
        note([c[0] + r, c[1] + r]);
        body.pair(10, c[0]); body.pair(20, c[1]); body.pair(30, 0); body.pair(40, r);
        break;
      }
      case "arc": {
        common("ARC", "AcDbCircle", entity.layer, lineType);
        const c = at(entity.center);
        const r = entity.radius * factor;
        note([c[0] - r, c[1] - r]);
        note([c[0] + r, c[1] + r]);
        body.pair(10, c[0]); body.pair(20, c[1]); body.pair(30, 0); body.pair(40, r);
        body.pair(100, "AcDbArc");
        body.pair(50, entity.startAngleDeg); body.pair(51, entity.endAngleDeg);
        break;
      }
      case "polyline": {
        if (entity.points.length < 2) break;
        common("LWPOLYLINE", "AcDbPolyline", entity.layer, lineType);
        body.intPair(90, entity.points.length);
        body.intPair(70, entity.closed ? 1 : 0);
        for (const point of entity.points) {
          const p = at(point);
          note(p);
          body.pair(10, p[0]); body.pair(20, p[1]);
        }
        break;
      }
      case "text": {
        common("TEXT", "AcDbText", entity.layer, lineType);
        const p = at(entity.at);
        note(p);
        body.pair(10, p[0]); body.pair(20, p[1]); body.pair(30, 0);
        body.pair(40, entity.heightMm * factor);
        body.pair(1, dxfText(entity.value));
        if (entity.rotationDeg !== undefined && entity.rotationDeg !== 0) body.pair(50, entity.rotationDeg);
        body.pair(7, "STANDARD");
        const justification = entity.align === "center" ? 1 : entity.align === "right" ? 2 : 0;
        if (justification !== 0) {
          body.intPair(72, justification);
          // A justified TEXT carries its alignment point in group 11, and readers ignore group 10 once 72 is set.
          body.pair(11, p[0]); body.pair(21, p[1]); body.pair(31, 0);
        }
        body.pair(100, "AcDbText");
        break;
      }
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = model.widthMm * factor;
    maxY = model.heightMm * factor;
  }

  const w = new SheetWriter();
  w.pair(999, model.title);
  w.pair(0, "SECTION"); w.pair(2, "HEADER");
  w.pair(9, "$ACADVER"); w.pair(1, "AC1015");
  w.pair(9, "$HANDSEED"); w.pair(5, body.handleSeed);
  w.pair(9, "$INSBASE"); w.pair(10, 0); w.pair(20, 0); w.pair(30, 0);
  w.pair(9, "$EXTMIN"); w.pair(10, minX); w.pair(20, minY); w.pair(30, 0);
  w.pair(9, "$EXTMAX"); w.pair(10, maxX); w.pair(20, maxY); w.pair(30, 0);
  w.pair(9, "$MEASUREMENT"); w.intPair(70, model.units === "in" ? 0 : 1);
  w.pair(9, "$INSUNITS"); w.intPair(70, model.units === "in" ? 1 : 4);
  w.pair(9, "$LUNITS"); w.intPair(70, 2);
  w.pair(0, "ENDSEC");

  const dashLength = (value: number): number => value * factor;
  w.pair(0, "SECTION"); w.pair(2, "TABLES");
  w.pair(0, "TABLE"); w.pair(2, "VPORT"); w.pair(5, "8"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 0); w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "LTYPE"); w.pair(5, "5"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 3);
  w.pair(0, "LTYPE"); w.pair(5, "14"); w.pair(330, "5"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbLinetypeTableRecord"); w.pair(2, "CONTINUOUS"); w.intPair(70, 0); w.pair(3, "Solid line"); w.intPair(72, 65); w.intPair(73, 0); w.pair(40, 0);
  w.pair(0, "LTYPE"); w.pair(5, "15"); w.pair(330, "5"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbLinetypeTableRecord"); w.pair(2, "DASHED"); w.intPair(70, 0); w.pair(3, "Dashed __ __ __"); w.intPair(72, 65); w.intPair(73, 2); w.pair(40, dashLength(6)); w.pair(49, dashLength(4)); w.intPair(74, 0); w.pair(49, dashLength(-2)); w.intPair(74, 0);
  w.pair(0, "LTYPE"); w.pair(5, "17"); w.pair(330, "5"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbLinetypeTableRecord"); w.pair(2, "CENTER"); w.intPair(70, 0); w.pair(3, "Centre ____ _ ____"); w.intPair(72, 65); w.intPair(73, 4); w.pair(40, dashLength(16)); w.pair(49, dashLength(10)); w.intPair(74, 0); w.pair(49, dashLength(-2)); w.intPair(74, 0); w.pair(49, dashLength(2)); w.intPair(74, 0); w.pair(49, dashLength(-2)); w.intPair(74, 0);
  w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "LAYER"); w.pair(5, "2"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, model.layers.length);
  model.layers.forEach((layer, index) => {
    w.pair(0, "LAYER"); w.pair(5, (0x20 + index).toString(16).toUpperCase()); w.pair(330, "2"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbLayerTableRecord");
    w.pair(2, layer.name); w.intPair(70, 0); w.intPair(62, layer.color); w.pair(6, layer.lineType);
  });
  w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "STYLE"); w.pair(5, "3"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 1);
  w.pair(0, "STYLE"); w.pair(5, "16"); w.pair(330, "3"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbTextStyleTableRecord"); w.pair(2, "STANDARD"); w.intPair(70, 0); w.pair(40, 0); w.pair(41, 1); w.pair(50, 0); w.intPair(71, 0); w.pair(42, 2.5); w.pair(3, "txt"); w.pair(4, "");
  w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "VIEW"); w.pair(5, "6"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 0); w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "UCS"); w.pair(5, "7"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 0); w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "APPID"); w.pair(5, "9"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 1);
  w.pair(0, "APPID"); w.pair(5, "12"); w.pair(330, "9"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbRegAppTableRecord"); w.pair(2, "ACAD"); w.intPair(70, 0);
  w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "BLOCK_RECORD"); w.pair(5, "1"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 2);
  w.pair(0, "BLOCK_RECORD"); w.pair(5, MODEL_SPACE_RECORD); w.pair(330, "1"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbBlockTableRecord"); w.pair(2, "*Model_Space"); w.intPair(70, 0); w.intPair(280, 1); w.intPair(281, 0);
  w.pair(0, "BLOCK_RECORD"); w.pair(5, "1B"); w.pair(330, "1"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbBlockTableRecord"); w.pair(2, "*Paper_Space"); w.intPair(70, 0); w.intPair(280, 1); w.intPair(281, 0);
  w.pair(0, "ENDTAB");
  w.pair(0, "ENDSEC");

  w.pair(0, "SECTION"); w.pair(2, "BLOCKS");
  for (const [name, record, begin, end] of [["*Model_Space", MODEL_SPACE_RECORD, "20", "21"], ["*Paper_Space", "1B", "1C", "1D"]] as const) {
    w.pair(0, "BLOCK"); w.pair(5, begin); w.pair(330, record); w.pair(100, "AcDbEntity"); w.pair(8, "0"); w.pair(100, "AcDbBlockBegin"); w.pair(2, name); w.intPair(70, 0); w.pair(10, 0); w.pair(20, 0); w.pair(30, 0); w.pair(3, name); w.pair(1, "");
    w.pair(0, "ENDBLK"); w.pair(5, end); w.pair(330, record); w.pair(100, "AcDbEntity"); w.pair(8, "0"); w.pair(100, "AcDbBlockEnd");
  }
  w.pair(0, "ENDSEC");

  w.pair(0, "SECTION"); w.pair(2, "ENTITIES");
  const objects = new SheetWriter();
  objects.pair(0, "ENDSEC");
  objects.pair(0, "SECTION"); objects.pair(2, "OBJECTS");
  objects.pair(0, "DICTIONARY"); objects.pair(5, "C"); objects.pair(330, OWNER_ROOT); objects.pair(100, "AcDbDictionary"); objects.intPair(281, 1); objects.pair(3, "ACAD_GROUP"); objects.pair(350, "D");
  objects.pair(0, "DICTIONARY"); objects.pair(5, "D"); objects.pair(330, "C"); objects.pair(100, "AcDbDictionary"); objects.intPair(281, 1);
  objects.pair(0, "ENDSEC");
  objects.pair(0, "EOF");
  return `${w.text()}${body.text()}${objects.text()}`;
}

/** DXF text has no escape for a newline inside a TEXT value, so one is written as the line break code readers expect. */
function dxfText(value: string): string {
  return value.replace(/\r?\n/gu, "\\P");
}

// ---------------------------------------------------------------------------------------------------------------------
// Flat patterns
// ---------------------------------------------------------------------------------------------------------------------

export interface FlatPatternDxfOptions {
  readonly units?: SheetUnits;
  readonly title?: string;
  /** A label written beside the pattern, such as the part name and the material thickness. */
  readonly label?: string;
}

/**
 * A sheet-metal flat pattern: every outline as one closed polyline on OUTLINE, which is what a cutting machine needs to
 * see a contour rather than a pile of separate lines, and every bend line on BEND so a press brake can pick them out.
 */
export function flatPatternSheet(layout: FlatLayout, options: FlatPatternDxfOptions = {}): SheetModel {
  const entities: SheetEntity[] = [];
  for (const outline of layout.outlinesMm) {
    if (outline.length < 2) continue;
    // A closed polyline repeats no point, so a duplicated last point is dropped rather than written as a zero-length edge.
    const points = [...outline];
    const first = points[0]!;
    const last = points[points.length - 1]!;
    if (points.length > 2 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9) points.pop();
    entities.push({ kind: "polyline", layer: "OUTLINE", points, closed: true });
  }
  for (const bend of layout.bendLinesMm) {
    if (bend.length < 2) continue;
    entities.push({ kind: "polyline", layer: "BEND", points: bend, closed: false });
  }
  const bounds = boundsOf(entities);
  if (options.label !== undefined && options.label.length > 0) {
    entities.push({ kind: "text", layer: "TEXT", at: [bounds.minX, bounds.minY - 8], heightMm: 3.5, value: options.label });
  }
  return {
    title: options.title ?? "PS3D CAD Studio sheet metal flat pattern",
    units: options.units ?? "mm",
    widthMm: Math.max(1, bounds.maxX - bounds.minX),
    heightMm: Math.max(1, bounds.maxY - bounds.minY),
    layers: FLAT_PATTERN_LAYERS,
    entities
  };
}

/** The flat pattern written straight out as DXF text. */
export function writeFlatPatternDxf(layout: FlatLayout, options: FlatPatternDxfOptions = {}): string {
  return writeSheetDxf(flatPatternSheet(layout, options));
}

function boundsOf(entities: readonly SheetEntity[]): { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const entity of entities) {
    if (entity.kind !== "polyline") continue;
    for (const [x, y] of entity.points) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Drawing sheets
// ---------------------------------------------------------------------------------------------------------------------

export interface DrawingSheetDxfOptions {
  readonly units?: SheetUnits;
}

/**
 * The drawing sheet the preview shows, as DXF entities: the frame, each view, the dimensions, the datum symbols, the
 * feature control frames and the title block. The sheet's own origin is its bottom left corner, because DXF counts Y
 * upward while the preview counts it downward, so every Y is turned over once here and nowhere else.
 */
export function drawingSheet(part: PartIntent, settings: DrawingSettings, options: DrawingSheetDxfOptions = {}): SheetModel {
  const plan = createAutomaticDrawingPlan(part, settings);
  const metrics = drawingSheetMetrics(part, settings, plan);
  const { sheetWidth, sheetHeight, frame, titleWidth, titleHeight, factor, geometry, positions, effectiveScale, fitAdjusted } = metrics;
  const entities: SheetEntity[] = [];
  const flip = (point: Point): Vec2 => [point.x, sheetHeight - point.y];
  const line = (layer: string, a: Vec2, b: Vec2): void => { entities.push({ kind: "line", layer, start: a, end: b }); };
  const label = (layer: string, at: Vec2, heightMm: number, value: string, align: "left" | "center" | "right" = "left"): void => {
    entities.push({ kind: "text", layer, at, heightMm, value, align });
  };

  // The sheet frame and the border the preview draws.
  entities.push({
    kind: "polyline",
    layer: "FRAME",
    points: [[frame, frame], [sheetWidth - frame, frame], [sheetWidth - frame, sheetHeight - frame], [frame, sheetHeight - frame]],
    closed: true
  });

  for (const view of plan.views) {
    const centre = flip(positions[view.id]);
    appendView(entities, view.id, centre, geometry, plan);
  }

  const dimensionText = (nominalMm: number, kind: string): string => {
    const value = formatLength(nominalMm);
    if (kind === "diameter") return `\u2300${value} \u00b1${formatLength(plan.generalTolerance.linearMm)}`;
    if (kind === "basic") return `[${value}]`;
    return `${value} \u00b1${formatLength(plan.generalTolerance.linearMm)}`;
  };
  for (const record of plan.dimensions) {
    const centre = flip(positions[record.viewId]);
    appendDimension(entities, record.kind, dimensionText(record.nominalMm, record.toleranceSource === "basic" ? "basic" : record.kind), centre, geometry, factor, record.nominalMm);
  }

  // A datum record names the feature it belongs to but not a view, so each symbol hangs off the base view, the way the
  // preview draws it: A and C below the part, B on its left, which keeps the three apart on the sheet.
  for (const datum of plan.datums) {
    appendDatum(entities, datum.label, flip(positions.front), geometry, datum.label === "B" ? "left" : "down");
  }

  for (const [index, gdt] of plan.gdtFrames.entries()) {
    const centre = flip(positions["front"]);
    const at: Vec2 = [centre[0] + geometry.width / 2 + 10, centre[1] - geometry.height / 2 - 6 - index * 9];
    appendControlFrame(entities, at, gdtSymbolText(gdt.characteristic), `${gdt.diameterZone ? "\u2300" : ""}${formatLength(gdt.toleranceMm)}`, gdt.datumReferences);
  }

  // The title block, written as the lines and the text it is made of so the receiving program can edit either.
  const titleX = sheetWidth - frame - titleWidth;
  const titleY = frame;
  entities.push({ kind: "polyline", layer: "FRAME", points: [[titleX, titleY], [titleX + titleWidth, titleY], [titleX + titleWidth, titleY + titleHeight], [titleX, titleY + titleHeight]], closed: true });
  const rows = 4;
  for (let row = 1; row < rows; row += 1) {
    const y = titleY + (titleHeight * row) / rows;
    line("FRAME", [titleX, y], [titleX + titleWidth, y]);
  }
  const scaleLabel = fitAdjusted ? `FIT 1:${formatLength(effectiveScale)}` : `1:${settings.scale}`;
  const rowY = (row: number): number => titleY + titleHeight - (titleHeight * (row + 0.65)) / rows;
  label("TEXT", [titleX + 3, rowY(0)], 3.5, settings.title);
  label("TEXT", [titleX + 3, rowY(1)], 2.5, `SHEET ${settings.sheet} \u00b7 SCALE ${scaleLabel} \u00b7 ${settings.projection.toUpperCase()}`);
  label("TEXT", [titleX + 3, rowY(2)], 2.5, `${plan.draftingStandard} \u00b7 GENERAL TOL \u00b1${formatLength(plan.generalTolerance.linearMm)} mm / \u00b1${formatLength(plan.generalTolerance.angularDeg)}\u00b0`);
  label("TEXT", [titleX + 3, rowY(3)], 2.5, "PS3D CAD STUDIO DRAFT PREVIEW \u00b7 NOT RELEASED");
  label("TEXT", [frame + 3, frame + 2], 2.5, `VIEWS ${plan.views.length} \u00b7 DIMENSIONS ${plan.dimensions.length} \u00b7 GD&T FRAMES ${plan.gdtFrames.length} \u00b7 DATUMS ${plan.datums.length}`);

  return {
    title: `PS3D CAD Studio drawing sheet \u00b7 ${settings.title}`,
    units: options.units ?? "mm",
    widthMm: sheetWidth,
    heightMm: sheetHeight,
    layers: SHEET_LAYERS,
    entities
  };
}

/** The drawing sheet written straight out as DXF text. */
export function writeDrawingSheetDxf(part: PartIntent, settings: DrawingSettings, options: DrawingSheetDxfOptions = {}): string {
  return writeSheetDxf(drawingSheet(part, settings, options));
}

/** One view's own geometry: its outline, its bore, its centre marks, and for a section the hatch boundary it needs. */
function appendView(
  entities: SheetEntity[],
  viewId: DrawingViewId,
  centre: Vec2,
  geometry: { readonly width: number; readonly height: number; readonly thickness: number; readonly radius: number },
  plan: DrawingGenerationPlan
): void {
  const half = (value: number): number => value / 2;
  if (viewId === "front" || viewId === "section-a") {
    const w = half(geometry.width);
    const h = half(geometry.height);
    entities.push({ kind: "polyline", layer: "OUTLINE", points: [[centre[0] - w, centre[1] - h], [centre[0] + w, centre[1] - h], [centre[0] + w, centre[1] + h], [centre[0] - w, centre[1] + h]], closed: true });
    if (geometry.radius > 0) {
      entities.push({ kind: "circle", layer: viewId === "section-a" ? "SECTION" : "OUTLINE", center: centre, radius: geometry.radius });
      appendCentreMark(entities, centre, geometry.radius + 3);
    }
    if (viewId === "section-a") {
      // The cut is marked where the preview marks it: across the parent view, on the section layer.
      entities.push({ kind: "line", layer: "SECTION", start: [centre[0] - w - 4, centre[1]], end: [centre[0] + w + 4, centre[1]] });
    }
    return;
  }
  if (viewId === "top" || viewId === "right") {
    const across = half(viewId === "top" ? geometry.width : geometry.thickness);
    const up = half(viewId === "top" ? geometry.thickness : geometry.height);
    entities.push({ kind: "polyline", layer: "OUTLINE", points: [[centre[0] - across, centre[1] - up], [centre[0] + across, centre[1] - up], [centre[0] + across, centre[1] + up], [centre[0] - across, centre[1] + up]], closed: true });
    if (geometry.radius > 0) {
      // The bore is behind the face in these views, so its two walls are hidden lines, which is what the layer says.
      const offset = geometry.radius;
      if (viewId === "top") {
        entities.push({ kind: "line", layer: "HIDDEN", start: [centre[0] - offset, centre[1] - up], end: [centre[0] - offset, centre[1] + up] });
        entities.push({ kind: "line", layer: "HIDDEN", start: [centre[0] + offset, centre[1] - up], end: [centre[0] + offset, centre[1] + up] });
      } else {
        entities.push({ kind: "line", layer: "HIDDEN", start: [centre[0] - across, centre[1] - offset], end: [centre[0] + across, centre[1] - offset] });
        entities.push({ kind: "line", layer: "HIDDEN", start: [centre[0] - across, centre[1] + offset], end: [centre[0] + across, centre[1] + offset] });
      }
    }
    return;
  }
  // The isometric view is a reference picture, so it is written as the three faces the preview draws, nothing more.
  const w = half(geometry.width);
  const h = half(geometry.height);
  const depth = geometry.thickness;
  const shear = depth * 0.5;
  entities.push({ kind: "polyline", layer: "OUTLINE", points: [[centre[0] - w, centre[1] - h], [centre[0] + w, centre[1] - h], [centre[0] + w, centre[1] + h], [centre[0] - w, centre[1] + h]], closed: true });
  entities.push({ kind: "polyline", layer: "OUTLINE", points: [[centre[0] + w, centre[1] - h], [centre[0] + w + shear, centre[1] - h + shear], [centre[0] + w + shear, centre[1] + h + shear], [centre[0] + w, centre[1] + h]], closed: true });
  entities.push({ kind: "polyline", layer: "OUTLINE", points: [[centre[0] - w, centre[1] + h], [centre[0] + w, centre[1] + h], [centre[0] + w + shear, centre[1] + h + shear], [centre[0] - w + shear, centre[1] + h + shear]], closed: true });
  if (plan.sectionViewEnabled && geometry.radius > 0) entities.push({ kind: "circle", layer: "OUTLINE", center: centre, radius: geometry.radius });
}

function appendCentreMark(entities: SheetEntity[], centre: Vec2, reach: number): void {
  entities.push({ kind: "line", layer: "CENTER", start: [centre[0] - reach, centre[1]], end: [centre[0] + reach, centre[1]] });
  entities.push({ kind: "line", layer: "CENTER", start: [centre[0], centre[1] - reach], end: [centre[0], centre[1] + reach] });
}

/** One dimension as the geometry a drawing office reads: witness lines, a dimension line, arrowheads and the text. */
function appendDimension(
  entities: SheetEntity[],
  kind: string,
  text: string,
  centre: Vec2,
  geometry: { readonly width: number; readonly height: number; readonly radius: number },
  factor: number,
  nominalMm: number
): void {
  if (kind === "diameter") {
    const reach = geometry.radius + 9;
    const from: Vec2 = [centre[0] + geometry.radius * Math.SQRT1_2, centre[1] + geometry.radius * Math.SQRT1_2];
    const corner: Vec2 = [centre[0] + reach, centre[1] + reach];
    entities.push({ kind: "line", layer: "DIMENSIONS", start: from, end: corner });
    entities.push({ kind: "line", layer: "DIMENSIONS", start: corner, end: [corner[0] + 12, corner[1]] });
    appendArrow(entities, from, [from[0] - 1, from[1] - 1]);
    entities.push({ kind: "text", layer: "DIMENSIONS", at: [corner[0] + 1, corner[1] + 1.5], heightMm: 2.8, value: text, align: "left" });
    return;
  }
  const horizontal = kind !== "ordinate" && nominalMm * factor >= geometry.height - 1e-9 ? false : true;
  if (horizontal) {
    const y = centre[1] - geometry.height / 2 - 9;
    const left: Vec2 = [centre[0] - geometry.width / 2, y];
    const right: Vec2 = [centre[0] + geometry.width / 2, y];
    entities.push({ kind: "line", layer: "DIMENSIONS", start: [left[0], centre[1] - geometry.height / 2], end: [left[0], y - 2] });
    entities.push({ kind: "line", layer: "DIMENSIONS", start: [right[0], centre[1] - geometry.height / 2], end: [right[0], y - 2] });
    entities.push({ kind: "line", layer: "DIMENSIONS", start: left, end: right });
    appendArrow(entities, left, right);
    appendArrow(entities, right, left);
    entities.push({ kind: "text", layer: "DIMENSIONS", at: [(left[0] + right[0]) / 2, y + 1.5], heightMm: 2.8, value: text, align: "center" });
    return;
  }
  const x = centre[0] - geometry.width / 2 - 9;
  const bottom: Vec2 = [x, centre[1] - geometry.height / 2];
  const top: Vec2 = [x, centre[1] + geometry.height / 2];
  entities.push({ kind: "line", layer: "DIMENSIONS", start: [centre[0] - geometry.width / 2, bottom[1]], end: [x - 2, bottom[1]] });
  entities.push({ kind: "line", layer: "DIMENSIONS", start: [centre[0] - geometry.width / 2, top[1]], end: [x - 2, top[1]] });
  entities.push({ kind: "line", layer: "DIMENSIONS", start: bottom, end: top });
  appendArrow(entities, bottom, top);
  appendArrow(entities, top, bottom);
  entities.push({ kind: "text", layer: "DIMENSIONS", at: [x - 1.5, (bottom[1] + top[1]) / 2], heightMm: 2.8, value: text, align: "right", rotationDeg: 90 });
}

/** A filled arrowhead is not a DXF primitive, so one is written as the two short strokes a drawing office draws. */
function appendArrow(entities: SheetEntity[], tip: Vec2, towards: Vec2): void {
  const dx = towards[0] - tip[0];
  const dy = towards[1] - tip[1];
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return;
  const unit: Vec2 = [dx / length, dy / length];
  const size = 2.5;
  const spread = 0.42;
  for (const sign of [1, -1]) {
    const x = tip[0] + size * (unit[0] - sign * spread * unit[1]);
    const y = tip[1] + size * (unit[1] + sign * spread * unit[0]);
    entities.push({ kind: "line", layer: "DIMENSIONS", start: tip, end: [x, y] });
  }
}

/** A datum feature symbol: the leader, the box and the letter inside it. */
function appendDatum(
  entities: SheetEntity[],
  letter: string,
  centre: Vec2,
  geometry: { readonly width: number; readonly height: number },
  attachment: string
): void {
  const down = attachment !== "left";
  const anchor: Vec2 = down ? [centre[0], centre[1] - geometry.height / 2] : [centre[0] - geometry.width / 2, centre[1]];
  const lead = 6;
  const box: Vec2 = down ? [anchor[0], anchor[1] - lead] : [anchor[0] - lead, anchor[1]];
  entities.push({ kind: "line", layer: "GDT", start: anchor, end: box });
  const halfWidth = 3;
  const halfHeight = 2.4;
  entities.push({
    kind: "polyline",
    layer: "GDT",
    points: [[box[0] - halfWidth, box[1] - halfHeight], [box[0] + halfWidth, box[1] - halfHeight], [box[0] + halfWidth, box[1] + halfHeight], [box[0] - halfWidth, box[1] + halfHeight]],
    closed: true
  });
  entities.push({ kind: "text", layer: "GDT", at: [box[0], box[1] - 1.4], heightMm: 2.8, value: letter, align: "center" });
}

/** A feature control frame: the compartments, the characteristic, the tolerance and the datum references. */
function appendControlFrame(entities: SheetEntity[], at: Vec2, symbol: string, tolerance: string, datums: readonly string[]): void {
  const height = 6;
  const widths = [7, Math.max(12, tolerance.length * 2.2), ...datums.map(() => 6)];
  let x = at[0];
  for (const width of widths) {
    entities.push({
      kind: "polyline",
      layer: "GDT",
      points: [[x, at[1]], [x + width, at[1]], [x + width, at[1] + height], [x, at[1] + height]],
      closed: true
    });
    x += width;
  }
  const texts = [symbol, tolerance, ...datums];
  let cursor = at[0];
  texts.forEach((value, index) => {
    const width = widths[index] ?? 6;
    entities.push({ kind: "text", layer: "GDT", at: [cursor + width / 2, at[1] + 1.8], heightMm: 2.8, value, align: "center" });
    cursor += width;
  });
}

/** The ASCII stand-in for a GD&T characteristic, because the symbol font is not something a DXF file can carry. */
function gdtSymbolText(characteristic: string): string {
  if (characteristic === "position") return "POS";
  if (characteristic === "flatness") return "FLT";
  if (characteristic === "perpendicularity") return "PERP";
  return characteristic.slice(0, 4).toUpperCase();
}

/** A length with at most three decimals and no trailing zeros, the way a drawing writes one. */
function formatLength(value: number): string {
  const text = value.toFixed(3);
  return text.includes(".") ? text.replace(/0+$/u, "").replace(/\.$/u, "") : text;
}
