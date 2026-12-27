import type { Vec2, Vec3 } from "../../workbench-core/src/index.js";
import { hiddenLineRemoval, segmentBounds, type HlrMesh, type HlrOptions, type HlrSegment } from "./hlr.js";
import { hatchLoops, hideBehindCut, sectionCut, type HatchOptions, type SectionDefinition } from "./section.js";
import { brokenView, breakLines, detailView, type BreakDefinition, type DetailDefinition } from "./view-ops.js";
import {
  auxiliaryFrame,
  dot3,
  projectPoint,
  unit3,
  frameForSide,
  placementForSide,
  type OrthographicSide,
  type PictorialSide,
  type ProjectionStandard,
  type ViewFrame
} from "./view-frame.js";
import {
  buildSheet,
  cuttingPlanePrimitives,
  detailCirclePrimitives,
  scaleText,
  type DrawingViewContent,
  type SheetResult,
  type SheetSpec
} from "./sheet.js";
import type { SheetPrimitive } from "./sheet-geometry.js";
import { partsListPrimitives } from "./annotations.js";
import { partsListTable, type PartsListRow, type TableOptions } from "./bom.js";

/**
 * Putting a production drawing together: views from meshes, sections and details from those views, and sheets from the
 * views.
 *
 * The orthographic set is built around a parent view, and each other side states which side of the parent it belongs on
 * through `placementForSide`, so switching between first and third angle moves every view at once and never changes what
 * any of them shows. Section, detail, auxiliary and broken views are not projected from the parent's position, so they are
 * left free and the sheet arrangement stacks them beside the set.
 *
 * Sheets are explicit: the caller says which views go on which sheet, and this file numbers them and fills in "sheet n of
 * m". A parts list that is too long for its sheet is carried on to a continuation sheet rather than being cut short,
 * because a parts list that stops without saying so is how a part gets left out of an order.
 */

export interface OrthographicSetOptions {
  readonly standard: ProjectionStandard;
  /** The view the set is projected from. Default "front". */
  readonly parentSide?: OrthographicSide;
  /** Drawing scale for every view in the set. Default 1. */
  readonly scale?: number;
  /** Where the views look at: normally the centre of the model. Default the model origin. */
  readonly aboutMm?: Vec3;
  readonly hlr?: HlrOptions;
  /** Add a pictorial view, placed free of the projected set. */
  readonly pictorial?: PictorialSide;
  /** Draw hidden lines in the orthographic views. Default true. */
  readonly showHidden?: boolean;
}

export interface OrthographicSetResult {
  readonly views: readonly DrawingViewContent[];
  /** The view frame each view was projected through, so a section or a detail can be taken from the same place. */
  readonly frames: Readonly<Record<string, ViewFrame>>;
  readonly notes: readonly string[];
}

const SIDE_LABELS: Readonly<Record<OrthographicSide, string>> = {
  front: "FRONT",
  rear: "REAR",
  top: "TOP",
  bottom: "BOTTOM",
  left: "LEFT",
  right: "RIGHT"
};

/** The orthographic views of a part or an assembly, laid out to the projection standard. */
export function orthographicSet(meshes: readonly HlrMesh[], sides: readonly OrthographicSide[], options: OrthographicSetOptions): OrthographicSetResult {
  const parentSide = options.parentSide ?? "front";
  const scale = options.scale !== undefined && options.scale > 0 ? options.scale : 1;
  const about = options.aboutMm ?? [0, 0, 0];
  const views: DrawingViewContent[] = [];
  const frames: Record<string, ViewFrame> = {};
  const notes: string[] = [];
  const ordered = [parentSide, ...sides.filter((side) => side !== parentSide)];
  for (const side of ordered) {
    const frame = frameForSide(side, about);
    const result = hiddenLineRemoval(meshes, frame, options.hlr ?? {});
    notes.push(...result.notes.map((note) => `${SIDE_LABELS[side]} view: ${note}`));
    const id = `view:${side}`;
    frames[id] = frame;
    const isParent = side === parentSide;
    views.push({
      id,
      label: `${SIDE_LABELS[side]} VIEW`,
      kind: isParent ? "base" : "projected",
      segments: result.segments,
      scale,
      ...(isParent ? {} : { parentId: `view:${parentSide}`, placement: placementForSide(side, options.standard) }),
      ...(options.showHidden === false ? { showHidden: false } : {})
    });
  }
  if (options.pictorial !== undefined) {
    const frame = frameForSide(options.pictorial, about);
    const result = hiddenLineRemoval(meshes, frame, { ...(options.hlr ?? {}), includeHidden: false });
    notes.push(...result.notes.map((note) => `Pictorial view: ${note}`));
    frames["view:pictorial"] = frame;
    views.push({
      id: "view:pictorial",
      label: "ISOMETRIC VIEW",
      kind: "pictorial",
      segments: result.segments,
      scale,
      showHidden: false
    });
  }
  return { views, frames, notes };
}

export interface SectionViewRequest {
  readonly definition: SectionDefinition;
  /** The view whose cutting-plane line marks this section. */
  readonly parentViewId: string;
  /** The frame the section view itself is seen through; usually the frame looking along the cut normal. */
  readonly frame: ViewFrame;
  readonly scale?: number;
  readonly hatch?: HatchOptions;
  readonly hlr?: HlrOptions;
}

export interface SectionViewResult {
  readonly view: DrawingViewContent;
  /** The area of the cut face, which a reviewer can check against the model. */
  readonly cutAreaMm2: number;
  readonly notes: readonly string[];
}

/** A section view: the material behind the cut, projected, with the cut face outlined and hatched. */
export function sectionViewContent(meshes: readonly HlrMesh[], request: SectionViewRequest): SectionViewResult {
  const cut = sectionCut(meshes, request.frame, request.definition);
  const projection = hiddenLineRemoval(cut.meshes, request.frame, request.hlr ?? {});
  const hatch = hatchLoops(cut.loops, request.hatch ?? {});
  const scale = request.scale !== undefined && request.scale > 0 ? request.scale : 1;
  return {
    view: {
      id: `view:section-${request.definition.label.toLowerCase()}`,
      label: `SECTION ${request.definition.label.toUpperCase()}`,
      kind: "section",
      // Only a frame that looks straight at the cut sees the face as one depth; others keep every line.
      segments: Math.abs(dot3(unit3(request.definition.plane.normalMm) ?? [0, 0, 0], request.frame.towardViewer)) > 0.999
        ? hideBehindCut(projection.segments, cut.loops, projectPoint(request.frame, request.definition.plane.pointMm).depth)
        : projection.segments,
      cutLoops: cut.loops,
      hatch,
      scale
    },
    cutAreaMm2: cut.areaMm2,
    notes: [...cut.notes, ...projection.notes.map((note) => `Section ${request.definition.label}: ${note}`)]
  };
}

export interface DetailViewRequest {
  readonly definition: DetailDefinition;
  readonly parentViewId: string;
  /** The parent view's segments, in the parent's own coordinates. */
  readonly parentSegments: readonly HlrSegment[];
  /** The scale the parent view is drawn at, so the detail's own scale can be stated against the sheet. */
  readonly parentScale: number;
}

export interface DetailViewResult {
  readonly view: DrawingViewContent;
  /** Primitives to add to the parent view: the circle round the detail and its letter. */
  readonly parentAnnotations: readonly SheetPrimitive[];
  readonly notes: readonly string[];
}

/** A detail view: a circled part of a parent view, enlarged, with the circle drawn back onto the parent. */
export function detailViewContent(request: DetailViewRequest): DetailViewResult {
  const detail = detailView(request.parentSegments, request.definition);
  const scale = request.parentScale * request.definition.enlargement;
  return {
    view: {
      id: `view:detail-${request.definition.label.toLowerCase()}`,
      label: `DETAIL ${request.definition.label.toUpperCase()} (${scaleText(scale)})`,
      kind: "detail",
      segments: detail.segments,
      // The circle round the detail is drawn at the enlarged size, the same as the lines inside it.
      detailCircleRadiusMm: detail.radiusMm,
      scale: request.parentScale
    },
    parentAnnotations: detailCirclePrimitives(request.definition.label.toUpperCase(), request.definition.centreMm, request.definition.radiusMm),
    notes: detail.notes
  };
}

export interface AuxiliaryViewRequest {
  readonly label: string;
  readonly faceNormalMm: Vec3;
  readonly aboutMm?: Vec3;
  readonly upHintMm?: Vec3;
  readonly scale?: number;
  readonly hlr?: HlrOptions;
}

/** An auxiliary view, taken normal to a face so that face appears in true shape. */
export function auxiliaryViewContent(meshes: readonly HlrMesh[], request: AuxiliaryViewRequest): { readonly view: DrawingViewContent; readonly frame: ViewFrame; readonly notes: readonly string[] } {
  const frame = request.upHintMm === undefined
    ? auxiliaryFrame(request.faceNormalMm, request.aboutMm ?? [0, 0, 0])
    : auxiliaryFrame(request.faceNormalMm, request.aboutMm ?? [0, 0, 0], request.upHintMm);
  const projection = hiddenLineRemoval(meshes, frame, request.hlr ?? {});
  return {
    view: {
      id: `view:auxiliary-${request.label.toLowerCase()}`,
      label: `VIEW ${request.label.toUpperCase()} (TRUE SHAPE)`,
      kind: "auxiliary",
      segments: projection.segments,
      scale: request.scale !== undefined && request.scale > 0 ? request.scale : 1
    },
    frame,
    notes: projection.notes.map((note) => `Auxiliary view ${request.label}: ${note}`)
  };
}

/** A broken view of an existing view: a length taken out of the middle, with the break lines drawn. */
export function brokenViewContent(view: DrawingViewContent, definition: BreakDefinition, options: { readonly amplitudeMm?: number } = {}): { readonly view: DrawingViewContent; readonly notes: readonly string[] } {
  const broken = brokenView(view.segments, definition);
  const bounds = segmentBounds(broken.segments);
  const acrossMin = bounds === undefined ? -10 : (definition.axis === "horizontal" ? bounds.min[1] : bounds.min[0]);
  const acrossMax = bounds === undefined ? 10 : (definition.axis === "horizontal" ? bounds.max[1] : bounds.max[0]);
  const margin = Math.max(2, (acrossMax - acrossMin) * 0.08);
  return {
    view: {
      ...view,
      id: `${view.id}-broken`,
      kind: "broken",
      segments: broken.segments,
      breakLines: breakLines(broken.breakAtMm, definition.axis, acrossMin - margin, acrossMax + margin, options.amplitudeMm ?? 1.5),
      label: `${view.label} (BREAK ${Math.round(broken.removedMm)} mm REMOVED)`
    },
    notes: broken.notes
  };
}

/**
 * The cutting-plane line for a section, placed on its parent view in the parent's own coordinates. `alongMm` are the two
 * ends of the line and `towardMm` is the direction the section is looked at, both in the parent view's coordinates.
 */
export function cuttingPlaneOnParent(label: string, alongMm: readonly [Vec2, Vec2], towardMm: Vec2): readonly SheetPrimitive[] {
  return cuttingPlanePrimitives(label.toUpperCase(), alongMm[0], alongMm[1], towardMm);
}

// ---------------------------------------------------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------------------------------------------------

export interface DrawingSheetContent {
  readonly views: readonly DrawingViewContent[];
  /** Primitives in sheet coordinates: a parts list, a note block, a legend. */
  readonly annotations?: readonly SheetPrimitive[];
  /** Replaces the general notes of the drawing on this sheet only. */
  readonly notes?: readonly string[];
}

export interface DrawingResult {
  readonly sheets: readonly SheetResult[];
  readonly notes: readonly string[];
}

/** Builds every sheet of a drawing, numbering them and filling in "sheet n of m". */
export function buildDrawing(spec: Omit<SheetSpec, "sheetNumber" | "sheetCount">, sheets: readonly DrawingSheetContent[]): DrawingResult {
  const pages = sheets.length === 0 ? [{ views: [] }] : sheets;
  const notes: string[] = [];
  const built = pages.map((page, index) => {
    const sheetSpec: SheetSpec = {
      ...spec,
      sheetNumber: index + 1,
      sheetCount: pages.length,
      ...(page.notes === undefined ? {} : { notes: page.notes })
    };
    const result = buildSheet(sheetSpec, page.views, page.annotations ?? []);
    notes.push(...result.notes.map((note) => `Sheet ${index + 1}: ${note}`));
    return result;
  });
  return { sheets: built, notes };
}

export interface PartsListSheetOptions extends TableOptions {
  /** Where the table's lower-left corner goes on the sheet. */
  readonly atMm: Vec2;
  readonly title?: string;
}

/**
 * A parts list as sheet annotations, carried on to further pages when it does not fit.
 *
 * Returns one entry per page of the list: the first belongs on the sheet the assembly views are on, and each one after it
 * on a continuation sheet. Continuation pages repeat the header row, so a page on its own still reads.
 */
export function partsListPages(rows: readonly PartsListRow[], options: PartsListSheetOptions): readonly (readonly SheetPrimitive[])[] {
  const pages: SheetPrimitive[][] = [];
  let remaining = rows;
  let guard = 0;
  while (remaining.length > 0 && guard < 64) {
    guard += 1;
    const table = partsListTable(remaining, options);
    const shown = remaining.length - table.overflow.length;
    if (shown <= 0) break;
    const title = pages.length === 0 ? options.title : `${options.title ?? "PARTS LIST"} (CONTINUED)`;
    pages.push([...partsListPrimitives(table, options.atMm, title === undefined ? {} : { title })]);
    remaining = table.overflow;
  }
  if (pages.length === 0) pages.push([]);
  return pages;
}
