import {
  buildWeldmentMember, mitrePlaneNormal, sectionReachMm, weldmentMemberFrame,
  type WeldmentEndTrim, type WeldmentMemberMesh, type WeldmentMemberSpec
} from "./weldment-member.js";
import { weldmentSection, type WeldmentAlignment, type WeldmentProfile } from "./weldment-profile.js";

/**
 * Frames: members laid along a sketch path or a 3D curve, trimmed where they meet, plus the gussets and end caps that finish the
 * joints. The path's points are the members' own run lines, so a closed four-point path makes a four-sided frame and the corner
 * treatment decides what happens where two runs meet.
 */

type Vec3 = readonly [number, number, number];
type Point2 = readonly [number, number];

const unit3 = (vector: Vec3): Vec3 => {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  return length < 1e-12 ? [0, 0, 0] : [vector[0] / length, vector[1] / length, vector[2] / length];
};
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a: Vec3, factor: number): Vec3 => [a[0] * factor, a[1] * factor, a[2] * factor];

/**
 * What happens where two runs meet.
 * - mitre: both are cut on the plane that bisects the corner, so the two cuts meet face to face.
 * - butt: the run leaving the corner carries on and the one arriving is cut square against its face.
 * - cope: the arriving run is fish-mouthed around the round run it meets, which is how tube frames are joined.
 * - square: neither is trimmed, which leaves the two overlapping and is only useful for a quick layout.
 */
export type WeldmentCornerTreatment = "mitre" | "butt" | "cope" | "square";

export const MAX_FRAME_MEMBERS = 256;

export interface WeldmentFrameOptions {
  readonly profile: WeldmentProfile;
  readonly closed?: boolean;
  readonly rotationDeg?: number;
  readonly alignment?: WeldmentAlignment;
  readonly cornerTreatment?: WeldmentCornerTreatment;
}

export interface WeldmentFrameMember {
  readonly index: number;
  readonly name: string;
  readonly spec: WeldmentMemberSpec;
  readonly mesh: WeldmentMemberMesh;
}

export type WeldmentFrameResult =
  | { readonly ok: true; readonly members: readonly WeldmentFrameMember[]; readonly notes: readonly string[] }
  | { readonly ok: false; readonly message: string };

/**
 * Lays members along a path. Each pair of consecutive points becomes one member; a closed path adds the run from the last point
 * back to the first. Corners are then trimmed in order, so every joint is resolved before any member's solid is built and a
 * member with a trim at both ends is built once with both of them.
 */
export function weldmentMembersAlongPath(pointsMm: readonly Vec3[], options: WeldmentFrameOptions): WeldmentFrameResult {
  const closed = options.closed === true;
  if (pointsMm.length < 2) return { ok: false, message: "A frame needs at least two path points." };
  if (closed && pointsMm.length < 3) return { ok: false, message: "A closed frame needs at least three path points." };
  if (pointsMm.some((point) => point.some((value) => !Number.isFinite(value) || Math.abs(value) > 1_000_000))) {
    return { ok: false, message: "Every path point must be a finite coordinate within 1 km of the origin." };
  }
  const section = weldmentSection(options.profile);
  if (!section.ok) return { ok: false, message: section.message };
  const runs: { readonly startMm: Vec3; readonly endMm: Vec3 }[] = [];
  for (let index = 0; index + 1 < pointsMm.length; index += 1) runs.push({ startMm: pointsMm[index]!, endMm: pointsMm[index + 1]! });
  if (closed) runs.push({ startMm: pointsMm[pointsMm.length - 1]!, endMm: pointsMm[0]! });
  if (runs.length > MAX_FRAME_MEMBERS) return { ok: false, message: `A frame holds at most ${MAX_FRAME_MEMBERS} members; this path makes ${runs.length}.` };
  const treatment = options.cornerTreatment ?? "mitre";
  const alignment = options.alignment ?? "centre";
  const rotation = options.rotationDeg ?? 0;
  const notes: string[] = [];
  const startTrims = new Array<WeldmentEndTrim | undefined>(runs.length).fill(undefined);
  const endTrims = new Array<WeldmentEndTrim | undefined>(runs.length).fill(undefined);
  const directionOf = (run: { readonly startMm: Vec3; readonly endMm: Vec3 }): Vec3 => unit3(sub3(run.endMm, run.startMm));
  for (let index = 0; index + 1 < runs.length + (closed ? 1 : 0); index += 1) {
    const arriving = runs[index]!;
    const leaving = runs[(index + 1) % runs.length]!;
    const corner = arriving.endMm;
    const into = directionOf(arriving);
    const outOf = directionOf(leaving);
    if (Math.hypot(...into) < 0.5 || Math.hypot(...outOf) < 0.5) return { ok: false, message: `Path point ${index + 1} repeats the one before it, so there is no direction there.` };
    const turn = Math.acos(Math.max(-1, Math.min(1, into[0] * outOf[0] + into[1] * outOf[1] + into[2] * outOf[2]))) * 180 / Math.PI;
    if (turn < 1e-6) continue;
    if (treatment === "square") continue;
    if (treatment === "mitre") {
      const normal = mitrePlaneNormal(into, outOf);
      if (normal === undefined) {
        notes.push(`Corner ${index + 1} doubles back on itself, so it is left square instead of mitred.`);
        continue;
      }
      endTrims[index] = { kind: "mitre", planeNormalMm: normal, planePointMm: corner };
      startTrims[(index + 1) % runs.length] = { kind: "mitre", planeNormalMm: normal, planePointMm: corner };
      continue;
    }
    if (treatment === "cope" && options.profile.kind === "round-tube") {
      endTrims[index] = { kind: "cope", throughOriginMm: corner, throughAxisMm: outOf, throughRadiusMm: options.profile.heightMm / 2 };
      continue;
    }
    if (treatment === "cope") notes.push(`Corner ${index + 1} cannot be coped: a cope saddles a round member and this frame is ${options.profile.label}. It is butted instead.`);
    // Butt: the run that leaves carries on and the run that arrives is cut square against its near face.
    const throughFrame = weldmentMemberFrame(leaving.startMm, leaving.endMm, rotation);
    if (throughFrame === undefined) return { ok: false, message: `Corner ${index + 1} has no direction to butt against.` };
    const reach = sectionReachMm(options.profile, throughFrame, alignment, scale3(into, -1));
    if (reach === undefined) return { ok: false, message: `Corner ${index + 1}: the ${options.profile.label} section could not be measured.` };
    endTrims[index] = { kind: "mitre", planeNormalMm: into, planePointMm: add3(corner, scale3(into, -reach)) };
  }
  const members: WeldmentFrameMember[] = [];
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index]!;
    const startTrim = startTrims[index];
    const endTrim = endTrims[index];
    const spec: WeldmentMemberSpec = {
      profile: options.profile, startMm: run.startMm, endMm: run.endMm, rotationDeg: rotation, alignment,
      ...(startTrim === undefined ? {} : { startTrim }),
      ...(endTrim === undefined ? {} : { endTrim })
    };
    const built = buildWeldmentMember(spec);
    if (!built.ok) return { ok: false, message: `Member ${index + 1}: ${built.message}` };
    notes.push(...built.member.notes.map((note) => `Member ${index + 1}: ${note}`));
    members.push({ index, name: `Member ${index + 1}`, spec, mesh: built.member });
  }
  return { ok: true, members, notes };
}

export interface WeldmentGussetSpec {
  readonly cornerMm: Vec3;
  /** Unit direction along the first member, pointing away from the corner. */
  readonly firstDirectionMm: Vec3;
  readonly secondDirectionMm: Vec3;
  readonly firstLegMm: number;
  readonly secondLegMm: number;
  readonly thicknessMm: number;
  /** How far the plate is pulled back along the corner's bisector, to leave room for the weld in the corner. */
  readonly setbackMm?: number;
  /** How far the plate sits off the plane the two members share, so it lands on a face instead of through the members. */
  readonly offsetMm?: number;
}

export type WeldmentPlateResult =
  | { readonly ok: true; readonly positionsMm: readonly number[]; readonly indices: readonly number[]; readonly areaMm2: number }
  | { readonly ok: false; readonly message: string };

/**
 * A triangular gusset in the plane the two members share: a right-angled plate with a leg along each member, pulled back along the
 * bisector by the setback and lifted off the members' plane by the offset so it lands on a face.
 */
export function buildWeldmentGusset(spec: WeldmentGussetSpec): WeldmentPlateResult {
  const first = unit3(spec.firstDirectionMm);
  const second = unit3(spec.secondDirectionMm);
  if (Math.hypot(...first) < 0.5 || Math.hypot(...second) < 0.5) return { ok: false, message: "A gusset needs two directions to span." };
  for (const [name, value] of [["first leg", spec.firstLegMm], ["second leg", spec.secondLegMm], ["thickness", spec.thicknessMm]] as const) {
    if (!Number.isFinite(value) || value <= 0 || value > 10_000) return { ok: false, message: `A gusset's ${name} must be above 0 mm and at most 10 m.` };
  }
  const setback = spec.setbackMm ?? 0;
  const offset = spec.offsetMm ?? 0;
  if (!Number.isFinite(setback) || setback < 0 || setback > 10_000) return { ok: false, message: "A gusset's setback must be 0 mm or more and at most 10 m." };
  if (!Number.isFinite(offset) || Math.abs(offset) > 10_000) return { ok: false, message: "A gusset's offset must be within 10 m of the members' plane." };
  const normal = unit3(cross3(first, second));
  if (Math.hypot(...normal) < 0.5) return { ok: false, message: "The two members are in line, so they span no plane for a gusset to sit in." };
  const bisector = unit3(add3(first, second));
  const base = add3(add3(spec.cornerMm, scale3(bisector, setback)), scale3(normal, offset));
  const corners: Vec3[] = [base, add3(base, scale3(first, spec.firstLegMm)), add3(base, scale3(second, spec.secondLegMm))];
  const positions: number[] = [];
  for (const level of [0, spec.thicknessMm]) {
    for (const point of corners) {
      const at = add3(point, scale3(normal, level));
      positions.push(at[0], at[1], at[2]);
    }
  }
  const indices: number[] = [];
  // The three corners wind anticlockwise about the plate's normal, so the far face keeps that order and the near face reverses it.
  indices.push(0, 2, 1);
  indices.push(3, 4, 5);
  for (let corner = 0; corner < 3; corner += 1) {
    const next = (corner + 1) % 3;
    indices.push(corner, next, next + 3, corner, next + 3, corner + 3);
  }
  const areaMm2 = Math.hypot(...cross3(scale3(first, spec.firstLegMm), scale3(second, spec.secondLegMm))) / 2;
  return { ok: true, positionsMm: positions, indices, areaMm2 };
}

export interface WeldmentEndCapSpec {
  readonly profile: WeldmentProfile;
  /** The member's end point: where the cap's inner face sits. */
  readonly atMm: Vec3;
  /** The member's axis, pointing out of the member at that end. */
  readonly axisMm: Vec3;
  readonly rotationDeg?: number;
  readonly thicknessMm: number;
  /** How far the plate overhangs the profile on every side. */
  readonly marginMm?: number;
  /** How far the plate is set inside the member's end rather than laid on it. */
  readonly insetMm?: number;
}

/**
 * An end cap closing a member's end: a round plate on a round tube and a rectangular one on every other section, since an open
 * section is capped with a plate across its bounding box rather than a plate cut to its own outline.
 */
export function buildWeldmentEndCap(spec: WeldmentEndCapSpec): WeldmentPlateResult {
  const axis = unit3(spec.axisMm);
  if (Math.hypot(...axis) < 0.5) return { ok: false, message: "An end cap needs the member's axis to sit on." };
  if (!Number.isFinite(spec.thicknessMm) || spec.thicknessMm <= 0 || spec.thicknessMm > 1000) return { ok: false, message: "An end cap's thickness must be above 0 mm and at most 1000 mm." };
  const margin = spec.marginMm ?? 0;
  const inset = spec.insetMm ?? 0;
  if (!Number.isFinite(margin) || margin < 0 || margin > 1000) return { ok: false, message: "An end cap's margin must be 0 mm or more and at most 1000 mm." };
  if (!Number.isFinite(inset) || inset < 0 || inset > 10_000) return { ok: false, message: "An end cap's inset must be 0 mm or more and at most 10 m." };
  const frame = weldmentMemberFrame(spec.atMm, add3(spec.atMm, axis), spec.rotationDeg ?? 0);
  if (frame === undefined) return { ok: false, message: "An end cap needs the member's axis to sit on." };
  const halfWidth = spec.profile.widthMm / 2 + margin;
  const halfHeight = spec.profile.heightMm / 2 + margin;
  const outline: readonly Point2[] = spec.profile.kind === "round-tube"
    ? Array.from({ length: 32 }, (_unused, step): Point2 => {
      const angle = (Math.PI * 2 * step) / 32;
      return [Math.cos(angle) * halfHeight, Math.sin(angle) * halfHeight];
    })
    : [[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]];
  const origin = add3(spec.atMm, scale3(axis, -inset));
  const positions: number[] = [];
  for (const level of [0, spec.thicknessMm]) {
    for (const point of outline) {
      const at: Vec3 = [
        origin[0] + frame.widthAxisMm[0] * point[0] + frame.depthAxisMm[0] * point[1] + axis[0] * level,
        origin[1] + frame.widthAxisMm[1] * point[0] + frame.depthAxisMm[1] * point[1] + axis[1] * level,
        origin[2] + frame.widthAxisMm[2] * point[0] + frame.depthAxisMm[2] * point[1] + axis[2] * level
      ];
      positions.push(at[0], at[1], at[2]);
    }
  }
  const count = outline.length;
  const indices: number[] = [];
  for (let corner = 1; corner + 1 < count; corner += 1) {
    indices.push(0, corner + 1, corner);
    indices.push(count, count + corner, count + corner + 1);
  }
  for (let corner = 0; corner < count; corner += 1) {
    const next = (corner + 1) % count;
    indices.push(corner, next, count + next, corner, count + next, count + corner);
  }
  let twice = 0;
  for (let corner = 0; corner < count; corner += 1) {
    const a = outline[corner]!;
    const b = outline[(corner + 1) % count]!;
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return { ok: true, positionsMm: positions, indices, areaMm2: Math.abs(twice) / 2 };
}

/**
 * Two pieces that meet face to face carry that face twice, once from each side. Inside one body it is the surface of nothing, and
 * every edge around it is then shared by four triangles, so the body fails the geometry check. Each such pair is dropped and the
 * points the two sides hold on it are joined, which leaves the two pieces as one solid. Only triangles on the very same three
 * points, wound opposite ways, are removed.
 */
export function weldSharedFaces(positionsMm: readonly number[], indices: readonly number[]): { readonly positionsMm: number[]; readonly indices: number[] } {
  const toleranceMm = 1e-5;
  const points = new Map<string, number>();
  const pointOfVertex: number[] = [];
  for (let vertex = 0; vertex * 3 + 2 < positionsMm.length; vertex += 1) {
    const key = [0, 1, 2].map((axis) => Math.round(positionsMm[vertex * 3 + axis]! / toleranceMm)).join("|");
    let id = points.get(key);
    if (id === undefined) { id = points.size; points.set(key, id); }
    pointOfVertex.push(id);
  }
  const faces = new Map<string, { readonly triangle: number; readonly wound: number }[]>();
  for (let triangle = 0; triangle * 3 + 2 < indices.length; triangle += 1) {
    const [a, b, c] = [0, 1, 2].map((corner) => pointOfVertex[indices[triangle * 3 + corner]!]!) as [number, number, number];
    // +1 or -1: whether going a, b, c is an even or an odd reordering of the three points in ascending order.
    const wound = Math.sign((b - a) * (c - a) * (c - b));
    const key = [a, b, c].sort((left, right) => left - right).join("|");
    const list = faces.get(key);
    if (list === undefined) faces.set(key, [{ triangle, wound }]); else list.push({ triangle, wound });
  }
  const dropped = new Set<number>();
  const joined = new Set<number>();
  for (const [key, list] of faces) {
    if (list.length !== 2 || list[0]!.wound * list[1]!.wound >= 0) continue;
    dropped.add(list[0]!.triangle);
    dropped.add(list[1]!.triangle);
    for (const point of key.split("|")) joined.add(Number(point));
  }
  const outPositions: number[] = [];
  const outIndices: number[] = [];
  const placed = new Map<string, number>();
  for (let position = 0; position < indices.length; position += 1) {
    if (dropped.has(Math.floor(position / 3))) continue;
    const vertex = indices[position]!;
    const point = pointOfVertex[vertex]!;
    const key = joined.has(point) ? `point ${point}` : `vertex ${vertex}`;
    let index = placed.get(key);
    if (index === undefined) {
      index = outPositions.length / 3;
      placed.set(key, index);
      outPositions.push(positionsMm[vertex * 3]!, positionsMm[vertex * 3 + 1]!, positionsMm[vertex * 3 + 2]!);
    }
    outIndices.push(index);
  }
  return { positionsMm: outPositions, indices: outIndices };
}
