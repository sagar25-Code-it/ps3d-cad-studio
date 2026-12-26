/**
 * Pose classification from the 21 hand landmarks. Pure: no DOM, no clock (time comes from the frame).
 *
 * Every distance is divided by a palm scale taken from the same hand, so the distance of the hand from the camera does not matter.
 * Each pose has an entry condition and a looser exit condition (hysteresis), and a hold time in frames at about 30 fps, converted to
 * milliseconds so the result does not depend on the camera frame rate.
 *
 * Landmark indices: 0 wrist; 1 to 4 thumb (4 is the tip); 5 to 8 index; 9 to 12 middle; 13 to 16 ring; 17 to 20 pinky.
 */
import type { GestureLandmark, GesturePose } from "./contract.js";

export const POSE_FRAME_MS = 1000 / 30;
/** Slack for frame-time jitter when a hold time is compared with elapsed milliseconds. */
const HOLD_SLACK_MS = 2;

/** Frames the pose must be seen before it is accepted, from the design table. */
export const POSE_HOLD_FRAMES: Readonly<Record<GesturePose, number>> = {
  none: 0,
  point: 2,
  pinch: 2,
  "pinch-middle": 3,
  fist: 4,
  "open-palm": 5,
  peace: 4,
  // The 0.35 s hold before confirm or cancel fires is the engine's job (it counts from the first frame the pose was seen).
  "thumbs-up": 3,
  "thumbs-down": 3
};

export interface PoseThresholds {
  /** Thumb tip to index tip, in palm scales, below which the hand is pinching. */
  readonly pinchOnRatio: number;
  /** Above which a pinch is released. */
  readonly pinchOffRatio: number;
}

export const DEFAULT_POSE_THRESHOLDS: PoseThresholds = { pinchOnRatio: 0.68, pinchOffRatio: 0.9 };

/** Finger extension: distance of the tip from the wrist over the distance of the knuckle from the wrist (about 1.8 straight, 0.9 curled). */
const EXTENDED_ON = 1.55;
const EXTENDED_OFF = 1.4;
const CURLED_ON = 1.35;
const CURLED_OFF = 1.5;
/** Thumb tip distance from the palm centre, in palm scales (about 0.5 relaxed, 0.85 pointing up, 1.4 spread). */
const THUMB_OUT_ON = 0.75;
const THUMB_OUT_OFF = 0.62;
const THUMB_SPREAD_ON = 0.8;
const THUMB_SPREAD_OFF = 0.65;
/** How vertical the thumb must be for thumbs-up and thumbs-down (cosine of the angle to the vertical). */
const THUMB_VERTICAL_ON = 0.7;
const THUMB_VERTICAL_OFF = 0.5;
/** The index tip must not be folded into the palm for a pinch (that is a fist with the thumb across it). */
const PINCH_INDEX_AWAY_ON = 0.8;

export interface HandFeatures {
  /** Palm scale in pixels: the knuckle width, or three quarters of the palm length when the palm is turned edge-on. */
  readonly scale: number;
  /** Palm centre in image fractions. */
  readonly centerX: number;
  readonly centerY: number;
  /** Thumb tip to index tip over the palm scale. */
  readonly pinchIndex: number;
  /** Thumb tip to middle tip over the palm scale. */
  readonly pinchMiddle: number;
  readonly indexTipPalm: number;
  readonly middleTipPalm: number;
  /** Extension of index, middle, ring and pinky. */
  readonly fingers: readonly [number, number, number, number];
  readonly thumbOut: number;
  /** Unit vector from the thumb knuckle to the thumb tip in the image (y down). */
  readonly thumbDx: number;
  readonly thumbDy: number;
}

interface Px {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function hasValidLandmarks(landmarks: readonly GestureLandmark[]): boolean {
  if (landmarks.length !== 21) return false;
  for (const landmark of landmarks) {
    if (!Number.isFinite(landmark.x) || !Number.isFinite(landmark.y) || !Number.isFinite(landmark.z)) return false;
  }
  return true;
}

function dist(a: Px, b: Px): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Palm centre in image fractions: the mean of the wrist and the four knuckles. */
export function palmCenterOf(landmarks: readonly GestureLandmark[]): { readonly x: number; readonly y: number } {
  let x = 0;
  let y = 0;
  for (const index of [0, 5, 9, 13, 17] as const) {
    x += landmarks[index]!.x;
    y += landmarks[index]!.y;
  }
  return { x: x / 5, y: y / 5 };
}

/** Midpoint of the thumb tip and the index tip (pinch) or the middle tip (pinch-middle), in image fractions. */
export function pinchMidpointOf(landmarks: readonly GestureLandmark[], middle: boolean): { readonly x: number; readonly y: number } {
  const thumb = landmarks[4]!;
  const other = landmarks[middle ? 12 : 8]!;
  return { x: (thumb.x + other.x) / 2, y: (thumb.y + other.y) / 2 };
}

export function isPinchPose(pose: GesturePose): boolean {
  return pose === "pinch" || pose === "pinch-middle";
}

export function computeHandFeatures(landmarks: readonly GestureLandmark[], frameWidth: number, frameHeight: number): HandFeatures | undefined {
  if (!hasValidLandmarks(landmarks) || !(frameWidth > 0) || !(frameHeight > 0)) return undefined;
  const p: Px[] = landmarks.map((landmark) => ({ x: landmark.x * frameWidth, y: landmark.y * frameHeight, z: landmark.z * frameWidth }));
  const at = (index: number): Px => p[index]!;
  const knuckleWidth = dist(at(5), at(17));
  const palmLength = dist(at(0), at(9));
  const scale = Math.max(knuckleWidth, palmLength * 0.75, 1e-6);
  const center: Px = {
    x: (at(0).x + at(5).x + at(9).x + at(13).x + at(17).x) / 5,
    y: (at(0).y + at(5).y + at(9).y + at(13).y + at(17).y) / 5,
    z: (at(0).z + at(5).z + at(9).z + at(13).z + at(17).z) / 5
  };
  const extension = (tip: number, knuckle: number): number => dist(at(tip), at(0)) / Math.max(dist(at(knuckle), at(0)), 1e-6);
  const thumbVx = at(4).x - at(2).x;
  const thumbVy = at(4).y - at(2).y;
  const thumbLength = Math.max(Math.hypot(thumbVx, thumbVy), 1e-6);
  return {
    scale,
    centerX: center.x / frameWidth,
    centerY: center.y / frameHeight,
    pinchIndex: dist(at(4), at(8)) / scale,
    pinchMiddle: dist(at(4), at(12)) / scale,
    indexTipPalm: dist(at(8), center) / scale,
    middleTipPalm: dist(at(12), center) / scale,
    fingers: [extension(8, 5), extension(12, 9), extension(16, 13), extension(20, 17)],
    thumbOut: dist(at(4), center) / scale,
    thumbDx: thumbVx / thumbLength,
    thumbDy: thumbVy / thumbLength
  };
}

function isExtended(value: number, loose: boolean): boolean {
  return value >= (loose ? EXTENDED_OFF : EXTENDED_ON);
}

function isCurled(value: number, loose: boolean): boolean {
  return value <= (loose ? CURLED_OFF : CURLED_ON);
}

/** Whether the features match a pose. `loose` uses the exit conditions, so a pose that is held does not flicker at its edge. */
export function matchesPose(pose: GesturePose, f: HandFeatures, thresholds: PoseThresholds, loose: boolean): boolean {
  const [index, middle, ring, pinky] = f.fingers;
  const fourCurled = isCurled(index, loose) && isCurled(middle, loose) && isCurled(ring, loose) && isCurled(pinky, loose);
  switch (pose) {
    case "pinch":
      return f.pinchIndex < (loose ? thresholds.pinchOffRatio : thresholds.pinchOnRatio)
        && (loose || f.indexTipPalm >= PINCH_INDEX_AWAY_ON)
        && f.pinchIndex <= f.pinchMiddle + (loose ? 0.35 : 0.2);
    case "pinch-middle":
      return f.pinchMiddle < (loose ? thresholds.pinchOffRatio : thresholds.pinchOnRatio)
        && f.pinchIndex > f.pinchMiddle + (loose ? 0.05 : 0.2)
        && f.middleTipPalm >= (loose ? 0.6 : PINCH_INDEX_AWAY_ON);
    case "thumbs-up":
    case "thumbs-down": {
      if (!fourCurled || f.thumbOut < (loose ? THUMB_OUT_OFF : THUMB_OUT_ON)) return false;
      if (Math.abs(f.thumbDy) < (loose ? THUMB_VERTICAL_OFF : THUMB_VERTICAL_ON)) return false;
      return pose === "thumbs-up" ? f.thumbDy < 0 : f.thumbDy > 0;
    }
    case "open-palm":
      return isExtended(index, loose) && isExtended(middle, loose) && isExtended(ring, loose) && isExtended(pinky, loose)
        && f.thumbOut >= (loose ? THUMB_SPREAD_OFF : THUMB_SPREAD_ON);
    case "peace":
      return isExtended(index, loose) && isExtended(middle, loose) && isCurled(ring, loose) && isCurled(pinky, loose);
    case "point":
      return isExtended(index, loose) && isCurled(middle, loose) && isCurled(ring, loose) && isCurled(pinky, loose);
    case "fist":
      return fourCurled;
    case "none":
      return true;
  }
}

const STRICT_ORDER: readonly GesturePose[] = ["pinch", "pinch-middle", "thumbs-up", "thumbs-down", "open-palm", "peace", "point", "fist"];

/** The pose the features match right now (entry conditions, no hold time). */
export function classifyPose(f: HandFeatures, thresholds: PoseThresholds): GesturePose {
  for (const pose of STRICT_ORDER) {
    if (matchesPose(pose, f, thresholds, false)) return pose;
  }
  return "none";
}

export interface PoseReading {
  /** The pose that has been held long enough (and still matches loosely). */
  readonly pose: GesturePose;
  /** The pose the hand matches this frame, before any hold time. */
  readonly candidate: GesturePose;
  /** When the committed pose was first seen (the start of the hold, not the moment it was accepted). */
  readonly sinceMs: number;
  readonly features: HandFeatures | undefined;
}

/** Turns per-frame classification into a stable pose: hold times in milliseconds and a looser exit condition. One tracker per hand. */
export class PoseTracker {
  #thresholds: PoseThresholds;
  #pose: GesturePose = "none";
  #sinceMs = 0;
  #candidate: GesturePose = "none";
  #candidateSinceMs = 0;

  constructor(thresholds: PoseThresholds = DEFAULT_POSE_THRESHOLDS) {
    this.#thresholds = thresholds;
  }

  setThresholds(thresholds: PoseThresholds): void {
    this.#thresholds = thresholds;
  }

  clone(): PoseTracker {
    const copy = new PoseTracker(this.#thresholds);
    copy.#pose = this.#pose;
    copy.#sinceMs = this.#sinceMs;
    copy.#candidate = this.#candidate;
    copy.#candidateSinceMs = this.#candidateSinceMs;
    return copy;
  }

  update(landmarks: readonly GestureLandmark[], frameWidth: number, frameHeight: number, timeMs: number): PoseReading {
    const features = computeHandFeatures(landmarks, frameWidth, frameHeight);
    if (features === undefined) {
      this.#drop(timeMs);
      return { pose: "none", candidate: "none", sinceMs: this.#sinceMs, features: undefined };
    }
    const strict = classifyPose(features, this.#thresholds);
    let target = strict;
    if (this.#pose !== "none") {
      if (matchesPose(this.#pose, features, this.#thresholds, true)) {
        if (strict === this.#pose || strict === "none") target = this.#pose;
      } else {
        this.#drop(timeMs);
      }
    }
    if (target === this.#pose || target === "none") {
      this.#candidate = "none";
    } else {
      if (this.#candidate !== target) {
        this.#candidate = target;
        this.#candidateSinceMs = timeMs;
      }
      if (timeMs - this.#candidateSinceMs >= POSE_HOLD_FRAMES[target] * POSE_FRAME_MS - HOLD_SLACK_MS) {
        this.#pose = target;
        this.#sinceMs = this.#candidateSinceMs;
        this.#candidate = "none";
      }
    }
    return { pose: this.#pose, candidate: strict, sinceMs: this.#sinceMs, features };
  }

  #drop(timeMs: number): void {
    this.#pose = "none";
    this.#sinceMs = timeMs;
    this.#candidate = "none";
  }
}
