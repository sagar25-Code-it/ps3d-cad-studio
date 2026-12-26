import {
  TEXT_ENTITY_DEFAULT_LINE_HEIGHT,
  TEXT_ENTITY_MAX_BOLD_RATIO,
  TEXT_ENTITY_MAX_HEIGHT_MM,
  TEXT_ENTITY_MIN_HEIGHT_MM,
  WORKBENCH_LIMITS,
  failure,
  textBoldMm,
  textEntityFieldProblem,
  textLetterSpacing,
  textLineHeight,
  type SketchEntity,
  type SketchTextEntity,
  type TextEntityAlign,
  type TextEntityFont,
  type Vec2,
  type WorkbenchResult,
  type WorkbenchSketch
} from "../../workbench-core/src/index.js";
import type { SketchEditPlan } from "./edit-tools.js";
import { convertLengthField, formatLengthField, parseLengthField, parseNumberField } from "./edit-fields.js";
import type { SketchLengthUnit } from "./sketch-units.js";
import { explodeTextEntity, layoutText } from "./text-layout.js";

/**
 * The plans behind the Text tool and its panel: placing a text entity, changing its settings, changing its height from the dimension
 * tool, and exploding it into plain curves. Every plan is one `apply-sketch-edit`, so each is one Undo step. The text itself is never
 * stored as curves (see `SketchTextEntity`), only exploded on request.
 */

export interface TextSettings {
  readonly text: string;
  readonly heightMm: number;
  readonly rotationDeg: number;
  readonly font: TextEntityFont;
  readonly align: TextEntityAlign;
  /** Extra space between letters, a fraction of the height (0 = none). */
  readonly letterSpacing: number;
  /** Distance between baselines, a multiple of the height. */
  readonly lineHeight: number;
  /** Stroke font only: half the stroke width in millimetres (0 = a single line). */
  readonly boldMm: number;
}

/** What the panel's fields hold while they are being typed: text, so a half-typed number blocks the edit instead of applying a default. */
export interface TextFields {
  readonly text: string;
  /** Typed in the document's unit. */
  readonly height: string;
  readonly rotation: string;
  readonly font: TextEntityFont;
  readonly align: TextEntityAlign;
  /** Letter spacing as a percentage of the height. */
  readonly spacing: string;
  /** Line spacing as a multiple of the height. */
  readonly lineHeight: string;
  /** Bold offset in the document's unit (stroke font). */
  readonly bold: string;
}

export const DEFAULT_TEXT_HEIGHT_MM = 10;

export function defaultTextFields(unit: SketchLengthUnit = "mm"): TextFields {
  return { text: "TEXT", height: formatLengthField(DEFAULT_TEXT_HEIGHT_MM, unit), rotation: "0", font: "block", align: "left", spacing: "0", lineHeight: String(TEXT_ENTITY_DEFAULT_LINE_HEIGHT), bold: formatLengthField(0, unit) };
}

const trimmed = (value: number, digits = 6): string => String(Number(value.toFixed(digits)));

/** The fields that show a text entity's settings. */
export function textFieldsOf(entity: SketchTextEntity, unit: SketchLengthUnit = "mm"): TextFields {
  return {
    text: entity.text,
    height: formatLengthField(entity.heightMm, unit),
    rotation: trimmed(entity.rotationDeg),
    font: entity.font,
    align: entity.align,
    spacing: trimmed(textLetterSpacing(entity) * 100, 4),
    lineHeight: trimmed(textLineHeight(entity), 4),
    bold: formatLengthField(textBoldMm(entity), unit)
  };
}

/** The fields moved from one unit to the other (the length fields only). */
export function convertTextFields(fields: TextFields, from: SketchLengthUnit, to: SketchLengthUnit): TextFields {
  return { ...fields, height: convertLengthField(fields.height, from, to), bold: convertLengthField(fields.bold, from, to) };
}

export function textSettingsOf(entity: SketchTextEntity): TextSettings {
  return { text: entity.text, heightMm: entity.heightMm, rotationDeg: entity.rotationDeg, font: entity.font, align: entity.align, letterSpacing: textLetterSpacing(entity), lineHeight: textLineHeight(entity), boldMm: textBoldMm(entity) };
}

const reject = (message: string, ids: readonly string[] = [], recovery = "Change the text settings and try again."): WorkbenchResult<never> => failure("INVALID_OPERATION", message, ids, recovery);

/** The settings the fields mean, or the first thing wrong with them in plain words. */
export function readTextFields(fields: TextFields, unit: SketchLengthUnit = "mm"): WorkbenchResult<TextSettings> {
  const heightMm = parseLengthField(fields.height, unit);
  if (!Number.isFinite(heightMm)) return reject(`Text height must be a length, such as ${formatLengthField(DEFAULT_TEXT_HEIGHT_MM, unit)}.`);
  const rotationDeg = parseNumberField(fields.rotation);
  if (!Number.isFinite(rotationDeg)) return reject("Text angle must be a number of degrees.");
  const percent = parseNumberField(fields.spacing);
  if (!Number.isFinite(percent)) return reject("Letter spacing must be a number (a percentage of the text height).");
  const lineHeight = parseNumberField(fields.lineHeight);
  if (!Number.isFinite(lineHeight)) return reject("Line spacing must be a number (a multiple of the text height).");
  const boldMm = fields.font === "stroke" ? parseLengthField(fields.bold, unit) : 0;
  if (!Number.isFinite(boldMm)) return reject("Bold offset must be a length, or 0 for a single line.");
  const settings: TextSettings = { text: fields.text, heightMm, rotationDeg: wrap(rotationDeg), font: fields.font, align: fields.align, letterSpacing: percent / 100, lineHeight, boldMm };
  const problem = textSettingsProblem(settings);
  return problem === undefined ? { ok: true, value: settings } : reject(problem);
}

const wrap = (degrees: number): number => {
  const turned = ((degrees % 360) + 360) % 360;
  return turned > 180 ? turned - 360 : turned;
};

/** Why settings cannot make a text entity, in plain words, or undefined. */
export function textSettingsProblem(settings: TextSettings): string | undefined {
  const problem = textEntityFieldProblem({
    text: settings.text, heightMm: settings.heightMm, font: settings.font, align: settings.align,
    ...(settings.letterSpacing === 0 ? {} : { letterSpacing: settings.letterSpacing }),
    ...(settings.lineHeight === TEXT_ENTITY_DEFAULT_LINE_HEIGHT ? {} : { lineHeight: settings.lineHeight }),
    ...(settings.boldMm === 0 ? {} : { boldMm: settings.boldMm })
  });
  if (problem === undefined) return undefined;
  return problem.replace(/^\(text\) /u, "This text ");
}

/** The entity for these settings. A setting that equals its default is left out, so the stored form is the shortest one. */
export function textEntityFrom(id: string, position: Vec2, settings: TextSettings, construction: boolean, visible?: boolean): SketchTextEntity {
  return {
    id,
    kind: "text",
    text: settings.text,
    position,
    heightMm: settings.heightMm,
    rotationDeg: settings.rotationDeg,
    font: settings.font,
    align: settings.align,
    ...(settings.letterSpacing === 0 ? {} : { letterSpacing: settings.letterSpacing }),
    ...(settings.lineHeight === TEXT_ENTITY_DEFAULT_LINE_HEIGHT ? {} : { lineHeight: settings.lineHeight }),
    ...(settings.font === "stroke" && settings.boldMm > 0 ? { boldMm: settings.boldMm } : {}),
    construction,
    ...(visible === undefined ? {} : { visible })
  };
}

export interface TextPlanContext {
  readonly sketch: WorkbenchSketch;
  readonly newId: (prefix: "entity" | "constraint") => string;
}

function shorten(text: string): string {
  const oneLine = text.replace(/\s*\n\s*/gu, " ");
  return oneLine.length > 24 ? `${oneLine.slice(0, 24)}...` : oneLine;
}

/** The text entity with this id, or undefined. */
export function findTextEntity(sketch: Pick<WorkbenchSketch, "entities">, id: string | null | undefined): SketchTextEntity | undefined {
  if (id === null || id === undefined) return undefined;
  const found = sketch.entities.find((entity) => entity.id === id);
  return found?.kind === "text" ? found : undefined;
}

/** Places a new text with its anchor at `position`. The id of the new entity is returned so the caller can keep editing it. */
export function planPlaceText(context: TextPlanContext, position: Vec2, settings: TextSettings, construction = false): WorkbenchResult<{ readonly plan: SketchEditPlan; readonly entityId: string }> {
  const problem = textSettingsProblem(settings);
  if (problem !== undefined) return reject(problem);
  if (context.sketch.entities.length >= WORKBENCH_LIMITS.maxEntities) return failure("RESOURCE_LIMIT", `The sketch already holds ${context.sketch.entities.length} curves, which is the most it can have (${WORKBENCH_LIMITS.maxEntities}).`, [context.sketch.id], "Delete curves you no longer need, then place the text.");
  const entityId = context.newId("entity");
  const entity = textEntityFrom(entityId, position, settings, construction);
  return { ok: true, value: { entityId, plan: { label: `Added text "${shorten(settings.text)}"`, removeEntityIds: [], updateEntities: [], addEntities: [entity], addConstraints: [] } } };
}

/** Changes the settings of a placed text (its anchor, construction flag and visibility stay). */
export function planEditText(sketch: WorkbenchSketch, id: string, settings: TextSettings, position?: Vec2): WorkbenchResult<SketchEditPlan> {
  const existing = findTextEntity(sketch, id);
  if (existing === undefined) return reject("That text is not in the sketch any more.", [id], "Select the text again, or place it again.");
  const problem = textSettingsProblem(settings);
  if (problem !== undefined) return reject(problem, [id]);
  const next = textEntityFrom(existing.id, position ?? existing.position, settings, existing.construction, existing.visible);
  if (JSON.stringify(next) === JSON.stringify(existing)) return reject("The text already has those settings; nothing changed.", [id], "Change a setting, then apply.");
  return { ok: true, value: { label: `Edited text "${shorten(settings.text)}"`, removeEntityIds: [], updateEntities: [next], addEntities: [], addConstraints: [] } };
}

/** The height a dimension may give a text, in millimetres. */
export function textHeightProblem(heightMm: number): string | undefined {
  if (!Number.isFinite(heightMm)) return "The text height must be a number.";
  if (heightMm < TEXT_ENTITY_MIN_HEIGHT_MM || heightMm > TEXT_ENTITY_MAX_HEIGHT_MM) return `A text height takes ${TEXT_ENTITY_MIN_HEIGHT_MM} to ${TEXT_ENTITY_MAX_HEIGHT_MM.toLocaleString("en-US")} mm; ${Number(heightMm.toFixed(4))} mm is outside that.`;
  return undefined;
}

/** The text height as a dimension: sets the height of the capital letters. A bold offset that would no longer fit the smaller letters is reduced to the largest that does. */
export function planTextHeight(sketch: WorkbenchSketch, id: string, heightMm: number): WorkbenchResult<SketchEditPlan> {
  const existing = findTextEntity(sketch, id);
  if (existing === undefined) return reject("That text is not in the sketch any more.", [id], "Select the text again.");
  const problem = textHeightProblem(heightMm);
  if (problem !== undefined) return reject(problem, [id], "Type a height inside the range.");
  const bold = textBoldMm(existing);
  const settings: TextSettings = { ...textSettingsOf(existing), heightMm, boldMm: Math.min(bold, heightMm * TEXT_ENTITY_MAX_BOLD_RATIO) };
  const planned = planEditText(sketch, id, settings);
  if (!planned.ok) return reject("The text already has that height; nothing changed.", [id], "Type another height.");
  return { ok: true, value: { ...planned.value, label: `Text height ${Number(heightMm.toFixed(4))} mm` } };
}

/**
 * Explode to curves: the text is replaced by the line and arc entities its letters are made of, in one step. A block text becomes closed
 * chains of lines and arcs (one per letter outline, with the holes of A, B, D, O ... as chains of their own); a stroke text becomes
 * its open strokes. The curves are ordinary entities, with ids of their own; the letters can no longer be edited as text.
 */
export function planExplodeText(context: TextPlanContext, id: string): WorkbenchResult<SketchEditPlan> {
  const existing = findTextEntity(context.sketch, id);
  if (existing === undefined) return reject("That text is not in the sketch any more.", [id], "Select the text again.");
  const curves = explodeTextEntity(existing, () => context.newId("entity")).map((curve) => (existing.visible === undefined ? curve : { ...curve, visible: existing.visible } as SketchEntity));
  if (curves.length === 0) return reject("This text has no letters to turn into curves.", [id]);
  const room = WORKBENCH_LIMITS.maxEntities - (context.sketch.entities.length - 1);
  if (curves.length > room) return failure("RESOURCE_LIMIT", `Exploding this text makes ${curves.length} curves, and the sketch has room for ${Math.max(0, room)} more (${WORKBENCH_LIMITS.maxEntities} at most).`, [id], "Use a shorter text, the stroke font (fewer curves), or move other curves to another sketch first.");
  return { ok: true, value: { label: `Exploded text "${shorten(existing.text)}" into ${curves.length} curves`, removeEntityIds: [id], updateEntities: [], addEntities: curves, addConstraints: [] } };
}

/** A line about a text for the panel and the status bar. */
export function describeTextEntity(entity: SketchTextEntity, unit: SketchLengthUnit = "mm"): string {
  const unitFactor = unit === "in" ? 25.4 : 1;
  return `"${shorten(entity.text)}", ${entity.font === "block" ? "block" : "stroke"} font, ${Number((entity.heightMm / unitFactor).toPrecision(4))} ${unit} high`;
}

/** What the panel says about the characters the font cannot draw (each is drawn as a box), or undefined when there are none. */
export function unknownCharactersNote(settings: Pick<TextSettings, "text" | "font">): string | undefined {
  const layout = layoutText({ text: settings.text, position: [0, 0], heightMm: 10, rotationDeg: 0, font: settings.font, align: "left" });
  if (layout.unknown.length === 0) return undefined;
  return `Not in the ${settings.font} font: ${layout.unknown.map((character) => `"${character}"`).join(" ")}. ${layout.unknown.length === 1 ? "It is" : "They are"} drawn as a box.`;
}
