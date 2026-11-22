/**
 * The contract between the hand-gesture engine (pure code, no DOM) and everything around it (the camera pipeline, the dispatch layer, the HUD).
 * Design: docs/HAND_GESTURES.md. The engine owns this file; additions are fine, changing or removing a field is not, because the dispatch layer
 * and the HUD are written against it at the same time.
 *
 * Coordinates: landmark x and y are the MediaPipe image coordinates, 0 to 1, y downwards, NOT mirrored. The engine mirrors x (a webcam shows the
 * user as in a mirror) and maps the active zone of the frame onto the work area, so intent coordinates are work-area fractions: (0,0) top-left
 * and (1,1) bottom-right of the canvas the user is working on, already mirrored.
 */

/** One landmark of the 21-point hand model (index 0 wrist, 4 thumb tip, 8 index tip, 12 middle tip, 16 ring tip, 20 pinky tip). */
export interface GestureLandmark {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type GestureHandedness = "left" | "right" | "unknown";

/** Which job a hand has: the dominant hand is the pointer, the support hand is the camera and the modifier. */
export type GestureRole = "dominant" | "support";

export interface GestureHand {
  /** Stable across frames while the hand stays in view (the tracker assigns it). */
  readonly id: number;
  readonly handedness: GestureHandedness;
  readonly handednessScore: number;
  /** 21 landmarks, image coordinates (not mirrored). */
  readonly landmarks: readonly GestureLandmark[];
}

/** One camera frame: zero, one or two hands. Time is the capture time in milliseconds (monotonic). */
export interface GestureFrame {
  readonly timeMs: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly hands: readonly GestureHand[];
}

export type GesturePose =
  | "none"
  | "point"
  | "pinch"
  | "pinch-middle"
  | "fist"
  | "open-palm"
  | "peace"
  | "thumbs-up"
  | "thumbs-down";

/** Whether the system is in tool mode (the single hand is the pointer) or view mode (the single hand is the camera). */
export type GestureMode = "tool" | "view";

export interface GestureSettings {
  readonly dominantHand: "left" | "right";
  /** Share of the camera frame, centred, that is mapped onto the work area (0.4 to 1). */
  readonly activeZone: number;
  readonly smoothingMinCutoffHz: number;
  readonly smoothingBeta: number;
  readonly pinchOnRatio: number;
  readonly pinchOffRatio: number;
  readonly clickMaxMs: number;
  readonly doubleClickMs: number;
  readonly dwellMs: number;
  readonly confirmHoldMs: number;
  readonly swipeDistance: number;
  readonly swipeSpeed: number;
  readonly dragDeadZonePx: number;
  readonly swipeUndoRedo: boolean;
  /** Size of the work area in pixels, so pixel thresholds (dead zone) can be used. Set by the host. */
  readonly workAreaWidthPx: number;
  readonly workAreaHeightPx: number;
  /**
   * Additive: mirror x so the cursor moves like the user's hand in a mirror (default true). Landmarks must be passed as the camera sees them
   * (not already mirrored); set this to false only when the frames were mirrored before they reach the engine.
   */
  readonly mirrorX?: boolean;
}

export const DEFAULT_GESTURE_SETTINGS: GestureSettings = {
  dominantHand: "right",
  activeZone: 0.7,
  smoothingMinCutoffHz: 1.2,
  smoothingBeta: 0.02,
  pinchOnRatio: 0.68,
  pinchOffRatio: 0.9,
  clickMaxMs: 350,
  doubleClickMs: 450,
  dwellMs: 700,
  confirmHoldMs: 350,
  swipeDistance: 0.18,
  swipeSpeed: 1.4,
  dragDeadZonePx: 6,
  swipeUndoRedo: true,
  workAreaWidthPx: 1280,
  workAreaHeightPx: 720
};

export type GesturePointerState = "hover" | "pressed" | "dwell";

/** Everything the engine can ask the host to do. The dispatch layer turns these into pointer, wheel and key events and camera calls. */
export type GestureIntent =
  /** The pointer moved (also sent every frame while pressed). x and y are work-area fractions. */
  | { readonly kind: "cursor"; readonly x: number; readonly y: number; readonly pose: GesturePose; readonly state: GesturePointerState; readonly dwell: number }
  /** The pointer button went down or up. */
  | { readonly kind: "press"; readonly button: "primary" | "secondary"; readonly x: number; readonly y: number }
  | { readonly kind: "release"; readonly button: "primary" | "secondary"; readonly x: number; readonly y: number }
  /** A press and release without a drag inside the click time: the host may use it as a click (the press and release are also sent). */
  | { readonly kind: "click"; readonly x: number; readonly y: number; readonly count: 1 | 2 }
  /** A dwell on one spot completed: press a button there. */
  | { readonly kind: "dwell-select"; readonly x: number; readonly y: number }
  | { readonly kind: "confirm" }
  | { readonly kind: "cancel" }
  | { readonly kind: "undo" }
  | { readonly kind: "redo" }
  /** Camera. dx and dy are work-area fractions of travel since the last intent; factor is a zoom multiplier (above 1 zooms in) about (x, y). */
  | { readonly kind: "orbit"; readonly dx: number; readonly dy: number }
  | { readonly kind: "pan"; readonly dx: number; readonly dy: number }
  | { readonly kind: "zoom"; readonly factor: number; readonly x: number; readonly y: number }
  /** Roll about the view axis; positive is clockwise on screen (the angle of the line between the two hands, y down). */
  | { readonly kind: "roll"; readonly radians: number }
  /** Held with the support hand while the dominant hand works: a modifier like Shift (constrain) or Ctrl (add to selection). */
  | { readonly kind: "modifier"; readonly name: "constrain" | "add"; readonly down: boolean }
  /** The hand became engaged (control acquired) or was lost (control released: the host must release any pressed button). */
  | { readonly kind: "engaged"; readonly engaged: boolean }
  | { readonly kind: "mode"; readonly mode: GestureMode }
  /** A pose or gesture the engine recognised, for the HUD label ("point", "pinch", "thumbs-up", "swipe-left"). */
  | { readonly kind: "label"; readonly text: string; readonly hand: GestureRole };

export interface GestureEngineState {
  readonly engaged: boolean;
  readonly mode: GestureMode;
  readonly dominantPose: GesturePose;
  readonly supportPose: GesturePose;
  readonly pressed: boolean;
  /** Whether the engine currently sees one hand, two hands or none. */
  readonly handCount: 0 | 1 | 2;
  /** Additive: 0 to 1 while an open palm is being held to engage (for a HUD ring); 1 once engaged, 0 when there is nothing to engage. */
  readonly engageProgress?: number;
}

export interface GestureEngineStep {
  readonly intents: readonly GestureIntent[];
  readonly state: GestureEngineState;
}

/** The engine: feed it frames in time order, get intents back. Pure and deterministic: the same frames always give the same intents. */
export interface GestureEngine {
  step(frame: GestureFrame): GestureEngineStep;
  /** Lost camera, tab hidden or workspace changed: release everything and drop the lock. Returns the release intents. */
  reset(): readonly GestureIntent[];
  setSettings(settings: Partial<GestureSettings>): void;
  setMode(mode: GestureMode): void;
}
