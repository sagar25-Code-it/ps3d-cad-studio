export const PS3D_HAND_LANDMARKER_WORKER_ID = "ps3d-hand-landmarker-worker-v1";

export interface HandLandmarkPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** One detected hand. The first hand of a frame is also carried in the frame's own single-hand fields. */
export interface HandLandmarkHand {
  readonly handedness: "right" | "left" | "unknown";
  readonly handednessScore: number;
  readonly landmarks: readonly HandLandmarkPoint[];
  readonly worldLandmarks: readonly HandLandmarkPoint[];
}

export interface HandLandmarkFrame {
  readonly frameId: number;
  readonly timestampMs: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly handedness: "right" | "left" | "unknown";
  readonly handednessScore: number;
  readonly landmarks: readonly HandLandmarkPoint[];
  readonly worldLandmarks: readonly HandLandmarkPoint[];
  readonly inferenceMs: number;
  /**
   * Every detected hand (up to two), strongest first, present only while the worker is configured for two hands (work mode). The
   * single-hand fields above always describe hands[0], so a consumer that ignores this field behaves exactly as before.
   */
  readonly hands?: readonly HandLandmarkHand[];
}

export type HandLandmarkerWorkerRequest =
  | {
      readonly type: "init";
      readonly wasmBaseUrl: string;
      readonly modelUrl: string;
      readonly minimumDetectionConfidence: number;
      readonly minimumPresenceConfidence: number;
      readonly minimumTrackingConfidence: number;
    }
  | {
      readonly type: "frame";
      readonly frameId: number;
      readonly timestampMs: number;
      readonly bitmap: ImageBitmap;
    }
  /** Additive: how many hands the runtime may report (1 keeps the single-hand behaviour, 2 is work mode). Safe before or after init. */
  | { readonly type: "configure"; readonly numHands: 1 | 2 }
  | { readonly type: "dispose" };

export type HandLandmarkerWorkerResponse =
  | { readonly type: "ready"; readonly workerId: typeof PS3D_HAND_LANDMARKER_WORKER_ID }
  | { readonly type: "result"; readonly frame: HandLandmarkFrame | null }
  | { readonly type: "error"; readonly stage: "initialization" | "inference"; readonly message: string };

