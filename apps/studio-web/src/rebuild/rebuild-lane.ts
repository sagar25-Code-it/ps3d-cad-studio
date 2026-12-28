/**
 * One queue of geometry jobs on one worker: send a job, get its result, cancel everything, or give up after a time
 * limit. The worker is a disposable thing here: cancelling or timing out terminates it, and the next job starts a new one.
 * Nothing in this file knows about CAD, so the rules can be tested with a fake worker.
 */
export interface RebuildRequest<J> {
  readonly id: number;
  readonly job: J;
}

export type RebuildReply =
  | { readonly ready: true }
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly error: string };

export interface RebuildWorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: { preventDefault?: () => void }) => void) | null;
}

export type StopReason = "cancelled" | "timeout" | "failed";

const STOP_MESSAGES: Readonly<Record<StopReason, string>> = {
  cancelled: "Rebuild cancelled. Nothing changed.",
  timeout: "The rebuild took too long and was stopped. Nothing changed.",
  failed: "The rebuild stopped unexpectedly, possibly out of memory. Nothing changed."
};

/** A job that never finished. The design is exactly as it was before the job was sent. */
export class RebuildStoppedError extends Error {
  readonly reason: StopReason;
  constructor(reason: StopReason) {
    super(STOP_MESSAGES[reason]);
    this.name = "RebuildStoppedError";
    this.reason = reason;
  }
}

export interface RebuildLaneState {
  readonly pending: number;
  /** When the oldest unfinished job was sent, or undefined when the lane is idle. */
  readonly since: number | undefined;
}

export interface RebuildLaneOptions<J> {
  /** Makes a worker, or is undefined where there are no workers (tests): jobs then run here. */
  readonly spawn: (() => RebuildWorkerLike) | undefined;
  /** Runs a job on this thread: the fallback when a worker cannot be started or cannot take the job. */
  readonly runHere: (job: J) => Promise<unknown>;
  readonly timeoutMs: number;
  readonly now?: () => number;
}

export interface RebuildLane<J> {
  run<T>(job: J): Promise<T>;
  /** Stops every unfinished job. Each one rejects with a RebuildStoppedError. */
  cancel(): void;
  state(): RebuildLaneState;
  subscribe(listener: () => void): () => void;
}

interface Pending<J> {
  readonly job: J;
  readonly since: number;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

const IDLE: RebuildLaneState = { pending: 0, since: undefined };

export function createRebuildLane<J>(options: RebuildLaneOptions<J>): RebuildLane<J> {
  const now = options.now ?? (() => Date.now());
  const pending = new Map<number, Pending<J>>();
  const listeners = new Set<() => void>();
  let worker: RebuildWorkerLike | undefined;
  let ready = false;
  let unusable = options.spawn === undefined;
  let sequence = 0;
  let snapshot = IDLE;

  const publish = (): void => {
    const first = pending.values().next().value;
    snapshot = first === undefined ? IDLE : { pending: pending.size, since: first.since };
    for (const listener of listeners) listener();
  };

  const discardWorker = (): void => {
    if (worker === undefined) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    worker = undefined;
    ready = false;
  };

  const take = (id: number): Pending<J> | undefined => {
    const entry = pending.get(id);
    if (entry === undefined) return undefined;
    clearTimeout(entry.timer);
    pending.delete(id);
    return entry;
  };

  const stopAll = (reason: StopReason): void => {
    discardWorker();
    const entries = [...pending.keys()].map((id) => take(id)!);
    publish();
    for (const entry of entries) entry.reject(new RebuildStoppedError(reason));
  };

  const finishHere = (id: number): void => {
    const entry = take(id);
    if (entry === undefined) return;
    publish();
    options.runHere(entry.job).then(entry.resolve, entry.reject);
  };

  /** A worker that fails before it says it is ready never loaded: everything waiting for it is run here instead. */
  const onWorkerError = (): void => {
    if (ready) { stopAll("failed"); return; }
    unusable = true;
    discardWorker();
    for (const id of [...pending.keys()]) finishHere(id);
  };

  const onReply = (reply: RebuildReply): void => {
    if ("ready" in reply) { ready = true; return; }
    const entry = take(reply.id);
    if (entry === undefined) return;
    publish();
    if (reply.ok) entry.resolve(reply.value);
    else entry.reject(new Error(reply.error));
  };

  const startWorker = (): RebuildWorkerLike | undefined => {
    if (worker !== undefined || unusable) return worker;
    try {
      const made = options.spawn!();
      made.onmessage = (event) => onReply(event.data as RebuildReply);
      made.onerror = (event) => { event.preventDefault?.(); onWorkerError(); };
      worker = made;
    } catch {
      unusable = true;
    }
    return worker;
  };

  return {
    run<T>(job: J): Promise<T> {
      const target = startWorker();
      if (target === undefined) return options.runHere(job) as Promise<T>;
      return new Promise<T>((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => stopAll("timeout"), options.timeoutMs);
        pending.set(id, { job, since: now(), timer, resolve: resolve as (value: unknown) => void, reject });
        publish();
        try {
          target.postMessage({ id, job } satisfies RebuildRequest<J>);
        } catch {
          // The job holds something that cannot be copied to a worker.
          finishHere(id);
        }
      });
    },
    cancel(): void {
      if (pending.size > 0) stopAll("cancelled");
    },
    state: () => snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
}
