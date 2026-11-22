/**
 * The One Euro filter (Casiez, Roussel, Vogel 2012): a low-pass filter whose cutoff rises with the speed of the signal, so a still hand is
 * smooth and a fast hand has no lag. Deterministic: the output depends only on the inputs and their times.
 *
 * The cursor is filtered in work-area pixels, so beta (per pixel per second) has the usual meaning: with the defaults a hand moving at
 * 500 px/s is filtered at about 11 Hz and a hand resting is filtered at 1.2 Hz.
 */

const MIN_DT_S = 1 / 240;
const MAX_DT_S = 0.25;
const DERIVATIVE_CUTOFF_HZ = 1;

function alphaFor(cutoffHz: number, dtSeconds: number): number {
  const timeConstant = 1 / (2 * Math.PI * Math.max(cutoffHz, 1e-4));
  return 1 / (1 + timeConstant / dtSeconds);
}

export class OneEuroFilter1D {
  #minCutoffHz: number;
  #beta: number;
  #hasValue = false;
  #timeMs = 0;
  #raw = 0;
  #value = 0;
  #derivative = 0;

  constructor(minCutoffHz: number, beta: number) {
    this.#minCutoffHz = minCutoffHz;
    this.#beta = beta;
  }

  setParameters(minCutoffHz: number, beta: number): void {
    this.#minCutoffHz = minCutoffHz;
    this.#beta = beta;
  }

  reset(): void {
    this.#hasValue = false;
    this.#derivative = 0;
  }

  filter(raw: number, timeMs: number): number {
    if (!this.#hasValue) {
      this.#hasValue = true;
      this.#timeMs = timeMs;
      this.#raw = raw;
      this.#value = raw;
      this.#derivative = 0;
      return raw;
    }
    if (timeMs <= this.#timeMs) return this.#value;
    const dt = Math.min(MAX_DT_S, Math.max(MIN_DT_S, (timeMs - this.#timeMs) / 1000));
    const rawDerivative = (raw - this.#raw) / dt;
    const derivativeAlpha = alphaFor(DERIVATIVE_CUTOFF_HZ, dt);
    this.#derivative += (rawDerivative - this.#derivative) * derivativeAlpha;
    const cutoff = this.#minCutoffHz + this.#beta * Math.abs(this.#derivative);
    const alpha = alphaFor(cutoff, dt);
    this.#value += (raw - this.#value) * alpha;
    this.#raw = raw;
    this.#timeMs = timeMs;
    return this.#value;
  }
}

export class OneEuroFilter2D {
  readonly #x: OneEuroFilter1D;
  readonly #y: OneEuroFilter1D;

  constructor(minCutoffHz: number, beta: number) {
    this.#x = new OneEuroFilter1D(minCutoffHz, beta);
    this.#y = new OneEuroFilter1D(minCutoffHz, beta);
  }

  setParameters(minCutoffHz: number, beta: number): void {
    this.#x.setParameters(minCutoffHz, beta);
    this.#y.setParameters(minCutoffHz, beta);
  }

  reset(): void {
    this.#x.reset();
    this.#y.reset();
  }

  filter(x: number, y: number, timeMs: number): { readonly x: number; readonly y: number } {
    return { x: this.#x.filter(x, timeMs), y: this.#y.filter(y, timeMs) };
  }
}
