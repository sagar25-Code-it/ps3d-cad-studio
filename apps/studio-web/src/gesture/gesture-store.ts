import type { GestureEngineState, GestureIntent, GestureMode, GesturePointerState, GesturePose } from "./contract.js";
import { DEFAULT_GESTURE_APP_SETTINGS } from "./gesture-settings.js";

/**
 * What the hand-control UI shows, in one small store: whether work mode is on, what the engine says it sees, the one-line hint, the
 * guide, and the sketch magnetism. The camera pipeline writes it; the dock, the HUD, the guide and the sketch canvas read it.
 */

export type GestureWorkspace = "sketch" | "part" | "assembly" | "surface" | "vehicle";

export interface GestureUiState {
  /** Work mode is on: the dock and HUD show, and the sketch uses its larger snap and pick reach. */
  readonly workMode: boolean;
  readonly workspace: GestureWorkspace;
  readonly engaged: boolean;
  readonly mode: GestureMode;
  readonly pose: GesturePose;
  readonly pointerState: GesturePointerState;
  readonly handCount: 0 | 1 | 2;
  readonly pressed: boolean;
  /** The last pose or gesture name the engine reported ("pinch", "swipe-left"). */
  readonly label: string;
  /** A short message about what was refused; cleared by the next frame. */
  readonly refused: string;
  readonly guideOpen: boolean;
  /** Pixels of snap and pick reach in the sketch while work mode is on. */
  readonly magnetismPx: number;
}

export interface GestureCursor {
  readonly visible: boolean;
  /** Window pixels. */
  readonly x: number;
  readonly y: number;
  readonly state: GesturePointerState;
  /** 0 to 1: how much of the dwell time has passed. */
  readonly dwell: number;
}

export const INITIAL_GESTURE_UI: GestureUiState = {
  workMode: false,
  workspace: "part",
  engaged: false,
  mode: "tool",
  pose: "none",
  pointerState: "hover",
  handCount: 0,
  pressed: false,
  label: "",
  refused: "",
  guideOpen: false,
  magnetismPx: DEFAULT_GESTURE_APP_SETTINGS.magnetismPx
};

export const HIDDEN_CURSOR: GestureCursor = { visible: false, x: 0, y: 0, state: "hover", dwell: 0 };

/** The sketch's reach with and without hand control. */
export interface Magnetism {
  readonly active: boolean;
  readonly snapPx: number;
  readonly pickPx: number;
}

/** Hand control only widens the reach, never narrows it below the mouse values. */
export function magnetismFor(state: Pick<GestureUiState, "workMode" | "magnetismPx">, mouseSnapPx: number, mousePickPx: number): Magnetism {
  if (!state.workMode) return { active: false, snapPx: mouseSnapPx, pickPx: mousePickPx };
  return { active: true, snapPx: Math.max(mouseSnapPx, state.magnetismPx), pickPx: Math.max(mousePickPx, state.magnetismPx) };
}

export function hintFor(state: Pick<GestureUiState, "workMode" | "engaged" | "mode" | "pointerState" | "handCount" | "pressed" | "refused">): string {
  if (!state.workMode) return "";
  if (state.refused !== "") return state.refused;
  if (!state.engaged) return state.handCount === 0 ? "Show an open palm to the camera and hold it for half a second to start." : "Hold the open palm still to take control.";
  if (state.mode === "view") return state.handCount === 1 ? "View mode: pinch and move = orbit, fist = pan, two fingers up or down = zoom. Open palm for a second = tool mode." : "Two hands: both pinch and spread to zoom, move together to pan.";
  if (state.pressed) return "Pinched: move to drag, open the pinch to drop it.";
  if (state.pointerState === "dwell") return "Hold still to press the button under the ring.";
  if (state.handCount === 2) return "Support hand: pinch and move = orbit, fist = pan, two fingers = zoom. Pointer hand: point, pinch = click.";
  return "Point = move, pinch = click, pinch and move = drag. Thumbs-up = OK, thumbs-down = cancel.";
}

export class GestureUiStore {
  #state: GestureUiState = INITIAL_GESTURE_UI;
  #cursor: GestureCursor = HIDDEN_CURSOR;
  readonly #listeners = new Set<() => void>();
  readonly #cursorListeners = new Set<(cursor: GestureCursor) => void>();

  get = (): GestureUiState => this.#state;

  cursor = (): GestureCursor => this.#cursor;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  };

  subscribeCursor = (listener: (cursor: GestureCursor) => void): (() => void) => {
    this.#cursorListeners.add(listener);
    return () => { this.#cursorListeners.delete(listener); };
  };

  set(patch: Partial<GestureUiState>): void {
    const next = { ...this.#state, ...patch };
    if ((Object.keys(patch) as (keyof GestureUiState)[]).every((key) => Object.is(this.#state[key], next[key]))) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }

  setCursor(cursor: GestureCursor): void {
    this.#cursor = cursor;
    for (const listener of [...this.#cursorListeners]) listener(cursor);
  }

  /** The engine's state after a frame. */
  applyEngineState(engine: GestureEngineState): void {
    this.set({ engaged: engine.engaged, mode: engine.mode, pose: engine.dominantPose, handCount: engine.handCount, pressed: engine.pressed });
  }

  /** One intent's effect on what is shown. `toWindow` turns the intent's work-area fractions into window pixels. */
  applyIntent(intent: GestureIntent, toWindow: (x: number, y: number) => { readonly x: number; readonly y: number }): void {
    switch (intent.kind) {
      case "cursor": {
        const at = toWindow(intent.x, intent.y);
        this.setCursor({ visible: true, x: at.x, y: at.y, state: intent.state, dwell: Math.min(1, Math.max(0, intent.dwell)) });
        this.set({ pose: intent.pose, pointerState: intent.state, ...(this.#state.refused === "" ? {} : { refused: "" }) });
        return;
      }
      case "engaged":
        this.set({ engaged: intent.engaged });
        if (!intent.engaged) this.setCursor(HIDDEN_CURSOR);
        return;
      case "mode":
        this.set({ mode: intent.mode });
        return;
      case "label":
        if (intent.hand === "dominant" || this.#state.label === "") this.set({ label: intent.text });
        if (/^refused/i.test(intent.text)) this.set({ refused: intent.text });
        return;
      default:
        return;
    }
  }

  /** Something the person asked for cannot be done: the ring flashes and the hint says why. */
  refuse(message: string): void {
    this.set({ refused: message });
  }

  /** Back to "nothing seen": the camera stopped, the hand left, or work mode ended. */
  clearHands(): void {
    this.setCursor(HIDDEN_CURSOR);
    this.set({ engaged: false, pose: "none", pointerState: "hover", handCount: 0, pressed: false, label: "", refused: "" });
  }
}

/** The one store the app uses. */
export const gestureUi = new GestureUiStore();

/** The workspace a gesture session can run in, or undefined for one without a canvas hand control can work (drawing, electrical, ...). */
export function gestureWorkspaceOf(id: string): GestureWorkspace | undefined {
  return id === "sketch" || id === "part" || id === "assembly" || id === "surface" || id === "vehicle" ? id : undefined;
}
