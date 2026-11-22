import { conicProblem, type SketchEntity, type Vec2, type WorkbenchSketchConstraint } from "../../workbench-core/src/index.js";
import { arcFrame, type SketchEditContext } from "./edit-tools.js";

/** Moving and joining the free ends of open curves (lines, arcs and splines), used by Make Path and the sketch repair fixes. */

export type CurveEnd = "first" | "last";

/** The curves that have two free ends: lines, arcs, fit-point splines and conics. */
export type OpenCurve = Extract<SketchEntity, { kind: "line" | "arc" | "spline" | "conic" }>;

export function isOpenCurve(entity: SketchEntity): entity is OpenCurve {
  return entity.kind === "line" || entity.kind === "arc" || entity.kind === "spline" || entity.kind === "conic";
}

export function curveEnd(entity: OpenCurve, which: CurveEnd): Vec2 {
  if (entity.kind === "spline") return which === "first" ? entity.fitPoints[0]! : entity.fitPoints[entity.fitPoints.length - 1]!;
  return which === "first" ? entity.start : entity.end;
}

/** The curve with one end moved to `to`; an arc keeps its middle point. Undefined if that would make an arc degenerate or collapse a curve. */
export function withCurveEnd(entity: OpenCurve, which: CurveEnd, to: Vec2): SketchEntity | undefined {
  if (entity.kind === "line") {
    const next = which === "first" ? { ...entity, start: to } : { ...entity, end: to };
    return Math.hypot(next.end[0] - next.start[0], next.end[1] - next.start[1]) < 1e-6 ? undefined : next;
  }
  if (entity.kind === "arc") {
    const next = which === "first" ? { ...entity, start: to } : { ...entity, end: to };
    return arcFrame(next) === undefined ? undefined : next;
  }
  if (entity.kind === "conic") {
    // Moving an end of a conic keeps its apex and rho; the curve is refused when the new end leaves it with no bulge.
    const next = which === "first" ? { ...entity, start: to } : { ...entity, end: to };
    return conicProblem(next, 1e-6) === undefined ? next : undefined;
  }
  const points = entity.fitPoints.map((point, index) => ((which === "first" && index === 0) || (which === "last" && index === entity.fitPoints.length - 1) ? to : point));
  return { ...entity, fitPoints: points };
}

/** A coincident relation between two line ends; undefined for arcs and splines, whose ends the solver cannot join. */
export function jointBetween(context: SketchEditContext, a: SketchEntity, aEnd: CurveEnd, b: SketchEntity, bEnd: CurveEnd): WorkbenchSketchConstraint | undefined {
  if (a.kind !== "line" || b.kind !== "line") return undefined;
  const ref = (which: CurveEnd): "start" | "end" => (which === "first" ? "start" : "end");
  return { id: context.newId("constraint"), kind: "coincident", entityIds: [a.id, b.id], points: [ref(aEnd), ref(bEnd)] };
}
