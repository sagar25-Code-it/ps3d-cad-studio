import type { FlatLayout } from "./flat-pattern.js";
import type { FlatDevelopment, FoldDirection } from "./sheet-fold-chain.js";

/**
 * A flat pattern is only a cutting file until it says what each bend line is for. This adds the three things a brake operator
 * reads off the blank — the angle, which way it folds and the inside radius — and the grain direction the blank must be nested
 * with, and writes them into the DXF on their own layers so a shop can switch them off without losing the cut.
 */

type Point2 = readonly [number, number];

export interface BendAnnotation {
  /** The bend line itself, across the blank. */
  readonly lineMm: readonly [Point2, Point2];
  readonly angleDeg: number;
  readonly innerRadiusMm: number;
  readonly direction: FoldDirection;
  readonly bendAllowanceMm: number;
  /** A name for the bend, used in the note: a flange's edge, a jog's number. */
  readonly label?: string;
}

/** The rolling direction of the sheet the blank is cut from, as an angle in the blank's own coordinates. */
export interface GrainDirection {
  readonly angleDeg: number;
  /** What the material rule says about bending across it, carried onto the drawing. */
  readonly advisory?: string;
}

export interface AnnotatedFlatLayout extends FlatLayout {
  readonly bends: readonly BendAnnotation[];
  readonly grain?: GrainDirection;
  readonly thicknessMm?: number;
  /** The material the blank is cut from, as it should read on the cutting file. */
  readonly materialName?: string;
}

/** The note that goes next to a bend line: "90° UP R2.00", which is what a brake programme is read from. */
export function bendNoteText(bend: BendAnnotation): string {
  const angle = Number(bend.angleDeg.toFixed(2));
  const radius = Number(bend.innerRadiusMm.toFixed(2));
  return `${angle}\u00b0 ${bend.direction === "up" ? "UP" : "DOWN"} R${radius.toFixed(2)}`;
}

/** The midpoint of a bend line and the angle it runs at, which is where and how its note is placed. */
export function bendNotePlacement(bend: BendAnnotation): { readonly atMm: Point2; readonly rotationDeg: number } {
  const [a, b] = bend.lineMm;
  const rotation = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
  // Text that would read upside down is turned the other way instead, so every note on a blank reads left to right.
  const upright = rotation > 90 ? rotation - 180 : rotation < -90 ? rotation + 180 : rotation;
  return { atMm: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], rotationDeg: upright };
}

/**
 * The blank of a fold chain: a rectangle as long as the development and as wide as the strip, with a bend line across it at the
 * middle of each bend and that bend's own angle, direction and radius on it. This is how a flange, a hem or any other chain
 * reaches the same DXF writer as a plate with edge flanges.
 */
export function annotatedLayoutOfDevelopment(flat: FlatDevelopment, widthMm: number, labels?: readonly string[]): AnnotatedFlatLayout {
  const bendLinesMm: (readonly [Point2, Point2])[] = [];
  const bends: BendAnnotation[] = [];
  flat.bends.forEach((bend, index) => {
    const middle = bend.startMm + bend.allowanceMm / 2;
    const line: readonly [Point2, Point2] = [[middle, 0], [middle, widthMm]];
    bendLinesMm.push(line);
    const label = labels?.[index];
    bends.push({
      lineMm: line, angleDeg: bend.angleDeg, innerRadiusMm: bend.innerRadiusMm, direction: bend.direction,
      bendAllowanceMm: bend.allowanceMm, ...(label === undefined ? {} : { label })
    });
  });
  return {
    outlinesMm: [[[0, 0], [flat.flatLengthMm, 0], [flat.flatLengthMm, widthMm], [0, widthMm]]],
    bendLinesMm, bends, thicknessMm: flat.thicknessMm
  };
}

function layoutBounds(layout: FlatLayout): { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } {
  const points = [...layout.outlinesMm.flat(), ...layout.bendLinesMm.flat()];
  if (points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return {
    minX: Math.min(...points.map((point) => point[0])), minY: Math.min(...points.map((point) => point[1])),
    maxX: Math.max(...points.map((point) => point[0])), maxY: Math.max(...points.map((point) => point[1]))
  };
}

const fixed = (value: number): string => String(Number(value.toFixed(4)));

/** The layers an annotated flat pattern is written on, in the order the DXF declares them. */
export const FLAT_DXF_LAYERS = ["OUTLINE", "BEND", "BEND_NOTE", "GRAIN"] as const;

/**
 * ASCII DXF (R12) of an annotated flat pattern in millimetres. The cut outline is on OUTLINE, the bend lines on BEND with a dashed
 * line type, each bend's angle, direction and radius as TEXT on BEND_NOTE, and the grain direction as an arrow with its own note
 * on GRAIN. Plain LINE, ARC and TEXT entities open in every CAD and laser-cutting package without needing polyline support.
 */
export function annotatedFlatDxf(layout: AnnotatedFlatLayout, noteHeightMm = 3): string {
  const lines: string[] = [];
  const pair = (code: number, value: string | number): void => { lines.push(String(code), String(value)); };
  pair(0, "SECTION"); pair(2, "HEADER"); pair(9, "$ACADVER"); pair(1, "AC1009"); pair(9, "$INSUNITS"); pair(70, 4); pair(0, "ENDSEC");
  pair(0, "SECTION"); pair(2, "TABLES");
  pair(0, "TABLE"); pair(2, "LTYPE"); pair(70, 2);
  pair(0, "LTYPE"); pair(2, "CONTINUOUS"); pair(70, 0); pair(3, "Solid line"); pair(72, 65); pair(73, 0); pair(40, 0);
  pair(0, "LTYPE"); pair(2, "DASHED"); pair(70, 0); pair(3, "Dashed"); pair(72, 65); pair(73, 2); pair(40, 6); pair(49, 4); pair(49, -2);
  pair(0, "ENDTAB");
  pair(0, "TABLE"); pair(2, "LAYER"); pair(70, FLAT_DXF_LAYERS.length);
  const layerColour: Record<(typeof FLAT_DXF_LAYERS)[number], number> = { OUTLINE: 7, BEND: 1, BEND_NOTE: 3, GRAIN: 5 };
  for (const layer of FLAT_DXF_LAYERS) {
    pair(0, "LAYER"); pair(2, layer); pair(70, 0); pair(62, layerColour[layer]); pair(6, layer === "BEND" ? "DASHED" : "CONTINUOUS");
  }
  pair(0, "ENDTAB");
  pair(0, "ENDSEC");
  pair(0, "SECTION"); pair(2, "ENTITIES");
  const segment = (layer: string, a: Point2, b: Point2): void => {
    pair(0, "LINE"); pair(8, layer);
    pair(10, fixed(a[0])); pair(20, fixed(a[1])); pair(30, 0);
    pair(11, fixed(b[0])); pair(21, fixed(b[1])); pair(31, 0);
  };
  const text = (layer: string, at: Point2, rotationDeg: number, heightMm: number, value: string): void => {
    pair(0, "TEXT"); pair(8, layer);
    pair(10, fixed(at[0])); pair(20, fixed(at[1])); pair(30, 0);
    pair(40, fixed(heightMm)); pair(1, value); pair(50, fixed(rotationDeg));
  };
  for (const loop of layout.outlinesMm) for (let index = 0; index < loop.length; index += 1) segment("OUTLINE", loop[index]!, loop[(index + 1) % loop.length]!);
  for (const [a, b] of layout.bendLinesMm) segment("BEND", a, b);
  for (const bend of layout.bends) {
    const placement = bendNotePlacement(bend);
    text("BEND_NOTE", placement.atMm, placement.rotationDeg, noteHeightMm, bend.label === undefined ? bendNoteText(bend) : `${bend.label}: ${bendNoteText(bend)}`);
  }
  if (layout.grain !== undefined) {
    // The grain arrow is drawn clear of the blank, under its lower edge, so it never gets mistaken for a cut.
    const bounds = layoutBounds(layout);
    const width = Math.max(10, (bounds.maxX - bounds.minX) * 0.25);
    const baseY = bounds.minY - noteHeightMm * 3;
    const angle = layout.grain.angleDeg * Math.PI / 180;
    const from: Point2 = [bounds.minX, baseY];
    const to: Point2 = [bounds.minX + Math.cos(angle) * width, baseY + Math.sin(angle) * width];
    segment("GRAIN", from, to);
    const head = Math.max(1, width * 0.12);
    for (const turn of [Math.PI * 0.85, -Math.PI * 0.85]) {
      segment("GRAIN", to, [to[0] + Math.cos(angle + turn) * head, to[1] + Math.sin(angle + turn) * head]);
    }
    text("GRAIN", [from[0], baseY - noteHeightMm * 1.6], 0, noteHeightMm, `GRAIN ${Number(layout.grain.angleDeg.toFixed(2))}\u00b0${layout.grain.advisory === undefined ? "" : ` - ${layout.grain.advisory}`}`);
  }
  if (layout.materialName !== undefined || layout.thicknessMm !== undefined) {
    const bounds = layoutBounds(layout);
    const parts = [layout.materialName, layout.thicknessMm === undefined ? undefined : `${Number(layout.thicknessMm.toFixed(3))} mm`].filter((part): part is string => part !== undefined);
    text("BEND_NOTE", [bounds.minX, bounds.maxY + noteHeightMm], 0, noteHeightMm, parts.join(" - "));
  }
  pair(0, "ENDSEC"); pair(0, "EOF");
  return `${lines.join("\n")}\n`;
}

/**
 * SVG of an annotated flat pattern in millimetres, y pointing up as in the sketch: solid outlines, dashed bend lines, each bend's
 * note along its line and the grain arrow below the blank. The classes match the DXF layer names so a viewer can style them alike.
 */
export function annotatedFlatSvg(layout: AnnotatedFlatLayout, noteHeightMm = 3): string {
  const pad = Math.max(5, noteHeightMm * 4);
  const bounds = layoutBounds(layout);
  const width = bounds.maxX - bounds.minX + pad * 2;
  const height = bounds.maxY - bounds.minY + pad * 2;
  const x = (value: number): string => fixed(value - bounds.minX + pad);
  const y = (value: number): string => fixed(bounds.maxY - value + pad);
  const outlines = layout.outlinesMm.map((loop) => `<path class="flat-outline" d="${loop.map((point, index) => `${index === 0 ? "M" : "L"}${x(point[0])} ${y(point[1])}`).join("")}Z" fill="none" stroke="#173346" stroke-width="0.5"/>`).join("");
  const bendLines = layout.bendLinesMm.map(([a, b]) => `<path class="bend-line" d="M${x(a[0])} ${y(a[1])}L${x(b[0])} ${y(b[1])}" fill="none" stroke="#b24646" stroke-width="0.3" stroke-dasharray="3 1.5"/>`).join("");
  const notes = layout.bends.map((bend) => {
    const placement = bendNotePlacement(bend);
    // SVG y runs down, so the rotation of a note is the negative of the angle measured in the blank's own frame.
    return `<text class="bend-note" x="${x(placement.atMm[0])}" y="${y(placement.atMm[1])}" font-size="${fixed(noteHeightMm)}" fill="#b24646" text-anchor="middle" transform="rotate(${fixed(-placement.rotationDeg)} ${x(placement.atMm[0])} ${y(placement.atMm[1])})">${bendNoteText(bend)}</text>`;
  }).join("");
  const grain = layout.grain === undefined ? "" : (() => {
    const span = Math.max(10, (bounds.maxX - bounds.minX) * 0.25);
    const angle = layout.grain.angleDeg * Math.PI / 180;
    const baseY = bounds.minY - noteHeightMm * 2;
    const to: Point2 = [bounds.minX + Math.cos(angle) * span, baseY + Math.sin(angle) * span];
    return `<path class="grain" d="M${x(bounds.minX)} ${y(baseY)}L${x(to[0])} ${y(to[1])}" fill="none" stroke="#2f6f8f" stroke-width="0.4"/><text class="grain-note" x="${x(bounds.minX)}" y="${y(baseY - noteHeightMm * 1.4)}" font-size="${fixed(noteHeightMm)}" fill="#2f6f8f">GRAIN ${Number(layout.grain.angleDeg.toFixed(2))}\u00b0</text>`;
  })();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${fixed(width)}mm" height="${fixed(height)}mm" viewBox="0 0 ${fixed(width)} ${fixed(height)}"><title>Flat pattern ${fixed(bounds.maxX - bounds.minX)} x ${fixed(bounds.maxY - bounds.minY)} mm, ${layout.bends.length} bend${layout.bends.length === 1 ? "" : "s"}</title>${outlines}${bendLines}${notes}${grain}</svg>`;
}
