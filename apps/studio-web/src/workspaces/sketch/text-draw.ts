import type { SketchTextEntity, Vec2 } from "../../../../../packages/workbench-core/src/index.js";
import { layoutText, textPolylines } from "../../../../../packages/workbench-sketch/src/text-layout.js";

/**
 * Drawing helpers for sketch text. The sketch canvas draws with y turned down (the sketch's y is negated), and a text is drawn as
 * one path: a subpath per letter outline or stroke, so hovering or selecting it lights up the whole text as one object.
 */

const CACHE = new WeakMap<object, string>();

/** The SVG path data of a text in canvas coordinates (y negated). Closed outlines end in Z; strokes stay open. */
export function textPathData(entity: SketchTextEntity): string {
  const remembered = CACHE.get(entity);
  if (remembered !== undefined) return remembered;
  const parts: string[] = [];
  for (const line of textPolylines(entity, 0.02)) {
    if (line.points.length < 2) continue;
    parts.push(line.points.map((point, index) => `${index === 0 ? "M" : "L"}${Number(point[0].toFixed(4))} ${Number((-point[1]).toFixed(4))}`).join(" ") + (line.closed ? " Z" : ""));
  }
  const data = parts.join(" ");
  CACHE.set(entity, data);
  return data;
}

/** The corners of the text box in canvas coordinates, as an SVG points list; shown around a selected or hovered text. */
export function textBoxPoints(entity: SketchTextEntity): string {
  return layoutText(entity).box.map((corner) => `${Number(corner[0].toFixed(4))},${Number((-corner[1]).toFixed(4))}`).join(" ");
}

/** The top right corner of the text box in sketch coordinates, where a small note about the text can stand. */
export function textBoxTopRight(entity: SketchTextEntity): Vec2 {
  return layoutText(entity).box[2];
}
