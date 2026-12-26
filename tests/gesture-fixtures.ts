/**
 * Test support for the gesture engine: realistic 21-landmark hands for every pose, and frame sequences at 30 fps.
 *
 * A hand is built from a small forward-kinematics model in palm units (1 = the knuckle width, about 8 cm): four fingers with three bones
 * each that bend towards the camera, and a thumb placed by pose. It is then scaled, rolled, mirrored for a left hand, moved, and optionally
 * jittered with seeded noise (0.0375 palm widths is 3 mm on a real hand). Nothing here uses the clock or Math.random.
 */
import type {
  GestureEngine,
  GestureEngineStep,
  GestureFrame,
  GestureHand,
  GestureHandedness,
  GestureIntent,
  GestureLandmark
} from "../apps/studio-web/src/gesture/contract.js";

export type FixturePose = "point" | "pinch" | "pinch-middle" | "fist" | "open-palm" | "peace" | "thumbs-up" | "thumbs-down";

export const FRAME_W = 1280;
export const FRAME_H = 720;
export const FRAME_MS = 1000 / 30;
/** 3 mm on a hand whose knuckle width is 8 cm, in palm widths. */
export const NOISE_3MM = 0.0375;

export interface HandSpec {
  readonly id?: number;
  readonly pose: FixturePose;
  /** Palm centre as image fractions (not mirrored). */
  readonly x: number;
  readonly y: number;
  /** Knuckle width as a share of the frame width. */
  readonly scale?: number;
  readonly handedness?: GestureHandedness;
  readonly rollRad?: number;
  /** Fingertip gap for pinch poses, in palm widths (default 0.15). */
  readonly pinchGap?: number;
  /** Noise standard deviation per axis, in palm widths. */
  readonly noise?: number;
  readonly seed?: number;
}

type V3 = [number, number, number];

const WRIST: V3 = [0, 0, 0];
const KNUCKLES: readonly V3[] = [
  [0.5, -1.15, 0],
  [0.17, -1.25, 0],
  [-0.17, -1.2, 0],
  [-0.5, -1.05, 0]
];
const BONES: readonly (readonly [number, number, number])[] = [
  [0.55, 0.34, 0.27],
  [0.62, 0.39, 0.28],
  [0.57, 0.36, 0.27],
  [0.45, 0.26, 0.22]
];
const SPLAY_CLOSED: readonly number[] = [0.1, 0, -0.08, -0.18];
const SPLAY_SPREAD: readonly number[] = [0.2, 0.02, -0.14, -0.34];
const SPLAY_PEACE: readonly number[] = [0.2, -0.08, -0.08, -0.18];

type Flex = readonly [number, number, number];
const STRAIGHT: Flex = [0, 0, 0];
const CURLED: Flex = [1.4, 1.7, 1.0];
const LIGHT_CURL: Flex = [0.7, 1.0, 0.6];
const PINCH_FLEX: Flex = [0.5, 0.9, 0.6];

/** The distance between the knuckles of the index and the pinky: the palm unit of the model. */
const PALM_UNIT = Math.hypot(KNUCKLES[0]![0] - KNUCKLES[3]![0], KNUCKLES[0]![1] - KNUCKLES[3]![1]);

function finger(index: number, flex: Flex, splay: number): V3[] {
  const knuckle = KNUCKLES[index]!;
  const bones = BONES[index]!;
  const points: V3[] = [[knuckle[0], knuckle[1], knuckle[2]]];
  let cumulative = 0;
  let [x, y, z] = knuckle;
  for (let bone = 0; bone < 3; bone += 1) {
    cumulative += flex[bone]!;
    const length = bones[bone]!;
    x += length * Math.sin(splay) * Math.cos(cumulative);
    y -= length * Math.cos(splay) * Math.cos(cumulative);
    z -= length * Math.sin(cumulative);
    points.push([x, y, z]);
  }
  return points;
}

const THUMB_BASE: V3 = [0.3, -0.1, 0];

function thumb(points: readonly [V3, V3, V3]): V3[] {
  return [THUMB_BASE, points[0], points[1], points[2]];
}

const THUMB_SPREAD = thumb([[0.77, -0.27, 0], [1.116, -0.47, 0], [1.4, -0.67, 0]]);
const THUMB_RELAXED = thumb([[0.55, -0.45, -0.15], [0.5, -0.7, -0.3], [0.4, -0.9, -0.35]]);
const THUMB_ACROSS = thumb([[0.5, -0.4, -0.2], [0.35, -0.65, -0.45], [0.15, -0.85, -0.5]]);
const THUMB_UP = thumb([[0.55, -0.69, -0.1], [0.62, -1.08, -0.1], [0.65, -1.5, -0.1]]);

/** Thumb chain that ends at `target`, bent a little so it does not look ruled. */
function thumbTo(target: V3): V3[] {
  const [bx, by, bz] = THUMB_BASE;
  const along = (t: number, bend: number): V3 => [
    bx + (target[0] - bx) * t + bend,
    by + (target[1] - by) * t,
    bz + (target[2] - bz) * t - bend
  ];
  return [THUMB_BASE, along(0.4, 0.12), along(0.75, 0.08), target];
}

/** Offset from a fingertip to the thumb tip, a fixed direction so the gap is exactly `gap` palm widths. */
function gapOffset(gap: number): V3 {
  const direction: V3 = [0.6, 0.6, 0.5];
  const length = Math.hypot(direction[0], direction[1], direction[2]);
  const scale = (gap * PALM_UNIT) / length;
  return [direction[0] * scale, direction[1] * scale, direction[2] * scale];
}

function canonicalHand(pose: FixturePose, pinchGap: number): V3[] {
  let fingers: V3[][];
  let thumbPoints: V3[];
  switch (pose) {
    case "point":
      fingers = [finger(0, STRAIGHT, SPLAY_CLOSED[0]!), finger(1, CURLED, SPLAY_CLOSED[1]!), finger(2, CURLED, SPLAY_CLOSED[2]!), finger(3, CURLED, SPLAY_CLOSED[3]!)];
      thumbPoints = THUMB_RELAXED;
      break;
    case "pinch": {
      const index = finger(0, PINCH_FLEX, SPLAY_CLOSED[0]!);
      const tip = index[3]!;
      const offset = gapOffset(pinchGap);
      fingers = [index, finger(1, LIGHT_CURL, SPLAY_CLOSED[1]!), finger(2, LIGHT_CURL, SPLAY_CLOSED[2]!), finger(3, LIGHT_CURL, SPLAY_CLOSED[3]!)];
      thumbPoints = thumbTo([tip[0] + offset[0], tip[1] + offset[1], tip[2] + offset[2]]);
      break;
    }
    case "pinch-middle": {
      const middle = finger(1, PINCH_FLEX, SPLAY_CLOSED[1]!);
      const tip = middle[3]!;
      const offset = gapOffset(pinchGap);
      fingers = [finger(0, STRAIGHT, SPLAY_SPREAD[0]!), middle, finger(2, CURLED, SPLAY_CLOSED[2]!), finger(3, CURLED, SPLAY_CLOSED[3]!)];
      thumbPoints = thumbTo([tip[0] + offset[0], tip[1] + offset[1], tip[2] + offset[2]]);
      break;
    }
    case "fist":
      fingers = [0, 1, 2, 3].map((index) => finger(index, CURLED, SPLAY_CLOSED[index]!));
      thumbPoints = THUMB_ACROSS;
      break;
    case "open-palm":
      fingers = [0, 1, 2, 3].map((index) => finger(index, STRAIGHT, SPLAY_SPREAD[index]!));
      thumbPoints = THUMB_SPREAD;
      break;
    case "peace":
      fingers = [finger(0, STRAIGHT, SPLAY_PEACE[0]!), finger(1, STRAIGHT, SPLAY_PEACE[1]!), finger(2, CURLED, SPLAY_CLOSED[2]!), finger(3, CURLED, SPLAY_CLOSED[3]!)];
      thumbPoints = THUMB_ACROSS;
      break;
    case "thumbs-up":
    case "thumbs-down":
      fingers = [0, 1, 2, 3].map((index) => finger(index, CURLED, SPLAY_CLOSED[index]!));
      thumbPoints = THUMB_UP;
      break;
  }
  const result: V3[] = [WRIST, ...thumbPoints.slice(0, 4).map((point) => [...point] as V3)];
  for (const points of fingers) result.push(...points);
  return result;
}

const PALM_CENTER_INDICES = [0, 5, 9, 13, 17] as const;

/** Noise-free landmarks (image fractions) for a hand spec. */
export function handLandmarks(spec: HandSpec, frameWidth = FRAME_W, frameHeight = FRAME_H): GestureLandmark[] {
  const local = canonicalHand(spec.pose, spec.pinchGap ?? 0.15);
  const mirror = (spec.handedness ?? "right") === "left" ? -1 : 1;
  const roll = (spec.rollRad ?? 0) + (spec.pose === "thumbs-down" ? Math.PI : 0);
  const cosRoll = Math.cos(roll);
  const sinRoll = Math.sin(roll);
  const palmPx = (spec.scale ?? 0.09) * frameWidth;
  const unitPx = palmPx / PALM_UNIT;
  let cx = 0;
  let cy = 0;
  for (const index of PALM_CENTER_INDICES) {
    cx += local[index]![0] * mirror;
    cy += local[index]![1];
  }
  cx /= PALM_CENTER_INDICES.length;
  cy /= PALM_CENTER_INDICES.length;
  return local.map((point) => {
    const px = point[0] * mirror - cx;
    const py = point[1] - cy;
    const rx = px * cosRoll - py * sinRoll;
    const ry = px * sinRoll + py * cosRoll;
    return {
      x: spec.x + (rx * unitPx) / frameWidth,
      y: spec.y + (ry * unitPx) / frameHeight,
      z: (point[2] * unitPx) / frameWidth
    };
  });
}

/** A seeded standard-normal-ish number (sum of four uniforms), the same for the same inputs. */
function noiseValue(seed: number, a: number, b: number): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a + 1, 0x85ebca6b) ^ Math.imul(b + 7, 0xc2b2ae35)) >>> 0;
  let sum = 0;
  for (let i = 0; i < 4; i += 1) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
    sum += h / 4294967296;
  }
  return (sum - 2) / Math.sqrt(4 / 12);
}

export function addNoise(
  landmarks: readonly GestureLandmark[],
  sigmaPalms: number,
  scale: number,
  seed: number,
  frameWidth = FRAME_W,
  frameHeight = FRAME_H
): GestureLandmark[] {
  if (sigmaPalms <= 0) return [...landmarks];
  const sigmaX = sigmaPalms * scale;
  const sigmaY = (sigmaPalms * scale * frameWidth) / frameHeight;
  return landmarks.map((point, index) => ({
    x: point.x + noiseValue(seed, index, 0) * sigmaX,
    y: point.y + noiseValue(seed, index, 1) * sigmaY,
    z: point.z + noiseValue(seed, index, 2) * sigmaX
  }));
}

export function buildHand(spec: HandSpec, index = 0, frameIndex = 0): GestureHand {
  const scale = spec.scale ?? 0.09;
  const clean = handLandmarks(spec);
  const seed = (spec.seed ?? 1) * 7919 + frameIndex * 104729 + index * 31;
  return {
    id: spec.id ?? index,
    handedness: spec.handedness ?? "right",
    handednessScore: 0.95,
    landmarks: addNoise(clean, spec.noise ?? 0, scale, seed)
  };
}

export function buildFrame(timeMs: number, specs: readonly HandSpec[], frameIndex = 0): GestureFrame {
  return {
    timeMs,
    frameWidth: FRAME_W,
    frameHeight: FRAME_H,
    hands: specs.map((spec, index) => buildHand(spec, index, frameIndex))
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function blendLandmarks(a: readonly GestureLandmark[], b: readonly GestureLandmark[], t: number): GestureLandmark[] {
  return b.map((point, index) => {
    const from = a[index] ?? point;
    return { x: lerp(from.x, point.x, t), y: lerp(from.y, point.y, t), z: lerp(from.z, point.z, t) };
  });
}

/**
 * A frame sequence at 30 fps. Each call appends frames and moves the clock; hands are matched between calls by id (default: position in the
 * list), so `moveTo` slides a hand and `transition` also morphs one pose into another.
 */
export class Script {
  readonly frames: GestureFrame[] = [];
  #index = 0;
  #startMs: number;
  #last: readonly HandSpec[] = [];

  constructor(startMs = 1000) {
    this.#startMs = startMs;
  }

  get timeMs(): number {
    return this.#startMs + this.#index * FRAME_MS;
  }

  /** The specs of the last frame, for building the next call from. */
  get last(): readonly HandSpec[] {
    return this.#last;
  }

  #push(specsAndLandmarks: readonly { readonly spec: HandSpec; readonly landmarks: readonly GestureLandmark[] }[]): void {
    const time = this.timeMs;
    const hands: GestureHand[] = specsAndLandmarks.map(({ spec, landmarks }, index) => {
      const seed = (spec.seed ?? 1) * 7919 + this.#index * 104729 + index * 31;
      return {
        id: spec.id ?? index,
        handedness: spec.handedness ?? "right",
        handednessScore: 0.95,
        landmarks: addNoise(landmarks, spec.noise ?? 0, spec.scale ?? 0.09, seed)
      };
    });
    this.frames.push({ timeMs: time, frameWidth: FRAME_W, frameHeight: FRAME_H, hands });
    this.#index += 1;
  }

  /** Hold the hands as they are for `ms`. */
  hold(specs: readonly HandSpec[], ms: number): this {
    const count = Math.max(1, Math.round(ms / FRAME_MS));
    const built = specs.map((spec) => ({ spec, landmarks: handLandmarks(spec) }));
    for (let i = 0; i < count; i += 1) this.#push(built);
    this.#last = specs;
    return this;
  }

  /** Slide and morph from the last hands to these over `ms` (the last frame is exactly the target). */
  transition(specs: readonly HandSpec[], ms: number): this {
    const count = Math.max(1, Math.round(ms / FRAME_MS));
    const from = this.#last;
    const targets = specs.map((spec) => ({ spec, landmarks: handLandmarks(spec) }));
    const starts = specs.map((spec, index) => {
      const id = spec.id ?? index;
      const match = from.find((candidate, candidateIndex) => (candidate.id ?? candidateIndex) === id);
      return match === undefined ? undefined : handLandmarks(match);
    });
    for (let i = 1; i <= count; i += 1) {
      const t = i / count;
      this.#push(targets.map((target, index) => {
        const start = starts[index];
        return { spec: target.spec, landmarks: start === undefined ? target.landmarks : blendLandmarks(start, target.landmarks, t) };
      }));
    }
    this.#last = specs;
    return this;
  }

  moveTo(specs: readonly HandSpec[], ms: number): this {
    return this.transition(specs, ms);
  }

  /** No hand in view for `ms`. */
  empty(ms: number): this {
    const count = Math.max(1, Math.round(ms / FRAME_MS));
    for (let i = 0; i < count; i += 1) this.#push([]);
    this.#last = [];
    return this;
  }

  /** One frame per call of `make`, for oscillations and other custom motion. */
  each(frames: number, make: (index: number, timeMs: number) => readonly HandSpec[]): this {
    let latest: readonly HandSpec[] = this.#last;
    for (let i = 0; i < frames; i += 1) {
      latest = make(i, this.timeMs);
      this.#push(latest.map((spec) => ({ spec, landmarks: handLandmarks(spec) })));
    }
    this.#last = latest;
    return this;
  }
}

export interface TimedIntent {
  readonly timeMs: number;
  readonly intent: GestureIntent;
}

export interface Run {
  readonly steps: readonly { readonly timeMs: number; readonly step: GestureEngineStep }[];
  readonly intents: readonly TimedIntent[];
}

export function runFrames(engine: GestureEngine, frames: readonly GestureFrame[]): Run {
  const steps: { timeMs: number; step: GestureEngineStep }[] = [];
  const intents: TimedIntent[] = [];
  for (const frame of frames) {
    const step = engine.step(frame);
    steps.push({ timeMs: frame.timeMs, step });
    for (const intent of step.intents) intents.push({ timeMs: frame.timeMs, intent });
  }
  return { steps, intents };
}

export function ofKind<K extends GestureIntent["kind"]>(run: Run, kind: K): readonly Extract<GestureIntent, { kind: K }>[] {
  return run.intents.filter((entry): entry is TimedIntent & { intent: Extract<GestureIntent, { kind: K }> } => entry.intent.kind === kind).map((entry) => entry.intent);
}

export function timedOfKind<K extends GestureIntent["kind"]>(run: Run, kind: K): readonly { readonly timeMs: number; readonly intent: Extract<GestureIntent, { kind: K }> }[] {
  return run.intents.filter((entry): entry is TimedIntent & { intent: Extract<GestureIntent, { kind: K }> } => entry.intent.kind === kind);
}

/** The palm width in pixels for a hand spec, for tests that compute expected distances. */
export function palmWidthPx(spec: HandSpec): number {
  return (spec.scale ?? 0.09) * FRAME_W;
}
