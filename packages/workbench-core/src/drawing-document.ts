/**
 * The saved production drawing of a project: what is drawn, on what sheet, with which views and tolerances.
 *
 * Only choices are saved, never drawn lines. Views name the side they are seen from, sections and details are placed in
 * the base view's own millimetres, and tolerances name a feature ("the top face", "the 6 mm holes"), so the sheet is drawn
 * again from the model every time and follows it when it changes.
 *
 * The GD&T rules are the drawing engine's own (workbench-drawing/src/gdt.ts, which has no runtime imports), so a frame the
 * engine would refuse is refused here in the same words, whether it comes from the app or from an agent.
 */

import { validateGdtScheme, GDT_CHARACTERISTICS, type DatumFeature, type FeatureControlFrame, type DraftingStandard } from "../../workbench-drawing/src/gdt.js";
import type { OrthographicSide } from "../../workbench-drawing/src/view-frame.js";
import type { SheetSizeName } from "../../workbench-drawing/src/sheet.js";
import type { DrawingSettings, PartIntent, WorkbenchProject } from "./types.js";

export type DrawingSource =
  | { readonly kind: "part" }
  | { readonly kind: "body"; readonly bodyId: string }
  | { readonly kind: "assembly" };

/** The views that can be projected from the base view. */
export type DrawingProjectedSide = "top" | "bottom" | "left" | "right" | "rear";

export interface DrawingSectionRecord {
  readonly label: string;
  /** The cutting line on the base view: upright or level. */
  readonly cut: "vertical" | "horizontal";
  /** Where the line sits, in millimetres from the middle of the model, across the base view. */
  readonly atMm: number;
  readonly depth: "full" | "half";
}

export interface DrawingDetailRecord {
  readonly label: string;
  /** Centre of the circle on the base view, in millimetres from the middle of the model. */
  readonly centreMm: readonly [number, number];
  readonly radiusMm: number;
  readonly enlargement: number;
}

export interface DrawingAuxiliaryRecord {
  readonly label: string;
  /** The outward direction of the face the view looks straight at. */
  readonly normal: readonly [number, number, number];
}

export interface ProductionDrawing {
  readonly source: DrawingSource;
  readonly sheetSize: SheetSizeName;
  /** Paper millimetres per model millimetre (0.5 is 1:2), or "fit" to take the largest standard scale that fits. */
  readonly scale: number | "fit";
  readonly baseSide: OrthographicSide;
  readonly projected: readonly DrawingProjectedSide[];
  readonly isometric: boolean;
  readonly sections: readonly DrawingSectionRecord[];
  readonly details: readonly DrawingDetailRecord[];
  readonly auxiliaries: readonly DrawingAuxiliaryRecord[];
  readonly datums: readonly DatumFeature[];
  readonly frames: readonly FeatureControlFrame[];
}

export const DRAWING_SHEET_SIZES: readonly SheetSizeName[] = ["A4", "A3", "A2", "A1", "A0", "ANSI-A", "ANSI-B", "ANSI-C", "ANSI-D", "ANSI-E"];
export const DRAWING_SIDES: readonly OrthographicSide[] = ["front", "rear", "top", "bottom", "left", "right"];
export const DRAWING_PROJECTED_SIDES: readonly DrawingProjectedSide[] = ["top", "bottom", "left", "right", "rear"];

export const DRAWING_LIMITS = { sections: 4, details: 4, auxiliaries: 4, datums: 6, frames: 16 } as const;

/** Letters a view or a datum may carry; I, O and Q read as 1 and 0 on paper. */
export const DRAWING_LETTERS: readonly string[] = [..."ABCDEFGHJKLMNPRSTUVWXYZ"];

const FEATURE_ID = /^(face:[+-][xyz]|(hole|boss):\d+(\.\d+)?)$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function only(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  return required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => required.includes(key) || optional.includes(key));
}

function between(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum;
}

function list(value: unknown, maximum: number): value is readonly unknown[] {
  return Array.isArray(value) && value.length <= maximum && Array.from(value).every((item) => item !== undefined);
}

function datumReferences(value: unknown): boolean {
  return list(value, 3) && value.every((reference) => isRecord(reference) && only(reference, ["label"], ["boundary"])
    && typeof reference.label === "string" && reference.label.length >= 1 && reference.label.length <= 3
    && (reference.boundary === undefined || reference.boundary === "mmb" || reference.boundary === "lmb"));
}

const ZONES: readonly unknown[] = ["linear", "diametral", "spherical"];
const MODIFIERS: readonly unknown[] = ["free-state", "tangent-plane", "statistical", "all-around", "all-over", "continuous-feature", "unequally-disposed"];

function frameShape(value: unknown): boolean {
  if (!isRecord(value) || !only(value, ["id", "characteristic", "toleranceMm", "zone", "datumReferences", "featureId"], ["materialCondition", "projectedZoneMm", "modifiers", "lowerSegment"])) return false;
  const lower = value.lowerSegment;
  return typeof value.id === "string" && /^frame:[a-z0-9._-]{1,40}$/u.test(value.id)
    && (GDT_CHARACTERISTICS as readonly unknown[]).includes(value.characteristic)
    && between(value.toleranceMm, -1_000, 1_000) && ZONES.includes(value.zone)
    && (value.materialCondition === undefined || value.materialCondition === "mmc" || value.materialCondition === "lmc")
    && (value.projectedZoneMm === undefined || between(value.projectedZoneMm, -1_000, 1_000))
    && (value.modifiers === undefined || (list(value.modifiers, MODIFIERS.length) && value.modifiers.every((item) => MODIFIERS.includes(item))))
    && (lower === undefined || (isRecord(lower) && only(lower, ["toleranceMm", "zone", "datumReferences"], ["materialCondition"])
      && between(lower.toleranceMm, -1_000, 1_000) && ZONES.includes(lower.zone) && datumReferences(lower.datumReferences)
      && (lower.materialCondition === undefined || lower.materialCondition === "mmc" || lower.materialCondition === "lmc")))
    && datumReferences(value.datumReferences)
    && typeof value.featureId === "string" && FEATURE_ID.test(value.featureId);
}

/** What is wrong with the shape of a saved drawing, as a sentence, or undefined when it is well formed. */
export function productionDrawingShapeProblem(value: unknown): string | undefined {
  if (!isRecord(value) || !only(value, ["source", "sheetSize", "scale", "baseSide", "projected", "isometric", "sections", "details", "auxiliaries", "datums", "frames"])) {
    return "The drawing is missing a field or carries one it should not.";
  }
  const source = value.source;
  if (!isRecord(source) || !(
    ((source.kind === "part" || source.kind === "assembly") && only(source, ["kind"]))
    || (source.kind === "body" && only(source, ["kind", "bodyId"]) && typeof source.bodyId === "string" && source.bodyId.length >= 1 && source.bodyId.length <= 128)
  )) return "Choose what to draw: the part, one body of it, or the assembly.";
  if (!(DRAWING_SHEET_SIZES as readonly unknown[]).includes(value.sheetSize)) return "The sheet size is not one of A4 to A0 or ANSI A to E.";
  if (!(value.scale === "fit" || between(value.scale, 0.001, 100))) return "The scale must be between 1:1000 and 100:1.";
  if (!(DRAWING_SIDES as readonly unknown[]).includes(value.baseSide)) return "The base view must be one of the six sides.";
  if (!list(value.projected, DRAWING_PROJECTED_SIDES.length) || !value.projected.every((side) => (DRAWING_PROJECTED_SIDES as readonly unknown[]).includes(side))
    || new Set(value.projected).size !== value.projected.length) return "Each projected view may be placed once.";
  if (typeof value.isometric !== "boolean") return "The isometric view is either shown or not.";
  const letters: unknown[] = [];
  if (!list(value.sections, DRAWING_LIMITS.sections) || !value.sections.every((section) => {
    if (!isRecord(section) || !only(section, ["label", "cut", "atMm", "depth"])) return false;
    letters.push(section.label);
    return (section.cut === "vertical" || section.cut === "horizontal") && between(section.atMm, -100_000, 100_000) && (section.depth === "full" || section.depth === "half");
  })) return `A section needs a letter, an upright or level cutting line and a full or half depth, and at most ${DRAWING_LIMITS.sections} are allowed.`;
  if (!list(value.details, DRAWING_LIMITS.details) || !value.details.every((detail) => {
    if (!isRecord(detail) || !only(detail, ["label", "centreMm", "radiusMm", "enlargement"])) return false;
    letters.push(detail.label);
    return list(detail.centreMm, 2) && detail.centreMm.length === 2 && detail.centreMm.every((part) => between(part, -100_000, 100_000))
      && between(detail.radiusMm, 0.1, 100_000) && between(detail.enlargement, 1, 50);
  })) return `A detail needs a letter, a centre, a radius above 0.1 mm and an enlargement from 1 to 50, and at most ${DRAWING_LIMITS.details} are allowed.`;
  if (!list(value.auxiliaries, DRAWING_LIMITS.auxiliaries) || !value.auxiliaries.every((auxiliary) => {
    if (!isRecord(auxiliary) || !only(auxiliary, ["label", "normal"])) return false;
    letters.push(auxiliary.label);
    return list(auxiliary.normal, 3) && auxiliary.normal.length === 3 && auxiliary.normal.every((part) => between(part, -1, 1))
      && auxiliary.normal.some((part) => Math.abs(part as number) > 1e-6);
  })) return `An auxiliary view needs a letter and the direction of a face, and at most ${DRAWING_LIMITS.auxiliaries} are allowed.`;
  if (!letters.every((letter) => typeof letter === "string" && DRAWING_LETTERS.includes(letter))) return "View letters are single capitals other than I, O and Q.";
  if (new Set(letters).size !== letters.length) return "Each section, detail and auxiliary view needs a letter of its own.";
  if (!list(value.datums, DRAWING_LIMITS.datums) || !value.datums.every((datum) => isRecord(datum) && only(datum, ["label", "featureId", "description", "featureOfSize"])
    && typeof datum.label === "string" && datum.label.length >= 1 && datum.label.length <= 3
    && typeof datum.featureId === "string" && FEATURE_ID.test(datum.featureId)
    && typeof datum.description === "string" && datum.description.length <= 80 && typeof datum.featureOfSize === "boolean")) {
    return `A datum needs a letter and the face or hole it names, and at most ${DRAWING_LIMITS.datums} are allowed.`;
  }
  if (!list(value.frames, DRAWING_LIMITS.frames) || !value.frames.every(frameShape)) return `A feature control frame is incomplete, or there are more than ${DRAWING_LIMITS.frames}.`;
  if (new Set(value.frames.map((frame) => (frame as { id: unknown }).id)).size !== value.frames.length) return "Two feature control frames have the same ID.";
  return undefined;
}

/** The first rule of the GD&T engine the drawing breaks, in the engine's own words. */
export function productionDrawingGdtProblem(drawing: Pick<ProductionDrawing, "datums" | "frames">, standard: DraftingStandard): { readonly message: string; readonly recovery: string } | undefined {
  // A frame naming a datum the drawing has not identified must be refused even when it has identified none at all.
  if (drawing.datums.length === 0) {
    const referencing = drawing.frames.find((frame) => frame.datumReferences.length > 0);
    const letter = referencing?.datumReferences[0]?.label;
    if (letter !== undefined) {
      const alone = validateGdtScheme([referencing!], [], [], standard).find((problem) => problem.severity === "error");
      return alone ?? { message: `Datum ${letter} is referenced but the drawing does not identify a datum feature ${letter}.`, recovery: `Place a datum feature symbol ${letter} on the feature it names.` };
    }
  }
  return validateGdtScheme(drawing.frames, drawing.datums, [], standard).find((problem) => problem.severity === "error");
}

/** Whether the part holds bodies of its own, as opposed to only the built-in plate. */
export function partHasBodies(part: PartIntent): boolean {
  return (part.generalBodies ?? []).some((body) => body.visible) || (part.previewBodies ?? []).some((body) => body.visible);
}

/**
 * What the drawing sheet shows. A saved choice wins. With none, a project that still shows the built-in plate and has
 * nothing else keeps the plate sheet it always had; any other project gets a production drawing of what it holds.
 */
export function drawingSheetModeOf(project: Pick<WorkbenchProject, "part" | "drawing">): "plate" | "production" {
  if (project.drawing.production === null) return "plate";
  if (project.drawing.production !== undefined) return "production";
  return project.part.templateVisible !== false && !partHasBodies(project.part) ? "plate" : "production";
}

/** The drawing shown before anything has been chosen: front, top and right views with an isometric, fitted to the sheet. */
export function defaultProductionDrawing(project: Pick<WorkbenchProject, "part" | "assembly">, settings: DrawingSettings): ProductionDrawing {
  const source: DrawingSource = !partHasBodies(project.part) && project.assembly.components.some((component) => component.visible)
    ? { kind: "assembly" }
    : { kind: "part" };
  return {
    source,
    sheetSize: settings.sheet,
    scale: "fit",
    baseSide: "front",
    projected: ["top", "right"],
    isometric: true,
    sections: [],
    details: [],
    auxiliaries: [],
    datums: [],
    frames: []
  };
}

/** The next unused view letter. */
export function nextDrawingLetter(drawing: Pick<ProductionDrawing, "sections" | "details" | "auxiliaries">): string {
  const used = new Set([...drawing.sections, ...drawing.details, ...drawing.auxiliaries].map((view) => view.label));
  return DRAWING_LETTERS.find((letter) => !used.has(letter)) ?? "Z";
}
