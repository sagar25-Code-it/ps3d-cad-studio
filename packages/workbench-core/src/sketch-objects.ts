import { ENVELOPE_LIMITS } from "./envelope-limits.js";
import { sampleConic } from "./conic-curve.js";
import type { SketchEntity, Vec2, WorkbenchSketch, WorkbenchSketchConstraint } from "./types.js";

/**
 * Sketch objects: structured records kept next to the ordinary curves of a sketch.
 *
 * - A text object remembers the string, font, size and layout of sketch text, and the curves it generated, so the text
 *   can be reopened and edited after it was placed.
 * - A pattern object remembers its source curves and its rectangular, circular or path layout. Its instance curves are
 *   ordinary line, arc, circle ... entities with deterministic IDs that the pattern re-generates whenever the source or
 *   the layout changes. Single instances can be suppressed.
 * - An underlay is a locked background picture (the pixels themselves are kept by the application, only the placement,
 *   scale and opacity are part of the sketch).
 *
 * This module is pure geometry and validation so the operation layer, the sketch tools and the tests share one rule set.
 */

export const SKETCH_TEXT_FONTS = ["stroke-1"] as const;
export type SketchTextFont = (typeof SKETCH_TEXT_FONTS)[number];
export type SketchTextAlign = "left" | "center" | "right";

export interface SketchTextObject {
  readonly id: string;
  /** What was typed. The font draws the curves from this. */
  readonly text: string;
  readonly font: SketchTextFont;
  /** Height of a capital letter. */
  readonly heightMm: number;
  /** Stretches the letters sideways (1 is the normal proportion). */
  readonly widthFactor: number;
  /** Multiplies the gap between letters (1 is the default). */
  readonly spacing: number;
  /** Which end of the text sits on `originMm`. */
  readonly align: SketchTextAlign;
  /** Counter-clockwise turn about `originMm`. */
  readonly rotationDeg: number;
  /** The anchor point of the text on the baseline. */
  readonly originMm: Vec2;
  /** The generated curves are construction geometry. */
  readonly construction: boolean;
  /** The generated curves, in drawing order. */
  readonly entityIds: readonly string[];
}

export type SketchPatternSpec =
  | {
      readonly kind: "rectangular";
      readonly countX: number;
      readonly countY: number;
      /** Spacing between neighbours (or the total span when `extent`), along the direction `angleDeg`. */
      readonly dxMm: number;
      readonly dyMm: number;
      /** Direction of the first axis in degrees from +X; the second axis is 90 degrees counter-clockwise from it. */
      readonly angleDeg: number;
      /** dxMm and dyMm are the total span from the first to the last instance instead of the step. */
      readonly extent: boolean;
    }
  | {
      readonly kind: "circular";
      readonly count: number;
      readonly angleDeg: number;
      readonly center: Vec2;
      /** Instances turn with the pattern (true) or keep their orientation and only travel round (false). */
      readonly rotate: boolean;
    }
  | {
      readonly kind: "path";
      readonly pathEntityId: string;
      readonly count: number;
      /** Distance along the path between neighbours when not `fit`. */
      readonly spacingMm: number;
      /** Spread the instances over the whole path (from `startMm` to the end; all the way round for a closed path). */
      readonly fit: boolean;
      readonly startMm: number;
      /** Turn each instance to follow the direction of the path. */
      readonly follow: boolean;
    };

export interface SketchPatternObject {
  readonly id: string;
  readonly spec: SketchPatternSpec;
  /** The curves that are repeated. They are the first instance and stay where they are. */
  readonly sourceIds: readonly string[];
  /** Instance numbers (1 and up; 0 is the source) that are switched off. */
  readonly suppressed: readonly number[];
}

export interface SketchUnderlay {
  readonly name: string;
  /** Names the pixels in the application's image store. */
  readonly imageId: string;
  readonly widthPx: number;
  readonly heightPx: number;
  /** Where the lower left corner of the picture sits in the sketch. */
  readonly originMm: Vec2;
  readonly mmPerPixel: number;
  readonly rotationDeg: number;
  readonly opacity: number;
  /** A locked underlay cannot be picked or dragged. */
  readonly locked: boolean;
  readonly visible: boolean;
}

export const SKETCH_PROJECTION_MODES = ["project", "intersect", "silhouette"] as const;
export type SketchProjectionMode = (typeof SKETCH_PROJECTION_MODES)[number];
export const SKETCH_PROJECTION_MAX_CURVES = 500;

/**
 * A projection: the curves that Project, Intersect or Silhouette brought into the sketch from a whole solid, kept linked to it.
 * Linked curves are held where the solid puts them (they cannot be dragged, and no relation moves them), are drawn in their own
 * colour, and are worked out again from the solid whenever the features built on the sketch are rebuilt. `entityIds` lists the
 * curves in the order the projection gives them; `null` marks one that was deleted, reshaped by hand or unlinked since, so the
 * others keep their places. Forgetting the object (removeObjectIds) breaks the link and leaves ordinary curves.
 */
export interface SketchProjectionObject {
  readonly id: string;
  readonly mode: SketchProjectionMode;
  readonly bodyId: string;
  readonly entityIds: readonly (string | null)[];
}

/** The object part of an `apply-sketch-edit`. */
export interface SketchObjectsEdit {
  /** Projections to add or replace (by ID). */
  readonly projections?: readonly SketchProjectionObject[];
  /** Text objects to add or replace (by ID). */
  readonly texts?: readonly SketchTextObject[];
  /** Pattern objects to add or replace (by ID). The instance curves are generated by the operation. */
  readonly patterns?: readonly SketchPatternObject[];
  /** Text or pattern objects to forget. The curves they made stay as ordinary geometry (a pattern's instances too). */
  readonly removeObjectIds?: readonly string[];
  /** Replaces the underlay, or removes it with null. */
  readonly underlay?: SketchUnderlay | null;
}

export const SKETCH_PATTERN_MAX_INSTANCES = 101;
export const SKETCH_TEXT_MAX_CHARACTERS = 80;
export const SKETCH_TEXT_MAX_ENTITIES = 400;

// ---------------------------------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------------------------------

const ID_PATTERN = /^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9._-]*$/u;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const stableId = (value: unknown): value is string => typeof value === "string" && value.length <= 128 && ID_PATTERN.test(value);
const finite = (value: unknown, minimum: number, maximum: number): value is number => typeof value === "number" && Number.isFinite(value) && value >= minimum && value <= maximum;
const vec2 = (value: unknown): value is Vec2 => Array.isArray(value) && value.length === 2 && value.every((coordinate) => finite(coordinate, -ENVELOPE_LIMITS.maxSketchCoordinateMm, ENVELOPE_LIMITS.maxSketchCoordinateMm));
const keysAre = (value: Record<string, unknown>, expected: readonly string[]): boolean => {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
};
const integer = (value: unknown, minimum: number, maximum: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum;
const hasControlCharacter = (text: string): boolean => /[\u0000-\u001f\u007f]/u.test(text);

export function validSketchTextObject(value: unknown): value is SketchTextObject {
  return isRecord(value)
    && keysAre(value, ["id", "text", "font", "heightMm", "widthFactor", "spacing", "align", "rotationDeg", "originMm", "construction", "entityIds"])
    && stableId(value.id) && value.id.startsWith("text:")
    && typeof value.text === "string" && value.text.trim().length >= 1 && value.text.length <= SKETCH_TEXT_MAX_CHARACTERS && !hasControlCharacter(value.text)
    && (SKETCH_TEXT_FONTS as readonly unknown[]).includes(value.font)
    && finite(value.heightMm, 0.5, 1_000) && finite(value.widthFactor, 0.2, 5) && finite(value.spacing, 0, 10)
    && (value.align === "left" || value.align === "center" || value.align === "right")
    && finite(value.rotationDeg, -360, 360) && vec2(value.originMm) && typeof value.construction === "boolean"
    && Array.isArray(value.entityIds) && value.entityIds.length >= 1 && value.entityIds.length <= SKETCH_TEXT_MAX_ENTITIES && value.entityIds.every(stableId)
    && new Set(value.entityIds).size === value.entityIds.length;
}

export function validSketchPatternSpec(value: unknown): value is SketchPatternSpec {
  if (!isRecord(value)) return false;
  if (value.kind === "rectangular") {
    return keysAre(value, ["kind", "countX", "countY", "dxMm", "dyMm", "angleDeg", "extent"])
      && integer(value.countX, 1, SKETCH_PATTERN_MAX_INSTANCES) && integer(value.countY, 1, SKETCH_PATTERN_MAX_INSTANCES)
      && (value.countX as number) * (value.countY as number) >= 2 && (value.countX as number) * (value.countY as number) <= SKETCH_PATTERN_MAX_INSTANCES
      && finite(value.dxMm, -100_000, 100_000) && finite(value.dyMm, -100_000, 100_000) && finite(value.angleDeg, -360, 360) && typeof value.extent === "boolean";
  }
  if (value.kind === "circular") {
    return keysAre(value, ["kind", "count", "angleDeg", "center", "rotate"])
      && integer(value.count, 2, SKETCH_PATTERN_MAX_INSTANCES) && finite(value.angleDeg, -360, 360) && vec2(value.center) && typeof value.rotate === "boolean";
  }
  if (value.kind === "path") {
    return keysAre(value, ["kind", "pathEntityId", "count", "spacingMm", "fit", "startMm", "follow"])
      && stableId(value.pathEntityId) && integer(value.count, 2, SKETCH_PATTERN_MAX_INSTANCES) && finite(value.spacingMm, 0, 100_000)
      && typeof value.fit === "boolean" && finite(value.startMm, 0, 100_000) && typeof value.follow === "boolean";
  }
  return false;
}

export function validSketchPatternObject(value: unknown): value is SketchPatternObject {
  return isRecord(value) && keysAre(value, ["id", "spec", "sourceIds", "suppressed"])
    && stableId(value.id) && value.id.startsWith("pattern:") && validSketchPatternSpec(value.spec)
    && Array.isArray(value.sourceIds) && value.sourceIds.length >= 1 && value.sourceIds.length <= 100 && value.sourceIds.every(stableId) && new Set(value.sourceIds).size === value.sourceIds.length
    && Array.isArray(value.suppressed) && value.suppressed.length <= SKETCH_PATTERN_MAX_INSTANCES && value.suppressed.every((index) => integer(index, 1, SKETCH_PATTERN_MAX_INSTANCES))
    && new Set(value.suppressed).size === value.suppressed.length;
}

export function validSketchUnderlay(value: unknown): value is SketchUnderlay {
  return isRecord(value) && keysAre(value, ["name", "imageId", "widthPx", "heightPx", "originMm", "mmPerPixel", "rotationDeg", "opacity", "locked", "visible"])
    && typeof value.name === "string" && value.name.length >= 1 && value.name.length <= 120 && !hasControlCharacter(value.name)
    && typeof value.imageId === "string" && /^[a-z0-9][a-z0-9-]{3,63}$/u.test(value.imageId)
    && integer(value.widthPx, 1, 16_384) && integer(value.heightPx, 1, 16_384)
    && Array.isArray(value.originMm) && value.originMm.length === 2 && value.originMm.every((part) => finite(part, -100_000, 100_000))
    && finite(value.mmPerPixel, 1e-4, 1_000) && finite(value.rotationDeg, -360, 360) && finite(value.opacity, 0.05, 1)
    && typeof value.locked === "boolean" && typeof value.visible === "boolean";
}

export function validSketchProjectionObject(value: unknown): value is SketchProjectionObject {
  if (!isRecord(value) || Object.keys(value).length !== 4 || !["id", "mode", "bodyId", "entityIds"].every((key) => Object.hasOwn(value, key))) return false;
  if (!stableId(value.id) || !stableId(value.bodyId) || !(SKETCH_PROJECTION_MODES as readonly unknown[]).includes(value.mode)) return false;
  const ids = value.entityIds;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > SKETCH_PROJECTION_MAX_CURVES || !ids.every((id) => id === null || stableId(id))) return false;
  const named = ids.filter((id): id is string => id !== null);
  return named.length >= 1 && new Set(named).size === named.length;
}

export function validSketchObjectsEdit(value: unknown): value is SketchObjectsEdit {
  if (!isRecord(value)) return false;
  const allowed = ["texts", "patterns", "removeObjectIds", "underlay", "projections"];
  if (Object.keys(value).some((key) => !allowed.includes(key))) return false;
  if (Object.hasOwn(value, "projections") && !(Array.isArray(value.projections) && value.projections.length <= 50 && value.projections.every(validSketchProjectionObject))) return false;
  if (Object.hasOwn(value, "texts") && !(Array.isArray(value.texts) && value.texts.length <= 50 && value.texts.every(validSketchTextObject))) return false;
  if (Object.hasOwn(value, "patterns") && !(Array.isArray(value.patterns) && value.patterns.length <= 50 && value.patterns.every(validSketchPatternObject))) return false;
  if (Object.hasOwn(value, "removeObjectIds") && !(Array.isArray(value.removeObjectIds) && value.removeObjectIds.length <= 100 && value.removeObjectIds.every(stableId))) return false;
  if (Object.hasOwn(value, "underlay") && value.underlay !== null && !validSketchUnderlay(value.underlay)) return false;
  return true;
}

/**
 * Whether the three optional object fields of a stored sketch are well formed and refer only to entities that exist.
 * `record` is the raw sketch; the entity IDs are those it holds.
 */
export function validSketchObjectFields(record: Record<string, unknown>, entityIds: ReadonlySet<string>): boolean {
  const ids = new Set<string>();
  if (Object.hasOwn(record, "texts")) {
    if (!Array.isArray(record.texts) || record.texts.length > 100) return false;
    const owned = new Set<string>();
    for (const text of record.texts) {
      if (!validSketchTextObject(text) || ids.has(text.id) || text.entityIds.some((id) => !entityIds.has(id) || owned.has(id))) return false;
      ids.add(text.id);
      for (const id of text.entityIds) owned.add(id);
    }
  }
  if (Object.hasOwn(record, "patterns")) {
    if (!Array.isArray(record.patterns) || record.patterns.length > 100) return false;
    for (const pattern of record.patterns) {
      if (!validSketchPatternObject(pattern) || ids.has(pattern.id) || pattern.sourceIds.some((id) => !entityIds.has(id))) return false;
      if (pattern.spec.kind === "path" && (!entityIds.has(pattern.spec.pathEntityId) || pattern.sourceIds.includes(pattern.spec.pathEntityId))) return false;
      ids.add(pattern.id);
    }
  }
  if (Object.hasOwn(record, "underlay") && !validSketchUnderlay(record.underlay)) return false;
  if (Object.hasOwn(record, "projections")) {
    if (!Array.isArray(record.projections) || record.projections.length > 100) return false;
    // A curve follows one solid at most, and every linked curve is in the sketch.
    const linked = new Set<string>();
    for (const projection of record.projections) {
      if (!validSketchProjectionObject(projection) || ids.has(projection.id)) return false;
      for (const id of projection.entityIds) {
        if (id === null) continue;
        if (!entityIds.has(id) || linked.has(id)) return false;
        linked.add(id);
      }
      ids.add(projection.id);
    }
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Entity maths shared by the patterns
// ---------------------------------------------------------------------------------------------------------------------

const TWO_PI = Math.PI * 2;

/** The defining points of an entity, in a fixed order. */
export function entityDefiningPoints(entity: SketchEntity): readonly Vec2[] {
  switch (entity.kind) {
    case "line": return [entity.start, entity.end];
    case "arc": return [entity.start, entity.mid, entity.end];
    case "circle": return [entity.center];
    case "ellipse": return [entity.center];
    case "rectangle": return [entity.center];
    case "point": return [entity.point];
    case "spline": return entity.fitPoints;
    case "conic": return [entity.start, entity.apex, entity.end];
    case "text": return [entity.position];
  }
}

function wrapDegrees(value: number): number {
  const wrapped = ((value % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

/** Maps every defining point through `point` and adds `turnDeg` to the entities that store a rotation. The new entity has `id`. */
export function transformSketchEntity(entity: SketchEntity, id: string, point: (value: Vec2) => Vec2, turnDeg: number): SketchEntity {
  switch (entity.kind) {
    case "line": return { ...entity, id, start: point(entity.start), end: point(entity.end) };
    case "arc": return { ...entity, id, start: point(entity.start), mid: point(entity.mid), end: point(entity.end) };
    case "circle": return { ...entity, id, center: point(entity.center) };
    case "ellipse": return { ...entity, id, center: point(entity.center), rotationDeg: wrapDegrees(entity.rotationDeg + turnDeg) };
    case "rectangle": return { ...entity, id, center: point(entity.center), rotationDeg: wrapDegrees(entity.rotationDeg + turnDeg) };
    case "point": return { ...entity, id, point: point(entity.point) };
    case "spline": return { ...entity, id, fitPoints: entity.fitPoints.map(point) };
    // A conic's shape is fixed by its two ends, its apex and rho, and rho is unchanged by any move, turn, mirror or scale.
    case "conic": return { ...entity, id, start: point(entity.start), end: point(entity.end), apex: point(entity.apex) };
    case "text": return { ...entity, id, position: point(entity.position), rotationDeg: wrapDegrees(entity.rotationDeg + turnDeg) };
  }
}

/** Bounding box of the defining points (circles and rectangles include their size). */
function boundsOfEntities(entities: readonly SketchEntity[]): { readonly min: Vec2; readonly max: Vec2 } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const take = (x: number, y: number): void => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  for (const entity of entities) {
    if (entity.kind === "circle") { take(entity.center[0] - entity.radiusMm, entity.center[1] - entity.radiusMm); take(entity.center[0] + entity.radiusMm, entity.center[1] + entity.radiusMm); continue; }
    if (entity.kind === "ellipse") { take(entity.center[0] - entity.majorRadiusMm, entity.center[1] - entity.majorRadiusMm); take(entity.center[0] + entity.majorRadiusMm, entity.center[1] + entity.majorRadiusMm); continue; }
    if (entity.kind === "rectangle") { const half = Math.hypot(entity.widthMm, entity.heightMm) / 2; take(entity.center[0] - half, entity.center[1] - half); take(entity.center[0] + half, entity.center[1] + half); continue; }
    for (const point of entityDefiningPoints(entity)) take(point[0], point[1]);
  }
  return { min: [minX, minY], max: [maxX, maxY] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------------------------------

export interface SketchPathPolyline {
  readonly points: readonly Vec2[];
  readonly closed: boolean;
  /** Cumulative length at each point. */
  readonly lengths: readonly number[];
  readonly totalMm: number;
  /** The direction of the curve at each point (radians) for curved paths; absent for straight pieces, which use the heading of the piece. */
  readonly vertexAngles?: readonly number[];
}

function circumcenter(a: Vec2, b: Vec2, c: Vec2): { readonly center: Vec2; readonly radius: number } | undefined {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return undefined;
  const a2 = a[0] * a[0] + a[1] * a[1];
  const b2 = b[0] * b[0] + b[1] * b[1];
  const c2 = c[0] * c[0] + c[1] * c[1];
  const x = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const y = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { center: [x, y], radius: Math.hypot(a[0] - x, a[1] - y) };
}

function catmullRom(fit: readonly Vec2[], samplesPerSpan: number): readonly Vec2[] {
  const points: Vec2[] = [fit[0]!];
  for (let span = 0; span < fit.length - 1; span += 1) {
    const p0 = fit[Math.max(0, span - 1)]!;
    const p1 = fit[span]!;
    const p2 = fit[span + 1]!;
    const p3 = fit[Math.min(fit.length - 1, span + 2)]!;
    for (let step = 1; step <= samplesPerSpan; step += 1) {
      if (span === fit.length - 2 && step === samplesPerSpan) { points.push(p2); break; }
      const t = step / samplesPerSpan;
      const t2 = t * t;
      const t3 = t2 * t;
      const blend = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      points.push([blend(p0[0], p1[0], p2[0], p3[0]), blend(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return points;
}

/** The curve of a path entity as a polyline (a line is exact; arcs and circles are sampled every degree). Undefined when the entity cannot be a path. */
export function sketchPathPolyline(entity: SketchEntity): SketchPathPolyline | undefined {
  let points: Vec2[];
  let closed = false;
  let vertexAngles: number[] | undefined;
  if (entity.kind === "line") points = [entity.start, entity.end];
  else if (entity.kind === "spline") points = [...catmullRom(entity.fitPoints, 32)];
  else if (entity.kind === "conic") points = [...sampleConic(entity).points];
  else if (entity.kind === "circle") {
    points = [];
    vertexAngles = [];
    for (let step = 0; step < 360; step += 1) {
      points.push([entity.center[0] + entity.radiusMm * Math.cos((step * Math.PI) / 180), entity.center[1] + entity.radiusMm * Math.sin((step * Math.PI) / 180)]);
      vertexAngles.push((step * Math.PI) / 180 + Math.PI / 2);
    }
    closed = true;
  } else if (entity.kind === "ellipse") {
    const rot = (entity.rotationDeg * Math.PI) / 180;
    points = [];
    for (let step = 0; step < 360; step += 1) {
      const t = (step * Math.PI) / 180;
      const x = entity.majorRadiusMm * Math.cos(t);
      const y = entity.minorRadiusMm * Math.sin(t);
      points.push([entity.center[0] + x * Math.cos(rot) - y * Math.sin(rot), entity.center[1] + x * Math.sin(rot) + y * Math.cos(rot)]);
    }
    closed = true;
  } else if (entity.kind === "rectangle") {
    const rot = (entity.rotationDeg * Math.PI) / 180;
    const corner = (sx: number, sy: number): Vec2 => {
      const x = (sx * entity.widthMm) / 2;
      const y = (sy * entity.heightMm) / 2;
      return [entity.center[0] + x * Math.cos(rot) - y * Math.sin(rot), entity.center[1] + x * Math.sin(rot) + y * Math.cos(rot)];
    };
    points = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    closed = true;
  } else if (entity.kind === "arc") {
    const circle = circumcenter(entity.start, entity.mid, entity.end);
    if (circle === undefined) points = [entity.start, entity.end];
    else {
      const angleOf = (point: Vec2): number => Math.atan2(point[1] - circle.center[1], point[0] - circle.center[0]);
      const a0 = angleOf(entity.start);
      const cross = (entity.mid[0] - entity.start[0]) * (entity.end[1] - entity.start[1]) - (entity.mid[1] - entity.start[1]) * (entity.end[0] - entity.start[0]);
      const counterClockwise = cross > 0;
      const raw = angleOf(entity.end) - a0;
      const sweep = counterClockwise ? ((raw % TWO_PI) + TWO_PI) % TWO_PI : -(((-raw % TWO_PI) + TWO_PI) % TWO_PI);
      const steps = Math.max(8, Math.min(720, Math.ceil((Math.abs(sweep) * 180) / Math.PI)));
      points = [];
      for (let step = 0; step <= steps; step += 1) {
        const angle = a0 + (sweep * step) / steps;
        points.push([circle.center[0] + circle.radius * Math.cos(angle), circle.center[1] + circle.radius * Math.sin(angle)]);
      }
      points[0] = entity.start;
      points[points.length - 1] = entity.end;
      vertexAngles = points.map((_, step) => a0 + (sweep * step) / steps + (counterClockwise ? Math.PI / 2 : -Math.PI / 2));
    }
  } else return undefined;
  if (vertexAngles === undefined && (entity.kind === "spline" || entity.kind === "ellipse" || entity.kind === "conic")) {
    vertexAngles = points.map((point, index) => {
      const before = closed ? points[(index + points.length - 1) % points.length]! : points[Math.max(0, index - 1)]!;
      const after = closed ? points[(index + 1) % points.length]! : points[Math.min(points.length - 1, index + 1)]!;
      return Math.atan2(after[1] - before[1], after[0] - before[0]);
    });
  }
  const lengths: number[] = [0];
  const count = closed ? points.length : points.length - 1;
  for (let index = 0; index < count; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    lengths.push(lengths[index]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const totalMm = lengths[lengths.length - 1]!;
  return totalMm < 1e-9 ? undefined : { points, closed, lengths, totalMm, ...(vertexAngles === undefined ? {} : { vertexAngles }) };
}

/** The point and the direction (radians) of the path at `distanceMm` from its start. */
export function sketchPathPointAt(path: SketchPathPolyline, distanceMm: number): { readonly point: Vec2; readonly angle: number } {
  const total = path.totalMm;
  const s = path.closed ? ((distanceMm % total) + total) % total : Math.max(0, Math.min(total, distanceMm));
  const segments = path.closed ? path.points.length : path.points.length - 1;
  let low = 0;
  let high = segments - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (path.lengths[mid]! <= s) low = mid; else high = mid - 1;
  }
  const a = path.points[low]!;
  const b = path.points[(low + 1) % path.points.length]!;
  const span = path.lengths[low + 1]! - path.lengths[low]!;
  const t = span < 1e-12 ? 0 : (s - path.lengths[low]!) / span;
  let angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
  if (path.vertexAngles !== undefined) {
    const from = path.vertexAngles[low]!;
    const to = path.vertexAngles[(low + 1) % path.points.length]!;
    let difference = to - from;
    while (difference > Math.PI) difference -= TWO_PI;
    while (difference < -Math.PI) difference += TWO_PI;
    angle = from + difference * t;
  }
  return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], angle };
}

// ---------------------------------------------------------------------------------------------------------------------
// Pattern generation
// ---------------------------------------------------------------------------------------------------------------------

/** A prefix shared by every instance curve of the pattern `patternId`. */
export function sketchPatternInstancePrefix(patternId: string): string {
  const suffix = patternId.slice(patternId.indexOf(":") + 1).toLowerCase().replace(/[^a-z0-9-]/gu, "-");
  return `entity:pat.${suffix}.`;
}

/** ID of the curve made from source number `sourceIndex` in instance `instance` of the pattern. */
export function sketchPatternInstanceEntityId(patternId: string, instance: number, sourceIndex: number): string {
  return `${sketchPatternInstancePrefix(patternId)}${instance}.${sourceIndex}`;
}

/** Which instance a pattern curve belongs to, or undefined when the ID is not one of this pattern's. */
export function sketchPatternInstanceOf(patternId: string, entityId: string): number | undefined {
  const prefix = sketchPatternInstancePrefix(patternId);
  if (!entityId.startsWith(prefix)) return undefined;
  const parts = entityId.slice(prefix.length).split(".");
  const instance = Number(parts[0]);
  return Number.isInteger(instance) && parts.length === 2 ? instance : undefined;
}

export interface SketchPatternPlacement {
  /** Instance number, 1 and up. */
  readonly instance: number;
  /** Maps a point of the source to its place in this instance. */
  readonly point: (value: Vec2) => Vec2;
  /** Turn applied to rotation fields. */
  readonly turnDeg: number;
}

export type SketchPatternPlacementResult =
  | { readonly ok: true; readonly placements: readonly SketchPatternPlacement[] }
  | { readonly ok: false; readonly message: string };

const bad = (message: string): { readonly ok: false; readonly message: string } => ({ ok: false, message });

function rotateAbout(center: Vec2, radians: number): (value: Vec2) => Vec2 {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return (value) => [center[0] + (value[0] - center[0]) * cos - (value[1] - center[1]) * sin, center[1] + (value[0] - center[0]) * sin + (value[1] - center[1]) * cos];
}

/**
 * The placement of every instance (not the source) of a pattern layout. `sources` give the reference point of the path and
 * circular layouts; `entities` is the sketch (to find the path curve). Returns a message when the layout cannot be built.
 */
export function sketchPatternPlacements(spec: SketchPatternSpec, sources: readonly SketchEntity[], entities: readonly SketchEntity[]): SketchPatternPlacementResult {
  const placements: SketchPatternPlacement[] = [];
  if (spec.kind === "rectangular") {
    const { countX, countY } = spec;
    if (!integer(countX, 1, SKETCH_PATTERN_MAX_INSTANCES) || !integer(countY, 1, SKETCH_PATTERN_MAX_INSTANCES) || countX * countY < 2) return bad("Enter whole-number counts of at least 1, with at least 2 instances in total.");
    if (countX * countY > SKETCH_PATTERN_MAX_INSTANCES) return bad(`A pattern is limited to ${SKETCH_PATTERN_MAX_INSTANCES} instances.`);
    if (!Number.isFinite(spec.dxMm) || !Number.isFinite(spec.dyMm) || !Number.isFinite(spec.angleDeg)) return bad("The pattern spacing and direction must be numbers.");
    const stepX = spec.extent ? (countX > 1 ? spec.dxMm / (countX - 1) : 0) : spec.dxMm;
    const stepY = spec.extent ? (countY > 1 ? spec.dyMm / (countY - 1) : 0) : spec.dyMm;
    if ((countX > 1 && Math.abs(stepX) < 0.01) || (countY > 1 && Math.abs(stepY) < 0.01)) return bad("Enter a spacing of at least 0.01 mm in each direction that has more than one instance.");
    const radians = (spec.angleDeg * Math.PI) / 180;
    const ux: Vec2 = [Math.cos(radians), Math.sin(radians)];
    const uy: Vec2 = [-Math.sin(radians), Math.cos(radians)];
    for (let row = 0; row < countY; row += 1) {
      for (let column = 0; column < countX; column += 1) {
        if (row === 0 && column === 0) continue;
        const dx = column * stepX * ux[0] + row * stepY * uy[0];
        const dy = column * stepX * ux[1] + row * stepY * uy[1];
        placements.push({ instance: row * countX + column, point: (value) => [value[0] + dx, value[1] + dy], turnDeg: 0 });
      }
    }
    return { ok: true, placements };
  }
  if (spec.kind === "circular") {
    if (!integer(spec.count, 2, SKETCH_PATTERN_MAX_INSTANCES)) return bad(`Enter a count from 2 to ${SKETCH_PATTERN_MAX_INSTANCES}.`);
    if (!Number.isFinite(spec.angleDeg) || Math.abs(spec.angleDeg) < 0.01 || Math.abs(spec.angleDeg) > 360) return bad("Enter a total angle between 0.01 and 360 degrees.");
    if (!Number.isFinite(spec.center[0]) || !Number.isFinite(spec.center[1])) return bad("The pattern centre must be a point.");
    const step = Math.abs(spec.angleDeg) >= 360 - 1e-9 ? spec.angleDeg / spec.count : spec.angleDeg / (spec.count - 1);
    const box = boundsOfEntities(sources);
    const reference: Vec2 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
    for (let index = 1; index < spec.count; index += 1) {
      const radians = (step * index * Math.PI) / 180;
      const turn = rotateAbout(spec.center, radians);
      if (spec.rotate) placements.push({ instance: index, point: turn, turnDeg: step * index });
      else {
        const moved = turn(reference);
        const dx = moved[0] - reference[0];
        const dy = moved[1] - reference[1];
        placements.push({ instance: index, point: (value) => [value[0] + dx, value[1] + dy], turnDeg: 0 });
      }
    }
    return { ok: true, placements };
  }
  // Path layout.
  if (!integer(spec.count, 2, SKETCH_PATTERN_MAX_INSTANCES)) return bad(`Enter a count from 2 to ${SKETCH_PATTERN_MAX_INSTANCES}.`);
  const pathEntity = entities.find((entity) => entity.id === spec.pathEntityId);
  if (pathEntity === undefined) return bad("The path curve of this pattern no longer exists.");
  const path = sketchPathPolyline(pathEntity);
  if (path === undefined) return bad(`A ${pathEntity.kind} cannot be a pattern path; pick a line, arc, circle, ellipse, rectangle or spline.`);
  if (!Number.isFinite(spec.startMm) || spec.startMm < 0 || spec.startMm >= path.totalMm) return bad(`The start distance must lie on the path (0 to ${round(path.totalMm)} mm).`);
  const available = path.closed ? path.totalMm : path.totalMm - spec.startMm;
  const step = spec.fit ? (path.closed ? available / spec.count : available / (spec.count - 1)) : spec.spacingMm;
  if (!Number.isFinite(step) || step < 0.01) return bad("Enter a spacing along the path of at least 0.01 mm.");
  const needed = (spec.count - 1) * step;
  if (!path.closed && needed > available + 1e-6) return bad(`The pattern needs ${round(needed)} mm of path but only ${round(available)} mm is left after the start. Use fewer instances, a smaller spacing or Fit.`);
  if (path.closed && !spec.fit && needed >= path.totalMm - 1e-6) return bad(`The instances would overlap: ${spec.count} steps of ${round(step)} mm exceed the ${round(path.totalMm)} mm round the path. Use fewer instances or a smaller spacing.`);
  const box = boundsOfEntities(sources);
  const reference: Vec2 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
  const first = sketchPathPointAt(path, spec.startMm);
  for (let index = 1; index < spec.count; index += 1) {
    const here = sketchPathPointAt(path, spec.startMm + index * step);
    const dx = here.point[0] - first.point[0];
    const dy = here.point[1] - first.point[1];
    if (spec.follow) {
      const turnRadians = here.angle - first.angle;
      const turn = rotateAbout(reference, turnRadians);
      placements.push({ instance: index, point: (value) => { const turned = turn(value); return [turned[0] + dx, turned[1] + dy]; }, turnDeg: (turnRadians * 180) / Math.PI });
    } else placements.push({ instance: index, point: (value) => [value[0] + dx, value[1] + dy], turnDeg: 0 });
  }
  return { ok: true, placements };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export type SketchPatternGeneration =
  | { readonly ok: true; readonly entities: readonly SketchEntity[] }
  | { readonly ok: false; readonly message: string };

/** Every instance curve of a pattern (suppressed instances left out), with their deterministic IDs. */
export function generateSketchPatternEntities(pattern: SketchPatternObject, entities: readonly SketchEntity[]): SketchPatternGeneration {
  const sources = pattern.sourceIds.map((id) => entities.find((entity) => entity.id === id));
  if (sources.some((entity) => entity === undefined)) return bad("A source curve of this pattern no longer exists.");
  const present = sources as SketchEntity[];
  if (pattern.spec.kind === "path" && present.some((entity) => entity.id === (pattern.spec as { readonly pathEntityId: string }).pathEntityId)) return bad("The path of a path pattern cannot also be repeated.");
  const placed = sketchPatternPlacements(pattern.spec, present, entities);
  if (!placed.ok) return placed;
  const result: SketchEntity[] = [];
  const skipped = new Set(pattern.suppressed);
  for (const placement of placed.placements) {
    if (skipped.has(placement.instance)) continue;
    present.forEach((source, index) => {
      result.push(transformSketchEntity(source, sketchPatternInstanceEntityId(pattern.id, placement.instance, index), placement.point, placement.turnDeg));
    });
  }
  return { ok: true, entities: result };
}

/** How many instances (the source included) a layout makes. */
export function sketchPatternInstanceCount(spec: SketchPatternSpec): number {
  return spec.kind === "rectangular" ? spec.countX * spec.countY : spec.count;
}

// ---------------------------------------------------------------------------------------------------------------------
// Keeping the objects in step with the curves
// ---------------------------------------------------------------------------------------------------------------------

export type SketchObjectsResult =
  | { readonly ok: true; readonly sketch: WorkbenchSketch; readonly notes: readonly string[] }
  | { readonly ok: false; readonly message: string; readonly relatedIds: readonly string[] };

function withoutObjectFields(sketch: WorkbenchSketch, fields: { readonly texts?: readonly SketchTextObject[] | undefined; readonly patterns?: readonly SketchPatternObject[] | undefined; readonly underlay?: SketchUnderlay | null | undefined; readonly projections?: readonly SketchProjectionObject[] | undefined }): WorkbenchSketch {
  const { texts: _texts, patterns: _patterns, underlay: _underlay, projections: _projections, ...rest } = sketch;
  const projections = "projections" in fields ? fields.projections : sketch.projections;
  const texts = "texts" in fields ? fields.texts : sketch.texts;
  const patterns = "patterns" in fields ? fields.patterns : sketch.patterns;
  const underlay = "underlay" in fields ? fields.underlay : sketch.underlay;
  return {
    ...rest,
    ...(texts === undefined || texts.length === 0 ? {} : { texts }),
    ...(patterns === undefined || patterns.length === 0 ? {} : { patterns }),
    ...(underlay === undefined || underlay === null ? {} : { underlay }),
    ...(projections === undefined || projections.length === 0 ? {} : { projections })
  };
}

/** Removes the object fields (used when a sketch is cleared for a fresh start). */
export function sketchWithoutObjects(sketch: WorkbenchSketch): WorkbenchSketch {
  const { texts: _texts, patterns: _patterns, underlay: _underlay, projections: _projections, ...rest } = sketch;
  return rest;
}

/** Applies the object part of an edit to a sketch whose entities are already final: upserts, removals and the underlay. */
export function applySketchObjectsEdit(sketch: WorkbenchSketch, edit: SketchObjectsEdit | undefined): WorkbenchSketch {
  if (edit === undefined) return sketch;
  const remove = new Set(edit.removeObjectIds ?? []);
  const textIds = new Set((edit.texts ?? []).map((text) => text.id));
  const patternIds = new Set((edit.patterns ?? []).map((pattern) => pattern.id));
  const texts = [...(sketch.texts ?? []).filter((text) => !remove.has(text.id) && !textIds.has(text.id)), ...(edit.texts ?? [])];
  const patterns = [...(sketch.patterns ?? []).filter((pattern) => !remove.has(pattern.id) && !patternIds.has(pattern.id)), ...(edit.patterns ?? [])];
  const projectionIds = new Set((edit.projections ?? []).map((projection) => projection.id));
  const projections = [...(sketch.projections ?? []).filter((projection) => !remove.has(projection.id) && !projectionIds.has(projection.id)), ...(edit.projections ?? [])];
  return withoutObjectFields(sketch, { texts, patterns, projections, ...(Object.hasOwn(edit, "underlay") ? { underlay: edit.underlay } : {}) });
}

/** The IDs of objects an edit sets or removes: reconcile leaves these alone. */
export function explicitObjectIds(edit: SketchObjectsEdit | undefined): ReadonlySet<string> {
  return new Set([...(edit?.texts ?? []).map((text) => text.id), ...(edit?.patterns ?? []).map((pattern) => pattern.id), ...(edit?.projections ?? []).map((projection) => projection.id), ...(edit?.removeObjectIds ?? [])]);
}

/** The shift that maps entity `a` onto entity `b`, if they are the same shape moved without turning or resizing. */
function translationBetween(a: SketchEntity, b: SketchEntity): Vec2 | undefined {
  if (a.kind !== b.kind) return undefined;
  if (a.kind === "circle" && b.kind === "circle" && a.radiusMm !== b.radiusMm) return undefined;
  if (a.kind === "rectangle" && b.kind === "rectangle" && (a.widthMm !== b.widthMm || a.heightMm !== b.heightMm || a.rotationDeg !== b.rotationDeg)) return undefined;
  if (a.kind === "ellipse" && b.kind === "ellipse" && (a.majorRadiusMm !== b.majorRadiusMm || a.minorRadiusMm !== b.minorRadiusMm || a.rotationDeg !== b.rotationDeg)) return undefined;
  const pa = entityDefiningPoints(a);
  const pb = entityDefiningPoints(b);
  if (pa.length !== pb.length || pa.length === 0) return undefined;
  const dx = pb[0]![0] - pa[0]![0];
  const dy = pb[0]![1] - pa[0]![1];
  for (let index = 1; index < pa.length; index += 1) {
    if (Math.abs(pb[index]![0] - pa[index]![0] - dx) > 1e-6 || Math.abs(pb[index]![1] - pa[index]![1] - dy) > 1e-6) return undefined;
  }
  return [dx, dy];
}

const sameEntity = (a: SketchEntity, b: SketchEntity): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * After any operation: drops text objects whose curves were deleted or reshaped (a pure move carries the text along), and
 * re-generates the instance curves of every pattern from its sources. `previous` is the sketch before the operation and
 * `explicit` the objects the operation itself set or removed.
 */
export function reconcileSketchObjects(previous: WorkbenchSketch, next: WorkbenchSketch, explicit: ReadonlySet<string>, options: { /** False when the operation swapped the working sketch for another one, so a difference from `previous` is not an edit by hand. */ readonly detectHandEdits?: boolean } = {}): SketchObjectsResult {
  const detectHandEdits = options.detectHandEdits !== false;
  if ((next.texts === undefined || next.texts.length === 0) && (next.patterns === undefined || next.patterns.length === 0)) return reconcileProjections(previous, next, explicit, [], detectHandEdits);
  const notes: string[] = [];
  const previousEntities = new Map(previous.entities.map((entity) => [entity.id, entity] as const));
  let entities: SketchEntity[] = [...next.entities];
  let constraints: readonly WorkbenchSketchConstraint[] = next.constraints;

  const texts: SketchTextObject[] = [];
  for (const text of next.texts ?? []) {
    if (explicit.has(text.id)) { texts.push(text); continue; }
    const current = text.entityIds.map((id) => entities.find((entity) => entity.id === id));
    if (current.every((entity) => entity === undefined)) continue;
    if (current.some((entity) => entity === undefined)) { notes.push(`Text "${text.text}" lost some curves and is now plain geometry.`); continue; }
    const before = text.entityIds.map((id) => previousEntities.get(id));
    if (before.some((entity) => entity === undefined) || before.every((entity, index) => sameEntity(entity!, current[index]!))) { texts.push(text); continue; }
    const shifts = before.map((entity, index) => translationBetween(entity!, current[index]!));
    const first = shifts[0];
    // Moving every curve together, or switching them all to construction (or back), keeps the text editable.
    const uniformFlag = current.every((entity) => entity!.construction === current[0]!.construction);
    if (uniformFlag && first !== undefined && shifts.every((shift) => shift !== undefined && Math.abs(shift[0] - first[0]) < 1e-6 && Math.abs(shift[1] - first[1]) < 1e-6)) {
      texts.push({ ...text, originMm: [text.originMm[0] + first[0], text.originMm[1] + first[1]], construction: current[0]!.construction });
    } else notes.push(`Text "${text.text}" was reshaped by hand and is now plain geometry.`);
  }

  const patterns: SketchPatternObject[] = [];
  const limit = 500;
  for (const pattern of next.patterns ?? []) {
    const sourcesPresent = pattern.sourceIds.every((id) => entities.some((entity) => entity.id === id))
      && (pattern.spec.kind !== "path" || entities.some((entity) => entity.id === (pattern.spec as { readonly pathEntityId: string }).pathEntityId));
    if (!sourcesPresent) { notes.push("A pattern lost its source or path curve and its copies are now plain geometry."); continue; }
    // An instance whose every curve was deleted by hand is switched off instead of coming back.
    let suppressed = pattern.suppressed;
    if (!explicit.has(pattern.id)) {
      const known = new Map<number, { total: number; gone: number }>();
      for (const entity of previous.entities) {
        const instance = sketchPatternInstanceOf(pattern.id, entity.id);
        if (instance === undefined) continue;
        const slot = known.get(instance) ?? { total: 0, gone: 0 };
        slot.total += 1;
        if (!entities.some((candidate) => candidate.id === entity.id)) slot.gone += 1;
        known.set(instance, slot);
      }
      const newlyOff = [...known.entries()].filter(([instance, slot]) => slot.total > 0 && slot.gone === slot.total && !suppressed.includes(instance)).map(([instance]) => instance);
      if (newlyOff.length > 0) suppressed = [...suppressed, ...newlyOff].sort((a, b) => a - b);
    }
    const current: SketchPatternObject = suppressed === pattern.suppressed ? pattern : { ...pattern, suppressed };
    const generated = generateSketchPatternEntities(current, entities);
    if (!generated.ok) {
      if (explicit.has(pattern.id)) return { ok: false, message: generated.message, relatedIds: [pattern.id] };
      notes.push(`${generated.message} The pattern copies were kept as plain geometry.`);
      continue;
    }
    const wanted = new Map(generated.entities.map((entity) => [entity.id, entity] as const));
    const prefix = sketchPatternInstancePrefix(pattern.id);
    const stale = entities.filter((entity) => entity.id.startsWith(prefix) && !wanted.has(entity.id)).map((entity) => entity.id);
    const staleSet = new Set(stale);
    let reset = 0;
    const kept = entities.filter((entity) => !staleSet.has(entity.id)).map((entity) => {
      const target = wanted.get(entity.id);
      if (target === undefined) return entity;
      wanted.delete(entity.id);
      if (sameEntity(entity, target)) return entity;
      if (previousEntities.has(entity.id) && sameEntity(previousEntities.get(entity.id)!, entity)) return target;
      reset += 1;
      return target;
    });
    const added = [...wanted.values()];
    if (kept.length + added.length > limit) return { ok: false, message: `The pattern would make ${kept.length + added.length} curves in the sketch; the limit is ${limit}. Use fewer instances or fewer source curves.`, relatedIds: [pattern.id] };
    entities = [...kept, ...added];
    if (staleSet.size > 0) constraints = constraints.filter((constraint) => !constraint.entityIds.some((id) => staleSet.has(id)));
    if (reset > 0) notes.push(`${reset} pattern curve${reset === 1 ? " was" : "s were"} reset to follow the pattern; edit the source curves or the pattern instead.`);
    patterns.push(current);
  }

  const sketch = withoutObjectFields({ ...next, entities, constraints }, { texts, patterns });
  return reconcileProjections(previous, sketch, explicit, notes, detectHandEdits);
}

/** Every number that defines a curve's shape and place, in a fixed order (its flags and id are not part of its shape). */
function shapeNumbers(value: unknown, out: number[]): void {
  if (typeof value === "number") out.push(value);
  else if (Array.isArray(value)) for (const item of value) shapeNumbers(item, out);
  else if (isRecord(value)) for (const key of Object.keys(value).sort()) if (key !== "id" && key !== "kind" && key !== "construction" && key !== "visible") shapeNumbers(value[key], out);
}

/** True when two curves are the same shape in the same place (to a thousandth of a micron, which absorbs a solve that held them). */
export function sameSketchShape(a: SketchEntity, b: SketchEntity): boolean {
  if (a.kind !== b.kind) return false;
  const first: number[] = [];
  const second: number[] = [];
  shapeNumbers(a, first);
  shapeNumbers(b, second);
  return first.length === second.length && first.every((value, index) => Math.abs(value - second[index]!) <= 1e-6);
}

/**
 * Keeps projections in step with the curves: a linked curve that was deleted, or that an edit reshaped or moved by hand, gives up
 * its link (the others keep theirs), and a projection with no linked curve left is forgotten.
 */
function reconcileProjections(previous: WorkbenchSketch, next: WorkbenchSketch, explicit: ReadonlySet<string>, notes: readonly string[], detectHandEdits: boolean): SketchObjectsResult {
  const projections = next.projections;
  if (projections === undefined || projections.length === 0) return { ok: true, sketch: next, notes };
  const now = new Map(next.entities.map((entity) => [entity.id, entity] as const));
  const before = new Map(previous.entities.map((entity) => [entity.id, entity] as const));
  const said = [...notes];
  let changed = false;
  let edited = 0;
  const kept: SketchProjectionObject[] = [];
  for (const projection of projections) {
    if (explicit.has(projection.id)) { kept.push(projection); continue; }
    let dropped = 0;
    const entityIds = projection.entityIds.map((id) => {
      if (id === null) return null;
      const current = now.get(id);
      if (current === undefined) { dropped += 1; return null; }
      const earlier = before.get(id);
      if (detectHandEdits && earlier !== undefined && !sameSketchShape(earlier, current)) { dropped += 1; edited += 1; return null; }
      return id;
    });
    if (dropped === 0) { kept.push(projection); continue; }
    changed = true;
    if (entityIds.some((id) => id !== null)) kept.push({ ...projection, entityIds });
  }
  if (edited > 0) said.push(`${edited} projected curve${edited === 1 ? " was" : "s were"} changed by hand, so ${edited === 1 ? "it no longer follows" : "they no longer follow"} the solid.`);
  return changed ? { ok: true, sketch: withoutObjectFields(next, { projections: kept }), notes: said } : { ok: true, sketch: next, notes: said };
}

/** The curves of a sketch that are linked to a solid by a projection. */
export function linkedSketchEntityIds(sketch: Pick<WorkbenchSketch, "projections">): ReadonlySet<string> {
  const linked = new Set<string>();
  for (const projection of sketch.projections ?? []) for (const id of projection.entityIds) if (id !== null) linked.add(id);
  return linked;
}

/** The projection a curve belongs to, if it is linked. */
export function projectionOfEntity(sketch: Pick<WorkbenchSketch, "projections">, entityId: string): SketchProjectionObject | undefined {
  return (sketch.projections ?? []).find((projection) => projection.entityIds.includes(entityId));
}

/**
 * The object edit that unlinks the given curves from their projections: they stay in the sketch as ordinary curves and stop
 * following the solid. Undefined when none of them is linked.
 */
export function breakProjectionLinks(sketch: Pick<WorkbenchSketch, "projections">, entityIds: readonly string[]): SketchObjectsEdit | undefined {
  const wanted = new Set(entityIds);
  const replaced: SketchProjectionObject[] = [];
  const removed: string[] = [];
  for (const projection of sketch.projections ?? []) {
    if (!projection.entityIds.some((id) => id !== null && wanted.has(id))) continue;
    const rest = projection.entityIds.map((id) => (id !== null && wanted.has(id) ? null : id));
    if (rest.some((id) => id !== null)) replaced.push({ ...projection, entityIds: rest });
    else removed.push(projection.id);
  }
  if (replaced.length === 0 && removed.length === 0) return undefined;
  return { ...(replaced.length === 0 ? {} : { projections: replaced }), ...(removed.length === 0 ? {} : { removeObjectIds: removed }) };
}

export type ProjectionRefresh =
  | { readonly status: "unchanged"; readonly sketch: WorkbenchSketch }
  | { readonly status: "updated"; readonly sketch: WorkbenchSketch; readonly entities: readonly SketchEntity[] }
  | { readonly status: "mismatch"; readonly sketch: WorkbenchSketch; readonly message: string };

/**
 * Brings the linked curves of one projection to where the solid puts them now. `fresh` is what the same projection gives today, in
 * its own order. The curves keep their ids, flags and relations and take the new shape; when the solid no longer gives the same
 * curves (a different count, or a line where an arc was) nothing is changed and the reason is returned instead.
 */
export function refreshSketchProjection(sketch: WorkbenchSketch, projection: SketchProjectionObject, fresh: readonly SketchEntity[]): ProjectionRefresh {
  if (fresh.length !== projection.entityIds.length) {
    return { status: "mismatch", sketch, message: `The solid now gives ${fresh.length} curve${fresh.length === 1 ? "" : "s"} where this sketch holds ${projection.entityIds.length} projected from it, so the projected curves were left as they were. Open the sketch, delete them and project the solid again.` };
  }
  const byId = new Map(sketch.entities.map((entity) => [entity.id, entity] as const));
  const replaced = new Map<string, SketchEntity>();
  for (let index = 0; index < fresh.length; index += 1) {
    const id = projection.entityIds[index];
    if (id === null || id === undefined) continue;
    const current = byId.get(id);
    const target = fresh[index]!;
    if (current === undefined) continue;
    if (current.kind !== target.kind) {
      return { status: "mismatch", sketch, message: "The solid's outline changed shape (a straight edge where a curved one was, or the other way round), so the projected curves were left as they were. Open the sketch, delete them and project the solid again." };
    }
    if (sameSketchShape(current, target)) continue;
    replaced.set(id, { ...target, id, construction: current.construction, ...(current.visible === undefined ? {} : { visible: current.visible }) } as SketchEntity);
  }
  if (replaced.size === 0) return { status: "unchanged", sketch };
  return { status: "updated", sketch: { ...sketch, entities: sketch.entities.map((entity) => replaced.get(entity.id) ?? entity) }, entities: [...replaced.values()] };
}
