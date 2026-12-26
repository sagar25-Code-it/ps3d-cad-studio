import { useEffect, useMemo, useSyncExternalStore } from "react";
import { gestureUi, magnetismFor, type GestureCursor, type GestureUiState, type Magnetism } from "./gesture-store.js";

/** The hand-control UI state; the component re-renders when it changes (not on every cursor move: see useGestureCursor). */
export function useGestureUi(): GestureUiState {
  return useSyncExternalStore(gestureUi.subscribe, gestureUi.get, gestureUi.get);
}

/**
 * The sketch's snap and pick reach in pixels: the mouse values, or the larger hand-control value while work mode is on. The one hook
 * the Sketch workspace calls; everything else there keeps using the numbers it is given.
 */
export function useGestureMagnet(mouseSnapPx: number, mousePickPx: number): Magnetism {
  const state = useGestureUi();
  return useMemo(() => magnetismFor(state, mouseSnapPx, mousePickPx), [state.workMode, state.magnetismPx, mouseSnapPx, mousePickPx]);
}

/** Calls `onCursor` for every cursor update without re-rendering the component (the ring is moved through a ref). */
export function useGestureCursor(onCursor: (cursor: GestureCursor) => void): void {
  useEffect(() => {
    onCursor(gestureUi.cursor());
    return gestureUi.subscribeCursor(onCursor);
  }, [onCursor]);
}
