/**
 * The gesture engine: hand frames in, pointer and camera intents out. Pure and deterministic (no DOM, no clock, no random numbers): the
 * same frames always give the same intents. Design: docs/HAND_GESTURES.md. Contract: ./contract.ts.
 *
 * Flow of one step: pick at most two hands, give each a role (dominant pointer or support camera), classify each hand's pose with hold times,
 * and then, only once the lock is engaged (an open palm held for half a second), run the dominant hand (cursor, press, click, drag, double
 * click, secondary press, dwell, confirm, cancel), the support hand (orbit, pan, zoom, modifiers), the two-hand manipulation (zoom, pan, roll),
 * the palm swipes (undo, redo) and the one-hand mode switch.
 */
import type {
  GestureEngine,
  GestureEngineState,
  GestureEngineStep,
  GestureFrame,
  GestureHand,
  GestureIntent,
  GestureMode,
  GesturePose,
  GestureRole,
  GestureSettings
} from "./contract.js";
import { DEFAULT_GESTURE_SETTINGS } from "./contract.js";
import { clamp, clamp01, mapToWorkArea, type Point2 } from "./mapping.js";
import { OneEuroFilter2D } from "./one-euro.js";
import { PoseTracker, hasValidLandmarks, isPinchPose, palmCenterOf, pinchMidpointOf, type PoseReading, type PoseThresholds } from "./pose.js";
import { RoleResolver } from "./roles.js";

/** A hand missing this long loses its job: a pressed button is released, and with no hand at all the lock is dropped. */
export const LOST_HAND_MS = 400;
/** Open palm held this long engages the lock. */
export const ENGAGE_HOLD_MS = 500;
/** One hand, open palm held this long, switches between tool mode and view mode. */
export const MODE_TOGGLE_HOLD_MS = 1000;
/** With two hands in view the pointer press waits this long from the start of the pinch, so a two-hand pinch is not seen as a click. */
export const PAIR_GRACE_MS = 120;

const HOLD_SLACK_MS = 2;
const FILTER_GAP_MS = 250;
const ANCHOR_RELEASE_TAU_MS = 100;
const ANCHOR_END_WEIGHT = 0.02;
/** Thumb tip to index tip, in palm scales, below which the cursor holds still because the fingers are closing for a pinch. */
const PINCH_APPROACH_RATIO = 1.05;
/** A pinch that opens by this much (palm scales) from its tightest holds the cursor still: the release must land where the hand was. */
const PINCH_OPENING_FREEZE = 0.08;
const DWELL_GAP_MS = 250;
const SWIPE_WINDOW_MS = 450;
const SWIPE_MIN_SPAN_MS = 50;
const SWIPE_SAME_DIRECTION_MS = 500;
const SWIPE_OPPOSITE_DIRECTION_MS = 1000;
/** Peace-hand zoom: the view zooms by this factor for each quarter of the work-area height the hand travels. */
const ZOOM_FACTOR_PER_QUARTER = 2;
const ZOOM_FRAME_MIN = 0.8;
const ZOOM_FRAME_MAX = 1.25;
const MOTION_EPSILON = 1e-6;

interface Press {
  readonly button: "primary" | "secondary";
  readonly startMs: number;
  readonly frac: Point2;
  readonly px: Point2;
  dragged: boolean;
  /** Where the dead zone is measured from: the cursor once the fingers stopped closing (closing moves the pinch point). */
  refPx: Point2;
  /** Pixels to add to the cursor to get the shown cursor once the press is a drag (the shown cursor was held at the press until then). */
  offset: Point2;
  /** The cursor on the last frame that the button was held, where a drag is released (the opening fingers move the pinch point). */
  lastFrac: Point2;
}

interface DominantState {
  handId: number | undefined;
  lastSeenMs: number;
  armed: boolean;
  filterLastMs: number;
  lastRaw: Point2 | undefined;
  anchorType: "pinch" | "pinch-middle" | undefined;
  anchorOffset: Point2;
  /** The smallest thumb gap seen since the pinch began: opening fingers beyond it freeze the cursor. */
  pinchMin: number;
  anchorWeight: number;
  anchorMs: number;
  cursor: Point2 | undefined;
  cursorPx: Point2 | undefined;
  press: Press | undefined;
  tapPending: boolean;
  lastClick: { readonly releaseMs: number; readonly px: Point2 } | undefined;
  dwellAnchor: Point2 | undefined;
  dwellSinceMs: number;
  dwellLastMs: number;
  dwellLocked: boolean;
  thumbFired: GesturePose | undefined;
  labelPose: GesturePose;
}

interface SupportState {
  handId: number | undefined;
  lastSeenMs: number;
  refPose: GesturePose;
  prev: Point2;
  constrain: boolean;
  add: boolean;
  labelPose: GesturePose;
}

interface TwoHandMetrics {
  readonly distance: number;
  readonly mid: Point2;
  readonly angle: number;
}

interface ManipState {
  active: boolean;
  hasRef: boolean;
  prev: TwoHandMetrics;
}

interface SwipeSample {
  readonly timeMs: number;
  readonly x: number;
  readonly y: number;
}

interface Present {
  readonly hand: GestureHand;
  readonly reading: PoseReading;
}

function newDominant(): DominantState {
  return {
    handId: undefined,
    lastSeenMs: Number.NEGATIVE_INFINITY,
    armed: false,
    filterLastMs: Number.NEGATIVE_INFINITY,
    lastRaw: undefined,
    anchorType: undefined,
    anchorOffset: { x: 0, y: 0 },
    pinchMin: Number.POSITIVE_INFINITY,
    anchorWeight: 0,
    anchorMs: 0,
    cursor: undefined,
    cursorPx: undefined,
    press: undefined,
    tapPending: false,
    lastClick: undefined,
    dwellAnchor: undefined,
    dwellSinceMs: 0,
    dwellLastMs: Number.NEGATIVE_INFINITY,
    dwellLocked: false,
    thumbFired: undefined,
    labelPose: "none"
  };
}

function newSupport(): SupportState {
  return { handId: undefined, lastSeenMs: Number.NEGATIVE_INFINITY, refPose: "none", prev: { x: 0, y: 0 }, constrain: false, add: false, labelPose: "none" };
}

function newManip(): ManipState {
  return { active: false, hasRef: false, prev: { distance: 0, mid: { x: 0, y: 0 }, angle: 0 } };
}

function thresholdsOf(settings: GestureSettings): PoseThresholds {
  return { pinchOnRatio: settings.pinchOnRatio, pinchOffRatio: settings.pinchOffRatio };
}

function wrapAngle(radians: number): number {
  let value = radians;
  while (value > Math.PI) value -= 2 * Math.PI;
  while (value < -Math.PI) value += 2 * Math.PI;
  return value;
}

export function createGestureEngine(initial: Partial<GestureSettings> = {}): GestureEngine {
  let settings: GestureSettings = { ...DEFAULT_GESTURE_SETTINGS, ...initial };
  let mode: GestureMode = "tool";
  let engaged = false;
  let engageProgress = 0;
  let lastTimeMs = Number.NEGATIVE_INFINITY;
  let lastAnyHandMs = Number.NEGATIVE_INFINITY;
  let toggleArmed = false;
  let lastCursor: Point2 | undefined;
  let dominantPose: GesturePose = "none";
  let supportPose: GesturePose = "none";
  let handCount: 0 | 1 | 2 = 0;
  let lastSwipeMs = Number.NEGATIVE_INFINITY;
  let lastSwipeDirection: "left" | "right" | undefined;

  const pending: GestureIntent[] = [];
  const trackers = new Map<number, { readonly tracker: PoseTracker; lastSeenMs: number }>();
  const roles = new RoleResolver();
  const cursorFilter = new OneEuroFilter2D(settings.smoothingMinCutoffHz, settings.smoothingBeta);
  const supportFilter = new OneEuroFilter2D(settings.smoothingMinCutoffHz, settings.smoothingBeta);
  const manipFilterA = new OneEuroFilter2D(settings.smoothingMinCutoffHz, settings.smoothingBeta);
  const manipFilterB = new OneEuroFilter2D(settings.smoothingMinCutoffHz, settings.smoothingBeta);
  const swipeSamples: Record<GestureRole, SwipeSample[]> = { dominant: [], support: [] };
  let dom = newDominant();
  let sup = newSupport();
  let manip = newManip();

  const mirror = (): boolean => settings.mirrorX ?? true;
  const mapLandmark = (x: number, y: number): Point2 => mapToWorkArea(x, y, settings.activeZone, mirror());
  const toPx = (point: Point2): Point2 => ({ x: point.x * settings.workAreaWidthPx, y: point.y * settings.workAreaHeightPx });

  function applyFilterSettings(): void {
    for (const filter of [cursorFilter, supportFilter, manipFilterA, manipFilterB]) {
      filter.setParameters(settings.smoothingMinCutoffHz, settings.smoothingBeta);
    }
  }

  function clearSwipes(): void {
    swipeSamples.dominant.length = 0;
    swipeSamples.support.length = 0;
  }

  function releaseDominantPress(out: GestureIntent[]): void {
    const press = dom.press;
    if (press === undefined) {
      dom.tapPending = false;
      return;
    }
    const at = press.dragged ? press.lastFrac : press.frac;
    out.push({ kind: "release", button: press.button, x: at.x, y: at.y });
    dom.press = undefined;
    dom.tapPending = false;
  }

  function clearModifiers(out: GestureIntent[]): void {
    if (sup.constrain) out.push({ kind: "modifier", name: "constrain", down: false });
    if (sup.add) out.push({ kind: "modifier", name: "add", down: false });
    sup.constrain = false;
    sup.add = false;
  }

  function resetDominant(): void {
    const handId = dom.handId;
    const lastSeenMs = dom.lastSeenMs;
    dom = newDominant();
    dom.handId = handId;
    dom.lastSeenMs = lastSeenMs;
    cursorFilter.reset();
  }

  function resetSupport(): void {
    const handId = sup.handId;
    const lastSeenMs = sup.lastSeenMs;
    sup = newSupport();
    sup.handId = handId;
    sup.lastSeenMs = lastSeenMs;
    supportFilter.reset();
    manip = newManip();
  }

  /** Release everything and forget everything about the hands (not the settings, the mode or the last cursor). */
  function dropAll(out: GestureIntent[]): void {
    releaseDominantPress(out);
    clearModifiers(out);
    if (engaged) out.push({ kind: "engaged", engaged: false });
    engaged = false;
    engageProgress = 0;
    toggleArmed = false;
    dom = newDominant();
    sup = newSupport();
    manip = newManip();
    trackers.clear();
    roles.reset();
    cursorFilter.reset();
    supportFilter.reset();
    clearSwipes();
    lastSwipeMs = Number.NEGATIVE_INFINITY;
    lastSwipeDirection = undefined;
  }

  function currentState(): GestureEngineState {
    return { engaged, mode, dominantPose, supportPose, pressed: dom.press !== undefined, handCount, engageProgress };
  }

  function registerClick(px: Point2, pressStartMs: number, releaseMs: number): 1 | 2 {
    const previous = dom.lastClick;
    const near = Math.max(3 * settings.dragDeadZonePx, 8);
    if (previous !== undefined && pressStartMs - previous.releaseMs <= settings.doubleClickMs && Math.hypot(px.x - previous.px.x, px.y - previous.px.y) <= near) {
      dom.lastClick = undefined;
      return 2;
    }
    dom.lastClick = { releaseMs, px };
    return 1;
  }

  function pushLabel(out: GestureIntent[], text: string, hand: GestureRole): void {
    out.push({ kind: "label", text, hand });
  }

  // ---- dominant hand ----

  function stepDominant(present: Present, count: 0 | 1 | 2, manipActive: boolean, t: number, out: GestureIntent[]): void {
    const { hand, reading } = present;
    const landmarks = hand.landmarks;
    dom.lastSeenMs = t;
    const pose = reading.pose;
    const candidate = reading.candidate;
    if (manipActive) {
      dom.armed = false;
      return;
    }
    if (!dom.armed && !isPinchPose(pose) && !isPinchPose(candidate)) dom.armed = true;

    const tip = mapLandmark(landmarks[8]!.x, landmarks[8]!.y);
    const pinchLike: "pinch" | "pinch-middle" | undefined = isPinchPose(pose) ? (pose as "pinch" | "pinch-middle") : isPinchPose(candidate) ? (candidate as "pinch" | "pinch-middle") : undefined;
    const midOf = (type: "pinch" | "pinch-middle"): Point2 => {
      const mid = pinchMidpointOf(landmarks, type === "pinch-middle");
      return mapLandmark(mid.x, mid.y);
    };
    const elapsed = Math.max(0, t - dom.anchorMs);
    dom.anchorMs = t;
    let raw: Point2 | undefined;
    let closing = false;
    if (pinchLike !== undefined) {
      const mid = midOf(pinchLike);
      if (dom.anchorType !== pinchLike) {
        const base = dom.lastRaw ?? tip;
        dom.anchorOffset = { x: base.x - mid.x, y: base.y - mid.y };
        dom.anchorType = pinchLike;
        dom.pinchMin = Number.POSITIVE_INFINITY;
      }
      dom.anchorWeight = 1;
      const gap = reading.features === undefined ? 0 : pinchLike === "pinch" ? reading.features.pinchIndex : reading.features.pinchMiddle;
      closing = gap < dom.pinchMin - 0.01;
      dom.pinchMin = Math.min(dom.pinchMin, gap);
      if (gap > dom.pinchMin + PINCH_OPENING_FREEZE && dom.lastRaw !== undefined) {
        // The fingers are opening to let go: the pinch point moves with them, so hold the cursor where the hand was.
        raw = dom.lastRaw;
      } else {
        raw = { x: mid.x + dom.anchorOffset.x, y: mid.y + dom.anchorOffset.y };
      }
    } else if (reading.features !== undefined && reading.features.pinchIndex < PINCH_APPROACH_RATIO && dom.lastRaw !== undefined && (pose === "point" || pose === "none")) {
      // The fingers are closing: hold the cursor where the finger was pointing, so the bend of the finger is not a drag.
      raw = dom.lastRaw;
    } else if (pose === "point" || (pose === "none" && dom.anchorType !== undefined)) {
      if (dom.anchorType !== undefined && dom.anchorWeight > ANCHOR_END_WEIGHT) {
        dom.anchorWeight *= Math.exp(-elapsed / ANCHOR_RELEASE_TAU_MS);
        const mid = midOf(dom.anchorType);
        const anchored = { x: mid.x + dom.anchorOffset.x, y: mid.y + dom.anchorOffset.y };
        raw = { x: tip.x + dom.anchorWeight * (anchored.x - tip.x), y: tip.y + dom.anchorWeight * (anchored.y - tip.y) };
      } else {
        dom.anchorType = undefined;
        dom.anchorWeight = 0;
        raw = pose === "point" ? tip : undefined;
      }
    } else {
      dom.anchorType = undefined;
      dom.anchorWeight = 0;
    }

    if (raw !== undefined) {
      dom.lastRaw = raw;
      if (dom.cursorPx === undefined || (t - dom.filterLastMs > FILTER_GAP_MS && dom.press === undefined)) cursorFilter.reset();
      const filtered = cursorFilter.filter(raw.x * settings.workAreaWidthPx, raw.y * settings.workAreaHeightPx, t);
      dom.filterLastMs = t;
      dom.cursorPx = filtered;
      dom.cursor = { x: clamp01(filtered.x / settings.workAreaWidthPx), y: clamp01(filtered.y / settings.workAreaHeightPx) };
      lastCursor = dom.cursor;
    }
    const cursor = dom.cursor;
    const cursorPx = dom.cursorPx;

    // Buttons.
    let desired: "primary" | "secondary" | undefined;
    if (dom.armed && cursor !== undefined) {
      if (pose === "pinch") desired = "primary";
      else if (pose === "pinch-middle") desired = "secondary";
    }
    let tap = false;
    if (dom.tapPending && pose !== "pinch") {
      tap = true;
      dom.tapPending = false;
    }
    if (desired === "primary" && dom.press === undefined && count === 2 && t - reading.sinceMs < PAIR_GRACE_MS - HOLD_SLACK_MS) {
      dom.tapPending = true;
      desired = undefined;
    } else if (desired === "primary") {
      dom.tapPending = false;
    }

    const events: GestureIntent[] = [];
    const labels: GestureIntent[] = [];
    const lockDwellHere = (): void => {
      if (cursorPx !== undefined) {
        dom.dwellAnchor = cursorPx;
        dom.dwellSinceMs = t;
        dom.dwellLocked = true;
      }
    };
    const releasing = dom.press !== undefined && desired !== dom.press.button;
    if (dom.press !== undefined && !releasing && cursor !== undefined && cursorPx !== undefined && !dom.press.dragged) {
      if (closing) dom.press.refPx = cursorPx;
      if (Math.hypot(cursorPx.x - dom.press.refPx.x, cursorPx.y - dom.press.refPx.y) > settings.dragDeadZonePx) {
        dom.press.dragged = true;
        dom.press.offset = { x: dom.press.px.x - dom.press.refPx.x, y: dom.press.px.y - dom.press.refPx.y };
      }
    }
    if (dom.press !== undefined && releasing) {
      const press = dom.press;
      const at = press.dragged ? press.lastFrac : press.frac;
      events.push({ kind: "release", button: press.button, x: at.x, y: at.y });
      if (press.button === "primary" && !press.dragged && t - press.startMs <= settings.clickMaxMs) {
        const count2 = registerClick(press.px, press.startMs, t);
        events.push({ kind: "click", x: at.x, y: at.y, count: count2 });
        labels.push({ kind: "label", text: count2 === 2 ? "double-click" : "click", hand: "dominant" });
      }
      dom.press = undefined;
      lockDwellHere();
    }
    if (dom.press === undefined && desired !== undefined && cursor !== undefined && cursorPx !== undefined) {
      dom.press = { button: desired, startMs: t, frac: cursor, px: cursorPx, dragged: false, refPx: cursorPx, offset: { x: 0, y: 0 }, lastFrac: cursor };
      events.push({ kind: "press", button: desired, x: cursor.x, y: cursor.y });
    }
    if (tap && dom.press === undefined && cursor !== undefined && cursorPx !== undefined) {
      events.push({ kind: "press", button: "primary", x: cursor.x, y: cursor.y });
      events.push({ kind: "release", button: "primary", x: cursor.x, y: cursor.y });
      const count2 = registerClick(cursorPx, t, t);
      events.push({ kind: "click", x: cursor.x, y: cursor.y, count: count2 });
      labels.push({ kind: "label", text: count2 === 2 ? "double-click" : "click", hand: "dominant" });
      lockDwellHere();
    }

    // The cursor to show: held at the press until the dead zone is left, then the hand's own motion on top of where it was held.
    let shown: Point2 | undefined = cursor;
    if (dom.press !== undefined && cursor !== undefined && cursorPx !== undefined) {
      shown = dom.press.dragged
        ? { x: clamp01((cursorPx.x + dom.press.offset.x) / settings.workAreaWidthPx), y: clamp01((cursorPx.y + dom.press.offset.y) / settings.workAreaHeightPx) }
        : dom.press.frac;
      dom.press.lastFrac = shown;
    }

    // Dwell.
    let progress = 0;
    if (dom.press === undefined && pose === "point" && cursorPx !== undefined && cursor !== undefined) {
      const radius = Math.max(8, settings.dragDeadZonePx * 2);
      if (dom.anchorType !== undefined) {
        // Still easing out of a pinch: the cursor slides to the fingertip, which is not hovering.
        dom.dwellAnchor = cursorPx;
        dom.dwellSinceMs = t;
      } else if (dom.dwellAnchor === undefined || Math.hypot(cursorPx.x - dom.dwellAnchor.x, cursorPx.y - dom.dwellAnchor.y) > radius) {
        dom.dwellAnchor = cursorPx;
        dom.dwellSinceMs = t;
        dom.dwellLocked = false;
      } else if (t - dom.dwellLastMs > DWELL_GAP_MS) {
        dom.dwellSinceMs = t;
      }
      dom.dwellLastMs = t;
      if (!dom.dwellLocked) {
        progress = clamp((t - dom.dwellSinceMs) / Math.max(settings.dwellMs, 1), 0, 1);
        if (progress >= 1 - 1e-9 || t - dom.dwellSinceMs >= settings.dwellMs - HOLD_SLACK_MS) {
          events.push({ kind: "dwell-select", x: cursor.x, y: cursor.y });
          labels.push({ kind: "label", text: "dwell", hand: "dominant" });
          dom.dwellLocked = true;
          progress = 0;
        }
      }
    }

    // Confirm and cancel.
    if (pose === "thumbs-up" || pose === "thumbs-down") {
      if (dom.thumbFired !== pose && dom.press === undefined && t - reading.sinceMs >= settings.confirmHoldMs - HOLD_SLACK_MS) {
        events.push(pose === "thumbs-up" ? { kind: "confirm" } : { kind: "cancel" });
        dom.thumbFired = pose;
      }
    } else {
      dom.thumbFired = undefined;
    }

    if (pose !== dom.labelPose) {
      if (pose !== "none") labels.unshift({ kind: "label", text: pose, hand: "dominant" });
      dom.labelPose = pose;
    }

    if (cursor !== undefined && shown !== undefined) {
      const state = dom.press !== undefined ? "pressed" : progress > 0 ? "dwell" : "hover";
      out.push({ kind: "cursor", x: shown.x, y: shown.y, pose, state, dwell: progress });
    }
    out.push(...events, ...labels);
  }

  // ---- support hand ----

  function setModifier(name: "constrain" | "add", down: boolean, out: GestureIntent[]): void {
    if (sup[name] === down) return;
    sup[name] = down;
    out.push({ kind: "modifier", name, down });
  }

  function stepSupport(present: Present, count: 0 | 1 | 2, t: number, out: GestureIntent[]): void {
    const { hand, reading } = present;
    sup.lastSeenMs = t;
    const pose = reading.pose;
    const constrainWanted = count === 2 && pose === "pinch" && dom.press?.button === "primary";
    const addWanted = count === 2 && pose === "pinch-middle";
    setModifier("constrain", constrainWanted, out);
    setModifier("add", addWanted, out);
    if (pose !== sup.labelPose) {
      if (pose !== "none") pushLabel(out, pose, "support");
      sup.labelPose = pose;
    }
    if (manip.active || constrainWanted) {
      sup.refPose = "none";
      return;
    }
    const kind = pose === "pinch" ? "orbit" : pose === "fist" ? "pan" : pose === "peace" ? "zoom" : undefined;
    if (kind === undefined) {
      sup.refPose = "none";
      return;
    }
    const lm = pose === "pinch" ? pinchMidpointOf(hand.landmarks, false) : palmCenterOf(hand.landmarks);
    const px = toPx(mapLandmark(lm.x, lm.y));
    if (sup.refPose !== pose) {
      supportFilter.reset();
      sup.prev = supportFilter.filter(px.x, px.y, t);
      sup.refPose = pose;
      pushLabel(out, kind, "support");
      return;
    }
    const filtered = supportFilter.filter(px.x, px.y, t);
    const dx = (filtered.x - sup.prev.x) / settings.workAreaWidthPx;
    const dy = (filtered.y - sup.prev.y) / settings.workAreaHeightPx;
    sup.prev = filtered;
    if (kind === "orbit") {
      if (Math.hypot(dx, dy) > MOTION_EPSILON) out.push({ kind: "orbit", dx, dy });
    } else if (kind === "pan") {
      if (Math.hypot(dx, dy) > MOTION_EPSILON) out.push({ kind: "pan", dx, dy });
    } else {
      const factor = clamp(Math.pow(ZOOM_FACTOR_PER_QUARTER, -dy * 4), ZOOM_FRAME_MIN, ZOOM_FRAME_MAX);
      if (Math.abs(factor - 1) > MOTION_EPSILON) {
        const anchor = lastCursor ?? { x: 0.5, y: 0.5 };
        out.push({ kind: "zoom", factor, x: anchor.x, y: anchor.y });
      }
    }
  }

  // ---- two hands pinching ----

  function twoHandMetrics(a: Point2, b: Point2): TwoHandMetrics {
    return { distance: Math.hypot(b.x - a.x, b.y - a.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  }

  function stepManip(dominant: Present, support: Present, t: number, out: GestureIntent[]): void {
    const point = (present: Present): Point2 => {
      const mid = pinchMidpointOf(present.hand.landmarks, false);
      return toPx(mapLandmark(mid.x, mid.y));
    };
    const a = point(dominant);
    const b = point(support);
    if (!manip.hasRef) {
      manipFilterA.reset();
      manipFilterB.reset();
      manip.prev = twoHandMetrics(manipFilterA.filter(a.x, a.y, t), manipFilterB.filter(b.x, b.y, t));
      manip.hasRef = true;
      pushLabel(out, "two-hand", "support");
      return;
    }
    const metrics = twoHandMetrics(manipFilterA.filter(a.x, a.y, t), manipFilterB.filter(b.x, b.y, t));
    const previous = manip.prev;
    manip.prev = metrics;
    const panX = (metrics.mid.x - previous.mid.x) / settings.workAreaWidthPx;
    const panY = (metrics.mid.y - previous.mid.y) / settings.workAreaHeightPx;
    if (Math.hypot(panX, panY) > MOTION_EPSILON) out.push({ kind: "pan", dx: panX, dy: panY });
    if (previous.distance > 1) {
      const factor = clamp(metrics.distance / previous.distance, ZOOM_FRAME_MIN, ZOOM_FRAME_MAX);
      if (Math.abs(factor - 1) > MOTION_EPSILON) {
        out.push({ kind: "zoom", factor, x: clamp01(metrics.mid.x / settings.workAreaWidthPx), y: clamp01(metrics.mid.y / settings.workAreaHeightPx) });
      }
    }
    const roll = wrapAngle(metrics.angle - previous.angle);
    if (Math.abs(roll) > MOTION_EPSILON) out.push({ kind: "roll", radians: roll });
  }

  // ---- palm swipes ----

  function stepSwipe(role: GestureRole, present: Present, t: number, out: GestureIntent[]): void {
    const samples = swipeSamples[role];
    if (!settings.swipeUndoRedo || present.reading.pose !== "open-palm" || dom.press !== undefined || manip.active) {
      samples.length = 0;
      return;
    }
    const center = palmCenterOf(present.hand.landmarks);
    samples.push({ timeMs: t, x: mirror() ? 1 - center.x : center.x, y: center.y });
    while (samples.length > 0 && t - samples[0]!.timeMs > SWIPE_WINDOW_MS) samples.shift();
    const now = samples[samples.length - 1]!;
    for (const start of samples) {
      const spanMs = t - start.timeMs;
      if (spanMs < SWIPE_MIN_SPAN_MS) continue;
      const dx = now.x - start.x;
      const dy = now.y - start.y;
      if (Math.abs(dx) < settings.swipeDistance) continue;
      if ((Math.abs(dx) / spanMs) * 1000 < settings.swipeSpeed) continue;
      if (Math.abs(dy) > 0.7 * Math.abs(dx)) continue;
      const direction = dx < 0 ? "left" : "right";
      const wait = direction === lastSwipeDirection ? SWIPE_SAME_DIRECTION_MS : SWIPE_OPPOSITE_DIRECTION_MS;
      if (t - lastSwipeMs < wait) return;
      lastSwipeMs = t;
      lastSwipeDirection = direction;
      samples.length = 0;
      pushLabel(out, direction === "left" ? "swipe-left" : "swipe-right", role);
      out.push({ kind: direction === "left" ? "undo" : "redo" });
      return;
    }
  }

  // ---- the step ----

  function pickHands(frame: GestureFrame): GestureHand[] {
    const valid = frame.hands.filter((hand) => hasValidLandmarks(hand.landmarks));
    if (valid.length <= 2) return valid;
    return [...valid].sort((a, b) => b.handednessScore - a.handednessScore || a.id - b.id).slice(0, 2).sort((a, b) => a.id - b.id);
  }

  function step(frame: GestureFrame): GestureEngineStep {
    const out: GestureIntent[] = pending.splice(0, pending.length);
    const t = Number.isFinite(frame.timeMs) ? Math.max(frame.timeMs, lastTimeMs) : lastTimeMs;
    lastTimeMs = t;
    const hands = pickHands(frame);
    const anyPresent = hands.length > 0;
    handCount = hands.length as 0 | 1 | 2;

    // The lock is dropped when no hand has been seen for a while, even if the frames in between were not delivered.
    if (engaged && t - lastAnyHandMs >= LOST_HAND_MS) dropAll(out);
    if (!engaged && t - lastAnyHandMs >= LOST_HAND_MS) trackers.clear();
    if (anyPresent) lastAnyHandMs = t;

    // Roles.
    const roleHands = hands.map((hand) => {
      const center = palmCenterOf(hand.landmarks);
      return { id: hand.id, handedness: hand.handedness, screenX: mirror() ? 1 - center.x : center.x };
    });
    const pinnedId = dom.press !== undefined ? dom.handId : undefined;
    const assignment = roles.resolve(roleHands, settings.dominantHand, mode, t, pinnedId);
    const presentIds = new Set(hands.map((hand) => hand.id));

    // A hand that changed job releases what it held; a new hand in a job that was lost a moment ago carries on (continuity).
    if (dom.handId !== undefined && presentIds.has(dom.handId) && assignment.dominantId !== dom.handId) {
      releaseDominantPress(out);
      resetDominant();
      dom.handId = undefined;
    }
    if (sup.handId !== undefined && presentIds.has(sup.handId) && assignment.supportId !== sup.handId) {
      clearModifiers(out);
      resetSupport();
      sup.handId = undefined;
    }
    const seed = (oldId: number | undefined, newId: number, lastSeenMs: number): boolean => {
      if (oldId === undefined || presentIds.has(oldId) || t - lastSeenMs >= LOST_HAND_MS) return false;
      const old = trackers.get(oldId);
      if (old === undefined || trackers.has(newId)) return false;
      trackers.set(newId, { tracker: old.tracker.clone(), lastSeenMs: old.lastSeenMs });
      return true;
    };
    if (assignment.dominantId !== undefined && assignment.dominantId !== dom.handId) {
      if (!seed(dom.handId, assignment.dominantId, dom.lastSeenMs)) {
        releaseDominantPress(out);
        resetDominant();
      }
      dom.handId = assignment.dominantId;
    }
    if (assignment.supportId !== undefined && assignment.supportId !== sup.handId) {
      if (!seed(sup.handId, assignment.supportId, sup.lastSeenMs)) {
        clearModifiers(out);
        resetSupport();
      }
      sup.handId = assignment.supportId;
    }

    // Poses.
    const thresholds = thresholdsOf(settings);
    const presents = new Map<number, Present>();
    for (const hand of hands) {
      let entry = trackers.get(hand.id);
      if (entry === undefined) {
        entry = { tracker: new PoseTracker(thresholds), lastSeenMs: t };
        trackers.set(hand.id, entry);
      }
      entry.lastSeenMs = t;
      presents.set(hand.id, { hand, reading: entry.tracker.update(hand.landmarks, frame.frameWidth, frame.frameHeight, t) });
    }
    for (const [id, entry] of trackers) {
      if (!presentIds.has(id) && t - entry.lastSeenMs >= LOST_HAND_MS) trackers.delete(id);
    }
    const domPresent = assignment.dominantId === undefined ? undefined : presents.get(assignment.dominantId);
    const supPresent = assignment.supportId === undefined ? undefined : presents.get(assignment.supportId);
    dominantPose = domPresent?.reading.pose ?? "none";
    supportPose = supPresent?.reading.pose ?? "none";

    // Engage.
    if (!engaged) {
      let progress = 0;
      for (const present of presents.values()) {
        if (present.reading.pose === "open-palm") progress = Math.max(progress, clamp((t - present.reading.sinceMs) / ENGAGE_HOLD_MS, 0, 1));
      }
      engageProgress = progress;
      if (progress >= 1 - HOLD_SLACK_MS / ENGAGE_HOLD_MS) {
        engaged = true;
        engageProgress = 1;
        toggleArmed = false;
        dom = newDominant();
        dom.handId = assignment.dominantId;
        dom.lastSeenMs = t;
        sup = newSupport();
        sup.handId = assignment.supportId;
        sup.lastSeenMs = t;
        manip = newManip();
        cursorFilter.reset();
        supportFilter.reset();
        clearSwipes();
        out.push({ kind: "engaged", engaged: true });
      }
      return { intents: out, state: currentState() };
    }
    engageProgress = 1;

    // A job that has been empty too long lets go.
    if (domPresent === undefined && dom.press !== undefined && t - dom.lastSeenMs >= LOST_HAND_MS) {
      releaseDominantPress(out);
      resetDominant();
    }
    if (supPresent === undefined && (sup.constrain || sup.add) && t - sup.lastSeenMs >= LOST_HAND_MS) {
      clearModifiers(out);
      resetSupport();
    }

    // One hand: open palm held for a second switches between tool mode and view mode.
    if (handCount === 1) {
      const only = (domPresent ?? supPresent)!;
      if (only.reading.pose !== "open-palm") {
        toggleArmed = true;
      } else if (toggleArmed && t - only.reading.sinceMs >= MODE_TOGGLE_HOLD_MS - HOLD_SLACK_MS) {
        mode = mode === "tool" ? "view" : "tool";
        toggleArmed = false;
        releaseDominantPress(out);
        clearModifiers(out);
        resetDominant();
        resetSupport();
        dom.handId = undefined;
        sup.handId = undefined;
        clearSwipes();
        out.push({ kind: "mode", mode });
        return { intents: out, state: currentState() };
      }
    } else {
      toggleArmed = false;
    }

    // Two pinching hands manipulate the view; a pinch of the support hand while the pointer is pressed is only a modifier.
    const bothPinch = handCount === 2 && domPresent?.reading.pose === "pinch" && supPresent?.reading.pose === "pinch";
    if (manip.active && !bothPinch) {
      manip.active = false;
      manip.hasRef = false;
      dom.armed = false;
    } else if (!manip.active && bothPinch && dom.press === undefined) {
      manip.active = true;
      manip.hasRef = false;
      dom.tapPending = false;
      dom.armed = false;
    }

    const pointerActive = mode === "tool" || handCount === 2;
    if (domPresent !== undefined && pointerActive) {
      stepDominant(domPresent, handCount, manip.active, t, out);
    } else if (domPresent !== undefined) {
      dom.lastSeenMs = t;
    }
    if (supPresent !== undefined) stepSupport(supPresent, handCount, t, out);
    if (manip.active && domPresent !== undefined && supPresent !== undefined) stepManip(domPresent, supPresent, t, out);
    if (domPresent !== undefined) stepSwipe("dominant", domPresent, t, out);
    else swipeSamples.dominant.length = 0;
    if (supPresent !== undefined) stepSwipe("support", supPresent, t, out);
    else swipeSamples.support.length = 0;

    return { intents: out, state: currentState() };
  }

  return {
    step,
    reset(): readonly GestureIntent[] {
      const out: GestureIntent[] = pending.splice(0, pending.length);
      dropAll(out);
      lastCursor = undefined;
      dominantPose = "none";
      supportPose = "none";
      handCount = 0;
      lastAnyHandMs = Number.NEGATIVE_INFINITY;
      return out;
    },
    setSettings(next: Partial<GestureSettings>): void {
      const dominantChanged = next.dominantHand !== undefined && next.dominantHand !== settings.dominantHand;
      settings = { ...settings, ...next };
      applyFilterSettings();
      const thresholds = thresholdsOf(settings);
      for (const entry of trackers.values()) entry.tracker.setThresholds(thresholds);
      if (dominantChanged) roles.reset();
    },
    setMode(next: GestureMode): void {
      if (next === mode) return;
      mode = next;
      releaseDominantPress(pending);
      clearModifiers(pending);
      resetDominant();
      resetSupport();
      dom.handId = undefined;
      sup.handId = undefined;
      toggleArmed = false;
      clearSwipes();
    }
  };
}
