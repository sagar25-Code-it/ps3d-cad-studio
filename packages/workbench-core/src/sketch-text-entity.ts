import type { SketchEntity, SketchTextEntity } from "./types.js";

/**
 * Limits and field rules of the editable `text` sketch entity (see `SketchTextEntity` in types.ts). The letterforms live in
 * `packages/workbench-sketch` (text-fonts / text-layout); core only stores and validates the settings, so a saved project
 * loads without any font code and the same text can be laid out again whenever it is needed.
 */
export const TEXT_ENTITY_MAX_CHARACTERS = 200;
export const TEXT_ENTITY_MIN_HEIGHT_MM = 0.5;
export const TEXT_ENTITY_MAX_HEIGHT_MM = 1_000;
export const TEXT_ENTITY_MAX_LETTER_SPACING = 2;
export const TEXT_ENTITY_MIN_LINE_HEIGHT = 0.8;
export const TEXT_ENTITY_MAX_LINE_HEIGHT = 4;
/** The default distance between baselines, as a multiple of the text height. */
export const TEXT_ENTITY_DEFAULT_LINE_HEIGHT = 1.5;
/** The widest bold stroke: half of one letter-grid cell (the text height divided by 12), so a stroke never fills the smallest curve. */
export const TEXT_ENTITY_MAX_BOLD_RATIO = 1 / 12;
export const TEXT_ENTITY_MAX_LINES = 20;
export const TEXT_ENTITY_FONTS = ["stroke", "block"] as const;
export const TEXT_ENTITY_ALIGNS = ["left", "center", "right"] as const;

export type TextEntityFont = SketchTextEntity["font"];
export type TextEntityAlign = SketchTextEntity["align"];

/** The text entity of a list, or undefined. */
export function isSketchTextEntity(entity: SketchEntity | undefined): entity is SketchTextEntity {
  return entity !== undefined && entity.kind === "text";
}

/** The characters of a string as code points (an emoji counts once). */
export function textEntityLength(text: string): number {
  return [...text].length;
}

/** A control character other than the line break. */
function hasStrayControl(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if (code === 10) continue;
    if (code < 32 || (code >= 127 && code < 160) || code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}

/**
 * Why the settings of a text entity are not usable, or undefined when they are. `value` is an untrusted record whose id, kind,
 * construction and position were already checked by the caller; this checks the text itself and its settings. The message does not
 * name the entity (the caller adds that).
 */
export function textEntityFieldProblem(value: Readonly<Record<string, unknown>>): string | undefined {
  const text = value.text;
  if (typeof text !== "string") return "(text) needs its text as a string.";
  const length = textEntityLength(text);
  if (length < 1 || length > TEXT_ENTITY_MAX_CHARACTERS) return `(text) holds ${length} characters; it takes 1 to ${TEXT_ENTITY_MAX_CHARACTERS}.`;
  if (hasStrayControl(text)) return "(text) holds a control character; only letters, digits, punctuation, spaces and line breaks are allowed.";
  if (text.trim() === "") return "(text) has nothing visible in it; type at least one character that is not a space.";
  if (text.split("\n").length > TEXT_ENTITY_MAX_LINES) return `(text) has more than ${TEXT_ENTITY_MAX_LINES} lines.`;
  const height = value.heightMm;
  if (typeof height !== "number" || !Number.isFinite(height)) return `(text) has heightMm = ${String(height)}, which is not a finite number.`;
  if (height < TEXT_ENTITY_MIN_HEIGHT_MM || height > TEXT_ENTITY_MAX_HEIGHT_MM) return `(text) has a height of ${height} mm; it takes ${TEXT_ENTITY_MIN_HEIGHT_MM} to ${TEXT_ENTITY_MAX_HEIGHT_MM.toLocaleString("en-US")} mm.`;
  if (!(TEXT_ENTITY_FONTS as readonly unknown[]).includes(value.font)) return `(text) has the font ${JSON.stringify(typeof value.font === "string" ? value.font.slice(0, 20) : String(value.font))}; use "stroke" or "block".`;
  if (!(TEXT_ENTITY_ALIGNS as readonly unknown[]).includes(value.align)) return `(text) has the alignment ${JSON.stringify(typeof value.align === "string" ? value.align.slice(0, 20) : String(value.align))}; use "left", "center" or "right".`;
  if (Object.hasOwn(value, "letterSpacing")) {
    const spacing = value.letterSpacing;
    if (typeof spacing !== "number" || !Number.isFinite(spacing) || spacing < 0 || spacing > TEXT_ENTITY_MAX_LETTER_SPACING) return `(text) has a letter spacing of ${String(spacing)}; it takes 0 to ${TEXT_ENTITY_MAX_LETTER_SPACING} (a fraction of the text height).`;
  }
  if (Object.hasOwn(value, "lineHeight")) {
    const pitch = value.lineHeight;
    if (typeof pitch !== "number" || !Number.isFinite(pitch) || pitch < TEXT_ENTITY_MIN_LINE_HEIGHT || pitch > TEXT_ENTITY_MAX_LINE_HEIGHT) return `(text) has a line height of ${String(pitch)}; it takes ${TEXT_ENTITY_MIN_LINE_HEIGHT} to ${TEXT_ENTITY_MAX_LINE_HEIGHT} (a multiple of the text height).`;
  }
  if (Object.hasOwn(value, "boldMm")) {
    const bold = value.boldMm;
    const limit = height * TEXT_ENTITY_MAX_BOLD_RATIO;
    if (typeof bold !== "number" || !Number.isFinite(bold) || bold < 0 || bold > limit + 1e-9) return `(text) has a bold stroke offset of ${String(bold)} mm; at this height it takes 0 to ${Number(limit.toPrecision(4))} mm.`;
  }
  return undefined;
}

/** Letter spacing of a text as a fraction of its height (absent means 0). */
export function textLetterSpacing(entity: Pick<SketchTextEntity, "letterSpacing">): number {
  return entity.letterSpacing ?? 0;
}

/** Distance between baselines as a multiple of the height (absent means the default). */
export function textLineHeight(entity: Pick<SketchTextEntity, "lineHeight">): number {
  return entity.lineHeight ?? TEXT_ENTITY_DEFAULT_LINE_HEIGHT;
}

/** Half stroke width in millimetres of a stroke-font text (absent or block font means none). */
export function textBoldMm(entity: Pick<SketchTextEntity, "boldMm" | "font">): number {
  return entity.font === "stroke" ? entity.boldMm ?? 0 : 0;
}
