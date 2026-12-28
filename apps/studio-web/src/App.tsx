import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  createBracketDocument,
  parameterByKey,
  type CadDocument,
  type Diagnostic,
  type DisplayUnit,
  type ParameterKey
} from "../../../packages/model-schema/src/index.js";
import { parameterCommandId } from "../../../packages/commands/src/command-ids.js";
import { parseNativeRevisionText, serializeNativeRevision } from "../../../packages/import-export/src/index.js";
import { rememberDisplayUnit, unitToShow } from "./display-unit-memory.js";
import { sweepCurveChoices, sweepPathParams } from "./sweep-path-ui.js";
import {
  applyWorkbenchOperation,
  assemblyFreedoms,
  assemblyLinkReport,
  componentFromBody,
  driveAssemblyJoint,
  linkableBodies,
  templatePlateBody,
  solveAssemblyJoints,
  buildMasterCartItem,
  classifyWorkbenchSelection,
  createElectricalComponentInstance,
  createElectromechanicalAssembly,
  createBlankWorkbenchProject,
  createWorkbenchProject,
  defaultProductionDrawing,
  drawingSheetModeOf,
  defaultElectromechanicalMappings,
  ELECTROMECHANICAL_CATALOG_REVISION,
  axisAlignedPlanarFaces,
  faceReferenceOf,
  planarFacesOfBody,
  planeOffsetForCoordinate,
  type SketchPlaneFaceRef,
  type RevolveAxisRef,
  featureOfBody,
  nextBodyName,
  sketchOrderProblem,
  deleteImpact,
  type DeleteImpact,
  isElectricalSheetPositionAvailable,
  parseWorkbenchProjectText,
  serializeWorkbenchProject,
  withDisplayUnit,
  sketchPlaneName,
  preferredElectromechanicalLayout,
  resolveWorkbenchContextCommands,
  previewSketchDimensionExpression,
  previewFieldExpression,
  usesExpressions,
  validateWorkbenchProject,
  type AssemblyTemplateId,
  type CadCommandRecord,
  baseFeatureOf,
  flangeEdgesOf,
  isFeatureActive,
  designOf,
  type ProductionDrawing,
  nextFeatureName,
  evaluateTextInDesign,
  edgeBlendTitle,
  type ComponentInstance,
  type DesignFeature,
  type DesignSketchFeature,
  type DesignExtentTarget,
  type DesignParameter,
  type ModelValueEdit,
  type SketchDimensionName,
  type DesignSolidFeature,
  type SheetBendTable,
  type GeneralSolidBody,
  type ElectricalComponentKind,
  type ElectricalNet,
  type ElectricalNetClass,
  type ElectricalTemplateId,
  type PartPreviewBody,
  type PartPreviewBodyShape,
  type MasterCartConfiguration,
  type MasterCartTemplateId,
  type SketchEntity,
  type VehicleTemplateId,
  type WorkbenchOperation,
  type WorkbenchProject,
  type WorkbenchSketch,
  type WorkbenchSelectionKind,
  type SketchPlaneFrame,
  type SketchPlaneTilt,
  type WorkbenchSketchConstraint,
  type Vec3,
  type WorkspaceId,
  defaultPrimitive,
  isNewPrimitiveShape
} from "../../../packages/workbench-core/src/index.js";
import { newPrimitiveMesh } from "../../../packages/workbench-geometry/src/primitive-bodies.js";
import { evaluateConstructionPlane, planeFrameOfFace, resolveBinder } from "../../../packages/workbench-geometry/src/index.js";
import { analyzeFaces, annotatedFlatDxf, annotatedFlatSvg, applyEdgeBlend, bendTableRowsCsv, describePickedEdge, faceOutlineSegments, flangeReliefs, frameThroughPoints, addStepSolidsToPart, nearestFrameEdge, nearestPickableEdge, pickableEdges, resolveFace, sharedFlangeEnds, sheetFrameOf, shellBody, snapToAxis, SHEET_MATERIAL_RULES, type AnnotatedFlatLayout } from "../../../packages/workbench-geometry/src/index.js";
import { assemblyExplodeLimitMm, buildAssemblyPreview, buildPartPreview, buildSurfacePreview, findAssemblyInterference, meshChamfer, meshCounterbore, meshCountersink, meshFillet, meshHole, meshTappedHole, METRIC_FASTENERS, COARSE_PITCH_MM, tapDrillDiameterMm } from "../../../packages/workbench-geometry/src/index.js";
import { listPierceHits, pierceRefreshEdit, refreshPierceConstraints } from "../../../packages/workbench-geometry/src/sketch-pierce.js";
import { buildVehiclePreview } from "../../../packages/workbench-vehicle/src/index.js";
import { buildDesignHealthReport } from "../../../packages/workbench-health/src/index.js";
import { createDrawingSvg } from "../../../packages/workbench-drawing/src/index.js";
import { buildProductionDrawing, drawingExportFiles, drawingSourceFromValue, drawingSourceOptions, PLATE_SHEET_VALUE, type DrawingExportKind } from "./drawing-production.js";
import { createElectricalSchematic } from "../../../packages/workbench-electrical/src/index.js";
import {
  buildInteractive3dPdf,
  buildPdfModelPackage,
  disposeExchangeObject,
  exportExchangeObject,
  exportGlbBytes,
  importReferenceModel,
  inspectExchangeObject,
  writeStepFile,
  type ExchangeExportFormat,
  type ExchangeImportResult,
  type ExchangeUnit
} from "../../../packages/exchange-3d/src/index.js";
import { detectSketchProfiles, explainNoProfiles, resolveProfileRegion, sketchToolLabel, type SketchTool } from "../../../packages/workbench-sketch/src/index.js";
import { createGeneralSolidBody, type SketchPlane } from "./general-modeling.js";
import { chooseBodyFor } from "./body-choice.js";
import { DRAW_PROFILE_NEXT, FINISHED_SKETCH_NEXT, needsSecondSolid } from "./flow-text.js";
import { isGlobalRenameKey, renameTargetFor } from "./rename-target.js";
import { blendLimitMm, blendSizeProblem, resizeBlendNext, trimKeptProblem } from "./part-limits.js";
import type { ConstraintToolKind } from "../../../packages/workbench-sketch/src/constraint-tool.js";
import { EMPTY_REFERENCE_LAYER, sketchReferenceLayer } from "./sketch-reference.js";
import { placementOfPickedPlane, sketchPlaneOfFace, type FacePick } from "./sketch-face-pick.js";
import { edgesToPick, isSketchProjectCommand, needsPick, pickedEdgeRun, sourceBodyOf, type SketchProjectCommand, type SketchProjectPick } from "./sketch-project-command.js";
import { planSketchProjectForSession, refreshLooseSketchProjections } from "./sketch-projection-refresh.js";
import { isToExtent, resolveExtent } from "./extent-resolve.js";
import { reachTargetFromClick, vertexPickGuides, type ReachPickMode } from "./reach-pick.js";
import { chainsOfSelection, chainsToToggle, nextEdgeSelection, straightEdgeFromTarget, vertexCrossSegments, vertexPickText, type SelectedEdgePick } from "./edge-pick-wiring.js";
import { blendSpecOf, facesOfBody } from "./edge-blend-step.js";
import { describeStepExport, planStepExport } from "./step-export.js";
import { blendAllFeature, centroidHoleFeature } from "./one-shot-steps.js";
import { applyParameterValues, bindTypedSize } from "./feature-parameters.js";
import { openCommandPanel, openCommandPanelForEdit, panelAddFace, panelClearSelection, panelDraft, panelEdgeGroups, panelGlobalKeyCommits, panelNavigationLock, panelReopenPlan, panelSetHolePoint, panelTitle, panelToggleEdge, panelWithError, panelWithValue, type CommandPanelState, type PanelCommand, type PanelEdgeSet } from "./command-panel.js";
import { CommandPanel } from "./ui/CommandPanel.js";
import { PartCreatePanel } from "./ui/PartCreatePanel.js";
import { usePartCreateSession } from "./ui/use-part-create.js";
import { createSketchChoices, openPartCreate, parseCreateValue, partCreateReduce, partCreateReopenPlan, partCreateTitle, partCreateWithError, planPartCreate, probeTouchingIds, type PartCreateKind, type PartCreateState } from "./part-create-panel.js";
import { anotherSurfaceOpen, type EscapeAppFlags } from "./esc-order.js";
import { usePartPreview } from "./usePartPreview.js";
import { useAssemblyDrag } from "./useAssemblyDrag.js";
import { withAssemblyCheckMarks } from "./assembly-check-marks.js";
import { createValueBridge, dockPreviewFor, type DockPreview } from "./part-preview-bridge.js";
import { explicitBody, matchingSketches, profilesByAnswer, sketchByAnswer } from "./explicit-pick.js";
import { shouldRefit } from "./view-fit.js";
import { defaultCreateOperation, touchingBodies } from "./operation-default.js";
import { hotkeyCancelsPanel, partHotkeyCommand, type PartHotkeyCommand } from "./part-hotkeys.js";
import { createBodyEditHandlers, type BodyEditMode } from "./body-edit-handlers.js";
import { isRebuildFailure, isRebuildNote, sketchLookupOf, sketchNormal, hasModifiers, planeKeyOf, throughAllOverride } from "./design-regeneration.js";
import { TimelineBar } from "./ui/TimelineBar.js";
import { chainAllButLast, groupDeleteHeadline, groupDeleteImpact, groupDeleteIntents, groupSuppressIntents } from "./ui/timeline-group-actions.js";
import type { TimelineGroup } from "./ui/timeline-groups.js";
import { FeatureEditDialog } from "./ui/FeatureEditDialog.js";
import { ChangeParametersDialog } from "./ui/ChangeParametersDialog.js";
import { BendTableDialog } from "./ui/BendTableDialog.js";
import { bendTableUpdate, runSheetMetalCommand, type SheetMetalCommand } from "./sheet-metal-commands.js";
import { runWeldmentCommand, type WeldmentCommand } from "./weldment-commands.js";
import { CombineDialog, type CombineChoice } from "./ui/CombineDialog.js";
import { PatternDialog, type PatternKind } from "./ui/PatternDialog.js";
import { addPattern, editPattern, patternGroups, patternableFeatures, previewPattern, requestOfGroup, type PatternRequest } from "./pattern-commit.js";
import type { BooleanMode } from "../../../packages/workbench-geometry/src/index.js";
import {
  ThreeViewportAdapter,
  viewAnglesForOrientation,
  type HoverCandidateBody,
  type HoverTarget,
  type NavigationMode,
  type SelectionFilter,
  type ViewOrientation,
  type ViewportGuideSegment,
  type ViewportMeasurePoint,
  type ViewportBackgroundTone,
  type ViewportViewState,
  type ViewProjection
} from "../../../packages/viewport-three/src/index.js";
import type { ModelSuccessResponse, WorkerResponse } from "../../../packages/worker-protocol/src/index.js";
import { GeometryWorkerClient } from "./worker-client.js";
import { createLatestWinsWriter } from "./latest-wins-writer.js";
import { loadWorkbenchProject, saveWorkbenchProject } from "./workbench-store.js";
import { createQualifiedPartDocument } from "./project-worker-sync.js";
import {
  clearCurrentProjectFile,
  clearPsCadCaches,
  commitOpenedProject,
  getPsCadWorkspaceStatus,
  initializePsCadWorkspace,
  listRecentProjects,
  loadCachedWorkbenchProject,
  openProjectWithPicker,
  openRecentProject,
  preparePsCadLocalStorage,
  readProjectFilePayload,
  saveProjectText,
  writeWorkspaceArtifact,
  type ProjectFilePayload,
  type PsCadWorkspaceStatus,
  type RecentProjectEntry
} from "./file-workspace.js";
import { WorkbenchHeader } from "./ui/WorkbenchHeader.js";
import { WorkbenchRibbon } from "./ui/WorkbenchRibbon.js";
import { SaveProjectDialog } from "./ui/SaveProjectDialog.js";
import { NewProjectDialog } from "./ui/NewProjectDialog.js";
import { SketchPlaneDialog, type SketchFaceOption } from "./ui/SketchPlaneDialog.js";
import { ConstructionPlaneDialog, type ConstructionPlaneMode } from "./ui/ConstructionPlaneDialog.js";
import { binderTargetFromPick, edgeRefFromPick, sketchPathOptions } from "./construction-ui.js";
import { buildWorkbenchMenus } from "./ui/menu-model.js";
import { exportFileName, safeFileStem } from "./file-names.js";
import { selectionMetrics } from "./selection-metrics.js";
import { ProjectTree } from "./ui/ProjectTree.js";
import { PanelRail } from "./ui/PanelRails.js";
import { CommandPalette } from "./ui/CommandPalette.js";
import { ExchangeCenter } from "./ui/ExchangeCenter.js";
import { ViewportChrome } from "./ui/ViewportChrome.js";
import { CameraGestureControl, type CameraCursorState } from "./ui/CameraGestureControl.js";
import { GestureLayer } from "./ui/GestureLayer.js";
import { gestureWorkspaceOf } from "./gesture/gesture-store.js";
import { DesignHealthCenter } from "./ui/DesignHealthCenter.js";
import { SmartFaultBrain } from "./ui/SmartFaultBrain.js";
import { UpdateBanner } from "./ui/UpdateBanner.js";
import { AboutDialog } from "./ui/AboutDialog.js";
import { useBuildUpdate } from "./ui/useBuildUpdate.js";
import { formatBuildLabel } from "./build-info.js";
import { dimensionModeStatus } from "./sketch-help-text.js";
import { INITIAL_PLANE_OFFER, browserOpenAction, contextSketchAction, contextStepId, decidePlaneOffer, conventionOf, describeSketchPlane, existingSketchPlanes, planeOfferAfterFinish } from "./sketch-plane-ui.js";
import { pickStep, resolveSelectedStep, type StepPick } from "./timeline-selection.js";
import { DeleteStepDialog } from "./ui/DeleteStepDialog.js";
import { ShortcutsOverlay } from "./ui/ShortcutsOverlay.js";
import { describeFailure } from "./failure-text.js";
import { shortcutGroupsFor } from "./ui/sketch-shortcut-items.js";
import { useSketchKeymap } from "./workspaces/sketch/useSketchKeymap.js";
import { friendlySketchText } from "../../../packages/workbench-core/src/sketch-names.js";
import { WorkbenchContextMenu } from "./ui/WorkbenchContextMenu.js";
import { MarkingMenu } from "./ui/MarkingMenu.js";
import { SKETCH_MARKING_TOOLS, buildMarkingMenu, type SketchActivity } from "./ui/marking-menu.js";
import { useOnViewInput } from "./ui/OnViewInput.js";
import { AnalysisLayer } from "./analysis/AnalysisLayer.js";
import type { AnalysisMode } from "./analysis/analysis-session.js";
import { SketchWorkspace } from "./workspaces/SketchWorkspace.js";
import { SKETCH_EDIT_TOOL_LABELS, type SketchEditToolId } from "./workspaces/SketchEditPanel.js";
import type { SketchEditPlan } from "../../../packages/workbench-sketch/src/edit-tools.js";
import { selectionCountLabel } from "../../../packages/workbench-sketch/src/selection-actions.js";
import { applyIntent, cancelSketchSession, commitWorkingSketchAtomically, type CommitOutcome } from "./sketch-session.js";
import { PartInspector } from "./workspaces/PartInspector.js";
import { ImportedModelInspector } from "./workspaces/ImportedModelInspector.js";
import { AssemblyInspector, type AssemblyClashState, type AssemblyClearanceState } from "./workspaces/AssemblyInspector.js";
import { MasterCartWorkspace } from "./workspaces/MasterCartWorkspace.js";
import {
  DEFAULT_RENDER_SETTINGS,
  RenderStudioWorkspace,
  renderResolutionSize,
  type RenderGalleryEntry,
  type RenderStudioSettings
} from "./workspaces/RenderStudioWorkspace.js";
import { SurfaceInspector } from "./workspaces/SurfaceInspector.js";
import { withCosmeticThreads } from "./hole-threads.js";
import { partScenes } from "./part-scenes.js";
import { faceOutline, holePlacementFor, placementReferences } from "./hole-placement.js";
import { namedViewById, type NamedViewId } from "./ui/named-views.js";
import { runSurfaceAction, withFormCages, withSurfaceBodies, type SurfaceAction } from "./surface-actions.js";
import { DrawingWorkspace } from "./workspaces/DrawingWorkspace.js";
import { AutomateWorkspace } from "./workspaces/AutomateWorkspace.js";
import { ElectricalWorkspace } from "./workspaces/ElectricalWorkspace.js";
import { VehicleWorkspace } from "./workspaces/VehicleWorkspace.js";
import { PS3D_BRAND } from "./brand.js";
import { inactiveReferenceIds, isReferenceKind, referenceStepOf } from "../../../packages/workbench-core/src/index.js";
import { applyReferenceEdit } from "./reference-edit.js";
import { planeFollowFrames, planeIdOfFrame, planeSketchFrame } from "./reference-follow.js";
import { followCurves3d } from "./curve3d-follow.js";
import { useCurve3dTools } from "./curve3d-tools.js";
import { settleCurves3d } from "./curve3d-settle.js";
import { scrollMotion } from "./motion.js";
import { flatPatternForBody, rebuildSolidFeature, replayAllBodies, combineGeneralBodies, trimToFace, measureClearance as assemblyClearance, findClashes as findAssemblyClashes, modelRebuild, RebuildStoppedError } from "./rebuild/rebuild-client.js";
import { onCurrentView, sameDesign } from "./rebuild/design-unchanged.js";
import { RebuildNotice } from "./ui/RebuildNotice.js";

type WithoutEnvelope<T> = T extends unknown ? Omit<T, "operationId" | "expectedRevision"> : never;
type OperationIntent = WithoutEnvelope<WorkbenchOperation>;
type PartParameter = Extract<WorkbenchOperation, { kind: "set-part-parameter" }>["parameter"];
type ReplaceableAssemblyTemplate = Exclude<AssemblyTemplateId, "custom" | "electrical-panel">;
type UiDiagnostic = Pick<Diagnostic, "code" | "message" | "recovery"> | { readonly code: string; readonly message: string; readonly recovery: string };
interface OpenContextMenu { readonly x: number; readonly y: number; readonly selectionId: string | null; readonly selectionKind: WorkbenchSelectionKind; /** Open as the radial marking menu rather than the list. */ readonly radial?: boolean; /** The timeline step whose browser row was right-clicked (the row itself selects the step's body). */ readonly featureId?: string; /** Opened from a row of the model browser (Rename then edits the row in place). */ readonly fromBrowser?: boolean; }
interface PreparedQualifiedWorker {
  readonly client: GeometryWorkerClient;
  readonly response: ModelSuccessResponse;
  readonly activate: () => void;
}

const QUALIFIED_PART_KEYS: Readonly<Partial<Record<PartParameter, ParameterKey>>> = {
  widthMm: "width",
  heightMm: "height",
  thicknessMm: "thickness",
  holeDiameterMm: "holeDiameter"
};

const DEFAULT_VIEWPORT_STATE: ViewportViewState = {
  orientation: "isometric",
  projection: "perspective",
  navigationMode: "select",
  selectionFilter: "auto",
  shadingMode: "shaded-edges",
  bodyColor: "#aeb3b8",
  backgroundTone: "dark-gray",
  gridVisible: true,
  axesVisible: true,
  azimuthDeg: -45,
  elevationDeg: 35.3
};

const DEFAULT_FILE_WORKSPACE_STATUS: PsCadWorkspaceStatus = {
  apiSupported: false,
  bound: false,
  permission: "unsupported",
  folderName: "PS CAD Studio",
  persistentStorage: false,
  cacheReady: false,
  usageBytes: 0,
  quotaBytes: 0,
  currentFileName: null
};

const SHORTCUT_GROUPS: readonly { readonly title: string; readonly items: readonly { readonly keys: readonly string[]; readonly label: string }[] }[] = [
  {
    title: "File & history",
    items: [
      { keys: ["S"], label: "Command search (outside dialogs and text fields)" },
      { keys: ["Ctrl", "K"], label: "Open the command palette" },
      { keys: ["Ctrl", "S"], label: "Save" },
      { keys: ["Ctrl", "Shift", "S"], label: "Save as" },
      { keys: ["Ctrl", "O"], label: "Open a project" },
      { keys: ["Ctrl", "N"], label: "New project" },
      { keys: ["Ctrl", "Z"], label: "Undo" },
      { keys: ["Ctrl", "Shift", "Z"], label: "Redo" },
      { keys: ["Ctrl", "B"], label: "Compute All: rebuild every step of the timeline" },
      { keys: ["Ctrl", "P"], label: "Print" }
    ]
  },
  {
    title: "Part modelling",
    items: [
      { keys: ["E"], label: "Extrude a finished sketch" },
      { keys: ["Q"], label: "Press Pull (offset the picked flat faces)" },
      { keys: ["F"], label: "Fillet (click an edge); outside Part, F is Fit" },
      { keys: ["H"], label: "Hole on the selected solid" },
      { keys: ["M"], label: "Move the selected solid; outside Part, M is Measure" },
      { keys: ["I"], label: "Measure" },
      { keys: ["A"], label: "Appearance controls in the inspector" }
    ]
  },
  {
    title: "View & navigation (3D; in Sketch O is Offset, see the Sketch list)",
    items: [
      { keys: ["F6"], label: "Fit all visible geometry (also the Fit button)" },
      { keys: ["1"], label: "Front view" },
      { keys: ["2"], label: "Top view" },
      { keys: ["3"], label: "Right view" },
      { keys: ["4"], label: "Isometric view" },
      { keys: ["V"], label: "Select navigation mode" },
      { keys: ["O"], label: "Orbit navigation mode" },
      { keys: ["P"], label: "Pan navigation mode" }
    ]
  },
  {
    title: "Sketch canvas",
    // Filled from the live keymap when the list opens (shortcutGroupsFor), so a rebound key shows under its new key.
    items: []
  },
  {
    title: "Panels",
    items: [
      { keys: ["Ctrl", "Shift", "H"], label: "Open Design Health" },
      { keys: ["Esc"], label: "Leave Render Studio / close dialog" },
      { keys: ["?"], label: "Show this shortcut list" }
    ]
  }
];

/** What the sketch marking menu needs to know: the tool that is running now (by name) and the command started last. */
function sketchActivityOf(tool: SketchTool, editTool: SketchEditToolId | null, dimensionMode: boolean, last: SketchActivity["last"]): SketchActivity {
  const running = tool !== "select" ? sketchToolLabel(tool) : editTool !== null ? SKETCH_EDIT_TOOL_LABELS[editTool] : dimensionMode ? "Sketch Dimension" : undefined;
  return { ...(running === undefined ? {} : { running }), ...(last === undefined ? {} : { last }) };
}

export function App(): React.JSX.Element {
  const initialDocument = useMemo(() => createBracketDocument(`document:${crypto.randomUUID()}`), []);
  const initialProject = useMemo(() => createWorkbenchProject(`project:${crypto.randomUUID()}`), []);
  const [document, setDocument] = useState<CadDocument>(initialDocument);
  const documentRef = useRef(document);
  const [project, setProject] = useState<WorkbenchProject>(initialProject);
  const projectRef = useRef(project);
  const projectHistoryRef = useRef<WorkbenchProject[]>([initialProject]);
  const projectHistoryIndexRef = useRef(0);
  const [projectUndoDepth, setProjectUndoDepth] = useState(0);
  const [projectRedoDepth, setProjectRedoDepth] = useState(0);
  // Chronological undo/redo timeline across the two lanes (qualified-part worker + broad-project).
  // Each committed edit appends its lane; a single Undo/Redo acts on the most-recent edit regardless
  // of lane, so order — not a fixed worker-first priority — decides what is reverted.
  const laneTimelineRef = useRef<("qualified-part" | "broad-project")[]>([]);
  const laneTimelineIndexRef = useRef(0);
  const [laneTimelineIndex, setLaneTimelineIndex] = useState(0);
  const [laneTimelineLength, setLaneTimelineLength] = useState(0);
  const workerNavigatingRef = useRef(false);
  const prevWorkerUndoDepthRef = useRef(0);
  // Serializes worker-lane history moves: the worker round-trip is async, so a second Undo must not
  // be dispatched (nor the timeline index advanced) until the first resolves.
  const workerHistoryBusyRef = useRef(false);
  const [model, setModel] = useState<ModelSuccessResponse>();
  const modelRef = useRef<ModelSuccessResponse | undefined>(undefined);
  const [status, setStatus] = useState<"starting" | "ready" | "working" | "error">("starting");
  const [statusText, setStatusText] = useState("Starting the isolated geometry engine…");
  const [diagnostic, setDiagnostic] = useState<UiDiagnostic>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** HS-01: which step of the selected body the user picked in the timeline or browser (see timeline-selection.ts). */
  const [stepPick, setStepPick] = useState<StepPick | null>(null);
  /** HS-10: asks the model browser to start renaming a row in place (a step ID or a body ID). */
  const [treeRenameRequest, setTreeRenameRequest] = useState<{ readonly id: string; readonly serial: number } | null>(null);
  /** HS-02: a delete that would take other steps with it waits here for the person to confirm (see DeleteStepDialog). */
  const [deleteRequest, setDeleteRequest] = useState<DeleteImpact | null>(null);
  /** Deleting a whole folded pattern group: the confirmation names every copy and what else goes with them. */
  const [groupDeleteRequest, setGroupDeleteRequest] = useState<{ readonly impact: DeleteImpact; readonly group: TimelineGroup } | null>(null);
  const [selectedFace, setSelectedFace] = useState<{ readonly bodyId: string; readonly faceIndex: number } | null>(null);
  /** Edge chains picked in the 3D view with the Edge intent (PT-08); Ctrl / Shift adds chains of the same body. */
  const [selectedEdges, setSelectedEdges] = useState<readonly SelectedEdgePick[]>([]);
  /** A corner picked with the Vertex intent (shown as an amber cross until Esc or another pick). */
  const [selectedVertex, setSelectedVertex] = useState<{ readonly bodyId: string; readonly pointMm: readonly [number, number, number] } | null>(null);
  /** PT-06: the shared modeless command panel (Fillet, Chamfer, Shell, Hole), for creation and for Edit Feature. */
  const [commandPanel, setCommandPanel] = useState<CommandPanelState | null>(null);
  const commandPanelRef = useRef<CommandPanelState | null>(null);
  commandPanelRef.current = commandPanel;
  /** PT-14: the latest commit closure, for the window-level Enter listener (the panel's own handler covers focus inside it). */
  const commitPanelRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const panelBusyRef = useRef(false);
  panelBusyRef.current = status === "working";
  /** The Part Extrude / Revolve panel (replaces the browser prompts); modeless, with no viewport pick of its own. */
  const [partCreate, setPartCreate] = useState<PartCreateState | null>(null);
  const partCreatePanelRef = useRef<PartCreateState | null>(null);
  partCreatePanelRef.current = partCreate;
  const partCreateCommittingRef = useRef(false);
  /** Set while the Edit Feature dock's change is building, so closing the dock stops that build and no other. */
  const featureEditApplyingRef = useRef(false);
  const [treeRevealRequest, setTreeRevealRequest] = useState(0);
  const [sketchOptionsRevealRequest, setSketchOptionsRevealRequest] = useState(0);
  const [undoDepth, setUndoDepth] = useState(0);
  const [redoDepth, setRedoDepth] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [automateRemoteReveal, setAutomateRemoteReveal] = useState(0);
  // The project revision last written to (or read from) a file; the project is dirty while the live revision differs.
  const savedRevisionRef = useRef(initialProject.revision);
  const [savedRevision, setSavedRevision] = useState(initialProject.revision);
  const markProjectSaved = (revision: number): void => { savedRevisionRef.current = revision; setSavedRevision(revision); };
  const [exchangeOpen, setExchangeOpen] = useState(false);
  const [designHealthOpen, setDesignHealthOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /** Each side panel is either open or collapsed to its rail; the rail handle (ui/PanelRails.tsx) switches it both ways. */
  const [browserCollapsed, setBrowserCollapsed] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const sketchKeymap = useSketchKeymap();
  /** Runs a background step of the sketch and, if it throws instead of refusing, says which step stopped (and clears "working") rather than leaving an unhandled rejection. */
  const guard = (step: Promise<unknown>, what: string): void => {
    step.catch((error: unknown) => { setStatus("error"); setStatusText(describeFailure(error, what)); });
  };
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [sketchPlaneDialogOpen, setSketchPlaneDialogOpen] = useState(false);
  /** The plane-through-two-edges / plane-along-path dialog, and whether it has stepped aside for a viewport click. */
  const [constructionDialog, setConstructionDialog] = useState<ConstructionPlaneMode | null>(null);
  const [constructionPicking, setConstructionPicking] = useState(false);
  /** "set" moves the working sketch to a plane; "new" finishes it and starts another on the chosen plane. */
  const [sketchPlaneDialogMode, setSketchPlaneDialogMode] = useState<"set" | "new">("set");
  /** True when the plane dialog was opened by entering the Sketch workspace: it then offers "Continue with the current sketch". */
  const [sketchPlaneOffered, setSketchPlaneOffered] = useState(false);
  const planeOfferRef = useRef(INITIAL_PLANE_OFFER);
  const [aboutOpen, setAboutOpen] = useState(false);
  const buildUpdate = useBuildUpdate();
  const [featureEdit, setFeatureEdit] = useState<DesignSolidFeature | undefined>(undefined);
  const [dockPreview, setDockPreview] = useState<DockPreview | undefined>(undefined);
  const dockBridge = useMemo(createValueBridge, []);
  const [parametersOpen, setParametersOpen] = useState(false);
  const [bendTableBodyId, setBendTableBodyId] = useState<string | undefined>(undefined);
  const [sketchFitSerial, setSketchFitSerial] = useState(0);
  const [masterCartOpen, setMasterCartOpen] = useState(false);
  const [renderStudioOpen, setRenderStudioOpen] = useState(false);
  const [renderSettings, setRenderSettings] = useState<RenderStudioSettings>(DEFAULT_RENDER_SETTINGS);
  const [renderGallery, setRenderGallery] = useState<readonly RenderGalleryEntry[]>([]);
  const [renderBusy, setRenderBusy] = useState(false);
  const [saveDialogMode, setSaveDialogMode] = useState<"save-as" | "copy">();
  const [fileWorkspaceStatus, setFileWorkspaceStatus] = useState<PsCadWorkspaceStatus>(DEFAULT_FILE_WORKSPACE_STATUS);
  const [recentProjects, setRecentProjects] = useState<readonly RecentProjectEntry[]>([]);
  const [electromechanicalReviewOpen, setElectromechanicalReviewOpen] = useState(false);
  const [electromechanicalAcknowledged, setElectromechanicalAcknowledged] = useState(false);
  const [pendingAssemblyTemplate, setPendingAssemblyTemplate] = useState<ReplaceableAssemblyTemplate>();
  const [pendingElectricalTemplate, setPendingElectricalTemplate] = useState<ElectricalTemplateId>();
  const [pendingVehicleTemplate, setPendingVehicleTemplate] = useState<VehicleTemplateId>();
  const [exchangeBusy, setExchangeBusy] = useState(false);
  const [exchangeFeedback, setExchangeFeedback] = useState("Ready for a bounded local exchange operation.");
  const [activeImport, setActiveImport] = useState<ExchangeImportResult>();
  const activeImportRef = useRef<ExchangeImportResult | undefined>(undefined);
  const [sketchTool, setSketchTool] = useState<SketchTool>("select");
  const [sketchCancelVersion, setSketchCancelVersion] = useState(0);
  // Curves, profiles and relations selected on the sketch canvas (the canvas keeps its own selection), for the status bar.
  const [sketchSelectionCount, setSketchSelectionCount] = useState(0);
  // The working sketch as it was when the Sketch workspace was entered: what Cancel in the confirmation corner returns a new sketch to.
  const sketchEntryRef = useRef<WorkbenchSketch | undefined>(project.activeWorkspace === "sketch" ? project.sketch : undefined);
  const previousWorkspaceRef = useRef(project.activeWorkspace);
  useEffect(() => {
    if (project.activeWorkspace === "sketch" && previousWorkspaceRef.current !== "sketch") sketchEntryRef.current = projectRef.current.sketch;
    previousWorkspaceRef.current = project.activeWorkspace;
  }, [project.activeWorkspace]);
  const [combineRequest, setCombineRequest] = useState<{ readonly targetId: string | undefined; readonly mode: BooleanMode } | null>(null);
  const [sketchEditTool, setSketchEditTool] = useState<SketchEditToolId | null>(null);
  const [patternDialog, setPatternDialog] = useState<{ readonly kind: PatternKind; readonly mode: "new" | "edit"; readonly sourceBodyId: string; readonly groupId?: string; readonly initial?: PatternRequest } | null>(null);
  const zebraRef = useRef<{ readonly axis: "x" | "y" | "z"; readonly frequency: number } | null>(null);
  const [zebra, setZebraState] = useState<{ readonly axis: "x" | "y" | "z"; readonly frequency: number } | null>(null);
  const [sketchShowMovable, setSketchShowMovable] = useState(false);
  const [sketchCheckOpen, setSketchCheckOpen] = useState(false);
  const [sketchProjectReference, setSketchProjectReference] = useState(false);
  const [sketchRequest, setSketchRequest] = useState<{ readonly command: "fix-curve" | "relax-relations" | "relax-dimensions" | `constraint:${ConstraintToolKind}`; readonly serial: number } | null>(null);
  // The constraint tool that is on in the sketch canvas, reported by the workspace so the ribbon shows its button pressed.
  const [sketchConstraintTool, setSketchConstraintTool] = useState<ConstraintToolKind | null>(null);
  const [sketchDimensionMode, setSketchDimensionMode] = useState(false);
  const [viewportState, setViewportState] = useState<ViewportViewState>(DEFAULT_VIEWPORT_STATE);
  const [measurePoints, setMeasurePoints] = useState<readonly ViewportMeasurePoint[]>([]);
  const [assemblyExplodePreviewMm, setAssemblyExplodePreviewMm] = useState<number | null>(null);
  const assemblyExplodeRef = useRef(initialProject.assembly.explodeMm);
  // A joint being dragged is shown where it would go and written to the project once, when the drag is let go.
  const [assemblyJointPreview, setAssemblyJointPreview] = useState<{ readonly jointId: string; readonly motion: readonly number[] } | null>(null);
  const assemblyJointPreviewRef = useRef(assemblyJointPreview);
  const [assemblyDragFreedom, setAssemblyDragFreedom] = useState(0);
  const [contextMenu, setContextMenu] = useState<OpenContextMenu>();
  const [analysisRequest, setAnalysisRequest] = useState<{ readonly mode: AnalysisMode; readonly nonce: number } | null>(null);
  const onView = useOnViewInput();
  useEffect(() => { if (project.activeWorkspace !== "part") setAnalysisRequest(null); }, [project.activeWorkspace]);
  const clientRef = useRef<GeometryWorkerClient | undefined>(undefined);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cameraCursorRef = useRef<HTMLDivElement>(null);
  const historyActionRef = useRef<{ undo: () => void; redo: () => void }>({ undo: () => undefined, redo: () => undefined });
  const fitViewportRef = useRef<() => void>(() => undefined);
  /** The design the Part viewport was last fitted for: the camera is fitted once per design, then left alone (PT-03). */
  const lastFittedProjectRef = useRef<string | undefined>(undefined);
  /** Starts the Part-environment Extrude or Revolve (E key, ribbon, right-click); assigned after startPartCreate is defined. */
  const partCreateRef = useRef<(kind: "extrude" | "revolve", preferredSketchFeatureId?: string) => void>(() => undefined);
  /** Runs a Part keyboard command (part-hotkeys.ts); assigned after the handlers are defined. */
  const partHotkeyRef = useRef<(command: PartHotkeyCommand) => void>(() => undefined);
  /** Compute All (Ctrl+B, Modify menu, command search); assigned after the replay handlers are defined. */
  const computeAllRef = useRef<() => Promise<void>>(async () => undefined);
  const viewportRef = useRef<ThreeViewportAdapter | undefined>(undefined);
  /** Set while a command waits for the user to click something in the viewport; called with the click, or null when cancelled. */
  const pickRef = useRef<((point: ViewportMeasurePoint | null) => void) | null>(null);
  const renderCanvasRef = useRef<HTMLCanvasElement>(null);
  const renderViewportRef = useRef<ThreeViewportAdapter | undefined>(undefined);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const nativeInputRef = useRef<HTMLInputElement>(null);
  const engineeringDialogRef = useRef<HTMLElement>(null);
  const projectTransitionQueueRef = useRef<Promise<void>>(Promise.resolve());

  const assemblyExplodeMaxMm = useMemo(() => assemblyExplodeLimitMm(project.assembly), [project.assembly]);
  const displayedAssembly = useMemo(() => {
    let shown = project.assembly;
    if (assemblyJointPreview !== null) {
      const driven = driveAssemblyJoint(shown, assemblyJointPreview.jointId, assemblyJointPreview.motion);
      shown = { ...shown, components: driven.components, joints: driven.joints };
    }
    return assemblyExplodePreviewMm === null ? shown : { ...shown, explodeMm: assemblyExplodePreviewMm };
  }, [assemblyExplodePreviewMm, assemblyJointPreview, project.assembly]);
  const assemblyExplodePercent = Math.round(Math.min(100, displayedAssembly.explodeMm / assemblyExplodeMaxMm * 100));
  // The clash and clearance buttons read the assembly as it is drawn, exploded distance included, at the moment they
  // are pressed, so the measurement matches what the user is looking at rather than a render-time copy.
  const displayedAssemblyRef = useRef(displayedAssembly);
  displayedAssemblyRef.current = displayedAssembly;
  const assemblyScene = useMemo(() => buildAssemblyPreview(displayedAssembly), [displayedAssembly]);
  // The part as a model (what Render Studio draws) and as the Part workspace shows it with its editing aids (sketch guides, out-of-date look): part-scenes.ts.
  const partModelScene = useMemo(() => withFormCages(withCosmeticThreads(buildPartPreview(project.part), project), project), [project.part, project.design]);
  const partSceneSet = useMemo(() => partScenes(partModelScene, project), [partModelScene, project.design]);
  const partScene = partSceneSet.view;
  // Screened where the design puts the parts, like the exact clash, so an exploded view cannot make the two disagree.
  const interferences = useMemo(() => findAssemblyInterference({ ...displayedAssembly, explodeMm: 0 }), [displayedAssembly]);
  // The part-link state and the degrees of freedom are cheap: they read placements and signatures, so the panel keeps
  // them live. The exact clash and the clearance walk every triangle, so they run only when the user asks for them.
  const assemblyLinkable = useMemo(() => linkableBodies(project.part), [project.part]);
  const assemblyLinkRows = useMemo(() => assemblyLinkReport(project.assembly.components, assemblyLinkable), [project.assembly.components, assemblyLinkable]);
  const assemblyFreedomRows = useMemo(() => assemblyFreedoms(project.assembly), [project.assembly]);
  const assemblyJointProblems = useMemo(() => solveAssemblyJoints(project.assembly).problems, [project.assembly]);
  const assemblyBodyChoices = useMemo(() => assemblyLinkable.map((body) => ({ id: body.id, name: body.name })), [assemblyLinkable]);
  const [assemblyClash, setAssemblyClash] = useState<AssemblyClashState | undefined>(undefined);
  const [assemblyClashRunning, setAssemblyClashRunning] = useState(false);
  const [assemblyClearanceState, setAssemblyClearanceState] = useState<AssemblyClearanceState | undefined>(undefined);
  // A measurement belongs to the project it was taken in; another project can reach the same revision number.
  useEffect(() => { setAssemblyClash(undefined); setAssemblyClearanceState(undefined); }, [project.id]);
  // The last clash and clearance are marked in the view while they still describe what is on screen.
  const assemblyViewScene = useMemo(() => displayedAssembly.explodeMm > 0 || assemblyJointPreview !== null ? assemblyScene
    : withAssemblyCheckMarks(assemblyScene, assemblyClash, assemblyClearanceState, project.revision), [assemblyScene, assemblyClash, assemblyClearanceState, assemblyJointPreview, displayedAssembly.explodeMm, project.revision]);
  const surfacePreview = useMemo(() => { const base = buildSurfacePreview(project.surface); return { ...base, scene: withSurfaceBodies(base.scene, project) }; }, [project.surface, project.part.generalBodies]);
  const drawing = useMemo(() => createDrawingSvg(project.part, project.drawing), [project.part, project.drawing]);
  // The production drawing is worked out from the model each time, so it is only built while its workspace is open.
  const productionSpec = useMemo(
    () => drawingSheetModeOf(project) === "production" ? project.drawing.production ?? defaultProductionDrawing(project, project.drawing) : undefined,
    [project.part, project.assembly, project.drawing]
  );
  const templateMesh = useMemo(
    () => project.part.templateVisible === false || model === undefined
      ? undefined
      : { id: "template-plate", positionsMm: Array.from(model.render.positions, (value) => value * 1000), indices: Array.from(model.render.indices) },
    [model, project.part.templateVisible]
  );
  const producedDrawing = useMemo(
    () => project.activeWorkspace !== "drawing" || productionSpec === undefined
      ? undefined
      : buildProductionDrawing({ project, drawing: productionSpec, ...(templateMesh === undefined ? {} : { templateMesh }) }),
    [project.activeWorkspace, productionSpec, project.part, project.assembly, project.drawing, project.displayUnit, project.name, templateMesh]
  );
  const [drawingSheetIndex, setDrawingSheetIndex] = useState(0);
  const electrical = useMemo(() => createElectricalSchematic(project.electrical), [project.electrical]);
  const vehiclePreview = useMemo(() => buildVehiclePreview(project.vehicle), [project.vehicle]);
  const designHealth = useMemo(() => buildDesignHealthReport(project), [project]);
  // The finished sketches, offered as the source of a sweep path.
  const finishedSketches = useMemo(() => designOf(project).features.filter((feature): feature is DesignSketchFeature => feature.kind === "sketch"), [project.design]);
  /** The 3D curve steps a sweep path may follow (typed 3D paths and projected curves). */
  const sweepCurves = useMemo(() => sweepCurveChoices(project), [project.design]);
  // The model behind the working sketch (sketch-reference.ts). It depends on the sketch's plane, not on its curves, so drawing does not recompute it.
  const sketchReference = useMemo(
    () => project.activeWorkspace !== "sketch" ? EMPTY_REFERENCE_LAYER : sketchReferenceLayer({ sketch: project.sketch, bodies: project.part.generalBodies ?? [], sketches: finishedSketches, editingSketchId: designOf(project).editingSketchId }),
    [project.activeWorkspace, project.sketch.plane, project.sketch.planeOffsetMm, project.sketch.planeTilt, project.sketch.planeFrame, project.sketch.planeConvention, project.part.generalBodies, finishedSketches, project.design]
  );
  // The planar faces of the shown solids, as sketch planes: the "sketch on a face" choices in the plane dialog.
  /** The part's angle construction planes, offered in the sketch plane dialog as ready-made tilted planes. */
  const anglePlaneOptions = useMemo(() => (project.part.construction ?? []).flatMap((plane) => plane.definition.kind === "angle"
    ? [{ plane: plane.definition.basePlane.replace("datum:", "") as SketchPlane, tilt: { axis: plane.definition.axis, angleDeg: plane.definition.angleDeg }, label: plane.name }]
    : []), [project.part.construction]);
  /** The part's three-point construction planes, offered in the sketch plane dialog as ready-made sketch planes. */
  const framePlaneOptions = useMemo(() => {
    const bodies = project.part.generalBodies ?? [];
    const axes = project.part.constructionAxes ?? [];
    const binders = project.part.constructionBinders ?? [];
    // Every plane but an angle plane (offered as a tilt below) is as good a sketch plane as a three-point one: the frame of its step is the sketch frame, and a sketch started on it follows it.
    const inactive = inactiveReferenceIds(project);
    const fromPlanes = (project.part.construction ?? []).flatMap((plane) => {
      if (inactive.has(plane.id) || plane.definition.kind === "angle") return [];
      const frame = planeSketchFrame(project, plane.id);
      if (frame === undefined) return [];
      const evaluated = plane.definition.kind === "three-points" ? undefined : evaluateConstructionPlane(plane, bodies, axes, binders);
      return [{ frame, label: plane.name, planeId: plane.id, ...(evaluated === undefined || "error" in evaluated ? {} : { hint: evaluated.description }) }];
    });
    // A face binder offers the face it follows right now.
    const fromBinders = binders.flatMap((binder) => {
      if (binder.target.kind !== "face") return [];
      const resolved = resolveBinder(binder, bodies);
      const frame = "error" in resolved ? undefined : planeFrameOfFace(resolved);
      return frame === undefined ? [] : [{ frame, label: binder.name, hint: "Face binder · the sketch starts at the face's centre, facing out of the solid" }];
    });
    return [...fromPlanes, ...fromBinders];
  }, [project.part.construction, project.part.generalBodies, project.part.constructionAxes, project.part.constructionBinders, project.design]);
  const sketchFaceOptions = useMemo(() => {
    const options: SketchFaceOption[] = [];
    for (const body of project.part.generalBodies ?? []) {
      if (!body.visible) continue;
      // Named faces first: a sketch on one follows it when the solid changes. A body without named faces falls back to a fixed offset.
      for (const named of planarFacesOfBody(body).filter((face) => face.areaMm2 >= 25).sort((a, b) => b.areaMm2 - a.areaMm2).slice(0, 4)) {
        const plane: SketchPlane = named.axis === "x" ? "yz" : named.axis === "y" ? "xz" : "xy";
        options.push({
          plane,
          offsetMm: planeOffsetForCoordinate(`datum:${plane}`, named.coordinateMm),
          label: `${body.name} · ${named.axis} = ${Number(named.coordinateMm.toFixed(3))} mm`,
          hint: `${sketchPlaneName(`datum:${plane}`)}-parallel face · ${Math.round(named.areaMm2).toLocaleString()} mm² · looks ${named.outwardPositive ? "+" : "−"}${named.axis}`,
          ref: faceReferenceOf(body.id, named)
        });
      }
      if (planarFacesOfBody(body).length === 0) for (const face of axisAlignedPlanarFaces(body.positionsMm, body.indices, 25).slice(0, 4)) {
        options.push({
          plane: planeKeyOf(face.plane),
          offsetMm: face.offsetMm,
          label: `${body.name} · ${face.axisName} = ${Number(face.coordinateMm.toFixed(3))} mm`,
          hint: `${sketchPlaneName(face.plane)}-parallel face · ${Math.round(face.areaMm2).toLocaleString()} mm² · looks ${face.outwardPositive ? "+" : "−"}${face.axisName}`
        });
      }
    }
    return options.slice(0, 9);
  }, [project.part.generalBodies]);
  const electromechanicalCandidate = useMemo(() => electromechanicalReviewOpen
    ? createElectromechanicalAssembly(
      project.electrical,
      preferredElectromechanicalLayout(project.electrical),
      defaultElectromechanicalMappings(project.electrical),
      project.revision,
      electrical.routing
    )
    : { ok: false as const, diagnostics: [] }, [electrical.routing, electromechanicalReviewOpen, project.electrical, project.revision]);

  // Autosave coalesces: a burst of edits is one write behind the one in flight, so a large model does not slow every line drawn.
  const persistWriter = useMemo(() => createLatestWinsWriter<WorkbenchProject>(saveWorkbenchProject, 200), []);
  const persistBroadProject = useCallback((next: WorkbenchProject): Promise<void> => persistWriter.schedule(next), [persistWriter]);

  const syncTimelineState = useCallback((): void => {
    setLaneTimelineIndex(laneTimelineIndexRef.current);
    setLaneTimelineLength(laneTimelineRef.current.length);
  }, []);

  const recordLane = useCallback((lane: "qualified-part" | "broad-project"): void => {
    const log = laneTimelineRef.current.slice(0, laneTimelineIndexRef.current);
    log.push(lane);
    laneTimelineRef.current = log;
    laneTimelineIndexRef.current = log.length;
    syncTimelineState();
  }, [syncTimelineState]);

  const pushProject = useCallback((pushed: WorkbenchProject, persist = true): void => {
    // Projected 3D curves are worked out again from the sketches and solids of every new state (curve3d-follow.ts).
    const next = followCurves3d(pushed);
    const history = projectHistoryRef.current.slice(0, projectHistoryIndexRef.current + 1);
    history.push(next);
    projectHistoryRef.current = history;
    projectHistoryIndexRef.current = history.length - 1;
    setProjectUndoDepth(history.length - 1);
    setProjectRedoDepth(0);
    projectRef.current = next;
    setProject(next);
    recordLane("broad-project");
    if (persist) void persistBroadProject(next).catch((error: unknown) => {
      setStatus("error");
      setStatusText(error instanceof Error ? error.message : "The broad project could not be persisted.");
    });
  }, [persistBroadProject, recordLane]);

  const resetProject = useCallback((next: WorkbenchProject): void => {
    projectHistoryRef.current = [next];
    projectHistoryIndexRef.current = 0;
    setProjectUndoDepth(0);
    setProjectRedoDepth(0);
    laneTimelineRef.current = [];
    laneTimelineIndexRef.current = 0;
    prevWorkerUndoDepthRef.current = 0;
    syncTimelineState();
    projectRef.current = next;
    setProject(next);
    // A freshly created, opened or recovered project starts clean: dirtiness counts from here.
    markProjectSaved(next.revision);
  }, [syncTimelineState]);

  const queueProjectTransition = useCallback((transition: () => Promise<void>): Promise<void> => {
    const queued = projectTransitionQueueRef.current.then(transition);
    projectTransitionQueueRef.current = queued.catch(() => undefined);
    return queued;
  }, []);

  const refreshFileWorkspace = useCallback(async (): Promise<void> => {
    const [workspace, recent] = await Promise.all([getPsCadWorkspaceStatus(), listRecentProjects()]);
    setFileWorkspaceStatus(workspace);
    setRecentProjects(recent);
  }, []);

  /** True when the design is still the one a result was worked out from; otherwise says why the result is dropped. */
  const stillCurrent = (started: WorkbenchProject): boolean => {
    if (sameDesign(projectRef.current, started)) return true;
    setStatus("ready");
    setStatusText("The design changed while it was rebuilding, so nothing was applied. Try it again.");
    return false;
  };

  // A cancelled or timed-out build rejects wherever it was awaited; one place puts the status line back.
  useEffect(() => {
    const stopped = (event: PromiseRejectionEvent): void => {
      if (!(event.reason instanceof RebuildStoppedError)) return;
      event.preventDefault();
      setStatus("ready");
      setStatusText(event.reason.message);
    };
    window.addEventListener("unhandledrejection", stopped);
    return () => window.removeEventListener("unhandledrejection", stopped);
  }, []);

  const applyProjectOperation = useCallback((intent: OperationIntent, announce = true): boolean => {
    const current = projectRef.current;
    const operation = { ...intent, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: current.revision } as WorkbenchOperation;
    const applied = applyWorkbenchOperation(current, operation);
    if (!applied.ok) {
      const first = applied.diagnostics[0];
      setDiagnostic(first === undefined ? undefined : { code: first.code, message: first.message, recovery: first.recovery });
      setStatus("error");
      setStatusText(first?.message ?? "The project operation was rejected.");
      return false;
    }
    pushProject(applied.value.project);
    setDiagnostic(undefined);
    if (announce) {
      setStatus("ready");
      setStatusText(applied.value.summary);
    }
    return true;
  }, [pushProject]);

  const previewAssemblyExplode = useCallback((valueMm: number): void => {
    const bounded = Math.round(Math.min(assemblyExplodeMaxMm, Math.max(0, Number.isFinite(valueMm) ? valueMm : 0)) * 10) / 10;
    assemblyExplodeRef.current = bounded;
    setAssemblyExplodePreviewMm(bounded);
  }, [assemblyExplodeMaxMm]);

  const commitAssemblyExplode = useCallback((valueMm = assemblyExplodeRef.current): void => {
    const bounded = Math.round(Math.min(assemblyExplodeMaxMm, Math.max(0, Number.isFinite(valueMm) ? valueMm : 0)) * 10) / 10;
    assemblyExplodeRef.current = bounded;
    setAssemblyExplodePreviewMm(null);
    if (Math.abs(projectRef.current.assembly.explodeMm - bounded) <= 0.05) return;
    applyProjectOperation({ kind: "set-assembly-explode", valueMm: bounded });
  }, [applyProjectOperation, assemblyExplodeMaxMm]);

  const previewAssemblyJoint = useCallback((jointId: string, motion: readonly number[]): void => {
    assemblyJointPreviewRef.current = { jointId, motion };
    setAssemblyJointPreview({ jointId, motion });
  }, []);

  const cancelAssemblyJoint = useCallback((): void => {
    assemblyJointPreviewRef.current = null;
    setAssemblyJointPreview(null);
  }, []);

  /** Writes the dragged position as one edit. Without arguments it writes whatever is being previewed, if anything. */
  const commitAssemblyJoint = useCallback((jointId?: string, motion?: readonly number[]): void => {
    const pending = jointId !== undefined && motion !== undefined ? { jointId, motion } : assemblyJointPreviewRef.current;
    cancelAssemblyJoint();
    if (pending === null) return;
    const joint = (projectRef.current.assembly.joints ?? []).find((candidate) => candidate.id === pending.jointId);
    if (joint === undefined || pending.motion.every((value, index) => Math.abs(value - (joint.motion[index] ?? 0)) < 1e-6)) return;
    applyProjectOperation({ kind: "set-assembly-joint-motion", jointId: pending.jointId, motion: pending.motion });
  }, [applyProjectOperation, cancelAssemblyJoint]);

  useEffect(() => { cancelAssemblyJoint(); }, [cancelAssemblyJoint, project.id, project.assembly]);

  const updateCameraCursor = useCallback((cursor: CameraCursorState): void => {
    const element = cameraCursorRef.current;
    if (element === null) return;
    element.hidden = !cursor.visible;
    element.style.setProperty("--camera-cursor-x", `${Math.min(100, Math.max(0, cursor.x * 100)).toFixed(2)}%`);
    element.style.setProperty("--camera-cursor-y", `${Math.min(100, Math.max(0, cursor.y * 100)).toFixed(2)}%`);
    element.classList.toggle("pinching", cursor.pinching);
  }, []);

  useEffect(() => {
    assemblyExplodeRef.current = project.assembly.explodeMm;
    setAssemblyExplodePreviewMm(null);
  }, [project.id, project.assembly.explodeMm]);

  // Mirror the worker's qualified parameters into the CURRENT broad-project slot in place, without
  // pushing a new broad-history entry. The worker owns its own undo history for these params, so a
  // worker edit must not also create a separate broad-lane undo step (which desynced the two lanes).
  const replaceQualifiedParams = useCallback((values: readonly [PartParameter, number][]): void => {
    let project = projectRef.current;
    let changedAny = false;
    for (const [parameter, value] of values) {
      if (Math.abs(project.part[parameter] - value) <= 1e-9) continue;
      const operation = { kind: "set-part-parameter", parameter, value, operationId: `operation:worker-sync-${crypto.randomUUID()}`, expectedRevision: project.revision } as WorkbenchOperation;
      const applied = applyWorkbenchOperation(project, operation);
      if (applied.ok) { project = applied.value.project; changedAny = true; }
    }
    if (!changedAny) return;
    projectRef.current = project;
    setProject(project);
    projectHistoryRef.current[projectHistoryIndexRef.current] = project;
    void persistBroadProject(project).catch(() => undefined);
  }, [persistBroadProject]);

  const acceptModel = useCallback((response: ModelSuccessResponse): void => {
    setModel(response);
    modelRef.current = response;
    setDocument(response.document);
    documentRef.current = response.document;
    setUndoDepth(response.history.undoDepth);
    setRedoDepth(response.history.redoDepth);
    const values: readonly [PartParameter, number][] = [
      ["widthMm", parameterByKey(response.document, "width").valueMeters * 1000],
      ["heightMm", parameterByKey(response.document, "height").valueMeters * 1000],
      ["thicknessMm", parameterByKey(response.document, "thickness").valueMeters * 1000],
      ["holeDiameterMm", parameterByKey(response.document, "holeDiameter").valueMeters * 1000]
    ];
    replaceQualifiedParams(values);
    // A genuine new worker edit (not undo/redo navigation, not bootstrap/load) advances the worker's
    // own undo depth; record one chronological marker per such advance so the shared Undo stays in step.
    if (!workerNavigatingRef.current && response.history.undoDepth > prevWorkerUndoDepthRef.current) recordLane("qualified-part");
    prevWorkerUndoDepthRef.current = response.history.undoDepth;
    setDiagnostic(undefined);
    setStatus("ready");
    setStatusText(response.recoveredFromLocal ? `Recovered qualified solid revision ${response.currentRevision}.` : `Qualified solid revision ${response.currentRevision} validated.`);
  }, [replaceQualifiedParams, recordLane]);

  const acceptResponse = useCallback((response: WorkerResponse): boolean => {
    if (response.status === "error") {
      const first = response.diagnostics[0];
      setDiagnostic(first);
      setStatus("error");
      setStatusText(first?.message ?? "Geometry operation failed.");
      return false;
    }
    if (response.kind === "model") acceptModel(response);
    return true;
  }, [acceptModel]);

  const restoreAfterFailure = useCallback((message: string): void => {
    setStatus("error");
    setStatusText(message);
    setDiagnostic({ code: "WORKER_FAILURE", message, recovery: "The worker is restarting from the last committed document." });
    const client = clientRef.current;
    if (client === undefined) return;
    void client.bootstrap(documentRef.current, true, modelRef.current?.evidence ?? null).then(async (response) => {
      workerNavigatingRef.current = true;
      try {
        if (response.status === "error" && response.diagnostics[0]?.code === "PERSISTENCE_FAILURE") acceptResponse(await client.bootstrap(documentRef.current, false, modelRef.current?.evidence ?? null));
        else acceptResponse(response);
      } finally { workerNavigatingRef.current = false; }
    }).catch(() => undefined);
  }, [acceptResponse]);

  useEffect(() => {
    const client = new GeometryWorkerClient(restoreAfterFailure);
    clientRef.current = client;
    void (async () => {
      const stored = await loadWorkbenchProject().catch(() => undefined);
      const authoritativeProject = stored ?? initialProject;
      if (stored === undefined) await persistBroadProject(initialProject).catch(() => undefined);
      const fallbackDocument = createQualifiedPartDocument(authoritativeProject, initialDocument.id, initialDocument.displayUnit);
      const response = await client.bootstrap(fallbackDocument, false, null);
      if (clientRef.current !== client) return;
      resetProject(authoritativeProject);
      workerNavigatingRef.current = true;
      try { acceptResponse(response); }
      finally { workerNavigatingRef.current = false; }
      if (stored !== undefined && response.status !== "error") setStatusText(`Recovered synchronized workbench project revision ${stored.revision}.`);
    })().catch((error: unknown) => {
      if (clientRef.current !== client) return;
      setStatus("error");
      setStatusText(error instanceof Error ? error.message : "The synchronized project could not be started.");
    });
    return () => {
      const active = clientRef.current;
      active?.dispose();
      if (active !== client) client.dispose();
      clientRef.current = undefined;
    };
  }, [acceptResponse, initialDocument, initialProject, persistBroadProject, resetProject, restoreAfterFailure]);

  useEffect(() => () => {
    const imported = activeImportRef.current;
    imported?.releaseResources();
    if (imported !== undefined) disposeExchangeObject(imported.object);
  }, []);

  useEffect(() => {
    void preparePsCadLocalStorage()
      .then(refreshFileWorkspace)
      .catch(() => setStatusText("Browser-private recovery storage is unavailable; standard file downloads remain available."));
  }, [refreshFileWorkspace]);

  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!exchangeOpen && !electromechanicalReviewOpen && pendingAssemblyTemplate === undefined && pendingElectricalTemplate === undefined && pendingVehicleTemplate === undefined && globalThis.document.querySelector('[role="dialog"][aria-modal="true"]') === null) setPaletteOpen(true);
      }
      if (event.key === "Escape") setPaletteOpen(false);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [electromechanicalReviewOpen, exchangeOpen, pendingAssemblyTemplate, pendingElectricalTemplate, pendingVehicleTemplate]);

  useEffect(() => {
    if (!electromechanicalReviewOpen && pendingAssemblyTemplate === undefined && pendingElectricalTemplate === undefined && pendingVehicleTemplate === undefined) return;
    const dialog = engineeringDialogRef.current;
    if (dialog === null) return;
    const returnFocus = globalThis.document.activeElement instanceof HTMLElement && globalThis.document.activeElement !== globalThis.document.body ? globalThis.document.activeElement : null;
    const focusable = (): HTMLElement[] => [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")];
    const initial = dialog.querySelector<HTMLElement>("[data-dialog-initial-focus]") ?? focusable()[0] ?? dialog;
    const frame = window.requestAnimationFrame(() => { dialog.scrollTop = 0; initial.focus({ preventScroll: true }); });
    const listener = (event: KeyboardEvent): void => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        if (pendingElectricalTemplate !== undefined) setStatusText("Schematic replacement cancelled; the current devices and nets were preserved.");
        if (pendingVehicleTemplate !== undefined) setStatusText("Vehicle replacement cancelled; the current topology and inputs were preserved.");
        setElectromechanicalReviewOpen(false);
        setElectromechanicalAcknowledged(false);
        setPendingAssemblyTemplate(undefined);
        setPendingElectricalTemplate(undefined);
        setPendingVehicleTemplate(undefined);
        return;
      }
      if (event.key !== "Tab") return;
      const controls = focusable();
      if (controls.length === 0) { event.preventDefault(); dialog.focus(); return; }
      const first = controls[0]!;
      const last = controls.at(-1)!;
      if (event.shiftKey && globalThis.document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && globalThis.document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    globalThis.document.addEventListener("keydown", listener, true);
    return () => {
      window.cancelAnimationFrame(frame);
      globalThis.document.removeEventListener("keydown", listener, true);
      queueMicrotask(() => {
        if (globalThis.document.querySelector('[role="dialog"]') !== null) return;
        const fallback = globalThis.document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? globalThis.document.querySelector<HTMLElement>(".project-button");
        if (returnFocus?.isConnected) returnFocus.focus();
        else fallback?.focus();
      });
    };
  }, [electromechanicalReviewOpen, pendingAssemblyTemplate, pendingElectricalTemplate, pendingVehicleTemplate]);

  const isThreeDimensional = !renderStudioOpen && (project.activeWorkspace === "part" || project.activeWorkspace === "assembly" || project.activeWorkspace === "surface" || project.activeWorkspace === "vehicle");
  const acceptMeasurePoint = useCallback((point: ViewportMeasurePoint): void => {
    if (pickRef.current !== null) { pickRef.current(point); return; }
    setMeasurePoints((current) => current.length >= 2 ? [point] : [...current, point]);
  }, []);
  /** A click with the Face or Edge intent (PT-08): faces select one at a time, edge chains collect with Ctrl / Shift. */
  const acceptEntityPick = useCallback((target: HoverTarget | null, modifiers: { readonly ctrl: boolean; readonly shift: boolean }): void => {
    if (target === null) { setSelectedFace(null); setSelectedVertex(null); setSelectedEdges((current) => current.length === 0 ? current : []); return; }
    if (target.kind === "face") {
      setSelectedId(target.bodyId);
      setSelectedFace({ bodyId: target.bodyId, faceIndex: target.faceIndex });
      setSelectedVertex(null);
      setSelectedEdges((current) => current.length === 0 ? current : []);
      return;
    }
    if (target.kind === "edge") {
      setSelectedId(target.bodyId);
      setSelectedFace(null);
      setSelectedVertex(null);
      setSelectedEdges((current) => nextEdgeSelection(current, target, modifiers));
      if (target.tangent === true) setStatusText(`Tangent chain picked: ${(target.chains ?? [target.chain]).length} connected edge run${(target.chains ?? [target.chain]).length === 1 ? "" : "s"} that carry on without a kink.`);
      return;
    }
    if (target.kind === "vertex") {
      setSelectedId(target.bodyId);
      setSelectedFace(null);
      setSelectedEdges((current) => current.length === 0 ? current : []);
      setSelectedVertex({ bodyId: target.bodyId, pointMm: target.pointMm });
      setStatusText(vertexPickText(target, (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === target.bodyId)?.name));
      return;
    }
    setSelectedId(target.bodyId);
  }, []);
  /** A selection box with the Edge intent (PT-09): the chains it takes become the selection (Ctrl / Shift adds them). */
  const acceptEntityBoxPick = useCallback((targets: readonly HoverTarget[], modifiers: { readonly ctrl: boolean; readonly shift: boolean }): void => {
    const picked = targets.flatMap((target) => target.kind === "edge"
      ? [{ bodyId: target.bodyId, chain: target.chain, segments: target.segments.map((segment) => [segment.a, segment.b] as ViewportGuideSegment) }]
      : []);
    setSelectedEdges((current) => {
      const start = modifiers.ctrl || modifiers.shift ? [...current] : [];
      for (const entry of picked) {
        if (!start.some((existing) => existing.bodyId === entry.bodyId && existing.chain === entry.chain)) start.push(entry);
      }
      return start;
    });
    const firstBody = picked[0]?.bodyId;
    if (firstBody !== undefined) setSelectedId(firstBody);
  }, []);
  /** What each body offers the hover picker: its sharp edge chains (faces come from the mesh's own face names). */
  const partPickCandidates = useMemo((): ReadonlyMap<string, HoverCandidateBody> => {
    const map = new Map<string, HoverCandidateBody>();
    if (project.activeWorkspace !== "part") return map;
    for (const body of project.part.generalBodies ?? []) {
      const edges = pickableEdges({ positionsMm: body.positionsMm, indices: body.indices }, 5, { includeConcave: true });
      map.set(body.id, { edges: typeof edges === "string" ? [] : edges });
    }
    return map;
  }, [project.activeWorkspace, project.part.generalBodies]);
  const openContextMenu = useCallback((clientX: number, clientY: number, selectionId: string | null, selectionKind?: WorkbenchSelectionKind, radial = false): void => {
    if (selectionId !== null) setSelectedId(selectionId);
    setContextMenu({ x: clientX, y: clientY, selectionId, selectionKind: selectionKind ?? classifyWorkbenchSelection(selectionId), ...(radial ? { radial: true } : {}) });
  }, []);
  /** Right-click in the browser: a timeline row also names its step, so Edit opens that step and not the first step of its body. */
  const openTreeContextMenu = useCallback((clientX: number, clientY: number, selectionId: string | null, featureId?: string): void => {
    if (selectionId !== null) setSelectedId(selectionId);
    setStepPick(featureId !== undefined && selectionId !== null ? { featureId, selectionId } : null);
    setContextMenu({ x: clientX, y: clientY, selectionId, selectionKind: classifyWorkbenchSelection(selectionId), fromBrowser: true, ...(featureId === undefined ? {} : { featureId }) });
  }, []);
  const openRadialContextMenu = useCallback((clientX: number, clientY: number, selectionId: string | null, selectionKind?: WorkbenchSelectionKind): void => openContextMenu(clientX, clientY, selectionId, selectionKind, true), [openContextMenu]);
  useEffect(() => {
    if (masterCartOpen || !isThreeDimensional || canvasRef.current === null) return;
    const viewport = new ThreeViewportAdapter(canvasRef.current, {
      onSelectBody: (bodyId) => { setStepPick(null); setSelectedId(bodyId); },
      onViewChange: setViewportState,
      onMeasurePoint: acceptMeasurePoint,
      onPickEntity: acceptEntityPick,
      onPickEntities: acceptEntityBoxPick,
      onContextMenu: (request) => openContextMenu(request.clientX, request.clientY, request.semanticId, (request.selectionKind === "body" || request.selectionKind === "component") && request.selectionKind === classifyWorkbenchSelection(request.semanticId) ? request.selectionKind : undefined, true),
      ...(project.activeWorkspace === "assembly" ? { assemblyTouchGestures: {
        getExplodeMm: () => assemblyExplodeRef.current,
        onExplodePreview: previewAssemblyExplode,
        onExplodeCommit: commitAssemblyExplode,
        maxExplodeMm: assemblyExplodeMaxMm
      } } : {})
    });
    viewport.restoreViewState(viewportState);
    viewportRef.current = viewport;
    if (zebraRef.current !== null) viewport.setZebra(zebraRef.current);
    return () => { viewport.dispose(); viewportRef.current = undefined; };
  }, [acceptEntityBoxPick, acceptEntityPick, acceptMeasurePoint, assemblyExplodeMaxMm, commitAssemblyExplode, isThreeDimensional, masterCartOpen, openContextMenu, previewAssemblyExplode, project.activeWorkspace]);

  useEffect(() => {
    setMeasurePoints((current) => current.length === 0 ? current : []);
    const viewport = viewportRef.current;
    if (viewport === undefined) return;
    if (project.activeWorkspace === "part" && activeImport !== undefined) viewport.setExternalObject(activeImport.object);
    // A design without the template plate shows only the scene's own bodies; one with it shows the qualified plate too.
    // The camera is fitted once per design (first show, new design, opened file): edits, rebuilds and timeline work
    // leave the view where the user put it, and only F or the Fit button moves it (shouldRefit, view-fit.ts).
    else if (project.activeWorkspace === "part" && project.part.templateVisible === false) {
      viewport.setScene(partScene, false);
      if (shouldRefit(lastFittedProjectRef.current, project.id)) { lastFittedProjectRef.current = project.id; viewport.fitPreview(partScene.boundsMm); }
    }
    else if (project.activeWorkspace === "part" && model !== undefined) {
      viewport.setArtifactWithScene(model.render, partScene);
      if (shouldRefit(lastFittedProjectRef.current, project.id)) { lastFittedProjectRef.current = project.id; viewport.fitPreview(partScene.boundsMm); }
    }
    if (project.activeWorkspace === "assembly") viewport.setScene(assemblyViewScene);
    if (project.activeWorkspace === "surface") viewport.setScene(surfacePreview.scene);
    if (project.activeWorkspace === "vehicle") viewport.setScene(vehiclePreview.scene);
    viewport.setPickCandidates(partPickCandidates);
  }, [activeImport, assemblyViewScene, model, partScene, partPickCandidates, project.activeWorkspace, project.id, project.part.templateVisible, surfacePreview.scene, vehiclePreview.scene]);
  useEffect(() => viewportRef.current?.setSelectedId(selectedId), [selectedId]);
  // The picked edge chains stay lit until the selection changes; a change to the bodies invalidates the chains.
  useEffect(() => { viewportRef.current?.setSelectedEdges([...selectedEdges.flatMap((entry) => entry.segments), ...(selectedVertex === null ? [] : vertexCrossSegments(selectedVertex.pointMm, 1.2 * (viewportRef.current?.edgeCrossArmMm() ?? 2)))]); }, [selectedEdges, selectedVertex]);
  // While the command panel is open, viewport clicks feed its active selection row and Esc cancels the command.
  const panelPickRef = useRef<(picked: ViewportMeasurePoint) => void>(() => undefined);
  useEffect(() => {
    if (commandPanel === null) return;
    const viewport = viewportRef.current;
    if (viewport === undefined) return;
    const handler = (point: ViewportMeasurePoint | null): void => {
      if (point === null) { setCommandPanel(null); setStatus("ready"); setStatusText("Command cancelled; nothing changed."); return; }
      panelPickRef.current(point);
    };
    pickRef.current?.(null);
    pickRef.current = handler;
    viewport.setNavigationMode("measure");
    // Fillet and chamfer wait for an edge: the view lights up the edge a click would pick.
    viewport.setPickIntent(commandPanel.command === "fillet" || commandPanel.command === "chamfer" ? "edge" : null);
    return () => {
      if (pickRef.current === handler) pickRef.current = null;
      const live = viewportRef.current;
      live?.setPickIntent(null);
      live?.setNavigationMode("select");
      live?.setGuideSegments([]);
    };
  }, [commandPanel !== null, commandPanel?.command, commandPanel?.editFeatureId]);
  // The panel's pickable things are outlined: every sharp edge (picked runs in amber), or the picked shell faces.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === undefined || commandPanel === null) return;
    if (commandPanel.command === "fillet" || commandPanel.command === "chamfer") {
      const targetIds = commandPanel.bodyId !== undefined ? [commandPanel.bodyId] : [...partPickCandidates.keys()];
      const segments: ViewportGuideSegment[] = [];
      const active: number[] = [];
      for (const id of targetIds) {
        for (const edge of partPickCandidates.get(id)?.edges ?? []) {
          const index = segments.push([edge.a, edge.b]) - 1;
          if (commandPanel.edges.some((entry) => entry.bodyId === id && entry.chain === edge.chain)) active.push(index);
        }
      }
      viewport.setGuideSegments(segments, active);
      return;
    }
    if (commandPanel.command === "shell") {
      const body = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === commandPanel.bodyId);
      if (body !== undefined) viewport.setGuideSegments(faceOutlineSegments({ positionsMm: body.positionsMm, indices: body.indices }, commandPanel.faces.map((entry) => entry.ref)));
      return;
    }
    // A face-placed hole outlines the face it starts on (cyan) and the two faces it is measured from (amber), so it is clear which faces it follows.
    const refs = commandPanel.command === "hole" ? commandPanel.holeRefs : undefined;
    if (refs !== undefined) {
      const body = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === commandPanel.bodyId);
      const chosen = (field: "faceA" | "faceB", side: 0 | 1) => refs.choices.find((choice) => choice.faceKey === commandPanel.values[field]) ?? refs.current[side];
      if (body !== undefined) {
        const segments: ViewportGuideSegment[] = [...faceOutline(body, refs.start)];
        const active: number[] = [];
        for (const face of [chosen("faceA", 0), chosen("faceB", 1)]) for (const segment of faceOutline(body, face)) active.push(segments.push([segment[0], segment[1]]) - 1);
        viewport.setGuideSegments(segments, active);
        return;
      }
    }
    viewport.setGuideSegments([]);
  }, [commandPanel, partPickCandidates]);
  useEffect(() => { setAssemblyDragFreedom(0); }, [selectedId]);
  // Live preview: the open command panel or Edit Feature dock shows the result of its current values as a ghost, with a drag arrow (usePartPreview.ts).
  const partPreview = usePartPreview({
    viewportRef, project, commandPanel, dock: dockPreviewFor(featureEdit, dockPreview), dockBridge,
    onPanelValue: (fieldId, text) => setCommandPanel((current) => current === null ? current : panelWithValue(current, fieldId, text))
  });
  // Declared after the part preview, which takes the arrow down whenever the project changes, so this puts it back.
  useAssemblyDrag({
    viewportRef, enabled: project.activeWorkspace === "assembly" && displayedAssembly.explodeMm === 0 && !masterCartOpen && !renderStudioOpen,
    assembly: displayedAssembly, selectedId, freedomIndex: assemblyDragFreedom, resetOn: [project, commandPanel, dockPreviewFor(featureEdit, dockPreview)],
    onPreview: previewAssemblyJoint, onCommit: commitAssemblyJoint, onCancel: cancelAssemblyJoint
  });
  useEffect(() => { setSelectedEdges((current) => current.length === 0 ? current : []); }, [project.part.generalBodies]);
  useEffect(() => { setSelectedEdges((current) => (current.length === 0 || current[0]!.bodyId === selectedId ? current : [])); }, [selectedId]);
  // Escape ends a viewport pick that is waiting for a click.
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || pickRef.current === null) return;
      pickRef.current(null);
      setStatusText("Pick cancelled.");
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  // PT-14: Enter commits the open command panel from anywhere — after picking in the canvas too, when focus has left the
  // panel — exactly as the panel footer promises. Focus inside the panel is its own handler (which stops the event).
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      const commits = panelGlobalKeyCommits(event.key, {
        panelOpen: commandPanelRef.current !== null,
        editableTarget: isEditableTarget(event.target),
        dialogOpen: globalThis.document.querySelector('[role="dialog"]') !== null,
        busy: panelBusyRef.current
      });
      if (!commits) return;
      event.preventDefault();
      void commitPanelRef.current();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  // A face highlight belongs to its body; drop it whenever the body selection changes.
  useEffect(() => { setSelectedFace((current) => (current === null || current.bodyId === selectedId ? current : null)); }, [selectedId]);
  useEffect(() => { viewportRef.current?.setHighlightedFace(selectedFace?.bodyId ?? null, selectedFace?.faceIndex ?? null); }, [selectedFace]);
  useEffect(() => viewportRef.current?.setMeasurePoints(measurePoints.map((point) => point.pointMm)), [measurePoints]);

  useEffect(() => {
    if (!renderStudioOpen || renderCanvasRef.current === null) return;
    const viewport = new ThreeViewportAdapter(renderCanvasRef.current, { onSelectBody: () => undefined });
    viewport.restoreViewState({
      ...DEFAULT_VIEWPORT_STATE,
      navigationMode: "orbit",
      gridVisible: false,
      axesVisible: false,
      projection: renderSettings.projection,
      orientation: renderSettings.orientation,
      azimuthDeg: viewAnglesForOrientation(renderSettings.orientation)[0],
      elevationDeg: viewAnglesForOrientation(renderSettings.orientation)[1]
    });
    renderViewportRef.current = viewport;
    return () => { viewport.dispose(); renderViewportRef.current = undefined; };
  }, [renderStudioOpen]);

  useEffect(() => {
    const viewport = renderViewportRef.current;
    if (viewport === undefined) return;
    if (renderSettings.source === "part" && activeImport !== undefined) viewport.setExternalObject(activeImport.object);
    else if (renderSettings.source === "part" && project.part.templateVisible === false) { viewport.setScene(partModelScene); viewport.fitPreview(partModelScene.boundsMm); }
    else if (renderSettings.source === "part" && model !== undefined) { viewport.setArtifactWithScene(model.render, partModelScene); viewport.fitPreview(partModelScene.boundsMm); }
    else if (renderSettings.source === "part") viewport.setScene(partModelScene);
    if (renderSettings.source === "assembly") viewport.setScene(assemblyScene);
    if (renderSettings.source === "surface") viewport.setScene(surfacePreview.scene);
    if (renderSettings.source === "vehicle") viewport.setScene(vehiclePreview.scene);
  }, [activeImport, assemblyScene, model, partModelScene, project.part.templateVisible, renderSettings.source, renderStudioOpen, surfacePreview.scene, vehiclePreview.scene]);

  useEffect(() => {
    const viewport = renderViewportRef.current;
    if (viewport === undefined) return;
    viewport.setStudioEnvironment(renderSettings.environment);
    viewport.setStudioMaterial({
      color: renderSettings.bodyColor,
      roughness: renderSettings.roughness,
      metalness: renderSettings.metalness,
      useSourceColors: renderSettings.materialPreset === "original"
    });
    viewport.setStudioLighting({
      exposure: renderSettings.exposure,
      keyIntensity: renderSettings.keyIntensity,
      fillIntensity: renderSettings.fillIntensity,
      rimIntensity: renderSettings.rimIntensity
    });
    viewport.setStudioGroundVisible(renderSettings.groundVisible);
  }, [renderSettings, renderStudioOpen, activeImport, model, partModelScene, assemblyScene, surfacePreview.scene, vehiclePreview.scene]);

  useEffect(() => {
    const viewport = renderViewportRef.current;
    if (viewport === undefined) return;
    viewport.setProjection(renderSettings.projection);
    viewport.setOrientation(renderSettings.orientation);
  }, [renderSettings.projection, renderSettings.orientation]);

  const switchWorkspace = (workspace: WorkspaceId, options: { readonly keepDiagnostic?: boolean } = {}): void => {
    setMasterCartOpen(false);
    setRenderStudioOpen(false);
    const current = projectRef.current;
    if (workspace === current.activeWorkspace) return;
    // A footer diagnostic names the curves and relations of the workspace it came from: it does not follow the person to another one.
    if (options.keepDiagnostic !== true) setDiagnostic(undefined);
    setContextMenu(undefined);
    setSelectedId(null);
    setMeasurePoints([]);
    setViewportState((currentState) => {
      const filter = currentState.selectionFilter;
      const sketchFilterInvalid = workspace !== "sketch" && (filter === "sketch-curve" || filter === "profile" || filter === "connected" || filter === "tangent");
      const componentFilterInvalid = workspace === "part" && filter === "component";
      const bodyFilterInvalid = (workspace === "assembly" || workspace === "surface" || workspace === "vehicle") && filter === "body";
      const faceEdgeFilterInvalid = workspace !== "part" && (filter === "face" || filter === "edge" || filter === "vertex");
      return sketchFilterInvalid || componentFilterInvalid || bodyFilterInvalid || faceEdgeFilterInvalid ? { ...currentState, selectionFilter: "auto" } : currentState;
    });
    const next = { ...current, activeWorkspace: workspace };
    projectRef.current = next;
    setProject(next);
    projectHistoryRef.current[projectHistoryIndexRef.current] = next;
    void persistBroadProject(next).catch(() => undefined);
    setStatus("ready");
    setStatusText(`Opened ${workspace === "automate" ? "Automate" : `${workspace[0]!.toUpperCase()}${workspace.slice(1)}`} workspace without changing engineering revision ${current.revision}.${workspace === "sketch" ? ` ${describeSketchPlane(current.sketch).status}` : ""}`);
  };

  // Fusion-style sketch entry: starting a sketch that has no geometry yet asks which datum plane to use.
  // A sketch that already has curves simply opens on its saved plane; the palette "Plane" button changes it.
  const requestWorkspace = (workspace: WorkspaceId): void => {
    // The first entry of a session, the first after Finish Sketch, and any entry with an empty sketch offer the plane choice (see decidePlaneOffer).
    // The offer never blocks: the dialog has a "Continue with the current sketch" button.
    if (!masterCartOpen && !renderStudioOpen) {
      const decision = decidePlaneOffer(planeOfferRef.current, workspace, projectRef.current.activeWorkspace, projectRef.current.sketch.entities.length);
      planeOfferRef.current = decision.next;
      if (decision.offer) {
        setSketchPlaneDialogMode(decision.mode);
        setSketchPlaneOffered(true);
        setSketchPlaneDialogOpen(true);
        return;
      }
    }
    switchWorkspace(workspace);
  };

  /** Opens the plane dialog: "set" moves the working sketch, "new" starts another sketch. */
  const openSketchPlaneDialog = (mode: "set" | "new"): void => {
    setSketchPlaneDialogMode(mode);
    setSketchPlaneOffered(false);
    setSketchPlaneDialogOpen(true);
  };

  const confirmSketchPlane = (plane: SketchPlane, offsetMm = 0, tilt?: SketchPlaneTilt, frame?: SketchPlaneFrame, face?: SketchPlaneFaceRef, convention?: "z-up" | "legacy"): void => {
    setSketchPlaneDialogOpen(false);
    const datum = `datum:${plane}` as const;
    const where = frame !== undefined ? "plane through three points"
      : `${plane.toUpperCase()} plane${offsetMm === 0 ? "" : ` offset ${offsetMm} mm`}${tilt === undefined ? "" : ` tilted ${tilt.angleDeg}° about ${tilt.axis.toUpperCase()}`}`;
    const placement = { ...(offsetMm === 0 ? {} : { offsetMm }), ...(tilt === undefined ? {} : { tilt }), ...(frame === undefined ? {} : { frame }), ...(face === undefined ? {} : { face }), ...(convention === undefined ? {} : { convention }) };
    if (sketchPlaneDialogMode === "new") {
      // The unrecorded sketch goes into the timeline and the new sketch starts in the same project: one Undo step for the command (HS-25).
      void (async () => {
        lastSketchCommitRef.current = undefined;
        const followedPlane = planeIdOfFrame(framePlaneOptions, frame);
        await commitWorkingSketch([{ kind: "new-design-sketch", plane: datum, ...placement, ...(followedPlane === undefined ? {} : { planeRef: followedPlane }) }]);
        const outcome = lastSketchCommit();
        if (outcome === undefined || outcome.failed.length > 0) return;
        setSelectedId(null);
        setStatus("ready");
        setStatusText(`New sketch started. ${describeSketchPlane(projectRef.current.sketch).status} The previous sketch is in the timeline.`);
      })();
      return;
    }
    const sketch = projectRef.current.sketch;
    const sameTilt = (sketch.planeTilt?.axis ?? null) === (tilt?.axis ?? null) && (sketch.planeTilt?.angleDeg ?? 0) === (tilt?.angleDeg ?? 0);
    const sameFrame = JSON.stringify(sketch.planeFrame ?? null) === JSON.stringify(frame ?? null);
    const sameFace = (sketch.planeFace?.faceKey ?? null) === (face?.faceKey ?? null) && (sketch.planeFace?.bodyId ?? null) === (face?.bodyId ?? null);
    const sameConvention = convention === undefined || sketch.plane !== "datum:yz" || convention === conventionOf(sketch);
    if ((sketch.plane !== datum || !sameConvention || (sketch.planeOffsetMm ?? 0) !== offsetMm || !sameTilt || !sameFrame || !sameFace)
      && !applyProjectOperation({ kind: "set-sketch-plane", plane: datum, ...placement })) return;
    if (projectRef.current.activeWorkspace !== "sketch") switchWorkspace("sketch");
    setStatusText(`${describeSketchPlane(projectRef.current.sketch).status} Shown face-on. ${DRAW_PROFILE_NEXT}`);
  };

  const openMasterCart = (): void => {
    if (projectRef.current.activeWorkspace !== "assembly") switchWorkspace("assembly");
    setRenderStudioOpen(false);
    setMasterCartOpen(true);
    setSelectedId(null);
    setMeasurePoints([]);
    setStatus("ready");
    setStatusText("Opened PS3D Master Cart with original parametric component templates and supplier category references.");
  };

  const openRenderStudio = (): void => {
    setMasterCartOpen(false);
    setRenderStudioOpen(true);
    setContextMenu(undefined);
    setSelectedId(null);
    setMeasurePoints([]);
    setStatus("ready");
    setStatusText("Opened Render Studio with a linked, non-destructive scene for materials, lighting, cameras, and raster output.");
  };

  const createPartPreviewBody = (shape: PartPreviewBodyShape): void => {
    const current = projectRef.current;
    const ordinal = (current.part.previewBodies?.length ?? 0) + 1;
    const sizeMm = defaultPartPreviewSize(shape);
    const primitiveParams = isNewPrimitiveShape(shape) ? defaultPrimitive(shape).primitiveParams : undefined;
    const body: PartPreviewBody = {
      id: `part-body:user-${crypto.randomUUID()}`,
      name: `${partPreviewShapeLabel(shape)} ${ordinal}`,
      shape,
      visible: true,
      color: partPreviewColor(shape),
      translationMm: [current.part.widthMm / 2 + 28 + ((ordinal - 1) % 4) * 38, (Math.floor((ordinal - 1) / 4) - 0.5) * 34, sizeMm[2] / 2],
      rotationDeg: [0, 0, 0],
      sizeMm,
      ...(primitiveParams === undefined ? {} : { primitiveParams })
    };
    if (applyProjectOperation({ kind: "add-part-preview-bodies", bodies: [body] })) setSelectedId(body.id);
  };

  const runSelectedPartPreviewAction = (operation: Extract<CadCommandRecord["action"], { kind: "selected-part-preview-body-action" }>["operation"], commandName: string): void => {
    const current = projectRef.current;
    const body = (current.part.previewBodies ?? []).find((candidate) => candidate.id === selectedId);
    if (body === undefined) {
      setStatus("ready");
      setStatusText(`Select an independent preview body in the viewport or Bodies tree before running ${commandName}.`);
      return;
    }
    if (operation === "edit-transform" || operation === "edit-size" || operation === "edit-appearance") {
      setSelectedId(body.id);
      setStatusText(`${commandName}: edit ${body.name} in the Preview body controls at right.`);
      return;
    }
    if (operation === "delete") {
      if (applyProjectOperation({ kind: "delete-part-preview-body", bodyId: body.id })) setSelectedId(null);
      return;
    }
    if (operation === "toggle-visible") {
      applyProjectOperation({ kind: "toggle-part-preview-body-visibility", bodyId: body.id });
      return;
    }
    if (operation === "isolate") {
      applyProjectOperation({ kind: "isolate-part-preview-body", bodyId: body.id });
      return;
    }
    const copies: PartPreviewBody[] = [];
    if (operation === "duplicate") copies.push(clonePartPreviewBody(body, "Copy", [Math.max(body.sizeMm[0], 15) * 1.3, 0, 0]));
    if (operation === "mirror-x") copies.push({
      ...clonePartPreviewBody(body, "Mirror", [0, 0, 0]),
      translationMm: [-body.translationMm[0], body.translationMm[1], body.translationMm[2]],
      rotationDeg: [body.rotationDeg[0], -body.rotationDeg[1], -body.rotationDeg[2]]
    });
    if (operation === "pattern-x") {
      const pitch = Math.max(body.sizeMm[0], 15) * 1.35;
      copies.push(clonePartPreviewBody(body, "Pattern 2", [pitch, 0, 0]), clonePartPreviewBody(body, "Pattern 3", [pitch * 2, 0, 0]));
    }
    if (operation === "bounding-block") copies.push({
      ...clonePartPreviewBody(body, "Bounding body", [0, 0, 0]),
      shape: "block",
      color: "#b6c2ca",
      rotationDeg: [0, 0, 0],
      sizeMm: orientedPreviewEnvelope(body)
    });
    if (copies.length > 0 && applyProjectOperation({ kind: "add-part-preview-bodies", bodies: copies })) setSelectedId(copies.at(-1)!.id);
  };

  const applyCombine = async (choice: CombineChoice): Promise<string | undefined> => {
    const bodies = projectRef.current.part.generalBodies ?? [];
    const target = bodies.find((body) => body.id === choice.targetId);
    const tool = bodies.find((body) => body.id === choice.toolId);
    if (target === undefined || tool === undefined) return "Choose two existing bodies.";
    const label = choice.mode === "join" ? "Join" : choice.mode === "cut" ? "Cut" : "Intersect";
    const history = designOf(projectRef.current);
    const targetBase = baseFeatureOf(history, target.id);
    const toolBase = baseFeatureOf(history, tool.id);
    // PT-15: when both bodies are driven by the timeline, Combine is one timeline step on the target. The input
    // bodies keep every step they have, so a sketch edit on either side still rebuilds the combined result.
    if (targetBase !== undefined && toolBase !== undefined) {
      const feature: DesignSolidFeature = {
        id: `feature:combine-${crypto.randomUUID()}`,
        name: `${label} ${tool.name}`.slice(0, 120), kind: "combine", suppressed: false,
        sketchFeatureId: targetBase.sketchFeatureId, profileIds: [], valueMm: 1,
        bodyId: target.id, operation: "direct-edit",
        combineToolBodyIds: [tool.id], combineMode: choice.mode,
        ...(choice.keepTool ? { combineKeepTools: true } : {})
      };
      // A consumed tool is hidden rather than deleted: its steps stay, and showing it again brings it back. The hiding joins the
      // combine's own project, so Combine is one Undo step (not the step and then a separate visibility change).
      const hideTool: readonly OperationIntent[] = !choice.keepTool && tool.visible ? [{ kind: "toggle-general-body-visibility", bodyId: tool.id }] : [];
      const added = await commitWithReplay({ kind: "add-design-solid", feature, body: target }, feature.id, false, { alsoApply: hideTool });
      if (!added) return "The combine was not applied; the status line names the reason.";
      setSelectedId(target.id);
      setCombineRequest(null);
      setStatus("ready");
      setStatusText(`Added ${feature.name} to the timeline. ${target.name} and ${tool.name} keep their steps, and editing either side rebuilds the result.${choice.keepTool ? "" : ` ${tool.name} is hidden; show it in the browser to get it back.`}`);
      return undefined;
    }
    // A body with no timeline step of its own (saved before the timeline, or an import) keeps the older in-place Boolean.
    const started = projectRef.current;
    const result = await combineGeneralBodies({ target, tool, mode: choice.mode, bodyId: `general-body:${crypto.randomUUID()}`, name: `${label} ${target.name}${choice.mode === "cut" ? " − " : " + "}${tool.name}`.slice(0, 120) });
    if (!result.ok) return result.message;
    if (!sameDesign(projectRef.current, started)) return "The design changed while the bodies were being combined, so nothing was applied. Try it again.";
    if (!applyProjectOperation({ kind: "boolean-general-bodies", targetBodyId: target.id, toolBodyId: tool.id, mode: choice.mode, keepTool: choice.keepTool, body: result.body })) return "The project rejected the Boolean result.";
    setSelectedId(result.body.id);
    setCombineRequest(null);
    return undefined;
  };

  const modifierLabelOf = (modifier: "hole" | "fillet" | "chamfer" | "shell"): string => (
    modifier === "hole" ? "Hole" : modifier === "fillet" ? "Fillet" : modifier === "chamfer" ? "Chamfer" : "Shell"
  );

  /**
   * Hole: the shared command panel (PT-06 / PT-12) — click the face where the hole should start, choose simple, counterbore
   * or countersink with a free diameter, and the hole is recorded as a timeline step drilled straight into the face. A body
   * that is not in the timeline gets the older whole-body prompt version (tapped fastener holes live there too).
   */
  const handleHoleWizard = (preferredBodyId: string | null = selectedId): void => {
    const current = projectRef.current;
    const body = (current.part.generalBodies ?? []).find((candidate) => candidate.id === preferredBodyId);
    if (body !== undefined && baseFeatureOf(designOf(current), body.id) === undefined) {
      // PT-15: the prompt-driven mesh wizard takes over the interaction, so a running panel command is cancelled first.
      if (commandPanelRef.current !== null) setCommandPanel(null);
      if (partCreatePanelRef.current !== null) { partCreatePanelRef.current = null; setPartCreate(null); }
      holeWizardOnMesh(body.id);
      return;
    }
    openPanelFor("hole", preferredBodyId);
  };

  const holeWizardOnMesh = (bodyId: string | null = selectedId): void => {
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    const body = bodies.find((candidate) => candidate.id === bodyId);
    if (body === undefined) { setStatus("ready"); setStatusText("Hole Wizard needs a general solid body selected first."); return; }
    // A body the timeline builds takes its holes as timeline steps (the Hole panel); the in-place wizard is for bodies with no steps.
    if (baseFeatureOf(designOf(current), body.id) !== undefined) { setStatus("ready"); setStatusText(`${body.name} is built by the timeline, so its holes are timeline steps: use the Hole command (H) and click the face.`); return; }
    const ask = (label: string, defaultValue: string): string | null => typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue);
    const typeRaw = (ask("Hole type (simple, counterbore, countersink, tapped):", "counterbore") ?? "").trim().toLowerCase();
    if (!["simple", "counterbore", "countersink", "tapped"].includes(typeRaw)) { setStatus("ready"); setStatusText("Hole Wizard: enter simple, counterbore, countersink or tapped."); return; }
    const fastenerRaw = (ask("Fastener size (M3, M4, M5, M6, M8, M10):", "M6") ?? "").trim().toUpperCase();
    const spec = METRIC_FASTENERS[fastenerRaw];
    if (spec === undefined) { setStatus("ready"); setStatusText("Hole Wizard: enter M3, M4, M5, M6, M8 or M10."); return; }
    const zs = body.positionsMm.filter((_, index) => index % 3 === 2);
    const extentZ = Math.max(...zs) - Math.min(...zs);
    const defaultDepth = extentZ + 4;
    const depthRaw = ask(`Pilot depth in mm (blank = through, body extent ${extentZ.toFixed(1)} mm):`, String(extentZ + 2));
    const pilotDepth = depthRaw === null || depthRaw.trim() === "" ? defaultDepth : Number.parseFloat(depthRaw);
    if (!Number.isFinite(pilotDepth) || pilotDepth <= 0) { setStatus("ready"); setStatusText("Hole Wizard: pilot depth must be a positive number."); return; }

    const input = { positionsMm: body.positionsMm, indices: body.indices };
    let result: { readonly ok: true; readonly positionsMm: readonly number[]; readonly indices: readonly number[] } | { readonly ok: false; readonly message: string };
    let label: string;
    if (typeRaw === "simple") {
      result = meshHole(input, { diameterMm: spec.clearanceDiameterMm, depthMm: pilotDepth, axis: "z" });
      label = `${fastenerRaw} clearance hole Ø ${spec.clearanceDiameterMm.toFixed(2)} mm`;
    } else if (typeRaw === "counterbore") {
      result = meshCounterbore(input, { pilotDiameterMm: spec.clearanceDiameterMm, pilotDepthMm: pilotDepth, headDiameterMm: spec.counterboreDiameterMm, headDepthMm: spec.counterboreDepthMm, axis: "z" });
      label = `${fastenerRaw} counterbore (pilot Ø ${spec.clearanceDiameterMm}, head Ø ${spec.counterboreDiameterMm} × ${spec.counterboreDepthMm} mm)`;
    } else if (typeRaw === "countersink") {
      result = meshCountersink(input, { pilotDiameterMm: spec.clearanceDiameterMm, pilotDepthMm: pilotDepth, headDiameterMm: spec.countersinkDiameterMm, headAngleDeg: 90, axis: "z" });
      label = `${fastenerRaw} countersink (pilot Ø ${spec.clearanceDiameterMm}, head Ø ${spec.countersinkDiameterMm} @ 90°)`;
    } else {
      result = meshTappedHole(input, { nominalDiameterMm: spec.nominalDiameterMm, depthMm: pilotDepth, axis: "z" });
      label = `${fastenerRaw} tapped hole (tap-drill Ø ${(spec.nominalDiameterMm * 0.85).toFixed(2)} mm)`;
    }
    if (!result.ok) { setStatus("ready"); setStatusText(`Hole Wizard failed: ${result.message}`); return; }
    const { feature: _feature, brep: _brep, ...keep } = body;
    void _feature; void _brep;
    const nextBody: GeneralSolidBody = { ...keep, positionsMm: Array.from(result.positionsMm), indices: Array.from(result.indices) };
    const modifier = typeRaw === "simple" ? "hole" : typeRaw === "counterbore" ? "counterbore" : typeRaw === "countersink" ? "countersink" : "tapped-hole";
    if (!applyProjectOperation({ kind: "modify-general-body", targetBodyId: body.id, modifier, label, body: nextBody })) { setStatus("ready"); setStatusText("The project rejected the Hole Wizard result."); return; }
    setSelectedId(body.id);
    setStatusText(`Applied ${label} to ${body.name}.`);
  };

  const handleAddConstructionPlane = (mode: "offset" | "angle" | "three-points" | "midplane" | "tangent-to-cylinder" | "perpendicular-to-axis" | ConstructionPlaneMode): void => {
    if (mode === "through-two-edges" || mode === "along-path") { setConstructionDialog(mode); return; }
    const current = projectRef.current;
    const existing = current.part.construction ?? [];
    const ordinal = existing.length + 1;
    const ask = (label: string, defaultValue: string): string | null => typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue);
    const parseNumber = (raw: string | null): number | undefined => raw === null ? undefined : (Number.isFinite(Number.parseFloat(raw)) ? Number.parseFloat(raw) : undefined);
    let definition: import("../../../packages/workbench-core/src/index.js").ConstructionPlaneDefinition | undefined;
    let labelText: string;
    if (mode === "offset") {
      const base = (ask("Base plane (xy, xz, yz):", "xy") ?? "").trim().toLowerCase();
      if (!["xy", "xz", "yz"].includes(base)) { setStatus("ready"); setStatusText("Offset Plane: enter xy, xz or yz as the base plane."); return; }
      const offset = parseNumber(ask("Offset distance along the plane normal (mm):", "10"));
      if (offset === undefined || offset === 0) { setStatus("ready"); setStatusText("Offset Plane: enter a non-zero offset in millimetres."); return; }
      definition = { kind: "offset", basePlane: `datum:${base}` as "datum:xy" | "datum:xz" | "datum:yz", offsetMm: offset };
      labelText = `Offset ${offset} mm from ${base.toUpperCase()}`;
    } else if (mode === "angle") {
      const base = (ask("Base plane (xy, xz, yz):", "xy") ?? "").trim().toLowerCase();
      if (!["xy", "xz", "yz"].includes(base)) { setStatus("ready"); setStatusText("Angle Plane: enter xy, xz or yz as the base plane."); return; }
      const axis = (ask("Rotation axis (x, y, z):", "x") ?? "").trim().toLowerCase();
      if (!["x", "y", "z"].includes(axis)) { setStatus("ready"); setStatusText("Angle Plane: enter x, y or z as the rotation axis."); return; }
      const angle = parseNumber(ask("Rotation angle (degrees):", "30"));
      if (angle === undefined || angle === 0) { setStatus("ready"); setStatusText("Angle Plane: enter a non-zero angle in degrees."); return; }
      definition = { kind: "angle", basePlane: `datum:${base}` as "datum:xy" | "datum:xz" | "datum:yz", axis: axis as "x" | "y" | "z", angleDeg: angle };
      labelText = `${base.toUpperCase()} rotated ${angle}° about ${axis.toUpperCase()}`;
    } else if (mode === "three-points") {
      const parsePoint = (raw: string | null): [number, number, number] | undefined => {
        if (raw === null) return undefined;
        const parts = raw.split(/[,\s]+/).map((part) => Number.parseFloat(part.trim())).filter((value) => Number.isFinite(value));
        return parts.length === 3 ? [parts[0]!, parts[1]!, parts[2]!] : undefined;
      };
      const p0 = parsePoint(ask("Point 1 (x, y, z in mm):", "0, 0, 0"));
      if (p0 === undefined) { setStatus("ready"); setStatusText("Three-Point Plane: each point is three numbers in millimetres, separated by commas."); return; }
      const p1 = parsePoint(ask("Point 2 (x, y, z in mm):", "50, 0, 0"));
      if (p1 === undefined) { setStatus("ready"); setStatusText("Three-Point Plane: point 2 is required."); return; }
      const p2 = parsePoint(ask("Point 3 (x, y, z in mm):", "0, 50, 25"));
      if (p2 === undefined) { setStatus("ready"); setStatusText("Three-Point Plane: point 3 is required."); return; }
      definition = { kind: "three-points", points: [p0, p1, p2] };
      labelText = "Three-point plane";
    } else if (mode === "midplane") {
      const base = (ask("Base plane (xy, xz, yz):", "xy") ?? "").trim().toLowerCase();
      if (!["xy", "xz", "yz"].includes(base)) { setStatus("ready"); setStatusText("Midplane: enter xy, xz or yz as the base plane."); return; }
      const fromMm = parseNumber(ask("Start offset (mm):", "-20"));
      const toMm = parseNumber(ask("End offset (mm):", "20"));
      if (fromMm === undefined || toMm === undefined || fromMm === toMm) { setStatus("ready"); setStatusText("Midplane: enter two different offsets in millimetres."); return; }
      definition = { kind: "midplane", basePlane: `datum:${base}` as "datum:xy" | "datum:xz" | "datum:yz", fromMm, toMm };
      labelText = `Midplane ${fromMm}..${toMm} mm of ${base.toUpperCase()}`;
    } else if (mode === "perpendicular-to-axis") {
      const axes = current.part.constructionAxes ?? [];
      if (axes.length === 0) { setStatus("ready"); setStatusText("Plane perpendicular to an axis: create a construction axis first."); return; }
      const nameOrId = (ask(`Axis name or id (available: ${axes.map((axis) => axis.name).join(", ")}):`, axes[0]!.name) ?? "").trim();
      const axis = axes.find((candidate) => candidate.name === nameOrId || candidate.id === nameOrId);
      if (axis === undefined) { setStatus("ready"); setStatusText("Plane perpendicular to an axis: no axis matched that name or id."); return; }
      const rawPoint = ask("Point the plane passes through (x, y, z in mm):", "0, 0, 0");
      const parts = (rawPoint ?? "").split(/[,\s]+/).map((part) => Number.parseFloat(part.trim())).filter((value) => Number.isFinite(value));
      if (parts.length !== 3) { setStatus("ready"); setStatusText("Plane perpendicular to an axis: enter the point as three numbers in millimetres."); return; }
      definition = { kind: "perpendicular-to-axis", axisId: axis.id, point: [parts[0]!, parts[1]!, parts[2]!] };
      labelText = `Perpendicular to ${axis.name}`;
    } else {
      // tangent-to-cylinder
      const bodies = current.part.generalBodies ?? [];
      if (bodies.length === 0) { setStatus("ready"); setStatusText("Tangent plane: create a revolve or extrude body first; the tangent plane rides that body's cylinder."); return; }
      const nameOrId = (ask(`Body name or id (available: ${bodies.map((body) => body.name).join(", ")}):`, bodies[0]!.name) ?? "").trim();
      const body = bodies.find((candidate) => candidate.name === nameOrId || candidate.id === nameOrId);
      if (body === undefined) { setStatus("ready"); setStatusText("Tangent plane: no body matched that name or id."); return; }
      const angleDeg = parseNumber(ask("Angle around the body axis (degrees, 0 is along the first in-plane axis):", "0"));
      if (angleDeg === undefined) { setStatus("ready"); setStatusText("Tangent plane: enter an angle in degrees."); return; }
      definition = { kind: "tangent-to-cylinder", bodyId: body.id, angleDeg };
      labelText = `Tangent to ${body.name} at ${angleDeg}°`;
    }
    const plane = {
      id: `construction-plane:${crypto.randomUUID()}`,
      name: labelText.length > 60 ? `${labelText.slice(0, 57)}…` : labelText,
      visible: true,
      definition
    };
    if (!applyProjectOperation({ kind: "add-construction-plane", plane })) { setStatus("ready"); setStatusText(`The project rejected ${labelText}.`); return; }
    setSelectedId(plane.id);
    setStatusText(`Created ${plane.name} (plane ${ordinal}).`);
  };

  /** Waits for a click on a straight edge of a solid and records it for the plane dialog; the dialog steps aside meanwhile. */
  const pickEdgeForConstructionPlane = async (): ReturnType<React.ComponentProps<typeof ConstructionPlaneDialog>["onPickEdge"]> => {
    const bodies = (projectRef.current.part.generalBodies ?? []).filter((body) => body.visible);
    const guides: ViewportGuideSegment[] = [];
    for (const body of bodies) {
      const edges = pickableEdges({ positionsMm: body.positionsMm, indices: body.indices });
      if (typeof edges !== "string") for (const edge of edges) guides.push([edge.a, edge.b]);
    }
    setConstructionPicking(true);
    const picked = await requestViewportPick("Plane through two edges: click a straight edge of a solid (the edges are outlined)", guides, null, "edge");
    setConstructionPicking(false);
    if (picked === null) return { ok: false, message: "No edge was picked." };
    const edgeTarget = picked.edgeTarget;
    if (edgeTarget === undefined || edgeTarget.kind !== "edge") return { ok: false, message: "No edge was under the pointer. Click on an edge of a solid (it lights up when the pointer is close enough)." };
    const body = bodies.find((candidate) => candidate.id === edgeTarget.bodyId);
    if (body === undefined) return { ok: false, message: "That edge does not belong to a solid body of this design. Click an edge of a solid." };
    return straightEdgeFromTarget(body, edgeTarget);
  };

  const confirmConstructionPlane = (name: string, definition: import("../../../packages/workbench-core/src/index.js").ConstructionPlaneDefinition): void => {
    const plane = { id: `construction-plane:${crypto.randomUUID()}`, name, visible: true, definition };
    setConstructionDialog(null);
    if (!applyProjectOperation({ kind: "add-construction-plane", plane })) { setStatus("ready"); setStatusText(`The project rejected ${name}.`); return; }
    setSelectedId(plane.id);
    setStatusText(`Created ${name}. Start a sketch on it from the sketch plane dialog.`);
  };

  /** Shape binder (a whole solid), face binder or edge binder (a click): a reference that follows its solid through a rebuild. */
  const handleAddConstructionBinder = async (kind: "body" | "face" | "edge"): Promise<void> => {
    const bodies = projectRef.current.part.generalBodies ?? [];
    if (bodies.length === 0) { setStatus("ready"); setStatusText("A binder points at a solid. Create a solid first."); return; }
    let body: GeneralSolidBody | undefined = bodies.find((candidate) => candidate.id === selectedId);
    let pointMm: Vec3 | undefined;
    let edgeBinderTarget: { readonly kind: "edge"; readonly bodyId: string; readonly a: Vec3; readonly b: Vec3 } | undefined;
    let edgeBinderMessage: string | undefined;
    if (kind === "body") {
      body = body ?? (bodies.length === 1 ? bodies[0] : undefined);
      if (body === undefined) { setStatus("ready"); setStatusText("Shape binder: select a solid first."); return; }
    } else {
      const guides: ViewportGuideSegment[] = [];
      if (kind === "edge") {
        for (const candidate of bodies.filter((entry) => entry.visible)) {
          const edges = pickableEdges({ positionsMm: candidate.positionsMm, indices: candidate.indices });
          if (typeof edges !== "string") for (const edge of edges) guides.push([edge.a, edge.b]);
        }
      }
      const picked = await requestViewportPick(kind === "face" ? "Face binder: click the face to follow" : "Edge binder: click a sharp edge to follow", guides, null, kind === "edge" ? "edge" : null);
      if (picked === null) return;
      const edgeHit = kind === "edge" && picked.edgeTarget !== undefined && picked.edgeTarget.kind === "edge" ? picked.edgeTarget : undefined;
      if (kind === "edge" && edgeHit === undefined) { setStatus("ready"); setStatusText("Edge binder: no edge was under the pointer. Click on a sharp edge (it lights up when the pointer is close enough)."); return; }
      body = bodies.find((candidate) => candidate.id === (edgeHit?.bodyId ?? picked.semanticId));
      if (body === undefined) { setStatus("ready"); setStatusText("The click did not land on a solid body."); return; }
      pointMm = picked.pointMm;
      if (edgeHit !== undefined) {
        const straight = straightEdgeFromTarget(body, edgeHit);
        if (!straight.ok) { setStatus("ready"); setStatusText(`Edge binder: ${straight.message}`); return; }
        edgeBinderTarget = { kind: "edge" as const, bodyId: body.id, a: straight.value.a, b: straight.value.b };
        edgeBinderMessage = straight.message;
      }
    }
    const target = edgeBinderTarget !== undefined ? { ok: true as const, value: edgeBinderTarget, message: edgeBinderMessage ?? "an edge" } : binderTargetFromPick(body, kind, pointMm);
    if (!target.ok) { setStatus("ready"); setStatusText(`${kind === "body" ? "Shape" : kind === "face" ? "Face" : "Edge"} binder: ${target.message}`); return; }
    const ordinal = (projectRef.current.part.constructionBinders?.length ?? 0) + 1;
    const binder = { id: `binder:${crypto.randomUUID()}`, name: `${kind === "body" ? "Shape" : kind === "face" ? "Face" : "Edge"} binder ${ordinal} · ${body.name}`.slice(0, 120), visible: true, target: target.value };
    if (!applyProjectOperation({ kind: "add-construction-binder", binder })) return;
    setSelectedId(binder.id);
    setStatusText(`${binder.name} follows ${target.message}. It re-resolves when ${body.name} is rebuilt.`);
  };

  /** Hide, show, delete or sketch on a selected plane or binder. */
  const handleConstructionReference = (id: string, action: "toggle" | "delete" | "sketch"): void => {
    const isBinder = id.startsWith("binder:");
    if (action === "toggle") { applyProjectOperation(isBinder ? { kind: "toggle-construction-binder-visibility", binderId: id } : { kind: "toggle-construction-plane-visibility", planeId: id }); return; }
    if (action === "delete") {
      // A plane that is a timeline step is deleted as one: what is built on it (sketches placed on it, axes and points made from it) is named first.
      const step = isBinder ? undefined : referenceStepOf(designOf(projectRef.current), id);
      if (step !== undefined) { requestStepDelete(step); return; }
      if (applyProjectOperation(isBinder ? { kind: "delete-construction-binder", binderId: id } : { kind: "delete-construction-plane", planeId: id })) setSelectedId(null);
      return;
    }
    // Sketch on it: the reference's current frame becomes the new sketch's plane (a snapshot, like a three-point plane).
    const part = projectRef.current.part;
    const bodies = part.generalBodies ?? [];
    let frame: SketchPlaneFrame | undefined;
    if (isBinder) {
      const binder = (part.constructionBinders ?? []).find((candidate) => candidate.id === id);
      const resolved = binder === undefined ? undefined : resolveBinder(binder, bodies);
      frame = resolved === undefined || "error" in resolved ? undefined : planeFrameOfFace(resolved);
    } else {
      frame = planeSketchFrame(projectRef.current, id);
    }
    if (frame === undefined) { setStatus("ready"); setStatusText("A sketch needs a flat, resolvable plane or face; this reference is not one right now."); return; }
    const sketchFrame = frame;
    void (async () => {
      lastSketchCommitRef.current = undefined;
      await commitWorkingSketch([{ kind: "new-design-sketch", plane: "datum:xy", frame: sketchFrame, ...(isBinder ? {} : { planeRef: id }) }]);
      const outcome = lastSketchCommit();
      if (outcome === undefined || outcome.failed.length > 0) return;
      if (projectRef.current.activeWorkspace !== "sketch") switchWorkspace("sketch");
      setStatus("ready");
      setStatusText(isBinder ? "New sketch on the selected face. It keeps the face as it is now; later changes to the binder do not move it." : "New sketch on the selected plane. It follows the plane: edit the plane's step and the sketch, and what is built on it, move with it.");
    })();
  };

  const handleAddConstructionAxis = (mode: "two-points" | "point-and-direction" | "plane-intersection" | "perpendicular-to-plane" | "cylinder-axis"): void => {
    const current = projectRef.current;
    const existing = current.part.constructionAxes ?? [];
    const ordinal = existing.length + 1;
    const ask = (label: string, defaultValue: string): string | null => typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue);
    const parsePoint = (raw: string | null): [number, number, number] | undefined => {
      if (raw === null) return undefined;
      const parts = raw.split(/[,\s]+/).map((part) => Number.parseFloat(part.trim())).filter((value) => Number.isFinite(value));
      return parts.length === 3 ? [parts[0]!, parts[1]!, parts[2]!] : undefined;
    };
    let definition: import("../../../packages/workbench-core/src/index.js").ConstructionAxisDefinition | undefined;
    let labelText: string;
    if (mode === "two-points") {
      const a = parsePoint(ask("Axis start point (x, y, z in mm):", "0, 0, 0"));
      const b = parsePoint(ask("Axis end point (x, y, z in mm):", "50, 0, 0"));
      if (a === undefined || b === undefined) { setStatus("ready"); setStatusText("Two-point axis: each point is three numbers in millimetres, separated by commas."); return; }
      if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]) { setStatus("ready"); setStatusText("Two-point axis: the two points must not coincide."); return; }
      definition = { kind: "two-points", a, b };
      labelText = "Axis through two points";
    } else if (mode === "point-and-direction") {
      const origin = parsePoint(ask("Axis origin (x, y, z in mm):", "0, 0, 0"));
      const direction = parsePoint(ask("Axis direction vector (x, y, z):", "0, 0, 1"));
      if (origin === undefined || direction === undefined) { setStatus("ready"); setStatusText("Point-and-direction axis: enter three numbers for origin and three for direction."); return; }
      if (Math.hypot(direction[0], direction[1], direction[2]) < 1e-6) { setStatus("ready"); setStatusText("Point-and-direction axis: the direction must not be zero."); return; }
      definition = { kind: "point-and-direction", origin, direction };
      labelText = "Axis along a direction";
    } else if (mode === "plane-intersection") {
      const a = (ask("First plane (xy, xz, yz):", "xy") ?? "").trim().toLowerCase();
      const b = (ask("Second plane (xy, xz, yz):", "xz") ?? "").trim().toLowerCase();
      if (!["xy", "xz", "yz"].includes(a) || !["xy", "xz", "yz"].includes(b) || a === b) { setStatus("ready"); setStatusText("Plane-intersection axis: enter two different primary planes (xy, xz, yz)."); return; }
      definition = { kind: "plane-intersection", planeA: `datum:${a}` as "datum:xy" | "datum:xz" | "datum:yz", planeB: `datum:${b}` as "datum:xy" | "datum:xz" | "datum:yz" };
      labelText = `Axis ${a.toUpperCase()} ∩ ${b.toUpperCase()}`;
    } else if (mode === "perpendicular-to-plane") {
      const plane = (ask("Base plane (xy, xz, yz):", "xy") ?? "").trim().toLowerCase();
      if (!["xy", "xz", "yz"].includes(plane)) { setStatus("ready"); setStatusText("Perpendicular axis: enter xy, xz or yz as the base plane."); return; }
      const point = parsePoint(ask("Pass-through point (x, y, z in mm):", "0, 0, 0"));
      if (point === undefined) { setStatus("ready"); setStatusText("Perpendicular axis: enter three numbers for the point in millimetres."); return; }
      definition = { kind: "perpendicular-to-plane", plane: `datum:${plane}` as "datum:xy" | "datum:xz" | "datum:yz", point };
      labelText = `Axis perpendicular to ${plane.toUpperCase()}`;
    } else {
      // cylinder-axis: ask for a body name match (any general body counts in this slice).
      const bodies = current.part.generalBodies ?? [];
      if (bodies.length === 0) { setStatus("ready"); setStatusText("Cylinder axis: create a revolve or extrude body first; this mode donates that body's axis."); return; }
      const nameOrId = (ask(`Body name or id (available: ${bodies.map((body) => body.name).join(", ")}):`, bodies[0]!.name) ?? "").trim();
      const body = bodies.find((candidate) => candidate.name === nameOrId || candidate.id === nameOrId);
      if (body === undefined) { setStatus("ready"); setStatusText("Cylinder axis: no body matched that name or id."); return; }
      definition = { kind: "cylinder-axis", bodyId: body.id };
      labelText = `Axis of ${body.name}`;
    }
    const axis = {
      id: `construction-axis:${crypto.randomUUID()}`,
      name: labelText.length > 60 ? `${labelText.slice(0, 57)}…` : labelText,
      visible: true,
      definition
    };
    if (!applyProjectOperation({ kind: "add-construction-axis", axis })) { setStatus("ready"); setStatusText(`The project rejected ${labelText}.`); return; }
    setSelectedId(axis.id);
    setStatusText(`Created ${axis.name} (axis ${ordinal}).`);
  };

  const handleAddConstructionPoint = (mode: "xyz" | "midpoint" | "axis-plane-intersection"): void => {
    const current = projectRef.current;
    const existing = current.part.constructionPoints ?? [];
    const ordinal = existing.length + 1;
    const ask = (label: string, defaultValue: string): string | null => typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue);
    const parsePoint = (raw: string | null): [number, number, number] | undefined => {
      if (raw === null) return undefined;
      const parts = raw.split(/[,\s]+/).map((part) => Number.parseFloat(part.trim())).filter((value) => Number.isFinite(value));
      return parts.length === 3 ? [parts[0]!, parts[1]!, parts[2]!] : undefined;
    };
    let definition: import("../../../packages/workbench-core/src/index.js").ConstructionPointDefinition | undefined;
    let labelText: string;
    if (mode === "xyz") {
      const position = parsePoint(ask("Point (x, y, z in mm):", "0, 0, 0"));
      if (position === undefined) { setStatus("ready"); setStatusText("XYZ point: enter three numbers in millimetres."); return; }
      definition = { kind: "xyz", position };
      labelText = `Point (${position.map((value) => value.toFixed(1)).join(", ")} mm)`;
    } else if (mode === "midpoint") {
      const a = parsePoint(ask("First point (x, y, z in mm):", "0, 0, 0"));
      const b = parsePoint(ask("Second point (x, y, z in mm):", "50, 0, 0"));
      if (a === undefined || b === undefined) { setStatus("ready"); setStatusText("Midpoint: enter three numbers for each point in millimetres."); return; }
      definition = { kind: "midpoint", a, b };
      labelText = "Midpoint of two points";
    } else {
      const axes = current.part.constructionAxes ?? [];
      if (axes.length === 0) { setStatus("ready"); setStatusText("Axis ∩ plane point: create a construction axis first."); return; }
      const nameOrId = (ask(`Axis name or id (available: ${axes.map((axis) => axis.name).join(", ")}):`, axes[0]!.name) ?? "").trim();
      const axis = axes.find((candidate) => candidate.name === nameOrId || candidate.id === nameOrId);
      if (axis === undefined) { setStatus("ready"); setStatusText("Axis ∩ plane point: no axis matched that name or id."); return; }
      const plane = (ask("Plane (xy, xz, yz):", "xy") ?? "").trim().toLowerCase();
      if (!["xy", "xz", "yz"].includes(plane)) { setStatus("ready"); setStatusText("Axis ∩ plane point: enter xy, xz or yz as the plane."); return; }
      definition = { kind: "axis-plane-intersection", axisId: axis.id, plane: `datum:${plane}` as "datum:xy" | "datum:xz" | "datum:yz" };
      labelText = `${axis.name} ∩ ${plane.toUpperCase()}`;
    }
    const point = {
      id: `construction-point:${crypto.randomUUID()}`,
      name: labelText.length > 60 ? `${labelText.slice(0, 57)}…` : labelText,
      visible: true,
      definition
    };
    if (!applyProjectOperation({ kind: "add-construction-point", point })) { setStatus("ready"); setStatusText(`The project rejected ${labelText}.`); return; }
    setSelectedId(point.id);
    setStatusText(`Created ${point.name} (point ${ordinal}).`);
  };

  /**
   * Waits for the user to click the model: the viewport switches to its pick mode, optional guide lines show what can be picked,
   * and the promise resolves with the clicked point (and face) or null when the user presses Escape or starts another pick.
   */
  const requestViewportPick = (instruction: string, guides: readonly ViewportGuideSegment[] = [], activeGuide: number | null = null, intent: "edge" | "vertex" | null = null): Promise<ViewportMeasurePoint | null> => new Promise((resolve) => {
    pickRef.current?.(null);
    const viewport = viewportRef.current;
    if (viewport === undefined) { resolve(null); return; }
    viewport.setGuideSegments(guides, activeGuide);
    viewport.setNavigationMode("measure");
    viewport.setPickIntent(intent);
    setStatus("ready");
    setStatusText(`${instruction} (Esc cancels)`);
    pickRef.current = (point) => {
      pickRef.current = null;
      viewport.setGuideSegments([]);
      viewport.setPickIntent(null);
      viewport.setNavigationMode("select");
      resolve(point);
    };
  });

  /**
   * Surface workspace mesh-surface and SubD actions: asks for what they need, builds the plan with the surface planners and applies all
   * of its operations as one undo step. Curves come from the timeline's sketches; nothing here has been exercised in the browser.
   */
  const handleSurfaceAction = (action: SurfaceAction): void => {
    const before = projectRef.current;
    const result = runSurfaceAction(action, { project: before, selectedId, ask: (label, defaultValue) => (typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue)) });
    if ("cancelled" in result) return;
    if (!result.ok) { setStatus("ready"); setStatusText(result.message); return; }
    let next = before;
    for (const intent of result.operations) {
      const applied = applyWorkbenchOperation(next, { ...intent, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: next.revision } as WorkbenchOperation);
      if (!applied.ok) {
        const problem = applied.diagnostics[0];
        setDiagnostic(problem === undefined ? undefined : { code: problem.code, message: problem.message, recovery: problem.recovery });
        setStatus("error");
        setStatusText(problem?.message ?? "The surface operation was rejected.");
        return;
      }
      next = applied.value.project;
    }
    pushProject(next);
    setSelectedId(result.bodyId);
    setDiagnostic(undefined);
    setStatus("ready");
    setStatusText(result.summary);
  };

  const handleEdgeFlange = async (): Promise<void> => {
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    const pickedBody = explicitBody(bodies, selectedId, "Edge flange");
    if (!pickedBody.ok) { setStatus("ready"); setStatusText(bodies.length === 0 ? "Edge flange: create or select a plate first (a Sheet metal base plate or any extruded profile)." : pickedBody.message); return; }
    const body = pickedBody.value;
    const history = designOf(current);
    const base = baseFeatureOf(history, body.id);
    const sketchFeature = base === undefined ? undefined : history.features.find((candidate) => candidate.id === base.sketchFeatureId && candidate.kind === "sketch");
    if (base === undefined || sketchFeature?.kind !== "sketch") { setStatus("ready"); setStatusText("Edge flange: this body is not in the timeline, so a flange cannot be recorded."); return; }
    const rebuilt = await rebuildSolidFeature(base, sketchFeature, body.color, sketchLookupOf(designOf(projectRef.current)));
    if (!rebuilt.ok) { setStatus("error"); setStatusText(`Edge flange: ${rebuilt.message}`); return; }
    const frame = sheetFrameOf(rebuilt.body, sketchNormal(sketchFeature));
    if (frame === undefined || frame.edges.length === 0) { setStatus("ready"); setStatusText("Edge flange: this body has no flat top face with straight edges to bend from."); return; }
    const ask = (label: string, defaultValue: string): string | null => typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue);
    const guides: ViewportGuideSegment[] = frame.edges.map((edge) => [edge.startMm, edge.endMm]);
    const picked = await requestViewportPick(`Edge flange: click near the plate edge to bend the flange from (${frame.edges.length} edges, ${frame.thicknessMm.toFixed(2)} mm sheet)`, guides);
    if (picked === null) return;
    const nearest = nearestFrameEdge(frame, picked.pointMm);
    if (nearest === undefined) { setStatus("ready"); setStatusText("Edge flange: this plate has no straight edge to pick."); return; }
    const edgeIndex = nearest.index;
    viewportRef.current?.setGuideSegments(guides, edgeIndex);
    window.setTimeout(() => viewportRef.current?.setGuideSegments([]), 1500);
    setStatusText(`Edge flange: using edge ${edgeIndex} (${frame.edges[edgeIndex]!.lengthMm.toFixed(1)} mm long, ${nearest.distanceMm.toFixed(1)} mm from your click).`);
    const radius = Number.parseFloat(ask("Inner bend radius (mm):", String(frame.thicknessMm)) ?? "");
    const length = Number.parseFloat(ask("Flange length after the bend (mm):", "20") ?? "");
    const angle = Number.parseFloat(ask("Bend angle (degrees, 1 to 180):", "90") ?? "");
    if (![radius, length, angle].every(Number.isFinite) || radius < 0 || length <= 0 || angle <= 0 || angle > 180) { setStatus("ready"); setStatusText("Edge flange: enter a bend radius of 0 or more, a flange length above 0 and an angle up to 180°."); return; }
    const liveFlangeEdges = history.features.filter((candidate) => candidate.kind === "sheet-edge-flange" && candidate.bodyId === body.id && isFeatureActive(history, candidate.id)).flatMap((candidate) => flangeEdgesOf(candidate as DesignSolidFeature));
    const meetsNeighbour = sharedFlangeEnds(frame, edgeIndex, liveFlangeEdges);
    const needsRelief = meetsNeighbour.start || meetsNeighbour.end;
    const relief = needsRelief ? Number.parseFloat(ask(`Edge ${edgeIndex} meets another flange at a corner. Corner relief size (mm, 0 for none):`, frame.thicknessMm.toFixed(2)) ?? "") : 0;
    if (!Number.isFinite(relief) || relief < 0) { setStatus("ready"); setStatusText("Edge flange: enter a corner relief of 0 or more."); return; }
    const shapeRaw = relief > 0 ? (ask("Corner relief shape (straight gap, square notch, round notch, tear):", "square") ?? "").trim().toLowerCase() : "straight";
    if (!["straight", "square", "round", "tear"].includes(shapeRaw)) { setStatus("ready"); setStatusText("Edge flange: enter straight, square, round or tear for the corner relief."); return; }
    const feature: DesignSolidFeature = {
      id: `feature:sheet-edge-flange-${crypto.randomUUID()}`,
      name: `Edge flange ${edgeIndex} (${angle.toFixed(0)}°, ${length.toFixed(0)} mm)`,
      kind: "sheet-edge-flange", suppressed: false,
      sketchFeatureId: base.sketchFeatureId, profileIds: [],
      valueMm: Math.max(0.01, length), bodyId: body.id, operation: "direct-edit",
      flangeEdgeIndex: edgeIndex, sheetBendRadiusMm: radius, flangeLengthMm: length, flangeAngleDeg: angle,
      ...(relief > 0 ? { flangeReliefMm: relief } : {}),
      ...(relief > 0 && shapeRaw !== "straight" ? { flangeReliefShape: shapeRaw as "square" | "round" | "tear" } : {})
    };
    void commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id).then((ok) => { if (ok) setSelectedId(body.id); });
  };

  /** Miter flange, jog, lofted bend and the bend table: the commands live in sheet-metal-commands.ts. */
  const handleSheetMetal = (command: SheetMetalCommand): void => {
    const current = projectRef.current;
    void runSheetMetalCommand(command, {
      project: current,
      selectedId,
      ask: (label, defaultValue) => (typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue)),
      pick: (instruction, guides) => requestViewportPick(instruction, guides),
      highlight: (guides, active) => { viewportRef.current?.setGuideSegments(guides, active); window.setTimeout(() => viewportRef.current?.setGuideSegments([]), 1500); },
      commit: (feature, body) => commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id).then((ok) => { if (ok) setSelectedId(feature.bodyId); return ok; }),
      commitUpdate: (feature, body) => commitWithReplay({ kind: "update-design-solid", feature, body }, feature.id),
      say: (text, tone) => { setStatus(tone === "error" ? "error" : "ready"); setStatusText(text); },
      download: (text, fileName, mime) => downloadBlob(new Blob([text], { type: mime }), fileName),
      openBendTable: (bodyId) => setBendTableBodyId(bodyId)
    });
  };

  /** Frames from a sketch path or a 3D path, the cut list and the profile library: the commands live in weldment-commands.ts. */
  const handleWeldment = (command: WeldmentCommand): void => {
    void runWeldmentCommand(command, {
      project: projectRef.current,
      selectedId,
      ask: (label, defaultValue) => (typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue)),
      commit: (feature, body) => commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id).then((ok) => { if (ok) setSelectedId(feature.bodyId); return ok; }),
      say: (text, tone) => { setStatus(tone === "error" ? "error" : "ready"); setStatusText(text); },
      download: (text, fileName, mime) => downloadBlob(new Blob([text], { type: mime }), fileName)
    });
  };

  /** Stores the edited bend table on the step that made the body (or clears it) and replays the timeline. */
  const applyBendTable = async (table: SheetBendTable | undefined): Promise<void> => {
    if (bendTableBodyId === undefined) return;
    const update = bendTableUpdate(projectRef.current, bendTableBodyId, table);
    if (!update.ok) { setStatus("error"); setStatusText(update.message); return; }
    if (await commitWithReplay({ kind: "update-design-solid", feature: update.feature, body: update.body }, update.feature.id)) {
      setBendTableBodyId(undefined);
      setStatusText(table === undefined ? "Cleared the bend table; bends use the default K-factor." : `Stored a bend table with ${table.rows.length} row${table.rows.length === 1 ? "" : "s"}. Flat patterns now read their K-factors from it.`);
    }
  };

  const handleFlatPattern = async (format: "svg" | "dxf"): Promise<void> => {
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    const pickedBody = explicitBody(bodies, selectedId, "Flat pattern");
    if (!pickedBody.ok) { setStatus("ready"); setStatusText(bodies.length === 0 ? "Flat pattern: select a sheet-metal body first." : pickedBody.message); return; }
    const body = pickedBody.value;
    setStatus("working");
    const outcome = await flatPatternForBody(current, body.id);
    if (!outcome.ok) { setStatus("ready"); setStatusText(`Flat pattern: ${outcome.message}`); return; }
    // The blank carries the bend notes and, when the user gives one, the grain direction; the material rule stored on the body as
    // its bend table supplies the advisory that goes beside the grain arrow.
    const askGrain = (label: string, defaultValue: string): string | null => (typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue));
    const grainAnswer = (askGrain("Grain (rolling) direction across the blank, in degrees. Leave blank for none:", "0") ?? "").trim();
    const grainDeg = grainAnswer === "" ? undefined : Number.parseFloat(grainAnswer);
    if (grainDeg !== undefined && (!Number.isFinite(grainDeg) || Math.abs(grainDeg) > 360)) { setStatus("ready"); setStatusText("Flat pattern: the grain direction must be an angle between -360° and 360°, or blank for none."); return; }
    const base = baseFeatureOf(designOf(current), body.id);
    const rule = SHEET_MATERIAL_RULES.find((candidate) => candidate.name === base?.sheetBendTable?.name);
    const annotated: AnnotatedFlatLayout = {
      ...outcome.layout, bends: outcome.bendAnnotations, thicknessMm: outcome.thicknessMm,
      ...(base?.sheetBendTable?.name === undefined ? {} : { materialName: base.sheetBendTable.name }),
      ...(grainDeg === undefined ? {} : { grain: { angleDeg: grainDeg, ...(rule === undefined ? {} : { advisory: rule.grainAdvisory }) } })
    };
    const text = format === "svg" ? annotatedFlatSvg(annotated) : annotatedFlatDxf(annotated);
    downloadBlob(new Blob([text], { type: format === "svg" ? "image/svg+xml" : "application/dxf" }), exportFileName(current.name, `${body.name}-flat-pattern`, format));
    setStatus("ready");
    const layers = format === "dxf" ? ` Layers: OUTLINE, BEND, BEND_NOTE${grainDeg === undefined ? "" : ", GRAIN"}.` : "";
    setStatusText(`Exported the flat pattern of ${body.name} as ${format.toUpperCase()}: ${outcome.summary}, ${outcome.bendAnnotations.length} bend line${outcome.bendAnnotations.length === 1 ? "" : "s"} noted with their angle, direction and radius.${layers}${outcome.notes.length === 0 ? "" : ` Note: ${outcome.notes.join(" ")}`}`);
  };

  const handleIndent = (): void => {
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    const pickedBody = explicitBody(bodies, selectedId, "Indent");
    if (!pickedBody.ok) { setStatus("ready"); setStatusText(bodies.length === 0 ? "Indent: select the solid to indent first." : pickedBody.message); return; }
    const body = pickedBody.value;
    const tools = bodies.filter((candidate) => candidate.id !== body.id);
    if (tools.length === 0) { setStatus("ready"); setStatusText("Indent: make a second solid to use as the tool, positioned where it should press into the first."); return; }
    const history = designOf(current);
    const base = baseFeatureOf(history, body.id);
    if (base === undefined) { setStatus("ready"); setStatusText("Indent: this body is not in the timeline, so an indent cannot be recorded."); return; }
    const raw = typeof window === "undefined" ? tools[0]!.name : window.prompt(`Tool solid to press into ${body.name} (available: ${tools.map((tool) => tool.name).join(", ")}):`, tools[0]!.name);
    if (raw === null) return;
    const tool = tools.find((candidate) => candidate.name === raw.trim() || candidate.id === raw.trim());
    if (tool === undefined) { setStatus("ready"); setStatusText("Indent: no solid matched that name."); return; }
    const feature: DesignSolidFeature = {
      id: `feature:indent-${crypto.randomUUID()}`, name: `Indent ${body.name} with ${tool.name}`, kind: "indent", suppressed: false,
      sketchFeatureId: base.sketchFeatureId, profileIds: [], valueMm: 1, bodyId: body.id, indentToolBodyId: tool.id
    };
    void commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id).then((ok) => { if (ok) setSelectedId(body.id); });
  };

  const handleDirectEdit = async (mode: "move-body" | "scale-body" | "move-face" | "offset-face" | "emboss"): Promise<void> => {
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    const niceName = mode === "move-body" ? "Move body" : mode === "scale-body" ? "Scale body" : mode === "move-face" ? "Move face" : mode === "emboss" ? "Emboss" : "Offset face";
    const pickedBody = explicitBody(bodies, selectedId, niceName);
    if (!pickedBody.ok) { setStatus("ready"); setStatusText(bodies.length === 0 ? `${niceName}: create or select a solid body first.` : pickedBody.message); return; }
    const body = pickedBody.value;
    const history = designOf(current);
    const base = baseFeatureOf(history, body.id);
    if (base === undefined) { setStatus("ready"); setStatusText(`${niceName}: this body is not in the timeline, so a direct edit cannot be recorded.`); return; }
    const ask = (label: string, defaultValue: string): string | null => typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue);
    if (mode === "move-face" || mode === "offset-face" || mode === "emboss") {
      const roles = body.brep?.faces.map((face) => face.role) ?? [];
      if (roles.length === 0) { setStatus("ready"); setStatusText(`${niceName}: this body has no named faces to target. Rebuild it through the extrude kernel first.`); return; }
      const picked = await requestViewportPick(`${niceName}: click the face of ${body.name} to change`);
      if (picked === null) return;
      const pickedFace = picked.semanticId === body.id && picked.faceIndex !== null && picked.faceIndex !== undefined ? body.brep?.faces[picked.faceIndex] : undefined;
      if (pickedFace === undefined || picked.faceIndex === null || picked.faceIndex === undefined) { setStatus("ready"); setStatusText(`${niceName}: click one of the named faces of ${body.name}.`); return; }
      const role = pickedFace.role;
      setSelectedFace({ bodyId: body.id, faceIndex: picked.faceIndex });
      setStatusText(`${niceName}: using face ${role}.`);
      if (mode === "move-face") {
        const raw = ask("Face translation (dx, dy, dz in mm):", "0, 0, 5");
        if (raw === null) return;
        const parts = raw.split(/[,\s]+/).map((part) => Number.parseFloat(part.trim())).filter((value) => Number.isFinite(value));
        if (parts.length !== 3) { setStatus("ready"); setStatusText("Move face: enter three numbers in millimetres."); return; }
        const delta: [number, number, number] = [parts[0]!, parts[1]!, parts[2]!];
        if (delta[0] === 0 && delta[1] === 0 && delta[2] === 0) { setStatus("ready"); setStatusText("Move face: delta is zero."); return; }
        const feature: DesignSolidFeature = {
          id: `feature:move-face-${crypto.randomUUID()}`,
          name: `Move face ${role} (${delta.map((value) => value.toFixed(1)).join(", ")} mm)`,
          kind: "move-face", suppressed: false,
          sketchFeatureId: base.sketchFeatureId, profileIds: [],
          valueMm: Math.max(0.01, Math.hypot(delta[0], delta[1], delta[2])),
          bodyId: body.id, operation: "direct-edit",
          targetFaceRole: role, moveFaceDeltaMm: delta
        };
        void commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id).then((ok) => { if (ok) setSelectedId(body.id); });
        return;
      }
      if (mode === "emboss") {
        const heightRaw = ask("Emboss height (mm; negative presses the face in):", "1");
        if (heightRaw === null) return;
        const height = Number.parseFloat(heightRaw);
        if (!Number.isFinite(height) || height === 0) { setStatus("ready"); setStatusText("Emboss: enter a non-zero height in millimetres."); return; }
        const embossed: DesignSolidFeature = {
          id: `feature:emboss-${crypto.randomUUID()}`, name: `Emboss ${role} ${height.toFixed(2)} mm`, kind: "emboss", suppressed: false,
          sketchFeatureId: base.sketchFeatureId, profileIds: [], valueMm: Math.max(0.01, Math.abs(height)),
          bodyId: body.id, operation: "direct-edit", targetFaceRole: role, embossHeightMm: height
        };
        void commitWithReplay({ kind: "add-design-solid", feature: embossed, body }, embossed.id).then((ok) => { if (ok) setSelectedId(body.id); });
        return;
      }
      // offset-face
      const offsetRaw = ask("Face offset along its normal (mm, signed):", "2");
      if (offsetRaw === null) return;
      const offset = Number.parseFloat(offsetRaw);
      if (!Number.isFinite(offset) || offset === 0) { setStatus("ready"); setStatusText("Offset face: enter a non-zero distance in millimetres."); return; }
      const feature: DesignSolidFeature = {
        id: `feature:offset-face-${crypto.randomUUID()}`,
        name: `Offset face ${role} ${offset.toFixed(2)} mm`,
        kind: "offset-face", suppressed: false,
        sketchFeatureId: base.sketchFeatureId, profileIds: [],
        valueMm: Math.max(0.01, Math.abs(offset)),
        bodyId: body.id, operation: "direct-edit",
        targetFaceRole: role, offsetFaceMm: offset
      };
      void commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id).then((ok) => { if (ok) setSelectedId(body.id); });
      return;
    }
    if (mode === "move-body") {
      const raw = ask("Translation (dx, dy, dz in mm):", "10, 0, 0");
      if (raw === null) return;
      const parts = raw.split(/[,\s]+/).map((part) => Number.parseFloat(part.trim())).filter((value) => Number.isFinite(value));
      if (parts.length !== 3) { setStatus("ready"); setStatusText("Move body: enter three numbers in millimetres."); return; }
      const delta: [number, number, number] = [parts[0]!, parts[1]!, parts[2]!];
      if (delta[0] === 0 && delta[1] === 0 && delta[2] === 0) { setStatus("ready"); setStatusText("Move body: delta is zero, nothing to do."); return; }
      const feature: DesignSolidFeature = {
        id: `feature:move-body-${crypto.randomUUID()}`,
        name: `Move ${body.name} (${delta.map((value) => value.toFixed(1)).join(", ")} mm)`,
        kind: "move-body",
        suppressed: false,
        sketchFeatureId: base.sketchFeatureId,
        profileIds: [],
        valueMm: Math.max(0.01, Math.hypot(delta[0], delta[1], delta[2])),
        bodyId: body.id,
        operation: "direct-edit",
        moveDeltaMm: delta
      };
      void commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id).then((ok) => { if (ok) setSelectedId(body.id); });
      return;
    }
    const raw = ask("Scale factor (e.g. 1.25 for 125%):", "1.25");
    if (raw === null) return;
    const factor = Number.parseFloat(raw);
    if (!Number.isFinite(factor) || factor <= 0 || factor > 100) { setStatus("ready"); setStatusText("Scale body: enter a positive scale factor."); return; }
    if (factor === 1) { setStatus("ready"); setStatusText("Scale body: factor is 1, nothing to do."); return; }
    const feature: DesignSolidFeature = {
      id: `feature:scale-body-${crypto.randomUUID()}`,
      name: `Scale ${body.name} ×${factor.toFixed(3)}`,
      kind: "scale-body",
      suppressed: false,
      sketchFeatureId: base.sketchFeatureId,
      profileIds: [],
      valueMm: Math.max(0.01, factor),
      bodyId: body.id,
      operation: "direct-edit",
      scaleFactor: factor
    };
    void commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id).then((ok) => { if (ok) setSelectedId(body.id); });
  };

  /**
   * Extrude (or revolve) the newest sketch up to something picked in the 3D view: a face, a whole solid or a corner vertex (corners are marked
   * while picking). The step keeps the target, and the distance or angle is measured from it again at every rebuild. If the target is behind the
   * sketch, the extrusion is turned around automatically.
   */
  const handleReachTo = async (mode: ReachPickMode | "revolve-face"): Promise<void> => {
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    const history = designOf(current);
    const lead = mode === "revolve-face" ? "Revolve to" : "Extrude to";
    // The profile sketch is never taken silently: the selected sketch step, the only finished sketch, or a choice by name (PT-02).
    let chosen = selectedTimelineFeature?.kind === "sketch" ? selectedTimelineFeature : undefined;
    if (chosen === undefined) {
      const candidates = matchingSketches(history, () => true);
      if (candidates.length === 0) { setStatus("ready"); setStatusText(`${lead}: finish a sketch first, then pick what it should reach.`); return; }
      if (candidates.length === 1) chosen = candidates[0]!;
      else {
        const raw = typeof window === "undefined" ? candidates[0]!.name : window.prompt(`${lead}: which sketch gives the profile? (${candidates.map((candidate) => candidate.name).join(", ")}; Enter keeps the newest)`, candidates[0]!.name);
        if (raw === null) return;
        chosen = sketchByAnswer(candidates, raw);
        if (chosen === undefined) { setStatus("ready"); setStatusText(`${lead}: no finished sketch matched that name.`); return; }
      }
    }
    const sketchFeature = chosen;
    if (bodies.length === 0) { setStatus("ready"); setStatusText(`${lead}: make a solid first; there is nothing to reach.`); return; }
    const revolving = mode === "revolve-face";
    const pickMode: ReachPickMode = revolving ? "face" : mode;
    const noun = pickMode === "face" ? "a face" : pickMode === "body" ? "a solid" : "a corner vertex (corners are marked)";
    const picked = await requestViewportPick(`${lead}: click ${noun}. The profile comes from ${sketchFeature.name}`, pickMode === "vertex" ? vertexPickGuides(bodies) : [], null, pickMode === "vertex" ? "vertex" : null);
    if (picked === null) return;
    const target = reachTargetFromClick(pickMode, picked, projectRef.current.part.generalBodies ?? []);
    if (!target.ok) { setStatus("ready"); setStatusText(`${lead}: ${target.message}`); return; }
    setStatusText(`${lead}: reaching ${target.description}.`);
    const modifiable = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === selectedId);
    const answer = typeof window === "undefined" ? "new" : window.prompt(`Result: "new" body${modifiable === undefined ? "" : `, "join" to ${modifiable.name} or "cut" from it`}`, "new");
    if (answer === null) return;
    const result = answer.trim().toLowerCase();
    const modify = result === "join" || result === "cut" ? result : undefined;
    if (modify !== undefined && modifiable === undefined) { setStatus("ready"); setStatusText(`${lead}: select the solid to ${modify} first.`); return; }
    const targetBody = modify === undefined ? undefined : modifiable;
    const bodyId = targetBody?.id ?? `general-body:${crypto.randomUUID()}`;
    const kind = revolving ? "revolve" : "extrude";
    const extent = revolving ? "to-first" : pickMode === "face" ? "to-face" : pickMode === "body" ? "to-body" : "to-vertex";
    const ordinal = history.features.filter((feature) => feature.kind === kind).length + 1;
    let found: { readonly feature: DesignSolidFeature; readonly reached: Extract<Awaited<ReturnType<typeof resolveExtent>>, { readonly ok: true }> } | undefined;
    let failure = "";
    const started = projectRef.current;
    for (const direction of ["one-side", "flipped"] as const) {
      const feature: DesignSolidFeature = {
        id: `feature:${kind}-${crypto.randomUUID()}`, name: `${revolving ? "Revolve" : "Extrude"} to ${pickMode} ${ordinal}`, kind, suppressed: false,
        sketchFeatureId: sketchFeature.id, profileIds: [], valueMm: revolving ? 360 : 1, bodyId,
        ...(direction === "flipped" ? { direction } : {}), ...(modify === undefined ? {} : { operation: modify }), extent, extentTarget: target.target
      };
      const reached = await resolveExtent(feature, sketchFeature, { bodyOf: (id) => projectRef.current.part.generalBodies?.find((candidate) => candidate.id === id) }, (probe) => rebuildSolidFeature(probe, sketchFeature, targetBody?.color));
      if (reached.ok) { found = { feature, reached }; break; }
      if (failure === "") failure = reached.message;
    }
    if (found === undefined) { setStatus("error"); setStatusText(`${lead}: ${failure}`); return; }
    const { feature, reached } = found;
    const built = await rebuildSolidFeature(targetBody === undefined ? reached.step : { ...reached.step, bodyId: `${feature.id}:tool` }, sketchFeature, targetBody?.color, sketchLookupOf(designOf(projectRef.current)));
    const tool = built.ok && reached.trim !== undefined ? await trimToFace(built.body, reached.trim) : built;
    if (!tool.ok) { setStatus("error"); setStatusText(tool.message); return; }
    let resultBody = tool.body;
    if (targetBody !== undefined && modify !== undefined) {
      const combined = await combineGeneralBodies({ target: targetBody, tool: tool.body, mode: modify, bodyId: targetBody.id, name: targetBody.name });
      if (!combined.ok) { setStatus("error"); setStatusText(`${lead} did not change the solid: ${combined.message}`); return; }
      resultBody = { ...combined.body, color: targetBody.color };
    }
    if (!stillCurrent(started)) return;
    if (applyProjectOperation({ kind: "add-design-solid", feature: { ...feature, valueMm: reached.step.valueMm }, body: resultBody }, false)) {
      switchWorkspace("part");
      setSelectedId(bodyId);
      setStatus("ready");
      setStatusText(`Added ${feature.name} to the timeline, reaching ${target.description} (${reached.step.valueMm.toFixed(2)} ${revolving ? "degrees" : "mm"} now). It is measured from the target again whenever the model rebuilds.${reached.warning === undefined ? "" : ` ${reached.warning}`}`);
    }
  };

  /**
   * PT-06 / PT-11: the shared modeless command panel. Fillet and Chamfer take any number of edge runs in one feature,
   * Shell takes its open faces and thickness, Hole its face, type and sizes; the canvas stays live for picking while the
   * panel is open, Enter commits, Esc cancels, and Edit Feature reopens the same panel filled.
   */
  const openPanelFor = (command: PanelCommand, preferredBodyId: string | null = selectedId): void => {
    // PT-15: the same command pressed again keeps running with its picks; a different one cancels the old out loud.
    const plan = panelReopenPlan(commandPanelRef.current, command);
    if (plan.kind === "keep") { setStatus("ready"); setStatusText(plan.message); return; }
    // The Extrude / Revolve panel gives way to this command.
    const createOpen = partCreatePanelRef.current;
    if (createOpen !== null) { partCreatePanelRef.current = null; setPartCreate(null); }
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    let state = openCommandPanel(command);
    const selected = bodies.find((candidate) => candidate.id === preferredBodyId);
    if (selected !== undefined) state = { ...state, bodyId: selected.id, bodyName: selected.name };
    // PT-09: edge chains picked with the Edge intent before the command fill its first selection row.
    // One fillet works on one solid, so chains of the first picked body are seeded and the rest are left selected.
    const seedBodyId = selectedEdges[0]?.bodyId;
    if ((command === "fillet" || command === "chamfer") && selectedEdges.length > 0) {
      for (const chainId of chainsOfSelection(selectedEdges, seedBodyId)) {
        const body = bodies.find((candidate) => candidate.id === seedBodyId);
        if (body === undefined) continue;
        const edges = pickableEdges({ positionsMm: body.positionsMm, indices: body.indices }, 5, { includeConcave: true });
        if (typeof edges === "string") continue;
        const chainEdges = edges.filter((edge) => edge.chain === chainId);
        if (chainEdges.length === 0) continue;
        const group = describePickedEdge(chainEdges, facesOfBody(body));
        state = panelToggleEdge(state, { bodyId: body.id, chain: chainId, group, segments: chainEdges.map((edge) => [edge.a, edge.b] as ViewportGuideSegment), summary: chainEdges.length === 1 ? "an edge" : `a run of ${chainEdges.length}` }, body.name);
      }
    }
    setFeatureEdit(undefined);
    setCommandPanel(state);
    setStatus("ready");
    setStatusText(plan.note + (createOpen === null ? "" : `${partCreateTitle(createOpen.kind)} cancelled — nothing changed. `) + (command === "hole"
      ? "Hole: click the face where the hole should start, set the type and sizes, Enter commits (Esc cancels)."
      : command === "shell"
        ? "Shell: click the faces to leave open (or none for a closed shell), type the thickness, Enter commits (Esc cancels)."
        : `${panelTitle(state)}: click edges in the view (Ctrl adds more runs), type the size, Enter commits (Esc cancels).`));
  };

  /** A click fed to the open command panel: an edge run, a shell face, or the hole's start point. */
  const handlePanelPick = (picked: ViewportMeasurePoint): void => {
    const state = commandPanelRef.current;
    if (state === null) return;
    const bodies = projectRef.current.part.generalBodies ?? [];
    // An edge is picked by where it is on the screen (within the pointer tolerance), even when no surface lies under the cursor.
    const edgeTarget = picked.edgeTarget !== undefined && picked.edgeTarget.kind === "edge" ? picked.edgeTarget : undefined;
    const isBlend = state.command === "fillet" || state.command === "chamfer";
    if (isBlend && edgeTarget === undefined) { setStatusText(`${panelTitle(state)}: no edge is under the pointer. Click on an edge (a highlighted line lights up when the pointer is close enough); clicking the middle of a face picks no edge.`); return; }
    const body = bodies.find((candidate) => candidate.id === (isBlend && edgeTarget !== undefined ? edgeTarget.bodyId : picked.semanticId));
    if (body === undefined) { setStatusText(isBlend && edgeTarget !== undefined ? `${panelTitle(state)}: that edge belongs to a body that is not a modelled solid of this design (an imported mesh or a primitive); fillet and chamfer work on solids built in the timeline or kept as general solids.` : `${panelTitle(state)}: click on a solid body.`); return; }
    const round3 = (value: number): number => Number(value.toFixed(3));
    if (isBlend && edgeTarget !== undefined) {
      const edges = pickableEdges({ positionsMm: body.positionsMm, indices: body.indices }, 5, { includeConcave: true });
      if (typeof edges === "string") { setStatusText(`${panelTitle(state)}: ${edges}`); return; }
      let next = state;
      for (const chainId of chainsToToggle(state.edges, edgeTarget)) {
        const chainEdges = edges.filter((edge) => edge.chain === chainId);
        if (chainEdges.length === 0) continue;
        const group = describePickedEdge(chainEdges, facesOfBody(body));
        next = panelToggleEdge(next, { bodyId: body.id, chain: chainId, group, segments: chainEdges.map((edge) => [edge.a, edge.b] as ViewportGuideSegment), summary: chainEdges.length === 1 ? "an edge" : `a run of ${chainEdges.length}` }, body.name);
      }
      if (next === state) { setStatusText(`${panelTitle(state)}: ${body.name} has no edge the ${state.command} can treat there.`); return; }
      setCommandPanel(next);
      return;
    }
    if (picked.normalMm === undefined) { setStatusText(`${panelTitle(state)}: the clicked surface has no direction to work from.`); return; }
    if (state.command === "shell") {
      if (state.bodyId !== undefined && state.bodyId !== body.id && state.faces.length > 0) { setStatusText(`Shell: click a face of ${state.bodyName ?? "the chosen solid"}.`); return; }
      const mesh = { positionsMm: body.positionsMm, indices: body.indices };
      const analysis = analyzeFaces(mesh);
      if (typeof analysis === "string") { setStatusText(`Shell: ${analysis}`); return; }
      const probe = { pointMm: [round3(picked.pointMm[0]), round3(picked.pointMm[1]), round3(picked.pointMm[2])] as const, normalMm: [round3(picked.normalMm[0]), round3(picked.normalMm[1]), round3(picked.normalMm[2])] as const };
      const found = resolveFace(mesh, analysis, probe);
      if (!found.ok) { setStatusText(`Shell: ${found.message}`); return; }
      if (found.region.curved) { setStatusText("Shell: that is a curved face (one facet of a cylinder or dome); pick a flat face."); return; }
      const ref = { pointMm: probe.pointMm, normalMm: [round3(found.region.normal[0]), round3(found.region.normal[1]), round3(found.region.normal[2])] as const };
      setCommandPanel({ ...panelAddFace(state, { ref, summary: "face" }), bodyId: body.id, bodyName: body.name });
      return;
    }
    const point: readonly [number, number, number] = [round3(picked.pointMm[0]), round3(picked.pointMm[1]), round3(picked.pointMm[2])];
    setCommandPanel(panelSetHolePoint(state, point, snapToAxis(picked.normalMm), body.id, body.name));
  };
  panelPickRef.current = handlePanelPick;

  /** A body that is not in the timeline cannot record a step: the fillet, chamfer or shell is applied to its mesh in one go. */
  const commitPanelOnMesh = (state: CommandPanelState, body: GeneralSolidBody): string | undefined => {
    const input = { positionsMm: body.positionsMm, indices: body.indices };
    const plain = (text: string | undefined): number => Number((text ?? "").trim().replace(",", "."));
    const apply = (label: string, modifier: "fillet" | "chamfer" | "shell", result: { readonly positionsMm: readonly number[]; readonly indices: readonly number[] }): string | undefined => {
      const { feature: _feature, brep: _brep, ...keep } = body;
      void _feature; void _brep;
      if (!applyProjectOperation({ kind: "modify-general-body", targetBodyId: body.id, modifier, label, body: { ...keep, positionsMm: Array.from(result.positionsMm), indices: Array.from(result.indices) } })) return "The project rejected the result.";
      setSelectedId(body.id);
      setStatusText(`Applied ${label} to ${body.name}. This body has no timeline step of its own, so the change is applied in place.`);
      return undefined;
    };
    if (state.command === "fillet" || state.command === "chamfer") {
      const groups = panelEdgeGroups(state);
      if (groups.length === 0) return "Click at least one edge in the view (Ctrl adds more runs).";
      const size = plain(state.values["size"]);
      if (!Number.isFinite(size) || size <= 0) return "Enter a positive size as a plain number (this body is not in the timeline, so parameter expressions are not available).";
      const result = applyEdgeBlend(input, facesOfBody(body), groups, { type: state.command, sizeMm: size });
      if (!result.ok) return result.message;
      return apply(`${state.command === "fillet" ? `Fillet R ${size} mm` : `Chamfer ${size} mm`} (${groups.length} edge run${groups.length === 1 ? "" : "s"})`, state.command, result);
    }
    if (state.command === "shell") {
      const wall = plain(state.values["wall"]);
      if (!Number.isFinite(wall) || wall <= 0) return "Enter a positive wall thickness as a plain number (this body is not in the timeline, so parameter expressions are not available).";
      const sideText = state.values["side"];
      const side = sideText === "outside" || sideText === "both" ? sideText : "inside";
      const result = shellBody(input, { thicknessMm: wall, side, openFaces: state.faces.map((entry) => entry.ref) });
      if (!result.ok) return result.message;
      return apply(`Shell ${wall} mm`, "shell", result);
    }
    return "This body is not in the timeline, so a hole step cannot be recorded on it; the ribbon Hole offers the one-shot version.";
  };

  /** OK or Enter on the command panel: build the step from the picks, run the typed values through the shared parser and validator, and commit. */
  const commitCommandPanel = async (): Promise<void> => {
    const state = commandPanelRef.current;
    if (state === null) return;
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    const body = bodies.find((candidate) => candidate.id === state.bodyId);
    if (body === undefined) { setCommandPanel(panelWithError(state, state.command === "hole" ? "Click the face where the hole should start." : "Pick in the 3D view first.")); return; }
    const history = designOf(current);
    const base = baseFeatureOf(history, body.id);
    const existing = state.editFeatureId === undefined ? undefined : history.features.find((candidate): candidate is DesignSolidFeature => candidate.id === state.editFeatureId && candidate.kind !== "sketch");
    if (base === undefined && existing === undefined) {
      const problem = commitPanelOnMesh(state, body);
      if (problem !== undefined) { setCommandPanel(panelWithError(state, problem)); return; }
      setCommandPanel(null);
      return;
    }
    const draft = panelDraft(state, { sketchFeatureId: base?.sketchFeatureId ?? existing!.sketchFeatureId, ...(existing === undefined ? {} : { existing }) });
    if (!draft.ok) { setCommandPanel(panelWithError(state, draft.message)); return; }
    const applied = applyParameterValues(draft.feature, state.values, current);
    if (!applied.ok) { setCommandPanel(panelWithError(state, applied.message)); return; }
    let feature = applied.feature;
    if (feature.kind === "edge-blend" && state.mode === "create") feature = { ...feature, name: edgeBlendTitle(feature) };
    // HS-15: a hole is placed by the faces beside it when the solid has named flat faces there, so it moves with them; otherwise it stays at its point.
    if (feature.kind === "hole" && feature.holePlacement === undefined && feature.holePositionMm !== undefined && feature.holeNormal !== undefined) {
      const placement = holePlacementFor(body, feature.holePositionMm as Vec3, feature.holeNormal as Vec3);
      if (placement !== undefined) feature = { ...feature, holePlacement: placement };
    }
    setCommandPanel(null);
    if (state.mode === "edit") { await updateTimelineSolid(feature); return; }
    const added = await commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id);
    if (added) {
      setSelectedId(body.id);
      setStatus("ready");
      const refs = feature.kind === "hole" && feature.holePlacement !== undefined ? placementReferences(feature.holePlacement, body) : undefined;
      const measured = refs === undefined || feature.holePlacement === undefined ? "" : ` It sits ${Number(feature.holePlacement.from[0].distanceMm.toFixed(2))} mm from the ${refs.current[0].name.split(" (")[0]} and ${Number(feature.holePlacement.from[1].distanceMm.toFixed(2))} mm from the ${refs.current[1].name.split(" (")[0]}, and follows them; Edit Feature shows both faces and lets you pick others.`;
      setStatusText(`Added ${feature.name} to ${body.name} as a timeline step; double-click it in the timeline to edit it, suppress it or roll back past it.${measured}`);
    }
  };

  commitPanelRef.current = commitCommandPanel;

  /** Fillet or chamfer picked edges: opens the shared command panel (several edge runs go into one timeline step). */
  const handleEdgeTreatment = (modifier: "fillet" | "chamfer"): void => {
    openPanelFor(modifier);
  };

  const handleModifyGeneralBody = async (modifier: "hole" | "fillet" | "chamfer" | "shell", scope: "picked" | "all" = "picked"): Promise<void> => {
    if ((modifier === "fillet" || modifier === "chamfer") && scope === "picked") { void handleEdgeTreatment(modifier); return; }
    if (modifier === "shell") { handleBodyEdit("shell"); return; }
    const current = projectRef.current;
    const bodies = current.part.generalBodies ?? [];
    const choice = chooseBodyFor(modifierLabelOf(modifier), bodies, selectedId, "a solid made with Extrude or Revolve", (current.part.previewBodies ?? []).find((candidate) => candidate.id === selectedId)?.name);
    if (!choice.ok) { setStatus("ready"); setStatusText(choice.message); return; }
    const body = choice.body;
    const defaults = { hole: 6, fillet: 2, chamfer: 2 } as const;
    const prompt: Record<typeof modifier, string> = {
      hole: "Hole diameter",
      fillet: "Fillet radius",
      chamfer: "Chamfer distance"
    };
    const value = await onView.ask({ label: `${prompt[modifier]} on ${body.name}`, quantity: "length", defaultValue: defaults[modifier], min: 0, exclusiveMin: true, step: 0.5 });
    if (value === null) return;
    if ((projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === body.id) !== body) { setStatus("ready"); setStatusText(`${modifierLabelOf(modifier)}: ${body.name} changed while the value was being typed; run the command again.`); return; }
    // A body built by the timeline gets a timeline step, so the hole or blend survives every rebuild and can be edited,
    // suppressed or rolled back. The in-place mesh swap below stays only for bodies with no step of their own.
    const base = baseFeatureOf(designOf(projectRef.current), body.id);
    if (base !== undefined) {
      const feature = modifier === "hole"
        ? centroidHoleFeature(body, value, base.sketchFeatureId)
        : blendAllFeature(body, modifier, value, base.sketchFeatureId);
      if (typeof feature === "string") { setStatus("ready"); setStatusText(`${modifierLabelOf(modifier)}: ${feature}`); return; }
      const added = await commitWithReplay({ kind: "add-design-solid", feature, body }, feature.id);
      if (added) { setSelectedId(body.id); setStatusText(`Added ${feature.name} to ${body.name} as a timeline step.`); }
      return;
    }
    const input = { positionsMm: body.positionsMm, indices: body.indices };
    let result: { readonly ok: true; readonly positionsMm: readonly number[]; readonly indices: readonly number[] } | { readonly ok: false; readonly message: string };
    let label: string;
    if (modifier === "hole") {
      // Default hole axis is +Z, through the body with a small overshoot either side.
      const maxZ = Math.max(...body.positionsMm.filter((_, index) => index % 3 === 2));
      const minZ = Math.min(...body.positionsMm.filter((_, index) => index % 3 === 2));
      const depth = (maxZ - minZ) + 4;
      result = meshHole(input, { diameterMm: value, depthMm: depth, axis: "z" });
      label = `Hole Ø ${value} mm`;
    } else if (modifier === "fillet") {
      result = meshFillet(input, { sizeMm: value });
      label = `Fillet R ${value} mm`;
    } else if (modifier === "chamfer") {
      result = meshChamfer(input, { sizeMm: value });
      label = `Chamfer ${value} mm`;
    } else {
      // Shell is handled above by the face-picking body edit.
      return;
    }
    if (!result.ok) { setStatus("ready"); setStatusText(`${modifierLabelOf(modifier)} failed: ${result.message}`); return; }
    const { feature: _feature, brep: _brep, ...keep } = body;
    void _feature; void _brep;
    const nextBody: GeneralSolidBody = { ...keep, positionsMm: Array.from(result.positionsMm), indices: Array.from(result.indices) };
    if (!applyProjectOperation({ kind: "modify-general-body", targetBodyId: body.id, modifier, label, body: nextBody })) { setStatus("ready"); setStatusText(`The project rejected the ${modifierLabelOf(modifier)} result.`); return; }
    setSelectedId(body.id);
    setStatusText(`Applied ${label} to ${body.name}.`);
  };

  const runPartFeatureAction = (operation: Extract<CadCommandRecord["action"], { kind: "part-feature-action" }>["operation"], commandName: string, bodyIdOverride: string | null = selectedId): void => {
    const current = projectRef.current;
    const bodies = current.part.previewBodies ?? [];
    if ((operation === "unite" || operation === "subtract") && (current.part.generalBodies ?? []).some((body) => body.id === bodyIdOverride)) {
      // Solids from Extrude and Revolve combine through the mesh Boolean dialog, where the tool is chosen explicitly.
      if ((current.part.generalBodies ?? []).length < 2) { setStatus("ready"); setStatusText(needsSecondSolid(commandName)); return; }
      setCombineRequest({ targetId: bodyIdOverride ?? undefined, mode: operation === "unite" ? "join" : "cut" });
      return;
    }
    if (operation === "update-model") {
      applyProjectOperation({ kind: "update-part-model" });
      return;
    }
    if (operation === "revolve") {
      const bodyId = `part-body:revolve-${crypto.randomUUID()}`;
      const outerDiameterMm = 30;
      if (applyProjectOperation({
        kind: "create-part-revolve",
        bodyId,
        name: `Revolved ring ${bodies.length + 1}`,
        outerDiameterMm,
        innerDiameterMm: 16,
        heightMm: 12,
        angleDeg: current.part.revolveAngleDeg,
        translationMm: [current.part.widthMm / 2 + 34 + outerDiameterMm / 2, 0, 6]
      })) setSelectedId(bodyId);
      return;
    }
    const bodyChoice = chooseBodyFor(commandName, bodies, bodyIdOverride, "an analytic body", (current.part.generalBodies ?? []).find((candidate) => candidate.id === bodyIdOverride)?.name);
    if (!bodyChoice.ok) {
      setStatus("ready");
      setStatusText(bodyChoice.message);
      return;
    }
    const body = bodyChoice.body;
    if (operation === "pattern-feature") {
      const count = Math.max(2, current.part.patternCount);
      const instanceIds = Array.from({ length: count - 1 }, () => `part-body:pattern-${crypto.randomUUID()}`);
      const spacingMm = Math.max(body.sizeMm[0], 10) * 1.25;
      if (applyProjectOperation({ kind: "pattern-part-feature", bodyId: body.id, instanceIds, direction: "x", spacingMm })) setSelectedId(instanceIds.at(-1) ?? body.id);
      return;
    }
    if (operation === "mirror-feature") {
      const newBodyId = `part-body:mirror-${crypto.randomUUID()}`;
      if (applyProjectOperation({ kind: "mirror-part-feature", bodyId: body.id, newBodyId, plane: "yz" })) setSelectedId(newBodyId);
      return;
    }
    if (operation === "unite" || operation === "subtract") {
      // The tool is never chosen silently: with one candidate it is named in the prompt, with several the user picks by name.
      const candidates = bodies.filter((candidate) => candidate.id !== body.id && candidate.visible);
      if (candidates.length === 0) {
        setStatus("ready");
        setStatusText(`${commandName} needs a second visible analytic body. Select the target, then create or show a compatible tool body.`);
        return;
      }
      const ask = (label: string, defaultValue: string): string | null => typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue);
      const raw = ask(`Tool body for ${commandName} on ${body.name} (available: ${candidates.map((candidate) => candidate.name).join(", ")}):`, candidates[0]!.name);
      if (raw === null) return;
      const tool = candidates.find((candidate) => candidate.name === raw.trim() || candidate.id === raw.trim());
      if (tool === undefined) { setStatus("ready"); setStatusText(`${commandName}: no body matched that name.`); return; }
      if (applyProjectOperation({ kind: "boolean-part-bodies", targetBodyId: body.id, toolBodyId: tool.id, operation })) setSelectedId(body.id);
      return;
    }
    // PT-16: the analytic tools ask for their one number instead of applying a fixed value silently.
    if (operation === "trim-body") {
      void (async () => {
        const kept = await onView.ask({ label: `Kept length of ${body.name} from its base (mm)`, quantity: "length", defaultValue: Number((body.sizeMm[2] * 0.7).toFixed(2)), min: 0, exclusiveMin: true, step: 0.5 });
        if (kept === null) return;
        const trimProblem = trimKeptProblem(body.name, kept, body.sizeMm[2]);
        if (trimProblem !== undefined) { setStatus("ready"); setStatusText(trimProblem); return; }
        applyProjectOperation({ kind: "trim-part-body", bodyId: body.id, keptLengthMm: kept, side: "negative" });
      })();
      return;
    }
    if (operation === "edge-blend" || operation === "chamfer") {
      void (async () => {
        const maximum = Math.max(0.25, blendLimitMm(body.sizeMm));
        const sizeLabel = operation === "edge-blend" ? "Blend radius" : "Chamfer distance";
        const size = await onView.ask({ label: `${sizeLabel} (at most ${Number(maximum.toFixed(2))} mm)`, quantity: "length", defaultValue: Math.min(Math.max(0.5, current.part.edgeTreatmentMm), maximum), min: 0, exclusiveMin: true, step: 0.25 });
        if (size === null) return;
        const blendProblem = blendSizeProblem(body.name, sizeLabel, size, body.sizeMm);
        if (blendProblem !== undefined) { setStatus("ready"); setStatusText(blendProblem); return; }
        applyProjectOperation({ kind: "set-part-body-edge-treatment", bodyId: body.id, treatment: operation === "edge-blend" ? "blend" : "chamfer", sizeMm: size });
      })();
      return;
    }
    if (operation === "draft") {
      void (async () => {
        const angle = await onView.ask({ label: "Draft angle", quantity: "angle", defaultValue: 5, min: 0, exclusiveMin: true, step: 0.5 });
        if (angle === null) return;
        applyProjectOperation({ kind: "set-part-body-draft", bodyId: body.id, angleDeg: angle });
      })();
      return;
    }
    if (operation === "shell") {
      void (async () => {
        const suggested = Math.min(2, Math.max(0.5, Math.min(body.sizeMm[0] / 4, body.sizeMm[1] / 4, body.sizeMm[2] / 3)));
        const thickness = await onView.ask({ label: "Shell wall thickness", quantity: "length", defaultValue: Number(suggested.toFixed(2)), min: 0, exclusiveMin: true, step: 0.25 });
        if (thickness === null) return;
        applyProjectOperation({ kind: "set-part-body-shell", bodyId: body.id, thicknessMm: thickness });
      })();
      return;
    }
    if (operation === "move-face" || operation === "offset-face") {
      void (async () => {
        const offset = await onView.ask({ label: `${operation === "move-face" ? "Move" : "Offset"} the top (+Z) face by (mm)`, quantity: "length", defaultValue: 2, min: -1000, step: 0.5 });
        if (offset === null) return;
        if (offset === 0) { setStatus("ready"); setStatusText(`${commandName}: enter a non-zero distance in millimetres.`); return; }
        applyProjectOperation({ kind: "move-part-body-face", bodyId: body.id, face: "z-positive", offsetMm: offset, mode: operation === "move-face" ? "move" : "offset" });
      })();
      return;
    }
    if (operation === "replace-face") {
      void (async () => {
        const position = await onView.ask({ label: `New height of the top (+Z) face of ${body.name} from its centre (mm)`, quantity: "length", defaultValue: Number((body.sizeMm[2] / 2 + 2).toFixed(2)), min: 0, exclusiveMin: true, step: 0.5 });
        if (position === null) return;
        applyProjectOperation({ kind: "replace-part-body-face", bodyId: body.id, face: "z-positive", localPositionMm: position });
      })();
      return;
    }
    if (operation === "resize-blend") {
      if (body.edgeTreatment?.kind !== "blend") {
        setStatus("ready");
        setStatusText("Resize Blend needs a recognized analytic blend. Run Edge Blend on a plain block first.");
        return;
      }
      const grown = resizeBlendNext(body.name, body.edgeTreatment.sizeMm, body.sizeMm);
      if (!grown.ok) { setStatus("ready"); setStatusText(grown.message); return; }
      applyProjectOperation({ kind: "set-part-body-edge-treatment", bodyId: body.id, treatment: "blend", sizeMm: grown.sizeMm });
      return;
    }
    const feature = body.boreDiameterMm !== undefined ? "bore"
      : body.edgeTreatment !== undefined ? "edge-treatment"
        : body.shellThicknessMm !== undefined ? "shell"
          : body.draftAngleDeg !== undefined ? "draft" : undefined;
    if (feature === undefined) {
      setStatus("ready");
      setStatusText("Delete Face needs a recognized bore, blend/chamfer, shell, or draft face set; the plain body was not changed.");
      return;
    }
    applyProjectOperation({ kind: "delete-part-body-face", bodyId: body.id, feature });
  };

  const insertAssemblyComponent = (shape: "box" | "cylinder"): void => {
    const current = projectRef.current;
    const label = shape === "box" ? "Box" : "Cylinder";
    const pattern = new RegExp(`^${label} (\\d+)$`, "u");
    const ordinal = current.assembly.components.reduce((max, component) => {
      const match = pattern.exec(component.name);
      const value = match === null ? 0 : Number(match[1]);
      return Number.isSafeInteger(value) && value > max ? value : max;
    }, 0) + 1;
    const occupied = new Set(current.assembly.components.map((component) => {
      const column = Math.round((component.translationMm[0] + 27) / 18);
      const row = Math.round(component.translationMm[1] / 18);
      return column >= 0 && column < 4 && row >= 0 ? row * 4 + column : -1;
    }));
    let slot = 0;
    while (occupied.has(slot)) slot += 1;
    const component: ComponentInstance = {
      id: `component:user-${crypto.randomUUID()}`,
      name: `${label} ${ordinal}`,
      shape,
      grounded: false,
      visible: true,
      color: shape === "box" ? "#5cc2d6" : "#e3a34e",
      translationMm: [(slot % 4) * 18 - 27, Math.floor(slot / 4) * 18, shape === "box" ? 8 : 14],
      rotationDeg: [0, 0, 0],
      sizeMm: shape === "box" ? [24, 18, 12] : [14, 14, 24],
      explosionDirection: shape === "box" ? [0.45, 0.2, 0.35] : [-0.35, 0.25, 0.55]
    };
    if (applyProjectOperation({ kind: "add-assembly-component", component })) setSelectedId(component.id);
  };

  const insertMasterCartItem = (templateId: MasterCartTemplateId, configuration: MasterCartConfiguration, designation: string): void => {
    const current = projectRef.current;
    const instanceId = `master-cart:${crypto.randomUUID()}`;
    const generated = buildMasterCartItem(templateId, configuration, instanceId);
    const occupied = new Set(current.assembly.components.flatMap((component) => {
      if (component.masterCart === undefined) return [];
      const column = Math.round((component.translationMm[0] - 105) / 90);
      const row = Math.round((component.translationMm[1] + 55) / 90);
      return column >= 0 && column < 4 && row >= 0 ? [row * 4 + column] : [];
    }));
    let placementSlot = 0;
    while (occupied.has(placementSlot)) placementSlot += 1;
    const placement: Vec3 = [105 + (placementSlot % 4) * 90, -55 + Math.floor(placementSlot / 4) * 90, 0];
    const components = generated.components.map((component): ComponentInstance => ({
      ...component,
      translationMm: [component.translationMm[0] + placement[0], component.translationMm[1] + placement[1], component.translationMm[2] + placement[2]]
    }));
    if (!applyProjectOperation({ kind: "add-assembly-components", components })) return;
    setMasterCartOpen(false);
    setSelectedId(components[0]?.id ?? null);
    setStatus("ready");
    setStatusText(`${designation} added to Assembly as one grouped, editable ${components.length}-body preview item at ${placement.join(", ")} mm.`);
  };

  /**
   * "Insert into assembly" from the Part workspace. What goes in follows the Part: the selected solid, or else the
   * template plate when the design has one, or else every solid that is showing.
   */
  const insertCurrentPartIntoAssembly = (): void => {
    const current = projectRef.current;
    const solids = current.part.generalBodies ?? [];
    const chosen = solids.find((body) => body.id === selectedId);
    if (chosen !== undefined) { createComponentFromGeneralBody(chosen.id); return; }
    const plate = templatePlateBody(current.part);
    if (plate !== undefined) {
      const component = componentFromBody(plate, { id: `component:part-plate-${crypto.randomUUID()}`, name: `${current.part.name} · component`, color: "#4fc7dd", revision: current.revision });
      if (!applyProjectOperation({ kind: "add-assembly-component", component })) return;
      switchWorkspace("assembly");
      setSelectedId(component.id);
      setStatus("ready");
      setStatusText(`Inserted ${current.part.name}. It follows the Part plate: change its width, height, thickness or bore and the component reports out of date until Rebuild components. Edge treatment and pattern previews are not carried over.`);
      return;
    }
    const shown = solids.filter((body) => body.visible);
    if (shown.length === 0) { setStatus("ready"); setStatusText("There is nothing to insert: make a solid in the Part workspace first."); return; }
    const components = shown.map((body) => componentFromBody(body, { id: `component:solid-${crypto.randomUUID()}`, name: `${body.name} · component`, color: body.color, revision: current.revision }));
    if (!applyProjectOperation({ kind: "add-assembly-components", components })) return;
    switchWorkspace("assembly");
    setSelectedId(components[0]!.id);
    setStatus("ready");
    setStatusText(`Inserted ${components.length} part solid${components.length === 1 ? "" : "s"}. Each follows its body: edit the part and the component reports out of date until Rebuild components.`);
  };

  const createComponentFromPartBody = (body: PartPreviewBody): void => {
    // The newer primitives have no component shape of their own, so they travel as a mesh snapshot in the body's local frame.
    const primitiveMesh = newPrimitiveMesh(body);
    const component: ComponentInstance = {
      id: `component:part-body-${crypto.randomUUID()}`,
      name: `${body.name} · component`,
      shape: primitiveMesh !== undefined ? "mesh" : body.shape === "block" ? "box" : body.shape === "revolved" ? "ring" : (body.shape as Exclude<PartPreviewBody["shape"], "revolved" | "block" | "ellipsoid" | "prism" | "wedge" | "spiral" | "tube">),
      grounded: false,
      visible: true,
      color: body.color,
      translationMm: body.translationMm,
      rotationDeg: body.rotationDeg,
      sizeMm: body.sizeMm,
      explosionDirection: [0.2, -0.14, 0.62],
      ...(primitiveMesh === undefined ? {} : { mesh: { positionsMm: primitiveMesh.positions, indices: primitiveMesh.indices } })
    };
    if (!applyProjectOperation({ kind: "add-assembly-component", component })) return;
    switchWorkspace("assembly");
    setSelectedId(component.id);
    setStatus("ready");
    setStatusText(`Created an assembly component from ${body.name}. A preview body is copied as it is now; only Part solids and the Part plate are followed.`);
  };

  /** Puts a Part solid into the assembly as a component that follows it, centred on its bounds so it turns about its middle. */
  const createComponentFromGeneralBody = (bodyId: string): void => {
    const body = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === bodyId);
    if (body === undefined) { setStatusText("Select a solid body first."); return; }
    const component = componentFromBody(body, { id: `component:solid-${crypto.randomUUID()}`, name: `${body.name} · component`, color: body.color, revision: projectRef.current.revision });
    if (!applyProjectOperation({ kind: "add-assembly-component", component })) return;
    switchWorkspace("assembly");
    setSelectedId(component.id);
    setStatus("ready");
    setStatusText(`Created an assembly component from ${body.name}. It follows the body: edit the part and the component reports out of date, then Rebuild brings it back in step and keeps its position, grounding and mates.`);
  };

  const deleteAssemblyComponent = (componentId: string): void => {
    if (applyProjectOperation({ kind: "delete-assembly-component", componentId })) setSelectedId(null);
  };

  /**
   * The exact clash walks every triangle of every visible body, so on a large assembly it is seconds of work rather
   * than milliseconds. It runs only on the button, and the report carries the revision it was measured at so the
   * panel can say when the assembly has moved on since.
   */
  const runAssemblyClash = (): void => {
    const assembly = displayedAssemblyRef.current;
    setAssemblyClashRunning(true);
    setStatus("working");
    setStatusText("Measuring the exact clash over every triangle of every visible body.");
    const revision = projectRef.current.revision;
    const started = performance.now();
    void findAssemblyClashes(assembly).then((report) => {
      const elapsedMs = Math.round(performance.now() - started);
      setAssemblyClash({ report, revision, elapsedMs });
      setStatus("ready");
      setStatusText(report.interferingCount === 0
        ? `No interference: ${report.componentsTested} bodies, ${report.trianglesTested} triangles, ${report.triangleTests} triangle tests in ${elapsedMs} ms. ${report.touchingCount} pair${report.touchingCount === 1 ? "" : "s"} touching.`
        : `${report.interferingCount} interfering pair${report.interferingCount === 1 ? "" : "s"} out of ${report.pairsTested} tested: ${report.pairs.filter((pair) => pair.state === "interfering").map((pair) => `${pair.componentNames.join(" / ")}${pair.penetrationMeasured ? ` by ${pair.penetrationMm.toFixed(3)} mm` : ""}`).join("; ")}. ${report.triangleTests} triangle tests in ${elapsedMs} ms.`);
    }).catch((error: unknown) => {
      setStatus(error instanceof RebuildStoppedError ? "ready" : "error");
      setStatusText(describeFailure(error, "Measuring the clash"));
    }).finally(() => setAssemblyClashRunning(false));
  };

  const measureAssemblyClearance = async (firstId: string, secondId: string): Promise<void> => {
    const revision = projectRef.current.revision;
    const measurement = await assemblyClearance(displayedAssemblyRef.current, firstId, secondId);
    if (measurement === undefined) {
      setStatusText("Both components need geometry PS3D can measure. A hidden component is left out of the scan.");
      return;
    }
    setAssemblyClearanceState({ measurement, revision });
    setStatus("ready");
    setStatusText(measurement.state === "clear"
      ? `${measurement.componentNames.join(" and ")} are ${measurement.distanceMm.toFixed(4)} mm apart, measured from (${measurement.firstPointMm.map((value) => value.toFixed(2)).join(", ")}) to (${measurement.secondPointMm.map((value) => value.toFixed(2)).join(", ")}) mm.`
      : `${measurement.componentNames.join(" and ")} are ${measurement.state}, so there is no gap to measure between them.`);
  };

  const insertElectricalComponent = (kind: ElectricalComponentKind): void => {
    const current = projectRef.current.electrical;
    const reference = nextElectricalReference(current.components.map((component) => component.reference), electricalReferencePrefix(kind));
    const position = nextElectricalPosition(current.components.map((component) => component.position));
    if (position === undefined) {
      setStatus("error");
      setStatusText("The schematic placement grid is full. Move or delete a device before inserting another one.");
      return;
    }
    const component = createElectricalComponentInstance(
      kind,
      `electrical-component:user-${crypto.randomUUID()}`,
      reference,
      position
    );
    if (applyProjectOperation({ kind: "add-electrical-component", component })) setSelectedId(component.id);
  };

  const requestElectromechanicalAssembly = (): void => {
    setElectromechanicalAcknowledged(false);
    setElectromechanicalReviewOpen(true);
    setStatus("ready");
    setStatusText("Review the exact circuit-to-panel replacement scope before generating the wired mounting plate.");
  };

  const generateElectromechanicalAssembly = (): void => {
    const electricalIntent = projectRef.current.electrical;
    const applied = applyProjectOperation({
      kind: "generate-electromechanical-realization",
      catalogRevision: ELECTROMECHANICAL_CATALOG_REVISION,
      layoutPreset: preferredElectromechanicalLayout(electricalIntent),
      mappings: defaultElectromechanicalMappings(electricalIntent),
      replaceMode: "replace-assembly"
    });
    if (applied) {
      setElectromechanicalReviewOpen(false);
      setElectromechanicalAcknowledged(false);
      switchWorkspace("assembly");
      window.requestAnimationFrame(() => globalThis.document.querySelector<HTMLElement>('[role="tab"][data-workspace="assembly"]')?.focus());
    }
  };

  const requestAssemblyTemplate = (template: ReplaceableAssemblyTemplate): void => {
    if (projectRef.current.assembly.template === template) {
      setStatus("ready");
      setStatusText("That assembly template is already active; no components or mates were replaced.");
      return;
    }
    // Templates replace every component and mate, so always ask first (one undoable revision either way).
    setPendingAssemblyTemplate(template);
    setStatus("ready");
    setStatusText(projectRef.current.assembly.electromechanicalSource === undefined
      ? "Review required before replacing the current assembly components and mates."
      : "Review required before replacing the linked electromechanical assembly.");
  };

  const requestElectricalTemplate = (template: ElectricalTemplateId): void => {
    setPendingElectricalTemplate(template);
    setStatus("ready");
    setStatusText("Review required before replacing the current schematic devices and nets.");
  };

  const requestVehicleTemplate = (template: VehicleTemplateId): void => {
    if (template === projectRef.current.vehicle.template) {
      setStatus("ready");
      setStatusText("The selected vehicle topology is already active; no parameters were reset.");
      return;
    }
    setPendingVehicleTemplate(template);
    setStatus("ready");
    setStatusText("Review required before replacing the current vehicle topology and engineering inputs.");
  };

  const cancelElectricalTemplateReview = (): void => {
    setPendingElectricalTemplate(undefined);
    setStatus("ready");
    setStatusText("Schematic replacement cancelled; the current devices and nets were preserved.");
  };

  const addElectricalNet = (fromKey: string, toKey: string, name: string, netClass: ElectricalNetClass): void => {
    const [fromComponentId, fromTerminal] = fromKey.split("|");
    const [toComponentId, toTerminal] = toKey.split("|");
    if (fromComponentId === undefined || fromTerminal === undefined || toComponentId === undefined || toTerminal === undefined) {
      setStatusText("Choose two valid component terminals.");
      return;
    }
    const net: ElectricalNet = {
      id: `electrical-net:user-${crypto.randomUUID()}`,
      name,
      class: netClass,
      endpoints: [{ componentId: fromComponentId, terminal: fromTerminal }, { componentId: toComponentId, terminal: toTerminal }]
    };
    if (applyProjectOperation({ kind: "add-electrical-net", net })) setSelectedId(net.id);
  };

  // Several ribbon buttons, tree rows, and commands target a virtual "action" id that is
  // not a selectable entity with its own inspector panel. Routing those through setSelectedId
  // would clear the live selection and render nothing, so handle them explicitly here with
  // honest guidance (and keep the real selection intact). Returns true when handled.
  /** Opens the Part analysis panel on the mode named by an `analysis:<mode>` id. */
  const openAnalysis = (analysisId: string): void => {
    const mode = analysisId.slice("analysis:".length) as AnalysisMode;
    if (projectRef.current.activeWorkspace !== "part") switchWorkspace("part");
    setAnalysisRequest((current) => ({ mode, nonce: (current?.nonce ?? 0) + 1 }));
  };

  /** Brings a panel of the Assembly inspector into view and flashes it, so a ribbon button visibly does something. */
  const revealAssemblyPanel = (testId: string): void => {
    window.setTimeout(() => {
      const panel = globalThis.document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      if (panel === null) return;
      panel.scrollIntoView({ behavior: scrollMotion(), block: "start" });
      panel.classList.add("palette-reveal");
      window.setTimeout(() => panel.classList.remove("palette-reveal"), 1400);
    }, 60);
  };

  const handleVirtualSelection = (selectionId: string): boolean => {
    if (selectionId.startsWith("design-health:")) {
      openDesignHealth();
      return true;
    }
    if (selectionId.startsWith("analysis:") && projectRef.current.activeWorkspace === "part") {
      openAnalysis(selectionId);
      return true;
    }
    if (selectionId === "analysis:exact-clash") {
      revealAssemblyPanel("assembly-exact-clash");
      runAssemblyClash();
      return true;
    }
    if (selectionId === "analysis:clearance" || selectionId === "assembly-action:clearance") {
      revealAssemblyPanel("assembly-clearance");
      setStatusText("Pick the first component, then the second in the Minimum clearance panel of the Assembly inspector, and press Measure clearance.");
      return true;
    }
    if (selectionId === "assembly-action:joints") {
      const jointCount = projectRef.current.assembly.joints?.length ?? 0;
      revealAssemblyPanel(jointCount === 0 ? "assembly-joint-builder" : "assembly-joints");
      setStatusText(jointCount === 0
        ? "No joints yet. Select the parent component, then pick the child and a kind in the Create joint panel of the Assembly inspector."
        : `${jointCount} joint${jointCount === 1 ? "" : "s"}: slide any freedom in the Joints panel, or select a jointed part and pull the arrow in the view; both stop at the joint's limit.`);
      return true;
    }
    if (selectionId === "assembly-action:freedoms") {
      revealAssemblyPanel("assembly-freedoms");
      const over = assemblyFreedomRows.filter((row) => row.state === "over-constrained");
      setStatusText(over.length === 0
        ? `Degrees of freedom: ${assemblyFreedomRows.map((row) => `${row.componentName} ${row.translation}+${row.rotation}`).join(", ")}.`
        : `${over.length} component${over.length === 1 ? " is" : "s are"} over-constrained: ${over.map((row) => row.componentName).join(", ")}. The Degrees of freedom panel names what holds each one.`);
      return true;
    }
    if (selectionId === "assembly-action:part-links") {
      revealAssemblyPanel("assembly-part-links");
      const stale = assemblyLinkRows.filter((row) => row.state === "out-of-date");
      if (stale.length === 0) {
        const linked = assemblyLinkRows.filter((row) => row.state === "up-to-date").length;
        setStatusText(linked === 0
          ? "No component follows a Part body yet. Use Insert into assembly in the Part workspace to create one that does."
          : `All ${linked} linked component${linked === 1 ? " is" : "s are"} in step with their Part bodies.`);
        return true;
      }
      applyProjectOperation({ kind: "rebuild-assembly-components" });
      return true;
    }
    if (selectionId === "analysis:interference") {
      const count = interferences.length;
      setStatusText(count === 0
        ? "Box screen: no visible-component bounding boxes overlap, so nothing can be interfering."
        : `Box screen: ${count} pair${count === 1 ? "" : "s"} of bounding boxes overlap. A box overlap is not a clash — run the exact clash to find out.`);
      return true;
    }
    if (selectionId === "assembly-action:move") {
      const hasComponent = selectedId?.startsWith("component:") === true;
      setStatusText(hasComponent
        ? "Move: edit the selected component's X / Y / Z position in the Assembly inspector."
        : "Move: select a component in the viewport or tree first, then edit its X / Y / Z position in the Assembly inspector.");
      return true;
    }
    if (selectionId === "assembly-action:mates") {
      revealAssemblyPanel("assembly-mates");
      const firstMate = projectRef.current.assembly.mates[0];
      if (firstMate !== undefined) { setSelectedId(firstMate.id); setStatusText(`Selected ${firstMate.name}. Direct-mate records are listed in the Assembly inspector.`); }
      else setStatusText("No direct mates yet — add one from the Assembly inspector to create a fixed relationship.");
      return true;
    }
    if (selectionId === "electrical-action:nets" || selectionId === "electrical-action:erc") {
      // These ribbon and tree entries used to do nothing visible. Bring the matching panel into view and say what it shows.
      if (projectRef.current.activeWorkspace !== "electrical") switchWorkspace("electrical");
      const nets = selectionId === "electrical-action:nets";
      window.setTimeout(() => {
        const panel = globalThis.document.querySelector<HTMLElement>(nets ? ".electrical-wire-card" : ".electrical-erc-card");
        if (panel === null) { setStatusText(nets ? "The net editor is the Create net card in the Electrical panel." : "The electrical rule check card is in the Electrical panel."); return; }
        panel.scrollIntoView({ behavior: scrollMotion(), block: "center" });
        panel.classList.add("palette-reveal");
        window.setTimeout(() => panel.classList.remove("palette-reveal"), 1400);
        const erc = projectRef.current.electrical;
        setStatusText(nets ? `Net editor: ${erc.nets.length} net${erc.nets.length === 1 ? "" : "s"}. Create a net between two terminals in the highlighted card; delete one from the Netlist.` : "Electrical rule check: the highlighted card lists every error and warning for the current devices and nets.");
      }, 60);
      return true;
    }
    if (selectionId === "electrical-action:bom") {
      setStatusText("The concept device index is drawn on the schematic sheet. Review the grouped device list on the Electrical workspace sheet (Download SVG to export).");
      return true;
    }
    if (selectionId.startsWith("vehicle-analysis:")) {
      const section = selectionId.slice("vehicle-analysis:".length);
      setStatusText(`Open the ${section} section in the Vehicle workspace Results panel to review these calculations.`);
      return true;
    }
    return false;
  };

  // Selection entry point for the ribbon and project tree: route virtual action ids to honest
  // feedback / the right panel; everything else selects normally.
  const routeSelection = (selectionId: string | null): void => {
    if (selectionId !== null && handleVirtualSelection(selectionId)) return;
    setSelectedId(selectionId);
  };

  // View / navigation / display commands act on the shared 3D viewport, so running one from
  // another 3D workspace must not switch workspace and drop the user's context (finding: Point measure).
  const isViewportGlobalAction = (kind: string): boolean =>
    kind === "fit-view" || kind === "set-view-orientation" || kind === "set-view-projection"
    || kind === "set-shading-mode" || kind === "set-background-tone" || kind === "set-navigation-mode"
    || kind === "set-selection-filter";

  const executeCadCommand = (command: CadCommandRecord): void => {
    const action = command.action;
    if (action.kind === "open-design-health") {
      openDesignHealth();
      return;
    }
    if (action.kind === "compute-all") { void computeAllRef.current(); return; }
    if (action.kind === "file-new") { setNewDialogOpen(true); return; }
    if (action.kind === "file-open") { void openProjectFromSystem(); return; }
    if (action.kind === "file-save") { void saveAll(); return; }
    if (action.kind === "file-save-as") { setSaveDialogMode("save-as"); return; }
    if (action.kind === "file-save-copy") { setSaveDialogMode("copy"); return; }
    if (action.kind === "file-workspace") { void connectFileWorkspace(); return; }
    if (action.kind === "open-render-studio") { openRenderStudio(); return; }
    if (!(isViewportGlobalAction(action.kind) && isThreeDimensional)) switchWorkspace(command.workspace);
    if (action.kind === "unavailable") {
      setSelectedId(command.id);
      setStatus("ready");
      setStatusText(`${command.name} is cataloged but unavailable: ${command.description}`);
      return;
    }
    switch (action.kind) {
      case "open-workspace":
        setStatusText(`Opened ${command.name}. ${command.description}`);
        break;
      case "finish-sketch":
        switchWorkspace("part");
        setStatusText("Sketch session finished. Revisioned sketch geometry remains linked to the Part workspace.");
        break;
      case "open-exchange-center":
        setExchangeOpen(true);
        setExchangeFeedback("Choose a local import, export, or PDF delivery workflow.");
        break;
      case "apply-electrical-template":
        requestElectricalTemplate(action.template);
        break;
      case "insert-electrical-component":
        insertElectricalComponent(action.componentKind);
        break;
      case "generate-electromechanical-realization":
        requestElectromechanicalAssembly();
        break;
      case "apply-vehicle-template":
        requestVehicleTemplate(action.template);
        break;
      case "set-vehicle-state":
        applyProjectOperation({ kind: "set-vehicle-simulation-state", state: action.state });
        break;
      case "toggle-vehicle-layer":
        applyProjectOperation({ kind: "toggle-vehicle-layer", layer: action.layer });
        break;
      case "activate-sketch-tool":
        activateSketchTool(action.tool, "from the command launcher");
        break;
      case "activate-sketch-dimension":
        activateSketchDimension("from the command launcher");
        break;
      case "activate-sketch-edit":
        activateSketchEdit(action.tool, "from the command launcher");
        break;
      case "sketch-command":
        runSketchCommand(action.command, "from the command launcher");
        break;
      case "select-record":
        if (handleVirtualSelection(action.selectionId)) break;
        setSelectedId(action.selectionId);
        setStatusText(`${command.name} selected. ${command.description}`);
        break;
      case "create-part-preview-body":
        createPartPreviewBody(action.shape);
        break;
      case "selected-part-preview-body-action":
        runSelectedPartPreviewAction(action.operation, command.name);
        break;
      case "part-feature-action":
        runPartFeatureAction(action.operation, command.name);
        break;
      case "set-part-preview-bodies-visibility":
        applyProjectOperation({ kind: "set-part-preview-bodies-visibility", visible: action.visible });
        break;
      case "insert-component":
        insertAssemblyComponent(action.shape);
        break;
      case "insert-current-part-into-assembly":
        insertCurrentPartIntoAssembly();
        break;
      case "apply-assembly-template":
        requestAssemblyTemplate(action.template);
        break;
      case "selected-component-action": {
        const componentId = selectedId?.startsWith("component:") === true ? selectedId : undefined;
        if (componentId === undefined) {
          setStatusText(`Select a component before running ${command.name}.`);
          break;
        }
        if (action.operation === "delete") deleteAssemblyComponent(componentId);
        if (action.operation === "toggle-grounded") applyProjectOperation({ kind: "toggle-component-grounded", componentId });
        if (action.operation === "toggle-visible") applyProjectOperation({ kind: "toggle-component-visibility", componentId });
        break;
      }
      case "set-surface-mode":
        applyProjectOperation({ kind: "set-surface-mode", mode: action.mode });
        break;
      case "fit-view":
        fitViewport();
        break;
      case "set-view-orientation":
        setViewportOrientation(action.orientation);
        break;
      case "set-view-projection":
        setViewportProjection(action.projection);
        break;
      case "set-shading-mode":
        if (viewportRef.current === undefined) setViewportState((currentState) => ({ ...currentState, shadingMode: action.mode }));
        else viewportRef.current.setShadingMode(action.mode);
        setStatusText(`${command.name} display mode active.`);
        break;
      case "set-background-tone":
        if (viewportRef.current === undefined) setViewportState((currentState) => ({ ...currentState, backgroundTone: action.tone }));
        else viewportRef.current.setBackgroundTone(action.tone);
        setStatusText(`${command.name} viewport background active.`);
        break;
      case "set-navigation-mode":
        setViewportNavigation(action.mode);
        break;
      case "set-selection-filter":
        setViewportSelectionFilter(action.filter);
        break;
      default:
        assertNever(action);
    }
  };

  const commitPartParameter = async (parameter: PartParameter, value: number): Promise<void> => {
    if (!Number.isFinite(value)) { setStatus("error"); setStatusText("Enter a finite part value."); return; }
    const qualifiedKey = QUALIFIED_PART_KEYS[parameter];
    if (qualifiedKey === undefined) { applyProjectOperation({ kind: "set-part-parameter", parameter, value }); return; }
    const client = clientRef.current;
    if (client === undefined || status === "working") return;
    setStatus("working");
    setStatusText(`Regenerating qualified ${qualifiedKey}…`);
    const response = await client.commit(documentRef.current.revision, {
      protocolVersion: 1,
      kind: "set-parameter",
      commandId: parameterCommandId(qualifiedKey, crypto.randomUUID()),
      expectedRevision: documentRef.current.revision,
      parameterKey: qualifiedKey,
      expression: { decimal: String(value), unit: "mm" }
    }).catch(() => undefined);
    if (response !== undefined) acceptResponse(response);
  };

  /** What the last commit of the working sketch did, so Finish can report a rebuild that failed. */
  const lastSketchCommitRef = useRef<CommitOutcome | undefined>(undefined);
  const lastSketchCommit = (): CommitOutcome | undefined => lastSketchCommitRef.current;

  /**
   * Brings the timeline up to date with the working sketch: a new sketch feature, or an update of the one being edited
   * (which rebuilds the solids built on it). The sketch update, the rebuilt solids and any `then` operations are ONE project and
   * ONE Undo step. Returns the sketch feature's ID, or undefined if there is nothing to finish or the commit was refused.
   */
  /**
   * Works out what finishing the working sketch into the timeline gives (the sketch step and the rebuilt solids on it) WITHOUT recording
   * it, so a command that does more (Create solid) can add its own step to the same project and push it once: one command, one Undo.
   */
  const prepareWorkingSketchCommit = async (then: Parameters<typeof commitWorkingSketchAtomically>[1]["then"] = []): Promise<CommitOutcome | undefined> => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = projectRef.current;
      const outcome = await commitWorkingSketchAtomically(current, { featureId: `feature:sketch-${crypto.randomUUID()}`, name: nextFeatureName(designOf(current), "Sketch"), then });
      if (!outcome.ok) { setStatus("error"); setStatusText(outcome.message); return undefined; }
      // The kernel rebuild is asynchronous; if the project moved meanwhile, redo the finish on the newer project rather than overwrite it.
      if (!sameDesign(projectRef.current, current)) continue;
      const finished = { ...outcome.value, project: onCurrentView(outcome.value.project, current, projectRef.current) };
      lastSketchCommitRef.current = finished;
      return finished;
    }
    setStatus("error");
    setStatusText("The project changed while the sketch was being finished. Press Finish again.");
    return undefined;
  };

  const commitWorkingSketch = async (then: Parameters<typeof commitWorkingSketchAtomically>[1]["then"] = []): Promise<string | undefined> => {
    const outcome = await prepareWorkingSketchCommit(then);
    if (outcome === undefined) return undefined;
    if (outcome.changed) pushProject(outcome.project);
    const { failed, rebuilt } = outcome;
    if (failed.length > 0) { setStatus("error"); setStatusText(`${failed.length} timeline step${failed.length === 1 ? "" : "s"} could not be rebuilt: ${failed[0]!.message}`); }
    else if (rebuilt.length > 0) { setStatus("ready"); setStatusText(`Rebuilt ${rebuilt.length} timeline step${rebuilt.length === 1 ? "" : "s"} from the edited sketch.${outcome.notes.length > 0 ? ` ${outcome.notes[0]}` : ""}`); }
    return outcome.sketchFeatureId;
  };

  const finishSketch = async (): Promise<void> => {
    setDiagnostic(undefined);
    setStatus("working");
    lastSketchCommitRef.current = undefined;
    const sketchId = await commitWorkingSketch();
    const failedRebuild = lastSketchCommit()?.failed ?? [];
    setStatus(failedRebuild.length > 0 ? "error" : "ready");
    planeOfferRef.current = planeOfferAfterFinish(planeOfferRef.current);
    switchWorkspace("part", { keepDiagnostic: true });
    if (failedRebuild.length > 0) { setStatusText(`Finished the sketch, but ${failedRebuild.length} timeline step${failedRebuild.length === 1 ? "" : "s"} could not be rebuilt: ${failedRebuild[0]!.message}`); return; }
    const finished = sketchId === undefined
      ? "Sketch session finished. There was no closed geometry to record yet."
      : lastSketchCommit()?.changed === false
        ? "Sketch session finished. The timeline already held this sketch."
        : FINISHED_SKETCH_NEXT;
    const regionNote = lastSketchCommit()?.notes[0];
    setStatusText(regionNote === undefined ? finished : `${finished} ${regionNote}`);

  };

  /** Cancel in the confirmation corner: throws away this session's sketch edits (one Undo step), then returns to Design. */
  const cancelSketch = (): void => {
    setDiagnostic(undefined);
    setSketchCancelVersion((version) => version + 1);
    const outcome = cancelSketchSession(projectRef.current, sketchEntryRef.current);
    if (!outcome.ok) { setStatus("error"); setStatusText(outcome.message); return; }
    if (outcome.value.kind === "discarded") pushProject(outcome.value.project);
    switchWorkspace("part", { keepDiagnostic: true });
    setStatus("ready");
    setStatusText(outcome.value.kind === "discarded" ? `Cancelled the sketch. ${outcome.value.summary} Ctrl+Z brings the changes back.` : "Cancelled the sketch. There were no changes to discard.");
  };

  /** Extrude or revolve the working sketch's profiles into a new timeline feature and solid. */
  const createGeneralSolid = async (
    selectedProfileIds: readonly string[],
    _plane: SketchPlane,
    operation: "extrude" | "revolve" | "sweep" | "loft" | "edge-fillet" | "edge-chamfer" | "shell" | "draft" | "helix" | "thread" | "rib" | "dome" | "sheet-base" | "sheet-flange" | "sheet-hem",
    valueMm: number,
    edge?: { readonly kind: "chamfer" | "fillet"; readonly sizeMm: number },
    direction: "one-side" | "symmetric" | "flipped" | "two-side" = "one-side",
    target?: { readonly mode: "join" | "cut" | "intersect"; readonly bodyId: string; readonly extent?: "through-all" },
    advancedParams?: {
      /** Extrude and revolve reach: the second side's distance or angle, a "to" extent with its target, and a revolve's thin wall. */
      readonly secondValueMm?: number;
      readonly extent?: "to-face" | "to-body" | "to-vertex" | "to-first" | "to-last";
      readonly extentTarget?: DesignExtentTarget;
      readonly thinWallMm?: number;
      readonly thinSide?: "inside" | "outside" | "center";
      /** Revolve: the axis it turns about (absent: the sketch Y axis). */
      readonly revolveAxis?: RevolveAxisRef;
      readonly sweepDirectionMm?: readonly [number, number, number];
      readonly sweepPathEntityId?: string;
      /** A chained path from this sketch or a finished one (see sweep-path-ui.ts). */
      readonly sweepPathSource?: { readonly sketchId: string; readonly entityIds: readonly string[]; readonly curve3d?: boolean };
      readonly sweepTwistDeg?: number;
      readonly sweepFrameTransport?: boolean;
      readonly loftTopScale?: number;
      readonly loftSecondaryProfileIds?: readonly string[];
      readonly loftContinuity?: "position" | "tangent" | "curvature";
      readonly loftRailEntityId?: string;
      readonly loftTangencyWeight?: number;
      readonly helixRadiusMm?: number;
      readonly helixPitchMm?: number;
      readonly helixTurns?: number;
      readonly helixHandedness?: "right" | "left";
      readonly threadPitchMm?: number;
      readonly threadTurns?: number;
      readonly threadDepthMm?: number;
      readonly threadHandedness?: "right" | "left";
      readonly ribThicknessMm?: number;
      readonly ribDirection?: "symmetric" | "one-side";
      readonly domeHeightMm?: number;
      readonly sheetThicknessMm?: number;
      readonly sheetBendRadiusMm?: number;
      readonly flangeLengthMm?: number;
      readonly flangeAngleDeg?: number;
      readonly hemStyle?: "closed" | "open" | "teardrop";
      readonly shellThicknessMm?: number;
      readonly shellOpenFace?: "top" | "bottom" | "none";
      readonly draftAngleDeg?: number;
      readonly draftNeutralFace?: "top" | "bottom";
      /** Extrude and revolve: the size as typed when it is an expression (`plate_h / 2`); the step is bound to it (HS-07). */
      readonly valueExpression?: string;
    },
    /** A finished sketch in the timeline to build from (the Part-environment Extrude / Revolve); absent commits the working sketch. */
    sourceSketchFeatureId?: string
  ): Promise<void> => {
    if (!Number.isFinite(valueMm) || valueMm <= 0) { setStatus("error"); setStatusText(operation === "revolve" ? "Enter a revolve angle between 1 and 360 degrees." : operation === "sweep" ? "Enter a positive sweep distance." : operation === "loft" ? "Enter a positive loft height." : "Enter a positive extrusion distance."); return; }
    if (operation === "sweep") {
      const direction = advancedParams?.sweepDirectionMm;
      const pathId = advancedParams?.sweepPathEntityId ?? advancedParams?.sweepPathSource?.entityIds[0] ?? (advancedParams?.sweepPathSource?.curve3d === true ? advancedParams.sweepPathSource.sketchId : undefined);
      if ((pathId === undefined || pathId.length === 0) && (direction === undefined || Math.hypot(direction[0], direction[1], direction[2]) < 1e-6)) {
        setStatus("error"); setStatusText("Sweep: pick a path entity or enter a non-zero direction."); return;
      }
    }
    if (operation === "loft") {
      const scale = advancedParams?.loftTopScale;
      const secondary = advancedParams?.loftSecondaryProfileIds;
      if (secondary !== undefined && secondary.length > 0) {
        // Two-profile loft: no top-scale required.
      } else if (scale === undefined || !Number.isFinite(scale) || scale <= 0) {
        setStatus("error"); setStatusText("Enter a positive loft top scale, or pick two profiles for a two-profile loft."); return;
      }
    }
    if (operation === "shell") {
      const thickness = advancedParams?.shellThicknessMm;
      if (thickness === undefined || !Number.isFinite(thickness) || thickness <= 0) { setStatus("error"); setStatusText("Enter a positive shell wall thickness."); return; }
    }
    if (operation === "draft") {
      const angle = advancedParams?.draftAngleDeg;
      if (angle === undefined || !Number.isFinite(angle) || angle <= 0 || angle >= 80) { setStatus("error"); setStatusText("Enter a draft angle between 0° and 80°."); return; }
    }
    if ((operation === "edge-fillet" || operation === "edge-chamfer") && (edge === undefined || edge.sizeMm <= 0)) {
      setStatus("error"); setStatusText(`Enter a positive ${operation === "edge-fillet" ? "fillet radius" : "chamfer distance"}.`); return;
    }
    // HS-12: a new step goes in at the rollback marker, so it cannot be built on a sketch that sits after it. Say so before anything is committed.
    {
      const at = designOf(projectRef.current);
      const order = sketchOrderProblem(at, [sourceSketchFeatureId ?? at.editingSketchId ?? undefined], at.rollbackIndex, "feature:new");
      if (order !== undefined && !order.ok) { const problem = order.diagnostics[0]; setStatus("error"); setStatusText(`${problem?.message ?? "That sketch is after the rollback marker."} ${problem?.recovery ?? ""}`.trim()); return; }
    }
    const sourceSketch = sourceSketchFeatureId === undefined ? undefined : designOf(projectRef.current).features.find((candidate) => candidate.id === sourceSketchFeatureId);
    if (sourceSketchFeatureId !== undefined && sourceSketch?.kind !== "sketch") { setStatus("error"); setStatusText("That sketch is not in the timeline any more."); return; }
    const profileSource = sourceSketch?.kind === "sketch" ? sourceSketch.sketch : projectRef.current.sketch;
    if (detectSketchProfiles(profileSource).length === 0) { setStatus("error"); setStatusText(`There is no closed region to build a solid from. ${explainNoProfiles(profileSource).join(" ")}`.trim()); return; }
    setStatus("working");
    setStatusText(`Building ${operation === "extrude" ? "extruded" : operation === "revolve" ? "revolved" : operation === "sweep" ? "swept" : operation === "loft" ? "lofted" : operation === "edge-fillet" ? "filleted" : operation === "edge-chamfer" ? "chamfered" : operation === "shell" ? "shelled" : operation === "helix" ? "helical" : operation === "thread" ? "threaded" : operation === "rib" ? "ribbed" : operation === "dome" ? "domed" : operation === "sheet-base" ? "sheet-metal base" : operation === "sheet-flange" ? "sheet-metal flange" : operation === "sheet-hem" ? "hemmed" : "drafted"} solid…`);
    // HS-25: finishing the working sketch and adding the solid are one command, so they become one project and one Undo step. `base` is the
    // project with the sketch finished but not yet recorded; the step is added to it and the result is pushed once at the end.
    const live = projectRef.current;
    let base = live;
    let sketchId = sourceSketchFeatureId;
    if (sketchId === undefined) {
      const prepared = await prepareWorkingSketchCommit();
      // A refused commit has already reported why (status and diagnostic); keep that message.
      if (prepared === undefined) return;
      base = prepared.project;
      sketchId = prepared.sketchFeatureId;
    }
    if (sketchId === undefined) return;
    const sketchFeature = designOf(base).features.find((feature) => feature.id === sketchId);
    if (sketchFeature?.kind !== "sketch") { setStatus("error"); setStatusText("The sketch feature could not be found in the timeline."); return; }
    const ordinal = designOf(base).features.filter((feature) => feature.kind === operation).length + 1;
    const targetBody = target === undefined ? undefined : base.part.generalBodies?.find((body) => body.id === target.bodyId);
    if (target !== undefined && targetBody === undefined) { setStatus("error"); setStatusText(`Pick the solid to ${target.mode} first. Create a solid with New body, then ${target.mode} with another sketch.`); return; }
    const bodyId = targetBody?.id ?? `general-body:${crypto.randomUUID()}`;
    const verb = target === undefined
      ? (operation === "extrude" ? "Extrude"
        : operation === "revolve" ? "Revolve"
          : operation === "sweep" ? "Sweep"
            : operation === "loft" ? "Loft"
              : operation === "edge-fillet" ? "Fillet"
                : operation === "edge-chamfer" ? "Chamfer"
                  : operation === "shell" ? "Shell"
                    : operation === "helix" ? "Helix"
                      : operation === "thread" ? "Thread"
                        : operation === "rib" ? "Rib"
                          : operation === "dome" ? "Dome"
                            : operation === "sheet-base" ? "Sheet base"
                              : operation === "sheet-flange" ? "Flange"
                                : operation === "sheet-hem" ? "Hem"
                                  : "Draft")
      : target.mode === "cut" ? "Cut" : target.mode === "intersect" ? "Intersect" : "Join";
    const plainFeature: DesignSolidFeature = {
      id: `feature:${operation}-${crypto.randomUUID()}`,
      name: `${verb} ${target === undefined ? ordinal : designOf(base).features.filter((candidate) => candidate.kind !== "sketch" && candidate.operation === target.mode).length + 1}`,
      kind: operation,
      suppressed: false,
      sketchFeatureId: sketchId,
      profileIds: selectedProfileIds,
      valueMm,
      bodyId,
      ...((operation === "extrude" || operation === "revolve") && direction !== "one-side" ? { direction } : {}),
      ...((operation === "extrude" || operation === "revolve") && direction === "two-side" && advancedParams?.secondValueMm !== undefined ? { secondValueMm: advancedParams.secondValueMm } : {}),
      ...(operation === "revolve" && advancedParams?.revolveAxis !== undefined ? { revolveAxis: advancedParams.revolveAxis } : {}),
      ...(operation === "revolve" && advancedParams?.thinWallMm !== undefined ? { thinWallMm: advancedParams.thinWallMm, thinSide: advancedParams.thinSide ?? "inside" } : {}),
      ...((operation === "extrude" || operation === "revolve") && advancedParams?.extent !== undefined && advancedParams.extentTarget !== undefined ? { extent: advancedParams.extent, extentTarget: advancedParams.extentTarget } : {}),
      ...(edge === undefined ? {} : { edge }),
      ...(target === undefined ? {} : { operation: target.mode }),
      ...(target?.extent === "through-all" && operation === "extrude" && target.mode === "cut" ? { extent: "through-all" as const } : {}),
      ...(operation === "sweep" && advancedParams?.sweepDirectionMm !== undefined && (advancedParams.sweepPathEntityId === undefined || advancedParams.sweepPathEntityId === "") && advancedParams.sweepPathSource === undefined ? { sweepDirectionMm: advancedParams.sweepDirectionMm } : {}),
      ...(operation === "sweep" && advancedParams?.sweepPathEntityId !== undefined && advancedParams.sweepPathEntityId !== "" ? { sweepPathEntityId: advancedParams.sweepPathEntityId } : {}),
      ...(operation === "sweep" && advancedParams?.sweepPathSource !== undefined ? sweepPathParams(advancedParams.sweepPathSource.sketchId, advancedParams.sweepPathSource.entityIds, sketchId, advancedParams.sweepPathSource.curve3d === true) : {}),
      ...(operation === "sweep" && advancedParams?.sweepTwistDeg !== undefined ? { sweepTwistDeg: advancedParams.sweepTwistDeg } : {}),
      ...(operation === "sweep" && advancedParams?.sweepFrameTransport === true ? { sweepFrameTransport: true } : {}),
      ...(operation === "loft" && advancedParams?.loftRailEntityId !== undefined && advancedParams.loftRailEntityId !== "" ? { loftRailEntityId: advancedParams.loftRailEntityId } : {}),
      ...(operation === "loft" && advancedParams?.loftTangencyWeight !== undefined ? { loftTangencyWeight: advancedParams.loftTangencyWeight } : {}),
      ...(operation === "helix" && advancedParams?.helixRadiusMm !== undefined ? { helixRadiusMm: advancedParams.helixRadiusMm } : {}),
      ...(operation === "helix" && advancedParams?.helixPitchMm !== undefined ? { helixPitchMm: advancedParams.helixPitchMm } : {}),
      ...(operation === "helix" && advancedParams?.helixTurns !== undefined ? { helixTurns: advancedParams.helixTurns } : {}),
      ...(operation === "helix" && advancedParams?.helixHandedness !== undefined ? { helixHandedness: advancedParams.helixHandedness } : {}),
      ...(operation === "thread" && advancedParams?.threadPitchMm !== undefined ? { threadPitchMm: advancedParams.threadPitchMm } : {}),
      ...(operation === "thread" && advancedParams?.threadTurns !== undefined ? { threadTurns: advancedParams.threadTurns } : {}),
      ...(operation === "thread" && advancedParams?.threadDepthMm !== undefined ? { threadDepthMm: advancedParams.threadDepthMm } : {}),
      ...(operation === "thread" && advancedParams?.threadHandedness !== undefined ? { threadHandedness: advancedParams.threadHandedness } : {}),
      ...(operation === "rib" && advancedParams?.ribThicknessMm !== undefined ? { ribThicknessMm: advancedParams.ribThicknessMm } : {}),
      ...(operation === "rib" && advancedParams?.ribDirection !== undefined ? { ribDirection: advancedParams.ribDirection } : {}),
      ...(operation === "dome" && advancedParams?.domeHeightMm !== undefined ? { domeHeightMm: advancedParams.domeHeightMm } : {}),
      ...((operation === "sheet-base" || operation === "sheet-flange" || operation === "sheet-hem") && advancedParams?.sheetThicknessMm !== undefined ? { sheetThicknessMm: advancedParams.sheetThicknessMm } : {}),
      ...((operation === "sheet-flange" || operation === "sheet-hem") && advancedParams?.sheetBendRadiusMm !== undefined ? { sheetBendRadiusMm: advancedParams.sheetBendRadiusMm } : {}),
      ...((operation === "sheet-flange" || operation === "sheet-hem") && advancedParams?.flangeLengthMm !== undefined ? { flangeLengthMm: advancedParams.flangeLengthMm } : {}),
      ...(operation === "sheet-flange" && advancedParams?.flangeAngleDeg !== undefined ? { flangeAngleDeg: advancedParams.flangeAngleDeg } : {}),
      ...(operation === "sheet-hem" && advancedParams?.hemStyle !== undefined ? { hemStyle: advancedParams.hemStyle } : {}),
      ...(operation === "loft" && advancedParams?.loftTopScale !== undefined ? { loftTopScale: advancedParams.loftTopScale } : {}),
      ...(operation === "loft" && advancedParams?.loftSecondaryProfileIds !== undefined && advancedParams.loftSecondaryProfileIds.length > 0 ? { loftSecondaryProfileIds: advancedParams.loftSecondaryProfileIds } : {}),
      ...(operation === "loft" && advancedParams?.loftContinuity !== undefined ? { loftContinuity: advancedParams.loftContinuity } : {}),
      ...(operation === "shell" && advancedParams?.shellThicknessMm !== undefined ? { shellThicknessMm: advancedParams.shellThicknessMm } : {}),
      ...(operation === "shell" && advancedParams?.shellOpenFace !== undefined ? { shellOpenFace: advancedParams.shellOpenFace } : {}),
      ...(operation === "draft" && advancedParams?.draftAngleDeg !== undefined ? { draftAngleDeg: advancedParams.draftAngleDeg } : {}),
      ...(operation === "draft" && advancedParams?.draftNeutralFace !== undefined ? { draftNeutralFace: advancedParams.draftNeutralFace } : {})
    };
    // HS-07: a size typed as an expression stays bound to it, so the new step follows its parameters.
    let feature = plainFeature;
    if (advancedParams?.valueExpression !== undefined && (operation === "extrude" || operation === "revolve")) {
      const bound = bindTypedSize(base, plainFeature, advancedParams.valueExpression);
      if (!bound.ok) { setStatus("error"); setStatusText(`${verb}: ${bound.message}`); return; }
      feature = bound.feature;
    }
    // A join or cut builds its solid as a tool and combines it with the current shape of the body it modifies.
    // A through-all cut is sized across the target body here, the same way the timeline replay sizes it.
    // A "to" extent is measured from the target now, the same way the timeline replay measures it; the step keeps the measured value as its fallback.
    const reached = isToExtent(feature.extent)
      ? await resolveExtent(feature, sketchFeature, { bodyOf: (id) => base.part.generalBodies?.find((candidate) => candidate.id === id) }, (probe) => rebuildSolidFeature(probe, sketchFeature, targetBody?.color))
      : undefined;
    if (reached !== undefined && !reached.ok) { setStatus("error"); setStatusText(reached.message); return; }
    const sized = reached?.ok === true ? reached.step : feature.extent === "through-all" && targetBody !== undefined ? throughAllOverride(feature, sketchFeature, targetBody) : feature;
    const stored: DesignSolidFeature = reached?.ok === true ? { ...feature, valueMm: reached.step.valueMm } : feature;
    const built = await rebuildSolidFeature(target === undefined ? sized : { ...sized, bodyId: `${feature.id}:tool` }, sketchFeature, targetBody?.color, sketchLookupOf(designOf(base)));
    const rebuilt = built.ok && reached?.ok === true && reached.trim !== undefined ? await trimToFace(built.body, reached.trim) : built;
    if (!rebuilt.ok) { setStatus("error"); setStatusText(rebuilt.message); return; }
    // A new body is named "Body N" (a step's name is the step's, not the body's); a join or cut keeps the name of the body it changes.
    let resultBody = target === undefined ? { ...rebuilt.body, name: nextBodyName((base.part.generalBodies ?? []).map((body) => body.name)) } : rebuilt.body;
    if (targetBody !== undefined && target !== undefined) {
      const combined = await combineGeneralBodies({ target: targetBody, tool: rebuilt.body, mode: target.mode, bodyId: targetBody.id, name: targetBody.name, ...(target.mode === "cut" ? { allowSplit: true } : {}) });
      if (!combined.ok) { setStatus("error"); setStatusText(`${verb} did not change the solid: ${combined.message}`); return; }
      resultBody = { ...combined.body, color: targetBody.color };
      // A cut that severs the solid keeps every piece: the step is added through a replay, which files the other pieces as bodies.
      if ((combined.pieces ?? []).length > 0) {
        if (!stillCurrent(live)) return;
        if (await commitWithReplay({ kind: "add-design-solid", feature, body: resultBody }, feature.id, false, { from: base })) { switchWorkspace("part"); setSelectedId(bodyId); setStatus("ready"); }
        return;
      }
    }
    if (!sameDesign(projectRef.current, live)) { setStatus("ready"); setStatusText("The design changed while the solid was building, so it was not added. Try it again."); return; }
    const added = applyIntent(base, { kind: "add-design-solid", feature: stored, body: resultBody });
    if (!added.ok) { setStatus("error"); setStatusText(added.message); return; }
    pushProject(onCurrentView(added.value.project, live, projectRef.current));
    setDiagnostic(undefined);
    {
      switchWorkspace("part");
      setSelectedId(bodyId);
      setStatus("ready");
      const brep = resultBody.brep;
      const detail = brep !== undefined
        ? `${brep.origin === "mesh-boolean" ? "Boolean mesh" : "B-rep"} solid · ${brep.topology.vertices} vertices · ${brep.topology.edges} edges · ${brep.topology.faces} named faces`
        : `general mesh solid (${resultBody.positionsMm.length / 3} vertices)`;
      setStatusText(target === undefined
        ? `Added ${feature.name} to the timeline as a ${detail}. Double-click it in the timeline to edit, or edit the sketch and it rebuilds.`
        : `Added ${feature.name} to the timeline: ${target.mode === "cut" ? "cut from" : target.mode === "intersect" ? "intersected with" : "joined to"} ${targetBody?.name ?? "the solid"} (${detail}). Edit the step or its sketch and the solid is rebuilt in order.`);
    }
  };

  /**
   * PT-05 / PT-06: start Extrude or Revolve in the Part environment (ribbon, E, right-click) on a finished sketch. ONE modeless
   * command panel replaces the browser prompts: the sketch (the selected or newest one, a choice when several), the profiles
   * (a check list with each area), the distance or angle (numbers, units, expressions, parameter names), the direction and the
   * operation (New body, Join, Cut, Intersect; Join by default when the result touches a solid). OK builds the same feature
   * record, through the same builder, as the sketch palette, so editing and replay are identical (see part-create-panel.ts).
   */
  const startPartCreate = async (kind: PartCreateKind, preferredSketchFeatureId?: string): Promise<void> => {
    const plan = partCreateReopenPlan(partCreatePanelRef.current, kind);
    if (plan.kind === "keep") { setStatus("ready"); setStatusText(plan.message); return; }
    const opened = openPartCreate(kind, designOf(projectRef.current), { preferredSketchId: preferredSketchFeatureId, selectedSketchId: selectedTimelineFeature?.kind === "sketch" ? selectedTimelineFeature.id : undefined });
    if (!opened.ok) { setStatus("ready"); setStatusText(opened.message); return; }
    // The shared command panel and the docked Edit panel give way, and the new command says what it cancelled.
    const cancelled = commandPanelRef.current;
    if (cancelled !== null) setCommandPanel(null);
    setFeatureEdit(undefined);
    if (projectRef.current.activeWorkspace !== "part") switchWorkspace("part");
    setPartCreate(opened.state);
    setStatus("ready");
    setStatusText(`${plan.note}${cancelled === null ? "" : `${panelTitle(cancelled)} cancelled — nothing changed. `}${partCreateTitle(kind)}: tick the profiles, type the ${kind === "extrude" ? "distance" : "angle"}, choose the operation, Enter commits (Esc cancels).`);
  };
  partCreateRef.current = (kind, preferredSketchFeatureId) => { void startPartCreate(kind, preferredSketchFeatureId); };

  const cancelPartCreate = (): void => {
    const open = partCreatePanelRef.current;
    if (open === null) return;
    if (partCreateCommittingRef.current) modelRebuild.cancel();
    partCreatePanelRef.current = null;
    setPartCreate(null);
    setStatus("ready");
    setStatusText(`${partCreateTitle(open.kind)} cancelled; nothing changed.`);
  };

  /** OK or Enter on the Extrude / Revolve panel: the typed values become one request (or a message under the rows), and the solid is built like the palette's. */
  const commitPartCreate = async (): Promise<void> => {
    const state = partCreatePanelRef.current;
    // A second Enter or click while the first is still building is ignored, so one press makes one step.
    if (state === null || partCreateCommittingRef.current) return;
    partCreateCommittingRef.current = true;
    try {
      const before = projectRef.current;
      // An operation left on its default is settled by a fresh touch test, so a quick Enter never builds a separate body beside a solid the result meets.
      const touchingIds = state.operation === undefined ? await probeTouchingIds(state, before) : state.touchingIds;
      const planned = planPartCreate(state, { project: projectRef.current, selectedId, touchingIds });
      if (!planned.ok) { setPartCreate((current) => (current === null ? current : partCreateWithError(current, planned.message))); return; }
      const request = planned.request;
      const advanced = { ...(request.valueExpression === undefined ? {} : { valueExpression: request.valueExpression }), ...(request.secondValueMm === undefined ? {} : { secondValueMm: request.secondValueMm }) };
      try {
        await createGeneralSolid(request.profileIds, "xy", request.kind, request.value, undefined, request.direction, request.target, Object.keys(advanced).length === 0 ? undefined : advanced, request.sketchId);
      } catch (error) {
        setStatus("error");
        setStatusText(describeFailure(error, "Creating the solid"));
      }
      // A solid that was not built leaves the panel open with its values, so the numbers are not lost; the status bar says why.
      if (projectRef.current.revision === before.revision) setPartCreate((current) => (current === null ? current : partCreateWithError(current, "Nothing was added. The status bar below says why; change a value and press OK again.")));
      else { partCreatePanelRef.current = null; setPartCreate(null); }
    } finally {
      partCreateCommittingRef.current = false;
    }
  };

  /** What else is running when Esc is pressed, so a panel closes only when it is the innermost thing open (esc-order.ts). */
  const escapeFlags = (): EscapeAppFlags => ({
    pendingPick: pickRef.current !== null,
    toolRunning: projectRef.current.activeWorkspace === "sketch",
    commandPanelOpen: commandPanelRef.current !== null,
    partCreateOpen: partCreatePanelRef.current !== null,
    busy: panelBusyRef.current || partCreateCommittingRef.current
  });
  usePartCreateSession({ state: partCreate, setState: setPartCreate, projectRef, bodies: project.part.generalBodies, workspace: project.activeWorkspace, projectId: project.id, flags: escapeFlags, onCommit: () => void commitPartCreate(), onCancel: cancelPartCreate });
  const partCreateSketches = useMemo(() => (partCreate === null ? [] : createSketchChoices(designOf(project))), [partCreate === null, project]);
  // An Edit Feature panel opened over the Extrude / Revolve panel replaces it, saying so.
  useEffect(() => {
    if (featureEdit === undefined || partCreatePanelRef.current === null) return;
    const open = partCreatePanelRef.current;
    partCreatePanelRef.current = null;
    setPartCreate(null);
    setStatusText(`${partCreateTitle(open.kind)} cancelled — nothing changed.`);
  }, [featureEdit]);

  /**
   * Applies an operation and then replays the timeline, as one undo step. Used when the design has joins or cuts, because
   * suppressing, rolling back, deleting or editing a step then changes the shape of a body, not only whether it is shown.
   * With `mustApply`, the change is refused (nothing is applied) when that feature cannot be rebuilt.
   */
  const commitWithReplay = async (intent: OperationIntent, mustApply?: string, forceReplay = false, options: { readonly from?: WorkbenchProject; readonly alsoApply?: readonly OperationIntent[] } = {}): Promise<boolean> => {
    // `from` is a project the caller worked out but has not recorded (a sketch finished by the same command); `alsoApply` are the
    // command's other changes (hiding a consumed tool). Everything lands as ONE project, so one Undo takes back the whole command (HS-25).
    // Two replays at once would each start from the same design and the second would only be thrown away.
    if (modelRebuild.state().pending > 0) { setStatusText("The last change is still rebuilding. Wait for it to finish, or press Cancel."); return false; }
    const live = projectRef.current;
    const before = options.from ?? live;
    const first = applyWorkbenchOperation(before, { ...intent, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: before.revision } as WorkbenchOperation);
    if (!first.ok) {
      const problem = first.diagnostics[0];
      setDiagnostic(problem === undefined ? undefined : { code: problem.code, message: problem.message, recovery: problem.recovery });
      setStatus("error");
      setStatusText(problem?.message ?? "The project operation was rejected.");
      return false;
    }
    let next = first.value.project;
    let summary = first.value.summary;
    if (hasModifiers(next) || hasModifiers(before) || forceReplay) {
      setStatus("working");
      setStatusText("Rebuilding the timeline…");
      // Projected 3D curves read the sketches as they are now; a sweep along one is rebuilt from the curve's new result.
      next = followCurves3d(next);
      const results = await replayAllBodies(next);
      if (!sameDesign(projectRef.current, live)) { setStatus("ready"); setStatusText("The design changed while it was rebuilding, so that edit was not applied. Try it again."); return false; }
      const blocked = mustApply === undefined ? undefined : results.find((result) => result.featureId === mustApply && isRebuildFailure(result));
      if (blocked?.message !== undefined) { setStatus("error"); setStatusText(`Not applied: ${blocked.message}`); return false; }
      if (results.length > 0) {
        const second = applyWorkbenchOperation(next, { kind: "regenerate-design", results, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: next.revision } as WorkbenchOperation);
        if (second.ok) {
          next = second.value.project;
          // A sketch that projected one of the rebuilt solids but has no step yet is not replayed by any of them: refresh its curves by sketch.
          const loose = await refreshLooseSketchProjections(next);
          if (!sameDesign(projectRef.current, live)) { setStatus("ready"); setStatusText("The design changed while it was rebuilding, so that edit was not applied. Try it again."); return false; }
          if (loose.length > 0) {
            const third = applyWorkbenchOperation(next, { kind: "regenerate-design", results: [], sketchCurves: loose, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: next.revision } as WorkbenchOperation);
            if (third.ok) next = third.value.project;
          }
          // Projected 3D curves follow the solids that were just rebuilt (a sweep along one is rebuilt again).
          next = await settleCurves3d(next);
          if (!sameDesign(projectRef.current, live)) { setStatus("ready"); setStatusText("The design changed while it was rebuilding, so that edit was not applied. Try it again."); return false; }
          const failed = results.filter(isRebuildFailure);
          if (failed.length > 0) summary = `${summary} ${failed.length} step${failed.length === 1 ? "" : "s"} could not be applied: ${failed[0]!.message}`;
          const noted = results.find((result) => isRebuildNote(result.message));
          if (noted !== undefined) summary = `${summary} ${noted.message}`;
        }
      }
    }
    for (const extra of options.alsoApply ?? []) {
      const applied = applyWorkbenchOperation(next, { ...extra, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: next.revision } as WorkbenchOperation);
      if (applied.ok) next = applied.value.project;
    }
    pushProject(onCurrentView(next, live, projectRef.current));
    setDiagnostic(undefined);
    setStatus("ready");
    setStatusText(summary);
    return true;
  };

  /** 3D path and Project to surface: the two docked panels, the picks and marker drags that feed them, and their commits (curve3d-tools.tsx). */
  const curveTools = useCurve3dTools({
    project, projectRef, viewportRef, pickRef, azimuthDeg: viewportState.azimuthDeg, elevationDeg: viewportState.elevationDeg,
    commit: commitWithReplay, say: (message, failed = false) => { setStatus(failed ? "error" : "ready"); setStatusText(message); }, busy: status === "working", escapeFlags
  });

  /** Face-driven edits (general shell, draft, offset region, replace face): pick faces in the viewport, then record a replayable step. */
  const bodyEditHandlers = createBodyEditHandlers({
    project: () => projectRef.current,
    selectedBodyId: () => selectedId,
    pick: requestViewportPick,
    commit: commitWithReplay,
    say: (state, text) => { setStatus(state); setStatusText(text); },
    ask: (label, defaultValue) => typeof window === "undefined" ? defaultValue : window.prompt(label, defaultValue),
    select: setSelectedId,
    showGuides: (guides) => viewportRef.current?.setGuideSegments(guides),
    replaceMesh: (body, label, positionsMm, indices) => {
      const { feature: _feature, brep: _brep, ...keep } = body;
      void _feature; void _brep;
      return applyProjectOperation({ kind: "modify-general-body", targetBodyId: body.id, modifier: "shell", label, body: { ...keep, positionsMm: Array.from(positionsMm), indices: Array.from(indices) } });
    }
  });
  const handleBodyEdit = (mode: BodyEditMode): void => {
    // Shell runs through the shared command panel (PT-06); the other face-driven edits keep their pick-and-ask flow for now.
    if (mode === "shell") { openPanelFor("shell"); return; }
    void bodyEditHandlers.run(mode);
  };

  /**
   * Compute All (Ctrl+B): rebuilds every body from its steps in timeline order and records the result as one undo step. It is the way to
   * be sure nothing is stale (a body sketched on another body's face, a step that was not rebuilt after an edit) and it reports which
   * steps cannot compute, with their reasons, without removing them.
   */
  computeAllRef.current = async (): Promise<void> => {
    const before = projectRef.current;
    const history = designOf(before);
    if (history.features.length === 0) { setStatus("ready"); setStatusText("Compute All: the timeline is empty, so there is nothing to rebuild."); return; }
    if (status === "working") return;
    setStatus("working");
    setStatusText("Computing all steps of the timeline…");
    // Sketches placed on construction planes first move onto the planes as they are now.
    const planeFrames = planeFollowFrames(before);
    const followedPlanes = planeFrames.length === 0 ? undefined : applyWorkbenchOperation(before, { kind: "follow-design-planes", frames: planeFrames, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: before.revision } as WorkbenchOperation);
    const start = followCurves3d(followedPlanes?.ok === true ? followedPlanes.value.project : before);
    const results = await replayAllBodies(start);
    if (!sameDesign(projectRef.current, before)) { setStatus("ready"); setStatusText("The design changed while it was rebuilding, so Compute All was not applied. Run it again."); return; }
    let next = start;
    if (results.length > 0) {
      const applied = applyWorkbenchOperation(next, { kind: "regenerate-design", results, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: next.revision } as WorkbenchOperation);
      if (applied.ok) next = applied.value.project;
      const loose = await refreshLooseSketchProjections(next);
      if (!sameDesign(projectRef.current, before)) { setStatus("ready"); setStatusText("The design changed while it was rebuilding, so Compute All was not applied. Run it again."); return; }
      if (loose.length > 0) {
        const refreshed = applyWorkbenchOperation(next, { kind: "regenerate-design", results: [], sketchCurves: loose, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: next.revision } as WorkbenchOperation);
        if (refreshed.ok) next = refreshed.value.project;
      }
      next = await settleCurves3d(next);
    }
    if (next !== before) pushProject(onCurrentView(next, before, projectRef.current));
    const failed = results.filter(isRebuildFailure);
    setDiagnostic(undefined);
    setStatus(failed.length > 0 ? "error" : "ready");
    setStatusText(failed.length > 0
      ? `Compute All rebuilt ${results.length - failed.length} of ${results.length} bod${results.length === 1 ? "y" : "ies"}; ${failed.length} could not be computed: ${failed[0]!.message}`
      : `Compute All rebuilt ${results.length} bod${results.length === 1 ? "y" : "ies"} from ${history.features.length} timeline step${history.features.length === 1 ? "" : "s"}. Ctrl+Z undoes it.`);
  };

  /** A timeline change that only shows or hides solids is cheap; once a body has joins or cuts it is replayed with the change. */
  const timelineOperation = (intent: OperationIntent, then?: () => void): void => {
    if (hasModifiers(projectRef.current)) { void commitWithReplay(intent).then((ok) => { if (ok) then?.(); }); return; }
    if (applyProjectOperation(intent)) then?.();
  };

  /** Applies an edited timeline solid: rebuilds it from its sketch with the new parameters. */
  const updateTimelineSolid = async (next: DesignSolidFeature): Promise<void> => {
    // A construction plane, axis, point or primitive has no sketch to rebuild from: the step is replaced and the sketches placed on planes follow.
    if (isReferenceKind(next.kind)) {
      setStatus("working");
      const applied = await applyReferenceEdit({ project: () => projectRef.current, commit: commitWithReplay, refuse: (message) => { setStatus("error"); setStatusText(message); } }, next);
      if (applied) setFeatureEdit(undefined);
      return;
    }
    const history = designOf(projectRef.current);
    const sketchFeature = history.features.find((feature) => feature.id === next.sketchFeatureId);
    if (sketchFeature?.kind !== "sketch") { setStatus("error"); setStatusText(`${next.name}: the sketch it was built on was deleted. Choose another sketch in the Edit panel, or delete the step.`); return; }
    setStatus("working");
    const existing = projectRef.current.part.generalBodies?.find((body) => body.id === next.bodyId);
    // With expressions in play, other steps may follow this edit (a hole depth that uses Extrude1.distance), so every body is replayed.
    const replayAll = usesExpressions(projectRef.current) || next.expressions !== undefined;
    if ((hasModifiers(projectRef.current) || replayAll) && existing !== undefined) {
      // The body is shaped by several steps, so the edit is applied and the whole body replayed, as one undo step.
      if (await commitWithReplay({ kind: "update-design-solid", feature: next, body: existing }, next.id, replayAll)) setFeatureEdit(undefined);
      return;
    }
    const started = projectRef.current;
    const rebuilt = await rebuildSolidFeature(next, sketchFeature, existing?.color, sketchLookupOf(designOf(started)));
    if (!rebuilt.ok) { setStatus("error"); setStatusText(rebuilt.message); return; }
    if (!stillCurrent(started)) return;
    if (applyProjectOperation({ kind: "update-design-solid", feature: next, body: rebuilt.body })) setFeatureEdit(undefined);
  };

  /**
   * Applies the Change Parameters table: the project re-evaluates every bound number, then every body is replayed and the results are
   * applied with regenerate-design, as one undo step. Resolves to the project's refusal message, or undefined when it was applied.
   */
  const changeParameters = async (parameters: readonly DesignParameter[], renames: readonly { readonly from: string; readonly to: string }[], modelValues: readonly ModelValueEdit[] = [], keepOpen = false): Promise<string | undefined> => {
    const before = projectRef.current;
    const intent: OperationIntent = { kind: "set-design-parameters", parameters, renames, ...(modelValues.length === 0 ? {} : { modelValues }) };
    const dry = applyWorkbenchOperation(before, { ...intent, operationId: `operation:ui-${crypto.randomUUID()}`, expectedRevision: before.revision } as WorkbenchOperation);
    if (!dry.ok) return dry.diagnostics[0]?.message ?? "The parameter table was refused.";
    if (await commitWithReplay(intent, undefined, true)) { if (!keepOpen) setParametersOpen(false); return undefined; }
    return "The design changed while it was rebuilding, so the parameters were not applied. Try again.";
  };

  /**
   * A typed number sets the dimension as before. Typed text that is not a number is an expression (`plate_w / 2`): it is checked against
   * the project's parameters first, and the dimension is bound to it, so it follows the parameters from then on.
   */
  const setSketchDimension = (entityId: string, dimension: SketchDimensionName, valueMm: number, extra?: { readonly secondEntityId?: string; readonly driven?: boolean; readonly expression?: string; readonly doubled?: boolean }): void => {
    const { expression, ...rest } = extra ?? {};
    if (expression === undefined) { applyProjectOperation({ kind: "set-sketch-dimension", entityId, dimension, valueMm, ...rest }); return; }
    const preview = previewSketchDimensionExpression(projectRef.current, dimension, expression);
    if (!preview.ok) { setStatus("error"); setStatusText(`That dimension expression does not work: ${preview.message}${preview.position === undefined ? "" : ` (character ${preview.position + 1})`}`); return; }
    applyProjectOperation({ kind: "set-sketch-dimension", entityId, dimension, valueMm: preview.value, expression, ...rest });
  };

  /** HS-07: the number a typed size (a parameter name or formula) gives for a new Extrude (distance) or Revolve (angle). */
  const previewSolidValue = (operation: "extrude" | "revolve", text: string): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly message: string } => {
    const history = designOf(projectRef.current);
    const probe: DesignSolidFeature = { id: `feature:${operation}-size-probe`, name: operation === "revolve" ? "Revolve" : "Extrude", kind: operation, suppressed: false, sketchFeatureId: history.editingSketchId ?? "feature:sketch-probe", profileIds: [], valueMm: 1, bodyId: "general-body:size-probe" };
    const preview = previewFieldExpression(projectRef.current, probe, operation === "extrude" ? "distance" : "angle", text);
    return preview.ok ? { ok: true, value: preview.value } : { ok: false, message: preview.message };
  };

  /** A timeline sketch is reopened for editing; a solid opens its parameter dialog. */
  const editTimelineFeature = (feature: DesignFeature): void => {
    if (feature.kind === "sketch") {
      // Reopening replaces the working sketch with the timeline's snapshot, so unfinished work is committed first (and can be undone), in one step.
      void (async () => {
        lastSketchCommitRef.current = undefined;
        const kept = await commitWorkingSketch([{ kind: "edit-design-sketch", featureId: feature.id }]);
        const outcome = lastSketchCommit();
        if (kept === undefined && outcome === undefined) return;
        if (outcome === undefined) return;
        setStatus(outcome.failed.length > 0 ? "error" : "ready");
        setStatusText(outcome.failed.length > 0
          ? `Reopened ${feature.name}, but ${outcome.failed.length} timeline step${outcome.failed.length === 1 ? "" : "s"} could not be rebuilt from your unfinished edits: ${outcome.failed[0]!.message}`
          : `Reopened ${feature.name} for editing.${outcome.sketchFeatureId !== undefined && outcome.sketchFeatureId !== feature.id ? " Your unfinished sketch work was kept in the timeline first (Ctrl+Z undoes both)." : ""}`);
      })();
      return;
    }
    if (feature.kind === "pattern") { openPatternEdit(feature); return; }
    // A 3D path or a projected curve reopens its own panel with its points or its projection.
    if (curveTools.edit(feature)) return;
    // Fillet / Chamfer, the general Shell and Hole reopen the same command panel they were created with (PT-06).
    const editedBody = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === feature.bodyId);
    const bodyName = editedBody?.name;
    // A hole placed from faces names the faces it is measured from and offers the others (HS-15 review).
    const holeRefs = feature.kind === "hole" && feature.holePlacement !== undefined && editedBody !== undefined ? placementReferences(feature.holePlacement, editedBody) : undefined;
    const panelState = openCommandPanelForEdit(feature, bodyName, holeRefs);
    if (panelState !== undefined) { setCommandPanel(panelState); return; }
    setFeatureEdit(feature);
  };

  /**
   * Create Sketch on an origin plane from a right-click: the working sketch's unrecorded work goes into the timeline first, then a new
   * empty sketch starts on the plane. Both are one project, so one Undo takes back the whole step and no finished sketch is moved.
   */
  const startSketchOnPlane = (plane: "datum:xy" | "datum:xz" | "datum:yz", placement: { readonly offsetMm?: number; readonly face?: SketchPlaneFaceRef; readonly frame?: SketchPlaneFrame } = {}, note = ""): void => {
    void (async () => {
      lastSketchCommitRef.current = undefined;
      await commitWorkingSketch([{ kind: "new-design-sketch", plane, ...placement }]);
      const outcome = lastSketchCommit();
      if (outcome === undefined) return;
      setSelectedId(null);
      planeOfferRef.current = { offered: true, finishedSinceOffer: false };
      if (outcome.failed.length > 0) return;
      setStatus("ready");
      setStatusText(`New sketch started${note}. ${describeSketchPlane(projectRef.current.sketch).status}${outcome.sketchFeatureId === undefined ? "" : " The previous sketch is in the timeline."}`);
    })();
  };

  /** Create Sketch on a face of a solid that was clicked or selected: a new sketch on that face, or the reason the face cannot take one. */
  const startSketchOnFace = (body: GeneralSolidBody, pick: FacePick): boolean => {
    const picked = sketchPlaneOfFace(body, pick);
    if (!picked.ok) { setStatus("ready"); setStatusText(`Create Sketch: ${picked.message}`); return false; }
    startSketchOnPlane(picked.plane, placementOfPickedPlane(picked), ` on ${picked.label}${picked.follows ? " (it follows the face)" : " (it stays here if the solid changes)"}`);
    return true;
  };

  /** New Sketch: on the face or origin plane that is already selected in the Part view; otherwise the plane dialog asks. */
  const beginNewSketch = (): void => {
    const current = projectRef.current;
    if (current.activeWorkspace === "part") {
      const body = selectedFace === null ? undefined : (current.part.generalBodies ?? []).find((candidate) => candidate.id === selectedFace.bodyId);
      if (body !== undefined && selectedFace !== null) { startSketchOnFace(body, { faceIndex: selectedFace.faceIndex }); return; }
      if (selectedId === "datum:xy" || selectedId === "datum:xz" || selectedId === "datum:yz") { startSketchOnPlane(selectedId); return; }
    }
    openSketchPlaneDialog("new");
  };

  /** The plane dialog's "click a face on the model": the dialog closes, the next click on a solid in the 3D view chooses the face. */
  const pickFaceForSketch = async (): Promise<void> => {
    setSketchPlaneDialogOpen(false);
    if (projectRef.current.activeWorkspace !== "part") switchWorkspace("part");
    let viewport = viewportRef.current;
    for (let attempt = 0; viewport === undefined && attempt < 60; attempt += 1) { await new Promise<void>((resolve) => window.setTimeout(resolve, 50)); viewport = viewportRef.current; }
    if (viewport === undefined) { setStatus("error"); setStatusText("Create Sketch: the 3D view did not open, so no face could be clicked. Choose a plane from the list instead."); return; }
    const picked = await requestViewportPick("Create Sketch: click a flat face of a solid");
    if (picked === null) { setStatus("ready"); setStatusText("Create Sketch cancelled."); return; }
    const body = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === picked.semanticId);
    if (body === undefined) { setStatus("ready"); setStatusText("Create Sketch: that is not a solid body. Click a flat face of a solid, or choose a plane from the list."); return; }
    startSketchOnFace(body, { faceIndex: picked.faceIndex ?? null, pointMm: picked.pointMm });
  };

  // The unit is a property of the project (saved with it, restored on open) and is remembered for the next session; the CAD document follows.
  const changeUnit = async (unit: DisplayUnit): Promise<void> => {
    rememberDisplayUnit(unit);
    if (projectRef.current.displayUnit !== unit) pushProject(withDisplayUnit(projectRef.current, unit));
  };

  const followDocumentUnit = async (unit: DisplayUnit): Promise<void> => {
    if (unit === documentRef.current.displayUnit || clientRef.current === undefined) return;
    setStatus("working");
    const response = await clientRef.current.commit(documentRef.current.revision, { protocolVersion: 1, kind: "set-display-unit", commandId: `command:display-unit-${crypto.randomUUID()}`, expectedRevision: documentRef.current.revision, displayUnit: unit }).catch(() => undefined);
    if (response !== undefined) acceptResponse(response);
  };

  // Whatever the project says (or, when it says nothing, the unit chosen last time) is what the CAD document shows.
  useEffect(() => {
    const wanted = unitToShow(project, document.displayUnit);
    if (wanted !== document.displayUnit) void followDocumentUnit(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.displayUnit, project.id, document.displayUnit, document.id]);

  const moveHistory = async (direction: "undo" | "redo"): Promise<boolean> => {
    const client = clientRef.current;
    if (client === undefined) { workerHistoryBusyRef.current = false; return false; }
    setStatus("working");
    const response = await client.history(documentRef.current.revision, direction, `command:${direction}-${crypto.randomUUID()}`).catch(() => undefined);
    // Navigation, not a new edit: suppress a chronological marker while the worker reverts/replays.
    workerNavigatingRef.current = true;
    let moved = false;
    try { moved = response !== undefined && acceptResponse(response); }
    finally { workerNavigatingRef.current = false; workerHistoryBusyRef.current = false; }
    return moved;
  };

  const moveProjectHistory = (direction: "undo" | "redo"): boolean => {
    const delta = direction === "undo" ? -1 : 1;
    const nextIndex = projectHistoryIndexRef.current + delta;
    if (nextIndex < 0 || nextIndex >= projectHistoryRef.current.length) return false;
    projectHistoryIndexRef.current = nextIndex;
    const stored = projectHistoryRef.current[nextIndex]!;
    // Preserve the user's current workspace across history navigation: activeWorkspace is a
    // view concern baked into each snapshot, so a broad undo/redo must not yank the user into
    // whatever workspace was active when that revision was recorded.
    const preservedWorkspace = projectRef.current.activeWorkspace;
    // Qualified part parameters are owned by the worker lane, so a broad restore must keep the
    // current worker values instead of reinstating whatever they were when this broad revision
    // was recorded (which would clobber worker state and desync the lanes).
    const currentPart = projectRef.current.part;
    const next = {
      ...stored,
      activeWorkspace: preservedWorkspace,
      part: { ...stored.part, widthMm: currentPart.widthMm, heightMm: currentPart.heightMm, thicknessMm: currentPart.thicknessMm, holeDiameterMm: currentPart.holeDiameterMm }
    };
    projectRef.current = next;
    setProject(next);
    setProjectUndoDepth(nextIndex);
    setProjectRedoDepth(projectHistoryRef.current.length - nextIndex - 1);
    void persistBroadProject(next).catch(() => undefined);
    // A successful restore supersedes any prior rejected-operation error state.
    setDiagnostic(undefined);
    setStatus("ready");
    setStatusText(`${direction === "undo" ? "Restored prior" : "Restored next"} broad project revision ${next.revision}.`);
    return true;
  };

  const serializeProjectText = (): string => serializeWorkbenchProject(projectRef.current);

  const prepareQualifiedWorker = async (next: WorkbenchProject): Promise<PreparedQualifiedWorker | undefined> => {
    let active = false;
    const candidate = new GeometryWorkerClient((message) => { if (active) restoreAfterFailure(message); });
    try {
      const candidateDocument = createQualifiedPartDocument(next, `document:${crypto.randomUUID()}`, documentRef.current.displayUnit);
      const response = await candidate.bootstrap(candidateDocument, false, null);
      if (response.status === "error") {
        candidate.dispose();
        acceptResponse(response);
        return undefined;
      }
      if (response.kind !== "model") {
        candidate.dispose();
        throw new Error("The qualified geometry worker did not return a synchronized model snapshot.");
      }
      return { client: candidate, response, activate: () => { active = true; } };
    } catch (error) {
      candidate.dispose();
      throw error;
    }
  };

  const activateQualifiedWorker = (prepared: PreparedQualifiedWorker): void => {
    const previous = clientRef.current;
    clientRef.current = prepared.client;
    prepared.activate();
    previous?.dispose();
    // Loading a project re-establishes a fresh baseline, not a new undoable edit.
    workerNavigatingRef.current = true;
    try { acceptModel(prepared.response); }
    finally { workerNavigatingRef.current = false; }
  };

  const saveVisibleProject = async (mode: "save" | "save-as" | "copy", suggestedName: string): Promise<void> => {
    const current = projectRef.current;
    const outcome = await saveProjectText(serializeProjectText(), {
      mode,
      suggestedName,
      projectName: current.name,
      revision: current.revision
    });
    await refreshFileWorkspace();
    // A copy leaves the working file unsaved; Save and Save-as make this revision the saved one.
    if (mode !== "copy") markProjectSaved(current.revision);
    setStatus("ready");
    setStatusText(`${outcome.fileName} saved to ${outcome.destination === "workspace" ? `${outcome.workspaceName ?? "PS CAD Studio"} / Projects` : outcome.destination === "file-picker" ? "the approved file location" : "Downloads"}.`);
  };

  const saveAll = async (): Promise<void> => {
    setStatus("working");
    try {
      await queueProjectTransition(async () => {
        await persistBroadProject(projectRef.current);
        const response = await clientRef.current?.persist(documentRef.current.revision);
        if (response !== undefined && !acceptResponse(response)) return;
        await saveVisibleProject("save", fileWorkspaceStatus.currentFileName ?? projectRef.current.name);
      });
    } catch (error) {
      if (isAbortError(error)) { setStatus("ready"); setStatusText("Save cancelled; the browser recovery copy is still current."); return; }
      setStatus("error"); setStatusText(fileErrorText(error, "Local save failed."));
    }
  };

  const openProjectPayload = async (payload: ProjectFilePayload): Promise<void> => {
    await queueProjectTransition(async () => {
      const parsed = parseWorkbenchProjectText(payload.text);
      if (!parsed.ok) {
        const first = parsed.diagnostics[0];
        setStatus("error");
        setStatusText(first?.message ?? "Project rejected. The active file remains unchanged.");
        return;
      }
      const previous = projectRef.current;
      const prepared = await prepareQualifiedWorker(parsed.value);
      if (prepared === undefined) return;
      try {
        await persistBroadProject(parsed.value);
        await commitOpenedProject(payload, parsed.value);
      } catch (error) {
        prepared.client.dispose();
        await persistBroadProject(previous).catch(() => undefined);
        throw error;
      }
      resetProject(parsed.value);
      activateQualifiedWorker(prepared);
      await refreshFileWorkspace();
      setRenderStudioOpen(false);
      setMasterCartOpen(false);
      setStatus("ready");
      setStatusText(`Opened ${payload.fileName}, project revision ${parsed.value.revision}, with one synchronized qualified-part snapshot.`);
    });
  };

  const openProjectFromSystem = async (): Promise<void> => {
    try {
      const payload = await openProjectWithPicker();
      if (payload === undefined) { projectInputRef.current?.click(); return; }
      await openProjectPayload(payload);
    } catch (error) {
      if (isAbortError(error)) { setStatusText("Open project cancelled."); return; }
      setStatus("error");
      setStatusText(fileErrorText(error, "The project could not be opened."));
    }
  };

  const openProject = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]; event.target.value = "";
    if (file === undefined) return;
    try { await openProjectPayload(await readProjectFilePayload(file)); }
    catch (error) {
      setStatus("error");
      setStatusText(fileErrorText(error, "The selected project could not be opened."));
    }
  };

  const createNewProject = async (name = "Untitled design", startWorkspace: WorkspaceId = "part", sample = false): Promise<void> => {
    setStatus("working");
    try {
      await queueProjectTransition(async () => {
        // File > New gives an empty design: no sketch curves, no committed sketch, no body and no template plate.
        // The sample mounting plate (the fixture every design used to start from) stays available as an explicit choice.
        const trimmedName = name.trim().length === 0 ? "Untitled design" : name.trim();
        const nextProject = {
          ...(sample ? { ...createWorkbenchProject(`project:${crypto.randomUUID()}`), name: trimmedName } : createBlankWorkbenchProject(`project:${crypto.randomUUID()}`, trimmedName)),
          activeWorkspace: startWorkspace
        };
        const previous = projectRef.current;
        const prepared = await prepareQualifiedWorker(nextProject);
        if (prepared === undefined) return;
        try {
          await persistBroadProject(nextProject);
          await clearCurrentProjectFile();
        } catch (error) {
          prepared.client.dispose();
          await persistBroadProject(previous).catch(() => undefined);
          throw error;
        }
        const imported = activeImportRef.current;
        imported?.releaseResources();
        if (imported !== undefined) disposeExchangeObject(imported.object);
        activeImportRef.current = undefined;
        setActiveImport(undefined);
        setSelectedId(null);
        setMeasurePoints([]);
        setMasterCartOpen(false);
        setRenderStudioOpen(false);
        resetProject(nextProject);
        activateQualifiedWorker(prepared);
        await refreshFileWorkspace();
        setStatus("ready");
        setStatusText(`Created new design "${nextProject.name}" in the ${startWorkspace} environment with a clean, synchronized history.`);
      });
    } catch (error) {
      setStatus("error");
      setStatusText(fileErrorText(error, "A new design could not be created."));
    }
  };

  const reopenRecentProject = async (id: string): Promise<void> => {
    setStatus("working");
    try { await openProjectPayload(await openRecentProject(id)); }
    catch (error) {
      if (isAbortError(error)) { setStatus("ready"); setStatusText("Recent project opening cancelled."); return; }
      setStatus("error"); setStatusText(fileErrorText(error, "The recent project could not be reopened."));
    }
  };

  const connectFileWorkspace = async (): Promise<void> => {
    try {
      setStatus("working");
      const connected = await initializePsCadWorkspace();
      setFileWorkspaceStatus(connected);
      setRecentProjects(await listRecentProjects());
      setStatus("ready");
      setStatusText(`Connected ${connected.folderName} with Projects, Exports, Renders, Recovery, and Cache folders.`);
    } catch (error) {
      if (isAbortError(error)) { setStatus("ready"); setStatusText("Folder connection cancelled; browser-private recovery remains available."); return; }
      setStatus("error"); setStatusText(fileErrorText(error, "The PS CAD Studio folder could not be connected."));
    }
  };

  const recoverAutosave = async (): Promise<void> => {
    setStatus("working");
    try {
      await queueProjectTransition(async () => {
        const recovered = await loadCachedWorkbenchProject();
        if (recovered === undefined) { setStatus("ready"); setStatusText("No validated browser-private autosave is available."); return; }
        const previous = projectRef.current;
        const prepared = await prepareQualifiedWorker(recovered);
        if (prepared === undefined) return;
        try {
          await persistBroadProject(recovered);
          await clearCurrentProjectFile();
        } catch (error) {
          prepared.client.dispose();
          await persistBroadProject(previous).catch(() => undefined);
          throw error;
        }
        resetProject(recovered);
        activateQualifiedWorker(prepared);
        await refreshFileWorkspace();
        setMasterCartOpen(false);
        setRenderStudioOpen(false);
        setStatus("ready");
        setStatusText(`Recovered project revision ${recovered.revision} as an unsaved synchronized session. Use Save As to create a visible file.`);
      });
    } catch (error) {
      setStatus("error"); setStatusText(error instanceof Error ? error.message : "Autosave recovery failed.");
    }
  };

  const clearFileCaches = async (): Promise<void> => {
    try {
      await clearPsCadCaches();
      await refreshFileWorkspace();
      setStatus("ready");
      setStatusText("Browser-private PS3D render thumbnails and recovery caches were cleared; visible project files were not removed.");
    } catch (error) {
      setStatus("error"); setStatusText(error instanceof Error ? error.message : "The browser-private caches could not be cleared.");
    }
  };

  const confirmSaveDialog = async (fileName: string): Promise<void> => {
    const mode = saveDialogMode;
    setSaveDialogMode(undefined);
    if (mode === undefined) return;
    setStatus("working");
    try {
      await queueProjectTransition(async () => {
        await persistBroadProject(projectRef.current);
        await saveVisibleProject(mode, fileName);
      });
    } catch (error) {
      if (isAbortError(error)) { setStatus("ready"); setStatusText("Save cancelled; the active project was not rebound."); return; }
      setStatus("error");
      setStatusText(fileErrorText(error, "The project file could not be written."));
    }
  };

  const fitRenderViewport = (): void => {
    const viewport = renderViewportRef.current;
    if (viewport === undefined) return;
    if (renderSettings.source === "part" && activeImportRef.current !== undefined) viewport.fitCurrent();
    else if (renderSettings.source === "part") viewport.fitPreview(partModelScene.boundsMm);
    if (renderSettings.source === "assembly") viewport.fitPreview(assemblyScene.boundsMm);
    if (renderSettings.source === "surface") viewport.fitPreview(surfacePreview.scene.boundsMm);
    if (renderSettings.source === "vehicle") viewport.fitPreview(vehiclePreview.scene.boundsMm);
  };

  const renderStudioImage = async (): Promise<void> => {
    const viewport = renderViewportRef.current;
    if (viewport === undefined || renderBusy) return;
    setRenderBusy(true);
    setStatus("working");
    try {
      const [width, height] = renderResolutionSize(renderSettings.resolution);
      const image = await viewport.captureRenderImage(width, height, renderSettings.format, renderSettings.quality);
      const extension = renderSettings.format === "png" ? "png" : "jpg";
      const timestamp = new Date().toISOString().replace(/[:.]/gu, "-");
      const fileName = `${safeFileStem(projectRef.current.name)}-${renderSettings.source}-r${projectRef.current.revision}-${timestamp}.${extension}`;
      const renderBuffer = new ArrayBuffer(image.bytes.byteLength);
      new Uint8Array(renderBuffer).set(image.bytes);
      const blob = new Blob([renderBuffer], { type: image.mimeType });
      const written = await writeWorkspaceArtifact("Renders", fileName, blob);
      if (!written) downloadBlob(blob, fileName);
      const entry: RenderGalleryEntry = {
        id: `render:${crypto.randomUUID()}`,
        fileName,
        width: image.width,
        height: image.height,
        format: renderSettings.format,
        createdAt: new Date().toISOString(),
        destination: written ? "workspace" : "download"
      };
      setRenderGallery((current) => [entry, ...current].slice(0, 24));
      setStatus("ready");
      setStatusText(`Rendered ${image.width} × ${image.height} ${renderSettings.format.toUpperCase()} to ${written ? "PS CAD Studio / Renders" : "Downloads"}.`);
    } catch (error) {
      setStatus("error"); setStatusText(error instanceof Error ? error.message : "Render output failed.");
    } finally { setRenderBusy(false); }
  };

  const openNative = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]; event.target.value = "";
    if (file === undefined || file.size > 1_000_000) { setStatusText("Choose a native JSON file no larger than 1 MB."); return; }
    const parsed = await parseNativeRevisionText(await file.text());
    if (!parsed.ok || clientRef.current === undefined) { setStatusText(parsed.ok ? "Geometry worker unavailable." : parsed.diagnostics[0]?.message ?? "Native file rejected."); return; }
    clientRef.current.restart();
    const response = await clientRef.current.bootstrap(parsed.value.document, false, parsed.value.evidence);
    if (response.status === "error" || response.kind !== "model") acceptResponse(response);
    else {
      await clientRef.current.persist(response.currentRevision);
      // Importing a native revision re-bootstraps a fresh worker session, so re-baseline the shared
      // history timeline (like every other worker-replacing path) before syncing — otherwise stale
      // lane markers would drive Undo/Redo against a worker that no longer has that history.
      resetProject(projectRef.current);
      workerNavigatingRef.current = true;
      try { acceptModel(response); } finally { workerNavigatingRef.current = false; }
      setStatusText(`Imported and validated native solid revision ${response.currentRevision}.`);
    }
  };

  const downloadNative = async (): Promise<void> => {
    if (modelRef.current === undefined) return;
    const serialized = await serializeNativeRevision({ document: documentRef.current, evidence: modelRef.current.evidence });
    if (!serialized.ok) return;
    downloadBlob(new Blob([serialized.value], { type: "application/json" }), exportFileName(projectRef.current.name, "plate", "ps3d.json"));
    // This file is the qualified plate alone; say so when the design holds more, so nothing is lost by surprise.
    const solids = (projectRef.current.part.generalBodies ?? []).length;
    setStatusText(solids === 0
      ? "Saved the qualified mounting plate (plate JSON)."
      : `Saved the qualified mounting plate only. Your ${solids} solid${solids === 1 ? "" : "s"}, sketches and timeline are not in this file: use File > Save project to keep them.`);
  };

  const exportStl = async (): Promise<void> => {
    // The qualified STL describes the plate alone. With any other body shown, export what is on screen instead.
    const current = projectRef.current;
    const otherShown = (current.part.generalBodies ?? []).some((body) => body.visible) || (current.part.previewBodies ?? []).some((body) => body.visible);
    if (otherShown && activeImportRef.current === undefined) { await exportExchangeFormat("stl", documentRef.current.displayUnit); return; }
    const response = await clientRef.current?.exportStl(documentRef.current.revision, documentRef.current.displayUnit);
    if (response === undefined || !acceptResponse(response) || response.kind !== "export-stl") return;
    downloadBlob(new Blob([response.bytes], { type: "model/stl" }), exportFileName(projectRef.current.name, `plate-${response.unit}`, "stl"));
    setStatusText(`Exported ${response.triangleCount} validated STL triangles in ${response.unit}.`);
  };

  const importExchangeFiles = async (files: readonly File[], unit: ExchangeUnit): Promise<void> => {
    if (exchangeBusy) return;
    setExchangeBusy(true);
    setExchangeFeedback("Parsing the selected model and local companions…");
    try {
      const result = await importReferenceModel(files, { unit });
      const previous = activeImportRef.current;
      previous?.releaseResources();
      if (previous !== undefined) disposeExchangeObject(previous.object);
      activeImportRef.current = result;
      setActiveImport(result);
      if (projectRef.current.activeWorkspace !== "part") switchWorkspace("part");
      setSelectedId(null);
      setMeasurePoints([]);
      const summary = `Imported ${result.primaryFileName}: ${result.metrics.meshCount} meshes, ${result.metrics.triangleCount.toLocaleString()} triangles, source unit ${result.sourceUnit}.`;
      setExchangeFeedback(summary);
      setStatus("ready");
      setStatusText(`${summary} Reference geometry is not a parametric feature conversion.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The local 3D import failed.";
      setExchangeFeedback(`Import failed: ${message}`);
      setStatus("error");
      setStatusText(message);
    } finally {
      setExchangeBusy(false);
    }
  };

  const clearActiveImport = (): void => {
    const imported = activeImportRef.current;
    imported?.releaseResources();
    if (imported !== undefined) disposeExchangeObject(imported.object);
    activeImportRef.current = undefined;
    setActiveImport(undefined);
    setSelectedId(null);
    setMeasurePoints([]);
    setExchangeFeedback("Returned to the native PS3D qualified body.");
    setStatus("ready");
    setStatusText("Returned to the native PS3D qualified body; the imported reference was released.");
  };

  const withExchangeSource = async (action: (source: import("three").Object3D, sourceLabel: string) => Promise<void>): Promise<void> => {
    const imported = projectRef.current.activeWorkspace === "part" ? activeImportRef.current : undefined;
    if (imported !== undefined) { await action(imported.object, `${imported.format.name} / ${imported.primaryFileName}`); return; }
    const viewport = viewportRef.current;
    if (viewport === undefined) throw new Error("Open a 3D workspace before exporting the visible scene.");
    const snapshot = viewport.snapshotExchangeObject();
    try { await action(snapshot, `${projectRef.current.activeWorkspace} workspace`); }
    finally { disposeExchangeObject(snapshot); }
  };

  const exportExchangeFormat = async (format: ExchangeExportFormat, unit: Exclude<ExchangeUnit, "auto">): Promise<void> => {
    if (exchangeBusy) return;
    setExchangeBusy(true);
    setExchangeFeedback(`Preparing ${format.toUpperCase()} from the visible scene…`);
    try {
      await withExchangeSource(async (source) => {
        const result = await exportExchangeObject(source, { format, unit, binary: true, fileStem: projectRef.current.name });
        downloadBlob(result.blob, result.fileName);
        setExchangeFeedback(`Exported ${result.fileName}. ${result.warning}`);
        setStatusText(`Exported ${result.fileName}. ${result.warning}`);
      });
      setStatus("ready");
    } catch (error) {
      const message = error instanceof Error ? error.message : "The 3D export failed.";
      setExchangeFeedback(`Export failed: ${message}`);
      setStatus("error");
      setStatusText(message);
    } finally { setExchangeBusy(false); }
  };

  /**
   * Writes what the workspace shows as one STEP AP242 file. Nothing here reads the viewport: a body reaches the file as
   * the surfaces that made it, or as triangles with the reason recorded, and the message repeats that split so the
   * number of exact bodies is never guessed at.
   */
  const exportStepFile = (unit: "mm" | "in"): void => {
    if (exchangeBusy) return;
    setExchangeBusy(true);
    const current = projectRef.current;
    try {
      const plan = planStepExport(current, unit);
      if (plan === undefined) {
        throw new Error(current.activeWorkspace === "assembly"
          ? "There is no visible component to write. Show one in the assembly and try again."
          : "There is no visible body to write. Make a solid, or show one in the model browser, and try again.");
      }
      const fileName = exportFileName(current.name, plan.source === "assembly" ? "assembly" : current.part.name || "part", "step");
      const written = writeStepFile(plan.model, { fileName });
      downloadBlob(new Blob([written.text], { type: "application/step" }), fileName);
      const message = describeStepExport(fileName, unit, written);
      setExchangeFeedback(message);
      setStatusText(message);
      setStatus("ready");
    } catch (error) {
      const message = error instanceof Error ? error.message : "The STEP export failed.";
      setExchangeFeedback(`Export failed: ${message}`);
      setStatus("error");
      setStatusText(message);
    } finally { setExchangeBusy(false); }
  };

  /** Puts the solids of an imported STEP file into the part as mesh solids, as one Undo step. */
  const addImportedSolids = (): void => {
    const solids = activeImportRef.current?.solids;
    if (solids === undefined || solids.length === 0) return;
    const fileName = activeImportRef.current!.primaryFileName;
    const added = addStepSolidsToPart(projectRef.current, solids, () => crypto.randomUUID());
    const leftOut = added.leftOut.length === 0 ? "" : ` ${added.leftOut.join(" ")}`;
    if (added.bodyIds.length === 0) {
      setStatus("error");
      setStatusText(`Nothing was added from ${fileName}.${leftOut}`);
      return;
    }
    pushProject(added.project);
    clearActiveImport();
    setSelectedId(added.bodyIds[0]!);
    setStatus("ready");
    setStatusText(`Added ${added.bodyIds.length} solid ${added.bodyIds.length === 1 ? "body" : "bodies"} from ${fileName} to the part, as triangle meshes.${leftOut}`);
  };

  const exportPdfPackage = async (): Promise<void> => {
    if (exchangeBusy) return;
    setExchangeBusy(true);
    setExchangeFeedback("Capturing the viewport and attaching a GLB to the PDF model package…");
    try {
      await withExchangeSource(async (source, sourceLabel) => {
        const viewport = viewportRef.current;
        if (viewport === undefined) throw new Error("A visible 3D viewport is required for the PDF preview image.");
        const [preview, glbBytes] = await Promise.all([viewport.capturePreviewJpeg(), exportGlbBytes(source)]);
        const metrics = activeImportRef.current?.object === source ? activeImportRef.current.metrics : inspectExchangeObject(source);
        const blob = buildPdfModelPackage({ title: `${projectRef.current.name} - 3D model package`, projectName: projectRef.current.name, sourceLabel, metrics, preview, glbBytes });
        downloadBlob(blob, `${safeFileStem(projectRef.current.name)}-3d-model-package.pdf`);
      });
      setExchangeFeedback("Exported a PDF model report with the visible scene attached as ps3d-model.glb. This is not mislabeled as interactive U3D/PRC.");
      setStatus("ready");
      setStatusText("PDF model package exported with viewport audit page and embedded GLB attachment.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "The PDF model package failed.";
      setExchangeFeedback(`PDF export failed: ${message}`);
      setStatus("error");
      setStatusText(message);
    } finally { setExchangeBusy(false); }
  };

  const exportInteractivePdf = async (file: File): Promise<void> => {
    if (exchangeBusy) return;
    setExchangeBusy(true);
    setExchangeFeedback(`Embedding ${file.name} as an interactive 3D annotation…`);
    try {
      if (file.size <= 0 || file.size > 200 * 1024 * 1024) throw new Error("Choose a non-empty U3D or PRC payload no larger than 200 MB.");
      const extension = file.name.toLowerCase().split(".").at(-1);
      if (extension !== "u3d" && extension !== "prc") throw new Error("Interactive 3D PDF pass-through accepts only .u3d or .prc payloads.");
      const blob = buildInteractive3dPdf({ title: `${projectRef.current.name} - interactive 3D`, payloadName: file.name, payloadBytes: new Uint8Array(await file.arrayBuffer()), subtype: extension === "u3d" ? "U3D" : "PRC" });
      downloadBlob(blob, `${safeFileStem(projectRef.current.name)}-interactive-${extension}.pdf`);
      setExchangeFeedback(`Exported a true PDF 3D annotation using the supplied ${extension.toUpperCase()} payload unchanged. Compatible viewers may require explicit trust.`);
      setStatus("ready");
      setStatusText(`Interactive ${extension.toUpperCase()} PDF pass-through exported.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Interactive 3D PDF export failed.";
      setExchangeFeedback(`PDF export failed: ${message}`);
      setStatus("error");
      setStatusText(message);
    } finally { setExchangeBusy(false); }
  };

  const fitViewport = (): void => {
    if (projectRef.current.activeWorkspace === "sketch") { setSketchFitSerial((serial) => serial + 1); return; }
    if (projectRef.current.activeWorkspace === "part" && activeImportRef.current !== undefined) viewportRef.current?.fitCurrent();
    else if (projectRef.current.activeWorkspace === "part") viewportRef.current?.fitPreview(partScene.boundsMm);
    if (projectRef.current.activeWorkspace === "assembly") viewportRef.current?.fitPreview(assemblyScene.boundsMm);
    if (projectRef.current.activeWorkspace === "surface") viewportRef.current?.fitPreview(surfacePreview.scene.boundsMm);
    if (projectRef.current.activeWorkspace === "vehicle") viewportRef.current?.fitPreview(vehiclePreview.scene.boundsMm);
  };
  fitViewportRef.current = fitViewport;

  /** PT-10: what each Part letter starts (the table is part-hotkeys.ts; the overlay and menus read the same table). */
  const runPartHotkey = (command: PartHotkeyCommand): void => {
    // PT-15: a letter that starts a flow outside the shared panel cancels the running command first — the panel closes
    // visibly and the new command announces itself; nothing is left looking live with its picks disconnected.
    const openPanel = commandPanelRef.current;
    if (openPanel !== null && hotkeyCancelsPanel(command)) {
      setCommandPanel(null);
      setStatusText(`${panelTitle(openPanel)} cancelled — nothing changed.`);
    }
    // The Extrude / Revolve panel gives way to Press Pull and Move the same way (Extrude itself keeps or replaces it, see startPartCreate).
    const openCreate = partCreatePanelRef.current;
    if (openCreate !== null && command !== "extrude" && hotkeyCancelsPanel(command)) {
      partCreatePanelRef.current = null;
      setPartCreate(null);
      setStatusText(`${partCreateTitle(openCreate.kind)} cancelled — nothing changed.`);
    }
    switch (command) {
      case "extrude": partCreateRef.current("extrude"); return;
      // Press Pull's honest subset on this kernel: pick flat faces of the selected solid and offset them.
      case "press-pull": handleBodyEdit("offset-region"); return;
      case "fillet": void handleEdgeTreatment("fillet"); return;
      case "hole": void handleHoleWizard(); return;
      case "move": void handleDirectEdit("move-body"); return;
      case "measure": setViewportNavigation("measure"); return;
      case "appearance": {
        const card = globalThis.document?.querySelector<HTMLElement>(".part-appearance-card");
        if (card === null || card === undefined) { setStatus("ready"); setStatusText("Appearance: the display colour and shading are in the Part inspector."); return; }
        card.scrollIntoView({ block: "nearest" });
        card.querySelector<HTMLElement>("input, select, button")?.focus();
        setStatus("ready");
        setStatusText("Appearance: the display colour and shading controls are focused in the inspector.");
        return;
      }
      case "fit": fitViewport(); return;
      case "view-front": setViewportOrientation("front"); return;
      case "view-top": setViewportOrientation("top"); return;
      case "view-right": setViewportOrientation("right"); return;
      case "view-isometric": setViewportOrientation("isometric"); return;
      case "nav-select": setViewportNavigation("select"); return;
      case "nav-orbit": setViewportNavigation("orbit"); return;
      case "nav-pan": setViewportNavigation("pan"); return;
    }
  };
  partHotkeyRef.current = runPartHotkey;
  // F2 renames the selected step or solid from anywhere in the Part workspace (a focused row or chip handles F2 itself and marks the event handled).
  const renameHotkeyRef = useRef<() => void>(() => undefined);
  renameHotkeyRef.current = (): void => {
    const target = renameTargetFor(designOf(projectRef.current), selectedId, stepPick, projectRef.current.part.generalBodies ?? []);
    if (target === undefined) { setStatus("ready"); setStatusText("Rename: select a solid body or a timeline step first, then press F2."); return; }
    setTreeRenameRequest((request) => ({ id: target.id, serial: (request?.serial ?? 0) + 1 }));
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !isGlobalRenameKey(event, projectRef.current.activeWorkspace, isEditableTarget(event.target), globalThis.document.querySelector('[role="dialog"]') !== null)) return;
      event.preventDefault();
      renameHotkeyRef.current();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const setViewportNavigation = (mode: NavigationMode): void => {
    // PT-15: while the command panel runs, the canvas keeps its picking mode. The nav switches (bar buttons, V / O / P,
    // Measure) answer with what is going on instead of silently sending clicks past the panel.
    const lock = projectRef.current.activeWorkspace === "part" ? panelNavigationLock(commandPanelRef.current) : undefined;
    if (lock !== undefined) { setStatusText(lock); return; }
    if (viewportRef.current === undefined) setViewportState((current) => ({ ...current, navigationMode: mode }));
    else viewportRef.current.setNavigationMode(mode);
    setStatusText(mode === "measure" ? "Measure active: pick two visible model points." : `${mode[0]!.toUpperCase()}${mode.slice(1)} navigation active.`);
  };

  const activateSketchEdit = (tool: SketchEditToolId, source: string): void => {
    if (projectRef.current.activeWorkspace !== "sketch") switchWorkspace("sketch");
    if (sketchEditTool === tool) {
      setSketchEditTool(null);
      setStatusText(`${SKETCH_EDIT_TOOL_LABELS[tool]} closed.`);
      return;
    }
    lastSketchCommandRef.current = { id: `edit:${tool}`, label: SKETCH_EDIT_TOOL_LABELS[tool] };
    setSketchTool("select");
    setSketchDimensionMode(false);
    setSketchCheckOpen(false);
    setViewportNavigation("select");
    setViewportSelectionFilter("sketch-curve");
    setSketchEditTool(tool);
    const how = tool === "trim" ? "click a curve where you want it cut" : tool === "extend" ? "click a line near the end to lengthen" : tool === "split" ? "click a curve where you want it cut in two" : tool === "jog" ? "set the step in the right panel, then click a line" : tool === "delete-curve" ? "click a curve to delete it and heal the gap" : tool === "make-path" ? "select the curves of the path to see how they chain" : tool === "dynamic-mirror" ? "select the mirror line, then Start in the right panel" : tool === "import-drawing" ? "choose the DXF or SVG file in the right panel and confirm the scale" : tool === "export-drawing" ? "choose DXF or SVG in the right panel, then download" : tool === "underlay" ? "load a PNG or JPEG in the right panel, then pick two points to calibrate it" : "select the geometry (Shift-click for more), set the values in the right panel, then Apply";
    setStatusText(`${SKETCH_EDIT_TOOL_LABELS[tool]} active ${source}: ${how}.`);
  };

  /**
   * Project, Intersect, Silhouette and Convert: brings the curves of the selected solid body (or of a picked edge run or face) into the
   * working sketch as a snapshot. The sketch workspace has no 3D view, so a pick happens in the Part view and the sketch comes back after.
   */
  const handleSketchProject = async (command: SketchProjectCommand, source: string): Promise<void> => {
    const name = command === "project-body" ? "Project" : command === "project-edge" ? "Project edge" : command === "intersect-body" ? "Intersect" : command === "silhouette-body" ? "Silhouette" : "Convert face";
    const choice = sourceBodyOf(projectRef.current, selectedId);
    if (!choice.ok) { setStatus("ready"); setStatusText(`${name}: ${choice.message}`); return; }
    let body = choice.body;
    let pick: SketchProjectPick | undefined;
    if (needsPick(command)) {
      const edges = command === "project-edge" ? edgesToPick(body) : [];
      if (typeof edges === "string") { setStatus("ready"); setStatusText(`${name}: ${edges}`); return; }
      if (command === "project-edge" && edges.length === 0) { setStatus("ready"); setStatusText(`${name}: ${body.name} has no sharp convex edge to pick.`); return; }
      switchWorkspace("part");
      let viewport = viewportRef.current;
      for (let attempt = 0; viewport === undefined && attempt < 60; attempt += 1) { await new Promise<void>((resolve) => window.setTimeout(resolve, 50)); viewport = viewportRef.current; }
      if (viewport === undefined) { switchWorkspace("sketch"); setStatus("error"); setStatusText(`${name}: the 3D view did not open, so nothing could be picked.`); return; }
      const picked = await requestViewportPick(command === "project-edge" ? `${name}: click an edge of ${body.name}` : `${name}: click a face of ${body.name}`, edges.map((edge): ViewportGuideSegment => [edge.a, edge.b]));
      switchWorkspace("sketch");
      if (picked === null) { setStatus("ready"); setStatusText(`${name} cancelled.`); return; }
      body = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === picked.semanticId) ?? body;
      if (command === "project-edge") {
        const run = pickedEdgeRun(body, picked.pointMm);
        if (typeof run === "string") { setStatus("ready"); setStatusText(`${name}: ${run}`); return; }
        pick = { pointMm: picked.pointMm, edges: run.segments };
      } else pick = { pointMm: picked.pointMm, faceIndex: picked.faceIndex ?? null };
    }
    // A linked projection reads the solid as the sketch being edited sees it: before the step this sketch already has on that solid.
    const planFrom = projectRef.current;
    const planned = await planSketchProjectForSession(planFrom, body, command, { construction: sketchProjectReference, ...(pick === undefined ? {} : { pick }), newId: () => `entity:proj-${crypto.randomUUID()}` });
    if (projectRef.current !== planFrom) { setStatus("ready"); setStatusText(`${name}: the design changed while the body was being read. Choose ${name} again.`); return; }
    if (!planned.ok) { setStatus("ready"); setStatusText(`${name}: ${planned.message}`); return; }
    if (!applyProjectOperation(planned.operation)) return;
    setStatusText(`${planned.summary} (${source})`);
  };

  const runSketchCommand = (command: "fix-curve" | "relax-relations" | "relax-dimensions" | "show-movable" | "sketch-check" | SketchProjectCommand | "project-reference" | `constraint:${ConstraintToolKind}`, source: string): void => {
    if (projectRef.current.activeWorkspace !== "sketch") switchWorkspace("sketch");
    if (command === "project-reference") {
      setSketchProjectReference((current) => !current);
      setStatusText(sketchProjectReference ? "Projected curves will be real curves that can bound profiles." : "Projected curves will be construction (reference) geometry: they never bound a profile.");
      return;
    }
    if (isSketchProjectCommand(command)) { guard(handleSketchProject(command, source), "Projecting into the sketch"); return; }
    if (command === "show-movable") {
      setSketchShowMovable((current) => !current);
      setStatusText(sketchShowMovable ? "Movable geometry highlight off." : `Movable geometry highlighted ${source}: entities with estimated degrees of freedom are shown in amber.`);
      return;
    }
    if (command === "sketch-check") {
      setSketchCheckOpen((current) => !current);
      setStatusText(sketchCheckOpen ? "Sketch checking closed." : `Sketch checking opened ${source}; the report is in the right panel.`);
      return;
    }
    setSketchRequest((current) => ({ command, serial: (current?.serial ?? 0) + 1 }));
  };

  // The sketch command started last, for the marking menu's Repeat.
  const lastSketchCommandRef = useRef<{ readonly id: string; readonly label: string } | undefined>(undefined);
  const activateSketchTool = (tool: SketchTool, source: string): void => {
    if (tool !== "select") lastSketchCommandRef.current = { id: `tool:${tool}`, label: sketchToolLabel(tool) };
    setSketchTool(tool);
    setSketchEditTool(null);
    setSketchDimensionMode(false);
    if (tool !== "select") setViewportNavigation("select");
    setStatusText(tool === "select"
      ? `Select tool active ${source}: click curves or shaded profiles, or drag a box to pick several.`
      : `${sketchToolLabel(tool)} tool active ${source}: click to place points; the wheel zooms, a middle or Space drag pans, Esc cancels.`);
  };

  const activateSketchDimension = (source: string): void => {
    lastSketchCommandRef.current = { id: "dimension", label: "Sketch Dimension" };
    if (projectRef.current.activeWorkspace !== "sketch") switchWorkspace("sketch");
    setSketchTool("select");
    setSketchEditTool(null);
    setViewportNavigation("select");
    setViewportSelectionFilter("sketch-curve");
    setSketchDimensionMode(true);
    setStatusText(dimensionModeStatus(source));
  };

  const setViewportSelectionFilter = (filter: SelectionFilter): void => {
    if (viewportRef.current === undefined) setViewportState((current) => ({ ...current, selectionFilter: filter }));
    else viewportRef.current.setSelectionFilter(filter);
    const switchedTool = projectRef.current.activeWorkspace === "sketch" && sketchTool !== "select";
    if (switchedTool) { setSketchTool("select"); setSketchDimensionMode(false); }
    const switchedNav = viewportState.navigationMode === "orbit" || viewportState.navigationMode === "pan";
    if (switchedNav) setViewportNavigation("select");
    const notes = [switchedTool ? "switched to the Select tool" : "", switchedNav ? "NAV set to Select" : ""].filter(Boolean).join(" and ");
    setStatusText(`${filter === "auto" ? "Automatic" : filter} selection priority active${notes === "" ? "" : ` (${notes} so picks work)`}.`);
  };

  const setViewportOrientation = (orientation: Exclude<ViewOrientation, "custom">): void => {
    if (viewportRef.current === undefined) {
      const [azimuthDeg, elevationDeg] = viewAnglesForOrientation(orientation);
      setViewportState((current) => ({ ...current, orientation, azimuthDeg, elevationDeg }));
    } else viewportRef.current.setOrientation(orientation);
    setStatusText(`${orientation[0]!.toUpperCase()}${orientation.slice(1)} view active.`);
  };

  const setViewportProjection = (projection: ViewProjection): void => {
    if (viewportRef.current === undefined) setViewportState((current) => ({ ...current, projection }));
    else viewportRef.current.setProjection(projection);
    setStatusText(`${projection === "orthographic" ? "Orthographic" : "Perspective"} projection active.`);
  };

  const setViewportAngles = (azimuthDeg: number, elevationDeg: number): void => {
    if (viewportRef.current === undefined) setViewportState((current) => ({ ...current, orientation: "custom", azimuthDeg: Math.round(azimuthDeg * 10) / 10, elevationDeg: Math.round(elevationDeg * 10) / 10 }));
    else viewportRef.current.setViewAngles(azimuthDeg, elevationDeg);
  };

  const setViewportGrid = (visible: boolean): void => {
    if (viewportRef.current === undefined) setViewportState((current) => ({ ...current, gridVisible: visible }));
    else viewportRef.current.setGridVisible(visible);
  };

  const setViewportAxes = (visible: boolean): void => {
    if (viewportRef.current === undefined) setViewportState((current) => ({ ...current, axesVisible: visible }));
    else viewportRef.current.setAxesVisible(visible);
  };

  const homeViewport = (): void => {
    if (projectRef.current.activeWorkspace === "sketch") { fitViewport(); setStatusText("Fitted the sketch to the window."); return; }
    viewportRef.current?.setOrientation("isometric");
    if (viewportRef.current === undefined) setViewportOrientation("isometric");
    fitViewport();
    setStatusText("Isometric home view fitted to visible geometry.");
  };

  const runContextCommand = (commandId: string): void => {
    const selectionId = contextMenu?.selectionId ?? selectedId;
    setContextMenu(undefined);
    if (commandId.startsWith("analysis:")) { openAnalysis(commandId); return; }
    if (commandId === "history.undo") { historyActionRef.current.undo(); return; }
    if (commandId === "history.redo") { historyActionRef.current.redo(); return; }
    if (commandId === "view.fit") { fitViewport(); return; }
    if (commandId === "view.home") { homeViewport(); return; }
    if (commandId.startsWith("view.orientation.")) {
      const orientation = commandId.slice("view.orientation.".length);
      if (orientation === "front" || orientation === "top" || orientation === "right" || orientation === "isometric") setViewportOrientation(orientation);
      return;
    }
    if (commandId === "view.projection.perspective") { setViewportProjection("perspective"); return; }
    if (commandId === "view.projection.orthographic") { setViewportProjection("orthographic"); return; }
    if (commandId === "sketch.look-at" && projectRef.current.activeWorkspace === "sketch") { setSketchFitSerial((serial) => serial + 1); setStatusText("The sketch is always shown face-on; fitted it to the window."); return; }
    if (commandId === "view.look-at" || commandId === "sketch.look-at") { setViewportOrientation(selectionId === "datum:yz" ? "right" : selectionId === "datum:xz" ? "front" : "top"); return; }
    if (commandId === "inspect.measure") { setViewportNavigation("measure"); return; }
    if (commandId === "sketch.create" || commandId === "sketch.edit" || commandId === "feature.edit") {
      // Edit on a timeline step reopens that step: a sketch for editing, a solid in its own dialog or command panel.
      const stepId = contextStepId(contextMenu?.featureId, selectionId);
      const history = designOf(projectRef.current);
      const timelineFeature = commandId === "sketch.create" ? undefined : history.features.find((feature) => feature.id === stepId);
      if (timelineFeature !== undefined) { editTimelineFeature(timelineFeature); return; }
      // Edit Feature on a solid clicked in the view: the step that made that body (PT-18).
      if (commandId === "feature.edit" && selectionId?.startsWith("general-body:") === true) {
        const owner = featureOfBody(history, selectionId);
        if (owner !== undefined) { setSelectedId(selectionId); editTimelineFeature(owner); return; }
      }
      if (commandId === "feature.edit") { switchWorkspace("part"); if (selectionId !== null) setSelectedId(selectionId); return; }
      const action = contextSketchAction(commandId, selectionId, [], selectedFace?.bodyId ?? null);
      // Create Sketch always starts a new sketch; it never moves the one that is already drawn (see contextSketchAction).
      if (action.kind === "new-on-plane") { startSketchOnPlane(action.plane); return; }
      if (action.kind === "new-on-face") {
        const body = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === action.bodyId);
        if (body !== undefined && selectedFace !== null) { startSketchOnFace(body, { faceIndex: selectedFace.faceIndex }); return; }
        openSketchPlaneDialog("new");
        return;
      }
      if (action.kind === "ask-plane") { openSketchPlaneDialog("new"); return; }
      switchWorkspace("sketch");
      if (selectionId !== null && !selectionId.startsWith("datum:")) setSelectedId(selectionId);
      return;
    }
    if (commandId === "sketch.finish") { guard(finishSketch(), "Finishing the sketch"); return; }
    // The sketch marking menu's own entries: stop the running tool, repeat the last command, and the daily tools.
    if (commandId === "sketch.tool-stop") {
      setSketchCancelVersion((version) => version + 1);
      setSketchEditTool(null);
      setSketchDimensionMode(false);
      activateSketchTool("select", "after stopping the tool from the marking menu");
      return;
    }
    if (commandId === "sketch.repeat-last" || commandId in SKETCH_MARKING_TOOLS) {
      const run = commandId === "sketch.repeat-last" ? lastSketchCommandRef.current?.id : commandId === "sketch.edit.trim" ? "edit:trim" : `tool:${commandId.slice("sketch.tool.".length)}`;
      if (run === undefined) { setStatusText("There is no sketch command to repeat yet."); return; }
      if (run === "dimension") activateSketchDimension("from the marking menu");
      else if (run.startsWith("edit:")) { if (sketchEditTool !== run.slice(5)) activateSketchEdit(run.slice(5) as SketchEditToolId, "from the marking menu"); }
      else activateSketchTool(run.slice(5) as SketchTool, "from the marking menu");
      return;
    }
    if (commandId === "sketch.select-profile" || commandId === "sketch.select-curve" || commandId === "sketch.select-connected" || commandId === "sketch.select-tangent") {
      if (projectRef.current.activeWorkspace !== "sketch") switchWorkspace("sketch");
      setViewportSelectionFilter(commandId === "sketch.select-profile" ? "profile" : commandId === "sketch.select-curve" ? "sketch-curve" : commandId === "sketch.select-connected" ? "connected" : "tangent");
      if (selectionId !== null) setSelectedId(selectionId);
      return;
    }
    if (commandId === "sketch.dimension") {
      activateSketchDimension("from the context menu");
      if (selectionId !== null) setSelectedId(selectionId);
      return;
    }
    if (commandId === "feature.extrude" || commandId === "feature.revolve") {
      // In a 3D environment the command starts the Part Extrude / Revolve on a finished sketch (PT-05); in the sketch
      // environment a profile's Extrude keeps opening the palette beside the drawing.
      if (projectRef.current.activeWorkspace !== "sketch") {
        if (selectionId !== null) setSelectedId(selectionId);
        const stepId = contextStepId(contextMenu?.featureId, selectionId);
        const step = designOf(projectRef.current).features.find((feature) => feature.id === stepId);
        partCreateRef.current(commandId === "feature.extrude" ? "extrude" : "revolve", step?.kind === "sketch" ? step.id : undefined);
        return;
      }
      switchWorkspace("sketch");
      if (selectionId !== null) setSelectedId(selectionId);
      setStatusText("Extrude ready: review the selected closed profile and operation in the right inspector.");
      return;
    }
    // PT-18: the solid modelling commands on the right-click and marking menus open the shared command panel on the clicked body.
    if (commandId === "modify.fillet" || commandId === "modify.chamfer") { if (selectionId !== null) setSelectedId(selectionId); openPanelFor(commandId === "modify.fillet" ? "fillet" : "chamfer", selectionId); return; }
    if (commandId === "modify.shell") { if (selectionId !== null) setSelectedId(selectionId); openPanelFor("shell", selectionId); return; }
    if (commandId === "modify.hole") { if (selectionId !== null) setSelectedId(selectionId); handleHoleWizard(selectionId); return; }
    if (commandId === "modify.combine") {
      if (selectionId !== null) setSelectedId(selectionId);
      if ((projectRef.current.part.generalBodies ?? []).length < 2) { setStatusText("Combine needs two solid bodies. Create another with Extrude or Revolve first."); return; }
      setCombineRequest({ targetId: selectionId?.startsWith("general-body:") === true ? selectionId : undefined, mode: "join" });
      return;
    }
    if (commandId === "modify.pattern") {
      const body = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === selectionId);
      if (body === undefined) { setStatusText("Rectangular Pattern: right-click a solid body made with Extrude or Revolve."); return; }
      if (baseFeatureOf(designOf(projectRef.current), body.id) === undefined) { setStatusText(`${body.name} is not a step of the timeline (it came from Combine or an import), so a pattern cannot follow it.`); return; }
      setSelectedId(body.id);
      setPatternDialog({ kind: "rectangular", mode: "new", sourceBodyId: body.id });
      return;
    }
    if (commandId === "body.boolean-join") { runPartFeatureAction("unite", "Unite", selectionId); return; }
    if (commandId === "body.boolean-cut") { runPartFeatureAction("subtract", "Subtract", selectionId); return; }
    if (commandId === "body.move-face") { runPartFeatureAction("move-face", "Move Face", selectionId); return; }
    if (commandId === "body.offset-face") { runPartFeatureAction("offset-face", "Offset Face", selectionId); return; }
    if (commandId === "body.replace-face") { runPartFeatureAction("replace-face", "Replace Face", selectionId); return; }
    if (commandId === "body.delete-face") { runPartFeatureAction("delete-face", "Delete Face", selectionId); return; }
    if (commandId === "body.edge-blend") { runPartFeatureAction("edge-blend", "Edge Blend", selectionId); return; }
    if (commandId === "body.chamfer") { runPartFeatureAction("chamfer", "Chamfer", selectionId); return; }
    if (commandId === "body.resize-blend") { runPartFeatureAction("resize-blend", "Resize Blend", selectionId); return; }
    if (commandId === "body.shell") { runPartFeatureAction("shell", "Shell", selectionId); return; }
    if (commandId === "body.draft") { runPartFeatureAction("draft", "Draft", selectionId); return; }
    if (commandId === "body.trim") { runPartFeatureAction("trim-body", "Trim Body", selectionId); return; }
    if (commandId === "body.pattern-feature") { runPartFeatureAction("pattern-feature", "Pattern Feature", selectionId); return; }
    if (commandId === "body.mirror-feature") { runPartFeatureAction("mirror-feature", "Mirror Feature", selectionId); return; }
    if (commandId === "body.update-model") { runPartFeatureAction("update-model", "Update Model"); return; }
    if (commandId === "body.appearance" || commandId === "body.move") { switchWorkspace("part"); if (selectionId !== null) setSelectedId(selectionId); return; }
    if (commandId === "feature.reveal-inputs") { switchWorkspace("sketch"); setSelectedId(projectRef.current.sketch.id); setTreeRevealRequest((request) => request + 1); return; }
    if (commandId === "body.boolean-intersect" && selectionId?.startsWith("general-body:") === true) { if ((projectRef.current.part.generalBodies ?? []).length < 2) { setStatusText(needsSecondSolid("Intersect")); return; } setCombineRequest({ targetId: selectionId, mode: "intersect" }); return; }
    if (commandId === "body.create-component") {
      if (selectionId?.startsWith("general-body:") === true) { createComponentFromGeneralBody(selectionId); return; }
      if (selectionId?.startsWith("part-body:") === true) {
        const body = (projectRef.current.part.previewBodies ?? []).find((candidate) => candidate.id === selectionId);
        if (body !== undefined) { createComponentFromPartBody(body); return; }
      }
      insertCurrentPartIntoAssembly();
      return;
    }
    if (commandId === "component.move" || commandId === "mate.create" || commandId === "mate.edit") { switchWorkspace("assembly"); if (selectionId !== null) setSelectedId(selectionId); return; }
    if (commandId === "component.ground" && selectionId !== null) { applyProjectOperation({ kind: "toggle-component-grounded", componentId: selectionId }); return; }
    if (commandId.startsWith("step.")) {
      const history = designOf(projectRef.current);
      const step = history.features.find((feature) => feature.id === contextStepId(contextMenu?.featureId, selectionId));
      if (step === undefined) { setStatus("ready"); setStatusText("That timeline step is not there any more."); return; }
      if (commandId === "step.edit-profile") {
        const sketch = step.kind === "sketch" ? step : history.features.find((feature) => feature.id === step.sketchFeatureId && feature.kind === "sketch");
        if (sketch === undefined) { setStatus("ready"); setStatusText(`${step.name}: the sketch it was built on is not in the timeline.`); return; }
        editTimelineFeature(sketch);
      } else if (commandId === "step.suppress") timelineOperation({ kind: "set-design-feature-suppressed", featureId: step.id, suppressed: !step.suppressed });
      else if (commandId === "step.rename") setTreeRenameRequest((request) => ({ id: step.id, serial: (request?.serial ?? 0) + 1 }));
      else if (commandId === "step.roll-here") timelineOperation({ kind: "set-design-rollback", index: history.features.indexOf(step) + 1 });
      else if (commandId === "step.delete") requestStepDelete(step);
      return;
    }
    if (commandId === "selection.rename" && selectionId !== null) {
      renameBodyInBrowser(selectionId);
      return;
    }
    if (commandId === "selection.toggle-visibility" && selectionId !== null) {
      if (selectionId.startsWith("entity:")) applyProjectOperation({ kind: "toggle-sketch-entity-visibility", entityId: selectionId });
      else if (selectionId.startsWith("component:")) applyProjectOperation({ kind: "toggle-component-visibility", componentId: selectionId });
      else if (selectionId.startsWith("part-body:")) applyProjectOperation({ kind: "toggle-part-preview-body-visibility", bodyId: selectionId });
      else if (selectionId.startsWith("general-body:")) applyProjectOperation({ kind: "toggle-general-body-visibility", bodyId: selectionId });
      return;
    }
    if (commandId === "selection.isolate" && selectionId?.startsWith("part-body:") === true) { applyProjectOperation({ kind: "isolate-part-preview-body", bodyId: selectionId }); return; }
    if (commandId === "selection.delete" && selectionId !== null) {
      const owner = selectionId.startsWith("general-body:") ? featureOfBody(designOf(projectRef.current), selectionId) : undefined;
      if (owner !== undefined) { requestStepDelete(owner); return; }
      if (selectionId.startsWith("entity:")) applyProjectOperation({ kind: "delete-sketch-entity", entityId: selectionId });
      else if (selectionId.startsWith("part-body:")) applyProjectOperation({ kind: "delete-part-preview-body", bodyId: selectionId });
      else if (selectionId.startsWith("general-body:")) applyProjectOperation({ kind: "delete-general-body", bodyId: selectionId });
      else if (selectionId.startsWith("component:")) deleteAssemblyComponent(selectionId);
      else if (selectionId.startsWith("mate:")) applyProjectOperation({ kind: "delete-assembly-mate", mateId: selectionId });
      else if (selectionId.startsWith("electrical-component:")) applyProjectOperation({ kind: "delete-electrical-component", componentId: selectionId });
      else if (selectionId.startsWith("electrical-net:")) applyProjectOperation({ kind: "delete-electrical-net", netId: selectionId });
      setSelectedId(null);
      return;
    }
    if (commandId === "electrical.edit" && selectionId !== null) {
      if (projectRef.current.activeWorkspace !== "electrical") switchWorkspace("electrical");
      setSelectedId(selectionId);
      setTreeRevealRequest((request) => request + 1);
      setStatusText(selectionId.startsWith("electrical-net:") ? "Net selected — edit its name, class, or endpoints in the Electrical inspector." : "Device selected — edit its reference, value, or position in the Electrical inspector.");
      return;
    }
    if (commandId === "mate.select-components" && selectionId !== null) {
      const mate = projectRef.current.assembly.mates.find((candidate) => candidate.id === selectionId);
      setSelectedId(mate?.componentIds[0] ?? null);
      setTreeRevealRequest((request) => request + 1);
      setStatusText(mate === undefined ? "Mate relationship is no longer available." : `Selected the first component of ${mate.name}; ${mate.componentIds.length} component reference(s) are shown in Selection relationships.`);
      return;
    }
    if (commandId === "sketch.toggle-construction" && selectionId?.startsWith("entity:") === true) { applyProjectOperation({ kind: "toggle-sketch-construction", entityId: selectionId }); return; }
    setStatusText(`${commandId.replaceAll(".", " ")} is available through the active inspector or is truth-labeled as unavailable in this preview.`);
  };

  const openDesignHealth = useCallback((): void => {
    setPaletteOpen(false);
    setExchangeOpen(false);
    setDesignHealthOpen(true);
    setStatusText(`Design health ${designHealth.overallStatus}: ${designHealth.score}/100 at revision ${designHealth.projectRevision}.`);
  }, [designHealth]);

  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      const sketch = projectRef.current.activeWorkspace === "sketch";
      // The sketch canvas owns its own keyboard model (L, R, C, A, D, T, O, X, F, Esc, Delete...), so the 3D shortcuts stand aside.
      if (sketch || masterCartOpen || !isThreeDimensional || isEditableTarget(event.target) || globalThis.document.querySelector('[role="dialog"]') !== null) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.toLowerCase();
      // Esc clears the face / edge selection (a pending viewport pick is cancelled by its own listener).
      if (key === "escape" && pickRef.current === null) { setSelectedFace(null); setSelectedVertex(null); setSelectedEdges((current) => current.length === 0 ? current : []); return; }
      const command = partHotkeyCommand(key, projectRef.current.activeWorkspace);
      // The command may focus a field as it opens; without this the letter that opened it is then typed into that field.
      if (command !== undefined) { event.preventDefault(); partHotkeyRef.current(command); return; }
      // Outside the Part workspace the Fusion letters stand aside and the older view keys keep working.
      if (key === "f") { fitViewportRef.current(); return; }
      if (key === "m") setViewportNavigation("measure");
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [isThreeDimensional, masterCartOpen]);

  const downloadProject = (): void => downloadBlob(new Blob([serializeWorkbenchProject(projectRef.current)], { type: "application/json" }), exportFileName(projectRef.current.name, "", "workbench.json"));
  const exportDrawing = (kind: DrawingExportKind): void => {
    if (producedDrawing === undefined) return;
    const files = drawingExportFiles(producedDrawing, kind, drawingSheetIndex);
    const names = files.map((file) => exportFileName(projectRef.current.name, file.suffix, file.extension));
    files.forEach((file, index) => downloadBlob(new Blob([file.text], { type: file.mime }), names[index]!));
    setStatusText(files.length === 1 ? `Saved ${names[0]}.` : `Saved ${files.length} files, one for each sheet.`);
  };
  const downloadDrawing = (): void => {
    if (producedDrawing !== undefined) { exportDrawing("svg"); return; }
    downloadBlob(new Blob([drawing.svg], { type: "image/svg+xml" }), exportFileName(projectRef.current.name, "drawing", "svg"));
  };
  const chooseDrawingSource = (value: string): void => {
    const current = projectRef.current;
    setDrawingSheetIndex(0);
    if (value === PLATE_SHEET_VALUE) {
      applyProjectOperation({ kind: "set-drawing-production", production: null, label: "Showing the built-in plate sheet." });
      return;
    }
    const base = current.drawing.production ?? defaultProductionDrawing(current, current.drawing);
    applyProjectOperation({ kind: "set-drawing-production", production: { ...base, source: drawingSourceFromValue(value) }, label: "Changed what the drawing shows." });
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && renderStudioOpen && globalThis.document.querySelector('[role="dialog"]') === null) {
        setRenderStudioOpen(false);
        setStatusText("Returned to the Design workspace; Render Studio settings remain available in this session.");
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || isEditableTarget(event.target) || globalThis.document.querySelector('[role="dialog"]') !== null) return;
      const key = event.key.toLowerCase();
      if (key === "s" && event.shiftKey) { event.preventDefault(); setSaveDialogMode("save-as"); }
      else if (key === "s") { event.preventDefault(); void saveAll(); }
      if (key === "o") { event.preventDefault(); void openProjectFromSystem(); }
      if (key === "n") { event.preventDefault(); setNewDialogOpen(true); }
      if (key === "p") { event.preventDefault(); window.print(); }
      if (key === "h" && event.shiftKey) { event.preventDefault(); openDesignHealth(); }
      if (key === "b" && !event.shiftKey && !event.altKey) { event.preventDefault(); void computeAllRef.current(); }
      if (key === "z" && event.shiftKey) { event.preventDefault(); historyActionRef.current.redo(); }
      else if (key === "z") { event.preventDefault(); historyActionRef.current.undo(); }
      if (key === "y") { event.preventDefault(); historyActionRef.current.redo(); }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [openDesignHealth, renderStudioOpen]);

  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && shortcutsOpen) { setShortcutsOpen(false); return; }
      if (event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) return;
      if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
        if (globalThis.document.querySelector('[role="dialog"]') !== null) return;
        event.preventDefault();
        setShortcutsOpen(true);
      }
      // Fusion's S: the command search, anywhere a dialog or menu does not own the keyboard. No sketch tool uses S.
      if (event.key.toLowerCase() === "s" && !event.shiftKey) {
        // Only a visible dialog or menu owns the keyboard: the ribbon's closed drop-downs are menus in the page but not open.
        if (anotherSurfaceOpen(globalThis.document)) return;
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [shortcutsOpen]);

  // Leaving the tab with unsaved changes asks first. The autosave recovery copy still exists either way.
  const projectDirtyRef = useRef(false);
  projectDirtyRef.current = projectRef.current.revision !== savedRevisionRef.current;
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent): void => {
      if (!projectDirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const canUndo = laneTimelineIndex > 0;
  const canRedo = laneTimelineIndex < laneTimelineLength;
  const projectDirty = project.revision !== savedRevision;
  historyActionRef.current = {
    undo: () => {
      const prev = laneTimelineIndexRef.current;
      if (prev <= 0) return;
      const lane = laneTimelineRef.current[prev - 1];
      const rollback = (): void => { laneTimelineIndexRef.current = prev; syncTimelineState(); };
      if (lane === "qualified-part") {
        if (workerHistoryBusyRef.current) return; // a worker move is still in flight
        workerHistoryBusyRef.current = true;
        laneTimelineIndexRef.current = prev - 1;
        syncTimelineState();
        void moveHistory("undo").then((moved) => { if (!moved) rollback(); });
      } else {
        laneTimelineIndexRef.current = prev - 1;
        syncTimelineState();
        if (!moveProjectHistory("undo")) rollback();
      }
    },
    redo: () => {
      const prev = laneTimelineIndexRef.current;
      if (prev >= laneTimelineRef.current.length) return;
      const lane = laneTimelineRef.current[prev];
      const rollback = (): void => { laneTimelineIndexRef.current = prev; syncTimelineState(); };
      if (lane === "qualified-part") {
        if (workerHistoryBusyRef.current) return;
        workerHistoryBusyRef.current = true;
        laneTimelineIndexRef.current = prev + 1;
        syncTimelineState();
        void moveHistory("redo").then((moved) => { if (!moved) rollback(); });
      } else {
        laneTimelineIndexRef.current = prev + 1;
        syncTimelineState();
        if (!moveProjectHistory("redo")) rollback();
      }
    }
  };
  const contextStep = contextMenu === undefined ? undefined : designOf(project).features.find((feature) => feature.id === contextStepId(contextMenu.featureId, contextMenu.selectionId));
  const contextCommands = contextMenu === undefined ? [] : resolveWorkbenchContextCommands({
    workspace: project.activeWorkspace, selectionId: contextMenu.selectionId, selectionKind: contextMenu.selectionKind, canUndo, canRedo,
    ...(contextStep === undefined ? {} : {
      featureKind: contextStep.kind === "sketch" ? "sketch" as const : isReferenceKind(contextStep.kind) ? "reference" as const : "solid" as const,
      featureState: {
        suppressed: contextStep.suppressed,
        markerAfter: designOf(project).rollbackIndex === designOf(project).features.indexOf(contextStep) + 1,
        hasSketch: contextStep.kind === "sketch" || designOf(project).features.some((candidate) => candidate.id === contextStep.sketchFeatureId && candidate.kind === "sketch")
      }
    })
  });

  /** Double-click in the browser: a timeline step opens for editing (a sketch in the sketcher, a solid in its dialog); the working sketch row opens the sketcher. */
  const openTreeItem = (id: string): void => {
    const action = browserOpenAction(id, designOf(projectRef.current).features, projectRef.current.sketch.id);
    if (action.kind === "edit-feature") {
      const feature = designOf(projectRef.current).features.find((candidate) => candidate.id === action.featureId);
      if (feature !== undefined) editTimelineFeature(feature);
      return;
    }
    if (action.kind === "open-working" && projectRef.current.activeWorkspace !== "sketch") switchWorkspace("sketch");
  };

  /** The ribbon's Remote MCP entry and the Tools menu land here: the Automate workspace, remote recipes in view. */
  const revealRemoteMcp = (): void => {
    if (projectRef.current.activeWorkspace !== "automate") switchWorkspace("automate");
    setAutomateRemoteReveal((count) => count + 1);
    setStatusText("Remote MCP: copy your host's recipe, test the connection, and manage tokens in MCP Access.");
  };

  // What the current selection means to the menus: the timeline feature it resolves to, and whether it can be deleted.
  const selectedTimelineFeature = resolveSelectedStep(designOf(project), selectedId, stepPick);
  /** A click on a timeline chip or browser row selects that one step; its solid is what the viewport highlights. */
  const selectStep = (feature: DesignFeature): void => {
    const pick = pickStep(feature);
    setStepPick(pick);
    setSelectedId(pick.selectionId);
  };
  /** Rename Body (context menu, F2): the name is typed in place on the body's row in the browser; the project refuses a name another body has. */
  const renameBodyInBrowser = (bodyId: string): void => {
    const body = (projectRef.current.part.generalBodies ?? []).find((candidate) => candidate.id === bodyId);
    if (body === undefined) { setStatus("ready"); setStatusText("Rename Body: select a solid body made with Extrude or Revolve."); return; }
    setTreeRenameRequest((request) => ({ id: bodyId, serial: (request?.serial ?? 0) + 1 }));
  };
  /** A command that is several operations (every copy of a pattern group) is recorded as one project, so one Undo takes all of it back. */
  const runGroupOperations = (intents: readonly OperationIntent[], then?: () => void): void => {
    const chained = chainAllButLast(projectRef.current, intents);
    if (!chained.ok) { setStatus("error"); setStatusText(chained.message); return; }
    void commitWithReplay(chained.last, undefined, true, { from: chained.project }).then((ok) => { if (ok) then?.(); });
  };
  const requestGroupDelete = (group: TimelineGroup): void => {
    const impact = groupDeleteImpact(projectRef.current, group);
    if (impact !== undefined) setGroupDeleteRequest({ impact, group });
  };
  /** Deletes a step and what is built on it, as one undo step. */
  const performStepDelete = (featureId: string, keepDependents = false): void => {
    timelineOperation({ kind: "delete-design-feature", featureId, ...(keepDependents ? { keepDependents: true } : {}) }, () => { setStepPick(null); setSelectedId(null); });
  };
  /** Delete from any entry point (strip, browser, menu, key): a step that stands alone goes at once, one with dependants asks first and names them. */
  const requestStepDelete = (feature: DesignFeature): void => {
    const impact = deleteImpact(projectRef.current, feature.id);
    if (impact === undefined) return;
    if (impact.dependents.length === 0) { performStepDelete(feature.id); return; }
    setDeleteRequest(impact);
  };
  /** A browser row toggles: a second click on the selected step clears the selection. */
  const toggleStep = (feature: DesignFeature, wasSelected: boolean): void => {
    if (wasSelected) { setStepPick(null); setSelectedId(null); return; }
    selectStep(feature);
  };
  const previewBodySelected = selectedId?.startsWith("part-body:") === true;
  const selectedGeneralBody = (project.part.generalBodies ?? []).find((body) => body.id === selectedId);
  const openCombineDialog = (): void => {
    const bodies = projectRef.current.part.generalBodies ?? [];
    if (bodies.length < 2) { setStatusText("Combine needs two solid bodies. Create them with Extrude (E) or Revolve in the Part workspace."); return; }
    setCombineRequest({ targetId: bodies.some((body) => body.id === selectedId) ? selectedId ?? undefined : undefined, mode: "join" });
  };
  /** Opens the pattern dialog for the selected solid body. Patterns are timeline steps, so the body must have been built from a sketch. */
  const openPatternDialog = (kind: PatternKind): void => {
    const current = projectRef.current;
    const body = (current.part.generalBodies ?? []).find((candidate) => candidate.id === selectedId);
    if (body === undefined) { setStatus("ready"); setStatusText("Select a solid body first: patterns repeat a body made with Extrude or Revolve."); return; }
    if (baseFeatureOf(designOf(current), body.id) === undefined) { setStatus("ready"); setStatusText(`${body.name} is not a step of the timeline (it came from Combine or an import), so a pattern cannot follow it.`); return; }
    setPatternDialog({ kind, mode: "new", sourceBodyId: body.id });
  };
  const openPatternEdit = (feature: DesignSolidFeature): void => {
    const group = patternGroups(projectRef.current).find((candidate) => candidate.groupId === feature.pattern?.groupId);
    const request = group === undefined ? undefined : requestOfGroup(group.steps);
    if (group === undefined || request === undefined) { setStatus("error"); setStatusText("That pattern step has no layout recorded."); return; }
    setPatternDialog({ kind: request.shape.type, mode: "edit", sourceBodyId: request.sourceBodyId, groupId: group.groupId, initial: request });
  };
  /** Adds or updates the pattern as one undo step. Resolves to a message for the dialog when it could not be applied. */
  const applyPatternRequest = async (request: PatternRequest): Promise<string | undefined> => {
    const before = projectRef.current;
    const editing = patternDialog?.mode === "edit" ? patternDialog.groupId : undefined;
    const outcome = editing !== undefined ? await editPattern(before, editing, request) : await addPattern(before, request);
    if (!outcome.ok) return outcome.message;
    if (!sameDesign(projectRef.current, before)) return "The design changed while the pattern was rebuilding, so it was not applied. Try it again.";
    pushProject(onCurrentView(outcome.project, before, projectRef.current));
    setSelectedId(outcome.selectBodyId);
    setDiagnostic(undefined);
    setStatus("ready");
    setStatusText(outcome.summary);
    setPatternDialog(null);
    return undefined;
  };
  const openSketchCreateSolid = (): void => {
    if (projectRef.current.activeWorkspace !== "sketch") switchWorkspace("sketch");
    setSketchOptionsRevealRequest((request) => request + 1);
    setStatusText("Create solid is in the sketch palette: pick Extrude or Revolve, the result (new body, join or cut), and the distance or extent.");
  };
  const deleteSelection = (): void => {
    if (selectedTimelineFeature !== undefined) { requestStepDelete(selectedTimelineFeature); return; }
    if (previewBodySelected && selectedId !== null) { if (applyProjectOperation({ kind: "delete-part-preview-body", bodyId: selectedId })) setSelectedId(null); return; }
    if (selectedGeneralBody !== undefined) { if (applyProjectOperation({ kind: "delete-general-body", bodyId: selectedGeneralBody.id })) setSelectedId(null); return; }
    if (selectedId?.startsWith("binder:") === true || selectedId?.startsWith("construction-plane:") === true) handleConstructionReference(selectedId, "delete");
  };
  const workbenchMenus = buildWorkbenchMenus({
    workspace: project.activeWorkspace,
    masterCartOpen,
    renderStudioOpen,
    working: status === "working",
    gridVisible: viewportState.gridVisible,
    canUndo,
    canRedo,
    generalBodyCount: (project.part.generalBodies ?? []).length,
    analysisBodyCount: (project.part.generalBodies ?? []).length + (project.part.previewBodies ?? []).length,
    previewBodySelected,
    generalBodySelected: selectedGeneralBody !== undefined,
    ...(selectedTimelineFeature === undefined ? {} : { selectedFeature: { name: selectedTimelineFeature.name, suppressed: selectedTimelineFeature.suppressed, kind: selectedTimelineFeature.kind } }),
    buildLabel: formatBuildLabel(buildUpdate.running),
    selectionDeletable: selectedTimelineFeature !== undefined || previewBodySelected || selectedGeneralBody !== undefined || (selectedId?.startsWith("binder:") ?? false) || (selectedId?.startsWith("construction-plane:") ?? false)
  }, {
    onUndo: () => historyActionRef.current.undo(),
    onRedo: () => historyActionRef.current.redo(),
    onCommandPalette: () => setPaletteOpen(true),
    onNewSketch: beginNewSketch,
    onAbout: () => setAboutOpen(true),
    onCreateSolidFromSketch: openSketchCreateSolid,
    onCreatePrimitive: createPartPreviewBody,
    onCombine: openCombineDialog,
    onInsertToAssembly: insertCurrentPartIntoAssembly,
    onMasterCart: openMasterCart,
    onRenderStudio: openRenderStudio,
    onEditSelectedFeature: () => { if (selectedTimelineFeature !== undefined) editTimelineFeature(selectedTimelineFeature); },
    onChangeParameters: () => setParametersOpen(true),
    onToggleSuppressSelected: () => { if (selectedTimelineFeature !== undefined) timelineOperation({ kind: "set-design-feature-suppressed", featureId: selectedTimelineFeature.id, suppressed: !selectedTimelineFeature.suppressed }); },
    onDeleteSelected: deleteSelection,
    onComputeAll: () => { void computeAllRef.current(); },
    onMoveSelectedBody: () => runSelectedPartPreviewAction("edit-transform", "Move Body"),
    onResizeSelectedBody: () => runSelectedPartPreviewAction("edit-size", "Scale Body"),
    onModifyGeneralBody: handleModifyGeneralBody,
    onPattern: openPatternDialog,
    onBodyEdit: handleBodyEdit,
    onFit: fitViewport,
    onHome: homeViewport,
    onToggleGrid: () => setViewportGrid(!viewportState.gridVisible),
    onWorkspace: requestWorkspace,
    onDesignHealth: openDesignHealth,
    onMeasure: () => setViewportNavigation("measure"),
    onExchange: () => setExchangeOpen(true),
    onAccess: () => window.location.assign("/access"),
    onConnectAi: revealRemoteMcp,
    onExportStl: () => void exportStl(),
    onPlateJson: () => void downloadNative(),
    onLearning: () => window.location.assign("/learn"),
    onShortcuts: () => setShortcutsOpen(true),
    onAnalysis: (mode) => openAnalysis(`analysis:${mode}`),
    onSketchImport: () => { if (sketchEditTool !== "import-drawing") activateSketchEdit("import-drawing", "from the Tools menu"); },
    onSketchExport: () => { if (sketchEditTool !== "export-drawing") activateSketchEdit("export-drawing", "from the Tools menu"); }
  });

  // What a visible-scene export would hold right now, named honestly in the Exchange Center.
  const exchangeExportContents = ((): readonly string[] => {
    if (masterCartOpen || renderStudioOpen || project.activeWorkspace !== "part") return [];
    if (activeImport !== undefined) return [`${activeImport.primaryFileName} (imported reference)`];
    return [
      "Centered-bore plate (template)",
      ...(project.part.generalBodies ?? []).filter((body) => body.visible).map((body) => body.name),
      ...(project.part.previewBodies ?? []).filter((body) => body.visible !== false).map((body) => body.name)
    ];
  })();

  // The selected entity's measure, one short line under the viewport. Memoized because it crawls the project for a match.
  const quickMeasure = useMemo(() => selectionMetrics(project, selectedId), [project, selectedId]);

  const showTimeline = !renderStudioOpen && !masterCartOpen && (project.activeWorkspace === "sketch" || project.activeWorkspace === "part");
  return <main className="studio-app" data-timeline={showTimeline ? "on" : "off"} data-browser={browserCollapsed ? "rail" : "open"} data-inspector={inspectorCollapsed ? "rail" : "open"} data-workspace={renderStudioOpen ? "render-studio" : masterCartOpen ? "master-cart" : project.activeWorkspace} aria-busy={status === "working"}>
    <UpdateBanner view={buildUpdate.banner} dirty={projectDirty} onDismiss={buildUpdate.dismiss} />
    <WorkbenchHeader
      project={project}
      menus={workbenchMenus}
      dirty={projectDirty}
      masterCartOpen={masterCartOpen}
      renderStudioOpen={renderStudioOpen}
      status={status}
      fileWorkspaceStatus={fileWorkspaceStatus}
      recentProjects={recentProjects}
      onWorkspace={requestWorkspace}
      onMasterCart={openMasterCart}
      onRenderStudio={openRenderStudio}
      onCommandPalette={() => setPaletteOpen(true)}
      onDesignHealth={openDesignHealth}
      onExchange={() => setExchangeOpen(true)}
      onLearning={() => window.location.assign("/learn")}
      onAccess={() => window.location.assign("/access")}
      onNew={() => setNewDialogOpen(true)}
      onSave={() => void saveAll()}
      onSaveAs={() => setSaveDialogMode("save-as")}
      onSaveCopy={() => setSaveDialogMode("copy")}
      onDownload={downloadProject}
      onOpen={() => void openProjectFromSystem()}
      onOpenRecent={(id) => void reopenRecentProject(id)}
      onOpenNative={() => nativeInputRef.current?.click()}
      onInitializeFileWorkspace={() => void connectFileWorkspace()}
      onRecoverProject={() => void recoverAutosave()}
      onClearFileCache={() => void clearFileCaches()}
      onPrint={() => window.print()}
      onUndo={() => historyActionRef.current.undo()}
      onRedo={() => historyActionRef.current.redo()}
      onFit={fitViewport}
      onHome={homeViewport}
      onToggleGrid={() => setViewportGrid(!viewportState.gridVisible)}
      onMeasure={() => setViewportNavigation("measure")}
      gridVisible={viewportState.gridVisible}
      canUndo={canUndo}
      canRedo={canRedo}
      designHealthStatus={designHealth.overallStatus}
      designHealthScore={designHealth.score}
    />
    {!renderStudioOpen && <WorkbenchRibbon
      project={project}
      masterCartOpen={masterCartOpen}
      displayUnit={document.displayUnit}
      sketchTool={sketchTool}
      sketchDimensionMode={sketchDimensionMode}
      assemblyExplodeMaxMm={assemblyExplodeMaxMm}
      selectedId={selectedId}
      onSketchTool={(tool) => activateSketchTool(tool, "in the top ribbon")}
      onSolveMates={() => applyProjectOperation({ kind: "solve-assembly-mates" })}
      onCombine={openCombineDialog}
      onSketchDimension={() => activateSketchDimension("in the top ribbon")}
      sketchEditTool={sketchEditTool}
      sketchShowMovable={sketchShowMovable}
      sketchCheckOpen={sketchCheckOpen}
      sketchProjectReference={sketchProjectReference}
      sketchConstraintTool={project.activeWorkspace === "sketch" ? sketchConstraintTool : null}
      onSketchEditTool={(tool) => activateSketchEdit(tool, "in the top ribbon")}
      onSketchCommand={(command) => runSketchCommand(command, "in the top ribbon")}
      onOpenSketchOptions={openSketchCreateSolid}
      onToggleSketchEntityVisibility={(entityId) => applyProjectOperation({ kind: "toggle-sketch-entity-visibility", entityId })}
      onFinishSketch={() => guard(finishSketch(), "Finishing the sketch")}
      onNewSketch={beginNewSketch}
      onChangeSketchPlane={() => openSketchPlaneDialog("set")}
      onChangeParameters={() => setParametersOpen(true)}
      onRemoteMcp={revealRemoteMcp}
      onCancelSketchPoints={() => { setSketchCancelVersion((version) => version + 1); setStatusText("Pending sketch points cleared from the top ribbon."); }}
      onSelect={routeSelection}
      onCreatePartPreviewBody={createPartPreviewBody}
      onPartPreviewAction={(operation, commandName) => runSelectedPartPreviewAction(operation, commandName)}
      onPartFeatureAction={(operation, commandName) => runPartFeatureAction(operation, commandName)}
      onModifyGeneralBody={handleModifyGeneralBody}
      onPattern={openPatternDialog}
      onAddConstructionPlane={handleAddConstructionPlane}
      onAddConstructionBinder={(kind) => void handleAddConstructionBinder(kind)}
      onAddConstructionAxis={handleAddConstructionAxis}
      onAddConstructionPoint={handleAddConstructionPoint}
      onCurve3d={(command) => { if (command === "path") curveTools.startPath(); else curveTools.startProjection(selectedTimelineFeature?.kind === "sketch" ? selectedTimelineFeature.id : undefined); }}
      zebra={zebra}
      onZebra={(next) => {
        zebraRef.current = next;
        setZebraState(next);
        viewportRef.current?.setZebra(next);
        setStatusText(next === null ? "Zebra stripes off." : `Zebra stripes on (${next.axis.toUpperCase()} axis, ×${next.frequency}). Orbit the model: stripes that run straight across a seam mean tangent (G1) continuity; stripes that kink there mean a tangent break.`);
      }}
      onEdgeFlange={() => void handleEdgeFlange()}
      onPartCreate={(kind) => void startPartCreate(kind)}
      onReachTo={(mode) => void handleReachTo(mode)}
      onSheetMetal={handleSheetMetal}
      onWeldment={handleWeldment}
      onIndent={handleIndent}
      onFlatPattern={(format) => void handleFlatPattern(format)}
      onDirectEdit={handleDirectEdit}
      onBodyEdit={handleBodyEdit}
      onHoleWizard={handleHoleWizard}
      onFit={fitViewport}
      onMeasure={() => setViewportNavigation("measure")}
      onNativeDownload={() => void downloadNative()}
      onNativeOpen={() => nativeInputRef.current?.click()}
      onExportStl={() => void exportStl()}
      onExchange={() => setExchangeOpen(true)}
      onDisplayUnit={(unit) => guard(changeUnit(unit), "Changing the unit")}
      onAssemblyExplode={(valueMm) => { previewAssemblyExplode(valueMm); commitAssemblyExplode(valueMm); }}
      onAssemblyTemplate={requestAssemblyTemplate}
      onInsertPartIntoAssembly={insertCurrentPartIntoAssembly}
      onInsertComponent={insertAssemblyComponent}
      onDeleteComponent={deleteAssemblyComponent}
      onToggleGrounded={(componentId) => applyProjectOperation({ kind: "toggle-component-grounded", componentId })}
      onToggleVisibility={(componentId) => applyProjectOperation({ kind: "toggle-component-visibility", componentId })}
      onSurfaceMode={(mode) => applyProjectOperation({ kind: "set-surface-mode", mode })}
      onSurfaceParameter={(parameter, value) => applyProjectOperation({ kind: "set-surface-parameter", parameter, value })}
      onSurfacePreset={(preset) => applyProjectOperation({ kind: "apply-surface-preset", preset })}
      onSurfaceAction={handleSurfaceAction}
      onDrawingSheet={(sheet) => applyProjectOperation({ kind: "set-drawing-sheet", sheet })}
      onDrawingProjection={(projection) => applyProjectOperation({ kind: "set-drawing-projection", projection })}
      onDrawingScale={(scale) => applyProjectOperation({ kind: "set-drawing-scale", scale })}
      onDrawingDimensions={(show) => applyProjectOperation({ kind: "set-drawing-dimensions", show })}
      onDrawingViewPreset={(preset) => applyProjectOperation({ kind: "set-drawing-view-preset", preset })}
      onDrawingDisplayStyle={(style) => applyProjectOperation({ kind: "set-drawing-display-style", style })}
      onDrawingSectionView={(show) => applyProjectOperation({ kind: "set-drawing-section-view", show })}
      onDrawingDraftingStandard={(standard) => applyProjectOperation({ kind: "set-drawing-drafting-standard", standard })}
      onDrawingGdt={(show) => applyProjectOperation({ kind: "set-drawing-gdt", show })}
      onDrawingDatumScheme={(scheme) => applyProjectOperation({ kind: "set-drawing-datum-scheme", scheme })}
      onDrawingDownload={downloadDrawing}
      onElectricalTemplate={requestElectricalTemplate}
      onElectricalStandard={(standard) => applyProjectOperation({ kind: "set-electrical-standard", standard })}
      onElectricalInsert={insertElectricalComponent}
      onElectricalPhysicalize={requestElectromechanicalAssembly}
      onElectricalDownload={() => downloadBlob(new Blob([electrical.svg], { type: "image/svg+xml" }), exportFileName(projectRef.current.name, "electrical", "svg"))}
      onVehicleTemplate={requestVehicleTemplate}
      onVehicleState={(state) => applyProjectOperation({ kind: "set-vehicle-simulation-state", state })}
      onVehicleLayer={(layer) => applyProjectOperation({ kind: "toggle-vehicle-layer", layer })}
      onCloseMasterCart={() => { setMasterCartOpen(false); setStatusText("Returned to the Assembly workspace; no uninserted catalog preview was committed."); }}
    />}
    <input ref={projectInputRef} type="file" accept="application/json,.json" className="visually-hidden" aria-label="Open PS3D workbench project" tabIndex={-1} onChange={(event) => void openProject(event)} />
    <input ref={nativeInputRef} type="file" accept="application/json,.json" className="visually-hidden" aria-label="Open qualified PS3D native part revision" tabIndex={-1} onChange={(event) => void openNative(event)} />
    {renderStudioOpen && <RenderStudioWorkspace
      project={project}
      canvasRef={renderCanvasRef}
      settings={renderSettings}
      gallery={renderGallery}
      busy={renderBusy}
      onSettings={setRenderSettings}
      onFit={fitRenderViewport}
      onRender={() => void renderStudioImage()}
      onClose={() => { setRenderStudioOpen(false); setStatusText("Returned to the Design workspace; Render Studio settings remain available in this session."); }}
    />}
    {!renderStudioOpen && <section className="workbench-grid">
      {!masterCartOpen && <PanelRail side="browser" collapsed={browserCollapsed} onToggle={() => setBrowserCollapsed((collapsed) => !collapsed)} />}
      {masterCartOpen && <MasterCartWorkspace assemblyComponentCount={project.assembly.components.length} onAdd={insertMasterCartItem} onMessage={setStatusText} />}
      {!masterCartOpen && <ProjectTree project={project} selectedId={selectedId} selectedStepId={selectedTimelineFeature?.id ?? null} onSelectStep={toggleStep} revealSelectionRequest={treeRevealRequest} designHealth={designHealth} onSelect={routeSelection} onContextMenu={openTreeContextMenu} onOpenItem={openTreeItem} renameRequest={treeRenameRequest} onRenameStep={(feature, name) => { applyProjectOperation({ kind: "rename-design-feature", featureId: feature.id, name }); }} onRenameBody={(bodyId, name) => { applyProjectOperation({ kind: "rename-general-body", bodyId, name }); }} onToggleSketch={(feature, shown) => { applyProjectOperation({ kind: "set-design-sketch-visibility", featureId: feature.id, visible: shown }); }} onToggleCurve3d={(curveId) => { applyProjectOperation({ kind: "toggle-curve3d-visibility", curveId }); }} onAdoptLegacy={() => { applyProjectOperation({ kind: "adopt-legacy-references" }); }} displayUnit={unitToShow(project, document.displayUnit)} onUnit={(unit) => { void guard(changeUnit(unit), "Changing the unit"); }} {...(isThreeDimensional ? { onView: (view: NamedViewId) => { const named = namedViewById(view); if (named !== undefined) setViewportOrientation(named.orientation); } } : {})} onToggleBody={(bodyId, kind) => { applyProjectOperation(kind === "general" ? { kind: "toggle-general-body-visibility", bodyId } : { kind: "toggle-part-preview-body-visibility", bodyId }); }} />}
      {!masterCartOpen && project.activeWorkspace === "sketch" && <SketchWorkspace displayUnit={unitToShow(project, document.displayUnit)} finishedSketches={finishedSketches} pathCurves3d={sweepCurves} reference={sketchReference} workingTimelineId={designOf(project).editingSketchId} projectId={project.id} sketch={project.sketch} tool={sketchTool} dimensionMode={sketchDimensionMode} cancelVersion={sketchCancelVersion} selectedId={selectedId} onSelect={setSelectedId} onAddEntity={(entity: SketchEntity) => applyProjectOperation({ kind: "add-sketch-entity", entity })} onDeleteEntity={(entityId) => { if (applyProjectOperation({ kind: "delete-sketch-entity", entityId })) setSelectedId(null); }} onAddConstraint={(constraint: WorkbenchSketchConstraint) => applyProjectOperation({ kind: "add-sketch-constraint", constraint })} onDeleteConstraint={(constraintId) => applyProjectOperation({ kind: "delete-sketch-constraint", constraintId })} onSetDimension={(entityId, dimension, valueMm, extra) => setSketchDimension(entityId, dimension, valueMm, extra)} constraintExtras={{ revision: project.revision, pierceHits: () => listPierceHits(project), pierceRefresh: () => { const edit = pierceRefreshEdit(project); if (edit === undefined) return undefined; const { kind: _kind, ...plan } = edit; return plan; }, pierceUnresolved: () => refreshPierceConstraints(project).unresolved }} onToggleConstruction={(entityId) => applyProjectOperation({ kind: "toggle-sketch-construction", entityId })} onToggleVisibility={(entityId) => applyProjectOperation({ kind: "toggle-sketch-entity-visibility", entityId })} viewportState={viewportState} onNavigationMode={setViewportNavigation} onSelectionFilter={setViewportSelectionFilter} onOrientation={setViewportOrientation} onViewAngles={setViewportAngles} onProjection={setViewportProjection} onGrid={setViewportGrid} onAxes={setViewportAxes} fitSerial={sketchFitSerial} onContextMenu={openRadialContextMenu} onMessage={(text) => setStatusText(friendlySketchText(text, [projectRef.current.sketch]))} optionsRevealRequest={sketchOptionsRevealRequest} solidBodies={(project.part.generalBodies ?? []).map((body) => ({ id: body.id, name: body.name }))} targetBodies={project.part.generalBodies ?? []} onCreateSolid={(profileId, plane, operation, valueMm, edge, direction, target, advancedParams) => guard(createGeneralSolid(profileId, plane, operation, valueMm, edge, direction, target, advancedParams), "Creating the solid")} previewSolidValue={previewSolidValue} onChangePlane={() => openSketchPlaneDialog("set")} onDisplayUnit={(unit) => guard(changeUnit(unit), "Changing the unit")} editTool={sketchEditTool} showMovable={sketchShowMovable} checkOpen={sketchCheckOpen} request={sketchRequest} onConstraintToolChange={setSketchConstraintTool} onProjectBody={() => runSketchCommand("project-body", "with the Project key")} onApplyEdit={(plan: SketchEditPlan) => applyProjectOperation({ kind: "apply-sketch-edit", ...plan })} onSetSuppressed={(constraintIds, suppressed) => applyProjectOperation({ kind: "set-sketch-constraints-suppressed", constraintIds, suppressed })} onPlaceDimensionLabel={(constraintId, offsetPx) => applyProjectOperation({ kind: "set-sketch-dimension-label", constraintId, offsetPx })} onCloseEditTool={() => { setSketchEditTool(null); setStatusText("Sketch edit tool closed."); }} onCloseCheck={() => setSketchCheckOpen(false)} onActivateTool={(tool) => activateSketchTool(tool, "from the keyboard")} onActivateDimension={() => activateSketchDimension("from the keyboard")} onExitDimension={() => { setSketchDimensionMode(false); setStatusText("Sketch Dimension finished."); }} onActivateEditTool={(tool) => activateSketchEdit(tool, "from the keyboard")} onFinishSketch={() => guard(finishSketch(), "Finishing the sketch")} onCancelSketch={cancelSketch} onSelectionCount={setSketchSelectionCount} evaluateText={(text) => evaluateTextInDesign(designOf(project), text, project.sketch)} />}
      {!masterCartOpen && isThreeDimensional && <section className="workspace-canvas model-stage" aria-label={`${project.activeWorkspace} three-dimensional viewport`}>
        <canvas ref={canvasRef} className="model-canvas" role="img" aria-label={`Interactive ${project.activeWorkspace} preview`} />
        <div ref={cameraCursorRef} className="camera-cad-cursor" hidden aria-hidden="true"><i /><span>INDEX</span></div>
        {project.activeWorkspace === "assembly" && <div className="assembly-gesture-hud" aria-live="polite">
          <span><i />Open right palm · acquire lock</span>
          <span><i />Index cursor · pinch and hold to orbit</span>
          <span><i />Palm near / far · explode / assemble</span>
          <strong>{displayedAssembly.explodeMm.toFixed(1)} mm <small>{assemblyExplodePercent}% of {assemblyExplodeMaxMm.toFixed(1)} mm max</small></strong>
        </div>}
        <ViewportChrome
          workspace={project.activeWorkspace as "part" | "assembly" | "surface" | "vehicle"}
          state={viewportState}
          panelPicking={commandPanel !== null}
          measurePoints={measurePoints}
          onNavigationMode={setViewportNavigation}
          onSelectionFilter={setViewportSelectionFilter}
          onOrientation={setViewportOrientation}
          onViewAngles={setViewportAngles}
          onProjection={setViewportProjection}
          onGrid={setViewportGrid}
          onAxes={setViewportAxes}
          onShadingMode={(mode) => viewportRef.current?.setShadingMode(mode)}
          onBodyColor={(color) => viewportRef.current?.setBodyColor(color)}
          onBackgroundTone={(tone: ViewportBackgroundTone) => viewportRef.current?.setBackgroundTone(tone)}
          onEdgePick={(settings) => viewportRef.current?.setEdgePickSettings(settings)}
          onFit={fitViewport}
          onHome={homeViewport}
          onClearMeasure={() => setMeasurePoints([])}
        />
        {commandPanel !== null && <CommandPanel
          state={commandPanel}
          busy={status === "working"}
          onValue={(fieldId, text) => setCommandPanel((current) => current === null ? current : panelWithValue(current, fieldId, text))}
          onClearSelection={() => setCommandPanel((current) => current === null ? current : panelClearSelection(current))}
          onCommit={() => void commitCommandPanel()}
          onCancel={() => { setCommandPanel(null); setStatus("ready"); setStatusText("Command cancelled; nothing changed."); }}
          previewNote={partPreview.note}
        />}
        {partCreate !== null && <PartCreatePanel
          state={partCreate}
          sketches={partCreateSketches}
          bodies={(project.part.generalBodies ?? []).map((body) => ({ id: body.id, name: body.name }))}
          selectedId={selectedId}
          busy={status === "working"}
          parse={(text, field) => parseCreateValue(project, partCreate.kind, field, text)}
          onAction={(action) => setPartCreate((current) => (current === null ? current : partCreateReduce(current, action, partCreateSketches)))}
          onCommit={() => void commitPartCreate()}
          onCancel={cancelPartCreate}
        />}
        <ViewportMetrics workspace={project.activeWorkspace} model={model} imported={activeImport} project={project} interferenceCount={interferences.length} surfaceTriangles={surfacePreview.metrics.triangles} vehicleAnalysis={vehiclePreview.analysis} vehiclePrimitiveCount={vehiclePreview.scene.primitives.length} />
        {project.activeWorkspace === "part" && analysisRequest !== null && activeImport === undefined && <AnalysisLayer part={project.part} viewportRef={viewportRef} mode={analysisRequest.mode} nonce={analysisRequest.nonce} onClose={() => setAnalysisRequest(null)} onMessage={setStatusText} />}
        {quickMeasure !== undefined && <div className="quick-measure-bar" role="status" aria-live="polite" aria-label="Quick measure"><span className="quick-measure-title">{quickMeasure.title}</span>{quickMeasure.metrics.map((metric, index) => <span key={index}>{metric}</span>)}</div>}
      </section>}
      {!masterCartOpen && <>
      {project.activeWorkspace === "part" && activeImport === undefined && <PartInspector onGeneralBodyToAssembly={createComponentFromGeneralBody} onGeneralBodyVisibility={(bodyId) => { applyProjectOperation({ kind: "toggle-general-body-visibility", bodyId }); }} onGeneralBodyDelete={(bodyId) => { if (applyProjectOperation({ kind: "delete-general-body", bodyId })) setSelectedId(null); }} design={designOf(project)} onEditFeature={editTimelineFeature} part={project.part} model={model} working={status === "working"} bodyColor={viewportState.bodyColor} shadingMode={viewportState.shadingMode} selectedId={selectedId} selectedFace={selectedFace !== null && selectedFace.bodyId === selectedId ? selectedFace.faceIndex : null} onSelectFace={(bodyId, faceIndex) => setSelectedFace(faceIndex === null ? null : { bodyId, faceIndex })} onSelect={setSelectedId} onBodyColor={(color) => viewportRef.current?.setBodyColor(color)} onShadingMode={(mode) => viewportRef.current?.setShadingMode(mode)} onCommit={(parameter, value) => void commitPartParameter(parameter, value)} onInsertIntoAssembly={insertCurrentPartIntoAssembly} onCreatePreviewBody={createPartPreviewBody} onPreviewBodyTransform={(bodyId, translationMm, rotationDeg) => applyProjectOperation({ kind: "set-part-preview-body-transform", bodyId, translationMm, rotationDeg })} onPreviewBodySize={(bodyId, sizeMm, primitiveParams) => applyProjectOperation({ kind: "set-part-preview-body-size", bodyId, sizeMm, ...(primitiveParams === undefined ? {} : { primitiveParams }) })} onPreviewBodyColor={(bodyId, color) => applyProjectOperation({ kind: "set-part-preview-body-color", bodyId, color })} onPreviewBodyVisibility={(bodyId) => applyProjectOperation({ kind: "toggle-part-preview-body-visibility", bodyId })} onPreviewBodyDelete={(bodyId) => { if (applyProjectOperation({ kind: "delete-part-preview-body", bodyId })) setSelectedId(null); }} onConstructionReference={handleConstructionReference} />}
      {project.activeWorkspace === "part" && activeImport !== undefined && <ImportedModelInspector result={activeImport} onExchange={() => setExchangeOpen(true)} onClear={clearActiveImport} onAddSolids={addImportedSolids} />}
      {project.activeWorkspace === "assembly" && <AssemblyInspector assembly={displayedAssembly} maxExplodeMm={assemblyExplodeMaxMm} selectedId={selectedId} interferences={interferences} onTemplate={requestAssemblyTemplate} onExplodePreview={previewAssemblyExplode} onExplodeCommit={commitAssemblyExplode} onMove={(componentId, translationMm) => applyProjectOperation({ kind: "set-component-translation", componentId, translationMm })} onToggleGrounded={(componentId) => applyProjectOperation({ kind: "toggle-component-grounded", componentId })} onToggleVisible={(componentId) => applyProjectOperation({ kind: "toggle-component-visibility", componentId })} onDelete={deleteAssemblyComponent} onAddMate={(mate) => applyProjectOperation({ kind: "add-assembly-mate", mate })} onSolveMates={() => applyProjectOperation({ kind: "solve-assembly-mates" })} onDeleteMate={(mateId) => { if (applyProjectOperation({ kind: "delete-assembly-mate", mateId }) && selectedId === mateId) setSelectedId(null); }} onSelect={setSelectedId} onOpenElectricalSource={(componentId) => { switchWorkspace("electrical"); setSelectedId(componentId ?? null); setTreeRevealRequest((request) => request + 1); }} linkReports={assemblyLinkRows} bodyChoices={assemblyBodyChoices} onRebuildComponents={(componentIds) => applyProjectOperation({ kind: "rebuild-assembly-components", ...(componentIds === undefined ? {} : { componentIds }) })} onLinkComponent={(componentId, bodyId) => applyProjectOperation({ kind: "link-assembly-component", componentId, bodyId })} onUnlinkComponent={(componentId) => applyProjectOperation({ kind: "unlink-assembly-component", componentId })} freedoms={assemblyFreedomRows} jointProblems={assemblyJointProblems} onAddJoint={(joint) => applyProjectOperation({ kind: "add-assembly-joint", joint })} onDeleteJoint={(jointId) => { if (applyProjectOperation({ kind: "delete-assembly-joint", jointId }) && selectedId === jointId) setSelectedId(null); }} onDriveJoint={(jointId, motion) => applyProjectOperation({ kind: "set-assembly-joint-motion", jointId, motion })} onPreviewJoint={previewAssemblyJoint} onCommitJoint={commitAssemblyJoint} dragFreedom={assemblyDragFreedom} onDragFreedom={setAssemblyDragFreedom} onJointLimits={(jointId, limits) => applyProjectOperation({ kind: "set-assembly-joint-limits", jointId, limits })} onRestJoints={() => applyProjectOperation({ kind: "rest-assembly-joints" })} projectRevision={project.revision} clash={assemblyClash} clashRunning={assemblyClashRunning} onRunClash={runAssemblyClash} clearance={assemblyClearanceState} onMeasureClearance={(firstId, secondId) => void measureAssemblyClearance(firstId, secondId)} />}
      {project.activeWorkspace === "surface" && <SurfaceInspector surface={project.surface} metrics={surfacePreview.metrics} onParameter={(parameter, value) => applyProjectOperation({ kind: "set-surface-parameter", parameter, value })} />}
      {project.activeWorkspace === "drawing" && <DrawingWorkspace settings={project.drawing} artifact={drawing} sources={drawingSourceOptions(project, productionSpec === undefined)} onSource={chooseDrawingSource}
        {...(productionSpec === undefined || producedDrawing === undefined ? {} : { production: { drawing: productionSpec, built: producedDrawing, sheetIndex: drawingSheetIndex, onSheetIndex: setDrawingSheetIndex, onChange: (next: ProductionDrawing, label: string) => applyProjectOperation({ kind: "set-drawing-production", production: next, label }), onExport: exportDrawing } })}
        onSheet={(sheet) => applyProjectOperation({ kind: "set-drawing-sheet", sheet })} onProjection={(projection) => applyProjectOperation({ kind: "set-drawing-projection", projection })} onScale={(scale) => applyProjectOperation({ kind: "set-drawing-scale", scale })} onDimensions={(show) => applyProjectOperation({ kind: "set-drawing-dimensions", show })} onViewPreset={(preset) => applyProjectOperation({ kind: "set-drawing-view-preset", preset })} onDisplayStyle={(style) => applyProjectOperation({ kind: "set-drawing-display-style", style })} onSectionView={(show) => applyProjectOperation({ kind: "set-drawing-section-view", show })} onDraftingStandard={(standard) => applyProjectOperation({ kind: "set-drawing-drafting-standard", standard })} onGdt={(show) => applyProjectOperation({ kind: "set-drawing-gdt", show })} onDatumScheme={(scheme) => applyProjectOperation({ kind: "set-drawing-datum-scheme", scheme })} onGdtSpecification={(positionMm, flatnessMm, perpendicularityMm) => applyProjectOperation({ kind: "set-drawing-gdt-specification", positionMm, flatnessMm, perpendicularityMm })} onGeneralTolerance={(linearMm, angularDeg) => applyProjectOperation({ kind: "set-drawing-general-tolerance", linearMm, angularDeg })} onNotes={(notes) => applyProjectOperation({ kind: "set-drawing-notes", notes })} onTitleBlock={(fields) => applyProjectOperation({ kind: "set-drawing-title-block", ...fields })} />}
      {project.activeWorkspace === "electrical" && <ElectricalWorkspace intent={project.electrical} artifact={electrical} selectedId={selectedId} onSelect={setSelectedId} onTemplate={requestElectricalTemplate} onStandard={(standard) => { if (standard !== project.electrical.standard) applyProjectOperation({ kind: "set-electrical-standard", standard }); else setStatusText(`Electrical symbol basis is already ${standard}.`); }} onInsertComponent={insertElectricalComponent} onMoveComponent={(componentId, position) => { const current = project.electrical.components.find((component) => component.id === componentId)?.position; if (current === undefined || current[0] !== position[0] || current[1] !== position[1]) applyProjectOperation({ kind: "set-electrical-component-position", componentId, position }); }} onDeleteComponent={(componentId) => { if (applyProjectOperation({ kind: "delete-electrical-component", componentId })) setSelectedId(null); }} onAddNet={addElectricalNet} onDeleteNet={(netId) => { if (applyProjectOperation({ kind: "delete-electrical-net", netId })) setSelectedId(null); }} onNotes={(notes) => { if (notes !== project.electrical.notes) applyProjectOperation({ kind: "set-electrical-notes", notes }); }} onPhysicalize={requestElectromechanicalAssembly} onDownload={() => downloadBlob(new Blob([electrical.svg], { type: "image/svg+xml" }), exportFileName(projectRef.current.name, "electrical", "svg"))} />}
      {project.activeWorkspace === "vehicle" && <VehicleWorkspace intent={project.vehicle} analysis={vehiclePreview.analysis} geometry={vehiclePreview.geometry} primitiveCountByLayer={vehiclePreview.primitiveCountByLayer} selectedId={selectedId} onSelect={setSelectedId} onTemplate={requestVehicleTemplate} onParameter={(parameter, value) => applyProjectOperation({ kind: "set-vehicle-parameter", parameter, value })} onState={(state) => applyProjectOperation({ kind: "set-vehicle-simulation-state", state })} onLayer={(layer) => applyProjectOperation({ kind: "toggle-vehicle-layer", layer })} onFit={fitViewport} onMessage={setStatusText} onEvidenceStatus={(field, reviewed) => applyProjectOperation({ kind: "set-vehicle-evidence-status", field, reviewed })} />}
      {project.activeWorkspace === "automate" && <AutomateWorkspace project={project} selectedId={selectedId} remoteRevealRequest={automateRemoteReveal} onSelect={setSelectedId} onApplyProject={(next, message) => { const valid = validateWorkbenchProject(next); if (valid.ok) { pushProject(valid.value); setStatusText(message); return; } const first = valid.diagnostics[0]; setDiagnostic(first === undefined ? undefined : { code: first.code, message: first.message, recovery: first.recovery }); setStatus("error"); setStatusText(first?.message ?? "The confirmed preview failed project validation and was not applied."); }} onReviewElectromechanical={requestElectromechanicalAssembly} onMessage={setStatusText} />}
      </>}
      {!masterCartOpen && <PanelRail side="inspector" collapsed={inspectorCollapsed} onToggle={() => setInspectorCollapsed((collapsed) => !collapsed)} />}
    </section>}
    {contextMenu !== undefined && contextMenu.radial === true && <MarkingMenu
      x={contextMenu.x}
      y={contextMenu.y}
      model={buildMarkingMenu({ ...(project.activeWorkspace === "sketch" ? { sketchActivity: sketchActivityOf(sketchTool, sketchEditTool, sketchDimensionMode, lastSketchCommandRef.current) } : {}), workspace: project.activeWorkspace, selectionId: contextMenu.selectionId, selectionKind: contextMenu.selectionKind, canUndo, canRedo, faceSelected: selectedFace !== null && selectedFace.bodyId === contextMenu.selectionId, bodyCount: (project.part.generalBodies ?? []).length + (project.part.previewBodies ?? []).length })}
      onRun={runContextCommand}
      onMore={() => setContextMenu({ ...contextMenu, radial: false })}
      onClose={() => setContextMenu(undefined)}
    />}
    {onView.element}
    {contextMenu !== undefined && contextMenu.radial !== true && <WorkbenchContextMenu x={contextMenu.x} y={contextMenu.y} selectionLabel={contextMenu.selectionId ?? `${project.activeWorkspace} canvas`} commands={contextCommands} onRun={runContextCommand} onClose={() => setContextMenu(undefined)} />}
    {groupDeleteRequest !== null && <DeleteStepDialog impact={groupDeleteRequest.impact} headline={groupDeleteHeadline(groupDeleteRequest.impact, groupDeleteRequest.group)} onCancel={() => setGroupDeleteRequest(null)} onConfirm={() => { const request = groupDeleteRequest; setGroupDeleteRequest(null); runGroupOperations(groupDeleteIntents(designOf(projectRef.current), request.group), () => { setStepPick(null); setSelectedId(null); }); }} />}
    {deleteRequest !== null && <DeleteStepDialog impact={deleteRequest} onCancel={() => setDeleteRequest(null)} onConfirm={(mode) => { const featureId = deleteRequest.featureId; setDeleteRequest(null); performStepDelete(featureId, mode === "only"); }} />}
    {showTimeline && <TimelineBar
      history={designOf(project)}
      selectedFeatureId={selectedTimelineFeature?.id ?? null}
      busy={status === "working"}
      onSelect={selectStep}
      onEdit={editTimelineFeature}
      onRollback={(index) => timelineOperation({ kind: "set-design-rollback", index })}
      onSuppress={(feature, suppressed) => timelineOperation({ kind: "set-design-feature-suppressed", featureId: feature.id, suppressed })}
      onDelete={requestStepDelete}
      onSuppressGroup={(members, suppressed) => runGroupOperations(groupSuppressIntents(members, suppressed))}
      onDeleteGroup={requestGroupDelete}
      onMove={(feature, toIndex) => { void commitWithReplay({ kind: "move-design-feature", featureId: feature.id, toIndex }, undefined, true); }}
      onReveal={(feature) => { selectStep(feature); setTreeRevealRequest((request) => request + 1); }}
      onRename={(feature, name) => { applyProjectOperation({ kind: "rename-design-feature", featureId: feature.id, name }); }}
    />}
    <footer className="app-status"><div className={`status-copy ${status}`} role="status" aria-live={status === "error" ? "assertive" : "polite"}><span /><span className="status-message">{statusText}</span></div><div className="status-facts"><a className="app-brand-credit" href="/about" title={`${PS3D_BRAND.name} - ${PS3D_BRAND.serviceLine}`}>{PS3D_BRAND.name}</a><button className={`status-health ${designHealth.overallStatus}`} onClick={openDesignHealth}>health {designHealth.score}</button><button className="status-shortcuts" onClick={() => setShortcutsOpen(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">? keys</button><button className="status-build" onClick={() => setAboutOpen(true)} title="Which build is running. Click for details and to copy it." aria-label={formatBuildLabel(buildUpdate.running)}>{formatBuildLabel(buildUpdate.running)}</button><span>{document.displayUnit}</span><span>{project.activeWorkspace === "sketch" ? selectionCountLabel(sketchSelectionCount) : selectedId === null ? "0 selected" : "1 selected"}</span><span>{renderStudioOpen ? `${renderSettings.resolution} ${renderSettings.format}` : masterCartOpen ? "parametric preview" : isThreeDimensional ? viewportState.selectionFilter : project.activeWorkspace === "electrical" ? `ERC ${electrical.erc.status}` : "local"}</span><span>{renderStudioOpen ? "render-studio" : masterCartOpen ? "master-cart" : project.activeWorkspace}</span></div>{diagnostic !== undefined && <div className="diagnostic-toast" role="alert"><strong>{diagnostic.code}</strong><span>{diagnostic.message}</span><small>{diagnostic.recovery}</small><button onClick={() => setDiagnostic(undefined)} aria-label="Dismiss diagnostic">×</button></div>}</footer>
    <SmartFaultBrain workspace={project.activeWorkspace} report={designHealth} {...(diagnostic === undefined ? {} : { diagnostic })} onDesignHealth={openDesignHealth} onWorkspace={switchWorkspace} />
    {electromechanicalReviewOpen && <div className="engineering-confirmation-backdrop"><section ref={engineeringDialogRef} tabIndex={-1} className="engineering-confirmation-dialog exact-candidate" role="dialog" aria-modal="true" aria-labelledby="electromechanical-review-title" aria-describedby="electromechanical-review-description">
        <header><div><span>EXACT CANDIDATE REPLACEMENT REVIEW</span><h2 id="electromechanical-review-title">Circuit → wired mounting plate</h2></div><button data-dialog-initial-focus onClick={() => { setElectromechanicalReviewOpen(false); setElectromechanicalAcknowledged(false); }} aria-label="Close circuit to mounting plate review">×</button></header>
        <div className="engineering-review-metrics"><span><small>Remove</small><strong>{project.assembly.components.length} bodies · {project.assembly.mates.length} mates · {project.assembly.electricalRoutes?.length ?? 0} conductors · {project.assembly.electricalLinks?.length ?? 0} links</strong></span><span><small>Generate</small><strong>{electromechanicalCandidate.ok ? electromechanicalCandidate.value.components.length : 0} bodies · {electromechanicalCandidate.ok ? electromechanicalCandidate.value.mates.length : 0} fixed mates</strong></span><span><small>Trace</small><strong>{electromechanicalCandidate.ok ? electromechanicalCandidate.value.electricalRoutes?.length ?? 0 : 0} unsized conductors</strong></span><span><small>ERC</small><strong>{electrical.erc.errors} error · {electrical.erc.warnings} warning</strong></span></div>
        <div className="engineering-review-copy" id="electromechanical-review-description"><p>The candidate uses original generic panel packages plus a mounting plate, DIN rails, wiring ducts, bonding hardware, terminal studs, and class-colored conductor paths from <code>{ELECTROMECHANICAL_CATALOG_REVISION}</code>. It does not infer manufacturer geometry, ratings, clearances, conductor gauge, ampacity, harness construction, thermal performance, mass, procurement data, or regulatory approval.</p><p>The source schematic remains in the project. The following removed IDs, generated bodies, mappings, positions, conductor points, and individual ERC findings are the exact candidate reviewed for one undoable revision.</p>{electrical.physicalization.blockingErrors.map((error) => <p className="error" key={error}>{error}</p>)}</div>
      <div className="engineering-review-details">
        <details open><summary>Removed complete Assembly snapshot <span>{project.assembly.components.length + project.assembly.mates.length + (project.assembly.electricalRoutes?.length ?? 0) + (project.assembly.electricalLinks?.length ?? 0)}</span></summary><div className="engineering-id-list">{project.assembly.components.map((component) => <code key={component.id}>{component.id}</code>)}{project.assembly.mates.map((mate) => <code key={mate.id}>{mate.id}</code>)}{project.assembly.electricalRoutes?.map((route) => <code key={route.id}>{route.id}</code>)}{project.assembly.electricalLinks?.map((link) => <code key={`${link.electricalComponentId}:${link.assemblyComponentId}`}>{link.electricalComponentId} → {link.assemblyComponentId}</code>)}</div><pre className="engineering-assembly-snapshot">{JSON.stringify(project.assembly, null, 2)}</pre></details>
        <details open><summary>Generated bodies and source mappings <span>{electromechanicalCandidate.ok ? electromechanicalCandidate.value.components.length : 0}</span></summary><div className="engineering-candidate-list">{electromechanicalCandidate.ok ? electromechanicalCandidate.value.components.map((component) => { const link = electromechanicalCandidate.value.electricalLinks?.find((item) => item.assemblyComponentId === component.id); return <article key={component.id}><strong>{component.name}</strong><code>{component.id}</code><small>position {component.translationMm.join(", ")} mm · size {component.sizeMm.join(" × ")} mm</small><small>{link === undefined ? "reviewed support body" : `${link.electricalReference} → ${link.catalogPartId} · ${link.terminalMap.map((terminal) => `${terminal.electricalTerminal}:${terminal.catalogTerminal}`).join(", ")}`}</small></article>; }) : <p className="error">No candidate can be generated until every blocking readiness/ERC error is corrected.</p>}</div></details>
        <details open><summary>Generated fixed mates <span>{electromechanicalCandidate.ok ? electromechanicalCandidate.value.mates.length : 0}</span></summary><div className="engineering-id-list">{electromechanicalCandidate.ok && electromechanicalCandidate.value.mates.map((mate) => <code key={mate.id}>{mate.id} · {mate.kind} · {mate.componentIds.join(", ")} · {mate.status}</code>)}</div></details>
        <details open><summary>Unsized conductor paths <span>{electromechanicalCandidate.ok ? electromechanicalCandidate.value.electricalRoutes?.length ?? 0 : 0}</span></summary><div className="engineering-route-list">{electromechanicalCandidate.ok && electromechanicalCandidate.value.electricalRoutes?.map((route) => <article key={route.id}><strong>{route.name} · {route.class}</strong><small>{route.endpoints.map((endpoint) => `${endpoint.componentId}.${endpoint.terminal}`).join(" → ")}</small><code>{route.pointsMm.map((point) => `(${point.join(",")})`).join(" → ")}</code></article>)}</div></details>
        <details open><summary>Complete generated Assembly snapshot <span>{electromechanicalCandidate.ok ? "all fields" : "blocked"}</span></summary>{electromechanicalCandidate.ok ? <pre className="engineering-assembly-snapshot">{JSON.stringify(electromechanicalCandidate.value, null, 2)}</pre> : <p className="error">No generated Assembly snapshot is available until every blocking readiness/ERC error is corrected.</p>}</details>
        <details open><summary>Electrical rule-check findings <span>{electrical.erc.issues.length}</span></summary><div className="engineering-issue-list">{electrical.erc.issues.length === 0 ? <p>No structural ERC findings.</p> : electrical.erc.issues.map((issue) => <p className={issue.severity} key={issue.id}><strong>{issue.severity.toUpperCase()} · {issue.message}</strong><small>{issue.recovery}</small></p>)}</div></details>
      </div>
        <label className="engineering-confirmation-check"><input type="checkbox" checked={electromechanicalAcknowledged} onChange={(event) => setElectromechanicalAcknowledged(event.target.checked)} /><span>I reviewed the complete removed Assembly snapshot, every prior/generated ID, candidate body/mapping/position, fixed mate, conductor path, ERC finding, and the non-construction generic-panel boundary.</span></label><footer><button onClick={() => { setElectromechanicalReviewOpen(false); setElectromechanicalAcknowledged(false); }}>Cancel</button><button className="primary" disabled={!electromechanicalAcknowledged || !electromechanicalCandidate.ok || electrical.physicalization.status === "blocked" || electrical.erc.errors > 0} onClick={generateElectromechanicalAssembly}>Generate wired mounting plate</button></footer>
    </section></div>}
      {pendingAssemblyTemplate !== undefined && <div className="engineering-confirmation-backdrop"><section ref={engineeringDialogRef} tabIndex={-1} className="engineering-confirmation-dialog compact" role="dialog" aria-modal="true" aria-labelledby="assembly-replacement-title" aria-describedby="assembly-replacement-description"><header><div><span>{project.assembly.electromechanicalSource === undefined ? "REPLACE ASSEMBLY" : "LINKED ASSEMBLY PROTECTION"}</span><h2 id="assembly-replacement-title">{project.assembly.electromechanicalSource === undefined ? "Replace the current assembly?" : "Break ECAD trace and replace assembly?"}</h2></div><button onClick={() => setPendingAssemblyTemplate(undefined)} aria-label="Close assembly replacement review">×</button></header><div className="engineering-review-copy" id="assembly-replacement-description">{project.assembly.electromechanicalSource === undefined
          ? <p>The current assembly has {project.assembly.components.length} components and {project.assembly.mates.length} mates. Replacing it with <strong>{pendingAssemblyTemplate.replaceAll("-", " ")}</strong> removes them all. The replacement is one undoable revision, so Undo restores the current assembly.</p>
          : <p>The current assembly has {project.assembly.electricalLinks?.length ?? 0} ECAD-linked packages and {project.assembly.electricalRoutes?.length ?? 0} conductor paths. Replacing it with <strong>{pendingAssemblyTemplate.replaceAll("-", " ")}</strong> removes that physical trace from Assembly, while preserving the source schematic. The replacement is one undoable revision.</p>}</div><footer><button data-dialog-initial-focus onClick={() => setPendingAssemblyTemplate(undefined)}>Cancel</button><button className="danger" onClick={() => { const template = pendingAssemblyTemplate; setPendingAssemblyTemplate(undefined); applyProjectOperation({ kind: "apply-assembly-template", template }); }}>{project.assembly.electromechanicalSource === undefined ? "Replace assembly" : "Break link and replace"}</button></footer></section></div>}
    {pendingElectricalTemplate !== undefined && <div className="engineering-confirmation-backdrop"><section ref={engineeringDialogRef} tabIndex={-1} className="engineering-confirmation-dialog compact" role="dialog" aria-modal="true" aria-labelledby="electrical-template-replacement-title" aria-describedby="electrical-template-replacement-description"><header><div><span>SCHEMATIC REPLACEMENT REVIEW</span><h2 id="electrical-template-replacement-title">Replace current devices and nets?</h2></div><button onClick={cancelElectricalTemplateReview} aria-label="Close schematic replacement review">×</button></header><div className="engineering-review-copy" id="electrical-template-replacement-description"><p>Generating <strong>{pendingElectricalTemplate.replaceAll("-", " ")}</strong> replaces all {project.electrical.components.length} current devices and {project.electrical.nets.length} current nets, including local edits. The replacement is one undoable project revision.</p></div><footer><button data-dialog-initial-focus onClick={cancelElectricalTemplateReview}>Cancel</button><button className="danger" onClick={() => { const template = pendingElectricalTemplate; setPendingElectricalTemplate(undefined); if (applyProjectOperation({ kind: "apply-electrical-template", template })) setSelectedId(null); }}>Replace and generate</button></footer></section></div>}
    {pendingVehicleTemplate !== undefined && <div className="engineering-confirmation-backdrop"><section ref={engineeringDialogRef} tabIndex={-1} className="engineering-confirmation-dialog compact" role="dialog" aria-modal="true" aria-labelledby="vehicle-template-replacement-title" aria-describedby="vehicle-template-replacement-description"><header><div><span>VEHICLE TOPOLOGY REPLACEMENT REVIEW</span><h2 id="vehicle-template-replacement-title">Replace the current engineering study?</h2></div><button onClick={() => { setPendingVehicleTemplate(undefined); setStatusText("Vehicle replacement cancelled; the current topology and inputs were preserved."); }} aria-label="Close vehicle topology replacement review">×</button></header><div className="engineering-review-copy" id="vehicle-template-replacement-description"><p>Replacing <strong>{project.vehicle.template.replaceAll("-", " ")}</strong> with <strong>{pendingVehicleTemplate.replaceAll("-", " ")}</strong> resets all {Object.keys(project.vehicle.parameters).length} vehicle inputs, the suspension state, evidence-status fields, and layer visibility to the target generic template. The current {vehiclePreview.geometry.hardpoints.length}-hardpoint graph is removed. The replacement is one undoable project revision.</p><p>The new package remains illustrative and carries the same do-not-fabricate, roadworthiness, and homologation boundaries.</p></div><footer><button data-dialog-initial-focus onClick={() => { setPendingVehicleTemplate(undefined); setStatusText("Vehicle replacement cancelled; the current topology and inputs were preserved."); }}>Cancel</button><button className="danger" onClick={() => { const template = pendingVehicleTemplate; setPendingVehicleTemplate(undefined); if (applyProjectOperation({ kind: "apply-vehicle-template", template })) setSelectedId(null); }}>Replace topology and inputs</button></footer></section></div>}
    {combineRequest !== null && <CombineDialog bodies={(project.part.generalBodies ?? []).map((body) => ({ id: body.id, name: body.name, visible: body.visible }))} initialTargetId={combineRequest.targetId} initialMode={combineRequest.mode} onApply={applyCombine} onCancel={() => { modelRebuild.cancel(); setCombineRequest(null); }} />}
    {patternDialog !== null && <PatternDialog
      key={`${patternDialog.mode}:${patternDialog.kind}:${patternDialog.groupId ?? patternDialog.sourceBodyId}`}
      kind={patternDialog.kind} mode={patternDialog.mode} sourceBodyId={patternDialog.sourceBodyId}
      sourceName={(project.part.generalBodies ?? []).find((body) => body.id === patternDialog.sourceBodyId)?.name ?? "the body"}
      features={patternableFeatures(project, patternDialog.sourceBodyId).map((feature) => ({ id: feature.id, name: feature.name }))}
      axes={(project.part.constructionAxes ?? []).map((axis) => ({ id: axis.id, name: axis.name }))}
      planes={(project.part.construction ?? []).map((plane) => ({ id: plane.id, name: plane.name }))}
      {...(patternDialog.initial === undefined ? {} : { initial: patternDialog.initial })}
      preview={(request) => previewPattern(projectRef.current, request)}
      onApply={applyPatternRequest}
      onCancel={() => { modelRebuild.cancel(); setPatternDialog(null); }} />}
    <RebuildNotice />
    <CommandPalette open={paletteOpen} workspace={project.activeWorkspace} onClose={() => setPaletteOpen(false)} onCommand={executeCadCommand} />
    {!masterCartOpen && !renderStudioOpen && gestureWorkspaceOf(project.activeWorkspace) !== undefined && <>
      <CameraGestureControl
        workspace={gestureWorkspaceOf(project.activeWorkspace) ?? "part"}
        currentExplodeMm={displayedAssembly.explodeMm}
        maxExplodeMm={assemblyExplodeMaxMm}
        onOrbit={(deltaX, deltaY) => viewportRef.current?.orbitByPixels(deltaX, deltaY)}
        onCursor={updateCameraCursor}
        onExplodePreview={previewAssemblyExplode}
        onExplodeCommit={commitAssemblyExplode}
        onMessage={setStatusText}
      />
      <GestureLayer workspace={gestureWorkspaceOf(project.activeWorkspace) ?? "part"} runCommand={runContextCommand} />
    </>}
    <ShortcutsOverlay open={shortcutsOpen} groups={shortcutGroupsFor(SHORTCUT_GROUPS, sketchKeymap)} onClose={() => setShortcutsOpen(false)} />
    <ExchangeCenter open={exchangeOpen} busy={exchangeBusy} hasScene={!masterCartOpen && isThreeDimensional} exportContents={exchangeExportContents} activeImport={activeImport} feedback={exchangeFeedback} onClose={() => setExchangeOpen(false)} onImport={(files, unit) => void importExchangeFiles(files, unit)} onExport={(format, unit) => void exportExchangeFormat(format, unit)} onStepExport={(unit) => exportStepFile(unit)} onPdfPackage={() => void exportPdfPackage()} onInteractivePdf={(file) => void exportInteractivePdf(file)} onClearImport={clearActiveImport} />
    {designHealthOpen && <DesignHealthCenter report={designHealth} onClose={() => setDesignHealthOpen(false)} onWorkspace={switchWorkspace} />}
    <SaveProjectDialog open={saveDialogMode !== undefined} mode={saveDialogMode ?? "save-as"} projectName={project.name} workspaceStatus={fileWorkspaceStatus} onConfirm={(fileName) => void confirmSaveDialog(fileName)} onClose={() => setSaveDialogMode(undefined)} />
    <NewProjectDialog
      open={newDialogOpen}
      dirty={projectDirty}
      onConfirm={(name, workspace, sample) => { setNewDialogOpen(false); void createNewProject(name, workspace, sample); }}
      onSaveAndCreate={(name, workspace, sample) => {
        setNewDialogOpen(false);
        void (async () => {
          await saveAll();
          if (projectRef.current.revision === savedRevisionRef.current) await createNewProject(name, workspace, sample);
          else setStatusText("The project was not saved, so the new design was not created. Save it, then use File > New again.");
        })();
      }}
      onClose={() => setNewDialogOpen(false)}
    />
    <ConstructionPlaneDialog open={constructionDialog !== null} mode={constructionDialog ?? "through-two-edges"} axes={project.part.constructionAxes ?? []} bodies={project.part.generalBodies ?? []} binders={project.part.constructionBinders ?? []} paths={constructionDialog === null ? [] : sketchPathOptions(project.sketch, designOf(project))} picking={constructionPicking} onPickEdge={pickEdgeForConstructionPlane} onConfirm={confirmConstructionPlane} onClose={() => setConstructionDialog(null)} />
    <SketchPlaneDialog unit={unitToShow(project, document.displayUnit)} open={sketchPlaneDialogOpen} initialPlane={project.sketch.plane === "datum:xz" ? "xz" : project.sketch.plane === "datum:yz" ? "yz" : "xy"} initialOffsetMm={sketchPlaneDialogMode === "new" ? 0 : project.sketch.planeOffsetMm ?? 0} initialTilt={sketchPlaneDialogMode === "new" ? undefined : project.sketch.planeTilt} anglePlanes={anglePlaneOptions} framePlanes={framePlaneOptions} faces={sketchFaceOptions} existingPlanes={existingSketchPlanes(designOf(project).features, project.sketch)} mode={sketchPlaneDialogMode} {...(sketchPlaneDialogMode === "new" && (project.part.generalBodies ?? []).some((body) => body.visible) ? { onPickFace: () => guard(pickFaceForSketch(), "Picking a face for the sketch") } : {})} currentPlaneChip={describeSketchPlane(project.sketch).chip} {...(sketchPlaneOffered ? { onContinue: () => { setSketchPlaneDialogOpen(false); switchWorkspace("sketch"); } } : {})} onConfirm={confirmSketchPlane} onClose={() => setSketchPlaneDialogOpen(false)} />
    <AboutDialog open={aboutOpen} update={buildUpdate} onClose={() => setAboutOpen(false)} />
    <ChangeParametersDialog open={parametersOpen} project={project} busy={status === "working"} onApply={changeParameters} onClose={() => setParametersOpen(false)} />
    {curveTools.panels}
    <FeatureEditDialog feature={featureEdit} project={project} busy={status === "working"} escapeFlags={escapeFlags} onApply={(next) => { featureEditApplyingRef.current = true; void updateTimelineSolid(next).finally(() => { featureEditApplyingRef.current = false; }); }} onClose={() => { if (featureEditApplyingRef.current) modelRebuild.cancel(); setFeatureEdit(undefined); }} onPreview={setDockPreview} valueBridge={dockBridge} previewNote={partPreview.note} />
    <BendTableDialog
      open={bendTableBodyId !== undefined}
      bodyName={project.part.generalBodies?.find((body) => body.id === bendTableBodyId)?.name ?? "Sheet metal"}
      table={bendTableBodyId === undefined ? undefined : baseFeatureOf(designOf(project), bendTableBodyId)?.sheetBendTable}
      onApply={(table) => void applyBendTable(table)}
      onExportRows={(table) => downloadBlob(new Blob([bendTableRowsCsv(table)], { type: "text/csv" }), exportFileName(project.name, "bend-table-rows", "csv"))}
      onClose={() => setBendTableBodyId(undefined)}
    />
  </main>;
}

function ViewportMetrics(props: { readonly workspace: WorkspaceId; readonly model: ModelSuccessResponse | undefined; readonly imported: ExchangeImportResult | undefined; readonly project: WorkbenchProject; readonly interferenceCount: number; readonly surfaceTriangles: number; readonly vehicleAnalysis: ReturnType<typeof buildVehiclePreview>["analysis"]; readonly vehiclePrimitiveCount: number }): React.JSX.Element {
  if (props.workspace === "part" && props.imported !== undefined) return <div className="viewport-metrics"><div><span>Reference</span><strong>{props.imported.primaryFileName}</strong></div><div><span>Triangles</span><strong>{props.imported.metrics.triangleCount.toLocaleString()}</strong></div><div><span>Fidelity</span><strong>tessellated · {props.imported.sourceUnit}</strong></div></div>;
  if (props.workspace === "part") return <div className="viewport-metrics"><div><span>Body</span><strong>{props.model?.render.bodyId ?? "starting"}</strong></div><div><span>Triangles</span><strong>{props.model?.render.topology.triangles ?? "—"}</strong></div><div><span>Validity</span><strong>{props.model === undefined ? "pending" : "closed · manifold"}</strong></div></div>;
  if (props.workspace === "assembly") return <div className="viewport-metrics"><div><span>Components</span><strong>{props.project.assembly.components.filter((component) => component.visible).length}/{props.project.assembly.components.length} visible</strong></div><div><span>Mates</span><strong>{props.project.assembly.mates.filter((mate) => mate.status === "satisfied").length}/{props.project.assembly.mates.length} satisfied</strong></div><div><span>Joints</span><strong>{props.project.assembly.joints?.length ?? 0}</strong></div><div><span>Box screen</span><strong>{props.interferenceCount} candidate{props.interferenceCount === 1 ? "" : "s"}</strong></div></div>;
  if (props.workspace === "vehicle") return <div className="viewport-metrics vehicle"><div><span>Template</span><strong>{props.project.vehicle.template.replaceAll("-", " ")}</strong></div><div><span>State / primitives</span><strong>{props.project.vehicle.state.replaceAll("-", " ")} · {props.vehiclePrimitiveCount}</strong></div><div><span>Engineering screen</span><strong className={props.vehicleAnalysis.status}>{props.vehicleAnalysis.status} · {props.vehicleAnalysis.errors.length} blocked / {props.vehicleAnalysis.warnings.length} review</strong></div></div>;
  return <div className="viewport-metrics"><div><span>Surface</span><strong>{props.project.surface.mode}</strong></div><div><span>Triangles</span><strong>{props.surfaceTriangles}</strong></div><div><span>Boundary</span><strong>open · finite</strong></div></div>;
}

function defaultPartPreviewSize(shape: PartPreviewBodyShape): Vec3 {
  if (isNewPrimitiveShape(shape)) return defaultPrimitive(shape).sizeMm;
  if (shape === "block") return [36, 28, 20];
  if (shape === "sphere") return [26, 26, 26];
  if (shape === "cone") return [28, 14, 34];
  // A torus uses sizeMm[0] as the major diameter and sizeMm[2] as the tube diameter; Y is unused.
  if (shape === "torus") return [40, 40, 10];
  return [28, 28, 34];
}

function partPreviewShapeLabel(shape: PartPreviewBodyShape): string {
  if (isNewPrimitiveShape(shape)) return shape.charAt(0).toUpperCase() + shape.slice(1);
  if (shape === "block") return "Block";
  if (shape === "cylinder") return "Cylinder";
  if (shape === "cone") return "Cone";
  if (shape === "torus") return "Torus";
  return "Sphere";
}

function partPreviewColor(shape: PartPreviewBodyShape): string {
  if (shape === "block") return "#b9bec5";
  if (shape === "cylinder") return "#d2d5da";
  if (shape === "cone") return "#adb3ba";
  if (shape === "torus") return "#bec4cc";
  return "#c5c9ce";
}

function clonePartPreviewBody(body: PartPreviewBody, suffix: string, deltaMm: Vec3): PartPreviewBody {
  return {
    ...body,
    id: `part-body:${crypto.randomUUID()}`,
    name: `${body.name} ${suffix}`,
    visible: true,
    translationMm: [body.translationMm[0] + deltaMm[0], body.translationMm[1] + deltaMm[1], body.translationMm[2] + deltaMm[2]]
  };
}

function orientedPreviewEnvelope(body: PartPreviewBody): Vec3 {
  if (body.shape === "sphere") return body.sizeMm;
  const half: Vec3 = body.shape === "block" || body.shape === "ellipsoid" || body.shape === "wedge"
    ? [body.sizeMm[0] / 2, body.sizeMm[1] / 2, body.sizeMm[2] / 2]
    : [body.sizeMm[0] / 2, body.sizeMm[0] / 2, body.sizeMm[2] / 2];
  const rx = body.rotationDeg[0] * Math.PI / 180;
  const ry = body.rotationDeg[1] * Math.PI / 180;
  const rz = body.rotationDeg[2] * Math.PI / 180;
  const sx = Math.sin(rx); const cx = Math.cos(rx);
  const sy = Math.sin(ry); const cy = Math.cos(ry);
  const sz = Math.sin(rz); const cz = Math.cos(rz);
  const matrix = [
    [cy * cz, cz * sx * sy - cx * sz, sx * sz + cx * cz * sy],
    [cy * sz, cx * cz + sx * sy * sz, cx * sy * sz - cz * sx],
    [-sy, cy * sx, cx * cy]
  ] as const;
  return matrix.map((row) => 2 * row.reduce((sum, value, index) => sum + Math.abs(value) * half[index]!, 0)) as unknown as Vec3;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** Error text for file dialogs: turns the browser's gesture refusal into an instruction instead of raw API wording. */
function fileErrorText(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : "";
  if (/user gesture|user activation/iu.test(raw)) return "The browser blocked its file dialog because it was not opened by a direct click. Click the button again.";
  return raw !== "" ? raw : fallback;
}

function electricalReferencePrefix(kind: ElectricalComponentKind): string {
  const prefixes: Readonly<Record<ElectricalComponentKind, string>> = {
    battery: "BAT", fuse: "F", disconnect: "QS", contactor: "K", inverter: "PCS", transformer: "T",
    breaker: "QF", load: "Y", motor: "M", ground: "PE", terminal: "X", sensor: "B", hvac: "HV"
  };
  return prefixes[kind];
}

function nextElectricalReference(references: readonly string[], prefix: string): string {
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(\\d+)$`, "u");
  const used = new Set(references.map((reference) => {
    const match = pattern.exec(reference);
    return match === null ? 0 : Number(match[1]);
  }).filter((value) => Number.isSafeInteger(value) && value > 0));
  let ordinal = 1;
  while (used.has(ordinal)) ordinal += 1;
  return `${prefix}${ordinal}`;
}

function nextElectricalPosition(positions: readonly (readonly [number, number])[]): readonly [number, number] | undefined {
  for (const y of [200, 330, 460] as const) {
    for (const x of [150, 330, 510, 690, 870, 1050, 1230, 1410] as const) {
      if (!isElectricalSheetPositionAvailable([x, y])) continue;
      if (positions.some((position) => Math.abs(position[0] - x) < 90 && Math.abs(position[1] - y) < 65)) continue;
      return [x, y];
    }
  }
  return undefined;
}

function assertNever(value: never): never {
  throw new Error(`Unhandled CAD command action: ${JSON.stringify(value)}`);
}
