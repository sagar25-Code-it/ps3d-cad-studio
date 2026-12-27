import { foldChainSection, unfoldChain, walkFoldChain, type FlatDevelopment, type FoldChain, type FoldChainResult } from "./sheet-fold-chain.js";
import type { BendKResolver, BendTable } from "./bend-table.js";

/**
 * Hems: the edge of a sheet folded back on itself to take the sharpness off, stiffen the edge and hide the cut. The three kinds a
 * brake can make differ only in how far the fold closes and what the radius is, so each is a fold chain and everything else — the
 * cross-section, the flat length, the bend report — comes from `sheet-fold-chain`.
 *
 * - closed: the return leg lies against the base. The radius cannot be zero on a real brake, so a closed hem is formed at a small
 *   fraction of the thickness and the two faces touch.
 * - open: the return leg stands a gap away, so the hem is a 180° bend at the radius that leaves that gap.
 * - teardrop: a 180° bend followed by a second bend that closes the mouth, leaving a teardrop-shaped opening. It is what a brittle
 *   or coated material gets instead of a closed hem, because the tip never has to be crushed flat.
 */

export type HemKind = "closed" | "open" | "teardrop";

/** The inner radius of a closed hem as a fraction of thickness: flat enough to touch, open enough for the tool to form it. */
export const CLOSED_HEM_RADIUS_FACTOR = 0.05;

/** How far a teardrop hem's second bend closes the mouth, in degrees, where the caller names none. */
export const DEFAULT_TEARDROP_CLOSE_DEG = 30;

export interface HemSpec {
  readonly kind: HemKind;
  readonly thicknessMm: number;
  /** The return leg: how far the folded material reaches back over the base, measured from the end of the bend. */
  readonly legLengthMm: number;
  /**
   * Open hem: the gap between the base and the return leg, which sets the bend radius to half of it. Ignored by a closed hem.
   * A teardrop hem uses it as the radius of its first bend, which is what makes the teardrop's round part.
   */
  readonly gapMm?: number;
  /** Teardrop hem: how far the second bend closes the mouth. 0 leaves an open hem; near 90 nearly shuts it. */
  readonly closeAngleDeg?: number;
}

export const MAX_HEM_LEG_MM = 1000;

/** Checks a hem before it is built, naming the field and the limit. */
export function hemProblem(spec: HemSpec): string | undefined {
  if (!Number.isFinite(spec.thicknessMm) || spec.thicknessMm <= 0 || spec.thicknessMm > 1000) return "A hem needs a sheet thickness above 0 mm and at most 1000 mm.";
  if (!Number.isFinite(spec.legLengthMm) || spec.legLengthMm <= 0 || spec.legLengthMm > MAX_HEM_LEG_MM) return `A hem's return leg must be above 0 mm and at most ${MAX_HEM_LEG_MM} mm.`;
  if (spec.kind !== "closed") {
    const gap = spec.gapMm;
    if (gap === undefined || !Number.isFinite(gap) || gap <= 0 || gap > 1000) return `An ${spec.kind} hem needs a gap above 0 mm and at most 1000 mm; it sets the bend radius to half the gap.`;
  }
  if (spec.kind === "teardrop") {
    const close = spec.closeAngleDeg ?? DEFAULT_TEARDROP_CLOSE_DEG;
    if (!Number.isFinite(close) || close <= 0 || close > 90) return "A teardrop hem closes by more than 0° and at most 90°; that second bend is what leaves the teardrop mouth.";
  }
  return undefined;
}

/** The inner radius of the hem's first (180°) bend: a closed hem's small forming radius, or half the gap of the other two. */
export function hemInnerRadiusMm(spec: HemSpec): number {
  if (spec.kind === "closed") return CLOSED_HEM_RADIUS_FACTOR * spec.thicknessMm;
  return (spec.gapMm ?? 0) / 2;
}

/**
 * The hem as a fold chain, hanging off a base of `baseLengthMm`. The first bend turns the material a full 180° back over the base;
 * a teardrop then adds the closing bend at the same radius, with the return leg after it.
 */
export function hemFoldChain(spec: HemSpec, baseLengthMm: number): FoldChainResult<FoldChain> {
  const problem = hemProblem(spec);
  if (problem !== undefined) return { ok: false, message: problem };
  if (!Number.isFinite(baseLengthMm) || baseLengthMm < 0 || baseLengthMm > 100_000) return { ok: false, message: "The base the hem is folded from must be 0 mm or more and at most 100 m." };
  const radius = hemInnerRadiusMm(spec);
  if (spec.kind === "teardrop") {
    const close = spec.closeAngleDeg ?? DEFAULT_TEARDROP_CLOSE_DEG;
    return {
      ok: true,
      value: {
        thicknessMm: spec.thicknessMm, firstLengthMm: baseLengthMm,
        bends: [
          { angleDeg: 180, innerRadiusMm: radius, direction: "up", afterLengthMm: 0 },
          { angleDeg: close, innerRadiusMm: radius, direction: "up", afterLengthMm: spec.legLengthMm }
        ]
      }
    };
  }
  return {
    ok: true,
    value: {
      thicknessMm: spec.thicknessMm, firstLengthMm: baseLengthMm,
      bends: [{ angleDeg: 180, innerRadiusMm: radius, direction: "up", afterLengthMm: spec.legLengthMm }]
    }
  };
}

/** The hem's cross-section, ready to extrude into a solid: the base, the fold and the return leg as one closed loop. */
export function hemSection(spec: HemSpec, baseLengthMm: number, arcStepDeg = 7.5): FoldChainResult<readonly (readonly [number, number])[]> {
  const chain = hemFoldChain(spec, baseLengthMm);
  if (!chain.ok) return chain;
  return foldChainSection(chain.value, arcStepDeg);
}

/** The hem unfolded: the blank length and the bends, developed with a fixed K-factor, a bend table or a resolver. */
export function hemFlatDevelopment(spec: HemSpec, baseLengthMm: number, kFactor: number | BendKResolver | BendTable): FoldChainResult<FlatDevelopment> {
  const chain = hemFoldChain(spec, baseLengthMm);
  if (!chain.ok) return chain;
  return unfoldChain(chain.value, kFactor);
}

/**
 * The height of the formed hem measured across the sheet: how far the return leg stands off the base's own face. A closed hem is
 * two thicknesses high, an open hem is the gap plus two thicknesses, and a teardrop is the same but with its mouth pulled in.
 */
export function hemHeightMm(spec: HemSpec): number {
  return 2 * spec.thicknessMm + (spec.kind === "closed" ? 0 : spec.gapMm ?? 0);
}

/**
 * How wide the mouth of the hem is left: the clearance between the base's own face and the nearest point of the return leg,
 * measured on the formed section rather than from a formula, because a teardrop's closing bend swings the tip of the leg down
 * towards the base and the leg's length decides how close it gets.
 */
export function hemMouthMm(spec: HemSpec, baseLengthMm = 10): FoldChainResult<number> {
  const chain = hemFoldChain(spec, baseLengthMm);
  if (!chain.ok) return chain;
  const walked = walkFoldChain(chain.value);
  if (!walked.ok) return walked;
  const last = walked.value.runs[walked.value.runs.length - 1];
  if (last === undefined) return { ok: false, message: "This hem has no return leg to measure the mouth against." };
  // The base lies between the near face at 0 and the far face at the thickness; the return leg comes back over the far face.
  const legFar = [last.startMm, last.endMm].map((point) => ({
    y: point[1] + last.normalMm[1] * spec.thicknessMm
  }));
  const clearance = Math.min(...legFar.map((point) => point.y)) - spec.thicknessMm;
  return { ok: true, value: Math.max(0, clearance) };
}
