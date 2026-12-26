import { textBoldMm, textLetterSpacing, textLineHeight, type SketchEntity, type SketchTextEntity, type Vec2 } from "../../workbench-core/src/index.js";
import { arcCircle, sampleArc } from "./curve-sampling.js";
import { BLOCK_CAP_HEIGHT, BLOCK_GAP, BLOCK_SPACE_ADVANCE, blockBoxGlyph, blockGlyph, type BlockLoop, type BlockSegment } from "./text-font-block.js";
import { GLYPH_CAP_HEIGHT, GLYPH_GAP, SPACE_ADVANCE, glyphOf, parseStrokes } from "./stroke-text.js";

/**
 * Layout of an editable text entity: the string, font and settings become paths in sketch millimetres. Everything is
 * deterministic (no kerning, one advance per glyph) and derived from the entity alone, so the same entity always lays out the same
 * way and the letterforms never need to be stored. Both fonts share the layout; only the glyph data differs.
 *
 *  - stroke font: each stroke is an open path (closed when it ends where it started, as an O does); with a bold weight each stroke
 *    becomes a closed outline of that thickness.
 *  - block font: each glyph is made of closed outlines; an outline inside another is a hole (A, B, D, O, P, Q, R, 0, 4, 6, 8, 9 ...).
 */

export type TextSegment = BlockSegment;

/** A chain of segments that join end to end, in sketch millimetres. */
export interface TextPath {
  readonly segments: readonly TextSegment[];
  readonly closed: boolean;
}

/** The settings a layout needs: a text entity, or the fields of one being edited. */
export type TextLayoutInput = Pick<SketchTextEntity, "text" | "position" | "heightMm" | "rotationDeg" | "font" | "align"> & Partial<Pick<SketchTextEntity, "letterSpacing" | "lineHeight" | "boldMm">>;

export interface TextLayout {
  readonly paths: readonly TextPath[];
  /** Distinct characters the font has no letterform for; each was drawn as a box. */
  readonly unknown: readonly string[];
  readonly lineCount: number;
  /** Advance width of each line in millimetres (the pen travel without the trailing gap). */
  readonly lineWidthsMm: readonly number[];
  /** The corners of the text box (advance width by line height) in sketch millimetres, counter-clockwise from the lower left. */
  readonly box: readonly [Vec2, Vec2, Vec2, Vec2];
  /** The extents of the drawn ink; absent when nothing is drawn. */
  readonly extents: { readonly min: Vec2; readonly max: Vec2 } | undefined;
}

interface UnitPath { readonly segments: readonly TextSegment[]; readonly closed: boolean }
interface UnitGlyph { readonly advance: number; readonly paths: readonly UnitPath[]; readonly known: boolean }

interface Metrics { readonly cap: number; readonly gap: number; readonly space: number }
const METRICS: Readonly<Record<SketchTextEntity["font"], Metrics>> = {
  stroke: { cap: GLYPH_CAP_HEIGHT, gap: GLYPH_GAP, space: SPACE_ADVANCE },
  block: { cap: BLOCK_CAP_HEIGHT, gap: BLOCK_GAP, space: BLOCK_SPACE_ADVANCE }
};

const same = (a: Vec2, b: Vec2): boolean => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
const turnOf = (a: Vec2, b: Vec2, c: Vec2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// ---------------------------------------------------------------------------------------------------------------------
// Glyphs in font units
// ---------------------------------------------------------------------------------------------------------------------

const STROKE_CACHE = new Map<string, UnitGlyph>();
const BLOCK_CACHE = new Map<string, UnitGlyph>();

const STROKE_BOX = "M0,0 L4,0 L4,6 L0,6 L0,0";

function strokeUnitGlyph(character: string): UnitGlyph {
  const cached = STROKE_CACHE.get(character);
  if (cached !== undefined) return cached;
  const glyph = character === " " ? undefined : glyphOf(character);
  const known = character === " " || glyph !== undefined;
  const width = character === " " ? SPACE_ADVANCE : glyph?.width ?? 4;
  const strokes = character === " " ? [] : parseStrokes(glyph?.strokes ?? STROKE_BOX);
  const paths: UnitPath[] = [];
  for (const stroke of strokes) {
    const segments: TextSegment[] = [];
    let current = stroke.from;
    for (const step of stroke.steps) {
      if (step.kind === "arc") {
        if (Math.abs(turnOf(current, step.through, step.to)) >= 1e-3) segments.push({ kind: "arc", start: current, mid: step.through, end: step.to });
        else if (!same(current, step.to)) segments.push({ kind: "line", a: current, b: step.to });
      } else if (!same(current, step.to)) segments.push({ kind: "line", a: current, b: step.to });
      current = step.to;
    }
    if (segments.length > 0) paths.push({ segments, closed: segments.length >= 2 && same(stroke.from, current) });
  }
  const result: UnitGlyph = { advance: width, paths, known };
  STROKE_CACHE.set(character, result);
  return result;
}

function blockUnitGlyph(character: string): UnitGlyph {
  const cached = BLOCK_CACHE.get(character);
  if (cached !== undefined) return cached;
  const glyph = character === " " ? undefined : blockGlyph(character);
  const known = character === " " || glyph !== undefined;
  const source = character === " " ? undefined : glyph ?? blockBoxGlyph();
  const result: UnitGlyph = { advance: character === " " ? BLOCK_SPACE_ADVANCE : source!.width, paths: (source?.loops ?? []).map((loop: BlockLoop): UnitPath => ({ segments: loop, closed: true })), known };
  BLOCK_CACHE.set(character, result);
  return result;
}

/** Characters of `text` the font has no letterform for (each is drawn as a box). Line breaks are not characters of a line. */
export function unsupportedTextCharacters(text: string, font: SketchTextEntity["font"]): readonly string[] {
  const missing = new Set<string>();
  for (const character of text) {
    if (character === "\n" || character === " ") continue;
    const known = font === "stroke" ? glyphOf(character) !== undefined : blockGlyph(character) !== undefined;
    if (!known) missing.add(character);
  }
  return [...missing];
}

// ---------------------------------------------------------------------------------------------------------------------
// Bold strokes: a stroke path becomes a closed outline of the stroke offset on both sides
// ---------------------------------------------------------------------------------------------------------------------

function samplePath(path: TextPath, toleranceMm: number): Vec2[] {
  const points: Vec2[] = [];
  for (const segment of path.segments) {
    const piece = segment.kind === "line" ? [segment.a, segment.b] : sampleArc(segment.start, segment.mid, segment.end, toleranceMm);
    for (let index = points.length === 0 ? 0 : 1; index < piece.length; index += 1) points.push(piece[index]!);
  }
  if (path.closed && points.length > 1 && same(points[0]!, points[points.length - 1]!)) points.pop();
  return points;
}

const rotate = (v: Vec2, angle: number): Vec2 => [v[0] * Math.cos(angle) - v[1] * Math.sin(angle), v[0] * Math.sin(angle) + v[1] * Math.cos(angle)];
const direction = (a: Vec2, b: Vec2): Vec2 => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return l < 1e-12 ? [1, 0] : [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
const leftNormal = (d: Vec2): Vec2 => [-d[1], d[0]];

/** One side of a polyline offset by `half` (left of the travel direction when `side` is 1, right when -1), joined by mitres on the inside of a turn and arcs on the outside. */
function offsetSide(points: readonly Vec2[], closed: boolean, half: number, side: 1 | -1): Vec2[] {
  const count = points.length;
  const result: Vec2[] = [];
  const pieces = closed ? count : count - 1;
  const directionOf = (index: number): Vec2 => direction(points[index % count]!, points[(index + 1) % count]!);
  for (let index = 0; index < count; index += 1) {
    const here = points[index]!;
    const hasIn = closed || index > 0;
    const hasOut = closed || index < pieces;
    const dIn = hasIn ? directionOf((index + count - 1) % count) : undefined;
    const dOut = hasOut ? directionOf(index) : undefined;
    const nIn = dIn === undefined ? undefined : ([side * leftNormal(dIn)[0], side * leftNormal(dIn)[1]] as Vec2);
    const nOut = dOut === undefined ? undefined : ([side * leftNormal(dOut)[0], side * leftNormal(dOut)[1]] as Vec2);
    if (nIn === undefined || nOut === undefined) {
      const n = (nIn ?? nOut)!;
      result.push([here[0] + n[0] * half, here[1] + n[1] * half]);
      continue;
    }
    const cross = dIn![0] * dOut![1] - dIn![1] * dOut![0];
    const dot = nIn[0] * nOut[0] + nIn[1] * nOut[1];
    // The side is the inside of the turn when the path turns toward it.
    const inside = side * cross > 0;
    if (Math.abs(cross) < 1e-9 && dot > 0) { result.push([here[0] + nIn[0] * half, here[1] + nIn[1] * half]); continue; }
    if (inside) {
      const scale = half / Math.max(1 + dot, 1e-3);
      result.push([here[0] + (nIn[0] + nOut[0]) * scale, here[1] + (nIn[1] + nOut[1]) * scale]);
    } else {
      const angle = Math.atan2(nIn[0] * nOut[1] - nIn[1] * nOut[0], dot);
      const steps = Math.max(1, Math.ceil(Math.abs(angle) / (Math.PI / 6)));
      for (let step = 0; step <= steps; step += 1) {
        const n = rotate(nIn, (angle * step) / steps);
        result.push([here[0] + n[0] * half, here[1] + n[1] * half]);
      }
    }
  }
  return result;
}

function capPoints(center: Vec2, from: Vec2, toward: Vec2, half: number): Vec2[] {
  // A half circle from the normal `from`, through the direction `toward`, to the opposite normal.
  const points: Vec2[] = [];
  const steps = 6;
  for (let step = 1; step < steps; step += 1) {
    const theta = (Math.PI * step) / steps;
    points.push([center[0] + half * (Math.cos(theta) * from[0] + Math.sin(theta) * toward[0]), center[1] + half * (Math.cos(theta) * from[1] + Math.sin(theta) * toward[1])]);
  }
  return points;
}

function polygonPath(points: readonly Vec2[]): TextPath {
  const segments: TextSegment[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-6) segments.push({ kind: "line", a, b });
  }
  return { segments, closed: true };
}

function polygonArea(points: readonly Vec2[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

/** The outline(s) of a stroke path thickened by `half` on each side: one loop for an open stroke, two (outer and inner) for a closed one. */
function thicken(path: TextPath, half: number, toleranceMm: number): TextPath[] {
  const points = samplePath(path, toleranceMm);
  if (points.length < 2) return [];
  if (path.closed && points.length >= 3) {
    const left = offsetSide(points, true, half, 1);
    const right = offsetSide(points, true, half, -1);
    const loops = [left, right].sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
    const outer = polygonArea(loops[0]!) > 0 ? loops[0]! : [...loops[0]!].reverse();
    const inner = polygonArea(loops[1]!) < 0 ? loops[1]! : [...loops[1]!].reverse();
    return [polygonPath(outer), polygonPath(inner)];
  }
  const last = points.length - 1;
  const startDirection = direction(points[0]!, points[1]!);
  const endDirection = direction(points[last - 1]!, points[last]!);
  const outline: Vec2[] = [
    ...offsetSide(points, false, half, 1),
    ...capPoints(points[last]!, leftNormal(endDirection), endDirection, half),
    ...offsetSide(points, false, half, -1).reverse(),
    ...capPoints(points[0]!, [-leftNormal(startDirection)[0], -leftNormal(startDirection)[1]], [-startDirection[0], -startDirection[1]], half)
  ];
  // An outer outline runs counter-clockwise, like the outlines of the block font, so it counts as ink and not as a hole.
  return [polygonPath(polygonArea(outline) < 0 ? outline.reverse() : outline)];
}

// ---------------------------------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------------------------------

const LAYOUTS = new WeakMap<object, TextLayout>();

function transformSegment(segment: TextSegment, map: (point: Vec2) => Vec2): TextSegment {
  return segment.kind === "line"
    ? { kind: "line", a: map(segment.a), b: map(segment.b) }
    : { kind: "arc", start: map(segment.start), mid: map(segment.mid), end: map(segment.end) };
}

function extentsOf(paths: readonly TextPath[]): TextLayout["extents"] {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  const take = (point: Vec2): void => { if (point[0] < minX) minX = point[0]; if (point[0] > maxX) maxX = point[0]; if (point[1] < minY) minY = point[1]; if (point[1] > maxY) maxY = point[1]; };
  for (const path of paths) for (const segment of path.segments) {
    if (segment.kind === "line") { take(segment.a); take(segment.b); } else for (const point of sampleArc(segment.start, segment.mid, segment.end, 0.01)) take(point);
  }
  return minX === Infinity ? undefined : { min: [minX, minY], max: [maxX, maxY] };
}

/** Lays a text out. Deterministic; the result is remembered for the same entity object. */
export function layoutText(input: TextLayoutInput): TextLayout {
  const remembered = LAYOUTS.get(input);
  if (remembered !== undefined) return remembered;
  const layout = computeLayout(input);
  LAYOUTS.set(input, layout);
  return layout;
}

function computeLayout(input: TextLayoutInput): TextLayout {
  const metrics = METRICS[input.font];
  const unitMm = input.heightMm / metrics.cap;
  const gap = metrics.gap + textLetterSpacing(input) * metrics.cap;
  const pitch = textLineHeight(input) * metrics.cap;
  const radians = (input.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const world = (x: number, y: number): Vec2 => [input.position[0] + (x * cos - y * sin) * unitMm, input.position[1] + (x * sin + y * cos) * unitMm];
  const lines = input.text.split("\n");
  const glyphOfCharacter = input.font === "stroke" ? strokeUnitGlyph : blockUnitGlyph;
  const unknown = new Set<string>();
  const paths: TextPath[] = [];
  const lineWidths: number[] = [];
  let boxLeft = Infinity;
  let boxRight = -Infinity;
  let drawnLines = 0;
  lines.forEach((line, lineIndex) => {
    const characters = [...line.replace(/\s+$/u, "")];
    let pen = 0;
    const placed: { readonly glyph: UnitGlyph; readonly pen: number }[] = [];
    for (const character of characters) {
      const glyph = glyphOfCharacter(character);
      if (!glyph.known) unknown.add(character);
      placed.push({ glyph, pen });
      pen += glyph.advance + gap;
    }
    const width = characters.length === 0 ? 0 : pen - gap;
    lineWidths.push(width * unitMm);
    const shift = input.align === "center" ? -width / 2 : input.align === "right" ? -width : 0;
    if (characters.length > 0) { drawnLines += 1; boxLeft = Math.min(boxLeft, shift); boxRight = Math.max(boxRight, shift + width); }
    const baseline = -lineIndex * pitch;
    for (const { glyph, pen: at } of placed) {
      const map = (point: Vec2): Vec2 => world(point[0] + at + shift, point[1] + baseline);
      for (const path of glyph.paths) paths.push({ segments: path.segments.map((segment) => transformSegment(segment, map)), closed: path.closed });
    }
  });
  const bold = textBoldMm(input);
  const drawn: TextPath[] = bold > 0
    ? paths.flatMap((path) => thicken(path, bold, Math.max(0.002, input.heightMm * 0.002)))
    : paths;
  if (boxLeft === Infinity) { boxLeft = 0; boxRight = 0; }
  const lastBaseline = -(lines.length - 1) * pitch;
  const bottom = lastBaseline - 0.25 * metrics.cap;
  const box: TextLayout["box"] = [world(boxLeft, bottom), world(boxRight, bottom), world(boxRight, metrics.cap), world(boxLeft, metrics.cap)];
  void drawnLines;
  return { paths: drawn, unknown: [...unknown], lineCount: lines.length, lineWidthsMm: lineWidths, box, extents: extentsOf(drawn) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Curves, polylines, loops
// ---------------------------------------------------------------------------------------------------------------------

const MIN_PIECE_MM = 1e-4;

/** The ids of the curves of a text entity as profiles and exports see them: stable and derived from the entity's own id. */
export function textCurveId(textId: string, index: number): string {
  return `${textId}~${index}`;
}

function curvesOfPaths(paths: readonly TextPath[], make: (index: number) => { readonly id: string; readonly construction: boolean; readonly visible?: boolean }): SketchEntity[] {
  const entities: SketchEntity[] = [];
  for (const path of paths) {
    for (const segment of path.segments) {
      const base = make(entities.length);
      if (segment.kind === "line") {
        if (Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1]) < MIN_PIECE_MM) continue;
        entities.push({ ...base, kind: "line", start: segment.a, end: segment.b });
      } else {
        entities.push({ ...base, kind: "arc", start: segment.start, mid: segment.mid, end: segment.end });
      }
    }
  }
  return entities;
}

const CURVES = new WeakMap<object, readonly SketchEntity[]>();

/**
 * The line and arc entities a text entity is made of, with the derived ids `<text id>~<n>`. These are not stored: profile detection, export and
 * the reference layer read the text through them, so a closed letter is a profile like any drawn loop.
 */
export function textCurveEntities(entity: SketchTextEntity): readonly SketchEntity[] {
  const remembered = CURVES.get(entity);
  if (remembered !== undefined) return remembered;
  const layout = layoutText(entity);
  const curves = curvesOfPaths(layout.paths, (index) => ({ id: textCurveId(entity.id, index), construction: entity.construction, ...(entity.visible === undefined ? {} : { visible: entity.visible }) }));
  CURVES.set(entity, curves);
  return curves;
}

/** The same curves with fresh ids: what "Explode to curves" puts in the sketch in place of the text. */
export function explodeTextEntity(entity: SketchTextEntity, newId: () => string): SketchEntity[] {
  const layout = layoutText(entity);
  return curvesOfPaths(layout.paths, () => ({ id: newId(), construction: entity.construction }));
}

/** The sketch with every text entity replaced by its curves; other entities pass through. Used where geometry is read (profiles, exports). */
export function expandTextEntities(entities: readonly SketchEntity[]): readonly SketchEntity[] {
  if (!entities.some((entity) => entity.kind === "text")) return entities;
  return entities.flatMap((entity) => (entity.kind === "text" ? textCurveEntities(entity) : [entity]));
}

export interface TextPolyline {
  readonly points: readonly Vec2[];
  readonly closed: boolean;
}

/** The paths of a text as polylines (arcs sampled to `toleranceMm`); a closed path does not repeat its first point. */
export function textPolylines(entity: TextLayoutInput, toleranceMm = 0.01): readonly TextPolyline[] {
  let byTolerance = POLYLINES.get(entity);
  if (byTolerance === undefined) { byTolerance = new Map(); POLYLINES.set(entity, byTolerance); }
  const remembered = byTolerance.get(toleranceMm);
  if (remembered !== undefined) return remembered;
  const layout = layoutText(entity);
  const lines = layout.paths.map((path): TextPolyline => ({ points: samplePath(path, toleranceMm), closed: path.closed }));
  byTolerance.set(toleranceMm, lines);
  return lines;
}

const POLYLINES = new WeakMap<object, Map<number, readonly TextPolyline[]>>();

/** Whether a curve id is one of the derived curves of a text entity, and which entity it belongs to. */
export function textIdOfCurve(curveId: string): string | undefined {
  const at = curveId.lastIndexOf("~");
  return at > 0 ? curveId.slice(0, at) : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Block text: loops and areas
// ---------------------------------------------------------------------------------------------------------------------

export interface TextLoop {
  readonly path: TextPath;
  /** Signed area in square millimetres: positive for an outer outline, negative for a hole. */
  readonly areaMm2: number;
  readonly hole: boolean;
}

function segmentLoopArea(path: TextPath): number {
  let area = 0;
  for (const segment of path.segments) {
    if (segment.kind === "line") {
      area += (segment.a[0] * segment.b[1] - segment.b[0] * segment.a[1]) / 2;
    } else {
      area += (segment.start[0] * segment.end[1] - segment.end[0] * segment.start[1]) / 2;
      const circle = arcCircle(segment.start, segment.mid, segment.end);
      if (circle !== undefined) area += (circle.radiusMm ** 2 / 2) * (circle.sweep - Math.sin(circle.sweep));
    }
  }
  return area;
}

/** The closed outlines of a text with their signed areas (outer outlines positive, holes negative). Open stroke paths are not loops and are left out. */
export function textLoops(entity: TextLayoutInput): readonly TextLoop[] {
  const layout = layoutText(entity);
  return layout.paths.filter((path) => path.closed).map((path): TextLoop => {
    const areaMm2 = segmentLoopArea(path);
    return { path, areaMm2, hole: areaMm2 < 0 };
  });
}

/** The ink area of a text made of closed outlines: the sum of its loops (holes subtract). Bold strokes that cross each other (the bar of an A) count the crossing twice. */
export function textInkAreaMm2(entity: TextLayoutInput): number {
  return textLoops(entity).reduce((sum, loop) => sum + loop.areaMm2, 0);
}
