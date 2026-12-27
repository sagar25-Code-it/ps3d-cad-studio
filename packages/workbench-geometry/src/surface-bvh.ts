/**
 * A bounding-volume hierarchy over a triangle soup, and the exact triangle tests that run at its leaves.
 *
 * The hierarchy is built once per body and then used three ways: to find the triangle pairs of two bodies that are
 * close enough to be worth an exact test, to find the nearest triangle to a point, and to cast a ray for an
 * inside/outside test. Nothing here knows about assemblies; `assembly-clash.ts` puts it to work on components.
 *
 * The nodes are kept in flat typed arrays and the tree is built and walked with explicit stacks, so a body with a few
 * hundred thousand triangles neither allocates a node object per triangle nor risks a deep recursion.
 *
 * `mesh-bvh.ts` holds a second, older hierarchy. That one answers nearest-hit ray queries for the wall-thickness
 * analysis, stores a node object per node and sorts a copy of each slice while building, which is fine for the body
 * sizes it sees. Clash needs pair traversal, nearest-point queries and a build that stays cheap on a whole assembly
 * of bodies, so it has its own structure rather than slowing the other one down.
 */

type V3 = readonly [number, number, number];

/** Triangles per leaf. Small enough that a leaf test is cheap, large enough that the tree stays shallow. */
const LEAF_TRIANGLES = 8;

export interface TriangleSoup {
  /** Flat [x, y, z, ...] vertex positions in millimetres. */
  readonly positionsMm: readonly number[];
  /** Flat triangle vertex indices; length is a multiple of 3. */
  readonly indices: readonly number[];
}

export interface SurfaceBvh {
  readonly soup: TriangleSoup;
  readonly triangleCount: number;
  /** Triangle numbers in the order the leaves refer to them. */
  readonly order: Int32Array;
  /** Three numbers per node. */
  readonly nodeMin: Float64Array;
  readonly nodeMax: Float64Array;
  /** The first child of an inner node, or -1 for a leaf. The second child is always the first plus one. */
  readonly nodeChild: Int32Array;
  /** Leaves only: where in `order` the node's triangles start, and how many there are. */
  readonly nodeStart: Int32Array;
  readonly nodeCount: Int32Array;
  readonly nodes: number;
}

/** Builds the hierarchy of a triangle soup. An empty soup yields a tree with a single empty node. */
export function buildSurfaceBvh(soup: TriangleSoup): SurfaceBvh {
  const triangleCount = Math.floor(soup.indices.length / 3);
  const order = new Int32Array(triangleCount);
  for (let index = 0; index < triangleCount; index += 1) order[index] = index;
  const capacity = Math.max(1, triangleCount * 2);
  const nodeMin = new Float64Array(capacity * 3);
  const nodeMax = new Float64Array(capacity * 3);
  const nodeChild = new Int32Array(capacity).fill(-1);
  const nodeStart = new Int32Array(capacity);
  const nodeCount = new Int32Array(capacity);
  const centroid = new Float64Array(triangleCount * 3);
  const triangleMin = new Float64Array(triangleCount * 3);
  const triangleMax = new Float64Array(triangleCount * 3);
  const positions = soup.positionsMm;
  const indices = soup.indices;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const a = indices[triangle * 3]! * 3;
    const b = indices[triangle * 3 + 1]! * 3;
    const c = indices[triangle * 3 + 2]! * 3;
    for (let axis = 0; axis < 3; axis += 1) {
      const first = positions[a + axis]!;
      const second = positions[b + axis]!;
      const third = positions[c + axis]!;
      triangleMin[triangle * 3 + axis] = Math.min(first, second, third);
      triangleMax[triangle * 3 + axis] = Math.max(first, second, third);
      centroid[triangle * 3 + axis] = (first + second + third) / 3;
    }
  }

  let nodes = 1;
  nodeStart[0] = 0;
  nodeCount[0] = triangleCount;
  const stack: number[] = [0];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const start = nodeStart[node]!;
    const count = nodeCount[node]!;
    let minX = Infinity; let minY = Infinity; let minZ = Infinity;
    let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
    for (let offset = 0; offset < count; offset += 1) {
      const triangle = order[start + offset]!;
      minX = Math.min(minX, triangleMin[triangle * 3]!); maxX = Math.max(maxX, triangleMax[triangle * 3]!);
      minY = Math.min(minY, triangleMin[triangle * 3 + 1]!); maxY = Math.max(maxY, triangleMax[triangle * 3 + 1]!);
      minZ = Math.min(minZ, triangleMin[triangle * 3 + 2]!); maxZ = Math.max(maxZ, triangleMax[triangle * 3 + 2]!);
    }
    nodeMin[node * 3] = minX; nodeMin[node * 3 + 1] = minY; nodeMin[node * 3 + 2] = minZ;
    nodeMax[node * 3] = maxX; nodeMax[node * 3 + 1] = maxY; nodeMax[node * 3 + 2] = maxZ;
    if (count <= LEAF_TRIANGLES) continue;

    // Split across the widest spread of the triangle centres, at their midpoint; when that leaves one side empty
    // (every centre on one spot, which happens with a fan of slivers) the triangles are halved by order instead.
    let axis = 0;
    let widest = -Infinity;
    for (let candidate = 0; candidate < 3; candidate += 1) {
      let low = Infinity; let high = -Infinity;
      for (let offset = 0; offset < count; offset += 1) {
        const value = centroid[order[start + offset]! * 3 + candidate]!;
        low = Math.min(low, value); high = Math.max(high, value);
      }
      if (high - low > widest) { widest = high - low; axis = candidate; }
    }
    let middle = start;
    if (widest > 0) {
      let low = Infinity; let high = -Infinity;
      for (let offset = 0; offset < count; offset += 1) {
        const value = centroid[order[start + offset]! * 3 + axis]!;
        low = Math.min(low, value); high = Math.max(high, value);
      }
      const split = (low + high) / 2;
      let left = start;
      let right = start + count - 1;
      while (left <= right) {
        if (centroid[order[left]! * 3 + axis]! < split) { left += 1; continue; }
        const swap = order[left]!;
        order[left] = order[right]!;
        order[right] = swap;
        right -= 1;
      }
      middle = left;
    }
    if (middle === start || middle === start + count) middle = start + (count >> 1);

    const first = nodes;
    nodes += 2;
    nodeChild[node] = first;
    nodeStart[first] = start;
    nodeCount[first] = middle - start;
    nodeStart[first + 1] = middle;
    nodeCount[first + 1] = start + count - middle;
    stack.push(first, first + 1);
  }
  return { soup, triangleCount, order, nodeMin, nodeMax, nodeChild, nodeStart, nodeCount, nodes };
}

/** The world bounds of everything in a hierarchy. An empty hierarchy reports an inverted box. */
export function surfaceBvhBounds(bvh: SurfaceBvh): { readonly min: V3; readonly max: V3 } {
  return {
    min: [bvh.nodeMin[0]!, bvh.nodeMin[1]!, bvh.nodeMin[2]!],
    max: [bvh.nodeMax[0]!, bvh.nodeMax[1]!, bvh.nodeMax[2]!]
  };
}

/** The three corners of one triangle. */
export function triangleOf(soup: TriangleSoup, triangle: number): readonly [V3, V3, V3] {
  const a = soup.indices[triangle * 3]! * 3;
  const b = soup.indices[triangle * 3 + 1]! * 3;
  const c = soup.indices[triangle * 3 + 2]! * 3;
  const p = soup.positionsMm;
  return [
    [p[a]!, p[a + 1]!, p[a + 2]!],
    [p[b]!, p[b + 1]!, p[b + 2]!],
    [p[c]!, p[c + 1]!, p[c + 2]!]
  ];
}

/**
 * Walks two hierarchies together and calls `visit` for every pair of triangles whose boxes come within `toleranceMm`
 * of each other. `visit` returns false to stop the walk, which is how the clash check stops once it has found what it
 * needs. Returns how many node pairs were opened, so a caller can report the work it actually did.
 */
export function visitCloseTrianglePairs(
  left: SurfaceBvh,
  right: SurfaceBvh,
  toleranceMm: number,
  visit: (leftTriangle: number, rightTriangle: number) => boolean
): number {
  if (left.triangleCount === 0 || right.triangleCount === 0) return 0;
  const stack: number[] = [0, 0];
  let opened = 0;
  while (stack.length > 0) {
    const rightNode = stack.pop()!;
    const leftNode = stack.pop()!;
    opened += 1;
    if (!boxesWithin(left, leftNode, right, rightNode, toleranceMm)) continue;
    const leftChild = left.nodeChild[leftNode]!;
    const rightChild = right.nodeChild[rightNode]!;
    if (leftChild < 0 && rightChild < 0) {
      const leftStart = left.nodeStart[leftNode]!;
      const rightStart = right.nodeStart[rightNode]!;
      for (let i = 0; i < left.nodeCount[leftNode]!; i += 1) {
        for (let j = 0; j < right.nodeCount[rightNode]!; j += 1) {
          if (!visit(left.order[leftStart + i]!, right.order[rightStart + j]!)) return opened;
        }
      }
      continue;
    }
    // Open whichever side is still an inner node, and the larger of the two when both are, so the boxes shrink fast.
    if (rightChild < 0 || (leftChild >= 0 && boxSize(left, leftNode) >= boxSize(right, rightNode))) {
      stack.push(leftChild, rightNode, leftChild + 1, rightNode);
    } else {
      stack.push(leftNode, rightChild, leftNode, rightChild + 1);
    }
  }
  return opened;
}

function boxesWithin(left: SurfaceBvh, leftNode: number, right: SurfaceBvh, rightNode: number, toleranceMm: number): boolean {
  for (let axis = 0; axis < 3; axis += 1) {
    const gap = Math.max(
      left.nodeMin[leftNode * 3 + axis]! - right.nodeMax[rightNode * 3 + axis]!,
      right.nodeMin[rightNode * 3 + axis]! - left.nodeMax[leftNode * 3 + axis]!
    );
    if (gap > toleranceMm) return false;
  }
  return true;
}

function boxSize(bvh: SurfaceBvh, node: number): number {
  return (bvh.nodeMax[node * 3]! - bvh.nodeMin[node * 3]!)
    + (bvh.nodeMax[node * 3 + 1]! - bvh.nodeMin[node * 3 + 1]!)
    + (bvh.nodeMax[node * 3 + 2]! - bvh.nodeMin[node * 3 + 2]!);
}

/** The shortest distance from a point to a node's box; zero inside it. */
function pointBoxDistance(bvh: SurfaceBvh, node: number, point: V3): number {
  let total = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    const low = bvh.nodeMin[node * 3 + axis]! - point[axis]!;
    const high = point[axis]! - bvh.nodeMax[node * 3 + axis]!;
    const gap = Math.max(0, low, high);
    total += gap * gap;
  }
  return Math.sqrt(total);
}

export interface ClosestSurfacePoint {
  readonly pointMm: V3;
  readonly distanceMm: number;
  readonly triangle: number;
}

/** The nearest point of a body's surface to a point, found by pruning the hierarchy against the best distance so far. */
export function closestPointOnSurface(bvh: SurfaceBvh, point: V3): ClosestSurfacePoint | undefined {
  if (bvh.triangleCount === 0) return undefined;
  let bestDistance = Infinity;
  let bestPoint: V3 = point;
  let bestTriangle = -1;
  const stack: number[] = [0];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (pointBoxDistance(bvh, node, point) >= bestDistance) continue;
    const child = bvh.nodeChild[node]!;
    if (child >= 0) { stack.push(child, child + 1); continue; }
    const start = bvh.nodeStart[node]!;
    for (let offset = 0; offset < bvh.nodeCount[node]!; offset += 1) {
      const triangle = bvh.order[start + offset]!;
      const [a, b, c] = triangleOf(bvh.soup, triangle);
      const candidate = closestPointOnTriangle(point, a, b, c);
      const distance = distanceBetween(point, candidate);
      if (distance < bestDistance) { bestDistance = distance; bestPoint = candidate; bestTriangle = triangle; }
    }
  }
  if (bestTriangle < 0) return undefined;
  return { pointMm: bestPoint, distanceMm: bestDistance, triangle: bestTriangle };
}

/**
 * Ray directions for the inside test. None lines up with an axis or a common facet, which keeps a ray away from
 * running along a surface; the later ones are used when a ray happens to pass through an edge or a corner.
 */
const RAY_DIRECTIONS: readonly V3[] = [
  [0.572_364, 0.511_293, 0.641_301],
  [-0.438_127, 0.803_611, 0.402_919],
  [0.291_707, -0.357_953, 0.887_003],
  [-0.812_391, -0.412_577, -0.411_973]
];

/**
 * Whether a point is inside a closed body, by counting how many times a ray from the point crosses its surface: an odd
 * count is inside. A ray through an edge or a corner is shared by several triangles and would be counted more than
 * once, so such a ray is abandoned and another direction tried. The answer is only meaningful for a closed body; an
 * open shell has no inside to be in.
 */
export function pointInsideSurface(bvh: SurfaceBvh, point: V3): boolean {
  let crossings = 0;
  for (const direction of RAY_DIRECTIONS) {
    crossings = 0;
    let grazed = false;
    const stack: number[] = [0];
    while (stack.length > 0 && !grazed) {
      const node = stack.pop()!;
      if (!rayHitsBox(bvh, node, point, direction)) continue;
      const child = bvh.nodeChild[node]!;
      if (child >= 0) { stack.push(child, child + 1); continue; }
      const start = bvh.nodeStart[node]!;
      for (let offset = 0; offset < bvh.nodeCount[node]!; offset += 1) {
        const [a, b, c] = triangleOf(bvh.soup, bvh.order[start + offset]!);
        const hit = rayTriangle(point, direction, a, b, c);
        if (hit === "edge") { grazed = true; break; }
        if (hit === "hit") crossings += 1;
      }
    }
    if (!grazed) break;
  }
  return crossings % 2 === 1;
}

function rayHitsBox(bvh: SurfaceBvh, node: number, origin: V3, direction: V3): boolean {
  let near = 0;
  let far = Infinity;
  for (let axis = 0; axis < 3; axis += 1) {
    const inverse = 1 / direction[axis]!;
    let low = (bvh.nodeMin[node * 3 + axis]! - origin[axis]!) * inverse;
    let high = (bvh.nodeMax[node * 3 + axis]! - origin[axis]!) * inverse;
    if (low > high) { const swap = low; low = high; high = swap; }
    near = Math.max(near, low);
    far = Math.min(far, high);
    if (near > far) return false;
  }
  return true;
}

function rayTriangle(origin: V3, direction: V3, a: V3, b: V3, c: V3): "hit" | "edge" | "miss" {
  const edge1 = subtract(b, a);
  const edge2 = subtract(c, a);
  const across = cross(direction, edge2);
  const determinant = dot(edge1, across);
  if (Math.abs(determinant) < 1e-12) return "miss";
  const inverse = 1 / determinant;
  const toOrigin = subtract(origin, a);
  const u = dot(toOrigin, across) * inverse;
  const margin = 1e-9;
  if (u < -margin || u > 1 + margin) return "miss";
  const q = cross(toOrigin, edge1);
  const v = dot(direction, q) * inverse;
  if (v < -margin || u + v > 1 + margin) return "miss";
  if (dot(edge2, q) * inverse <= 1e-9) return "miss";
  return u <= margin || v <= margin || u + v >= 1 - margin ? "edge" : "hit";
}

/** How two triangles stand to each other once the exact test has run. */
export type TrianglePairState = "crossing" | "contact" | "clear";

export interface TrianglePairResult {
  readonly state: TrianglePairState;
  /** A point they share, or the midpoint of their nearest pair of points when they only come close. */
  readonly pointMm: V3;
  /** The gap between them; zero when they cross. */
  readonly distanceMm: number;
}

/**
 * The exact relation between two triangles.
 *
 * `crossing` means their interiors genuinely pass through each other: each one has corners strictly on both sides of
 * the other's plane, by more than the tolerance, and the two lines they cut in the shared plane overlap. Two faces
 * resting on each other are therefore never `crossing`, however exactly they meet; they come back as `contact`
 * together with the gap, which is what makes a flush joint read as touching and not as interference.
 */
export function classifyTrianglePair(
  firstA: V3, firstB: V3, firstC: V3,
  secondA: V3, secondB: V3, secondC: V3,
  toleranceMm: number
): TrianglePairResult {
  const normalFirst = cross(subtract(firstB, firstA), subtract(firstC, firstA));
  const normalSecond = cross(subtract(secondB, secondA), subtract(secondC, secondA));
  const firstArea = length(normalFirst);
  const secondArea = length(normalSecond);
  if (firstArea > 1e-12 && secondArea > 1e-12) {
    const unitFirst = scale(normalFirst, 1 / firstArea);
    const unitSecond = scale(normalSecond, 1 / secondArea);
    const firstToSecond: V3 = [
      dot(unitSecond, subtract(firstA, secondA)),
      dot(unitSecond, subtract(firstB, secondA)),
      dot(unitSecond, subtract(firstC, secondA))
    ];
    const secondToFirst: V3 = [
      dot(unitFirst, subtract(secondA, firstA)),
      dot(unitFirst, subtract(secondB, firstA)),
      dot(unitFirst, subtract(secondC, firstA))
    ];
    if (straddles(firstToSecond, toleranceMm) && straddles(secondToFirst, toleranceMm)) {
      const direction = cross(unitFirst, unitSecond);
      const squared = dot(direction, direction);
      if (squared > 1e-18) {
        const firstSpan = planeSpan([firstA, firstB, firstC], firstToSecond, direction);
        const secondSpan = planeSpan([secondA, secondB, secondC], secondToFirst, direction);
        if (firstSpan !== undefined && secondSpan !== undefined) {
          const low = Math.max(firstSpan[0], secondSpan[0]);
          const high = Math.min(firstSpan[1], secondSpan[1]);
          if (high > low) {
            const origin = linePoint(unitFirst, dot(unitFirst, firstA), unitSecond, dot(unitSecond, secondA), direction, squared);
            const along = ((low + high) / 2 - dot(direction, origin)) / squared;
            return { state: "crossing", pointMm: add(origin, scale(direction, along)), distanceMm: 0 };
          }
        }
      }
    }
  }
  const gap = triangleDistance(firstA, firstB, firstC, secondA, secondB, secondC);
  return {
    state: gap.distanceMm <= toleranceMm ? "contact" : "clear",
    pointMm: [(gap.firstMm[0] + gap.secondMm[0]) / 2, (gap.firstMm[1] + gap.secondMm[1]) / 2, (gap.firstMm[2] + gap.secondMm[2]) / 2],
    distanceMm: gap.distanceMm
  };
}

/**
 * A cheap proof that two triangles are clear of each other: every corner of one lies on the same side of the other's
 * plane, further from it than `gapMm`. It is what keeps two nearly coincident surfaces affordable, where thousands of
 * triangle boxes overlap although no triangle comes near another. False means only that this test cannot tell.
 */
export function separatedByPlane(firstA: V3, firstB: V3, firstC: V3, secondA: V3, secondB: V3, secondC: V3, gapMm: number): boolean {
  return beyondPlane(firstA, firstB, firstC, secondA, secondB, secondC, gapMm)
    || beyondPlane(secondA, secondB, secondC, firstA, firstB, firstC, gapMm);
}

function beyondPlane(a: V3, b: V3, c: V3, p: V3, q: V3, r: V3, gapMm: number): boolean {
  const normal = cross(subtract(b, a), subtract(c, a));
  const size = length(normal);
  if (size <= 1e-12) return false;
  const limit = gapMm * size;
  const first = dot(normal, subtract(p, a));
  const second = dot(normal, subtract(q, a));
  const third = dot(normal, subtract(r, a));
  return (first > limit && second > limit && third > limit) || (first < -limit && second < -limit && third < -limit);
}

/** The gap between the axis-aligned boxes of two triangles: never more than the distance between the triangles. */
export function triangleBoxGap(firstA: V3, firstB: V3, firstC: V3, secondA: V3, secondB: V3, secondC: V3): number {
  let total = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    const gap = Math.max(
      0,
      Math.min(firstA[axis]!, firstB[axis]!, firstC[axis]!) - Math.max(secondA[axis]!, secondB[axis]!, secondC[axis]!),
      Math.min(secondA[axis]!, secondB[axis]!, secondC[axis]!) - Math.max(firstA[axis]!, firstB[axis]!, firstC[axis]!)
    );
    total += gap * gap;
  }
  return Math.sqrt(total);
}

/** True when the three signed distances put at least one corner clearly on each side. */
function straddles(distances: V3, toleranceMm: number): boolean {
  return distances.some((value) => value > toleranceMm) && distances.some((value) => value < -toleranceMm);
}

/** Where a triangle meets the line the two planes share, as a span of `dot(direction, point)` values. */
function planeSpan(corners: readonly [V3, V3, V3], distances: V3, direction: V3): readonly [number, number] | undefined {
  const projected: V3 = [dot(direction, corners[0]), dot(direction, corners[1]), dot(direction, corners[2])];
  // The lone corner is the one whose side of the plane the other two do not share.
  const positive = [0, 1, 2].filter((index) => distances[index]! > 0);
  const lone = positive.length === 1 ? positive[0]! : [0, 1, 2].filter((index) => distances[index]! <= 0).length === 1 ? [0, 1, 2].filter((index) => distances[index]! <= 0)[0]! : undefined;
  if (lone === undefined) return undefined;
  const others = [0, 1, 2].filter((index) => index !== lone);
  const crossingsAt = others.map((index) => {
    const spread = distances[lone]! - distances[index]!;
    if (Math.abs(spread) < 1e-18) return projected[lone]!;
    return projected[lone]! + (projected[index]! - projected[lone]!) * (distances[lone]! / spread);
  });
  return [Math.min(crossingsAt[0]!, crossingsAt[1]!), Math.max(crossingsAt[0]!, crossingsAt[1]!)];
}

/** A point on the line two planes share. */
function linePoint(normalFirst: V3, offsetFirst: number, normalSecond: V3, offsetSecond: number, direction: V3, squared: number): V3 {
  const left = scale(cross(normalSecond, direction), offsetFirst);
  const right = scale(cross(direction, normalFirst), offsetSecond);
  return scale(add(left, right), 1 / squared);
}

export interface TriangleGap {
  readonly distanceMm: number;
  readonly firstMm: V3;
  readonly secondMm: V3;
}

/**
 * The nearest pair of points on two triangles and the distance between them. Exact for triangles that do not cross:
 * the nearest pair is either a corner against the other face or a pair of edges, and both are tested here.
 */
export function triangleDistance(firstA: V3, firstB: V3, firstC: V3, secondA: V3, secondB: V3, secondC: V3): TriangleGap {
  let best: TriangleGap = { distanceMm: Infinity, firstMm: firstA, secondMm: secondA };
  const first: readonly V3[] = [firstA, firstB, firstC];
  const second: readonly V3[] = [secondA, secondB, secondC];
  for (const corner of first) {
    const point = closestPointOnTriangle(corner, secondA, secondB, secondC);
    const distance = distanceBetween(corner, point);
    if (distance < best.distanceMm) best = { distanceMm: distance, firstMm: corner, secondMm: point };
  }
  for (const corner of second) {
    const point = closestPointOnTriangle(corner, firstA, firstB, firstC);
    const distance = distanceBetween(corner, point);
    if (distance < best.distanceMm) best = { distanceMm: distance, firstMm: point, secondMm: corner };
  }
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      const pair = segmentDistance(first[i]!, first[(i + 1) % 3]!, second[j]!, second[(j + 1) % 3]!);
      if (pair.distanceMm < best.distanceMm) best = pair;
    }
  }
  return best;
}

/** The nearest point of a triangle to a point (Ericson's region test, so a point beyond an edge lands on that edge). */
export function closestPointOnTriangle(point: V3, a: V3, b: V3, c: V3): V3 {
  const ab = subtract(b, a);
  const ac = subtract(c, a);
  const ap = subtract(point, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = subtract(point, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = subtract(point, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, scale(subtract(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
  const denominator = va + vb + vc;
  if (Math.abs(denominator) < 1e-18) return a;
  return add(add(a, scale(ab, vb / denominator)), scale(ac, vc / denominator));
}

/** The nearest pair of points on two segments, and the distance between them. */
export function segmentDistance(p1: V3, q1: V3, p2: V3, q2: V3): TriangleGap {
  const d1 = subtract(q1, p1);
  const d2 = subtract(q2, p2);
  const r = subtract(p1, p2);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  let s = 0;
  let t = 0;
  if (a <= 1e-18 && e <= 1e-18) {
    return { distanceMm: distanceBetween(p1, p2), firstMm: p1, secondMm: p2 };
  }
  if (a <= 1e-18) {
    t = Math.min(1, Math.max(0, f / e));
  } else {
    const c = dot(d1, r);
    if (e <= 1e-18) {
      s = Math.min(1, Math.max(0, -c / a));
    } else {
      const b = dot(d1, d2);
      const denominator = a * e - b * b;
      s = denominator > 1e-18 ? Math.min(1, Math.max(0, (b * f - c * e) / denominator)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const first = add(p1, scale(d1, s));
  const second = add(p2, scale(d2, t));
  return { distanceMm: distanceBetween(first, second), firstMm: first, secondMm: second };
}

export function distanceBetween(left: V3, right: V3): number {
  return Math.sqrt((left[0] - right[0]) ** 2 + (left[1] - right[1]) ** 2 + (left[2] - right[2]) ** 2);
}

function add(left: V3, right: V3): V3 {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

function subtract(left: V3, right: V3): V3 {
  return [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
}

function scale(vector: V3, factor: number): V3 {
  return [vector[0] * factor, vector[1] * factor, vector[2] * factor];
}

function dot(left: V3, right: V3): number {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function cross(left: V3, right: V3): V3 {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0]
  ];
}

function length(vector: V3): number {
  return Math.sqrt(dot(vector, vector));
}
