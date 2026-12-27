import { useEffect, useMemo, useState } from "react";
import { solveAssemblyMates } from "../../../../packages/workbench-core/src/assembly-solve.js";
import {
  ASSEMBLY_JOINT_KINDS,
  TEMPLATE_PLATE_BODY_ID,
  applyPose,
  describeMateKind,
  invertPose,
  jointFreedoms,
  masterCartTemplate,
  poseOfPlacement,
  type AssemblyIntent,
  type AssemblyJoint,
  type AssemblyJointKind,
  type AssemblyJointLimit,
  type AssemblyMate,
  type AssemblyTemplateId,
  type ComponentFreedomReport,
  type ComponentLinkReport,
  type JointProblem,
  type Vec3
} from "../../../../packages/workbench-core/src/index.js";
import type { ClashReport, ClearanceMeasurement, InterferenceCandidate } from "../../../../packages/workbench-geometry/src/index.js";
import { CapabilityBadge } from "../ui/CapabilityBadge.js";

/** The exact clash result together with the project revision it was measured at, so a stale answer can say so. */
export interface AssemblyClashState {
  readonly report: ClashReport;
  readonly revision: number;
  readonly elapsedMs: number;
}

export interface AssemblyClearanceState {
  readonly measurement: ClearanceMeasurement;
  readonly revision: number;
}

interface AssemblyInspectorProps {
  readonly assembly: AssemblyIntent;
  readonly maxExplodeMm: number;
  readonly selectedId: string | null;
  readonly interferences: readonly InterferenceCandidate[];
  readonly onTemplate: (template: Exclude<AssemblyTemplateId, "custom" | "electrical-panel">) => void;
  readonly onExplodePreview: (value: number) => void;
  readonly onExplodeCommit: (value: number) => void;
  readonly onMove: (id: string, translationMm: readonly [number, number, number]) => void;
  readonly onToggleGrounded: (id: string) => void;
  readonly onToggleVisible: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onAddMate: (mate: AssemblyMate) => void;
  readonly onDeleteMate: (mateId: string) => void;
  readonly onSolveMates: () => void;
  readonly onSelect: (id: string | null) => void;
  readonly onOpenElectricalSource: (componentId?: string) => void;
  readonly linkReports: readonly ComponentLinkReport[];
  readonly bodyChoices: readonly { readonly id: string; readonly name: string }[];
  readonly onRebuildComponents: (componentIds?: readonly string[]) => void;
  readonly onLinkComponent: (componentId: string, bodyId: string) => void;
  readonly onUnlinkComponent: (componentId: string) => void;
  readonly freedoms: readonly ComponentFreedomReport[];
  readonly jointProblems: readonly JointProblem[];
  readonly onAddJoint: (joint: AssemblyJoint) => void;
  readonly onDeleteJoint: (jointId: string) => void;
  readonly onDriveJoint: (jointId: string, motion: readonly number[]) => void;
  readonly onJointLimits: (jointId: string, limits: readonly (AssemblyJointLimit | null)[]) => void;
  readonly onRestJoints: () => void;
  readonly projectRevision: number;
  readonly clash: AssemblyClashState | undefined;
  readonly clashRunning: boolean;
  readonly onRunClash: () => void;
  readonly clearance: AssemblyClearanceState | undefined;
  readonly onMeasureClearance: (firstId: string, secondId: string) => void;
}

/** The widest a freedom may be dragged when the user has set no limit on it: a full turn, or a metre of travel. */
function freedomRange(unit: "deg" | "mm"): number {
  return unit === "deg" ? 180 : 1000;
}

export function AssemblyInspector(props: AssemblyInspectorProps): React.JSX.Element {
  const selected = props.assembly.components.find((component) => component.id === props.selectedId);
  const [position, setPosition] = useState<[number, number, number]>([0, 0, 0]);
  const [mateKind, setMateKind] = useState<AssemblyMate["kind"]>("aligned-axis");
  const [mateAxis, setMateAxis] = useState<"x" | "y" | "z">("z");
  const [mateTargetId, setMateTargetId] = useState("");
  const [mateValueMm, setMateValueMm] = useState(25);
  const [mateValueDeg, setMateValueDeg] = useState(30);
  const [jointKind, setJointKind] = useState<AssemblyJointKind>("revolute");
  const [jointChildId, setJointChildId] = useState("");
  const [jointAxis, setJointAxis] = useState<"x" | "y" | "z">("z");
  const [jointLimited, setJointLimited] = useState(false);
  const [jointMinimum, setJointMinimum] = useState(0);
  const [jointMaximum, setJointMaximum] = useState(90);
  const [clearanceTargetId, setClearanceTargetId] = useState("");
  const [linkBodyId, setLinkBodyId] = useState("");
  useEffect(() => {
    if (selected !== undefined) setPosition([selected.translationMm[0], selected.translationMm[1], selected.translationMm[2]]);
  }, [selected?.id, selected?.translationMm[0], selected?.translationMm[1], selected?.translationMm[2]]);
  // Statuses are derived from the current positions, so a project saved before mates were enforced still reports truthfully.
  const derivedMates = useMemo(() => solveAssemblyMates(props.assembly, { move: false }).mates, [props.assembly]);
  const satisfied = derivedMates.filter((mate) => mate.status === "satisfied").length;
  const linkedDevices = props.assembly.electricalLinks?.length ?? 0;
  const installationHardware = Math.max(0, props.assembly.components.length - linkedDevices);
  const explodePercent = Math.round(Math.min(100, props.assembly.explodeMm / props.maxExplodeMm * 100));
  const mateTargets = selected === undefined ? [] : props.assembly.components.filter((component) => component.id !== selected.id);
  useEffect(() => {
    if (mateTargets.some((component) => component.id === mateTargetId)) return;
    setMateTargetId(mateTargets[0]?.id ?? "");
  }, [mateTargetId, mateTargets.map((component) => component.id).join("|")]);
  useEffect(() => {
    if (mateTargets.some((component) => component.id === jointChildId)) return;
    setJointChildId(mateTargets[0]?.id ?? "");
  }, [jointChildId, mateTargets.map((component) => component.id).join("|")]);
  useEffect(() => {
    if (mateTargets.some((component) => component.id === clearanceTargetId)) return;
    setClearanceTargetId(mateTargets[0]?.id ?? "");
  }, [clearanceTargetId, mateTargets.map((component) => component.id).join("|")]);
  // The body a snapshot most likely came from is the one its name starts with, so that one is offered first. A plate
  // primitive can only be the Part plate.
  const adoptable = selected === undefined ? [] : selected.shape === "mesh" ? props.bodyChoices
    : selected.shape === "plate" ? props.bodyChoices.filter((body) => body.id === TEMPLATE_PLATE_BODY_ID) : [];
  const likelyBodyId = (adoptable.find((body) => selected?.name.startsWith(body.name) === true) ?? adoptable[0])?.id ?? "";
  useEffect(() => {
    setLinkBodyId(likelyBodyId);
  }, [selected?.id, likelyBodyId]);

  const joints = props.assembly.joints ?? [];
  const jointFreedomList = jointFreedoms(jointKind);
  // Components with nothing to follow are left out, so a container's 200 primitives do not bury the linked ones.
  const hasPlate = props.bodyChoices.some((body) => body.id === TEMPLATE_PLATE_BODY_ID);
  const linkRows = props.linkReports.filter((row) => {
    const component = props.assembly.components.find((candidate) => candidate.id === row.componentId);
    return row.state !== "unlinked" || component?.shape === "mesh" || (hasPlate && component?.shape === "plate" && component.id === props.selectedId);
  });
  const outOfDate = props.linkReports.filter((row) => row.state === "out-of-date");
  const missingLinks = props.linkReports.filter((row) => row.state === "missing");
  const selectedLink = selected === undefined ? undefined : props.linkReports.find((row) => row.componentId === selected.id);
  const overConstrained = props.freedoms.filter((row) => row.state === "over-constrained");
  const clashStale = props.clash !== undefined && props.clash.revision !== props.projectRevision;
  const clearanceStale = props.clearance !== undefined && props.clearance.revision !== props.projectRevision;
  // A joint created on the selected component puts the child's own origin where it is now, in the parent's frame, so
  // making the joint does not drag the part across the model; the orientation still comes from the two joint axes.
  const jointOriginInParent = (): Vec3 => {
    const child = props.assembly.components.find((component) => component.id === jointChildId);
    if (selected === undefined || child === undefined) return [0, 0, 0];
    return applyPose(invertPose(poseOfPlacement({ translationMm: selected.translationMm, rotationDeg: selected.rotationDeg })), child.translationMm);
  };
  const axisDirection = (axis: "x" | "y" | "z"): Vec3 => axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1];

  return <aside className="inspector-panel" aria-label="Assembly inspector">
    <div className="inspector-title"><div><p>Assembly intent</p><h2>{props.assembly.name}</h2></div><CapabilityBadge level="preview" /></div>
    {selected !== undefined && <section className="selection-card priority-selection"><header><strong>{selected.name}</strong><span>{selected.shape}</span></header><dl className="compact-facts"><div><dt>Size</dt><dd>{selected.sizeMm.join(" × ")} mm</dd></div><div><dt>State</dt><dd>{selected.grounded ? "grounded" : "movable"} · {selected.visible ? "shown" : "hidden"}</dd></div></dl><div className="component-position-editor"><strong>Position · mm</strong><div>{(["X", "Y", "Z"] as const).map((axis, index) => <label key={axis}><span>{axis}</span><input aria-label={`${selected.name} ${axis} position in millimeters`} type="number" min="-10000" max="10000" step="1" value={position[index]} onChange={(event) => setPosition((current) => current.map((value, axisIndex) => axisIndex === index ? Number(event.target.value) : value) as [number, number, number])} /></label>)}</div><button className="primary" onClick={() => props.onMove(selected.id, position)}>Apply position</button></div><div className="component-actions"><button onClick={() => props.onToggleGrounded(selected.id)}>{selected.grounded ? "Release" : "Ground"}</button><button onClick={() => props.onToggleVisible(selected.id)}>{selected.visible ? "Hide" : "Show"}</button><button className="danger" onClick={() => props.onDelete(selected.id)}>Delete</button></div></section>}
    {selected?.masterCart !== undefined && <section className="master-cart-trace-card" data-testid="master-cart-assembly-trace"><header><div><span>MASTER CART GROUP</span><strong>{masterCartTemplate(selected.masterCart.templateId).name}</strong></div><span>{props.assembly.components.filter((component) => component.masterCart?.instanceId === selected.masterCart?.instanceId).length} bodies</span></header><dl className="compact-facts"><div><dt>Size</dt><dd>{selected.masterCart.sizeLabel}</dd></div><div><dt>Material</dt><dd>{selected.masterCart.materialLabel}</dd></div><div><dt>Finish</dt><dd>{selected.masterCart.finishLabel}</dd></div><div><dt>Parameters</dt><dd>{selected.masterCart.parameterSummary}</dd></div></dl><p>Move, ground, hide, or delete any selected detail to operate on the complete grouped catalog item.</p><a href={masterCartTemplate(selected.masterCart.templateId).sourceUrl} target="_blank" rel="noreferrer">Open category reference</a></section>}
    {props.assembly.safetyNotes !== undefined && <section className="assembly-safety-notes priority-boundary"><header><strong>{props.assembly.template === "bess-20ft-hc" ? "BESS engineering boundary" : props.assembly.template === "electrical-panel" ? "Wired-panel realization boundary" : "Template boundary"}</strong><span>review first</span></header>{props.assembly.safetyNotes.map((note) => <p key={note}><i />{note}</p>)}</section>}
    {props.assembly.electromechanicalSource !== undefined && <section className={`electromechanical-source-card ${props.assembly.electromechanicalSource.status}`}><header><strong>ECAD ↔ panel trace</strong><span>{props.assembly.electromechanicalSource.status}</span></header><dl className="compact-facts"><div><dt>Catalog</dt><dd>{props.assembly.electromechanicalSource.catalogRevision}</dd></div><div><dt>Layout</dt><dd>{props.assembly.electromechanicalSource.layoutPreset.replaceAll("-", " ")}</dd></div><div><dt>Devices</dt><dd>{linkedDevices} linked</dd></div><div><dt>Hardware</dt><dd>{installationHardware} generated</dd></div><div><dt>Conductors</dt><dd>{props.assembly.electricalRoutes?.length ?? 0} unsized</dd></div></dl>{props.assembly.electromechanicalSource.status === "stale" && <p>The schematic or linked package layout changed after conductor generation. Regenerate before relying on traceability.</p>}<button className="primary full" onClick={() => props.onOpenElectricalSource(selected?.sourceElectricalComponentId)}>Open {selected?.sourceElectricalComponentId === undefined ? "source schematic" : "selected source device"}</button></section>}
    <section className="assembly-template-card"><header><strong>{props.assembly.template === "electrical-panel" ? "Wired mounting-plate realization" : "Editable planning template"}</strong><span>{props.assembly.designStatus ?? "editable-preview"}</span></header><div><button className={props.assembly.template === "cargo-20ft" ? "active" : ""} onClick={() => props.onTemplate("cargo-20ft")}><strong>20 ft cargo</strong><small>6058 × 2438 × 2591 mm nominal</small></button><button className={props.assembly.template === "cargo-40ft-hc" ? "active" : ""} onClick={() => props.onTemplate("cargo-40ft-hc")}><strong>40 ft high cube</strong><small>12192 × 2438 × 2896 mm nominal</small></button><button className={props.assembly.template === "bess-20ft-hc" ? "active warning" : "warning"} onClick={() => props.onTemplate("bess-20ft-hc")}><strong>BESS arrangement</strong><small>20 ft HC · equipment + aisle study</small></button></div>{props.assembly.nominalEnvelopeMm !== undefined && <dl className="compact-facts"><div><dt>Nominal envelope</dt><dd>{props.assembly.nominalEnvelopeMm.join(" × ")} mm</dd></div><div><dt>Template</dt><dd>{(props.assembly.template ?? "custom").replaceAll("-", " ")}</dd></div></dl>}</section>
    <section className="explode-card">
      <header><div><strong>Exploded view</strong><small>50% model-scale travel limit</small></div><output>{props.assembly.explodeMm.toFixed(1)} mm · {explodePercent}%</output></header>
      <div className="explode-controls">
        <button onClick={() => { props.onExplodePreview(0); props.onExplodeCommit(0); }}>Assemble</button>
        <input
          aria-label="Assembly exploded-view distance"
          aria-valuetext={`${props.assembly.explodeMm.toFixed(1)} millimeters, ${explodePercent} percent exploded`}
          type="range"
          min="0"
          max={props.maxExplodeMm}
          step="0.1"
          value={props.assembly.explodeMm}
          onChange={(event) => props.onExplodePreview(Number(event.target.value))}
          onPointerUp={(event) => props.onExplodeCommit(Number(event.currentTarget.value))}
          onPointerCancel={(event) => props.onExplodeCommit(Number(event.currentTarget.value))}
          onKeyUp={(event) => props.onExplodeCommit(Number(event.currentTarget.value))}
          onBlur={(event) => props.onExplodeCommit(Number(event.currentTarget.value))}
        />
        <button onClick={() => { props.onExplodePreview(props.maxExplodeMm); props.onExplodeCommit(props.maxExplodeMm); }}>Full</button>
      </div>
      <meter min="0" max={props.maxExplodeMm} value={props.assembly.explodeMm}>{explodePercent}%</meter>
      <small className="property-help">Camera: lock the right palm, pinch thumb to index, then drag with mirrored 4x orbit; in Explode mode keep the palm open and move near/far. Touch: one finger orbits and two fingers slide vertically. A single project revision is committed when the gesture ends.</small>
    </section>
    <section className="inspector-section"><header><strong>Components</strong><span>{props.assembly.components.length}</span></header><div className="component-list">{props.assembly.components.map((component) => <button key={component.id} className={`${component.id === props.selectedId ? "selected" : ""} ${component.visible ? "" : "hidden-component"}`} onClick={() => props.onSelect(component.id === props.selectedId ? null : component.id)}><i style={{ background: component.color }} /><span><strong>{component.name}</strong><small>{component.shape} · {component.grounded ? "grounded" : "free"} · {component.visible ? "shown" : "hidden"}</small></span></button>)}</div></section>
    <section className="inspector-section"><header><strong>Create direct mate</strong><span>same canvas</span></header>
      {selected === undefined ? <p className="empty-copy">Select the first component in the canvas or browser.</p> : <div className="mate-builder">
        <label><span>First</span><output>{selected.name}</output></label>
        <label><span>Type</span><select value={mateKind} onChange={(event) => setMateKind(event.target.value as AssemblyMate["kind"])}><option value="aligned-axis">Aligned axis</option><option value="concentric">Concentric</option><option value="flush">Flush</option><option value="distance">Distance</option><option value="angle">Angle</option><option value="coincident-origin">Coincident origins</option><option value="fixed">Fixed</option></select></label>
        {mateKind !== "fixed" && <label><span>Second</span><select value={mateTargetId} onChange={(event) => setMateTargetId(event.target.value)}>{mateTargets.map((component) => <option key={component.id} value={component.id}>{component.name}</option>)}</select></label>}
        {mateKind !== "fixed" && mateKind !== "coincident-origin" && <label><span>Axis</span><select value={mateAxis} onChange={(event) => setMateAxis(event.target.value as "x" | "y" | "z")}><option value="x">X axis</option><option value="y">Y axis</option><option value="z">Z axis</option></select></label>}
        {mateKind === "distance" && <label><span>Gap · mm</span><input aria-label="Distance mate gap in millimetres" type="number" min="-10000" max="10000" step="0.1" value={mateValueMm} onChange={(event) => setMateValueMm(Number(event.target.value))} /></label>}
        {mateKind === "angle" && <label><span>Angle · deg</span><input aria-label="Angle mate angle in degrees" type="number" min="0" max="180" step="0.5" value={mateValueDeg} onChange={(event) => setMateValueDeg(Number(event.target.value))} /></label>}
        <button className="primary" disabled={mateKind !== "fixed" && mateTargetId.length === 0} onClick={() => { const target = mateTargets.find((component) => component.id === mateTargetId); props.onAddMate({ id: `mate:user-${crypto.randomUUID()}`, name: mateKind === "fixed" ? `${selected.name} fixed` : `${selected.name} / ${target?.name ?? "component"}`, kind: mateKind, componentIds: mateKind === "fixed" ? [selected.id] : [selected.id, mateTargetId], ...(mateKind === "fixed" || mateKind === "coincident-origin" ? {} : { axis: mateAxis }), ...(mateKind === "distance" ? { valueMm: mateValueMm } : {}), ...(mateKind === "angle" ? { valueDeg: mateValueDeg } : {}), status: "satisfied" }); }}>Create mate</button>
        <small>Creating a mate moves the second part onto the first; a grounded part never moves. {describeMateKind(mateKind)}</small>
      </div>}
    </section>
    <section className="inspector-section"><header><strong>Direct mates</strong><span>{satisfied}/{derivedMates.length} satisfied</span></header><button className="palette-action" disabled={props.assembly.mates.length === 0} onClick={props.onSolveMates}>Solve mates (move parts into place)</button><div className="mate-list">{derivedMates.map((mate) => <div key={mate.id} className="mate-record"><button onClick={() => props.onSelect(mate.id)} className={mate.id === props.selectedId ? "selected" : ""}><span className={`mate-status ${mate.status}`} aria-label={mate.status} /><span><strong>{mate.name}</strong><small>{mate.kind}{mate.axis === undefined ? "" : ` · ${mate.axis.toUpperCase()} axis`}</small></span></button><button className="mate-delete" onClick={() => props.onDeleteMate(mate.id)} aria-label={`Delete ${mate.name}`}>×</button></div>)}</div></section>
    <section className="inspector-section" data-testid="assembly-part-links"><header><strong>Part link</strong><span>{outOfDate.length === 0 && missingLinks.length === 0 ? `${linkRows.filter((row) => row.state === "up-to-date").length} up to date` : `${outOfDate.length} out of date, ${missingLinks.length} missing`}</span></header>
      {linkRows.length === 0 ? <p className="empty-copy">No component in this assembly is built from a part body. Use Insert into assembly in the Part workspace to create one that follows its body.</p> : <>
        <div className="part-link-list">{linkRows.map((row) => <button key={row.componentId} className={`part-link-row ${row.state} ${row.componentId === props.selectedId ? "selected" : ""}`} onClick={() => props.onSelect(row.componentId === props.selectedId ? null : row.componentId)}>
          <span className={`link-status ${row.state}`} aria-label={row.state.replaceAll("-", " ")} />
          <span><strong>{row.componentName}</strong><small>{row.state === "up-to-date" ? "up to date" : row.state === "out-of-date" ? "out of date" : row.state === "missing" ? "body missing" : "snapshot, not linked"}{row.bodyName === undefined ? "" : ` · ${row.bodyName}`}</small></span>
        </button>)}</div>
        <button className="palette-action" disabled={outOfDate.length === 0} onClick={() => props.onRebuildComponents()}>Rebuild {outOfDate.length === 0 ? "components" : `${outOfDate.length} out-of-date component${outOfDate.length === 1 ? "" : "s"}`}</button>
      </>}
      {selectedLink !== undefined && <p className="part-link-explanation">{selectedLink.explanation}</p>}
      {selected !== undefined && selectedLink?.state === "unlinked" && adoptable.length > 0 && <div className="mate-builder">
        <label><span>Adopt body</span><select value={linkBodyId} onChange={(event) => setLinkBodyId(event.target.value)}>{adoptable.map((body) => <option key={body.id} value={body.id}>{body.name}</option>)}</select></label>
        <button className="palette-action" disabled={linkBodyId.length === 0} onClick={() => props.onLinkComponent(selected.id, linkBodyId)}>Adopt part link</button>
        <small>Adopting changes no geometry. The link records which body the component came from and what that body looked like, so a snapshot that still matches reads up to date and one that has fallen behind reads out of date.</small>
      </div>}
      {selected !== undefined && selectedLink !== undefined && selectedLink.state !== "unlinked" && <div className="component-actions">
        <button onClick={() => props.onRebuildComponents([selected.id])}>Rebuild this one</button>
        <button onClick={() => props.onUnlinkComponent(selected.id)}>Unlink</button>
      </div>}
    </section>
    <section className="inspector-section" data-testid="assembly-joint-builder"><header><strong>Create joint</strong><span>6 DOF</span></header>
      {selected === undefined ? <p className="empty-copy">Select the parent component in the canvas or browser.</p> : mateTargets.length === 0 ? <p className="empty-copy">A joint needs a second component. Insert one first.</p> : <div className="mate-builder">
        <label><span>Parent</span><output>{selected.name}</output></label>
        <label><span>Child</span><select value={jointChildId} onChange={(event) => setJointChildId(event.target.value)}>{mateTargets.map((component) => <option key={component.id} value={component.id}>{component.name}</option>)}</select></label>
        <label><span>Kind</span><select value={jointKind} onChange={(event) => setJointKind(event.target.value as AssemblyJointKind)}>{ASSEMBLY_JOINT_KINDS.map((kind) => <option key={kind} value={kind}>{kind.slice(0, 1).toUpperCase()}{kind.slice(1)}</option>)}</select></label>
        {jointKind !== "rigid" && <label><span>Axis</span><select value={jointAxis} onChange={(event) => setJointAxis(event.target.value as "x" | "y" | "z")}><option value="x">X axis</option><option value="y">Y axis</option><option value="z">Z axis</option></select></label>}
        {jointFreedomList.length > 0 && <label className="checkbox-row"><input type="checkbox" checked={jointLimited} onChange={(event) => setJointLimited(event.target.checked)} /><span>Limit the first freedom</span></label>}
        {jointLimited && jointFreedomList[0] !== undefined && <div className="joint-limit-fields">
          <label><span>Min · {jointFreedomList[0].unit}</span><input aria-label={`Joint minimum in ${jointFreedomList[0].unit}`} type="number" step="0.5" value={jointMinimum} onChange={(event) => setJointMinimum(Number(event.target.value))} /></label>
          <label><span>Max · {jointFreedomList[0].unit}</span><input aria-label={`Joint maximum in ${jointFreedomList[0].unit}`} type="number" step="0.5" value={jointMaximum} onChange={(event) => setJointMaximum(Number(event.target.value))} /></label>
        </div>}
        <button className="primary" disabled={jointChildId.length === 0 || (jointLimited && jointMaximum < jointMinimum)} onClick={() => {
          const child = mateTargets.find((component) => component.id === jointChildId);
          const axis = axisDirection(jointAxis);
          const rest = Math.min(Math.max(0, jointMinimum), jointMaximum);
          props.onAddJoint({
            id: `joint:user-${crypto.randomUUID()}`,
            name: `${selected.name} / ${child?.name ?? "component"} ${jointKind}`.slice(0, 120),
            kind: jointKind,
            componentIds: [selected.id, jointChildId],
            first: { pointMm: jointOriginInParent(), axisDirection: axis },
            second: { pointMm: [0, 0, 0], axisDirection: axis },
            motion: jointFreedomList.map(() => 0),
            ...(jointLimited && jointFreedomList.length > 0 ? { limits: jointFreedomList.map((_freedom, index) => index === 0 ? { minimum: jointMinimum, maximum: jointMaximum, rest } : null) } : {})
          });
        }}>Create joint</button>
        <small>The joint origin starts where the child already is, so creating it does not drag the part across the model; the child then takes the parent{"\u2019"}s orientation turned by the joint axes. A rigid joint leaves no freedom; revolute one turn; slider one travel; cylindrical a turn and a travel; planar two travels and a turn; ball three turns. The child must not be grounded and must not already be held by another joint.</small>
      </div>}
    </section>
    {(joints.length > 0 || props.jointProblems.length > 0) && <section className="inspector-section" data-testid="assembly-joints"><header><strong>Joints</strong><span>{joints.length}</span></header>
      <button className="palette-action" disabled={joints.length === 0} onClick={props.onRestJoints}>Put every joint back to rest</button>
      <div className="joint-list">{joints.map((joint) => {
        const freedomsOfJoint = jointFreedoms(joint.kind);
        const parentName = props.assembly.components.find((component) => component.id === joint.componentIds[0])?.name ?? joint.componentIds[0];
        const childName = props.assembly.components.find((component) => component.id === joint.componentIds[1])?.name ?? joint.componentIds[1];
        return <div key={joint.id} className="joint-record">
          <div className="joint-record-head">
            <button onClick={() => props.onSelect(joint.id === props.selectedId ? null : joint.id)} className={joint.id === props.selectedId ? "selected" : ""}><span><strong>{joint.name}</strong><small>{joint.kind} · {parentName} → {childName}</small></span></button>
            <button className="mate-delete" onClick={() => props.onDeleteJoint(joint.id)} aria-label={`Delete ${joint.name}`}>×</button>
          </div>
          {freedomsOfJoint.map((freedom, index) => {
            const limit = joint.limits?.[index] ?? null;
            const low = limit === null ? -freedomRange(freedom.unit) : limit.minimum;
            const high = limit === null ? freedomRange(freedom.unit) : limit.maximum;
            return <label key={freedom.label} className="joint-drive">
              <span>{freedom.label}</span>
              <input
                aria-label={`${joint.name}: ${freedom.label} in ${freedom.unit === "deg" ? "degrees" : "millimetres"}`}
                type="range"
                min={low}
                max={high}
                step={freedom.unit === "deg" ? 0.5 : 0.1}
                value={joint.motion[index] ?? 0}
                onChange={(event) => props.onDriveJoint(joint.id, joint.motion.map((value, position) => position === index ? Number(event.target.value) : value))}
              />
              <output>{(joint.motion[index] ?? 0).toFixed(1)} {freedom.unit}{limit === null ? "" : ` · ${limit.minimum} to ${limit.maximum}`}</output>
              <button className="palette-action" onClick={() => props.onJointLimits(joint.id, freedomsOfJoint.map((_entry, position) => position === index ? (limit === null ? { minimum: Math.min(0, joint.motion[index] ?? 0), maximum: Math.max(0, joint.motion[index] ?? 0), rest: joint.motion[index] ?? 0 } : null) : (joint.limits?.[position] ?? null)))}>{limit === null ? "Limit to here" : "Remove limit"}</button>
            </label>;
          })}
        </div>;
      })}</div>
      {props.jointProblems.map((problem) => <p key={problem.jointId + problem.kind} className="joint-problem">{problem.message}</p>)}
    </section>}
    <section className="inspector-section" data-testid="assembly-freedoms"><header><strong>Degrees of freedom</strong><span>{overConstrained.length === 0 ? "none over-constrained" : `${overConstrained.length} over-constrained`}</span></header>
      <div className="freedom-list">{props.freedoms.map((row) => <div key={row.componentId} className={`freedom-row ${row.state}`}><button onClick={() => props.onSelect(row.componentId === props.selectedId ? null : row.componentId)} className={row.componentId === props.selectedId ? "selected" : ""}><span><strong>{row.componentName}</strong><small>{row.translation} of 3 directions · {row.rotation} of 3 turns · {row.state.replaceAll("-", " ")}</small></span></button></div>)}</div>
      {selected !== undefined && <p className="freedom-explanation">{props.freedoms.find((row) => row.componentId === selected.id)?.explanation ?? ""}</p>}
      <small className="property-help">The counts are added up, not ranked: two constraints that take away the same freedom are counted twice and the component is reported over-constrained. PS3D does not rank a constraint matrix, so it names what holds a component instead of guessing which constraint is the redundant one.</small>
    </section>
    <section className={`interference-card ${props.clash === undefined ? "" : props.clash.report.interferingCount === 0 ? "clear" : "warning"}`} data-testid="assembly-exact-clash"><header><strong>Exact clash</strong><span>{props.clash === undefined ? "not run" : `${props.clash.report.interferingCount} interfering, ${props.clash.report.touchingCount} touching`}</span></header>
      <button className="palette-action" disabled={props.clashRunning} onClick={props.onRunClash}>{props.clashRunning ? "Measuring…" : "Run exact clash (triangle against triangle)"}</button>
      {props.clash === undefined ? <p>Not measured yet. The exact check builds a bounding-volume hierarchy over the triangles of every visible body and intersects triangle against triangle, so an angled brace a few millimetres clear of a wall comes out clear where the axis-aligned screen above calls it a clash.</p> : <>
        {clashStale && <p className="stale-note">The assembly changed after this scan. Run it again before relying on the numbers.</p>}
        {props.clash.report.pairs.length === 0 && <p>No pair of visible bodies interferes or touches at a {props.clash.report.toleranceMm} mm tolerance.</p>}
        {props.clash.report.pairs.map((pair) => <p key={pair.componentIds.join("|")} className={pair.state}>
          <strong>{pair.componentNames.join(" / ")}</strong> {pair.state === "interfering" ? `interfere${pair.penetrationMeasured ? ` by ${pair.penetrationMm.toFixed(3)} mm` : " (the overlap is a sliver thinner than the triangles can measure, so no depth is reported)"}` : `touch, ${pair.separationMm === 0 ? "exactly" : `within ${pair.separationMm.toFixed(4)} mm`}`} at ({pair.contactPointMm.map((value) => value.toFixed(1)).join(", ")}) mm{pair.containment === "none" ? "" : pair.containment === "first-inside-second" ? `; ${pair.componentNames[0]} is wholly inside ${pair.componentNames[1]}` : `; ${pair.componentNames[1]} is wholly inside ${pair.componentNames[0]}`}.
        </p>)}
        {props.clash.report.truncated && <p className="stale-note">The pair list stopped at its cap, so this is not the whole picture.</p>}
        <small className="property-help">Measured: {props.clash.report.componentsTested} bodies, {props.clash.report.trianglesTested.toLocaleString("en-GB")} triangles, {props.clash.report.pairsTested} pairs ({props.clash.report.pairsSkippedByBounds} separated by their bounding boxes alone, {props.clash.report.pairsClear} clear after the exact test), {props.clash.report.triangleTests.toLocaleString("en-GB")} triangle-against-triangle tests, {props.clash.elapsedMs} ms.</small>
      </>}
    </section>
    <section className="inspector-section" data-testid="assembly-clearance"><header><strong>Minimum clearance</strong><span>two bodies</span></header>
      {selected === undefined ? <p className="empty-copy">Select the first component in the canvas or browser.</p> : mateTargets.length === 0 ? <p className="empty-copy">A clearance needs a second component.</p> : <div className="mate-builder">
        <label><span>First</span><output>{selected.name}</output></label>
        <label><span>Second</span><select value={clearanceTargetId} onChange={(event) => setClearanceTargetId(event.target.value)}>{mateTargets.map((component) => <option key={component.id} value={component.id}>{component.name}</option>)}</select></label>
        <button className="palette-action" disabled={clearanceTargetId.length === 0} onClick={() => props.onMeasureClearance(selected.id, clearanceTargetId)}>Measure clearance</button>
        {props.clearance !== undefined && <>
          {clearanceStale && <p className="stale-note">The assembly changed after this measurement.</p>}
          <dl className="compact-facts">
            <div><dt>Gap</dt><dd>{props.clearance.measurement.state === "clear" ? `${props.clearance.measurement.distanceMm.toFixed(4)} mm` : props.clearance.measurement.state === "touching" ? "touching" : "interfering"}</dd></div>
            <div><dt>Between</dt><dd>{props.clearance.measurement.componentNames.join(" / ")}</dd></div>
            <div><dt>On the first</dt><dd>{props.clearance.measurement.firstPointMm.map((value) => value.toFixed(2)).join(", ")} mm</dd></div>
            <div><dt>On the second</dt><dd>{props.clearance.measurement.secondPointMm.map((value) => value.toFixed(2)).join(", ")} mm</dd></div>
          </dl>
        </>}
        <small>The two closest points on the real triangles, not on their bounding boxes. Two surfaces that cross share points, so an interfering pair has no positive distance and is reported as interfering instead.</small>
      </div>}
    </section>
    <section className={`interference-card ${props.interferences.length === 0 ? "clear" : "warning"}`}><header><strong>Fast box screen</strong><span>{props.interferences.length} candidate{props.interferences.length === 1 ? "" : "s"}</span></header>{props.interferences.length === 0 ? <p>No axis-aligned box overlap at this exploded distance, so nothing can be interfering.</p> : <><p>These boxes overlap. A box overlap is not a clash: anything angled or close-packed shows up here when the solids are clear. Run the exact clash above to find out.</p>{props.interferences.map((candidate) => <p key={candidate.componentIds.join("|")}>{names(candidate, props.assembly.components)} boxes overlap by approximately {candidate.volumeCubicMm.toFixed(1)} mm³.</p>)}</>}</section>
    <div className="scope-note"><strong>Preview boundary</strong><p>{props.assembly.template === "electrical-panel" ? "Device bodies are generic panel-scale proxies; conductor diameter and color are visualization only. Joints and mates use deterministic direct transforms; the exact clash measures the drawn triangles." : "Joints move parts about real axes and hold their limits; mates move and turn parts by the rules each kind names. Degrees of freedom are counted, not ranked: a component held twice is reported over-constrained rather than resolved. Clash is exact triangle-against-triangle over the geometry the viewport draws; the box screen above is only a first pass."}</p></div>
  </aside>;
}

function names(candidate: InterferenceCandidate, components: readonly { readonly id: string; readonly name: string }[]): string {
  return candidate.componentIds.map((id) => components.find((component) => component.id === id)?.name ?? id.split(":")[1] ?? id).join(" / ");
}
