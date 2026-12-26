import {
  CONIC_RHO_DEFAULT,
  CONIC_RHO_MAX,
  CONIC_RHO_MIN,
  conicClassOf,
  conicProblem,
  conicRhoFromPoint,
  conicShoulderPoint,
  type SketchEntity,
  type Vec2,
  type WorkbenchResult
} from "../../workbench-core/src/index.js";
import { badShape, type ShapeIds, type SketchShape } from "./curve-math.js";
import { sketchPointsProblem } from "./entity-limits.js";

/**
 * The Conic Curve tool: three clicks place the start, the end and the apex (the point where the two end tangents meet); a fourth point, the
 * shoulder, sets rho. The shoulder is a point of the curve itself (the curve's middle), so the tool reads rho from where it is put: the nearest
 * point on the line from the middle of the chord to the apex, as a share of that line. A plain click on the apex takes the default rho of 0.5
 * (a parabola); pressing on the apex and dragging sets rho while the pointer moves, and releasing places it.
 *
 * Everything here is plain geometry so the canvas stays thin and the steps can be tested without it.
 */

/** How many points the tool takes: start, end, apex, shoulder. */
export const CONIC_TOOL_POINTS = 4;

/** How far (in screen pixels) a press on the apex must travel before it is a drag that sets rho; a shorter press is a plain click that keeps rho at 0.5. */
export const CONIC_DRAG_PIXELS = 5;

/** The clicks to put in the status line, in order. */
export const CONIC_TOOL_PROMPTS: readonly string[] = [
  "start of the conic",
  "end of the conic",
  "the apex, where the end tangents meet (drag from here to set rho, or click to keep 0.5; or type rho)",
  "the shoulder, the point the curve passes through between the chord and the apex (or type rho from 0.01 to 0.99)"
];

/** The rho a shoulder point stands for, clamped to the range a conic may hold; undefined when the apex is on the middle of the chord. */
export function conicRhoOfShoulder(start: Vec2, end: Vec2, apex: Vec2, shoulder: Vec2): number | undefined {
  return conicRhoFromPoint(start, end, apex, shoulder);
}

/** The shoulder point that gives `rho`: where the fourth point goes to make that rho (typed input and the default use it). */
export function shoulderForRho(start: Vec2, end: Vec2, apex: Vec2, rho: number): Vec2 {
  return conicShoulderPoint({ start, end, apex, rho });
}

/** A short plain description of what a rho gives, for the status line and the inspector: "ellipse arc", "parabola", "hyperbola arc". */
export function describeConicRho(rho: number): string {
  const kind = conicClassOf(rho);
  return kind === "ellipse" ? "ellipse arc" : kind === "hyperbola" ? "hyperbola arc" : "parabola";
}

/**
 * The conic the tool places from its clicks: the first three are start, end and apex; the fourth, when there is one, is the shoulder that
 * sets rho (without it rho is 0.5). A fourth point that gives a rho outside 0.01 to 0.99 is held at the nearer limit, and the tool says so
 * only by the curve it draws: the canvas shows the same limit while the pointer moves.
 */
export function buildConicShape(points: readonly Vec2[], ids: ShapeIds): WorkbenchResult<SketchShape> {
  if (points.length < 3 || points.length > CONIC_TOOL_POINTS) return badShape(`A conic takes a start, an end and an apex, then a shoulder point (${points.length} given).`, "Place the remaining points or press Esc to cancel.");
  const unusable = sketchPointsProblem(points);
  if (unusable !== undefined) return badShape(unusable);
  const [start, end, apex] = points as readonly [Vec2, Vec2, Vec2];
  let rho = CONIC_RHO_DEFAULT;
  if (points.length === CONIC_TOOL_POINTS) {
    const read = conicRhoOfShoulder(start, end, apex, points[3]!);
    if (read === undefined) return badShape("The apex is on the middle of the chord, so there is no direction to measure rho along. Move the apex off the chord's middle.");
    rho = read;
  }
  rho = Math.min(CONIC_RHO_MAX, Math.max(CONIC_RHO_MIN, Math.round(rho * 10000) / 10000));
  const problem = conicProblem({ start, end, apex, rho }, 0.1);
  if (problem !== undefined) return badShape(`A conic ${problem}`);
  const entity: SketchEntity = { id: ids.entity(), kind: "conic", start, end, apex, rho, construction: false };
  return { ok: true, value: { entities: [entity], constraints: [] } };
}

/** What happens when the pointer is released after pressing on the apex. */
export type ConicGestureOutcome =
  /** A plain click: the conic is placed at the default rho. */
  | { readonly kind: "default" }
  /** A drag: the conic is placed with the shoulder at the release point. */
  | { readonly kind: "shoulder"; readonly point: Vec2 };

/** Reads the release of a press on the apex: a press that travelled less than CONIC_DRAG_PIXELS is a click (default rho), a longer one a drag (rho from the release point). */
export function conicGestureOutcome(startClient: readonly [number, number], endClient: readonly [number, number], releasedAt: Vec2): ConicGestureOutcome {
  const travelled = Math.hypot(endClient[0] - startClient[0], endClient[1] - startClient[1]);
  return travelled < CONIC_DRAG_PIXELS ? { kind: "default" } : { kind: "shoulder", point: releasedAt };
}
