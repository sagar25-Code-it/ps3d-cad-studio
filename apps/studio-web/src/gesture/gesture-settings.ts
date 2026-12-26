import { coercePref } from "../workspaces/sketch/sketch-prefs.js";
import type { GestureSettings } from "./contract.js";

/**
 * The settings a person can change for hand control, saved in the browser (a per-viewer convenience, like the sketch keymap: not part
 * of the project file). The engine's own tuning table stays in contract.ts; this is the small set the settings panel offers.
 */
export interface GestureAppSettings {
  readonly dominantHand: "left" | "right";
  /** Share of the camera frame, centred, that is mapped onto the work area: 0.4 to 1. */
  readonly activeZone: number;
  /** How far, in screen pixels, the sketch snaps and picks while hand control is on (the mouse uses 9 to 10). */
  readonly magnetismPx: number;
  readonly swipeUndoRedo: boolean;
  /** Camera speed and cursor responsiveness: 0.5 (slow, steady) to 2 (fast). */
  readonly sensitivity: number;
}

export const DEFAULT_GESTURE_APP_SETTINGS: GestureAppSettings = {
  dominantHand: "right",
  activeZone: 0.7,
  magnetismPx: 28,
  swipeUndoRedo: true,
  sensitivity: 1
};

export const GESTURE_SETTINGS_KEY = "ps3d.gesture.settings.v1";

export const GESTURE_SETTING_LIMITS = {
  activeZone: { min: 0.4, max: 1, step: 0.05 },
  magnetismPx: { min: 9, max: 60, step: 1 },
  sensitivity: { min: 0.5, max: 2, step: 0.1 }
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** A stored or typed settings object made safe: unknown keys dropped, wrong types replaced by the default, numbers kept in range. */
export function normalizeGestureSettings(value: unknown): GestureAppSettings {
  const merged = coercePref(DEFAULT_GESTURE_APP_SETTINGS, value);
  return {
    dominantHand: merged.dominantHand === "left" ? "left" : "right",
    activeZone: clamp(finiteOr(merged.activeZone, DEFAULT_GESTURE_APP_SETTINGS.activeZone), GESTURE_SETTING_LIMITS.activeZone.min, GESTURE_SETTING_LIMITS.activeZone.max),
    magnetismPx: Math.round(clamp(finiteOr(merged.magnetismPx, DEFAULT_GESTURE_APP_SETTINGS.magnetismPx), GESTURE_SETTING_LIMITS.magnetismPx.min, GESTURE_SETTING_LIMITS.magnetismPx.max)),
    swipeUndoRedo: merged.swipeUndoRedo,
    sensitivity: clamp(finiteOr(merged.sensitivity, DEFAULT_GESTURE_APP_SETTINGS.sensitivity), GESTURE_SETTING_LIMITS.sensitivity.min, GESTURE_SETTING_LIMITS.sensitivity.max)
  };
}

/** For usePersistedState: stored text (or null) to settings; garbage gives the defaults. */
export function parseGestureSettings(text: string | null): GestureAppSettings {
  if (text === null) return DEFAULT_GESTURE_APP_SETTINGS;
  try {
    return normalizeGestureSettings(JSON.parse(text));
  } catch {
    return DEFAULT_GESTURE_APP_SETTINGS;
  }
}

export function serializeGestureSettings(settings: GestureAppSettings): string {
  return JSON.stringify(normalizeGestureSettings(settings));
}

/** What the engine is told. Sensitivity scales the cursor filter's cutoff: a higher value follows the hand more closely (less smoothing). */
export function engineSettingsOf(settings: GestureAppSettings, workArea: { readonly width: number; readonly height: number }, base: Pick<GestureSettings, "smoothingMinCutoffHz">): Partial<GestureSettings> {
  return {
    dominantHand: settings.dominantHand,
    activeZone: settings.activeZone,
    swipeUndoRedo: settings.swipeUndoRedo,
    smoothingMinCutoffHz: base.smoothingMinCutoffHz * settings.sensitivity,
    workAreaWidthPx: Math.max(1, Math.round(workArea.width)),
    workAreaHeightPx: Math.max(1, Math.round(workArea.height))
  };
}
