import { triangulateLoops } from "../../occt-kernel-adapter/src/polygon.js";
import {
  add,
  cross,
  curveDomain,
  closestCurveParameter,
  dot,
  evaluateCurve,
  evaluateSurface,
  length3,
  normalize,
  perpendicularTo,
  placementY,
  scale,
  subtract,
  surfaceParametersOf,
  type StepCurve,
  type StepPlacement,
  type StepSurface,
  type StepVec3
} from "./step-geometry.js";
import {
  argOf,
  danglingReferences,
  flagOf,
  listOf,
  numberOf,
  numbersOf,
  parseStepText,
  partNamed,
  refOf,
  refsOf,
  stringOf,
  type StepEntity,
  type StepEntityPart,
  type StepParseSuccess,
  type StepValue
} from "./step-part21.js";

/**
 * Reading STEP into the mesh-solid representation PS3D works in.
 *
 * What is read exactly: the shape of every face whose surface is a plane, a cylinder, a cone, a sphere, a torus, a
 * surface of linear extrusion or a surface of revolution, and the shape of every edge that is a line, a circle, an
 * ellipse, a polyline or a B-spline (rational included). Such a face is evaluated on its own surface, so the triangles
 * sit on the real surface to within the chord tolerance asked for, and curved edges come back curved.
 *
 * What is approximated, and counted as approximated so the user is told: a face on a B-spline surface, which this
 * reader meshes from its boundary instead of its own surface, and a face whose boundary cannot be triangulated as a
 * polygon (a full-turn face with a seam), which is meshed over the rectangle its parameters span.
 *
 * What is not read at all is counted by entity name and reported, never guessed at: PS3D does not rebuild a feature
 * history, constraints or tolerances from a STEP file, and does not pretend the result is an exact B-rep body.
 */

export interface StepReadOptions {
  /** How far a triangle may sit from the real surface, in millimetres. */
  readonly chordToleranceMm?: number;
  /** An upper bound on the triangles one face may produce, so a huge file cannot exhaust memory. */
  readonly maxTrianglesPerFace?: number;
  /** An upper bound on the triangles one file may produce. */
  readonly maxTriangles?: number;
}

export interface StepSolidImport {
  readonly name: string;
  readonly productName: string;
  /** "exact-brep" when the faces were evaluated on their own surfaces; "tessellated" when the file itself held triangles. */
  readonly source: "exact-brep" | "tessellated";
  readonly positionsMm: readonly number[];
  readonly indices: readonly number[];
  readonly faceCount: number;
  /** Faces this reader could only approximate; zero means every face sits on its own surface. */
  readonly approximatedFaces: number;
}

export interface StepOccurrenceImport {
  readonly name: string;
  readonly parentName: string;
  readonly childName: string;
}

export interface StepImportReport {
  readonly schema: string;
  readonly unitName: string;
  readonly mmPerUnit: number;
  readonly solids: readonly StepSolidImport[];
  readonly occurrences: readonly StepOccurrenceImport[];
  /** The strings of FILE_DESCRIPTION: what the writing application said about the file. */
  readonly description: readonly string[];
  readonly warnings: readonly string[];
  /** Entity keywords the reader skipped, with how many of each. */
  readonly skipped: Readonly<Record<string, number>>;
}

export type StepReadResult =
  | { readonly ok: true; readonly value: StepImportReport }
  | { readonly ok: false; readonly message: string; readonly recovery: string };

const SOLID_KEYWORDS = ["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "FACETED_BREP", "SHELL_BASED_SURFACE_MODEL", "TESSELLATED_SOLID", "TESSELLATED_SHELL"] as const;
const SURFACE_KEYWORDS = ["PLANE", "CYLINDRICAL_SURFACE", "CONICAL_SURFACE", "SPHERICAL_SURFACE", "TOROIDAL_SURFACE", "DEGENERATE_TOROIDAL_SURFACE", "SURFACE_OF_LINEAR_EXTRUSION", "SURFACE_OF_REVOLUTION"] as const;

/** SI length prefixes, as the factor from the prefixed metre to the millimetre. */
const PREFIX_TO_MM: Readonly<Record<string, number>> = {
  NANO: 1e-6, MICRO: 1e-3, MILLI: 1, CENTI: 10, DECI: 100, DECA: 1e4, HECTO: 1e5, KILO: 1e6, MEGA: 1e9
};

export function readStepFile(source: string, options: StepReadOptions = {}): StepReadResult {
  const parsed = parseStepText(source);
  if (!parsed.ok) return { ok: false, message: parsed.message, recovery: "Export the model again as a text STEP file (AP203, AP214 or AP242)." };
  const dangling = danglingReferences(parsed);
  const warnings: string[] = [];
  if (dangling.length > 0) {
    return {
      ok: false,
      message: `The STEP file refers to ${dangling.length} entit${dangling.length === 1 ? "y it" : "ies it"} does not hold, starting with ${dangling[0]}`,
      recovery: "The file is incomplete or was cut off in transfer. Export it again."
    };
  }

  const unit = detectUnit(parsed);
  if (unit.source !== "file") warnings.push(`The file does not declare a length unit; ${unit.name} are assumed. Check the size of the model before you rely on it.`);
  const reader = new ShapeReader(parsed, unit.mmPerUnit, options);
  const productNames = productNameByRepresentation(parsed);
  const representationOfItem = itemToRepresentation(parsed);

  const solids: StepSolidImport[] = [];
  let triangles = 0;
  const limit = options.maxTriangles !== undefined && options.maxTriangles > 0 ? options.maxTriangles : 4_000_000;
  for (const keyword of SOLID_KEYWORDS) {
    for (const id of parsed.byName.get(keyword) ?? []) {
      if (triangles >= limit) {
        warnings.push(`The file holds more than ${limit.toLocaleString()} triangles; the bodies after ${solids.length} were left out.`);
        break;
      }
      const entity = parsed.entities.get(id);
      const part = partNamed(entity, keyword);
      if (entity === undefined || part === undefined) continue;
      const built = reader.solidOf(entity, part, keyword);
      if (built === undefined) continue;
      const representation = representationOfItem.get(id);
      const productName = representation === undefined ? "" : productNames.get(representation) ?? "";
      solids.push({ ...built, productName });
      triangles += built.indices.length / 3;
    }
  }
  if (solids.length === 0) {
    return {
      ok: false,
      message: "The STEP file holds no solid body this reader can build: it has no manifold B-rep, faceted B-rep, shell model or tessellated solid.",
      recovery: "Export the model as a solid (not wireframe or surfaces only) and open that file."
    };
  }

  warnings.push(...reader.warnings);
  const approximated = solids.reduce((total, solid) => total + solid.approximatedFaces, 0);
  if (approximated > 0) warnings.push(`${approximated} face${approximated === 1 ? " was" : "s were"} approximated from its boundary rather than evaluated on its own surface; the shape near those faces may be off by more than the chord tolerance.`);

  return {
    ok: true,
    value: {
      schema: parsed.schema[0] ?? "",
      unitName: unit.name,
      mmPerUnit: unit.mmPerUnit,
      solids,
      occurrences: occurrencesOf(parsed),
      description: parsed.description,
      warnings,
      skipped: reader.skippedCounts
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Units, products and assembly structure
// ---------------------------------------------------------------------------------------------------------------------

function detectUnit(parsed: StepParseSuccess): { readonly name: string; readonly mmPerUnit: number; readonly source: "file" | "assumed" } {
  for (const id of parsed.byName.get("GLOBAL_UNIT_ASSIGNED_CONTEXT") ?? []) {
    const part = partNamed(parsed.entities.get(id), "GLOBAL_UNIT_ASSIGNED_CONTEXT");
    for (const unitId of refsOf(argOf(part ?? { name: "", args: [] }, 0))) {
      const unit = parsed.entities.get(unitId);
      if (unit === undefined) continue;
      const conversion = partNamed(unit, "CONVERSION_BASED_UNIT");
      if (conversion !== undefined && partNamed(unit, "LENGTH_UNIT") !== undefined) {
        const measureId = refOf(argOf(conversion, 1));
        const measure = measureId === undefined ? undefined : partNamed(parsed.entities.get(measureId), "LENGTH_MEASURE_WITH_UNIT");
        const factor = measure === undefined ? 1 : numberOf(argOf(measure, 0), 1);
        const baseId = measure === undefined ? undefined : refOf(argOf(measure, 1));
        const baseMm = baseId === undefined ? 1 : siLengthToMm(parsed.entities.get(baseId)) ?? 1;
        return { name: stringOf(argOf(conversion, 0), "converted unit").toLowerCase(), mmPerUnit: factor * baseMm, source: "file" };
      }
      if (partNamed(unit, "LENGTH_UNIT") !== undefined) {
        const millimetres = siLengthToMm(unit);
        if (millimetres !== undefined) return { name: millimetres === 1 ? "millimetres" : `${millimetres} mm units`, mmPerUnit: millimetres, source: "file" };
      }
    }
  }
  return { name: "millimetres", mmPerUnit: 1, source: "assumed" };
}

function siLengthToMm(unit: StepEntity | undefined): number | undefined {
  const si = partNamed(unit, "SI_UNIT");
  if (si === undefined) return undefined;
  const name = argOf(si, 1);
  if (name === undefined || name.kind !== "enum" || name.value !== "METRE") return undefined;
  const prefix = argOf(si, 0);
  if (prefix === undefined) return 1000;
  return prefix.kind === "enum" ? PREFIX_TO_MM[prefix.value] ?? 1000 : 1000;
}

/** Representation id to the name of the product it is the shape of. */
function productNameByRepresentation(parsed: StepParseSuccess): ReadonlyMap<number, string> {
  const names = new Map<number, string>();
  for (const id of parsed.byName.get("SHAPE_DEFINITION_REPRESENTATION") ?? []) {
    const part = partNamed(parsed.entities.get(id), "SHAPE_DEFINITION_REPRESENTATION");
    if (part === undefined) continue;
    const representation = refOf(argOf(part, 1));
    const definedId = refOf(argOf(part, 0));
    if (representation === undefined || definedId === undefined) continue;
    const name = productNameOfDefinitionShape(parsed, definedId);
    if (name !== undefined) names.set(representation, name);
  }
  return names;
}

function productNameOfDefinitionShape(parsed: StepParseSuccess, definitionShapeId: number): string | undefined {
  const shape = partNamed(parsed.entities.get(definitionShapeId), "PRODUCT_DEFINITION_SHAPE");
  const definitionId = shape === undefined ? definitionShapeId : refOf(argOf(shape, 2));
  if (definitionId === undefined) return undefined;
  return productNameOfDefinition(parsed, definitionId);
}

function productNameOfDefinition(parsed: StepParseSuccess, definitionId: number): string | undefined {
  const definition = partNamed(parsed.entities.get(definitionId), "PRODUCT_DEFINITION");
  if (definition === undefined) return undefined;
  const formationId = refOf(argOf(definition, 2));
  const formation = formationId === undefined
    ? undefined
    : partNamed(parsed.entities.get(formationId), "PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE") ?? partNamed(parsed.entities.get(formationId), "PRODUCT_DEFINITION_FORMATION");
  const productId = formation === undefined ? undefined : refOf(argOf(formation, 2));
  const product = productId === undefined ? undefined : partNamed(parsed.entities.get(productId), "PRODUCT");
  if (product === undefined) return undefined;
  const name = stringOf(argOf(product, 1));
  return name.length > 0 ? name : stringOf(argOf(product, 0));
}

/** Representation item id to the representation that holds it. */
function itemToRepresentation(parsed: StepParseSuccess): ReadonlyMap<number, number> {
  const owners = new Map<number, number>();
  for (const [name, ids] of parsed.byName) {
    if (!name.endsWith("REPRESENTATION")) continue;
    for (const id of ids) {
      const part = partNamed(parsed.entities.get(id), name);
      if (part === undefined) continue;
      for (const item of refsOf(argOf(part, 1))) if (!owners.has(item)) owners.set(item, id);
    }
  }
  return owners;
}

function occurrencesOf(parsed: StepParseSuccess): readonly StepOccurrenceImport[] {
  const occurrences: StepOccurrenceImport[] = [];
  for (const keyword of ["NEXT_ASSEMBLY_USAGE_OCCURRENCE", "SPECIFIED_HIGHER_USAGE_OCCURRENCE"]) {
    for (const id of parsed.byName.get(keyword) ?? []) {
      const part = partNamed(parsed.entities.get(id), keyword);
      if (part === undefined) continue;
      const parentId = refOf(argOf(part, 3));
      const childId = refOf(argOf(part, 4));
      occurrences.push({
        name: stringOf(argOf(part, 1), stringOf(argOf(part, 0))),
        parentName: parentId === undefined ? "" : productNameOfDefinition(parsed, parentId) ?? "",
        childName: childId === undefined ? "" : productNameOfDefinition(parsed, childId) ?? ""
      });
    }
  }
  return occurrences;
}

// ---------------------------------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------------------------------

interface MeshBuilder {
  readonly positions: number[];
  readonly indices: number[];
}

class ShapeReader {
  readonly warnings: string[] = [];
  private readonly skipped = new Map<string, number>();
  private readonly tolerance: number;
  private readonly faceTriangleLimit: number;

  constructor(private readonly parsed: StepParseSuccess, private readonly mmPerUnit: number, options: StepReadOptions) {
    this.tolerance = Math.max(0.0005, Math.min(5, options.chordToleranceMm ?? 0.05));
    this.faceTriangleLimit = Math.max(16, Math.min(200_000, options.maxTrianglesPerFace ?? 20_000));
  }

  get skippedCounts(): Readonly<Record<string, number>> {
    return Object.fromEntries([...this.skipped.entries()].sort((left, right) => right[1] - left[1]));
  }

  private skip(name: string): void {
    this.skipped.set(name, (this.skipped.get(name) ?? 0) + 1);
  }

  solidOf(entity: StepEntity, part: StepEntityPart, keyword: string): Omit<StepSolidImport, "productName"> | undefined {
    const name = stringOf(argOf(part, 0), `body ${entity.id}`);
    if (keyword === "TESSELLATED_SOLID" || keyword === "TESSELLATED_SHELL") {
      const mesh: MeshBuilder = { positions: [], indices: [] };
      let sets = 0;
      for (const itemId of refsOf(argOf(part, 1))) sets += this.tessellatedSet(itemId, mesh) ? 1 : 0;
      if (mesh.indices.length === 0) return undefined;
      return { name, source: "tessellated", positionsMm: mesh.positions, indices: mesh.indices, faceCount: sets, approximatedFaces: 0 };
    }
    const shells: number[] = [];
    if (keyword === "SHELL_BASED_SURFACE_MODEL") shells.push(...refsOf(argOf(part, 1)));
    else {
      const outer = refOf(argOf(part, 1));
      if (outer !== undefined) shells.push(outer);
      if (keyword === "BREP_WITH_VOIDS") shells.push(...refsOf(argOf(part, 2)));
    }
    const mesh: MeshBuilder = { positions: [], indices: [] };
    let faceCount = 0;
    let approximated = 0;
    for (const shellId of shells) {
      const resolved = this.resolveShell(shellId);
      if (resolved === undefined) continue;
      for (const faceId of resolved.faces) {
        const added = this.appendFace(faceId, resolved.forward, mesh);
        if (added === undefined) continue;
        faceCount += 1;
        approximated += added.approximated ? 1 : 0;
      }
    }
    if (mesh.indices.length === 0) return undefined;
    return { name, source: "exact-brep", positionsMm: mesh.positions, indices: mesh.indices, faceCount, approximatedFaces: approximated };
  }

  private resolveShell(shellId: number): { readonly faces: readonly number[]; readonly forward: boolean } | undefined {
    const entity = this.parsed.entities.get(shellId);
    if (entity === undefined) return undefined;
    const oriented = partNamed(entity, "ORIENTED_CLOSED_SHELL");
    if (oriented !== undefined) {
      const inner = refOf(argOf(oriented, 2));
      const resolved = inner === undefined ? undefined : this.resolveShell(inner);
      if (resolved === undefined) return undefined;
      return { faces: resolved.faces, forward: resolved.forward === flagOf(argOf(oriented, 3)) };
    }
    for (const keyword of ["CLOSED_SHELL", "OPEN_SHELL"]) {
      const part = partNamed(entity, keyword);
      if (part !== undefined) return { faces: refsOf(argOf(part, 1)), forward: true };
    }
    this.skip(entity.parts[0]?.name ?? "shell");
    return undefined;
  }

  /** Adds one face's triangles. The winding follows the face's outward normal, so the mesh comes out facing outwards. */
  private appendFace(faceId: number, shellForward: boolean, mesh: MeshBuilder): { readonly approximated: boolean } | undefined {
    const entity = this.parsed.entities.get(faceId);
    if (entity === undefined) return undefined;
    const orientedFace = partNamed(entity, "ORIENTED_FACE");
    if (orientedFace !== undefined) {
      const inner = refOf(argOf(orientedFace, 2));
      return inner === undefined ? undefined : this.appendFace(inner, shellForward === flagOf(argOf(orientedFace, 3)), mesh);
    }
    const part = partNamed(entity, "ADVANCED_FACE") ?? partNamed(entity, "FACE_SURFACE");
    if (part === undefined) {
      this.skip(entity.parts[0]?.name ?? "face");
      return undefined;
    }
    const surfaceId = refOf(argOf(part, 2));
    const surface = surfaceId === undefined ? undefined : this.surfaceOf(surfaceId);
    const sameSense = flagOf(argOf(part, 3));
    const bounds: { readonly points: readonly StepVec3[]; readonly outer: boolean }[] = [];
    for (const boundId of refsOf(argOf(part, 1))) {
      const bound = this.parsed.entities.get(boundId);
      const boundPart = partNamed(bound, "FACE_OUTER_BOUND") ?? partNamed(bound, "FACE_BOUND");
      if (boundPart === undefined) continue;
      const loopId = refOf(argOf(boundPart, 1));
      if (loopId === undefined) continue;
      const points = this.loopPoints(loopId, flagOf(argOf(boundPart, 2)));
      if (points.length >= 3) bounds.push({ points, outer: partNamed(bound, "FACE_OUTER_BOUND") !== undefined });
    }
    if (bounds.length === 0) return undefined;
    const outward = sameSense === shellForward;
    const tessellated = this.tessellateFace(surface, bounds, outward);
    if (tessellated === undefined) return undefined;
    const offset = mesh.positions.length / 3;
    mesh.positions.push(...tessellated.positions);
    for (const index of tessellated.indices) mesh.indices.push(index + offset);
    return { approximated: tessellated.approximated };
  }

  private tessellatedSet(itemId: number, mesh: MeshBuilder): boolean {
    const entity = this.parsed.entities.get(itemId);
    const part = partNamed(entity, "TRIANGULATED_FACE_SET") ?? partNamed(entity, "COMPLEX_TRIANGULATED_FACE_SET");
    if (part === undefined) {
      this.skip(entity?.parts[0]?.name ?? "tessellated item");
      return false;
    }
    const coordinatesId = refOf(argOf(part, 1));
    const coordinates = coordinatesId === undefined ? undefined : partNamed(this.parsed.entities.get(coordinatesId), "COORDINATES_LIST");
    if (coordinates === undefined) return false;
    const points = listOf(argOf(coordinates, 2)).map((entry) => numbersOf(entry));
    const offset = mesh.positions.length / 3;
    for (const point of points) mesh.positions.push((point[0] ?? 0) * this.mmPerUnit, (point[1] ?? 0) * this.mmPerUnit, (point[2] ?? 0) * this.mmPerUnit);
    // A tessellated face set may re-index its points through pnindex; without it the triangles index the list directly.
    const pnindex = numbersOf(argOf(part, 4)).map((value) => Math.trunc(value));
    const resolve = (oneBased: number): number => {
      const slot = Math.trunc(oneBased) - 1;
      const mapped = pnindex.length === 0 ? slot : (pnindex[slot] ?? slot + 1) - 1;
      return offset + Math.max(0, Math.min(points.length - 1, mapped));
    };
    let added = false;
    for (const triangle of listOf(argOf(part, 5))) {
      const corners = numbersOf(triangle);
      if (corners.length < 3) continue;
      mesh.indices.push(resolve(corners[0]!), resolve(corners[1]!), resolve(corners[2]!));
      added = true;
    }
    return added;
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Geometry
  // -------------------------------------------------------------------------------------------------------------------

  private point(id: number | undefined): StepVec3 | undefined {
    if (id === undefined) return undefined;
    const part = partNamed(this.parsed.entities.get(id), "CARTESIAN_POINT");
    if (part === undefined) return undefined;
    const values = numbersOf(argOf(part, 1));
    return [(values[0] ?? 0) * this.mmPerUnit, (values[1] ?? 0) * this.mmPerUnit, (values[2] ?? 0) * this.mmPerUnit];
  }

  private direction(id: number | undefined): StepVec3 | undefined {
    if (id === undefined) return undefined;
    const entity = this.parsed.entities.get(id);
    const vector = partNamed(entity, "VECTOR");
    if (vector !== undefined) return this.direction(refOf(argOf(vector, 1)));
    const part = partNamed(entity, "DIRECTION");
    if (part === undefined) return undefined;
    const values = numbersOf(argOf(part, 1));
    return normalize([values[0] ?? 0, values[1] ?? 0, values[2] ?? 0]);
  }

  private placementOf(id: number | undefined): StepPlacement | undefined {
    if (id === undefined) return undefined;
    const part = partNamed(this.parsed.entities.get(id), "AXIS2_PLACEMENT_3D");
    if (part === undefined) return undefined;
    const origin = this.point(refOf(argOf(part, 1)));
    if (origin === undefined) return undefined;
    const axis = this.direction(refOf(argOf(part, 2))) ?? [0, 0, 1];
    const requested = this.direction(refOf(argOf(part, 3))) ?? perpendicularTo(axis);
    const reference = normalize(subtract(requested, scale(axis, dot(requested, axis)))) ?? perpendicularTo(axis);
    return { origin, axis, refDirection: reference };
  }

  surfaceOf(id: number): StepSurface | undefined {
    const entity = this.parsed.entities.get(id);
    if (entity === undefined) return undefined;
    for (const keyword of SURFACE_KEYWORDS) {
      const part = partNamed(entity, keyword);
      if (part === undefined) continue;
      if (keyword === "SURFACE_OF_LINEAR_EXTRUSION") {
        const curveId = refOf(argOf(part, 1));
        const curve = curveId === undefined ? undefined : this.curveOf(curveId);
        const direction = this.direction(refOf(argOf(part, 2)));
        if (curve === undefined || direction === undefined) break;
        return { kind: "linear-extrusion", curve, direction, lengthMm: 1 };
      }
      if (keyword === "SURFACE_OF_REVOLUTION") {
        const curveId = refOf(argOf(part, 1));
        const curve = curveId === undefined ? undefined : this.curveOf(curveId);
        const axisId = refOf(argOf(part, 2));
        const axisPart = axisId === undefined ? undefined : partNamed(this.parsed.entities.get(axisId), "AXIS1_PLACEMENT");
        const origin = axisPart === undefined ? undefined : this.point(refOf(argOf(axisPart, 1)));
        const direction = axisPart === undefined ? undefined : this.direction(refOf(argOf(axisPart, 2))) ?? [0, 0, 1];
        if (curve === undefined || origin === undefined || direction === undefined) break;
        return { kind: "revolution", curve, axisOrigin: origin, axisDirection: direction };
      }
      const placement = this.placementOf(refOf(argOf(part, 1)));
      if (placement === undefined) break;
      if (keyword === "PLANE") return { kind: "plane", placement };
      if (keyword === "CYLINDRICAL_SURFACE") return { kind: "cylinder", placement, radiusMm: numberOf(argOf(part, 2)) * this.mmPerUnit };
      if (keyword === "SPHERICAL_SURFACE") return { kind: "sphere", placement, radiusMm: numberOf(argOf(part, 2)) * this.mmPerUnit };
      if (keyword === "CONICAL_SURFACE") return { kind: "cone", placement, radiusMm: numberOf(argOf(part, 2)) * this.mmPerUnit, semiAngleRad: numberOf(argOf(part, 3)) };
      return { kind: "torus", placement, majorRadiusMm: numberOf(argOf(part, 2)) * this.mmPerUnit, minorRadiusMm: numberOf(argOf(part, 3)) * this.mmPerUnit };
    }
    this.skip(entity.parts[entity.parts.length - 1]?.name ?? "surface");
    return undefined;
  }

  curveOf(id: number): StepCurve | undefined {
    const entity = this.parsed.entities.get(id);
    if (entity === undefined) return undefined;
    const trimmed = partNamed(entity, "TRIMMED_CURVE");
    if (trimmed !== undefined) {
      const basis = refOf(argOf(trimmed, 1));
      return basis === undefined ? undefined : this.curveOf(basis);
    }
    for (const keyword of ["SURFACE_CURVE", "SEAM_CURVE", "INTERSECTION_CURVE", "COMPOSITE_CURVE_SEGMENT"]) {
      const part = partNamed(entity, keyword);
      if (part === undefined) continue;
      const inner = refOf(argOf(part, keyword === "COMPOSITE_CURVE_SEGMENT" ? 3 : 1));
      if (inner !== undefined) return this.curveOf(inner);
    }
    const line = partNamed(entity, "LINE");
    if (line !== undefined) {
      const origin = this.point(refOf(argOf(line, 1)));
      const direction = this.direction(refOf(argOf(line, 2)));
      if (origin === undefined || direction === undefined) return undefined;
      return { kind: "line", origin, direction };
    }
    const circle = partNamed(entity, "CIRCLE");
    if (circle !== undefined) {
      const placement = this.placementOf(refOf(argOf(circle, 1)));
      return placement === undefined ? undefined : { kind: "circle", placement, radiusMm: numberOf(argOf(circle, 2)) * this.mmPerUnit };
    }
    const ellipse = partNamed(entity, "ELLIPSE");
    if (ellipse !== undefined) {
      const placement = this.placementOf(refOf(argOf(ellipse, 1)));
      return placement === undefined
        ? undefined
        : { kind: "ellipse", placement, semiAxis1Mm: numberOf(argOf(ellipse, 2)) * this.mmPerUnit, semiAxis2Mm: numberOf(argOf(ellipse, 3)) * this.mmPerUnit };
    }
    const bspline = this.bsplineOf(entity);
    if (bspline !== undefined) return bspline;
    const polyline = partNamed(entity, "POLYLINE");
    if (polyline !== undefined) {
      const points = refsOf(argOf(polyline, 1)).flatMap((pointId) => { const point = this.point(pointId); return point === undefined ? [] : [point]; });
      if (points.length >= 2) {
        // A polyline is read as the straight chain it is: one degree-one B-spline through its points.
        const knots = points.map((_, index) => index);
        return { kind: "bspline", degree: 1, controls: points, knots, multiplicities: knots.map((_, index) => (index === 0 || index === knots.length - 1 ? 2 : 1)) };
      }
    }
    this.skip(entity.parts[entity.parts.length - 1]?.name ?? "curve");
    return undefined;
  }

  /** A B-spline curve, simple or rational. A rational one is a complex instance whose parts carry the pieces. */
  private bsplineOf(entity: StepEntity): StepCurve | undefined {
    const withKnots = partNamed(entity, "B_SPLINE_CURVE_WITH_KNOTS");
    if (withKnots === undefined) return undefined;
    const base = partNamed(entity, "B_SPLINE_CURVE");
    const simple = base === undefined;
    const degree = Math.max(1, Math.trunc(numberOf(argOf(simple ? withKnots : base, simple ? 1 : 0), 3)));
    const controlIds = refsOf(argOf(simple ? withKnots : base, simple ? 2 : 1));
    const controls = controlIds.flatMap((pointId) => { const point = this.point(pointId); return point === undefined ? [] : [point]; });
    if (controls.length < degree + 1) return undefined;
    const multiplicities = numbersOf(argOf(withKnots, simple ? 6 : 0)).map((value) => Math.trunc(value));
    const knots = numbersOf(argOf(withKnots, simple ? 7 : 1));
    if (knots.length === 0 || knots.length !== multiplicities.length) return undefined;
    const rational = partNamed(entity, "RATIONAL_B_SPLINE_CURVE");
    const weights = rational === undefined ? undefined : numbersOf(argOf(rational, 0));
    return {
      kind: "bspline",
      degree,
      controls,
      knots,
      multiplicities,
      ...(weights === undefined || weights.length !== controls.length ? {} : { weights })
    };
  }

  /** The 3D points along one loop, in the direction the bound walks it. */
  private loopPoints(loopId: number, forward: boolean): readonly StepVec3[] {
    const entity = this.parsed.entities.get(loopId);
    if (entity === undefined) return [];
    const poly = partNamed(entity, "POLY_LOOP");
    if (poly !== undefined) {
      const points = refsOf(argOf(poly, 1)).flatMap((pointId) => { const point = this.point(pointId); return point === undefined ? [] : [point]; });
      return forward ? points : [...points].reverse();
    }
    const edgeLoop = partNamed(entity, "EDGE_LOOP");
    if (edgeLoop === undefined) {
      if (partNamed(entity, "VERTEX_LOOP") === undefined) this.skip(entity.parts[0]?.name ?? "loop");
      return [];
    }
    const oriented = refsOf(argOf(edgeLoop, 1));
    const walk = forward ? oriented : [...oriented].reverse();
    const points: StepVec3[] = [];
    for (const orientedId of walk) {
      const sampled = this.orientedEdgePoints(orientedId, forward);
      for (const point of sampled) {
        const last = points[points.length - 1];
        if (last !== undefined && length3(subtract(last, point)) < 1e-9) continue;
        points.push(point);
      }
    }
    while (points.length > 1 && length3(subtract(points[0]!, points[points.length - 1]!)) < 1e-9) points.pop();
    return points;
  }

  private orientedEdgePoints(orientedId: number, loopForward: boolean): readonly StepVec3[] {
    const entity = this.parsed.entities.get(orientedId);
    const oriented = partNamed(entity, "ORIENTED_EDGE");
    const edgeId = oriented === undefined ? orientedId : refOf(argOf(oriented, 3));
    const orientation = oriented === undefined ? true : flagOf(argOf(oriented, 4));
    if (edgeId === undefined) return [];
    const edge = partNamed(this.parsed.entities.get(edgeId), "EDGE_CURVE");
    if (edge === undefined) {
      this.skip(this.parsed.entities.get(edgeId)?.parts[0]?.name ?? "edge");
      return [];
    }
    const start = this.vertexPoint(refOf(argOf(edge, 1)));
    const end = this.vertexPoint(refOf(argOf(edge, 2)));
    const curveId = refOf(argOf(edge, 3));
    const curve = curveId === undefined ? undefined : this.curveOf(curveId);
    if (start === undefined || end === undefined) return [];
    const sameSense = flagOf(argOf(edge, 4));
    const sampled = curve === undefined ? [start, end] : this.sampleEdge(curve, start, end, sameSense);
    const runsForward = orientation === loopForward;
    return runsForward ? sampled : [...sampled].reverse();
  }

  private vertexPoint(id: number | undefined): StepVec3 | undefined {
    if (id === undefined) return undefined;
    const part = partNamed(this.parsed.entities.get(id), "VERTEX_POINT");
    return part === undefined ? undefined : this.point(refOf(argOf(part, 1)));
  }

  /**
   * Points along one edge, from its start vertex to its end vertex. The edge's own sense says which way along the curve's
   * parameter it runs, which is what tells the two arcs of a circle apart.
   */
  private sampleEdge(curve: StepCurve, start: StepVec3, end: StepVec3, sameSense: boolean): readonly StepVec3[] {
    if (curve.kind === "line") return [start, end];
    const closed = length3(subtract(start, end)) < 1e-7;
    if (curve.kind === "circle" || curve.kind === "ellipse") {
      const first = closestCurveParameter(curve, sameSense ? start : end);
      const second = closestCurveParameter(curve, sameSense ? end : start);
      let sweep = second - first;
      while (sweep <= 1e-9) sweep += Math.PI * 2;
      if (closed) sweep = Math.PI * 2;
      const radius = curve.kind === "circle" ? curve.radiusMm : Math.max(curve.semiAxis1Mm, curve.semiAxis2Mm);
      const steps = this.angularSteps(sweep, radius);
      const points: StepVec3[] = [];
      for (let index = 0; index <= steps; index += 1) points.push(evaluateCurve(curve, first + (sweep * index) / steps));
      return sameSense ? points : points.reverse();
    }
    const [domainStart, domainEnd] = curveDomain(curve);
    const first = closed ? domainStart : closestCurveParameter(curve, sameSense ? start : end);
    const second = closed ? domainEnd : closestCurveParameter(curve, sameSense ? end : start);
    const steps = Math.max(2, Math.min(256, curve.controls.length * 8));
    const points: StepVec3[] = [];
    for (let index = 0; index <= steps; index += 1) points.push(evaluateCurve(curve, first + ((second - first) * index) / steps));
    return sameSense ? points : points.reverse();
  }

  private angularSteps(sweep: number, radiusMm: number): number {
    if (!(radiusMm > 0)) return 2;
    // Chord sag of a circular arc split into equal steps: r(1 - cos(step/2)); solve for the step that meets the tolerance.
    const ratio = Math.max(-1, Math.min(1, 1 - this.tolerance / radiusMm));
    const step = 2 * Math.acos(ratio);
    return Math.max(2, Math.min(720, Math.ceil(Math.abs(sweep) / Math.max(step, 1e-4))));
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Face meshing
  // -------------------------------------------------------------------------------------------------------------------

  private tessellateFace(
    surface: StepSurface | undefined,
    bounds: readonly { readonly points: readonly StepVec3[]; readonly outer: boolean }[],
    outward: boolean
  ): { readonly positions: readonly number[]; readonly indices: readonly number[]; readonly approximated: boolean } | undefined {
    const fitted = surface ?? planeThrough(bounds[0]!.points);
    if (fitted === undefined) return undefined;
    const ordered = [...bounds].sort((left, right) => Number(right.outer) - Number(left.outer));
    const loops = ordered.map((bound) => unwrapped(fitted, bound.points));
    const outer = loops[0];
    if (outer === undefined || outer.length < 3) return undefined;
    alignLoops(fitted, loops);
    const box = boundingBoxOf(loops.flat());
    if (box === undefined) return undefined;

    // How finely each parameter has to be stepped is a property of the surface, not of the boundary, and the two
    // directions usually differ by a lot: the long way round a bore needs many more steps than its depth needs.
    const cellsU = fitted.kind === "plane" ? 1 : axisCells(fitted, box, 0, this.tolerance);
    const cellsV = fitted.kind === "plane" ? 1 : axisCells(fitted, box, 1, this.tolerance);
    const budget = Math.max(1, Math.floor(this.faceTriangleLimit / 2));
    const overBudget = cellsU * cellsV > budget;
    const shrink = overBudget ? Math.sqrt(budget / (cellsU * cellsV)) : 1;
    const gridU = Math.max(1, Math.floor(cellsU * shrink));
    const gridV = Math.max(1, Math.floor(cellsV * shrink));

    let points: readonly (readonly [number, number])[];
    let indices: readonly number[];
    let approximated = surface === undefined || overBudget;
    const clipped = clippedTriangles(outer, loops.slice(1));
    if (loops.length === 1 && fillsBoundingBox(outer, box) && (gridU > 1 || gridV > 1)) {
      // The common analytic face covers a whole rectangle of parameter space, so a grid over that rectangle is the
      // face itself, stepped as finely as each direction needs and with no sliver triangles to refine away.
      const grid = parameterGrid(box, gridU, gridV);
      points = grid.points;
      indices = grid.indices;
    } else if (clipped !== undefined) {
      const level = Math.ceil(Math.log2(Math.max(2, gridU, gridV)));
      const refined = subdivide(outer.concat(...loops.slice(1)), clipped, level, this.faceTriangleLimit);
      points = refined.points;
      indices = refined.indices;
      // Splitting whole triangles refines both directions at once, so a face that needs very different steps in the
      // two directions is met in the coarser one only; that is an approximation and is counted as one.
      if (refined.level < level) approximated = true;
    } else {
      // A boundary that is not a simple polygon in parameter space (a seam face from another system) is meshed over
      // the rectangle its parameters cover. That is the real surface, but its edges follow the rectangle.
      const grid = parameterGrid(box, Math.max(4, gridU), Math.max(4, gridV));
      points = grid.points;
      indices = grid.indices;
      approximated = true;
    }

    const positions: number[] = [];
    const corners: StepVec3[] = [];
    for (const [u, v] of points) {
      const point = evaluateSurface(fitted, u, v);
      corners.push(point);
      positions.push(point[0], point[1], point[2]);
    }
    const triangles: number[] = [];
    for (let index = 0; index + 2 < indices.length; index += 3) {
      const [a, b, c] = [indices[index]!, indices[index + 1]!, indices[index + 2]!];
      // A grid row that runs into a pole or a cone apex collapses to a single point; those triangles carry no area.
      const edge1 = subtract(corners[b]!, corners[a]!);
      const edge2 = subtract(corners[c]!, corners[a]!);
      if (length3(cross(edge1, edge2)) <= 1e-18) continue;
      // Counter-clockwise in parameter space faces along the surface normal; flip it when the face does not.
      if (outward) triangles.push(a, b, c);
      else triangles.push(a, c, b);
    }
    if (triangles.length === 0) return undefined;
    return { positions, indices: triangles, approximated };
  }
}

/** The parameter rectangle a boundary covers. */
function boundingBoxOf(points: readonly (readonly [number, number])[]): ParameterBox | undefined {
  if (points.length === 0) return undefined;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [u, v] of points) {
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  if (!Number.isFinite(minU) || !Number.isFinite(minV) || !Number.isFinite(maxU) || !Number.isFinite(maxV)) return undefined;
  return { minU, maxU, minV, maxV };
}

interface ParameterBox {
  readonly minU: number;
  readonly maxU: number;
  readonly minV: number;
  readonly maxV: number;
}

/** How many steps one parameter direction needs so the straight chord between two steps stays within the tolerance. */
function axisCells(surface: StepSurface, box: ParameterBox, axis: 0 | 1, tolerance: number): number {
  const span = axis === 0 ? box.maxU - box.minU : box.maxV - box.minV;
  if (!(Math.abs(span) > 0)) return 1;
  const at = (along: number, across: number): StepVec3 =>
    axis === 0 ? evaluateSurface(surface, along, across) : evaluateSurface(surface, across, along);
  const start = axis === 0 ? box.minU : box.minV;
  const acrossValues = [0, 0.5, 1].map((fraction) =>
    axis === 0 ? box.minV + (box.maxV - box.minV) * fraction : box.minU + (box.maxU - box.minU) * fraction
  );
  for (let cells = 1; cells <= 512; cells *= 2) {
    let worst = 0;
    for (const across of acrossValues) {
      for (let cell = 0; cell < cells; cell += 1) {
        const a = start + (span * cell) / cells;
        const b = start + (span * (cell + 1)) / cells;
        const chord = scale(add(at(a, across), at(b, across)), 0.5);
        worst = Math.max(worst, length3(subtract(at((a + b) / 2, across), chord)));
      }
      if (worst > tolerance) break;
    }
    if (worst <= tolerance) return cells;
  }
  return 512;
}

/** Whether a loop covers the whole rectangle its parameters span, which is what an ordinary analytic face does. */
function fillsBoundingBox(loop: readonly (readonly [number, number])[], box: ParameterBox): boolean {
  const area = (box.maxU - box.minU) * (box.maxV - box.minV);
  if (!(area > 0)) return false;
  let twice = 0;
  for (let index = 0; index < loop.length; index += 1) {
    const here = loop[index]!;
    const next = loop[(index + 1) % loop.length]!;
    twice += here[0] * next[1] - next[0] * here[1];
  }
  return Math.abs(twice / 2) >= area * 0.98;
}

/** The ear-clipped triangles of a boundary, or undefined when the boundary is not a simple polygon. */
function clippedTriangles(
  outer: readonly (readonly [number, number])[],
  holes: readonly (readonly (readonly [number, number])[])[]
): readonly number[] | undefined {
  try {
    return triangulateLoops(outer, holes);
  } catch {
    return undefined;
  }
}

/** A plane through a loop of points, used only when the face's own surface cannot be evaluated. */
function planeThrough(points: readonly StepVec3[]): StepSurface | undefined {
  if (points.length < 3) return undefined;
  const centre = scale(points.reduce((total, point) => add(total, point), [0, 0, 0] as StepVec3), 1 / points.length);
  let normal: StepVec3 = [0, 0, 0];
  for (let index = 0; index < points.length; index += 1) {
    const here = points[index]!;
    const next = points[(index + 1) % points.length]!;
    normal = add(normal, cross(subtract(here, centre), subtract(next, centre)));
  }
  const axis = normalize(normal);
  if (axis === undefined) return undefined;
  const reference = normalize(subtract(points[0]!, centre)) ?? perpendicularTo(axis);
  const sideways = normalize(subtract(reference, scale(axis, dot(reference, axis)))) ?? perpendicularTo(axis);
  return { kind: "plane", placement: { origin: centre, axis, refDirection: sideways } };
}

/**
 * The period of each of a surface's two parameters, or zero where the parameter does not repeat. A swept curve's
 * parameter repeats too when the curve closes on itself, which is how an extruded circle comes back to its own start.
 */
function parameterPeriods(surface: StepSurface): readonly [number, number] {
  const turn = Math.PI * 2;
  switch (surface.kind) {
    case "plane":
      return [0, 0];
    case "cylinder":
    case "cone":
      return [turn, 0];
    case "sphere":
    case "torus":
      return [turn, turn];
    case "linear-extrusion":
      return [closedCurvePeriod(surface.curve), 0];
    case "revolution":
      return [turn, closedCurvePeriod(surface.curve)];
  }
}

/** The parameter length of a curve that returns to its own start, or zero for one that does not. */
function closedCurvePeriod(curve: StepCurve): number {
  if (curve.kind === "circle" || curve.kind === "ellipse") return Math.PI * 2;
  if (curve.kind !== "bspline") return 0;
  const [start, end] = curveDomain(curve);
  const first = evaluateCurve(curve, start);
  const last = evaluateCurve(curve, end);
  return length3(subtract(first, last)) <= 1e-7 ? end - start : 0;
}

/** Whether a point sits where one of the surface's parameters has no value of its own: a pole, an apex, or the axis. */
function parameterUndefinedAt(surface: StepSurface, point: StepVec3): boolean {
  const axial = (placement: { readonly origin: StepVec3; readonly axis: StepVec3 }): number => {
    const offset = subtract(point, placement.origin);
    return length3(subtract(offset, scale(placement.axis, dot(offset, placement.axis))));
  };
  switch (surface.kind) {
    case "plane":
    case "linear-extrusion":
    case "torus":
      return false;
    case "cylinder":
    case "cone":
    case "sphere":
      return axial(surface.placement) <= 1e-6;
    case "revolution":
      return axial({ origin: surface.axisOrigin, axis: surface.axisDirection }) <= 1e-6;
  }
}

/**
 * The boundary in parameter space. Repeating parameters are unwrapped so a loop that crosses the seam stays
 * continuous, and a point where a parameter has no value of its own takes the value of its neighbours: at a sphere's
 * pole that means the point appears once for each side of the face that meets there, which keeps the face a rectangle.
 */
function unwrapped(surface: StepSurface, points: readonly StepVec3[]): (readonly [number, number])[] {
  const [periodU, periodV] = parameterPeriods(surface);
  const raw = points.map((point) => ({ uv: surfaceParametersOf(surface, point), undefinedU: parameterUndefinedAt(surface, point) }));
  const anchor = raw.findIndex((entry) => !entry.undefinedU);
  if (anchor < 0) return [];
  const count = raw.length;
  const settled: ([number, number] | undefined)[] = new Array<[number, number] | undefined>(count).fill(undefined);
  let previous: [number, number] = [raw[anchor]!.uv[0], raw[anchor]!.uv[1]];
  settled[anchor] = previous;
  for (let step = 1; step < count; step += 1) {
    const index = (anchor + step) % count;
    const entry = raw[index]!;
    if (entry.undefinedU) continue;
    const next: [number, number] = [
      periodU > 0 ? unwrapNext(previous[0], entry.uv[0], periodU) : entry.uv[0],
      periodV > 0 ? unwrapNext(previous[1], entry.uv[1], periodV) : entry.uv[1]
    ];
    settled[index] = next;
    previous = next;
  }
  const result: (readonly [number, number])[] = [];
  for (let step = 0; step < count; step += 1) {
    const index = (anchor + step) % count;
    const here = settled[index];
    if (here !== undefined) {
      result.push(here);
      continue;
    }
    const before = nearestSettled(settled, index, -1);
    const after = nearestSettled(settled, index, 1);
    if (before === undefined || after === undefined) continue;
    const v = raw[index]!.uv[1];
    result.push([before[0], v] as const);
    if (Math.abs(after[0] - before[0]) > 1e-9) result.push([after[0], v] as const);
  }
  return result;
}

/** The nearest parameter pair that does have a value, walking the loop in the given direction. */
function nearestSettled(
  settled: readonly ([number, number] | undefined)[],
  from: number,
  step: 1 | -1
): readonly [number, number] | undefined {
  const count = settled.length;
  for (let offset = 1; offset <= count; offset += 1) {
    const at = (((from + step * offset) % count) + count) % count;
    const found = settled[at];
    if (found !== undefined) return found;
  }
  return undefined;
}

function unwrapNext(previous: number, value: number, period: number): number {
  const half = period / 2;
  let next = value;
  while (next - previous > half) next -= period;
  while (previous - next > half) next += period;
  return next;
}

/** Shifts each hole loop by whole periods so it falls inside the range the outer loop covers. */
function alignLoops(surface: StepSurface, loops: (readonly [number, number])[][]): void {
  const [periodU, periodV] = parameterPeriods(surface);
  const outer = loops[0];
  if (outer === undefined || (periodU === 0 && periodV === 0)) return;
  const middle = (values: readonly number[]): number => (Math.min(...values) + Math.max(...values)) / 2;
  const centreU = middle(outer.map((entry) => entry[0]));
  const centreV = middle(outer.map((entry) => entry[1]));
  for (let index = 1; index < loops.length; index += 1) {
    const loop = loops[index]!;
    const shiftU = periodU > 0 ? Math.round((centreU - middle(loop.map((entry) => entry[0]))) / periodU) * periodU : 0;
    const shiftV = periodV > 0 ? Math.round((centreV - middle(loop.map((entry) => entry[1]))) / periodV) * periodV : 0;
    if (shiftU === 0 && shiftV === 0) continue;
    loops[index] = loop.map((entry) => [entry[0] + shiftU, entry[1] + shiftV] as const);
  }
}

/** A grid of the given size over a rectangle of parameter space, wound counter-clockwise in that space. */
function parameterGrid(
  box: ParameterBox,
  cellsU: number,
  cellsV: number
): { readonly points: readonly (readonly [number, number])[]; readonly indices: readonly number[] } {
  const grid: (readonly [number, number])[] = [];
  for (let row = 0; row <= cellsV; row += 1) {
    for (let column = 0; column <= cellsU; column += 1) {
      grid.push([box.minU + ((box.maxU - box.minU) * column) / cellsU, box.minV + ((box.maxV - box.minV) * row) / cellsV] as const);
    }
  }
  const indices: number[] = [];
  for (let row = 0; row < cellsV; row += 1) {
    for (let column = 0; column < cellsU; column += 1) {
      const base = row * (cellsU + 1) + column;
      indices.push(base, base + 1, base + cellsU + 2, base, base + cellsU + 2, base + cellsU + 1);
    }
  }
  return { points: grid, indices };
}

/** Splits every triangle `level` times into four, so a curved face is met within the chord tolerance without cracks. */
function subdivide(
  points: readonly (readonly [number, number])[],
  indices: readonly number[],
  level: number,
  triangleLimit: number
): { readonly points: readonly (readonly [number, number])[]; readonly indices: readonly number[]; readonly level: number } {
  let effective = level;
  while (effective > 0 && (indices.length / 3) * 4 ** effective > triangleLimit) effective -= 1;
  if (effective <= 0) return { points, indices, level: effective };
  const output: (readonly [number, number])[] = [...points];
  const midpoints = new Map<string, number>();
  const midpoint = (a: number, b: number): number => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const existing = midpoints.get(key);
    if (existing !== undefined) return existing;
    const left = output[a]!;
    const right = output[b]!;
    const index = output.length;
    output.push([(left[0] + right[0]) / 2, (left[1] + right[1]) / 2] as const);
    midpoints.set(key, index);
    return index;
  };
  let current = [...indices];
  for (let round = 0; round < effective; round += 1) {
    const next: number[] = [];
    for (let index = 0; index + 2 < current.length; index += 3) {
      const [a, b, c] = [current[index]!, current[index + 1]!, current[index + 2]!];
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    current = next;
  }
  return { points: output, indices: current, level: effective };
}

/** Every entity reference in a written file resolves; this is the check the exchange tests run on their own output. */
export function stepReferencesResolve(source: string): { readonly ok: true; readonly entities: number } | { readonly ok: false; readonly message: string } {
  const parsed = parseStepText(source);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const missing = danglingReferences(parsed);
  if (missing.length > 0) return { ok: false, message: missing[0]! };
  return { ok: true, entities: parsed.entities.size };
}

/** A typed value's own name, used by tests that check a rational curve was written as a complex instance. */
export function valueKindOf(value: StepValue | undefined): string {
  return value === undefined ? "none" : value.kind;
}
