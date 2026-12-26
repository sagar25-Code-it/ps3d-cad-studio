import { useCallback, useRef } from "react";
import { useGestureCursor, useGestureUi } from "../gesture/gesture-hooks.js";
import { gestureUi, hintFor, type GestureCursor } from "../gesture/gesture-store.js";

/** Circumference of the dwell ring (radius 19 in a 48 unit box). */
const RING_LENGTH = 2 * Math.PI * 19;

export function poseText(pose: string, engaged: boolean): string {
  if (!engaged) return "waiting for an open palm";
  return pose === "none" ? "no pose" : pose.replace("-", " ");
}

/**
 * What the hand is doing, drawn over everything: the cursor ring (grey while hovering, blue while pinched, amber with a filling ring
 * while dwelling, red when something was refused), the name of the pose under it, and a bar with the mode in large letters, the pose
 * and a one-line hint. The ring never takes pointer events, so the page under it is what the hand reaches.
 */
export function GestureHud(): React.JSX.Element | null {
  const ui = useGestureUi();
  const ringRef = useRef<HTMLDivElement>(null);
  const dwellRef = useRef<SVGCircleElement>(null);
  const onCursor = useCallback((cursor: GestureCursor): void => {
    const ring = ringRef.current;
    if (ring === null) return;
    ring.hidden = !cursor.visible;
    ring.style.setProperty("--gesture-x", `${cursor.x.toFixed(1)}px`);
    ring.style.setProperty("--gesture-y", `${cursor.y.toFixed(1)}px`);
    ring.dataset["state"] = cursor.state;
    dwellRef.current?.setAttribute("stroke-dashoffset", String(RING_LENGTH * (1 - (cursor.state === "dwell" ? cursor.dwell : 0))));
  }, []);
  useGestureCursor(onCursor);
  if (!ui.workMode) return null;
  const refused = ui.refused !== "";
  return <>
    <div ref={ringRef} className={`gesture-ring${refused ? " refused" : ""}`} data-state="hover" hidden aria-hidden="true">
      <svg viewBox="0 0 48 48" width="48" height="48"><circle className="gesture-ring-base" cx="24" cy="24" r="19" /><circle ref={dwellRef} className="gesture-ring-dwell" cx="24" cy="24" r="19" strokeDasharray={RING_LENGTH} strokeDashoffset={RING_LENGTH} transform="rotate(-90 24 24)" /></svg>
      {ui.label !== "" && ui.engaged && <span className="gesture-ring-label">{ui.label}</span>}
    </div>
    <div className={`gesture-status${refused ? " refused" : ""}${ui.engaged ? " engaged" : ""}`} role="status" aria-live="polite">
      <strong className="gesture-mode">{ui.mode === "view" ? "VIEW MODE" : "TOOL MODE"}</strong>
      <span className="gesture-pose">{poseText(ui.pose, ui.engaged)} · {ui.handCount === 0 ? "no hand" : ui.handCount === 1 ? "1 hand" : "2 hands"}</span>
      <span className="gesture-hint">{hintFor(ui)}</span>
      <button type="button" className="gesture-status-guide" data-gesture-guide-toggle onClick={() => gestureUi.set({ guideOpen: !gestureUi.get().guideOpen })}>Guide</button>
    </div>
  </>;
}
