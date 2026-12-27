import {
  GDT_CHARACTERISTICS,
  characteristicCategory,
  characteristicRule,
  characteristicSymbol,
  datumTargetLabel,
  diameterSymbol,
  formatToleranceValue,
  frameCompartments,
  frameRows,
  frameWidthMm,
  modifierLetter,
  sphericalDiameterSymbol,
  surfaceTextureStrokes,
  validateFeatureControlFrame,
  validateGdtScheme,
  weldSymbolStrokes,
  weldSymbolText,
  type DatumFeature,
  type DatumReference,
  type FeatureControlFrame,
  type GdtCharacteristic,
  type GdtProblemCode
} from "../packages/workbench-drawing/src/gdt.js";
import {
  datumFeaturePrimitives,
  datumTargetPrimitives,
  featureControlFramePrimitives,
  surfaceTexturePrimitives,
  weldSymbolPrimitives
} from "../packages/workbench-drawing/src/annotations.js";
import type { SheetPrimitive } from "../packages/workbench-drawing/src/sheet-geometry.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/**
 * The geometric characteristic set, checked two ways: every characteristic draws its own symbol and reads back as a frame,
 * and every rule about which datums, modifiers and zones a characteristic may carry refuses what it must refuse.
 */

const DATUMS: readonly DatumFeature[] = [
  { label: "A", featureId: "face:bottom", description: "the bottom face", featureOfSize: false },
  { label: "B", featureId: "hole:centre", description: "the 12 mm centre bore", featureOfSize: true },
  { label: "C", featureId: "face:left", description: "the left face", featureOfSize: false }
];

function frameFor(characteristic: GdtCharacteristic, overrides: Partial<FeatureControlFrame> = {}): FeatureControlFrame {
  const rule = characteristicRule(characteristic);
  const references: DatumReference[] = [];
  for (let index = 0; index < rule.minDatums; index += 1) references.push({ label: ["A", "B", "C"][index] ?? "D" });
  return {
    id: `frame:${characteristic}`,
    characteristic,
    toleranceMm: 0.2,
    zone: "linear",
    datumReferences: references,
    featureId: "face:top",
    ...overrides
  };
}

function codesOf(problems: readonly { readonly code: GdtProblemCode }[]): readonly GdtProblemCode[] {
  return problems.map((problem) => problem.code);
}

function strokeSignature(strokes: readonly { readonly kind: string }[]): string {
  return JSON.stringify(strokes);
}

function textsOf(primitives: readonly SheetPrimitive[]): readonly string[] {
  return primitives.filter((primitive): primitive is Extract<SheetPrimitive, { kind: "text" }> => primitive.kind === "text").map((primitive) => primitive.text);
}

export const drawingGdtTests: readonly TestCase[] = [
  {
    name: "all fourteen geometric characteristics have their own symbol and a rule that says which datums they take",
    run: () => {
      equal(GDT_CHARACTERISTICS.length, 14, "ISO 1101 and ASME Y14.5 share fourteen geometric characteristics");
      const signatures = new Map<string, GdtCharacteristic>();
      const categories = new Set<string>();
      for (const characteristic of GDT_CHARACTERISTICS) {
        const strokes = characteristicSymbol(characteristic);
        assert(strokes.length > 0, `${characteristic} must draw a symbol`);
        const signature = strokeSignature(strokes);
        const clash = signatures.get(signature);
        assert(clash === undefined, `${characteristic} and ${clash ?? ""} must not draw the same symbol`);
        signatures.set(signature, characteristic);
        const rule = characteristicRule(characteristic);
        assert(rule.minDatums <= rule.maxDatums, `${characteristic} cannot need more datums than it accepts`);
        assert(rule.label.length > 0, `${characteristic} needs a plain-English name for its messages`);
        categories.add(characteristicCategory(characteristic));
      }
      equal(categories.size, 5, "the characteristics fall into form, profile, orientation, location and runout");
    }
  },
  {
    name: "every characteristic renders in a feature control frame with its symbol, its tolerance and its datums",
    run: () => {
      for (const characteristic of GDT_CHARACTERISTICS) {
        const frame = frameFor(characteristic, { toleranceMm: 0.15 });
        const problems = validateFeatureControlFrame(frame, "iso", DATUMS);
        equal(problems.filter((problem) => problem.severity === "error").length, 0, `${characteristic} with the datums its rule asks for must be accepted: ${problems.map((problem) => problem.message).join("; ")}`);
        const compartments = frameCompartments(frame);
        const rule = characteristicRule(characteristic);
        equal(compartments.length, 2 + rule.minDatums, `${characteristic} draws a symbol box, a tolerance box and one box per datum`);
        const symbolCompartment = compartments[0];
        assert(symbolCompartment !== undefined && symbolCompartment.leadingSymbols.length > 0, `${characteristic} draws its symbol in the first compartment`);
        const tolerance = compartments[1];
        assert(tolerance !== undefined && tolerance.text === "0.15", `${characteristic} prints its tolerance value`);
        const primitives = featureControlFramePrimitives(frame, { atMm: [10, 10], heightMm: 7, leaderToMm: [40, 30] });
        assert(textsOf(primitives).includes("0.15"), `${characteristic} prints 0.15 on the sheet`);
        assert(primitives.some((primitive) => primitive.kind === "polyline" || primitive.kind === "circle" || primitive.kind === "arc"), `${characteristic} draws strokes for its symbol`);
        assert(frameWidthMm(frame, 7) > 7 * (1 + rule.minDatums), `${characteristic} is wide enough for its compartments`);
      }
    }
  },
  {
    name: "form characteristics refuse a datum reference and say why",
    run: () => {
      for (const characteristic of GDT_CHARACTERISTICS) {
        const rule = characteristicRule(characteristic);
        if (rule.maxDatums !== 0) continue;
        const problems = validateFeatureControlFrame(frameFor(characteristic, { datumReferences: [{ label: "A" }] }), "iso", DATUMS);
        assert(codesOf(problems).includes("DATUM_NOT_ALLOWED"), `${characteristic} must refuse a datum reference`);
        const message = problems.find((problem) => problem.code === "DATUM_NOT_ALLOWED")?.message ?? "";
        assert(message.includes("form characteristic"), "the refusal says the characteristic controls the feature against itself");
        assert(message.includes("1"), "the refusal counts the datums the frame actually has");
      }
      equal(codesOf(validateFeatureControlFrame(frameFor("flatness"), "iso", DATUMS)).length, 0, "flatness with no datum is correct");
    }
  },
  {
    name: "orientation, location and runout characteristics refuse a frame with no datum",
    run: () => {
      for (const characteristic of GDT_CHARACTERISTICS) {
        const rule = characteristicRule(characteristic);
        if (rule.minDatums === 0) continue;
        const problems = validateFeatureControlFrame(frameFor(characteristic, { datumReferences: [] }), "iso", DATUMS);
        assert(codesOf(problems).includes("DATUM_REQUIRED"), `${characteristic} must ask for the datum it is measured against`);
      }
    }
  },
  {
    name: "a runout takes at most two datums, refuses a third, and refuses a datum boundary",
    run: () => {
      for (const characteristic of ["circular-runout", "total-runout"] as const) {
        equal(characteristicRule(characteristic).maxDatums, 2, "runout is taken about an axis established by at most two datums");
        const tooMany = validateFeatureControlFrame(frameFor(characteristic, { datumReferences: [{ label: "A" }, { label: "B" }, { label: "C" }] }), "iso", DATUMS);
        assert(codesOf(tooMany).includes("TOO_MANY_DATUMS"), `${characteristic} must refuse a third datum`);
        const boundary = validateFeatureControlFrame(frameFor(characteristic, { datumReferences: [{ label: "B", boundary: "mmb" }] }), "iso", DATUMS);
        assert(codesOf(boundary).includes("DATUM_BOUNDARY_NOT_ALLOWED"), `${characteristic} is measured about the actual axis, so it takes no datum boundary`);
        const material = validateFeatureControlFrame(frameFor(characteristic, { materialCondition: "mmc" }), "iso", DATUMS);
        assert(codesOf(material).includes("MATERIAL_CONDITION_NOT_ALLOWED"), `${characteristic} is measured regardless of feature size`);
      }
    }
  },
  {
    name: "a characteristic refuses the zone shape, material condition and projected zone it cannot carry",
    run: () => {
      assert(codesOf(validateFeatureControlFrame(frameFor("circularity", { zone: "diametral" }), "iso", DATUMS)).includes("ZONE_NOT_ALLOWED"), "circularity has no cylindrical zone, so no diameter symbol");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { zone: "diametral" }), "iso", DATUMS)).length === 0, "position does carry a diametral zone");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { zone: "spherical" }), "iso", DATUMS)).length === 0, "position carries a spherical zone for a ball centre");
      assert(codesOf(validateFeatureControlFrame(frameFor("parallelism", { zone: "spherical" }), "iso", DATUMS)).includes("ZONE_NOT_ALLOWED"), "parallelism has no spherical zone");
      assert(codesOf(validateFeatureControlFrame(frameFor("flatness", { materialCondition: "mmc" }), "iso", DATUMS)).includes("MATERIAL_CONDITION_NOT_ALLOWED"), "flatness applies to a surface, which has no material condition");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { materialCondition: "mmc" }), "iso", DATUMS)).length === 0, "position at MMC is the common case");
      assert(codesOf(validateFeatureControlFrame(frameFor("flatness", { projectedZoneMm: 20 }), "iso", DATUMS)).includes("PROJECTED_ZONE_NOT_ALLOWED"), "a projected zone is projected out of a hole, so flatness cannot carry one");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { projectedZoneMm: 20 }), "iso", DATUMS)).length === 0, "position carries a projected zone for a threaded hole");
      assert(codesOf(validateFeatureControlFrame(frameFor("perpendicularity", { projectedZoneMm: 20 }), "iso", DATUMS)).length === 0, "perpendicularity carries a projected zone too");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { projectedZoneMm: 0 }), "iso", DATUMS)).includes("PROJECTED_ZONE_NOT_ALLOWED"), "a projected zone of zero height projects nothing");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { toleranceMm: 0 }), "iso", DATUMS)).includes("TOLERANCE_INVALID"), "a zone must be wider than zero");
      assert(codesOf(validateFeatureControlFrame(frameFor("flatness", { modifiers: ["tangent-plane"] }), "iso", DATUMS)).includes("MODIFIER_NOT_ALLOWED"), "a tangent plane applies to an orientation control");
      assert(codesOf(validateFeatureControlFrame(frameFor("parallelism", { modifiers: ["tangent-plane"] }), "iso", DATUMS)).length === 0, "parallelism does take a tangent plane");
    }
  },
  {
    name: "datum references are checked letter by letter against the drawing",
    run: () => {
      for (const letter of ["I", "O", "Q"]) {
        assert(codesOf(validateFeatureControlFrame(frameFor("position", { datumReferences: [{ label: letter }] }), "iso", DATUMS)).includes("DATUM_LABEL_INVALID"), `${letter} is not used as a datum letter because it reads as a digit`);
      }
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { datumReferences: [{ label: "A" }, { label: "A" }] }), "iso", DATUMS)).includes("DATUM_REPEATED"), "a reference frame uses each datum once");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { datumReferences: [{ label: "Z" }] }), "iso", DATUMS)).includes("DATUM_UNDECLARED"), "a datum the drawing never identifies is reported");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { datumReferences: [{ label: "A", boundary: "mmb" }] }), "iso", DATUMS)).includes("DATUM_NOT_A_FEATURE_OF_SIZE"), "a plane has no size, so it cannot be referenced at a boundary");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { datumReferences: [{ label: "B", boundary: "mmb" }] }), "iso", DATUMS)).length === 0, "a bore is a feature of size and can be referenced at MMB");
      assert(codesOf(validateFeatureControlFrame(frameFor("position", { datumReferences: [{ label: "A-C" }] }), "iso", DATUMS)).length === 0, "two datums can establish one common reference");
    }
  },
  {
    name: "a composite frame refines its upper tier and is refused when it does not",
    run: () => {
      const good = frameFor("position", {
        toleranceMm: 0.8,
        zone: "diametral",
        datumReferences: [{ label: "A" }, { label: "B" }, { label: "C" }],
        lowerSegment: { toleranceMm: 0.2, zone: "diametral", datumReferences: [{ label: "A" }] }
      });
      equal(codesOf(validateFeatureControlFrame(good, "asme", DATUMS)).length, 0, "a tighter lower tier on the primary datum is the standard composite position control");
      equal(frameRows(good).length, 2, "a composite frame draws two tiers");
      const looser = { ...good, lowerSegment: { toleranceMm: 1.2, zone: "diametral" as const, datumReferences: [{ label: "A" }] } };
      assert(codesOf(validateFeatureControlFrame(looser, "asme", DATUMS)).includes("COMPOSITE_TIER_INVALID"), "a lower tier that is looser than the upper refines nothing");
      const reordered = { ...good, lowerSegment: { toleranceMm: 0.2, zone: "diametral" as const, datumReferences: [{ label: "B" }] } };
      assert(codesOf(validateFeatureControlFrame(reordered, "asme", DATUMS)).includes("COMPOSITE_TIER_INVALID"), "a lower tier repeats the upper tier's datums in order");
      const extra = { ...good, datumReferences: [{ label: "A" }], lowerSegment: { toleranceMm: 0.2, zone: "diametral" as const, datumReferences: [{ label: "A" }, { label: "B" }] } };
      assert(codesOf(validateFeatureControlFrame(extra, "asme", DATUMS)).includes("COMPOSITE_TIER_INVALID"), "a lower tier cannot add a datum the upper tier does not have");
      const notComposite = frameFor("flatness", { lowerSegment: { toleranceMm: 0.05, zone: "linear", datumReferences: [] } });
      assert(codesOf(validateFeatureControlFrame(notComposite, "asme", DATUMS)).includes("COMPOSITE_TIER_INVALID"), "only position and profile are written as two tiers");
      const primitives = featureControlFramePrimitives(good, { atMm: [0, 0], heightMm: 8 });
      const texts = textsOf(primitives);
      assert(texts.includes("0.8") && texts.includes("0.2"), "both tiers print their tolerance");
      assert(primitives.filter((primitive) => primitive.kind === "polyline").length > 6, "both tiers are boxed and divided");
    }
  },
  {
    name: "the drafting standard changes which characteristics are still current",
    run: () => {
      for (const characteristic of ["concentricity", "symmetry"] as const) {
        const asme = validateFeatureControlFrame(frameFor(characteristic), "asme", DATUMS);
        const withdrawn = asme.find((problem) => problem.code === "WITHDRAWN_CHARACTERISTIC");
        assert(withdrawn !== undefined, `${characteristic} was withdrawn by ASME Y14.5-2018`);
        equal(withdrawn.severity, "warning", "a withdrawn characteristic is still drawable, so it is a warning and not an error");
        assert(withdrawn.recovery.includes("position"), "the warning names what to use instead");
        equal(codesOf(validateFeatureControlFrame(frameFor(characteristic), "iso", DATUMS)).length, 0, `${characteristic} is current in ISO 1101`);
      }
    }
  },
  {
    name: "a whole GD&T scheme is checked, datum features and targets included",
    run: () => {
      const problems = validateGdtScheme(
        [frameFor("position", { zone: "diametral", datumReferences: [{ label: "A" }, { label: "B" }] })],
        DATUMS,
        [
          { datumLabel: "A", index: 1, form: "point", atMm: [0, 0] },
          { datumLabel: "A", index: 2, form: "circular-area", sizeMm: 10, atMm: [20, 0] },
          { datumLabel: "A", index: 3, form: "rectangular-area", sizeMm: [10, 20], atMm: [40, 0] }
        ],
        "asme"
      );
      equal(problems.length, 0, `a correct scheme reports nothing: ${problems.map((problem) => problem.message).join("; ")}`);
      const bad = validateGdtScheme([], [...DATUMS, { label: "A", featureId: "face:other", description: "another face", featureOfSize: false }], [{ datumLabel: "D", index: 0, form: "point", atMm: [0, 0] }], "asme");
      assert(codesOf(bad).includes("DATUM_REPEATED"), "the same datum letter cannot sit on two features");
      assert(codesOf(bad).includes("DATUM_UNDECLARED"), "a target on a datum nobody declared is reported");
      assert(codesOf(bad).includes("DATUM_LABEL_INVALID"), "targets are numbered from 1");
      equal(datumTargetLabel({ datumLabel: "A", index: 2, form: "point", atMm: [0, 0] }), "A2", "a datum target reads as its letter and number");
    }
  },
  {
    name: "datum features, datum targets, surface finish and weld symbols all draw",
    run: () => {
      for (const direction of ["up", "down", "left", "right"] as const) {
        const primitives = datumFeaturePrimitives("A", [20, 10], direction);
        assert(textsOf(primitives).includes("A"), `a datum symbol pointing ${direction} prints its letter`);
        assert(primitives.some((primitive) => primitive.kind === "filled"), `a datum symbol pointing ${direction} sits on a filled triangle`);
      }
      for (const form of ["point", "line", "circular-area", "rectangular-area"] as const) {
        const target = form === "circular-area"
          ? { datumLabel: "A", index: 1, form, sizeMm: 8, atMm: [0, 0] as const }
          : form === "rectangular-area"
            ? { datumLabel: "A", index: 1, form, sizeMm: [8, 12] as const, atMm: [0, 0] as const }
            : { datumLabel: "A", index: 1, form, atMm: [0, 0] as const };
        const primitives = datumTargetPrimitives(target);
        assert(textsOf(primitives).includes("A1"), `a ${form} target prints its label`);
        assert(primitives.length > 1, `a ${form} target draws its own shape`);
      }
      const texture = surfaceTexturePrimitives({ requirement: "material-removed", roughnessRaUm: 1.6, productionMethod: "GROUND", lay: "=" }, [0, 0]);
      assert(textsOf(texture).some((text) => text.includes("1.6")), "a surface texture symbol prints the roughness it calls for");
      assert(textsOf(texture).includes("GROUND"), "it prints the production method on its extension");
      assert(surfaceTextureStrokes({ requirement: "material-not-removed" }).length > surfaceTextureStrokes({ requirement: "any" }).length, "the circle that forbids removing material is an extra stroke");
      const weld = weldSymbolPrimitives({ kind: "fillet", side: "both-sides", sizeMm: 6, intermittent: { lengthMm: 40, pitchMm: 80, staggered: false }, allAround: true, fieldWeld: true, tailNote: "GMAW" }, [10, 10], [30, 25]);
      assert(textsOf(weld).includes("6"), "a weld symbol prints its leg size");
      assert(textsOf(weld).includes("40-80"), "an intermittent weld prints its length and pitch");
      assert(textsOf(weld).includes("GMAW"), "the process note goes in the tail");
      assert(weld.some((primitive) => primitive.kind === "circle"), "an all-around weld is marked with a circle at the elbow");
      assert(weld.some((primitive) => primitive.kind === "filled"), "a field weld is marked with a filled flag");
      equal(textsOf(weld).filter((text) => text === "6").length, 2, "a weld on both sides draws its glyph and size above and below the reference line");
      const kinds = ["fillet", "square-groove", "v-groove", "bevel-groove", "u-groove", "j-groove", "plug", "spot", "seam", "edge", "surfacing"] as const;
      const seen = new Set<string>();
      for (const kind of kinds) {
        const strokes = weldSymbolStrokes(kind);
        assert(strokes.length > 0, `${kind} draws a symbol`);
        const signature = strokeSignature(strokes);
        assert(!seen.has(signature), `${kind} must not draw the same symbol as another weld`);
        seen.add(signature);
      }
      const text = weldSymbolText({ kind: "fillet", side: "arrow-side", sizeMm: 6, intermittent: { lengthMm: 40, pitchMm: 80, staggered: true } });
      equal(text.before, "6", "the leg size is written before the symbol");
      equal(text.after, "40-80 Z", "the length, the pitch and the stagger are written after it");
    }
  },
  {
    name: "tolerance values and modifier letters print the way a drawing prints them",
    run: () => {
      equal(formatToleranceValue(0.2), "0.2", "a tolerance keeps the digits it was given");
      equal(formatToleranceValue(0.25), "0.25", "two decimals stay");
      equal(formatToleranceValue(1), "1", "a whole number prints without a decimal point");
      equal(formatToleranceValue(0.0125), "0.0125", "four decimals are kept where the value needs them");
      equal(formatToleranceValue(0.1 + 0.2), "0.3", "a value that cannot be held exactly in binary still prints as the number meant");
      equal(modifierLetter("mmc"), "M", "maximum material condition is circled M");
      equal(modifierLetter("lmc"), "L", "least material condition is circled L");
      equal(modifierLetter("mmb"), "M", "maximum material boundary is circled M as well");
      equal(modifierLetter("projected"), "P", "a projected zone is circled P");
      equal(modifierLetter("free-state"), "F", "free state is circled F");
      equal(modifierLetter("tangent-plane"), "T", "a tangent plane is circled T");
      equal(modifierLetter("statistical"), "ST", "a statistical tolerance is marked ST");
      equal(modifierLetter("all-around"), undefined, "all round is a circle on the leader, not a letter");
      assert(diameterSymbol().length > 0, "the diameter symbol is drawn, not set in a font");
      equal(sphericalDiameterSymbol().length, diameterSymbol().length, "a spherical diameter is the diameter symbol; the S beside it is a letter, so it is written as text");
      const spherical = frameCompartments(frameFor("position", { zone: "spherical", toleranceMm: 0.4 }))[1];
      assert(spherical !== undefined && spherical.text.startsWith("S"), "a spherical zone prints the S before its value");
      const frame = frameFor("position", { zone: "diametral", materialCondition: "mmc", projectedZoneMm: 25, datumReferences: [{ label: "B", boundary: "mmb" }] });
      const compartments = frameCompartments(frame);
      const tolerance = compartments[1];
      assert(tolerance !== undefined, "the frame has a tolerance compartment");
      assert(tolerance.leadingSymbols.length > 0, "a diametral zone leads with the diameter symbol");
      assert(tolerance.circledLetters.includes("M"), "the material condition is circled after the tolerance");
      assert(tolerance.circledLetters.includes("P"), "the projected zone is circled after it");
      assert(tolerance.text.includes("25"), "the projected zone prints its height");
      const datum = compartments[2];
      assert(datum !== undefined && datum.circledLetters.includes("M"), "the datum boundary is circled in the datum compartment");
      assert(frameWidthMm(frameFor("flatness"), 7) > 2 * 7, "a frame is at least as wide as its symbol box plus its tolerance box");
      assert(frameWidthMm(frame, 7) > frameWidthMm(frameFor("flatness"), 7), "a frame carrying a zone symbol, two modifiers and a datum is wider than a bare one");
    }
  }
];
