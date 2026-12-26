import { TEXT_ENTITY_MAX_CHARACTERS, type SketchTextEntity } from "../../../../../packages/workbench-core/src/index.js";
import type { SketchLengthUnit } from "../../../../../packages/workbench-sketch/src/sketch-units.js";
import { formatLengthField } from "../../../../../packages/workbench-sketch/src/edit-fields.js";
import { readTextFields, unknownCharactersNote, type TextFields } from "../../../../../packages/workbench-sketch/src/text-plans.js";
import { layoutText } from "../../../../../packages/workbench-sketch/src/text-layout.js";
import { TEXT_PANEL_WIDTH, type TextPanelBox } from "./text-panel-placement.js";

/**
 * The Text panel: the string, font, height, angle, alignment and spacing of a text. In "new" mode (the Text tool is active) the fields
 * are what the next click places; in "edit" mode (after placing, on a double-click, or from the Edit text button) they are the settings of
 * a placed text and Apply writes them back as one edit. The panel is fixed to the window and bounded by it (see text-panel-placement.ts):
 * its own height scrolls when the window is short.
 *
 * It takes its fields from the caller and reports changes, so what is on screen is always what the caller holds.
 */
export interface SketchTextPanelProps {
  readonly mode: "new" | "edit";
  readonly fields: TextFields;
  readonly unit: SketchLengthUnit;
  /** The text being edited, in edit mode. */
  readonly entity?: SketchTextEntity | undefined;
  /** Where the panel sits; the caller measures the canvas. Absent: a safe default position. */
  readonly box?: TextPanelBox | undefined;
  /** True while the Text tool is active, which adds the "click to place another" hint. */
  readonly toolActive?: boolean;
  readonly onChange: (fields: TextFields) => void;
  readonly onApply: () => void;
  readonly onExplode: () => void;
  readonly onClose: () => void;
}

const DEFAULT_BOX: TextPanelBox = { left: 16, top: 96, width: TEXT_PANEL_WIDTH, maxHeight: 420 };

export function SketchTextPanel(props: SketchTextPanelProps): React.JSX.Element {
  const { fields, unit } = props;
  const set = <K extends keyof TextFields>(key: K, value: TextFields[K]): void => props.onChange({ ...fields, [key]: value });
  const read = readTextFields(fields, unit);
  const problem = read.ok ? undefined : read.diagnostics[0]?.message;
  const missing = read.ok ? unknownCharactersNote(read.value) : unknownCharactersNote({ text: fields.text, font: fields.font });
  const box = props.box ?? DEFAULT_BOX;
  const editing = props.mode === "edit";
  const measured = read.ok && editing
    ? layoutText({ text: read.value.text, position: [0, 0], heightMm: read.value.heightMm, rotationDeg: 0, font: read.value.font, align: read.value.align, letterSpacing: read.value.letterSpacing, lineHeight: read.value.lineHeight, boldMm: read.value.boldMm })
    : undefined;
  const keys = (event: React.KeyboardEvent): void => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); props.onClose(); return; }
    // Enter applies from a one-line field; in the text box Enter makes a new line and Ctrl+Enter applies.
    const inTextBox = (event.target as HTMLElement).tagName === "TEXTAREA";
    if (event.key === "Enter" && editing && (!inTextBox || event.ctrlKey || event.metaKey)) { event.preventDefault(); if (problem === undefined) props.onApply(); }
  };
  const lengthLabel = (label: string): string => `${label} (${unit})`;
  return <div
    className="sketch-text-panel"
    role="group"
    aria-label={editing ? "Edit text" : "Text"}
    style={{ left: box.left, top: box.top, width: box.width, maxHeight: box.maxHeight }}
    onKeyDown={keys}
  >
    <header>
      <strong>{editing ? "Edit text" : "Text"}</strong>
      <button className="sketch-text-close" aria-label="Close the Text panel" title="Close (Esc)" onClick={props.onClose}><span aria-hidden="true">&times;</span></button>
    </header>
    <p className="sketch-text-help">{editing
      ? `Change the settings and press Apply. ${props.toolActive === true ? "Click in the sketch to place another text with these settings." : ""}`
      : "Set the text, then click in the sketch to place it. You can change it afterwards."}</p>
    <label className="sketch-text-wide"><span>Text</span>
      <textarea aria-label="Text" rows={3} maxLength={TEXT_ENTITY_MAX_CHARACTERS * 2} value={fields.text} spellCheck={false} onChange={(event) => set("text", event.target.value)} />
    </label>
    <label><span>Font</span>
      <select aria-label="Text font" value={fields.font} onChange={(event) => set("font", event.target.value === "stroke" ? "stroke" : "block")}>
        <option value="block">Block (closed letters)</option>
        <option value="stroke">Stroke (single lines)</option>
      </select>
    </label>
    <label><span>{lengthLabel("Height")}</span><input aria-label={lengthLabel("Text height")} inputMode="text" value={fields.height} onChange={(event) => set("height", event.target.value)} /></label>
    <label><span>Angle (deg)</span><input aria-label="Text angle in degrees" inputMode="text" value={fields.rotation} onChange={(event) => set("rotation", event.target.value)} /></label>
    <label><span>Align on the anchor</span>
      <select aria-label="Text alignment" value={fields.align} onChange={(event) => set("align", event.target.value === "center" ? "center" : event.target.value === "right" ? "right" : "left")}>
        <option value="left">Left end</option><option value="center">Middle</option><option value="right">Right end</option>
      </select>
    </label>
    <label><span>Letter spacing (%)</span><input aria-label="Letter spacing as a percentage of the height" inputMode="text" value={fields.spacing} onChange={(event) => set("spacing", event.target.value)} /></label>
    <label><span>Line spacing (x)</span><input aria-label="Line spacing as a multiple of the height" inputMode="text" value={fields.lineHeight} onChange={(event) => set("lineHeight", event.target.value)} /></label>
    {fields.font === "stroke" && <label><span>{lengthLabel("Bold offset")}</span><input aria-label={lengthLabel("Bold offset")} inputMode="text" value={fields.bold} onChange={(event) => set("bold", event.target.value)} /></label>}
    <p className="sketch-text-help">{fields.font === "block"
      ? "Block letters are closed outlines (with holes in A, B, D, O, P, Q, R, 0, 4, 6, 8, 9), so the text makes profiles you can extrude or cut. Lower case letters are drawn as small capitals."
      : "Stroke letters are single lines for engraving and for centre-line and sweep paths. Letters that close on themselves (O, D, 0) make a profile. A bold offset gives every line a thickness and turns it into a profile."}</p>
    {problem !== undefined && <p className="sketch-text-problem" role="status" aria-live="polite">{problem}</p>}
    {missing !== undefined && <p className="sketch-text-note" role="status" aria-live="polite">{missing}</p>}
    {measured !== undefined && measured.extents !== undefined && <p className="sketch-text-note">{measured.lineCount} line{measured.lineCount === 1 ? "" : "s"}, {formatLengthField(Math.max(...measured.lineWidthsMm), unit)} {unit} wide (the longest line).</p>}
    <div className="sketch-text-actions">
      {editing && <button className="palette-action primary" disabled={problem !== undefined} onClick={props.onApply} title="Write these settings to the text (Enter)">Apply</button>}
      {editing && <button className="palette-action" onClick={props.onExplode} title="Replace the text with the curves its letters are made of (one Undo step)">Explode to curves</button>}
      <button className="palette-action" onClick={props.onClose}>{editing ? "Done" : "Close"}</button>
    </div>
    {props.entity !== undefined && editing && <p className="sketch-text-note">Drag the text by its anchor point to move it. With the Sketch Dimension tool, click the text to set its height.</p>}
  </div>;
}
