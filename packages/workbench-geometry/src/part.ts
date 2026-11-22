import type { ConstructionAxis, ConstructionPlane, ConstructionPoint, PartIntent, PartPreviewBody, Vec3 } from "../../workbench-core/src/index.js";
import { boundsFromPoints } from "./assembly.js";
import { constructionPlaneCorners, evaluateConstructionAxis, evaluateConstructionPlane, evaluateConstructionPoint } from "./construction-geometry.js";
import { newPrimitiveMesh } from "./primitive-bodies.js";
import { binderPrimitives } from "./binder-preview.js";
import { boxMesh, coneMesh, cylinderMesh, sphereMesh } from "./primitive-meshes.js";
import { curve3dPrimitives } from "./curve3d-preview.js";
import type { PreviewPrimitive, PreviewScene } from "./types.js";

const RADIAL_SEGMENTS = 64;
const BLEND_CORNER_SEGMENTS = 8;

interface TriangleMesh {
  readonly positions: readonly number[];
  readonly indices: readonly number[];
}

/**
 * Builds PS3D's deterministic analytic feature layer beside the separately
 * qualified centered-bore body. Supported feature records become closed
 * triangle meshes; unsupported combinations are rejected by workbench-core
 * before they can reach this renderer.
 */
export function buildPartPreview(part: PartIntent): PreviewScene {
  const bodies = (part.previewBodies ?? []).filter((body) => body.visible);
  const primitives = bodies.map(partPreviewPrimitive);
  const halfWidth = part.widthMm / 2;
  const halfHeight = part.heightMm / 2;
  const halfThickness = part.thicknessMm / 2;
  // A design without the template plate does not reserve room for it: its bounds come from what is actually there.
  const points: Vec3[] = part.templateVisible === false ? [] : [
    [-halfWidth, -halfHeight, -halfThickness],
    [halfWidth, halfHeight, halfThickness]
  ];
  for (const body of bodies) points.push(...previewBodyBounds(body));
  const generalBodies = (part.generalBodies ?? []).filter((body) => body.visible);
  for (const body of generalBodies) {
    primitives.push({
      id: body.id,
      name: `${body.name} · general solid`,
      color: body.color,
      opacity: 1,
      selectable: true,
      kind: "mesh",
      positionsMm: body.positionsMm,
      indices: body.indices,
      wireframe: false,
      doubleSided: true,
      ...(body.brep !== undefined ? { faceTriangles: body.brep.faceTriangles } : {})
    });
    points.push(...generalBodyBounds(body.positionsMm));
  }
  for (const plane of (part.construction ?? []).filter((candidate) => candidate.visible)) {
    const primitive = constructionPlanePrimitives(plane, generalBodies, part.constructionAxes ?? [], part.constructionBinders ?? []);
    if (primitive !== undefined) {
      primitives.push(...primitive.primitives);
      points.push(...primitive.bounds);
    }
  }
  const axes = part.constructionAxes ?? [];
  for (const axis of axes.filter((candidate) => candidate.visible)) {
    const primitive = constructionAxisPrimitive(axis, generalBodies);
    if (primitive !== undefined) {
      primitives.push(primitive.primitive);
      points.push(...primitive.bounds);
    }
  }
  for (const point of (part.constructionPoints ?? []).filter((candidate) => candidate.visible)) {
    const primitive = constructionPointPrimitive(point, axes, generalBodies);
    if (primitive !== undefined) {
      primitives.push(primitive.primitive);
      points.push(primitive.position);
    }
  }
  for (const curve of (part.curves3d ?? []).filter((candidate) => candidate.visible)) {
    const drawn = curve3dPrimitives(curve);
    primitives.push(...drawn.primitives);
    points.push(...drawn.bounds);
  }
  for (const binder of (part.constructionBinders ?? []).filter((candidate) => candidate.visible)) {
    const drawn = binderPrimitives(binder, generalBodies);
    primitives.push(...drawn.primitives);
    points.push(...drawn.bounds);
  }
  return {
    id: "part-scene:native-with-analytic-bodies",
    kind: "part",
    primitives,
    boundsMm: boundsFromPoints(points)
  };
}

function constructionPlanePrimitives(plane: ConstructionPlane, bodies: readonly import("../../workbench-core/src/index.js").GeneralSolidBody[], axes: readonly import("../../workbench-core/src/index.js").ConstructionAxis[], binders: readonly import("../../workbench-core/src/index.js").ConstructionBinder[]): { readonly primitives: readonly PreviewPrimitive[]; readonly bounds: readonly Vec3[] } | undefined {
  const frame = evaluateConstructionPlane(plane, bodies, axes, binders);
  if ("error" in frame) return undefined;
  const corners = constructionPlaneCorners(frame);
  const positionsMm = corners.flatMap((corner) => [corner[0], corner[1], corner[2]]);
  // Two triangles make the quad; the line primitive traces the border plus one diagonal so edge-on views still read.
  const triangles: readonly number[] = [0, 1, 2, 0, 2, 3];
  const borderPoints = [...corners, corners[0]!].flatMap((corner) => [corner[0], corner[1], corner[2]]);
  const quad: PreviewPrimitive = {
    id: `${plane.id}:fill`,
    name: `${plane.name} · construction plane`,
    color: "#5aa0ff",
    opacity: 0.18,
    selectable: true,
    kind: "mesh",
    positionsMm,
    indices: triangles,
    wireframe: false,
    doubleSided: true
  };
  const border: PreviewPrimitive = {
    id: `${plane.id}:border`,
    name: `${plane.name} · construction plane border`,
    color: "#2f6fcc",
    opacity: 0.9,
    selectable: false,
    kind: "line",
    pointsMm: borderPoints,
    dashed: false
  };
  return { primitives: [quad, border], bounds: corners };
}

function constructionAxisPrimitive(axis: ConstructionAxis, bodies: readonly import("../../workbench-core/src/index.js").GeneralSolidBody[]): { readonly primitive: PreviewPrimitive; readonly bounds: readonly Vec3[] } | undefined {
  const frame = evaluateConstructionAxis(axis, bodies);
  if ("error" in frame) return undefined;
  const half = frame.halfLengthMm;
  const start: Vec3 = [frame.origin[0] - frame.direction[0] * half, frame.origin[1] - frame.direction[1] * half, frame.origin[2] - frame.direction[2] * half];
  const end: Vec3 = [frame.origin[0] + frame.direction[0] * half, frame.origin[1] + frame.direction[1] * half, frame.origin[2] + frame.direction[2] * half];
  return {
    primitive: {
      id: axis.id,
      name: `${axis.name} · construction axis`,
      color: "#9ad4ff",
      opacity: 0.95,
      selectable: true,
      kind: "line",
      pointsMm: [start[0], start[1], start[2], end[0], end[1], end[2]],
      dashed: true
    },
    bounds: [start, end]
  };
}

function constructionPointPrimitive(point: ConstructionPoint, axes: readonly ConstructionAxis[], bodies: readonly import("../../workbench-core/src/index.js").GeneralSolidBody[]): { readonly primitive: PreviewPrimitive; readonly position: Vec3 } | undefined {
  const frame = evaluateConstructionPoint(point, axes, bodies);
  if ("error" in frame) return undefined;
  return {
    primitive: {
      id: point.id,
      name: `${point.name} · construction point`,
      color: "#ffcc66",
      opacity: 1,
      selectable: true,
      kind: "sphere",
      positionMm: frame.position,
      rotationDeg: [0, 0, 0],
      radiusMm: 1.8,
      widthSegments: 12,
      heightSegments: 8
    },
    position: frame.position
  };
}

function generalBodyBounds(positionsMm: readonly number[]): readonly Vec3[] {
  if (positionsMm.length < 3) return [];
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 2 < positionsMm.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positionsMm[index + axis]!;
      if (value < min[axis]!) min[axis] = value;
      if (value > max[axis]!) max[axis] = value;
    }
  }
  return [min, max];
}

/**
 * The closed triangle mesh of an analytic preview body in world millimetres, for analysis tools. Bodies the preview
 * draws as renderer primitives (plain block, cylinder, cone, sphere) get a generated mesh of the same shape.
 */
export function previewBodyMeshMm(body: PartPreviewBody): { readonly positionsMm: readonly number[]; readonly indices: readonly number[] } {
  const local = analyticBodyMesh(body);
  if (local !== undefined) return { positionsMm: transformPositions(local.positions, body.translationMm, body.rotationDeg), indices: local.indices };
  const plain = body.shape === "block" ? boxMesh(body.sizeMm[0], body.sizeMm[1], body.sizeMm[2])
    : body.shape === "cylinder" ? cylinderMesh(body.sizeMm[0] / 2, body.sizeMm[2], RADIAL_SEGMENTS)
      : body.shape === "cone" ? coneMesh(body.sizeMm[0] / 2, body.sizeMm[1] / 2, body.sizeMm[2], RADIAL_SEGMENTS)
        : sphereMesh(body.sizeMm[0] / 2, RADIAL_SEGMENTS, RADIAL_SEGMENTS / 2);
  return { positionsMm: transformPositions(plain.positionsMm, body.translationMm, body.rotationDeg), indices: plain.indices };
}

function partPreviewPrimitive(body: PartPreviewBody): PreviewPrimitive {
  const base = {
    id: body.id,
    name: `${body.name} · bounded analytic body`,
    color: body.color,
    opacity: 1,
    selectable: true
  } as const;
  const localMesh = analyticBodyMesh(body);
  if (localMesh !== undefined) {
    return {
      ...base,
      kind: "mesh",
      positionsMm: transformPositions(localMesh.positions, body.translationMm, body.rotationDeg),
      indices: localMesh.indices,
      wireframe: false,
      doubleSided: false
    };
  }
  const transformed = { ...base, positionMm: body.translationMm, rotationDeg: body.rotationDeg } as const;
  if (body.shape === "block") return { ...transformed, kind: "box", sizeMm: body.sizeMm };
  if (body.shape === "cylinder") return { ...transformed, kind: "cylinder", radiusMm: body.sizeMm[0] / 2, heightMm: body.sizeMm[2], radialSegments: RADIAL_SEGMENTS };
  if (body.shape === "cone") return { ...transformed, kind: "cone", baseRadiusMm: body.sizeMm[0] / 2, topRadiusMm: body.sizeMm[1] / 2, heightMm: body.sizeMm[2], radialSegments: RADIAL_SEGMENTS };
  return { ...transformed, kind: "sphere", radiusMm: body.sizeMm[0] / 2, widthSegments: RADIAL_SEGMENTS, heightSegments: 36 };
}

function analyticBodyMesh(body: PartPreviewBody): TriangleMesh | undefined {
  const primitive = newPrimitiveMesh(body);
  if (primitive !== undefined) return primitive;
  if (body.shape === "torus") return torusMesh(body.sizeMm[0] / 2, body.sizeMm[2] / 2);
  if (body.shape === "revolved") return annularSectorMesh(body.sizeMm[0], body.sizeMm[1], body.sizeMm[2], body.revolveAngleDeg ?? 360);
  if (body.boreDiameterMm !== undefined && body.shape === "block") return boredBlockMesh(body.sizeMm[0], body.sizeMm[1], body.sizeMm[2], body.boreDiameterMm);
  if (body.boreDiameterMm !== undefined && body.shape === "cylinder") return annularSectorMesh(body.sizeMm[0], body.boreDiameterMm, body.sizeMm[2], 360);
  if (body.shellThicknessMm !== undefined && body.shape === "block") return blockCupMesh(body.sizeMm[0], body.sizeMm[1], body.sizeMm[2], body.shellThicknessMm);
  if (body.shellThicknessMm !== undefined && body.shape === "cylinder") return cylinderCupMesh(body.sizeMm[0], body.sizeMm[2], body.shellThicknessMm);
  if (body.draftAngleDeg !== undefined && body.shape === "block") {
    const shrink = 2 * body.sizeMm[2] * Math.tan(body.draftAngleDeg * Math.PI / 180);
    return extrudedContourMesh(rectangleContour(body.sizeMm[0] - shrink, body.sizeMm[1] - shrink), rectangleContour(body.sizeMm[0], body.sizeMm[1]), -body.sizeMm[2] / 2, body.sizeMm[2] / 2);
  }
  if (body.draftAngleDeg !== undefined && body.shape === "cylinder") {
    const lowerDiameter = body.sizeMm[0] - 2 * body.sizeMm[2] * Math.tan(body.draftAngleDeg * Math.PI / 180);
    return frustumMesh(lowerDiameter, body.sizeMm[0], body.sizeMm[2]);
  }
  if (body.edgeTreatment !== undefined && body.shape === "block") {
    const contour = body.edgeTreatment.kind === "chamfer"
      ? chamferedRectangleContour(body.sizeMm[0], body.sizeMm[1], body.edgeTreatment.sizeMm)
      : roundedRectangleContour(body.sizeMm[0], body.sizeMm[1], body.edgeTreatment.sizeMm);
    return extrudedContourMesh(contour, contour, -body.sizeMm[2] / 2, body.sizeMm[2] / 2);
  }
  return undefined;
}

function extrudedContourMesh(bottom: readonly Vec2[], top: readonly Vec2[], zBottom: number, zTop: number): TriangleMesh {
  if (bottom.length !== top.length) throw new Error("PS3D analytic contours must have matching vertex counts.");
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [x, y] of bottom) positions.push(x, y, zBottom);
  for (const [x, y] of top) positions.push(x, y, zTop);
  const bottomCenter = positions.length / 3; positions.push(0, 0, zBottom);
  const topCenter = positions.length / 3; positions.push(0, 0, zTop);
  const count = bottom.length;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    addQuad(indices, index, next, count + next, count + index);
    indices.push(bottomCenter, next, index);
    indices.push(topCenter, count + index, count + next);
  }
  return { positions, indices };
}

function blockCupMesh(width: number, depth: number, height: number, wall: number): TriangleMesh {
  return cupMesh(rectangleContour(width, depth), rectangleContour(width - 2 * wall, depth - 2 * wall), height, wall);
}

function cylinderCupMesh(diameter: number, height: number, wall: number): TriangleMesh {
  return cupMesh(circleContour(diameter / 2, RADIAL_SEGMENTS), circleContour(diameter / 2 - wall, RADIAL_SEGMENTS), height, wall);
}

function cupMesh(outer: readonly Vec2[], inner: readonly Vec2[], height: number, wall: number): TriangleMesh {
  if (outer.length !== inner.length) throw new Error("PS3D shell contours must have matching vertex counts.");
  const positions: number[] = [];
  const indices: number[] = [];
  const zBottom = -height / 2; const zTop = height / 2; const zFloor = zBottom + wall;
  const count = outer.length;
  for (const [x, y] of outer) positions.push(x, y, zBottom);
  for (const [x, y] of outer) positions.push(x, y, zTop);
  for (const [x, y] of inner) positions.push(x, y, zFloor);
  for (const [x, y] of inner) positions.push(x, y, zTop);
  const bottomCenter = positions.length / 3; positions.push(0, 0, zBottom);
  const floorCenter = positions.length / 3; positions.push(0, 0, zFloor);
  const outerBottom = 0; const outerTop = count; const innerBottom = count * 2; const innerTop = count * 3;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    addQuad(indices, outerBottom + index, outerBottom + next, outerTop + next, outerTop + index);
    indices.push(innerBottom + index, innerTop + next, innerBottom + next, innerBottom + index, innerTop + index, innerTop + next);
    indices.push(outerTop + index, outerTop + next, innerTop + next, outerTop + index, innerTop + next, innerTop + index);
    indices.push(bottomCenter, outerBottom + next, outerBottom + index);
    indices.push(floorCenter, innerBottom + index, innerBottom + next);
  }
  return { positions, indices };
}

function boredBlockMesh(width: number, depth: number, height: number, boreDiameter: number): TriangleMesh {
  const events = angularRectangleEvents(width / 2, depth / 2);
  const count = events.length;
  const positions: number[] = [];
  const indices: number[] = [];
  const radius = boreDiameter / 2; const zBottom = -height / 2; const zTop = height / 2;
  const outerBottom: Vec2[] = []; const outerTop: Vec2[] = []; const innerBottom: Vec2[] = []; const innerTop: Vec2[] = [];
  for (const event of events) {
    const cosine = clean(Math.cos(event.angle)); const sine = clean(Math.sin(event.angle));
    const outer = event.corner ?? rectangleRayPoint(cosine, sine, width / 2, depth / 2);
    const inner = [cosine * radius, sine * radius] as const;
    outerBottom.push(outer); outerTop.push(outer); innerBottom.push(inner); innerTop.push(inner);
  }
  for (const [x, y] of outerBottom) positions.push(x, y, zBottom);
  for (const [x, y] of outerTop) positions.push(x, y, zTop);
  for (const [x, y] of innerBottom) positions.push(x, y, zBottom);
  for (const [x, y] of innerTop) positions.push(x, y, zTop);
  const ob = 0; const ot = count; const ib = count * 2; const it = count * 3;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    indices.push(ot + index, ot + next, it + next, ot + index, it + next, it + index);
    indices.push(ob + index, ib + next, ob + next, ob + index, ib + index, ib + next);
    addQuad(indices, ob + index, ob + next, ot + next, ot + index);
    indices.push(ib + index, it + next, ib + next, ib + index, it + index, it + next);
  }
  return { positions, indices };
}

/**
 * A closed torus (Clifford ring) tessellated as a triangle mesh. The major radius R sweeps the centre of the tube
 * around Z; the minor radius r sweeps the tube wall. The parametric surface is x = (R + r cos v) cos u,
 * y = (R + r cos v) sin u, z = r sin v, for u, v in [0, 2π). Both inputs are the radii, in mm (the preview-body
 * sizeMm holds diameters, so the caller divides by two). The mesh winds so outward normals leave the solid.
 */
function torusMesh(majorRadius: number, minorRadius: number): TriangleMesh {
  const uSegments = RADIAL_SEGMENTS;
  const vSegments = Math.max(16, Math.round(RADIAL_SEGMENTS / 2));
  const positions: number[] = [];
  const indices: number[] = [];
  for (let iv = 0; iv < vSegments; iv += 1) {
    const v = (iv / vSegments) * Math.PI * 2;
    const cv = Math.cos(v); const sv = Math.sin(v);
    for (let iu = 0; iu < uSegments; iu += 1) {
      const u = (iu / uSegments) * Math.PI * 2;
      const cu = Math.cos(u); const su = Math.sin(u);
      positions.push((majorRadius + minorRadius * cv) * cu, (majorRadius + minorRadius * cv) * su, minorRadius * sv);
    }
  }
  const at = (iv: number, iu: number): number => ((iv % vSegments) + vSegments) % vSegments * uSegments + ((iu % uSegments) + uSegments) % uSegments;
  for (let iv = 0; iv < vSegments; iv += 1) {
    for (let iu = 0; iu < uSegments; iu += 1) {
      const a = at(iv, iu); const b = at(iv + 1, iu); const c = at(iv + 1, iu + 1); const d = at(iv, iu + 1);
      indices.push(a, b, c, a, c, d);
    }
  }
  return { positions, indices };
}

function annularSectorMesh(outerDiameter: number, innerDiameter: number, height: number, angleDeg: number): TriangleMesh {
  const full = Math.abs(angleDeg - 360) < 1e-9;
  const segmentCount = Math.max(3, Math.round(RADIAL_SEGMENTS * angleDeg / 360));
  const sampleCount = full ? segmentCount : segmentCount + 1;
  const positions: number[] = [];
  const indices: number[] = [];
  const outerRadius = outerDiameter / 2; const innerRadius = innerDiameter / 2;
  const zBottom = -height / 2; const zTop = height / 2; const angle = angleDeg * Math.PI / 180;
  const rings = [
    { radius: outerRadius, z: zBottom }, { radius: outerRadius, z: zTop },
    { radius: innerRadius, z: zBottom }, { radius: innerRadius, z: zTop }
  ];
  for (const ring of rings) {
    for (let index = 0; index < sampleCount; index += 1) {
      const theta = angle * index / segmentCount;
      positions.push(clean(Math.cos(theta) * ring.radius), clean(Math.sin(theta) * ring.radius), ring.z);
    }
  }
  const ob = 0; const ot = sampleCount; const ib = sampleCount * 2; const it = sampleCount * 3;
  for (let index = 0; index < segmentCount; index += 1) {
    const next = full ? (index + 1) % sampleCount : index + 1;
    addQuad(indices, ob + index, ob + next, ot + next, ot + index);
    indices.push(ib + index, it + next, ib + next, ib + index, it + index, it + next);
    indices.push(ot + index, ot + next, it + next, ot + index, it + next, it + index);
    indices.push(ob + index, ib + next, ob + next, ob + index, ib + index, ib + next);
  }
  if (!full) {
    indices.push(ob, ot, it, ob, it, ib);
    const end = sampleCount - 1;
    indices.push(ob + end, ib + end, it + end, ob + end, it + end, ot + end);
  }
  return { positions, indices };
}

function frustumMesh(bottomDiameter: number, topDiameter: number, height: number): TriangleMesh {
  return extrudedContourMesh(circleContour(bottomDiameter / 2, RADIAL_SEGMENTS), circleContour(topDiameter / 2, RADIAL_SEGMENTS), -height / 2, height / 2);
}

type Vec2 = readonly [number, number];

function rectangleContour(width: number, depth: number): readonly Vec2[] {
  const x = width / 2; const y = depth / 2;
  return [[-x, -y], [x, -y], [x, y], [-x, y]];
}

function chamferedRectangleContour(width: number, depth: number, chamfer: number): readonly Vec2[] {
  const x = width / 2; const y = depth / 2;
  return [[-x + chamfer, -y], [x - chamfer, -y], [x, -y + chamfer], [x, y - chamfer], [x - chamfer, y], [-x + chamfer, y], [-x, y - chamfer], [-x, -y + chamfer]];
}

function roundedRectangleContour(width: number, depth: number, radius: number): readonly Vec2[] {
  const x = width / 2; const y = depth / 2;
  const corners = [
    { center: [x - radius, -y + radius] as Vec2, start: -Math.PI / 2 },
    { center: [x - radius, y - radius] as Vec2, start: 0 },
    { center: [-x + radius, y - radius] as Vec2, start: Math.PI / 2 },
    { center: [-x + radius, -y + radius] as Vec2, start: Math.PI }
  ];
  return corners.flatMap((corner) => Array.from({ length: BLEND_CORNER_SEGMENTS }, (_, index): Vec2 => {
    const angle = corner.start + index / (BLEND_CORNER_SEGMENTS - 1) * Math.PI / 2;
    return [corner.center[0] + radius * Math.cos(angle), corner.center[1] + radius * Math.sin(angle)];
  }));
}

function circleContour(radius: number, segments: number): readonly Vec2[] {
  return Array.from({ length: segments }, (_, index): Vec2 => {
    const angle = index / segments * Math.PI * 2;
    return [clean(Math.cos(angle) * radius), clean(Math.sin(angle) * radius)];
  });
}

interface AngularEvent { readonly angle: number; corner?: Vec2 }

function angularRectangleEvents(halfWidth: number, halfDepth: number): readonly AngularEvent[] {
  const events: AngularEvent[] = Array.from({ length: RADIAL_SEGMENTS }, (_, index) => ({ angle: index / RADIAL_SEGMENTS * Math.PI * 2 }));
  const corners: readonly Vec2[] = [[halfWidth, halfDepth], [-halfWidth, halfDepth], [-halfWidth, -halfDepth], [halfWidth, -halfDepth]];
  for (const corner of corners) {
    const angle = normalizeAngle(Math.atan2(corner[1], corner[0]));
    const existing = events.find((event) => angularDistance(event.angle, angle) < 1e-12);
    if (existing === undefined) events.push({ angle, corner }); else existing.corner = corner;
  }
  return events.sort((left, right) => left.angle - right.angle);
}

function rectangleRayPoint(cosine: number, sine: number, halfWidth: number, halfDepth: number): Vec2 {
  const scaleX = cosine === 0 ? Number.POSITIVE_INFINITY : halfWidth / Math.abs(cosine);
  const scaleY = sine === 0 ? Number.POSITIVE_INFINITY : halfDepth / Math.abs(sine);
  const scale = Math.min(scaleX, scaleY);
  return [clean(cosine * scale), clean(sine * scale)];
}

function transformPositions(positions: readonly number[], translation: Vec3, rotationDeg: Vec3): readonly number[] {
  const matrix = rotationMatrix(rotationDeg);
  const transformed: number[] = [];
  for (let index = 0; index < positions.length; index += 3) {
    const point = [positions[index]!, positions[index + 1]!, positions[index + 2]!] as Vec3;
    transformed.push(
      translation[0] + dot(matrix[0]!, point),
      translation[1] + dot(matrix[1]!, point),
      translation[2] + dot(matrix[2]!, point)
    );
  }
  return transformed;
}

function previewBodyBounds(body: PartPreviewBody): readonly Vec3[] {
  if (body.shape === "sphere") {
    const radius = body.sizeMm[0] / 2;
    return [
      [body.translationMm[0] - radius, body.translationMm[1] - radius, body.translationMm[2] - radius],
      [body.translationMm[0] + radius, body.translationMm[1] + radius, body.translationMm[2] + radius]
    ];
  }
  const localHalf: Vec3 = body.shape === "block" || body.shape === "ellipsoid" || body.shape === "wedge"
    ? [body.sizeMm[0] / 2, body.sizeMm[1] / 2, body.sizeMm[2] / 2]
    : [Math.max(body.sizeMm[0], body.sizeMm[1]) / 2, Math.max(body.sizeMm[0], body.sizeMm[1]) / 2, body.sizeMm[2] / 2];
  const half = rotatedHalfExtents(localHalf, body.rotationDeg);
  return [
    [body.translationMm[0] - half[0], body.translationMm[1] - half[1], body.translationMm[2] - half[2]],
    [body.translationMm[0] + half[0], body.translationMm[1] + half[1], body.translationMm[2] + half[2]]
  ];
}

function rotatedHalfExtents(localHalf: Vec3, rotationDeg: Vec3): Vec3 {
  const matrix = rotationMatrix(rotationDeg);
  return matrix.map((row) => row.reduce((sum, value, axis) => sum + Math.abs(value) * localHalf[axis]!, 0)) as unknown as Vec3;
}

function rotationMatrix(rotationDeg: Vec3): readonly Vec3[] {
  const [x, y, z] = rotationDeg.map((value) => value * Math.PI / 180) as unknown as Vec3;
  const a = Math.cos(x); const b = Math.sin(x);
  const c = Math.cos(y); const d = Math.sin(y);
  const e = Math.cos(z); const f = Math.sin(z);
  return [
    [c * e, -c * f, d],
    [a * f + b * e * d, a * e - b * f * d, -b * c],
    [b * f - a * e * d, b * e + a * f * d, a * c]
  ];
}

function addQuad(indices: number[], a: number, b: number, c: number, d: number): void {
  indices.push(a, b, c, a, c, d);
}

function dot(left: Vec3, right: Vec3): number {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function normalizeAngle(angle: number): number { return angle < 0 ? angle + Math.PI * 2 : angle; }
function angularDistance(left: number, right: number): number { const raw = Math.abs(left - right); return Math.min(raw, Math.PI * 2 - raw); }
function clean(value: number): number { return Math.abs(value) < 1e-12 ? 0 : value; }
