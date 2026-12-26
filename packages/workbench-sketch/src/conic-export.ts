import { conicSubArc, conicWeight, type ConicShape, type Vec2 } from "../../workbench-core/src/index.js";

/**
 * How a conic leaves the sketch for other programs.
 *
 * DXF takes it exactly: a SPLINE of degree 2 with three control points (start, apex, end), the knots 0 0 0 1 1 1 and the weights 1, w and 1,
 * where w = rho / (1 - rho). That is the rational quadratic Bezier the sketch itself uses, so a reader that understands NURBS draws the same curve.
 *
 * SVG has no rational curve, so the conic is written as a chain of ordinary quadratic Bezier segments (Q). A conic with rho = 0.5 is a parabola
 * and one segment is exact; any other rho is cut into the fewest equal pieces (1, 2, 4 ... up to 64) whose quadratic stand-ins pass within
 * `toleranceMm` of the true curve at the middle of every piece (where the stand-in strays furthest).
 */

export interface QuadraticPiece {
  readonly start: Vec2;
  readonly control: Vec2;
  readonly end: Vec2;
}

export interface ConicQuadraticChain {
  readonly pieces: readonly QuadraticPiece[];
  /** The largest distance, at the middle of a piece, between the quadratic and the true conic. Zero for a parabola. */
  readonly maxErrorMm: number;
}

export const SVG_CONIC_TOLERANCE_MM = 0.005;
const MAX_PIECES = 64;

/** The data a DXF SPLINE needs to hold the conic exactly. */
export function conicAsRationalSpline(conic: ConicShape): { readonly degree: 2; readonly knots: readonly number[]; readonly controls: readonly Vec2[]; readonly weights: readonly number[] } {
  return { degree: 2, knots: [0, 0, 0, 1, 1, 1], controls: [conic.start, conic.apex, conic.end], weights: [1, conicWeight(conic.rho), 1] };
}

/** The conic as a chain of quadratic Beziers (see above). */
export function conicAsQuadraticChain(conic: ConicShape, toleranceMm: number = SVG_CONIC_TOLERANCE_MM): ConicQuadraticChain {
  let best: ConicQuadraticChain | undefined;
  for (let count = 1; count <= MAX_PIECES; count *= 2) {
    const pieces: QuadraticPiece[] = [];
    let worst = 0;
    for (let index = 0; index < count; index += 1) {
      const arc = conicSubArc(conic, index / count, (index + 1) / count);
      pieces.push({ start: arc.start, control: arc.apex, end: arc.end });
      // The shoulder of the true sub-arc against the middle of the quadratic with the same control point.
      const w = conicWeight(arc.rho);
      const shoulder: Vec2 = [(((arc.start[0] + arc.end[0]) / 2) + w * arc.apex[0]) / (1 + w), (((arc.start[1] + arc.end[1]) / 2) + w * arc.apex[1]) / (1 + w)];
      const quadratic: Vec2 = [(arc.start[0] + 2 * arc.apex[0] + arc.end[0]) / 4, (arc.start[1] + 2 * arc.apex[1] + arc.end[1]) / 4];
      worst = Math.max(worst, Math.hypot(shoulder[0] - quadratic[0], shoulder[1] - quadratic[1]));
    }
    best = { pieces, maxErrorMm: worst };
    if (worst <= toleranceMm) break;
  }
  return best!;
}
