import { CAMERA_POINTER_ID, POINTER_ID, type DispatchOp, type GestureDom, type GestureView, type Rect } from "./dispatch.js";

/**
 * The browser side of the dispatch layer: builds real PointerEvent, MouseEvent, WheelEvent and KeyboardEvent objects and finds the
 * elements. Kept apart from dispatch.ts so the planner and the applier stay testable without a DOM.
 */

export interface BrowserGestureDom extends GestureDom<Element> {
  /** The work area (below the ribbon) in window pixels. */
  workArea(): Rect;
  /** The camera canvas rectangle for a view, or undefined. */
  viewRect(view: GestureView): Rect | undefined;
  /** Puts the page back exactly as it was (the pointer-capture shim). */
  dispose(): void;
}

const SYNTHETIC_POINTERS: ReadonlySet<number> = new Set([POINTER_ID, CAMERA_POINTER_ID]);

type CaptureMethods = Pick<Element, "setPointerCapture" | "releasePointerCapture" | "hasPointerCapture">;

/** What a dwell may press: the controls of the app, not the canvas or the page behind them. */
const DWELL_TARGETS = "button, [role=\"button\"], a[href], summary, input, select, textarea, label, [role=\"tab\"], [role=\"menuitem\"], [role=\"option\"], [role=\"checkbox\"], [role=\"radio\"], [data-gesture-dwell]";

export function createBrowserGestureDom(win: Window & typeof globalThis = window): BrowserGestureDom {
  const doc = win.document;
  const captured = new Map<number, Element>();

  // A page that handles a pointerdown asks for pointer capture so the drag keeps arriving when the pointer leaves the element. A
  // synthetic pointer is not a pointer the browser knows, so the real call can refuse it; the shim swallows that refusal for our two
  // pointer ids and remembers the element, which is what the dispatcher needs to deliver the following events where a browser would.
  const proto = win.Element.prototype as CaptureMethods;
  const original = {
    set: proto.setPointerCapture,
    release: proto.releasePointerCapture,
    has: proto.hasPointerCapture
  };
  proto.setPointerCapture = function patchedSet(this: Element, pointerId: number): void {
    try {
      original.set.call(this, pointerId);
    } catch (error) {
      if (!SYNTHETIC_POINTERS.has(pointerId)) throw error;
    }
    if (SYNTHETIC_POINTERS.has(pointerId)) captured.set(pointerId, this);
  };
  proto.releasePointerCapture = function patchedRelease(this: Element, pointerId: number): void {
    try {
      original.release.call(this, pointerId);
    } catch (error) {
      if (!SYNTHETIC_POINTERS.has(pointerId)) throw error;
    }
    if (SYNTHETIC_POINTERS.has(pointerId) && captured.get(pointerId) === this) captured.delete(pointerId);
  };
  proto.hasPointerCapture = function patchedHas(this: Element, pointerId: number): boolean {
    let real = false;
    try { real = original.has.call(this, pointerId); } catch { real = false; }
    return real || (SYNTHETIC_POINTERS.has(pointerId) && captured.get(pointerId) === this);
  };

  const rectOf = (element: Element): Rect => {
    const box = element.getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  };
  const viewElement = (view: GestureView): Element | null => {
    if (view === "sketch") return doc.querySelector("svg[data-sketch-canvas]");
    if (view === "model") return doc.querySelector("canvas.model-canvas");
    return null;
  };

  return {
    elementFromPoint: (x, y) => doc.elementFromPoint(x, y),
    activeElement: () => doc.activeElement ?? doc.body,
    viewElement,
    contains: (ancestor, node) => ancestor.contains(node),
    commonAncestor: (a, b) => {
      for (let node: Element | null = a; node !== null; node = node.parentElement) if (node.contains(b)) return node;
      return null;
    },
    isConnected: (element) => element.isConnected,
    // A dwell presses controls, not the drawing: the element under the cursor (or an ancestor of it) must be something that is clicked.
    isDwellTarget: (element) => element.closest(DWELL_TARGETS) !== null,
    capturedElement: (pointerId) => captured.get(pointerId),
    clearCapture: (pointerId) => { captured.delete(pointerId); },
    focusForPress: (target) => {
      const field = target?.closest<HTMLElement>("input, textarea, select, [contenteditable=\"true\"]") ?? null;
      if (field !== null && !(field instanceof win.HTMLInputElement && field.disabled)) { field.focus({ preventScroll: true }); return; }
      const active = doc.activeElement;
      if (active instanceof win.HTMLElement && active !== doc.body) active.blur();
    },
    dispatch: (target, op) => { target.dispatchEvent(buildEvent(win, op)); },
    workArea: () => {
      const grid = doc.querySelector(".workbench-grid");
      const top = grid === null ? 0 : Math.max(0, rectOf(grid).top);
      return { left: 0, top, width: Math.max(1, win.innerWidth), height: Math.max(1, win.innerHeight - top) };
    },
    viewRect: (view) => {
      const element = viewElement(view);
      return element === null ? undefined : rectOf(element);
    },
    dispose: () => {
      proto.setPointerCapture = original.set;
      proto.releasePointerCapture = original.release;
      proto.hasPointerCapture = original.has;
      captured.clear();
    }
  };
}

function buildEvent(win: Window & typeof globalThis, op: DispatchOp): Event {
  switch (op.kind) {
    case "pointer":
      return new win.PointerEvent(op.type, {
        bubbles: true,
        cancelable: op.type !== "pointercancel",
        composed: true,
        view: win,
        clientX: op.x,
        clientY: op.y,
        screenX: op.x,
        screenY: op.y,
        pointerId: op.pointerId,
        pointerType: "mouse",
        isPrimary: op.pointerId === POINTER_ID,
        width: 1,
        height: 1,
        pressure: op.buttons === 0 ? 0 : 0.5,
        button: op.button,
        buttons: op.buttons,
        shiftKey: op.shiftKey,
        ctrlKey: op.ctrlKey
      });
    case "mouse":
      return new win.MouseEvent(op.type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: win,
        clientX: op.x,
        clientY: op.y,
        screenX: op.x,
        screenY: op.y,
        button: Math.max(0, op.button),
        buttons: op.buttons,
        detail: op.detail,
        shiftKey: op.shiftKey,
        ctrlKey: op.ctrlKey
      });
    case "wheel":
      return new win.WheelEvent("wheel", { bubbles: true, cancelable: true, composed: true, view: win, clientX: op.x, clientY: op.y, deltaX: 0, deltaY: op.deltaY, deltaMode: 0, shiftKey: op.shiftKey, ctrlKey: op.ctrlKey });
    case "key":
      return new win.KeyboardEvent(op.type, { bubbles: true, cancelable: true, composed: true, view: win, key: op.key, code: op.code, shiftKey: op.shiftKey, ctrlKey: op.ctrlKey });
    default:
      throw new Error(`The ${op.kind} step is not a DOM event.`);
  }
}
