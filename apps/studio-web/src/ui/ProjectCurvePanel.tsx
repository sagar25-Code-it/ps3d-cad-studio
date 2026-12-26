import type { WorkbenchProject } from "../../../../packages/workbench-core/src/index.js";
import { projectableCurves, projectableSketches, type ProjectionDirectionKind, type ProjectionForm, type ProjectionTargetKind } from "../curve3d-projection-panel.js";
import type { EscapeAppFlags } from "../esc-order.js";
import { CommandIcon } from "./CommandIcon.js";
import { useDockedPanel } from "./docked-panel.js";

/** What the live projection came to, for the panel's readout: lines of text, and whether it can be made. */
export interface ProjectionReadout {
  readonly ok: boolean;
  /** One line: how many curves landed and how long they are, or the reason nothing can be made. */
  readonly summary: string;
  /** One line for each curve that had samples with nothing to land on ("Circle 1: 12 of 120 samples missed"). */
  readonly missed: readonly string[];
}

export interface ProjectCurvePanelProps {
  readonly open: boolean;
  readonly editing: boolean;
  readonly project: WorkbenchProject;
  readonly form: ProjectionForm;
  readonly onForm: (next: ProjectionForm) => void;
  readonly readout: ProjectionReadout;
  /** True while the view waits for a click on a face or a solid. */
  readonly pickingTarget: boolean;
  readonly onPickTarget: () => void;
  readonly busy: boolean;
  readonly onApply: () => void;
  readonly onClose: () => void;
  readonly escapeFlags?: () => EscapeAppFlags;
}

const TARGETS: readonly { readonly value: ProjectionTargetKind; readonly label: string }[] = [
  { value: "datum-plane", label: "A plane of the origin (XY, XZ or YZ)" },
  { value: "construction-plane", label: "A construction plane" },
  { value: "typed-plane", label: "A plane given by a point and a normal" },
  { value: "cylinder", label: "A cylinder given by its axis and radius" },
  { value: "face", label: "A face of a solid (click it)" },
  { value: "body", label: "Any visible solid (its whole surface)" }
];

const DIRECTIONS: readonly { readonly value: ProjectionDirectionKind; readonly label: string }[] = [
  { value: "sketch-normal", label: "The sketch normal" },
  { value: "x", label: "Along X" },
  { value: "y", label: "Along Y" },
  { value: "z", label: "Along Z" },
  { value: "point", label: "Towards a point" }
];

type Triple = readonly [string, string, string];

function TripleField(props: { readonly label: string; readonly value: Triple; readonly onChange: (next: Triple) => void }): React.JSX.Element {
  return <div className="curve3d-triple" role="group" aria-label={props.label}>
    <span>{props.label}</span>
    <div>{(["X", "Y", "Z"] as const).map((axis, index) => <input key={axis} inputMode="text" spellCheck={false} aria-label={`${props.label} ${axis}`} value={props.value[index]!} onChange={(event) => { const next = [...props.value] as [string, string, string]; next[index] = event.target.value; props.onChange(next); }} />)}</div>
  </div>;
}

/**
 * Project to surface: the curves of a finished sketch (or a 3D curve) are cast onto a plane, a cylinder, a face or a solid along a
 * direction, and the result is a timeline step that follows the sketch and the solid when they change. The readout says what landed and
 * which curves had samples that missed the target. Docked at the window's right edge, bounded by the window, scrolling inside.
 */
export function ProjectCurvePanel(props: ProjectCurvePanelProps): React.JSX.Element | null {
  const dock = useDockedPanel<HTMLElement>(props.open, props.onClose, props.escapeFlags);
  if (!props.open) return null;
  const { form, project } = props;
  const set = (change: Partial<ProjectionForm>): void => props.onForm({ ...form, ...change });
  const sketches = projectableSketches(project);
  const curves = projectableCurves(project);
  const sketch = sketches.find((candidate) => candidate.id === form.sketchFeatureId);
  const bodies = project.part.generalBodies ?? [];
  const planes = project.part.construction ?? [];
  const body = bodies.find((candidate) => candidate.id === form.bodyId);
  const face = body?.brep?.faces.find((candidate) => candidate.key === form.faceKey);
  const chosen = new Set(form.entityIds);
  const toggleCurve = (id: string): void => {
    const next = chosen.has(id) ? form.entityIds.filter((entry) => entry !== id) : [...form.entityIds, id];
    // Every curve ticked is the same as "all": the step then follows curves added to the sketch later.
    set({ entityIds: sketch !== undefined && next.length === sketch.curves.length ? [] : next });
  };
  const sketchCurveTicked = (id: string): boolean => form.entityIds.length === 0 || chosen.has(id);
  const allTicked = form.entityIds.length === 0;
  return <div className="dialog-backdrop save-project-backdrop feature-edit-dock" role="presentation" style={dock.style}>
    <section ref={dock.ref} tabIndex={-1} className="save-project-dialog feature-edit-dialog curve3d-panel" role="region" aria-labelledby="project-curve-title">
      <header><span><CommandIcon name="projection" /></span><div><small>CONSTRUCT / PROJECT TO SURFACE</small><h2 id="project-curve-title">{props.editing ? form.name || "Projected curve" : "Project to surface"}</h2></div><button onClick={props.onClose} aria-label="Cancel projection"><CommandIcon name="cancel" /></button></header>
      <div className="save-project-content feature-edit-form">
        <label>
          <span>Name</span>
          <input data-dialog-initial-focus spellCheck={false} aria-label="Projection name" placeholder="Projected curve" value={form.name} onChange={(event) => set({ name: event.target.value })} />
        </label>
        <label>
          <span>Project</span>
          <select aria-label="What to project" value={form.sourceKind} onChange={(event) => set({ sourceKind: event.target.value === "curve3d" ? "curve3d" : "sketch", ...(event.target.value === "curve3d" && form.direction === "sketch-normal" ? { direction: "z" as const } : {}) })}>
            <option value="sketch" disabled={sketches.length === 0}>The curves of a finished sketch</option>
            <option value="curve3d" disabled={curves.length === 0}>A 3D curve</option>
          </select>
        </label>
        {form.sourceKind === "sketch" && <>
          <label>
            <span>Sketch</span>
            <select aria-label="Sketch to project" value={form.sketchFeatureId} onChange={(event) => set({ sketchFeatureId: event.target.value, entityIds: [] })}>
              {sketches.length === 0 && <option value="">No finished sketch has curves</option>}
              {sketches.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </label>
          {sketch !== undefined && <fieldset className="curve3d-pick">
            <legend><small>Curves to project</small></legend>
            <label className="curve3d-check"><input type="checkbox" aria-label="All curves of the sketch" checked={allTicked} onChange={(event) => set({ entityIds: event.target.checked ? [] : sketch.curves.slice(0, 1).map((entry) => entry.id) })} /><span>All drawn curves ({sketch.curves.length})</span></label>
            {sketch.curves.map((entry) => <label className="curve3d-check" key={entry.id}><input type="checkbox" aria-label={entry.name} checked={sketchCurveTicked(entry.id)} onChange={() => { if (allTicked) set({ entityIds: sketch.curves.filter((other) => other.id !== entry.id).map((other) => other.id) }); else toggleCurve(entry.id); }} /><span>{entry.name}</span></label>)}
          </fieldset>}
        </>}
        {form.sourceKind === "curve3d" && <label>
          <span>3D curve</span>
          <select aria-label="3D curve to project" value={form.curveId} onChange={(event) => set({ curveId: event.target.value })}>
            {curves.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </label>}
        <label>
          <span>Onto</span>
          <select aria-label="Surface to project onto" value={form.targetKind} onChange={(event) => set({ targetKind: event.target.value as ProjectionTargetKind })}>
            {TARGETS.map((entry) => <option key={entry.value} value={entry.value} disabled={(entry.value === "construction-plane" && planes.length === 0) || ((entry.value === "face" || entry.value === "body") && bodies.length === 0)}>{entry.label}</option>)}
          </select>
        </label>
        {form.targetKind === "datum-plane" && <>
          <label>
            <span>Plane</span>
            <select aria-label="Origin plane" value={form.datum} onChange={(event) => set({ datum: event.target.value as "xy" | "xz" | "yz" })}>
              <option value="xy">XY (normal Z)</option><option value="xz">XZ (normal Y)</option><option value="yz">YZ (normal X)</option>
            </select>
          </label>
          <label><span>Offset along its normal</span><div className="feature-edit-field"><input aria-label="Plane offset in millimetres" inputMode="text" spellCheck={false} value={form.offset} onChange={(event) => set({ offset: event.target.value })} /><small>mm</small></div></label>
        </>}
        {form.targetKind === "construction-plane" && <label>
          <span>Plane</span>
          <select aria-label="Construction plane" value={form.planeId} onChange={(event) => set({ planeId: event.target.value })}>
            {planes.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
          <small className="feature-edit-hint">The plane is read as it is now; a later change to the plane does not move the projection.</small>
        </label>}
        {form.targetKind === "typed-plane" && <>
          <TripleField label="Point on the plane" value={form.planeOrigin} onChange={(next) => set({ planeOrigin: next })} />
          <TripleField label="Plane normal" value={form.planeNormal} onChange={(next) => set({ planeNormal: next })} />
        </>}
        {form.targetKind === "cylinder" && <>
          <TripleField label="Point on the axis" value={form.cylinderOrigin} onChange={(next) => set({ cylinderOrigin: next })} />
          <TripleField label="Axis direction" value={form.cylinderAxis} onChange={(next) => set({ cylinderAxis: next })} />
          <label><span>Radius</span><div className="feature-edit-field"><input aria-label="Cylinder radius in millimetres" inputMode="text" spellCheck={false} value={form.cylinderRadius} onChange={(event) => set({ cylinderRadius: event.target.value })} /><small>mm</small></div></label>
        </>}
        {(form.targetKind === "face" || form.targetKind === "body") && <>
          <label>
            <span>Solid</span>
            <select aria-label="Solid to project onto" value={form.bodyId} onChange={(event) => set({ bodyId: event.target.value, faceKey: "" })}>
              {bodies.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </label>
          <div className="solid-actions">
            <button type="button" aria-pressed={props.pickingTarget} className={props.pickingTarget ? "active" : ""} onClick={props.onPickTarget}>{props.pickingTarget ? "Click a face in the view…" : form.targetKind === "face" ? "Pick a face in the view" : "Pick a solid in the view"}</button>
          </div>
          {form.targetKind === "face" && <small className="feature-edit-hint">{face === undefined ? "No face chosen yet." : `Face ${face.key} of ${body?.name ?? "the solid"}. It is found again by name when the solid is rebuilt.`}</small>}
        </>}
        <label>
          <span>Along</span>
          <select aria-label="Projection direction" value={form.direction} onChange={(event) => set({ direction: event.target.value as ProjectionDirectionKind })}>
            {DIRECTIONS.map((entry) => <option key={entry.value} value={entry.value} disabled={entry.value === "sketch-normal" && form.sourceKind === "curve3d"}>{entry.label}</option>)}
          </select>
        </label>
        {form.direction === "point" && <TripleField label="Point" value={form.towardPoint} onChange={(next) => set({ towardPoint: next })} />}
        <label><span>Samples per curve</span><div className="feature-edit-field"><input aria-label="Samples per curve" inputMode="numeric" value={form.samples} onChange={(event) => set({ samples: event.target.value })} /><small>8 to 500</small></div></label>
        <label><span>Simplify within</span><div className="feature-edit-field"><input aria-label="Simplification tolerance in millimetres" inputMode="text" spellCheck={false} value={form.tolerance} onChange={(event) => set({ tolerance: event.target.value })} /><small>mm</small></div></label>
        <p role="status" className={props.readout.ok ? "feature-edit-preview" : "feature-edit-live failed"}>{props.readout.summary}</p>
        {props.readout.missed.length > 0 && <ul className="curve3d-missed" aria-label="Samples that missed the surface">{props.readout.missed.map((line) => <li key={line}>{line}</li>)}</ul>}
        <p className="feature-edit-expression-hint">Each sample of a curve is cast along the direction and lands on the nearest place the line meets the surface, in either sense. A sample that meets nothing is a miss and is counted, never guessed. The result is a timeline step: it follows the sketch and the solid when they change.</p>
      </div>
      <footer><button onClick={props.onClose}>Cancel</button><button className="primary" disabled={props.busy || !props.readout.ok} onClick={props.onApply}><CommandIcon name="projection" />{props.editing ? "Update projection" : "Project"}</button></footer>
    </section>
  </div>;
}
