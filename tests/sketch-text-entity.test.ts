import {
  TEXT_ENTITY_MAX_CHARACTERS,
  applyWorkbenchOperation,
  createWorkbenchProject,
  isSketchTextEntity,
  validateWorkbenchProject,
  type SketchEntity,
  type SketchTextEntity,
  type Vec2,
  type WorkbenchOperation,
  type WorkbenchProject,
  type WorkbenchSketch
} from "../packages/workbench-core/src/index.js";
import { PS3D_AI_COMMAND_RECIPES, handleWorkbenchMcpTool } from "../packages/workbench-mcp/src/index.js";
import { solidMetrics } from "../packages/workbench-core/src/solid-metrics.js";
import { detectSketchProfiles, entityExtents, resolveProfileRegion, type SketchProfile } from "../packages/workbench-sketch/src/index.js";
import { BLOCK_FONT_CHARACTERS, blockGlyph } from "../packages/workbench-sketch/src/text-font-block.js";
import { STROKE_FONT_CHARACTERS } from "../packages/workbench-sketch/src/stroke-text.js";
import { layoutText, textCurveEntities, textInkAreaMm2, textLoops, textPolylines, unsupportedTextCharacters, expandTextEntities } from "../packages/workbench-sketch/src/text-layout.js";
import { distanceToText, pointInTextInk, textTouchesRect } from "../packages/workbench-sketch/src/text-hit.js";
import { entitiesUnderPoint, distanceToEntity } from "../packages/workbench-sketch/src/select-other.js";
import { entitiesInSelectionBox, selectionRect } from "../packages/workbench-sketch/src/selection.js";
import { dragSketchHandle, grabHandlesOf } from "../packages/workbench-sketch/src/drag.js";
import { resolveDimensionPair } from "../packages/workbench-sketch/src/dimension-pick.js";
import { sketchBounds } from "../packages/workbench-sketch/src/index.js";
import { copySketchSelection, parseClipboard, pasteSketchClipboard, serializeClipboard } from "../packages/workbench-sketch/src/sketch-clipboard.js";
import { insertSketchBlock, makeSketchBlock } from "../packages/workbench-sketch/src/sketch-blocks.js";
import { offsetEntities } from "../packages/workbench-sketch/src/offset-tools.js";
import { breakAtCrossings, extendAt, powerTrim, trimAt } from "../packages/workbench-sketch/src/trim-extend.js";
import { breakAtIntersections } from "../packages/workbench-sketch/src/break-intersections.js";
import { deleteCurveHeal, jogLine, splitAt } from "../packages/workbench-sketch/src/split-jog.js";
import { planPattern } from "../packages/workbench-sketch/src/pattern-path.js";
import { makePath } from "../packages/workbench-sketch/src/make-path.js";
import { mirrorEntities, transformEntities } from "../packages/workbench-sketch/src/transform-tools.js";
import { writeSketchDxf, parseDxf } from "../packages/workbench-sketch/src/dxf.js";
import { writeSketchSvg } from "../packages/workbench-sketch/src/svg.js";
import { planEditText, planExplodeText, planPlaceText, planTextHeight, readTextFields, defaultTextFields, textEntityFrom, textFieldsOf, type TextSettings } from "../packages/workbench-sketch/src/text-plans.js";
import { designOf, type DesignSketchFeature, type DesignSolidFeature } from "../packages/workbench-core/src/index.js";
import { rebuildSolidFeature, replayAllBodies } from "../apps/studio-web/src/design-regeneration.js";
import { sketchCurvesOnPlane } from "../apps/studio-web/src/sketch-reference.js";
import { sketchFrameOf } from "../packages/workbench-geometry/src/index.js";
import { createGeneralSolidBody } from "../apps/studio-web/src/general-modeling.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

let counter = 0;
const nextId = (prefix: "entity" | "constraint"): string => `${prefix}:user-text${(counter += 1)}`;

const ALL_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:;!?-+=/()#%&@'\"_*";

function textOf(text: string, extra: Partial<SketchTextEntity> = {}): SketchTextEntity {
  return { id: `entity:text-${text.length}`, kind: "text", text, position: [0, 0], heightMm: 10, rotationDeg: 0, font: "block", align: "left", construction: false, ...extra };
}

function sketchWith(entities: readonly SketchEntity[]): WorkbenchSketch {
  const base = createWorkbenchProject("project:test-sketch-text-entity");
  return { ...base.sketch, entities: [...entities], constraints: [] };
}

function projectWith(entities: readonly SketchEntity[]): WorkbenchProject {
  const base = createWorkbenchProject("project:test-sketch-text-entity");
  return { ...base, sketch: { ...base.sketch, entities: [...entities], constraints: [] } };
}

type PlainOperation<T> = T extends unknown ? Omit<T, "operationId" | "expectedRevision"> : never;
function run(project: WorkbenchProject, operation: PlainOperation<WorkbenchOperation>) {
  return applyWorkbenchOperation(project, { ...operation, operationId: `operation:text-${(counter += 1)}`, expectedRevision: project.revision } as WorkbenchOperation);
}

function must<T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly diagnostics: readonly { readonly message: string }[] }): T {
  if (!result.ok) throw new Error(`expected success but got: ${result.diagnostics[0]?.message ?? "no message"}`);
  return result.value;
}

const holesOf = (text: string): number => textLoops(textOf(text)).filter((loop) => loop.hole).length;

/** Polygon area by the shoelace sum over every closed outline (outer positive, hole negative by winding). */
function polylineInkArea(entity: SketchTextEntity): number {
  let sum = 0;
  for (const line of textPolylines(entity, 0.002)) {
    if (!line.closed) continue;
    const ring = line.points;
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index]!;
      const b = ring[(index + 1) % ring.length]!;
      sum += (a[0] * b[1] - b[0] * a[1]) / 2;
    }
  }
  return sum;
}

const SETTINGS: TextSettings = { text: "PS3D", heightMm: 10, rotationDeg: 0, font: "block", align: "left", letterSpacing: 0, lineHeight: 1.5, boldMm: 0 };

export const sketchTextEntityTests: readonly TestCase[] = [
  {
    name: "Sketch text fonts: every character the task lists has a letterform in both built-in fonts, and lower case is the small-capital form",
    run: () => {
      for (const font of ["stroke", "block"] as const) {
        equal(unsupportedTextCharacters(ALL_CHARACTERS, font).length, 0, `the ${font} font draws every listed character`);
        for (const character of ALL_CHARACTERS) {
          if (character === " ") continue;
          const layout = layoutText(textOf(character, { font }));
          assert(layout.unknown.length === 0, `${font}: ${character} is known`);
          assert(layout.paths.length > 0 && layout.extents !== undefined, `${font}: ${character} draws something`);
        }
      }
      assert([...ALL_CHARACTERS].every((character) => BLOCK_FONT_CHARACTERS.includes(character)), "the block font lists every character it claims");
      assert([...ALL_CHARACTERS].every((character) => STROKE_FONT_CHARACTERS.includes(character)), "the stroke font lists every character it claims");
      // Block lower case is the capital scaled to 72 percent, so it is shorter and narrower than the capital.
      const capital = blockGlyph("H")!;
      const small = blockGlyph("h")!;
      near(small.width, capital.width * 0.72, 1e-9, "a block small capital is 72 percent as wide as the capital");
      const capitalExtent = layoutText(textOf("H")).extents!;
      const smallExtent = layoutText(textOf("h")).extents!;
      near(smallExtent.max[1] - smallExtent.min[1], (capitalExtent.max[1] - capitalExtent.min[1]) * 0.72, 1e-6, "and 72 percent as tall");
    }
  },
  {
    name: "Sketch text fonts: a character with no letterform is drawn as a box and reported, in both fonts",
    run: () => {
      for (const font of ["stroke", "block"] as const) {
        const layout = layoutText(textOf("A§B¶", { font }));
        equal(layout.unknown.join(""), "§¶", `${font}: the missing characters are named once each`);
        assert(layout.paths.length > 2, `${font}: a box is drawn for each of them`);
        equal(unsupportedTextCharacters("A§§B", font).join(""), "§", `${font}: listed once even when repeated`);
      }
      const box = textLoops(textOf("§"));
      equal(box.length, 2, "the block box is a frame: an outline with a hole");
    }
  },
  {
    name: "Sketch text layout: advances, spacing, alignment, rotation and line height follow the stated rule, and the same text lays out the same way twice",
    run: () => {
      // Block font: capital 10 units, gap 1.5, I is 2 units wide. At height 10 mm one unit is 1 mm.
      const two = layoutText(textOf("II"));
      near(two.lineWidthsMm[0]!, 2 + 1.5 + 2, 1e-9, "two I letters: advance + gap + advance");
      const spaced = layoutText(textOf("II", { letterSpacing: 0.2 }));
      near(spaced.lineWidthsMm[0]!, 2 + (1.5 + 2) + 2, 1e-9, "a letter spacing of 0.2 of the height adds 2 mm between letters");
      const tall = layoutText(textOf("II", { heightMm: 20 }));
      near(tall.lineWidthsMm[0]!, 11, 1e-9, "the width scales with the height");
      const space = layoutText(textOf("I I"));
      near(space.lineWidthsMm[0]!, 2 + 1.5 + 4.5 + 1.5 + 2, 1e-9, "a space advances 4.5 units");
      // Stroke font: cap height 6, gap 1.4, I is 2 wide. At height 6 mm one unit is 1 mm.
      const stroke = layoutText(textOf("II", { font: "stroke", heightMm: 6 }));
      near(stroke.lineWidthsMm[0]!, 2 + 1.4 + 2, 1e-9, "stroke font advance and gap");
      // Alignment: left starts at the anchor, centre is centred on it, right ends on it.
      const left = layoutText(textOf("HH", { align: "left" })).extents!;
      const centre = layoutText(textOf("HH", { align: "center" })).extents!;
      const right = layoutText(textOf("HH", { align: "right" })).extents!;
      near(left.min[0], 0, 1e-9, "left aligned text starts at the anchor");
      near((centre.min[0] + centre.max[0]) / 2, 0, 1e-9, "centred text is centred on the anchor");
      near(right.max[0], 0, 1e-9, "right aligned text ends at the anchor");
      // Lines: the second baseline is lineHeight times the height below the first.
      const lines = layoutText(textOf("H\nH"));
      equal(lines.lineCount, 2, "two lines");
      near(lines.extents!.min[1], -15, 1e-9, "the default line pitch is 1.5 times the height");
      const pitched = layoutText(textOf("H\nH", { lineHeight: 2 }));
      near(pitched.extents!.min[1], -20, 1e-9, "a line height of 2 puts the second line 20 mm down");
      // Rotation about the anchor.
      const turned = layoutText(textOf("H", { rotationDeg: 90 })).extents!;
      near(turned.min[0], -10, 1e-9, "a quarter turn puts the height to the left of the anchor");
      near(turned.max[1], 7.5, 1e-9, "and the width above it (the H is 7.5 units wide)");
      // Deterministic.
      const again = layoutText(textOf("PS3D\nsecond", { align: "center", rotationDeg: 33, letterSpacing: 0.1 }));
      const once = layoutText(textOf("PS3D\nsecond", { align: "center", rotationDeg: 33, letterSpacing: 0.1 }));
      equal(JSON.stringify(again), JSON.stringify(once), "laying out equal entities gives equal results");
      // Trailing spaces and blank lines do not move the text.
      near(layoutText(textOf("HH   ")).lineWidthsMm[0]!, layoutText(textOf("HH")).lineWidthsMm[0]!, 1e-9, "trailing spaces are not part of the width");
    }
  },
  {
    name: "Sketch text block font: closed outlines with the holes of O, A, B, 8 ... counted as nested loops (O 2, A 2, B 3, 8 3, I 1)",
    run: () => {
      const loops = (character: string): number => textLoops(textOf(character)).length;
      equal(loops("O"), 2, "O is an outline and one hole");
      equal(loops("A"), 2, "A is an outline and one hole");
      equal(loops("B"), 3, "B is an outline and two holes");
      equal(loops("8"), 3, "8 is an outline and two holes");
      equal(loops("I"), 1, "I is one outline");
      for (const character of "ADOPQR0469") equal(holesOf(character), 1, `${character} has one hole`);
      for (const character of "B8") equal(holesOf(character), 2, `${character} has two holes`);
      for (const character of "CEFGHIJKLMNSTUVWXYZ12357") equal(holesOf(character), 0, `${character} has no hole`);
      // Winding: every outer outline is counter-clockwise (positive), every hole clockwise (negative).
      for (const character of ALL_CHARACTERS.replace(" ", "")) for (const loop of textLoops(textOf(character))) assert(loop.hole === loop.areaMm2 < 0 && Math.abs(loop.areaMm2) > 1e-6, `${character}: a loop has a sign and an area`);
      // The same letters as profiles: a letter with a hole is one region with an island, whatever the font size.
      for (const character of "OAB8PQRD0469") {
        const profiles = detectSketchProfiles(sketchWith([textOf(character)]));
        const withHoles = profiles.filter((profile) => (profile.holes ?? []).length > 0);
        equal(withHoles.length, 1, `${character}: exactly one region has holes`);
        equal(withHoles[0]!.holes!.length, holesOf(character), `${character}: the region has as many holes as the letter`);
      }
      // A hole sits inside its outline: its centroid is not on the ink.
      const o = textOf("O");
      assert(pointInTextInk(o, [4, 1]), "the bottom of the O ring is ink");
      assert(!pointInTextInk(o, [4, 5]), "the middle of the O is the hole");
    }
  },
  {
    name: "Sketch text block font: the area of the text is the sum of its loops, and equals the area its outlines enclose",
    run: () => {
      for (const sample of ["PS3D", "OAB8", "Hello World 12", "#%&@"]) {
        for (const height of [5, 10, 33.3]) {
          const entity = textOf(sample, { heightMm: height });
          const loops = textLoops(entity);
          const sum = loops.reduce((total, loop) => total + loop.areaMm2, 0);
          near(textInkAreaMm2(entity), sum, 1e-9, `${sample} at ${height} mm: the ink area is the sum of the loop areas`);
          assert(sum > 0 && loops.some((loop) => loop.hole) === /[OAB8PQRD0469#%&@]/u.test(sample.toUpperCase()), `${sample}: holes are subtracted`);
          // An independent measure: the shoelace sum over the sampled outlines.
          near(polylineInkArea(entity), sum, Math.max(1e-6, Math.abs(sum) * 0.002), `${sample} at ${height} mm: the sampled outlines enclose the same area`);
        }
      }
      // The area grows with the square of the height.
      near(textInkAreaMm2(textOf("PS3D", { heightMm: 20 })), textInkAreaMm2(textOf("PS3D", { heightMm: 10 })) * 4, 1e-6, "twice the height, four times the ink");
    }
  },
  {
    name: "Sketch text profiles: block text makes regions with holes, a stroke text only closes where a letter closes, and construction text makes none",
    run: () => {
      const regions = detectSketchProfiles(sketchWith([textOf("PS3D")]));
      // P (outline + hole), S (outline), 3 (outline), D (outline + hole): 4 outer regions, 2 holes also seen as regions of their own.
      equal(regions.length, 6, "PS3D: four letter regions and the two counters");
      equal(regions.filter((profile) => (profile.holes ?? []).length > 0).length, 2, "P and D have a hole");
      const region = regions.find((profile) => (profile.holes ?? []).length > 0)!;
      assert(region.areaMm2 > 0 && region.interiorPoint !== undefined, "a region has an area and an interior point");
      // The regions of the whole text add up to the ink: outer regions minus their counters equal the text's ink area.
      const outer = regions.filter((profile) => !regions.some((other) => (other.holes ?? []).some((hole) => hole.id === profile.id)));
      near(outer.reduce((total, profile) => total + profile.areaMm2, 0), textInkAreaMm2(textOf("PS3D")), 0.05, "the region areas (holes already taken out) add up to the ink area");
      equal(detectSketchProfiles(sketchWith([textOf("PS3D", { construction: true })])).length, 0, "construction text makes no profile");
      equal(detectSketchProfiles(sketchWith([textOf("PS3D", { visible: false })])).length, 0, "hidden text makes no profile");
      const stroke = detectSketchProfiles(sketchWith([textOf("OH", { font: "stroke" })]));
      equal(stroke.length, 1, "stroke text: only the O closes on itself");
      const bold = detectSketchProfiles(sketchWith([textOf("OH", { font: "stroke", boldMm: 0.4 })]));
      assert(bold.length >= 2, "a bold stroke text is made of closed outlines, so both letters make regions");
      // The curves a text is read through carry derived ids that never collide with stored ones.
      const curves = textCurveEntities(textOf("P"));
      assert(curves.length > 4 && curves.every((curve) => curve.id.startsWith("entity:text-1~")), "derived curve ids are <text id>~<n>");
      equal(expandTextEntities([textOf("P"), { id: "entity:l", kind: "line", start: [0, 0], end: [1, 1], construction: false }]).length, curves.length + 1, "expanding replaces only the text");
    }
  },
  {
    name: "Sketch text solids: extruding the PS3D block text gives the volume of its area times the height, with the counters of P and D left open",
    run: async () => {
      const entity = textOf("PS3D");
      const profiles = detectSketchProfiles(sketchWith([entity]));
      const outer = profiles.filter((profile) => !profiles.some((other) => (other.holes ?? []).some((hole) => hole.id === profile.id)));
      const region = must(resolveProfileRegion(profiles, outer.map((profile: SketchProfile) => profile.ref ?? profile.id), { includeIslands: true }));
      equal(region.groups.length, 4, "four separate letter regions");
      const depth = 4;
      const built = await createGeneralSolidBody({
        profile: region.groups[0]!.outer, plane: "xy", operation: "extrude", valueMm: depth,
        ...(region.groups[0]!.holes.length === 0 ? {} : { holes: region.groups[0]!.holes }),
        extraGroups: region.groups.slice(1).map((group) => ({ profile: group.outer, holes: group.holes })),
        bodyId: "body:ps3d", name: "PS3D", color: "#b9c2c8"
      });
      assert(built.ok, `the text extrudes: ${built.ok ? "" : built.message}`);
      if (!built.ok) return;
      const volume = solidMetrics(built.body.positionsMm, built.body.indices).volumeMm3;
      const expected = textInkAreaMm2(entity) * depth;
      near(volume, expected, expected * 0.005, "volume = ink area x depth (within the arc facets)");
      equal(region.groups.reduce((total, group) => total + group.holes.length, 0), 2, "the counters of P and D are holes of the solid");
    }
  },
  {
    name: "Sketch text explode: block text becomes closed chains and stroke text becomes strokes, in one step that keeps the same profiles and can be undone as one",
    run: () => {
      for (const font of ["block", "stroke"] as const) {
        const entity = textOf("PS3D", { font });
        const project = projectWith([entity]);
        const plan = must(planExplodeText({ sketch: project.sketch, newId: nextId }, entity.id));
        assert(plan.addEntities.length > 10 && plan.addEntities.every((curve) => curve.kind === "line" || curve.kind === "arc"), `${font}: the curves are lines and arcs`);
        equal(plan.removeEntityIds.join(), entity.id, `${font}: the text itself is removed`);
        const applied = must(run(project, { kind: "apply-sketch-edit", ...plan }));
        equal(applied.project.revision, project.revision + 1, `${font}: exploding is one operation, so one Undo step`);
        assert(applied.project.sketch.entities.every((curve) => !isSketchTextEntity(curve)), `${font}: no text is left`);
        const reloaded = must(validateWorkbenchProject(JSON.parse(JSON.stringify(applied.project)) as unknown));
        equal(reloaded.sketch.entities.length, plan.addEntities.length, `${font}: the exploded sketch saves and loads`);
        const before = detectSketchProfiles(project.sketch);
        const after = detectSketchProfiles(applied.project.sketch);
        equal(after.length, before.length, `${font}: the same number of regions after exploding`);
        near(after.reduce((total, profile) => total + profile.areaMm2, 0), before.reduce((total, profile) => total + profile.areaMm2, 0), 1e-6, `${font}: the same area after exploding`);
        const extents = entityExtents(entity);
        const exploded = applied.project.sketch.entities.flatMap((curve) => (curve.kind === "line" ? [curve.start, curve.end] : curve.kind === "arc" ? [curve.start, curve.end] : []));
        near(Math.min(...exploded.map((point: Vec2) => point[0])), extents.min[0], 1e-6, `${font}: the curves start where the text started`);
      }
      // A text too long to explode inside the curve limit is refused with the numbers, and nothing changes.
      const long = textOf("THE QUICK BROWN FOX\n".repeat(10));
      const refused = planExplodeText({ sketch: sketchWith([long]), newId: nextId }, long.id);
      assert(!refused.ok && /curves/u.test(refused.diagnostics[0]!.message) && /500/u.test(refused.diagnostics[0]!.message), "too many curves is refused in words");
      assert(!planExplodeText({ sketch: sketchWith([]), newId: nextId }, "entity:none").ok, "exploding a missing text is refused");
    }
  },
  {
    name: "Sketch text validation: a text entity is checked field by field with a message naming the field and the limit; old kinds are unchanged",
    run: () => {
      const project = projectWith([]);
      const base = textOf("Hi");
      const accepted = run(project, { kind: "add-sketch-entity", entity: base });
      assert(accepted.ok, "a valid text is accepted");
      const refuse = (entity: unknown, expected: RegExp, label: string): void => {
        const result = run(project, { kind: "add-sketch-entity", entity: entity as SketchEntity });
        assert(!result.ok, `${label}: refused`);
        if (!result.ok) assert(expected.test(result.diagnostics[0]!.message), `${label}: the message names the problem (${result.diagnostics[0]!.message})`);
      };
      refuse({ ...base, text: "" }, /character/u, "empty string");
      refuse({ ...base, text: "   " }, /nothing visible/u, "only spaces");
      refuse({ ...base, text: "a".repeat(TEXT_ENTITY_MAX_CHARACTERS + 1) }, /201 characters/u, "201 characters");
      refuse({ ...base, text: "bad\u0007" }, /control character/u, "a control character");
      refuse({ ...base, text: "x\n".repeat(25) }, /lines/u, "25 lines");
      refuse({ ...base, text: 12 }, /string/u, "a number as text");
      refuse({ ...base, heightMm: 0 }, /height/u, "height 0");
      refuse({ ...base, heightMm: 5000 }, /height/u, "height 5000");
      refuse({ ...base, heightMm: Number.NaN }, /number|finite/u, "NaN height");
      refuse({ ...base, font: "serif" }, /font/u, "unknown font");
      refuse({ ...base, align: "middle" }, /alignment/u, "unknown alignment");
      refuse({ ...base, letterSpacing: -1 }, /letter spacing/u, "negative letter spacing");
      refuse({ ...base, lineHeight: 0.1 }, /line height/u, "tiny line height");
      refuse({ ...base, font: "stroke", boldMm: 5 }, /bold/u, "a bold offset too wide for the height");
      refuse({ ...base, position: [Number.NaN, 0] }, /position|number|finite/u, "NaN position");
      refuse({ ...base, rotationDeg: "up" }, /rotation|angle|number/u, "rotation not a number");
      refuse({ ...base, extra: 1 }, /unsupported field/u, "an unknown field");
      const { text: _omitted, ...withoutText } = base;
      refuse(withoutText, /text/u, "no text field");
      // Optional fields are accepted when valid, and the old kinds still validate as before.
      assert(run(project, { kind: "add-sketch-entity", entity: { ...base, letterSpacing: 0.2, lineHeight: 2 } }).ok, "letter spacing and line height are optional fields");
      assert(run(project, { kind: "add-sketch-entity", entity: { ...textOf("Hi", { font: "stroke" }), boldMm: 0.5 } }).ok, "a bold stroke offset is accepted");
      assert(run(project, { kind: "add-sketch-entity", entity: { id: "entity:c", kind: "circle", center: [0, 0], radiusMm: 5, construction: false } }).ok, "a circle is still accepted");
      const unknownKind = run(project, { kind: "add-sketch-entity", entity: { id: "entity:u", kind: "hexagon", construction: false } as unknown as SketchEntity });
      assert(!unknownKind.ok && /text/u.test(unknownKind.diagnostics[0]!.message), "the unknown-kind message lists text among the kinds");
    }
  },
  {
    name: "Sketch text saving: a project with text saves and loads exactly, and a project saved before text existed loads with the same geometry and history",
    run: () => {
      const entity = textOf("PS3D\nline two", { font: "stroke", boldMm: 0.3, letterSpacing: 0.15, lineHeight: 2, align: "center", rotationDeg: 30, position: [12.5, -4] });
      const project = must(run(projectWith([{ id: "entity:l", kind: "line", start: [0, 0], end: [10, 0], construction: false }]), { kind: "add-sketch-entity", entity })).project;
      const text = JSON.stringify(project);
      const loaded = must(validateWorkbenchProject(JSON.parse(text) as unknown));
      equal(JSON.stringify(loaded), text, "a text entity survives a save and a load byte for byte");
      const loadedText = loaded.sketch.entities.find(isSketchTextEntity)!;
      equal(loadedText.text, "PS3D\nline two", "the line break is kept");
      // An old file: a sketch of the earlier kinds, written out by hand in the format the earlier release used.
      const old = {
        ...createWorkbenchProject("project:old-file"),
        sketch: { ...createWorkbenchProject("project:old-file").sketch, constraints: [], entities: [
          { id: "entity:rect", kind: "rectangle", center: [0, 0], widthMm: 40, heightMm: 20, rotationDeg: 0, construction: false },
          { id: "entity:circle", kind: "circle", center: [5, 5], radiusMm: 3, construction: false },
          { id: "entity:spline", kind: "spline", fitPoints: [[0, 0], [5, 5], [10, 0]], construction: true }
        ] }
      };
      const oldText = JSON.stringify(old);
      const oldLoaded = must(validateWorkbenchProject(JSON.parse(oldText) as unknown));
      equal(JSON.stringify(oldLoaded), oldText, "an old project loads and saves unchanged");
      equal(detectSketchProfiles(oldLoaded.sketch).length, detectSketchProfiles(old.sketch as WorkbenchSketch).length, "and detects the same profiles");
      // A project whose sketch also has the earlier stroke-text objects still loads.
      assert(oldLoaded.sketch.texts === undefined, "no text records appear on a file that had none");
    }
  },
  {
    name: "Sketch text hit testing: one object under the pointer, picked inside a block letter or near a stroke, by window and crossing box, with extents for Fit",
    run: () => {
      const block = textOf("PS3D");
      const sketch = sketchWith([block, { id: "entity:far", kind: "circle", center: [500, 500], radiusMm: 5, construction: false }]);
      // The first stem of the P: ink. The counter of the P: near the outline.
      assert(pointInTextInk(block, [1, 5]), "inside the stem of the P is on the text");
      near(distanceToText(block, [1, 5]), 0, 1e-12, "inside a letter the distance is zero");
      assert(distanceToText(block, [3.5, 6]) < 3, "the counter is near the outline");
      assert(distanceToText(block, [200, 200]) > 100, "far away is far");
      const under = entitiesUnderPoint(sketch, [1, 5], 0.5);
      equal(under.length, 1, "exactly one object is under the pointer");
      equal(under[0]!.id, block.id, "and it is the whole text");
      near(distanceToEntity(block, [1, 5]), 0, 1e-12, "Select Other sees the text as one candidate");
      // A stroke text: hit by distance to a stroke.
      const stroke = textOf("HI", { font: "stroke", heightMm: 6 });
      near(distanceToText(stroke, [0, 3]), 0, 1e-9, "on the H stem");
      assert(distanceToText(stroke, [2, 4.5]) > 1, "between the stems, away from the bar");
      // Boxes: crossing picks it when any stroke is inside; window only when it is wholly inside.
      const everything = entitiesInSelectionBox(sketch.entities, selectionRect([-5, -5], [60, 20]), "window");
      equal(everything.join(), block.id, "a window around the text picks the text");
      const corner = entitiesInSelectionBox(sketch.entities, selectionRect([-5, -5], [2, 2]), "crossing");
      equal(corner.join(), block.id, "a crossing box over the foot of the P picks the text");
      equal(entitiesInSelectionBox(sketch.entities, selectionRect([-5, -5], [2, 2]), "window").length, 0, "a window over part of it does not");
      assert(!textTouchesRect(block, [100, 100], [120, 120]), "a box away from the text does not touch it");
      // Extents drive Fit.
      const extents = entityExtents(block);
      near(extents.min[0], 0, 1e-9, "extent starts at the anchor");
      near(extents.min[1], 0, 1e-9, "on the baseline");
      near(extents.max[1], 10, 1e-9, "and is as tall as the text");
      assert(extents.max[0] > 20, "and as wide as the four letters");
    }
  },
  {
    name: "Sketch text transform: moving, turning and scaling keep the text editable; Mirror is refused with the way round it",
    run: () => {
      const entity = textOf("PS3D");
      const project = projectWith([entity, { id: "entity:axis", kind: "line", start: [0, -20], end: [0, 20], construction: true }]);
      const mirrored = mirrorEntities({ sketch: project.sketch, newId: nextId }, [entity.id, "entity:axis"]);
      assert(!mirrored.ok && /Explode/u.test(mirrored.diagnostics[0]!.message), "a text cannot be mirrored (it would read backwards) and the message names Explode");
      // Drag by its anchor handle.
      const edit = planEditText(project.sketch, entity.id, { ...SETTINGS, rotationDeg: 45 }, [7, 8]);
      const moved = must(edit);
      const applied = must(run(project, { kind: "apply-sketch-edit", ...moved }));
      const after = applied.project.sketch.entities.find(isSketchTextEntity)!;
      equal(`${after.position[0]},${after.position[1]},${after.rotationDeg}`, "7,8,45", "the anchor and angle changed, the text is still a text");
    }
  },
  {
    name: "Sketch text export: DXF and SVG carry the letters as polylines (closed for block outlines, open for strokes) and DXF reads back as closed curves",
    run: () => {
      const block = textOf("OI");
      const dxf = writeSketchDxf(sketchWith([block]));
      const outlines = textPolylines(block, 0.005);
      equal(dxf.split("LWPOLYLINE").length - 1, outlines.length, "one polyline per letter outline, holes included");
      equal(outlines.filter((line) => line.closed).length, outlines.length, "all block outlines are closed");
      assert(!dxf.includes("\nTEXT\n"), "no TEXT entity (a CAD reader without the font would lose it)");
      const read = parseDxf(dxf);
      assert(read.ok, "the exported DXF reads back");
      const svg = writeSketchSvg(sketchWith([block]));
      equal(svg.split("<polygon").length - 1, outlines.length, "SVG: one polygon per outline");
      const strokeSvg = writeSketchSvg(sketchWith([textOf("HI", { font: "stroke" })]));
      assert(strokeSvg.includes("<polyline") && !strokeSvg.includes("<polygon"), "SVG: strokes are open polylines");
      const strokeDxf = writeSketchDxf(sketchWith([textOf("HI", { font: "stroke" })]));
      assert(strokeDxf.includes("LWPOLYLINE"), "DXF: strokes are polylines");
    }
  },
  {
    name: "Sketch text reference layer: text appears in another sketch's reference curves through its letters",
    run: () => {
      const source = sketchWith([textOf("PS3D")]);
      const target = sketchFrameOf(source);
      const curves = sketchCurvesOnPlane(source, target, (entity) => `${entity.id}:ref`);
      assert(curves.length > 10, `the letters arrive as curves (${curves.length})`);
      assert(curves.every((curve) => curve.construction), "as construction (reference) curves");
    }
  },
  {
    name: "Sketch text plans: fields are read in the document unit, a half-typed field blocks the edit, placing and editing each make one plan",
    run: () => {
      const fields = defaultTextFields("mm");
      const ok = must(readTextFields({ ...fields, text: "Plate 7", height: "12.5" }, "mm"));
      near(ok.heightMm, 12.5, 1e-12, "a bare number is in the document unit");
      near(must(readTextFields({ ...fields, height: "0.5" }, "in")).heightMm, 12.7, 1e-9, "inches in an inch document");
      near(must(readTextFields({ ...fields, spacing: "20" }, "mm")).letterSpacing, 0.2, 1e-12, "spacing is typed as a percentage of the height");
      near(must(readTextFields({ ...fields, rotation: "450" }, "mm")).rotationDeg, 90, 1e-9, "the angle is wrapped");
      assert(!readTextFields({ ...fields, height: "1x" }, "mm").ok, "a half-typed height blocks the edit");
      assert(!readTextFields({ ...fields, rotation: "" }, "mm").ok, "an empty angle blocks the edit");
      assert(!readTextFields({ ...fields, height: "0.1" }, "mm").ok, "a height under 0.5 mm is refused");
      assert(!readTextFields({ ...fields, text: "" }, "mm").ok, "empty text is refused");
      near(must(readTextFields({ ...fields, font: "stroke", bold: "0.3" }, "mm")).boldMm, 0.3, 1e-12, "bold applies to the stroke font");
      near(must(readTextFields({ ...fields, font: "block", bold: "0.3" }, "mm")).boldMm, 0, 1e-12, "and is ignored for the block font");
      const placed = must(planPlaceText({ sketch: sketchWith([]), newId: nextId }, [3, 4], SETTINGS));
      equal(placed.plan.addEntities.length, 1, "placing adds one entity");
      const added = placed.plan.addEntities[0] as SketchTextEntity;
      equal(added.id, placed.entityId, "and reports its id");
      assert(added.letterSpacing === undefined && added.lineHeight === undefined && added.boldMm === undefined, "defaults are left out of the stored text");
      const roundTrip = textFieldsOf(added, "mm");
      equal(roundTrip.text, "PS3D", "the fields show the entity");
      equal(JSON.stringify(must(readTextFields(roundTrip, "mm"))), JSON.stringify(SETTINGS), "reading the fields of an entity gives its settings back");
      const project = projectWith([added]);
      assert(!planEditText(project.sketch, added.id, SETTINGS).ok, "applying unchanged settings is refused instead of making an empty Undo step");
      const edited = must(planEditText(project.sketch, added.id, { ...SETTINGS, text: "PS3D 2", boldMm: 0 }));
      equal((edited.updateEntities[0] as SketchTextEntity).text, "PS3D 2", "the text is updated");
      equal(edited.updateEntities[0]!.id, added.id, "keeping its id");
      const placedAgain = must(run(projectWith([]), { kind: "apply-sketch-edit", ...placed.plan }));
      equal(placedAgain.project.sketch.entities.length, 1, "the placing plan applies");
      // Text height as a dimension: one update, the bold offset is cut back when the letters get smaller.
      const bold = textEntityFrom("entity:bold", [0, 0], { ...SETTINGS, font: "stroke", boldMm: 0.8 }, false);
      const smaller = must(planTextHeight(sketchWith([bold]), bold.id, 6));
      near((smaller.updateEntities[0] as SketchTextEntity).heightMm, 6, 1e-12, "the height is set");
      near((smaller.updateEntities[0] as SketchTextEntity).boldMm ?? 0, 0.5, 1e-9, "the bold offset is cut back to a twelfth of the new height");
      assert(!planTextHeight(sketchWith([bold]), bold.id, 0.1).ok && !planTextHeight(sketchWith([bold]), bold.id, 5000).ok, "a height outside 0.5 to 1000 mm is refused");
      assert(!planTextHeight(sketchWith([bold]), bold.id, 10).ok, "the same height changes nothing and says so");
    }
  },
  {
    name: "Sketch text bold stroke: the stroke font thickens to closed outlines that make profiles; the outline offset is half the stroke width",
    run: () => {
      const plain = layoutText(textOf("L", { font: "stroke", heightMm: 6 }));
      const boldText = textOf("L", { font: "stroke", heightMm: 6, boldMm: 0.3 });
      const bold = layoutText(boldText);
      assert(plain.paths.every((path) => !path.closed), "a plain L is one open stroke");
      assert(bold.paths.length === 1 && bold.paths[0]!.closed, "a bold L is one closed outline");
      // The L is a 4 x 6 stroke path of total length 10; thickened by 0.3 on each side the ink area is about 10 x 0.6 plus the caps.
      near(textInkAreaMm2(boldText), 10 * 0.6 + Math.PI * 0.3 * 0.3, 0.2, "ink area of a thickened stroke (positive: it is ink, not a hole)");
      assert(textLoops(boldText).every((loop) => !loop.hole), "a thickened open stroke is an outer outline");
      // Every character thickens to finite, closed, counter-clockwise outlines at any height and turn, and bounds a region.
      for (const character of ALL_CHARACTERS.replace(" ", "")) {
        for (const height of [4, 40]) {
          const entity = textOf(character, { font: "stroke", heightMm: height, boldMm: height / 12, rotationDeg: 17 });
          const layout = layoutText(entity);
          assert(layout.paths.length > 0 && layout.paths.every((path) => path.closed), `${character}: bold outlines are closed`);
          assert(textPolylines(entity, 0.01).every((line) => line.points.every((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]))), `${character}: bold outlines are finite`);
          assert(textInkAreaMm2(entity) > 0 && detectSketchProfiles(sketchWith([entity])).length > 0, `${character}: bold text has ink and bounds a region`);
        }
      }
      const extents = bold.extents!;
      near(extents.min[0], -0.3, 0.02, "the outline reaches half a stroke width past the centre line");
      assert(detectSketchProfiles(sketchWith([boldText])).length === 1, "and bounds a region");
    }
  },
  {
    name: "Sketch text drag: the anchor handle and the body move the text as one object (it stays text), and a Fixed text refuses",
    run: () => {
      const entity = textOf("PS3D", { position: [5, 5] });
      const sketch = sketchWith([entity]);
      const handles = grabHandlesOf(entity);
      equal(handles.length, 1, "one handle: the anchor");
      equal(handles[0]!.label, "Text anchor", "named for the person");
      const byHandle = dragSketchHandle(sketch, entity.id, handles[0]!.handle, [5, 5], [20, -3]);
      assert(byHandle.ok, "dragging the anchor works");
      if (byHandle.ok) {
        const moved = byHandle.entities.find(isSketchTextEntity)!;
        equal(`${moved.position[0]},${moved.position[1]}`, "20,-3", "the anchor follows the pointer");
        equal(moved.text, "PS3D", "the string is untouched");
      }
      const byBody = dragSketchHandle(sketch, entity.id, { kind: "body" }, [6, 6], [16, 6]);
      assert(byBody.ok && byBody.entities.find(isSketchTextEntity)!.position[0] === 15, "dragging the letters moves the anchor by the pointer's travel");
      const fixed = must(run(projectWith([entity]), { kind: "add-sketch-constraint", constraint: { id: "constraint:fix-text", kind: "fixed", entityIds: [entity.id] } })).project;
      assert(!dragSketchHandle(fixed.sketch, entity.id, handles[0]!.handle, [5, 5], [20, -3]).ok, "a Fixed text does not move");
    }
  },
  {
    name: "Sketch text over MCP: the sketch recipes name the text entity and its fields, and a text previews, applies and is refused field by field like any other entity",
    run: async () => {
      const recipe = PS3D_AI_COMMAND_RECIPES.find((candidate) => candidate.id === "ai-command:sketch-geometry")!;
      assert(recipe.intent.includes("kind \"text\"") && recipe.intent.includes("heightMm") && recipe.intent.includes("boldMm"), "the recipe lists the text fields");
      assert(recipe.phrases.includes("sketch text"), "and can be found by 'sketch text'");
      assert(PS3D_AI_COMMAND_RECIPES.find((candidate) => candidate.id === "ai-command:sketch-edit-batch")!.intent.includes("spline, text"), "the batch recipe lists text among its kinds");
      const guide = await handleWorkbenchMcpTool("ps3d_guide", {});
      const guideAcknowledgement = { manifestSha256: guide.structuredContent["manifestSha256"], understood: true };
      const project = createWorkbenchProject("project:mcp-text");
      const operation = { operationId: "operation:mcp-text", expectedRevision: project.revision, kind: "add-sketch-entity", entity: textOf("MCP", { id: "entity:mcp-text" }) };
      const preview = await handleWorkbenchMcpTool("ps3d_preview_operation", { project, operation, guideAcknowledgement });
      assert(preview.isError !== true, `a text previews: ${preview.content[0]?.text ?? ""}`);
      const refused = await handleWorkbenchMcpTool("ps3d_preview_operation", { project, operation: { ...operation, entity: { ...operation.entity, font: "serif" } }, guideAcknowledgement });
      assert(refused.isError === true && /font/u.test(refused.content[0]?.text ?? ""), "a bad font is refused and named");
    }
  },
  {
    name: "Sketch text with the other tools: Fit sees it, a distance to it is refused in words, and a text is one name in the lists",
    run: () => {
      const entity = textOf("PS3D", { position: [100, 50] });
      const line: SketchEntity = { id: "entity:l", kind: "line", start: [0, 0], end: [10, 0], construction: false };
      const bounds = sketchBounds([entity, line]);
      near(bounds.max[0], layoutText(entity).extents!.max[0], 1e-9, "the sketch bounds (Fit) include the letters");
      assert(bounds.max[0] > 125, "far right of the anchor");
      near(bounds.max[1], 60, 1e-9, "and their height");
      const pair = resolveDimensionPair(sketchWith([entity, line]), { entityId: entity.id }, { entityId: line.id });
      assert(pair.status === "none" && /height/u.test(pair.message), "a distance to a text is refused and the message names the height dimension");
    }
  },
  {
    name: "Sketch text copy and blocks: copy and paste keep a text as text (new id, shifted), a block turns and scales it, a patterned copy is still text",
    run: () => {
      const entity = textOf("PS3D", { font: "stroke", boldMm: 0.2, letterSpacing: 0.1, position: [3, 4] });
      const sketch = sketchWith([entity]);
      const copied = must(copySketchSelection(sketch, [entity.id]));
      const reread = must(parseClipboard(serializeClipboard(copied)));
      equal(JSON.stringify(reread.entities[0]), JSON.stringify(entity), "the clipboard text form holds the text exactly");
      const pasted = must(pasteSketchClipboard({ sketch, newId: nextId }, reread, { offsetMm: [10, 0] }));
      const copy = pasted.addEntities[0] as SketchTextEntity;
      assert(isSketchTextEntity(copy) && copy.id !== entity.id && copy.text === "PS3D" && copy.position[0] === 13 && copy.boldMm === 0.2, "pasted: a text with its own id, moved, settings kept");
      const bad = parseClipboard(serializeClipboard(copied).replace("PS3D", "x".repeat(300)));
      assert(!bad.ok, "a clipboard text that breaks the limits is refused when read");
      const block = must(makeSketchBlock("Label", [entity], []));
      const inserted = must(insertSketchBlock(block, [0, 0], { rotationDeg: 90, scale: 2 }, { entity: () => nextId("entity"), constraint: () => nextId("constraint") }));
      const placed = inserted.entities[0] as SketchTextEntity;
      assert(isSketchTextEntity(placed) && Math.abs(placed.heightMm - 20) < 1e-9 && Math.abs(placed.rotationDeg - 90) < 1e-9, "a block insert turns the text and doubles its height");
    }
  },
  {
    name: "Sketch text Move, Rotate and Scale: a move and a turn keep the text, a uniform scale changes its height (and bold offset), a stretch is refused and a size outside the limits is refused with the numbers",
    run: () => {
      const entity = textOf("PS3D", { font: "stroke", boldMm: 0.5, position: [10, 0] });
      const sketch = sketchWith([entity]);
      const context = { sketch, newId: nextId };
      const moved = must(transformEntities(context, [entity.id], { kind: "move", dxMm: 5, dyMm: 2 }, false));
      equal(JSON.stringify((moved.updateEntities[0] as SketchTextEntity).position), "[15,2]", "moved");
      const turned = must(transformEntities(context, [entity.id], { kind: "rotate", angleDeg: 90, center: [0, 0] }, false));
      const turnedText = turned.updateEntities[0] as SketchTextEntity;
      near(turnedText.rotationDeg, 90, 1e-9, "turned by the angle");
      near(turnedText.position[1], 10, 1e-9, "about the centre");
      const scaled = must(transformEntities(context, [entity.id], { kind: "scale", factor: 0.5, center: [0, 0] }, false));
      const small = scaled.updateEntities[0] as SketchTextEntity;
      near(small.heightMm, 5, 1e-9, "a uniform scale scales the height");
      near(small.boldMm ?? 0, 0.25, 1e-9, "and the bold offset");
      near(small.position[0], 5, 1e-9, "and the anchor");
      const applied = must(run(projectWith([entity]), { kind: "apply-sketch-edit", ...scaled }));
      assert(applied.project.sketch.entities.every(isSketchTextEntity), "the scaled sketch still holds the text and validates");
      const stretched = transformEntities(context, [entity.id], { kind: "scale", factor: 2, factorY: 1, center: [0, 0] }, false);
      assert(!stretched.ok && /Explode/u.test(stretched.diagnostics[0]!.message), "a stretch is refused and the way round is named");
      const big = textOf("PS3D", { id: "entity:big", heightMm: 20 });
      const huge = transformEntities({ sketch: sketchWith([big]), newId: nextId }, [big.id], { kind: "scale", factor: 100, center: [0, 0] }, false);
      assert(!huge.ok && /2000/u.test(huge.diagnostics[0]!.message), "a text scaled beyond 1000 mm is refused with the size it would get");
    }
  },
  {
    name: "Sketch text with the edit tools: none of Offset, Trim, Extend, Break, Split, Jog, Delete Curve, Pattern or Make Path throws on a sketch that holds text, and each answers in words or works",
    run: () => {
      const entity = textOf("PS3D", { position: [0, 0] });
      const line: SketchEntity = { id: "entity:cut", kind: "line", start: [-5, 5], end: [60, 5], construction: false };
      const sketch = sketchWith([entity, line]);
      const context = { sketch, newId: nextId };
      const answers: readonly [string, () => { readonly ok: boolean }][] = [
        ["offset text", () => offsetEntities(context, [entity.id], 2)],
        ["offset line", () => offsetEntities(context, [line.id], 2)],
        ["trim text", () => trimAt(context, entity.id, [2, 2])],
        ["trim the line across text", () => trimAt(context, line.id, [30, 5])],
        ["extend text", () => extendAt(context, entity.id, [2, 2])],
        ["power trim", () => powerTrim(context, [[-2, 5], [30, 5]])],
        ["break at crossings", () => breakAtCrossings(context, [])],
        ["break at intersections", () => breakAtIntersections(context)],
        ["split text", () => splitAt(context, entity.id, [2, 2])],
        ["jog text", () => jogLine(context, entity.id, [2, 2], { offsetMm: 2, widthMm: 2 } as never)],
        ["delete curve text", () => deleteCurveHeal(context, entity.id)],
        ["pattern text", () => planPattern(context, [entity.id], { kind: "rectangular", countX: 3, countY: 1, dxMm: 50, dyMm: 0, angleDeg: 0, extent: false } as never)],
        ["make path text", () => makePath(sketch, [entity.id])]
      ];
      for (const [name, act] of answers) {
        let outcome: { readonly ok: boolean } | undefined;
        try { outcome = act(); } catch (error) { throw new Error(`${name} threw: ${error instanceof Error ? error.message : String(error)}`); }
        assert(typeof outcome.ok === "boolean", `${name} answers`);
      }
      // The text was not touched by tools that were not about it: the line trimmed across the text leaves the text alone.
      const trimmed = trimAt(context, line.id, [30, 5]);
      if (trimmed.ok) assert(!trimmed.value.updateEntities.some((candidate) => candidate.id === entity.id) && !trimmed.value.removeEntityIds.includes(entity.id), "trimming a line across the text does not touch the text");
      const patterned = planPattern(context, [entity.id], { kind: "rectangular", countX: 3, countY: 1, dxMm: 50, dyMm: 0, angleDeg: 0, extent: false } as never);
      assert(patterned.ok, "a pattern of the text plans");
      if (patterned.ok) {
        const applied = must(run(projectWith([entity]), { kind: "apply-sketch-edit", ...patterned.value })).project;
        const texts = applied.sketch.entities.filter(isSketchTextEntity);
        equal(texts.length, 3, "the associative pattern makes two more texts, still editable");
        equal(texts.map((text) => text.position[0]).join(), "0,50,100", "spaced by the pattern distance");
        must(validateWorkbenchProject(JSON.parse(JSON.stringify(applied)) as unknown));
      }
    }
  },
  {
    name: "Sketch text in the timeline: the text sketch is finished and extruded through the real operations, replays, and survives a save and a load",
    run: async () => {
      let project = must(run(createWorkbenchProject("project:text-timeline"), { kind: "new-design-sketch", plane: "datum:xy" })).project;
      project = must(run(project, { kind: "add-sketch-entity", entity: textOf("PS3D", { id: "entity:label", position: [2, 2] }) })).project;
      project = must(run(project, { kind: "commit-design-sketch", featureId: "feature:text-sketch", name: "Label" })).project;
      const sketchFeature = designOf(project).features[0] as DesignSketchFeature;
      const profiles = detectSketchProfiles(sketchFeature.sketch);
      const top = profiles.filter((profile) => !profiles.some((other) => (other.holes ?? []).some((hole) => hole.id === profile.id)));
      const feature: DesignSolidFeature = { id: "feature:text-extrude", name: "Extrude label", kind: "extrude", suppressed: false, sketchFeatureId: sketchFeature.id, profileIds: top.map((profile) => profile.ref ?? profile.id), valueMm: 3, bodyId: "general-body:label" };
      const built = await rebuildSolidFeature(feature, sketchFeature);
      assert(built.ok, `the label extrudes: ${built.ok ? "" : built.message}`);
      if (!built.ok) return;
      project = must(run(project, { kind: "add-design-solid", feature, body: built.body })).project;
      const body = project.part.generalBodies!.find((candidate) => candidate.id === "general-body:label")!;
      const expected = textInkAreaMm2(textOf("PS3D")) * 3;
      near(solidMetrics(body.positionsMm, body.indices).volumeMm3, expected, expected * 0.005, "the body is the text's ink area times 3 mm");
      const reloaded = must(validateWorkbenchProject(JSON.parse(JSON.stringify(project)) as unknown));
      assert((designOf(reloaded).features[0] as DesignSketchFeature).sketch.entities.some(isSketchTextEntity), "the finished sketch still holds the text itself after a load");
      const results = await replayAllBodies(reloaded);
      const replayedProject = must(run(reloaded, { kind: "regenerate-design", results }));
      const again = replayedProject.project.part.generalBodies!.find((candidate) => candidate.id === "general-body:label")!;
      near(solidMetrics(again.positionsMm, again.indices).volumeMm3, expected, expected * 0.005, "the replayed label has the same volume");
      assert(designOf(replayedProject.project).features.every((step) => step.health === undefined), "no step is flagged after the replay");
    }
  }
];
