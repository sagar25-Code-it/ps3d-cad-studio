import { runGestureCommand } from "../gesture/command-bridge.js";
import { dockItemsFor, runDockItem, type DockItem, type DockKeyEvent } from "../gesture/dock-model.js";
import { useGestureUi } from "../gesture/gesture-hooks.js";
import { gestureUi } from "../gesture/gesture-store.js";

/** A key the way a keyboard would send it, to the page: the focused text field is let go first, because a hotkey never fires in a field. */
function pressKey(event: DockKeyEvent): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) active.blur();
  const init = { key: event.key, code: event.code, shiftKey: event.shiftKey, bubbles: true, cancelable: true };
  document.body.dispatchEvent(new KeyboardEvent("keydown", init));
  document.body.dispatchEvent(new KeyboardEvent("keyup", init));
}

export function pressDockItem(item: DockItem): void {
  const result = runDockItem(item, { runCommand: runGestureCommand, pressKey });
  if (!result.ok) gestureUi.refuse(result.reason);
}

/**
 * The strip of large buttons along the bottom of the work area while hand control is on: the commands for what is open (a sketch, a
 * part, anything else). A hand presses one by pinching it or by holding still over it; the mouse works too.
 */
export function GestureDock(): React.JSX.Element | null {
  const ui = useGestureUi();
  if (!ui.workMode) return null;
  const items = dockItemsFor(ui.workspace);
  return <nav className="gesture-dock" aria-label="Hand control commands" data-gesture-dock={ui.workspace}>
    {items.map((item) => <button key={item.id} type="button" className={`gesture-dock-button gesture-dock-${item.id}`} title={item.title} onClick={() => pressDockItem(item)}>{item.label}</button>)}
  </nav>;
}
