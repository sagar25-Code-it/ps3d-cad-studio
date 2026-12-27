/**
 * Draws the saved production drawing of a project: collects the triangles of what is to be drawn, projects the views,
 * lays them on the sheet, adds the dimensions, tolerances and balloons, and writes the three export formats.
 *
 * Nothing drawn is stored. Every call works from the model as it is now, so a changed part gives a changed drawing, and
 * what is exported is exactly what is shown.
 */

import {
  type ComponentInstance,
  type DrawingDisplayStyle,
  type DrawingProjectedSide,
  type DrawingSource,
  type ProductionDrawing,
  type Vec2,
  type Vec3,
  type WorkbenchProject
} from "../../../packages/workbench-core/src/index.js";
import { partAnalysisBodies } from "../../../packages/workbench-geometry/src/analysis-bodies.js";
import { componentMeshMm } from "../../../packages/workbench-geometry/src/assembly.js";
import {
  balloonPrimitives,
  datumFeaturePrimitives,
  featureControlFramePrimitives,
  type DatumDirection
} from "../../../packages/workbench-drawing/src/annotations.js";
import { diameterCallouts, overallDimensions, type DiameterCallout, type OverallDimension, type PlacedView } from "../../../packages/workbench-drawing/src/auto-dimensions.js";
import { buildPartsList, itemNumberOf, partsListTable, type Balloon, type DrawingComponent, type PartsListRow } from "../../../packages/workbench-drawing/src/bom.js";
import { circularFeatures, flatFaces, type CircularFeature, type FlatFace } from "../../../packages/workbench-drawing/src/circular-features.js";
import { SheetSpace, type SheetBox } from "../../../packages/workbench-drawing/src/sheet-space.js";
import { drawingToDxfSheets } from "../../../packages/workbench-drawing/src/export-dxf.js";
import { drawingToPdf } from "../../../packages/workbench-drawing/src/export-pdf.js";
import { sheetToSvg } from "../../../packages/workbench-drawing/src/export-svg.js";
import { frameRows, frameWidthMm } from "../../../packages/workbench-drawing/src/gdt.js";
import { hiddenLineRemoval, type HlrMesh, type HlrSegment } from "../../../packages/workbench-drawing/src/hlr.js";
import { auxiliaryViewContent, partsListPages } from "../../../packages/workbench-drawing/src/production-drawing.js";
import { assemblyHatchAngleDeg, hatchLoops, hideBehindCut, sectionCut, type CutPlane } from "../../../packages/workbench-drawing/src/section.js";
import {
  arrangeViews,
  buildSheet,
  cuttingPlanePrimitives,
  detailCirclePrimitives,
  drawingArea,
  scaleText,
  sheetSize,
  type DrawingViewContent,
  type SheetResult,
  type SheetSpec,
  type ViewPlacementResult
} from "../../../packages/workbench-drawing/src/sheet.js";
import { primitiveBounds, type SheetPrimitive } from "../../../packages/workbench-drawing/src/sheet-geometry.js";
import { detailView } from "../../../packages/workbench-drawing/src/view-ops.js";
import { frameForSide, placementForSide, projectPoint, type OrthographicSide, type ViewFrame } from "../../../packages/workbench-drawing/src/view-frame.js";

export interface DrawingBuildInput {
  readonly project: WorkbenchProject;
  readonly drawing: ProductionDrawing;
  /** The built-in plate in millimetres, when the part still shows it and it has been built. */
  readonly templateMesh?: HlrMesh;
}

export interface DrawingViewInfo {
  readonly id: string;
  readonly label: string;
  readonly kind: DrawingViewContent["kind"];
  /** Where the middle of the model lands on sheet 1, and the view's scale: enough to turn a click into a position. */
  readonly originMm: Vec2;
  readonly scale: number;
  readonly boundsMm: { readonly min: Vec2; readonly max: Vec2 };
}

/** A face, hole or boss of the model that a datum or a tolerance can name. */
export interface DrawingFeatureOption {
  readonly featureId: string;
  readonly label: string;
  /** How the datum is described in the saved drawing. */
  readonly description: string;
  readonly featureOfSize: boolean;
}

export interface DrawingAuxiliaryFace {
  readonly normal: Vec3;
  readonly label: string;
}

export interface BuiltDrawing {
  readonly sheets: readonly SheetResult[];
  /** The views on sheet 1. */
  readonly views: readonly DrawingViewInfo[];
  /** The scale the views are drawn at. */
  readonly scale: number;
  /** Plain sentences about anything that could not be drawn. */
  readonly notes: readonly string[];
  readonly features: readonly DrawingFeatureOption[];
  readonly auxiliaryFaces: readonly DrawingAuxiliaryFace[];
  readonly dimensions: readonly OverallDimension[];
  readonly callouts: readonly DiameterCallout[];
  readonly partsList: readonly PartsListRow[];
  readonly sourceName: string;
  readonly unit: "mm" | "in";
  readonly title: string;
  readonly drawingNumber: string;
  /** True when there was no geometry to draw. */
  readonly empty: boolean;
}

/** The sheet's title when the project still carries the plate template's default. */
const TEMPLATE_TITLE = "CENTERED BORE PLATE";
const FIT_SCALES: readonly number[] = [10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001];
const FRAME_HEIGHT_MM = 7;

/** A dimension value as the sheet writes it; the unit is stated once, in the title block. */
export function drawingValue(valueMm: number, unit: "mm" | "in"): string {
  return String(Number((unit === "in" ? valueMm / 25.4 : valueMm).toFixed(unit === "in" ? 3 : 2)));
}

interface SourceGeometry {
  readonly meshes: readonly HlrMesh[];
  readonly components: readonly ComponentInstance[];
  readonly name: string;
  readonly notes: readonly string[];
}

function sourceGeometry(project: WorkbenchProject, source: DrawingSource, templateMesh: HlrMesh | undefined): SourceGeometry {
  if (source.kind === "assembly") {
    const components = project.assembly.components.filter((component) => component.visible);
    const meshes = components.map((component) => ({ id: component.id, ...componentMeshMm(component, 0) })).filter((mesh) => mesh.indices.length > 0);
    return { meshes, components, name: project.assembly.name, notes: meshes.length === 0 ? ["The assembly has no visible components to draw."] : [] };
  }
  if (source.kind === "body") {
    const body = partAnalysisBodies(project.part, { includeHidden: true }).find((candidate) => candidate.id === source.bodyId);
    return body === undefined
      ? { meshes: [], components: [], name: project.name, notes: ["The body this drawing was made from is no longer in the part. Choose something else under Draw."] }
      : { meshes: [{ id: body.id, positionsMm: body.positionsMm, indices: body.indices }], components: [], name: body.name, notes: [] };
  }
  const meshes: HlrMesh[] = partAnalysisBodies(project.part).map((body) => ({ id: body.id, positionsMm: body.positionsMm, indices: body.indices }));
  const notes: string[] = [];
  if (project.part.templateVisible !== false) {
    if (templateMesh === undefined) notes.push("The built-in plate is still being built, so it is not on the sheet yet.");
    else meshes.unshift(templateMesh);
  }
  if (meshes.length === 0) notes.push("The part has no visible body to draw. Make a solid in the Part workspace, or draw the assembly.");
  return { meshes, components: [], name: project.name, notes };
}

function boundsOf(meshes: readonly HlrMesh[]): { readonly min: Vec3; readonly max: Vec3 } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) {
    for (const index of mesh.indices) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = mesh.positionsMm[index * 3 + axis] ?? 0;
        min[axis] = Math.min(min[axis]!, value);
        max[axis] = Math.max(max[axis]!, value);
      }
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] };
}

const centreOf = (bounds: { readonly min: Vec3; readonly max: Vec3 }): Vec3 =>
  [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2];

const negate = (value: Vec3): Vec3 => [-value[0], -value[1], -value[2]];

/** The frame of a view projected from the base view: each is the base turned a quarter turn (or half) about one axis. */
export function projectedFrame(base: ViewFrame, side: DrawingProjectedSide): ViewFrame {
  const { originMm, towardViewer, right, up } = base;
  switch (side) {
    case "top": return { originMm, towardViewer: up, right, up: negate(towardViewer) };
    case "bottom": return { originMm, towardViewer: negate(up), right, up: towardViewer };
    case "right": return { originMm, towardViewer: right, right: negate(towardViewer), up };
    case "left": return { originMm, towardViewer: negate(right), right: towardViewer, up };
    case "rear": return { originMm, towardViewer: negate(towardViewer), right: negate(right), up };
  }
}

const SIDES: readonly OrthographicSide[] = ["front", "rear", "top", "bottom", "left", "right"];

/** Names a view by the side of the model it really shows, whatever the base view is. */
function sideName(frame: ViewFrame): string {
  const side = SIDES.find((candidate) => {
    const towards = frameForSide(candidate).towardViewer;
    return towards.every((value, axis) => Math.abs(value - frame.towardViewer[axis]!) < 1e-6);
  });
  return side === undefined ? "" : side.toUpperCase();
}

interface ProjectedContent {
  readonly content: DrawingViewContent;
  readonly frame: ViewFrame;
}

interface SectionContent extends ProjectedContent {
  readonly loopsByMesh: readonly (readonly (readonly Vec2[])[])[];
  readonly record: ProductionDrawing["sections"][number];
}

function project2(meshes: readonly HlrMesh[], frame: ViewFrame, includeHidden: boolean, creaseAngleDeg: number, notes: string[], label: string): readonly HlrSegment[] {
  const result = hiddenLineRemoval(meshes, frame, { includeHidden, creaseAngleDeg });
  notes.push(...result.notes.map((note) => `${label}: ${note}`));
  return result.segments;
}

function sectionContent(meshes: readonly HlrMesh[], base: ViewFrame, record: ProductionDrawing["sections"][number], includeHidden: boolean, creaseAngleDeg: number, notes: string[]): SectionContent {
  const vertical = record.cut === "vertical";
  // An upright line is looked at from the right of the base view and a level line from above, as the arrows show.
  const frame = projectedFrame(base, vertical ? "right" : "top");
  const across = vertical ? base.right : base.up;
  const point: Vec3 = [base.originMm[0] + across[0] * record.atMm, base.originMm[1] + across[1] * record.atMm, base.originMm[2] + across[2] * record.atMm];
  const plane: CutPlane = { pointMm: point, normalMm: across };
  const definition = {
    label: record.label,
    plane,
    depth: record.depth,
    ...(record.depth === "half" ? { halfPlane: { pointMm: base.originMm, normalMm: vertical ? base.up : base.right } } : {})
  };
  const cut = sectionCut(meshes, frame, definition);
  notes.push(...cut.notes);
  const label = `SECTION ${record.label}-${record.label}`;
  // Clipping leaves slivers that hidden-line removal drops; a note about them would tell the reader nothing.
  const projected = project2(cut.meshes, frame, includeHidden, creaseAngleDeg, [], label);
  const segments = hideBehindCut(projected, cut.loops, projectPoint(frame, point).depth);
  return {
    content: { id: `view:section-${record.label.toLowerCase()}`, label, kind: "section", segments, cutLoops: cut.loops, scale: 1, showHidden: false },
    frame,
    loopsByMesh: meshes.length > 1 ? meshes.map((mesh) => sectionCut([mesh], frame, definition).loops) : [cut.loops],
    record
  };
}

/** Where a feature ID points: the flat faces at one extreme of the model, or the holes or bosses of one diameter. */
interface ResolvedFeature {
  readonly direction?: Vec3;
  readonly facePointsMm?: readonly Vec3[];
  readonly round?: readonly CircularFeature[];
}

const FACE_DIRECTIONS: readonly { readonly id: string; readonly normal: Vec3; readonly name: string }[] = [
  { id: "face:+z", normal: [0, 0, 1], name: "Top face" },
  { id: "face:-z", normal: [0, 0, -1], name: "Bottom face" },
  { id: "face:-y", normal: [0, -1, 0], name: "Front face" },
  { id: "face:+y", normal: [0, 1, 0], name: "Back face" },
  { id: "face:-x", normal: [-1, 0, 0], name: "Left face" },
  { id: "face:+x", normal: [1, 0, 0], name: "Right face" }
];

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The corners of the flat faces that lie at the model's extreme along a direction, which is what a datum can rest on. */
function extremeFace(faces: readonly FlatFace[], bounds: { readonly min: Vec3; readonly max: Vec3 }, normal: Vec3): readonly Vec3[] {
  const axis = normal.findIndex((value) => value !== 0);
  const extreme = normal[axis]! > 0 ? bounds.max[axis]! : bounds.min[axis]!;
  return faces.filter((face) => dot(face.normal, normal) > 0.999 && face.pointsMm.every((point) => Math.abs(point[axis]! - extreme) < 0.01)).flatMap((face) => face.pointsMm);
}

function featureOptions(faces: readonly FlatFace[], round: readonly CircularFeature[], bounds: { readonly min: Vec3; readonly max: Vec3 }, unit: "mm" | "in"): { readonly options: readonly DrawingFeatureOption[]; readonly resolved: ReadonlyMap<string, ResolvedFeature> } {
  const options: DrawingFeatureOption[] = [];
  const resolved = new Map<string, ResolvedFeature>();
  for (const face of FACE_DIRECTIONS) {
    const points = extremeFace(faces, bounds, face.normal);
    if (points.length === 0) continue;
    options.push({ featureId: face.id, label: face.name, description: `the ${face.name.toLowerCase()}`, featureOfSize: false });
    resolved.set(face.id, { direction: face.normal, facePointsMm: points });
  }
  const sizes = new Map<string, CircularFeature[]>();
  for (const feature of round) {
    const id = `${feature.internal ? "hole" : "boss"}:${Number((feature.radiusMm * 2).toFixed(2))}`;
    const list = sizes.get(id);
    if (list === undefined) sizes.set(id, [feature]);
    else list.push(feature);
  }
  for (const [id, list] of sizes) {
    const size = drawingValue(list[0]!.radiusMm * 2, unit);
    const noun = list[0]!.internal ? "hole" : "boss";
    const count = list.length > 1 ? ` (${list.length})` : "";
    options.push({ featureId: id, label: `${size} ${unit} ${noun}${count}`, description: `the ${size} ${unit} ${noun}${list.length > 1 ? "s" : ""}`, featureOfSize: true });
    resolved.set(id, { round: list });
  }
  return { options, resolved };
}

/** A saved "hole:6" still finds the hole after a rebuild that moved its measured size by a hundredth. */
function resolveFeature(resolved: ReadonlyMap<string, ResolvedFeature>, featureId: string): ResolvedFeature | undefined {
  const exact = resolved.get(featureId);
  if (exact !== undefined) return exact;
  const [kind, size] = featureId.split(":");
  if (kind !== "hole" && kind !== "boss") return undefined;
  for (const [id, feature] of resolved) {
    const [otherKind, otherSize] = id.split(":");
    if (otherKind === kind && Math.abs(Number(otherSize) - Number(size)) < 0.05) return feature;
  }
  return undefined;
}

function featureName(featureId: string): string {
  const face = FACE_DIRECTIONS.find((candidate) => candidate.id === featureId);
  if (face !== undefined) return `the ${face.name.toLowerCase()}`;
  const [kind, size] = featureId.split(":");
  return `the ${size} mm ${kind}`;
}

function auxiliaryFaces(faces: readonly FlatFace[]): readonly DrawingAuxiliaryFace[] {
  const inclined = faces.filter((face) => Math.max(Math.abs(face.normal[0]), Math.abs(face.normal[1]), Math.abs(face.normal[2])) < 0.999);
  const unique: FlatFace[] = [];
  for (const face of [...inclined].sort((a, b) => b.areaMm2 - a.areaMm2)) {
    if (unique.every((other) => dot(other.normal, face.normal) < 0.999)) unique.push(face);
    if (unique.length === 8) break;
  }
  return unique.map((face) => {
    const [x, y, z] = face.normal;
    const facing = [z > 0.1 ? "top" : z < -0.1 ? "bottom" : "", y < -0.1 ? "front" : y > 0.1 ? "back" : "", x > 0.1 ? "right" : x < -0.1 ? "left" : ""].filter((word) => word !== "").join("-");
    const tilt = Math.round((Math.acos(Math.min(1, Math.max(Math.abs(x), Math.abs(y), Math.abs(z)))) * 180) / Math.PI);
    const normal: Vec3 = [Number(x.toFixed(6)), Number(y.toFixed(6)), Number(z.toFixed(6))];
    return { normal, label: `Inclined face facing ${facing}, ${tilt}° off square` };
  });
}

function drawingComponents(components: readonly ComponentInstance[]): readonly DrawingComponent[] {
  return components.map((component) => ({
    instanceId: component.id,
    partNumber: component.catalogPartId ?? (component.masterCart === undefined ? component.name : `${component.masterCart.templateId} ${component.masterCart.sizeLabel}`),
    description: component.masterCart === undefined ? component.name : component.masterCart.role,
    ...(component.masterCart === undefined ? {} : { material: component.masterCart.materialLabel })
  }));
}

function sheetSpec(project: WorkbenchProject, drawing: ProductionDrawing, unit: "mm" | "in", title: string, drawingNumber: string, scale: number, sheetNumber: number, sheetCount: number): SheetSpec {
  const settings = project.drawing;
  const linear = settings.generalToleranceLinearMm ?? 0.2;
  const angular = settings.generalToleranceAngularDeg ?? 0.5;
  return {
    size: sheetSize(drawing.sheetSize),
    standard: settings.projection,
    draftingStandard: settings.draftingStandard === "ISO" ? "iso" : "asme",
    titleBlock: {
      title,
      drawingNumber,
      revision: settings.revisionTag ?? "A",
      drawnBy: settings.drawnBy ?? "-",
      checkedBy: settings.checkedBy ?? "-",
      approvedBy: settings.approvedBy ?? "-",
      date: "",
      organization: settings.organization ?? "",
      material: "NOT SPECIFIED",
      finish: "NOT SPECIFIED",
      generalTolerance: `LINEAR ±${drawingValue(linear, unit)} ${unit}, ANGULAR ±${angular}°`,
      status: "NOT RELEASED"
    },
    sheetNumber,
    sheetCount,
    unitsText: unit,
    scaleText: scaleText(scale),
    ...(settings.notes.trim() === "" ? {} : { notes: [settings.notes.trim()] })
  };
}

const grown = (box: SheetBox, by: number): SheetBox => ({ min: [box.min[0] - by, box.min[1] - by], max: [box.max[0] + by, box.max[1] + by] });

/** What has to fit around a view beside its own lines. */
interface Surroundings {
  readonly showDimensions: boolean;
  /** Whether the drawing carries tolerance frames or datums, which need room beside a view. */
  readonly framed: boolean;
  readonly balloonViewId: string | undefined;
}

/** The room each view needs around its lines for dimensions, callouts, frames, balloons and its caption. */
function clearance(content: DrawingViewContent, around: Surroundings): { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } {
  const orthographic = content.kind === "base" || content.kind === "projected";
  const dimensioned = around.showDimensions && orthographic;
  const ring = content.id === around.balloonViewId ? 16 : 0;
  return {
    left: (dimensioned ? 16 : 1) + ring,
    right: (dimensioned ? 24 : 1) + ring,
    top: (dimensioned ? 15 : 0) + ring,
    bottom: (orthographic && around.framed ? 18 : 7) + ring
  };
}

function fits(spec: SheetSpec, contents: readonly DrawingViewContent[], placements: readonly ViewPlacementResult[], around: Surroundings): boolean {
  const area = drawingArea(spec);
  return placements.every((placement) => {
    const content = contents.find((candidate) => candidate.id === placement.id)!;
    const room = clearance(content, around);
    return placement.boundsMm.min[0] - room.left >= area.xMm - 0.5
      && placement.boundsMm.max[0] + room.right <= area.xMm + area.widthMm + 0.5
      && placement.boundsMm.min[1] - room.bottom >= area.yMm - 0.5
      && placement.boundsMm.max[1] + room.top <= area.yMm + area.heightMm + 0.5;
  });
}

/** A saved frame holds millimetres; an inch drawing writes its zone widths in inches, like every other number on it. */
function frameAsWritten(frame: ProductionDrawing["frames"][number], unit: "mm" | "in"): ProductionDrawing["frames"][number] {
  if (unit === "mm") return frame;
  const inches = (valueMm: number): number => Number((valueMm / 25.4).toFixed(4));
  return {
    ...frame,
    toleranceMm: inches(frame.toleranceMm),
    ...(frame.projectedZoneMm === undefined ? {} : { projectedZoneMm: inches(frame.projectedZoneMm) }),
    ...(frame.lowerSegment === undefined ? {} : { lowerSegment: { ...frame.lowerSegment, toleranceMm: inches(frame.lowerSegment.toleranceMm) } })
  };
}

const turnOf = (a: Vec2, b: Vec2, c: Vec2): number => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const leadersCross = (a: Balloon, b: Balloon): boolean => turnOf(a.centreMm, a.leaderToMm, b.centreMm) * turnOf(a.centreMm, a.leaderToMm, b.leaderToMm) < 0
  && turnOf(b.centreMm, b.leaderToMm, a.centreMm) * turnOf(b.centreMm, b.leaderToMm, a.leaderToMm) < 0;

/**
 * Trades the places of any two balloons whose leaders cross. The same places stay taken, and each trade shortens the
 * leaders taken together, so it comes to an end.
 */
function uncrossed(balloons: readonly Balloon[]): readonly Balloon[] {
  const result = [...balloons];
  for (let pass = 0; pass < 50; pass += 1) {
    let traded = false;
    for (let first = 0; first < result.length; first += 1) {
      for (let second = first + 1; second < result.length; second += 1) {
        const a = result[first]!;
        const b = result[second]!;
        if (!leadersCross(a, b)) continue;
        result[first] = { ...a, centreMm: b.centreMm };
        result[second] = { ...b, centreMm: a.centreMm };
        traded = true;
      }
    }
    if (!traded) break;
  }
  return result;
}

export function buildProductionDrawing(input: DrawingBuildInput): BuiltDrawing {
  const { project, drawing } = input;
  const settings = project.drawing;
  const unit = project.displayUnit ?? "mm";
  const notes: string[] = [];
  const source = sourceGeometry(project, drawing.source, input.templateMesh);
  notes.push(...source.notes);
  const meshes = source.meshes;
  const title = settings.title === TEMPLATE_TITLE ? source.name.toUpperCase() : settings.title;
  const drawingNumber = settings.drawingNumber ?? "PS3D-001";
  const bounds = boundsOf(meshes);
  const centre = centreOf(bounds);
  const assembly = drawing.source.kind === "assembly";
  const creaseAngleDeg = assembly ? 30 : 15;
  const style: DrawingDisplayStyle = settings.displayStyle ?? "visible-hidden-edges";
  const includeHidden = style === "visible-hidden-edges";
  const baseFrame = frameForSide(drawing.baseSide, centre);

  // Views are projected once; only their scale changes while the sheet is being fitted.
  const projected: ProjectedContent[] = [];
  const sections: SectionContent[] = [];
  const details: { readonly content: DrawingViewContent; readonly record: ProductionDrawing["details"][number] }[] = [];
  const auxiliaries: ProjectedContent[] = [];
  let pictorial: ProjectedContent | undefined;
  if (meshes.length > 0) {
    const baseSegments = project2(meshes, baseFrame, includeHidden, creaseAngleDeg, notes, "Base view");
    projected.push({ frame: baseFrame, content: { id: "view:base", label: `${sideName(baseFrame)} VIEW`, kind: "base", segments: baseSegments, scale: 1 } });
    for (const side of drawing.projected) {
      const frame = projectedFrame(baseFrame, side);
      const label = `${sideName(frame)} VIEW`;
      projected.push({
        frame,
        content: { id: `view:${side}`, label, kind: "projected", segments: project2(meshes, frame, includeHidden, creaseAngleDeg, notes, label), scale: 1, parentId: "view:base", placement: placementForSide(side, settings.projection) }
      });
    }
    if (drawing.isometric) {
      const frame = frameForSide("iso-front-top-right", centre);
      // An assembly's pictorial follows the Explode setting of the Assembly workspace, so its balloons can reach parts.
      const shown = assembly && project.assembly.explodeMm > 0
        ? source.components.map((component) => ({ id: component.id, ...componentMeshMm(component, project.assembly.explodeMm) }))
        : meshes;
      pictorial = { frame, content: { id: "view:pictorial", label: "ISOMETRIC VIEW", kind: "pictorial", segments: project2(shown, frame, false, creaseAngleDeg, notes, "Isometric view"), scale: 1, showHidden: false } };
    }
    for (const record of drawing.sections) sections.push(sectionContent(meshes, baseFrame, record, false, creaseAngleDeg, notes));
    for (const record of drawing.details) {
      const detail = detailView(baseSegments, { label: record.label, centreMm: record.centreMm, radiusMm: record.radiusMm, enlargement: record.enlargement });
      notes.push(...detail.notes);
      details.push({ record, content: { id: `view:detail-${record.label.toLowerCase()}`, label: "", kind: "detail", segments: detail.segments, detailCircleRadiusMm: detail.radiusMm, scale: 1 } });
    }
    for (const record of drawing.auxiliaries) {
      const view = auxiliaryViewContent(meshes, { label: record.label, faceNormalMm: record.normal, aboutMm: centre, hlr: { includeHidden: false, creaseAngleDeg } });
      notes.push(...view.notes);
      auxiliaries.push({ frame: view.frame, content: { ...view.view, showHidden: false } });
    }
  }

  const rows = assembly ? buildPartsList(drawingComponents(source.components)) : undefined;
  notes.push(...(rows?.notes ?? []));
  const balloonViewId = rows === undefined ? undefined : pictorial !== undefined ? "view:pictorial" : "view:base";

  const contentsAt = (scale: number): readonly DrawingViewContent[] => [
    ...projected.map((view) => ({ ...view.content, scale })),
    ...sections.map((view) => ({ ...view.content, scale })),
    ...details.map((view) => ({ ...view.content, scale, label: `DETAIL ${view.record.label} (${scaleText(scale * view.record.enlargement)})` })),
    ...auxiliaries.map((view) => ({ ...view.content, scale })),
    ...(pictorial === undefined ? [] : [{ ...pictorial.content, scale }])
  ];
  const withTolerances = settings.showGdt !== false && meshes.length > 0;
  const around: Surroundings = {
    showDimensions: settings.showDimensions,
    framed: withTolerances && drawing.frames.length + drawing.datums.length > 0,
    balloonViewId
  };
  const arrange = {
    gapMm: around.framed ? 38 : settings.showDimensions ? 30 : 18,
    freeInsetMm: balloonViewId === "view:pictorial" ? 18 : 2,
    leadMm: projected[0] === undefined ? 0 : clearance(projected[0].content, around).left
  };
  let scale = drawing.scale === "fit" ? 1 : drawing.scale;
  const trialSpec = (value: number): SheetSpec => sheetSpec(project, drawing, unit, title, drawingNumber, value, 1, 1);
  if (drawing.scale === "fit" && meshes.length > 0) {
    scale = FIT_SCALES.find((candidate) => {
      const contents = contentsAt(candidate);
      return fits(trialSpec(candidate), contents, arrangeViews(contents, trialSpec(candidate), arrange).placements, around);
    }) ?? FIT_SCALES[FIT_SCALES.length - 1]!;
  }

  // Hatching is spaced on paper, so it is generated once the scale is known.
  const contents = contentsAt(scale).map((content) => {
    const section = sections.find((view) => view.content.id === content.id);
    if (section === undefined) return content;
    const hatch = section.loopsByMesh.flatMap((loops, index) => hatchLoops(loops, { angleDeg: assembly ? assemblyHatchAngleDeg(index) : 45, spacingMm: 2.5 / scale }));
    return { ...content, hatch };
  });
  const spec = trialSpec(scale);
  const first = buildSheet(spec, contents, [], arrange);
  if (drawing.scale !== "fit" && !fits(spec, contents, first.placements, { showDimensions: false, framed: false, balloonViewId: undefined })) {
    notes.push(`The views do not fit on ${drawing.sheetSize} at ${scaleText(scale)}. Use a smaller scale, a larger sheet, or set the scale to Fit.`);
  }

  const placementOf = new Map(first.placements.map((placement) => [placement.id, placement]));
  const placed = (view: ProjectedContent): PlacedView[] => {
    const placement = placementOf.get(view.content.id);
    return placement === undefined ? [] : [{ view: { ...view.content, scale }, frame: view.frame, placement }];
  };
  const dimensioned = projected.flatMap(placed);
  const annotations: SheetPrimitive[] = [];
  const base = dimensioned[0];
  const onSheet = (view: PlacedView, point: Vec2): Vec2 => [view.placement.originMm[0] + point[0] * scale, view.placement.originMm[1] + point[1] * scale];
  const project3 = (view: PlacedView, point: Vec3): Vec2 => {
    const flat = projectPoint(view.frame, point);
    return onSheet(view, [flat.u, flat.v]);
  };

  if (base !== undefined) {
    for (const section of drawing.sections) {
      const { min, max } = base.placement.boundsMm;
      const at = base.placement.originMm;
      const line: readonly [Vec2, Vec2] = section.cut === "vertical"
        ? [[at[0] + section.atMm * scale, min[1] - 4], [at[0] + section.atMm * scale, max[1] + 4]]
        : [[min[0] - 4, at[1] + section.atMm * scale], [max[0] + 4, at[1] + section.atMm * scale]];
      annotations.push(...cuttingPlanePrimitives(section.label, line[0], line[1], section.cut === "vertical" ? [-1, 0] : [0, -1]));
    }
    for (const detail of drawing.details) annotations.push(...detailCirclePrimitives(detail.label, onSheet(base, detail.centreMm), detail.radiusMm * scale));
  }

  const faces = meshes.flatMap((mesh) => flatFaces(mesh));
  const round = circularFeatures(meshes);
  const { options, resolved } = featureOptions(faces, round, bounds, unit);
  let dimensions: readonly OverallDimension[] = [];
  let callouts: readonly DiameterCallout[] = [];
  const format = (value: number): string => drawingValue(value, unit);
  if (settings.showDimensions && base !== undefined) {
    const overall = overallDimensions(meshes, dimensioned, format);
    dimensions = overall.dimensions;
    annotations.push(...overall.primitives);
    notes.push(...overall.notes);
    // A balloon drawing of an assembly carries envelope sizes only; its parts are dimensioned on their own drawings.
    if (!assembly) {
      const hung = (diameterMm: number, internal: boolean): number => {
        if (!withTolerances) return 0;
        const sameSize = (featureId: string): boolean => {
          const [kind, size] = featureId.split(":");
          return kind === (internal ? "hole" : "boss") && Math.abs(Number(size) - diameterMm) < 0.05;
        };
        return drawing.frames.filter((frame) => sameSize(frame.featureId)).reduce((sum, frame) => sum + FRAME_HEIGHT_MM * frameRows(frame).length + 1, 0)
          + drawing.datums.filter((datum) => sameSize(datum.featureId)).length * 17;
      };
      const holes = diameterCallouts(round, [...dimensioned, ...auxiliaries.flatMap(placed)], format, { roomBelowMm: hung });
      callouts = holes.callouts;
      annotations.push(...holes.primitives);
      notes.push(...holes.notes);
    }
  }

  // The parts list goes above the title block when nothing is there, and on further sheets when it does not.
  const listPages: (readonly SheetPrimitive[])[] = [];
  let listOnFirst: readonly SheetPrimitive[] = [];
  let listBox: SheetBox | undefined;
  if (rows !== undefined && rows.rows.length > 0 && meshes.length > 0) {
    const rowHeightMm = 6;
    const tableTopRoom = spec.size.heightMm - 10 - 52 - 12;
    const table = partsListTable(rows.rows, { rowHeightMm });
    const atMm: Vec2 = [spec.size.widthMm - 10 - table.widthMm, 52];
    const box: SheetBox = { min: atMm, max: [atMm[0] + table.widthMm, atMm[1] + table.heightMm + 8] };
    const clear = table.heightMm <= tableTopRoom && first.placements.every((placement) => {
      const content = contents.find((candidate) => candidate.id === placement.id)!;
      const room = clearance(content, around);
      return box.min[0] >= placement.boundsMm.max[0] + room.right || box.max[0] <= placement.boundsMm.min[0] - room.left
        || box.min[1] >= placement.boundsMm.max[1] + room.top || box.max[1] <= placement.boundsMm.min[1] - room.bottom;
    });
    const pages = partsListPages(rows.rows, { atMm, title: "PARTS LIST", rowHeightMm, maxHeightMm: tableTopRoom });
    if (clear && pages.length === 1) { listOnFirst = pages[0]!; listBox = box; }
    else listPages.push(...pages);
  }

  // Everything placed from here on keeps off the views, their dimensions, the title block and the border.
  const area = drawingArea(spec);
  const space = new SheetSpace({ min: [area.xMm + 0.5, area.yMm + 0.5], max: [area.xMm + area.widthMm - 0.5, area.yMm + area.heightMm - 0.5] });
  for (const placement of first.placements) space.block(placement.boundsMm);
  space.block({ min: [area.xMm + area.widthMm - 180, area.yMm], max: [area.xMm + area.widthMm, area.yMm + 42] });
  if (listBox !== undefined) space.block(listBox);
  space.add(first.primitives);
  space.add(annotations);
  /** Takes the first candidate whose outline is free; failing that the first, and says that it overlaps. */
  const settle = (what: string, candidates: readonly { readonly box: SheetBox; readonly primitives: readonly SheetPrimitive[] }[]): void => {
    const chosen = candidates.find((candidate) => space.isFree(candidate.box)) ?? candidates[0];
    if (chosen === undefined) return;
    if (!space.isFree(chosen.box)) notes.push(`${what} overlaps other content on the sheet. Use a larger sheet or a smaller scale.`);
    annotations.push(...chosen.primitives);
    space.block(chosen.box);
    space.add(chosen.primitives);
  };

  if (withTolerances && base !== undefined) {
    const views = [...dimensioned, ...auxiliaries.flatMap(placed)];
    const depthViewId = dimensions.find((entry) => entry.axis === "depth")?.viewId;
    /** The views that show a face edge-on, those whose side carries no dimension line first. */
    const edgeOn = (direction: Vec3): readonly { readonly view: PlacedView; readonly side: DatumDirection }[] => dimensioned
      .flatMap((view, order) => {
        if (Math.abs(dot(direction, view.frame.towardViewer)) > 0.001) return [];
        const du = dot(direction, view.frame.right);
        const dv = dot(direction, view.frame.up);
        const side: DatumDirection = Math.abs(du) > Math.abs(dv) ? (du > 0 ? "right" : "left") : (dv > 0 ? "up" : "down");
        const busy = (view.view.id === "view:base" || view.view.id === depthViewId) && (side === "up" || side === "left");
        return [{ view, side, score: (busy ? 10 : 0) + order }];
      })
      .sort((a, b) => a.score - b.score);
    const alongEdge = (view: PlacedView, side: DatumDirection, points: readonly Vec3[], fraction: number): Vec2 => {
      const flat = points.map((point) => project3(view, point));
      const vertical = side === "left" || side === "right";
      const values = flat.map((point) => point[vertical ? 1 : 0]);
      const along = Math.min(...values) + (Math.max(...values) - Math.min(...values)) * fraction;
      const across = flat.map((point) => point[vertical ? 0 : 1]);
      const edge = side === "right" || side === "up" ? Math.max(...across) : Math.min(...across);
      return vertical ? [edge, along] : [along, edge];
    };
    const roundOn = (features: readonly CircularFeature[]): { readonly view: PlacedView; readonly centre: Vec2; readonly radius: number } | undefined => {
      for (const view of views) {
        const feature = features.find((candidate) => Math.abs(dot(candidate.axis, view.frame.towardViewer)) > 0.999);
        if (feature !== undefined) return { view, centre: project3(view, feature.centreMm), radius: feature.radiusMm * scale };
      }
      return undefined;
    };
    /** The diameter callout a hole's tolerance hangs under, when the sheet has one. */
    const calloutOf = (features: readonly CircularFeature[]): DiameterCallout | undefined =>
      callouts.find((callout) => callout.internal === features[0]!.internal && Math.abs(callout.diameterMm - features[0]!.radiusMm * 2) < 0.05);
    const hungBelow = new Map<DiameterCallout, number>();
    const missing = (featureId: string, what: string): void => {
      notes.push(resolveFeature(resolved, featureId) === undefined
        ? `${what} names ${featureName(featureId)}, which the model no longer has.`
        : `${what} is not drawn, because no view shows ${featureName(featureId)} suitably. Add a view that does.`);
    };

    const placeFrame = (saved: ProductionDrawing["frames"][number]): void => {
      const frame = frameAsWritten(saved, unit);
      const what = `The ${frame.characteristic.replaceAll("-", " ")} control`;
      const feature = resolveFeature(resolved, frame.featureId);
      const width = frameWidthMm(frame, FRAME_HEIGHT_MM);
      const height = FRAME_HEIGHT_MM * frameRows(frame).length;
      const candidate = (atMm: Vec2, leaderToMm?: Vec2): { readonly box: SheetBox; readonly primitives: readonly SheetPrimitive[] } => ({
        box: grown({ min: atMm, max: [atMm[0] + width, atMm[1] + height] }, 0.4),
        primitives: featureControlFramePrimitives(frame, { atMm, heightMm: FRAME_HEIGHT_MM, ...(leaderToMm === undefined ? {} : { leaderToMm }) })
      });
      const found: { readonly box: SheetBox; readonly primitives: readonly SheetPrimitive[] }[] = [];
      if (feature?.direction !== undefined && feature.facePointsMm !== undefined) {
        for (const { view, side } of edgeOn(feature.direction)) {
          const anchor = alongEdge(view, side, feature.facePointsMm, 0.35);
          const { min, max } = view.placement.boundsMm;
          for (const away of [12, 19, 27, 38]) {
            const step = side === "up" || side === "down" ? width / 2 + 4 : height + 4;
            for (const shift of [0, 1, -1, 2, -2].map((factor) => factor * step)) {
              const atMm: Vec2 = side === "up" ? [anchor[0] - width / 2 + shift, max[1] + away]
                : side === "down" ? [anchor[0] - width / 2 + shift, min[1] - away - height]
                  : side === "left" ? [min[0] - away - width, anchor[1] - height / 2 + shift]
                    : [max[0] + away, anchor[1] - height / 2 + shift];
              found.push(candidate(atMm, anchor));
            }
          }
        }
      } else if (feature?.round !== undefined) {
        const callout = calloutOf(feature.round);
        const spot = roundOn(feature.round);
        if (callout !== undefined) {
          const used = hungBelow.get(callout) ?? 0;
          hungBelow.set(callout, used + height + 1);
          found.push(candidate([callout.textAtMm[0], callout.textAtMm[1] - 2.5 - used - height]));
        }
        if (spot !== undefined) {
          const { min, max } = spot.view.placement.boundsMm;
          const leader: Vec2 = [spot.centre[0] + spot.radius * 0.707, spot.centre[1] - spot.radius * 0.707];
          for (const away of [12, 22, 34]) {
            for (const shift of [3, -width - 3, width / 2, -width * 1.5]) {
              const x = spot.centre[0] + spot.radius + shift;
              found.push(candidate([x, min[1] - away - height], leader));
              found.push(candidate([x, max[1] + away], [leader[0], spot.centre[1] + spot.radius * 0.707]));
            }
          }
        }
      }
      if (found.length === 0) missing(frame.featureId, what);
      else settle(what, found);
    };
    const placeDatum = (datum: ProductionDrawing["datums"][number]): void => {
      const what = `Datum ${datum.label}`;
      const feature = resolveFeature(resolved, datum.featureId);
      // The box is the third primitive of the symbol; the triangle and leader are meant to touch what they name.
      const candidate = (on: Vec2, direction: DatumDirection, leaderMm?: number): { readonly box: SheetBox; readonly primitives: readonly SheetPrimitive[] } => {
        const primitives = datumFeaturePrimitives(datum.label, on, direction, leaderMm === undefined ? {} : { leaderMm });
        return { box: grown(primitiveBounds([primitives[2]!])!, 0.4), primitives };
      };
      const found: { readonly box: SheetBox; readonly primitives: readonly SheetPrimitive[] }[] = [];
      if (feature?.direction !== undefined && feature.facePointsMm !== undefined) {
        const points = feature.facePointsMm;
        for (const leaderMm of [6, 12, 20]) {
          for (const { view, side } of edgeOn(feature.direction)) {
            for (const fraction of [0.8, 0.2, 0.65, 0.35, 0.5]) found.push(candidate(alongEdge(view, side, points, fraction), side, leaderMm));
          }
        }
      } else if (feature?.round !== undefined) {
        const callout = calloutOf(feature.round);
        const spot = roundOn(feature.round);
        if (callout !== undefined) {
          const used = hungBelow.get(callout) ?? 0;
          hungBelow.set(callout, used + 17);
          found.push(candidate([callout.textAtMm[0] + 4, callout.textAtMm[1] - 2.5 - used], "down", 4));
        }
        if (spot !== undefined) {
          const { min, max } = spot.view.placement.boundsMm;
          const [cx, cy] = spot.centre;
          const r = spot.radius;
          for (const extra of [0, 12, 24]) {
            found.push(candidate([cx, cy - r], "down", cy - r - min[1] + 12 + extra));
            found.push(candidate([cx - r, cy], "left", cx - r - min[0] + 8 + extra));
            found.push(candidate([cx, cy + r], "up", max[1] - cy - r + 8 + extra));
            found.push(candidate([cx + r, cy], "right", max[0] - cx - r + 8 + extra));
          }
        }
      }
      if (found.length === 0) missing(datum.featureId, what);
      else settle(what, found);
    };
    // What hangs under a hole's callout is placed first, since it has one natural place; face symbols have many. Among
    // each, frames go before datums, which are small and find room more easily.
    const onHole = (featureId: string): boolean => !featureId.startsWith("face:");
    for (const frame of drawing.frames) if (onHole(frame.featureId)) placeFrame(frame);
    for (const datum of drawing.datums) if (onHole(datum.featureId)) placeDatum(datum);
    for (const frame of drawing.frames) if (!onHole(frame.featureId)) placeFrame(frame);
    for (const datum of drawing.datums) if (!onHole(datum.featureId)) placeDatum(datum);
  }

  // Balloons on the pictorial (or base) view, one per parts-list item, each set out from its part.
  if (rows !== undefined && rows.rows.length > 0 && meshes.length > 0) {
    const view = balloonViewId === "view:pictorial" ? pictorial : projected[0];
    const spot = view === undefined ? undefined : placed(view)[0];
    if (spot !== undefined) {
      const explode = balloonViewId === "view:pictorial" ? project.assembly.explodeMm : 0;
      const { min, max } = spot.placement.boundsMm;
      const middle: Vec2 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
      const balloons: Balloon[] = [];
      for (const row of rows.rows) {
        const component = source.components.find((candidate) => candidate.id === row.instanceIds[0]);
        const itemNumber = component === undefined ? undefined : itemNumberOf(rows.rows, component.id);
        if (component === undefined || itemNumber === undefined) continue;
        const target = project3(spot, centreOf(boundsOf([{ id: component.id, ...componentMeshMm(component, explode) }])));
        const towards = Math.atan2(target[1] - middle[1], target[0] - middle[0]);
        const found: Vec2[] = [];
        for (const away of [9, 18, 30, 45]) {
          for (let turn = 0; turn <= 16; turn += 1) {
            const angle = towards + (turn % 2 === 0 ? turn / 2 : -(turn + 1) / 2) * (Math.PI / 8);
            const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
            // Where a ray from the middle of the view leaves its rectangle.
            const exit = Math.min((max[0] - min[0]) / 2 / Math.max(1e-9, Math.abs(dx)), (max[1] - min[1]) / 2 / Math.max(1e-9, Math.abs(dy)));
            found.push([middle[0] + dx * (exit + away), middle[1] + dy * (exit + away)]);
          }
        }
        const free = found.find((centreMm) => space.isFree(grown({ min: centreMm, max: centreMm }, 4.5)));
        if (free === undefined) notes.push(`Balloon ${itemNumber} overlaps other content on the sheet. Use a larger sheet or a smaller scale.`);
        const centreMm = free ?? found[0]!;
        space.block(grown({ min: centreMm, max: centreMm }, 4.5));
        balloons.push({ itemNumber, instanceId: component.id, centreMm, leaderToMm: target, diameterMm: 7, shape: "circle" });
      }
      for (const balloon of uncrossed(balloons)) annotations.push(...balloonPrimitives(balloon));
    }
  }

  const sheetCount = 1 + listPages.length;
  const numbered = sheetSpec(project, drawing, unit, title, drawingNumber, scale, 1, sheetCount);
  const sheetOne = sheetCount === 1 ? first : buildSheet(numbered, contents, [], arrange);
  const sheets: SheetResult[] = [{ ...sheetOne, primitives: [...sheetOne.primitives, ...annotations, ...listOnFirst] }];
  listPages.forEach((page, index) => {
    const { notes: _general, ...plain } = sheetSpec(project, drawing, unit, title, drawingNumber, scale, index + 2, sheetCount);
    sheets.push(buildSheet(plain, [], page));
  });

  return {
    sheets,
    views: first.placements.flatMap((placement) => {
      const content = contents.find((candidate) => candidate.id === placement.id);
      return content === undefined ? [] : [{ id: content.id, label: content.label, kind: content.kind, originMm: placement.originMm, scale, boundsMm: placement.boundsMm }];
    }),
    scale,
    notes: [...new Set(notes)],
    features: options,
    auxiliaryFaces: auxiliaryFaces(faces),
    dimensions,
    callouts,
    partsList: rows?.rows ?? [],
    sourceName: source.name,
    unit,
    title,
    drawingNumber,
    empty: meshes.length === 0
  };
}

/** A click on sheet 1, in sheet millimetres, as a position on a view in that view's own millimetres. */
export function viewPositionAt(view: Pick<DrawingViewInfo, "originMm" | "scale">, sheetPointMm: Vec2): Vec2 {
  return [Number(((sheetPointMm[0] - view.originMm[0]) / view.scale).toFixed(2)), Number(((sheetPointMm[1] - view.originMm[1]) / view.scale).toFixed(2))];
}

export function drawingSheetSvg(built: BuiltDrawing, sheetIndex: number): string {
  const sheet = built.sheets[sheetIndex] ?? built.sheets[0]!;
  return sheetToSvg(sheet, { title: `${built.title} sheet ${sheetIndex + 1} of ${built.sheets.length}`, background: "#ffffff" });
}

export function drawingPdfText(built: BuiltDrawing): string {
  return drawingToPdf(built.sheets, { title: built.title, author: "PS3D CAD Studio" });
}

export function drawingDxfFiles(built: BuiltDrawing): readonly { readonly fileName: string; readonly text: string }[] {
  return drawingToDxfSheets(built.sheets, built.drawingNumber);
}

/** One thing the Draw list offers. */
export interface DrawingSourceOption {
  readonly value: string;
  readonly label: string;
}

/** The value of the Draw list for the built-in plate sheet, which is drawn by the plate generator, not from meshes. */
export const PLATE_SHEET_VALUE = "plate";

export function drawingSourceValue(source: DrawingSource): string {
  return source.kind === "body" ? `body:${source.bodyId}` : source.kind;
}

export function drawingSourceFromValue(value: string): DrawingSource {
  if (value === "assembly") return { kind: "assembly" };
  return value.startsWith("body:") ? { kind: "body", bodyId: value.slice("body:".length) } : { kind: "part" };
}

/** Everything the open project can be drawn from. `plateChosen` keeps the plate sheet listed while it is the one shown. */
export function drawingSourceOptions(project: Pick<WorkbenchProject, "part" | "assembly">, plateChosen: boolean): readonly DrawingSourceOption[] {
  const bodies = [...(project.part.previewBodies ?? []), ...(project.part.generalBodies ?? [])];
  return [
    ...(plateChosen || project.part.templateVisible !== false ? [{ value: PLATE_SHEET_VALUE, label: "Built-in plate sheet (centred bore)" }] : []),
    { value: "part", label: "The part (all visible bodies)" },
    ...bodies.map((body) => ({ value: `body:${body.id}`, label: `Body: ${body.name}` })),
    ...(project.assembly.components.some((component) => component.visible) ? [{ value: "assembly", label: `Assembly: ${project.assembly.name} (parts list and balloons)` }] : [])
  ];
}

/**
 * A click on the shown sheet as sheet millimetres. The picture is scaled to fit its box and centred, as an SVG with a
 * viewBox is, and the sheet measures up from its lower left corner while the screen measures down.
 */
export function sheetPointFromClient(box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }, clientX: number, clientY: number, sheetWidthMm: number, sheetHeightMm: number): Vec2 {
  const scale = Math.min(box.width / sheetWidthMm, box.height / sheetHeightMm) || 1;
  const left = box.left + (box.width - sheetWidthMm * scale) / 2;
  const top = box.top + (box.height - sheetHeightMm * scale) / 2;
  return [(clientX - left) / scale, sheetHeightMm - (clientY - top) / scale];
}

export type DrawingExportKind = "svg" | "pdf" | "dxf";

export interface DrawingExportFile {
  /** What the file name adds to the project's name, without the extension. */
  readonly suffix: string;
  readonly extension: "svg" | "pdf" | "dxf";
  readonly text: string;
  readonly mime: string;
}

/** The files an export writes: the shown sheet as SVG, every sheet as one PDF, or one DXF per sheet. */
export function drawingExportFiles(built: BuiltDrawing, kind: DrawingExportKind, sheetIndex: number): readonly DrawingExportFile[] {
  if (kind === "svg") {
    const index = Math.min(Math.max(sheetIndex, 0), built.sheets.length - 1);
    return [{ suffix: `drawing-sheet-${index + 1}`, extension: "svg", text: drawingSheetSvg(built, index), mime: "image/svg+xml" }];
  }
  if (kind === "pdf") return [{ suffix: "drawing", extension: "pdf", text: drawingPdfText(built), mime: "application/pdf" }];
  return drawingDxfFiles(built).map((file, index) => ({ suffix: `drawing-sheet-${index + 1}`, extension: "dxf" as const, text: file.text, mime: "application/dxf" }));
}
