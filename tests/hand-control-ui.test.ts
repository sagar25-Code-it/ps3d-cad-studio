import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveSketchHotkey, rebindKey, DEFAULT_SKETCH_KEYMAP, type SketchHotkeyContext } from "../packages/workbench-sketch/src/hotkeys.js";
import { runGestureCommand, setGestureCommandRunner } from "../apps/studio-web/src/gesture/command-bridge.js";
import { dockItemsFor, keyEventForSpec, runDockItem, sketchKeyEvent, type DockItem } from "../apps/studio-web/src/gesture/dock-model.js";
import { createRegisteredGestureEngine, gestureEngineAvailable, registerGestureEngineFactory, subscribeGestureEngineRegistry } from "../apps/studio-web/src/gesture/engine-registry.js";
import { GESTURE_GUIDE } from "../apps/studio-web/src/gesture/guide-data.js";
import {
  DEFAULT_GESTURE_APP_SETTINGS,
  GESTURE_SETTINGS_KEY,
  engineSettingsOf,
  normalizeGestureSettings,
  parseGestureSettings,
  serializeGestureSettings
} from "../apps/studio-web/src/gesture/gesture-settings.js";
import { gestureUi, gestureWorkspaceOf, hintFor, INITIAL_GESTURE_UI, magnetismFor, type GestureUiState } from "../apps/studio-web/src/gesture/gesture-store.js";
import { SKETCH_MARKING_TOOLS } from "../apps/studio-web/src/ui/marking-menu.js";
import { GestureDock } from "../apps/studio-web/src/ui/GestureDock.js";
import { GestureGuide } from "../apps/studio-web/src/ui/GestureGuide.js";
import { GestureHud } from "../apps/studio-web/src/ui/GestureHud.js";
import { GestureSettingsForm } from "../apps/studio-web/src/ui/GestureSettingsForm.js";
import { DEFAULT_GESTURE_SETTINGS } from "../apps/studio-web/src/gesture/contract.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";
import { StubEngine } from "./gesture-kit.js";

const SKETCH_CONTEXT: SketchHotkeyContext = { tool: "select", pendingPoints: 0, selectionCount: 0, curveSelectionCount: 0, dimensionMode: false, editToolActive: false, pickingRelation: false, dragging: false, dynamicFieldCount: 0 };

/** Runs `body` with the global hand-control state set, and puts it back. */
function withUi(patch: Partial<GestureUiState>, body: () => void): void {
  gestureUi.set(patch);
  try { body(); } finally { gestureUi.set(INITIAL_GESTURE_UI); }
}

function tableRows(markdown: string, heading: string): string[][] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === heading);
  assert(start >= 0, `the document has the heading ${heading}`);
  const rows: string[][] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (line === "") { if (rows.length > 0) break; continue; }
    if (!line.startsWith("|")) { if (rows.length > 0) break; continue; }
    const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
    if (cells.every((cell) => /^-+$/.test(cell))) continue;
    rows.push(cells);
  }
  return rows.slice(1);
}

const GESTURE_CSS = readFileSync("apps/studio-web/src/styles/gesture.css", "utf8");

export const handControlUiTests: readonly TestCase[] = [
  {
    name: "Dock: each context lists its commands (sketch, part, others), nothing shows with work mode off, and every button is at least 56 px tall with text of 12 px or more",
    run: () => {
      equal(renderToStaticMarkup(createElement(GestureDock)), "", "work mode off: no dock");
      const labels = (workspace: Parameters<typeof dockItemsFor>[0]): string => dockItemsFor(workspace).map((item) => item.label).join(", ");
      equal(labels("sketch"), "Line, Rectangle, Circle, Arc, Trim, Dimension, Finish Sketch, Undo", "the sketch dock");
      equal(labels("part"), "Sketch, Extrude, Revolve, Fillet, Hole, Measure, Undo", "the part dock");
      for (const other of ["assembly", "surface", "vehicle"] as const) equal(labels(other), "Fit, Undo", `${other} dock`);
      withUi({ workMode: true, workspace: "sketch" }, () => {
        const html = renderToStaticMarkup(createElement(GestureDock));
        assert(html.includes('aria-label="Hand control commands"') && html.includes("Finish Sketch") && html.includes("Arc"), "the sketch dock renders");
        equal((html.match(/gesture-dock-button/g) ?? []).length - (html.match(/gesture-dock-button gesture-dock-/g) ?? []).length, 0, "every button has the dock class");
        equal((html.match(/<button/g) ?? []).length, 8, "eight buttons in a sketch");
      });
      withUi({ workMode: true, workspace: "assembly" }, () => {
        equal((renderToStaticMarkup(createElement(GestureDock)).match(/<button/g) ?? []).length, 2, "two buttons elsewhere");
      });
      const rule = /\.studio-app \.gesture-dock-button \{([^}]*)\}/.exec(GESTURE_CSS)?.[1] ?? "";
      const height = Number(/\bheight: (\d+)px/.exec(rule)?.[1]);
      const font = Number(/font-size: (\d+(?:\.\d+)?)px/.exec(rule)?.[1]);
      assert(height >= 56, `buttons are at least 56 px tall: ${height}`);
      assert(font >= 12, `button text is at least 12 px: ${font}`);
    }
  },
  {
    name: "Dock: every command button is a command the app really runs (the context-command ids App.tsx handles), and sketch-key buttons resolve through the live keymap",
    run: () => {
      const app = readFileSync("apps/studio-web/src/App.tsx", "utf8");
      const seen = new Set<string>();
      for (const workspace of ["sketch", "part", "assembly"] as const) {
        for (const item of dockItemsFor(workspace)) {
          if (item.action.kind !== "command") continue;
          const id = item.action.commandId;
          seen.add(id);
          const handled = id in SKETCH_MARKING_TOOLS || app.includes(`commandId === "${id}"`);
          assert(handled, `App.tsx handles the command ${id} (dock button ${item.label})`);
        }
      }
      assert(seen.size >= 12, `the docks use ${seen.size} distinct commands`);
      const arc = dockItemsFor("sketch").find((item) => item.id === "arc")!;
      assert(arc.action.kind === "sketch-key" && arc.action.commandId === "tool:arc", "Arc is the sketch keymap's arc tool");
      const event = sketchKeyEvent("tool:arc")!;
      const resolved = resolveSketchHotkey({ key: event.key, code: event.code, ctrl: false, meta: false, alt: false, shift: event.shiftKey }, SKETCH_CONTEXT);
      assert(resolved?.kind === "tool" && resolved.tool === "arc", "the key the dock sends starts the arc tool");
      const moved = rebindKey(DEFAULT_SKETCH_KEYMAP, "tool:arc", "Shift+Z", { replace: true });
      assert(moved.ok, "the keymap can be rebound");
      if (moved.ok) {
        const again = sketchKeyEvent("tool:arc", moved.keymap)!;
        assert(again.shiftKey && again.key === "Z", "a rebound key follows on the dock");
        const unbound = rebindKey(DEFAULT_SKETCH_KEYMAP, "tool:arc", undefined);
        assert(unbound.ok && sketchKeyEvent("tool:arc", unbound.ok ? unbound.keymap : DEFAULT_SKETCH_KEYMAP) === undefined, "an unbound command has no key");
      }
      equal(JSON.stringify(keyEventForSpec("Shift+R")), JSON.stringify({ key: "R", code: "KeyR", shiftKey: true }), "Shift+R");
      equal(JSON.stringify(keyEventForSpec("f9")), JSON.stringify({ key: "F9", code: "F9", shiftKey: false }), "F9");
      equal(keyEventForSpec("Ctrl+Q"), undefined, "a spec that is not a letter or function key is refused");
    }
  },
  {
    name: "Dock: pressing a button runs its command by id, presses the sketch key for a keyed tool, and a button that cannot run says why instead of doing nothing",
    run: () => {
      const ran: string[] = [];
      const keys: string[] = [];
      const deps = { runCommand: (id: string): boolean => { ran.push(id); return true; }, pressKey: (event: { key: string }): void => { keys.push(event.key); } };
      const find = (workspace: Parameters<typeof dockItemsFor>[0], id: string): DockItem => dockItemsFor(workspace).find((item) => item.id === id)!;
      assert(runDockItem(find("sketch", "line"), deps).ok, "Line runs");
      assert(runDockItem(find("sketch", "finish"), deps).ok, "Finish Sketch runs");
      assert(runDockItem(find("part", "extrude"), deps).ok, "Extrude runs");
      assert(runDockItem(find("part", "undo"), deps).ok, "Undo runs");
      equal(ran.join(","), "sketch.tool.line,sketch.finish,feature.extrude,history.undo", "by command id");
      assert(runDockItem(find("sketch", "arc"), deps).ok, "Arc runs");
      equal(keys.join(","), "a", "through its key");
      const refused = runDockItem(find("part", "fillet"), { ...deps, runCommand: () => false });
      assert(!refused.ok && refused.reason.includes("Fillet"), "no runner: a reason naming the button");
      const unbound = rebindKey(DEFAULT_SKETCH_KEYMAP, "tool:arc", undefined);
      if (unbound.ok) {
        const noKey = runDockItem(find("sketch", "arc"), { ...deps, keymap: unbound.keymap });
        assert(!noKey.ok && noKey.reason.includes("Shortcuts"), "an unbound key says where to set one");
      }
      equal(runGestureCommand("history.undo"), false, "the bridge has no runner until the shell registers one");
      const bridged: string[] = [];
      setGestureCommandRunner((id) => bridged.push(id));
      assert(runGestureCommand("view.fit") && bridged[0] === "view.fit", "the registered runner is called");
      setGestureCommandRunner(undefined);
      equal(runGestureCommand("view.fit"), false, "and can be removed");
    }
  },
  {
    name: "Guide: the cheat sheet carries exactly the gesture tables of docs/HAND_GESTURES.md, renders only in work mode when opened, and is bounded and scrolls",
    run: () => {
      const markdown = readFileSync("docs/HAND_GESTURES.md", "utf8");
      const dominant = tableRows(markdown, "### Dominant hand (pointer)");
      const support = tableRows(markdown, "### Support hand (camera and modifier)");
      const both = tableRows(markdown, "### Two hands together");
      const byId = (id: string) => GESTURE_GUIDE.find((section) => section.id === id)!;
      equal(byId("dominant").rows.length, dominant.length, "same number of pointer-hand rows");
      byId("dominant").rows.forEach((row, index) => {
        equal(row.gesture, dominant[index]![0]!, `pointer row ${index}: gesture`);
        equal(row.mouse, dominant[index]![1]!, `pointer row ${index}: mouse equivalent`);
        equal(row.effect, dominant[index]![2]!, `pointer row ${index}: effect`);
      });
      equal(byId("support").rows.length, support.length, "same number of support-hand rows");
      byId("support").rows.forEach((row, index) => {
        equal(row.gesture, support[index]![0]!, `support row ${index}: gesture`);
        equal(row.mouse, support[index]![1]!, `support row ${index}: mouse equivalent`);
        equal(row.effect, support[index]![2]!, `support row ${index}: effect`);
      });
      equal(byId("both").rows.length, both.length, "same number of two-hand rows");
      byId("both").rows.forEach((row, index) => {
        equal(row.gesture, both[index]![0]!, `two-hand row ${index}: gesture`);
        equal(row.effect, both[index]![1]!, `two-hand row ${index}: effect`);
      });

      equal(renderToStaticMarkup(createElement(GestureGuide)), "", "closed: nothing");
      withUi({ workMode: false, guideOpen: true }, () => equal(renderToStaticMarkup(createElement(GestureGuide)), "", "work mode off: nothing even if flagged open"));
      withUi({ workMode: true, guideOpen: true }, () => {
        const html = renderToStaticMarkup(createElement(GestureGuide));
        assert(html.includes('class="gesture-guide"') && html.includes("Pinch-middle") && html.includes("Thumbs-down") && html.includes("Fist and move"), "the tables are on the sheet");
        equal((html.match(/<tr>/g) ?? []).length, GESTURE_GUIDE.reduce((count, section) => count + section.rows.length, 0) + GESTURE_GUIDE.length, "a header row and the data rows per table");
        assert(html.includes('aria-label="Close the guide"'), "it has a close button");
      });
      const rule = /\.studio-app \.gesture-guide \{([^}]*)\}/.exec(GESTURE_CSS)?.[1] ?? "";
      assert(/position: fixed/.test(rule) && /max-height: max\(\d+px, calc\(100dvh - 208px - var\(--gesture-base, 44px\) - 160px\)\)/.test(rule) && /overflow: hidden/.test(rule), "fixed, bounded by the window height and ending above the status bar and the dock");
      assert(/\.gesture-guide-body \{[^}]*overflow: auto/.test(GESTURE_CSS), "the body scrolls inside");
      assert(/z-index: 29/.test(rule), "under the command panel (30), so it can never cover the OK button");
    }
  },
  {
    name: "HUD: the ring and the status bar render in work mode (mode in large letters, pose, hint, guide button), the ring never takes pointer events, refusal turns the ring red",
    run: () => {
      equal(renderToStaticMarkup(createElement(GestureHud)), "", "work mode off: nothing");
      withUi({ workMode: true, engaged: true, mode: "view", pose: "fist", handCount: 1, label: "fist" }, () => {
        const html = renderToStaticMarkup(createElement(GestureHud));
        assert(html.includes("VIEW MODE") && html.includes("fist") && html.includes("1 hand"), "mode, pose and hands");
        assert(html.includes("gesture-ring") && html.includes("hidden") && html.includes("stroke-dasharray"), "the ring with its dwell circle, hidden until a hand shows");
        assert(html.includes("View mode: pinch and move = orbit"), "the hint for view mode");
        assert(html.includes('role="status"') && html.includes("data-gesture-guide-toggle"), "a live region and the guide button");
      });
      withUi({ workMode: true, engaged: false, handCount: 0 }, () => {
        const html = renderToStaticMarkup(createElement(GestureHud));
        assert(html.includes("TOOL MODE") && html.includes("waiting for an open palm") && html.includes("no hand"), "not engaged yet");
      });
      withUi({ workMode: true, engaged: true, refused: "Extrude is not available right now." }, () => {
        const html = renderToStaticMarkup(createElement(GestureHud));
        assert(html.includes("gesture-ring refused") && html.includes("Extrude is not available right now."), "the refusal is shown on the ring and in the hint");
      });
      assert(/\.gesture-ring \{[^}]*pointer-events: none/.test(GESTURE_CSS), "the ring is never a target");
      assert(/\.gesture-ring\[data-state="pressed"\]/.test(GESTURE_CSS) && /\.gesture-ring\[data-state="dwell"\]/.test(GESTURE_CSS), "ring colours for pressed and dwell");
    }
  },
  {
    name: "Hints: one line for every state, empty while work mode is off",
    run: () => {
      const base = { workMode: true, engaged: true, mode: "tool", pointerState: "hover", handCount: 1, pressed: false, refused: "" } as const;
      equal(hintFor({ ...base, workMode: false }), "", "off");
      assert(hintFor({ ...base, engaged: false, handCount: 0 }).includes("open palm"), "start");
      assert(hintFor({ ...base, engaged: false, handCount: 1 }).includes("still"), "palm seen");
      assert(hintFor(base).includes("pinch = click"), "tool mode");
      assert(hintFor({ ...base, pressed: true }).includes("drag"), "pinched");
      assert(hintFor({ ...base, pointerState: "dwell" }).includes("Hold still"), "dwell");
      assert(hintFor({ ...base, mode: "view" }).includes("View mode"), "view mode");
      assert(hintFor({ ...base, handCount: 2 }).includes("Support hand"), "two hands");
      equal(hintFor({ ...base, refused: "Nope." }), "Nope.", "a refusal wins");
      for (const state of [base, { ...base, mode: "view" as const }, { ...base, handCount: 2 as const }]) assert(!hintFor(state).includes("\n"), "one line");
    }
  },
  {
    name: "Settings: defaults (right hand, 70 percent zone, 28 px magnetism, swipe on), garbage is repaired, numbers are kept in range, and the engine gets the mapped values",
    run: () => {
      equal(DEFAULT_GESTURE_APP_SETTINGS.magnetismPx, 28, "magnetism default 28 px");
      equal(DEFAULT_GESTURE_APP_SETTINGS.dominantHand, "right", "dominant hand");
      near(DEFAULT_GESTURE_APP_SETTINGS.activeZone, DEFAULT_GESTURE_SETTINGS.activeZone, 1e-12, "the zone matches the engine default");
      assert(DEFAULT_GESTURE_APP_SETTINGS.swipeUndoRedo === DEFAULT_GESTURE_SETTINGS.swipeUndoRedo, "swipe matches the engine default");
      equal(parseGestureSettings(null), DEFAULT_GESTURE_APP_SETTINGS, "nothing stored");
      equal(parseGestureSettings("not json {"), DEFAULT_GESTURE_APP_SETTINGS, "garbage text");
      const odd = normalizeGestureSettings({ dominantHand: "both", activeZone: 5, magnetismPx: -3, swipeUndoRedo: "yes", sensitivity: Number.NaN, extra: 1 });
      assert(odd.dominantHand === "right" && odd.activeZone === 1 && odd.magnetismPx === 9 && odd.swipeUndoRedo === true && odd.sensitivity === 1, `repaired: ${JSON.stringify(odd)}`);
      const low = normalizeGestureSettings({ activeZone: 0.1, sensitivity: 0.1, magnetismPx: 500 });
      assert(low.activeZone === 0.4 && low.sensitivity === 0.5 && low.magnetismPx === 60, "limits");
      const round = parseGestureSettings(serializeGestureSettings({ ...DEFAULT_GESTURE_APP_SETTINGS, dominantHand: "left", magnetismPx: 40 }));
      assert(round.dominantHand === "left" && round.magnetismPx === 40, "survives save and load");
      assert(GESTURE_SETTINGS_KEY.startsWith("ps3d.") && !serializeGestureSettings(DEFAULT_GESTURE_APP_SETTINGS).includes("extra"), "a namespaced key and only known fields");
      const engine = engineSettingsOf({ ...DEFAULT_GESTURE_APP_SETTINGS, dominantHand: "left", activeZone: 0.5, swipeUndoRedo: false, sensitivity: 1.5 }, { width: 800.4, height: 500.6 }, DEFAULT_GESTURE_SETTINGS);
      assert(engine.dominantHand === "left" && engine.activeZone === 0.5 && engine.swipeUndoRedo === false, "hand, zone and swipe");
      near(engine.smoothingMinCutoffHz ?? 0, DEFAULT_GESTURE_SETTINGS.smoothingMinCutoffHz * 1.5, 1e-9, "sensitivity scales the filter");
      assert(engine.workAreaWidthPx === 800 && engine.workAreaHeightPx === 501, "work area in whole pixels");
    }
  },
  {
    name: "Settings form: offers pointer hand, active zone, magnetism, sensitivity and swipe undo / redo with their limits, and its text is 12 px or more",
    run: () => {
      const html = renderToStaticMarkup(createElement(GestureSettingsForm, { settings: DEFAULT_GESTURE_APP_SETTINGS, onChange: () => undefined }));
      for (const text of ["Pointer hand", "Active zone", "Magnetism", "Sensitivity", "Palm swipe left / right = Undo / Redo", "Reset to defaults", "70%", "28 px"]) assert(html.includes(text), `the form shows ${text}`);
      assert(html.includes('min="9"') && html.includes('max="60"') && html.includes('min="0.4"') && html.includes('min="0.5"'), "range limits");
      assert(html.includes('aria-pressed="true"'), "the chosen hand is marked");
      const small = /font-size:\s*(?:0\.\d+rem|(?:[0-9]|1[01])(?:\.\d+)?px)/.exec(GESTURE_CSS);
      equal(small, null, "no text under 12 px anywhere in the hand-control styles");
    }
  },
  {
    name: "Magnetism: off means the mouse reach, on means the larger setting (never smaller), and the Sketch workspace takes both from the one hook",
    run: () => {
      const off = magnetismFor({ workMode: false, magnetismPx: 28 }, 9, 10);
      assert(!off.active && off.snapPx === 9 && off.pickPx === 10, "mouse values while off");
      const on = magnetismFor({ workMode: true, magnetismPx: 28 }, 9, 10);
      assert(on.active && on.snapPx === 28 && on.pickPx === 28, "28 px while on");
      const small = magnetismFor({ workMode: true, magnetismPx: 5 }, 9, 10);
      assert(small.snapPx === 9 && small.pickPx === 10, "a small setting never goes below the mouse values");
      const sketch = readFileSync("apps/studio-web/src/workspaces/SketchWorkspace.tsx", "utf8");
      assert(sketch.includes("useGestureMagnet(SNAP_PIXELS_MOUSE, PICK_PIXELS_MOUSE)") && sketch.includes("const SNAP_PIXELS = magnet.snapPx;") && sketch.includes("const PICK_PIXELS = magnet.pickPx;"), "the sketch's snap and pick pixels come from the hook");
      assert(sketch.includes("canvasHitSizes(coarsePointer || magnet.active)"), "the drag handles get their larger hit areas too");
      assert(/const SNAP_PIXELS_MOUSE = 9;/.test(sketch) && /const PICK_PIXELS_MOUSE = 10;/.test(sketch), "the mouse values are unchanged");
    }
  },
  {
    name: "Workspaces: gestures are offered in sketch, part, assembly, surface and vehicle only; the app mounts one control for all of them, outside the 3D stage",
    run: () => {
      for (const id of ["sketch", "part", "assembly", "surface", "vehicle"]) assert(gestureWorkspaceOf(id) === id, `${id} is a gesture workspace`);
      for (const id of ["drawing", "electrical", "automate", "render", "nonsense"]) equal(gestureWorkspaceOf(id), undefined, `${id} is not`);
      const app = readFileSync("apps/studio-web/src/App.tsx", "utf8");
      const stage = app.slice(app.indexOf('className="workspace-canvas model-stage"'), app.indexOf("<ViewportChrome"));
      assert(!stage.includes("<CameraGestureControl"), "the control is not inside the 3D stage (it would unmount when the workspace changes)");
      assert(app.includes("<GestureLayer workspace=") && app.includes("runCommand={runContextCommand}"), "the layer gets the marking menu's command runner");
      const control = readFileSync("apps/studio-web/src/ui/CameraGestureControl.tsx", "utf8");
      assert(control.includes('"sketch" | "part" | "assembly" | "surface" | "vehicle"'), "the control accepts the sketch workspace");
      assert(control.includes('type CameraControlMode = "orbit" | "explode" | "work"'), "work is a third mode beside orbit and explode");
      assert(control.includes("handLandmarker") === false && !/new Worker\(/.test(control.replace(/new Worker\(new URL\("\.\/hand-landmarker-worker\.ts"/, "")), "the camera and worker code is not duplicated");
    }
  },
  {
    name: "Engine registry: work mode is unavailable until an engine factory is registered, each session gets its own engine, and listeners hear about changes",
    run: () => {
      equal(gestureEngineAvailable(), false, "no engine in this package");
      equal(createRegisteredGestureEngine(), undefined, "so none is created");
      let heard = 0;
      const heardCount = (): number => heard;
      const stop = subscribeGestureEngineRegistry(() => { heard += 1; });
      const seen: unknown[] = [];
      registerGestureEngineFactory((settings) => { seen.push(settings); return new StubEngine(); });
      assert(gestureEngineAvailable() && heardCount() === 1, "registered and announced");
      const first = createRegisteredGestureEngine({ dominantHand: "left" });
      const second = createRegisteredGestureEngine();
      assert(first !== undefined && second !== undefined && first !== second, "a new engine each time");
      equal(JSON.stringify(seen[0]), JSON.stringify({ dominantHand: "left" }), "the settings are passed on");
      registerGestureEngineFactory(undefined);
      assert(!gestureEngineAvailable() && heardCount() === 2, "removed and announced");
      stop();
    }
  },
  {
    name: "Engine install: the browser entry registers the real engine, so work mode is live in the app",
    run: async () => {
      const entry = readFileSync("apps/studio-web/src/main.tsx", "utf8");
      assert(/registerGestureEngineFactory\(\(settings\) => createGestureEngine\(settings\)\)/u.test(entry), "main.tsx installs the engine factory");
      assert(entry.includes('from "./gesture/engine.js"') && entry.includes('from "./gesture/engine-registry.js"'), "from the engine and the registry");
      // The factory it installs really is an engine: the same call the entry makes, against the real engine.
      const { createGestureEngine } = await import("../apps/studio-web/src/gesture/engine.js");
      const engine = createGestureEngine({ workAreaWidthPx: 900, workAreaHeightPx: 600 });
      assert(["step", "reset", "setSettings", "setMode"].every((name) => typeof (engine as unknown as Record<string, unknown>)[name] === "function"), "the real engine meets the contract the app calls");
      // The tracker hands the engine the camera image as it came, so the engine's own mirroring (its default) is what the app wants.
      const tracker = readFileSync("apps/studio-web/src/gesture/hand-tracker.ts", "utf8");
      assert(/x is flipped back here/u.test(tracker), "and the tracker un-mirrors the worker's landmarks, so mirrorX stays at its default");
    }
  },
  {
    name: "Styles: the hand-control sheet is loaded before the responsive sheet, is fixed-position and bounded, and stacks above the timeline (30) and below dialogs (160)",
    run: () => {
      const sheet = readFileSync("apps/studio-web/src/styles.css", "utf8");
      assert(sheet.indexOf("gesture.css") > 0 && sheet.indexOf("gesture.css") < sheet.indexOf("responsive.css"), "imported before responsive.css");
      const zOf = (selector: string): number => Number(new RegExp(`${selector.replace(/[.[\]]/g, "\\$&")} \\{[^}]*?z-index: (\\d+)`).exec(GESTURE_CSS)?.[1]);
      assert(zOf(".studio-app .gesture-dock") > 30 && zOf(".studio-app .gesture-dock") < 160, "dock above the timeline strip and the command panel (30)");
      assert(zOf(".studio-app .gesture-status") > 30 && zOf(".studio-app .gesture-status") < 160, "status bar likewise");
      assert(zOf(".studio-app .camera-gesture-panel.gesture-fixed") < 30 && zOf(".studio-app .camera-gesture-launcher.gesture-fixed") < 30 && zOf(".studio-app .gesture-guide") < 30, "the camera panel, its launcher and the guide stay under the command panel (30), as the camera panel always did, so none can cover its OK button");
      assert(zOf(".studio-app .gesture-ring") > 160, "the ring is above dialogs so a hand can reach their buttons");
      for (const selector of [".gesture-dock", ".gesture-status", ".gesture-ring", ".gesture-guide", ".camera-gesture-panel.gesture-fixed", ".camera-gesture-launcher.gesture-fixed"]) {
        const rule = new RegExp(`\\.studio-app ${selector.replace(/\./g, "\\.")} \\{([^}]*)\\}`).exec(GESTURE_CSS)?.[1] ?? "";
        assert(/position: fixed/.test(rule), `${selector} is fixed-position`);
      }
      const dock = /\.studio-app \.gesture-dock \{([^}]*)\}/.exec(GESTURE_CSS)?.[1] ?? "";
      assert(/bottom: var\(--gesture-base, 44px\)/.test(dock) && /width: min\(760px, calc\(100vw - 32px\)\)/.test(dock), "the dock sits above the timeline strip and inside the window");
      assert(/\.studio-app\[data-timeline="on"\] \{ --gesture-base: 90px; \}/.test(GESTURE_CSS), "with the timeline strip showing (34 + 46 + a gap) the dock moves up");
      const panel = /\.studio-app \.camera-gesture-panel\.gesture-fixed \{([^}]*)\}/.exec(GESTURE_CSS)?.[1] ?? "";
      assert(/max-height: max\(180px, calc\(100dvh - 208px/.test(panel) && /overflow: auto/.test(panel), "the camera panel is bounded by the window height and scrolls");
      assert(!/\beval\(|console\./.test(GESTURE_CSS), "nothing forbidden");
    }
  },
  {
    name: "Layout at 1024 x 640: the dock and the status bar sit inside the window above the timeline strip, and the command panel is shortened so its OK stays clear of them",
    run: () => {
      // The numbers come from the style sheets themselves, so a change to either side is caught here.
      const dockRule = /\.studio-app \.gesture-dock \{([^}]*)\}/.exec(GESTURE_CSS)?.[1] ?? "";
      const buttonRule = /\.studio-app \.gesture-dock-button \{([^}]*)\}/.exec(GESTURE_CSS)?.[1] ?? "";
      const statusRule = /\.studio-app \.gesture-status \{([^}]*)\}/.exec(GESTURE_CSS)?.[1] ?? "";
      const px = (rule: string, property: string): number => Number(new RegExp(`(?:^|[\\s;])${property}: (\\d+)px`).exec(rule)?.[1]);
      const timeline = readFileSync("apps/studio-web/src/styles/timeline.css", "utf8");
      const strip = /\.timeline-bar \{[^}]*bottom: (\d+)px;[^}]*height: (\d+)px/.exec(timeline);
      assert(strip !== null, "the timeline strip's bottom and height are readable");
      const stripTop = Number(strip![1]) + Number(strip![2]);
      const base = Number(/\.studio-app\[data-timeline="on"\] \{ --gesture-base: (\d+)px; \}/.exec(GESTURE_CSS)?.[1]);
      assert(base > stripTop, `the dock (${base} px from the bottom) clears the strip's top (${stripTop} px from the bottom)`);
      const dockHeight = px(buttonRule, "height") + 16 + 2;
      const statusHeight = px(statusRule, "max-height");
      assert(px(buttonRule, "height") >= 56, "buttons are at least 56 px tall");
      const statusTop = base + dockHeight + statusHeight;
      const reserve = Number(/--gesture-reserve: (\d+)px/.exec(GESTURE_CSS)?.[1]);
      // The command panel's bottom is about 12 px above the strip without hand control; the reserve lifts it by that much.
      assert(stripTop + 12 + reserve >= statusTop, `the shortened command panel ends (${stripTop + 12 + reserve} px from the bottom) above the status bar's top (${statusTop} px)`);
      // The vertical room the window leaves between the chrome above the canvas (about 220 px) and the status bar's top.
      assert(640 - statusTop > 220, `at 640 px tall the status bar's top (${640 - statusTop} px from the top) is below the ribbon and menus`);
      assert(/width: min\(760px, calc\(100vw - 32px\)\)/.test(dockRule), "inside the window width");
      assert(/\.studio-app:has\(\.gesture-dock\) \.command-panel \{[^}]*max-height: min\(calc\(100% - 24px - var\(--gesture-reserve\)\), calc\(100dvh - 300px - var\(--gesture-reserve\)\)\)/.test(GESTURE_CSS), "the command panel is shortened while the dock shows");
      assert(/\.studio-app:has\(\.gesture-dock\) \.command-panel footer \{[^}]*position: sticky;[^}]*bottom: 0/.test(GESTURE_CSS), "its OK footer stays pinned while the rest scrolls");
    }
  }
];
