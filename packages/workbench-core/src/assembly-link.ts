/**
 * Associativity between a part body and the assembly component built from it.
 *
 * A component with a `partLink` is not a snapshot: it names the body it came from, the body-space point its own local
 * origin sits at, and a signature of the body geometry as it was at the last rebuild. Comparing that signature with
 * the body now is how the browser can say up to date, out of date or missing, and `rebuiltComponent` is the explicit
 * rebuild that brings an out-of-date component back in step.
 *
 * The component's placement is deliberately left alone by a rebuild. The link remembers the body-space point the
 * component's local origin sits at, so new geometry is re-centred on that same point and a component the user had
 * moved, turned, grounded or mated stays exactly where they put it.
 *
 * Components saved before links existed have no `partLink` and report `unlinked`. They still load, still render and
 * still mate; `linkedComponent` adopts one into the new form without touching its geometry, after which the usual
 * out-of-date test applies. Nothing here ever rewrites an old component on open.
 */

import { WORKBENCH_LIMITS } from "./validation.js";
import type { ComponentInstance, ComponentLinkState, ComponentPartLink, GeneralSolidBody, Vec3 } from "./types.js";

/**
 * Coordinates are compared at a tenth of a micrometre. That is far finer than any geometry PS3D builds and coarse
 * enough that moving a body's triangles into and out of the component's local frame, which is one subtraction and one
 * addition in binary floating point, never reads as a change.
 */
const SIGNATURE_QUANTUM_PER_MM = 10_000;

/**
 * A signature of a triangle set in body space.
 *
 * `offsetMm` is added to every position first, so the same body yields the same signature whether it is read from the
 * part (offset zero) or from a component whose local origin sits at `localOriginMm` (offset `localOriginMm`). The hash
 * is FNV-1a over the quantised coordinates and the triangle indices: it changes when the shape changes, when the body
 * moves in the part, and when its triangulation changes.
 */
export function geometrySignature(positionsMm: readonly number[], indices: readonly number[], offsetMm: Vec3 = [0, 0, 0]): string {
  let hash = 0x811c9dc5;
  const mix = (value: number): void => {
    hash ^= value & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (value >>> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (value >>> 16) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (value >>> 24) & 0xff;
    hash = Math.imul(hash, 0x01000193);
  };
  for (let index = 0; index < positionsMm.length; index += 1) {
    mix(Math.round((positionsMm[index]! + offsetMm[index % 3]!) * SIGNATURE_QUANTUM_PER_MM));
  }
  for (const index of indices) mix(index);
  // The lengths go in last so a shorter list can never hash to the same value as a longer one with trailing zeroes.
  mix(positionsMm.length);
  mix(indices.length);
  return `g1-${(hash >>> 0).toString(16).padStart(8, "0")}-${positionsMm.length / 3}-${indices.length / 3}`;
}

/** The signature of a part body as it stands now. */
export function bodySignature(body: GeneralSolidBody): string {
  return geometrySignature(body.positionsMm, body.indices);
}

/** The signature of the geometry a linked component is currently holding, in body space. */
export function componentSignature(component: ComponentInstance, localOriginMm: Vec3): string {
  if (component.mesh === undefined) return geometrySignature([], [], localOriginMm);
  return geometrySignature(component.mesh.positionsMm, component.mesh.indices, localOriginMm);
}

/** How a component relates to the body it is built from. */
export function componentLinkState(component: ComponentInstance, bodies: readonly GeneralSolidBody[]): ComponentLinkState {
  const link = component.partLink;
  if (link === undefined) return "unlinked";
  const body = bodies.find((candidate) => candidate.id === link.bodyId);
  if (body === undefined) return "missing";
  return bodySignature(body) === link.sourceSignature ? "up-to-date" : "out-of-date";
}

/** One row of the associativity report the assembly browser shows. */
export interface ComponentLinkReport {
  readonly componentId: string;
  readonly componentName: string;
  readonly state: ComponentLinkState;
  readonly bodyId?: string;
  readonly bodyName?: string;
  readonly rebuiltAtRevision?: number;
  /** What the state means for this component, in plain words. */
  readonly explanation: string;
}

/** The associativity state of every component of an assembly against the part bodies it could be built from. */
export function assemblyLinkReport(components: readonly ComponentInstance[], bodies: readonly GeneralSolidBody[]): readonly ComponentLinkReport[] {
  return components.map((component): ComponentLinkReport => {
    const link = component.partLink;
    const state = componentLinkState(component, bodies);
    if (link === undefined) {
      return {
        componentId: component.id,
        componentName: component.name,
        state,
        explanation: component.shape === "mesh"
          ? "A snapshot: it holds its own copy of the geometry and does not follow the part. Adopt part link to attach it to the body it came from."
          : "A primitive sized in the assembly. It is not built from a part body, so there is nothing for it to follow."
      };
    }
    const body = bodies.find((candidate) => candidate.id === link.bodyId);
    if (body === undefined) {
      return {
        componentId: component.id,
        componentName: component.name,
        state,
        bodyId: link.bodyId,
        rebuiltAtRevision: link.rebuiltAtRevision,
        explanation: `The body this component is built from (${link.bodyId}) is no longer in the part. The component still holds the geometry from revision ${link.rebuiltAtRevision}; unlink it, or restore the body and rebuild.`
      };
    }
    return {
      componentId: component.id,
      componentName: component.name,
      state,
      bodyId: body.id,
      bodyName: body.name,
      rebuiltAtRevision: link.rebuiltAtRevision,
      explanation: state === "up-to-date"
        ? `Built from ${body.name} and in step with it, last rebuilt at revision ${link.rebuiltAtRevision}.`
        : `${body.name} changed after revision ${link.rebuiltAtRevision}. Rebuild components to bring this one back in step; its position, grounding and mates are kept.`
    };
  });
}

export type ComponentRebuild =
  | { readonly ok: true; readonly component: ComponentInstance; readonly changed: boolean; readonly note: string }
  | { readonly ok: false; readonly message: string };

/**
 * Rebuilds a linked component from its body.
 *
 * The triangles are re-read and re-centred on the link's own local origin, so the component's translation, rotation,
 * colour, name, grounding and visibility all survive untouched; only its geometry, its size and the signature change.
 */
export function rebuiltComponent(component: ComponentInstance, body: GeneralSolidBody, revision: number): ComponentRebuild {
  const link = component.partLink;
  if (link === undefined) return { ok: false, message: `${component.name} has no part link, so there is nothing to rebuild it from.` };
  if (link.bodyId !== body.id) return { ok: false, message: `${component.name} is built from ${link.bodyId}, not ${body.id}.` };
  if (body.positionsMm.length > WORKBENCH_LIMITS.maxComponentMeshNumbers || body.indices.length > WORKBENCH_LIMITS.maxComponentMeshNumbers) {
    return {
      ok: false,
      message: `${body.name} has ${body.indices.length / 3} triangles, more than the ${WORKBENCH_LIMITS.maxComponentMeshNumbers / 3}-triangle limit an assembly component may carry, so ${component.name} was left as it was.`
    };
  }
  const signature = bodySignature(body);
  const origin = link.localOriginMm;
  const positionsMm = body.positionsMm.map((value, index) => value - origin[index % 3]!);
  const size = extentOf(body.positionsMm);
  const next: ComponentInstance = {
    ...component,
    shape: "mesh",
    sizeMm: size,
    mesh: {
      positionsMm,
      indices: body.indices,
      ...(body.brep === undefined ? {} : { faceTriangles: body.brep.faceTriangles })
    },
    partLink: { ...link, sourceSignature: signature, rebuiltAtRevision: revision }
  };
  const changed = signature !== link.sourceSignature;
  return {
    ok: true,
    component: next,
    changed,
    note: changed
      ? `Rebuilt ${component.name} from ${body.name}: ${body.indices.length / 3} triangles, ${size.map((value) => String(Math.round(value * 1_000) / 1_000)).join(" × ")} mm.`
      : `${component.name} was already in step with ${body.name}.`
  };
}

/**
 * Attaches a part link to a component without changing a single triangle of it.
 *
 * The link records the body-space point the component's local origin sits at and a signature of the geometry the
 * component is actually holding, so a snapshot that still matches its body reports up to date and one that has
 * fallen behind reports out of date. Adopting never silently rewrites geometry: the user asks for the rebuild.
 */
export function linkedComponent(component: ComponentInstance, body: GeneralSolidBody, revision: number): { readonly ok: true; readonly component: ComponentInstance } | { readonly ok: false; readonly message: string } {
  if (component.shape !== "mesh" || component.mesh === undefined) {
    return { ok: false, message: `${component.name} is a ${component.shape} primitive sized in the assembly, not a copy of a part body, so it cannot be linked to one. Insert the body again from the Part workspace.` };
  }
  const localOriginMm = component.translationMm;
  const link: ComponentPartLink = {
    bodyId: body.id,
    localOriginMm,
    sourceSignature: componentSignature(component, localOriginMm),
    rebuiltAtRevision: revision
  };
  return { ok: true, component: { ...component, partLink: link } };
}

/** The body-space bounds extent of a triangle set, with the smallest size a component may report. */
export function extentOf(positionsMm: readonly number[]): Vec3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 2 < positionsMm.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positionsMm[index + axis]!;
      if (value < min[axis]!) min[axis] = value;
      if (value > max[axis]!) max[axis] = value;
    }
  }
  if (!Number.isFinite(min[0])) return [0.01, 0.01, 0.01];
  return [0, 1, 2].map((axis) => Math.max(0.01, max[axis]! - min[axis]!)) as unknown as Vec3;
}

/** The body-space centre of a triangle set: where a freshly inserted component puts its local origin. */
export function centreOf(positionsMm: readonly number[]): Vec3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 2 < positionsMm.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positionsMm[index + axis]!;
      if (value < min[axis]!) min[axis] = value;
      if (value > max[axis]!) max[axis] = value;
    }
  }
  if (!Number.isFinite(min[0])) return [0, 0, 0];
  return [0, 1, 2].map((axis) => (min[axis]! + max[axis]!) / 2) as unknown as Vec3;
}
