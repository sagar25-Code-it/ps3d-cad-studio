import type { GestureFrame, GestureHand } from "./contract.js";

/**
 * The scripted feed: a way to push hand frames through the same path the camera uses, so the whole hand-control chain can be checked
 * without a camera. While work mode is on,
 *
 *   window.dispatchEvent(new CustomEvent("ps3d:gesture-frames", { detail: { frames } }))
 *
 * hands the frames (GestureFrame, see contract.ts and test-feed.ts) to the engine in order. While work mode is off the event is
 * ignored. A frame that is not shaped like a GestureFrame is dropped, and the rest of the batch still runs.
 */

export const GESTURE_FEED_EVENT = "ps3d:gesture-frames";

const MAX_FRAMES_PER_EVENT = 5000;

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isHand(value: unknown): value is GestureHand {
  if (typeof value !== "object" || value === null) return false;
  const hand = value as Partial<Record<keyof GestureHand, unknown>>;
  if (!isNumber(hand.id) || !isNumber(hand.handednessScore)) return false;
  if (hand.handedness !== "left" && hand.handedness !== "right" && hand.handedness !== "unknown") return false;
  if (!Array.isArray(hand.landmarks) || hand.landmarks.length !== 21) return false;
  return hand.landmarks.every((point: unknown) => {
    if (typeof point !== "object" || point === null) return false;
    const landmark = point as { x?: unknown; y?: unknown; z?: unknown };
    return isNumber(landmark.x) && isNumber(landmark.y) && isNumber(landmark.z);
  });
}

export function isGestureFrame(value: unknown): value is GestureFrame {
  if (typeof value !== "object" || value === null) return false;
  const frame = value as Partial<Record<keyof GestureFrame, unknown>>;
  return isNumber(frame.timeMs) && isNumber(frame.frameWidth) && isNumber(frame.frameHeight)
    && Array.isArray(frame.hands) && frame.hands.length <= 2 && frame.hands.every(isHand);
}

/** The frames an event carries: only the well-formed ones, at most MAX_FRAMES_PER_EVENT. */
export function framesOfFeedEvent(event: Event): readonly GestureFrame[] {
  const detail = (event as CustomEvent<unknown>).detail;
  if (typeof detail !== "object" || detail === null) return [];
  const frames = (detail as { frames?: unknown }).frames;
  if (!Array.isArray(frames)) return [];
  return frames.slice(0, MAX_FRAMES_PER_EVENT).filter(isGestureFrame);
}

export interface FeedSink {
  /** Whether work mode is on and a session can take frames. */
  readonly active: boolean;
  feedFrames(frames: readonly GestureFrame[]): void;
}

/**
 * Listens for the feed event on `target` (the window). Returns the function that stops listening. The event is cancelled when the
 * frames were taken, which is how feedGestureFrames tells the caller they were used.
 */
export function installScriptedFeed(target: Pick<EventTarget, "addEventListener" | "removeEventListener">, sink: FeedSink): () => void {
  const listener = (event: Event): void => {
    if (!sink.active) return;
    const frames = framesOfFeedEvent(event);
    if (frames.length === 0) return;
    sink.feedFrames(frames);
    if (event.cancelable) event.preventDefault();
  };
  target.addEventListener(GESTURE_FEED_EVENT, listener);
  return () => target.removeEventListener(GESTURE_FEED_EVENT, listener);
}
