import { useEffect, useRef } from "react";
import { GESTURE_GUIDE, GUIDE_START_LINES } from "../gesture/guide-data.js";
import { useGestureUi } from "../gesture/gesture-hooks.js";
import { gestureUi } from "../gesture/gesture-store.js";

/**
 * The cheat sheet: the gesture tables of docs/HAND_GESTURES.md. A fixed-position panel bounded by the window (it scrolls inside),
 * opened from the gesture panel or the status bar, closed by its button, Esc, a press outside it, or a window resize.
 */
export function GestureGuide(): React.JSX.Element | null {
  const ui = useGestureUi();
  const open = ui.workMode && ui.guideOpen;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (): void => gestureUi.set({ guideOpen: false });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
    };
    const onPointer = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (ref.current?.contains(target) === true) return;
      if (target instanceof Element && target.closest("[data-gesture-guide-toggle]") !== null) return;
      close();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("resize", close);
    ref.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  if (!open) return null;
  return <section ref={ref} className="gesture-guide" role="region" aria-labelledby="gesture-guide-title" tabIndex={-1}>
    <header>
      <h2 id="gesture-guide-title">Hand control guide</h2>
      <button type="button" className="gesture-guide-close" onClick={() => gestureUi.set({ guideOpen: false })} aria-label="Close the guide">Close</button>
    </header>
    <div className="gesture-guide-body">
      <ul className="gesture-guide-start">{GUIDE_START_LINES.map((line) => <li key={line}>{line}</li>)}</ul>
      {GESTURE_GUIDE.map((section) => <section key={section.id} aria-label={section.title}>
        <h3>{section.title}</h3>
        <p>{section.intro}</p>
        <table>
          <thead><tr><th scope="col">Gesture</th><th scope="col">Same as</th><th scope="col">What it does</th></tr></thead>
          <tbody>{section.rows.map((row) => <tr key={row.gesture}><th scope="row">{row.gesture}</th><td>{row.mouse}</td><td>{row.effect}</td></tr>)}</tbody>
        </table>
      </section>)}
    </div>
  </section>;
}
