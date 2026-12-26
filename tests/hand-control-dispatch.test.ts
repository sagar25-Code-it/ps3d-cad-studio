import type { GestureIntent } from "../apps/studio-web/src/gesture/contract.js";
import {
  CAMERA_POINTER_ID,
  GestureDispatcher,
  INITIAL_DISPATCH_STATE,
  POINTER_ID,
  planEndOfFrame,
  planIntent,
  planReleaseAll,
  type DispatchEnv,
  type DispatchOp,
  type DispatchState
} from "../apps/studio-web/src/gesture/dispatch.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import { RecordingDom, standardPage } from "./gesture-kit.js";

const AREA = { left: 0, top: 200, width: 1000, height: 600 };
const SKETCH_ENV: DispatchEnv = { area: AREA, view: "sketch", viewRect: { left: 0, top: 200, width: 1000, height: 500 }, gain: 1 };
const MODEL_ENV: DispatchEnv = { ...SKETCH_ENV, view: "model" };

/** Runs intents through the planner one after the other and returns every descriptor and the final state. */
function plan(intents: readonly GestureIntent[], env: DispatchEnv = SKETCH_ENV, from: DispatchState = INITIAL_DISPATCH_STATE): { ops: DispatchOp[]; state: DispatchState } {
  let state = from;
  const ops: DispatchOp[] = [];
  for (const intent of intents) {
    const step = planIntent(state, intent, env);
    state = step.state;
    ops.push(...step.ops);
  }
  return { ops, state };
}

function names(ops: readonly DispatchOp[]): string[] {
  return ops.map((op) => (op.kind === "orbit" ? "orbit" : op.kind === "focus-press" ? "focus-press" : op.kind === "wheel" ? "wheel" : op.type));
}

function pointerOps(ops: readonly DispatchOp[]): Extract<DispatchOp, { kind: "pointer" }>[] {
  return ops.filter((op): op is Extract<DispatchOp, { kind: "pointer" }> => op.kind === "pointer");
}

export const handControlDispatchTests: readonly TestCase[] = [
  {
    name: "Dispatch plan: the cursor maps work-area fractions onto window pixels and moves the pointer as a mouse does (pointermove then mousemove, no button down)",
    run: () => {
      const { ops, state } = plan([{ kind: "cursor", x: 0.25, y: 0.5, pose: "point", state: "hover", dwell: 0 }]);
      equal(names(ops).join(","), "pointermove,mousemove", "pointer then compatibility mouse event");
      const move = pointerOps(ops)[0]!;
      near(move.x, 250, 1e-9, "x is a quarter of the work area");
      near(move.y, 200 + 300, 1e-9, "y is half way down the work area, below the ribbon");
      equal(move.pointerId, POINTER_ID, "pointer 1, a mouse");
      equal(move.buttons, 0, "no button");
      equal(move.button, -1, "a move has no changed button");
      near(state.cursor!.x, 250, 1e-9, "the state remembers where the pointer is");
      const clamped = plan([{ kind: "cursor", x: 2, y: -1, pose: "point", state: "hover", dwell: 0 }]);
      const edge = pointerOps(clamped.ops)[0]!;
      equal(edge.x, 1000, "a position beyond the work area is held at its edge");
      equal(edge.y, 200, "a position above the work area is held at its top");
    }
  },
  {
    name: "Dispatch plan: press and release are pointerdown, mousedown, focus, pointerup, mouseup, click with button and buttons set as a mouse sets them",
    run: () => {
      const result = plan([
        { kind: "press", button: "primary", x: 0.5, y: 0.5 },
        { kind: "cursor", x: 0.6, y: 0.5, pose: "pinch", state: "pressed", dwell: 0 },
        { kind: "release", button: "primary", x: 0.6, y: 0.5 }
      ]);
      equal(names(result.ops).join(","), "pointermove,mousemove,pointerdown,mousedown,focus-press,pointermove,mousemove,pointerup,mouseup,click", "the whole click-drag in order");
      const down = pointerOps(result.ops).find((op) => op.type === "pointerdown")!;
      equal(down.button, 0, "the primary button");
      equal(down.buttons, 1, "buttons has the primary bit while down");
      const drag = pointerOps(result.ops).filter((op) => op.type === "pointermove")[1]!;
      equal(drag.buttons, 1, "a move while pressed carries buttons 1");
      const up = pointerOps(result.ops).find((op) => op.type === "pointerup")!;
      equal(up.buttons, 0, "buttons is empty after the release");
      equal(up.button, 0, "the released button is the primary one");
      const click = result.ops.find((op) => op.kind === "mouse" && op.type === "click");
      assert(click !== undefined && click.kind === "mouse" && click.target === "click" && click.detail === 1, "a click follows the release");
      assert(!result.state.primaryDown, "nothing is held afterwards");
      const again = plan([{ kind: "press", button: "primary", x: 0.5, y: 0.5 }, { kind: "press", button: "primary", x: 0.5, y: 0.5 }]);
      equal(names(again.ops).filter((name) => name === "pointerdown").length, 1, "a second press while down is ignored");
      equal(plan([{ kind: "release", button: "primary", x: 0.5, y: 0.5 }]).ops.length, 0, "a release with nothing down is ignored");
    }
  },
  {
    name: "Dispatch plan: the secondary press opens the context menu after the release, a double click is a dblclick, a dwell is a whole click",
    run: () => {
      const secondary = plan([{ kind: "press", button: "secondary", x: 0.4, y: 0.4 }, { kind: "release", button: "secondary", x: 0.4, y: 0.4 }]);
      equal(names(secondary.ops).join(","), "pointermove,mousemove,pointerdown,mousedown,focus-press,pointerup,mouseup,contextmenu", "right click, then the marking menu event");
      const down = pointerOps(secondary.ops).find((op) => op.type === "pointerdown")!;
      equal(down.button, 2, "the secondary button");
      equal(down.buttons, 2, "its bit");
      const context = secondary.ops.find((op) => op.kind === "mouse" && op.type === "contextmenu");
      assert(context !== undefined && context.kind === "mouse" && context.button === 2, "contextmenu comes from the secondary button");

      const second = plan([{ kind: "click", x: 0.5, y: 0.5, count: 2 }]);
      equal(names(second.ops).join(","), "dblclick", "the second click of a pair");
      equal(plan([{ kind: "click", x: 0.5, y: 0.5, count: 1 }]).ops.length, 0, "a single click is already made by press and release");

      const dwell = plan([{ kind: "dwell-select", x: 0.1, y: 0.9 }]);
      equal(names(dwell.ops).join(","), "pointermove,mousemove,pointerdown,mousedown,focus-press,pointerup,mouseup,click", "a dwell presses and releases at once");
      assert(!dwell.state.primaryDown, "a dwell leaves nothing held");
      const held = plan([{ kind: "press", button: "primary", x: 0.5, y: 0.5 }, { kind: "dwell-select", x: 0.1, y: 0.9 }]);
      equal(names(held.ops).filter((name) => name === "click").length, 0, "a dwell does not interrupt a pinch that is held");
    }
  },
  {
    name: "Dispatch plan: confirm, cancel, undo and redo are the keys Enter, Escape, Ctrl+Z and Ctrl+Y (never Ctrl+Shift+Z, even with Shift held)",
    run: () => {
      const keys = (intent: GestureIntent, from: DispatchState = INITIAL_DISPATCH_STATE): Extract<DispatchOp, { kind: "key" }>[] =>
        plan([intent], SKETCH_ENV, from).ops.filter((op): op is Extract<DispatchOp, { kind: "key" }> => op.kind === "key");
      const confirm = keys({ kind: "confirm" });
      equal(confirm.map((key) => `${key.type}:${key.key}`).join(","), "keydown:Enter,keyup:Enter", "Enter down and up");
      equal(confirm[0]!.target, "active", "to the focused element");
      equal(keys({ kind: "cancel" })[0]!.key, "Escape", "Escape");
      const undo = keys({ kind: "undo" })[0]!;
      assert(undo.key === "z" && undo.code === "KeyZ" && undo.ctrlKey && !undo.shiftKey, "Ctrl+Z");
      const redo = keys({ kind: "redo" })[0]!;
      assert(redo.key === "y" && redo.code === "KeyY" && redo.ctrlKey && !redo.shiftKey, "Ctrl+Y");
      const holdingShift = plan([{ kind: "modifier", name: "constrain", down: true }]).state;
      const undoShift = keys({ kind: "undo" }, holdingShift)[0]!;
      assert(undoShift.ctrlKey && !undoShift.shiftKey, "a held constrain modifier does not turn undo into Ctrl+Shift+Z");
    }
  },
  {
    name: "Dispatch plan: modifiers hold Shift or Ctrl on every following event, send the key itself once, and let go when told",
    run: () => {
      const held = plan([
        { kind: "modifier", name: "constrain", down: true },
        { kind: "modifier", name: "constrain", down: true },
        { kind: "modifier", name: "add", down: true },
        { kind: "press", button: "primary", x: 0.5, y: 0.5 }
      ]);
      const keyDowns = held.ops.filter((op) => op.kind === "key" && op.type === "keydown");
      equal(keyDowns.length, 2, "Shift once and Control once (a repeated down is ignored)");
      const down = pointerOps(held.ops).find((op) => op.type === "pointerdown")!;
      assert(down.shiftKey && down.ctrlKey, "the press carries both modifiers");
      const done = plan([{ kind: "modifier", name: "constrain", down: false }, { kind: "modifier", name: "add", down: false }, { kind: "cursor", x: 0.5, y: 0.5, pose: "point", state: "hover", dwell: 0 }], SKETCH_ENV, held.state);
      const keyUps = done.ops.filter((op) => op.kind === "key" && op.type === "keyup");
      equal(keyUps.length, 2, "both keys are released");
      assert(!pointerOps(done.ops).some((op) => op.shiftKey || op.ctrlKey), "later events no longer carry them");
    }
  },
  {
    name: "Dispatch plan: zoom is a wheel event (negative deltaY zooms in) at the cursor on the canvas; the rate follows each view; hopeless factors are ignored",
    run: () => {
      const zoomIn = plan([{ kind: "zoom", factor: 1.5, x: 0.5, y: 0.5 }], SKETCH_ENV).ops[0]!;
      assert(zoomIn.kind === "wheel" && zoomIn.deltaY < 0, "zooming in is a negative wheel delta");
      assert(zoomIn.kind === "wheel" && Math.abs(Math.exp(zoomIn.deltaY * 0.0015) - 1 / 1.5) < 1e-9, "the sketch's own wheel formula gives back 1 / 1.5");
      const model = plan([{ kind: "zoom", factor: 1.2, x: 0.5, y: 0.5 }], MODEL_ENV).ops[0]!;
      assert(model.kind === "wheel" && Math.abs(Math.exp(model.deltaY * 0.001) - 1 / 1.2) < 1e-9, "the 3D view's wheel formula gives back 1 / 1.2");
      const out = plan([{ kind: "zoom", factor: 0.5, x: 0.5, y: 0.5 }]).ops[0]!;
      assert(out.kind === "wheel" && out.deltaY > 0, "zooming out is a positive delta");
      assert(out.kind === "wheel" && out.target === "view-point" && !out.ctrlKey, "the wheel goes to the canvas, without Ctrl (a different rate)");
      const below = plan([{ kind: "zoom", factor: 2, x: 0.5, y: 1 }]).ops[0]!;
      assert(below.kind === "wheel" && below.y <= 700, "a zoom point below the canvas is held inside it");
      equal(plan([{ kind: "zoom", factor: 1, x: 0.5, y: 0.5 }]).ops.length, 0, "a factor of one does nothing");
      equal(plan([{ kind: "zoom", factor: Number.NaN, x: 0.5, y: 0.5 }]).ops.length, 0, "NaN does nothing");
      equal(plan([{ kind: "zoom", factor: -2, x: 0.5, y: 0.5 }]).ops.length, 0, "a negative factor does nothing");
      const huge = plan([{ kind: "zoom", factor: 1e9, x: 0.5, y: 0.5 }]).ops[0]!;
      assert(huge.kind === "wheel" && huge.deltaY === -400, "a huge factor is held to one big wheel step");
    }
  },
  {
    name: "Dispatch plan: 3D orbit and roll go to the viewport's orbit callback in mouse pixels; in a sketch orbit becomes a pan and roll does nothing",
    run: () => {
      const orbit = plan([{ kind: "orbit", dx: 0.1, dy: -0.05 }], MODEL_ENV).ops;
      equal(orbit.length, 1, "one orbit step");
      const step = orbit[0]!;
      assert(step.kind === "orbit", "a callback step, not an event");
      near(step.kind === "orbit" ? step.dxPx : 0, 100, 1e-9, "a tenth of the work area width is 100 px");
      near(step.kind === "orbit" ? step.dyPx : 0, -30, 1e-9, "minus five percent of its height is -30 px");
      const gained = plan([{ kind: "orbit", dx: 0.1, dy: 0 }], { ...MODEL_ENV, gain: 2 }).ops[0]!;
      near(gained.kind === "orbit" ? gained.dxPx : 0, 200, 1e-9, "the sensitivity setting scales the camera");
      const roll = plan([{ kind: "roll", radians: 0.5 }], MODEL_ENV).ops[0]!;
      assert(roll.kind === "orbit" && roll.dxPx > 0 && roll.dyPx === 0, "roll turns the 3D view sideways");
      equal(plan([{ kind: "roll", radians: 0.5 }], SKETCH_ENV).ops.length, 0, "the sketch camera does not rotate");
      const flat = plan([{ kind: "orbit", dx: 0.1, dy: 0 }], SKETCH_ENV).ops;
      assert(flat.some((op) => op.kind === "pointer" && op.pointerId === CAMERA_POINTER_ID && op.type === "pointerdown" && op.button === 1), "in a sketch the orbit gesture is a middle-button pan");
      equal(plan([{ kind: "orbit", dx: 0.1, dy: 0 }], { ...MODEL_ENV, view: "other" }).ops.length, 0, "a view with no camera ignores it");
    }
  },
  {
    name: "Dispatch plan: a pan is one middle-button drag on the canvas (pointer 2) that starts at its centre, follows the hand and ends on the first frame without a pan",
    run: () => {
      const first = plan([{ kind: "pan", dx: 0.1, dy: 0 }]);
      equal(names(first.ops).join(","), "pointerdown,pointermove", "down at the centre, then the first move");
      const down = pointerOps(first.ops)[0]!;
      assert(down.pointerId === CAMERA_POINTER_ID && down.button === 1 && down.buttons === 4 && down.target === "view", "pointer 2, the middle button, on the canvas");
      near(down.x, 500, 1e-9, "starts at the canvas centre (x)");
      near(down.y, 450, 1e-9, "starts at the canvas centre (y)");
      const move = pointerOps(first.ops)[1]!;
      near(move.x, 600, 1e-9, "moves a tenth of the work area width");
      equal(move.buttons, 4, "the middle button is down during the drag");
      const second = planIntent(first.state, { kind: "pan", dx: 0, dy: 0.1 }, SKETCH_ENV);
      equal(names(second.ops).join(","), "pointermove", "a later step only moves");
      const keep = planEndOfFrame(second.state);
      equal(keep.ops.length, 0, "a frame that had a pan keeps the drag");
      const end = planEndOfFrame(keep.state);
      equal(names(end.ops).join(","), "pointerup", "the next frame without a pan ends it");
      assert(!end.state.pan.active, "the pan is over");
      const withHold = plan([{ kind: "press", button: "primary", x: 0.5, y: 0.5 }, { kind: "pan", dx: 0.05, dy: 0 }]);
      assert(withHold.state.primaryDown && withHold.state.pan.active, "a pan can run while the pointer hand holds a press (two pointers)");
      equal(plan([{ kind: "pan", dx: 0.1, dy: 0 }], { ...SKETCH_ENV, viewRect: undefined }).ops.length, 0, "no canvas, no pan");
    }
  },
  {
    name: "Dispatch plan: engaged:false cancels every held press, the camera drag and the modifiers, once; nothing is left held",
    run: () => {
      const busy = plan([
        { kind: "modifier", name: "constrain", down: true },
        { kind: "press", button: "primary", x: 0.3, y: 0.3 },
        { kind: "press", button: "secondary", x: 0.3, y: 0.3 },
        { kind: "pan", dx: 0.05, dy: 0 }
      ]);
      const lost = planIntent(busy.state, { kind: "engaged", engaged: false }, SKETCH_ENV);
      const cancels = pointerOps(lost.ops).filter((op) => op.type === "pointercancel");
      equal(cancels.length, 3, "primary, secondary and the camera drag are cancelled");
      assert(cancels.some((op) => op.pointerId === CAMERA_POINTER_ID), "including the camera drag");
      assert(lost.ops.some((op) => op.kind === "key" && op.type === "keyup" && op.key === "Shift"), "Shift is released");
      assert(!lost.ops.some((op) => op.kind === "mouse" && (op.type === "click" || op.type === "contextmenu")), "a cut-off press never clicks");
      assert(!lost.state.primaryDown && !lost.state.secondaryDown && !lost.state.pan.active && !lost.state.shift, "nothing is held any more");
      equal(planReleaseAll(lost.state).ops.length, 0, "releasing again does nothing");
      equal(planIntent(INITIAL_DISPATCH_STATE, { kind: "engaged", engaged: true }, SKETCH_ENV).ops.length, 0, "engaging sends nothing");
      equal(plan([{ kind: "mode", mode: "view" }, { kind: "label", text: "point", hand: "dominant" }]).ops.length, 0, "mode and label are for the HUD only");
    }
  },
  {
    name: "Dispatcher on a recording page: a drag keeps arriving at the element that captured the pointer, even over other elements, and the click goes to it",
    run: () => {
      const page = standardPage();
      page.capturesOnDown.add("canvas");
      const dispatcher = new GestureDispatcher(page, { onOrbit: (dx, dy) => page.orbits.push([dx, dy]) }, () => ({ ...SKETCH_ENV, area: page.area }));
      // x 0.3 of 1000 = 300, y 0.5 of 600 + 200 = 500: inside the canvas. Then over the dock, then released over the dock.
      dispatcher.apply({ kind: "press", button: "primary", x: 0.3, y: 0.5 });
      dispatcher.apply({ kind: "cursor", x: 0.2, y: 0.95, pose: "pinch", state: "pressed", dwell: 0 });
      dispatcher.apply({ kind: "release", button: "primary", x: 0.2, y: 0.95 });
      const trace = page.summary();
      equal(trace.join(" "), "pointermove@canvas mousemove@canvas pointerdown@canvas mousedown@canvas pointermove@canvas mousemove@canvas pointerup@canvas mouseup@canvas click@canvas", "every event of the drag goes to the capturing canvas, the click too");
      assert(page.focused.length === 1 && page.focused[0] === "canvas", "the press asked for focus handling at the pressed element");
      assert(!dispatcher.holding && page.captures.size === 0, "nothing is held afterwards");
    }
  },
  {
    name: "Dispatcher on a recording page: without capture the events follow the element under the pointer, and a click needs the press and release on the same button",
    run: () => {
      const page = standardPage();
      const dispatcher = new GestureDispatcher(page, { onOrbit: () => undefined }, () => ({ ...SKETCH_ENV, area: page.area }));
      // btn-line is at x 110..200, y 724..788: work-area fractions (0.2, 0.9) is (200, 740) - on the button's edge; use (0.15, 0.9) = (150, 740).
      dispatcher.apply({ kind: "press", button: "primary", x: 0.15, y: 0.9 });
      dispatcher.apply({ kind: "release", button: "primary", x: 0.15, y: 0.9 });
      const onButton = page.summary((event) => event.op.kind === "mouse" && event.op.type === "click");
      equal(onButton.join(","), "click@btn-line", "pinch and release on a button clicks that button");

      const page2 = standardPage();
      const second = new GestureDispatcher(page2, { onOrbit: () => undefined }, () => ({ ...SKETCH_ENV, area: page2.area }));
      second.apply({ kind: "press", button: "primary", x: 0.15, y: 0.9 });
      second.apply({ kind: "cursor", x: 0.25, y: 0.9, pose: "pinch", state: "pressed", dwell: 0 });
      second.apply({ kind: "release", button: "primary", x: 0.25, y: 0.9 });
      const slid = page2.summary((event) => event.op.kind === "mouse" && event.op.type === "click");
      equal(slid.join(","), "click@dock", "press on one button, release on the next: the click goes to their common ancestor, not to either button");
    }
  },
  {
    name: "Dispatcher: a dwell presses controls only, and aiming, dwelling and then pinching on that spot is one click, not two",
    run: () => {
      // Found in the app: holding the hand still to aim at a curve placed a point, and a dwell on a button followed by a pinch fired twice.
      const page = standardPage();
      const dispatcher = new GestureDispatcher(page, { onOrbit: () => undefined }, () => ({ ...SKETCH_ENV, area: page.area }));
      dispatcher.apply({ kind: "dwell-select", x: 0.45, y: 0.5 });
      equal(page.summary().length, 0, "a dwell over the drawing canvas does nothing: aiming never draws");

      const onButton = standardPage();
      const second = new GestureDispatcher(onButton, { onOrbit: () => undefined }, () => ({ ...SKETCH_ENV, area: onButton.area }));
      second.apply({ kind: "cursor", x: 0.25, y: 0.9, pose: "point", state: "dwell", dwell: 0.9 });
      second.apply({ kind: "dwell-select", x: 0.25, y: 0.9 });
      second.apply({ kind: "press", button: "primary", x: 0.25, y: 0.9 });
      second.apply({ kind: "release", button: "primary", x: 0.25, y: 0.9 });
      second.apply({ kind: "click", x: 0.25, y: 0.9, count: 1 });
      equal(onButton.summary((event) => event.op.kind === "mouse" && event.op.type === "click").join(","), "click@btn-undo", "the dwell clicked Undo once and the pinch on that spot did not click it again");
      assert(!second.holding, "and nothing is left held");

      const moved = standardPage();
      const third = new GestureDispatcher(moved, { onOrbit: () => undefined }, () => ({ ...SKETCH_ENV, area: moved.area }));
      third.apply({ kind: "dwell-select", x: 0.25, y: 0.9 });
      third.apply({ kind: "cursor", x: 0.15, y: 0.9, pose: "point", state: "hover", dwell: 0 });
      third.apply({ kind: "press", button: "primary", x: 0.15, y: 0.9 });
      third.apply({ kind: "release", button: "primary", x: 0.15, y: 0.9 });
      equal(moved.summary((event) => event.op.kind === "mouse" && event.op.type === "click").join(","), "click@btn-undo,click@btn-line", "a pinch on another button after a dwell still clicks it");
    }
  },
  {
    name: "Dispatcher on a recording page: dwell clicks the button under the cursor, a right click sends contextmenu to the canvas, keys go to the focused element",
    run: () => {
      const page = standardPage();
      const dispatcher = new GestureDispatcher(page, { onOrbit: () => undefined }, () => ({ ...SKETCH_ENV, area: page.area }));
      dispatcher.apply({ kind: "dwell-select", x: 0.25, y: 0.9 });
      assert(page.summary().includes("click@btn-undo"), "the dwell pressed Undo");
      const before = page.events.length;
      dispatcher.apply({ kind: "press", button: "secondary", x: 0.5, y: 0.3 });
      dispatcher.apply({ kind: "release", button: "secondary", x: 0.5, y: 0.3 });
      const rightClick = page.summary().slice(before);
      assert(rightClick.includes("contextmenu@canvas"), "the marking menu event goes to the canvas under the cursor");
      page.active = "input-field";
      dispatcher.apply({ kind: "confirm" });
      dispatcher.apply({ kind: "undo" });
      const keyTargets = page.events.filter((event) => event.op.kind === "key").map((event) => `${event.target}:${event.op.kind === "key" ? event.op.key : ""}`);
      equal(keyTargets.join(","), "input-field:Enter,input-field:Enter,input-field:z,input-field:z", "Enter down and up and Ctrl+Z down and up, at the focused element");
    }
  },
  {
    name: "Dispatcher on a recording page: zoom goes to the element under the cursor when it is inside the canvas, otherwise to the canvas; orbit calls the viewport callback",
    run: () => {
      const page = standardPage();
      const dispatcher = new GestureDispatcher(page, { onOrbit: (dx, dy) => page.orbits.push([dx, dy]) }, () => ({ ...MODEL_ENV, area: page.area }));
      dispatcher.apply({ kind: "zoom", factor: 1.2, x: 0.45, y: 0.5 });
      dispatcher.apply({ kind: "zoom", factor: 1.2, x: 0.05, y: 0.5 });
      dispatcher.apply({ kind: "orbit", dx: 0.01, dy: 0.02 });
      equal(page.summary().join(","), "wheel@shape,wheel@canvas", "a wheel over a shape goes to the shape (it bubbles to the canvas), a wheel elsewhere to the canvas; the orbit is a callback, not an event");
      equal(page.orbits.length, 1, "the orbit reached the viewport callback once");
      near(page.orbits[0]![0], 10, 1e-9, "in pixels (x)");
      near(page.orbits[0]![1], 12, 1e-9, "in pixels (y)");
    }
  },
  {
    name: "Dispatcher on a recording page: a pan is a middle-button drag on the canvas that ends by itself, and releaseAll cancels whatever is held and clears the capture",
    run: () => {
      const page = standardPage();
      page.capturesOnDown.add("canvas");
      const dispatcher = new GestureDispatcher(page, { onOrbit: () => undefined }, () => ({ ...SKETCH_ENV, area: page.area }));
      dispatcher.apply({ kind: "pan", dx: 0.05, dy: 0 });
      dispatcher.endFrame();
      dispatcher.apply({ kind: "pan", dx: 0.05, dy: 0 });
      dispatcher.endFrame();
      equal(page.summary().join(","), "pointerdown@canvas,pointermove@canvas,pointermove@canvas", "one drag over two frames");
      dispatcher.endFrame();
      equal(page.summary().slice(-1)[0], "pointerup@canvas", "the frame without a pan ends it");
      // (300, 500) is on the canvas and clear of the shape, which starts at x 400.
      dispatcher.apply({ kind: "press", button: "primary", x: 0.3, y: 0.5 });
      dispatcher.apply({ kind: "modifier", name: "add", down: true });
      assert(dispatcher.holding, "a press and a modifier are held");
      dispatcher.releaseAll();
      assert(!dispatcher.holding, "nothing is held afterwards");
      const tail = page.summary().slice(-3);
      equal(tail.join(","), "pointercancel@canvas,mouseup@canvas,keyup@body", "the press is cancelled and the modifier key is released");
      equal(page.captures.size, 0, "no pointer capture is left");
    }
  },
  {
    name: "Dispatcher: a press whose element is gone from the page falls back to the element under the pointer instead of throwing",
    run: () => {
      const page = standardPage();
      page.capturesOnDown.add("shape");
      const dispatcher = new GestureDispatcher(page, { onOrbit: () => undefined }, () => ({ ...SKETCH_ENV, area: page.area }));
      dispatcher.apply({ kind: "press", button: "primary", x: 0.45, y: 0.5 });
      page.disconnected.add("shape");
      dispatcher.apply({ kind: "cursor", x: 0.46, y: 0.5, pose: "pinch", state: "pressed", dwell: 0 });
      dispatcher.apply({ kind: "release", button: "primary", x: 0.46, y: 0.5 });
      const moves = page.events.filter((event) => event.op.kind === "pointer" && event.op.type === "pointermove");
      assert(moves.every((event) => event.target !== "shape" || event === moves[0]), "after the element disappeared the moves no longer go to it");
      assert(!dispatcher.holding, "the release still completes");
    }
  }
];
