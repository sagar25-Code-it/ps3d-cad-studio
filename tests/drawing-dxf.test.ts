import { createAutomaticDrawingPlan, drawingSheetMetrics } from "../packages/workbench-drawing/src/index.js";
import { drawingSheet, flatPatternSheet, writeDrawingSheetDxf, writeFlatPatternDxf, writeSheetDxf, type SheetEntity, type SheetModel } from "../packages/workbench-drawing/src/sheet-dxf.js";
import { parseDxf } from "../packages/workbench-sketch/src/dxf.js";
import type { DrawingSettings, PartIntent } from "../packages/workbench-core/src/index.js";
import type { FlatLayout } from "../packages/workbench-geometry/src/flat-pattern.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

const PART: PartIntent = {
  id: "part:mounting-plate",
  name: "Mounting plate",
  widthMm: 120,
  heightMm: 80,
  thicknessMm: 10,
  holeDiameterMm: 24,
  edgeTreatmentMm: 1,
  patternCount: 1,
  revolveAngleDeg: 360
};

const SETTINGS: DrawingSettings = {
  id: "drawing:main-sheet",
  title: "Mounting plate",
  sheet: "A3",
  projection: "third-angle",
  scale: 2,
  showDimensions: true,
  notes: "",
  viewPreset: "automatic-4-view",
  displayStyle: "visible-hidden-edges",
  showSectionView: true,
  draftingStandard: "ISO",
  showGdt: true,
  datumScheme: "plate-3-2-1",
  dimensionStyle: "chain",
  gdtPositionToleranceMm: 0.2,
  gdtFlatnessToleranceMm: 0.05,
  gdtPerpendicularityToleranceMm: 0.1,
  generalToleranceLinearMm: 0.2,
  generalToleranceAngularDeg: 0.5
};

function parsed(text: string): ReturnType<typeof parseDxf> {
  return parseDxf(text, { curveToleranceMm: 0.02 });
}

function layersOf(text: string): ReadonlyMap<string, number> {
  const result = parsed(text);
  if (!result.ok) throw new Error(`the DXF did not parse: ${result.diagnostics[0]?.message ?? "no reason given"}`);
  return new Map(result.value.layers.map((layer) => [layer.name, layer.count] as const));
}

function countOf(entities: readonly SheetEntity[], layer: string, kind: SheetEntity["kind"]): number {
  return entities.filter((entity) => entity.layer === layer && entity.kind === kind).length;
}

const SAMPLE_LAYOUT: FlatLayout = {
  outlinesMm: [[[0, 0], [100, 0], [100, 60], [0, 60], [0, 0]]],
  bendLinesMm: [[[0, 20], [100, 20]], [[0, 40], [100, 40]]]
};

export const drawingDxfTests: readonly TestCase[] = [
  {
    name: "drawing dxf: a sheet is written as R2000 text that the app's own DXF reader parses",
    run: () => {
      const text = writeDrawingSheetDxf(PART, SETTINGS);
      assert(text.startsWith("999\n"), "the file opens with the comment line the sketch writer uses");
      assert(text.includes("$ACADVER\n1\nAC1015"), "it declares DXF R2000");
      assert(text.trimEnd().endsWith("EOF"), "it ends with EOF");
      const result = parsed(text);
      assert(result.ok, `the sheet must parse: ${result.ok ? "" : result.diagnostics[0]?.message ?? ""}`);
      if (result.ok) {
        equal(result.value.format, "dxf", "the reader recognises it as DXF");
        equal(result.value.units.mmPerUnit, 1, "a millimetre sheet reads back in millimetres");
        equal(result.value.units.source, "file", "the unit comes from the file, not from a guess");
        assert(result.value.curves.length > 20, `a three-view sheet holds plenty of geometry, not ${result.value.curves.length} curves`);
      }
    }
  },
  {
    name: "drawing dxf: the views, the hidden lines, the centre marks and the frame each land on their own layer",
    run: () => {
      const sheet = drawingSheet(PART, SETTINGS);
      const found = layersOf(writeSheetDxf(sheet));
      for (const layer of ["OUTLINE", "HIDDEN", "CENTER", "DIMENSIONS", "GDT", "FRAME"]) {
        assert((found.get(layer) ?? 0) > 0, `the ${layer} layer carries geometry; the reader saw ${found.get(layer) ?? 0} entities on it`);
      }
      // A bore seen edge-on is behind the face, so its two walls belong on HIDDEN and nowhere else.
      assert(countOf(sheet.entities, "HIDDEN", "line") >= 4, "the top and right views each show the bore as two hidden lines");
      assert(countOf(sheet.entities, "CENTER", "line") >= 2, "the bore carries a centre mark in both directions");
      equal(countOf(sheet.entities, "FRAME", "polyline"), 2, "the sheet border and the title block are the two frame rectangles");
    }
  },
  {
    name: "drawing dxf: every view sits where the preview puts it, with Y turned over once",
    run: () => {
      const plan = createAutomaticDrawingPlan(PART, SETTINGS);
      const metrics = drawingSheetMetrics(PART, SETTINGS, plan);
      const sheet = drawingSheet(PART, SETTINGS);
      const front = metrics.positions.front;
      const outlines = sheet.entities.filter((entity): entity is Extract<SheetEntity, { kind: "polyline" }> => entity.kind === "polyline" && entity.layer === "OUTLINE");
      const centreOf = (loop: Extract<SheetEntity, { kind: "polyline" }>): readonly [number, number] => {
        const xs = loop.points.map((point) => point[0]);
        const ys = loop.points.map((point) => point[1]);
        return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      };
      const match = outlines.find((loop) => {
        const [x, y] = centreOf(loop);
        return Math.abs(x - front.x) < 0.001 && Math.abs(y - (metrics.sheetHeight - front.y)) < 0.001;
      });
      assert(match !== undefined, "the base view's outline is centred where the preview centres it, measured from the bottom of the sheet");
      if (match !== undefined) {
        const xs = match.points.map((point) => point[0]);
        near(Math.max(...xs) - Math.min(...xs), metrics.geometry.width, 1e-9, "and it is as wide as the scaled part");
      }
    }
  },
  {
    name: "drawing dxf: a dimension is written as its own lines and text, never as a DIMENSION entity",
    run: () => {
      const text = writeDrawingSheetDxf(PART, SETTINGS);
      assert(!text.includes("\nDIMENSION\n"), "no associative dimension is written, so nothing downstream recomputes the number");
      assert(text.includes("\nTEXT\n"), "the values are written as text");
      const sheet = drawingSheet(PART, SETTINGS);
      const dimensionTexts = sheet.entities.filter((entity) => entity.layer === "DIMENSIONS" && entity.kind === "text");
      assert(dimensionTexts.length > 0, "there is at least one dimension value on the sheet");
      const values = dimensionTexts.map((entity) => (entity.kind === "text" ? entity.value : ""));
      assert(values.some((value) => value.includes("\u00b1")), `a general-tolerance dimension carries its tolerance: ${values.join(" | ")}`);
      assert(values.some((value) => value.includes("\u2300")), "the bore is written as a diameter");
      // Each dimension needs arrowheads and witness lines, so it cannot be text alone.
      assert(countOf(sheet.entities, "DIMENSIONS", "line") >= dimensionTexts.length * 3, "every dimension has its witness lines, its dimension line and its arrowheads");
    }
  },
  {
    name: "drawing dxf: the title block carries the sheet, the scale, the standard and the tolerance",
    run: () => {
      const sheet = drawingSheet(PART, SETTINGS);
      const text = sheet.entities.filter((entity) => entity.kind === "text").map((entity) => (entity.kind === "text" ? entity.value : "")).join("\n");
      assert(text.includes("Mounting plate"), "the part name is on the sheet");
      assert(text.includes("SHEET A3"), "the sheet size is on it");
      assert(text.includes("THIRD-ANGLE"), "the projection is on it");
      assert(text.includes("ISO"), "the drafting standard is on it");
      assert(text.includes("GENERAL TOL \u00b10.2 mm"), `the general tolerance is on it: ${text}`);
      assert(text.includes("NOT RELEASED"), "and it still says the drawing is not released");
    }
  },
  {
    name: "drawing dxf: an inch sheet divides every length by 25.4 and says so in its header",
    run: () => {
      const metric = writeDrawingSheetDxf(PART, SETTINGS);
      const imperial = writeDrawingSheetDxf(PART, SETTINGS, { units: "in" });
      assert(metric.includes("$INSUNITS\n70\n4"), "a millimetre file declares millimetres");
      assert(imperial.includes("$INSUNITS\n70\n1"), "an inch file declares inches");
      assert(imperial.includes("$MEASUREMENT\n70\n0"), "and sets the imperial measurement flag");
      const imperialResult = parsed(imperial);
      assert(imperialResult.ok, "the inch sheet parses");
      if (imperialResult.ok) near(imperialResult.value.units.mmPerUnit, 25.4, 1e-9, "the reader takes 25.4 mm per unit from the file");
    }
  },
  {
    name: "flat pattern dxf: each outline is one closed polyline on OUTLINE and each bend sits on BEND",
    run: () => {
      const sheet = flatPatternSheet(SAMPLE_LAYOUT, { label: "Bracket · 2 bends" });
      const outlines = sheet.entities.filter((entity): entity is Extract<SheetEntity, { kind: "polyline" }> => entity.kind === "polyline" && entity.layer === "OUTLINE");
      equal(outlines.length, 1, "the one outline is one contour, not a pile of separate lines");
      equal(outlines[0]!.closed, true, "the contour is closed, which is what a cutting machine needs");
      equal(outlines[0]!.points.length, 4, "a closed polyline repeats no point, so the duplicated last corner is dropped");
      equal(countOf(sheet.entities, "BEND", "polyline"), 2, "both bend lines are on the bend layer");
      const text = writeFlatPatternDxf(SAMPLE_LAYOUT, { label: "Bracket" });
      const found = layersOf(text);
      assert((found.get("OUTLINE") ?? 0) > 0, "the reader finds the outline layer");
      assert((found.get("BEND") ?? 0) > 0, "the reader finds the bend layer");
      const result = parsed(text);
      assert(result.ok, "the flat pattern parses");
      if (result.ok) {
        const onBend = result.value.curves.filter((curve) => curve.layer === "BEND");
        equal(onBend.length, 2, "both bend lines come back as curves");
        const closed = result.value.curves.filter((curve) => curve.layer === "OUTLINE");
        equal(closed.length, 4, "the closed rectangle comes back as its four edges");
      }
    }
  },
  {
    name: "flat pattern dxf: the extents cover the blank, and a bend line never joins the cut contour",
    run: () => {
      const text = writeFlatPatternDxf(SAMPLE_LAYOUT);
      assert(text.includes("$EXTMIN\n10\n0\n20\n0"), "the extents start at the blank's corner");
      assert(text.includes("$EXTMAX\n10\n100\n20\n60"), `the extents reach the far corner of the blank: ${text.slice(0, 200)}`);
      const sheet = flatPatternSheet(SAMPLE_LAYOUT);
      const bend = sheet.entities.find((entity) => entity.layer === "BEND");
      assert(bend !== undefined && bend.kind === "polyline" && !bend.closed, "a bend line is an open polyline; closing it would cut the part in half");
    }
  },
  {
    name: "sheet dxf: an entity on a layer the file does not define falls back to layer 0 rather than vanishing",
    run: () => {
      const model: SheetModel = {
        title: "Layer check",
        units: "mm",
        widthMm: 10,
        heightMm: 10,
        layers: [{ name: "0", color: 7, lineType: "CONTINUOUS" }],
        entities: [{ kind: "line", layer: "NOT-DECLARED", start: [0, 0], end: [10, 10] }]
      };
      const found = layersOf(writeSheetDxf(model));
      equal(found.get("NOT-DECLARED"), undefined, "nothing is written on a layer the tables do not hold");
      equal(found.get("0"), 1, "the line is on layer 0 instead, so it is still there to see");
    }
  },
  {
    name: "sheet dxf: an empty sheet is still a valid file, and a newline in a label does not break the text",
    run: () => {
      const model: SheetModel = {
        title: "Empty",
        units: "mm",
        widthMm: 50,
        heightMm: 40,
        layers: [{ name: "0", color: 7, lineType: "CONTINUOUS" }, { name: "TEXT", color: 2, lineType: "CONTINUOUS" }],
        entities: [{ kind: "text", layer: "TEXT", at: [1, 1], heightMm: 3, value: "two\nlines" }]
      };
      const text = writeSheetDxf(model);
      assert(text.includes("two\\Plines"), "a newline inside a label becomes the DXF line-break code, not a stray group");
      const result = parsed(text);
      assert(result.ok, "a sheet of nothing but text still parses");
      if (result.ok) {
        equal(result.value.curves.length, 0, "there is no curve in it");
        assert((result.value.skipped.TEXT ?? 0) > 0, "and the reader counts the text it skipped rather than guessing at it");
      }
    }
  }
];
