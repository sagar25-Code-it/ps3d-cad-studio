import type { WorkbenchProject } from "../../../../packages/workbench-core/src/index.js";
import type { Curve3DType } from "../../../../packages/workbench-core/src/index.js";
import { CURVE3D_MAX_POINTS } from "../../../../packages/workbench-core/src/index.js";
import { evaluateCell, evaluatePathForm, pathStatusText, type PathForm, type PathPickMode, type PathRow } from "../curve3d-panel.js";
import type { EscapeAppFlags } from "../esc-order.js";
import { CommandIcon } from "./CommandIcon.js";
import { useDockedPanel } from "./docked-panel.js";

export interface Curve3DPanelProps {
  readonly open: boolean;
  /** True when an existing step is being edited (the button says Update). */
  readonly editing: boolean;
  readonly project: WorkbenchProject;
  readonly form: PathForm;
  readonly onForm: (next: PathForm) => void;
  /** Whether clicks in the Part view add points. */
  readonly picking: boolean;
  readonly onPicking: (on: boolean) => void;
  readonly pickMode: PathPickMode;
  readonly onPickMode: (mode: PathPickMode) => void;
  readonly snap: boolean;
  readonly onSnap: (on: boolean) => void;
  readonly gridStep: string;
  readonly onGridStep: (text: string) => void;
  /** What the last click did, or why it did nothing. */
  readonly note: string;
  readonly busy: boolean;
  readonly onAddPoint: () => void;
  readonly onApply: () => void;
  readonly onClose: () => void;
  readonly escapeFlags?: () => EscapeAppFlags;
}

const AXES = ["x", "y", "z"] as const;

/**
 * Create or edit a 3D path: a list of points in space joined by straight segments or by a smooth curve, open or closed. Points are typed
 * (numbers, or expressions such as `reach * 2`) or picked in the Part view, and their markers can be dragged. It is a docked panel at the
 * window's right edge with the model live behind it; its height is bounded by the window and it scrolls inside.
 */
export function Curve3DPanel(props: Curve3DPanelProps): React.JSX.Element | null {
  const dock = useDockedPanel<HTMLElement>(props.open, props.onClose, props.escapeFlags);
  if (!props.open) return null;
  const { form } = props;
  const evaluation = evaluatePathForm(props.project, form);
  const set = (change: Partial<PathForm>): void => props.onForm({ ...form, ...change });
  const setCell = (index: number, axis: 0 | 1 | 2, value: string): void => {
    set({ rows: form.rows.map((row, at): PathRow => at === index ? { ...row, [AXES[axis]]: value } : row) });
  };
  const live = (text: string): React.JSX.Element | null => {
    const typed = text.trim();
    if (typed === "" || Number.isFinite(Number(typed.replace(",", ".")))) return null;
    const cell = evaluateCell(props.project, typed);
    return cell.ok ? <small className="feature-edit-live" role="status">= {Number(cell.value.toFixed(4))} mm</small> : <small className="feature-edit-live failed" role="alert">{cell.message}</small>;
  };
  const expressionRows = form.rows.flatMap((row, index) => ([row.x, row.y, row.z] as const).map((text, axis) => ({ text, index, axis }))).filter((entry) => !Number.isFinite(Number(entry.text.trim().replace(",", "."))) && entry.text.trim() !== "");
  const names = (props.project.design?.parameters ?? []).map((parameter) => parameter.name);
  return <div className="dialog-backdrop save-project-backdrop feature-edit-dock" role="presentation" style={dock.style}>
    <section ref={dock.ref} tabIndex={-1} className="save-project-dialog feature-edit-dialog curve3d-panel" role="region" aria-labelledby="curve3d-title">
      <header><span><CommandIcon name="path3d" /></span><div><small>CONSTRUCT / 3D PATH</small><h2 id="curve3d-title">{props.editing ? form.name || "3D path" : "3D path"}</h2></div><button onClick={props.onClose} aria-label="Cancel 3D path"><CommandIcon name="cancel" /></button></header>
      <div className="save-project-content feature-edit-form">
        <label>
          <span>Name</span>
          <input data-dialog-initial-focus spellCheck={false} aria-label="Path name" placeholder="3D path" value={form.name} onChange={(event) => set({ name: event.target.value })} />
        </label>
        <label>
          <span>Joined by</span>
          <select aria-label="Path type" value={form.type} onChange={(event) => set({ type: event.target.value as Curve3DType })}>
            <option value="polyline">Straight segments</option>
            <option value="spline">A smooth curve through the points</option>
          </select>
        </label>
        <label className="curve3d-check"><input type="checkbox" aria-label="Closed path" checked={form.closed} onChange={(event) => set({ closed: event.target.checked })} /><span>Closed (the last point joins the first)</span></label>
        <div className="curve3d-rows" role="group" aria-label="Points of the path">
          <div className="curve3d-row curve3d-head" aria-hidden="true"><span>#</span><span>X mm</span><span>Y mm</span><span>Z mm</span><span /></div>
          {form.rows.map((row, index) => <div className="curve3d-row" key={index}>
            <span className="curve3d-index">{index + 1}</span>
            {([row.x, row.y, row.z] as const).map((text, axis) => <input
              key={axis}
              inputMode="text"
              spellCheck={false}
              aria-label={`Point ${index + 1} ${AXES[axis]!.toUpperCase()}`}
              value={text}
              onChange={(event) => setCell(index, axis as 0 | 1 | 2, event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); props.onApply(); } }}
            />)}
            <button type="button" aria-label={`Remove point ${index + 1}`} onClick={() => set({ rows: form.rows.filter((_, at) => at !== index) })}><CommandIcon name="trash" /></button>
          </div>)}
          {form.rows.length === 0 && <p className="feature-edit-hint">No points yet. Click in the view, or add one and type its place.</p>}
        </div>
        {expressionRows.slice(0, 4).map((entry) => <div key={`${entry.index}-${entry.axis}`}><small>Point {entry.index + 1} {AXES[entry.axis]!.toUpperCase()}</small>{live(entry.text)}</div>)}
        <div className="solid-actions">
          <button type="button" disabled={form.rows.length >= CURVE3D_MAX_POINTS} onClick={props.onAddPoint}><CommandIcon name="insert" />Add point</button>
          <button type="button" disabled={form.rows.length === 0} onClick={() => set({ rows: [] })}>Clear points</button>
        </div>
        <fieldset className="curve3d-pick">
          <legend><small>Picking in the view</small></legend>
          <label className="curve3d-check"><input type="checkbox" aria-label="Click in the view adds points" checked={props.picking} onChange={(event) => props.onPicking(event.target.checked)} /><span>A click in the view adds a point</span></label>
          <label>
            <span>A click takes</span>
            <select aria-label="What a click takes" value={props.pickMode} disabled={!props.picking} onChange={(event) => props.onPickMode(event.target.value as PathPickMode)}>
              <option value="point">The point under the pointer (a face, or the grid plane)</option>
              <option value="vertex">The nearest corner of a solid</option>
              <option value="edge-end">The nearer end of an edge</option>
            </select>
          </label>
          <label className="curve3d-check"><input type="checkbox" aria-label="Snap grid clicks to the step" checked={props.snap} onChange={(event) => props.onSnap(event.target.checked)} /><span>Snap grid clicks to a step of</span>
            <input className="curve3d-step" inputMode="decimal" aria-label="Grid step in millimetres" value={props.gridStep} disabled={!props.snap} onChange={(event) => props.onGridStep(event.target.value)} /><small>mm</small></label>
          <p className="feature-edit-hint">On empty space a click lands on the grid plane that faces you (hold Alt to use it over a solid). Drag a point's marker to move it inside its plane.</p>
          {props.note !== "" && <p className="feature-edit-preview" role="status">{props.note}</p>}
        </fieldset>
        <p role="status" className={evaluation.ok ? "feature-edit-preview" : "feature-edit-live failed"}>{pathStatusText(evaluation, form.rows.length)}</p>
        <p className="feature-edit-expression-hint">A coordinate can be an expression such as <code>2 * pin_r</code> or <code>Path1.p2x + 5</code>{names.length === 0 ? "." : `. Parameters: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ", …" : ""}.`} A 3D path has no constraints or dimensions: its points are placed by typing, picking or dragging.</p>
      </div>
      <footer><button onClick={props.onClose}>Cancel</button><button className="primary" disabled={props.busy || !evaluation.ok} onClick={props.onApply}><CommandIcon name="path3d" />{props.editing ? "Update path" : "Create path"}</button></footer>
    </section>
  </div>;
}
