/** The hand-gesture engine: pure code, no DOM and no React. Design: docs/HAND_GESTURES.md. */
export * from "./contract.js";
export { createGestureEngine, ENGAGE_HOLD_MS, LOST_HAND_MS, MODE_TOGGLE_HOLD_MS, PAIR_GRACE_MS } from "./engine.js";
export { classifyPose, computeHandFeatures, DEFAULT_POSE_THRESHOLDS, isPinchPose, matchesPose, PoseTracker, POSE_FRAME_MS, POSE_HOLD_FRAMES } from "./pose.js";
export type { HandFeatures, PoseReading, PoseThresholds } from "./pose.js";
export { RoleResolver, ROLE_SWAP_AFTER_MS } from "./roles.js";
export type { RoleAssignment, RoleHand } from "./roles.js";
export { OneEuroFilter1D, OneEuroFilter2D } from "./one-euro.js";
export { mapToWorkArea } from "./mapping.js";
