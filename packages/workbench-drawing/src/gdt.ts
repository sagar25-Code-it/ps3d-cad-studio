import type { Vec2 } from "../../workbench-core/src/index.js";

/**
 * Geometric dimensioning and tolerancing: the ISO 1101 / ASME Y14.5 characteristic set, the rules that say which datums
 * each characteristic may and must reference, and vector glyphs for every symbol.
 *
 * Two decisions shape this file.
 *
 * The first is that the rules are data, not code. Every characteristic carries how many datum references it needs and
 * accepts, and which modifiers it may take; `validateFeatureControlFrame` reads that table. A form characteristic
 * (straightness, flatness, circularity, cylindricity) controls a feature against itself and so takes NO datum reference at
 * all: a frame that gives one is refused, not quietly drawn. Orientation, location and runout need at least one, because a
 * tolerance of orientation or place has no meaning without something to be oriented or placed against. Profile may be used
 * either way, so its datums are optional. Runout accepts one datum, or two that together establish a common axis, and never
 * accepts a material boundary on them, because runout is always measured about the actual axis.
 *
 * The second is that every symbol is drawn as vector strokes inside a unit box rather than taken from a font. There is no
 * font in a PDF viewer, an SVG renderer and a DXF reader that carries the geometric characteristic symbols, so a drawing
 * that asked for one would show a missing glyph in at least one of the three. Strokes render identically everywhere, and
 * they scale with the frame height the way the standards specify.
 *
 * ASME Y14.5-2018 withdrew concentricity and symmetry. They are still in ISO 1101, so they stay in the set and the
 * validator reports them against an ASME drawing rather than refusing them outright.
 */

export type GdtCategory = "form" | "profile" | "orientation" | "location" | "runout";

export type GdtCharacteristic =
  | "straightness" | "flatness" | "circularity" | "cylindricity"
  | "profile-of-a-line" | "profile-of-a-surface"
  | "angularity" | "perpendicularity" | "parallelism"
  | "position" | "concentricity" | "symmetry"
  | "circular-runout" | "total-runout";

export const GDT_CHARACTERISTICS: readonly GdtCharacteristic[] = [
  "straightness", "flatness", "circularity", "cylindricity",
  "profile-of-a-line", "profile-of-a-surface",
  "angularity", "perpendicularity", "parallelism",
  "position", "concentricity", "symmetry",
  "circular-runout", "total-runout"
];

/** How the tolerance value applies to the material: at maximum material condition, at least material, or regardless (the default). */
export type MaterialCondition = "mmc" | "lmc";
/** How a datum feature of size is referenced: at maximum or least material boundary. Omitted means regardless of boundary. */
export type DatumBoundary = "mmb" | "lmb";
export type ToleranceZone = "linear" | "diametral" | "spherical";

/** Frame modifiers that are not the material condition or the zone shape. */
export type FrameModifier = "free-state" | "tangent-plane" | "statistical" | "all-around" | "all-over" | "continuous-feature" | "unequally-disposed";

export interface DatumReference {
  /** A single letter, or two joined by a hyphen for a common axis, such as "A" or "A-B". */
  readonly label: string;
  readonly boundary?: DatumBoundary;
}

export interface FeatureControlFrame {
  readonly id: string;
  readonly characteristic: GdtCharacteristic;
  /** The width of the tolerance zone in millimetres. */
  readonly toleranceMm: number;
  readonly zone: ToleranceZone;
  readonly materialCondition?: MaterialCondition;
  readonly datumReferences: readonly DatumReference[];
  /** Height of a projected tolerance zone in millimetres, for a threaded or press-fit hole. */
  readonly projectedZoneMm?: number;
  readonly modifiers?: readonly FrameModifier[];
  /** The lower tier of a composite frame. It repeats the characteristic and tightens the tolerance. */
  readonly lowerSegment?: {
    readonly toleranceMm: number;
    readonly zone: ToleranceZone;
    readonly materialCondition?: MaterialCondition;
    readonly datumReferences: readonly DatumReference[];
  };
  /** What the frame points at, so the drawing can lead to it and a change to the model can invalidate it. */
  readonly featureId: string;
}

export interface DatumFeature {
  readonly label: string;
  readonly featureId: string;
  readonly description: string;
  /** True for a hole, a pin, a slot or a tab: a feature that has a size, and can therefore be referenced at a boundary. */
  readonly featureOfSize: boolean;
}

export type DatumTargetForm = "point" | "line" | "circular-area" | "rectangular-area";

export interface DatumTarget {
  /** The datum the target belongs to, such as "A". */
  readonly datumLabel: string;
  /** Which target of that datum this is, counted from 1, so the label reads A1, A2, A3. */
  readonly index: number;
  readonly form: DatumTargetForm;
  /** Diameter of a circular area, or the two sides of a rectangular one, in millimetres. Omitted for a point or a line. */
  readonly sizeMm?: number | readonly [number, number];
  /** Where the target sits in the view it is drawn on. */
  readonly atMm: Vec2;
}

export type GdtProblemCode =
  | "DATUM_NOT_ALLOWED"
  | "DATUM_REQUIRED"
  | "TOO_MANY_DATUMS"
  | "DATUM_REPEATED"
  | "DATUM_LABEL_INVALID"
  | "DATUM_BOUNDARY_NOT_ALLOWED"
  | "DATUM_NOT_A_FEATURE_OF_SIZE"
  | "MATERIAL_CONDITION_NOT_ALLOWED"
  | "ZONE_NOT_ALLOWED"
  | "PROJECTED_ZONE_NOT_ALLOWED"
  | "MODIFIER_NOT_ALLOWED"
  | "TOLERANCE_INVALID"
  | "COMPOSITE_TIER_INVALID"
  | "WITHDRAWN_CHARACTERISTIC"
  | "DATUM_UNDECLARED";

export interface GdtProblem {
  readonly code: GdtProblemCode;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly recovery: string;
}

export type DraftingStandard = "iso" | "asme";

interface CharacteristicRule {
  readonly category: GdtCategory;
  readonly minDatums: number;
  readonly maxDatums: number;
  readonly allowsMaterialCondition: boolean;
  readonly allowsDatumBoundary: boolean;
  readonly allowsProjectedZone: boolean;
  readonly allowsDiametralZone: boolean;
  readonly allowsSphericalZone: boolean;
  readonly allowsComposite: boolean;
  readonly modifiers: readonly FrameModifier[];
  /** Plain English for a message. */
  readonly label: string;
}

const UNIVERSAL_MODIFIERS: readonly FrameModifier[] = ["free-state", "continuous-feature"];

const RULES: Readonly<Record<GdtCharacteristic, CharacteristicRule>> = {
  straightness: { category: "form", minDatums: 0, maxDatums: 0, allowsMaterialCondition: true, allowsDatumBoundary: false, allowsProjectedZone: false, allowsDiametralZone: true, allowsSphericalZone: false, allowsComposite: false, modifiers: [...UNIVERSAL_MODIFIERS, "statistical"], label: "straightness" },
  flatness: { category: "form", minDatums: 0, maxDatums: 0, allowsMaterialCondition: false, allowsDatumBoundary: false, allowsProjectedZone: false, allowsDiametralZone: false, allowsSphericalZone: false, allowsComposite: false, modifiers: UNIVERSAL_MODIFIERS, label: "flatness" },
  circularity: { category: "form", minDatums: 0, maxDatums: 0, allowsMaterialCondition: false, allowsDatumBoundary: false, allowsProjectedZone: false, allowsDiametralZone: false, allowsSphericalZone: false, allowsComposite: false, modifiers: UNIVERSAL_MODIFIERS, label: "circularity" },
  cylindricity: { category: "form", minDatums: 0, maxDatums: 0, allowsMaterialCondition: false, allowsDatumBoundary: false, allowsProjectedZone: false, allowsDiametralZone: false, allowsSphericalZone: false, allowsComposite: false, modifiers: UNIVERSAL_MODIFIERS, label: "cylindricity" },
  "profile-of-a-line": { category: "profile", minDatums: 0, maxDatums: 3, allowsMaterialCondition: false, allowsDatumBoundary: true, allowsProjectedZone: false, allowsDiametralZone: false, allowsSphericalZone: false, allowsComposite: true, modifiers: [...UNIVERSAL_MODIFIERS, "all-around", "all-over", "unequally-disposed"], label: "profile of a line" },
  "profile-of-a-surface": { category: "profile", minDatums: 0, maxDatums: 3, allowsMaterialCondition: false, allowsDatumBoundary: true, allowsProjectedZone: false, allowsDiametralZone: false, allowsSphericalZone: false, allowsComposite: true, modifiers: [...UNIVERSAL_MODIFIERS, "all-around", "all-over", "unequally-disposed"], label: "profile of a surface" },
  angularity: { category: "orientation", minDatums: 1, maxDatums: 3, allowsMaterialCondition: true, allowsDatumBoundary: true, allowsProjectedZone: false, allowsDiametralZone: true, allowsSphericalZone: false, allowsComposite: false, modifiers: [...UNIVERSAL_MODIFIERS, "tangent-plane", "statistical"], label: "angularity" },
  perpendicularity: { category: "orientation", minDatums: 1, maxDatums: 3, allowsMaterialCondition: true, allowsDatumBoundary: true, allowsProjectedZone: true, allowsDiametralZone: true, allowsSphericalZone: false, allowsComposite: false, modifiers: [...UNIVERSAL_MODIFIERS, "tangent-plane", "statistical"], label: "perpendicularity" },
  parallelism: { category: "orientation", minDatums: 1, maxDatums: 3, allowsMaterialCondition: true, allowsDatumBoundary: true, allowsProjectedZone: false, allowsDiametralZone: true, allowsSphericalZone: false, allowsComposite: false, modifiers: [...UNIVERSAL_MODIFIERS, "tangent-plane", "statistical"], label: "parallelism" },
  position: { category: "location", minDatums: 1, maxDatums: 3, allowsMaterialCondition: true, allowsDatumBoundary: true, allowsProjectedZone: true, allowsDiametralZone: true, allowsSphericalZone: true, allowsComposite: true, modifiers: [...UNIVERSAL_MODIFIERS, "statistical"], label: "position" },
  concentricity: { category: "location", minDatums: 1, maxDatums: 3, allowsMaterialCondition: false, allowsDatumBoundary: false, allowsProjectedZone: false, allowsDiametralZone: true, allowsSphericalZone: false, allowsComposite: false, modifiers: UNIVERSAL_MODIFIERS, label: "concentricity" },
  symmetry: { category: "location", minDatums: 1, maxDatums: 3, allowsMaterialCondition: false, allowsDatumBoundary: false, allowsProjectedZone: false, allowsDiametralZone: false, allowsSphericalZone: false, allowsComposite: false, modifiers: UNIVERSAL_MODIFIERS, label: "symmetry" },
  "circular-runout": { category: "runout", minDatums: 1, maxDatums: 2, allowsMaterialCondition: false, allowsDatumBoundary: false, allowsProjectedZone: false, allowsDiametralZone: false, allowsSphericalZone: false, allowsComposite: false, modifiers: UNIVERSAL_MODIFIERS, label: "circular runout" },
  "total-runout": { category: "runout", minDatums: 1, maxDatums: 2, allowsMaterialCondition: false, allowsDatumBoundary: false, allowsProjectedZone: false, allowsDiametralZone: false, allowsSphericalZone: false, allowsComposite: false, modifiers: UNIVERSAL_MODIFIERS, label: "total runout" }
};

/** The rule table entry for a characteristic: its category, how many datums it takes, and which modifiers it allows. */
export function characteristicRule(characteristic: GdtCharacteristic): CharacteristicRule {
  return RULES[characteristic];
}

export function characteristicCategory(characteristic: GdtCharacteristic): GdtCategory {
  return RULES[characteristic].category;
}

/** Datum letters I, O and Q are not used, because they read as 1, 0 and either of those on a drawing. */
const DATUM_LETTER = /^[A-HJ-NPR-Z]$/u;

function datumLetters(label: string): readonly string[] {
  return label.split("-").map((part) => part.trim());
}

/**
 * Everything wrong with one feature control frame, as problems a user can act on. An empty list means the frame follows the
 * standard. `declaredDatums` is the drawing's datum features; when it is given, a reference to a letter the drawing never
 * declares is reported, and a boundary modifier on a datum that has no size is refused.
 */
export function validateFeatureControlFrame(frame: FeatureControlFrame, standard: DraftingStandard, declaredDatums: readonly DatumFeature[] = []): readonly GdtProblem[] {
  const rule = RULES[frame.characteristic];
  const problems: GdtProblem[] = [];
  const add = (code: GdtProblemCode, message: string, recovery: string, severity: "error" | "warning" = "error"): void => {
    problems.push({ code, severity, message, recovery });
  };

  if (!Number.isFinite(frame.toleranceMm) || frame.toleranceMm <= 0) {
    add("TOLERANCE_INVALID", `The ${rule.label} tolerance is ${frame.toleranceMm}, and a tolerance zone must be wider than zero.`, "Enter a positive zone width in millimetres.");
  }
  if (standard === "asme" && (frame.characteristic === "concentricity" || frame.characteristic === "symmetry")) {
    add("WITHDRAWN_CHARACTERISTIC", `ASME Y14.5-2018 withdrew ${rule.label}.`, "Use position or profile of a surface, or set the drawing standard to ISO.", "warning");
  }

  const count = frame.datumReferences.length;
  if (rule.maxDatums === 0 && count > 0) {
    add("DATUM_NOT_ALLOWED", `${capitalize(rule.label)} is a form characteristic: it controls the feature against itself, so it takes no datum reference, and this frame gives ${count}.`, "Remove the datum references, or choose an orientation, location or runout characteristic if the feature is to be controlled against a datum.");
  } else if (count < rule.minDatums) {
    add("DATUM_REQUIRED", `${capitalize(rule.label)} needs at least ${rule.minDatums} datum reference${rule.minDatums === 1 ? "" : "s"} and this frame has ${count}.`, "Add the primary datum the feature is controlled against.");
  } else if (count > rule.maxDatums) {
    add("TOO_MANY_DATUMS", `${capitalize(rule.label)} accepts at most ${rule.maxDatums} datum reference${rule.maxDatums === 1 ? "" : "s"} and this frame has ${count}.`, `Keep the ${rule.maxDatums} that establish the reference frame and remove the rest.`);
  }

  const seen = new Set<string>();
  for (const reference of frame.datumReferences) {
    for (const letter of datumLetters(reference.label)) {
      if (!DATUM_LETTER.test(letter)) {
        add("DATUM_LABEL_INVALID", `Datum reference "${reference.label}" is not a datum letter. Datums are single letters from A to Z, and I, O and Q are not used because they read as 1 and 0 on a drawing.`, "Rename the datum feature to an unused letter.");
        continue;
      }
      if (seen.has(letter)) {
        add("DATUM_REPEATED", `Datum ${letter} is referenced more than once in the same frame.`, "A reference frame uses each datum once; remove the repeat.");
      }
      seen.add(letter);
      if (declaredDatums.length > 0 && !declaredDatums.some((datum) => datum.label === letter)) {
        add("DATUM_UNDECLARED", `Datum ${letter} is referenced but the drawing does not identify a datum feature ${letter}.`, `Place a datum feature symbol ${letter} on the feature it names.`);
      }
    }
    if (reference.boundary !== undefined) {
      if (!rule.allowsDatumBoundary) {
        const why = rule.category === "runout"
          ? `${capitalize(rule.label)} is always measured about the actual axis, so its datum is referenced regardless of boundary.`
          : `${capitalize(rule.label)} takes no datum reference, so it takes no datum boundary either.`;
        add("DATUM_BOUNDARY_NOT_ALLOWED", `Datum ${reference.label} is referenced at ${reference.boundary.toUpperCase()}. ${why}`, "Remove the boundary modifier from the datum reference.");
      } else if (declaredDatums.length > 0) {
        const declared = declaredDatums.find((datum) => datum.label === datumLetters(reference.label)[0]);
        if (declared !== undefined && !declared.featureOfSize) {
          add("DATUM_NOT_A_FEATURE_OF_SIZE", `Datum ${reference.label} is referenced at ${reference.boundary.toUpperCase()}, but datum feature ${reference.label} is ${declared.description}, which has no size.`, "Reference a plane regardless of boundary, or move the boundary modifier to a datum that is a hole, pin, slot or tab.");
        }
      }
    }
  }

  if (frame.materialCondition !== undefined && !rule.allowsMaterialCondition) {
    const why = rule.category === "form"
      ? `${capitalize(rule.label)} applies to a surface, not to a feature of size, so there is no material condition to apply it at.`
      : rule.category === "runout"
        ? `${capitalize(rule.label)} is always measured regardless of feature size.`
        : `${capitalize(rule.label)} is always applied regardless of feature size.`;
    add("MATERIAL_CONDITION_NOT_ALLOWED", `This frame applies ${capitalize(rule.label)} at ${frame.materialCondition.toUpperCase()}. ${why}`, "Remove the material condition modifier, or use position if a bonus tolerance is wanted.");
  }
  if (frame.zone === "diametral" && !rule.allowsDiametralZone) {
    add("ZONE_NOT_ALLOWED", `${capitalize(rule.label)} has a zone between two parallel planes or surfaces, not a cylindrical one, so it cannot carry a diameter symbol.`, "Set the zone to linear.");
  }
  if (frame.zone === "spherical" && !rule.allowsSphericalZone) {
    add("ZONE_NOT_ALLOWED", `${capitalize(rule.label)} has no spherical tolerance zone.`, "Set the zone to linear, or to diametral where the characteristic allows it.");
  }
  if (frame.projectedZoneMm !== undefined) {
    if (!rule.allowsProjectedZone) {
      add("PROJECTED_ZONE_NOT_ALLOWED", `${capitalize(rule.label)} cannot carry a projected tolerance zone; only position and perpendicularity can, because the zone is projected out of a hole along its axis.`, "Remove the projected zone, or apply it to the position or perpendicularity of the hole axis.");
    } else if (!(frame.projectedZoneMm > 0)) {
      add("PROJECTED_ZONE_NOT_ALLOWED", `The projected tolerance zone height is ${frame.projectedZoneMm}, and a projected zone must stand proud of the face by more than zero.`, "Enter the height the fastener projects, in millimetres.");
    }
  }
  for (const modifier of frame.modifiers ?? []) {
    if (!rule.modifiers.includes(modifier)) {
      add("MODIFIER_NOT_ALLOWED", `${capitalize(rule.label)} does not take the ${modifier.replaceAll("-", " ")} modifier.`, `Allowed modifiers for ${rule.label} are ${rule.modifiers.map((value) => value.replaceAll("-", " ")).join(", ")}.`);
    }
  }

  const lower = frame.lowerSegment;
  if (lower !== undefined) {
    if (!rule.allowsComposite) {
      add("COMPOSITE_TIER_INVALID", `${capitalize(rule.label)} has no composite form; only position and profile are written as two tiers.`, "Remove the lower tier, or write the second control as its own frame below this one.");
    } else {
      if (!(lower.toleranceMm > 0) || lower.toleranceMm >= frame.toleranceMm) {
        add("COMPOSITE_TIER_INVALID", `The lower tier of this composite frame is ${lower.toleranceMm} mm and the upper tier is ${frame.toleranceMm} mm. The lower tier refines the upper one, so it must be tighter.`, "Make the lower tier smaller than the upper tier.");
      }
      const upperLabels = frame.datumReferences.map((reference) => reference.label);
      lower.datumReferences.forEach((reference, index) => {
        if (upperLabels[index] !== reference.label) {
          add("COMPOSITE_TIER_INVALID", `The lower tier references datum ${reference.label} in place ${index + 1}, and the upper tier references ${upperLabels[index] ?? "nothing"} there. A lower tier repeats the upper tier's datums in the same order and may only stop short.`, "Use the same datums, in the same order, or fewer of them.");
        }
      });
      if (lower.datumReferences.length > frame.datumReferences.length) {
        add("COMPOSITE_TIER_INVALID", `The lower tier references ${lower.datumReferences.length} datums and the upper tier references ${frame.datumReferences.length}. A lower tier cannot add a datum the upper tier does not have.`, "Remove the extra datum reference from the lower tier.");
      }
    }
  }
  return problems;
}

/** Problems across a whole drawing's GD&T: every frame, plus datum targets that name a datum nobody declared. */
export function validateGdtScheme(frames: readonly FeatureControlFrame[], datums: readonly DatumFeature[], targets: readonly DatumTarget[], standard: DraftingStandard): readonly GdtProblem[] {
  const problems: GdtProblem[] = [];
  for (const frame of frames) problems.push(...validateFeatureControlFrame(frame, standard, datums));
  const labels = new Set(datums.map((datum) => datum.label));
  const duplicates = new Set<string>();
  for (const datum of datums) {
    if (duplicates.has(datum.label)) {
      problems.push({ code: "DATUM_REPEATED", severity: "error", message: `Datum ${datum.label} is declared on more than one feature.`, recovery: "Give the second feature the next unused datum letter." });
    }
    duplicates.add(datum.label);
    if (!DATUM_LETTER.test(datum.label)) {
      problems.push({ code: "DATUM_LABEL_INVALID", severity: "error", message: `Datum feature "${datum.label}" is not a datum letter. Datums are single letters from A to Z, and I, O and Q are not used.`, recovery: "Rename the datum feature to an unused letter." });
    }
  }
  for (const target of targets) {
    if (!labels.has(target.datumLabel)) {
      problems.push({ code: "DATUM_UNDECLARED", severity: "error", message: `Datum target ${datumTargetLabel(target)} names datum ${target.datumLabel}, which the drawing does not declare.`, recovery: `Add a datum feature symbol ${target.datumLabel}, or point the target at a datum that exists.` });
    }
    if (target.index < 1 || !Number.isSafeInteger(target.index)) {
      problems.push({ code: "DATUM_LABEL_INVALID", severity: "error", message: `Datum target ${target.datumLabel}${target.index} is numbered ${target.index}; targets are numbered from 1.`, recovery: "Number the targets of a datum 1, 2, 3 in the order they are set up." });
    }
  }
  return problems;
}

export function datumTargetLabel(target: DatumTarget): string {
  return `${target.datumLabel}${target.index}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Symbols, drawn as strokes in a unit box so they render the same in SVG, PDF and DXF
// ---------------------------------------------------------------------------------------------------------------------

export type SymbolStroke =
  | { readonly kind: "polyline"; readonly points: readonly Vec2[]; readonly closed: boolean }
  | { readonly kind: "circle"; readonly centreMm: Vec2; readonly radiusMm: number }
  | { readonly kind: "arc"; readonly centreMm: Vec2; readonly radiusMm: number; readonly startDeg: number; readonly endDeg: number };

const line = (ax: number, ay: number, bx: number, by: number): SymbolStroke => ({ kind: "polyline", points: [[ax, ay], [bx, by]], closed: false });
const shape = (points: readonly Vec2[], closed = true): SymbolStroke => ({ kind: "polyline", points, closed });
const ring = (cx: number, cy: number, radius: number): SymbolStroke => ({ kind: "circle", centreMm: [cx, cy], radiusMm: radius });

/** An arrowhead as a filled-looking outline, used by the runout symbols. */
function arrow(tipX: number, tipY: number, angleDeg: number, size: number): readonly SymbolStroke[] {
  const radians = (angleDeg * Math.PI) / 180;
  const back = (spread: number): Vec2 => [
    tipX - size * Math.cos(radians - spread),
    tipY - size * Math.sin(radians - spread)
  ];
  return [shape([[tipX, tipY], back(0.35), back(-0.35)], true)];
}

const SYMBOLS: Readonly<Record<GdtCharacteristic, readonly SymbolStroke[]>> = {
  straightness: [line(0.1, 0.5, 0.9, 0.5)],
  flatness: [shape([[0.1, 0.3], [0.68, 0.3], [0.9, 0.7], [0.32, 0.7]])],
  circularity: [ring(0.5, 0.5, 0.32)],
  cylindricity: [ring(0.5, 0.5, 0.24), line(0.12, 0.2, 0.3, 0.8), line(0.7, 0.2, 0.88, 0.8)],
  "profile-of-a-line": [{ kind: "arc", centreMm: [0.5, 0.33], radiusMm: 0.37, startDeg: 0, endDeg: 180 }],
  "profile-of-a-surface": [{ kind: "arc", centreMm: [0.5, 0.33], radiusMm: 0.37, startDeg: 0, endDeg: 180 }, line(0.13, 0.33, 0.87, 0.33)],
  angularity: [line(0.1, 0.2, 0.9, 0.2), line(0.1, 0.2, 0.78, 0.82)],
  perpendicularity: [line(0.15, 0.18, 0.85, 0.18), line(0.5, 0.18, 0.5, 0.85)],
  parallelism: [line(0.22, 0.18, 0.44, 0.82), line(0.56, 0.18, 0.78, 0.82)],
  position: [ring(0.5, 0.5, 0.26), line(0.5, 0.12, 0.5, 0.88), line(0.12, 0.5, 0.88, 0.5)],
  concentricity: [ring(0.5, 0.5, 0.34), ring(0.5, 0.5, 0.17)],
  symmetry: [line(0.5, 0.1, 0.5, 0.9), line(0.18, 0.32, 0.82, 0.32), line(0.18, 0.68, 0.82, 0.68)],
  "circular-runout": [line(0.2, 0.15, 0.72, 0.85), ...arrow(0.72, 0.85, 53, 0.22)],
  "total-runout": [line(0.14, 0.15, 0.66, 0.85), ...arrow(0.66, 0.85, 53, 0.22), line(0.42, 0.15, 0.94, 0.85), ...arrow(0.94, 0.85, 53, 0.22)]
};

/** The strokes of a characteristic's symbol, in a box from (0, 0) to (1, 1) with +y upwards. */
export function characteristicSymbol(characteristic: GdtCharacteristic): readonly SymbolStroke[] {
  return SYMBOLS[characteristic];
}

/** The diameter symbol: a circle with a slash through it, drawn rather than taken from a font. */
export function diameterSymbol(): readonly SymbolStroke[] {
  return [ring(0.5, 0.5, 0.3), line(0.15, 0.15, 0.85, 0.85)];
}

/** The spherical-diameter prefix: the letter S is drawn as text beside this, so only the circle and slash are strokes here. */
export function sphericalDiameterSymbol(): readonly SymbolStroke[] {
  return diameterSymbol();
}

/** The letter inside a circled modifier, or undefined where the modifier has no circled letter. */
export function modifierLetter(modifier: MaterialCondition | DatumBoundary | FrameModifier | "projected"): string | undefined {
  switch (modifier) {
    case "mmc": case "mmb": return "M";
    case "lmc": case "lmb": return "L";
    case "projected": return "P";
    case "free-state": return "F";
    case "tangent-plane": return "T";
    case "statistical": return "ST";
    case "continuous-feature": return "CF";
    case "unequally-disposed": return "U";
    default: return undefined;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Frame layout
// ---------------------------------------------------------------------------------------------------------------------

export interface FrameCompartment {
  readonly kind: "characteristic" | "tolerance" | "datum";
  /** Glyphs drawn before the text: the characteristic symbol, or the diameter symbol on a cylindrical zone. */
  readonly leadingSymbols: readonly SymbolStroke[];
  /** The value or datum letter. Empty in a characteristic compartment, which is all symbol. */
  readonly text: string;
  /** Circled letters that follow the text, in the order the standards write them. */
  readonly circledLetters: readonly string[];
  /** Compartment width as a multiple of the frame height. */
  readonly widthFactor: number;
}

/** How many decimals a tolerance is written to: enough to show the value, never more than four. */
export function formatToleranceValue(value: number): string {
  if (!Number.isFinite(value)) return "0";
  for (let decimals = 0; decimals <= 4; decimals += 1) {
    const text = value.toFixed(decimals);
    if (Math.abs(Number(text) - value) < 1e-9) return text;
  }
  return value.toFixed(4);
}

/**
 * The compartments of a feature control frame, as one row per tier.
 *
 * A composite frame is a single frame two rows tall whose characteristic compartment is shared, so the tiers are returned
 * separately and the writer draws the shared box across both.
 */
export function frameRows(frame: FeatureControlFrame): readonly (readonly FrameCompartment[])[] {
  const rows: FrameCompartment[][] = [];
  const tier = (tolerance: number, zone: ToleranceZone, materialCondition: MaterialCondition | undefined, datums: readonly DatumReference[], withSymbol: boolean): void => {
    const compartments: FrameCompartment[] = [];
    rows.push(compartments);
    compartments.push({
      kind: "characteristic",
      leadingSymbols: withSymbol ? characteristicSymbol(frame.characteristic) : [],
      text: "",
      circledLetters: [],
      widthFactor: 1
    });
    const circled: string[] = [];
    if (materialCondition !== undefined) {
      const letter = modifierLetter(materialCondition);
      if (letter !== undefined) circled.push(letter);
    }
    if (frame.projectedZoneMm !== undefined && frame.projectedZoneMm > 0) circled.push("P");
    for (const modifier of frame.modifiers ?? []) {
      const letter = modifierLetter(modifier);
      if (letter !== undefined) circled.push(letter);
    }
    const prefix = zone === "diametral" ? diameterSymbol() : zone === "spherical" ? sphericalDiameterSymbol() : [];
    const text = `${zone === "spherical" ? "S" : ""}${formatToleranceValue(tolerance)}${frame.projectedZoneMm !== undefined && frame.projectedZoneMm > 0 ? ` ${formatToleranceValue(frame.projectedZoneMm)}` : ""}`;
    compartments.push({
      kind: "tolerance",
      leadingSymbols: prefix,
      text,
      circledLetters: circled,
      widthFactor: Math.max(1.6, text.length * 0.55 + prefix.length * 0.8 + circled.length * 0.8)
    });
    for (const reference of datums) {
      const boundary = reference.boundary === undefined ? [] : [modifierLetter(reference.boundary) ?? ""];
      compartments.push({
        kind: "datum",
        leadingSymbols: [],
        text: reference.label,
        circledLetters: boundary.filter((letter) => letter.length > 0),
        widthFactor: Math.max(0.9, reference.label.length * 0.5 + boundary.length * 0.8)
      });
    }
  };
  tier(frame.toleranceMm, frame.zone, frame.materialCondition, frame.datumReferences, true);
  const lower = frame.lowerSegment;
  if (lower !== undefined) tier(lower.toleranceMm, lower.zone, lower.materialCondition, lower.datumReferences, false);
  return rows;
}

/** Every compartment of a frame, left to right and tier by tier. */
export function frameCompartments(frame: FeatureControlFrame): readonly FrameCompartment[] {
  return frameRows(frame).flat();
}

/** The total width of a frame, in millimetres, for a given compartment height. */
export function frameWidthMm(frame: FeatureControlFrame, heightMm: number): number {
  let widest = 0;
  for (const row of frameRows(frame)) {
    let width = 0;
    for (const compartment of row) width += compartment.widthFactor;
    if (width > widest) widest = width;
  }
  return widest * heightMm;
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Surface texture (ISO 1302) and welds (ISO 2553)
// ---------------------------------------------------------------------------------------------------------------------

export type SurfaceTextureRequirement = "any" | "material-removed" | "material-not-removed";

export interface SurfaceTextureSymbol {
  readonly requirement: SurfaceTextureRequirement;
  /** The roughness value, such as 1.6 for Ra 1.6; written above the long leg. */
  readonly roughnessRaUm?: number;
  /** A machining allowance in millimetres, written to the left of the symbol. */
  readonly machiningAllowanceMm?: number;
  /** A production method such as "milled", written on the horizontal extension. */
  readonly productionMethod?: string;
  /** Lay direction, as the character ISO 1302 uses: =, X, M, C, R or P. */
  readonly lay?: "=" | "X" | "M" | "C" | "R" | "P";
  /** Draw the circle that means the requirement applies all round the part outline. */
  readonly allAround?: boolean;
}

/** The strokes of a surface texture symbol in a unit box: the tick, with the bar and circle the requirement calls for. */
export function surfaceTextureStrokes(symbol: SurfaceTextureSymbol): readonly SymbolStroke[] {
  const strokes: SymbolStroke[] = [line(0, 0.35, 0.35, 0), line(0.35, 0, 1, 1)];
  if (symbol.requirement === "material-removed") strokes.push(line(0, 0.35, 0.64, 0.35));
  if (symbol.requirement === "material-not-removed") strokes.push(ring(0.33, 0.33, 0.2));
  if (symbol.allAround === true) strokes.push(ring(1, 1, 0.12));
  return strokes;
}

export type WeldSymbolKind = "fillet" | "square-groove" | "v-groove" | "bevel-groove" | "u-groove" | "j-groove" | "plug" | "spot" | "seam" | "edge" | "surfacing";

export interface WeldSymbol {
  readonly kind: WeldSymbolKind;
  /** "arrow-side" puts the symbol below the reference line in ISO and ASME alike; "other-side" puts it above. */
  readonly side: "arrow-side" | "other-side" | "both-sides";
  /** Leg length of a fillet, or depth of preparation of a groove, in millimetres. */
  readonly sizeMm?: number;
  /** Length of each weld and the pitch between them, in millimetres, for an intermittent weld. */
  readonly intermittent?: { readonly lengthMm: number; readonly pitchMm: number; readonly staggered: boolean };
  /** Draw the flag that means the weld is made on site. */
  readonly fieldWeld?: boolean;
  /** Draw the circle at the elbow that means the weld goes all round the joint. */
  readonly allAround?: boolean;
  readonly tailNote?: string;
}

/** The strokes of a weld symbol in a unit box, with the reference line along y = 0. */
export function weldSymbolStrokes(kind: WeldSymbolKind): readonly SymbolStroke[] {
  switch (kind) {
    case "fillet": return [shape([[0, 0], [0, 1], [1, 0]], false)];
    case "square-groove": return [line(0.3, 0, 0.3, 1), line(0.7, 0, 0.7, 1)];
    case "v-groove": return [shape([[0, 1], [0.5, 0], [1, 1]], false)];
    case "bevel-groove": return [line(0.35, 0, 0.35, 1), line(0.35, 0, 0.9, 1)];
    case "u-groove": return [shape([[0, 1], [0, 0.4]], false), { kind: "arc", centreMm: [0.5, 0.4], radiusMm: 0.5, startDeg: 180, endDeg: 360 }, shape([[1, 0.4], [1, 1]], false)];
    case "j-groove": return [line(0.3, 0.4, 0.3, 1), { kind: "arc", centreMm: [0.65, 0.4], radiusMm: 0.35, startDeg: 180, endDeg: 360 }, line(1, 0.4, 1, 1)];
    case "plug": return [shape([[0.15, 0], [0.15, 0.8], [0.85, 0.8], [0.85, 0]], false)];
    case "spot": return [ring(0.5, 0.5, 0.35)];
    case "seam": return [ring(0.5, 0.5, 0.35), line(0, 0.5, 1, 0.5)];
    case "edge": return [line(0.3, 0, 0.3, 1), line(0.7, 0, 0.7, 1), line(0.3, 1, 0.7, 1)];
    case "surfacing": return [{ kind: "arc", centreMm: [0.3, 0], radiusMm: 0.3, startDeg: 0, endDeg: 180 }, { kind: "arc", centreMm: [0.8, 0], radiusMm: 0.3, startDeg: 0, endDeg: 180 }];
  }
}

/** The text a weld symbol puts before and after its glyph, as a drafter writes it. */
export function weldSymbolText(symbol: WeldSymbol): { readonly before: string; readonly after: string } {
  const before = symbol.sizeMm === undefined ? "" : formatToleranceValue(symbol.sizeMm);
  const intermittent = symbol.intermittent;
  const after = intermittent === undefined
    ? ""
    : `${formatToleranceValue(intermittent.lengthMm)}-${formatToleranceValue(intermittent.pitchMm)}${intermittent.staggered ? " Z" : ""}`;
  return { before, after };
}
