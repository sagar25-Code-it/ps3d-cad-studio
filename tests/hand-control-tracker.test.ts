import { MultiHandTracker } from "../apps/studio-web/src/gesture/hand-tracker.js";
import { buildFrames, emptyFrames, feedHand, handLandmarks } from "../apps/studio-web/src/gesture/test-feed.js";
import { framesOfFeedEvent, installScriptedFeed, isGestureFrame, GESTURE_FEED_EVENT } from "../apps/studio-web/src/gesture/scripted-feed.js";
import type { HandLandmarkFrame, HandLandmarkHand, HandLandmarkPoint } from "../apps/studio-web/src/ui/hand-landmarker-protocol.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/** What the worker would send for a user-view hand: it mirrors the picture first, so its x is the mirror view (1 minus the camera x). */
function workerHand(pose: Parameters<typeof handLandmarks>[0], at: readonly [number, number], hand: "left" | "right"): HandLandmarkHand {
  const raw = handLandmarks(pose, { at, hand });
  const landmarks: HandLandmarkPoint[] = raw.map((point) => ({ x: 1 - point.x, y: point.y, z: point.z }));
  return { handedness: hand, handednessScore: 0.95, landmarks, worldLandmarks: [] };
}

function workerFrame(timestampMs: number, hands: readonly HandLandmarkHand[], withList = true): HandLandmarkFrame {
  const first = hands[0]!;
  return {
    frameId: Math.round(timestampMs) + 1,
    timestampMs,
    frameWidth: 640,
    frameHeight: 480,
    handedness: first.handedness,
    handednessScore: first.handednessScore,
    landmarks: first.landmarks,
    worldLandmarks: [],
    inferenceMs: 10,
    ...(withList ? { hands } : {})
  };
}

export const handControlTrackerTests: readonly TestCase[] = [
  {
    name: "Tracker: a worker frame becomes a GestureFrame with the camera image's x (the worker's mirroring is undone) and the user's own handedness",
    run: () => {
      const tracker = new MultiHandTracker();
      const worker = workerHand("open-palm", [0.3, 0.5], "right");
      const frame = tracker.update(workerFrame(100, [worker]));
      equal(frame.hands.length, 1, "one hand");
      const hand = frame.hands[0]!;
      equal(hand.handedness, "right", "the label is the user's hand");
      equal(hand.id, 1, "first hand gets id 1");
      near(hand.landmarks[0]!.x, 1 - worker.landmarks[0]!.x, 1e-9, "x is flipped back to the camera image");
      near(hand.landmarks[8]!.y, worker.landmarks[8]!.y, 1e-9, "y is unchanged");
      equal(frame.frameWidth, 640, "the frame size is carried");
      equal(frame.timeMs, 100, "the capture time is carried");
    }
  },
  {
    name: "Tracker: two hands keep their ids across frames, including when the model swaps its left and right labels",
    run: () => {
      const tracker = new MultiHandTracker();
      const frames: ReturnType<MultiHandTracker["update"]>[] = [];
      for (let index = 0; index < 5; index += 1) {
        const right = workerHand("point", [0.65 + index * 0.01, 0.5], "right");
        const left = workerHand("fist", [0.3, 0.55], "left");
        frames.push(tracker.update(workerFrame(100 + index * 33, [right, left])));
      }
      const rightId = frames[0]!.hands.find((hand) => hand.handedness === "right")!.id;
      const leftId = frames[0]!.hands.find((hand) => hand.handedness === "left")!.id;
      assert(rightId !== leftId, "two different ids");
      for (const frame of frames) {
        equal(frame.hands.length, 2, "both hands in every frame");
        equal(frame.hands.find((hand) => hand.handedness === "right")!.id, rightId, "the right hand keeps its id");
        equal(frame.hands.find((hand) => hand.handedness === "left")!.id, leftId, "the left hand keeps its id");
      }
      // The list order changes (the model reports the stronger hand first) and the labels are swapped for one frame: ids follow the places.
      const swapped = tracker.update(workerFrame(400, [
        { ...workerHand("fist", [0.3, 0.55], "left"), handedness: "right" },
        { ...workerHand("point", [0.69, 0.5], "right"), handedness: "left" }
      ]));
      const byPlace = [...swapped.hands].sort((a, b) => a.landmarks[0]!.x - b.landmarks[0]!.x);
      equal(byPlace[0]!.id, rightId, "the hand on the camera-left (the user's right) keeps the right hand's id");
      equal(byPlace[1]!.id, leftId, "the other hand keeps the left hand's id");
    }
  },
  {
    name: "Tracker: a hand missing for a short time keeps its id, one missing for longer comes back as a new hand; at most two hands",
    run: () => {
      const tracker = new MultiHandTracker({ lostAfterMs: 400 });
      const first = tracker.update(workerFrame(0, [workerHand("point", [0.5, 0.5], "right")]));
      const id = first.hands[0]!.id;
      equal(tracker.miss(100).hands.length, 0, "an empty frame has no hands");
      equal(tracker.update(workerFrame(200, [workerHand("point", [0.5, 0.5], "right")])).hands[0]!.id, id, "a short gap keeps the id");
      tracker.miss(300);
      equal(tracker.miss(900).hands.length, 0, "still nothing");
      const again = tracker.update(workerFrame(1000, [workerHand("point", [0.5, 0.5], "right")]));
      assert(again.hands[0]!.id !== id, "after the long gap the same place is a new hand");
      const crowd = tracker.update(workerFrame(1033, [workerHand("point", [0.3, 0.5], "right"), workerHand("point", [0.5, 0.5], "left"), workerHand("point", [0.7, 0.5], "left")]));
      equal(crowd.hands.length, 2, "at most two hands are reported");
    }
  },
  {
    name: "Tracker: frames with a bad hand are cleaned (wrong landmark count, non-finite numbers, low score), time only moves forward, and a single-hand worker frame works without the hands list",
    run: () => {
      const tracker = new MultiHandTracker();
      const good = workerHand("open-palm", [0.5, 0.5], "right");
      const broken: HandLandmarkHand = { ...good, landmarks: good.landmarks.slice(0, 20) };
      const nan: HandLandmarkHand = { ...good, landmarks: good.landmarks.map((point, index) => (index === 3 ? { ...point, x: Number.NaN } : point)) };
      const weak: HandLandmarkHand = { ...good, handednessScore: 0.1 };
      equal(tracker.update(workerFrame(10, [broken], false)).hands.length, 0, "a short landmark list is dropped");
      equal(tracker.update(workerFrame(20, [nan], false)).hands.length, 0, "a NaN landmark drops the hand");
      equal(tracker.update(workerFrame(30, [weak], false)).hands.length, 0, "a very unsure hand is dropped");
      const single = tracker.update(workerFrame(40, [good], false));
      equal(single.hands.length, 1, "the single-hand fields alone are enough");
      const same = tracker.update(workerFrame(40, [good], false));
      assert(same.timeMs > single.timeMs, "a repeated camera time is moved forward");
      const earlier = tracker.update(workerFrame(5, [good], false));
      assert(earlier.timeMs > same.timeMs, "an earlier camera time is moved forward too");
      const mixed = tracker.update(workerFrame(100, [broken, good]));
      equal(mixed.hands.length, 1, "the good hand of a mixed frame is kept");
    }
  },
  {
    name: "Test feed: every pose has 21 finite landmarks, the pinch poses close the thumb to a finger, the open palm does not, and positions follow the user's view",
    run: () => {
      const poses = ["point", "pinch", "pinch-middle", "fist", "open-palm", "peace", "thumbs-up", "thumbs-down", "none"] as const;
      for (const pose of poses) {
        const landmarks = handLandmarks(pose, { at: [0.5, 0.5] });
        equal(landmarks.length, 21, `${pose} has 21 landmarks`);
        assert(landmarks.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)), `${pose} is finite`);
      }
      const gap = (pose: (typeof poses)[number], finger: number): number => {
        const landmarks = handLandmarks(pose, { at: [0.5, 0.5] });
        return Math.hypot(landmarks[4]!.x - landmarks[finger]!.x, landmarks[4]!.y - landmarks[finger]!.y);
      };
      assert(gap("pinch", 8) < 0.03, "pinch: thumb tip on the index tip");
      assert(gap("pinch-middle", 12) < 0.03, "pinch-middle: thumb tip on the middle tip");
      assert(gap("open-palm", 8) > 0.15, "open palm: thumb tip far from the index tip");
      const up = handLandmarks("thumbs-up", { at: [0.5, 0.5] });
      const down = handLandmarks("thumbs-down", { at: [0.5, 0.5] });
      assert(up[4]!.y < up[2]!.y, "thumbs-up: the thumb tip is above its base");
      assert(down[4]!.y > down[2]!.y, "thumbs-down: the thumb tip is below its base");
      // The user's right of the picture is the camera image's left.
      const rightSide = handLandmarks("point", { at: [0.8, 0.5] });
      assert(rightSide[0]!.x < 0.3, "a hand at the user's right is on the camera image's left");
      const leftHand = feedHand("open-palm", { at: [0.5, 0.5], hand: "left" });
      const rightHand = feedHand("open-palm", { at: [0.5, 0.5], hand: "right" });
      assert(leftHand.id !== rightHand.id && leftHand.handedness === "left", "the two hands are told apart");
      assert(Math.sign(leftHand.landmarks[4]!.x - leftHand.landmarks[17]!.x) !== Math.sign(rightHand.landmarks[4]!.x - rightHand.landmarks[17]!.x), "the left hand is the right hand's mirror");
    }
  },
  {
    name: "Test feed: buildFrames spaces frames in time, moves a hand along a line, adds a second hand, and emptyFrames has nobody in view",
    run: () => {
      const frames = buildFrames([
        { pose: "point", at: [0.2, 0.5], to: [0.8, 0.5], frames: 7 },
        { pose: "fist", at: [0.8, 0.5], frames: 2, other: { pose: "open-palm", at: [0.3, 0.5] } },
        { pose: "fist", at: [0.8, 0.5], frames: 0 }
      ], { startMs: 1000, frameMs: 40 });
      equal(frames.length, 9, "the zero-frame step is skipped");
      equal(frames[0]!.timeMs, 1000, "starts at the start time");
      equal(frames[8]!.timeMs, 1000 + 8 * 40, "40 ms apart");
      const first = frames[0]!.hands[0]!.landmarks[0]!.x;
      const last = frames[6]!.hands[0]!.landmarks[0]!.x;
      near(first - last, 0.6, 1e-9, "the hand moved 0.6 of the picture to the user's right (camera x goes down)");
      equal(frames[7]!.hands.length, 2, "the other hand joins");
      equal(frames[7]!.hands[1]!.handedness, "left", "the other hand is the opposite hand");
      const empty = emptyFrames(3, 5000);
      assert(empty.length === 3 && empty.every((frame) => frame.hands.length === 0), "empty frames");
      assert(frames.every(isGestureFrame) && empty.every(isGestureFrame), "everything built is a valid GestureFrame");
    }
  },
  {
    name: "Scripted feed: the event carries frames to the sink only while the sink is active, bad frames are dropped, and the event is cancelled when taken",
    run: () => {
      const taken: number[] = [];
      let active = true;
      const target = new EventTarget();
      const stop = installScriptedFeed(target, { get active() { return active; }, feedFrames: (frames) => { taken.push(frames.length); } });
      const good = buildFrames([{ pose: "point", at: [0.5, 0.5], frames: 3 }]);
      const event = new CustomEvent(GESTURE_FEED_EVENT, { detail: { frames: [...good, { nonsense: true }, null, { timeMs: 1, frameWidth: 1, frameHeight: 1, hands: [{ id: 1 }] }] }, cancelable: true });
      equal(target.dispatchEvent(event), false, "taken: the event is cancelled");
      equal(taken[0], 3, "only the three well-formed frames reached the sink");
      active = false;
      equal(target.dispatchEvent(new CustomEvent(GESTURE_FEED_EVENT, { detail: { frames: good }, cancelable: true })), true, "work mode off: nothing taken");
      equal(taken.length, 1, "the sink was not called while inactive");
      active = true;
      equal(framesOfFeedEvent(new CustomEvent(GESTURE_FEED_EVENT, { detail: "text" })).length, 0, "a detail that is not an object has no frames");
      equal(framesOfFeedEvent(new CustomEvent(GESTURE_FEED_EVENT, { detail: { frames: "no" } })).length, 0, "frames that are not a list are ignored");
      equal(framesOfFeedEvent(new CustomEvent(GESTURE_FEED_EVENT, { detail: { frames: [{ ...good[0]!, hands: [good[0]!.hands[0]!, good[0]!.hands[0]!, good[0]!.hands[0]!] }] } })).length, 0, "three hands in a frame is not a frame");
      stop();
      equal(target.dispatchEvent(new CustomEvent(GESTURE_FEED_EVENT, { detail: { frames: good }, cancelable: true })), true, "after stop nothing listens");
    }
  }
];
