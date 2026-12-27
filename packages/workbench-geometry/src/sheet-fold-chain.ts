import { bendResolverOf, developBend, type BendKResolver, type BendRecord, type BendTable } from "./bend-table.js";
import { DEFAULT_K_FACTOR } from "./sheet-metal.js";

/**
 * A fold chain is a sheet-metal part seen edge on: a run of straight segments joined by bends, each with its own angle, inner
 * radius and direction. A single edge flange is a chain with one bend; a hem is a chain with one or two; a formed enclosure wall
 * is a chain with several. Working in one place means the flat development, the formed cross-section and the refold all agree by
 * construction, which is what lets `refoldChain` return the shape `unfoldChain` came from.
 */

type Point2 = readonly [number, number];

/** Which way a bend turns, seen along the chain: `up` lifts the far side towards the sheet's top face, `down` drops it. */
export type FoldDirection = "up" | "down";

export interface FoldBend {
  /** How far the material turns, in degrees. 180 is a full fold back on itself, as in a hem. */
  readonly angleDeg: number;
  readonly innerRadiusMm: number;
  readonly direction: FoldDirection;
  /** The straight run that follows this bend, measured from the bend's tangent point. */
  readonly afterLengthMm: number;
}

export interface FoldChain {
  readonly thicknessMm: number;
  /** The straight run before the first bend. */
  readonly firstLengthMm: number;
  readonly bends: readonly FoldBend[];
}

export const MAX_FOLD_BENDS = 64;

/** How a bend of a chain appears in the flat blank: where it starts, how long it develops and what it will be folded to. */
export interface FlatBend {
  /** Distance from the start of the blank to where the bend begins. */
  readonly startMm: number;
  readonly allowanceMm: number;
  readonly angleDeg: number;
  readonly innerRadiusMm: number;
  readonly direction: FoldDirection;
  readonly kFactor: number;
}

export interface FlatDevelopment {
  readonly thicknessMm: number;
  readonly flatLengthMm: number;
  /** The straight runs in order: the run before the first bend, then the run after each bend. */
  readonly segmentsMm: readonly number[];
  readonly bends: readonly FlatBend[];
  /** The same bends with the allowance, deduction and setback each was developed with, for the bend report. */
  readonly records: readonly BendRecord[];
}

export type FoldChainResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

/** Checks a chain before anything is built from it, so a bad number is named with its limit instead of making a broken mesh. */
export function foldChainProblem(chain: FoldChain): string | undefined {
  if (!Number.isFinite(chain.thicknessMm) || chain.thicknessMm <= 0 || chain.thicknessMm > 1000) return "The sheet thickness must be above 0 mm and at most 1000 mm.";
  if (!Number.isFinite(chain.firstLengthMm) || chain.firstLengthMm < 0 || chain.firstLengthMm > 100_000) return "The first straight run must be 0 mm or more and at most 100 m.";
  if (chain.bends.length > MAX_FOLD_BENDS) return `A fold chain holds at most ${MAX_FOLD_BENDS} bends; this one has ${chain.bends.length}.`;
  for (let index = 0; index < chain.bends.length; index += 1) {
    const bend = chain.bends[index]!;
    if (!Number.isFinite(bend.angleDeg) || bend.angleDeg <= 0 || bend.angleDeg > 180) return `Bend ${index + 1}: the angle must be above 0° and at most 180°.`;
    if (!Number.isFinite(bend.innerRadiusMm) || bend.innerRadiusMm < 0 || bend.innerRadiusMm > 1000) return `Bend ${index + 1}: the inner radius must be 0 mm or more and at most 1000 mm.`;
    if (!Number.isFinite(bend.afterLengthMm) || bend.afterLengthMm < 0 || bend.afterLengthMm > 100_000) return `Bend ${index + 1}: the run after the bend must be 0 mm or more and at most 100 m.`;
  }
  return undefined;
}

/**
 * Unfolds a chain: the blank is the straight runs laid end to end with each bend replaced by its bend allowance, which is the arc
 * length of the neutral fibre through that bend. `kFactor` is a fixed K-factor, a bend table or a resolver, so a part can be
 * developed either with one value or with a table row per thickness and radius.
 */
export function unfoldChain(chain: FoldChain, kFactor: number | BendKResolver | BendTable): FoldChainResult<FlatDevelopment> {
  const problem = foldChainProblem(chain);
  if (problem !== undefined) return { ok: false, message: problem };
  const resolve: BendKResolver = typeof kFactor === "function" ? kFactor : bendResolverOf(kFactor);
  const segments: number[] = [chain.firstLengthMm];
  const bends: FlatBend[] = [];
  const records: BendRecord[] = [];
  let along = chain.firstLengthMm;
  for (const bend of chain.bends) {
    const record = developBend(resolve, chain.thicknessMm, bend.innerRadiusMm, bend.angleDeg);
    records.push(record);
    bends.push({ startMm: along, allowanceMm: record.bendAllowanceMm, angleDeg: bend.angleDeg, innerRadiusMm: bend.innerRadiusMm, direction: bend.direction, kFactor: record.kFactor });
    along += record.bendAllowanceMm + bend.afterLengthMm;
    segments.push(bend.afterLengthMm);
  }
  return { ok: true, value: { thicknessMm: chain.thicknessMm, flatLengthMm: along, segmentsMm: segments, bends, records } };
}

/**
 * Refolds a flat development into the chain it came from. The blank keeps every bend's angle, radius and direction, so folding
 * it again is reading those back in order; this is the inverse of `unfoldChain` and the two together are what the round-trip
 * test checks.
 */
export function refoldChain(flat: FlatDevelopment): FoldChainResult<FoldChain> {
  if (flat.segmentsMm.length !== flat.bends.length + 1) return { ok: false, message: `A flat development of ${flat.bends.length} bends needs ${flat.bends.length + 1} straight runs; this one has ${flat.segmentsMm.length}.` };
  const bends: FoldBend[] = flat.bends.map((bend, index) => ({
    angleDeg: bend.angleDeg, innerRadiusMm: bend.innerRadiusMm, direction: bend.direction, afterLengthMm: flat.segmentsMm[index + 1]!
  }));
  const chain: FoldChain = { thicknessMm: flat.thicknessMm, firstLengthMm: flat.segmentsMm[0]!, bends };
  const problem = foldChainProblem(chain);
  return problem === undefined ? { ok: true, value: chain } : { ok: false, message: problem };
}

/** One straight run of a formed chain, as the walk laid it out: the two ends of the face the chain starts on and of the far face. */
export interface FoldRun {
  readonly startMm: Point2;
  readonly endMm: Point2;
  readonly lengthMm: number;
  /** Unit direction of the run, and the unit normal from the start face towards the far face. */
  readonly directionMm: Point2;
  readonly normalMm: Point2;
}

export interface FoldWalk {
  /** The chain's near face (where the walk starts, offset 0) from the first point to the last, following every bend. */
  readonly nearFaceMm: readonly Point2[];
  /** The far face, one thickness away, in the same order. */
  readonly farFaceMm: readonly Point2[];
  /** The straight runs, in order, as placed by the walk. */
  readonly runs: readonly FoldRun[];
  /** The neutral fibre through the whole chain: the straight runs plus each bend's arc at radius (r + K × t). */
  readonly neutralLengthMm: number;
}

const rotate = (point: Point2, centre: Point2, angleRad: number): Point2 => {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const dx = point[0] - centre[0];
  const dy = point[1] - centre[1];
  return [centre[0] + dx * cos - dy * sin, centre[1] + dx * sin + dy * cos];
};

const spin = (vector: Point2, angleRad: number): Point2 => {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return [vector[0] * cos - vector[1] * sin, vector[0] * sin + vector[1] * cos];
};

/**
 * Walks a formed chain in its own cross-section plane: it starts at the origin running along +u with the far face at +v, and
 * follows each straight run and each bend. An `up` bend turns the frame towards the far face, so its centre sits (t + r) away on
 * that side and the near face runs on the outside of the bend; a `down` bend turns the other way. `kFactors` gives the neutral
 * fibre per bend, which is only needed for the neutral length, and defaults to the chain's own development.
 */
export function walkFoldChain(chain: FoldChain, kFactors?: readonly number[], arcStepDeg = 7.5): FoldChainResult<FoldWalk> {
  const problem = foldChainProblem(chain);
  if (problem !== undefined) return { ok: false, message: problem };
  const t = chain.thicknessMm;
  let point: Point2 = [0, 0];
  let direction: Point2 = [1, 0];
  let normal: Point2 = [0, 1];
  const near: Point2[] = [];
  const far: Point2[] = [];
  const runs: FoldRun[] = [];
  let neutral = 0;
  const addRun = (lengthMm: number): void => {
    const start = point;
    const next: Point2 = [point[0] + direction[0] * lengthMm, point[1] + direction[1] * lengthMm];
    near.push(start, next);
    far.push([start[0] + normal[0] * t, start[1] + normal[1] * t], [next[0] + normal[0] * t, next[1] + normal[1] * t]);
    runs.push({ startMm: start, endMm: next, lengthMm, directionMm: direction, normalMm: normal });
    neutral += lengthMm;
    point = next;
  };
  addRun(chain.firstLengthMm);
  chain.bends.forEach((bend, index) => {
    const up = bend.direction === "up";
    const r = bend.innerRadiusMm;
    // The bend's centre lies on the side the chain turns towards: (t + r) from the near face when it turns away from it, r when
    // it turns towards it. The face nearer the centre is the bend's inner face, which is what `innerRadiusMm` measures.
    const offset = up ? t + r : -r;
    const centre: Point2 = [point[0] + normal[0] * offset, point[1] + normal[1] * offset];
    const sweep = (bend.angleDeg * Math.PI / 180) * (up ? 1 : -1);
    const steps = Math.max(1, Math.ceil(bend.angleDeg / arcStepDeg));
    for (let step = 1; step <= steps; step += 1) {
      const angle = (sweep * step) / steps;
      const onNear = rotate(point, centre, angle);
      const turnedNormal = spin(normal, angle);
      near.push(onNear);
      far.push([onNear[0] + turnedNormal[0] * t, onNear[1] + turnedNormal[1] * t]);
    }
    point = rotate(point, centre, sweep);
    direction = spin(direction, sweep);
    normal = spin(normal, sweep);
    const k = kFactors?.[index] ?? DEFAULT_K_FACTOR;
    neutral += (bend.angleDeg * Math.PI / 180) * (r + k * t);
    addRun(bend.afterLengthMm);
  });
  return { ok: true, value: { nearFaceMm: near, farFaceMm: far, runs, neutralLengthMm: neutral } };
}

/**
 * The closed cross-section of a formed chain: the near face out and the far face back. This is what the tessellators extrude to
 * make the solid, so the mesh and the flat pattern are two readings of the same walk.
 */
export function foldChainSection(chain: FoldChain, arcStepDeg = 7.5): FoldChainResult<readonly Point2[]> {
  const walked = walkFoldChain(chain, undefined, arcStepDeg);
  if (!walked.ok) return walked;
  const { nearFaceMm, farFaceMm } = walked.value;
  const points: Point2[] = [];
  const push = (candidate: Point2): void => {
    const last = points[points.length - 1];
    if (last !== undefined && Math.hypot(last[0] - candidate[0], last[1] - candidate[1]) < 1e-9) return;
    points.push(candidate);
  };
  for (const candidate of nearFaceMm) push(candidate);
  for (let index = farFaceMm.length - 1; index >= 0; index -= 1) push(farFaceMm[index]!);
  // The first and last points of a closed loop must not coincide, or the extruder makes a zero-area side wall there.
  const first = points[0];
  const last = points[points.length - 1];
  if (first !== undefined && last !== undefined && points.length > 2 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9) points.pop();
  return { ok: true, value: points };
}

/**
 * The outside dimensions of a formed chain, measured from the geometry rather than from any formula: each is the distance between
 * the points where the outside faces either side of a bend, extended, would meet. Flat length = sum of outside dimensions − sum of
 * bend deductions is the press-brake identity, and measuring the apexes this way is what makes checking it a real test.
 *
 * A 180° bend has no apex (the two outside faces are parallel), so a chain containing one has no outside dimensions.
 */
export function foldChainOutsideDimensions(chain: FoldChain): FoldChainResult<readonly number[]> {
  const walked = walkFoldChain(chain);
  if (!walked.ok) return walked;
  if (chain.bends.some((bend) => bend.angleDeg >= 180 - 1e-9)) return { ok: false, message: "A 180° bend has no outside apex, so the outside-dimension method does not apply to this chain." };
  const runs = walked.value.runs;
  // The outside face of a run is the one away from the centre of the bend that follows it; taking the apex on each run's own
  // outside line keeps the measurement on the faces a brake operator reads.
  const apexes: Point2[] = [];
  for (let index = 0; index + 1 < runs.length; index += 1) {
    const before = runs[index]!;
    const after = runs[index + 1]!;
    const bend = chain.bends[index]!;
    const side = bend.direction === "up" ? 0 : chain.thicknessMm;
    const a: Point2 = [before.endMm[0] + before.normalMm[0] * side, before.endMm[1] + before.normalMm[1] * side];
    const b: Point2 = [after.startMm[0] + after.normalMm[0] * side, after.startMm[1] + after.normalMm[1] * side];
    const cross = before.directionMm[0] * after.directionMm[1] - before.directionMm[1] * after.directionMm[0];
    if (Math.abs(cross) < 1e-12) return { ok: false, message: `Bend ${index + 1} leaves the two faces parallel, so they have no apex.` };
    const reach = ((b[0] - a[0]) * after.directionMm[1] - (b[1] - a[1]) * after.directionMm[0]) / cross;
    apexes.push([a[0] + before.directionMm[0] * reach, a[1] + before.directionMm[1] * reach]);
  }
  // Each run's outside dimension runs from the apex at its start to the apex at its end, measured along the run itself. Two
  // bends that turn opposite ways put their apexes on opposite faces, and projecting along the run is what keeps the dimension
  // right there: both faces are parallel to the run, so the offset between them does not change the distance along it.
  const dimensions: number[] = [];
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index]!;
    const alongOf = (point: Point2): number => (point[0] - run.startMm[0]) * run.directionMm[0] + (point[1] - run.startMm[1]) * run.directionMm[1];
    const startApex = index === 0 ? 0 : alongOf(apexes[index - 1]!);
    const endApex = index + 1 === runs.length ? run.lengthMm : alongOf(apexes[index]!);
    dimensions.push(endApex - startApex);
  }
  return { ok: true, value: dimensions };
}
