import type { GestureEngine, GestureEngineState, GestureEngineStep, GestureFrame, GestureIntent, GestureSettings } from "../apps/studio-web/src/gesture/contract.js";
import type { DispatchOp, GestureDom, GestureView, Rect } from "../apps/studio-web/src/gesture/dispatch.js";
import type { SessionDom } from "../apps/studio-web/src/gesture/work-session.js";

/** A page made of named rectangles, for the dispatch tests: elements are plain strings, events are recorded in order. */
export interface Region {
  readonly id: string;
  readonly rect: Rect;
  readonly parent?: string;
  /** A control a dwell may press (a button); the canvas and the page are not. Ids that start with "btn-" are controls by default. */
  readonly control?: boolean;
}

export interface RecordedEvent {
  readonly target: string;
  readonly op: DispatchOp;
}

export class RecordingDom implements SessionDom<string> {
  readonly events: RecordedEvent[] = [];
  readonly orbits: [number, number][] = [];
  readonly focused: (string | null)[] = [];
  readonly captures = new Map<number, string>();
  /** Elements that ask for pointer capture when they get a pointerdown (what the sketch canvas does). */
  readonly capturesOnDown = new Set<string>();
  active: string | null = "body";
  disconnected = new Set<string>();
  readonly regions: readonly Region[];
  readonly area: Rect;
  readonly views: Partial<Record<GestureView, string>>;

  constructor(regions: readonly Region[], area: Rect = { left: 0, top: 200, width: 1000, height: 600 }, views: Partial<Record<GestureView, string>> = { sketch: "canvas", model: "canvas" }) {
    this.regions = regions;
    this.area = area;
    this.views = views;
  }

  elementFromPoint(x: number, y: number): string | null {
    // The last region that contains the point wins (later regions are drawn on top).
    for (let index = this.regions.length - 1; index >= 0; index -= 1) {
      const region = this.regions[index]!;
      if (this.disconnected.has(region.id)) continue;
      const { left, top, width, height } = region.rect;
      if (x >= left && x <= left + width && y >= top && y <= top + height) return region.id;
    }
    return "body";
  }

  activeElement(): string | null {
    return this.active;
  }

  viewElement(view: GestureView): string | null {
    return this.views[view] ?? null;
  }

  contains(ancestor: string, node: string): boolean {
    for (let current: string | undefined = node; current !== undefined; current = this.#parentOf(current)) if (current === ancestor) return true;
    return false;
  }

  commonAncestor(a: string, b: string): string | null {
    for (let current: string | undefined = a; current !== undefined; current = this.#parentOf(current)) if (this.contains(current, b)) return current;
    return null;
  }

  isConnected(element: string): boolean {
    return !this.disconnected.has(element);
  }

  isDwellTarget(element: string): boolean {
    for (let current: string | undefined = element; current !== undefined; current = this.#parentOf(current)) {
      const region = this.regions.find((candidate) => candidate.id === current);
      if (region?.control ?? current.startsWith("btn-")) return true;
    }
    return false;
  }

  capturedElement(pointerId: number): string | undefined {
    return this.captures.get(pointerId);
  }

  clearCapture(pointerId: number): void {
    this.captures.delete(pointerId);
  }

  focusForPress(target: string | null): void {
    this.focused.push(target);
  }

  dispatch(target: string, op: DispatchOp): void {
    this.events.push({ target, op });
    if (op.kind === "pointer" && op.type === "pointerdown" && this.capturesOnDown.has(target)) this.captures.set(op.pointerId, target);
    // The page releases its capture while it handles the pointerup, like the sketch's finishCanvasDrag.
    if (op.kind === "pointer" && (op.type === "pointerup" || op.type === "pointercancel")) this.captures.delete(op.pointerId);
  }

  workArea(): Rect {
    return this.area;
  }

  viewRect(view: GestureView): Rect | undefined {
    const id = this.views[view];
    return id === undefined ? undefined : this.regions.find((region) => region.id === id)?.rect;
  }

  /** "type@target" for each recorded event, e.g. "pointerdown@canvas". */
  summary(filter?: (event: RecordedEvent) => boolean): string[] {
    return this.events.filter(filter ?? (() => true)).map(({ target, op }) => {
      if (op.kind === "orbit") return "orbit";
      if (op.kind === "focus-press") return "focus-press";
      if (op.kind === "wheel") return `wheel@${target}`;
      return `${op.type}@${target}`;
    });
  }

  #parentOf(id: string): string | undefined {
    return this.regions.find((region) => region.id === id)?.parent;
  }
}

/** A page: the 1000 x 600 work area under a 200 px ribbon, a canvas filling most of it and a dock button near the bottom. */
export function standardPage(): RecordingDom {
  return new RecordingDom([
    { id: "canvas", rect: { left: 0, top: 200, width: 1000, height: 500 } },
    { id: "shape", rect: { left: 400, top: 400, width: 100, height: 100 }, parent: "canvas" },
    { id: "dock", rect: { left: 100, top: 720, width: 800, height: 80 } },
    { id: "btn-line", rect: { left: 110, top: 724, width: 90, height: 64 }, parent: "dock" },
    { id: "btn-undo", rect: { left: 210, top: 724, width: 90, height: 64 }, parent: "dock" }
  ]);
}

/**
 * A stand-in for the real engine (written by another package): engaged after two frames with a hand in view, the cursor follows the
 * middle finger's base (mirrored, whole frame mapped to the work area), a thumb-index pinch presses and releases, thumbs-up confirms,
 * losing the hand for three frames releases. It exists only so the tests can send real hand frames through the real tracker,
 * dispatcher and page adapter.
 */
export class StubEngine implements GestureEngine {
  readonly steps: GestureFrame[] = [];
  settings: Partial<GestureSettings> = {};
  resets = 0;
  #seen = 0;
  #lost = 0;
  #engaged = false;
  #pressed = false;
  #last: { x: number; y: number } = { x: 0.5, y: 0.5 };

  step(frame: GestureFrame): GestureEngineStep {
    this.steps.push(frame);
    const intents: GestureIntent[] = [];
    const hand = frame.hands[0];
    if (hand === undefined) {
      this.#lost += 1;
      if (this.#engaged && this.#lost >= 3) {
        if (this.#pressed) { intents.push({ kind: "release", button: "primary", x: this.#last.x, y: this.#last.y }); this.#pressed = false; }
        this.#engaged = false;
        this.#seen = 0;
        intents.push({ kind: "engaged", engaged: false });
      }
      return { intents, state: this.#state(0) };
    }
    this.#lost = 0;
    this.#seen += 1;
    if (!this.#engaged && this.#seen >= 2) {
      this.#engaged = true;
      intents.push({ kind: "engaged", engaged: true });
    }
    if (this.#engaged) {
      // The cursor follows the middle finger's base (it stays put whatever the pose); the pinch is the thumb tip on the index tip.
      const base = hand.landmarks[9]!;
      const tip = hand.landmarks[8]!;
      const thumb = hand.landmarks[4]!;
      const x = 1 - base.x;
      const y = base.y;
      this.#last = { x, y };
      const pinched = Math.hypot(tip.x - thumb.x, tip.y - thumb.y) < 0.04;
      intents.push({ kind: "cursor", x, y, pose: pinched ? "pinch" : "point", state: pinched ? "pressed" : "hover", dwell: 0 });
      if (pinched && !this.#pressed) { this.#pressed = true; intents.push({ kind: "press", button: "primary", x, y }); }
      if (!pinched && this.#pressed) { this.#pressed = false; intents.push({ kind: "release", button: "primary", x, y }, { kind: "click", x, y, count: 1 }); }
    }
    return { intents, state: this.#state(frame.hands.length as 1 | 2) };
  }

  reset(): readonly GestureIntent[] {
    this.resets += 1;
    this.#engaged = false;
    this.#seen = 0;
    const intents: GestureIntent[] = [];
    if (this.#pressed) intents.push({ kind: "release", button: "primary", x: this.#last.x, y: this.#last.y });
    this.#pressed = false;
    intents.push({ kind: "engaged", engaged: false });
    return intents;
  }

  setSettings(settings: Partial<GestureSettings>): void {
    this.settings = { ...this.settings, ...settings };
  }

  setMode(): void {
    // The stub has one mode.
  }

  #state(handCount: 0 | 1 | 2): GestureEngineState {
    return { engaged: this.#engaged, mode: "tool", dominantPose: this.#pressed ? "pinch" : "point", supportPose: "none", pressed: this.#pressed, handCount };
  }
}

/** An engine that plays back prepared intents, one list per frame, for tests that need an exact intent sequence. */
export class ScriptedEngine implements GestureEngine {
  readonly #script: readonly (readonly GestureIntent[])[];
  #index = 0;
  engaged = true;

  constructor(script: readonly (readonly GestureIntent[])[]) {
    this.#script = script;
  }

  step(): GestureEngineStep {
    const intents = this.#script[this.#index] ?? [];
    this.#index += 1;
    for (const intent of intents) if (intent.kind === "engaged") this.engaged = intent.engaged;
    return { intents, state: { engaged: this.engaged, mode: "tool", dominantPose: "point", supportPose: "none", pressed: false, handCount: 1 } };
  }

  reset(): readonly GestureIntent[] {
    return [];
  }

  setSettings(): void {
    // Nothing to tune.
  }

  setMode(): void {
    // One mode.
  }
}
