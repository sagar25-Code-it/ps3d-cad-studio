/**
 * What is already on a sheet, so that a symbol placed automatically (a tolerance frame, a datum, a balloon) goes where
 * it covers nothing and stays inside the border.
 */

import { primitiveBounds, type SheetPrimitive } from "./sheet-geometry.js";
import type { Vec2 } from "../../workbench-core/src/index.js";

export interface SheetBox {
  readonly min: Vec2;
  readonly max: Vec2;
}

const overlaps = (a: SheetBox, b: SheetBox): boolean => a.min[0] < b.max[0] && b.min[0] < a.max[0] && a.min[1] < b.max[1] && b.min[1] < a.max[1];

/** Whether any part of a straight line lies inside a box (Liang-Barsky clipping). */
function crosses(a: Vec2, b: Vec2, box: SheetBox): boolean {
  let enter = 0;
  let leave = 1;
  for (const axis of [0, 1] as const) {
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-12) {
      if (a[axis] <= box.min[axis] || a[axis] >= box.max[axis]) return false;
      continue;
    }
    const first = (box.min[axis] - a[axis]) / delta;
    const second = (box.max[axis] - a[axis]) / delta;
    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
  }
  return enter < leave;
}

export class SheetSpace {
  private readonly boxes: SheetBox[] = [];
  private readonly lines: (readonly [Vec2, Vec2])[] = [];

  constructor(private readonly area: SheetBox) {}

  /** Keeps a whole rectangle clear, such as a view, whose inside is empty of lines but still not free. */
  block(box: SheetBox): void {
    this.boxes.push(box);
  }

  /** Lines are kept as lines, so that the border round the whole sheet does not count as covering the sheet. */
  add(primitives: readonly SheetPrimitive[]): void {
    for (const primitive of primitives) {
      if (primitive.kind === "polyline") {
        const points = primitive.closed === true ? [...primitive.points, primitive.points[0]!] : primitive.points;
        for (let index = 0; index + 1 < points.length; index += 1) this.lines.push([points[index]!, points[index + 1]!]);
      } else {
        const box = primitiveBounds([primitive]);
        if (box !== undefined) this.boxes.push(box);
      }
    }
  }

  isFree(box: SheetBox): boolean {
    return box.min[0] >= this.area.min[0] && box.min[1] >= this.area.min[1] && box.max[0] <= this.area.max[0] && box.max[1] <= this.area.max[1]
      && this.boxes.every((other) => !overlaps(box, other))
      && this.lines.every(([a, b]) => !crosses(a, b, box));
  }
}
