import { LINE_ROLES, lineStyle, type LineRole, type SheetPrimitive } from "./sheet-geometry.js";
import type { SheetResult } from "./sheet.js";

/**
 * DXF for a drawing sheet, so a shop can open it.
 *
 * The file is an ASCII DXF R2000 (AC1015) with the sheet in model space in millimetres, written in the same shape as the
 * sketch DXF writer in workbench-sketch: a HEADER with the unit variables and a handle seed, the symbol TABLES, the two
 * standard blocks, the ENTITIES, and an OBJECTS section with the group dictionary.
 *
 * Each line role becomes its own layer with its own line type and lineweight, named PS3D-VISIBLE, PS3D-HIDDEN and so on.
 * A shop can then turn the hidden lines off, print the visible outline heavy and the dimensions fine, and get what the
 * drawing intends without editing anything. Dash patterns are written as real DXF line types in millimetres rather than
 * being exploded into short segments, so the pattern stays a property of the line and the shop can change it.
 *
 * Text is written as TEXT entities in the STANDARD style. A DXF reader that only understands curves, including this
 * project's own, reads the geometry and reports the text as skipped; the geometry is complete without it, because every
 * drafting symbol on the sheet is drawn as strokes rather than set in a font.
 */

export interface DxfExportOptions {
  /** A comment on the first line of the file. */
  readonly title?: string;
}

const MODEL_SPACE_RECORD = "1F";
const OWNER_ROOT = "0";
const TEXT_STYLE = "PS3D-STANDARD";

class DxfWriter {
  private readonly lines: string[] = [];
  private nextHandle = 0x200;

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

function num(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const text = value.toFixed(6);
  const trimmed = text.includes(".") ? text.replace(/0+$/u, "").replace(/\.$/u, "") : text;
  return trimmed === "-0" ? "0" : trimmed;
}

interface LineTypeDefinition {
  readonly name: string;
  readonly description: string;
  readonly dashMm: readonly number[];
}

/** One line type per distinct dash pattern used by the roles, with CONTINUOUS always present. */
function lineTypeDefinitions(): readonly LineTypeDefinition[] {
  const byName = new Map<string, LineTypeDefinition>();
  byName.set("CONTINUOUS", { name: "CONTINUOUS", description: "Solid line", dashMm: [] });
  for (const role of LINE_ROLES) {
    const style = lineStyle(role);
    if (byName.has(style.lineType)) continue;
    byName.set(style.lineType, {
      name: style.lineType,
      description: style.dashMm.length === 0 ? "Solid line" : `Pattern ${style.dashMm.map((value) => value.toFixed(1)).join("/")} mm`,
      dashMm: style.dashMm
    });
  }
  return [...byName.values()];
}

export function sheetToDxf(sheet: SheetResult, options: DxfExportOptions = {}): string {
  const body = new DxfWriter();
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  const extend = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  const begin = (type: string, subclass: string, role: LineRole): void => {
    const style = lineStyle(role);
    body.pair(0, type);
    body.pair(5, body.handle());
    body.pair(330, MODEL_SPACE_RECORD);
    body.pair(100, "AcDbEntity");
    body.pair(8, style.layer);
    body.pair(100, subclass);
  };
  for (const primitive of sheet.primitives) {
    switch (primitive.kind) {
      case "polyline": {
        const points = primitive.points;
        if (points.length < 2) break;
        for (const point of points) extend(point[0], point[1]);
        if (points.length === 2 && !primitive.closed) {
          const a = points[0];
          const b = points[1];
          if (a === undefined || b === undefined) break;
          begin("LINE", "AcDbLine", primitive.role);
          body.pair(10, a[0]); body.pair(20, a[1]); body.pair(30, 0);
          body.pair(11, b[0]); body.pair(21, b[1]); body.pair(31, 0);
          break;
        }
        begin("LWPOLYLINE", "AcDbPolyline", primitive.role);
        body.intPair(90, points.length);
        body.intPair(70, primitive.closed ? 1 : 0);
        for (const point of points) { body.pair(10, point[0]); body.pair(20, point[1]); }
        break;
      }
      case "filled": {
        const points = primitive.points;
        if (points.length < 3) break;
        for (const point of points) extend(point[0], point[1]);
        // SOLID takes four corners in a Z order; a triangle repeats its third corner as the fourth.
        const a = points[0]; const b = points[1]; const c = points[2];
        const d = points[3] ?? points[2];
        if (a === undefined || b === undefined || c === undefined || d === undefined) break;
        begin("SOLID", "AcDbTrace", primitive.role);
        body.pair(10, a[0]); body.pair(20, a[1]); body.pair(30, 0);
        body.pair(11, b[0]); body.pair(21, b[1]); body.pair(31, 0);
        body.pair(12, c[0]); body.pair(22, c[1]); body.pair(32, 0);
        body.pair(13, d[0]); body.pair(23, d[1]); body.pair(33, 0);
        break;
      }
      case "circle": {
        extend(primitive.centreMm[0] - primitive.radiusMm, primitive.centreMm[1] - primitive.radiusMm);
        extend(primitive.centreMm[0] + primitive.radiusMm, primitive.centreMm[1] + primitive.radiusMm);
        begin("CIRCLE", "AcDbCircle", primitive.role);
        body.pair(10, primitive.centreMm[0]); body.pair(20, primitive.centreMm[1]); body.pair(30, 0);
        body.pair(40, primitive.radiusMm);
        break;
      }
      case "arc": {
        extend(primitive.centreMm[0] - primitive.radiusMm, primitive.centreMm[1] - primitive.radiusMm);
        extend(primitive.centreMm[0] + primitive.radiusMm, primitive.centreMm[1] + primitive.radiusMm);
        begin("ARC", "AcDbCircle", primitive.role);
        body.pair(10, primitive.centreMm[0]); body.pair(20, primitive.centreMm[1]); body.pair(30, 0);
        body.pair(40, primitive.radiusMm);
        body.pair(100, "AcDbArc");
        // A DXF arc always runs anticlockwise from its start angle to its end angle, which is how the sheet states it too.
        body.pair(50, degrees(primitive.startDeg));
        body.pair(51, degrees(primitive.endDeg));
        break;
      }
      case "text": {
        if (primitive.text.length === 0) break;
        extend(primitive.atMm[0], primitive.atMm[1]);
        begin("TEXT", "AcDbText", primitive.role);
        body.pair(10, primitive.atMm[0]); body.pair(20, primitive.atMm[1]); body.pair(30, 0);
        body.pair(40, primitive.heightMm);
        body.pair(1, primitive.text);
        body.pair(50, degrees(primitive.rotationDeg ?? 0));
        body.pair(7, TEXT_STYLE);
        const horizontal = primitive.anchor === "middle" ? 1 : primitive.anchor === "end" ? 2 : 0;
        body.intPair(72, horizontal);
        body.pair(11, primitive.atMm[0]); body.pair(21, primitive.atMm[1]); body.pair(31, 0);
        // The vertical justification lives after a second subclass marker; that is where the DXF format puts it.
        body.pair(100, "AcDbText");
        body.intPair(73, primitive.baseline === "middle" ? 2 : primitive.baseline === "top" ? 3 : 0);
        break;
      }
    }
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = sheet.widthMm; maxY = sheet.heightMm; }

  const w = new DxfWriter();
  const lineTypes = lineTypeDefinitions();
  w.pair(999, options.title ?? "PS3D CAD Studio production drawing sheet");
  w.pair(0, "SECTION"); w.pair(2, "HEADER");
  w.pair(9, "$ACADVER"); w.pair(1, "AC1015");
  w.pair(9, "$HANDSEED"); w.pair(5, body.handleSeed);
  w.pair(9, "$INSBASE"); w.pair(10, 0); w.pair(20, 0); w.pair(30, 0);
  w.pair(9, "$EXTMIN"); w.pair(10, minX); w.pair(20, minY); w.pair(30, 0);
  w.pair(9, "$EXTMAX"); w.pair(10, maxX); w.pair(20, maxY); w.pair(30, 0);
  w.pair(9, "$LIMMIN"); w.pair(10, 0); w.pair(20, 0);
  w.pair(9, "$LIMMAX"); w.pair(10, sheet.widthMm); w.pair(20, sheet.heightMm);
  w.pair(9, "$MEASUREMENT"); w.intPair(70, 1);
  w.pair(9, "$INSUNITS"); w.intPair(70, 4);
  w.pair(9, "$LUNITS"); w.intPair(70, 2);
  w.pair(9, "$LTSCALE"); w.pair(40, 1);
  w.pair(0, "ENDSEC");

  w.pair(0, "SECTION"); w.pair(2, "TABLES");
  w.pair(0, "TABLE"); w.pair(2, "VPORT"); w.pair(5, "8"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 0); w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "LTYPE"); w.pair(5, "5"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, lineTypes.length);
  lineTypes.forEach((definition, index) => {
    w.pair(0, "LTYPE"); w.pair(5, (0x40 + index).toString(16).toUpperCase()); w.pair(330, "5");
    w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbLinetypeTableRecord");
    w.pair(2, definition.name); w.intPair(70, 0); w.pair(3, definition.description); w.intPair(72, 65);
    const dashes = definition.dashMm.map((value, position) => (position % 2 === 0 ? value : -value));
    w.intPair(73, dashes.length);
    w.pair(40, dashes.reduce((total, value) => total + Math.abs(value), 0));
    for (const dash of dashes) { w.pair(49, dash); w.intPair(74, 0); }
  });
  w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "LAYER"); w.pair(5, "2"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, LINE_ROLES.length);
  LINE_ROLES.forEach((role, index) => {
    const style = lineStyle(role);
    w.pair(0, "LAYER"); w.pair(5, (0x60 + index).toString(16).toUpperCase()); w.pair(330, "2");
    w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbLayerTableRecord");
    w.pair(2, style.layer); w.intPair(70, 0);
    w.intPair(62, style.grey > 0.4 ? 8 : 7);
    w.pair(6, style.lineType);
    // Lineweight is in hundredths of a millimetre, which is how a plotter is told to draw thick and thin.
    w.intPair(370, Math.round(style.widthMm * 100));
  });
  w.pair(0, "ENDTAB");
  w.pair(0, "TABLE"); w.pair(2, "STYLE"); w.pair(5, "3"); w.pair(330, OWNER_ROOT); w.pair(100, "AcDbSymbolTable"); w.intPair(70, 1);
  w.pair(0, "STYLE"); w.pair(5, "16"); w.pair(330, "3"); w.pair(100, "AcDbSymbolTableRecord"); w.pair(100, "AcDbTextStyleTableRecord");
  w.pair(2, TEXT_STYLE); w.intPair(70, 0); w.pair(40, 0); w.pair(41, 1); w.pair(50, 0); w.intPair(71, 0); w.pair(42, 3.5); w.pair(3, "txt"); w.pair(4, "");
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
  for (const [name, record, beginHandle, endHandle] of [["*Model_Space", MODEL_SPACE_RECORD, "20", "21"], ["*Paper_Space", "1B", "1C", "1D"]] as const) {
    w.pair(0, "BLOCK"); w.pair(5, beginHandle); w.pair(330, record); w.pair(100, "AcDbEntity"); w.pair(8, "0"); w.pair(100, "AcDbBlockBegin");
    w.pair(2, name); w.intPair(70, 0); w.pair(10, 0); w.pair(20, 0); w.pair(30, 0); w.pair(3, name); w.pair(1, "");
    w.pair(0, "ENDBLK"); w.pair(5, endHandle); w.pair(330, record); w.pair(100, "AcDbEntity"); w.pair(8, "0"); w.pair(100, "AcDbBlockEnd");
  }
  w.pair(0, "ENDSEC");
  w.pair(0, "SECTION"); w.pair(2, "ENTITIES");
  const header = w.text();

  const tail = new DxfWriter();
  tail.pair(0, "ENDSEC");
  tail.pair(0, "SECTION"); tail.pair(2, "OBJECTS");
  tail.pair(0, "DICTIONARY"); tail.pair(5, "C"); tail.pair(330, OWNER_ROOT); tail.pair(100, "AcDbDictionary"); tail.intPair(281, 1); tail.pair(3, "ACAD_GROUP"); tail.pair(350, "D");
  tail.pair(0, "DICTIONARY"); tail.pair(5, "D"); tail.pair(330, "C"); tail.pair(100, "AcDbDictionary"); tail.intPair(281, 1);
  tail.pair(0, "ENDSEC");
  tail.pair(0, "EOF");
  return `${header}${body.text()}${tail.text()}`;
}

/**
 * Every sheet of a drawing as its own DXF text, because model space holds one sheet. The file names follow the drawing
 * number and the sheet number so a shop can tell which is which.
 */
export function drawingToDxfSheets(sheets: readonly SheetResult[], drawingNumber: string, options: DxfExportOptions = {}): readonly { readonly fileName: string; readonly text: string }[] {
  return sheets.map((sheet, index) => ({
    fileName: `${drawingNumber}-sheet-${index + 1}.dxf`,
    text: sheetToDxf(sheet, { title: `${options.title ?? "PS3D CAD Studio production drawing"} sheet ${index + 1} of ${sheets.length}` })
  }));
}

function degrees(angle: number): number {
  const wrapped = ((angle % 360) + 360) % 360;
  return wrapped;
}
