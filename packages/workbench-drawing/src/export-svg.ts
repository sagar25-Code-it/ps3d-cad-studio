import type { Vec2 } from "../../workbench-core/src/index.js";
import { lineStyle, type SheetPrimitive } from "./sheet-geometry.js";
import type { SheetResult } from "./sheet.js";

/**
 * SVG for a drawing sheet.
 *
 * The viewBox is the sheet in millimetres and the width and height carry mm units, so the file prints at true size without
 * anyone setting a scale. Sheet coordinates run with +y upwards and SVG with +y downwards, so every y is mirrored about the
 * sheet height on the way out; a text rotation changes sign for the same reason.
 *
 * Text is set in a monospaced stack. That is not a style choice: the layout in this package measures a string at 0.6 of the
 * character height, which is exactly a monospaced advance, so a proportional face would put labels where the layout did not
 * expect them. No font is fetched; the stack names faces a browser already has.
 */

export interface SvgExportOptions {
  /** Title used for the accessible name of the drawing. */
  readonly title?: string;
  /** Paper colour. Default white. */
  readonly background?: string;
}

const FONT_STACK = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

export function sheetToSvg(sheet: SheetResult, options: SvgExportOptions = {}): string {
  const height = sheet.heightMm;
  const flip = (point: Vec2): Vec2 => [point[0], height - point[1]];
  const title = options.title ?? "Engineering drawing sheet";
  const body: string[] = [];
  for (const primitive of sheet.primitives) body.push(primitiveToSvg(primitive, flip));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${number(sheet.widthMm)}mm" height="${number(height)}mm" viewBox="0 0 ${number(sheet.widthMm)} ${number(height)}" role="img" aria-label="${escapeXml(title)}">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect x="0" y="0" width="${number(sheet.widthMm)}" height="${number(height)}" fill="${escapeXml(options.background ?? "#ffffff")}"/>`,
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">`,
    ...body,
    `</g>`,
    `</svg>`
  ].join("");
}

function primitiveToSvg(primitive: SheetPrimitive, flip: (point: Vec2) => Vec2): string {
  const style = lineStyle(primitive.role);
  const colour = greyToHex(style.grey);
  const stroke = `stroke="${colour}" stroke-width="${number(style.widthMm)}"${style.dashMm.length > 0 ? ` stroke-dasharray="${style.dashMm.map(number).join(" ")}"` : ""}`;
  switch (primitive.kind) {
    case "polyline": {
      const points = primitive.points.map(flip);
      const first = points[0];
      if (first === undefined) return "";
      const path = `M${number(first[0])} ${number(first[1])}${points.slice(1).map((point) => `L${number(point[0])} ${number(point[1])}`).join("")}${primitive.closed ? "Z" : ""}`;
      return `<path class="role-${primitive.role}" d="${path}" ${stroke}/>`;
    }
    case "filled": {
      const points = primitive.points.map(flip);
      const first = points[0];
      if (first === undefined) return "";
      const path = `M${number(first[0])} ${number(first[1])}${points.slice(1).map((point) => `L${number(point[0])} ${number(point[1])}`).join("")}Z`;
      return `<path class="role-${primitive.role}" d="${path}" fill="${colour}" stroke="none"/>`;
    }
    case "circle": {
      const centre = flip(primitive.centreMm);
      return `<circle class="role-${primitive.role}" cx="${number(centre[0])}" cy="${number(centre[1])}" r="${number(primitive.radiusMm)}" ${stroke}/>`;
    }
    case "arc": {
      const start = flip(polarPoint(primitive.centreMm, primitive.radiusMm, primitive.startDeg));
      const end = flip(polarPoint(primitive.centreMm, primitive.radiusMm, primitive.endDeg));
      const sweepDeg = normalizeSweep(primitive.endDeg - primitive.startDeg);
      const largeArc = sweepDeg > 180 ? 1 : 0;
      // The y mirror turns an anticlockwise sweep into a clockwise one, so the sweep flag is 1 rather than 0.
      return `<path class="role-${primitive.role}" d="M${number(start[0])} ${number(start[1])}A${number(primitive.radiusMm)} ${number(primitive.radiusMm)} 0 ${largeArc} 1 ${number(end[0])} ${number(end[1])}" ${stroke}/>`;
    }
    case "text": {
      const at = flip(primitive.atMm);
      const anchor = primitive.anchor === "middle" ? "middle" : primitive.anchor === "end" ? "end" : "start";
      const baseline = primitive.baseline === "middle" ? "central" : primitive.baseline === "top" ? "text-before-edge" : "alphabetic";
      const rotation = primitive.rotationDeg ?? 0;
      const transform = rotation === 0 ? "" : ` transform="rotate(${number(-rotation)} ${number(at[0])} ${number(at[1])})"`;
      const weight = primitive.bold === true ? ` font-weight="700"` : "";
      return `<text class="role-${primitive.role}" x="${number(at[0])}" y="${number(at[1])}" font-family="${FONT_STACK}" font-size="${number(primitive.heightMm)}" text-anchor="${anchor}" dominant-baseline="${baseline}" fill="${colour}" stroke="none"${weight}${transform}>${escapeXml(primitive.text)}</text>`;
    }
  }
}

export function polarPoint(centreMm: Vec2, radiusMm: number, angleDeg: number): Vec2 {
  const radians = (angleDeg * Math.PI) / 180;
  return [centreMm[0] + Math.cos(radians) * radiusMm, centreMm[1] + Math.sin(radians) * radiusMm];
}

/** An arc sweep brought into the range above 0 and up to 360 degrees. */
export function normalizeSweep(sweepDeg: number): number {
  const wrapped = ((sweepDeg % 360) + 360) % 360;
  return wrapped === 0 ? 360 : wrapped;
}

function greyToHex(grey: number): string {
  const value = Math.round(Math.min(1, Math.max(0, grey)) * 255);
  const text = value.toString(16).padStart(2, "0");
  return `#${text}${text}${text}`;
}

function number(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const text = value.toFixed(4);
  const trimmed = text.includes(".") ? text.replace(/0+$/u, "").replace(/\.$/u, "") : text;
  return trimmed === "-0" ? "0" : trimmed;
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}
