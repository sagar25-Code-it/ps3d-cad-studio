import type { Vec2 } from "../../workbench-core/src/index.js";
import { lineStyle, type SheetPrimitive } from "./sheet-geometry.js";
import type { SheetResult } from "./sheet.js";

/**
 * PDF for a drawing, one page per sheet.
 *
 * The page box is the sheet at true size: PDF measures in points, so every millimetre becomes 72/25.4 of a point and a
 * printed page comes out the size the title block says. PDF already measures y upwards from the bottom-left corner, which
 * is how a sheet is measured here, so nothing is mirrored.
 *
 * Text is set in Courier, one of the fourteen faces every PDF viewer carries, and Courier's advance is exactly 0.6 of the
 * character size, which is the ratio this package lays text out with. Nothing is embedded and nothing is fetched.
 *
 * The file is written as ASCII throughout, with any character outside it put out as an octal escape in WinAnsiEncoding.
 * That keeps the cross-reference table's byte offsets equal to character offsets, so the output can be handled as a string
 * and compared in a test; encode it with UTF-8 to get the bytes to write.
 */

export interface PdfExportOptions {
  readonly title?: string;
  readonly author?: string;
  /** The timestamp written into the document information dictionary. */
  readonly generatedAt?: Date;
}

const POINTS_PER_MM = 72 / 25.4;
/** A circle drawn as four cubic Beziers needs its control points this far along the tangent. */
const KAPPA = 0.5522847498307936;

export function sheetToPdf(sheet: SheetResult, options: PdfExportOptions = {}): string {
  return drawingToPdf([sheet], options);
}

/** Every sheet of a drawing as one multi-page PDF. */
export function drawingToPdf(sheets: readonly SheetResult[], options: PdfExportOptions = {}): string {
  const pages = sheets.length === 0 ? [emptySheet()] : sheets;
  const objects: string[] = [];
  const pageObjectNumbers = pages.map((_, index) => 5 + index * 2);
  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objects.push(`<< /Type /Pages /Kids [${pageObjectNumbers.map((number) => `${number} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>`);
  pages.forEach((sheet, index) => {
    const contentNumber = 6 + index * 2;
    const widthPt = sheet.widthMm * POINTS_PER_MM;
    const heightPt = sheet.heightMm * POINTS_PER_MM;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNumber(widthPt)} ${pdfNumber(heightPt)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNumber} 0 R >>`);
    const content = pageContent(sheet);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  const date = options.generatedAt ?? new Date(0);
  objects.push(`<< /Title (${pdfString(options.title ?? "PS3D CAD Studio production drawing")}) /Creator (PS3D CAD Studio) /Producer (PS3D original drawing PDF writer) /Author (${pdfString(options.author ?? "PS3D CAD Studio")}) /CreationDate (${pdfDate(date)}) >>`);
  return assemble(objects, 1, objects.length);
}

function emptySheet(): SheetResult {
  return { widthMm: 297, heightMm: 210, primitives: [], placements: [], notes: ["The drawing has no sheets, so one blank A4 page was written."] };
}

function pageContent(sheet: SheetResult): string {
  const operations: string[] = ["1 J 1 j"];
  let currentWidth = -1;
  let currentDash = "";
  let currentGrey = -1;
  const setStroke = (widthMm: number, dashMm: readonly number[], grey: number): void => {
    const widthPt = Math.max(widthMm * POINTS_PER_MM, 0.1);
    if (widthPt !== currentWidth) { operations.push(`${pdfNumber(widthPt)} w`); currentWidth = widthPt; }
    const dash = dashMm.length === 0 ? "[] 0 d" : `[${dashMm.map((value) => pdfNumber(value * POINTS_PER_MM)).join(" ")}] 0 d`;
    if (dash !== currentDash) { operations.push(dash); currentDash = dash; }
    if (grey !== currentGrey) { operations.push(`${pdfNumber(grey)} G ${pdfNumber(grey)} g`); currentGrey = grey; }
  };
  const at = (point: Vec2): readonly [number, number] => [point[0] * POINTS_PER_MM, point[1] * POINTS_PER_MM];
  for (const primitive of sheet.primitives) {
    const style = lineStyle(primitive.role);
    switch (primitive.kind) {
      case "polyline": {
        const points = primitive.points;
        if (points.length < 2) break;
        setStroke(style.widthMm, style.dashMm, style.grey);
        operations.push(pathOf(points.map(at), primitive.closed), "S");
        break;
      }
      case "filled": {
        const points = primitive.points;
        if (points.length < 3) break;
        setStroke(style.widthMm, [], style.grey);
        operations.push(pathOf(points.map(at), true), "f");
        break;
      }
      case "circle": {
        setStroke(style.widthMm, style.dashMm, style.grey);
        operations.push(circlePath(at(primitive.centreMm), primitive.radiusMm * POINTS_PER_MM), "S");
        break;
      }
      case "arc": {
        setStroke(style.widthMm, style.dashMm, style.grey);
        operations.push(arcPath(at(primitive.centreMm), primitive.radiusMm * POINTS_PER_MM, primitive.startDeg, primitive.endDeg), "S");
        break;
      }
      case "text": {
        if (primitive.text.length === 0) break;
        setStroke(style.widthMm, [], style.grey);
        const sizePt = primitive.heightMm * POINTS_PER_MM;
        // Courier advances exactly 0.6 of the size, so the anchor can be honoured by shifting the start of the line.
        const widthPt = primitive.text.length * sizePt * 0.6;
        const shiftX = primitive.anchor === "middle" ? -widthPt / 2 : primitive.anchor === "end" ? -widthPt : 0;
        // Courier's capital letters are 0.562 of the size tall, which is what centring and top alignment work from.
        const shiftY = primitive.baseline === "middle" ? -sizePt * 0.281 : primitive.baseline === "top" ? -sizePt * 0.562 : 0;
        const font = primitive.bold === true ? "/F2" : "/F1";
        const [x, y] = at(primitive.atMm);
        const rotation = primitive.rotationDeg ?? 0;
        if (rotation === 0) {
          operations.push(`BT ${font} ${pdfNumber(sizePt)} Tf 1 0 0 1 ${pdfNumber(x + shiftX)} ${pdfNumber(y + shiftY)} Tm (${pdfString(primitive.text)}) Tj ET`);
        } else {
          const radians = (rotation * Math.PI) / 180;
          const cos = Math.cos(radians);
          const sin = Math.sin(radians);
          const dx = x + shiftX * cos - shiftY * sin;
          const dy = y + shiftX * sin + shiftY * cos;
          operations.push(`BT ${font} ${pdfNumber(sizePt)} Tf ${pdfNumber(cos)} ${pdfNumber(sin)} ${pdfNumber(-sin)} ${pdfNumber(cos)} ${pdfNumber(dx)} ${pdfNumber(dy)} Tm (${pdfString(primitive.text)}) Tj ET`);
        }
        break;
      }
    }
  }
  return operations.join("\n");
}

function pathOf(points: readonly (readonly [number, number])[], closed: boolean): string {
  const first = points[0];
  if (first === undefined) return "";
  const parts = [`${pdfNumber(first[0])} ${pdfNumber(first[1])} m`];
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index];
    if (point === undefined) continue;
    parts.push(`${pdfNumber(point[0])} ${pdfNumber(point[1])} l`);
  }
  if (closed) parts.push("h");
  return parts.join(" ");
}

function circlePath(centre: readonly [number, number], radius: number): string {
  const [cx, cy] = centre;
  const k = radius * KAPPA;
  return [
    `${pdfNumber(cx + radius)} ${pdfNumber(cy)} m`,
    `${pdfNumber(cx + radius)} ${pdfNumber(cy + k)} ${pdfNumber(cx + k)} ${pdfNumber(cy + radius)} ${pdfNumber(cx)} ${pdfNumber(cy + radius)} c`,
    `${pdfNumber(cx - k)} ${pdfNumber(cy + radius)} ${pdfNumber(cx - radius)} ${pdfNumber(cy + k)} ${pdfNumber(cx - radius)} ${pdfNumber(cy)} c`,
    `${pdfNumber(cx - radius)} ${pdfNumber(cy - k)} ${pdfNumber(cx - k)} ${pdfNumber(cy - radius)} ${pdfNumber(cx)} ${pdfNumber(cy - radius)} c`,
    `${pdfNumber(cx + k)} ${pdfNumber(cy - radius)} ${pdfNumber(cx + radius)} ${pdfNumber(cy - k)} ${pdfNumber(cx + radius)} ${pdfNumber(cy)} c`,
    "h"
  ].join(" ");
}

/** An arc as cubic Beziers, cut into spans of at most ninety degrees so the approximation stays within a line width. */
function arcPath(centre: readonly [number, number], radius: number, startDeg: number, endDeg: number): string {
  const sweep = (((endDeg - startDeg) % 360) + 360) % 360 || 360;
  const spans = Math.max(1, Math.ceil(sweep / 90));
  const step = (sweep / spans) * (Math.PI / 180);
  const start = (startDeg * Math.PI) / 180;
  const pointAt = (angle: number): readonly [number, number] => [centre[0] + Math.cos(angle) * radius, centre[1] + Math.sin(angle) * radius];
  const first = pointAt(start);
  const parts = [`${pdfNumber(first[0])} ${pdfNumber(first[1])} m`];
  const handle = (4 / 3) * Math.tan(step / 4) * radius;
  for (let span = 0; span < spans; span += 1) {
    const from = start + step * span;
    const to = from + step;
    const a = pointAt(from);
    const b = pointAt(to);
    const c1: readonly [number, number] = [a[0] - Math.sin(from) * handle, a[1] + Math.cos(from) * handle];
    const c2: readonly [number, number] = [b[0] + Math.sin(to) * handle, b[1] - Math.cos(to) * handle];
    parts.push(`${pdfNumber(c1[0])} ${pdfNumber(c1[1])} ${pdfNumber(c2[0])} ${pdfNumber(c2[1])} ${pdfNumber(b[0])} ${pdfNumber(b[1])} c`);
  }
  return parts.join(" ");
}

function assemble(objects: readonly string[], rootObject: number, infoObject: number): string {
  const headerText = "%PDF-1.7\n";
  const chunks: string[] = [headerText];
  const offsets: number[] = [0];
  let length = headerText.length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const object = `${index + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(object);
    length += object.length;
  });
  const xrefOffset = length;
  const lines = ["xref", `0 ${objects.length + 1}`, "0000000000 65535 f "];
  for (let index = 1; index <= objects.length; index += 1) lines.push(`${String(offsets[index] ?? 0).padStart(10, "0")} 00000 n `);
  lines.push(`trailer\n<< /Size ${objects.length + 1} /Root ${rootObject} 0 R /Info ${infoObject} 0 R >>`, `startxref\n${xrefOffset}`, "%%EOF");
  chunks.push(`${lines.join("\n")}\n`);
  return chunks.join("");
}

/** Characters above ASCII that WinAnsiEncoding places outside Latin-1, so they can still be written. */
const WIN_ANSI_EXTRAS: Readonly<Record<string, number>> = {
  "\u20AC": 0x80, "\u201A": 0x82, "\u0192": 0x83, "\u201E": 0x84, "\u2026": 0x85, "\u2020": 0x86, "\u2021": 0x87,
  "\u02C6": 0x88, "\u2030": 0x89, "\u0160": 0x8a, "\u2039": 0x8b, "\u0152": 0x8c, "\u017D": 0x8e,
  "\u2018": 0x91, "\u2019": 0x92, "\u201C": 0x93, "\u201D": 0x94, "\u2022": 0x95, "\u2013": 0x96, "\u2014": 0x97,
  "\u02DC": 0x98, "\u2122": 0x99, "\u0161": 0x9a, "\u203A": 0x9b, "\u0153": 0x9c, "\u017E": 0x9e, "\u0178": 0x9f
};

function pdfString(value: string): string {
  let out = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 63;
    if (character === "(" || character === ")" || character === "\\") { out += `\\${character}`; continue; }
    if (code >= 32 && code < 127) { out += character; continue; }
    const extra = WIN_ANSI_EXTRAS[character];
    const byte = extra ?? (code >= 0xa0 && code <= 0xff ? code : 63);
    out += `\\${byte.toString(8).padStart(3, "0")}`;
  }
  return out;
}

function pdfDate(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function pdfNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const text = value.toFixed(3);
  const trimmed = text.includes(".") ? text.replace(/0+$/u, "").replace(/\.$/u, "") : text;
  return trimmed === "-0" ? "0" : trimmed;
}
