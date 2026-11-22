/**
 * The cheat sheet text: the gesture tables of docs/HAND_GESTURES.md as data. A test reads the document and compares, so the sheet
 * cannot drift from the design. The "mouse" column is what the gesture stands for.
 */

export interface GuideRow {
  readonly gesture: string;
  readonly mouse: string;
  readonly effect: string;
}

export interface GuideSection {
  readonly id: "dominant" | "support" | "both" | "single";
  readonly title: string;
  readonly intro: string;
  readonly rows: readonly GuideRow[];
}

export const GESTURE_GUIDE: readonly GuideSection[] = [
  {
    id: "dominant",
    title: "Pointer hand (right by default)",
    intro: "The hand that points. It does what the mouse does.",
    rows: [
      { gesture: "Point and move", mouse: "mouse move", effect: "Cursor follows the index fingertip, smoothed (One Euro filter) and magnetised to nearby snap targets" },
      { gesture: "Hover and hold still 0.7 s over a button or dock item", mouse: "click", effect: "Dwell select (a progress ring fills; moving away cancels)" },
      { gesture: "Pinch and release quickly (under 0.35 s)", mouse: "left click", effect: "Place a point, pick a face or edge, press a button" },
      { gesture: "Pinch, move, release", mouse: "left drag", effect: "Draw a line or rectangle by dragging, drag a sketch point, drag the extrude arrow, drag a slider" },
      { gesture: "Two quick pinches", mouse: "double-click", effect: "Select a chain, edit a dimension, open a timeline step" },
      { gesture: "Pinch-middle", mouse: "right click", effect: "Open the marking menu (radial) at the cursor; move to a wedge and pinch to choose" },
      { gesture: "Thumbs-up", mouse: "Enter", effect: "Confirm: OK on the open command panel, accept a value, finish the running tool" },
      { gesture: "Thumbs-down", mouse: "Esc", effect: "Cancel: close the panel, drop the tool, clear the selection" },
      { gesture: "Open palm swipe left (fast, over 18 percent of the frame)", mouse: "Ctrl+Z", effect: "Undo" },
      { gesture: "Open palm swipe right (same)", mouse: "Ctrl+Y", effect: "Redo" }
    ]
  },
  {
    id: "support",
    title: "Support hand (left by default)",
    intro: "The hand that moves the view and holds modifiers.",
    rows: [
      { gesture: "Pinch and move", mouse: "Shift + middle drag", effect: "Orbit (in a sketch: pan, because a sketch is flat)" },
      { gesture: "Fist and move", mouse: "middle drag", effect: "Pan" },
      { gesture: "Peace and move up/down", mouse: "wheel", effect: "Zoom in (up) and out (down), about the cursor" },
      { gesture: "Hold a pinch with the support hand while the dominant hand drags", mouse: "Shift", effect: "Constrain the drag (snap to horizontal and vertical, grid steps)" }
    ]
  },
  {
    id: "both",
    title: "Two hands together",
    intro: "Both hands in view at once.",
    rows: [
      { gesture: "Both hands pinch, move apart or together", mouse: "wheel", effect: "Zoom (the distance between the hands scales the view)" },
      { gesture: "Both hands pinch, move together", mouse: "middle drag", effect: "Pan" },
      { gesture: "Both hands pinch, rotate the line between them", mouse: "Shift + middle drag", effect: "Orbit around the view axis (roll), and in 3D orbit by the hands' vertical and horizontal travel" }
    ]
  },
  {
    id: "single",
    title: "One hand only",
    intro: "Mode switch: an open palm held for one second toggles tool mode (the hand is the pointer) and view mode (the hand is the camera: pinch-move orbits, fist-move pans, peace-move zooms).",
    rows: [
      { gesture: "Open palm held for one second", mouse: "mode switch", effect: "Toggle Tool mode and View mode; the HUD shows the mode in large letters" }
    ]
  }
];

/** Starting and stopping, which the tables assume. */
export const GUIDE_START_LINES: readonly string[] = [
  "Start: show an open palm to the camera and hold it about half a second. The ring turns on when you have control.",
  "Stop: lower your hand out of view. Nothing happens while no hand is seen, and anything held is let go.",
  "Every gesture is also on the dock and the keyboard."
];
