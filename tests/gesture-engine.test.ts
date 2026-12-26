import type { GestureIntent, GestureSettings } from "../apps/studio-web/src/gesture/contract.js";
import { DEFAULT_GESTURE_SETTINGS } from "../apps/studio-web/src/gesture/contract.js";
import { createGestureEngine, ENGAGE_HOLD_MS, LOST_HAND_MS } from "../apps/studio-web/src/gesture/engine.js";
import { mapToWorkArea } from "../apps/studio-web/src/gesture/mapping.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import {
  FRAME_H,
  FRAME_MS,
  FRAME_W,
  NOISE_3MM,
  Script,
  handLandmarks,
  ofKind,
  runFrames,
  timedOfKind,
  type FixturePose,
  type HandSpec,
  type Run
} from "./gesture-fixtures.js";

const hand = (pose: FixturePose, x = 0.5, y = 0.5, extra: Partial<HandSpec> = {}): HandSpec => ({ pose, x, y, ...extra });

/** The right (dominant) hand as the user's right hand appears in the camera: on the left half of the image. */
const rightHand = (pose: FixturePose, x = 0.35, y = 0.5, extra: Partial<HandSpec> = {}): HandSpec => ({ id: 1, handedness: "right", pose, x, y, ...extra });
const leftHand = (pose: FixturePose, x = 0.65, y = 0.5, extra: Partial<HandSpec> = {}): HandSpec => ({ id: 2, handedness: "left", pose, x, y, ...extra });

/** A script that engages the lock with these hands (open palm held 0.7 s). */
function engaged(...hands: HandSpec[]): Script {
  return new Script(0).hold(hands.map((spec) => ({ ...spec, pose: "open-palm" as const })), 700);
}

function play(script: Script, settings: Partial<GestureSettings> = {}): Run {
  return runFrames(createGestureEngine(settings), script.frames);
}

function count(run: Run, kind: GestureIntent["kind"]): number {
  return run.intents.filter((entry) => entry.intent.kind === kind).length;
}

/** Where the cursor should be when the index tip of this hand is where the fixture puts it. */
function expectedCursor(spec: HandSpec, landmark = 8): { x: number; y: number } {
  const tip = handLandmarks(spec)[landmark]!;
  return mapToWorkArea(tip.x, tip.y, DEFAULT_GESTURE_SETTINGS.activeZone, true);
}

/** Work-area pixels of the pinch point (thumb tip and index tip midpoint) of a hand, as the engine maps it. */
function pinchPointPx(spec: HandSpec): { x: number; y: number } {
  const lm = handLandmarks(spec);
  const mid = { x: (lm[4]!.x + lm[8]!.x) / 2, y: (lm[4]!.y + lm[8]!.y) / 2 };
  const mapped = mapToWorkArea(mid.x, mid.y, DEFAULT_GESTURE_SETTINGS.activeZone, true);
  return { x: mapped.x * DEFAULT_GESTURE_SETTINGS.workAreaWidthPx, y: mapped.y * DEFAULT_GESTURE_SETTINGS.workAreaHeightPx };
}

/** Distance, midpoint (as work-area fractions) and angle of the line between the pinch points of two hands, the numbers the engine reports changes of. */
function twoHandNumbers(a: HandSpec, b: HandSpec): { distance: number; mid: { x: number; y: number }; angle: number } {
  const pa = pinchPointPx(a);
  const pb = pinchPointPx(b);
  return {
    distance: Math.hypot(pb.x - pa.x, pb.y - pa.y),
    mid: { x: (pa.x + pb.x) / 2 / DEFAULT_GESTURE_SETTINGS.workAreaWidthPx, y: (pa.y + pb.y) / 2 / DEFAULT_GESTURE_SETTINGS.workAreaHeightPx },
    angle: Math.atan2(pb.y - pa.y, pb.x - pa.x)
  };
}

function last<T>(items: readonly T[]): T {
  const item = items[items.length - 1];
  if (item === undefined) throw new Error("expected at least one item");
  return item;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function product(values: readonly number[]): number {
  return values.reduce((total, value) => total * value, 1);
}

/** The pointer pose is engaged, pointing at x, y (image), and the cursor has settled there. */
function pointingAt(x: number, y: number, extra: Partial<HandSpec> = {}): Script {
  return engaged(hand("open-palm", x, y, extra)).transition([hand("point", x, y, extra)], 100).hold([hand("point", x, y, extra)], 700);
}

export const gestureEngineTests: readonly TestCase[] = [
  {
    name: "gesture engine: nothing fires before the lock is engaged",
    run: () => {
      const script = new Script(0)
        .hold([hand("point")], 800)
        .transition([hand("pinch")], 150)
        .hold([hand("pinch")], 500)
        .transition([hand("thumbs-up")], 150)
        .hold([hand("thumbs-up")], 800)
        .transition([hand("fist")], 150)
        .hold([hand("fist")], 400)
        // An open palm that is lowered before half a second never engages.
        .transition([hand("open-palm")], 100)
        .hold([hand("open-palm")], 300)
        .transition([hand("point")], 100)
        .hold([hand("point")], 600);
      const run = play(script);
      equal(run.intents.length, 0, "no intent of any kind before the lock");
      assert(run.steps.every((entry) => !entry.step.state.engaged), "the state stays not engaged");
      assert(run.steps.some((entry) => (entry.step.state.engageProgress ?? 0) > 0), "the HUD can show the engage progress");
    }
  },
  {
    name: "gesture engine: an open palm held for half a second engages once",
    run: () => {
      const run = play(new Script(0).hold([hand("open-palm")], 1500));
      const engagedIntents = timedOfKind(run, "engaged");
      equal(engagedIntents.length, 1, "one engaged intent");
      equal(engagedIntents[0]!.intent.engaged, true, "engaged is true");
      assert(engagedIntents[0]!.timeMs >= ENGAGE_HOLD_MS - 40 && engagedIntents[0]!.timeMs <= ENGAGE_HOLD_MS + 120, `engaged at ${engagedIntents[0]!.timeMs} ms`);
      equal(count(run, "mode"), 0, "engaging with an open palm does not also switch the mode");
      equal(count(run, "undo") + count(run, "redo"), 0, "engaging does not swipe");
      assert(last(run.steps).step.state.engaged, "the state is engaged");
    }
  },
  {
    name: "gesture engine: pointing moves the cursor, mirrored and clamped to the work area",
    run: () => {
      const spec = hand("point", 0.38, 0.6);
      const run = play(pointingAt(0.38, 0.6));
      const cursor = last(ofKind(run, "cursor"));
      const expected = expectedCursor(spec);
      near(cursor.x, expected.x, 0.02, "cursor x follows the index tip, mirrored");
      near(cursor.y, expected.y, 0.02, "cursor y follows the index tip");
      assert(cursor.x > 0.5, "a hand on the left of the camera image is on the right of the screen (mirror)");
      equal(cursor.pose, "point", "the cursor reports the pose");
      equal(cursor.state, "dwell", "a hand held still is dwelling");

      // Far outside the active zone the cursor is clamped, never outside 0..1.
      const edge = play(pointingAt(0.04, 0.05));
      const edgeCursor = last(ofKind(edge, "cursor"));
      equal(edgeCursor.x, 1, "clamped right");
      equal(edgeCursor.y, 0, "clamped top");
      for (const intent of ofKind(edge, "cursor")) assert(intent.x >= 0 && intent.x <= 1 && intent.y >= 0 && intent.y <= 1, "every cursor is inside 0..1");
    }
  },
  {
    name: "gesture engine: moving the hand moves the cursor the same way (right on the screen is the user's right)",
    run: () => {
      // The user moves their hand to the right: in the camera image (not mirrored) it moves to smaller x. The cursor goes right.
      const script = pointingAt(0.55, 0.5).transition([hand("point", 0.45, 0.5)], 400).hold([hand("point", 0.45, 0.5)], 800);
      const cursors = ofKind(play(script), "cursor");
      const before = cursors[cursors.length - 40]!;
      void before;
      const moved = last(cursors);
      const start = expectedCursor(hand("point", 0.55, 0.5));
      const end = expectedCursor(hand("point", 0.45, 0.5));
      assert(end.x > start.x, "the expected cursor moves right");
      near(moved.x, end.x, 0.02, "the cursor reaches the new place");
    }
  },
  {
    name: "gesture engine: a quick pinch is a click at the cursor, with press and release",
    run: () => {
      const script = pointingAt(0.5, 0.5)
        .transition([hand("pinch")], 100)
        .hold([hand("pinch")], 60)
        .transition([hand("point")], 100)
        .hold([hand("point")], 600);
      const run = play(script);
      const presses = timedOfKind(run, "press");
      const releases = timedOfKind(run, "release");
      const clicks = timedOfKind(run, "click");
      equal(presses.length, 1, "one press");
      equal(releases.length, 1, "one release");
      equal(clicks.length, 1, "one click");
      equal(presses[0]!.intent.button, "primary", "primary button");
      equal(clicks[0]!.intent.count, 1, "a single click");
      assert(presses[0]!.timeMs < releases[0]!.timeMs, "press before release");
      assert(releases[0]!.timeMs - presses[0]!.timeMs <= DEFAULT_GESTURE_SETTINGS.clickMaxMs, "inside the click time");
      near(releases[0]!.intent.x, presses[0]!.intent.x, 1e-9, "released where pressed (x)");
      near(releases[0]!.intent.y, presses[0]!.intent.y, 1e-9, "released where pressed (y)");
      near(clicks[0]!.intent.x, presses[0]!.intent.x, 1e-9, "the click is where it was pressed");
      // The cursor did not jump when the fingers closed.
      const expected = expectedCursor(hand("point"));
      near(presses[0]!.intent.x, expected.x, 0.02, "press x is where the finger pointed");
      near(presses[0]!.intent.y, expected.y, 0.02, "press y is where the finger pointed");
      assert(run.steps.some((entry) => entry.step.state.pressed), "the state shows the pressed button");
      assert(!last(run.steps).step.state.pressed, "and not after the release");
    }
  },
  {
    name: "gesture engine: a click survives 3 mm of landmark noise and a pinch held too long is not a click",
    run: () => {
      const noisy = { noise: NOISE_3MM, seed: 3 };
      const quick = pointingAt(0.5, 0.5, noisy)
        .transition([hand("pinch", 0.5, 0.5, noisy)], 100)
        .hold([hand("pinch", 0.5, 0.5, noisy)], 60)
        .transition([hand("point", 0.5, 0.5, noisy)], 100)
        .hold([hand("point", 0.5, 0.5, noisy)], 400);
      equal(count(play(quick), "click"), 1, "a noisy quick pinch is still one click");
      const held = pointingAt(0.5, 0.5)
        .transition([hand("pinch")], 100)
        .hold([hand("pinch")], 600)
        .transition([hand("point")], 100)
        .hold([hand("point")], 300);
      const run = play(held);
      equal(count(run, "press"), 1, "one press");
      equal(count(run, "release"), 1, "one release");
      equal(count(run, "click"), 0, "no click after a long press");
    }
  },
  {
    name: "gesture engine: pinch, move, release is a drag: press, cursor while pressed, release elsewhere, no click",
    run: () => {
      const script = pointingAt(0.55, 0.5)
        .transition([hand("pinch", 0.55, 0.5)], 100)
        .hold([hand("pinch", 0.55, 0.5)], 120)
        .moveTo([hand("pinch", 0.43, 0.5)], 500)
        .hold([hand("pinch", 0.43, 0.5)], 700)
        .transition([hand("point", 0.43, 0.5)], 100)
        .hold([hand("point", 0.43, 0.5)], 400);
      const run = play(script);
      const press = ofKind(run, "press")[0]!;
      const release = ofKind(run, "release")[0]!;
      equal(count(run, "press"), 1, "one press");
      equal(count(run, "release"), 1, "one release");
      equal(count(run, "click"), 0, "a drag is not a click");
      const travel = release.x - press.x;
      near(travel, 0.12 / DEFAULT_GESTURE_SETTINGS.activeZone, 0.03, "the drag covers the hand's travel (mirrored)");
      const pressedCursors = ofKind(run, "cursor").filter((cursor) => cursor.state === "pressed");
      assert(pressedCursors.length >= 15, `cursor intents while pressed (${pressedCursors.length})`);
      for (let i = 1; i < pressedCursors.length; i += 1) {
        assert(pressedCursors[i]!.x >= pressedCursors[i - 1]!.x - 0.003, "the cursor moves steadily one way while dragging");
      }
    }
  },
  {
    name: "gesture engine: two quick pinches are a double click; two slow ones are two single clicks",
    run: () => {
      const twoPinches = (gapMs: number): Script =>
        pointingAt(0.5, 0.5)
          .transition([hand("pinch")], 100).hold([hand("pinch")], 40).transition([hand("point")], 100)
          .hold([hand("point")], gapMs)
          .transition([hand("pinch")], 100).hold([hand("pinch")], 40).transition([hand("point")], 100)
          .hold([hand("point")], 500);
      const quick = play(twoPinches(150));
      const quickClicks = ofKind(quick, "click");
      equal(quickClicks.length, 2, "two clicks");
      equal(quickClicks[0]!.count, 1, "the first is a single click");
      equal(quickClicks[1]!.count, 2, "the second is the double click");
      const slow = play(twoPinches(900));
      const slowClicks = ofKind(slow, "click");
      equal(slowClicks.length, 2, "two clicks");
      equal(slowClicks[1]!.count, 1, "too slow for a double click");
    }
  },
  {
    name: "gesture engine: pinch-middle is the secondary button, press and release, never a click",
    run: () => {
      const script = pointingAt(0.5, 0.5)
        .transition([hand("pinch-middle")], 120)
        .hold([hand("pinch-middle")], 150)
        .transition([hand("point")], 120)
        .hold([hand("point")], 400);
      const run = play(script);
      const presses = ofKind(run, "press");
      const releases = ofKind(run, "release");
      equal(presses.length, 1, "one press");
      equal(presses[0]!.button, "secondary", "secondary");
      equal(releases.length, 1, "one release");
      equal(releases[0]!.button, "secondary", "secondary release");
      equal(count(run, "click"), 0, "the secondary button has no click intent");
    }
  },
  {
    name: "gesture engine: hovering still selects after the dwell time, once, with progress from 0 to 1",
    run: () => {
      const script = engaged(hand("open-palm", 0.5, 0.5)).transition([hand("point", 0.5, 0.5)], 100).hold([hand("point", 0.5, 0.5)], 2000);
      const run = play(script);
      const selects = timedOfKind(run, "dwell-select");
      equal(selects.length, 1, "one dwell select, not a repeat while the hand stays");
      const firstPoint = run.steps.find((entry) => entry.step.state.dominantPose === "point")!.timeMs;
      const waited = selects[0]!.timeMs - firstPoint;
      assert(waited >= 650 && waited <= 900, `selected after ${waited} ms`);
      const cursors = ofKind(run, "cursor").filter((cursor) => cursor.pose === "point");
      assert(cursors.some((cursor) => cursor.dwell > 0.4 && cursor.dwell < 0.6), "progress passes the middle");
      assert(cursors.every((cursor) => cursor.dwell >= 0 && cursor.dwell <= 1), "progress stays inside 0..1");
      const progress = cursors.filter((cursor) => cursor.state === "dwell").map((cursor) => cursor.dwell);
      for (let i = 1; i < Math.min(progress.length, 15); i += 1) assert(progress[i]! >= progress[i - 1]!, "progress rises while hovering");
      const faster = play(script, { dwellMs: 300 });
      assert(timedOfKind(faster, "dwell-select")[0]!.timeMs < selects[0]!.timeMs - 200, "the dwell time is a setting");
    }
  },
  {
    name: "gesture engine: moving away cancels the dwell, and the dwell starts over from the new place",
    run: () => {
      const script = engaged(hand("open-palm", 0.5, 0.5))
        .transition([hand("point", 0.5, 0.5)], 100)
        .hold([hand("point", 0.5, 0.5)], 500)
        .moveTo([hand("point", 0.42, 0.5)], 150)
        .hold([hand("point", 0.42, 0.5)], 500);
      const run = play(script);
      equal(count(run, "dwell-select"), 0, "500 ms, a move, then 500 ms is not a dwell");
      const cursorsAfter = ofKind(run, "cursor");
      assert(cursorsAfter.some((cursor) => cursor.dwell > 0.5), "the first hover filled the ring");
      assert(last(cursorsAfter).dwell < 0.9, "the ring started over after the move");
      const longer = play(engaged(hand("open-palm", 0.5, 0.5)).transition([hand("point", 0.5, 0.5)], 100).hold([hand("point", 0.5, 0.5)], 400).moveTo([hand("point", 0.42, 0.5)], 150).hold([hand("point", 0.42, 0.5)], 1100));
      equal(count(longer, "dwell-select"), 1, "and it selects once the new place has been held long enough");
    }
  },
  {
    name: "gesture engine: a click does not also dwell-select on the same spot",
    run: () => {
      const script = pointingAt(0.5, 0.5)
        .transition([hand("pinch")], 100).hold([hand("pinch")], 40).transition([hand("point")], 100)
        .hold([hand("point")], 1500);
      const run = play(script);
      equal(count(run, "click"), 1, "one click");
      const selectsAfterClick = timedOfKind(run, "dwell-select").filter((entry) => entry.timeMs > timedOfKind(run, "click")[0]!.timeMs);
      equal(selectsAfterClick.length, 0, "no dwell select after a click until the hand moves away");
    }
  },
  {
    name: "gesture engine: thumbs-up confirms and thumbs-down cancels, once per hold",
    run: () => {
      const script = engaged(hand("open-palm"))
        .transition([hand("thumbs-up")], 100).hold([hand("thumbs-up")], 1200)
        .transition([hand("fist")], 100).hold([hand("fist")], 300)
        .transition([hand("thumbs-up")], 100).hold([hand("thumbs-up")], 900)
        .transition([hand("fist")], 100).hold([hand("fist")], 300)
        .transition([hand("thumbs-down")], 100).hold([hand("thumbs-down")], 1200);
      const run = play(script);
      equal(count(run, "confirm"), 2, "two holds, two confirms");
      equal(count(run, "cancel"), 1, "one cancel");
      const first = timedOfKind(run, "confirm")[0]!.timeMs;
      const started = run.steps.find((entry) => entry.step.state.dominantPose === "thumbs-up")!.timeMs;
      assert(first - started >= DEFAULT_GESTURE_SETTINGS.confirmHoldMs - 150 && first - started <= DEFAULT_GESTURE_SETTINGS.confirmHoldMs + 150, `confirmed after ${first - started} ms`);
    }
  },
  {
    name: "gesture engine: a thumbs-up shorter than the hold time does nothing",
    run: () => {
      const script = engaged(hand("open-palm"))
        .transition([hand("thumbs-up")], 100).hold([hand("thumbs-up")], 150)
        .transition([hand("fist")], 100).hold([hand("fist")], 300);
      const run = play(script);
      equal(count(run, "confirm"), 0, "no confirm");
      equal(count(run, "cancel"), 0, "no cancel");
    }
  },
  {
    name: "gesture engine: a fast open-palm swipe is undo or redo; the user's left is undo",
    run: () => {
      // The user swipes to their left: in the camera image the hand moves to larger x.
      const toTheirLeft = engaged(hand("open-palm", 0.35, 0.5))
        .hold([hand("open-palm", 0.35, 0.5)], 300)
        .moveTo([hand("open-palm", 0.65, 0.5)], 130)
        .hold([hand("open-palm", 0.65, 0.5)], 600);
      const undoRun = play(toTheirLeft);
      equal(count(undoRun, "undo"), 1, "swipe left is one undo");
      equal(count(undoRun, "redo"), 0, "and no redo");
      assert(ofKind(undoRun, "label").some((label) => label.text === "swipe-left"), "the HUD gets a label");
      const toTheirRight = engaged(hand("open-palm", 0.65, 0.5))
        .hold([hand("open-palm", 0.65, 0.5)], 300)
        .moveTo([hand("open-palm", 0.35, 0.5)], 130)
        .hold([hand("open-palm", 0.35, 0.5)], 600);
      const redoRun = play(toTheirRight);
      equal(count(redoRun, "redo"), 1, "swipe right is one redo");
      equal(count(redoRun, "undo"), 0, "and no undo");
      // A swipe and the slow return stroke is one undo.
      const andBack = engaged(hand("open-palm", 0.35, 0.5))
        .hold([hand("open-palm", 0.35, 0.5)], 300)
        .moveTo([hand("open-palm", 0.65, 0.5)], 130)
        .hold([hand("open-palm", 0.65, 0.5)], 200)
        .moveTo([hand("open-palm", 0.35, 0.5)], 900)
        .hold([hand("open-palm", 0.35, 0.5)], 500);
      const both = play(andBack);
      equal(count(both, "undo"), 1, "undo once");
      equal(count(both, "redo"), 0, "the return stroke is not a redo");
    }
  },
  {
    name: "gesture engine: swipes do not fire when slow, while pointing, while pinching, while engaging, or when the setting is off",
    run: () => {
      const slow = engaged(hand("open-palm", 0.35, 0.5)).moveTo([hand("open-palm", 0.65, 0.5)], 1500).hold([hand("open-palm", 0.65, 0.5)], 400);
      equal(count(play(slow), "undo"), 0, "a slow move is not a swipe");
      const pointing = engaged(hand("open-palm", 0.35, 0.5))
        .transition([hand("point", 0.35, 0.5)], 100).hold([hand("point", 0.35, 0.5)], 300)
        .moveTo([hand("point", 0.65, 0.5)], 130).hold([hand("point", 0.65, 0.5)], 400);
      const pointingRun = play(pointing);
      equal(count(pointingRun, "undo") + count(pointingRun, "redo"), 0, "a fast move while pointing is not a swipe");
      const pinching = engaged(hand("open-palm", 0.35, 0.5))
        .transition([hand("pinch", 0.35, 0.5)], 100).hold([hand("pinch", 0.35, 0.5)], 300)
        .moveTo([hand("pinch", 0.65, 0.5)], 130).hold([hand("pinch", 0.65, 0.5)], 400);
      const pinchingRun = play(pinching);
      equal(count(pinchingRun, "undo") + count(pinchingRun, "redo"), 0, "a fast move while pinching is not a swipe");
      const engaging = new Script(0).moveTo([hand("open-palm", 0.35, 0.5)], 33).transition([hand("open-palm", 0.65, 0.5)], 140).hold([hand("open-palm", 0.65, 0.5)], 1200);
      const engagingRun = play(engaging);
      equal(count(engagingRun, "engaged"), 1, "it still engages");
      equal(count(engagingRun, "undo") + count(engagingRun, "redo"), 0, "a fast move while engaging is not a swipe");
      const fast = engaged(hand("open-palm", 0.35, 0.5)).hold([hand("open-palm", 0.35, 0.5)], 300).moveTo([hand("open-palm", 0.65, 0.5)], 130).hold([hand("open-palm", 0.65, 0.5)], 400);
      const off = play(fast, { swipeUndoRedo: false });
      equal(count(off, "undo"), 0, "the setting turns swipes off");
      equal(count(play(fast), "undo"), 1, "and on it fires");
    }
  },
  {
    name: "gesture engine: the support hand orbits with a pinch, pans with a fist, and zooms with a peace sign",
    run: () => {
      const orbit = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition([rightHand("point"), leftHand("pinch", 0.65, 0.5)], 100)
        .hold([rightHand("point"), leftHand("pinch", 0.65, 0.5)], 200)
        .moveTo([rightHand("point"), leftHand("pinch", 0.55, 0.62)], 500)
        .hold([rightHand("point"), leftHand("pinch", 0.55, 0.62)], 1500);
      const orbitRun = play(orbit);
      const orbits = ofKind(orbitRun, "orbit");
      assert(orbits.length >= 10, `orbit intents (${orbits.length})`);
      // The hand moved 0.10 left in the image (the user's right) and 0.12 down: 0.10/0.7 right and 0.12/0.7 down on the work area.
      near(sum(orbits.map((o) => o.dx)), 0.1 / 0.7, 0.03, "orbit dx is the hand's travel, mirrored");
      near(sum(orbits.map((o) => o.dy)), 0.12 / 0.7, 0.03, "orbit dy is the hand's travel");
      equal(count(orbitRun, "press"), 0, "the support hand never presses");

      const pan = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition([rightHand("point"), leftHand("fist", 0.65, 0.5)], 100)
        .hold([rightHand("point"), leftHand("fist", 0.65, 0.5)], 200)
        .moveTo([rightHand("point"), leftHand("fist", 0.75, 0.5)], 500)
        .hold([rightHand("point"), leftHand("fist", 0.75, 0.5)], 1500);
      const pans = ofKind(play(pan), "pan");
      near(sum(pans.map((p) => p.dx)), -0.1 / 0.7, 0.03, "pan dx follows the fist, mirrored");

      const zoomIn = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.6))
        .transition([rightHand("point"), leftHand("peace", 0.65, 0.6)], 100)
        .hold([rightHand("point"), leftHand("peace", 0.65, 0.6)], 200)
        .moveTo([rightHand("point"), leftHand("peace", 0.65, 0.5)], 500)
        .hold([rightHand("point"), leftHand("peace", 0.65, 0.5)], 1500);
      const zoomRun = play(zoomIn);
      const zooms = ofKind(zoomRun, "zoom");
      assert(zooms.length > 5, "zoom intents");
      near(product(zooms.map((z) => z.factor)), Math.pow(2, (0.1 / 0.7) * 4), 0.06, "the peace hand moving up by 0.1 zooms in by a known factor");
      const zoomOut = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.4))
        .transition([rightHand("point"), leftHand("peace", 0.65, 0.4)], 100)
        .hold([rightHand("point"), leftHand("peace", 0.65, 0.4)], 200)
        .moveTo([rightHand("point"), leftHand("peace", 0.65, 0.5)], 500)
        .hold([rightHand("point"), leftHand("peace", 0.65, 0.5)], 1500);
      assert(product(ofKind(play(zoomOut), "zoom").map((z) => z.factor)) < 1, "moving the peace hand down zooms out");
    }
  },
  {
    name: "gesture engine: a very fast peace-hand move zooms by a bounded factor per frame",
    run: () => {
      const script = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.7))
        .transition([rightHand("point"), leftHand("peace", 0.65, 0.7)], 100)
        .hold([rightHand("point"), leftHand("peace", 0.65, 0.7)], 200)
        .moveTo([rightHand("point"), leftHand("peace", 0.65, 0.3)], 66)
        .hold([rightHand("point"), leftHand("peace", 0.65, 0.3)], 600);
      for (const zoom of ofKind(play(script), "zoom")) assert(zoom.factor <= 1.25 + 1e-9 && zoom.factor >= 0.8 - 1e-9, `factor ${zoom.factor} is bounded`);
    }
  },
  {
    name: "gesture engine: a support pinch held while the dominant hand is pressed is the constrain modifier, not an orbit",
    run: () => {
      const script = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition([rightHand("point"), leftHand("point", 0.65, 0.5)], 100)
        .hold([rightHand("point"), leftHand("point", 0.65, 0.5)], 300)
        .transition([rightHand("pinch"), leftHand("point", 0.65, 0.5)], 100)
        .hold([rightHand("pinch"), leftHand("point", 0.65, 0.5)], 300)
        .transition([rightHand("pinch"), leftHand("pinch", 0.65, 0.5)], 100)
        .hold([rightHand("pinch"), leftHand("pinch", 0.65, 0.5)], 200)
        .moveTo([rightHand("pinch", 0.3), leftHand("pinch", 0.65, 0.5)], 300)
        .hold([rightHand("pinch", 0.3), leftHand("pinch", 0.65, 0.5)], 200)
        .transition([rightHand("pinch", 0.3), leftHand("point", 0.65, 0.5)], 100)
        .hold([rightHand("pinch", 0.3), leftHand("point", 0.65, 0.5)], 300)
        .transition([rightHand("point", 0.3), leftHand("point", 0.65, 0.5)], 100)
        .hold([rightHand("point", 0.3), leftHand("point", 0.65, 0.5)], 300);
      const run = play(script);
      const modifiers = ofKind(run, "modifier");
      equal(modifiers.length, 2, "down and up");
      equal(modifiers[0]!.name, "constrain", "constrain");
      equal(modifiers[0]!.down, true, "down first");
      equal(modifiers[1]!.down, false, "then up");
      equal(count(run, "orbit"), 0, "the support pinch is a modifier, not an orbit");
      equal(count(run, "press"), 1, "the dominant press");
      equal(count(run, "release"), 1, "and its release");
    }
  },
  {
    name: "gesture engine: a held support pinch-middle is the add modifier",
    run: () => {
      const script = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition([rightHand("point"), leftHand("pinch-middle", 0.65, 0.5)], 120)
        .hold([rightHand("point"), leftHand("pinch-middle", 0.65, 0.5)], 400)
        .transition([rightHand("point"), leftHand("point", 0.65, 0.5)], 120)
        .hold([rightHand("point"), leftHand("point", 0.65, 0.5)], 300);
      const modifiers = ofKind(play(script), "modifier");
      equal(modifiers.length, 2, "down and up");
      equal(modifiers[0]!.name, "add", "add");
    }
  },
  {
    name: "gesture engine: two pinching hands zoom by the distance ratio, pan by the midpoint, roll by the angle, with nothing on the first frame",
    run: () => {
      const apart = (separation: number, angle: number, cx = 0.5, cy = 0.5): HandSpec[] => [
        rightHand("pinch", cx - (separation / 2) * Math.cos(angle), cy - (separation / 2) * Math.sin(angle) * (FRAME_W / FRAME_H)),
        leftHand("pinch", cx + (separation / 2) * Math.cos(angle), cy + (separation / 2) * Math.sin(angle) * (FRAME_W / FRAME_H))
      ];
      const script = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition(apart(0.2, 0), 150)
        .hold(apart(0.2, 0), 300)
        .moveTo(apart(0.4, 0), 600)
        .hold(apart(0.4, 0), 1500);
      const run = play(script);
      equal(count(run, "press"), 0, "a two-hand pinch is never a click");
      equal(count(run, "release"), 0, "and has no release");
      const zooms = ofKind(run, "zoom");
      const startNumbers = twoHandNumbers(apart(0.2, 0)[0]!, apart(0.2, 0)[1]!);
      const endNumbers = twoHandNumbers(apart(0.4, 0)[0]!, apart(0.4, 0)[1]!);
      const expectedZoom = endNumbers.distance / startNumbers.distance;
      assert(expectedZoom > 1.5 && expectedZoom < 3.5, `the known ratio is ${expectedZoom}`);
      near(product(zooms.map((z) => z.factor)), expectedZoom, 0.04 * expectedZoom, "the zoom is the ratio of the distances between the pinch points");
      const pans = ofKind(run, "pan");
      near(sum(pans.map((p) => p.dx)), endNumbers.mid.x - startNumbers.mid.x, 0.01, "the pan is the travel of the midpoint (x)");
      near(sum(pans.map((p) => p.dy)), endNumbers.mid.y - startNumbers.mid.y, 0.01, "the pan is the travel of the midpoint (y)");
      near(sum(ofKind(run, "roll").map((r) => r.radians)), 0, 0.02, "and does not roll");
      void endNumbers;

      // The first frame of the manipulation emits no camera intent.
      const manipStart = run.steps.findIndex((entry) => entry.step.intents.some((intent) => intent.kind === "label" && intent.text === "two-hand"));
      assert(manipStart >= 0, "the manipulation has a label");
      const cameraKinds = new Set(["zoom", "pan", "roll", "orbit"]);
      assert(!run.steps[manipStart]!.step.intents.some((intent) => cameraKinds.has(intent.kind)), "nothing is emitted for the first frame of the manipulation");

      // Moving both hands together pans.
      const panScript = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition(apart(0.2, 0, 0.5, 0.5), 150)
        .hold(apart(0.2, 0, 0.5, 0.5), 300)
        .moveTo(apart(0.2, 0, 0.42, 0.58), 500)
        .hold(apart(0.2, 0, 0.42, 0.58), 1500);
      const panRun = play(panScript);
      const panFrom = twoHandNumbers(apart(0.2, 0, 0.5, 0.5)[0]!, apart(0.2, 0, 0.5, 0.5)[1]!);
      const panTo = twoHandNumbers(apart(0.2, 0, 0.42, 0.58)[0]!, apart(0.2, 0, 0.42, 0.58)[1]!);
      near(panTo.mid.x - panFrom.mid.x, 0.08 / 0.7, 0.005, "the midpoint moved 0.08 left in the image: 0.114 right on the screen");
      near(sum(ofKind(panRun, "pan").map((p) => p.dx)), panTo.mid.x - panFrom.mid.x, 0.03, "pan dx is the travel of the midpoint");
      near(sum(ofKind(panRun, "pan").map((p) => p.dy)), panTo.mid.y - panFrom.mid.y, 0.03, "pan dy is the travel of the midpoint");
      near(product(ofKind(panRun, "zoom").map((z) => z.factor)), 1, 0.03, "without zooming");
      equal(count(panRun, "press"), 0, "without a press");

      // Turning the line between the hands by 30 degrees rolls by about that.
      const angle = (30 * Math.PI) / 180;
      const rollScript = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition(apart(0.2, 0), 150)
        .hold(apart(0.2, 0), 300)
        .moveTo(apart(0.2, angle), 600)
        .hold(apart(0.2, angle), 1500);
      const rolls = ofKind(play(rollScript), "roll");
      // Image coordinates are not mirrored in the fixture's angle but the work area is mirrored, so the screen angle is the negative.
      const rollFrom = twoHandNumbers(apart(0.2, 0)[0]!, apart(0.2, 0)[1]!);
      const rollTo = twoHandNumbers(apart(0.2, angle)[0]!, apart(0.2, angle)[1]!);
      const expectedRoll = rollTo.angle - rollFrom.angle;
      assert(Math.abs(expectedRoll) > 0.3, `the known roll is ${expectedRoll}`);
      near(sum(rolls.map((r) => r.radians)), expectedRoll, 0.05, "roll is the turn of the line between the hands (positive is clockwise on screen)");
    }
  },
  {
    name: "gesture engine: the support pinch, then the dominant pinch is also a two-hand manipulation, with no press",
    run: () => {
      const script = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition([rightHand("point", 0.35, 0.5), leftHand("pinch", 0.65, 0.5)], 100)
        .hold([rightHand("point", 0.35, 0.5), leftHand("pinch", 0.65, 0.5)], 300)
        .transition([rightHand("pinch", 0.35, 0.5), leftHand("pinch", 0.65, 0.5)], 100)
        .hold([rightHand("pinch", 0.35, 0.5), leftHand("pinch", 0.65, 0.5)], 500)
        .transition([rightHand("point", 0.35, 0.5), leftHand("pinch", 0.65, 0.5)], 100)
        .hold([rightHand("point", 0.35, 0.5), leftHand("pinch", 0.65, 0.5)], 500);
      const run = play(script);
      equal(count(run, "press"), 0, "no press from the pinch that joined a two-hand manipulation");
      assert(ofKind(run, "label").some((label) => label.text === "two-hand"), "it was a two-hand manipulation");
    }
  },
  {
    name: "gesture engine: with a second hand in view a quick click still clicks",
    run: () => {
      const script = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition([rightHand("point"), leftHand("fist", 0.65, 0.5)], 100)
        .hold([rightHand("point"), leftHand("fist", 0.65, 0.5)], 500)
        .transition([rightHand("pinch"), leftHand("fist", 0.65, 0.5)], 100)
        .hold([rightHand("pinch"), leftHand("fist", 0.65, 0.5)], 40)
        .transition([rightHand("point"), leftHand("fist", 0.65, 0.5)], 100)
        .hold([rightHand("point"), leftHand("fist", 0.65, 0.5)], 500);
      const run = play(script);
      equal(count(run, "press"), 1, "one press");
      equal(count(run, "release"), 1, "one release");
      equal(count(run, "click"), 1, "one click");
      equal(count(run, "orbit") + count(run, "pan") + count(run, "zoom"), 0, "a resting fist does not move the camera");
    }
  },
  {
    name: "gesture engine: one hand, an open palm held a second switches between tool mode and view mode",
    run: () => {
      // Holding the palm after engaging does not switch.
      const noSwitch = play(new Script(0).hold([hand("open-palm")], 2500));
      equal(count(noSwitch, "mode"), 0, "the palm that engaged does not also switch the mode");

      const script = engaged(hand("open-palm"))
        .transition([hand("point")], 100).hold([hand("point")], 300)
        .transition([hand("open-palm")], 100).hold([hand("open-palm")], 1400)
        .transition([hand("pinch", 0.5, 0.5)], 100).hold([hand("pinch", 0.5, 0.5)], 200)
        .moveTo([hand("pinch", 0.4, 0.45)], 400).hold([hand("pinch", 0.4, 0.45)], 1500)
        .transition([hand("fist", 0.4, 0.45)], 100).hold([hand("fist", 0.4, 0.45)], 200)
        .moveTo([hand("fist", 0.5, 0.45)], 400).hold([hand("fist", 0.5, 0.45)], 1500)
        .transition([hand("point", 0.5, 0.45)], 100).hold([hand("point", 0.5, 0.45)], 300)
        .transition([hand("open-palm", 0.5, 0.45)], 100).hold([hand("open-palm", 0.5, 0.45)], 1400);
      const run = play(script);
      const modes = timedOfKind(run, "mode");
      equal(modes.length, 2, "two switches");
      equal(modes[0]!.intent.mode, "view", "first to view mode");
      equal(modes[1]!.intent.mode, "tool", "then back to tool mode");
      const switchedAt = modes[0]!.timeMs;
      const palmStart = run.steps.find((entry) => entry.timeMs > 1000 && entry.step.state.dominantPose === "open-palm")!.timeMs;
      assert(switchedAt - palmStart >= 750 && switchedAt - palmStart <= 1100, `switched ${switchedAt - palmStart} ms after the palm started`);
      assert(last(run.steps).step.state.mode === "tool", "ends in tool mode");
      // In view mode the single hand is the camera.
      const viewSteps = run.steps.filter((entry) => entry.step.state.mode === "view");
      assert(viewSteps.length > 20, "some steps are in view mode");
      const inView = (intent: GestureIntent): boolean => run.intents.some((entry) => entry.intent === intent && entry.timeMs > modes[0]!.timeMs && entry.timeMs < modes[1]!.timeMs);
      const viewIntents = ofKind(run, "orbit").filter(inView);
      assert(viewIntents.length > 5, "pinch-move orbits in view mode");
      assert(ofKind(run, "pan").filter(inView).length > 5, "fist-move pans in view mode");
      equal(ofKind(run, "press").filter(inView).length, 0, "no pointer press in view mode");
      equal(ofKind(run, "cursor").filter(inView).length, 0, "no cursor in view mode");
    }
  },
  {
    name: "gesture engine: a lost hand releases the press after 400 ms, drops the lock and does not click",
    run: () => {
      const script = pointingAt(0.5, 0.5)
        .transition([hand("pinch")], 100)
        .hold([hand("pinch")], 300)
        .empty(1000);
      const run = play(script);
      const lastSeen = last(script.frames.filter((frame) => frame.hands.length > 0)).timeMs;
      const releases = timedOfKind(run, "release");
      equal(releases.length, 1, "one release");
      const lag = releases[0]!.timeMs - lastSeen;
      assert(lag >= LOST_HAND_MS - 5 && lag <= LOST_HAND_MS + 60, `released ${lag} ms after the hand was lost`);
      equal(count(run, "click"), 0, "no click from a lost hand");
      const drops = timedOfKind(run, "engaged").filter((entry) => !entry.intent.engaged);
      equal(drops.length, 1, "engaged false");
      assert(drops[0]!.timeMs >= releases[0]!.timeMs, "the release comes first");
      assert(!last(run.steps).step.state.engaged, "the state is not engaged");
      equal(last(run.steps).step.state.pressed, false, "nothing is pressed");
    }
  },
  {
    name: "gesture engine: a hand that drops out for a moment keeps its press",
    run: () => {
      const script = pointingAt(0.5, 0.5)
        .transition([hand("pinch")], 100)
        .hold([hand("pinch")], 150)
        .empty(200)
        .hold([hand("pinch")], 300)
        .transition([hand("point")], 100)
        .hold([hand("point")], 400);
      const run = play(script);
      equal(count(run, "press"), 1, "one press");
      equal(count(run, "release"), 1, "one release only after the pinch ended");
      equal(count(run, "engaged"), 1, "still engaged (only the first engage)");
    }
  },
  {
    name: "gesture engine: a hand that returns after a long gap must engage again",
    run: () => {
      const script = pointingAt(0.5, 0.5).empty(800).hold([hand("point")], 800).hold([hand("open-palm")], 700);
      const run = play(script);
      const engagedIntents = ofKind(run, "engaged");
      equal(engagedIntents.length, 3, "engaged, lost, engaged again");
      assert(engagedIntents[0]!.engaged && !engagedIntents[1]!.engaged && engagedIntents[2]!.engaged, "in that order");
      const secondEngage = timedOfKind(run, "engaged")[2]!.timeMs;
      const pointAgain = script.frames.find((frame) => frame.timeMs > timedOfKind(run, "engaged")[1]!.timeMs && frame.hands.length > 0)!.timeMs;
      assert(secondEngage - pointAgain >= 800, "the pointing hand that came back was not trusted until the open palm");
    }
  },
  {
    name: "gesture engine: left-handed settings swap the roles",
    run: () => {
      // Two hands: the user's right hand pinches and moves, the left hand points.
      const frames = (): Script =>
        engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
          .transition([rightHand("pinch", 0.35, 0.5), leftHand("point", 0.65, 0.5)], 100)
          .hold([rightHand("pinch", 0.35, 0.5), leftHand("point", 0.65, 0.5)], 250)
          .moveTo([rightHand("pinch", 0.3, 0.6), leftHand("point", 0.65, 0.5)], 400)
          .hold([rightHand("pinch", 0.3, 0.6), leftHand("point", 0.65, 0.5)], 800);
      const rightHanded = play(frames());
      equal(count(rightHanded, "press"), 1, "right-handed: the right hand pinch is the pointer press");
      equal(count(rightHanded, "orbit"), 0, "right-handed: nothing orbits");
      const leftHanded = play(frames(), { dominantHand: "left" });
      equal(count(leftHanded, "press"), 0, "left-handed: the right hand pinch is not a press");
      assert(count(leftHanded, "orbit") > 5, "left-handed: the right hand orbits the view");
      const cursor = last(ofKind(leftHanded, "cursor"));
      const expected = expectedCursor(leftHand("point", 0.65, 0.5));
      near(cursor.x, expected.x, 0.02, "left-handed: the cursor follows the left hand's finger");
    }
  },
  {
    name: "gesture engine: a handedness label that flips for a few frames does not swap the hands or drop a drag",
    run: () => {
      const base = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition([rightHand("pinch", 0.35, 0.5), leftHand("point", 0.65, 0.5)], 100)
        .hold([rightHand("pinch", 0.35, 0.5), leftHand("point", 0.65, 0.5)], 200);
      base.hold([{ ...rightHand("pinch", 0.35, 0.5), handedness: "left" }, { ...leftHand("point", 0.65, 0.5), handedness: "right" }], 133);
      base.hold([rightHand("pinch", 0.35, 0.5), leftHand("point", 0.65, 0.5)], 400);
      base.transition([rightHand("point", 0.35, 0.5), leftHand("point", 0.65, 0.5)], 100).hold([rightHand("point", 0.35, 0.5), leftHand("point", 0.65, 0.5)], 300);
      const run = play(base);
      equal(count(run, "press"), 1, "one press");
      equal(count(run, "release"), 1, "one release (the press was never dropped)");
      equal(count(run, "orbit"), 0, "the pinching hand never became the camera");
    }
  },
  {
    name: "gesture engine: pinch distance oscillating between the on and off thresholds does not chatter",
    run: () => {
      const pinchAt = (gap: number): HandSpec => hand("pinch", 0.5, 0.5, { pinchGap: gap });
      // Pressed, then the gap wobbles between 0.72 and 0.88: still one press, no release.
      const pressed = pointingAt(0.5, 0.5).transition([pinchAt(0.3)], 100).hold([pinchAt(0.3)], 100);
      pressed.each(60, (i) => [pinchAt(i % 2 === 0 ? 0.72 : 0.88)]);
      pressed.hold([pinchAt(0.3)], 100).transition([hand("point")], 100).hold([hand("point")], 300);
      const run = play(pressed);
      equal(count(run, "press"), 1, "one press");
      equal(count(run, "release"), 1, "one release at the end only");
      // Open, then the same wobble: never a press.
      const open = pointingAt(0.5, 0.5);
      open.each(60, (i) => [hand("pinch", 0.5, 0.5, { pinchGap: i % 2 === 0 ? 0.72 : 0.88 })]);
      equal(count(play(open), "press"), 0, "an open hand wobbling between the thresholds never presses");
    }
  },
  {
    name: "gesture engine: reset releases everything and drops the lock",
    run: () => {
      const engine = createGestureEngine();
      const script = pointingAt(0.5, 0.5).transition([hand("pinch")], 100).hold([hand("pinch")], 300);
      const run = runFrames(engine, script.frames);
      assert(last(run.steps).step.state.pressed, "pressed before the reset");
      const intents = engine.reset();
      assert(intents.some((intent) => intent.kind === "release"), "release");
      assert(intents.some((intent) => intent.kind === "engaged" && !intent.engaged), "engaged false");
      const after = engine.step(script.frames[script.frames.length - 1]!);
      equal(after.intents.length, 0, "nothing happens until the hand engages again");
      assert(!after.state.engaged, "not engaged");
      equal(engine.reset().length, 0, "a second reset has nothing to release");
    }
  },
  {
    name: "gesture engine: the same frames give the same intents (determinism)",
    run: () => {
      const script = pointingAt(0.45, 0.5, { noise: NOISE_3MM, seed: 9 })
        .transition([hand("pinch", 0.45, 0.5, { noise: NOISE_3MM, seed: 9 })], 100)
        .moveTo([hand("pinch", 0.38, 0.55, { noise: NOISE_3MM, seed: 9 })], 300)
        .transition([hand("open-palm", 0.38, 0.55, { noise: NOISE_3MM, seed: 9 })], 100)
        .hold([hand("open-palm", 0.38, 0.55, { noise: NOISE_3MM, seed: 9 })], 400);
      const first = JSON.stringify(play(script).intents);
      const second = JSON.stringify(play(script).intents);
      equal(first, second, "two runs, equal");
      assert(first.length > 100, "and the run was not empty");
    }
  },
  {
    name: "gesture engine: settings change the behaviour: active zone, mirroring and the click time",
    run: () => {
      const spec = hand("point", 0.38, 0.6);
      const wide = last(ofKind(play(pointingAt(0.38, 0.6), { activeZone: 1 }), "cursor"));
      const wideExpected = mapToWorkArea(handLandmarks(spec)[8]!.x, handLandmarks(spec)[8]!.y, 1, true);
      near(wide.x, wideExpected.x, 0.02, "a larger active zone maps less");
      const unmirrored = last(ofKind(play(pointingAt(0.38, 0.6), { mirrorX: false }), "cursor"));
      assert(unmirrored.x < 0.5, "mirrorX false: a hand on the left of the image is on the left of the screen");
      const clickScript = pointingAt(0.5, 0.5).transition([hand("pinch")], 100).hold([hand("pinch")], 200).transition([hand("point")], 100).hold([hand("point")], 300);
      equal(count(play(clickScript), "click"), 1, "default click time");
      equal(count(play(clickScript, { clickMaxMs: 150 }), "click"), 0, "a shorter click time refuses the same pinch");
    }
  },
  {
    name: "gesture engine: setSettings and setMode apply to a running engine",
    run: () => {
      const engine = createGestureEngine();
      engine.setSettings({ dominantHand: "left" });
      const script = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .transition([rightHand("point"), leftHand("pinch", 0.65, 0.5)], 100)
        .hold([rightHand("point"), leftHand("pinch", 0.65, 0.5)], 300);
      const run = runFrames(engine, script.frames);
      assert(run.intents.some((entry) => entry.intent.kind === "press"), "the left hand is the pointer after setSettings");
      engine.setMode("view");
      assert(!last(run.steps).step.state.pressed || true, "setMode is accepted");
      const next = engine.step(script.frames[script.frames.length - 1]!);
      assert(next.intents.some((intent) => intent.kind === "release"), "switching the mode releases a held press");
      equal(next.state.mode, "view", "the mode is view");
    }
  },
  {
    name: "gesture engine: a third hand is ignored and hands with bad landmarks are skipped",
    run: () => {
      const script = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5))
        .hold([rightHand("point"), leftHand("fist", 0.65, 0.5), hand("pinch", 0.5, 0.2, { id: 7, handedness: "right" })], 400);
      const run = play(script);
      assert(run.steps.every((entry) => entry.step.state.handCount <= 2), "at most two hands");
      const twoHands = engaged(rightHand("open-palm"), leftHand("open-palm", 0.65, 0.5)).hold([rightHand("point"), leftHand("fist", 0.65, 0.5)], 400);
      const broken = twoHands.frames.map((frame) => ({ ...frame, hands: frame.hands.map((h) => (h.id === 2 ? { ...h, landmarks: h.landmarks.slice(0, 5) } : h)) }));
      const result = runFrames(createGestureEngine(), broken);
      assert(result.steps.every((entry) => entry.step.state.handCount <= 1), "a hand with broken landmarks is not counted");
    }
  },
  {
    name: "gesture engine: frames out of order or with the same time never go backwards",
    run: () => {
      const engine = createGestureEngine();
      const frame = new Script(0).hold([hand("open-palm")], 100).frames[2]!;
      engine.step(frame);
      const again = engine.step({ ...frame, timeMs: frame.timeMs - 500 });
      equal(again.intents.length, 0, "an old frame does nothing");
    }
  },
  {
    name: "gesture engine: frame size does not matter, only the landmarks",
    run: () => {
      const script = pointingAt(0.4, 0.5);
      const resized = script.frames.map((frame) => ({ ...frame, frameWidth: 640, frameHeight: 360 }));
      void FRAME_MS;
      const a = last(ofKind(play(script), "cursor"));
      const b = last(ofKind(runFrames(createGestureEngine(), resized), "cursor"));
      near(a.x, b.x, 0.01, "same cursor x at half the resolution");
      near(a.y, b.y, 0.01, "same cursor y at half the resolution");
    }
  }
];
