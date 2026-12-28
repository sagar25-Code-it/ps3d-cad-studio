/** The worker the geometry jobs run in. It holds no state of its own: each job brings everything it needs. */
import { runRebuildJob, type RebuildJob } from "./rebuild-jobs.js";
import type { RebuildReply, RebuildRequest } from "./rebuild-lane.js";

const host = self as unknown as {
  postMessage(message: RebuildReply): void;
  onmessage: ((event: MessageEvent<RebuildRequest<RebuildJob>>) => void) | null;
};

const reason = (error: unknown): string => (error instanceof Error ? error.message : "The geometry job failed.");

host.onmessage = (event) => {
  const { id, job } = event.data;
  void (async () => {
    try {
      host.postMessage({ id, ok: true, value: await runRebuildJob(job) });
    } catch (error) {
      host.postMessage({ id, ok: false, error: reason(error) });
    }
  })();
};

host.postMessage({ ready: true });
