import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { Worker as Thread } from "node:worker_threads";
import { designOf } from "../packages/workbench-core/src/index.js";
import type { DesignSolidFeature, WorkbenchProject } from "../packages/workbench-core/src/index.js";
import { createRebuildLane, RebuildStoppedError, type RebuildReply, type RebuildRequest, type RebuildWorkerLike } from "../apps/studio-web/src/rebuild/rebuild-lane.js";
import { runRebuildJob, type RebuildJob } from "../apps/studio-web/src/rebuild/rebuild-jobs.js";
import { onCurrentView, sameDesign } from "../apps/studio-web/src/rebuild/design-unchanged.js";
import { sketchLookupOf } from "../apps/studio-web/src/design-regeneration.js";
import { circ, committedSketch, pipelineRun, rect, solidFeature } from "./pipeline-kit.js";
import { assert, equal, type TestCase } from "./test-kit.js";

/** A worker stand-in: it records what it was sent, and the test decides what comes back and when. */
class FakeWorker implements RebuildWorkerLike {
  readonly sent: RebuildRequest<string>[] = [];
  terminated = false;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault?: () => void }) => void) | null = null;
  postMessage(message: unknown): void { this.sent.push(message as RebuildRequest<string>); }
  terminate(): void { this.terminated = true; }
  reply(reply: RebuildReply): void { this.onmessage?.({ data: reply }); }
  crash(): void { this.onerror?.({}); }
}

function laneWithFakes(timeoutMs = 10_000) {
  const workers: FakeWorker[] = [];
  const ranHere: string[] = [];
  const lane = createRebuildLane<string>({
    spawn: () => { const worker = new FakeWorker(); workers.push(worker); return worker; },
    runHere: (job) => { ranHere.push(job); return Promise.resolve(`here:${job}`); },
    timeoutMs
  });
  return { lane, workers, ranHere };
}

async function stopReason(promise: Promise<unknown>): Promise<string> {
  try { await promise; } catch (error) { return error instanceof RebuildStoppedError ? error.reason : `error:${(error as Error).message}`; }
  return "resolved";
}

/** A 40 x 30 x 10 plate with a through hole cut by a second step: a timeline with a Boolean in it. */
async function plateWithCut(): Promise<WorkbenchProject> {
  const plate = committedSketch("datum:xy", [rect("plate", 0, 0, 40, 30)], { featureId: "feature:sketch-plate" });
  const base = solidFeature("extrude", plate.sketch, { valueMm: 10 });
  const built = await runRebuildJob({ op: "build-step", feature: base, sketchFeature: plate.sketch }) as { ok: true; body: never };
  assert(built.ok, "the plate builds");
  let project = pipelineRun(plate.project, { kind: "add-design-solid", feature: base, body: built.body });
  const pin = committedSketch("datum:xy", [circ("pin", 0, 0, 4)], { project: pipelineRun(project, { kind: "new-design-sketch", plane: "datum:xy" }), featureId: "feature:sketch-pin" });
  const cut: DesignSolidFeature = { ...solidFeature("extrude", pin.sketch, { valueMm: 10 }), id: "feature:cut", name: "Cut pin", bodyId: base.bodyId, operation: "cut" };
  project = pipelineRun(pin.project, { kind: "add-design-solid", feature: cut, body: pin.project.part.generalBodies![0]! });
  return project;
}

/** Sends a job and its answer through the same copy a worker makes, and checks it matches running it directly. */
async function survivesCopying(job: RebuildJob): Promise<unknown> {
  const direct = await runRebuildJob(job);
  const copied = structuredClone(await runRebuildJob(structuredClone(job)));
  equal(JSON.stringify(copied), JSON.stringify(direct), `${job.op}: the copied job gives the same answer`);
  return direct;
}

/** A disc as a closed mesh of 4n triangles: long thin facets, which make a Boolean's tree about as deep as it has sides. */
const DISC = `const disc = (n, r, h, cx, z0) => { const p = [], t = []; for (const z of [z0, z0 + h]) for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; p.push(cx + r * Math.cos(a), r * Math.sin(a), z); } const b = p.length / 3; p.push(cx, 0, z0); const u = p.length / 3; p.push(cx, 0, z0 + h); for (let i = 0; i < n; i++) { const j = (i + 1) % n; t.push(i, j, n + j, i, n + j, n + i, b, j, i, u, n + i, n + j); } return { positionsMm: p, indices: t }; };`;

/** Cuts a pin out of a 9,600-triangle disc on a thread with a small call stack, as a browser worker has. */
function cutOnSmallStack(): Promise<string> {
  const module = new URL("../packages/workbench-geometry/src/mesh-boolean.js", import.meta.url).href;
  const code = `const { parentPort, workerData } = require("node:worker_threads");
    ${DISC}
    import(workerData).then(({ booleanMeshes }) => {
      const cut = booleanMeshes(disc(2400, 50, 10, 0, 0), disc(47, 15, 30, 20, -10), "cut");
      parentPort.postMessage(cut.ok ? "cut" : cut.message);
    });`;
  return new Promise((resolve, reject) => {
    const thread = new Thread(code, { eval: true, workerData: module, resourceLimits: { stackSizeMb: 0.4 } });
    thread.once("message", (message: string) => { resolve(message); void thread.terminate(); });
    thread.once("error", reject);
  });
}

const SOURCE = "apps/studio-web/src";

/** The app modules reachable from `entry` by following value imports (type-only imports are erased). */
function reachableFrom(entry: string): ReadonlySet<string> {
  const seen = new Set<string>();
  const queue = [normalize(entry)];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from "(\.[^"]+)\.js";/gmu)) {
      const base = join(dirname(file), match[1]!);
      const found = [`${base}.ts`, `${base}.tsx`].find((candidate) => existsSync(candidate));
      if (found !== undefined && normalize(found).startsWith(normalize(SOURCE))) queue.push(normalize(found));
    }
  }
  return seen;
}

function appModules(directory = SOURCE): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return appModules(path);
    return /\.tsx?$/u.test(entry.name) ? [normalize(path)] : [];
  });
}

const HEAVY: Readonly<Record<string, readonly string[]>> = {
  "design-regeneration": ["replayAllBodies", "rebuildDependents", "rebuildDependentsOfAll", "replayBodyState", "replayBody", "rebuildSolidFeature", "flatPatternForBody"],
  "general-modeling": ["combineGeneralBodies"],
  "extent-resolve": ["trimToFace"]
};

export const rebuildWorkerTests: readonly TestCase[] = [
  {
    name: "A rebuild job is sent to the worker and its answer comes back to the caller that asked",
    run: async () => {
      const { lane, workers } = laneWithFakes();
      const first = lane.run<string>("a");
      const second = lane.run<string>("b");
      equal(workers.length, 1, "one worker serves both");
      equal(lane.state().pending, 2, "both are unfinished");
      const [one, two] = workers[0]!.sent;
      workers[0]!.reply({ ready: true });
      workers[0]!.reply({ id: two!.id, ok: true, value: "B" });
      workers[0]!.reply({ id: one!.id, ok: true, value: "A" });
      equal(await first, "A", "the first caller gets the first answer");
      equal(await second, "B", "the second caller gets the second");
      equal(lane.state().pending, 0, "nothing is left");
      const third = lane.run("c");
      workers[0]!.reply({ id: workers[0]!.sent[2]!.id, ok: false, error: "no closed profile" });
      equal(await stopReason(third), "error:no closed profile", "a failed job rejects with the worker's reason");
    }
  },
  {
    name: "Cancelling a rebuild ends the worker, rejects what was waiting, and the next job starts a new one",
    run: async () => {
      const { lane, workers, ranHere } = laneWithFakes();
      let changes = 0;
      lane.subscribe(() => { changes += 1; });
      const first = stopReason(lane.run("a"));
      const second = stopReason(lane.run("b"));
      workers[0]!.reply({ ready: true });
      const stale = workers[0]!.sent[0]!;
      lane.cancel();
      equal(await first, "cancelled", "the first is told");
      equal(await second, "cancelled", "and the second");
      assert(workers[0]!.terminated, "the worker is terminated, not asked politely: it is busy inside a Boolean");
      workers[0]!.reply({ id: stale.id, ok: true, value: "late" });
      equal(lane.state().pending, 0, "a late answer from the old worker changes nothing");
      assert(changes >= 3, "the notice hears about each change");
      void lane.run("c").catch(() => undefined);
      equal(workers.length, 2, "a new worker takes the next job");
      equal(ranHere.length, 0, "nothing was run on the page instead");
      lane.cancel();
    }
  },
  {
    name: "A rebuild that runs past its time limit is stopped and says nothing changed",
    run: async () => {
      const { lane, workers } = laneWithFakes(5);
      const job = lane.run("slow");
      workers[0]!.reply({ ready: true });
      try { await job; assert(false, "it cannot resolve"); }
      catch (error) {
        assert(error instanceof RebuildStoppedError && error.reason === "timeout", "stopped for time");
        assert(/Nothing changed/.test((error as Error).message), "the message says the design is untouched");
      }
      assert(workers[0]!.terminated, "the worker is gone");
    }
  },
  {
    name: "A worker that never loads falls back to the page; one that crashes mid-job does not retry there",
    run: async () => {
      const dead = laneWithFakes();
      const waiting = dead.lane.run<string>("a");
      dead.workers[0]!.crash();
      equal(await waiting, "here:a", "a load failure runs the waiting job here");
      equal(await dead.lane.run("b"), "here:b", "and later jobs too");
      equal(dead.workers.length, 1, "without trying to load it again");

      const crashed = laneWithFakes();
      const job = stopReason(crashed.lane.run("big"));
      crashed.workers[0]!.reply({ ready: true });
      crashed.workers[0]!.crash();
      equal(await job, "failed", "a crash after start-up rejects");
      equal(crashed.ranHere.length, 0, "a job that just killed a worker is not run on the page");
      void crashed.lane.run("next").catch(() => undefined);
      equal(crashed.workers.length, 2, "the next job gets a fresh worker");
      crashed.lane.cancel();
    }
  },
  {
    name: "Every geometry job and its answer survive being copied to a worker",
    run: async () => {
      const project = await plateWithCut();
      const history = designOf(project);
      const results = await survivesCopying({ op: "replay-all", project }) as readonly { readonly body?: unknown }[];
      assert(results.some((result) => result.body !== undefined), "the replay built the cut plate");
      await survivesCopying({ op: "replay-dependents", project, featureIds: ["feature:sketch-pin"] });
      const bodyId = project.part.generalBodies![0]!.id;
      await survivesCopying({ op: "replay-body", project, bodyId });
      const sketch = history.features.find((feature) => feature.id === "feature:sketch-plate");
      assert(sketch?.kind === "sketch", "the sketch is there");
      const step = history.features.find((feature): feature is DesignSolidFeature => feature.kind === "extrude")!;
      const lookup = sketchLookupOf(history);
      assert(lookup.history === history, "the lookup carries the timeline that gets sent in its place");
      await survivesCopying({ op: "build-step", feature: step, sketchFeature: sketch as never, color: "#336699", history });
      await survivesCopying({ op: "flat-pattern", project, bodyId });
      await survivesCopying({ op: "clash", assembly: project.assembly });
    }
  },
  {
    name: "A detailed body can be cut on a worker's small call stack",
    run: async () => {
      equal(await cutOnSmallStack(), "cut", "the Boolean walks its tree without calling itself, so the depth of the tree does not matter");
    }
  },
  {
    name: "Switching workspace during a rebuild keeps its result; editing the design drops it",
    run: async () => {
      const started = await plateWithCut();
      const elsewhere: WorkbenchProject = { ...started, activeWorkspace: started.activeWorkspace === "part" ? "drawing" : "part" };
      assert(sameDesign(started, elsewhere), "looking at another tab is not an edit");
      const renamed: WorkbenchProject = { ...started, name: "renamed" };
      assert(!sameDesign(started, renamed), "a changed field is");
      assert(!sameDesign(started, { ...started, part: { ...started.part } }), "so is a replaced part, whatever its revision says");
      const result: WorkbenchProject = { ...started, revision: started.revision + 1 };
      equal(onCurrentView(result, started, elsewhere).activeWorkspace, elsewhere.activeWorkspace, "the result does not pull the user back");
      equal(onCurrentView(result, started, started), result, "and is untouched when they stayed");
    }
  },
  {
    name: "Nothing on the page's side calls a rebuild or a Boolean directly: it goes through the worker",
    run: () => {
      const inWorker = reachableFrom(join(SOURCE, "rebuild/rebuild-worker.ts"));
      assert(inWorker.has(normalize(join(SOURCE, "design-regeneration.ts"))), "the walk reaches the rebuild itself");
      assert(!inWorker.has(normalize(join(SOURCE, "rebuild/rebuild-client.ts"))), "the worker must not import the client, or it would start workers of its own");
      for (const file of inWorker) assert(!/\b(?:window|document|localStorage)\./u.test(readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, "")), `${file} runs in a worker, which has no window or document`);
      for (const file of appModules()) {
        if (inWorker.has(file)) continue;
        for (const match of readFileSync(file, "utf8").matchAll(/^import \{([^}]*)\} from "(?:\.\.?\/)+([a-z0-9-]+)\.js";/gmu)) {
          const heavy = HEAVY[match[2]!] ?? [];
          const used = match[1]!.split(",").map((item) => item.trim()).filter((item) => heavy.includes(item.split(" as ")[0]!));
          assert(used.length === 0, `${file} imports ${used.join(", ")} from ${match[2]}: import it from rebuild/rebuild-client.js so it runs off the page's thread`);
        }
      }
    }
  }
];
