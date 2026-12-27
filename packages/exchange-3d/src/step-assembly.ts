/**
 * Where an assembly STEP file says its parts are.
 *
 * A part's shape is written once, about its own origin. The assembly says where each use of it goes: a
 * NEXT_ASSEMBLY_USAGE_OCCURRENCE names parent and child, and a transformed representation relationship tied to it carries
 * a frame in the child and the matching frame in the parent. Reading the shapes without following that leaves every part
 * piled on the origin, with a part used four times appearing once.
 */

import { add, cross, dot, scale, subtract, type StepPlacement, type StepVec3 } from "./step-geometry.js";
import { argOf, partNamed, refOf, stringOf, type StepParseSuccess } from "./step-part21.js";

/** A rigid motion: the images of the three axes and of the origin. */
export interface StepTransform {
  readonly x: StepVec3;
  readonly y: StepVec3;
  readonly z: StepVec3;
  readonly t: StepVec3;
}

export interface StepInstance {
  readonly solidId: number;
  /** The occurrence names from the top of the assembly down; empty for a body that is not placed by an assembly. */
  readonly path: readonly string[];
  readonly transform: StepTransform;
}

export interface StepInstances {
  readonly instances: readonly StepInstance[];
  /** Occurrences whose placement could not be read, so their parts sit at their own origin. */
  readonly unplaced: number;
  /** True when the assembly has more placements than are expanded. */
  readonly truncated: boolean;
}

export const IDENTITY: StepTransform = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], t: [0, 0, 0] };

const MAX_INSTANCES = 2000;
const MAX_DEPTH = 32;

export function applyTransform(transform: StepTransform, point: StepVec3): StepVec3 {
  return add(transform.t, turn(transform, point));
}

function turn(transform: StepTransform, direction: StepVec3): StepVec3 {
  return add(add(scale(transform.x, direction[0]), scale(transform.y, direction[1])), scale(transform.z, direction[2]));
}

function compose(outer: StepTransform, inner: StepTransform): StepTransform {
  return { x: turn(outer, inner.x), y: turn(outer, inner.y), z: turn(outer, inner.z), t: applyTransform(outer, inner.t) };
}

function frameOf(placement: StepPlacement): StepTransform {
  return { x: placement.refDirection, y: cross(placement.axis, placement.refDirection), z: placement.axis, t: placement.origin };
}

function inverse(transform: StepTransform): StepTransform {
  const { x, y, z, t } = transform;
  const back: StepTransform = { x: [x[0], y[0], z[0]], y: [x[1], y[1], z[1]], z: [x[2], y[2], z[2]], t: [0, 0, 0] };
  return { ...back, t: subtract([0, 0, 0], [dot(x, t), dot(y, t), dot(z, t)]) };
}

export function placedInstances(
  parsed: StepParseSuccess,
  solidIds: readonly number[],
  representationOfItem: ReadonlyMap<number, number>,
  placementOf: (id: number | undefined) => StepPlacement | undefined
): StepInstances {
  const entity = (id: number | undefined) => (id === undefined ? undefined : parsed.entities.get(id));

  // Representations joined by a plain relationship hold the same shape: one carries the frames, another the solid.
  const parent = new Map<number, number>();
  const groupOf = (id: number): number => {
    let at = id;
    while (parent.has(at)) at = parent.get(at)!;
    return at;
  };
  const relationEnds = (id: number): readonly [number, number] | undefined => {
    const instance = entity(id);
    const part = [partNamed(instance, "REPRESENTATION_RELATIONSHIP"), partNamed(instance, "SHAPE_REPRESENTATION_RELATIONSHIP")].find((candidate) => (candidate?.args.length ?? 0) >= 4);
    if (part === undefined) return undefined;
    const first = refOf(argOf(part, 2));
    const second = refOf(argOf(part, 3));
    return first === undefined || second === undefined ? undefined : [first, second];
  };
  for (const id of parsed.byName.get("SHAPE_REPRESENTATION_RELATIONSHIP") ?? []) {
    if (partNamed(entity(id), "REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION") !== undefined) continue;
    const ends = relationEnds(id);
    if (ends === undefined) continue;
    const [first, second] = [groupOf(ends[0]), groupOf(ends[1])];
    if (first !== second) parent.set(second, first);
  }

  // Which representation groups are the shape of which product definition.
  const groupsOfDefinition = new Map<number, Set<number>>();
  for (const id of parsed.byName.get("SHAPE_DEFINITION_REPRESENTATION") ?? []) {
    const part = partNamed(entity(id), "SHAPE_DEFINITION_REPRESENTATION");
    if (part === undefined) continue;
    const representation = refOf(argOf(part, 1));
    const shape = partNamed(entity(refOf(argOf(part, 0))), "PRODUCT_DEFINITION_SHAPE");
    const definition = shape === undefined ? undefined : refOf(argOf(shape, 2));
    if (representation === undefined || definition === undefined || partNamed(entity(definition), "PRODUCT_DEFINITION") === undefined) continue;
    const groups = groupsOfDefinition.get(definition) ?? new Set<number>();
    groups.add(groupOf(representation));
    groupsOfDefinition.set(definition, groups);
  }

  const solidsOfGroup = new Map<number, number[]>();
  for (const solidId of solidIds) {
    const representation = representationOfItem.get(solidId);
    if (representation === undefined) continue;
    const group = groupOf(representation);
    const held = solidsOfGroup.get(group) ?? [];
    held.push(solidId);
    solidsOfGroup.set(group, held);
  }

  interface Usage { readonly parentDefinition: number; readonly childDefinition: number; readonly name: string; transform?: StepTransform }
  const usages = new Map<number, Usage>();
  for (const id of parsed.byName.get("NEXT_ASSEMBLY_USAGE_OCCURRENCE") ?? []) {
    const part = partNamed(entity(id), "NEXT_ASSEMBLY_USAGE_OCCURRENCE");
    if (part === undefined) continue;
    const parentDefinition = refOf(argOf(part, 3));
    const childDefinition = refOf(argOf(part, 4));
    if (parentDefinition === undefined || childDefinition === undefined) continue;
    usages.set(id, { parentDefinition, childDefinition, name: stringOf(argOf(part, 1), stringOf(argOf(part, 0))) });
  }
  for (const id of parsed.byName.get("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION") ?? []) {
    const part = partNamed(entity(id), "CONTEXT_DEPENDENT_SHAPE_REPRESENTATION");
    if (part === undefined) continue;
    const relationship = refOf(argOf(part, 0));
    const shape = partNamed(entity(refOf(argOf(part, 1))), "PRODUCT_DEFINITION_SHAPE");
    const usage = shape === undefined ? undefined : usages.get(refOf(argOf(shape, 2)) ?? -1);
    if (usage === undefined || relationship === undefined) continue;
    const ends = relationEnds(relationship);
    const transformed = partNamed(entity(relationship), "REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION");
    const item = transformed === undefined ? undefined : partNamed(entity(refOf(argOf(transformed, 0))), "ITEM_DEFINED_TRANSFORMATION");
    if (ends === undefined || item === undefined) continue;
    const first = placementOf(refOf(argOf(item, 2)));
    const second = placementOf(refOf(argOf(item, 3)));
    if (first === undefined || second === undefined) continue;
    // The child is usually the first representation, but some writers put the parent first and swap the frames with it.
    const childGroups = groupsOfDefinition.get(usage.childDefinition);
    const childFirst = childGroups === undefined || childGroups.has(groupOf(ends[0])) || !childGroups.has(groupOf(ends[1]));
    usage.transform = childFirst ? compose(frameOf(second), inverse(frameOf(first))) : compose(frameOf(first), inverse(frameOf(second)));
  }

  const childrenOf = new Map<number, Usage[]>();
  const used = new Set<number>();
  for (const usage of usages.values()) {
    const held = childrenOf.get(usage.parentDefinition) ?? [];
    held.push(usage);
    childrenOf.set(usage.parentDefinition, held);
    used.add(usage.childDefinition);
  }

  const instances: StepInstance[] = [];
  const placed = new Set<number>();
  let unplaced = 0;
  let truncated = false;
  const walk = (definition: number, transform: StepTransform, path: readonly string[], depth: number): void => {
    for (const group of groupsOfDefinition.get(definition) ?? []) {
      for (const solidId of solidsOfGroup.get(group) ?? []) {
        if (instances.length >= MAX_INSTANCES) {
          truncated = true;
          return;
        }
        instances.push({ solidId, path, transform });
        placed.add(solidId);
      }
    }
    if (depth >= MAX_DEPTH) return;
    for (const usage of childrenOf.get(definition) ?? []) {
      if (truncated) return;
      if (usage.transform === undefined) unplaced += 1;
      walk(usage.childDefinition, compose(transform, usage.transform ?? IDENTITY), [...path, usage.name], depth + 1);
    }
  };
  for (const definition of childrenOf.keys()) if (!used.has(definition)) walk(definition, IDENTITY, [], 0);
  for (const solidId of solidIds) if (!placed.has(solidId)) instances.push({ solidId, path: [], transform: IDENTITY });
  return { instances, unplaced, truncated };
}
