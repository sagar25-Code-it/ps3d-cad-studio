import { useEffect, useRef, useState } from "react";
import type { DisplayUnit } from "../../../../packages/model-schema/src/index.js";
import type { AssemblyTemplateId, DrawingDatumScheme, DrawingDisplayStyle, DrawingDraftingStandard, DrawingSettings, ElectricalComponentKind, ElectricalStandard, ElectricalTemplateId, PartPreviewBodyShape, SurfaceIntent, VehicleLayerId, VehicleSimulationState, VehicleTemplateId, WorkbenchProject } from "../../../../packages/workbench-core/src/index.js";
import type { SketchTool } from "../../../../packages/workbench-sketch/src/index.js";
import { keyLabelForCommand, shortKeyLabel, sketchToolHotkeyChip, type SketchKeymap } from "../../../../packages/workbench-sketch/src/hotkeys.js";
import { CONSTRAINT_TOOL_INFO, type ConstraintToolKind } from "../../../../packages/workbench-sketch/src/constraint-tool.js";
import { useSketchKeymap } from "../workspaces/sketch/useSketchKeymap.js";
import { describeSketchPlane } from "../sketch-plane-ui.js";
import { WORKBENCH_MCP_TOOLS } from "../../../../packages/workbench-mcp/src/index.js";
import { CapabilityBadge } from "./CapabilityBadge.js";
import { CommandIcon, iconTone } from "./CommandIcon.js";
import type { SketchEditToolId } from "../workspaces/SketchEditPanel.js";
import type { SurfaceAction } from "../surface-actions.js";
import { baseGridLabel } from "../../../../packages/workbench-sketch/src/unit-defaults.js";

type SketchRibbonCommand = "fix-curve" | "relax-relations" | "relax-dimensions" | "show-movable" | "sketch-check" | "project-body" | "project-edge" | "intersect-body" | "silhouette-body" | "convert-face" | "project-reference" | `constraint:${ConstraintToolKind}`;

/** The Constraints group: pick the relation here, then pick the geometry on the canvas. The tool stays on until Esc. */
const CONSTRAINT_RIBBON_TOOLS: readonly { readonly tool: ConstraintToolKind; readonly icon: string; readonly hint: string }[] = [
  { tool: "coincident", icon: "coincident", hint: "point · point or curve" },
  { tool: "collinear", icon: "collinear", hint: "two lines" },
  { tool: "concentric", icon: "concentric", hint: "two circles / arcs" },
  { tool: "midpoint", icon: "midpoint", hint: "point · line" },
  { tool: "fixed", icon: "fixed", hint: "curve or point" },
  { tool: "parallel", icon: "parallel", hint: "two lines" },
  { tool: "perpendicular", icon: "perpendicular", hint: "two lines" },
  { tool: "horizontal", icon: "horizontal", hint: "line or two points" },
  { tool: "vertical", icon: "vertical", hint: "line or two points" },
  { tool: "tangent", icon: "tangent", hint: "line · arc, arc · arc" },
  { tool: "equal", icon: "equal", hint: "two alike" },
  { tool: "symmetry", icon: "mirror", hint: "two curves · axis" }
];
type SurfaceParameter = "widthMm" | "depthMm" | "crownMm" | "twistDeg" | "uSegments" | "vSegments";

interface WorkbenchRibbonProps {
  readonly project: WorkbenchProject;
  readonly masterCartOpen: boolean;
  readonly displayUnit: DisplayUnit;
  readonly sketchTool: SketchTool;
  readonly sketchDimensionMode: boolean;
  readonly assemblyExplodeMaxMm: number;
  readonly selectedId: string | null;
  readonly onSketchTool: (tool: SketchTool) => void;
  readonly onCombine: () => void;
  readonly onSolveMates: () => void;
  readonly onSketchDimension: () => void;
  readonly sketchEditTool: SketchEditToolId | null;
  readonly sketchShowMovable: boolean;
  readonly sketchCheckOpen: boolean;
  /** New projected curves are made as construction (reference) geometry. */
  readonly sketchProjectReference: boolean;
  /** The constraint tool that is on in the sketch (its button shows pressed), or null. */
  readonly sketchConstraintTool?: ConstraintToolKind | null;
  readonly onSketchEditTool: (tool: SketchEditToolId) => void;
  readonly onSketchCommand: (command: SketchRibbonCommand) => void;
  readonly onOpenSketchOptions: () => void;
  readonly onToggleSketchEntityVisibility: (entityId: string) => void;
  readonly onFinishSketch: () => void;
  readonly onNewSketch: () => void;
  /** Opens the plane dialog in "change the plane of this sketch" mode (the plane chip). */
  readonly onChangeSketchPlane: () => void;
  readonly onChangeParameters: () => void;
  readonly onRemoteMcp: () => void;
  readonly onCancelSketchPoints: () => void;
  readonly onSelect: (id: string | null) => void;
  readonly onFit: () => void;
  readonly onMeasure: () => void;
  readonly onNativeDownload: () => void;
  readonly onNativeOpen: () => void;
  readonly onExportStl: () => void;
  readonly onExchange: () => void;
  readonly onDisplayUnit: (unit: DisplayUnit) => void;
  readonly onAssemblyExplode: (valueMm: number) => void;
  readonly onAssemblyTemplate: (template: Exclude<AssemblyTemplateId, "custom" | "electrical-panel">) => void;
  readonly onInsertPartIntoAssembly: () => void;
  readonly onCreatePartPreviewBody: (shape: PartPreviewBodyShape) => void;
  readonly onPartPreviewAction: (operation: "edit-transform" | "edit-size" | "edit-appearance" | "duplicate" | "mirror-x" | "pattern-x" | "toggle-visible" | "delete", commandName: string) => void;
  readonly onPartFeatureAction: (operation: "revolve" | "pattern-feature" | "mirror-feature" | "unite" | "subtract" | "trim-body" | "edge-blend" | "chamfer" | "draft" | "shell" | "move-face" | "offset-face" | "replace-face" | "delete-face" | "resize-blend" | "update-model", commandName: string) => void;
  readonly onModifyGeneralBody: (modifier: "hole" | "fillet" | "chamfer" | "shell", scope?: "picked" | "all") => void;
  readonly onPattern: (kind: "rectangular" | "circular" | "mirror") => void;
  readonly onAddConstructionPlane: (mode: "offset" | "angle" | "three-points" | "midplane" | "tangent-to-cylinder" | "perpendicular-to-axis" | "through-two-edges" | "along-path") => void;
  readonly onAddConstructionBinder: (kind: "body" | "face" | "edge") => void;
  readonly onAddConstructionAxis: (mode: "two-points" | "point-and-direction" | "plane-intersection" | "perpendicular-to-plane" | "cylinder-axis") => void;
  readonly onAddConstructionPoint: (mode: "xyz" | "midpoint" | "axis-plane-intersection") => void;
  /** The 3D path panel (points typed or picked in the view), or Project to surface (the curves of a sketch cast onto a surface). */
  readonly onCurve3d: (command: "path" | "project") => void;
  readonly onEdgeFlange: () => void;
  /** Start the Part-environment Extrude or Revolve on a finished sketch (the E command). */
  readonly onPartCreate: (kind: "extrude" | "revolve") => void;
  /** Extrude or revolve the newest sketch up to a face, a solid or a vertex picked in the 3D view. */
  readonly onReachTo: (mode: "face" | "body" | "vertex" | "revolve-face") => void;
  readonly onSheetMetal: (command: "miter-flange" | "jog" | "lofted-bend" | "bend-table" | "bend-table-csv") => void;
  readonly onFlatPattern: (format: "svg" | "dxf") => void;
  readonly zebra: { readonly axis: "x" | "y" | "z"; readonly frequency: number } | null;
  readonly onZebra: (next: { readonly axis: "x" | "y" | "z"; readonly frequency: number } | null) => void;
  readonly onDirectEdit: (mode: "move-body" | "scale-body" | "move-face" | "offset-face" | "emboss") => void;
  readonly onBodyEdit: (mode: "shell" | "draft" | "offset-region" | "replace-face" | "web" | "wrap" | "flex") => void;
  readonly onIndent: () => void;
  readonly onHoleWizard: () => void;
  readonly onInsertComponent: (shape: "box" | "cylinder") => void;
  readonly onDeleteComponent: (componentId: string) => void;
  readonly onToggleGrounded: (componentId: string) => void;
  readonly onToggleVisibility: (componentId: string) => void;
  readonly onSurfaceMode: (mode: SurfaceIntent["mode"]) => void;
  readonly onSurfaceParameter: (parameter: SurfaceParameter, value: number) => void;
  readonly onSurfacePreset: (preset: "flatten" | "canopy") => void;
  readonly onSurfaceAction: (action: SurfaceAction) => void;
  readonly onDrawingSheet: (sheet: DrawingSettings["sheet"]) => void;
  readonly onDrawingProjection: (projection: DrawingSettings["projection"]) => void;
  readonly onDrawingScale: (scale: DrawingSettings["scale"]) => void;
  readonly onDrawingDimensions: (show: boolean) => void;
  readonly onDrawingViewPreset: (preset: NonNullable<DrawingSettings["viewPreset"]>) => void;
  readonly onDrawingDisplayStyle: (style: DrawingDisplayStyle) => void;
  readonly onDrawingSectionView: (show: boolean) => void;
  readonly onDrawingDraftingStandard: (standard: DrawingDraftingStandard) => void;
  readonly onDrawingGdt: (show: boolean) => void;
  readonly onDrawingDatumScheme: (scheme: DrawingDatumScheme) => void;
  readonly onDrawingDownload: () => void;
  readonly onElectricalTemplate: (template: ElectricalTemplateId) => void;
  readonly onElectricalStandard: (standard: ElectricalStandard) => void;
  readonly onElectricalInsert: (kind: ElectricalComponentKind) => void;
  readonly onElectricalPhysicalize: () => void;
  readonly onElectricalDownload: () => void;
  readonly onVehicleTemplate: (template: VehicleTemplateId) => void;
  readonly onVehicleState: (state: VehicleSimulationState) => void;
  readonly onVehicleLayer: (layer: VehicleLayerId) => void;
  readonly onCloseMasterCart: () => void;
}

/** The tools with a key. The chip text comes from the hotkey model (packages/workbench-sketch/src/hotkeys.ts), so it only ever shows a key sequence that works. */
const SKETCH_TOOLS: readonly { readonly id: SketchTool; readonly icon: string; readonly label: string }[] = [
  { id: "select", icon: "select", label: "Select" },
  { id: "line", icon: "line", label: "Line" },
  { id: "rectangle", icon: "rectangle", label: "2-point rectangle" },
  { id: "rectangle-center", icon: "rectangle", label: "Center rectangle" },
  { id: "rectangle-three-point", icon: "rectangle", label: "3-point rectangle" },
  { id: "circle", icon: "circle", label: "Center circle" },
  { id: "circle-two-point", icon: "circle", label: "2-point circle" },
  { id: "circle-three-point", icon: "circle", label: "3-point circle" },
  { id: "ellipse", icon: "ellipse", label: "Center ellipse" },
  { id: "arc", icon: "arc", label: "3-point arc" },
  { id: "arc-center", icon: "arc", label: "Centerpoint arc" },
  { id: "arc-tangent", icon: "arc", label: "Tangent arc" },
  { id: "conic", icon: "conic", label: "Conic curve" }
];

/** The chip under a tool button, read from the live keymap: the tool's own key ("R", "⇧R"), or "R ×3" when R is pressed three times in a row. */
function hotkeyHint(tool: SketchTool, keymap: SketchKeymap): string {
  return sketchToolHotkeyChip(tool, keymap) ?? "";
}

/** "body edges · P": the Project button names the key the command has in the live keymap. */
function projectHint(keymap: SketchKeymap): string {
  const key = keyLabelForCommand("project", keymap);
  return key === undefined ? "body edges" : `body edges · ${shortKeyLabel(key)}`;
}

/** What a constraint tool picks, with its key when the user has given it one. */
function constraintHint(tool: ConstraintToolKind, hint: string, keymap: SketchKeymap): string {
  const key = keyLabelForCommand(`constraint:${tool}`, keymap);
  return key === undefined ? hint : `${hint} · ${shortKeyLabel(key)}`;
}

/** The extra sketch curve tools, grouped under "More curves" (their geometry lives in packages/workbench-sketch/src/curve-tools.ts). */
const CURVE_TOOLS: readonly { readonly id: SketchTool; readonly icon: string; readonly label: string; readonly hint: string }[] = [
  { id: "line-midpoint", icon: "line", label: "Midpoint line", hint: "centre + end" },
  { id: "centerline", icon: "construction", label: "Centerline", hint: "long axis" },
  { id: "parallelogram", icon: "rectangle", label: "Parallelogram", hint: "3 corners" },
  { id: "rectangle-rounded", icon: "rectangle", label: "Rounded rectangle", hint: "corner radius" },
  { id: "slot-arc-three-point", icon: "slot", label: "3-pt arc slot", hint: "arc + width" },
  { id: "slot-arc-center", icon: "slot", label: "Centre arc slot", hint: "bend + width" },
  { id: "spline-control", icon: "spline", label: "Control spline", hint: "control polygon" },
  { id: "parabola", icon: "arc", label: "Parabola", hint: "ends + apex" },
  { id: "hyperbola", icon: "arc", label: "Hyperbola", hint: "centre + vertex" },
  { id: "conic-five", icon: "ellipse", label: "Conic (5 pts)", hint: "five points" },
  { id: "ellipse-arc", icon: "ellipse", label: "Elliptical arc", hint: "ellipse + 2 ends" },
  { id: "circle-tangent-3", icon: "circle", label: "3-tangent circle", hint: "three curves" },
  { id: "circle-tangent-2", icon: "circle", label: "2-tangent circle", hint: "two curves + radius" },
  { id: "blend", icon: "spline", label: "Blend curve", hint: "two curve ends" },
  { id: "profile", icon: "line", label: "Profile", hint: "lines + arcs" },
  { id: "text", icon: "text", label: "Text", hint: "block or stroke" },
  { id: "block", icon: "copy", label: "Insert block", hint: "saved group" }
];

const PART_FEATURES = [
  { id: "feature:plate-extrusion", icon: "extrude", label: "Plate extrusion", level: "template plate" },
  { id: "feature:centered-through-hole", icon: "bore", label: "Plate bore", level: "template plate" }
] as const;

export function WorkbenchRibbon(props: WorkbenchRibbonProps): React.JSX.Element {
  // The key chips on the sketch tools are read from the live keymap, so they follow the shortcut editor and never name a key that does nothing.
  const sketchKeymap = useSketchKeymap();
  const level = props.project.activeWorkspace === "part" ? "qualified" : "preview";
  const selectedComponent = props.project.assembly.components.find((component) => component.id === props.selectedId);
  const selectedSketchEntity = props.project.sketch.entities.find((entity) => entity.id === props.selectedId);
  const analyticBodySelected = props.selectedId?.startsWith("part-body:") === true;
  const generalBodySelected = props.selectedId?.startsWith("general-body:") === true;
  return <section className="command-ribbon" role="toolbar" aria-label={`${props.project.activeWorkspace} command ribbon`}>
    <div className="ribbon-context">
      <small>Active workspace</small>
      <strong>{props.masterCartOpen ? "Master Cart" : workspaceLabel(props.project.activeWorkspace)}</strong>
      <CapabilityBadge level={level} />
    </div>
    {props.masterCartOpen && <>
      <RibbonGroup label="Parametric catalog">
        <RibbonButton icon="master-cart" label="25 families" hint="original PS3D" active info />
        <RibbonButton icon="fastener" label="Fasteners" hint="metric + inch" active info />
        <RibbonButton icon="bearing" label="Bearings" hint="rotary + linear" active info />
        <RibbonButton icon="gear" label="Power transmission" hint="gear · chain · belt" active info />
      </RibbonGroup>
      <RibbonGroup label="Supplier reference boundary">
        <RibbonButton icon="shield" label="No copied assets" hint="source links only" active info />
        <RibbonButton icon="dimension" label="Editable sizes" hint="mm internal" active info />
        <RibbonButton icon="assemble" label="Grouped insert" hint="one revision" active info />
      </RibbonGroup>
      <RibbonGroup label="Return">
        <RibbonButton icon="assembly" label="Assembly" hint="close catalog" onClick={props.onCloseMasterCart} />
      </RibbonGroup>
    </>}
    {!props.masterCartOpen && props.project.activeWorkspace === "sketch" && <>
      <RibbonGroup label="Sketch plane">
        <RibbonButton icon="sketch" label="New Sketch" hint="pick plane" primary onClick={props.onNewSketch} />
        <SketchPlaneChip sketch={props.project.sketch} onClick={props.onChangeSketchPlane} />
      </RibbonGroup>
      <RibbonGroup label="Create geometry">
        {SKETCH_TOOLS.map((tool) => <RibbonButton key={tool.id} icon={tool.icon} label={tool.label} hint={hotkeyHint(tool.id, sketchKeymap)} active={props.sketchTool === tool.id} onClick={() => props.onSketchTool(tool.id)} />)}
        <RibbonButton icon="polygon" label="Polygon" hint="centre + corner" active={props.sketchTool === "polygon"} onClick={() => props.onSketchTool("polygon")} />
        <RibbonButton icon="slot" label="Slot" hint="centres + width" active={props.sketchTool === "slot"} onClick={() => props.onSketchTool("slot")} />
        <RibbonButton icon="slot" label="Straight slot" hint="ends + width" active={props.sketchTool === "slot-straight"} onClick={() => props.onSketchTool("slot-straight")} />
        <RibbonButton icon="spline" label="Spline" hint="fit points" active={props.sketchTool === "spline"} onClick={() => props.onSketchTool("spline")} />
        <RibbonButton icon="insert" label="Point" hint="reference" active={props.sketchTool === "point"} onClick={() => props.onSketchTool("point")} />
      </RibbonGroup>
      <RibbonGroup label="More curves">
        {CURVE_TOOLS.map((tool) => <RibbonButton key={tool.id} icon={tool.icon} label={tool.label} hint={tool.hint} active={props.sketchTool === tool.id} onClick={() => props.onSketchTool(tool.id)} />)}
      </RibbonGroup>
      <RibbonGroup label="Sketch session">
        <RibbonButton icon="save" label="Finish Sketch" hint="to timeline" onClick={props.onFinishSketch} />
        <RibbonButton icon="cancel" label="Cancel points" hint="clear" onClick={props.onCancelSketchPoints} />
        <RibbonButton icon="plane" label="Grid" hint={baseGridLabel(props.project.sketch.gridMm, props.displayUnit)} active info />
      </RibbonGroup>
      <RibbonGroup label="Dimension & modify">
        <RibbonButton icon="dimension" label="Dimension" hint="points / curve" active={props.sketchDimensionMode} onClick={props.onSketchDimension} />
        <RibbonButton icon={selectedSketchEntity?.visible === false ? "eye" : "eye-off"} label={selectedSketchEntity?.visible === false ? "Show" : "Hide"} hint="sketch entity" disabled={selectedSketchEntity === undefined} onClick={() => { if (selectedSketchEntity !== undefined) props.onToggleSketchEntityVisibility(selectedSketchEntity.id); }} />
        <RibbonButton icon="trim" label="Trim" hint="click a curve" active={props.sketchEditTool === "trim"} onClick={() => props.onSketchEditTool("trim")} />
        <RibbonButton icon="offset" label="Offset" hint="distance" active={props.sketchEditTool === "offset"} onClick={() => props.onSketchEditTool("offset")} />
        <RibbonButton icon="edge" label="Fillet" hint="radius" active={props.sketchEditTool === "fillet"} onClick={() => props.onSketchEditTool("fillet")} />
        <RibbonButton icon="edge" label="Chamfer" hint="distance" active={props.sketchEditTool === "chamfer"} onClick={() => props.onSketchEditTool("chamfer")} />
        <RibbonButton icon="line" label="Extend" hint="click a line" active={props.sketchEditTool === "extend"} onClick={() => props.onSketchEditTool("extend")} />
        <RibbonButton icon="constraint" label="Corner" hint="two lines" active={props.sketchEditTool === "corner"} onClick={() => props.onSketchEditTool("corner")} />
        <RibbonButton icon="pattern" label="Pattern" hint="grid / circular" active={props.sketchEditTool === "pattern"} onClick={() => props.onSketchEditTool("pattern")} />
        <RibbonButton icon="move" label="Move / Copy" hint="dx · dy" active={props.sketchEditTool === "move"} onClick={() => props.onSketchEditTool("move")} />
        <RibbonButton icon="revolve" label="Rotate" hint="angle · centre" active={props.sketchEditTool === "rotate"} onClick={() => props.onSketchEditTool("rotate")} />
        <RibbonButton icon="line" label="Stretch" hint="window · dx · dy" active={props.sketchEditTool === "stretch"} onClick={() => props.onSketchEditTool("stretch")} />
        <RibbonButton icon="scale" label="Scale" hint="factor · centre" active={props.sketchEditTool === "scale"} onClick={() => props.onSketchEditTool("scale")} />
        <RibbonButton icon="mirror" label="Mirror" hint="about a line" active={props.sketchEditTool === "mirror"} onClick={() => props.onSketchEditTool("mirror")} />
      </RibbonGroup>
      <RibbonGroup label="Constraints">
        {CONSTRAINT_RIBBON_TOOLS.map((entry) => <RibbonButton key={entry.tool} icon={entry.icon} label={CONSTRAINT_TOOL_INFO[entry.tool].label} hint={constraintHint(entry.tool, entry.hint, sketchKeymap)} active={props.sketchConstraintTool === entry.tool} onClick={() => props.onSketchCommand(`constraint:${entry.tool}`)} />)}
      </RibbonGroup>
      <RibbonGroup label="Project">
        <RibbonButton icon="projection" label="Project" hint={projectHint(sketchKeymap)} onClick={() => props.onSketchCommand("project-body")} />
        <RibbonButton icon="edge" label="Project edge" hint="pick a run" onClick={() => props.onSketchCommand("project-edge")} />
        <RibbonButton icon="section" label="Intersect" hint="plane cuts body" onClick={() => props.onSketchCommand("intersect-body")} />
        <RibbonButton icon="shaded" label="Silhouette" hint="outline" onClick={() => props.onSketchCommand("silhouette-body")} />
        <RibbonButton icon="rectangle" label="Convert face" hint="pick a face" onClick={() => props.onSketchCommand("convert-face")} />
        <RibbonButton icon="construction" label="As reference" hint="construction" active={props.sketchProjectReference} onClick={() => props.onSketchCommand("project-reference")} />
      </RibbonGroup>
      <RibbonGroup label="Split, path & repair">
        <RibbonButton icon="trim" label="Split" hint="click a curve" active={props.sketchEditTool === "split"} onClick={() => props.onSketchEditTool("split")} />
        <RibbonButton icon="trim" label="Break" hint="at intersections" active={props.sketchEditTool === "break"} onClick={() => props.onSketchEditTool("break")} />
        <RibbonButton icon="line" label="Jog" hint="step · width" active={props.sketchEditTool === "jog"} onClick={() => props.onSketchEditTool("jog")} />
        <RibbonButton icon="trash" label="Delete Curve" hint="heals the gap" active={props.sketchEditTool === "delete-curve"} onClick={() => props.onSketchEditTool("delete-curve")} />
        <RibbonButton icon="move" label="Offset Move" hint="chain / region" active={props.sketchEditTool === "offset-move"} onClick={() => props.onSketchEditTool("offset-move")} />
        <RibbonButton icon="spline" label="Make Path" hint="chain curves" active={props.sketchEditTool === "make-path"} onClick={() => props.onSketchEditTool("make-path")} />
        <RibbonButton icon="mirror" label="Dynamic Mirror" hint="axis, then draw" active={props.sketchEditTool === "dynamic-mirror"} onClick={() => props.onSketchEditTool("dynamic-mirror")} />
      </RibbonGroup>
      <RibbonGroup label="Insert">
        <RibbonButton icon="open" label="Import" hint="DXF · SVG" active={props.sketchEditTool === "import-drawing"} onClick={() => props.onSketchEditTool("import-drawing")} />
        <RibbonButton icon="export" label="Export" hint="DXF · SVG" active={props.sketchEditTool === "export-drawing"} onClick={() => props.onSketchEditTool("export-drawing")} />
        <RibbonButton icon="view" label="Picture" hint="trace · calibrate" active={props.sketchEditTool === "underlay"} onClick={() => props.onSketchEditTool("underlay")} />
      </RibbonGroup>
      <RibbonGroup label="Include & solve">
        <RibbonButton icon="fixed" label="Fix Curve" hint="pin selection" onClick={() => props.onSketchCommand("fix-curve")} />
        <RibbonButton icon="inspect" label="Show Movable" hint="free geometry" active={props.sketchShowMovable} onClick={() => props.onSketchCommand("show-movable")} />
        <RibbonButton icon="dimension" label="Relax Dimensions" hint="toggle selection" onClick={() => props.onSketchCommand("relax-dimensions")} />
        <RibbonButton icon="constraint" label="Relax Relations" hint="toggle selection" onClick={() => props.onSketchCommand("relax-relations")} />
        <RibbonButton icon="shield" label="Sketch Checking" hint="validate · repair" active={props.sketchCheckOpen} onClick={() => props.onSketchCommand("sketch-check")} />
        <RibbonButton icon="display" label="Options" hint="palette" onClick={props.onOpenSketchOptions} />
      </RibbonGroup>
    </>}
    {!props.masterCartOpen && props.project.activeWorkspace === "part" && <>
      {/* PT-17: the Part toolbar is five Fusion-style panels (a few large buttons, the rest in the panel's drop-down).
          The solid commands that used to be disabled until a body was selected now start and ask for what is missing. */}
      <RibbonPanel label="Create" more={<>
        <RibbonButton icon="box" label="Extrude to Face" hint="finished sketch · pick" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onReachTo("face")} />
        <RibbonButton icon="box" label="Extrude to Object" hint="finished sketch · pick" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onReachTo("body")} />
        <RibbonButton icon="box" label="Extrude to Vertex" hint="corners marked · pick" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onReachTo("vertex")} />
        <RibbonButton icon="revolve" label="Revolve to Face" hint="finished sketch · pick" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onReachTo("revolve-face")} />
        <RibbonButton icon="extrude" label="Rib / Web" hint="open sketch · thickness" onClick={() => props.onBodyEdit("web")} />
        <RibbonButton icon="move" label="Wrap" hint="sketch → cylinder" onClick={() => props.onBodyEdit("wrap")} />
        <RibbonButton icon="pattern" label="Rectangular Pattern" hint="1 or 2 directions · solids" onClick={() => props.onPattern("rectangular")} />
        <RibbonButton icon="pattern" label="Circular Pattern" hint="about an axis · solids" onClick={() => props.onPattern("circular")} />
        <RibbonButton icon="mirror" label="Mirror" hint="datum / offset / construction plane" onClick={() => props.onPattern("mirror")} />
        <RibbonButton icon="pattern" label="Pattern Feature" hint={`${props.project.part.patternCount} × X · analytic body`} disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("pattern-feature", "Pattern Feature")} />
        <RibbonButton icon="mirror" label="Mirror Feature" hint="YZ plane · analytic body" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("mirror-feature", "Mirror Feature")} />
        <RibbonButton icon="box" label="Block" hint="preview body" onClick={() => props.onCreatePartPreviewBody("block")} />
        <RibbonButton icon="cylinder" label="Cylinder" hint="preview body" onClick={() => props.onCreatePartPreviewBody("cylinder")} />
        <RibbonButton icon="cone" label="Cone" hint="preview body" onClick={() => props.onCreatePartPreviewBody("cone")} />
        <RibbonButton icon="sphere" label="Sphere" hint="preview body" onClick={() => props.onCreatePartPreviewBody("sphere")} />
        <RibbonButton icon="torus" label="Torus" hint="preview body" onClick={() => props.onCreatePartPreviewBody("torus")} />
        <RibbonButton icon="ellipsoid" label="Ellipsoid" hint="three axes" onClick={() => props.onCreatePartPreviewBody("ellipsoid")} />
        <RibbonButton icon="prism" label="Prism" hint="n sides" onClick={() => props.onCreatePartPreviewBody("prism")} />
        <RibbonButton icon="wedge" label="Wedge" hint="sloped" onClick={() => props.onCreatePartPreviewBody("wedge")} />
        <RibbonButton icon="spiral" label="Spiral" hint="flat ribbon" onClick={() => props.onCreatePartPreviewBody("spiral")} />
        <RibbonButton icon="tube" label="Tube" hint="hollow" onClick={() => props.onCreatePartPreviewBody("tube")} />
        <RibbonButton icon="revolve" label="Ring primitive" hint="Ø30 · Ø16 · 12 mm" onClick={() => props.onPartFeatureAction("revolve", "Ring primitive")} />
      </>}>
        <RibbonButton icon="sketch" label="New Sketch" hint="plane or face" onClick={props.onNewSketch} />
        <RibbonButton icon="extrude" label="Extrude" hint="E · finished sketch" onClick={() => props.onPartCreate("extrude")} />
        <RibbonButton icon="revolve" label="Revolve" hint="finished sketch" onClick={() => props.onPartCreate("revolve")} />
        <RibbonButton icon="bore" label="Hole Wizard" hint="H · face + type" onClick={props.onHoleWizard} />
      </RibbonPanel>
      <RibbonPanel label="Modify" more={<>
        <RibbonButton icon="hole" label="Hole" hint="typed Ø · through" onClick={() => props.onModifyGeneralBody("hole")} />
        <RibbonButton icon="fillet" label="Fillet All" hint="all convex edges" onClick={() => props.onModifyGeneralBody("fillet", "all")} />
        <RibbonButton icon="chamfer" label="Chamfer All" hint="all convex edges" onClick={() => props.onModifyGeneralBody("chamfer", "all")} />
        <RibbonButton icon="draft" label="Draft Faces" hint="neutral · pull · faces" onClick={() => props.onBodyEdit("draft")} />
        <RibbonButton icon="offset-face" label="Offset Region" hint="faces · ±mm" onClick={() => props.onBodyEdit("offset-region")} />
        <RibbonButton icon="replace-face" label="Replace Face" hint="face → plane" onClick={() => props.onBodyEdit("replace-face")} />
        <RibbonButton icon="move" label="Flex" hint="bend · twist" onClick={() => props.onBodyEdit("flex")} />
        <RibbonButton icon="subtract" label="Indent" hint="press a tool in" disabled={(props.project.part.generalBodies?.length ?? 0) < 2} onClick={props.onIndent} />
        <RibbonButton icon="move" label="Move Body" hint="dx · dy · dz" onClick={() => props.onDirectEdit("move-body")} />
        <RibbonButton icon="scale" label="Scale Body" hint="×factor" onClick={() => props.onDirectEdit("scale-body")} />
        <RibbonButton icon="move" label="Move Face" hint="pick role" onClick={() => props.onDirectEdit("move-face")} />
        <RibbonButton icon="scale" label="Offset Face" hint="±mm · normal" onClick={() => props.onDirectEdit("offset-face")} />
        <RibbonButton icon="move" label="Emboss" hint="face · ±mm" onClick={() => props.onDirectEdit("emboss")} />
        <RibbonButton icon="unite" label="Unite" hint="target + tool" disabled={!(analyticBodySelected && (props.project.part.previewBodies?.length ?? 0) >= 2) && !(generalBodySelected && (props.project.part.generalBodies?.length ?? 0) >= 2)} onClick={() => props.onPartFeatureAction("unite", "Unite")} />
        <RibbonButton icon="subtract" label="Subtract" hint="through cylinder" disabled={!(analyticBodySelected && (props.project.part.previewBodies?.length ?? 0) >= 2) && !(generalBodySelected && (props.project.part.generalBodies?.length ?? 0) >= 2)} onClick={() => props.onPartFeatureAction("subtract", "Subtract")} />
        <RibbonButton icon="trim" label="Trim Body" hint="typed kept length" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("trim-body", "Trim Body")} />
        <RibbonButton icon="dimension" label="Parameters" hint="fx · named values" onClick={props.onChangeParameters} />
        {props.project.part.templateVisible !== false && PART_FEATURES.map((feature) => <RibbonButton key={feature.id} icon={feature.icon} label={feature.label} hint={feature.level} active={props.selectedId === feature.id} onClick={() => props.onSelect(feature.id)} />)}
        <RibbonButton icon="move-face" label="Move Face (analytic)" hint="top face · typed mm" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("move-face", "Move Face")} />
        <RibbonButton icon="offset-face" label="Offset Face (analytic)" hint="top face · typed mm" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("offset-face", "Offset Face")} />
        <RibbonButton icon="replace-face" label="Replace Face (analytic)" hint="parallel datum" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("replace-face", "Replace Face")} />
        <RibbonButton icon="delete-face" label="Delete Face" hint="recognize + heal" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("delete-face", "Delete Face")} />
        <RibbonButton icon="edge-blend" label="Edge Blend" hint="vertical chain" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("edge-blend", "Edge Blend")} />
        <RibbonButton icon="chamfer" label="Chamfer (analytic)" hint="vertical chain" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("chamfer", "Chamfer")} />
        <RibbonButton icon="resize-blend" label="Resize Blend" hint="+0.5 mm" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("resize-blend", "Resize Blend")} />
        <RibbonButton icon="shell" label="Shell (analytic)" hint="open +Z" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("shell", "Shell")} />
        <RibbonButton icon="draft" label="Draft (analytic)" hint="5° · local Z" disabled={!analyticBodySelected} onClick={() => props.onPartFeatureAction("draft", "Draft")} />
        <RibbonButton icon="update-model" label="Update Model" hint={`build ${props.project.part.modelUpdateSerial ?? 0}`} onClick={() => props.onPartFeatureAction("update-model", "Update Model")} />
        <RibbonButton icon="move" label="Move (preview body)" hint="XYZ / rotate" disabled={props.selectedId?.startsWith("part-body:") !== true} onClick={() => props.onPartPreviewAction("edit-transform", "Move Body")} />
        <RibbonButton icon="scale" label="Size (preview body)" hint="dimensions" disabled={props.selectedId?.startsWith("part-body:") !== true} onClick={() => props.onPartPreviewAction("edit-size", "Scale Body")} />
        <RibbonButton icon="copy" label="Copy (preview body)" hint="independent" disabled={props.selectedId?.startsWith("part-body:") !== true} onClick={() => props.onPartPreviewAction("duplicate", "Copy Body")} />
        <RibbonButton icon="pattern" label="Pattern Body" hint="3 × X · preview body" disabled={props.selectedId?.startsWith("part-body:") !== true} onClick={() => props.onPartPreviewAction("pattern-x", "Pattern Body")} />
        <RibbonButton icon="mirror" label="Mirror Body" hint="YZ plane · preview body" disabled={props.selectedId?.startsWith("part-body:") !== true} onClick={() => props.onPartPreviewAction("mirror-x", "Mirror Body")} />
        <RibbonButton icon="appearance" label="Appearance" hint="display color" disabled={props.selectedId?.startsWith("part-body:") !== true} onClick={() => props.onPartPreviewAction("edit-appearance", "Edit Object Display")} />
        <RibbonButton icon="eye-off" label="Hide / show" hint="preview body" disabled={props.selectedId?.startsWith("part-body:") !== true} onClick={() => props.onPartPreviewAction("toggle-visible", "Show / Hide Body")} />
        <RibbonButton icon="trash" label="Delete (preview body)" hint="body" disabled={props.selectedId?.startsWith("part-body:") !== true} onClick={() => props.onPartPreviewAction("delete", "Delete Body")} />
      </>}>
        <RibbonButton icon="fillet" label="Fillet" hint="F · pick edges" onClick={() => props.onModifyGeneralBody("fillet")} />
        <RibbonButton icon="chamfer" label="Chamfer" hint="pick edges" onClick={() => props.onModifyGeneralBody("chamfer")} />
        <RibbonButton icon="shell" label="Shell" hint="click open faces" onClick={() => props.onBodyEdit("shell")} />
        <RibbonButton icon="boolean" label="Combine" hint="join · cut · intersect" disabled={(props.project.part.generalBodies?.length ?? 0) < 2} onClick={props.onCombine} />
      </RibbonPanel>
      <RibbonPanel label="Construct" more={<>
        <RibbonButton icon="projection" label="Angle Plane" hint="base + axis + angle" onClick={() => props.onAddConstructionPlane("angle")} />
        <RibbonButton icon="projection" label="Tangent Plane" hint="body + angle" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onAddConstructionPlane("tangent-to-cylinder")} />
        <RibbonButton icon="projection" label="Plane ⟂ axis" hint="axis + point" disabled={(props.project.part.constructionAxes?.length ?? 0) === 0} onClick={() => props.onAddConstructionPlane("perpendicular-to-axis")} />
        <RibbonButton icon="projection" label="Plane via 2 edges" hint="parallel or crossing" onClick={() => props.onAddConstructionPlane("through-two-edges")} />
        <RibbonButton icon="projection" label="Plane on path" hint="at t along a curve" onClick={() => props.onAddConstructionPlane("along-path")} />
        <RibbonButton icon="insert" label="Shape binder" hint="follows a solid" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onAddConstructionBinder("body")} />
        <RibbonButton icon="insert" label="Face binder" hint="click a face" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onAddConstructionBinder("face")} />
        <RibbonButton icon="insert" label="Edge binder" hint="click an edge" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onAddConstructionBinder("edge")} />
        <RibbonButton icon="axes" label="Axis: 2 points" hint="a → b" onClick={() => props.onAddConstructionAxis("two-points")} />
        <RibbonButton icon="axes" label="Axis: point + dir" hint="origin + vec" onClick={() => props.onAddConstructionAxis("point-and-direction")} />
        <RibbonButton icon="axes" label="Axis: plane ∩ plane" hint="two datums" onClick={() => props.onAddConstructionAxis("plane-intersection")} />
        <RibbonButton icon="axes" label="Axis ⟂ plane" hint="plane + point" onClick={() => props.onAddConstructionAxis("perpendicular-to-plane")} />
        <RibbonButton icon="axes" label="Axis of body" hint="revolve / extrude" disabled={(props.project.part.generalBodies?.length ?? 0) === 0} onClick={() => props.onAddConstructionAxis("cylinder-axis")} />
        <RibbonButton icon="insert" label="Point: XYZ" hint="coords" onClick={() => props.onAddConstructionPoint("xyz")} />
        <RibbonButton icon="insert" label="Point: midpoint" hint="(a + b) / 2" onClick={() => props.onAddConstructionPoint("midpoint")} />
        <RibbonButton icon="insert" label="Point: axis ∩ plane" hint="axis + plane" disabled={(props.project.part.constructionAxes?.length ?? 0) === 0} onClick={() => props.onAddConstructionPoint("axis-plane-intersection")} />
      </>}>
        <RibbonButton icon="projection" label="Offset Plane" hint="base + distance" onClick={() => props.onAddConstructionPlane("offset")} />
        <RibbonButton icon="projection" label="Three-Point Plane" hint="3 points" onClick={() => props.onAddConstructionPlane("three-points")} />
        <RibbonButton icon="projection" label="Midplane" hint="between two offsets" onClick={() => props.onAddConstructionPlane("midplane")} />
        <RibbonButton icon="path3d" label="3D Path" hint="click or type points" onClick={() => props.onCurve3d("path")} />
        <RibbonButton icon="projection" label="Project to Surface" hint="sketch → plane · face · solid" onClick={() => props.onCurve3d("project")} />
      </RibbonPanel>
      <RibbonPanel label="Inspect" more={<>
        {props.zebra !== null && <RibbonButton icon="axes" label={`Zebra axis ${props.zebra.axis.toUpperCase()}`} hint="cycle X · Y · Z" onClick={() => props.onZebra({ ...props.zebra!, axis: props.zebra!.axis === "x" ? "y" : props.zebra!.axis === "y" ? "z" : "x" })} />}
        {props.zebra !== null && <RibbonButton icon="pattern" label={`Stripes ×${props.zebra.frequency}`} hint="denser · coarser" onClick={() => props.onZebra({ ...props.zebra!, frequency: props.zebra!.frequency >= 24 ? 3 : props.zebra!.frequency * 2 })} />}
        <RibbonButton icon="inspect" label="Geometry check" hint="open · non-manifold" onClick={() => props.onSelect("analysis:geometry-check")} />
        <RibbonButton icon="interference" label="Interference" hint="shared volume" onClick={() => props.onSelect("analysis:interference")} />
        <RibbonButton icon="draft" label="Draft angle" hint="pull direction" onClick={() => props.onSelect("analysis:draft")} />
        <RibbonButton icon="section" label="Wall thickness" hint="thin walls" onClick={() => props.onSelect("analysis:wall-thickness")} />
        <RibbonButton icon="bezier" label="Curvature" hint="Gaussian · mean" onClick={() => props.onSelect("analysis:gaussian-curvature")} />
        <RibbonButton icon="spline" label="Curvature comb" hint="section curve" onClick={() => props.onSelect("analysis:section-comb")} />
      </>}>
        <RibbonButton icon="measure" label="Measure" hint="I · two points" onClick={props.onMeasure} />
        <RibbonButton icon="fit" label="Fit" hint="F6 · view" onClick={props.onFit} />
        <RibbonButton icon="draft" label="Zebra" hint={props.zebra === null ? "G1 / G2 check" : `on · ${props.zebra.axis.toUpperCase()} stripes`} active={props.zebra !== null} onClick={() => props.onZebra(props.zebra === null ? { axis: "z", frequency: 6 } : null)} />
      </RibbonPanel>
      <RibbonPanel label="Sheet Metal" more={<>
        <RibbonButton icon="bore" label="Miter Flange" hint="edge chain · mitred" onClick={() => props.onSheetMetal("miter-flange")} />
        <RibbonButton icon="move" label="Jog" hint="step · two bends" onClick={() => props.onSheetMetal("jog")} />
        <RibbonButton icon="extrude" label="Lofted Bend" hint="from a Loft" onClick={() => props.onSheetMetal("lofted-bend")} />
        <RibbonButton icon="export" label="Bend Table" hint="K · allowance · deduction" onClick={() => props.onSheetMetal("bend-table")} />
        <RibbonButton icon="export" label="Bend Table CSV" hint="bends of the part" onClick={() => props.onSheetMetal("bend-table-csv")} />
        <RibbonButton icon="export" label="Flat Pattern SVG" hint="unfold · all bends" onClick={() => props.onFlatPattern("svg")} />
        <RibbonButton icon="export" label="Flat Pattern DXF" hint="unfold · laser / CNC" onClick={() => props.onFlatPattern("dxf")} />
      </>}>
        <RibbonButton icon="bore" label="Edge Flange" hint="pick edge · bend" onClick={props.onEdgeFlange} />
      </RibbonPanel>
      <RibbonPanel label="Output" more={<>
        <RibbonButton icon="json" label="Plate JSON" hint="plate only" onClick={props.onNativeDownload} />
        <RibbonButton icon="open" label="Open plate" hint="load" onClick={props.onNativeOpen} />
        <RibbonButton icon="export" label="Export STL" hint="all shown" onClick={props.onExportStl} />
        <RibbonButton icon="units-mm" label="Millimeter" hint="mm" active={props.displayUnit === "mm"} onClick={() => props.onDisplayUnit("mm")} />
        <RibbonButton icon="units-in" label="Inch" hint="in" active={props.displayUnit === "in"} onClick={() => props.onDisplayUnit("in")} />
      </>}>
        <RibbonButton icon="assemble" label="Insert to assembly" hint="snapshot" onClick={props.onInsertPartIntoAssembly} />
        <RibbonButton icon="exchange" label="3D Exchange" hint="14 in · 6 out" onClick={props.onExchange} />
      </RibbonPanel>
    </>}
    {!props.masterCartOpen && props.project.activeWorkspace === "assembly" && <>
      <RibbonGroup label="Auto-generate template">
        <RibbonButton icon="container" label="20 ft cargo" hint="6058 mm nominal" active={props.project.assembly.template === "cargo-20ft"} onClick={() => props.onAssemblyTemplate("cargo-20ft")} />
        <RibbonButton icon="container" label="40 ft high cube" hint="12192 mm nominal" active={props.project.assembly.template === "cargo-40ft-hc"} onClick={() => props.onAssemblyTemplate("cargo-40ft-hc")} />
        <RibbonButton icon="battery" label="BESS layout" hint="20 ft HC concept" active={props.project.assembly.template === "bess-20ft-hc"} onClick={() => props.onAssemblyTemplate("bess-20ft-hc")} />
      </RibbonGroup>
      <RibbonGroup label="Insert component">
        <RibbonButton icon="box" label="Box" hint="preview" onClick={() => props.onInsertComponent("box")} />
        <RibbonButton icon="cylinder" label="Cylinder" hint="preview" onClick={() => props.onInsertComponent("cylinder")} />
      </RibbonGroup>
      <RibbonGroup label="Assembly position">
        <RibbonButton icon="assemble" label="Assemble" hint="0 mm" active={props.project.assembly.explodeMm === 0} onClick={() => props.onAssemblyExplode(0)} />
        <RibbonButton icon="explode" label="Explode" hint={`${props.assemblyExplodeMaxMm.toFixed(1)} mm max`} active={props.project.assembly.explodeMm > 0} onClick={() => props.onAssemblyExplode(props.assemblyExplodeMaxMm)} />
        <RibbonButton icon="fit" label="Fit all" hint="view" onClick={props.onFit} />
      </RibbonGroup>
      <RibbonGroup label="Component state">
        <RibbonButton icon="move" label="Move" hint="XYZ" active={selectedComponent !== undefined && props.selectedId === selectedComponent.id} disabled={selectedComponent === undefined} onClick={() => { if (selectedComponent !== undefined) props.onSelect(selectedComponent.id); }} />
        <RibbonButton icon="ground" label={selectedComponent?.grounded === true ? "Release" : "Ground"} hint="toggle" active={selectedComponent?.grounded === true} disabled={selectedComponent === undefined} onClick={() => { if (selectedComponent !== undefined) props.onToggleGrounded(selectedComponent.id); }} />
        <RibbonButton icon={selectedComponent?.visible === false ? "eye" : "eye-off"} label={selectedComponent?.visible === false ? "Show" : "Hide"} hint="preview" disabled={selectedComponent === undefined} onClick={() => { if (selectedComponent !== undefined) props.onToggleVisibility(selectedComponent.id); }} />
        <RibbonButton icon="trash" label="Delete" hint="component" disabled={selectedComponent === undefined} onClick={() => { if (selectedComponent !== undefined) props.onDeleteComponent(selectedComponent.id); }} />
      </RibbonGroup>
      <RibbonGroup label="Inspect & relationships">
        <RibbonButton icon="mate" label="Mates" hint={`${props.project.assembly.mates.length}`} onClick={() => { const firstMate = props.project.assembly.mates[0]; if (firstMate !== undefined) props.onSelect(firstMate.id); }} />
        <RibbonButton icon="mate" label="Solve mates" hint="move into place" disabled={props.project.assembly.mates.length === 0} onClick={props.onSolveMates} />
        <RibbonButton icon="interference" label="Interference" hint="AABB" onClick={() => props.onSelect("analysis:interference")} />
        <RibbonButton icon="exchange" label="3D Exchange" hint="scene out" onClick={props.onExchange} />
      </RibbonGroup>
    </>}
    {!props.masterCartOpen && props.project.activeWorkspace === "surface" && <>
      <RibbonGroup label="Surface creation">
        <RibbonButton icon="bezier" label="Bézier" hint="patch" active={props.project.surface.mode === "bezier"} onClick={() => props.onSurfaceMode("bezier")} />
        <RibbonButton icon="loft" label="Blended loft" hint="2 profiles" active={props.project.surface.mode === "loft"} onClick={() => props.onSurfaceMode("loft")} />
      </RibbonGroup>
      <RibbonGroup label="Mesh surfaces">
        <RibbonButton icon="loft" label="Ruled" hint="2 curves" onClick={() => props.onSurfaceAction("ruled")} />
        <RibbonButton icon="loft" label="Loft surface" hint="curves" onClick={() => props.onSurfaceAction("loft")} />
        <RibbonButton icon="bezier" label="Patch" hint="closed loop" onClick={() => props.onSurfaceAction("patch")} />
        <RibbonButton icon="projection" label="Extend" hint="open edge" onClick={() => props.onSurfaceAction("extend")} />
        <RibbonButton icon="section" label="Trim" hint="plane · curve" onClick={() => props.onSurfaceAction("trim")} />
        <RibbonButton icon="unite" label="Stitch" hint="to a solid" onClick={() => props.onSurfaceAction("stitch")} />
      </RibbonGroup>
      <RibbonGroup label="SubD form">
        <RibbonButton icon="canopy" label="New form" hint="box cage" onClick={() => props.onSurfaceAction("form-new")} />
        <RibbonButton icon="fit" label="Edit cage" hint="move · extrude · loop" onClick={() => props.onSurfaceAction("form-edit")} />
        <RibbonButton icon="boolean" label="Finish Form" hint="to a solid" onClick={() => props.onSurfaceAction("form-finish")} />
      </RibbonGroup>
      <RibbonGroup label="Shape presets">
        <RibbonButton icon="flatten" label="Flatten" hint="C0" onClick={() => props.onSurfacePreset("flatten")} />
        <RibbonButton icon="canopy" label="Canopy" hint="crown" onClick={() => props.onSurfacePreset("canopy")} />
        <RibbonButton icon="fit" label="Fit surface" hint="view" onClick={props.onFit} />
        <RibbonButton icon="exchange" label="3D Exchange" hint="scene out" onClick={props.onExchange} />
      </RibbonGroup>
    </>}
    {!props.masterCartOpen && props.project.activeWorkspace === "drawing" && <>
      <RibbonGroup label="Automatic drawing">
        <RibbonButton icon="auto-view" label="Base + projections" hint="linked" active={(props.project.drawing.viewPreset ?? "automatic-4-view") === "automatic-4-view"} onClick={() => props.onDrawingViewPreset("automatic-4-view")} />
        <RibbonButton icon="projection" label="3 orthographic" hint="linked" active={props.project.drawing.viewPreset === "orthographic-3-view"} onClick={() => props.onDrawingViewPreset("orthographic-3-view")} />
        <RibbonButton icon="section" label="Section A–A" hint="full section" active={props.project.drawing.showSectionView ?? false} disabled={(props.project.drawing.viewPreset ?? "automatic-4-view") === "front-only"} onClick={() => props.onDrawingSectionView(!(props.project.drawing.showSectionView ?? false))} />
        <RibbonButton icon="dimension" label="Selected dimensions" hint="no duplicates" active={props.project.drawing.showDimensions} onClick={() => props.onDrawingDimensions(!props.project.drawing.showDimensions)} />
      </RibbonGroup>
      <RibbonGroup label="Standard & projection">
        <RibbonButton icon="sheet" label="ASME basis" hint="3rd angle default" active={(props.project.drawing.draftingStandard ?? "ASME") === "ASME"} onClick={() => props.onDrawingDraftingStandard("ASME")} />
        <RibbonButton icon="sheet" label="ISO basis" hint="1st angle default" active={props.project.drawing.draftingStandard === "ISO"} onClick={() => props.onDrawingDraftingStandard("ISO")} />
        <RibbonButton icon="projection" label="Third angle" hint="projection" active={props.project.drawing.projection === "third-angle"} onClick={() => props.onDrawingProjection("third-angle")} />
        <RibbonButton icon="projection" label="First angle" hint="projection" active={props.project.drawing.projection === "first-angle"} onClick={() => props.onDrawingProjection("first-angle")} />
      </RibbonGroup>
      <RibbonGroup label="Visibility & annotation">
        <RibbonButton icon="eye" label="Visible edges" hint="HLR" active={(props.project.drawing.displayStyle ?? "visible-hidden-edges") === "visible-edges"} onClick={() => props.onDrawingDisplayStyle("visible-edges")} />
        <RibbonButton icon="eye-off" label="Hidden edges" hint="show hidden" active={(props.project.drawing.displayStyle ?? "visible-hidden-edges") === "visible-hidden-edges"} onClick={() => props.onDrawingDisplayStyle("visible-hidden-edges")} />
        <RibbonButton icon="datum" label="Plate datums" hint="3-2-1 draft" active={props.project.drawing.datumScheme === "plate-3-2-1"} onClick={() => props.onDrawingDatumScheme(props.project.drawing.datumScheme === "plate-3-2-1" ? "none" : "plate-3-2-1")} />
        <RibbonButton icon="gdt-position" label="Explicit GD&amp;T" hint="authored values" active={props.project.drawing.showGdt ?? false} onClick={() => props.onDrawingGdt(!(props.project.drawing.showGdt ?? false))} />
      </RibbonGroup>
      <RibbonGroup label="Sheet, scale & output">
        {(["A4", "A3"] as const).map((sheet) => <RibbonButton key={sheet} icon="sheet" label={`${sheet} sheet`} hint="format" active={props.project.drawing.sheet === sheet} onClick={() => props.onDrawingSheet(sheet)} />)}
        {([1, 2, 5] as const).map((scale) => <RibbonButton key={scale} icon="scale" label={`Scale 1:${scale}`} hint="sheet" active={props.project.drawing.scale === scale} onClick={() => props.onDrawingScale(scale)} />)}
        <RibbonButton icon="download" label="Download" hint="vector" onClick={props.onDrawingDownload} />
      </RibbonGroup>
    </>}
    {!props.masterCartOpen && props.project.activeWorkspace === "electrical" && <>
      <RibbonGroup label="Auto-generate circuit">
        <RibbonButton icon="battery" label="BESS single-line" hint="DC → PCS → PCC" active={props.project.electrical.template === "bess-single-line"} onClick={() => props.onElectricalTemplate("bess-single-line")} />
        <RibbonButton icon="contactor" label="DC auxiliary" hint="control concept" active={props.project.electrical.template === "dc-control"} onClick={() => props.onElectricalTemplate("dc-control")} />
        <RibbonButton icon="motor" label="Motor starter" hint="DOL concept" active={props.project.electrical.template === "motor-starter"} onClick={() => props.onElectricalTemplate("motor-starter")} />
      </RibbonGroup>
      <RibbonGroup label="Insert electrical component">
        <RibbonButton icon="battery" label="Battery" hint="BAT" onClick={() => props.onElectricalInsert("battery")} />
        <RibbonButton icon="fuse" label="Fuse" hint="F" onClick={() => props.onElectricalInsert("fuse")} />
        <RibbonButton icon="breaker" label="Breaker" hint="QF" onClick={() => props.onElectricalInsert("breaker")} />
        <RibbonButton icon="disconnect" label="Disconnect" hint="QS" onClick={() => props.onElectricalInsert("disconnect")} />
        <RibbonButton icon="transformer" label="Transformer" hint="T" onClick={() => props.onElectricalInsert("transformer")} />
        <RibbonButton icon="motor" label="Motor" hint="M" onClick={() => props.onElectricalInsert("motor")} />
      </RibbonGroup>
      <RibbonGroup label="Drafting basis & output">
        <RibbonButton icon="electrical" label="IEC basis" hint="symbols" active={props.project.electrical.standard === "IEC"} onClick={() => props.onElectricalStandard("IEC")} />
        <RibbonButton icon="electrical" label="ANSI basis" hint="symbols" active={props.project.electrical.standard === "ANSI"} onClick={() => props.onElectricalStandard("ANSI")} />
        <RibbonButton icon="wire" label="Net editor" hint={`${props.project.electrical.nets.length} nets`} onClick={() => props.onSelect("electrical-action:nets")} />
        <RibbonButton icon="inspect" label="Show ERC" hint="live" onClick={() => props.onSelect("electrical-action:erc")} />
        <RibbonButton icon="download" label="Download SVG" hint="vector" onClick={props.onElectricalDownload} />
      </RibbonGroup>
      <RibbonGroup label="ECAD → MCAD">
        <RibbonButton icon="circuit-3d" label="Wired mounting plate" hint="DIN + ducts + conductors" onClick={props.onElectricalPhysicalize} />
      </RibbonGroup>
    </>}
    {!props.masterCartOpen && props.project.activeWorkspace === "vehicle" && <>
      <RibbonGroup label="Original vehicle templates">
        <RibbonButton icon="vehicle" label="ICE motorcycle" hint="single-track" active={props.project.vehicle.template === "ice-road-motorcycle"} onClick={() => props.onVehicleTemplate("ice-road-motorcycle")} />
        <RibbonButton icon="scooter" label="Scooter" hint="step-through" active={props.project.vehicle.template === "step-through-scooter"} onClick={() => props.onVehicleTemplate("step-through-scooter")} />
        <RibbonButton icon="battery" label="EV motorcycle" hint="single operating point" active={props.project.vehicle.template === "ev-street-motorcycle"} onClick={() => props.onVehicleTemplate("ev-street-motorcycle")} />
        <RibbonButton icon="three-wheel" label="Delta cargo 3W" hint="1 front · 2 rear" active={props.project.vehicle.template === "delta-cargo-three-wheeler"} onClick={() => props.onVehicleTemplate("delta-cargo-three-wheeler")} />
        <RibbonButton icon="steering" label="Tadpole geometry" hint="2 front · 1 rear" active={props.project.vehicle.template === "tadpole-geometry-three-wheeler"} onClick={() => props.onVehicleTemplate("tadpole-geometry-three-wheeler")} />
      </RibbonGroup>
      <RibbonGroup label="Suspension state">
        <RibbonButton icon="arrow-up" label="Full droop" hint="maximum rebound state" active={props.project.vehicle.state === "full-droop"} onClick={() => props.onVehicleState("full-droop")} />
        <RibbonButton icon="suspension" label="Design ride" hint="sag datum" active={props.project.vehicle.state === "design-ride"} onClick={() => props.onVehicleState("design-ride")} />
        <RibbonButton icon="arrow-down" label="Full bump" hint="travel limit" active={props.project.vehicle.state === "full-bump"} onClick={() => props.onVehicleState("full-bump")} />
      </RibbonGroup>
      <RibbonGroup label="Engineering layers">
        <RibbonButton icon="sketch" label="Skeleton" hint="centerlines" active={props.project.vehicle.layers.skeleton} onClick={() => props.onVehicleLayer("skeleton")} />
        <RibbonButton icon="hardpoint" label="Hardpoints" hint="XYZ stations" active={props.project.vehicle.layers.hardpoints} onClick={() => props.onVehicleLayer("hardpoints")} />
        <RibbonButton icon="suspension" label="Suspension" hint="members" active={props.project.vehicle.layers.suspension} onClick={() => props.onVehicleLayer("suspension")} />
        <RibbonButton icon="cg" label="CG + loads" hint="support screen" active={props.project.vehicle.layers["cg-loads"]} onClick={() => props.onVehicleLayer("cg-loads")} />
      </RibbonGroup>
      <RibbonGroup label="Inspect & exchange">
        <RibbonButton icon="fit" label="Fit vehicle" hint="view" onClick={props.onFit} />
        <RibbonButton icon="measure" label="Measure" hint="two points" onClick={props.onMeasure} />
        <RibbonButton icon="exchange" label="3D Exchange" hint="visible scene" onClick={props.onExchange} />
      </RibbonGroup>
    </>}
    {!props.masterCartOpen && props.project.activeWorkspace === "automate" && <>
      <RibbonGroup label="MCP tool surface">
        {WORKBENCH_MCP_TOOLS.map((tool) => <RibbonButton key={tool.name} icon="mcp" label={tool.title.replace("PS3D ", "")} hint={tool.annotations.readOnlyHint ? "read" : "confirm"} active={props.selectedId === `mcp-tool:${tool.name}`} onClick={() => props.onSelect(`mcp-tool:${tool.name}`)} />)}
      </RibbonGroup>
      <RibbonGroup label="Language linking">
        <RibbonButton icon="python" label="Python SDK" hint="stdlib" active={props.selectedId === "automation:python-sdk"} onClick={() => props.onSelect("automation:python-sdk")} />
        <RibbonButton icon="mcp" label="Remote MCP" hint="connect a host" onClick={props.onRemoteMcp} />
      </RibbonGroup>
    </>}
    <div className="ribbon-spacer" />
    <div className="ribbon-project-facts"><span>Revision</span><strong>{props.project.revision}</strong><span>Selection</span><strong>{props.selectedId?.split(":").at(-1) ?? "none"}</strong></div>
    <RibbonOverflow />
  </section>;
}

/**
 * The overflow menu at the right end of the ribbon. A workspace can carry more command groups than fit the window (Sketch has eleven), and
 * until now the only way to reach the ones past the edge was the ribbon's thin sideways scrollbar, which most people never notice. The
 * control appears when the ribbon really does overflow — measured, not guessed from the window width — and lists every group in the ribbon,
 * marking the ones that are off the edge right now. Choosing one scrolls it into view and moves focus to its first command.
 *
 * The list is read from the ribbon itself (`.ribbon-group[aria-label]`) rather than from a second copy of the group names, so it cannot
 * fall out of step with the workspace that is on.
 */
function RibbonOverflow(): React.JSX.Element {
  const hostRef = useRef<HTMLDetailsElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [placed, setPlaced] = useState<{ readonly right: number; readonly top: number; readonly maxHeight: number } | undefined>(undefined);
  const [groups, setGroups] = useState<readonly { readonly label: string; readonly offScreen: boolean }[]>([]);

  const ribbonOf = (): HTMLElement | null => hostRef.current?.closest<HTMLElement>(".command-ribbon") ?? null;

  useEffect(() => {
    const ribbon = ribbonOf();
    if (ribbon === null) return undefined;
    // One pixel of slack: a fractional layout width must not read as overflow.
    const measure = (): void => setOverflowing(ribbon.scrollWidth > ribbon.clientWidth + 1);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(ribbon);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  /** Which groups the window is cutting off, read when the menu opens so the marks describe what the user is looking at. */
  const readGroups = (): void => {
    const ribbon = ribbonOf();
    if (ribbon === null) return;
    const view = ribbon.getBoundingClientRect();
    setGroups([...ribbon.querySelectorAll<HTMLElement>(".ribbon-group[aria-label]")].map((group) => {
      const box = group.getBoundingClientRect();
      return { label: group.getAttribute("aria-label") ?? "", offScreen: box.left < view.left - 1 || box.right > view.right + 1 };
    }));
    // The menu is fixed to the window, so the ribbon's sideways scroller cannot clip it; where it starts has to be measured, because the
    // chrome above the ribbon is a different height at every breakpoint. It ends above the bottom of the window and scrolls inside.
    const top = Math.round(view.bottom) + 2;
    setPlaced({ right: Math.max(8, Math.round(window.innerWidth - view.right) + 8), top, maxHeight: Math.max(140, window.innerHeight - top - 12) });
  };

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return undefined;
    const close = (): void => { host.open = false; };
    const outside = (event: PointerEvent): void => { if (!host.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent): void => { if (event.key === "Escape" && host.open) { event.stopPropagation(); close(); } };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape, true);
    return () => { window.removeEventListener("pointerdown", outside, true); window.removeEventListener("keydown", escape, true); };
  }, []);

  const reveal = (label: string): void => {
    const ribbon = ribbonOf();
    // Matched in script rather than with an attribute selector: a group label is free text and does not have to be a safe CSS string.
    const group = [...(ribbon?.querySelectorAll<HTMLElement>(".ribbon-group[aria-label]") ?? [])].find((candidate) => candidate.getAttribute("aria-label") === label) ?? null;
    if (hostRef.current !== null) hostRef.current.open = false;
    if (group === null) return;
    group.scrollIntoView({ block: "nearest", inline: "center" });
    group.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  };

  return <details ref={hostRef} className="ribbon-overflow-menu" hidden={!overflowing} onToggle={(event) => { if (event.currentTarget.open) readGroups(); }}>
    <summary aria-label="Command groups that do not fit the window">More ▾</summary>
    <div className="ribbon-overflow-drop" role="menu" aria-label="Ribbon command groups" style={placed === undefined ? undefined : { right: placed.right, top: placed.top, maxHeight: placed.maxHeight }}>
      {groups.map((group) => <button key={group.label} role="menuitem" onClick={() => reveal(group.label)}>
        <span>{group.label}</span>
        {group.offScreen && <em>off the edge</em>}
      </button>)}
    </div>
  </details>;
}

function RibbonGroup({ label, children }: { readonly label: string; readonly children: React.ReactNode }): React.JSX.Element {
  return <div className="ribbon-group" role="group" aria-label={label}><div>{children}</div><small>{label}</small></div>;
}

/**
 * PT-17: a Fusion-style toolbar panel — a few large buttons, then the panel's name with a small arrow that drops down
 * the rest of the family. The drop-down is bounded by the window height and scrolls inside; clicking a command closes it.
 */
function RibbonPanel({ label, children, more }: { readonly label: string; readonly children: React.ReactNode; readonly more?: React.ReactNode }): React.JSX.Element {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [placed, setPlaced] = useState<{ readonly left: number; readonly top: number; readonly maxHeight: number } | undefined>(undefined);

  // The ribbon scrolls sideways and clips what sticks out of it, so the drop-down is fixed to the window and placed under its panel name
  // (kept inside the window, as tall as the space below allows) instead of hanging off the ribbon where it was cut off.
  const place = (): void => {
    const summary = detailsRef.current?.querySelector("summary");
    if (summary === null || summary === undefined) return;
    const rect = summary.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 24);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    // Start below the ribbon itself: its sideways scrollbar sits in the ribbon's last pixels and is painted over anything that starts there.
    const ribbonBottom = detailsRef.current?.closest(".command-ribbon")?.getBoundingClientRect().bottom ?? 0;
    const top = Math.max(rect.bottom, ribbonBottom) + 2;
    setPlaced({ left, top, maxHeight: Math.max(120, Math.min(480, window.innerHeight - top - 12)) });
  };

  useEffect(() => {
    if (!open) return undefined;
    const close = (): void => { if (detailsRef.current !== null) detailsRef.current.open = false; };
    const outside = (event: PointerEvent): void => { if (detailsRef.current?.contains(event.target as Node) !== true) close(); };
    const escape = (event: KeyboardEvent): void => { if (event.key === "Escape") close(); };
    // A scroll inside the open drop-down itself must not close it; any other scroll (the ribbon, the page) moves the panel name away.
    const scrolled = (event: Event): void => { if (detailsRef.current?.contains(event.target as Node) !== true) close(); };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", scrolled, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, [open]);

  return <div className="ribbon-group ribbon-panel" role="group" aria-label={label}>
    <div>{children}</div>
    {more === undefined
      ? <small>{label}</small>
      : <details ref={detailsRef} className="ribbon-panel-menu" onToggle={(event) => { const isOpen = event.currentTarget.open; setOpen(isOpen); if (isOpen) place(); }}>
          <summary aria-label={`All ${label} commands`}>{label} ▾</summary>
          <div className="ribbon-panel-drop" role="menu" aria-label={`${label} commands`} style={placed === undefined ? undefined : { left: placed.left, top: placed.top, maxHeight: placed.maxHeight }} onClick={(event) => {
            // A command click closes the drop-down; a click on a disabled button leaves it open.
            if ((event.target as HTMLElement).closest("button") !== null) (event.currentTarget.parentElement as HTMLDetailsElement).open = false;
          }}>{more}</div>
        </details>}
  </div>;
}

/** The persistent "Sketch plane: Top (XY)" chip. It is a button: clicking it opens the plane dialog to move this sketch to another plane. */
function SketchPlaneChip(props: { readonly sketch: WorkbenchProject["sketch"]; readonly onClick: () => void }): React.JSX.Element {
  const plane = describeSketchPlane(props.sketch);
  return <button className="sketch-plane-chip" onClick={props.onClick} title="Change the plane this sketch is on" aria-label={`${plane.chip}. Change plane`}><span aria-hidden="true"><CommandIcon name="plane" /></span><span className="sketch-plane-chip-text"><small>Sketch plane</small><strong>{[plane.name, ...plane.details].join(" · ")}</strong></span><em>Change</em></button>;
}

function RibbonButton(props: { readonly icon: string; readonly label: string; readonly hint: string; readonly active?: boolean; readonly disabled?: boolean; readonly info?: boolean; readonly primary?: boolean; readonly onClick?: () => void }): React.JSX.Element {
  if (props.info === true) {
    return <div className={`ribbon-button tone-${iconTone(props.icon)} ${props.active === true ? "active" : ""}`} role="presentation" title={`${props.label} · ${props.hint}`}><span aria-hidden="true"><CommandIcon name={props.icon} /></span><strong>{props.label}</strong><small>{props.hint}</small></div>;
  }
  return <button className={`ribbon-button tone-${iconTone(props.icon)} ${props.active === true ? "active" : ""}${props.primary === true ? " primary" : ""}`} aria-pressed={props.active} disabled={props.disabled} onClick={props.onClick} title={`${props.label} · ${props.hint}`}><span aria-hidden="true"><CommandIcon name={props.icon} /></span><strong>{props.label}</strong><small>{props.hint}</small></button>;
}

function workspaceLabel(workspace: WorkbenchProject["activeWorkspace"]): string {
  const labels = { sketch: "Sketch", part: "Part modeling", assembly: "Assembly", surface: "Surface", drawing: "Drawing", electrical: "Electrical", vehicle: "Vehicle engineering", automate: "Automate" };
  return labels[workspace];
}
