import type { Vec2 } from "../../workbench-core/src/index.js";

/**
 * The built-in block font: letterforms made of closed outlines (with holes where a letter has them), so text becomes real
 * profiles that extrude, cut and emboss. The outlines are this project's own simple geometric design (straight stems with a
 * stroke weight of 2 on a cap height of 10, round corners drawn as true arcs); no font file is read and nothing is downloaded.
 *
 * Coverage: A-Z, a-z, 0-9, space and the punctuation . , : ; ! ? - + = / \ ( ) [ ] | # % & @ ' " _ *. Lower case letters are
 * SMALL CAPITALS: the capital form scaled to 72 percent of the height (there is no separate lower case design). Any other
 * character is drawn as a hollow box and reported by the layout.
 *
 * Glyph source syntax: loops are separated by `|`; a loop is a list of vertices `x,y` (cap height 10, baseline 0); `x,yrR`
 * rounds that corner with a tangent arc of radius R (reduced where the neighbouring edges are too short to hold it). Which loops
 * are holes does not need to be said: a loop inside an odd number of other loops is a hole, and every loop is wound the right way
 * (outer counter-clockwise, hole clockwise) when the font is read.
 */

export type BlockSegment =
  | { readonly kind: "line"; readonly a: Vec2; readonly b: Vec2 }
  | { readonly kind: "arc"; readonly start: Vec2; readonly mid: Vec2; readonly end: Vec2 };

/** One closed outline: its segments join end to end. */
export type BlockLoop = readonly BlockSegment[];

export interface BlockGlyph {
  readonly width: number;
  readonly loops: readonly BlockLoop[];
}

/** Height of a capital in font units. */
export const BLOCK_CAP_HEIGHT = 10;
export const BLOCK_GAP = 1.5;
export const BLOCK_SPACE_ADVANCE = 4.5;
/** Lower case letters are the capital scaled by this factor (small capitals). */
export const BLOCK_SMALL_CAP_SCALE = 0.72;

const STAR = ((): string => {
  const points: string[] = [];
  for (let index = 0; index < 12; index += 1) {
    const radius = index % 2 === 0 ? 3.4 : 1.1;
    const angle = Math.PI / 2 + (index * Math.PI) / 6;
    points.push(`${(3.4 + radius * Math.cos(angle)).toFixed(3)},${(7.2 + radius * Math.sin(angle)).toFixed(3)}`);
  }
  return points.join(" ");
})();

/** [width, source] by character. */
const SOURCES: Readonly<Record<string, readonly [number, string]>> = {
  A: [8, "0,0 2.2,0 2.8,2 5.2,2 5.8,0 8,0 5.2,10 2.8,10 | 3.35,4 4.65,4 4,6.2"],
  B: [7, "0,0 0,10 6.6,10r2.6 6.1,5 6.6,0r2.6 | 2,6 2,8 4.4,8r1 4.4,6r1 | 2,2 2,4 4.4,4r1 4.4,2r1"],
  C: [7.5, "7.5,0 0,0r3.5 0,10r3.5 7.5,10 7.5,8 2.2,8r1.1 2.2,2r1.1 7.5,2"],
  D: [8, "0,0 0,10 8,10r4 8,0r4 | 2,2 2,8 6,8r2 6,2r2"],
  E: [6.5, "0,0 0,10 6.5,10 6.5,8 2,8 2,6 5.5,6 5.5,4 2,4 2,2 6.5,2 6.5,0"],
  F: [6, "0,0 0,10 6,10 6,8 2,8 2,6 5,6 5,4 2,4 2,0"],
  G: [8, "8,0 0,0r4 0,10r4 8,10 8,8 2.2,8r1.1 2.2,2r1.1 6,2 6,4 4,4 4,6 8,6"],
  H: [7.5, "0,0 0,10 2,10 2,6 5.5,6 5.5,10 7.5,10 7.5,0 5.5,0 5.5,4 2,4 2,0"],
  I: [2, "0,0 0,10 2,10 2,0"],
  J: [6, "0,0r3 6,0r3 6,10 4,10 4,2r1 2,2r1 2,4 0,4"],
  K: [8, "0,0 0,10 2,10 2,6 5.4,10 8,10 4.2,5.2 8,0 5.4,0 2,4.2 2,0"],
  L: [6, "0,0 0,10 2,10 2,2 6,2 6,0"],
  M: [9, "0,0 0,10 2.4,10 4.5,5.8 6.6,10 9,10 9,0 7,0 7,6.4 5.3,2.8 3.7,2.8 2,6.4 2,0"],
  N: [7.5, "0,0 0,10 2.2,10 5.3,4.4 5.3,10 7.5,10 7.5,0 5.3,0 2.2,5.6 2.2,0"],
  O: [8, "0,0r4 0,10r4 8,10r4 8,0r4 | 2,2r2 2,8r2 6,8r2 6,2r2"],
  P: [7, "0,0 0,10 7,10r3 7,4r3 2,4 2,0 | 2,6 2,8 5,8r1 5,6r1"],
  Q: [9.4, "0,0r3.5 0,10r3.5 8,10r3.5 8,2.4 9.4,-1.6 7.2,-1.6 5.6,0 | 2,2r1.5 2,8r1.5 6,8r1.5 6,2r1.5"],
  R: [7.8, "0,0 0,10 7,10r3 7,5 5.6,4 7.8,0 5.4,0 3.4,4 2,4 2,0 | 2,6 2,8 5,8r1 5,6r1"],
  S: [7, "0,0r1 7,0r2.5 7,6r1 2,6r1 2,8r1 7,8r1 7,10r1 0,10r2.5 0,4r1 5,4r1 5,2r1 0,2r1"],
  T: [7, "0,10 7,10 7,8 4.5,8 4.5,0 2.5,0 2.5,8 0,8"],
  U: [7.5, "0,10 0,0r3.5 7.5,0r3.5 7.5,10 5.5,10 5.5,2r1.75 2,2r1.75 2,10"],
  V: [8, "0,10 2.3,10 4,3.6 5.7,10 8,10 5.2,0 2.8,0"],
  W: [11, "0,10 2.2,10 3.3,3.4 5.5,9 7.7,3.4 8.8,10 11,10 8.6,0 6.6,0 5.5,3.6 4.4,0 2.4,0"],
  X: [8, "0,10 2.4,10 4,6.8 5.6,10 8,10 5.3,5 8,0 5.6,0 4,3.2 2.4,0 0,0 2.7,5"],
  Y: [8, "0,10 2.4,10 4,6.4 5.6,10 8,10 5,4.8 5,0 3,0 3,4.8"],
  Z: [7, "0,0 0,2 4.4,8 0,8 0,10 7,10 7,8 2.6,2 7,2 7,0"],
  "0": [7, "0,0r3.5 0,10r3.5 7,10r3.5 7,0r3.5 | 2,2r1.5 2,8r1.5 5,8r1.5 5,2r1.5"],
  "1": [4, "2,0 4,0 4,10 2.4,10 0,7.6 0,5.4 2,7.2"],
  "2": [7, "0,0 7,0 7,2 2,2 2,4 7,4 7,10r2.5 0,10 0,8 5,8 5,6 0,6"],
  "3": [7, "0,0 7,0r2.5 7,10r2.5 0,10 0,8 5,8 5,6 2,6 2,4 5,4 5,2 0,2"],
  "4": [8, "5,0 7,0 7,3 8,3 8,5 7,5 7,10 5,10 0,5 0,3 5,3 | 2.8,5 5,5 5,7.2"],
  "5": [7, "0,0 7,0r2.5 7,6r1 2,6 2,8 7,8 7,10 0,10 0,4 5,4 5,2 0,2"],
  "6": [7, "0,0r3 0,10 7,10 7,8 2,8 2,6 7,6r1 7,0r3 | 2,2r1 2,4r1 5,4r1 5,2r1"],
  "7": [7, "0,10 7,10 7,8 2.6,0 0.4,0 4.8,8 0,8"],
  "8": [7, "0,0r3 0,10r3 7,10r3 7,0r3 | 2,6r1 2,8r1 5,8r1 5,6r1 | 2,2r1 2,4r1 5,4r1 5,2r1"],
  ".": [2, "0,0 2,0 2,2 0,2"],
  ",": [2.2, "0.2,2 2.2,2 2.2,0 1.2,-2.4 0,-2.4"],
  ":": [2, "0,0 2,0 2,2 0,2 | 0,5 2,5 2,7 0,7"],
  ";": [2.2, "0.2,2 2.2,2 2.2,0 1.2,-2.4 0,-2.4 | 0.2,5 2.2,5 2.2,7 0.2,7"],
  "!": [2, "0,10 2,10 1.7,3.4 0.3,3.4 | 0,0 2,0 2,2 0,2"],
  "?": [6.5, "0,8 0,10 6.5,10r2.5 6.5,3 2.5,3 2.5,5 4.5,5 4.5,8 | 2.5,0 4.5,0 4.5,2 2.5,2"],
  "-": [5, "0,4 5,4 5,6 0,6"],
  "_": [7, "0,-2.2 7,-2.2 7,-0.4 0,-0.4"],
  "+": [7, "2.5,1.5 4.5,1.5 4.5,4 7,4 7,6 4.5,6 4.5,8.5 2.5,8.5 2.5,6 0,6 0,4 2.5,4"],
  "=": [6, "0,2.7 6,2.7 6,4.5 0,4.5 | 0,5.5 6,5.5 6,7.3 0,7.3"],
  "/": [6, "0,0 2,0 6,10 4,10"],
  "(": [3.4, "3.4,12 0,8.4r2 0,1.6r2 3.4,-2 3.4,0 1.8,2.2r1 1.8,7.8r1 3.4,10"],
  "[": [3, "0,-2 3,-2 3,0 2,0 2,10 3,10 3,12 0,12"],
  "|": [2, "0,-2 2,-2 2,12 0,12"],
  "#": [8, "1.6,0 3.4,0 3.4,2.4 4.6,2.4 4.6,0 6.4,0 6.4,2.4 8,2.4 8,4.2 6.4,4.2 6.4,5.8 8,5.8 8,7.6 6.4,7.6 6.4,10 4.6,10 4.6,7.6 3.4,7.6 3.4,10 1.6,10 1.6,7.6 0,7.6 0,5.8 1.6,5.8 1.6,4.2 0,4.2 0,2.4 1.6,2.4 | 3.4,4.2 3.4,5.8 4.6,5.8 4.6,4.2"],
  "%": [9.2, "0,6r1.5 3.6,6r1.5 3.6,10r1.5 0,10r1.5 | 1.2,7.2 2.4,7.2 2.4,8.8 1.2,8.8 | 5.6,0r1.5 9.2,0r1.5 9.2,4r1.5 5.6,4r1.5 | 6.8,1.2 8,1.2 8,2.8 6.8,2.8 | 0.4,0 2.2,0 9,10 7.2,10"],
  "&": [8.4, "0.8,10r2.3 0,4.8r2 0,0r3 8.4,0 6.4,3.6 6.4,5.6r1 5.4,7.4 5.4,10r2.3 | 2.4,7 2.4,8.6 3.8,8.6 3.8,7 | 2.2,1.8 2.2,4.6 4.4,4.6 4.4,1.8"],
  "@": [9, "0,0r4.5 0,10r4.5 9,10r4.5 9,0r4.5 | 1.6,1.6 7.4,1.6 7.4,4.4 6.2,4.4 6.2,3.4 3,3.4 3,6.6 6.2,6.6 6.2,5.6 7.4,5.6 7.4,8.4 1.6,8.4 | 4,4.4 5.2,4.4 5.2,5.6 4,5.6"],
  "'": [2, "0.3,10 1.7,10 1.4,6 0.6,6"],
  "\"": [4.8, "0.3,10 1.7,10 1.4,6.4 0.6,6.4 | 3.1,10 4.5,10 4.2,6.4 3.4,6.4"],
  "*": [6.8, STAR]
};

/** Characters drawn as the same glyph as another. */
const ALIASES: Readonly<Record<string, string>> = {
  "‘": "'", "’": "'", "“": "\"", "”": "\"", "–": "-", "—": "-", "−": "-", "·": ".", "•": ".",
  ")": ")", "]": "]", "\\": "\\"
};

/** The unknown-character glyph: a hollow box. */
const BOX_SOURCE = "0,0 0,10 7,10 7,0 | 1.4,1.4 5.6,1.4 5.6,8.6 1.4,8.6";
const BOX_WIDTH = 7;

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Vec2, k: number): Vec2 => [a[0] * k, a[1] * k];
const len = (a: Vec2): number => Math.hypot(a[0], a[1]);
const unit = (a: Vec2): Vec2 => { const l = len(a); return l < 1e-12 ? [0, 0] : [a[0] / l, a[1] / l]; };

interface Vertex { readonly p: Vec2; readonly radius: number }

function parseVertices(loop: string): Vertex[] {
  return loop.trim().split(/\s+/u).map((token) => {
    const [coords, radius] = token.split("r");
    const [x, y] = coords!.split(",");
    return { p: [Number(x), Number(y)] as Vec2, radius: radius === undefined ? 0 : Number(radius) };
  });
}

/** A polygon with rounded corners as closed segments. */
function roundedLoop(vertices: readonly Vertex[]): BlockLoop {
  const count = vertices.length;
  interface Corner { readonly entry: Vec2; readonly exit: Vec2; readonly mid?: Vec2 }
  const corners: Corner[] = vertices.map((vertex, index) => {
    const previous = vertices[(index + count - 1) % count]!.p;
    const next = vertices[(index + 1) % count]!.p;
    const toPrevious = sub(previous, vertex.p);
    const toNext = sub(next, vertex.p);
    const u = unit(toPrevious);
    const w = unit(toNext);
    const cosine = Math.max(-1, Math.min(1, u[0] * w[0] + u[1] * w[1]));
    const angle = Math.acos(cosine);
    if (vertex.radius <= 0 || angle < 0.05 || angle > Math.PI - 0.05) return { entry: vertex.p, exit: vertex.p };
    const half = Math.tan(angle / 2);
    const wanted = vertex.radius / half;
    const trim = Math.min(wanted, 0.5 * Math.min(len(toPrevious), len(toNext)));
    const radius = trim * half;
    const bisector = unit(add(u, w));
    const center = add(vertex.p, mul(bisector, radius / Math.sin(angle / 2)));
    return { entry: add(vertex.p, mul(u, trim)), exit: add(vertex.p, mul(w, trim)), mid: sub(center, mul(bisector, radius)) };
  });
  const segments: BlockSegment[] = [];
  for (let index = 0; index < count; index += 1) {
    const corner = corners[index]!;
    if (corner.mid !== undefined) segments.push({ kind: "arc", start: corner.entry, mid: corner.mid, end: corner.exit });
    const next = corners[(index + 1) % count]!;
    if (len(sub(next.entry, corner.exit)) > 1e-9) segments.push({ kind: "line", a: corner.exit, b: next.entry });
  }
  return segments;
}

function transformLoop(loop: BlockLoop, map: (point: Vec2) => Vec2): BlockLoop {
  return loop.map((segment): BlockSegment => segment.kind === "line"
    ? { kind: "line", a: map(segment.a), b: map(segment.b) }
    : { kind: "arc", start: map(segment.start), mid: map(segment.mid), end: map(segment.end) });
}

export function reverseBlockLoop(loop: BlockLoop): BlockLoop {
  return [...loop].reverse().map((segment): BlockSegment => segment.kind === "line"
    ? { kind: "line", a: segment.b, b: segment.a }
    : { kind: "arc", start: segment.end, mid: segment.mid, end: segment.start });
}

/** A coarse polygon of a loop (arcs by their three points), enough for areas and containment of designed glyphs. */
function roughPolygon(loop: BlockLoop): Vec2[] {
  const points: Vec2[] = [];
  for (const segment of loop) {
    if (segment.kind === "line") points.push(segment.a);
    else points.push(segment.start, segment.mid);
  }
  return points;
}

function signedArea(points: readonly Vec2[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function inside(point: Vec2, polygon: readonly Vec2[]): boolean {
  let result = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[index]!;
    const b = polygon[previous]!;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) result = !result;
  }
  return result;
}

/** Winds every loop: outer loops counter-clockwise, holes (loops inside an odd number of others) clockwise. */
function windLoops(loops: readonly BlockLoop[]): BlockLoop[] {
  const polygons = loops.map(roughPolygon);
  return loops.map((loop, index) => {
    const polygon = polygons[index]!;
    // A point on this loop's own boundary is never inside another loop of a well-formed glyph; use the midpoint of its first edge, nudged inwards by the loop's own polygon.
    const probe = polygon[0]!;
    const depth = polygons.reduce((count, other, otherIndex) => (otherIndex !== index && inside(probe, other) ? count + 1 : count), 0);
    const wantCounterClockwise = depth % 2 === 0;
    const counterClockwise = signedArea(polygon) > 0;
    return counterClockwise === wantCounterClockwise ? loop : reverseBlockLoop(loop);
  });
}

function buildGlyph(width: number, source: string): BlockGlyph {
  const loops = source.split("|").map((part) => roundedLoop(parseVertices(part)));
  return { width, loops: windLoops(loops) };
}

function scaleGlyph(glyph: BlockGlyph, factor: number): BlockGlyph {
  return { width: glyph.width * factor, loops: windLoops(glyph.loops.map((loop) => transformLoop(loop, (point) => mul(point, factor)))) };
}

const GLYPHS = new Map<string, BlockGlyph>();

function glyphFor(character: string): BlockGlyph | undefined {
  const cached = GLYPHS.get(character);
  if (cached !== undefined) return cached;
  let glyph: BlockGlyph | undefined;
  const source = SOURCES[character];
  if (source !== undefined) glyph = buildGlyph(source[0], source[1]);
  else if (character === ")") {
    const open = glyphFor("(")!;
    glyph = { width: open.width, loops: windLoops(open.loops.map((loop) => transformLoop(loop, (point) => [open.width - point[0], point[1]]))) };
  } else if (character === "]") {
    const open = glyphFor("[")!;
    glyph = { width: open.width, loops: windLoops(open.loops.map((loop) => transformLoop(loop, (point) => [open.width - point[0], point[1]]))) };
  } else if (character === "\\") {
    const slash = glyphFor("/")!;
    glyph = { width: slash.width, loops: windLoops(slash.loops.map((loop) => transformLoop(loop, (point) => [slash.width - point[0], point[1]]))) };
  } else if (character === "9") {
    const six = glyphFor("6")!;
    glyph = { width: six.width, loops: windLoops(six.loops.map((loop) => transformLoop(loop, (point) => [six.width - point[0], BLOCK_CAP_HEIGHT - point[1]]))) };
  } else if (character >= "a" && character <= "z") {
    const capital = glyphFor(character.toUpperCase());
    if (capital !== undefined) glyph = scaleGlyph(capital, BLOCK_SMALL_CAP_SCALE);
  } else {
    const alias = ALIASES[character];
    if (alias !== undefined && alias !== character) glyph = glyphFor(alias);
  }
  if (glyph !== undefined) GLYPHS.set(character, glyph);
  return glyph;
}

/** The block glyph of a character, or undefined when the font has none (the layout then draws the box). */
export function blockGlyph(character: string): BlockGlyph | undefined {
  return glyphFor(character);
}

/** The hollow box drawn for a character the font does not have. */
export function blockBoxGlyph(): BlockGlyph {
  const cached = GLYPHS.get("\u0000box");
  if (cached !== undefined) return cached;
  const box = buildGlyph(BOX_WIDTH, BOX_SOURCE);
  GLYPHS.set("\u0000box", box);
  return box;
}

/** Every character the block font can draw, for tests and the panel's help text. */
export const BLOCK_FONT_CHARACTERS: string = (() => {
  const characters = new Set<string>(Object.keys(SOURCES));
  for (const character of ["(", ")", "[", "]", "\\", "9"]) characters.add(character);
  for (let code = 97; code <= 122; code += 1) characters.add(String.fromCharCode(code));
  for (const alias of Object.keys(ALIASES)) characters.add(alias);
  characters.add(" ");
  return [...characters].sort().join("");
})();
