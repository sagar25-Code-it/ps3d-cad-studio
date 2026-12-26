import { useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject, RefObject } from "react";
import type { Curve3D, Curve3DMiss, Curve3DProjection, Curve3DStrand, DesignSolidFeature, Vec3, WorkbenchOperation, WorkbenchProject } from "../../../packages/workbench-core/src/index.js";
import { applyWorkbenchOperation, closedLoop, curve3dLengthMm, designOf, isReferenceFeature, referenceStepOf } from "../../../packages/workbench-core/src/index.js";
import type { ThreeViewportAdapter, ViewportGuideSegment, ViewportMeasurePoint, ViewportPointDrag } from "../../../packages/viewport-three/src/index.js";
import { missedReport, newProjectedCurve, resolveProjection } from "./curve3d-follow.js";
import {
  blankPathForm, DEFAULT_GRID_STEP_MM, editedPathStep, evaluatePathForm, gridAnchor, newPathCurve, pathFormOfStep, pathHandles, pathPreviewSegments, rowAfterDrag, rowFromPick, nextRow, viewNormalOf,
  type PathForm, type PathPickMode, type PathRow
} from "./curve3d-panel.js";
import { blankProjectionForm, evaluateProjectionForm, projectableCurves, projectableSketches, projectionFormOfStep, projectionName, type ProjectionForm } from "./curve3d-projection-panel.js";
import type { EscapeAppFlags } from "./esc-order.js";
import { applyReferenceEdit } from "./reference-edit.js";
import { Curve3DPanel } from "./ui/Curve3DPanel.js";
import { ProjectCurvePanel, type ProjectionReadout } from "./ui/ProjectCurvePanel.js";

/**
 * The 3D path and Project to surface commands of the Part view: the two docked panels, the clicks and marker drags that feed the path
 * panel, the live preview drawn in the view while a panel is open, and the commits (one undo step each). The pure parts are in
 * curve3d-panel.ts and curve3d-projection-panel.ts; this file is the glue to the viewport and the project.
 */

type OperationIntent = WorkbenchOperation extends infer T ? T extends { readonly kind: string } ? Omit<T, "operationId" | "expectedRevision"> : never : never;

export interface Curve3dToolsDeps {
  readonly project: WorkbenchProject;
  readonly projectRef: RefObject<WorkbenchProject>;
  readonly viewportRef: RefObject<ThreeViewportAdapter | undefined>;
  readonly pickRef: MutableRefObject<((point: ViewportMeasurePoint | null) => void) | null>;
  readonly azimuthDeg: number;
  readonly elevationDeg: number;
  /** The app's commit with replay: applies `intent` (to `options.from` when given), rebuilds what follows and records one project. */
  readonly commit: (intent: OperationIntent, mustApply?: string, forceReplay?: boolean, options?: { readonly from?: WorkbenchProject }) => Promise<boolean>;
  readonly say: (message: string, failed?: boolean) => void;
  readonly busy: boolean;
  readonly escapeFlags: () => EscapeAppFlags;
}

interface PathSession {
  readonly editingStepId?: string;
  readonly form: PathForm;
  readonly picking: boolean;
  readonly pickMode: PathPickMode;
  readonly snap: boolean;
  readonly gridStep: string;
  readonly note: string;
}

interface ProjectionSession {
  readonly editingStepId?: string;
  readonly form: ProjectionForm;
  readonly pickingTarget: boolean;
}

export interface Curve3dTools {
  readonly startPath: () => void;
  readonly startProjection: (preferSketchId?: string) => void;
  /** Opens the panel for a 3D curve step (a double-click on it); false when the step is not a 3D curve. */
  readonly edit: (feature: DesignSolidFeature) => boolean;
  /** True while one of the panels is open. */
  readonly open: boolean;
  readonly panels: React.JSX.Element;
}

const stepMm = (text: string): number => { const value = Number(text.trim().replace(",", ".")); return Number.isFinite(value) && value > 0 ? value : DEFAULT_GRID_STEP_MM; };

const segmentsOfStrands = (strands: readonly Curve3DStrand[]): readonly ViewportGuideSegment[] => strands.flatMap((strand) => {
  const line = closedLoop(strand);
  return line.slice(1).map((point, index): ViewportGuideSegment => [line[index]!, point]);
});

/** The step with a projection's new result, for an edit (the same identity, the new recipe and strands). */
export function editedProjectionStep(step: DesignSolidFeature, name: string, projection: Curve3DProjection, strands: readonly Curve3DStrand[], missed: readonly Curve3DMiss[], expressions: Readonly<Record<string, string>>): DesignSolidFeature {
  const { expressions: _previous, ...plain } = step;
  void _previous;
  const edited: DesignSolidFeature = { ...plain, name, reference: { kind: "curve", definition: { kind: "projection", projection, strands, missed } } };
  return Object.keys(expressions).length === 0 ? edited : { ...edited, expressions };
}

export function useCurve3dTools(deps: Curve3dToolsDeps): Curve3dTools {
  const [path, setPath] = useState<PathSession | null>(null);
  const [projection, setProjection] = useState<ProjectionSession | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;
  const projectionRef = useRef(projection);
  projectionRef.current = projection;
  const viewNormal = useMemo(() => viewNormalOf(deps.azimuthDeg, deps.elevationDeg), [deps.azimuthDeg, deps.elevationDeg]);
  const viewNormalRef = useRef(viewNormal);
  viewNormalRef.current = viewNormal;
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const dragStart = useRef<{ readonly index: number; readonly row: PathRow; readonly was: Vec3 } | null>(null);

  const closePath = (message?: string): void => { setPath(null); if (message !== undefined) depsRef.current.say(message); };
  const closeProjection = (message?: string): void => { setProjection(null); if (message !== undefined) depsRef.current.say(message); };

  // ---- 3D path: clicks in the view add points -------------------------------------------------
  const pathPicking = path !== null && path.picking;
  const pickMode = path?.pickMode;
  useEffect(() => {
    if (!pathPicking) return undefined;
    const viewport = depsRef.current.viewportRef.current;
    if (viewport === undefined) return undefined;
    const handler = (point: ViewportMeasurePoint | null): void => {
      if (point === null) { closePath("3D path cancelled; nothing changed."); return; }
      const session = pathRef.current;
      if (session === null) return;
      const result = rowFromPick(point, { mode: session.pickMode, snap: session.snap, gridStepMm: stepMm(session.gridStep), viewNormal: viewNormalRef.current });
      if (result.row === undefined) { setPath((current) => current === null ? current : { ...current, note: result.reason }); return; }
      const row = result.row;
      setPath((current) => current === null ? current : { ...current, form: { ...current.form, rows: [...current.form.rows, row] }, note: `Point ${current.form.rows.length + 1} placed on ${result.where}.` });
    };
    depsRef.current.pickRef.current?.(null);
    depsRef.current.pickRef.current = handler;
    viewport.setNavigationMode("measure");
    viewport.setPickIntent(pickMode === "vertex" ? "vertex" : pickMode === "edge-end" ? "edge" : null);
    return () => {
      if (depsRef.current.pickRef.current === handler) depsRef.current.pickRef.current = null;
      viewport.setPickIntent(null);
      viewport.setGridPick(null);
      viewport.setNavigationMode("select");
    };
  }, [pathPicking, pickMode]);

  // ---- 3D path: the path, its markers and the grid plane the next click lands in ------------------
  const pathOpen = path !== null;
  useEffect(() => {
    if (!pathOpen) return undefined;
    return () => {
      const viewport = depsRef.current.viewportRef.current;
      viewport?.setPointHandles([]);
      viewport?.setGuideSegments([]);
      viewport?.setGridPick(null);
    };
  }, [pathOpen]);
  useEffect(() => {
    const viewport = deps.viewportRef.current;
    if (viewport === undefined || path === null) return;
    const live = deps.project;
    viewport.setGridPick(path.picking && path.pickMode === "point" ? gridAnchor(live, path.form) : null);
    const evaluation = evaluatePathForm(live, path.form);
    const handles = pathHandles(live, path.form, viewNormal);
    const segments: readonly ViewportGuideSegment[] = evaluation.ok
      ? pathPreviewSegments(evaluation.definition)
      : handles.slice(1).map((handle, index): ViewportGuideSegment => [handles[index]!.pointMm, handle.pointMm]);
    viewport.setGuideSegments(segments, segments.map((_, index) => index));
    viewport.setPointHandles(handles, (drag: ViewportPointDrag) => {
      const session = pathRef.current;
      if (session === null) return;
      if (drag.phase === "start") {
        const row = session.form.rows[drag.id];
        if (row !== undefined) dragStart.current = { index: drag.id, row, was: drag.pointMm as Vec3 };
        return;
      }
      const start = dragStart.current;
      if (start === null) return;
      const settings = { snap: session.snap, gridStepMm: stepMm(session.gridStep), viewNormal: viewNormalRef.current };
      const row = drag.phase === "cancel" ? start.row : rowAfterDrag(start.row, start.was, drag.pointMm as Vec3, settings);
      setPath((current) => current === null ? current : { ...current, form: { ...current.form, rows: current.form.rows.map((entry, index): PathRow => index === start.index ? row : entry) }, note: drag.phase === "cancel" ? "Move cancelled." : `Point ${start.index + 1} moved.` });
      if (drag.phase !== "move") dragStart.current = null;
    });
  }, [path?.form, path?.picking, path?.pickMode, path?.snap, path?.gridStep, pathOpen, deps.project, viewNormal]);

  // ---- Project to surface: a click picks the face or the solid -----------------------------------
  const projectionPicking = projection !== null && projection.pickingTarget;
  useEffect(() => {
    if (!projectionPicking) return undefined;
    const viewport = depsRef.current.viewportRef.current;
    if (viewport === undefined) return undefined;
    const handler = (point: ViewportMeasurePoint | null): void => {
      if (point === null) { setProjection((current) => current === null ? current : { ...current, pickingTarget: false }); depsRef.current.say("Pick cancelled."); return; }
      const session = projectionRef.current;
      if (session === null) return;
      const body = (depsRef.current.projectRef.current?.part.generalBodies ?? []).find((candidate) => candidate.id === point.semanticId);
      if (body === undefined) { depsRef.current.say("Click a solid of the part."); return; }
      if (session.form.targetKind === "body") { setProjection({ ...session, pickingTarget: false, form: { ...session.form, bodyId: body.id, faceKey: "" } }); depsRef.current.say(`Projecting onto ${body.name}.`); return; }
      const face = point.faceIndex === undefined || point.faceIndex === null ? undefined : body.brep?.faces[point.faceIndex];
      if (face === undefined) { depsRef.current.say(`${body.name} has no named faces to pick. Choose "Any visible solid" to project onto its whole surface.`, true); return; }
      setProjection({ ...session, pickingTarget: false, form: { ...session.form, bodyId: body.id, faceKey: face.key } });
      depsRef.current.say(`Projecting onto face ${face.key} of ${body.name}.`);
    };
    depsRef.current.pickRef.current?.(null);
    depsRef.current.pickRef.current = handler;
    viewport.setNavigationMode("measure");
    return () => {
      if (depsRef.current.pickRef.current === handler) depsRef.current.pickRef.current = null;
      viewport.setNavigationMode("select");
    };
  }, [projectionPicking]);

  // ---- Project to surface: the live result, drawn in the view ---------------------------------------
  const projectionForm = projection?.form;
  const live = useMemo((): { readonly readout: ProjectionReadout; readonly strands: readonly Curve3DStrand[] } | null => {
    if (projectionForm === undefined) return null;
    const evaluated = evaluateProjectionForm(deps.project, projectionForm);
    if (!evaluated.ok) return { readout: { ok: false, summary: evaluated.message, missed: [] }, strands: [] };
    const outcome = resolveProjection(deps.project, evaluated.projection);
    if (!outcome.ok) return { readout: { ok: false, summary: outcome.message, missed: [] }, strands: [] };
    const missed = missedReport(outcome.missed);
    const total = outcome.missed.reduce((sum, entry) => sum + entry.missed, 0);
    if (outcome.strands.length === 0) return { readout: { ok: false, summary: `Nothing landed on the target: ${total} samples missed it. Check the direction and the surface.`, missed }, strands: [] };
    const length = outcome.strands.reduce((sum, strand) => sum + curve3dLengthMm({ kind: "path", type: "polyline", closed: strand.closed, points: strand.points }), 0);
    const points = outcome.strands.reduce((sum, strand) => sum + strand.points.length, 0);
    return { readout: { ok: true, summary: `${outcome.strands.length} ${outcome.strands.length === 1 ? "curve" : "curves"} landed, ${points} points, ${Number(length.toFixed(3))} mm long${total > 0 ? `; ${total} samples missed the surface` : ""}.`, missed }, strands: outcome.strands };
  }, [projectionForm, deps.project]);
  const projectionOpen = projection !== null;
  useEffect(() => {
    if (!projectionOpen) return undefined;
    return () => depsRef.current.viewportRef.current?.setGuideSegments([]);
  }, [projectionOpen]);
  useEffect(() => {
    const viewport = deps.viewportRef.current;
    if (viewport === undefined || live === null) return;
    const segments = segmentsOfStrands(live.strands);
    viewport.setGuideSegments(segments, segments.map((_, index) => index));
  }, [live, deps.viewportRef]);

  // ---- Commits -------------------------------------------------------------------------------------------
  const refuse = (message: string): void => depsRef.current.say(message, true);

  /** Adds a curve (and, when its numbers are expressions, binds them) as one project, then rebuilds what follows. */
  const addCurve = async (curve: Curve3D, expressions: Readonly<Record<string, string>>): Promise<boolean> => {
    const current = depsRef.current;
    const live = current.projectRef.current;
    if (live === null) return false;
    if (Object.keys(expressions).length === 0) return current.commit({ kind: "add-curve3d", curve });
    const added = applyWorkbenchOperation(live, { kind: "add-curve3d", curve, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: live.revision } as WorkbenchOperation);
    if (!added.ok) { refuse(added.diagnostics[0]?.message ?? "The 3D curve was refused."); return false; }
    const step = referenceStepOf(designOf(added.value.project), curve.id);
    if (step === undefined) { refuse("The 3D curve could not be added to the timeline."); return false; }
    return current.commit({ kind: "update-design-reference", feature: { ...step, expressions } }, undefined, true, { from: added.value.project });
  };

  const applyPath = async (): Promise<void> => {
    const session = pathRef.current;
    const current = depsRef.current;
    const live = current.projectRef.current;
    if (session === null || live === null) return;
    const evaluation = evaluatePathForm(live, session.form);
    if (!evaluation.ok) { refuse(evaluation.message); return; }
    const name = session.form.name.trim() === "" ? "3D path" : session.form.name.trim().slice(0, 120);
    if (session.editingStepId !== undefined) {
      const step = designOf(live).features.find((feature) => feature.id === session.editingStepId);
      if (step === undefined || !isReferenceFeature(step)) { refuse("The 3D path is no longer in the timeline."); return; }
      const done = await applyReferenceEdit({ project: () => depsRef.current.projectRef.current ?? live, commit: current.commit, refuse }, editedPathStep(step, name, evaluation));
      if (done) closePath(`Updated ${name}: ${evaluation.definition.points.length} points, ${Number(evaluation.lengthMm.toFixed(3))} mm long.`);
      return;
    }
    const curve = newPathCurve(`curve3d:${crypto.randomUUID()}`, name, evaluation);
    if (await addCurve(curve, evaluation.expressions)) closePath(`Created ${name}: ${evaluation.definition.points.length} points, ${Number(evaluation.lengthMm.toFixed(3))} mm long. Double-click its timeline step to edit it.`);
  };

  const applyProjection = async (): Promise<void> => {
    const session = projectionRef.current;
    const current = depsRef.current;
    const project = current.projectRef.current;
    if (session === null || project === null) return;
    const evaluated = evaluateProjectionForm(project, session.form);
    if (!evaluated.ok) { refuse(evaluated.message); return; }
    const name = session.form.name.trim() === "" ? projectionName(project, evaluated.projection) : session.form.name.trim().slice(0, 120);
    if (session.editingStepId !== undefined) {
      const step = designOf(project).features.find((feature) => feature.id === session.editingStepId);
      if (step === undefined || !isReferenceFeature(step)) { refuse("The projected curve is no longer in the timeline."); return; }
      const outcome = resolveProjection(project, evaluated.projection);
      if (!outcome.ok) { refuse(outcome.message); return; }
      if (outcome.strands.length === 0) { refuse("Nothing landed on the target, so the projection was not changed."); return; }
      const next = editedProjectionStep(step, name, evaluated.projection, outcome.strands, outcome.missed, evaluated.expressions);
      const done = await applyReferenceEdit({ project: () => depsRef.current.projectRef.current ?? project, commit: current.commit, refuse }, next);
      if (done) closeProjection(`Updated ${name}.`);
      return;
    }
    const made = newProjectedCurve(project, `curve3d:${crypto.randomUUID()}`, name, evaluated.projection);
    if (!made.ok) { refuse(made.message); return; }
    if (await addCurve(made.curve, evaluated.expressions)) {
      const definition = made.curve.definition;
      const missed = definition.kind === "projection" ? definition.missed.reduce((sum, entry) => sum + entry.missed, 0) : 0;
      closeProjection(`Projected onto the surface as ${name}${missed > 0 ? `; ${missed} samples missed it (${missedReport(definition.kind === "projection" ? definition.missed : []).join("; ")})` : ""}. It follows the sketch and the solid when they change.`);
    }
  };

  // ---- Entry points ----------------------------------------------------------------------------------------------
  const startPath = (): void => {
    setProjection(null);
    setPath({ form: blankPathForm(), picking: true, pickMode: "point", snap: true, gridStep: String(DEFAULT_GRID_STEP_MM), note: "" });
    depsRef.current.say("3D path: click in the view to place points (a face, a corner, an edge end or the grid plane), or type them in the panel. Esc cancels.");
  };
  const startProjection = (preferSketchId?: string): void => {
    const project = depsRef.current.projectRef.current;
    if (project === null) return;
    if (projectableSketches(project).length === 0 && projectableCurves(project).length === 0) {
      depsRef.current.say("Project to surface needs curves to project: finish a sketch with a line, arc, circle or spline in it, or make a 3D path, then try again.", true);
      return;
    }
    setPath(null);
    setProjection({ form: blankProjectionForm(project, preferSketchId), pickingTarget: false });
    depsRef.current.say("Project to surface: choose the curves, the surface and the direction. The result is drawn as you choose.");
  };
  const edit = (feature: DesignSolidFeature): boolean => {
    if (feature.kind !== "curve3d" || !isReferenceFeature(feature)) return false;
    const project = depsRef.current.projectRef.current;
    if (project === null) return false;
    const pathForm = pathFormOfStep(feature);
    if (pathForm !== undefined) {
      setProjection(null);
      setPath({ editingStepId: feature.id, form: pathForm, picking: false, pickMode: "point", snap: true, gridStep: String(DEFAULT_GRID_STEP_MM), note: "" });
      return true;
    }
    const projectionForm = projectionFormOfStep(feature, project);
    if (projectionForm === undefined) return false;
    setPath(null);
    setProjection({ editingStepId: feature.id, form: projectionForm, pickingTarget: false });
    return true;
  };

  const panels = <>
    <Curve3DPanel
      open={path !== null}
      editing={path?.editingStepId !== undefined}
      project={deps.project}
      form={path?.form ?? blankPathForm()}
      onForm={(form) => setPath((current) => current === null ? current : { ...current, form })}
      picking={path?.picking ?? false}
      onPicking={(picking) => setPath((current) => current === null ? current : { ...current, picking })}
      pickMode={path?.pickMode ?? "point"}
      onPickMode={(mode) => setPath((current) => current === null ? current : { ...current, pickMode: mode })}
      snap={path?.snap ?? true}
      onSnap={(snap) => setPath((current) => current === null ? current : { ...current, snap })}
      gridStep={path?.gridStep ?? String(DEFAULT_GRID_STEP_MM)}
      onGridStep={(gridStep) => setPath((current) => current === null ? current : { ...current, gridStep })}
      note={path?.note ?? ""}
      busy={deps.busy}
      onAddPoint={() => setPath((current) => current === null ? current : { ...current, form: { ...current.form, rows: [...current.form.rows, nextRow(depsRef.current.project, current.form.rows)] } })}
      onApply={() => void applyPath()}
      onClose={() => closePath("3D path closed; nothing changed.")}
      escapeFlags={deps.escapeFlags}
    />
    <ProjectCurvePanel
      open={projection !== null}
      editing={projection?.editingStepId !== undefined}
      project={deps.project}
      form={projection?.form ?? blankProjectionForm(deps.project)}
      onForm={(form) => setProjection((current) => current === null ? current : { ...current, form })}
      readout={live?.readout ?? { ok: false, summary: "", missed: [] }}
      pickingTarget={projection?.pickingTarget ?? false}
      onPickTarget={() => setProjection((current) => current === null ? current : { ...current, pickingTarget: !current.pickingTarget })}
      busy={deps.busy}
      onApply={() => void applyProjection()}
      onClose={() => closeProjection("Project to surface closed; nothing changed.")}
      escapeFlags={deps.escapeFlags}
    />
  </>;

  return { startPath, startProjection, edit, open: path !== null || projection !== null, panels };
}
