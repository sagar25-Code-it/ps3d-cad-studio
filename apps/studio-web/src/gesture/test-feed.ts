import type { GestureFrame, GestureHand, GestureHandedness, GestureLandmark, GesturePose } from "./contract.js";
import { GESTURE_FEED_EVENT } from "./scripted-feed.js";

/**
 * Builds hand frames without a camera, so the whole hand-control path (engine, dispatch, HUD, dock) can be exercised from a test or
 * from the browser console.
 *
 * In the browser console, with work mode on (gesture panel, Work tab):
 *
 *   import("/src/gesture/test-feed.ts").then(({ buildFrames, feedGestureFrames }) => {
 *     feedGestureFrames(buildFrames([
 *       { pose: "open-palm", at: [0.5, 0.5], frames: 10 },                       // engage
 *       { pose: "point", at: [0.4, 0.4], to: [0.6, 0.5], frames: 12 },           // move the cursor
 *       { pose: "pinch", at: [0.6, 0.5], frames: 6 },                            // press
 *       { pose: "point", at: [0.6, 0.5], frames: 4 }                             // release: a click
 *     ]));
 *   });
 *
 * or without a module import, dispatch the event yourself:
 *
 *   window.dispatchEvent(new CustomEvent("ps3d:gesture-frames", { detail: { frames } }));
 *
 * Positions are given as the user sees the mirror view: x grows towards the user's right, (0, 0) is the top left of what the camera
 * shows. The builder converts them to the camera image the engine reads (contract.ts: x not mirrored). A hand is the user's own hand
 * ("right" is the right hand), and the poses are the vocabulary of docs/HAND_GESTURES.md.
 */

type Pair = readonly [number, number];

// A right hand, palm to the camera, in camera-image coordinates (x not mirrored): the same shape the camera tests use. Fingers point up.
const OPEN: readonly Pair[] = [
  [0.5, 0.88],
  [0.42, 0.74], [0.34, 0.66], [0.26, 0.58], [0.17, 0.49],
  [0.42, 0.63], [0.405, 0.46], [0.395, 0.31], [0.385, 0.15],
  [0.5, 0.6], [0.5, 0.4], [0.5, 0.23], [0.5, 0.07],
  [0.58, 0.62], [0.595, 0.43], [0.605, 0.28], [0.615, 0.13],
  [0.66, 0.67], [0.70, 0.52], [0.73, 0.39], [0.76, 0.27]
];

const FIST: readonly Pair[] = [
  [0.5, 0.86],
  [0.42, 0.74], [0.36, 0.68], [0.42, 0.61], [0.49, 0.62],
  [0.42, 0.62], [0.39, 0.52], [0.44, 0.57], [0.49, 0.62],
  [0.5, 0.6], [0.49, 0.49], [0.52, 0.55], [0.54, 0.62],
  [0.58, 0.62], [0.59, 0.51], [0.58, 0.57], [0.57, 0.64],
  [0.66, 0.67], [0.67, 0.57], [0.64, 0.61], [0.61, 0.67]
];

const THUMB_UP: readonly Pair[] = [[0.42, 0.74], [0.38, 0.62], [0.36, 0.5], [0.35, 0.38]];
const THUMB_DOWN: readonly Pair[] = [[0.42, 0.74], [0.4, 0.84], [0.39, 0.94], [0.38, 1.02]];
const THUMB_TO_INDEX: readonly Pair[] = [[0.42, 0.74], [0.36, 0.62], [0.4, 0.5], [0.47, 0.41]];
const THUMB_TO_MIDDLE: readonly Pair[] = [[0.42, 0.74], [0.38, 0.62], [0.42, 0.5], [0.48, 0.39]];
const INDEX_FOR_PINCH: readonly Pair[] = [[0.42, 0.63], [0.4, 0.5], [0.43, 0.42], [0.47, 0.41]];
const MIDDLE_FOR_PINCH: readonly Pair[] = [[0.5, 0.6], [0.5, 0.47], [0.49, 0.4], [0.48, 0.39]];

// Landmark index ranges of the five digits.
const THUMB = 1;
const INDEX = 5;
const MIDDLE = 9;

function replace(base: readonly Pair[], at: number, chain: readonly Pair[]): Pair[] {
  const next = [...base];
  chain.forEach((pair, offset) => { next[at + offset] = pair; });
  return next;
}

/** The shape of a pose for a right hand at a fixed place and size (camera-image coordinates, unmirrored). */
function poseShape(pose: GesturePose): readonly Pair[] {
  switch (pose) {
    case "open-palm":
      return OPEN;
    case "fist":
    case "none":
      return FIST;
    case "point":
      return replace(FIST, INDEX, OPEN.slice(INDEX, INDEX + 4) as readonly Pair[]);
    case "peace":
      return replace(replace(FIST, INDEX, OPEN.slice(INDEX, INDEX + 4) as readonly Pair[]), MIDDLE, OPEN.slice(MIDDLE, MIDDLE + 4) as readonly Pair[]);
    case "pinch":
      return replace(replace(FIST, THUMB, THUMB_TO_INDEX), INDEX, INDEX_FOR_PINCH);
    case "pinch-middle":
      return replace(replace(replace(FIST, THUMB, THUMB_TO_MIDDLE), MIDDLE, MIDDLE_FOR_PINCH), INDEX, OPEN.slice(INDEX, INDEX + 4) as readonly Pair[]);
    case "thumbs-up":
      return replace(FIST, THUMB, THUMB_UP);
    case "thumbs-down":
      return replace(FIST, THUMB, THUMB_DOWN);
  }
}

export interface FeedHandOptions {
  /** Centre of the palm as the user sees it: 0..1 across (towards the user's right) and 0..1 down. */
  readonly at: Pair;
  /** Size of the hand in the template's own scale: 1 is a hand about a quarter of the frame wide. */
  readonly scale?: number;
  readonly hand?: "left" | "right";
  readonly id?: number;
  readonly handedness?: GestureHandedness;
  readonly handednessScore?: number;
}

const PALM_CENTRE: Pair = [0.5, 0.64];

/** The 21 landmarks of a pose, in camera-image coordinates (x not mirrored), palm centred at `at`. */
export function handLandmarks(pose: GesturePose, options: FeedHandOptions): GestureLandmark[] {
  const scale = options.scale ?? 1;
  const left = options.hand === "left";
  // The user sees the mirror image; the camera image is the reverse of it. The template is a right hand in camera coordinates.
  const cameraX = 1 - options.at[0];
  return poseShape(pose).map(([x, y]) => {
    const shapeX = left ? 1 - x : x;
    return {
      x: cameraX + (shapeX - (left ? 1 - PALM_CENTRE[0] : PALM_CENTRE[0])) * scale,
      y: options.at[1] + (y - PALM_CENTRE[1]) * scale,
      z: 0
    };
  });
}

export function feedHand(pose: GesturePose, options: FeedHandOptions): GestureHand {
  const hand = options.hand ?? "right";
  return {
    id: options.id ?? (hand === "right" ? 1 : 2),
    handedness: options.handedness ?? hand,
    handednessScore: options.handednessScore ?? 0.97,
    landmarks: handLandmarks(pose, options)
  };
}

export function feedFrame(timeMs: number, hands: readonly GestureHand[], size: { readonly width: number; readonly height: number } = { width: 640, height: 480 }): GestureFrame {
  return { timeMs, frameWidth: size.width, frameHeight: size.height, hands };
}

export interface FeedStep {
  readonly pose: GesturePose;
  readonly at: Pair;
  /** Where the hand ends up after `frames` frames (it moves in a straight line); default: stays at `at`. */
  readonly to?: Pair;
  readonly frames: number;
  readonly hand?: "left" | "right";
  readonly scale?: number;
  /** A second hand shown in the same frames (the other hand by default). */
  readonly other?: { readonly pose: GesturePose; readonly at: Pair; readonly to?: Pair };
}

export interface BuildFramesOptions {
  readonly startMs?: number;
  readonly frameMs?: number;
  readonly size?: { readonly width: number; readonly height: number };
}

/** A recorded sequence: each step is held (or moved along a line) for its number of frames, 33 ms apart. A step with frames: 0 is skipped. */
export function buildFrames(steps: readonly FeedStep[], options: BuildFramesOptions = {}): GestureFrame[] {
  const frameMs = options.frameMs ?? 33;
  let time = options.startMs ?? 0;
  const frames: GestureFrame[] = [];
  for (const step of steps) {
    const count = Math.max(0, Math.floor(step.frames));
    for (let index = 0; index < count; index += 1) {
      const t = count <= 1 ? 1 : index / (count - 1);
      const lerp = (from: Pair, to: Pair | undefined): Pair => to === undefined ? from : [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      const hand = step.hand ?? "right";
      const hands: GestureHand[] = [feedHand(step.pose, { at: lerp(step.at, step.to), hand, ...(step.scale === undefined ? {} : { scale: step.scale }) })];
      if (step.other !== undefined) {
        hands.push(feedHand(step.other.pose, { at: lerp(step.other.at, step.other.to), hand: hand === "right" ? "left" : "right", ...(step.scale === undefined ? {} : { scale: step.scale }) }));
      }
      frames.push(feedFrame(time, hands, options.size));
      time += frameMs;
    }
  }
  return frames;
}

/** Frames with nobody in view (the hand left the picture). */
export function emptyFrames(count: number, startMs: number, frameMs = 33): GestureFrame[] {
  return Array.from({ length: Math.max(0, count) }, (_, index) => feedFrame(startMs + index * frameMs, []));
}

/** Feeds frames to the running work-mode session the way the camera would. Returns false (and does nothing) while work mode is off. */
export function feedGestureFrames(frames: readonly GestureFrame[], target: Pick<EventTarget, "dispatchEvent"> = globalThis): boolean {
  // The session cancels the event when it takes the frames; nobody listening means work mode is off.
  return !target.dispatchEvent(new CustomEvent(GESTURE_FEED_EVENT, { detail: { frames }, cancelable: true }));
}
