import {
  alignmentOffsetMm, weldmentSection, type WeldmentAlignment, type WeldmentProfile, type WeldmentSection
} from "./weldment-profile.js";

/**
 * Structural members: a profile carried along a straight run between two points, with each end left square, mitred on a plane or
 * coped around a round member it butts into. A member is built in its own frame (x across the profile's width, y up its depth,
 * z along the run) and the trims are applied by moving the end vertices along z, which is how a brake-cut or saw-cut end actually
 * behaves: the cut is a surface the section is swept onto, not a Boolean against another solid. That keeps the mesh closed and
 * keeps the long and short points of the cut exact, which is what the cut list is measured from.
 */

type Vec3 = readonly [number, number, number];
type Point2 = readonly [number, number];

const unit3 = (vector: Vec3): Vec3 => {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  return length < 1e-12 ? [0, 0, 0] : [vector[0] / length, vector[1] / length, vector[2] / length];
};
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a: Vec3, factor: number): Vec3 => [a[0] * factor, a[1] * factor, a[2] * factor];

/** How one end of a member is finished. */
export type WeldmentEndTrim =
  | { readonly kind: "square" }
  | {
    /** Cut on a plane: a mitre at a corner, or the face of another member the end butts against. */
    readonly kind: "mitre";
    readonly planeNormalMm: Vec3;
    readonly planePointMm: Vec3;
  }
  | {
    /** Coped (fish-mouthed) around a round member: the end is swept onto that member's outside surface. */
    readonly kind: "cope";
    readonly throughOriginMm: Vec3;
    readonly throughAxisMm: Vec3;
    readonly throughRadiusMm: number;
  };

export interface WeldmentMemberSpec {
  readonly profile: WeldmentProfile;
  readonly startMm: Vec3;
  readonly endMm: Vec3;
  /** Turn of the profile about the run, in degrees; 0 puts the profile's y axis as close to world +Z as the run allows. */
  readonly rotationDeg?: number;
  /** Which point of the profile's bounding box sits on the run. */
  readonly alignment?: WeldmentAlignment;
  readonly startTrim?: WeldmentEndTrim;
  readonly endTrim?: WeldmentEndTrim;
  /** Extra length past the run's own end points, as when a leg runs on below a frame. */
  readonly startExtendMm?: number;
  readonly endExtendMm?: number;
}

export interface WeldmentMemberFrame {
  /** Unit vector along the run, from start to end. */
  readonly axisMm: Vec3;
  /** Unit vector across the profile's width, and up its depth. */
  readonly widthAxisMm: Vec3;
  readonly depthAxisMm: Vec3;
  /** Where the run's zero sits once the start extension is taken off. */
  readonly originMm: Vec3;
  readonly runLengthMm: number;
}

export interface WeldmentMemberMesh {
  readonly positionsMm: readonly number[];
  readonly indices: readonly number[];
  readonly frame: WeldmentMemberFrame;
  /** Length along the run between the trimmed ends, measured on the member's own axis. */
  readonly lengthMm: number;
  /** The longest and shortest distance between the two cut faces, which is what a saw is set from. */
  readonly longPointMm: number;
  readonly shortPointMm: number;
  /** How far each cut leans off square, in degrees: 0 is a square cut and 45 is the mitre of a right-angled corner. */
  readonly startAngleDeg: number;
  readonly endAngleDeg: number;
  /** How each end was finished, so a cut list can say "cope" where no saw angle applies. */
  readonly startTreatment: WeldmentEndTrim["kind"];
  readonly endTreatment: WeldmentEndTrim["kind"];
  readonly notes: readonly string[];
}

export type WeldmentMemberResult = { readonly ok: true; readonly member: WeldmentMemberMesh } | { readonly ok: false; readonly message: string };

/**
 * The member's own frame. The profile's depth axis is laid as close to world +Z as the run allows, so a beam's web stands upright
 * without the caller having to say so; a run that is itself vertical falls back to world +Y, because +Z gives no direction there.
 */
export function weldmentMemberFrame(startMm: Vec3, endMm: Vec3, rotationDeg = 0): WeldmentMemberFrame | undefined {
  const delta: Vec3 = [endMm[0] - startMm[0], endMm[1] - startMm[1], endMm[2] - startMm[2]];
  const runLengthMm = Math.hypot(delta[0], delta[1], delta[2]);
  if (!(runLengthMm > 1e-6)) return undefined;
  const axis = unit3(delta);
  const reference: Vec3 = Math.abs(axis[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1];
  const width = unit3(cross3(reference, axis));
  const depth = unit3(cross3(axis, width));
  const turn = rotationDeg * Math.PI / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return {
    axisMm: axis,
    widthAxisMm: [width[0] * cos + depth[0] * sin, width[1] * cos + depth[1] * sin, width[2] * cos + depth[2] * sin],
    depthAxisMm: [depth[0] * cos - width[0] * sin, depth[1] * cos - width[1] * sin, depth[2] * cos - width[2] * sin],
    originMm: startMm,
    runLengthMm
  };
}

/**
 * The unit normal of the plane that bisects a corner, for a member arriving along `intoMm` and one leaving along `outOfMm`.
 *
 * The sum of the two run directions is the normal, not their difference: the cut face has to lean towards the corner's outside, so
 * that each member's long point is on the outside of the frame and its short point on the inside, the way a mitre is really sawn.
 * Two members that double back on each other sum to nothing and have no bisector, which is the one case this cannot answer.
 */
export function mitrePlaneNormal(intoMm: Vec3, outOfMm: Vec3): Vec3 | undefined {
  const into = unit3(intoMm);
  const outOf = unit3(outOfMm);
  const sum: Vec3 = [into[0] + outOf[0], into[1] + outOf[1], into[2] + outOf[2]];
  if (Math.hypot(sum[0], sum[1], sum[2]) < 1e-6) return undefined;
  const normal = unit3(sum);
  return Math.hypot(normal[0], normal[1], normal[2]) < 0.5 ? undefined : normal;
}

/** How far a member's section reaches in a direction, measured from its own run: the support of the section in that direction. */
export function sectionReachMm(profile: WeldmentProfile, frame: WeldmentMemberFrame, alignment: WeldmentAlignment, directionMm: Vec3): number | undefined {
  const section = weldmentSection(profile);
  if (!section.ok) return undefined;
  const offset = alignmentOffsetMm(profile, alignment);
  let reach = 0;
  for (const point of section.section.outerMm) {
    const world: Vec3 = [
      frame.widthAxisMm[0] * (point[0] + offset[0]) + frame.depthAxisMm[0] * (point[1] + offset[1]),
      frame.widthAxisMm[1] * (point[0] + offset[0]) + frame.depthAxisMm[1] * (point[1] + offset[1]),
      frame.widthAxisMm[2] * (point[0] + offset[0]) + frame.depthAxisMm[2] * (point[1] + offset[1])
    ];
    reach = Math.max(reach, dot3(world, unit3(directionMm)));
  }
  return reach;
}

/** The axial move of a section point for a trim, or a reason the trim cannot be made there. */
type TrimOffset = { readonly ok: true; readonly offsetMm: number } | { readonly ok: false; readonly message: string };

function planeOffset(pointMm: Vec3, axisMm: Vec3, trim: { readonly planeNormalMm: Vec3; readonly planePointMm: Vec3 }): TrimOffset {
  const normal = unit3(trim.planeNormalMm);
  const along = dot3(axisMm, normal);
  if (Math.abs(along) < 1e-6) return { ok: false, message: "The cut plane runs along the member, so it cannot cut its end." };
  const toPlane: Vec3 = [trim.planePointMm[0] - pointMm[0], trim.planePointMm[1] - pointMm[1], trim.planePointMm[2] - pointMm[2]];
  return { ok: true, offsetMm: dot3(toPlane, normal) / along };
}

function copeOffset(pointMm: Vec3, axisMm: Vec3, end: "start" | "end", trim: { readonly throughOriginMm: Vec3; readonly throughAxisMm: Vec3; readonly throughRadiusMm: number }): TrimOffset {
  const through = unit3(trim.throughAxisMm);
  if (Math.hypot(through[0], through[1], through[2]) < 0.5) return { ok: false, message: "The member being coped into has no direction." };
  // Going inwards from the end, the first place the point meets the through member's surface is where the cope cuts it.
  const outward: Vec3 = end === "start" ? scale3(axisMm, -1) : axisMm;
  const toPoint: Vec3 = [pointMm[0] - trim.throughOriginMm[0], pointMm[1] - trim.throughOriginMm[1], pointMm[2] - trim.throughOriginMm[2]];
  const perpOf = (vector: Vec3): Vec3 => {
    const along = dot3(vector, through);
    return [vector[0] - through[0] * along, vector[1] - through[1] * along, vector[2] - through[2] * along];
  };
  const base = perpOf(toPoint);
  const step = perpOf(outward);
  const a = dot3(step, step);
  if (a < 1e-12) return { ok: false, message: "The member runs parallel to the one it is coped into, so there is nothing to cope around." };
  const b = 2 * dot3(base, step);
  const c = dot3(base, base) - trim.throughRadiusMm * trim.throughRadiusMm;
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return { ok: true, offsetMm: 0 };
  const root = Math.sqrt(discriminant);
  const candidates = [(-b - root) / (2 * a), (-b + root) / (2 * a)].filter((value) => value <= 1e-9);
  if (candidates.length === 0) return { ok: true, offsetMm: 0 };
  const retreat = Math.max(...candidates);
  return { ok: true, offsetMm: retreat * (end === "start" ? -1 : 1) };
}

/**
 * Builds a member's solid. The section is swept along the run and each end is then cut: every vertex of that end moves along the
 * run until it lies on the cut surface, so a mitre stays a flat face and a cope stays the saddle it would be cut as.
 */
export function buildWeldmentMember(spec: WeldmentMemberSpec): WeldmentMemberResult {
  const frame = weldmentMemberFrame(spec.startMm, spec.endMm, spec.rotationDeg ?? 0);
  if (frame === undefined) return { ok: false, message: "A member needs two different end points." };
  const built = weldmentSection(spec.profile);
  if (!built.ok) return { ok: false, message: built.message };
  const startExtend = spec.startExtendMm ?? 0;
  const endExtend = spec.endExtendMm ?? 0;
  if (!Number.isFinite(startExtend) || !Number.isFinite(endExtend) || startExtend < 0 || endExtend < 0 || startExtend > 100_000 || endExtend > 100_000) {
    return { ok: false, message: "A member's end extensions must be 0 mm or more and at most 100 m." };
  }
  const alignment = spec.alignment ?? "centre";
  const offset = alignmentOffsetMm(spec.profile, alignment);
  const section: WeldmentSection = built.section;
  if (section.innerMm !== undefined && section.innerMm.length !== section.outerMm.length) {
    return { ok: false, message: "A hollow profile needs its bore drawn with one point per outer point." };
  }
  const originMm: Vec3 = add3(spec.startMm, scale3(frame.axisMm, -startExtend));
  const span = frame.runLengthMm + startExtend + endExtend;
  const worldOf = (point: Point2, along: number): Vec3 => {
    const x = point[0] + offset[0];
    const y = point[1] + offset[1];
    return [
      originMm[0] + frame.widthAxisMm[0] * x + frame.depthAxisMm[0] * y + frame.axisMm[0] * along,
      originMm[1] + frame.widthAxisMm[1] * x + frame.depthAxisMm[1] * y + frame.axisMm[1] * along,
      originMm[2] + frame.widthAxisMm[2] * x + frame.depthAxisMm[2] * y + frame.axisMm[2] * along
    ];
  };
  const notes: string[] = [];
  const offsetFor = (point: Point2, end: "start" | "end"): TrimOffset => {
    const trim = end === "start" ? spec.startTrim : spec.endTrim;
    if (trim === undefined || trim.kind === "square") return { ok: true, offsetMm: 0 };
    const at = worldOf(point, end === "start" ? 0 : span);
    return trim.kind === "mitre" ? planeOffset(at, frame.axisMm, trim) : copeOffset(at, frame.axisMm, end, trim);
  };
  const loops = section.innerMm === undefined ? [section.outerMm] : [section.outerMm, section.innerMm];
  const startAlong: number[][] = [];
  const endAlong: number[][] = [];
  for (const loop of loops) {
    const starts: number[] = [];
    const ends: number[] = [];
    for (const point of loop) {
      const low = offsetFor(point, "start");
      if (!low.ok) return { ok: false, message: low.message };
      const high = offsetFor(point, "end");
      if (!high.ok) return { ok: false, message: high.message };
      starts.push(low.offsetMm);
      ends.push(span + high.offsetMm);
    }
    startAlong.push(starts);
    endAlong.push(ends);
  }
  const allStarts = startAlong.flat();
  const allEnds = endAlong.flat();
  const longPointMm = Math.max(...allEnds) - Math.min(...allStarts);
  const shortPointMm = Math.min(...allEnds) - Math.max(...allStarts);
  if (!(shortPointMm > 1e-3)) {
    return { ok: false, message: `The cuts at the two ends meet: this member is ${Math.max(0, shortPointMm).toFixed(2)} mm long at its shortest point, so there is nothing left of it.` };
  }
  if (spec.startTrim?.kind === "cope" && allStarts.every((value) => Math.abs(value) < 1e-9)) notes.push("The cope at the start does not reach the member it butts into; that end is left square.");
  if (spec.endTrim?.kind === "cope" && allEnds.every((value) => Math.abs(value - span) < 1e-9)) notes.push("The cope at the end does not reach the member it butts into; that end is left square.");
  const positions: number[] = [];
  const indices: number[] = [];
  const ringStart: number[] = [];
  for (let loopIndex = 0; loopIndex < loops.length; loopIndex += 1) {
    const loop = loops[loopIndex]!;
    ringStart.push(positions.length / 3);
    for (let point = 0; point < loop.length; point += 1) {
      const low = worldOf(loop[point]!, startAlong[loopIndex]![point]!);
      positions.push(low[0], low[1], low[2]);
    }
    for (let point = 0; point < loop.length; point += 1) {
      const high = worldOf(loop[point]!, endAlong[loopIndex]![point]!);
      positions.push(high[0], high[1], high[2]);
    }
  }
  const outerCount = section.outerMm.length;
  const outerBase = ringStart[0]!;
  // Side walls. The section loops run anticlockwise seen along the run, so an outer wall winds one way and the bore the other.
  for (let loopIndex = 0; loopIndex < loops.length; loopIndex += 1) {
    const loop = loops[loopIndex]!;
    const base = ringStart[loopIndex]!;
    const bore = loopIndex > 0;
    for (let point = 0; point < loop.length; point += 1) {
      const next = (point + 1) % loop.length;
      const a = base + point;
      const b = base + next;
      const aTop = base + loop.length + point;
      const bTop = base + loop.length + next;
      if (bore) indices.push(a, bTop, b, a, aTop, bTop);
      else indices.push(a, b, bTop, a, bTop, aTop);
    }
  }
  if (section.innerMm === undefined) {
    const fan = triangulateLoop(section.outerMm);
    if (fan === undefined) return { ok: false, message: `The ${spec.profile.label} section could not be closed off at its ends.` };
    for (let corner = 0; corner + 2 < fan.length; corner += 3) {
      const [a, b, c] = [fan[corner]!, fan[corner + 1]!, fan[corner + 2]!];
      // The start face looks back along the run, so its triangles are wound the other way from the end face.
      indices.push(outerBase + a, outerBase + c, outerBase + b);
      indices.push(outerBase + outerCount + a, outerBase + outerCount + b, outerBase + outerCount + c);
    }
  } else {
    const innerBase = ringStart[1]!;
    for (let point = 0; point < outerCount; point += 1) {
      const next = (point + 1) % outerCount;
      const outerLow = outerBase + point;
      const outerLowNext = outerBase + next;
      const innerLow = innerBase + point;
      const innerLowNext = innerBase + next;
      indices.push(outerLow, innerLow, innerLowNext, outerLow, innerLowNext, outerLowNext);
      const outerHigh = outerBase + outerCount + point;
      const outerHighNext = outerBase + outerCount + next;
      const innerHigh = innerBase + outerCount + point;
      const innerHighNext = innerBase + outerCount + next;
      indices.push(outerHigh, innerHighNext, innerHigh, outerHigh, outerHighNext, innerHighNext);
    }
  }
  // A cut's angle is how far its plane leans off square to the run; a cope is a saddle, not a plane, so it has no such angle.
  const angleOf = (trim: WeldmentEndTrim | undefined): number => {
    if (trim === undefined || trim.kind !== "mitre") return 0;
    const lean = Math.acos(Math.max(0, Math.min(1, Math.abs(dot3(frame.axisMm, unit3(trim.planeNormalMm))))));
    return lean * 180 / Math.PI;
  };
  // A butt is cut on a plane square to the run, so it is reported as the square cut the saw makes rather than as a mitre of 0 degrees.
  const treatmentOf = (trim: WeldmentEndTrim | undefined, angleDeg: number): WeldmentEndTrim["kind"] =>
    trim === undefined ? "square" : trim.kind === "mitre" && angleDeg < 1e-6 ? "square" : trim.kind;
  const onAxis: Point2 = [-offset[0], -offset[1]];
  const axisStart = offsetFor(onAxis, "start");
  const axisEnd = offsetFor(onAxis, "end");
  if (!axisStart.ok) return { ok: false, message: axisStart.message };
  if (!axisEnd.ok) return { ok: false, message: axisEnd.message };
  return {
    ok: true,
    member: {
      positionsMm: positions, indices, frame,
      lengthMm: span + axisEnd.offsetMm - axisStart.offsetMm,
      longPointMm, shortPointMm,
      startAngleDeg: angleOf(spec.startTrim), endAngleDeg: angleOf(spec.endTrim),
      startTreatment: treatmentOf(spec.startTrim, angleOf(spec.startTrim)), endTreatment: treatmentOf(spec.endTrim, angleOf(spec.endTrim)),
      notes
    }
  };
}

/**
 * Ear clipping for an open section's end face. The sections in the library are simple polygons with no holes, so clipping the
 * convex-most ear each time is enough and avoids the long thin triangles a plain fan would leave in a channel or an I.
 */
function triangulateLoop(loop: readonly Point2[]): readonly number[] | undefined {
  if (loop.length < 3) return undefined;
  const indices = loop.map((_point, index) => index);
  const area = (a: Point2, b: Point2, c: Point2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let twice = 0;
  for (let index = 0; index < loop.length; index += 1) {
    const a = loop[index]!;
    const b = loop[(index + 1) % loop.length]!;
    twice += a[0] * b[1] - b[0] * a[1];
  }
  const sign = twice >= 0 ? 1 : -1;
  const inside = (point: Point2, a: Point2, b: Point2, c: Point2): boolean => {
    const first = area(a, b, point) * sign;
    const second = area(b, c, point) * sign;
    const third = area(c, a, point) * sign;
    // On an edge counts as inside. An I section has four flange corners on one line, and an ear whose side runs through one of
    // them leaves a sliver behind that no further ear can be cut from, and a gap between the end face and the side wall there.
    return first >= -1e-9 && second >= -1e-9 && third >= -1e-9;
  };
  const out: number[] = [];
  let guard = loop.length * loop.length + 16;
  while (indices.length > 3 && guard > 0) {
    guard -= 1;
    let clipped = false;
    for (let position = 0; position < indices.length; position += 1) {
      const ia = indices[(position + indices.length - 1) % indices.length]!;
      const ib = indices[position]!;
      const ic = indices[(position + 1) % indices.length]!;
      const a = loop[ia]!;
      const b = loop[ib]!;
      const c = loop[ic]!;
      if (area(a, b, c) * sign <= 1e-12) continue;
      if (indices.some((other) => other !== ia && other !== ib && other !== ic && inside(loop[other]!, a, b, c))) continue;
      out.push(ia, ib, ic);
      indices.splice(position, 1);
      clipped = true;
      break;
    }
    if (!clipped) return undefined;
  }
  if (indices.length !== 3) return undefined;
  out.push(indices[0]!, indices[1]!, indices[2]!);
  if (sign === 1) return out;
  // The clipping ran in the loop's own winding; the caller expects anticlockwise, so a clockwise loop's triangles are reversed.
  const reversed: number[] = [];
  for (let corner = 0; corner + 2 < out.length; corner += 3) reversed.push(out[corner]!, out[corner + 2]!, out[corner + 1]!);
  return reversed;
}
