import { DEFAULT_GESTURE_SETTINGS, type GestureEngine, type GestureEngineStep, type GestureFrame } from "../apps/studio-web/src/gesture/contract.js";
import { DEFAULT_GESTURE_APP_SETTINGS } from "../apps/studio-web/src/gesture/gesture-settings.js";
import { GestureUiStore, INITIAL_GESTURE_UI } from "../apps/studio-web/src/gesture/gesture-store.js";
import { installScriptedFeed } from "../apps/studio-web/src/gesture/scripted-feed.js";
import { buildFrames, emptyFrames, handLandmarks } from "../apps/studio-web/src/gesture/test-feed.js";
import { GestureWorkSession } from "../apps/studio-web/src/gesture/work-session.js";
import type { HandLandmarkFrame } from "../apps/studio-web/src/ui/hand-landmarker-protocol.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import { RecordingDom, ScriptedEngine, StubEngine, standardPage } from "./gesture-kit.js";

function newSession(engine: GestureEngine, dom: RecordingDom, workspace: "sketch" | "part" = "sketch", store = new GestureUiStore()): { session: GestureWorkSession<string>; store: GestureUiStore; orbits: [number, number][] } {
  const orbits: [number, number][] = [];
  const session = new GestureWorkSession<string>({ engine, dom, workspace, store, onOrbit: (dx, dy) => orbits.push([dx, dy]) });
  return { session, store, orbits };
}

/** The recorded sequence: engage with an open palm over the first dock button, point, pinch, release. A hand at (0.15, 0.94) puts the cursor on the button. */
const CLICK_SEQUENCE = buildFrames([
  { pose: "open-palm", at: [0.15, 0.94], frames: 3 },
  { pose: "point", at: [0.15, 0.94], frames: 2 },
  { pose: "pinch", at: [0.15, 0.94], frames: 3 },
  { pose: "point", at: [0.15, 0.94], frames: 3 }
]);

export const handControlSessionTests: readonly TestCase[] = [
  {
    name: "Work session, recorded sequence: open palm, point, pinch, release goes through the stub engine and the dispatcher as moves, one press, one release and one click on the button under the hand",
    run: () => {
      const page = standardPage();
      const engine = new StubEngine();
      const { session, store } = newSession(engine, page);
      session.feedFrames(CLICK_SEQUENCE);
      equal(engine.steps.length, CLICK_SEQUENCE.length, "every frame reached the engine, in order");
      const names = page.summary();
      const downAt = names.indexOf("pointerdown@btn-line");
      const upAt = names.indexOf("pointerup@btn-line");
      assert(downAt > 0 && upAt > downAt, `the press and release are on the button, in order: ${names.join(" ")}`);
      equal(names.filter((name) => name === "pointerdown@btn-line").length, 1, "one press");
      equal(names.filter((name) => name === "click@btn-line").length, 1, "one click");
      assert(names.indexOf("click@btn-line") > upAt, "the click follows the release");
      assert(names.slice(0, downAt).every((name) => name === "pointermove@btn-line" || name === "mousemove@btn-line"), "before the press the hand only moved the pointer over the button");
      assert(!session.holding, "nothing is held at the end");
      assert(store.get().engaged, "the HUD store says the hand is engaged");
      equal(store.get().handCount, 1, "one hand");
      const cursor = store.cursor();
      assert(cursor.visible, "the ring is visible");
      near(cursor.x, 150, 1, "the ring is where the pointer is (x)");
      near(cursor.y, 200 + 0.9 * 600, 1, "the ring is where the pointer is (y)");
    }
  },
  {
    name: "Work session: a scripted feed through the installed event hook takes the same path as the camera, and only while the session is active",
    run: () => {
      const page = standardPage();
      const engine = new StubEngine();
      const { session } = newSession(engine, page);
      const target = new EventTarget();
      const remove = installScriptedFeed(target, session);
      const taken = !target.dispatchEvent(new CustomEvent("ps3d:gesture-frames", { detail: { frames: CLICK_SEQUENCE }, cancelable: true }));
      assert(taken, "the frames were taken");
      assert(page.summary().includes("click@btn-line"), "and clicked the button");
      session.dispose();
      const eventsBefore = page.events.length;
      const stepsBefore = engine.steps.length;
      const takenAfter = !target.dispatchEvent(new CustomEvent("ps3d:gesture-frames", { detail: { frames: CLICK_SEQUENCE }, cancelable: true }));
      assert(!takenAfter && page.events.length === eventsBefore && engine.steps.length === stepsBefore, "after the session ended (work mode off) the feed does nothing");
      remove();
    }
  },
  {
    name: "Work session, camera path: worker landmarks go through the tracker (mirroring undone), a missing hand is an empty frame, and settings reach the engine",
    run: () => {
      const page = standardPage();
      const engine = new StubEngine();
      const { session } = newSession(engine, page);
      assert(engine.settings.workAreaWidthPx === 1000 && engine.settings.workAreaHeightPx === 600, "the engine is told the work area size in pixels");
      assert(engine.settings.dominantHand === "right" && engine.settings.activeZone === DEFAULT_GESTURE_APP_SETTINGS.activeZone, "and the saved hand settings");
      near(engine.settings.smoothingMinCutoffHz ?? 0, DEFAULT_GESTURE_SETTINGS.smoothingMinCutoffHz, 1e-9, "default sensitivity leaves the filter alone");
      session.setSettings({ ...DEFAULT_GESTURE_APP_SETTINGS, dominantHand: "left", sensitivity: 2 });
      equal(engine.settings.dominantHand, "left", "a settings change is passed on");
      near(engine.settings.smoothingMinCutoffHz ?? 0, DEFAULT_GESTURE_SETTINGS.smoothingMinCutoffHz * 2, 1e-9, "sensitivity scales the cursor filter");

      const raw = handLandmarks("point", { at: [0.3, 0.5] });
      const workerFrame: HandLandmarkFrame = {
        frameId: 1,
        timestampMs: 500,
        frameWidth: 640,
        frameHeight: 480,
        handedness: "right",
        handednessScore: 0.95,
        landmarks: raw.map((point) => ({ x: 1 - point.x, y: point.y, z: point.z })),
        worldLandmarks: [],
        inferenceMs: 8
      };
      session.handleCameraFrame(workerFrame, 500);
      session.handleCameraFrame(null, 540);
      equal(engine.steps.length, 2, "a frame and a miss both reach the engine");
      near(engine.steps[0]!.hands[0]!.landmarks[0]!.x, raw[0]!.x, 1e-9, "the engine sees the camera image, not the worker's mirror");
      equal(engine.steps[1]!.hands.length, 0, "a missed frame has no hands");
    }
  },
  {
    name: "Work session: the engine saying engaged:false cancels a held press and a held modifier (no click, no stuck drag), even when it forgot to send the release",
    run: () => {
      const page = standardPage();
      page.capturesOnDown.add("canvas");
      const engine = new ScriptedEngine([
        [{ kind: "engaged", engaged: true }, { kind: "modifier", name: "constrain", down: true }, { kind: "press", button: "primary", x: 0.4, y: 0.2 }],
        [{ kind: "cursor", x: 0.5, y: 0.2, pose: "pinch", state: "pressed", dwell: 0 }],
        [{ kind: "engaged", engaged: false }]
      ]);
      const { session, store } = newSession(engine, page);
      const frames: GestureFrame[] = emptyFrames(3, 0);
      session.feedFrames(frames.slice(0, 2));
      assert(session.holding, "mid-drag the session holds a press");
      session.feedFrames(frames.slice(2));
      const names = page.summary();
      assert(names.includes("pointercancel@canvas"), "the press was cancelled where it was captured");
      assert(!names.some((name) => name.startsWith("click@") || name.startsWith("pointerup@")), "a cut-off press commits nothing");
      assert(names.includes("keyup@body"), "Shift was released");
      assert(!session.holding && !store.get().engaged, "nothing held, not engaged");
      equal(store.cursor().visible, false, "the ring is hidden");
    }
  },
  {
    name: "Work session: a workspace change, a reset (stopped camera), a lost window focus and a hidden tab each let go of a held press",
    run: () => {
      const cases: { readonly name: string; readonly release: (session: GestureWorkSession<string>, win: EventTarget, doc: EventTarget & { hidden: boolean }) => void }[] = [
        { name: "workspace change", release: (session) => session.setWorkspace("part") },
        { name: "reset", release: (session) => session.releaseAll() },
        { name: "window blur", release: (_session, win) => { win.dispatchEvent(new Event("blur")); } },
        { name: "page hide", release: (_session, win) => { win.dispatchEvent(new Event("pagehide")); } },
        { name: "hidden tab", release: (_session, _win, doc) => { doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); } }
      ];
      for (const entry of cases) {
        const page = standardPage();
        const engine = new StubEngine();
        const { session } = newSession(engine, page);
        const win = new EventTarget();
        const doc = Object.assign(new EventTarget(), { hidden: false });
        const remove = session.installGuards(win, doc);
        // Engage and pinch, and stay pinched.
        session.feedFrames(buildFrames([{ pose: "open-palm", at: [0.5, 0.6], frames: 3 }, { pose: "pinch", at: [0.5, 0.6], frames: 3 }]));
        assert(session.holding, `${entry.name}: the pinch is held before`);
        entry.release(session, win, doc);
        assert(!session.holding, `${entry.name}: released`);
        assert(page.summary().includes("pointercancel@canvas"), `${entry.name}: the press was cancelled`);
        assert(engine.resets >= 1, `${entry.name}: the engine lost its lock`);
        remove();
        win.dispatchEvent(new Event("blur"));
        equal(page.summary().filter((name) => name.startsWith("pointercancel")).length, 1, `${entry.name}: after the guards were removed nothing more happens`);
      }
    }
  },
  {
    name: "Work session: an engine that throws makes the session let go of everything, say so, and keep taking frames",
    run: () => {
      const page = standardPage();
      let calls = 0;
      const faulty: GestureEngine = {
        step: (): GestureEngineStep => {
          calls += 1;
          if (calls === 2) throw new Error("boom");
          return { intents: calls === 1 ? [{ kind: "engaged", engaged: true }, { kind: "press", button: "primary", x: 0.5, y: 0.5 }] : [], state: { engaged: true, mode: "tool", dominantPose: "pinch", supportPose: "none", pressed: true, handCount: 1 } };
        },
        reset: () => [],
        setSettings: () => undefined,
        setMode: () => undefined
      };
      const { session, store } = newSession(faulty, page);
      const frames = emptyFrames(3, 0);
      session.feedFrames(frames);
      assert(!session.holding, "the press the engine started was let go of");
      assert(store.get().refused.includes("let go"), "the hint says what happened");
      equal(calls, 3, "the third frame still reached the engine");
    }
  },
  {
    name: "Work session: a disposed session is inert, and a workspace change to the same workspace does nothing",
    run: () => {
      const page = standardPage();
      const engine = new StubEngine();
      const { session, store } = newSession(engine, page, "sketch");
      session.feedFrames(buildFrames([{ pose: "open-palm", at: [0.5, 0.6], frames: 3 }]));
      const resets = engine.resets;
      session.setWorkspace("sketch");
      equal(engine.resets, resets, "the same workspace is not a change");
      session.dispose();
      assert(!session.active, "disposed");
      const events = page.events.length;
      session.feedFrames(CLICK_SEQUENCE);
      session.handleCameraFrame(null, 1);
      equal(page.events.length, events, "no events after dispose");
      equal(store.get().engaged, false, "the store is cleared");
    }
  },
  {
    name: "Gesture store: intents drive the HUD state, the ring is placed in window pixels, and the refusal message clears with the next cursor",
    run: () => {
      const store = new GestureUiStore();
      const area = { left: 0, top: 100, width: 800, height: 400 };
      const toWindow = (x: number, y: number): { x: number; y: number } => ({ x: area.left + x * area.width, y: area.top + y * area.height });
      let notified = 0;
      store.subscribe(() => { notified += 1; });
      const cursors: number[] = [];
      store.subscribeCursor((cursor) => cursors.push(cursor.dwell));
      store.applyIntent({ kind: "engaged", engaged: true }, toWindow);
      store.applyIntent({ kind: "mode", mode: "view" }, toWindow);
      store.applyIntent({ kind: "cursor", x: 0.5, y: 0.5, pose: "pinch", state: "dwell", dwell: 1.7 }, toWindow);
      store.applyIntent({ kind: "label", text: "thumbs-up", hand: "dominant" }, toWindow);
      const state = store.get();
      assert(state.engaged && state.mode === "view" && state.pose === "pinch" && state.pointerState === "dwell" && state.label === "thumbs-up", "state follows the intents");
      equal(store.cursor().x, 400, "ring x");
      equal(store.cursor().y, 300, "ring y");
      equal(store.cursor().dwell, 1, "the dwell fraction is held to 1");
      assert(notified >= 4 && cursors.length === 1, "listeners are told, the cursor listener only for cursor moves");
      store.refuse("Undo is not available right now.");
      equal(store.get().refused, "Undo is not available right now.", "refusal is shown");
      store.applyIntent({ kind: "cursor", x: 0.5, y: 0.5, pose: "point", state: "hover", dwell: 0 }, toWindow);
      equal(store.get().refused, "", "the next cursor frame clears it");
      store.applyIntent({ kind: "label", text: "refused: nothing to undo", hand: "dominant" }, toWindow);
      assert(store.get().refused.startsWith("refused"), "an engine label that starts with refused is shown as a refusal");
      store.applyIntent({ kind: "engaged", engaged: false }, toWindow);
      equal(store.cursor().visible, false, "losing control hides the ring");
      store.clearHands();
      assert(!store.get().engaged && store.get().handCount === 0 && store.get().label === "", "clearHands resets what is seen");
      equal(INITIAL_GESTURE_UI.workMode, false, "work mode starts off");
    }
  }
];
