import { parseDxf } from "../packages/workbench-sketch/src/dxf.js";
import { boxMesh, latheMesh } from "../packages/workbench-geometry/src/primitive-meshes.js";
import { hiddenLineRemoval, type HlrMesh } from "../packages/workbench-drawing/src/hlr.js";
import { frameForSide } from "../packages/workbench-drawing/src/view-frame.js";
import { buildPartsList, itemNumberOf, partsListTable, placeBalloons, type DrawingComponent } from "../packages/workbench-drawing/src/bom.js";
import { balloonPrimitives } from "../packages/workbench-drawing/src/annotations.js";
import { LINE_ROLES, lineStyle, primitiveBounds, type SheetPrimitive } from "../packages/workbench-drawing/src/sheet-geometry.js";
import { buildSheet, drawingArea, scaleText, sheetSize, type DrawingViewContent, type SheetSpec } from "../packages/workbench-drawing/src/sheet.js";
import { buildDrawing, orthographicSet, partsListPages } from "../packages/workbench-drawing/src/production-drawing.js";
import { sheetToSvg } from "../packages/workbench-drawing/src/export-svg.js";
import { drawingToDxfSheets, sheetToDxf } from "../packages/workbench-drawing/src/export-dxf.js";
import { drawingToPdf } from "../packages/workbench-drawing/src/export-pdf.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/**
 * Sheets, parts lists and the three export formats. The DXF is read back with this project's own DXF reader rather than
 * being checked as text, because what matters is that a reader can open it.
 */

function blockMesh(): HlrMesh {
  const mesh = boxMesh(60, 40, 20);
  return { id: "block", positionsMm: mesh.positionsMm, indices: mesh.indices };
}

/** A tube, so a sheet has hidden lines on it: the bore is behind the wall in the front view. */
function tubeMesh(): HlrMesh {
  const mesh = latheMesh([[6, -20], [20, -20], [20, 20], [6, 20], [6, -20]], 48);
  return { id: "tube", positionsMm: mesh.positionsMm, indices: mesh.indices };
}

const TITLE_BLOCK = {
  title: "BRACKET, MOUNTING",
  drawingNumber: "PS3D-2026-0147",
  revision: "B",
  drawnBy: "PS3D",
  checkedBy: "NOT CHECKED",
  approvedBy: "NOT APPROVED",
  date: "2026-12-27",
  organization: "PS3D CAD STUDIO",
  material: "AL 6061-T6",
  finish: "ANODISE CLEAR",
  generalTolerance: "LINEAR +/-0.2 mm, ANGULAR +/-0.5 deg",
  status: "NOT RELEASED"
} as const;

function specFor(sheetNumber = 1, sheetCount = 1): SheetSpec {
  return {
    size: sheetSize("A3"),
    standard: "third-angle",
    draftingStandard: "asme",
    sheetNumber,
    sheetCount,
    titleBlock: TITLE_BLOCK,
    revisions: [
      { revision: "A", description: "FIRST ISSUE", date: "2026-11-02", by: "PS3D" },
      { revision: "B", description: "BORE 12 H7, WAS 11", date: "2026-12-27", by: "PS3D" }
    ],
    notes: ["BREAK ALL SHARP EDGES 0.3 MAX.", "DEBURR AND REMOVE LOOSE SCALE."]
  };
}

function assemblyComponents(): readonly DrawingComponent[] {
  return [
    { instanceId: "inst:plate", partNumber: "PL-100", description: "BASE PLATE", material: "AL 6061-T6" },
    { instanceId: "inst:screw-1", partNumber: "SCR-M6-20", description: "SCREW M6 x 20", material: "A2-70", vendor: "STOCK" },
    { instanceId: "inst:screw-2", partNumber: "SCR-M6-20", description: "SCREW M6 x 20", material: "A2-70", vendor: "STOCK" },
    { instanceId: "inst:screw-3", partNumber: "scr-m6-20", description: "SCREW M6 x 20", material: "A2-70", vendor: "STOCK" },
    { instanceId: "inst:washer-1", partNumber: "WSH-M6", description: "WASHER M6", material: "A2" },
    { instanceId: "inst:washer-2", partNumber: "WSH-M6", description: "WASHER M6", material: "A2" },
    { instanceId: "inst:seal", partNumber: "CORD-3", description: "O-RING CORD 3 mm", material: "NBR", quantityEach: 250, unit: "mm" },
    { instanceId: "inst:jig", partNumber: "JIG-7", description: "ASSEMBLY JIG, NOT SUPPLIED", counted: false }
  ];
}

function textsOf(primitives: readonly SheetPrimitive[]): readonly string[] {
  return primitives.filter((primitive): primitive is Extract<SheetPrimitive, { kind: "text" }> => primitive.kind === "text").map((primitive) => primitive.text);
}

export const drawingSheetTests: readonly TestCase[] = [
  {
    name: "a parts list counts instances of each part and keeps bulk and uncounted items honest",
    run: () => {
      const list = buildPartsList(assemblyComponents());
      equal(list.rows.length, 5, "eight instances of five distinct part numbers make five rows");
      const byPart = new Map(list.rows.map((row) => [row.partNumber.toUpperCase(), row]));
      equal(byPart.get("SCR-M6-20")?.quantity, 3, "three screws are counted as three, however their part number is cased");
      equal(byPart.get("WSH-M6")?.quantity, 2, "two washers are counted as two");
      equal(byPart.get("PL-100")?.quantity, 1, "one plate is counted as one");
      equal(byPart.get("CORD-3")?.quantity, 250, "a bulk item is counted by its own quantity");
      equal(byPart.get("CORD-3")?.unit, "mm", "a bulk item keeps the unit it is bought in");
      equal(byPart.get("JIG-7")?.quantity, 0, "an item marked not counted adds nothing to the quantity");
      assert((byPart.get("JIG-7")?.instanceIds.length ?? 0) === 1, "an uncounted item still appears, so a balloon can point at it");
      equal(byPart.get("PL-100")?.itemNumber, 1, "items are numbered in the order the parts first appear");
      equal(byPart.get("CORD-3")?.itemNumber, 4, "the fourth distinct part number is item 4");
      equal(list.totalInstances, 1 + 3 + 2 + 250 + 0, "the total counts every counted instance");
      equal(itemNumberOf(list.rows, "inst:screw-3"), 2, "a balloon finds the item number of any instance");
      equal(itemNumberOf(list.rows, "inst:missing"), undefined, "an instance that is not in the list has no item number");
      equal(byPart.get("JIG-7")?.material, "NOT SPECIFIED", "a part with no material says so rather than leaving the cell blank");
    }
  },
  {
    name: "a parts list reports conflicting data and components it cannot list",
    run: () => {
      const list = buildPartsList([
        { instanceId: "a", partNumber: "PL-100", description: "BASE PLATE", material: "AL 6061-T6" },
        { instanceId: "b", partNumber: "PL-100", description: "BASEPLATE", material: "AL 5083" },
        { instanceId: "c", partNumber: "   ", description: "UNNAMED", material: "STEEL" }
      ]);
      equal(list.rows.length, 1, "the two plate instances are one row");
      assert(list.notes.some((note) => note.includes("described as")), "a description that differs between instances is reported");
      assert(list.notes.some((note) => note.includes("AL 6061-T6") && note.includes("AL 5083")), "a material that differs between instances names both");
      assert(list.notes.some((note) => note.includes("no part number")), "a component with no part number is reported, not dropped in silence");
      assert(list.notes.some((note) => note.includes("c.")), "the report names the instance that cannot be listed");
      const sorted = buildPartsList(assemblyComponents(), { order: "part-number" });
      const numbers = sorted.rows.map((row) => row.partNumber.toUpperCase());
      equal(numbers[0], "CORD-3", "ordering by part number sorts the list");
      equal(sorted.rows[0]?.itemNumber, 1, "item numbers follow the order the list is in");
      const byQuantity = buildPartsList(assemblyComponents(), { order: "quantity-descending" });
      equal(byQuantity.rows[0]?.partNumber.toUpperCase(), "CORD-3", "ordering by quantity puts the largest first");
    }
  },
  {
    name: "balloons carry the right item numbers, sit clear of the view and clear of each other",
    run: () => {
      const list = buildPartsList(assemblyComponents());
      const bounds = { min: [-30, -20] as const, max: [30, 20] as const };
      const targets = [
        { instanceId: "inst:plate", atMm: [-20, -10] as const },
        { instanceId: "inst:screw-1", atMm: [20, 10] as const },
        { instanceId: "inst:screw-2", atMm: [21, 10] as const },
        { instanceId: "inst:washer-1", atMm: [0, 15] as const },
        { instanceId: "inst:missing", atMm: [0, 0] as const }
      ];
      const balloons = placeBalloons(list.rows, targets, bounds, { diameterMm: 7, standoffMm: 12 });
      equal(balloons.length, 4, "a target whose instance is not in the parts list gets no balloon");
      for (const balloon of balloons) {
        const expected = itemNumberOf(list.rows, balloon.instanceId);
        equal(balloon.itemNumber, expected, `the balloon on ${balloon.instanceId} carries that instance's item number`);
        const distance = Math.hypot(balloon.centreMm[0], balloon.centreMm[1]);
        assert(distance > Math.hypot(30, 20), "every balloon sits outside the view it points into");
      }
      for (let index = 0; index < balloons.length; index += 1) {
        for (let other = index + 1; other < balloons.length; other += 1) {
          const a = balloons[index];
          const b = balloons[other];
          if (a === undefined || b === undefined) continue;
          assert(Math.hypot(a.centreMm[0] - b.centreMm[0], a.centreMm[1] - b.centreMm[1]) > 7, "no two balloons overlap, even where their targets nearly coincide");
        }
      }
      const again = placeBalloons(list.rows, targets, bounds, { diameterMm: 7, standoffMm: 12 });
      equal(JSON.stringify(again), JSON.stringify(balloons), "the same inputs lay the balloons out the same way every time");
      const first = balloons[0];
      assert(first !== undefined, "there is a balloon to draw");
      const primitives = balloonPrimitives(first);
      assert(textsOf(primitives).includes(String(first.itemNumber)), "a balloon prints its item number");
      assert(primitives.some((primitive) => primitive.kind === "filled"), "the leader ends in a dot on the component");
      for (const shape of ["hexagon", "square", "triangle"] as const) {
        const shaped = placeBalloons(list.rows, targets, bounds, { shape });
        const drawn = balloonPrimitives(shaped[0] ?? first);
        assert(drawn.some((primitive) => primitive.kind === "polyline" && primitive.closed), `a ${shape} balloon is drawn as a closed outline`);
      }
    }
  },
  {
    name: "a parts list too long for its sheet is carried on instead of being cut short",
    run: () => {
      const many: DrawingComponent[] = [];
      for (let index = 1; index <= 30; index += 1) many.push({ instanceId: `inst:${index}`, partNumber: `PRT-${index}`, description: `PART ${index}`, material: "STEEL" });
      const list = buildPartsList(many);
      equal(list.rows.length, 30, "thirty distinct parts make thirty rows");
      const table = partsListTable(list.rows, { rowHeightMm: 6, maxHeightMm: 66 });
      equal(table.rows.length, 10, "66 mm at 6 mm a row holds a header and ten rows");
      equal(table.overflow.length, 20, "the other twenty rows are handed back, not dropped");
      near(table.heightMm, 66, 1e-9, "the table reports the height it takes");
      equal(table.columns.length, 5, "the default parts list has five columns");
      equal(table.columns[0]?.heading, "ITEM", "the first column is the item number");
      const pages = partsListPages(list.rows, { atMm: [20, 20], rowHeightMm: 6, maxHeightMm: 66, title: "PARTS LIST" });
      equal(pages.length, 3, "thirty rows at ten a page take three pages");
      assert(textsOf(pages[0] ?? []).includes("PARTS LIST"), "the first page is titled");
      assert(textsOf(pages[1] ?? []).some((text) => text.includes("CONTINUED")), "a continuation page says it is one");
      for (const page of pages) {
        assert(textsOf(page).includes("ITEM"), "every page repeats the header row, so a page on its own still reads");
      }
      const unlimited = partsListTable(list.rows, { rowHeightMm: 6 });
      equal(unlimited.overflow.length, 0, "with no height limit nothing overflows");
    }
  },
  {
    name: "a sheet draws its border, zone grid, title block, revision table, notes and projection symbol",
    run: () => {
      const set = orthographicSet([blockMesh()], ["front", "top", "right"], { standard: "third-angle" });
      const sheet = buildSheet(specFor(1, 2), set.views);
      near(sheet.widthMm, 420, 1e-9, "an A3 sheet is 420 mm wide");
      near(sheet.heightMm, 297, 1e-9, "an A3 sheet is 297 mm high");
      const texts = textsOf(sheet.primitives);
      assert(texts.includes(TITLE_BLOCK.title), "the title block prints the title");
      assert(texts.some((text) => text.includes(TITLE_BLOCK.drawingNumber)), "it prints the drawing number");
      assert(texts.some((text) => text === "SHEET 1 OF 2"), "it says which sheet of how many this is");
      assert(texts.some((text) => text.includes("AL 6061-T6")), "it prints the material");
      assert(texts.some((text) => text.includes("THIRD-ANGLE")), "it names the projection standard in words as well as in the symbol");
      assert(texts.includes(TITLE_BLOCK.status), "it prints the release status where a reader cannot miss it");
      assert(texts.some((text) => text.includes("+/-0.2")), "it prints the general tolerance");
      assert(texts.some((text) => text.includes("BORE 12 H7")), "the revision table prints the revision description");
      assert(texts.includes("REV"), "the revision table has a header");
      assert(texts.some((text) => text.startsWith("1. BREAK ALL SHARP EDGES")), "the general notes are numbered");
      assert(texts.includes("NOTES:"), "the notes block is headed");
      assert(texts.includes("A") && texts.includes("B"), "the zone grid is lettered along the border");
      assert(texts.includes("FRONT VIEW") && texts.includes("TOP VIEW") && texts.includes("RIGHT VIEW"), "each view is captioned");
      const area = drawingArea(specFor());
      assert(area.widthMm > 0 && area.heightMm > 0, "there is a drawing area left over");
      assert(area.yMm > 10, "the drawing area starts above the title block");
      const bounds = primitiveBounds(sheet.primitives);
      assert(bounds !== undefined, "the sheet has content");
      assert(bounds.min[0] >= -1 && bounds.max[0] <= 421, "nothing is drawn off the side of the paper");
      equal(sheet.placements.length, 3, "all three views were placed");
    }
  },
  {
    name: "the projection symbol is drawn the opposite way round under the two standards",
    run: () => {
      const views: readonly DrawingViewContent[] = [];
      const third = buildSheet({ ...specFor(), standard: "third-angle" }, views).primitives.filter((primitive) => primitive.kind === "circle");
      const first = buildSheet({ ...specFor(), standard: "first-angle" }, views).primitives.filter((primitive) => primitive.kind === "circle");
      equal(third.length, 2, "the projection symbol draws the cone's circular view as two circles");
      equal(first.length, 2, "and the same two under first angle");
      const thirdCircleX = third[0]?.kind === "circle" ? third[0].centreMm[0] : 0;
      const firstCircleX = first[0]?.kind === "circle" ? first[0].centreMm[0] : 0;
      assert(thirdCircleX > firstCircleX, "third angle puts the circular view to the right of the cone and first angle to the left");
    }
  },
  {
    name: "a multi-sheet drawing numbers its sheets and carries the parts list on to the second",
    run: () => {
      const set = orthographicSet([blockMesh()], ["front", "top", "right"], { standard: "third-angle", pictorial: "iso-front-top-right" });
      const many: DrawingComponent[] = [];
      for (let index = 1; index <= 24; index += 1) many.push({ instanceId: `inst:${index}`, partNumber: `PRT-${index}`, description: `PART ${index}`, material: "STEEL" });
      const list = buildPartsList(many);
      const pages = partsListPages(list.rows, { atMm: [25, 60], rowHeightMm: 6, maxHeightMm: 66 });
      const drawing = buildDrawing(
        { size: sheetSize("A3"), standard: "third-angle", draftingStandard: "asme", titleBlock: TITLE_BLOCK, revisions: specFor().revisions ?? [] },
        pages.map((annotations, index) => (index === 0 ? { views: set.views, annotations } : { views: [], annotations }))
      );
      equal(drawing.sheets.length, 3, "twenty-four parts at ten a page need three sheets");
      const first = textsOf(drawing.sheets[0]?.primitives ?? []);
      const last = textsOf(drawing.sheets[2]?.primitives ?? []);
      assert(first.includes("SHEET 1 OF 3"), "the first sheet says it is one of three");
      assert(last.includes("SHEET 3 OF 3"), "the last sheet says it is three of three");
      assert(first.includes("FRONT VIEW"), "the views are on the first sheet");
      assert(!last.includes("FRONT VIEW"), "the continuation sheet carries the list, not the views");
      assert(last.includes("ITEM"), "the continuation sheet repeats the parts list header");
      assert(last.some((text) => text === "PRT-24"), "the last part is on the last sheet");
    }
  },
  {
    name: "scale text reads the way a title block prints it",
    run: () => {
      equal(scaleText(1), "1:1", "full size is 1:1");
      equal(scaleText(0.5), "1:2", "half size is 1:2");
      equal(scaleText(2), "2:1", "twice size is 2:1");
      equal(scaleText(0.2), "1:5", "a fifth is 1:5");
      equal(scaleText(0), "1:1", "a scale of zero falls back to full size rather than dividing by it");
    }
  },
  {
    name: "SVG export writes the sheet at true size with every line role carrying its own weight and dashes",
    run: () => {
      const set = orthographicSet([tubeMesh()], ["front", "top", "right"], { standard: "third-angle" });
      const sheet = buildSheet(specFor(), set.views);
      assert(set.views.some((view) => view.segments.some((segment) => segment.visibility === "hidden")), "the tube's bore is hidden behind its wall, so the sheet has hidden lines to draw");
      const svg = sheetToSvg(sheet, { title: "Bracket, mounting" });
      assert(svg.startsWith("<svg "), "the file is an SVG element");
      assert(svg.includes(`width="420mm"`) && svg.includes(`height="297mm"`), "the page carries millimetre units so it prints at true size");
      assert(svg.includes(`viewBox="0 0 420 297"`), "the view box is the sheet in millimetres");
      assert(svg.includes("<title>Bracket, mounting</title>"), "the drawing is named for a reader who cannot see it");
      assert(svg.includes(`stroke-width="0.5"`), "the visible outline is the thick ISO 128 line");
      assert(svg.includes(`stroke-width="0.25"`), "thin lines are half that");
      assert(svg.includes("stroke-dasharray"), "hidden lines are dashed");
      assert(svg.includes("role-visible") && svg.includes("role-frame"), "each line keeps the role it was drawn for");
      assert(svg.includes("BRACKET, MOUNTING"), "the title block text is in the file");
      assert(!svg.includes("@import") && !svg.includes("<image") && !svg.includes("href"), "nothing is fetched from the network: no font import, no image and no link");
      equal(svg.split("http").length - 1, 1, "the only web address in the file is the SVG namespace, which is a name and not a fetch");
      assert(svg.trim().endsWith("</svg>"), "the file is closed");
      const special = sheetToSvg({ widthMm: 100, heightMm: 100, placements: [], notes: [], primitives: [{ kind: "text", atMm: [10, 10], text: `A & B < C > "D"`, heightMm: 3, anchor: "start", baseline: "bottom", role: "annotation" }] });
      assert(special.includes("A &amp; B &lt; C &gt; &quot;D&quot;"), "text that would break the markup is escaped");
    }
  },
  {
    name: "DXF export is read back by this project's own DXF reader, on the layers it wrote",
    run: () => {
      const set = orthographicSet([tubeMesh()], ["front", "top", "right"], { standard: "third-angle" });
      const sheet = buildSheet(specFor(), set.views);
      const text = sheetToDxf(sheet);
      const parsed = parseDxf(text);
      assert(parsed.ok, `the project's own reader must open the file: ${parsed.ok ? "" : parsed.diagnostics.map((diagnostic) => diagnostic.message).join("; ")}`);
      const drawing = parsed.value;
      assert(drawing.curves.length > 40, `a three-view sheet with a border and a title block has many curves, and this one has ${drawing.curves.length}`);
      const layerNames = drawing.layers.map((layer) => layer.name);
      assert(layerNames.includes("PS3D-VISIBLE"), `the visible outline is on its own layer, and the file has ${layerNames.join(", ")}`);
      assert(layerNames.includes("PS3D-HIDDEN"), "hidden lines are on their own layer, so a shop can switch them off");
      equal(drawing.units.mmPerUnit, 1, "the file says it is in millimetres, so nothing is scaled on the way in");
      assert((drawing.skipped["TEXT"] ?? 0) > 0, "the reader reports the text it skipped rather than guessing at it");
      assert(text.includes("AC1015"), "the file declares the DXF version it is written to");
      assert(text.includes("$INSUNITS"), "the file declares its units");
      assert(text.includes("LTYPE") && text.includes("HIDDEN"), "the dash pattern is a real line type, not short segments");
      assert(text.includes("370"), "layers carry a plotted lineweight");
      assert(text.includes("PS3D-2026-0147"), "the title block text is written as TEXT entities");
      assert(text.trimEnd().endsWith("EOF"), "the file ends where a reader expects");
      assert(!text.includes("\r"), "the file has no stray carriage returns");
      const sheets = drawingToDxfSheets([sheet, sheet], "PS3D-2026-0147");
      equal(sheets.length, 2, "model space holds one sheet, so a two-sheet drawing is two files");
      equal(sheets[0]?.fileName, "PS3D-2026-0147-sheet-1.dxf", "the file name says which sheet it is");
      assert(parseDxf(sheets[1]?.text ?? "").ok, "the second file opens too");
    }
  },
  {
    name: "every line role has a style a printer can act on and a DXF layer of its own",
    run: () => {
      const layers = new Set<string>();
      for (const role of LINE_ROLES) {
        const style = lineStyle(role);
        assert(style.widthMm > 0, `${role} must have a width`);
        assert(style.layer.startsWith("PS3D-"), `${role} must name a layer`);
        assert(!layers.has(style.layer), `${role} must have a layer of its own`);
        layers.add(style.layer);
        assert(style.lineType.length > 0, `${role} must name a line type`);
        assert(style.grey >= 0 && style.grey <= 1, `${role} must have a drawable grey`);
        for (const dash of style.dashMm) assert(dash > 0, `${role} dash lengths are positive; the writer decides which are gaps`);
      }
      near(lineStyle("visible").widthMm, 0.5, 1e-9, "the visible outline is the 0.5 mm ISO 128 thick line");
      near(lineStyle("hidden").widthMm, 0.25, 1e-9, "hidden lines are the 0.25 mm thin line");
      assert(lineStyle("hidden").dashMm.length > 0, "hidden lines are dashed");
      assert(lineStyle("centre").dashMm.length >= 4, "a centre line is a long dash and a short one");
      equal(lineStyle("visible").dashMm.length, 0, "the visible outline is unbroken");
    }
  },
  {
    name: "PDF export writes one page per sheet at true size with a usable cross-reference table",
    run: () => {
      const set = orthographicSet([blockMesh()], ["front", "top", "right"], { standard: "third-angle" });
      const sheets = [buildSheet(specFor(1, 2), set.views), buildSheet(specFor(2, 2), [])];
      const pdf = drawingToPdf(sheets, { title: "Bracket, mounting", generatedAt: new Date(Date.UTC(2026, 11, 27, 9, 30, 0)) });
      assert(pdf.startsWith("%PDF-1.7"), "the file declares itself a PDF");
      assert(pdf.trimEnd().endsWith("%%EOF"), "the file ends where a reader expects");
      assert(pdf.includes("/Count 2"), "the page tree holds both sheets");
      equal(pdf.split("/Type /Page\n").length - 1 + pdf.split("/Type /Page ").length - 1, 2, "there are two page objects");
      // 420 mm and 297 mm in points, which is what makes it print at true size.
      assert(pdf.includes("/MediaBox [0 0 1190.551 841.89]"), "the page box is A3 in points");
      assert(pdf.includes("/BaseFont /Courier"), "text is set in a face every reader carries");
      assert(!pdf.includes("/FontFile"), "no font is embedded and none is fetched");
      assert(pdf.includes("(D:20261227093000Z)"), "the creation date is the one it was given");
      // Every offset in the cross-reference table must land on the object it claims, or a reader cannot open the file.
      const xrefAt = pdf.lastIndexOf("\nxref\n") + 1;
      assert(xrefAt > 0, "the file has a cross-reference table");
      const startxrefAt = pdf.lastIndexOf("startxref");
      equal(Number(pdf.slice(startxrefAt + 10).split("\n")[0]), xrefAt, "startxref points at the table");
      const lines = pdf.slice(xrefAt).split("\n");
      const count = Number((lines[1] ?? "0 0").split(" ")[1]);
      assert(count > 6, "the table lists every object");
      for (let object = 1; object < count; object += 1) {
        const entry = lines[2 + object] ?? "";
        const offset = Number(entry.slice(0, 10));
        assert(pdf.startsWith(`${object} 0 obj`, offset), `the offset for object ${object} must land on that object`);
      }
      const empty = drawingToPdf([]);
      assert(empty.includes("/Count 1"), "a drawing with no sheets still writes a page rather than an unopenable file");
    }
  },
  {
    name: "a drawing with no views still produces a sheet, and says what it has",
    run: () => {
      const drawing = buildDrawing({ size: sheetSize("A4"), standard: "first-angle", draftingStandard: "iso", titleBlock: TITLE_BLOCK }, []);
      equal(drawing.sheets.length, 1, "an empty drawing is one blank sheet, not nothing");
      equal(drawing.sheets[0]?.placements.length, 0, "with no views there is nothing to place");
      assert(textsOf(drawing.sheets[0]?.primitives ?? []).includes("SHEET 1 OF 1"), "the blank sheet is still numbered");
      const front = hiddenLineRemoval([blockMesh()], frameForSide("front"));
      const view: DrawingViewContent = { id: "view:front", label: "FRONT VIEW", kind: "base", segments: front.segments, scale: 1 };
      const sheet = buildSheet({ size: sheetSize("A4", "portrait"), standard: "first-angle", draftingStandard: "iso", sheetNumber: 1, sheetCount: 1, titleBlock: TITLE_BLOCK }, [view]);
      near(sheet.widthMm, 210, 1e-9, "a portrait A4 sheet is 210 mm wide");
      near(sheet.heightMm, 297, 1e-9, "and 297 mm high");
      equal(sheet.placements.length, 1, "the single view was placed");
    }
  }
];
