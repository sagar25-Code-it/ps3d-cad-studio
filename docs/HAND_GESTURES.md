# PS3D hand control: gesture design

Status: design v1 (2026-11-22), written before the build. The first version is meant to be tried and then changed: every number in the "Tuning" table is a setting, and the gesture-to-command table is data, so a change to the language is a table edit.

## Goal

Sketch and build parts (extrude, revolve, fillet, hole, pick faces and edges, edit values) and move the camera with the hands and a webcam, with no mouse. The camera keeps working as it does today (orbit, zoom, pan, assembly explode).

## Design rules (why the language looks the way it does)

1. **Hands become the mouse and keyboard, not a new tool set.** A hand produces the same pointer events and the same keys the mouse and keyboard produce, so every existing tool (sketch tools, the Extrude panel, the drag handles and live preview, edge picking, the marking menu, the command panel) works by hand with no per-tool code. A tool that works with a mouse works with a hand.
2. **Pinch is the click.** Thumb and index fingertip together is the most precise, most reliably tracked pose and is already the established "click in the air". Press = pinch closes, release = pinch opens. A quick pinch is a click; pinch and move is a drag (draw a line, drag a handle, drag a point); two quick pinches are a double-click.
3. **Two hands, two jobs.** The dominant hand (right by default, switchable) is the pointer. The support hand is the camera and the modifier, like the mouse and the keyboard in Fusion. With only one hand in view, a mode switch gives the same abilities one at a time.
4. **No accidental actions (the "Midas touch" problem).** Nothing happens until the hand is engaged (open palm held about half a second, as today). Every action pose must be held for a short time or pass a hysteresis check before it fires. Destructive commands (delete, finish and discard) are not gestures; they need a pinch on a large confirm button.
5. **Fatigue is a design input.** The active zone is the middle of the camera frame, mapped to the whole canvas, so the arm travels a hand's width, not the width of the room. The hand can rest out of frame at any time (no hand means no events). Nothing needs a held raised arm longer than a few seconds: values are set by a short drag, then confirmed.
6. **Big targets, forgiving picks.** Finger tracking is coarser than a mouse. Gesture mode enlarges snap and pick tolerance, draws a large cursor ring, shows a dock of big buttons, and snaps the cursor to nearby sketch points and edges (magnetism).
7. **Always show what the hand is doing.** A cursor ring with its state, a short name for the pose the system sees, a dwell progress ring, and a one-line "now: pinch = click" hint. A cheat sheet is one gesture away.

## Hand roles

| Hand | Default | Job |
|---|---|---|
| Dominant | right | Pointer: move, click, drag, double-click, right-click, confirm, cancel |
| Support | left | Camera and modifier: orbit, pan, zoom, hold to snap (like Shift) |

Left-handed people swap the roles in settings. One hand only: the **mode switch** (below) decides whether that hand is the pointer or the camera.

## Pose vocabulary

Poses are read from the 21 hand landmarks. Each has an entry condition, an exit condition (looser, so the pose does not flicker), and a hold time.

| Pose | How it looks | Hold |
|---|---|---|
| Point | index extended, other fingers curled, thumb relaxed | 2 frames |
| Pinch | thumb tip and index tip touching (distance below 0.68 of the palm radius, release above 0.9) | 2 frames |
| Pinch-middle | thumb tip and middle tip touching, index free | 3 frames |
| Fist | all four fingers curled into the palm | 4 frames |
| Open palm | all five fingers extended | engage: 7 frames, others 5 |
| Peace | index and middle extended, others curled | 4 frames |
| Thumbs-up | thumb extended up, four fingers curled, thumb tip above the thumb base | 0.35 s |
| Thumbs-down | the same, thumb pointing down | 0.35 s |

## Gestures and what they do

### Dominant hand (pointer)

| Gesture | Mouse equivalent | Effect |
|---|---|---|
| Point and move | mouse move | Cursor follows the index fingertip, smoothed (One Euro filter) and magnetised to nearby snap targets |
| Hover and hold still 0.7 s over a button or dock item | click | Dwell select (a progress ring fills; moving away cancels) |
| Pinch and release quickly (under 0.35 s) | left click | Place a point, pick a face or edge, press a button |
| Pinch, move, release | left drag | Draw a line or rectangle by dragging, drag a sketch point, drag the extrude arrow, drag a slider |
| Two quick pinches | double-click | Select a chain, edit a dimension, open a timeline step |
| Pinch-middle | right click | Open the marking menu (radial) at the cursor; move to a wedge and pinch to choose |
| Thumbs-up | Enter | Confirm: OK on the open command panel, accept a value, finish the running tool |
| Thumbs-down | Esc | Cancel: close the panel, drop the tool, clear the selection |
| Open palm swipe left (fast, over 18 percent of the frame) | Ctrl+Z | Undo |
| Open palm swipe right (same) | Ctrl+Y | Redo |

### Support hand (camera and modifier)

| Gesture | Mouse equivalent | Effect |
|---|---|---|
| Pinch and move | Shift + middle drag | Orbit (in a sketch: pan, because a sketch is flat) |
| Fist and move | middle drag | Pan |
| Peace and move up/down | wheel | Zoom in (up) and out (down), about the cursor |
| Hold a pinch with the support hand while the dominant hand drags | Shift | Constrain the drag (snap to horizontal and vertical, grid steps) |

### Two hands together

| Gesture | Effect |
|---|---|
| Both hands pinch, move apart or together | Zoom (the distance between the hands scales the view) |
| Both hands pinch, move together | Pan |
| Both hands pinch, rotate the line between them | Orbit around the view axis (roll), and in 3D orbit by the hands' vertical and horizontal travel |

### One hand only: the mode switch

When only one hand is in view, an open palm held for one second toggles between **Tool mode** (the hand is the pointer, table above) and **View mode** (the hand is the camera: pinch-move orbits, fist-move pans, peace-move zooms). The HUD shows the mode in large letters, and the mode is also on the dock.

## Building things by hand: the flow

1. **Choose a tool.** Pinch-middle opens the marking menu (the context commands that already exist). The **gesture dock**, a strip of big buttons along the bottom edge, holds the commands for the current context: in a sketch Line, Rectangle, Circle, Arc, Trim, Dimension, Finish Sketch, Undo; in Part Sketch, Extrude, Revolve, Fillet, Hole, Measure, Undo. Hover with dwell or pinch to press one. The dock buttons are the keyboard shortcuts (L, R, C, A, T, D, E, F, H, I), so they follow the existing hotkey table.
2. **Draw.** In a sketch, pinch to place the first point, move, pinch again to place the next (click-click), or pinch-drag-release (drag-draw). Magnetism snaps to endpoints, midpoints, centres and the grid; a vertical bar of the inference chips shows what it snapped to. Typing a value is replaced by the **scrub**: pinch on a value field and drag left and right to change it in grid steps; thumbs-up accepts.
3. **Extrude and other features.** Dock Extrude (or E) opens the command panel. The live preview shows the ghost; **pinch the arrow handle and drag along it** to set the distance (steps follow the grid and the displayed value snaps to round numbers); thumbs-up commits. The same drag-the-handle flow serves Fillet radius, Shell thickness and Hole depth. Operation (new body, join, cut) and direction are big radio buttons in the panel, pressed by pinch.
4. **Pick faces and edges.** Point to hover (the highlight shows what a click will pick), pinch to pick, pinch while the support hand holds a pinch to add to the selection (like Ctrl).
5. **Finish.** Thumbs-up finishes the running tool or accepts the panel; thumbs-down cancels. Undo is the palm swipe or the dock.

## Camera and view

Orbit, pan and zoom by the support hand, or by two hands, or by the mode switch with one hand. The existing assembly "explode by hand depth" and its calibration stay as they are, as a mode in the same system. Gesture mode is available in Sketch, Part, Assembly, Surface and Vehicle (today it is not in Sketch).

## Feedback and safety

- Cursor ring: grey (tracked, hovering), blue (pinched, pressed), amber with a filling ring (dwell), red flash (a gesture was refused).
- A pose label under the cursor ("point", "pinch", "fist", "thumbs-up"), and a one-line hint of the next step.
- A **gesture lock**: the hand must be engaged (open palm 7 frames) before it controls anything; losing the hand for 12 frames releases the lock and releases any pressed button (no stuck drag).
- Every press that is still down when the lock is lost, the tab loses focus, or the workspace changes is released, so no tool is left holding a button.
- The webcam image never leaves the machine and is not stored (as today: the video stays in the page and only landmarks are processed in a worker).
- A **cheat sheet** (the two tables above, as pictures of the hand skeleton) opens from the gesture panel.
- Accessibility: every gesture action also exists on the dock and the keyboard; gesture mode is opt-in and can be turned off at any time.

## Tuning (all settings, with defaults)

| Setting | Default |
|---|---|
| Dominant hand | right |
| Active zone (share of the camera frame mapped to the canvas) | 70 percent, centred |
| Cursor smoothing (One Euro: minimum cutoff, beta) | 1.2 Hz, 0.02 |
| Pinch on / off ratio | 0.68 / 0.90 |
| Click time limit | 0.35 s |
| Double-click window | 0.45 s |
| Dwell select time | 0.7 s |
| Confirm / cancel hold | 0.35 s |
| Swipe distance and speed | 18 percent of the frame, 1.4 frames-widths per second |
| Magnetism radius | 28 px (mouse default 9 px) |
| Drag dead zone before a press becomes a drag | 6 px |
| Swipe undo/redo | on |

## Out of scope for v1

Typing text (use the scrub and the dock), voice, head tracking, depth-camera hardware, and gestures that need more than one webcam. Text-heavy steps (naming a sketch, a parameter expression) still use the keyboard.

## How it is built (summary; the code contract is `apps/studio-web/src/gesture/contract.ts`)

`HandFrame` (21 landmarks per hand, from the existing MediaPipe worker) goes into a pure engine: pose classification, a hand-role resolver, a state machine with hysteresis and hold times, a One Euro cursor filter, and a two-hand manipulator. The engine outputs `GestureIntent`s. A dispatch layer turns intents into pointer events, wheel events and key events on the page and into the existing camera callbacks. A HUD, dock and cheat sheet are the visible parts. A feed hook lets a test push a scripted sequence of hand frames, so the whole path can be checked without a camera.
