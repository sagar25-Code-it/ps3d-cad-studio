import type { SketchTextEntity, Vec2 } from "../../workbench-core/src/index.js";
import { textPolylines } from "./text-layout.js";

/**
 * Hit testing of a text entity. A text is one object: a point on any of its letters picks the whole text. For the block font (and
 * a bold stroke font) the ink is closed outlines, so a point inside a letter counts as on it; a plain stroke font is thin lines, so
 * the distance to the nearest stroke is used.
 */

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared < 1e-18 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared));
  return Math.hypot(point[0] - (a[0] + dx * t), point[1] - (a[1] + dy * t));
}

/** Even-odd test against every closed outline of the text: odd means on ink. */
export function pointInTextInk(entity: SketchTextEntity, point: Vec2): boolean {
  let crossings = 0;
  for (const line of textPolylines(entity, 0.05)) {
    if (!line.closed) continue;
    const ring = line.points;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const a = ring[index]!;
      const b = ring[previous]!;
      if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) crossings += 1;
    }
  }
  return crossings % 2 === 1;
}

/** Distance from a point to the text: 0 on ink, else the distance to the nearest outline or stroke. */
export function distanceToText(entity: SketchTextEntity, point: Vec2): number {
  if (pointInTextInk(entity, point)) return 0;
  let best = Infinity;
  for (const line of textPolylines(entity, 0.05)) {
    const points = line.points;
    const count = line.closed ? points.length : points.length - 1;
    for (let index = 0; index < count; index += 1) best = Math.min(best, distanceToSegment(point, points[index]!, points[(index + 1) % points.length]!));
  }
  return best === Infinity ? Math.hypot(point[0] - entity.position[0], point[1] - entity.position[1]) : best;
}

/** Whether any stroke or outline of the text passes through the rectangle (crossing selection). */
export function textTouchesRect(entity: SketchTextEntity, min: Vec2, max: Vec2): boolean {
  const inside = (p: Vec2): boolean => p[0] >= min[0] && p[0] <= max[0] && p[1] >= min[1] && p[1] <= max[1];
  const crosses = (a: Vec2, b: Vec2): boolean => {
    if (inside(a) || inside(b)) return true;
    // Liang-Barsky against the rectangle.
    let t0 = 0;
    let t1 = 1;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const p = [-dx, dx, -dy, dy];
    const q = [a[0] - min[0], max[0] - a[0], a[1] - min[1], max[1] - a[1]];
    for (let side = 0; side < 4; side += 1) {
      if (p[side] === 0) { if (q[side]! < 0) return false; continue; }
      const t = q[side]! / p[side]!;
      if (p[side]! < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return true;
  };
  for (const line of textPolylines(entity, 0.05)) {
    const points = line.points;
    const count = line.closed ? points.length : points.length - 1;
    for (let index = 0; index < count; index += 1) if (crosses(points[index]!, points[(index + 1) % points.length]!)) return true;
  }
  return false;
}
