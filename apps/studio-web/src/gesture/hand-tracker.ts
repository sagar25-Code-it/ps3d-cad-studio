import type { HandLandmarkFrame, HandLandmarkHand } from "../ui/hand-landmarker-protocol.js";
import type { GestureFrame, GestureHand, GestureHandedness, GestureLandmark } from "./contract.js";

/**
 * Turns the camera worker's landmark frames into the engine's GestureFrame: up to two hands with ids that stay the same while the
 * hand stays in view.
 *
 * Coordinates: the worker mirrors the image before detection (so MediaPipe's handedness label is the user's real hand), which means
 * its landmarks are already in the mirror view. The engine contract wants the camera image as it came, not mirrored (the engine
 * mirrors it itself), so x is flipped back here. Handedness keeps the worker's meaning: the user's own hand.
 *
 * Pure and deterministic: no clock, no DOM. The tracker does no smoothing; the engine owns the cursor filter.
 */

export interface MultiHandTrackerOptions {
  /** A hand missing for longer than this loses its id (a hand that comes back later is a new hand). */
  readonly lostAfterMs?: number;
  /** The farthest a hand centre may move between two frames and still be the same hand, in image fractions. */
  readonly maxMatchDistance?: number;
  /** Hands the model is less sure about than this are ignored. */
  readonly minHandednessScore?: number;
}

interface Track {
  readonly id: number;
  readonly centre: { readonly x: number; readonly y: number };
  readonly handedness: GestureHandedness;
  readonly seenAtMs: number;
}

const LANDMARK_COUNT = 21;
const MAX_HANDS = 2;
/** A model that swaps its left / right label on a hand that has not moved should still keep the hand's id. */
const HANDEDNESS_MISMATCH_COST = 0.12;

export class MultiHandTracker {
  readonly #lostAfterMs: number;
  readonly #maxMatchDistance: number;
  readonly #minScore: number;
  #tracks: Track[] = [];
  #nextId = 1;
  #lastTimeMs = Number.NEGATIVE_INFINITY;

  constructor(options: MultiHandTrackerOptions = {}) {
    this.#lostAfterMs = options.lostAfterMs ?? 450;
    this.#maxMatchDistance = options.maxMatchDistance ?? 0.4;
    this.#minScore = options.minHandednessScore ?? 0.35;
  }

  /** Forgets every hand: the next hand seen gets a new id. */
  reset(): void {
    this.#tracks = [];
    this.#lastTimeMs = Number.NEGATIVE_INFINITY;
  }

  /** The worker saw no hand in this frame (or rejected it). Returns the empty frame so the engine can count the loss. */
  miss(timestampMs: number, frameWidth = 640, frameHeight = 480): GestureFrame {
    const timeMs = this.#time(timestampMs);
    this.#tracks = this.#tracks.filter((track) => timeMs - track.seenAtMs <= this.#lostAfterMs);
    return { timeMs, frameWidth, frameHeight, hands: [] };
  }

  update(frame: HandLandmarkFrame): GestureFrame {
    const candidates = handsOf(frame)
      .filter((hand) => hand.handednessScore >= this.#minScore && validLandmarks(hand.landmarks))
      .slice(0, MAX_HANDS);
    const timeMs = this.#time(frame.timestampMs);
    this.#tracks = this.#tracks.filter((track) => timeMs - track.seenAtMs <= this.#lostAfterMs);
    if (candidates.length === 0) return { timeMs, frameWidth: frame.frameWidth, frameHeight: frame.frameHeight, hands: [] };

    const observed = candidates.map((hand) => ({ hand, landmarks: flip(hand.landmarks), centre: palmCentre(hand.landmarks) }));
    // Greedy nearest-first assignment of the live tracks to the observed hands.
    const pairs: { readonly track: number; readonly seen: number; readonly cost: number }[] = [];
    this.#tracks.forEach((track, trackIndex) => observed.forEach((entry, seenIndex) => {
      const distance = Math.hypot(entry.centre.x - track.centre.x, entry.centre.y - track.centre.y);
      if (distance > this.#maxMatchDistance) return;
      const mismatch = track.handedness !== "unknown" && entry.hand.handedness !== "unknown" && track.handedness !== entry.hand.handedness;
      pairs.push({ track: trackIndex, seen: seenIndex, cost: distance + (mismatch ? HANDEDNESS_MISMATCH_COST : 0) });
    }));
    pairs.sort((a, b) => a.cost - b.cost || a.track - b.track || a.seen - b.seen);
    const trackOfSeen = new Map<number, number>();
    const usedTracks = new Set<number>();
    for (const pair of pairs) {
      if (trackOfSeen.has(pair.seen) || usedTracks.has(pair.track)) continue;
      trackOfSeen.set(pair.seen, pair.track);
      usedTracks.add(pair.track);
    }

    const kept = this.#tracks.filter((_, index) => !usedTracks.has(index));
    const hands: GestureHand[] = [];
    const updated: Track[] = [];
    observed.forEach((entry, seenIndex) => {
      const trackIndex = trackOfSeen.get(seenIndex);
      const id = trackIndex === undefined ? this.#nextId++ : this.#tracks[trackIndex]!.id;
      updated.push({ id, centre: entry.centre, handedness: entry.hand.handedness, seenAtMs: timeMs });
      hands.push({ id, handedness: entry.hand.handedness, handednessScore: entry.hand.handednessScore, landmarks: entry.landmarks });
    });
    // A track that was not matched this frame stays reserved until it times out, unless it would crowd out a live hand.
    this.#tracks = [...updated, ...kept].slice(0, MAX_HANDS + 2);
    hands.sort((a, b) => a.id - b.id);
    return { timeMs, frameWidth: frame.frameWidth, frameHeight: frame.frameHeight, hands };
  }

  /** The engine wants strictly increasing times; a repeated or earlier camera time moves forward by a millisecond. */
  #time(timestampMs: number): number {
    const finite = Number.isFinite(timestampMs) ? timestampMs : this.#lastTimeMs + 1;
    const next = finite > this.#lastTimeMs ? finite : this.#lastTimeMs + 1;
    this.#lastTimeMs = next;
    return next;
  }
}

/** The hands of a worker frame: the list when the worker sent one, otherwise the frame's own single hand. */
function handsOf(frame: HandLandmarkFrame): readonly HandLandmarkHand[] {
  if (frame.hands !== undefined && frame.hands.length > 0) return frame.hands;
  return [{ handedness: frame.handedness, handednessScore: frame.handednessScore, landmarks: frame.landmarks, worldLandmarks: frame.worldLandmarks }];
}

function validLandmarks(landmarks: readonly { readonly x: number; readonly y: number; readonly z: number }[]): boolean {
  return landmarks.length === LANDMARK_COUNT && landmarks.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z));
}

function flip(landmarks: readonly { readonly x: number; readonly y: number; readonly z: number }[]): readonly GestureLandmark[] {
  return landmarks.map((point) => ({ x: 1 - point.x, y: point.y, z: point.z }));
}

/** Wrist and the four finger bases: steady while the fingers move, so a pinch does not look like a different hand. */
function palmCentre(landmarks: readonly { readonly x: number; readonly y: number }[]): { readonly x: number; readonly y: number } {
  let x = 0;
  let y = 0;
  for (const index of [0, 5, 9, 13, 17]) {
    x += 1 - landmarks[index]!.x;
    y += landmarks[index]!.y;
  }
  return { x: x / 5, y: y / 5 };
}
