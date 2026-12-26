/**
 * Where the Text panel goes. The panel is fixed to the window (not to the canvas, whose edges would clip it) and placed from the canvas
 * rectangle: against the canvas's right edge, near its top, always wholly inside the window, with its height bounded by the room that
 * is left above the timeline strip so the rest of its fields scroll inside it. Pure, so the rule is tested without a window.
 */
export interface TextPanelBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  /** The tallest the panel may be, in pixels; it scrolls inside beyond that. */
  readonly maxHeight: number;
}

export interface TextPanelPlacementInput {
  /** The canvas's rectangle in window coordinates. */
  readonly stage: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  readonly viewport: { readonly width: number; readonly height: number };
}

/** The panel's width in pixels (19 rem at the default text size). */
export const TEXT_PANEL_WIDTH = 304;
/** What the timeline strip at the bottom of the window takes: its height, its offset from the edge and a margin. */
export const TEXT_PANEL_BOTTOM_CLEARANCE = 96;
export const TEXT_PANEL_MARGIN = 12;
const MIN_HEIGHT = 140;

export function placeTextPanel(input: TextPanelPlacementInput): TextPanelBox {
  const { stage, viewport } = input;
  const margin = TEXT_PANEL_MARGIN;
  const width = Math.max(0, Math.min(TEXT_PANEL_WIDTH, viewport.width - 2 * margin));
  const left = Math.max(margin, Math.min(stage.right - width - margin, viewport.width - width - margin));
  // Near the top of the canvas, but never so low that less than the minimum height is left above the timeline.
  const lowest = Math.max(margin, viewport.height - TEXT_PANEL_BOTTOM_CLEARANCE - MIN_HEIGHT);
  const top = Math.max(margin, Math.min(stage.top + margin, lowest));
  const maxHeight = Math.max(MIN_HEIGHT, viewport.height - TEXT_PANEL_BOTTOM_CLEARANCE - top);
  return { left, top, width, maxHeight: Math.min(maxHeight, Math.max(0, viewport.height - top - margin)) };
}
