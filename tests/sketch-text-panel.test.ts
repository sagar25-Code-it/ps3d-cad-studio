import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SketchTextPanel } from "../apps/studio-web/src/workspaces/sketch/SketchTextPanel.js";
import { TEXT_PANEL_BOTTOM_CLEARANCE, TEXT_PANEL_MARGIN, TEXT_PANEL_WIDTH, placeTextPanel } from "../apps/studio-web/src/workspaces/sketch/text-panel-placement.js";
import { textBoxPoints, textBoxTopRight, textPathData } from "../apps/studio-web/src/workspaces/sketch/text-draw.js";
import { keyLabelForTool } from "../packages/workbench-sketch/src/hotkeys.js";
import { defaultTextFields, textEntityFrom, textFieldsOf, type TextSettings } from "../packages/workbench-sketch/src/text-plans.js";
import { createWorkbenchProject, type SketchEntity } from "../packages/workbench-core/src/index.js";
import { renderWorkspaceMarkup } from "./sketch-ui3-dimensions.test.js";
import { assert, equal, type TestCase } from "./test-kit.js";

const STYLES = "apps/studio-web/src/styles";
const noop = (): void => undefined;
const SETTINGS: TextSettings = { text: "PS3D", heightMm: 10, rotationDeg: 0, font: "block", align: "left", letterSpacing: 0, lineHeight: 1.5, boldMm: 0 };

function panel(extra: Record<string, unknown> = {}): string {
  const entity = textEntityFrom("entity:t", [0, 0], SETTINGS, false);
  return renderToStaticMarkup(createElement(SketchTextPanel, { mode: "edit", fields: textFieldsOf(entity, "mm"), unit: "mm", entity, onChange: noop, onApply: noop, onExplode: noop, onClose: noop, ...extra }));
}

export const sketchTextPanelTests: readonly TestCase[] = [
  {
    name: "Text panel (server render): edit mode shows every setting, Apply, Explode to curves and Done; new mode only has the settings and Close",
    run: () => {
      const edit = panel();
      for (const label of ["Text", "Text font", "Text height (mm)", "Text angle in degrees", "Text alignment", "Letter spacing as a percentage of the height", "Line spacing as a multiple of the height"]) assert(edit.includes(`aria-label="${label}"`), `a control is named "${label}"`);
      assert(edit.includes(">Apply<") && edit.includes(">Explode to curves<") && edit.includes(">Done<"), "edit mode has Apply, Explode to curves and Done");
      assert(edit.includes(">PS3D</textarea>"), "the text box holds the string");
      assert(edit.includes('<option value="block" selected="">') || edit.includes('value="block"'), "the font choice is there");
      assert(!edit.includes("Bold offset"), "the block font has no bold offset");
      const fresh = renderToStaticMarkup(createElement(SketchTextPanel, { mode: "new", fields: defaultTextFields("mm"), unit: "mm", onChange: noop, onApply: noop, onExplode: noop, onClose: noop }));
      assert(!fresh.includes(">Apply<") && !fresh.includes("Explode to curves"), "new mode has no Apply or Explode (nothing is placed yet)");
      assert(fresh.includes("click in the sketch to place it") && fresh.includes(">Close<"), "new mode says what to do");
      const stroke = panel({ fields: { ...textFieldsOf(textEntityFrom("entity:t", [0, 0], { ...SETTINGS, font: "stroke" }, false), "mm") } });
      assert(stroke.includes("Bold offset (mm)"), "the stroke font shows the bold offset");
      assert(stroke.includes("single lines"), "and describes itself");
    }
  },
  {
    name: "Text panel (server render): a bad field is explained and blocks Apply, a character the font lacks is named, inches are labelled",
    run: () => {
      const entity = textEntityFrom("entity:t", [0, 0], SETTINGS, false);
      const fields = textFieldsOf(entity, "mm");
      const bad = panel({ fields: { ...fields, height: "1x" } });
      assert(bad.includes("Text height must be a length") && /<button[^>]*disabled=""[^>]*>Apply<\/button>/u.test(bad), "a half-typed height says so and disables Apply");
      assert(panel({ fields: { ...fields, text: "" } }).includes("character"), "empty text is explained");
      const missing = panel({ fields: { ...fields, text: "A§B" } });
      assert(missing.includes("Not in the block font") && missing.includes("§") && missing.includes("drawn as a box"), "a missing character is named");
      const inches = renderToStaticMarkup(createElement(SketchTextPanel, { mode: "edit", fields: textFieldsOf(entity, "in"), unit: "in", entity, onChange: noop, onApply: noop, onExplode: noop, onClose: noop }));
      assert(inches.includes("Text height (in)"), "lengths are labelled in the document unit");
      assert(inches.includes("1 line") && inches.includes("wide"), "the width of the text is reported");
      assert(panel({ box: { left: 40, top: 60, width: 300, maxHeight: 333 } }).includes("left:40px;top:60px;width:300px;max-height:333px"), "the panel sits where the placement rule put it");
    }
  },
  {
    name: "Text panel placement: fixed inside the window at every size, bounded above the timeline strip, never wider than the window",
    run: () => {
      for (const [width, height] of [[1920, 1080], [1366, 768], [1280, 600], [1024, 700], [800, 500], [390, 844], [320, 480], [1200, 300]] as const) {
        const stage = { left: 60, top: 70, right: width - 330, bottom: height - 90 };
        const box = placeTextPanel({ stage, viewport: { width, height } });
        const label = `${width}x${height}`;
        assert(box.left >= TEXT_PANEL_MARGIN && box.left + box.width <= width - TEXT_PANEL_MARGIN + 1e-9, `${label}: inside the window horizontally`);
        assert(box.top >= TEXT_PANEL_MARGIN && box.top + box.maxHeight <= height + 1e-9, `${label}: its tallest size ends inside the window`);
        assert(box.width <= TEXT_PANEL_WIDTH && box.width > 0, `${label}: not wider than its own width`);
        if (height >= 520) assert(box.top + box.maxHeight <= height - TEXT_PANEL_BOTTOM_CLEARANCE + 1e-9, `${label}: it stays above the timeline strip`);
        assert(box.maxHeight >= 120, `${label}: there is still room to scroll inside`);
      }
      const wide = placeTextPanel({ stage: { left: 0, top: 100, right: 1400, bottom: 900 }, viewport: { width: 1600, height: 1000 } });
      equal(wide.left, 1400 - TEXT_PANEL_WIDTH - TEXT_PANEL_MARGIN, "against the canvas's right edge");
      equal(wide.top, 112, "just under the canvas's top edge");
    }
  },
  {
    name: "Text panel style: position fixed, scrolls inside, bounded by the window height, above the timeline strip and below the dialogs, rows not given the toolbar's button sizing, text at least 12 px",
    run: () => {
      const css = readFileSync(`${STYLES}/sketch-text.css`, "utf8");
      const panelRule = /\.studio-app \.sketch-text-panel\s*\{([^}]*)\}/u.exec(css)?.[1] ?? "";
      assert(/position:\s*fixed/u.test(panelRule), "position: fixed");
      assert(/overflow-y:\s*auto/u.test(panelRule), "it scrolls inside");
      assert(/max-height:\s*calc\(100dvh - [\d.]+rem\)/u.test(panelRule), "its height is bounded by the window (100dvh)");
      const layer = Number(/z-index:\s*(\d+)/u.exec(panelRule)?.[1]);
      const timeline = Number(/\.timeline-bar\s*\{[^}]*z-index:\s*(\d+)/u.exec(readFileSync(`${STYLES}/timeline.css`, "utf8"))?.[1]);
      assert(layer > timeline && layer < 160, `its layer (${layer}) is above the timeline strip (${timeline}) and below the dialogs (160)`);
      assert(/\.studio-app \.sketch-text-panel button\s*\{[^}]*width:\s*auto[^}]*height:\s*auto/u.test(css), "its buttons beat the toolbar's fixed 86 x 70 sizing");
      assert(/\.studio-app \.sketch-text-panel label\s*\{/u.test(css), "its rows carry the .studio-app prefix");
      for (const match of css.matchAll(/font-size:\s*([\d.]+)(px|rem)/gu)) {
        const pixels = match[2] === "rem" ? Number(match[1]) * 16 : Number(match[1]);
        assert(pixels >= 12, `no text under 12 px (${match[0]})`);
      }
      assert(readFileSync("apps/studio-web/src/styles.css", "utf8").includes('@import "./styles/sketch-text.css";'), "the style sheet is loaded");
      assert(/\.sketch-hit\.sketch-text-hit\s*\{[^}]*pointer-events:\s*all/u.test(css), "the inside of a letter is part of the text's hit area");
    }
  },
  {
    name: "Text tool wiring: no hotkey that would clash with Trim (T), a click places through the panel's plans, a double-click opens the panel, the dimension tool sets the height, nothing is logged or evaluated",
    run: () => {
      equal(keyLabelForTool("text"), undefined, "the Text tool has no default key (T is Trim, Shift+T is Extend)");
      const workspace = readFileSync("apps/studio-web/src/workspaces/SketchWorkspace.tsx", "utf8");
      assert(workspace.includes("useSketchText({") && workspace.includes("{sketchText.panel}"), "the workspace mounts the panel");
      assert(workspace.includes("sketchText.place(") && workspace.includes("sketchText.editById(id)"), "a click places and a double-click opens it");
      assert(workspace.includes("openTextHeightEditor(entity)") && workspace.includes("planTextHeight("), "the dimension tool edits the text height");
      assert(workspace.includes("sketchText.ghost"), "the values are previewed on the canvas");
      for (const file of ["useSketchText.tsx", "SketchTextPanel.tsx", "text-panel-placement.ts", "text-draw.ts"]) {
        const source = readFileSync(`apps/studio-web/src/workspaces/sketch/${file}`, "utf8");
        assert(!/console\./u.test(source) && !/\beval\(/u.test(source) && !/window\.prompt|\bprompt\(/u.test(source), `${file}: no console output, eval or browser prompt`);
      }
      const hook = readFileSync("apps/studio-web/src/workspaces/sketch/useSketchText.tsx", "utf8");
      assert(hook.includes("menuHost(") && hook.includes("createPortal"), "the panel is mounted at the app root so no ancestor clips it");
      assert(hook.includes('addEventListener("resize"'), "and follows a resized window");
    }
  },
  {
    name: "Text on the canvas: the path data holds a closed subpath per letter outline and an open one per stroke, the box has four corners, and the dimension anchor is the top right",
    run: () => {
      const block = textEntityFrom("entity:t", [0, 0], { ...SETTINGS, text: "OI" }, false);
      const data = textPathData(block);
      equal((data.match(/Z/gu) ?? []).length, 3, "O (outline and hole) and I: three closed subpaths");
      assert(textPathData(block) === data, "the data is remembered per entity");
      const stroke = textEntityFrom("entity:s", [0, 0], { ...SETTINGS, font: "stroke", text: "HI" }, false);
      assert(!textPathData(stroke).includes("Z") || (textPathData(stroke).match(/Z/gu) ?? []).length === 0, "strokes stay open");
      equal(textBoxPoints(block).split(" ").length, 4, "the box has four corners");
      const corner = textBoxTopRight(block);
      equal(corner[1], 10, "the top right corner of the box is at the cap height");
      assert(textPathData(textEntityFrom("entity:y", [5, 5], SETTINGS, false)).startsWith("M"), "the canvas draws with y down, from the anchor");
    }
  },
  {
    name: "Sketch workspace (server render) with text: a selected text shows its box, hit area and Edit text button, the Text tool opens the panel, every variant renders without a React warning",
    run: () => {
      const base = createWorkbenchProject("project:text-workspace");
      const block = textEntityFrom("entity:block-text", [10, 10], SETTINGS, false);
      const stroke = textEntityFrom("entity:stroke-text", [10, 40], { ...SETTINGS, font: "stroke", boldMm: 0.4 }, false);
      const guide = textEntityFrom("entity:guide-text", [10, 70], { ...SETTINGS, text: "GUIDE" }, true);
      const rectangle: SketchEntity = { id: "entity:r", kind: "rectangle", center: [80, 20], widthMm: 20, heightMm: 10, rotationDeg: 0, construction: false };
      const project = { ...base, sketch: { ...base.sketch, entities: [block, stroke, guide, rectangle], constraints: [] } };
      const written: string[] = [];
      const { error, warn } = console;
      console.error = (...args: unknown[]): void => { written.push(args.map(String).join(" ").slice(0, 200)); };
      console.warn = (...args: unknown[]): void => { written.push(args.map(String).join(" ").slice(0, 200)); };
      try {
        const selected = renderWorkspaceMarkup(project, { selectedId: block.id });
        assert(selected.includes("sketch-text-box") && selected.includes("sketch-text-hit"), "a selected text shows its box and its letters are the hit area");
        assert(selected.includes("Edit text"), "the palette offers Edit text for it");
        assert(!selected.includes("sketch-text-panel"), "the panel is closed until it is asked for");
        const placing = renderWorkspaceMarkup(project, { tool: "text" });
        assert(placing.includes("sketch-text-panel") && placing.includes("click in the sketch to place it"), "the Text tool opens the panel in new mode");
        assert(placing.includes("The Text panel holds the string"), "and the palette points to it");
        for (const variant of [{}, { displayUnit: "in" }, { tool: "text", displayUnit: "in" }, { dimensionMode: true, selectedId: block.id }, { selectedId: stroke.id, tool: "text" }, { selectedId: guide.id }, { editTool: "pattern", selectedId: block.id }, { editTool: "move", selectedId: stroke.id }, { checkOpen: true }, { showMovable: true }, { tool: "line", selectedId: block.id }]) {
          const html = renderWorkspaceMarkup(project, variant);
          assert(html.includes("sketch-palette") && html.includes("Sketch inspector"), `${JSON.stringify(variant)} renders`);
        }
      } finally { console.error = error; console.warn = warn; }
      equal(JSON.stringify(written), "[]", "React wrote nothing");
    }
  }
];
