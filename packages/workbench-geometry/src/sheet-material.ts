import type { BendTable, BendTableRow } from "./bend-table.js";

/**
 * Material rules: the small built-in table a shop starts a sheet-metal part from. A rule holds the numbers that decide how a part
 * is drawn and developed — the K-factor, the inner bend radius as a multiple of thickness, the shortest flange the brake can hold,
 * the smallest corner relief and the grain advice — for the thicknesses that material is normally stocked in.
 *
 * These are typical air-bend starting values from published practice, not measurements from a press brake. A shop that knows its
 * own tooling edits the rule (or stores a bend table) before cutting; `materialRuleProblem` checks an edited rule and
 * `bendTableOfMaterialRule` turns one into the bend table the flat pattern reads.
 */

export interface SheetMaterialRule {
  readonly id: string;
  readonly name: string;
  /** The thicknesses this rule covers, in millimetres, smallest first. */
  readonly thicknessesMm: readonly number[];
  /** Neutral-fibre position as a fraction of thickness, used where the rule has no bend table of its own. */
  readonly kFactor: number;
  /** Inner bend radius as a multiple of thickness: the default radius a flange of this material is drawn with. */
  readonly bendRadiusFactor: number;
  /** The shortest flange the brake can form, as a multiple of thickness; a shorter flange has nothing to hold on to. */
  readonly minFlangeFactor: number;
  /** The smallest corner relief that keeps the corner from tearing, as a multiple of thickness. */
  readonly minReliefFactor: number;
  /** Density in kilograms per cubic metre, for the blank's mass. */
  readonly densityKgM3: number;
  /** What the rule says about rolling direction, in the words a drawing note would use. */
  readonly grainAdvisory: string;
}

/**
 * The built-in rules. Thicknesses are the common metric stock sizes; the K-factors and radius factors are the air-bend values
 * published for each family (softer alloys sit lower, work-hardening alloys need a larger radius), rounded to what a shop would
 * actually dial in.
 */
export const SHEET_MATERIAL_RULES: readonly SheetMaterialRule[] = [
  {
    id: "material:mild-steel-cr", name: "Mild steel, cold rolled",
    thicknessesMm: [0.8, 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6],
    kFactor: 0.44, bendRadiusFactor: 1, minFlangeFactor: 4, minReliefFactor: 1.5, densityKgM3: 7850,
    grainAdvisory: "Bend across the rolling direction where the part allows it; a bend along the grain cracks sooner."
  },
  {
    id: "material:mild-steel-hr", name: "Mild steel, hot rolled",
    thicknessesMm: [1.5, 2, 2.5, 3, 4, 5, 6, 8, 10],
    kFactor: 0.44, bendRadiusFactor: 1.5, minFlangeFactor: 4, minReliefFactor: 1.5, densityKgM3: 7850,
    grainAdvisory: "Hot-rolled stock has little grain; scale on the surface matters more than direction."
  },
  {
    id: "material:galvanised-steel", name: "Galvanised steel",
    thicknessesMm: [0.8, 1, 1.2, 1.5, 2, 2.5, 3],
    kFactor: 0.44, bendRadiusFactor: 1, minFlangeFactor: 4, minReliefFactor: 1.5, densityKgM3: 7850,
    grainAdvisory: "Bend across the rolling direction; the zinc coat flakes on a tight bend along it."
  },
  {
    id: "material:stainless-304", name: "Stainless steel 304",
    thicknessesMm: [0.8, 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6],
    kFactor: 0.45, bendRadiusFactor: 1, minFlangeFactor: 4.5, minReliefFactor: 2, densityKgM3: 8000,
    grainAdvisory: "Bend across the rolling direction; 304 work-hardens and springs back more than mild steel."
  },
  {
    id: "material:aluminium-5052", name: "Aluminium 5052-H32",
    thicknessesMm: [0.8, 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6],
    kFactor: 0.4, bendRadiusFactor: 1, minFlangeFactor: 4, minReliefFactor: 1.5, densityKgM3: 2680,
    grainAdvisory: "Bend across the rolling direction; 5052 takes a tight bend either way but cracks first along the grain."
  },
  {
    id: "material:aluminium-6061-t6", name: "Aluminium 6061-T6",
    thicknessesMm: [1, 1.5, 2, 2.5, 3, 4, 5, 6],
    kFactor: 0.4, bendRadiusFactor: 2.5, minFlangeFactor: 5, minReliefFactor: 2, densityKgM3: 2700,
    grainAdvisory: "6061-T6 cracks on a tight bend: keep the radius at 2.5 × thickness or more and bend across the grain."
  }
];

export const materialRuleById = (id: string): SheetMaterialRule | undefined => SHEET_MATERIAL_RULES.find((rule) => rule.id === id);

const MAX_THICKNESSES = 24;

/** Checks a rule the user has edited, naming the field and the limit so a refused number says what it should have been. */
export function materialRuleProblem(rule: SheetMaterialRule): string | undefined {
  if (rule.id.trim().length === 0 || rule.id.length > 80) return "A material rule needs an id of 1 to 80 characters.";
  if (rule.name.trim().length === 0 || rule.name.length > 80) return "A material rule needs a name of 1 to 80 characters.";
  if (rule.thicknessesMm.length === 0 || rule.thicknessesMm.length > MAX_THICKNESSES) return `A material rule covers 1 to ${MAX_THICKNESSES} thicknesses; this one lists ${rule.thicknessesMm.length}.`;
  for (const thickness of rule.thicknessesMm) {
    if (!Number.isFinite(thickness) || thickness <= 0 || thickness > 1000) return `Thickness ${thickness} mm is outside 0 to 1000 mm.`;
  }
  if (new Set(rule.thicknessesMm).size !== rule.thicknessesMm.length) return "A material rule cannot list the same thickness twice.";
  if (!Number.isFinite(rule.kFactor) || rule.kFactor <= 0 || rule.kFactor > 1) return "The K-factor must be above 0 and at most 1: it is where the neutral fibre sits as a fraction of thickness.";
  if (!Number.isFinite(rule.bendRadiusFactor) || rule.bendRadiusFactor < 0 || rule.bendRadiusFactor > 50) return "The bend radius factor must be 0 to 50 times thickness.";
  if (!Number.isFinite(rule.minFlangeFactor) || rule.minFlangeFactor < 0 || rule.minFlangeFactor > 100) return "The minimum flange factor must be 0 to 100 times thickness.";
  if (!Number.isFinite(rule.minReliefFactor) || rule.minReliefFactor < 0 || rule.minReliefFactor > 100) return "The minimum relief factor must be 0 to 100 times thickness.";
  if (!Number.isFinite(rule.densityKgM3) || rule.densityKgM3 <= 0 || rule.densityKgM3 > 30_000) return "The density must be above 0 and at most 30000 kg/m³.";
  if (rule.grainAdvisory.length > 300) return "The grain note is at most 300 characters.";
  return undefined;
}

export type MaterialRuleEdit =
  | { readonly ok: true; readonly rule: SheetMaterialRule }
  | { readonly ok: false; readonly message: string };

/** Applies an edit to a rule and checks the result, so the caller never holds a rule that would develop a part wrongly. */
export function editMaterialRule(rule: SheetMaterialRule, patch: Partial<SheetMaterialRule>): MaterialRuleEdit {
  const next: SheetMaterialRule = { ...rule, ...patch };
  const problem = materialRuleProblem(next);
  return problem === undefined ? { ok: true, rule: next } : { ok: false, message: problem };
}

/** The inner bend radius this rule asks for at a thickness, and the relief and shortest flange that go with it. */
export interface SheetMaterialDefaults {
  readonly innerRadiusMm: number;
  readonly minFlangeLengthMm: number;
  readonly minReliefMm: number;
  readonly kFactor: number;
}

export function materialDefaultsAt(rule: SheetMaterialRule, thicknessMm: number): SheetMaterialDefaults {
  return {
    innerRadiusMm: rule.bendRadiusFactor * thicknessMm,
    minFlangeLengthMm: rule.minFlangeFactor * thicknessMm,
    minReliefMm: rule.minReliefFactor * thicknessMm,
    kFactor: rule.kFactor
  };
}

/**
 * The bend table a rule implies: one row per thickness at that thickness's own default radius, all carrying the rule's K-factor,
 * and the rule's K-factor as the table's default so a radius the rule does not list is still developed with the right value.
 */
export function bendTableOfMaterialRule(rule: SheetMaterialRule): BendTable {
  const rows: BendTableRow[] = rule.thicknessesMm.map((thicknessMm) => ({
    thicknessMm, innerRadiusMm: rule.bendRadiusFactor * thicknessMm, kFactor: rule.kFactor
  }));
  return { name: rule.name, defaultKFactor: rule.kFactor, rows };
}

/** The mass of a blank of this material: outline area in mm² × thickness × density, in kilograms. */
export function blankMassKg(rule: SheetMaterialRule, areaMm2: number, thicknessMm: number): number {
  return (areaMm2 * thicknessMm * 1e-9) * rule.densityKgM3;
}

/** What a part breaks against its material rule, as lines a drawing note or a warning panel can show. */
export interface SheetRuleCheckInput {
  readonly thicknessMm: number;
  readonly flanges: readonly { readonly name: string; readonly lengthMm: number; readonly innerRadiusMm: number }[];
  readonly reliefsMm: readonly { readonly name: string; readonly sizeMm: number }[];
}

/**
 * Checks a part against its material rule. Each line names the feature, the number it has and the number the rule asks for, so
 * the user can judge it rather than being told only that something is wrong.
 */
export function materialRuleWarnings(rule: SheetMaterialRule, part: SheetRuleCheckInput): readonly string[] {
  const defaults = materialDefaultsAt(rule, part.thicknessMm);
  const warnings: string[] = [];
  if (!rule.thicknessesMm.some((thickness) => Math.abs(thickness - part.thicknessMm) < 1e-6)) {
    warnings.push(`${rule.name} is not stocked at ${part.thicknessMm} mm in this rule; it lists ${rule.thicknessesMm.join(", ")} mm.`);
  }
  for (const flange of part.flanges) {
    if (flange.lengthMm + 1e-9 < defaults.minFlangeLengthMm) {
      warnings.push(`${flange.name} is ${flange.lengthMm.toFixed(1)} mm long; ${rule.name} needs at least ${defaults.minFlangeLengthMm.toFixed(1)} mm (${rule.minFlangeFactor} × thickness) for the brake to hold it.`);
    }
    if (flange.innerRadiusMm + 1e-9 < defaults.innerRadiusMm) {
      warnings.push(`${flange.name} is bent to ${flange.innerRadiusMm.toFixed(2)} mm inside radius; ${rule.name} asks for ${defaults.innerRadiusMm.toFixed(2)} mm (${rule.bendRadiusFactor} × thickness) or more.`);
    }
  }
  for (const relief of part.reliefsMm) {
    if (relief.sizeMm + 1e-9 < defaults.minReliefMm) {
      warnings.push(`${relief.name} is ${relief.sizeMm.toFixed(2)} mm; ${rule.name} asks for ${defaults.minReliefMm.toFixed(2)} mm (${rule.minReliefFactor} × thickness) or more so the corner does not tear.`);
    }
  }
  return warnings;
}

const num = (value: number): string => String(Number(value.toFixed(5)));

const RULE_HEADER = "id,name,thicknesses_mm,k_factor,bend_radius_factor,min_flange_factor,min_relief_factor,density_kg_m3,grain_advisory";

/** The rules as CSV, thicknesses joined with spaces so each rule stays one line; `parseMaterialRulesCsv` reads it back. */
export function materialRulesCsv(rules: readonly SheetMaterialRule[]): string {
  const lines = [RULE_HEADER];
  for (const rule of rules) {
    lines.push([
      rule.id, rule.name.replaceAll(",", ";"), rule.thicknessesMm.map(num).join(" "),
      num(rule.kFactor), num(rule.bendRadiusFactor), num(rule.minFlangeFactor), num(rule.minReliefFactor), num(rule.densityKgM3),
      rule.grainAdvisory.replaceAll(",", ";")
    ].join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export type MaterialRulesParse =
  | { readonly ok: true; readonly rules: readonly SheetMaterialRule[] }
  | { readonly ok: false; readonly message: string };

/** Reads the CSV `materialRulesCsv` writes (header optional), checking every rule as it goes. */
export function parseMaterialRulesCsv(text: string): MaterialRulesParse {
  const rules: SheetMaterialRule[] = [];
  const lines = text.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== "");
  for (let index = 0; index < lines.length; index += 1) {
    const cells = lines[index]!.split(",").map((cell) => cell.trim());
    if (index === 0 && cells[0] === "id") continue;
    if (cells.length < 9) return { ok: false, message: `Line ${index + 1}: expected 9 values (${RULE_HEADER}).` };
    const thicknesses = cells[2]!.split(/\s+/u).filter((part) => part !== "").map(Number);
    if (thicknesses.some((value) => !Number.isFinite(value))) return { ok: false, message: `Line ${index + 1}: the thicknesses must be numbers separated by spaces.` };
    const numbers = [cells[3]!, cells[4]!, cells[5]!, cells[6]!, cells[7]!].map(Number);
    if (numbers.some((value) => !Number.isFinite(value))) return { ok: false, message: `Line ${index + 1}: the K-factor, factors and density must be numbers.` };
    const rule: SheetMaterialRule = {
      id: cells[0]!, name: cells[1]!, thicknessesMm: thicknesses,
      kFactor: numbers[0]!, bendRadiusFactor: numbers[1]!, minFlangeFactor: numbers[2]!, minReliefFactor: numbers[3]!, densityKgM3: numbers[4]!,
      grainAdvisory: cells.slice(8).join(",")
    };
    const problem = materialRuleProblem(rule);
    if (problem !== undefined) return { ok: false, message: `Line ${index + 1}: ${problem}` };
    rules.push(rule);
  }
  if (rules.length === 0) return { ok: false, message: "No material rules were found in that text." };
  return { ok: true, rules };
}
