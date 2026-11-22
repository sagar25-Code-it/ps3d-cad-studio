import type { GesturePose } from "../apps/studio-web/src/gesture/contract.js";
import {
  PoseTracker,
  POSE_FRAME_MS,
  classifyPose,
  computeHandFeatures,
  DEFAULT_POSE_THRESHOLDS
} from "../apps/studio-web/src/gesture/pose.js";
import { RoleResolver, ROLE_SWAP_AFTER_MS } from "../apps/studio-web/src/gesture/roles.js";
import { OneEuroFilter1D, OneEuroFilter2D } from "../apps/studio-web/src/gesture/one-euro.js";
import { mapToWorkArea } from "../apps/studio-web/src/gesture/mapping.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import {
  FRAME_H,
  FRAME_MS,
  FRAME_W,
  NOISE_3MM,
  Script,
  addNoise,
  handLandmarks,
  type FixturePose,
  type HandSpec
} from "./gesture-fixtures.js";

const ALL_POSES: readonly FixturePose[] = ["point", "pinch", "pinch-middle", "fist", "open-palm", "peace", "thumbs-up", "thumbs-down"];
const SCALES = [0.05, 0.09, 0.18] as const;

/** Feed one hand through a tracker for `frames` frames and report how often the committed pose was the expected one after the hold. */
function trackPose(spec: HandSpec, frames: number): { final: GesturePose; strictShare: number; committedShare: number } {
  const script = new Script(0).hold([spec], frames * FRAME_MS);
  const tracker = new PoseTracker();
  let strictHits = 0;
  let committedHits = 0;
  let counted = 0;
  let final: GesturePose = "none";
  script.frames.forEach((frame, index) => {
    const hand = frame.hands[0]!;
    const reading = tracker.update(hand.landmarks, frame.frameWidth, frame.frameHeight, frame.timeMs);
    final = reading.pose;
    if (index >= 8) {
      counted += 1;
      if (reading.candidate === spec.pose) strictHits += 1;
      if (reading.pose === spec.pose) committedHits += 1;
    }
  });
  return { final, strictShare: strictHits / counted, committedShare: committedHits / counted };
}

function pinchAt(gap: number): HandSpec {
  return { pose: "pinch", x: 0.5, y: 0.5, pinchGap: gap };
}

export const gesturePoseTests: readonly TestCase[] = [
  {
    name: "gesture pose: every pose is classified without noise at three hand scales",
    run: () => {
      for (const pose of ALL_POSES) {
        for (const scale of SCALES) {
          const features = computeHandFeatures(handLandmarks({ pose, x: 0.5, y: 0.5, scale }), FRAME_W, FRAME_H);
          assert(features !== undefined, `${pose} should produce features`);
          equal(classifyPose(features, DEFAULT_POSE_THRESHOLDS), pose, `${pose} at scale ${scale}`);
        }
      }
    }
  },
  {
    name: "gesture pose: the palm-normalised measures do not depend on the distance from the camera",
    run: () => {
      for (const pose of ALL_POSES) {
        const small = computeHandFeatures(handLandmarks({ pose, x: 0.4, y: 0.5, scale: 0.05 }), FRAME_W, FRAME_H)!;
        const large = computeHandFeatures(handLandmarks({ pose, x: 0.6, y: 0.5, scale: 0.2 }), FRAME_W, FRAME_H)!;
        near(small.pinchIndex, large.pinchIndex, 1e-6, `${pose} pinch ratio`);
        near(small.thumbOut, large.thumbOut, 1e-6, `${pose} thumb distance`);
        for (let finger = 0; finger < 4; finger += 1) near(small.fingers[finger]!, large.fingers[finger]!, 1e-6, `${pose} finger ${finger}`);
      }
    }
  },
  {
    name: "gesture pose: every pose holds under 3 mm of landmark noise at three hand scales",
    run: () => {
      for (const pose of ALL_POSES) {
        for (const scale of SCALES) {
          const result = trackPose({ pose, x: 0.5, y: 0.5, scale, noise: NOISE_3MM, seed: 11 }, 60);
          equal(result.final, pose, `${pose} at scale ${scale} must end committed`);
          assert(result.committedShare >= 0.98, `${pose} at scale ${scale} must stay committed (${result.committedShare})`);
          assert(result.strictShare >= 0.85, `${pose} at scale ${scale} must classify on most frames (${result.strictShare})`);
        }
      }
    }
  },
  {
    name: "gesture pose: poses are the same for a left hand and when the hand is rolled",
    run: () => {
      for (const pose of ALL_POSES) {
        const left = trackPose({ pose, x: 0.5, y: 0.5, handedness: "left", noise: NOISE_3MM, seed: 5 }, 40);
        equal(left.final, pose, `left-hand ${pose}`);
        for (const rollRad of [-0.35, 0.35]) {
          const rolled = trackPose({ pose, x: 0.5, y: 0.5, rollRad, noise: NOISE_3MM, seed: 6 }, 40);
          equal(rolled.final, pose, `${pose} rolled by ${rollRad}`);
        }
      }
    }
  },
  {
    name: "gesture pose: thumbs-up and thumbs-down are told apart and are not a fist",
    run: () => {
      const up = classifyPose(computeHandFeatures(handLandmarks({ pose: "thumbs-up", x: 0.5, y: 0.5 }), FRAME_W, FRAME_H)!, DEFAULT_POSE_THRESHOLDS);
      const down = classifyPose(computeHandFeatures(handLandmarks({ pose: "thumbs-down", x: 0.5, y: 0.5 }), FRAME_W, FRAME_H)!, DEFAULT_POSE_THRESHOLDS);
      const fist = classifyPose(computeHandFeatures(handLandmarks({ pose: "fist", x: 0.5, y: 0.5 }), FRAME_W, FRAME_H)!, DEFAULT_POSE_THRESHOLDS);
      equal(up, "thumbs-up", "thumb up");
      equal(down, "thumbs-down", "thumb down");
      equal(fist, "fist", "a fist with the thumb across is not a thumbs pose");
    }
  },
  {
    name: "gesture pose: a pose is accepted only after its hold time in milliseconds",
    run: () => {
      const hold = new Map<FixturePose, number>([["point", 2], ["pinch", 2], ["pinch-middle", 3], ["fist", 4], ["open-palm", 5], ["peace", 4]]);
      for (const [pose, frames] of hold) {
        const tracker = new PoseTracker();
        const script = new Script(0).hold([{ pose, x: 0.5, y: 0.5 }], 600);
        let acceptedAt = -1;
        script.frames.forEach((frame, index) => {
          const reading = tracker.update(frame.hands[0]!.landmarks, frame.frameWidth, frame.frameHeight, frame.timeMs);
          if (acceptedAt < 0 && reading.pose === pose) acceptedAt = index;
        });
        equal(acceptedAt, frames, `${pose} should be accepted on frame index ${frames}`);
      }
      assert(POSE_FRAME_MS > 33 && POSE_FRAME_MS < 34, "hold times are counted at 30 fps");
    }
  },
  {
    name: "gesture pose: hold times follow the clock, not the frame count",
    run: () => {
      // The same pinch at 60 fps is accepted after the same 67 ms, not after two frames.
      const tracker = new PoseTracker();
      const landmarks = handLandmarks(pinchAt(0.15));
      let acceptedAt = -1;
      for (let index = 0; index < 20; index += 1) {
        const timeMs = index * (1000 / 60);
        const reading = tracker.update(landmarks, FRAME_W, FRAME_H, timeMs);
        if (acceptedAt < 0 && reading.pose === "pinch") acceptedAt = timeMs;
      }
      assert(acceptedAt >= 60 && acceptedAt <= 70, `accepted at ${acceptedAt} ms`);
    }
  },
  {
    name: "gesture pose: pinch has separate enter and exit thresholds (0.68 and 0.90)",
    run: () => {
      const run = (gaps: readonly number[]): GesturePose[] => {
        const tracker = new PoseTracker();
        const poses: GesturePose[] = [];
        gaps.forEach((gap, index) => {
          poses.push(tracker.update(handLandmarks(pinchAt(gap)), FRAME_W, FRAME_H, index * FRAME_MS).pose);
        });
        return poses;
      };
      // Closing: not a pinch at 0.75, a pinch at 0.55; then it stays a pinch at 0.85 and ends above 0.92.
      const closing = run([1.4, 1.4, 0.75, 0.75, 0.75, 0.55, 0.55, 0.55, 0.85, 0.85, 0.85, 0.92, 0.92]);
      equal(closing[4], "none", "0.75 is between the thresholds and does not start a pinch");
      equal(closing[7], "pinch", "0.55 starts a pinch");
      equal(closing[10], "pinch", "0.85 keeps a pinch");
      equal(closing[11], "none", "0.92 ends a pinch at once");
    }
  },
  {
    name: "gesture pose: a pinch distance oscillating between the thresholds does not chatter",
    run: () => {
      const tracker = new PoseTracker();
      let changes = 0;
      let previous: GesturePose = "none";
      const gaps: number[] = [1.4, 1.4, 0.5, 0.5, 0.5];
      for (let i = 0; i < 60; i += 1) gaps.push(i % 2 === 0 ? 0.72 : 0.88);
      gaps.forEach((gap, index) => {
        const pose = tracker.update(handLandmarks(pinchAt(gap)), FRAME_W, FRAME_H, index * FRAME_MS).pose;
        if (pose !== previous) changes += 1;
        previous = pose;
      });
      equal(changes, 1, "the pinch starts once and never flickers");
      equal(previous, "pinch", "still pinching");
      // And an open hand that wobbles between the thresholds never starts one.
      const open = new PoseTracker();
      let started = 0;
      for (let i = 0; i < 60; i += 1) {
        if (open.update(handLandmarks(pinchAt(i % 2 === 0 ? 0.72 : 0.88)), FRAME_W, FRAME_H, i * FRAME_MS).pose === "pinch") started += 1;
      }
      equal(started, 0, "an unpressed pinch does not start between the thresholds");
    }
  },
  {
    name: "gesture pose: hand with the wrong number of landmarks or a non-finite value is no pose",
    run: () => {
      const tracker = new PoseTracker();
      const good = handLandmarks({ pose: "open-palm", x: 0.5, y: 0.5 });
      equal(tracker.update(good.slice(0, 20), FRAME_W, FRAME_H, 0).pose, "none", "20 landmarks");
      const broken = good.map((point, index) => (index === 8 ? { ...point, x: Number.NaN } : point));
      equal(tracker.update(broken, FRAME_W, FRAME_H, 33).pose, "none", "NaN landmark");
      equal(computeHandFeatures(good, 0, 720), undefined, "zero frame width");
    }
  },
  {
    name: "gesture pose: seeded noise is repeatable",
    run: () => {
      const clean = handLandmarks({ pose: "fist", x: 0.5, y: 0.5 });
      const a = addNoise(clean, NOISE_3MM, 0.09, 42);
      const b = addNoise(clean, NOISE_3MM, 0.09, 42);
      const c = addNoise(clean, NOISE_3MM, 0.09, 43);
      equal(JSON.stringify(a), JSON.stringify(b), "same seed, same noise");
      assert(JSON.stringify(a) !== JSON.stringify(c), "a different seed gives different noise");
    }
  },
  {
    name: "gesture roles: handedness and the dominant-hand setting decide, one hand is the pointer or the camera by mode",
    run: () => {
      const resolver = new RoleResolver();
      const hands = [
        { id: 1, handedness: "left" as const, screenX: 0.3 },
        { id: 2, handedness: "right" as const, screenX: 0.7 }
      ];
      let result = resolver.resolve(hands, "right", "tool", 0);
      equal(result.dominantId, 2, "right-handed: the right hand points");
      equal(result.supportId, 1, "right-handed: the left hand is the camera");
      resolver.reset();
      result = resolver.resolve(hands, "left", "tool", 0);
      equal(result.dominantId, 1, "left-handed: the left hand points");
      equal(result.supportId, 2, "left-handed: the right hand is the camera");
      const solo = new RoleResolver();
      equal(solo.resolve([hands[0]!], "right", "tool", 0).dominantId, 1, "one hand in tool mode is the pointer, whatever its label");
      equal(solo.resolve([hands[0]!], "right", "view", 0).supportId, 1, "one hand in view mode is the camera");
    }
  },
  {
    name: "gesture roles: a label that flips for a few frames does not swap the hands, a lasting one does",
    run: () => {
      const resolver = new RoleResolver();
      const frame = (leftLabel: "left" | "right", rightLabel: "left" | "right") => [
        { id: 1, handedness: leftLabel, screenX: 0.3 },
        { id: 2, handedness: rightLabel, screenX: 0.7 }
      ];
      resolver.resolve(frame("left", "right"), "right", "tool", 0);
      for (let i = 1; i <= 5; i += 1) {
        const flipped = resolver.resolve(frame("right", "left"), "right", "tool", i * FRAME_MS);
        equal(flipped.dominantId, 2, "five flipped frames keep the roles");
      }
      equal(resolver.resolve(frame("left", "right"), "right", "tool", 200).dominantId, 2, "back to normal");
      let swapped = resolver.resolve(frame("right", "left"), "right", "tool", 300);
      equal(swapped.dominantId, 2, "disagreement just started");
      swapped = resolver.resolve(frame("right", "left"), "right", "tool", 300 + ROLE_SWAP_AFTER_MS + 1);
      equal(swapped.dominantId, 1, "a label that keeps disagreeing swaps the roles");
    }
  },
  {
    name: "gesture roles: two hands with the same or unknown label are told apart by where they are",
    run: () => {
      const resolver = new RoleResolver();
      const both = [
        { id: 4, handedness: "unknown" as const, screenX: 0.25 },
        { id: 9, handedness: "unknown" as const, screenX: 0.75 }
      ];
      equal(resolver.resolve(both, "right", "tool", 0).dominantId, 9, "right-handed: the hand on the right points");
      resolver.reset();
      equal(resolver.resolve(both, "left", "tool", 0).dominantId, 4, "left-handed: the hand on the left points");
      resolver.reset();
      const same = [
        { id: 4, handedness: "right" as const, screenX: 0.25 },
        { id: 9, handedness: "right" as const, screenX: 0.75 }
      ];
      const pair = resolver.resolve(same, "right", "tool", 0);
      assert(pair.dominantId !== pair.supportId, "two hands never share a job");
      equal(resolver.resolve(same, "right", "tool", 0, 4).dominantId, 4, "the pressed hand keeps the pointer job");
    }
  },
  {
    name: "gesture one euro filter: still input is smoothed, fast input follows, and the output is deterministic",
    run: () => {
      const run = (values: readonly number[]): number[] => {
        const filter = new OneEuroFilter1D(1.2, 0.02);
        return values.map((value, index) => filter.filter(value, index * FRAME_MS));
      };
      const jitter = Array.from({ length: 60 }, (_, i) => 500 + (i % 2 === 0 ? 4 : -4));
      const smoothed = run(jitter);
      assert(Math.abs(smoothed[59]! - 500) < 2, "a still hand with 4 px of jitter is smoothed to under 2 px");
      const ramp = Array.from({ length: 30 }, (_, i) => i * 20);
      const followed = run(ramp);
      assert(ramp[29]! - followed[29]! < 60, `a hand moving at 600 px/s lags by under 60 px (${ramp[29]! - followed[29]!})`);
      equal(JSON.stringify(run(jitter)), JSON.stringify(smoothed), "same input, same output");
      const filter2 = new OneEuroFilter2D(1.2, 0.02);
      const first = filter2.filter(10, 20, 0);
      equal(first.x, 10, "the first sample passes through");
      filter2.reset();
      equal(filter2.filter(99, 98, 1000).y, 98, "after a reset the next sample passes through");
    }
  },
  {
    name: "gesture mapping: the centred active zone is stretched over the work area and x is mirrored",
    run: () => {
      const centre = mapToWorkArea(0.5, 0.5, 0.7, true);
      near(centre.x, 0.5, 1e-9, "centre x");
      near(centre.y, 0.5, 1e-9, "centre y");
      const left = mapToWorkArea(0.15, 0.5, 0.7, true);
      near(left.x, 1, 1e-9, "the left edge of the zone, mirrored, is the right edge of the canvas");
      const top = mapToWorkArea(0.5, 0.15, 0.7, false);
      near(top.y, 0, 1e-9, "the top edge of the zone is the top of the canvas");
      const outside = mapToWorkArea(0.0, 0.5, 0.7, false);
      assert(outside.x < 0, "outside the zone is not clamped here");
    }
  }
];
