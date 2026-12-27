import type { StepSolid } from "../../exchange-3d/src/step-geometry.js";
import { readStepFile } from "../../exchange-3d/src/step-read.js";
import { writeStepFile } from "../../exchange-3d/src/step-write.js";
import type { MeshData } from "./step-exact.js";

/**
 * The last guard before a body is called exact. The exact faces are worked out again from the body's history, and the
 * history and the stored body can part company: a rebuild that failed leaves the old shape on screen, and a mapping
 * this module got wrong would put a face somewhere else. So the exact solids are written, read back and laid against
 * the body as it is shown; only when the two are the same shape is the body written as surfaces.
 */

/** How far the two shapes may differ in volume, which covers the flat facets of the shown mesh. */
const VOLUME_SHARE = 0.02;
const SAMPLES = 400;

export function stepSolidsMatchMesh(solids: readonly StepSolid[], mesh: MeshData): boolean {
  if (solids.length === 0 || mesh.indices.length < 3) return false;
  const shown = boundsOf(mesh.positionsMm);
  const size = Math.hypot(...[0, 1, 2].map((axis) => shown.max[axis]! - shown.min[axis]!));
  const chord = Math.min(1, Math.max(0.01, size / 2000));
  const written = writeStepFile({ name: "check", unit: "mm", parts: [{ id: "part:check", name: "check", solids }], notes: [] });
  const read = readStepFile(written.text, { chordToleranceMm: chord });
  if (!read.ok) return false;
  const positionsMm: number[] = [];
  const indices: number[] = [];
  for (const solid of read.value.solids) {
    const first = positionsMm.length / 3;
    for (const value of solid.positionsMm) positionsMm.push(value);
    for (const index of solid.indices) indices.push(first + index);
  }
  const exact: MeshData = { positionsMm, indices };

  // The exact solid must face outwards, so its volume is compared with its sign.
  const shownVolume = Math.abs(signedVolume(mesh));
  if (Math.abs(signedVolume(exact) - shownVolume) > VOLUME_SHARE * shownVolume + 1e-6) return false;
  const reach = 0.05 + size * 0.004;
  const built = boundsOf(exact.positionsMm);
  for (let axis = 0; axis < 3; axis += 1) {
    if (Math.abs(built.min[axis]! - shown.min[axis]!) > reach || Math.abs(built.max[axis]! - shown.max[axis]!) > reach) return false;
  }
  return liesOn(exact, mesh, reach) && liesOn(mesh, exact, reach);
}

function boundsOf(positions: readonly number[]): { readonly min: readonly number[]; readonly max: readonly number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 1) {
    const axis = index % 3;
    const value = positions[index]!;
    if (value < min[axis]!) min[axis] = value;
    if (value > max[axis]!) max[axis] = value;
  }
  return { min, max };
}

function signedVolume(mesh: MeshData): number {
  const at = mesh.positionsMm;
  let sixfold = 0;
  for (let index = 0; index + 2 < mesh.indices.length; index += 3) {
    const a = mesh.indices[index]! * 3;
    const b = mesh.indices[index + 1]! * 3;
    const c = mesh.indices[index + 2]! * 3;
    sixfold += at[a]! * (at[b + 1]! * at[c + 2]! - at[b + 2]! * at[c + 1]!)
      + at[a + 1]! * (at[b + 2]! * at[c]! - at[b]! * at[c + 2]!)
      + at[a + 2]! * (at[b]! * at[c + 1]! - at[b + 1]! * at[c]!);
  }
  return sixfold / 6;
}

/** Whether a spread of triangle centres of one mesh all sit within `reach` of the other mesh's surface. */
function liesOn(from: MeshData, onto: MeshData, reach: number): boolean {
  const count = Math.floor(from.indices.length / 3);
  const stride = Math.max(1, Math.floor(count / SAMPLES));
  for (let triangle = 0; triangle < count; triangle += stride) {
    const centre: [number, number, number] = [0, 0, 0];
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = from.indices[triangle * 3 + corner]! * 3;
      for (let axis = 0; axis < 3; axis += 1) centre[axis] = centre[axis]! + from.positionsMm[vertex + axis]! / 3;
    }
    if (!touches(onto, centre, reach)) return false;
  }
  return true;
}

function touches(mesh: MeshData, point: readonly [number, number, number], reach: number): boolean {
  const at = mesh.positionsMm;
  for (let index = 0; index + 2 < mesh.indices.length; index += 3) {
    const a = mesh.indices[index]! * 3;
    const b = mesh.indices[index + 1]! * 3;
    const c = mesh.indices[index + 2]! * 3;
    let outside = false;
    // Most triangles are far away, which their boxes show without the full distance.
    for (let axis = 0; axis < 3 && !outside; axis += 1) {
      const value = point[axis]!;
      outside = value < Math.min(at[a + axis]!, at[b + axis]!, at[c + axis]!) - reach || value > Math.max(at[a + axis]!, at[b + axis]!, at[c + axis]!) + reach;
    }
    if (!outside && distanceToTriangle(point, at, a, b, c) <= reach) return true;
  }
  return false;
}

/** The distance from a point to a triangle, by finding which corner, edge or face of the triangle is nearest. */
function distanceToTriangle(p: readonly [number, number, number], at: readonly number[], a: number, b: number, c: number): number {
  const ab = [at[b]! - at[a]!, at[b + 1]! - at[a + 1]!, at[b + 2]! - at[a + 2]!] as const;
  const ac = [at[c]! - at[a]!, at[c + 1]! - at[a + 1]!, at[c + 2]! - at[a + 2]!] as const;
  const ap = [p[0] - at[a]!, p[1] - at[a + 1]!, p[2] - at[a + 2]!] as const;
  const dot = (u: readonly number[], v: readonly number[]): number => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  const from = (s: number, t: number): number => Math.hypot(ap[0] - ab[0] * s - ac[0] * t, ap[1] - ab[1] * s - ac[1] * t, ap[2] - ab[2] * s - ac[2] * t);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return from(0, 0);
  const abab = dot(ab, ab);
  const abac = dot(ab, ac);
  const acac = dot(ac, ac);
  const d3 = d1 - abab;
  const d4 = d2 - abac;
  if (d3 >= 0 && d4 <= d3) return from(1, 0);
  const d5 = d1 - abac;
  const d6 = d2 - acac;
  if (d6 >= 0 && d5 <= d6) return from(0, 1);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return from(d1 / (d1 - d3), 0);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return from(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return from(1 - w, w);
  }
  const whole = va + vb + vc;
  return Math.abs(whole) < 1e-30 ? from(0, 0) : from(vb / whole, vc / whole);
}
