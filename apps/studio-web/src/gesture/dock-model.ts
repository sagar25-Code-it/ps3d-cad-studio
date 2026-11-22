import { getActiveSketchKeymap, normalizeKeySpec, type SketchCommandId, type SketchKeymap } from "../../../../packages/workbench-sketch/src/hotkeys.js";
import type { GestureWorkspace } from "./gesture-store.js";

/**
 * The commands on the gesture dock, per context. Nothing here is a new command: each button is either a context command the app
 * already runs from the marking menu (the same ids), or a sketch tool reached by the key the sketch keymap gives it right now (so a
 * key the user rebinds stays right on the dock). The dock never lists a button that cannot run.
 */

export type DockAction =
  /** A command the app runs by id (the marking-menu and context-menu ids in App.tsx). */
  | { readonly kind: "command"; readonly commandId: string }
  /** A sketch command reached through its key in the live keymap. */
  | { readonly kind: "sketch-key"; readonly commandId: SketchCommandId };

export interface DockItem {
  readonly id: string;
  readonly label: string;
  /** The line shown as the button's tooltip and read by a screen reader. */
  readonly title: string;
  readonly action: DockAction;
}

const command = (id: string, label: string, title: string, commandId: string): DockItem => ({ id, label, title, action: { kind: "command", commandId } });
const sketchKey = (id: string, label: string, title: string, commandId: SketchCommandId): DockItem => ({ id, label, title, action: { kind: "sketch-key", commandId } });

const UNDO = command("undo", "Undo", "Undo the last step (Ctrl+Z)", "history.undo");

const SKETCH_ITEMS: readonly DockItem[] = [
  command("line", "Line", "Draw lines (L)", "sketch.tool.line"),
  command("rectangle", "Rectangle", "Draw a rectangle (R)", "sketch.tool.rectangle"),
  command("circle", "Circle", "Draw a circle (C)", "sketch.tool.circle"),
  sketchKey("arc", "Arc", "Draw a three-point arc (A)", "tool:arc"),
  command("trim", "Trim", "Trim curves (T)", "sketch.edit.trim"),
  command("dimension", "Dimension", "Add a driving dimension (D)", "sketch.dimension"),
  command("finish", "Finish Sketch", "Finish the sketch and return to the part", "sketch.finish"),
  UNDO
];

const PART_ITEMS: readonly DockItem[] = [
  command("sketch", "Sketch", "Start a new sketch", "sketch.create"),
  command("extrude", "Extrude", "Extrude a sketch profile (E)", "feature.extrude"),
  command("revolve", "Revolve", "Revolve a sketch profile", "feature.revolve"),
  command("fillet", "Fillet", "Round the selected edges (F)", "modify.fillet"),
  command("hole", "Hole", "Add a hole (H)", "modify.hole"),
  command("measure", "Measure", "Measure on the model (I)", "inspect.measure"),
  UNDO
];

const OTHER_ITEMS: readonly DockItem[] = [
  command("fit", "Fit", "Fit the model to the window", "view.fit"),
  UNDO
];

export function dockItemsFor(workspace: GestureWorkspace): readonly DockItem[] {
  if (workspace === "sketch") return SKETCH_ITEMS;
  if (workspace === "part") return PART_ITEMS;
  return OTHER_ITEMS;
}

export interface DockKeyEvent {
  readonly key: string;
  readonly code: string;
  readonly shiftKey: boolean;
}

/** The key event a keymap spec ("L", "Shift+R", "F9") stands for, shaped like what a keyboard reports. */
export function keyEventForSpec(spec: string): DockKeyEvent | undefined {
  // The keymap's own rule (a letter or F2 to F12, optionally with Shift): a spec with Ctrl or Alt is refused, not sent as the bare key.
  const normal = normalizeKeySpec(spec);
  if (normal === undefined) return undefined;
  const shift = normal.startsWith("Shift+");
  const name = shift ? normal.slice("Shift+".length) : normal;
  if (/^[A-Z]$/.test(name)) return { key: shift ? name : name.toLowerCase(), code: `Key${name}`, shiftKey: shift };
  return { key: name, code: name, shiftKey: shift };
}

/** The key that reaches a sketch command now, or undefined when the user unbound it. */
export function sketchKeyEvent(commandId: SketchCommandId, keymap: SketchKeymap = getActiveSketchKeymap()): DockKeyEvent | undefined {
  const spec = keymap.keys[commandId];
  return spec === undefined ? undefined : keyEventForSpec(spec);
}

/** What pressing a dock button needs from the page. */
export interface DockRunDeps {
  readonly runCommand: (commandId: string) => boolean;
  readonly pressKey: (event: DockKeyEvent) => void;
  readonly keymap?: SketchKeymap;
}

export type DockRunResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Runs a dock button. A button that cannot run says why instead of doing nothing. */
export function runDockItem(item: DockItem, deps: DockRunDeps): DockRunResult {
  if (item.action.kind === "command") {
    return deps.runCommand(item.action.commandId) ? { ok: true } : { ok: false, reason: `${item.label} is not available right now.` };
  }
  const event = sketchKeyEvent(item.action.commandId, deps.keymap);
  if (event === undefined) return { ok: false, reason: `${item.label} has no key in the sketch shortcuts; give it one in Shortcuts to use it from the dock.` };
  deps.pressKey(event);
  return { ok: true };
}
