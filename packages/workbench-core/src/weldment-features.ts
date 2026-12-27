/**
 * Weldment timeline fields. A weldment step makes one body holding every member of a frame, because the members of a frame are cut
 * to each other: changing the path or the profile re-cuts all of them, and keeping them in one step is what makes that one edit
 * rather than a dozen. The step keeps the path it was laid along, so the frame is rebuilt from the path and not from stored
 * geometry, and the cut list is read back off the rebuilt members.
 *
 * They live here so `validSolidFeaturePayload` can accept and check them with one call, the way `sheet-features.ts` does.
 */

/** Which profile of the library a weldment is built from, how it is turned, and how its corners are cut. */
export type WeldmentCornerKind = "mitre" | "butt" | "cope" | "square";

export const WELDMENT_CORNER_KINDS: readonly WeldmentCornerKind[] = ["mitre", "butt", "cope", "square"];

export const WELDMENT_ALIGNMENTS = ["centre", "top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"] as const;

export const MAX_WELDMENT_PATH_POINTS = 257;

/** Optional keys of a solid step that this file owns. */
export const WELDMENT_FEATURE_KEYS = [
  "weldmentProfileId", "weldmentPathMm", "weldmentPathClosed", "weldmentRotationDeg", "weldmentAlignment",
  "weldmentCorner", "weldmentEndCapThicknessMm", "weldmentGussetLegMm", "weldmentGussetThicknessMm"
] as const;

/** Step kinds this file adds. */
export const WELDMENT_FEATURE_KINDS = ["weldment"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const finiteIn = (value: unknown, low: number, high: number): value is number => typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;

function validPathPoint(point: unknown): boolean {
  return Array.isArray(point) && point.length === 3 && point.every((value) => finiteIn(value, -1_000_000, 1_000_000));
}

/**
 * Validates the weldment fields of a timeline step (already known to be a record with an allowed key set). A weldment needs a
 * profile and a path; everything else is optional and bounded, and no other kind of step may carry any of these fields.
 */
export function validWeldmentFeatureExtras(value: Record<string, unknown>): boolean {
  const kind = String(value.kind);
  const owned = WELDMENT_FEATURE_KEYS.filter((key) => Object.hasOwn(value, key));
  if (kind !== "weldment") return owned.length === 0;
  if (value.operation !== undefined && value.operation !== "new-body") return false;
  if (typeof value.weldmentProfileId !== "string" || value.weldmentProfileId.length === 0 || value.weldmentProfileId.length > 80) return false;
  const path = value.weldmentPathMm;
  if (!Array.isArray(path) || path.length < 2 || path.length > MAX_WELDMENT_PATH_POINTS || !path.every(validPathPoint)) return false;
  if (Object.hasOwn(value, "weldmentPathClosed") && typeof value.weldmentPathClosed !== "boolean") return false;
  if (value.weldmentPathClosed === true && path.length < 3) return false;
  if (Object.hasOwn(value, "weldmentRotationDeg") && !finiteIn(value.weldmentRotationDeg, -360, 360)) return false;
  if (Object.hasOwn(value, "weldmentAlignment") && !(WELDMENT_ALIGNMENTS as readonly string[]).includes(String(value.weldmentAlignment))) return false;
  if (Object.hasOwn(value, "weldmentCorner") && !(WELDMENT_CORNER_KINDS as readonly string[]).includes(String(value.weldmentCorner))) return false;
  if (Object.hasOwn(value, "weldmentEndCapThicknessMm") && !(finiteIn(value.weldmentEndCapThicknessMm, 0, 1000) && (value.weldmentEndCapThicknessMm as number) > 0)) return false;
  if (Object.hasOwn(value, "weldmentGussetLegMm") && !(finiteIn(value.weldmentGussetLegMm, 0, 10_000) && (value.weldmentGussetLegMm as number) > 0)) return false;
  if (Object.hasOwn(value, "weldmentGussetThicknessMm") && !(finiteIn(value.weldmentGussetThicknessMm, 0, 1000) && (value.weldmentGussetThicknessMm as number) > 0)) return false;
  // A gusset needs both its leg and its thickness, or the frame cannot tell how big a plate to cut.
  if (Object.hasOwn(value, "weldmentGussetLegMm") !== Object.hasOwn(value, "weldmentGussetThicknessMm")) return false;
  return true;
}

/** The path points of a weldment step as the frame builder wants them. */
export function weldmentPathOf(feature: { readonly weldmentPathMm?: readonly (readonly [number, number, number])[] }): readonly (readonly [number, number, number])[] {
  return feature.weldmentPathMm ?? [];
}
