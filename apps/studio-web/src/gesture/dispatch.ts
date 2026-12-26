import type { GestureIntent } from "./contract.js";

/**
 * Hands become the mouse and the keyboard: this file turns the engine's GestureIntents into the same events a mouse and a keyboard
 * produce, so every tool that works with a mouse works by hand with no per-tool code.
 *
 * Two layers:
 *  - the PURE planner (planIntent, planEndOfFrame, planReleaseAll) turns an intent and the dispatch state into event descriptors
 *    (DispatchOp). No DOM, no clock; unit tested.
 *  - the APPLIER (GestureDispatcher) runs the descriptors against a GestureDom. The browser adapter is createBrowserGestureDom; the
 *    tests use a recording fake.
 *
 * Pointer ids: the pointer hand is pointer 1 (a mouse), the camera drag is pointer 2 (a middle-button drag), so a pan can run while
 * the other hand holds a press. Every press that is still down is cancelled when the engine says engaged:false, on reset, when the
 * tab loses focus and when the workspace changes (planReleaseAll), so no tool is left holding a button.
 */

export type GestureView = "sketch" | "model" | "other";

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface DispatchEnv {
  /** The work area in window pixels: intent coordinates (0..1) map onto it. */
  readonly area: Rect;
  readonly view: GestureView;
  /** The camera canvas (the sketch svg or the 3D canvas) in window pixels; undefined when there is none. */
  readonly viewRect: Rect | undefined;
  /** Camera gain (the sensitivity setting). 1 is the default. */
  readonly gain: number;
}

export interface DispatchState {
  readonly shift: boolean;
  readonly ctrl: boolean;
  readonly primaryDown: boolean;
  readonly secondaryDown: boolean;
  /** Where the pointer last was, in window pixels. */
  readonly cursor: { readonly x: number; readonly y: number } | undefined;
  readonly pan: { readonly active: boolean; readonly x: number; readonly y: number; readonly touched: boolean };
}

export const INITIAL_DISPATCH_STATE: DispatchState = {
  shift: false,
  ctrl: false,
  primaryDown: false,
  secondaryDown: false,
  cursor: undefined,
  pan: { active: false, x: 0, y: 0, touched: false }
};

/** The pointer hand and the camera drag. */
export const POINTER_ID = 1;
export const CAMERA_POINTER_ID = 2;

/** Where the applier delivers an event. */
export type OpTarget =
  /** The element under the point. */
  | "under"
  /** What a browser would deliver to: the element that captured the pointer, otherwise the element under the point. */
  | "routed"
  /** A click: the capturing element, otherwise the closest common ancestor of the pressed and the released element. */
  | "click"
  /** The focused element, or the page body. */
  | "active"
  /** The camera canvas. */
  | "view"
  /** The element under the point when it is inside the camera canvas, otherwise the canvas itself. */
  | "view-point";

export type DispatchOp =
  | { readonly kind: "pointer"; readonly type: "pointermove" | "pointerdown" | "pointerup" | "pointercancel"; readonly x: number; readonly y: number; readonly pointerId: number; readonly button: number; readonly buttons: number; readonly shiftKey: boolean; readonly ctrlKey: boolean; readonly target: OpTarget }
  | { readonly kind: "mouse"; readonly type: "mousemove" | "mousedown" | "mouseup" | "click" | "dblclick" | "contextmenu"; readonly x: number; readonly y: number; readonly pointerId: number; readonly button: number; readonly buttons: number; readonly detail: number; readonly shiftKey: boolean; readonly ctrlKey: boolean; readonly target: OpTarget }
  | { readonly kind: "wheel"; readonly x: number; readonly y: number; readonly deltaY: number; readonly shiftKey: boolean; readonly ctrlKey: boolean; readonly target: OpTarget }
  | { readonly kind: "key"; readonly type: "keydown" | "keyup"; readonly key: string; readonly code: string; readonly shiftKey: boolean; readonly ctrlKey: boolean; readonly target: "active" }
  /** What a mouse press does to focus: a text control takes it, anything else lets the focused control go. */
  | { readonly kind: "focus-press"; readonly x: number; readonly y: number }
  /** A 3D orbit through the viewport's own callback. */
  | { readonly kind: "orbit"; readonly dxPx: number; readonly dyPx: number };

export interface PlanResult {
  readonly state: DispatchState;
  readonly ops: readonly DispatchOp[];
}

const WHEEL_RATE_SKETCH = 0.0015;
const WHEEL_RATE_MODEL = 0.001;
const MAX_WHEEL_DELTA = 400;
/** How far a hand roll (radians) turns the 3D view: about 140 px of a mouse orbit per radian. */
const ROLL_PX_PER_RADIAN = 140;

export function toWindowPoint(area: Rect, x: number, y: number): { readonly x: number; readonly y: number } {
  return { x: area.left + clamp01(x) * area.width, y: area.top + clamp01(y) * area.height };
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function mask(state: DispatchState, extra = 0, without = 0): number {
  return ((state.primaryDown ? 1 : 0) | (state.secondaryDown ? 2 : 0) | extra) & ~without;
}

function moveOps(state: DispatchState, x: number, y: number, target: OpTarget = "routed"): readonly DispatchOp[] {
  const buttons = mask(state);
  return [
    { kind: "pointer", type: "pointermove", x, y, pointerId: POINTER_ID, button: -1, buttons, shiftKey: state.shift, ctrlKey: state.ctrl, target },
    { kind: "mouse", type: "mousemove", x, y, pointerId: POINTER_ID, button: -1, buttons, detail: 0, shiftKey: state.shift, ctrlKey: state.ctrl, target }
  ];
}

function moveIfNeeded(state: DispatchState, x: number, y: number): readonly DispatchOp[] {
  return state.cursor !== undefined && state.cursor.x === x && state.cursor.y === y ? [] : moveOps(state, x, y);
}

function pressOps(state: DispatchState, x: number, y: number, button: 0 | 2): readonly DispatchOp[] {
  const bit = button === 0 ? 1 : 2;
  const buttons = mask(state, bit);
  return [
    { kind: "pointer", type: "pointerdown", x, y, pointerId: POINTER_ID, button, buttons, shiftKey: state.shift, ctrlKey: state.ctrl, target: "under" },
    { kind: "mouse", type: "mousedown", x, y, pointerId: POINTER_ID, button, buttons, detail: 1, shiftKey: state.shift, ctrlKey: state.ctrl, target: "under" },
    { kind: "focus-press", x, y }
  ];
}

function releaseOps(state: DispatchState, x: number, y: number, button: 0 | 2): readonly DispatchOp[] {
  const buttons = mask(state, 0, button === 0 ? 1 : 2);
  const common = { x, y, pointerId: POINTER_ID, button, buttons, shiftKey: state.shift, ctrlKey: state.ctrl } as const;
  const tail: DispatchOp = button === 0
    ? { kind: "mouse", type: "click", ...common, detail: 1, target: "click" }
    : { kind: "mouse", type: "contextmenu", ...common, detail: 0, target: "under" };
  return [
    { kind: "pointer", type: "pointerup", ...common, target: "routed" },
    { kind: "mouse", type: "mouseup", ...common, detail: 1, target: "routed" },
    tail
  ];
}

function keyOps(state: DispatchState, key: string, code: string, options: { readonly ctrl?: boolean; readonly shift?: boolean } = {}): readonly DispatchOp[] {
  const shiftKey = options.shift ?? state.shift;
  const ctrlKey = options.ctrl ?? state.ctrl;
  return [
    { kind: "key", type: "keydown", key, code, shiftKey, ctrlKey, target: "active" },
    { kind: "key", type: "keyup", key, code, shiftKey, ctrlKey, target: "active" }
  ];
}

/** The planner for one intent. */
export function planIntent(state: DispatchState, intent: GestureIntent, env: DispatchEnv): PlanResult {
  switch (intent.kind) {
    case "cursor": {
      const point = toWindowPoint(env.area, intent.x, intent.y);
      return { state: { ...state, cursor: point }, ops: moveOps(state, point.x, point.y) };
    }
    case "press": {
      const point = toWindowPoint(env.area, intent.x, intent.y);
      const primary = intent.button === "primary";
      if (primary ? state.primaryDown : state.secondaryDown) return { state, ops: [] };
      const ops = [...moveIfNeeded(state, point.x, point.y), ...pressOps(state, point.x, point.y, primary ? 0 : 2)];
      return { state: { ...state, cursor: point, ...(primary ? { primaryDown: true } : { secondaryDown: true }) }, ops };
    }
    case "release": {
      const point = toWindowPoint(env.area, intent.x, intent.y);
      const primary = intent.button === "primary";
      if (!(primary ? state.primaryDown : state.secondaryDown)) return { state, ops: [] };
      const ops = [...moveIfNeeded(state, point.x, point.y), ...releaseOps(state, point.x, point.y, primary ? 0 : 2)];
      return { state: { ...state, cursor: point, ...(primary ? { primaryDown: false } : { secondaryDown: false }) }, ops };
    }
    case "click": {
      // The press and the release already made the click; a second click inside the window is the double-click.
      if (intent.count !== 2) return { state, ops: [] };
      const point = toWindowPoint(env.area, intent.x, intent.y);
      const dbl: DispatchOp = { kind: "mouse", type: "dblclick", x: point.x, y: point.y, pointerId: POINTER_ID, button: 0, buttons: mask(state), detail: 2, shiftKey: state.shift, ctrlKey: state.ctrl, target: "under" };
      return { state: { ...state, cursor: point }, ops: [dbl] };
    }
    case "dwell-select": {
      // A dwell is a whole click at the spot. A button already held by a pinch is not interrupted.
      if (state.primaryDown) return { state, ops: [] };
      const point = toWindowPoint(env.area, intent.x, intent.y);
      const down = { ...state, primaryDown: true };
      const ops = [...moveIfNeeded(state, point.x, point.y), ...pressOps(state, point.x, point.y, 0), ...releaseOps(down, point.x, point.y, 0)];
      return { state: { ...state, cursor: point }, ops };
    }
    case "confirm":
      return { state, ops: keyOps(state, "Enter", "Enter") };
    case "cancel":
      return { state, ops: keyOps(state, "Escape", "Escape") };
    case "undo":
      return { state, ops: keyOps(state, "z", "KeyZ", { ctrl: true, shift: false }) };
    case "redo":
      return { state, ops: keyOps(state, "y", "KeyY", { ctrl: true, shift: false }) };
    case "orbit":
      // A sketch is flat: the support hand's orbit pans it.
      if (env.view === "sketch") return planPan(state, intent.dx, intent.dy, env);
      if (env.view !== "model") return { state, ops: [] };
      return { state, ops: orbitOps(intent.dx * env.area.width * env.gain, intent.dy * env.area.height * env.gain) };
    case "pan":
      return planPan(state, intent.dx, intent.dy, env);
    case "zoom": {
      if (!(intent.factor > 0) || !Number.isFinite(intent.factor) || Math.abs(Math.log(intent.factor)) < 1e-6) return { state, ops: [] };
      const rate = env.view === "sketch" ? WHEEL_RATE_SKETCH : WHEEL_RATE_MODEL;
      const deltaY = Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, -Math.log(intent.factor) / rate));
      const point = toWindowPoint(env.area, intent.x, intent.y);
      const target: OpTarget = env.view === "other" || env.viewRect === undefined ? "under" : "view-point";
      const at = env.viewRect === undefined || target === "under" ? point : clampPoint(point, env.viewRect);
      // Ctrl is left off the wheel on purpose: Ctrl+wheel is a different zoom rate in the sketch.
      return { state, ops: [{ kind: "wheel", x: at.x, y: at.y, deltaY, shiftKey: state.shift, ctrlKey: false, target }] };
    }
    case "roll":
      // Only the 3D view has an axis to turn about; the sketch camera does not rotate.
      if (env.view !== "model" || !Number.isFinite(intent.radians)) return { state, ops: [] };
      return { state, ops: orbitOps(intent.radians * ROLL_PX_PER_RADIAN * env.gain, 0) };
    case "modifier": {
      const shift = intent.name === "constrain";
      if ((shift ? state.shift : state.ctrl) === intent.down) return { state, ops: [] };
      const next = shift ? { ...state, shift: intent.down } : { ...state, ctrl: intent.down };
      const key = shift ? "Shift" : "Control";
      const code = shift ? "ShiftLeft" : "ControlLeft";
      const op: DispatchOp = { kind: "key", type: intent.down ? "keydown" : "keyup", key, code, shiftKey: next.shift, ctrlKey: next.ctrl, target: "active" };
      return { state: next, ops: [op] };
    }
    case "engaged":
      return intent.engaged ? { state, ops: [] } : planReleaseAll(state);
    case "mode":
    case "label":
      return { state, ops: [] };
  }
}

function orbitOps(dxPx: number, dyPx: number): readonly DispatchOp[] {
  if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx) || (dxPx === 0 && dyPx === 0)) return [];
  return [{ kind: "orbit", dxPx, dyPx }];
}

function clampPoint(point: { readonly x: number; readonly y: number }, rect: Rect): { readonly x: number; readonly y: number } {
  return { x: Math.min(rect.left + rect.width, Math.max(rect.left, point.x)), y: Math.min(rect.top + rect.height, Math.max(rect.top, point.y)) };
}

/** Camera pan: a middle-button drag on the camera canvas (pointer 2) that starts at its centre and lasts while pan intents keep coming. */
function planPan(state: DispatchState, dx: number, dy: number, env: DispatchEnv): PlanResult {
  if (env.viewRect === undefined || !Number.isFinite(dx) || !Number.isFinite(dy)) return { state, ops: [] };
  const ops: DispatchOp[] = [];
  let { x, y } = state.pan;
  if (!state.pan.active) {
    x = env.viewRect.left + env.viewRect.width / 2;
    y = env.viewRect.top + env.viewRect.height / 2;
    ops.push({ kind: "pointer", type: "pointerdown", x, y, pointerId: CAMERA_POINTER_ID, button: 1, buttons: 4, shiftKey: state.shift, ctrlKey: state.ctrl, target: "view" });
  }
  x += dx * env.area.width * env.gain;
  y += dy * env.area.height * env.gain;
  ops.push({ kind: "pointer", type: "pointermove", x, y, pointerId: CAMERA_POINTER_ID, button: -1, buttons: 4, shiftKey: state.shift, ctrlKey: state.ctrl, target: "view" });
  return { state: { ...state, pan: { active: true, x, y, touched: true } }, ops };
}

/** After every frame: a pan that got no pan intent in this frame is over, so its drag ends. */
export function planEndOfFrame(state: DispatchState): PlanResult {
  if (!state.pan.active) return { state, ops: [] };
  if (state.pan.touched) return { state: { ...state, pan: { ...state.pan, touched: false } }, ops: [] };
  const end: DispatchOp = { kind: "pointer", type: "pointerup", x: state.pan.x, y: state.pan.y, pointerId: CAMERA_POINTER_ID, button: 1, buttons: 0, shiftKey: state.shift, ctrlKey: state.ctrl, target: "view" };
  return { state: { ...state, pan: INITIAL_DISPATCH_STATE.pan }, ops: [end] };
}

/**
 * Lets go of everything that is held: pressed buttons are cancelled (a cancelled press never commits what it was drawing), the camera
 * drag ends, and a held Shift or Ctrl is released. Used for engaged:false, a reset, a lost tab focus and a workspace change.
 */
export function planReleaseAll(state: DispatchState): PlanResult {
  const ops: DispatchOp[] = [];
  const at = state.cursor ?? { x: 0, y: 0 };
  const cancel = (pointerId: number, button: number, target: OpTarget, x: number, y: number): void => {
    ops.push({ kind: "pointer", type: "pointercancel", x, y, pointerId, button, buttons: 0, shiftKey: state.shift, ctrlKey: state.ctrl, target });
    if (pointerId === POINTER_ID) ops.push({ kind: "mouse", type: "mouseup", x, y, pointerId, button, buttons: 0, detail: 1, shiftKey: state.shift, ctrlKey: state.ctrl, target });
  };
  if (state.primaryDown) cancel(POINTER_ID, 0, "routed", at.x, at.y);
  if (state.secondaryDown) cancel(POINTER_ID, 2, "routed", at.x, at.y);
  if (state.pan.active) cancel(CAMERA_POINTER_ID, 1, "view", state.pan.x, state.pan.y);
  if (state.shift) ops.push({ kind: "key", type: "keyup", key: "Shift", code: "ShiftLeft", shiftKey: false, ctrlKey: false, target: "active" });
  if (state.ctrl) ops.push({ kind: "key", type: "keyup", key: "Control", code: "ControlLeft", shiftKey: false, ctrlKey: false, target: "active" });
  return { state: { ...INITIAL_DISPATCH_STATE, cursor: state.cursor }, ops };
}

// ---------------------------------------------------------------------------------------------
// The applier
// ---------------------------------------------------------------------------------------------

/**
 * What the applier needs from the page. E is the element type (Element in the browser; a plain id in tests). Everything is a method,
 * so a test can record the calls with a small fake.
 */
export interface GestureDom<E> {
  elementFromPoint(x: number, y: number): E | null;
  /** The focused element, or the page body. */
  activeElement(): E | null;
  /** The camera canvas for a view, or null. */
  viewElement(view: GestureView): E | null;
  contains(ancestor: E, node: E): boolean;
  /** The closest ancestor of both, or null. */
  commonAncestor(a: E, b: E): E | null;
  isConnected(element: E): boolean;
  /** Whether a dwell may press this element: a button or another control, never the drawing canvas. */
  isDwellTarget(element: E): boolean;
  /** The element that holds a pointer capture for this pointer, if any (set through setPointerCapture). */
  capturedElement(pointerId: number): E | undefined;
  clearCapture(pointerId: number): void;
  focusForPress(target: E | null): void;
  dispatch(target: E, op: DispatchOp): void;
}

/** How far from a dwell's spot a pinch still counts as the same intention. */
export const DWELL_SUPPRESS_PX = 14;

export interface GestureDispatchHost {
  /** The viewport's orbit (pixels of a mouse drag). */
  readonly onOrbit: (dxPx: number, dyPx: number) => void;
}

export class GestureDispatcher<E> {
  readonly #dom: GestureDom<E>;
  readonly #host: GestureDispatchHost;
  readonly #envOf: () => DispatchEnv;
  #state: DispatchState = INITIAL_DISPATCH_STATE;
  readonly #pressed = new Map<number, E>();
  readonly #releasedCapture = new Map<number, E>();
  /** Where a dwell just clicked, until the pointer leaves that spot: a pinch there must not click a second time. */
  #dwellAt: { readonly x: number; readonly y: number } | undefined;
  #swallowingPress = false;

  constructor(dom: GestureDom<E>, host: GestureDispatchHost, envOf: () => DispatchEnv) {
    this.#dom = dom;
    this.#host = host;
    this.#envOf = envOf;
  }

  get state(): DispatchState {
    return this.#state;
  }

  /** Whether any button, the camera drag or a modifier is currently held. */
  get holding(): boolean {
    const state = this.#state;
    return state.primaryDown || state.secondaryDown || state.pan.active || state.shift || state.ctrl;
  }

  apply(intent: GestureIntent): void {
    // Dwell is the way to press a button without pinching (docs/HAND_GESTURES.md): it belongs to buttons and other controls, never to
    // the drawing canvas, where holding the hand still to aim would otherwise place a point.
    if (intent.kind === "dwell-select") {
      const point = toWindowPoint(this.#envOf().area, intent.x, intent.y);
      const under = this.#dom.elementFromPoint(point.x, point.y);
      if (under === null || !this.#dom.isDwellTarget(under)) return;
      this.#dwellAt = point;
    }
    // Aim, dwell (which already clicked), then pinch: the pinch on that same spot is the same intention, not a second click.
    if (this.#dwellAt !== undefined) {
      const point = intent.kind === "cursor" || intent.kind === "press" || intent.kind === "release" || intent.kind === "click"
        ? toWindowPoint(this.#envOf().area, intent.x, intent.y)
        : undefined;
      const near = point !== undefined && Math.hypot(point.x - this.#dwellAt.x, point.y - this.#dwellAt.y) <= DWELL_SUPPRESS_PX;
      if (intent.kind === "cursor" && !near) this.#dwellAt = undefined;
      else if (near && intent.kind === "press" && intent.button === "primary") { this.#swallowingPress = true; this.#dwellAt = undefined; return; }
      else if (near && (intent.kind === "release" || intent.kind === "click") && this.#swallowingPress) return;
    }
    if (this.#swallowingPress && (intent.kind === "release" || intent.kind === "click")) {
      if (intent.kind === "release") this.#swallowingPress = false;
      return;
    }
    const planned = planIntent(this.#state, intent, this.#envOf());
    this.#state = planned.state;
    this.#run(planned.ops);
  }

  endFrame(): void {
    const planned = planEndOfFrame(this.#state);
    this.#state = planned.state;
    this.#run(planned.ops);
  }

  releaseAll(): void {
    const planned = planReleaseAll(this.#state);
    this.#state = planned.state;
    this.#run(planned.ops);
    this.#pressed.clear();
    this.#releasedCapture.clear();
    this.#dwellAt = undefined;
    this.#swallowingPress = false;
    this.#dom.clearCapture(POINTER_ID);
    this.#dom.clearCapture(CAMERA_POINTER_ID);
  }

  #run(ops: readonly DispatchOp[]): void {
    for (const op of ops) this.#runOne(op);
  }

  #runOne(op: DispatchOp): void {
    const dom = this.#dom;
    if (op.kind === "orbit") { this.#host.onOrbit(op.dxPx, op.dyPx); return; }
    if (op.kind === "focus-press") { dom.focusForPress(dom.elementFromPoint(op.x, op.y)); return; }
    if (op.kind === "key") {
      const target = dom.activeElement();
      if (target !== null) dom.dispatch(target, op);
      return;
    }
    const target = this.#resolve(op);
    if (op.kind === "pointer") {
      if (op.type === "pointerdown") {
        dom.clearCapture(op.pointerId);
        this.#releasedCapture.delete(op.pointerId);
        if (target !== null) this.#pressed.set(op.pointerId, target);
      }
      if (op.type === "pointerup" || op.type === "pointercancel") {
        // The page lets go of its capture while it handles the pointerup, so what held it is noted first: the mouseup and the click that
        // follow go to it, as they do in a browser.
        const held = dom.capturedElement(op.pointerId);
        if (held !== undefined) this.#releasedCapture.set(op.pointerId, held);
      }
      if (target !== null) dom.dispatch(target, op);
      if (op.type === "pointerup" || op.type === "pointercancel") {
        dom.clearCapture(op.pointerId);
        if (op.type === "pointercancel") { this.#pressed.delete(op.pointerId); this.#releasedCapture.delete(op.pointerId); }
      }
      return;
    }
    if (target !== null) dom.dispatch(target, op);
    if (op.kind === "mouse" && (op.type === "click" || op.type === "contextmenu")) {
      this.#pressed.delete(op.pointerId);
      this.#releasedCapture.delete(op.pointerId);
    }
  }

  /** What holds the pointer now, or what held it until the pointerup that was just delivered. */
  #captureOf(pointerId: number): E | undefined {
    const dom = this.#dom;
    const live = dom.capturedElement(pointerId) ?? this.#releasedCapture.get(pointerId);
    return live !== undefined && dom.isConnected(live) ? live : undefined;
  }

  #resolve(op: Exclude<DispatchOp, { kind: "orbit" | "focus-press" | "key" }>): E | null {
    const dom = this.#dom;
    const under = (): E | null => dom.elementFromPoint(op.x, op.y);
    const pointerId = op.kind === "wheel" ? POINTER_ID : op.pointerId;
    switch (op.target) {
      case "under":
        return under();
      case "routed":
        return this.#captureOf(pointerId) ?? under();
      case "click": {
        const captured = this.#captureOf(pointerId);
        if (captured !== undefined) return captured;
        const pressed = this.#pressed.get(pointerId);
        const released = under();
        if (pressed === undefined || !dom.isConnected(pressed)) return released;
        if (released === null) return null;
        return dom.commonAncestor(pressed, released);
      }
      case "active":
        return dom.activeElement();
      case "view":
        return dom.viewElement(this.#envOf().view);
      case "view-point": {
        const view = dom.viewElement(this.#envOf().view);
        const at = under();
        if (view !== null && at !== null && dom.contains(view, at)) return at;
        return view;
      }
    }
  }
}
