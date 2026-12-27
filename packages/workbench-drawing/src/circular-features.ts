import type { Vec3 } from "../../workbench-core/src/index.js";
import type { HlrMesh } from "./hlr.js";
import { cross3, dot3, subtract, unit3 } from "./view-frame.js";

/**
 * Finding the holes and bosses of a mesh, so a drawing can call out their diameters.
 *
 * The bodies the project holds are triangle meshes, so a circle is not stored anywhere: it is the closed loop of sharp
 * edges where a round wall meets another face. This file chains those sharp edges into loops and keeps the loops that fit
 * a circle closely. It reports only what it can prove from the mesh. A rim that has been filleted has no sharp edge and is
 * not found, a slot or a partial arc is not a full circle and is not reported, and nothing here claims whether a hole goes
 * right through, because a rim alone does not say that.
 */

/** One circular edge of a mesh. */
export interface CircularRim {
  readonly meshId: string;
  readonly centreMm: Vec3;
  /** Unit normal of the circle's plane, with its largest component positive so parallel rims compare equal. */
  readonly axis: Vec3;
  readonly radiusMm: number;
  /** True for the rim of a bore or a pocket (material outside the circle); false for the rim of a boss or a shaft. */
  readonly internal: boolean;
}

/** Rims of one radius on one axis: a hole or a boss. */
export interface CircularFeature {
  readonly meshId: string;
  /** The middle of the rims, on the axis. */
  readonly centreMm: Vec3;
  readonly axis: Vec3;
  readonly radiusMm: number;
  readonly internal: boolean;
  /** The centres of the rims found, along the axis. */
  readonly rimCentresMm: readonly Vec3[];
}

/** A sharp edge is a bend of more than this. 25 degrees keeps a circle tessellated at 16 segments smooth and still
 *  catches the shallowest common countersink, which meets its face at 30 degrees. */
const RIM_BEND_DEG = 25;
/** A circle needs at least this many chords, so a hexagonal pocket is not read as a round hole. */
const MIN_RIM_SEGMENTS = 12;
const MAX_STEP_DEG = 31;
const WELD_MM = 1e-3;

interface Face {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly normal: Vec3;
}

interface WeldedMesh {
  readonly points: readonly Vec3[];
  readonly faces: readonly Face[];
  /** +1 when the triangles wind outward, -1 when the whole mesh winds inward. */
  readonly winding: number;
}

function weld(mesh: HlrMesh): WeldedMesh {
  const points: Vec3[] = [];
  const byKey = new Map<string, number>();
  const remap: number[] = [];
  const count = Math.floor(mesh.positionsMm.length / 3);
  for (let index = 0; index < count; index += 1) {
    const x = mesh.positionsMm[index * 3] ?? 0;
    const y = mesh.positionsMm[index * 3 + 1] ?? 0;
    const z = mesh.positionsMm[index * 3 + 2] ?? 0;
    const key = `${Math.round(x / WELD_MM)},${Math.round(y / WELD_MM)},${Math.round(z / WELD_MM)}`;
    let welded = byKey.get(key);
    if (welded === undefined) {
      welded = points.length;
      points.push([x, y, z]);
      byKey.set(key, welded);
    }
    remap.push(welded);
  }
  const faces: Face[] = [];
  let sixVolume = 0;
  for (let index = 0; index + 2 < mesh.indices.length; index += 3) {
    const a = remap[mesh.indices[index] ?? -1];
    const b = remap[mesh.indices[index + 1] ?? -1];
    const c = remap[mesh.indices[index + 2] ?? -1];
    if (a === undefined || b === undefined || c === undefined || a === b || b === c || a === c) continue;
    const pa = points[a]!;
    const pb = points[b]!;
    const pc = points[c]!;
    const normal = unit3(cross3(subtract(pb, pa), subtract(pc, pa)));
    if (normal === undefined) continue;
    sixVolume += dot3(pa, cross3(pb, pc));
    faces.push({ a, b, c, normal });
  }
  return { points, faces, winding: sixVolume < 0 ? -1 : 1 };
}

interface Edge {
  readonly a: number;
  readonly b: number;
  readonly faces: number[];
}

/** The closed chains of sharp edges in which every corner joins exactly two sharp edges. */
function sharpLoops(welded: WeldedMesh): readonly { readonly vertices: readonly number[]; readonly edges: readonly Edge[] }[] {
  const edges = new Map<string, Edge>();
  welded.faces.forEach((face, faceIndex) => {
    for (const [u, v] of [[face.a, face.b], [face.b, face.c], [face.c, face.a]] as const) {
      const a = Math.min(u, v);
      const b = Math.max(u, v);
      const key = `${a}-${b}`;
      const edge = edges.get(key);
      if (edge === undefined) edges.set(key, { a, b, faces: [faceIndex] });
      else edge.faces.push(faceIndex);
    }
  });
  const limit = Math.cos((RIM_BEND_DEG * Math.PI) / 180);
  const sharp = new Map<number, Edge[]>();
  const all: Edge[] = [];
  for (const edge of edges.values()) {
    if (edge.faces.length !== 2) continue;
    const first = welded.faces[edge.faces[0]!]!;
    const second = welded.faces[edge.faces[1]!]!;
    if (dot3(first.normal, second.normal) >= limit) continue;
    all.push(edge);
    for (const end of [edge.a, edge.b]) {
      const list = sharp.get(end);
      if (list === undefined) sharp.set(end, [edge]);
      else list.push(edge);
    }
  }
  const loops: { vertices: number[]; edges: Edge[] }[] = [];
  const used = new Set<Edge>();
  for (const start of all) {
    if (used.has(start)) continue;
    const vertices: number[] = [start.a];
    const chain: Edge[] = [];
    let edge: Edge = start;
    let at = start.a;
    let closed = false;
    // Walks until the chain returns to where it began, or meets a corner where more or fewer than two sharp edges join.
    while (!used.has(edge)) {
      used.add(edge);
      chain.push(edge);
      const next = edge.a === at ? edge.b : edge.a;
      const joined = sharp.get(next) ?? [];
      if (joined.length !== 2) break;
      if (next === start.a) { closed = true; break; }
      vertices.push(next);
      const onward = joined[0] === edge ? joined[1]! : joined[0]!;
      at = next;
      edge = onward;
    }
    if (closed && (sharp.get(start.a)?.length ?? 0) === 2) loops.push({ vertices, edges: chain });
  }
  return loops;
}

/** The unit normal of a closed polygon by Newell's method, which needs no particular starting corner. */
function loopNormal(points: readonly Vec3[]): Vec3 | undefined {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let index = 0; index < points.length; index += 1) {
    const p = points[index]!;
    const q = points[(index + 1) % points.length]!;
    x += (p[1] - q[1]) * (p[2] + q[2]);
    y += (p[2] - q[2]) * (p[0] + q[0]);
    z += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return unit3([x, y, z]);
}

function canonicalAxis(axis: Vec3): Vec3 {
  let index = 0;
  for (let k = 1; k < 3; k += 1) if (Math.abs(axis[k]!) > Math.abs(axis[index]!) + 1e-9) index = k;
  return axis[index]! < 0 ? [-axis[0], -axis[1], -axis[2]] : axis;
}

/** Least-squares circle through points in a plane: solves x² + y² + Dx + Ey + F = 0 for D, E and F. */
function fitCircle(points: readonly (readonly [number, number])[]): { readonly x: number; readonly y: number; readonly radius: number } | undefined {
  const count = points.length;
  let sx = 0; let sy = 0; let sxx = 0; let syy = 0; let sxy = 0; let sz = 0; let sxz = 0; let syz = 0;
  for (const [x, y] of points) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z;
  }
  const m: number[][] = [[sxx, sxy, sx, -sxz], [sxy, syy, sy, -syz], [sx, sy, count, -sz]];
  for (let column = 0; column < 3; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 3; row += 1) if (Math.abs(m[row]![column]!) > Math.abs(m[pivot]![column]!)) pivot = row;
    if (Math.abs(m[pivot]![column]!) < 1e-12) return undefined;
    [m[column], m[pivot]] = [m[pivot]!, m[column]!];
    for (let row = 0; row < 3; row += 1) {
      if (row === column) continue;
      const factor = m[row]![column]! / m[column]![column]!;
      for (let k = column; k < 4; k += 1) m[row]![k]! -= factor * m[column]![k]!;
    }
  }
  const d = m[0]![3]! / m[0]![0]!;
  const e = m[1]![3]! / m[1]![1]!;
  const f = m[2]![3]! / m[2]![2]!;
  const x = -d / 2;
  const y = -e / 2;
  const squared = x * x + y * y - f;
  return squared > 0 ? { x, y, radius: Math.sqrt(squared) } : undefined;
}

/** The circular edges of one mesh. */
export function circularRims(mesh: HlrMesh): readonly CircularRim[] {
  const welded = weld(mesh);
  const rims: CircularRim[] = [];
  for (const loop of sharpLoops(welded)) {
    if (loop.vertices.length < MIN_RIM_SEGMENTS) continue;
    const points = loop.vertices.map((index) => welded.points[index]!);
    const normal = loopNormal(points);
    if (normal === undefined) continue;
    const axis = canonicalAxis(normal);
    const origin = points[0]!;
    const seed: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = unit3(cross3(seed, axis));
    if (e1 === undefined) continue;
    const e2 = cross3(axis, e1);
    const flat = points.map((point) => {
      const relative = subtract(point, origin);
      return [dot3(relative, e1), dot3(relative, e2)] as const;
    });
    const heights = points.map((point) => dot3(subtract(point, origin), axis));
    const height = heights.reduce((sum, value) => sum + value, 0) / heights.length;
    const circle = fitCircle(flat);
    if (circle === undefined) continue;
    // Chord points sit slightly inside the true circle, so the fit is allowed about one percent of the radius.
    const tolerance = Math.max(0.02, circle.radius * 0.012);
    if (heights.some((value) => Math.abs(value - height) > tolerance)) continue;
    if (flat.some(([x, y]) => Math.abs(Math.hypot(x - circle.x, y - circle.y) - circle.radius) > tolerance)) continue;
    const angles = flat.map(([x, y]) => Math.atan2(y - circle.y, x - circle.x));
    let total = 0;
    let widest = 0;
    angles.forEach((angle, index) => {
      let step = angles[(index + 1) % angles.length]! - angle;
      while (step > Math.PI) step -= Math.PI * 2;
      while (step < -Math.PI) step += Math.PI * 2;
      total += step;
      widest = Math.max(widest, Math.abs(step));
    });
    if (widest > (MAX_STEP_DEG * Math.PI) / 180 || Math.abs(Math.abs(total) - Math.PI * 2) > 0.01) continue;
    const centre: Vec3 = [
      origin[0] + e1[0] * circle.x + e2[0] * circle.y + axis[0] * height,
      origin[1] + e1[1] * circle.x + e2[1] * circle.y + axis[1] * height,
      origin[2] + e1[2] * circle.x + e2[2] * circle.y + axis[2] * height
    ];
    // The wall is the face at each edge that runs along the axis; its outward normal points at the axis inside a bore.
    let facing = 0;
    for (const edge of loop.edges) {
      const first = welded.faces[edge.faces[0]!]!;
      const second = welded.faces[edge.faces[1]!]!;
      const wall = Math.abs(dot3(first.normal, axis)) <= Math.abs(dot3(second.normal, axis)) ? first : second;
      const a = welded.points[edge.a]!;
      const b = welded.points[edge.b]!;
      const radial = subtract([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], centre);
      facing += dot3(wall.normal, radial) * welded.winding;
    }
    if (facing === 0) continue;
    rims.push({ meshId: mesh.id, centreMm: centre, axis, radiusMm: circle.radius, internal: facing < 0 });
  }
  return rims;
}

/** Holes and bosses: the rims of every mesh, gathered by axis and radius. */
export function circularFeatures(meshes: readonly HlrMesh[]): readonly CircularFeature[] {
  const groups: CircularRim[][] = [];
  for (const mesh of meshes) {
    const first = groups.length;
    for (const rim of circularRims(mesh)) {
      const tolerance = Math.max(0.02, rim.radiusMm * 0.005);
      const group = groups.slice(first).find((members) => {
        const lead = members[0]!;
        if (lead.internal !== rim.internal || Math.abs(lead.radiusMm - rim.radiusMm) > tolerance) return false;
        if (Math.abs(dot3(lead.axis, rim.axis)) < 0.9999) return false;
        const between = subtract(rim.centreMm, lead.centreMm);
        const across = cross3(between, lead.axis);
        return Math.hypot(across[0], across[1], across[2]) <= Math.max(0.05, tolerance);
      });
      if (group === undefined) groups.push([rim]);
      else group.push(rim);
    }
  }
  return groups.map((members) => {
    const lead = members[0]!;
    const centres = members.map((rim) => rim.centreMm);
    const centre: Vec3 = [
      centres.reduce((sum, point) => sum + point[0], 0) / centres.length,
      centres.reduce((sum, point) => sum + point[1], 0) / centres.length,
      centres.reduce((sum, point) => sum + point[2], 0) / centres.length
    ];
    return {
      meshId: lead.meshId,
      centreMm: centre,
      axis: lead.axis,
      radiusMm: members.reduce((sum, rim) => sum + rim.radiusMm, 0) / members.length,
      internal: lead.internal,
      rimCentresMm: centres
    };
  });
}

/** A flat face of a mesh bounded by sharp edges: something a datum or a view can be taken from. */
export interface FlatFace {
  readonly meshId: string;
  /** Outward unit normal. */
  readonly normal: Vec3;
  readonly areaMm2: number;
  /** The corners of the face's triangles, for placing a symbol against it. */
  readonly pointsMm: readonly Vec3[];
}

/**
 * The flat faces of one mesh. Coplanar neighbouring triangles are gathered into one face, and a face counts only when every
 * edge around it is a real corner: the narrow flats a cylinder is tessellated into meet their neighbours at a few degrees
 * and are left out.
 */
export function flatFaces(mesh: HlrMesh): readonly FlatFace[] {
  const welded = weld(mesh);
  const neighbours = new Map<string, number[]>();
  const keyOf = (u: number, v: number): string => u < v ? `${u}-${v}` : `${v}-${u}`;
  const edgesOf = (face: Face): readonly string[] => [keyOf(face.a, face.b), keyOf(face.b, face.c), keyOf(face.c, face.a)];
  welded.faces.forEach((face, index) => {
    for (const key of edgesOf(face)) {
      const list = neighbours.get(key);
      if (list === undefined) neighbours.set(key, [index]);
      else list.push(index);
    }
  });
  const coplanar = Math.cos((0.5 * Math.PI) / 180);
  const corner = Math.cos((15 * Math.PI) / 180);
  const seen = new Array<boolean>(welded.faces.length).fill(false);
  const faces: FlatFace[] = [];
  welded.faces.forEach((seed, start) => {
    if (seen[start] === true) return;
    seen[start] = true;
    const queue = [start];
    const points: Vec3[] = [];
    let area = 0;
    let bounded = true;
    while (queue.length > 0) {
      const face = welded.faces[queue.pop()!]!;
      const a = welded.points[face.a]!;
      const b = welded.points[face.b]!;
      const c = welded.points[face.c]!;
      const spread = cross3(subtract(b, a), subtract(c, a));
      area += Math.hypot(spread[0], spread[1], spread[2]) / 2;
      points.push(a, b, c);
      for (const key of edgesOf(face)) {
        for (const other of neighbours.get(key) ?? []) {
          const next = welded.faces[other]!;
          if (next === face) continue;
          const alignment = dot3(next.normal, seed.normal);
          if (alignment >= coplanar) {
            if (seen[other] !== true) { seen[other] = true; queue.push(other); }
          } else if (dot3(next.normal, face.normal) > corner) {
            bounded = false;
          }
        }
      }
    }
    if (!bounded) return;
    const normal: Vec3 = [seed.normal[0] * welded.winding, seed.normal[1] * welded.winding, seed.normal[2] * welded.winding];
    faces.push({ meshId: mesh.id, normal, areaMm2: area, pointsMm: points });
  });
  return faces;
}
