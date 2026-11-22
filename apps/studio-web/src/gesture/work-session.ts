import type { HandLandmarkFrame } from "../ui/hand-landmarker-protocol.js";
import { DEFAULT_GESTURE_SETTINGS, type GestureEngine, type GestureFrame, type GestureIntent } from "./contract.js";
import { GestureDispatcher, toWindowPoint, type DispatchEnv, type GestureDom, type GestureView, type Rect } from "./dispatch.js";
import { engineSettingsOf, normalizeGestureSettings, type GestureAppSettings } from "./gesture-settings.js";
import { gestureUi, type GestureUiStore, type GestureWorkspace } from "./gesture-store.js";
import { MultiHandTracker } from "./hand-tracker.js";
import type { FeedSink } from "./scripted-feed.js";

/**
 * One work-mode session: the camera (or the scripted feed) on one side, the page on the other.
 *
 *   hand landmarks -> MultiHandTracker -> GestureFrame -> engine.step -> GestureIntent[] -> GestureDispatcher -> events on the page
 *
 * It owns nothing that touches React. The camera pipeline calls handleCameraFrame; the scripted feed calls feedFrames; both end up in
 * the same #process, so a feed exercises exactly what a camera frame does after the tracker.
 */

/** The page, as the session needs it: the dispatcher's DOM plus the rectangles that map hand positions to pixels. */
export interface SessionDom<E> extends GestureDom<E> {
  workArea(): Rect;
  viewRect(view: GestureView): Rect | undefined;
}

export interface WorkSessionOptions<E> {
  readonly engine: GestureEngine;
  readonly dom: SessionDom<E>;
  readonly workspace: GestureWorkspace;
  readonly settings?: GestureAppSettings;
  /** The 3D viewport's orbit, in pixels of a mouse drag. */
  readonly onOrbit: (dxPx: number, dyPx: number) => void;
  readonly store?: GestureUiStore;
}

export function viewOfWorkspace(workspace: GestureWorkspace): GestureView {
  return workspace === "sketch" ? "sketch" : "model";
}

export class GestureWorkSession<E> implements FeedSink {
  readonly #engine: GestureEngine;
  readonly #dom: SessionDom<E>;
  readonly #store: GestureUiStore;
  readonly #tracker = new MultiHandTracker();
  readonly #dispatcher: GestureDispatcher<E>;
  #workspace: GestureWorkspace;
  #settings: GestureAppSettings;
  #env: DispatchEnv;
  #areaKey = "";
  #disposed = false;

  constructor(options: WorkSessionOptions<E>) {
    this.#engine = options.engine;
    this.#dom = options.dom;
    this.#store = options.store ?? gestureUi;
    this.#workspace = options.workspace;
    this.#settings = normalizeGestureSettings(options.settings);
    this.#env = this.#readEnv();
    this.#dispatcher = new GestureDispatcher(options.dom, { onOrbit: options.onOrbit }, () => this.#env);
    this.#pushSettings();
  }

  get active(): boolean {
    return !this.#disposed;
  }

  get holding(): boolean {
    return this.#dispatcher.holding;
  }

  setSettings(settings: GestureAppSettings): void {
    this.#settings = normalizeGestureSettings(settings);
    this.#areaKey = "";
    this.#pushSettings();
  }

  /** A different workspace: whatever the hand was holding is let go (a drag must not carry from the sketch into the part view). */
  setWorkspace(workspace: GestureWorkspace): void {
    if (workspace === this.#workspace) return;
    this.releaseAll();
    this.#workspace = workspace;
  }

  /** A frame from the camera pipeline: the worker's landmarks, or null when it saw no hand. */
  handleCameraFrame(frame: HandLandmarkFrame | null, nowMs: number): void {
    if (this.#disposed) return;
    this.#process(frame === null ? this.#tracker.miss(nowMs) : this.#tracker.update(frame));
  }

  /** Frames from the scripted feed (or a test): same path as the camera after the tracker. */
  feedFrames(frames: readonly GestureFrame[]): void {
    if (this.#disposed) return;
    for (const frame of frames) this.#process(frame);
  }

  /** Lost camera, hidden tab, changed workspace, stopped work mode: let go of everything and drop the engine's lock. */
  releaseAll(): void {
    if (this.#disposed) return;
    try {
      // The engine's own release intents are not applied: a press that is cut off must be cancelled (it commits nothing), not
      // finished as a click at wherever the cursor was.
      this.#engine.reset();
    } catch {
      // A faulty engine must not stop the page from being released.
    }
    this.#dispatcher.releaseAll();
    this.#tracker.reset();
    this.#store.clearHands();
  }

  /** Releases the page and stops taking frames. */
  dispose(): void {
    if (this.#disposed) return;
    this.releaseAll();
    this.#disposed = true;
  }

  /**
   * The guards that end a hold the person cannot see: the window or tab losing focus, or the tab being hidden. Returns the function
   * that removes them. `win` and `doc` are the window and its document (or fakes with the same two methods).
   */
  installGuards(win: Pick<EventTarget, "addEventListener" | "removeEventListener">, doc: Pick<EventTarget, "addEventListener" | "removeEventListener"> & { readonly hidden?: boolean }): () => void {
    const release = (): void => { this.releaseAll(); };
    const visibility = (): void => { if (doc.hidden === true) this.releaseAll(); };
    win.addEventListener("blur", release);
    win.addEventListener("pagehide", release);
    doc.addEventListener("visibilitychange", visibility);
    return () => {
      win.removeEventListener("blur", release);
      win.removeEventListener("pagehide", release);
      doc.removeEventListener("visibilitychange", visibility);
    };
  }

  #readEnv(): DispatchEnv {
    const view = viewOfWorkspace(this.#workspace);
    return { area: this.#dom.workArea(), view, viewRect: this.#dom.viewRect(view), gain: this.#settings.sensitivity };
  }

  #pushSettings(): void {
    const area = this.#env.area;
    this.#engine.setSettings(engineSettingsOf(this.#settings, area, DEFAULT_GESTURE_SETTINGS));
    this.#store.set({ magnetismPx: this.#settings.magnetismPx });
    this.#areaKey = `${Math.round(area.width)}x${Math.round(area.height)}`;
  }

  #process(frame: GestureFrame): void {
    this.#env = this.#readEnv();
    const key = `${Math.round(this.#env.area.width)}x${Math.round(this.#env.area.height)}`;
    if (key !== this.#areaKey) this.#pushSettings();
    const toWindow = (x: number, y: number): { readonly x: number; readonly y: number } => toWindowPoint(this.#env.area, x, y);
    try {
      const step = this.#engine.step(frame);
      for (const intent of step.intents) this.#deliver(intent, toWindow);
      this.#store.applyEngineState(step.state);
      this.#dispatcher.endFrame();
      // Whatever the engine says, nothing may stay held once it has let go of control.
      if (!step.state.engaged && this.#dispatcher.holding) this.#dispatcher.releaseAll();
    } catch {
      this.#dispatcher.releaseAll();
      this.#store.refuse("Hand control hit an error and let go of everything. Show an open palm to continue.");
    }
  }

  #deliver(intent: GestureIntent, toWindow: (x: number, y: number) => { readonly x: number; readonly y: number }): void {
    this.#store.applyIntent(intent, toWindow);
    this.#dispatcher.apply(intent);
  }
}
