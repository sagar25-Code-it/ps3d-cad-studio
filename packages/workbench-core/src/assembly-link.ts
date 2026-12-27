/**
 * Associativity between a part body and the assembly component built from it.
 *
 * A component with a `partLink` is not a snapshot: it names the body it came from, the body-space point its own local
 * origin sits at, and a signature of the body geometry as it was at the last rebuild. Comparing that signature with
 * the body now is how the browser can say up to date, out of date or missing, and `rebuiltComponent` is the explicit
 * rebuild that brings an out-of-date component back in step.
 *
 * The template plate of the Part workspace can be followed the same way. It is not stored as a body, so
 * `templatePlateBody` builds one from its width, height, thickness and bore, and everything below treats it like any
 * other.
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
import type { ComponentInstance, ComponentLinkState, ComponentPartLink, GeneralSolidBody, PartIntent, Vec3 } from "./types.js";

/** What a component needs of a body to be built from it and to follow it. */
export type LinkableBody = Pick<GeneralSolidBody, "id" | "name" | "positionsMm" | "indices" | "brep">;

/** The id a link to the Part template plate carries. It is the id of the part intent that describes the plate. */
export const TEMPLATE_PLATE_BODY_ID = "part:mounting-plate";

/** Straight segments the plate's bore is drawn with. A pin that fits the bore by less than the sagitta reads as touching it. */
const BORE_SEGMENTS = 64;

/**
 * The template plate as a triangle body: centred on X and Y, standing from Z = 0 to its thickness, with its centred
 * bore. Undefined when the design has no template plate. Edge treatments and patterns are preview-only features of the
 * plate and are not in this body.
 */
export function templatePlateBody(part: PartIntent): LinkableBody | undefined {
  if (part.templateVisible === false) return undefined;
  return { id: TEMPLATE_PLATE_BODY_ID, name: part.name, ...plateTriangles(part.widthMm, part.heightMm, part.thicknessMm, part.holeDiameterMm) };
}

/** Every body an assembly component can follow: the Part solids and, when the design has one, the template plate. */
export function linkableBodies(part: PartIntent): readonly LinkableBody[] {
  const plate = templatePlateBody(part);
  return [...(plate === undefined ? [] : [plate]), ...(part.generalBodies ?? [])];
}

/** A rectangular plate with an optional centred bore along Z, as closed outward-facing triangles from Z = 0 upwards. */
function plateTriangles(widthMm: number, heightMm: number, thicknessMm: number, boreDiameterMm: number): { readonly positionsMm: readonly number[]; readonly indices: readonly number[] } {
  const a = widthMm / 2;
  const b = heightMm / 2;
  const radius = boreDiameterMm / 2;
  if (!(radius > 0) || radius >= Math.min(a, b)) {
    const corners = [[-a, -b], [a, -b], [a, b], [-a, b]] as const;
    return {
      positionsMm: [0, thicknessMm].flatMap((z) => corners.flatMap(([x, y]) => [x, y, z])),
      indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
    };
  }
  // The ring between the bore and the outline is cut into sectors. The rectangle's own corners are among the sector
  // angles, so the outline is exact.
  const full = Math.PI * 2;
  const turn = (angle: number): number => (angle + full) % full;
  const angles = [
    ...Array.from({ length: BORE_SEGMENTS }, (_, index) => index / BORE_SEGMENTS * full),
    ...[[a, b], [-a, b], [-a, -b], [a, -b]].map(([x, y]) => turn(Math.atan2(y!, x!)))
  ].sort((left, right) => left - right).filter((angle, index, all) => index === 0 || angle - all[index - 1]! > 1e-9);
  const positionsMm: number[] = [];
  for (const angle of angles) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const reach = Math.min(a / Math.max(Math.abs(cosine), 1e-12), b / Math.max(Math.abs(sine), 1e-12));
    const onOutline = (value: number, half: number): number => Math.abs(Math.abs(value) - half) < 1e-9 ? Math.sign(value) * half : value;
    const outer = [onOutline(reach * cosine, a), onOutline(reach * sine, b)];
    const inner = [radius * cosine, radius * sine];
    // Four vertices a sector edge: outline bottom and top, then bore bottom and top.
    positionsMm.push(outer[0]!, outer[1]!, 0, outer[0]!, outer[1]!, thicknessMm, inner[0]!, inner[1]!, 0, inner[0]!, inner[1]!, thicknessMm);
  }
  const indices: number[] = [];
  for (let index = 0; index < angles.length; index += 1) {
    const i = index * 4;
    const j = (index + 1) % angles.length * 4;
    indices.push(
      i + 1, j + 1, j + 3, i + 1, j + 3, i + 3, // top face
      i, j + 2, j, i, i + 2, j + 2, // bottom face
      i, j, j + 1, i, j + 1, i + 1, // outline wall
      i + 2, j + 3, j + 2, i + 2, i + 3, j + 3 // bore wall
    );
  }
  return { positionsMm, indices };
}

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
export function bodySignature(body: Pick<LinkableBody, "positionsMm" | "indices">): string {
  return geometrySignature(body.positionsMm, body.indices);
}

/** The signature of the geometry a linked component is currently holding, in body space. */
export function componentSignature(component: ComponentInstance, localOriginMm: Vec3): string {
  if (component.mesh === undefined) return geometrySignature([], [], localOriginMm);
  return geometrySignature(component.mesh.positionsMm, component.mesh.indices, localOriginMm);
}

/** How a component relates to the body it is built from. */
export function componentLinkState(component: ComponentInstance, bodies: readonly LinkableBody[]): ComponentLinkState {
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
export function assemblyLinkReport(components: readonly ComponentInstance[], bodies: readonly LinkableBody[]): readonly ComponentLinkReport[] {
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
          : component.shape === "plate"
            ? "A plate sized in the assembly, or an older snapshot of the Part plate. If it is the Part plate, Adopt part link attaches it without changing its shape."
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
export function rebuiltComponent(component: ComponentInstance, body: LinkableBody, revision: number): ComponentRebuild {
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
 * A new component built from a body, linked to it. Its local origin is at the middle of the body's bounds, so it turns
 * about its own middle, and it starts exactly where the body is in the part.
 */
export function componentFromBody(body: LinkableBody, options: { readonly id: string; readonly name: string; readonly color: string; readonly revision: number }): ComponentInstance {
  const centre = centreOf(body.positionsMm);
  const positionsMm = body.positionsMm.map((value, index) => value - centre[index % 3]!);
  return {
    id: options.id,
    name: options.name.slice(0, 120),
    shape: "mesh",
    grounded: false,
    visible: true,
    color: options.color,
    translationMm: centre,
    rotationDeg: [0, 0, 0],
    sizeMm: extentOf(body.positionsMm),
    explosionDirection: [0.2, -0.14, 0.62],
    mesh: { positionsMm, indices: body.indices, ...(body.brep === undefined ? {} : { faceTriangles: body.brep.faceTriangles }) },
    partLink: { bodyId: body.id, localOriginMm: centre, sourceSignature: bodySignature(body), rebuiltAtRevision: options.revision }
  };
}

/**
 * Attaches a part link to a component without changing where a single point of it is.
 *
 * The link records the body-space point the component's local origin sits at and a signature of the geometry the
 * component is actually holding, so a snapshot that still matches its body reports up to date and one that has
 * fallen behind reports out of date. Adopting never silently rewrites geometry: the user asks for the rebuild.
 *
 * The one primitive that can be adopted is a plate adopted as the Part template plate, because that is what inserting
 * the plate made before links existed. It becomes a solid-box mesh of its own size, so it looks exactly as it did and
 * reads out of date until a rebuild gives it the plate's bore.
 */
export function linkedComponent(component: ComponentInstance, body: LinkableBody, revision: number): { readonly ok: true; readonly component: ComponentInstance } | { readonly ok: false; readonly message: string } {
  if (component.shape === "plate" && body.id === TEMPLATE_PLATE_BODY_ID) {
    const [width, height, thickness] = component.sizeMm;
    const box = plateTriangles(width, height, thickness, 0);
    const localOriginMm: Vec3 = [0, 0, thickness / 2];
    const mesh = { positionsMm: box.positionsMm.map((value, index) => value - localOriginMm[index % 3]!), indices: box.indices };
    const asMesh: ComponentInstance = { ...component, shape: "mesh", mesh };
    return { ok: true, component: { ...asMesh, partLink: { bodyId: body.id, localOriginMm, sourceSignature: componentSignature(asMesh, localOriginMm), rebuiltAtRevision: revision } } };
  }
  if (component.shape !== "mesh" || component.mesh === undefined) {
    return { ok: false, message: `${component.name} is a ${component.shape} primitive sized in the assembly, not a copy of a part body, so it cannot be linked to one. Insert the body again from the Part workspace.` };
  }
  const localOriginMm = bodySpaceOrigin(component.mesh.positionsMm, component.translationMm, body.positionsMm);
  const link: ComponentPartLink = {
    bodyId: body.id,
    localOriginMm,
    sourceSignature: componentSignature(component, localOriginMm),
    rebuiltAtRevision: revision
  };
  return { ok: true, component: { ...component, partLink: link } };
}

/**
 * Where a snapshot's local origin sits in body space.
 *
 * A snapshot starts at that very point, but the user has usually moved it since, so its position in the assembly cannot
 * be trusted on its own. Each axis is decided separately by trying the obvious offsets (its position, and lining up the
 * low side, the middle or the high side of the two bounds) and keeping the one under which the most of its points land
 * on points of the body. An unchanged body matches every point under one of them.
 */
function bodySpaceOrigin(localMm: readonly number[], translationMm: Vec3, bodyMm: readonly number[]): Vec3 {
  const quantised = (value: number): number => Math.round(value * SIGNATURE_QUANTUM_PER_MM);
  return [0, 1, 2].map((axis) => {
    const own = axisValues(localMm, axis);
    const theirs = axisValues(bodyMm, axis);
    if (own.length === 0 || theirs.length === 0) return translationMm[axis]!;
    const [ownLow, ownHigh] = bounds(own);
    const [theirLow, theirHigh] = bounds(theirs);
    const known = new Set(theirs.map(quantised));
    const candidates = [translationMm[axis]!, theirLow - ownLow, (theirLow + theirHigh - ownLow - ownHigh) / 2, theirHigh - ownHigh];
    let best = candidates[0]!;
    let bestCount = -1;
    for (const candidate of candidates) {
      const count = own.reduce((total, value) => total + (known.has(quantised(value + candidate)) ? 1 : 0), 0);
      if (count > bestCount) { best = candidate; bestCount = count; }
    }
    return best;
  }) as unknown as Vec3;
}

function axisValues(positionsMm: readonly number[], axis: number): number[] {
  const values: number[] = [];
  for (let index = axis; index < positionsMm.length; index += 3) values.push(positionsMm[index]!);
  return values;
}

function bounds(values: readonly number[]): readonly [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const value of values) {
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return [low, high];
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
