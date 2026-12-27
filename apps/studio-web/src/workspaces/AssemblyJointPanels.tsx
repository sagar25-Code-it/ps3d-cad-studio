/**
 * The two joint panels of the Assembly inspector: making a joint, and driving and limiting the ones that exist.
 */

import { useEffect, useState } from "react";
import {
  ASSEMBLY_JOINT_KINDS,
  jointFreedoms,
  jointOriginsFor,
  type AssemblyIntent,
  type AssemblyJoint,
  type AssemblyJointKind,
  type AssemblyJointLimit,
  type ComponentInstance,
  type JointFreedom,
  type JointProblem,
  type Vec3
} from "../../../../packages/workbench-core/src/index.js";
import { componentLocalBounds } from "../../../../packages/workbench-geometry/src/assembly-clash.js";

type Axis = "x" | "y" | "z";

/** The points of a component a joint can be put at, in the component's own frame. */
const POINT_PRESETS = [
  { id: "centre", label: "Centre" },
  { id: "-x", label: "Middle of -X face" },
  { id: "+x", label: "Middle of +X face" },
  { id: "-y", label: "Middle of -Y face" },
  { id: "+y", label: "Middle of +Y face" },
  { id: "-z", label: "Middle of -Z face" },
  { id: "+z", label: "Middle of +Z face" }
] as const;

type PointPreset = (typeof POINT_PRESETS)[number]["id"];

/** A preset point of a component, moved by an offset in the component's own axes. */
export function jointPointOf(component: ComponentInstance, preset: string, offsetMm: Vec3): Vec3 {
  const bounds = componentLocalBounds(component) ?? {
    min: component.sizeMm.map((value) => -value / 2) as unknown as Vec3,
    max: component.sizeMm.map((value) => value / 2) as unknown as Vec3
  };
  const point: [number, number, number] = [0, 1, 2].map((axis) => (bounds.min[axis]! + bounds.max[axis]!) / 2) as [number, number, number];
  if (preset !== "centre") {
    const axis = preset.endsWith("x") ? 0 : preset.endsWith("y") ? 1 : 2;
    point[axis] = preset.startsWith("-") ? bounds.min[axis]! : bounds.max[axis]!;
  }
  return [point[0] + offsetMm[0], point[1] + offsetMm[1], point[2] + offsetMm[2]];
}

function OffsetFields(props: { readonly label: string; readonly value: Vec3; readonly onChange: (value: Vec3) => void }): React.JSX.Element {
  return <div className="joint-offset-fields">
    <span>{props.label}</span>
    {(["X", "Y", "Z"] as const).map((name, axis) => <label key={name}><span>{name}</span><input aria-label={`${props.label} ${name} in millimetres`} type="number" step="1" value={props.value[axis]} onChange={(event) => props.onChange(props.value.map((value, index) => index === axis ? Number(event.target.value) : value) as unknown as Vec3)} /></label>)}
  </div>;
}

interface LimitDraft {
  readonly limited: boolean;
  readonly minimum: number;
  readonly maximum: number;
}

function defaultDraft(freedom: JointFreedom): LimitDraft {
  return freedom.unit === "deg" ? { limited: false, minimum: 0, maximum: 90 } : { limited: false, minimum: 0, maximum: 100 };
}

interface JointBuilderProps {
  readonly parent: ComponentInstance | undefined;
  readonly others: readonly ComponentInstance[];
  readonly onAddJoint: (joint: AssemblyJoint) => void;
}

export function JointBuilder(props: JointBuilderProps): React.JSX.Element {
  const [kind, setKind] = useState<AssemblyJointKind>("revolute");
  const [childId, setChildId] = useState("");
  const [axis, setAxis] = useState<Axis>("z");
  const [childPreset, setChildPreset] = useState<PointPreset>("centre");
  const [childOffset, setChildOffset] = useState<Vec3>([0, 0, 0]);
  const [parentPreset, setParentPreset] = useState<PointPreset | "keep">("keep");
  const [parentOffset, setParentOffset] = useState<Vec3>([0, 0, 0]);
  const [limits, setLimits] = useState<readonly LimitDraft[]>(() => jointFreedoms("revolute").map(defaultDraft));
  const { parent, others } = props;
  useEffect(() => {
    if (others.some((component) => component.id === childId)) return;
    setChildId(others[0]?.id ?? "");
  }, [childId, others.map((component) => component.id).join("|")]);

  const freedoms = jointFreedoms(kind);
  const invalid = limits.some((draft) => draft.limited && !(draft.maximum >= draft.minimum));
  const setDraft = (index: number, change: Partial<LimitDraft>): void => setLimits((current) => current.map((draft, position) => position === index ? { ...draft, ...change } : draft));

  const create = (): void => {
    const child = others.find((component) => component.id === childId);
    if (parent === undefined || child === undefined) return;
    const origins = jointOriginsFor({
      parent,
      child,
      worldAxis: axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1],
      childPointMm: jointPointOf(child, childPreset, childOffset),
      ...(parentPreset === "keep" ? {} : { parentPointMm: jointPointOf(parent, parentPreset, parentOffset) })
    });
    const chosen = limits.map((draft): AssemblyJointLimit | null => draft.limited
      ? { minimum: draft.minimum, maximum: draft.maximum, rest: Math.min(Math.max(0, draft.minimum), draft.maximum) }
      : null);
    props.onAddJoint({
      id: `joint:user-${crypto.randomUUID()}`,
      name: `${parent.name} / ${child.name} ${kind}`.slice(0, 120),
      kind,
      componentIds: [parent.id, child.id],
      ...origins,
      motion: freedoms.map(() => 0),
      ...(chosen.some((limit) => limit !== null) ? { limits: chosen } : {})
    });
  };

  return <section className="inspector-section" data-testid="assembly-joint-builder"><header><strong>Create joint</strong><span>6 DOF</span></header>
    {parent === undefined ? <p className="empty-copy">Select the parent component in the canvas or browser.</p> : others.length === 0 ? <p className="empty-copy">A joint needs a second component. Insert one first.</p> : <div className="mate-builder">
      <label><span>Parent</span><output>{parent.name}</output></label>
      <label><span>Child</span><select value={childId} onChange={(event) => setChildId(event.target.value)}>{others.map((component) => <option key={component.id} value={component.id}>{component.name}</option>)}</select></label>
      <label><span>Kind</span><select value={kind} onChange={(event) => { const next = event.target.value as AssemblyJointKind; setKind(next); setLimits(jointFreedoms(next).map(defaultDraft)); }}>{ASSEMBLY_JOINT_KINDS.map((entry) => <option key={entry} value={entry}>{entry.slice(0, 1).toUpperCase()}{entry.slice(1)}</option>)}</select></label>
      {kind !== "rigid" && <label><span>{kind === "planar" ? "Normal" : "Axis"}</span><select value={axis} onChange={(event) => setAxis(event.target.value as Axis)}><option value="x">World X</option><option value="y">World Y</option><option value="z">World Z</option></select></label>}
      <label><span>Child point</span><select value={childPreset} onChange={(event) => setChildPreset(event.target.value as PointPreset)}>{POINT_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}</select></label>
      <OffsetFields label="Child offset" value={childOffset} onChange={setChildOffset} />
      <label><span>Goes to</span><select value={parentPreset} onChange={(event) => setParentPreset(event.target.value as PointPreset | "keep")}><option value="keep">Where it is now (nothing moves)</option>{POINT_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label} of parent</option>)}</select></label>
      {parentPreset !== "keep" && <OffsetFields label="Parent offset" value={parentOffset} onChange={setParentOffset} />}
      {freedoms.map((freedom, index) => {
        const draft = limits[index] ?? defaultDraft(freedom);
        return <div key={freedom.label} className="joint-limit-fields">
          <label className="joint-check"><input type="checkbox" checked={draft.limited} onChange={(event) => setDraft(index, { limited: event.target.checked })} /><span>Limit: {freedom.label}</span></label>
          {draft.limited && <div>
            <label><span>Min · {freedom.unit}</span><input aria-label={`${freedom.label} minimum in ${freedom.unit}`} type="number" step="0.5" value={draft.minimum} onChange={(event) => setDraft(index, { minimum: Number(event.target.value) })} /></label>
            <label><span>Max · {freedom.unit}</span><input aria-label={`${freedom.label} maximum in ${freedom.unit}`} type="number" step="0.5" value={draft.maximum} onChange={(event) => setDraft(index, { maximum: Number(event.target.value) })} /></label>
          </div>}
        </div>;
      })}
      <button className="primary" disabled={childId.length === 0 || invalid} onClick={create}>Create joint</button>
      <small>The child keeps its orientation. With {"\u201c"}Where it is now{"\u201d"} the joint does not drag the part across the model; choose a parent point to move the child so its point lands there. A rigid joint leaves no freedom; revolute one turn; slider one travel; cylindrical a turn and a travel; planar two travels and a turn; ball three turns. The child must not be grounded and must not already be held by another joint.</small>
    </div>}
  </section>;
}

interface JointListProps {
  readonly assembly: AssemblyIntent;
  readonly selectedId: string | null;
  readonly problems: readonly JointProblem[];
  readonly dragFreedom: number;
  readonly onSelect: (id: string | null) => void;
  readonly onDragFreedom: (index: number) => void;
  readonly onPreviewJoint: (jointId: string, motion: readonly number[]) => void;
  readonly onCommitJoint: () => void;
  readonly onDriveJoint: (jointId: string, motion: readonly number[]) => void;
  readonly onJointLimits: (jointId: string, limits: readonly (AssemblyJointLimit | null)[]) => void;
  readonly onDeleteJoint: (jointId: string) => void;
  readonly onRestJoints: () => void;
}

/** The widest a freedom may be slid when the user has set no limit on it: half a turn either way, or a metre of travel. */
function freedomRange(unit: "deg" | "mm"): number {
  return unit === "deg" ? 180 : 1000;
}

function FreedomControls(props: {
  readonly joint: AssemblyJoint;
  readonly freedom: JointFreedom;
  readonly index: number;
  readonly arrowed: boolean;
  readonly list: JointListProps;
}): React.JSX.Element {
  const { joint, freedom, index, list } = props;
  const limit = joint.limits?.[index] ?? null;
  const value = joint.motion[index] ?? 0;
  const [exact, setExact] = useState(String(value));
  const [minimum, setMinimum] = useState(limit?.minimum ?? (freedom.unit === "deg" ? -90 : -100));
  const [maximum, setMaximum] = useState(limit?.maximum ?? (freedom.unit === "deg" ? 90 : 100));
  const [rest, setRest] = useState(limit?.rest ?? 0);
  useEffect(() => { setExact(String(Math.round(value * 1_000) / 1_000)); }, [value]);
  useEffect(() => {
    if (limit === null) return;
    setMinimum(limit.minimum); setMaximum(limit.maximum); setRest(limit.rest);
  }, [limit?.minimum, limit?.maximum, limit?.rest]);
  const low = limit === null ? Math.min(-freedomRange(freedom.unit), value) : limit.minimum;
  const high = limit === null ? Math.max(freedomRange(freedom.unit), value) : limit.maximum;
  const withValue = (next: number): readonly number[] => joint.motion.map((entry, position) => position === index ? next : entry);
  const withLimit = (next: AssemblyJointLimit | null): readonly (AssemblyJointLimit | null)[] => jointFreedoms(joint.kind).map((_entry, position) => position === index ? next : joint.limits?.[position] ?? null);
  const unit = freedom.unit === "deg" ? "degrees" : "millimetres";
  return <div className="joint-drive">
    <div className="joint-drive-head"><span>{freedom.label}</span><button aria-pressed={props.arrowed} className={props.arrowed ? "active" : ""} title="Show the drag arrow for this freedom in the 3D view" onClick={() => { list.onSelect(joint.id); list.onDragFreedom(index); }}>Arrow</button></div>
    <input
      aria-label={`${joint.name}: ${freedom.label} in ${unit}`}
      type="range"
      min={low}
      max={high}
      step={freedom.unit === "deg" ? 0.5 : 0.1}
      value={value}
      onChange={(event) => list.onPreviewJoint(joint.id, withValue(Number(event.target.value)))}
      onPointerUp={list.onCommitJoint}
      onPointerCancel={list.onCommitJoint}
      onKeyUp={list.onCommitJoint}
      onBlur={list.onCommitJoint}
    />
    <output>{value.toFixed(1)} {freedom.unit}{limit === null ? "" : ` · ${limit.minimum} to ${limit.maximum}`}</output>
    <form className="joint-exact" onSubmit={(event) => { event.preventDefault(); const next = Number(exact); if (exact.trim() !== "" && Number.isFinite(next)) list.onDriveJoint(joint.id, withValue(next)); }}>
      <label><span>Value · {freedom.unit}</span><input aria-label={`${joint.name}: exact ${freedom.label} in ${unit}`} type="number" step="any" value={exact} onChange={(event) => setExact(event.target.value)} /></label>
      <button type="submit">Move to value</button>
    </form>
    <details className="joint-limits">
      <summary>{limit === null ? "No limit" : "Limits"}</summary>
      <div>
        <label><span>Min</span><input aria-label={`${joint.name}: ${freedom.label} minimum`} type="number" step="any" value={minimum} onChange={(event) => setMinimum(Number(event.target.value))} /></label>
        <label><span>Max</span><input aria-label={`${joint.name}: ${freedom.label} maximum`} type="number" step="any" value={maximum} onChange={(event) => setMaximum(Number(event.target.value))} /></label>
        <label><span>Rest</span><input aria-label={`${joint.name}: ${freedom.label} rest`} type="number" step="any" value={rest} onChange={(event) => setRest(Number(event.target.value))} /></label>
      </div>
      {!(minimum <= rest && rest <= maximum) && <p className="stale-note">Rest must lie between the minimum and the maximum.</p>}
      <button disabled={!(minimum <= rest && rest <= maximum)} onClick={() => list.onJointLimits(joint.id, withLimit({ minimum, maximum, rest }))}>Set limits</button>
      <button disabled={limit === null} onClick={() => list.onJointLimits(joint.id, withLimit(null))}>Remove limit</button>
    </details>
  </div>;
}

export function JointList(props: JointListProps): React.JSX.Element | null {
  const joints = props.assembly.joints ?? [];
  if (joints.length === 0 && props.problems.length === 0) return null;
  const nameOf = (id: string | undefined): string => props.assembly.components.find((component) => component.id === id)?.name ?? id ?? "";
  return <section className="inspector-section" data-testid="assembly-joints"><header><strong>Joints</strong><span>{joints.length}</span></header>
    <button className="palette-action" disabled={joints.length === 0} onClick={props.onRestJoints}>Put every joint back to rest</button>
    <div className="joint-list">{joints.map((joint) => <div key={joint.id} className="joint-record">
      <div className="joint-record-head">
        <button onClick={() => props.onSelect(joint.id === props.selectedId ? null : joint.id)} className={joint.id === props.selectedId ? "selected" : ""}><span><strong>{joint.name}</strong><small>{joint.kind} · {nameOf(joint.componentIds[0])} → {nameOf(joint.componentIds[1])}</small></span></button>
        <button className="mate-delete" onClick={() => props.onDeleteJoint(joint.id)} aria-label={`Delete ${joint.name}`}>×</button>
      </div>
      {jointFreedoms(joint.kind).map((freedom, index) => <FreedomControls key={`${joint.id}:${index}`} joint={joint} freedom={freedom} index={index} arrowed={joint.id === props.selectedId && props.dragFreedom === index} list={props} />)}
    </div>)}</div>
    {joints.length > 0 && <small className="property-help">Slide a control, or select a joint (or the part it holds) and pull the arrow in the 3D view; Shift pulls in tenths and Escape drops the pull. Either way the move is stopped at the limits and written as one edit when you let go.</small>}
    {props.problems.map((problem) => <p key={problem.jointId + problem.kind} className="joint-problem">{problem.message}</p>)}
  </section>;
}
