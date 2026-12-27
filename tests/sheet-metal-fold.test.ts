import {
  DEFAULT_K_FACTOR, sheetBendAllowanceMm, sheetBendDeductionMm, sheetOutsideSetbackMm
} from "../packages/workbench-geometry/src/sheet-metal.js";
import {
  foldChainOutsideDimensions, foldChainSection, refoldChain, unfoldChain, walkFoldChain, type FoldChain
} from "../packages/workbench-geometry/src/sheet-fold-chain.js";
import {
  SHEET_MATERIAL_RULES, bendTableOfMaterialRule, blankMassKg, editMaterialRule, materialDefaultsAt, materialRuleProblem,
  materialRuleWarnings, materialRulesCsv, parseMaterialRulesCsv
} from "../packages/workbench-geometry/src/sheet-material.js";
import { hemFlatDevelopment, hemHeightMm, hemMouthMm, hemSection, hemInnerRadiusMm, CLOSED_HEM_RADIUS_FACTOR } from "../packages/workbench-geometry/src/sheet-hem.js";
import { annotatedFlatDxf, annotatedFlatSvg, annotatedLayoutOfDevelopment, bendNoteText } from "../packages/workbench-geometry/src/flat-annotations.js";
import { lookupBendK } from "../packages/workbench-geometry/src/bend-table.js";
import { flatPatternOfPlate } from "../packages/workbench-geometry/src/flat-pattern.js";
import { sheetFrameOf, cornerReliefStopMm, effectiveReliefShape, reliefCorners, flangeReliefs } from "../packages/workbench-geometry/src/sheet-edge-flange.js";
import { tessellateExtrude } from "../packages/workbench-geometry/src/tessellate.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

type Point2 = readonly [number, number];

const rectanglePlate = (widthMm: number, heightMm: number, thicknessMm: number): { positionsMm: number[]; indices: number[] } => {
  const mesh = tessellateExtrude([[0, 0], [widthMm, 0], [widthMm, heightMm], [0, heightMm]], thicknessMm, "xy");
  return { positionsMm: Array.from(mesh.positionsMm), indices: Array.from(mesh.indices) };
};

/** The area of a closed loop, used to check that a relief really takes material out of a corner. */
function loopArea(loop: readonly Point2[]): number {
  let twice = 0;
  for (let index = 0; index < loop.length; index += 1) {
    const a = loop[index]!;
    const b = loop[(index + 1) % loop.length]!;
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(twice) / 2;
}

export const sheetMetalFoldTests: readonly TestCase[] = [
  {
    name: "Bend allowance, setback and deduction match the published air-bend formulas for several K-factors and angles",
    run: () => {
      const thickness = 2;
      for (const kFactor of [0.33, 0.4, 0.44, 0.5]) {
        for (const angleDeg of [30, 45, 60, 90, 120, 150]) {
          for (const radius of [1, 2, 4]) {
            const radians = angleDeg * Math.PI / 180;
            // BA = angle (rad) x (R + K x T); OSSB = tan(angle / 2) x (R + T); BD = 2 x OSSB - BA.
            const allowance = radians * (radius + kFactor * thickness);
            const setback = Math.tan(radians / 2) * (radius + thickness);
            near(sheetBendAllowanceMm(angleDeg, radius, thickness, kFactor), allowance, 1e-12, `allowance at K ${kFactor}, ${angleDeg} deg, R ${radius}`);
            near(sheetOutsideSetbackMm(angleDeg, radius, thickness), setback, 1e-12, `setback at ${angleDeg} deg, R ${radius}`);
            near(sheetBendDeductionMm(angleDeg, radius, thickness, kFactor), 2 * setback - allowance, 1e-12, `deduction at K ${kFactor}, ${angleDeg} deg, R ${radius}`);
          }
        }
      }
      // The classic worked case: 1 mm sheet, 1 mm inside radius, 90 degrees, K 0.44 develops to 2.26 mm of allowance.
      near(sheetBendAllowanceMm(90, 1, 1, 0.44), (Math.PI / 2) * 1.44, 1e-12, "the 90 degree allowance is a quarter turn of the neutral radius");
      near(sheetBendAllowanceMm(90, 1, 1, 0.44), 2.2619, 1e-4, "which comes to 2.2619 mm");
      // A 90 degree bend at R = T has a deduction of 2 x 2T - BA.
      near(sheetBendDeductionMm(90, 1, 1, 0.44), 4 - 2.2619, 1e-4, "and a deduction of 1.7381 mm");
    }
  },
  {
    name: "A K-factor of 0.5 puts the neutral fibre at the middle, so the allowance is the mean-radius arc",
    run: () => {
      for (const angleDeg of [45, 90, 135]) {
        const meanArc = (angleDeg * Math.PI / 180) * (3 + 1);
        near(sheetBendAllowanceMm(angleDeg, 3, 2, 0.5), meanArc, 1e-12, `K 0.5 at ${angleDeg} deg is the arc at R + T/2`);
      }
    }
  },
  {
    name: "A multi-bend part's flat length is the straight runs plus the bend allowances, and matches outside dimensions less deductions",
    run: () => {
      const chain: FoldChain = {
        thicknessMm: 2, firstLengthMm: 40,
        bends: [
          { angleDeg: 90, innerRadiusMm: 2, direction: "up", afterLengthMm: 30 },
          { angleDeg: 90, innerRadiusMm: 2, direction: "up", afterLengthMm: 25 },
          { angleDeg: 45, innerRadiusMm: 3, direction: "up", afterLengthMm: 20 }
        ]
      };
      const flat = unfoldChain(chain, 0.44);
      assert(flat.ok, `the chain unfolds: ${flat.ok ? "" : flat.message}`);
      if (!flat.ok) return;
      const runs = 40 + 30 + 25 + 20;
      const allowances = chain.bends.reduce((sum, bend) => sum + sheetBendAllowanceMm(bend.angleDeg, bend.innerRadiusMm, 2, 0.44), 0);
      near(flat.value.flatLengthMm, runs + allowances, 1e-9, "the blank is the runs plus the allowances");
      equal(flat.value.segmentsMm.length, 4, "four straight runs for three bends");
      equal(flat.value.bends.length, 3, "three bends on the blank");
      near(flat.value.bends[0]!.startMm, 40, 1e-9, "the first bend starts where the first run ends");
      near(flat.value.bends[1]!.startMm, 40 + flat.value.bends[0]!.allowanceMm + 30, 1e-9, "the second starts past the first bend and the run after it");
      // The press-brake identity, with the outside dimensions measured off the formed geometry rather than from any formula.
      const outside = foldChainOutsideDimensions(chain);
      assert(outside.ok, `the outside dimensions are measurable: ${outside.ok ? "" : outside.message}`);
      if (!outside.ok) return;
      equal(outside.value.length, 4, "one outside dimension per straight run");
      const deductions = chain.bends.reduce((sum, bend) => sum + sheetBendDeductionMm(bend.angleDeg, bend.innerRadiusMm, 2, 0.44), 0);
      const total = outside.value.reduce((sum, value) => sum + value, 0);
      near(total - deductions, flat.value.flatLengthMm, 1e-6, "flat length = sum of outside dimensions - sum of bend deductions");
    }
  },
  {
    name: "A chain whose bends turn opposite ways still satisfies the outside-dimension identity",
    run: () => {
      const chain: FoldChain = {
        thicknessMm: 1.5, firstLengthMm: 25,
        bends: [
          { angleDeg: 60, innerRadiusMm: 1.5, direction: "up", afterLengthMm: 18 },
          { angleDeg: 60, innerRadiusMm: 1.5, direction: "down", afterLengthMm: 22 }
        ]
      };
      const flat = unfoldChain(chain, 0.4);
      const outside = foldChainOutsideDimensions(chain);
      assert(flat.ok && outside.ok, "a Z-bend unfolds and measures");
      if (!flat.ok || !outside.ok) return;
      const deductions = chain.bends.reduce((sum, bend) => sum + sheetBendDeductionMm(bend.angleDeg, bend.innerRadiusMm, 1.5, 0.4), 0);
      near(outside.value.reduce((sum, value) => sum + value, 0) - deductions, flat.value.flatLengthMm, 1e-6, "the identity holds across a reversal");
      assert(outside.value.every((value) => value > 0), "every outside dimension is positive");
    }
  },
  {
    name: "Unfold then refold returns the original shape within tolerance",
    run: () => {
      const chain: FoldChain = {
        thicknessMm: 2.5, firstLengthMm: 60,
        bends: [
          { angleDeg: 90, innerRadiusMm: 2.5, direction: "up", afterLengthMm: 45 },
          { angleDeg: 120, innerRadiusMm: 4, direction: "down", afterLengthMm: 30 },
          { angleDeg: 35, innerRadiusMm: 2.5, direction: "up", afterLengthMm: 15 }
        ]
      };
      const flat = unfoldChain(chain, 0.44);
      assert(flat.ok, "the part unfolds");
      if (!flat.ok) return;
      const refolded = refoldChain(flat.value);
      assert(refolded.ok, `the blank refolds: ${refolded.ok ? "" : refolded.message}`);
      if (!refolded.ok) return;
      equal(refolded.value.bends.length, chain.bends.length, "the refolded part has the same number of bends");
      near(refolded.value.thicknessMm, chain.thicknessMm, 1e-12, "and the same thickness");
      refolded.value.bends.forEach((bend, index) => {
        const original = chain.bends[index]!;
        near(bend.angleDeg, original.angleDeg, 1e-12, `bend ${index + 1} keeps its angle`);
        near(bend.innerRadiusMm, original.innerRadiusMm, 1e-12, `bend ${index + 1} keeps its radius`);
        equal(bend.direction, original.direction, `bend ${index + 1} keeps its direction`);
        near(bend.afterLengthMm, original.afterLengthMm, 1e-9, `bend ${index + 1} keeps the run after it`);
      });
      // The formed sections of the two must be the same shape point for point, not merely the same numbers.
      const before = foldChainSection(chain);
      const after = foldChainSection(refolded.value);
      assert(before.ok && after.ok, "both sections build");
      if (!before.ok || !after.ok) return;
      equal(after.value.length, before.value.length, "the refolded section has the same points");
      let worst = 0;
      for (let index = 0; index < before.value.length; index += 1) {
        const a = before.value[index]!;
        const b = after.value[index]!;
        worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1]));
      }
      assert(worst < 1e-9, `every point of the refolded section is within 1e-9 mm of the original (worst ${worst})`);
    }
  },
  {
    name: "A refold that is given the wrong number of straight runs is refused with what it expected",
    run: () => {
      const flat = unfoldChain({ thicknessMm: 2, firstLengthMm: 30, bends: [{ angleDeg: 90, innerRadiusMm: 2, direction: "up", afterLengthMm: 20 }] }, 0.44);
      assert(flat.ok, "the chain unfolds");
      if (!flat.ok) return;
      const broken = refoldChain({ ...flat.value, segmentsMm: [30] });
      assert(!broken.ok && /needs 2 straight runs/u.test(broken.message), `the refold says what it needed: ${broken.ok ? "built" : broken.message}`);
    }
  },
  {
    name: "A formed chain's walk measures the neutral fibre as the blank's own length",
    run: () => {
      const chain: FoldChain = {
        thicknessMm: 3, firstLengthMm: 50,
        bends: [{ angleDeg: 90, innerRadiusMm: 3, direction: "up", afterLengthMm: 40 }, { angleDeg: 90, innerRadiusMm: 3, direction: "up", afterLengthMm: 50 }]
      };
      const flat = unfoldChain(chain, DEFAULT_K_FACTOR);
      assert(flat.ok, "the chain unfolds");
      if (!flat.ok) return;
      const walked = walkFoldChain(chain, flat.value.bends.map((bend) => bend.kFactor));
      assert(walked.ok, "and walks");
      if (!walked.ok) return;
      near(walked.value.neutralLengthMm, flat.value.flatLengthMm, 1e-9, "the formed neutral fibre is as long as the blank");
      equal(walked.value.runs.length, 3, "three straight runs on the formed part");
      // A U made of two 90 degree bends the same way brings the last run back parallel to the first, facing the other way.
      const first = walked.value.runs[0]!;
      const last = walked.value.runs[2]!;
      near(first.directionMm[0] * last.directionMm[0] + first.directionMm[1] * last.directionMm[1], -1, 1e-9, "the two ends of a U run opposite ways");
    }
  },
  {
    name: "A fold chain refuses a bad angle, radius or run, naming the bend and the limit",
    run: () => {
      const bad = unfoldChain({ thicknessMm: 2, firstLengthMm: 10, bends: [{ angleDeg: 200, innerRadiusMm: 2, direction: "up", afterLengthMm: 10 }] }, 0.44);
      assert(!bad.ok && /Bend 1: the angle must be above 0\u00b0 and at most 180\u00b0/u.test(bad.message), `the angle is named: ${bad.ok ? "built" : bad.message}`);
      const thin = unfoldChain({ thicknessMm: 0, firstLengthMm: 10, bends: [] }, 0.44);
      assert(!thin.ok && /thickness must be above 0 mm/u.test(thin.message), `the thickness is named: ${thin.ok ? "built" : thin.message}`);
      const negative = unfoldChain({ thicknessMm: 2, firstLengthMm: 10, bends: [{ angleDeg: 90, innerRadiusMm: -1, direction: "up", afterLengthMm: 10 }] }, 0.44);
      assert(!negative.ok && /Bend 1: the inner radius/u.test(negative.message), `the radius is named: ${negative.ok ? "built" : negative.message}`);
    }
  },
  {
    name: "Closed, open and teardrop hems develop and form as the three different shapes they are",
    run: () => {
      const thickness = 1.5;
      const closed = hemFlatDevelopment({ kind: "closed", thicknessMm: thickness, legLengthMm: 10 }, 40, 0.44);
      const open = hemFlatDevelopment({ kind: "open", thicknessMm: thickness, legLengthMm: 10, gapMm: 3 }, 40, 0.44);
      const teardrop = hemFlatDevelopment({ kind: "teardrop", thicknessMm: thickness, legLengthMm: 10, gapMm: 3, closeAngleDeg: 30 }, 40, 0.44);
      assert(closed.ok && open.ok && teardrop.ok, "all three hems develop");
      if (!closed.ok || !open.ok || !teardrop.ok) return;
      equal(closed.value.bends.length, 1, "a closed hem is one bend");
      equal(open.value.bends.length, 1, "an open hem is one bend");
      equal(teardrop.value.bends.length, 2, "a teardrop hem is two bends");
      near(hemInnerRadiusMm({ kind: "closed", thicknessMm: thickness, legLengthMm: 10 }), CLOSED_HEM_RADIUS_FACTOR * thickness, 1e-12, "a closed hem forms at a small fraction of the thickness");
      near(hemInnerRadiusMm({ kind: "open", thicknessMm: thickness, legLengthMm: 10, gapMm: 3 }), 1.5, 1e-12, "an open hem's radius is half its gap");
      // A wider gap needs more material round the fold, so the blank is longer.
      assert(open.value.flatLengthMm > closed.value.flatLengthMm, `an open hem's blank (${open.value.flatLengthMm.toFixed(2)}) is longer than a closed one's (${closed.value.flatLengthMm.toFixed(2)})`);
      assert(teardrop.value.flatLengthMm > open.value.flatLengthMm, "a teardrop's second bend adds more blank still");
      near(open.value.flatLengthMm, 40 + sheetBendAllowanceMm(180, 1.5, thickness, 0.44) + 10, 1e-9, "the open hem's blank is base + allowance + leg");
      near(hemHeightMm({ kind: "closed", thicknessMm: thickness, legLengthMm: 10 }), 2 * thickness, 1e-12, "a closed hem stands two thicknesses high");
      near(hemHeightMm({ kind: "open", thicknessMm: thickness, legLengthMm: 10, gapMm: 3 }), 2 * thickness + 3, 1e-12, "an open hem adds its gap");
      const openMouth = hemMouthMm({ kind: "open", thicknessMm: thickness, legLengthMm: 10, gapMm: 3 }, 40);
      const teardropMouth = hemMouthMm({ kind: "teardrop", thicknessMm: thickness, legLengthMm: 10, gapMm: 3, closeAngleDeg: 30 }, 40);
      assert(openMouth.ok && teardropMouth.ok, "both mouths measure");
      if (!openMouth.ok || !teardropMouth.ok) return;
      near(openMouth.value, 3, 1e-9, "an open hem's mouth is its gap");
      assert(teardropMouth.value < openMouth.value, `a teardrop's closing bend narrows the mouth (${teardropMouth.value.toFixed(3)} mm against ${openMouth.value.toFixed(3)} mm)`);
    }
  },
  {
    name: "A hem's section is a closed loop that encloses the fold, and a bad hem is refused by name",
    run: () => {
      const section = hemSection({ kind: "teardrop", thicknessMm: 2, legLengthMm: 12, gapMm: 4, closeAngleDeg: 40 }, 30);
      assert(section.ok, `the teardrop section builds: ${section.ok ? "" : section.message}`);
      if (!section.ok) return;
      assert(section.value.length > 20, `the section follows both bends (${section.value.length} points)`);
      // No two points of the loop coincide, or the extruder would make a zero-area wall there.
      for (let index = 0; index + 1 < section.value.length; index += 1) {
        const a = section.value[index]!;
        const b = section.value[index + 1]!;
        assert(Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9, `points ${index} and ${index + 1} are apart`);
      }
      const area = loopArea(section.value);
      // The material is the base, the fold and the leg, all one thickness thick, so the area is near the developed length x T.
      const flat = hemFlatDevelopment({ kind: "teardrop", thicknessMm: 2, legLengthMm: 12, gapMm: 4, closeAngleDeg: 40 }, 30, 0.44);
      assert(flat.ok, "and develops");
      if (!flat.ok) return;
      assert(Math.abs(area - flat.value.flatLengthMm * 2) < flat.value.flatLengthMm * 0.1, `the section's area (${area.toFixed(1)} mm2) is near the blank's (${(flat.value.flatLengthMm * 2).toFixed(1)} mm2)`);
      const noGap = hemSection({ kind: "open", thicknessMm: 2, legLengthMm: 12 }, 30);
      assert(!noGap.ok && /needs a gap above 0 mm/u.test(noGap.message), `an open hem without a gap is refused: ${noGap.ok ? "built" : noGap.message}`);
      const tooClosed = hemSection({ kind: "teardrop", thicknessMm: 2, legLengthMm: 12, gapMm: 4, closeAngleDeg: 120 }, 30);
      assert(!tooClosed.ok && /at most 90\u00b0/u.test(tooClosed.message), `a teardrop cannot close past 90 degrees: ${tooClosed.ok ? "built" : tooClosed.message}`);
    }
  },
  {
    name: "The built-in material rules are each valid, give the defaults they promise and turn into a bend table",
    run: () => {
      assert(SHEET_MATERIAL_RULES.length >= 6, `the table holds at least six materials (${SHEET_MATERIAL_RULES.length})`);
      for (const rule of SHEET_MATERIAL_RULES) {
        equal(materialRuleProblem(rule), undefined, `${rule.name} is a valid rule`);
        assert(rule.grainAdvisory.length > 10, `${rule.name} says something about the grain`);
        const table = bendTableOfMaterialRule(rule);
        equal(table.rows.length, rule.thicknessesMm.length, `${rule.name} makes one bend-table row per thickness`);
        for (const thickness of rule.thicknessesMm) {
          const defaults = materialDefaultsAt(rule, thickness);
          near(defaults.innerRadiusMm, rule.bendRadiusFactor * thickness, 1e-12, `${rule.name} at ${thickness} mm bends to its radius factor`);
          const looked = lookupBendK(table, thickness, defaults.innerRadiusMm, 90);
          equal(looked.source, "table", `${rule.name} at ${thickness} mm is found in its own table`);
          near(looked.kFactor, rule.kFactor, 1e-12, `${rule.name} at ${thickness} mm develops with its own K-factor`);
        }
      }
      const aluminium = SHEET_MATERIAL_RULES.find((rule) => rule.id === "material:aluminium-6061-t6")!;
      assert(aluminium.bendRadiusFactor > 2, "6061-T6 asks for a radius over twice the thickness, as it cracks on a tight bend");
      // A 1 m x 1 m blank of 2 mm mild steel weighs about 15.7 kg.
      const steel = SHEET_MATERIAL_RULES.find((rule) => rule.id === "material:mild-steel-cr")!;
      near(blankMassKg(steel, 1000 * 1000, 2), 15.7, 1e-9, "a square metre of 2 mm mild steel is 15.7 kg");
    }
  },
  {
    name: "A material rule can be edited, is checked when it is, and survives a CSV round trip",
    run: () => {
      const rule = SHEET_MATERIAL_RULES[0]!;
      const edited = editMaterialRule(rule, { kFactor: 0.38, bendRadiusFactor: 1.5 });
      assert(edited.ok, `an edit to a sensible value is taken: ${edited.ok ? "" : edited.message}`);
      if (!edited.ok) return;
      near(materialDefaultsAt(edited.rule, 2).innerRadiusMm, 3, 1e-12, "the edited radius factor is used");
      near(bendTableOfMaterialRule(edited.rule).defaultKFactor, 0.38, 1e-12, "and the edited K-factor reaches the bend table");
      const tooBig = editMaterialRule(rule, { kFactor: 1.4 });
      assert(!tooBig.ok && /K-factor must be above 0 and at most 1/u.test(tooBig.message), `a K-factor over 1 is refused with the limit: ${tooBig.ok ? "taken" : tooBig.message}`);
      const duplicate = editMaterialRule(rule, { thicknessesMm: [1, 1, 2] });
      assert(!duplicate.ok && /the same thickness twice/u.test(duplicate.message), `a repeated thickness is refused: ${duplicate.ok ? "taken" : duplicate.message}`);
      const parsed = parseMaterialRulesCsv(materialRulesCsv(SHEET_MATERIAL_RULES));
      assert(parsed.ok, `the CSV reads back: ${parsed.ok ? "" : parsed.message}`);
      if (!parsed.ok) return;
      equal(parsed.rules.length, SHEET_MATERIAL_RULES.length, "every rule comes back");
      parsed.rules.forEach((read, index) => {
        const original = SHEET_MATERIAL_RULES[index]!;
        equal(read.id, original.id, `${original.name} keeps its id`);
        near(read.kFactor, original.kFactor, 1e-9, `${original.name} keeps its K-factor`);
        equal(read.thicknessesMm.join(" "), original.thicknessesMm.join(" "), `${original.name} keeps its thicknesses`);
      });
      const broken = parseMaterialRulesCsv("id,name\nmaterial:x,Bad");
      assert(!broken.ok && /expected 9 values/u.test(broken.message), `a short line is refused with what was expected: ${broken.ok ? "read" : broken.message}`);
    }
  },
  {
    name: "A material rule's warnings name the feature, its number and the number the rule asks for",
    run: () => {
      const rule = SHEET_MATERIAL_RULES.find((candidate) => candidate.id === "material:stainless-304")!;
      const warnings = materialRuleWarnings(rule, {
        thicknessMm: 2,
        flanges: [{ name: "Edge 0 flange", lengthMm: 5, innerRadiusMm: 0.5 }, { name: "Edge 2 flange", lengthMm: 30, innerRadiusMm: 2 }],
        reliefsMm: [{ name: "Corner 1 relief", sizeMm: 1 }]
      });
      assert(warnings.some((line) => /Edge 0 flange is 5.0 mm long/u.test(line) && /at least 9.0 mm/u.test(line)), `the short flange is named with both numbers: ${warnings.join(" | ")}`);
      assert(warnings.some((line) => /Edge 0 flange is bent to 0.50 mm/u.test(line)), "the tight radius is named");
      assert(warnings.some((line) => /Corner 1 relief is 1.00 mm/u.test(line) && /4.00 mm/u.test(line)), "the small relief is named");
      assert(!warnings.some((line) => /Edge 2 flange/u.test(line)), "the flange that meets the rule is not warned about");
      const unstocked = materialRuleWarnings(rule, { thicknessMm: 7, flanges: [], reliefsMm: [] });
      assert(unstocked.some((line) => /not stocked at 7 mm/u.test(line)), `an unstocked thickness is named: ${unstocked.join(" | ")}`);
    }
  },
  {
    name: "A corner relief takes material out where two flanges meet, and each shape takes its own amount",
    run: () => {
      const plate = rectanglePlate(200, 120, 2);
      const frame = sheetFrameOf(plate, [0, 0, 1]);
      assert(frame !== undefined, "the plate has a top face");
      if (frame === undefined) return;
      const loop = frame.edges.filter((edge) => Math.abs(edge.startMm[2] - frame.topMm) < 1e-6);
      assert(loop.length === 4, `the top face has four edges (${loop.length})`);
      // Two edges that share a corner, found through the frame itself rather than by assuming an order.
      const first = frame.edges[0]!;
      const second = frame.edges.find((edge) => edge.index !== first.index && Math.hypot(edge.startMm[0] - first.endMm[0], edge.startMm[1] - first.endMm[1], edge.startMm[2] - first.endMm[2]) < 1e-6);
      assert(second !== undefined, "a neighbouring edge starts where the first ends");
      if (second === undefined) return;
      const areas = new Map<string, number>();
      for (const shape of ["straight", "square", "round", "tear"] as const) {
        const pattern = flatPatternOfPlate(frame, "xy", [
          { edgeIndex: first.index, innerRadiusMm: 2, flangeLengthMm: 20, angleDeg: 90, reliefMm: 4, reliefShape: shape },
          { edgeIndex: second.index, innerRadiusMm: 2, flangeLengthMm: 20, angleDeg: 90, reliefMm: 4, reliefShape: shape }
        ], 0.44);
        assert(!("error" in pattern), `the ${shape} relief unfolds: ${"error" in pattern ? pattern.error : ""}`);
        if ("error" in pattern) return;
        equal(pattern.notes.length, 0, `a ${shape} relief leaves no complaint about the corner`);
        equal(pattern.bendAnnotations.length, 2, `the ${shape} blank carries both bend lines with their angles`);
        areas.set(shape, loopArea(pattern.outlinesMm[0]!));
      }
      const none = flatPatternOfPlate(frame, "xy", [
        { edgeIndex: first.index, innerRadiusMm: 2, flangeLengthMm: 20, angleDeg: 90 },
        { edgeIndex: second.index, innerRadiusMm: 2, flangeLengthMm: 20, angleDeg: 90 }
      ], 0.44);
      assert(!("error" in none), "the plate with no relief unfolds too");
      if ("error" in none) return;
      assert(none.notes.some((note) => /corner with no corner relief/u.test(note)), `without a relief the blank says the corner needs one: ${none.notes.join(" | ")}`);
      const bare = loopArea(none.outlinesMm[0]!);
      for (const shape of ["straight", "square", "round", "tear"] as const) {
        assert(areas.get(shape)! < bare, `a ${shape} relief takes material out of the blank (${areas.get(shape)!.toFixed(1)} against ${bare.toFixed(1)} mm2)`);
      }
      // A notch takes the corner itself; a straight gap only parts the two flanges, so it takes the least.
      assert(areas.get("straight")! > areas.get("square")!, "a square notch takes more than a straight gap");
      assert(areas.get("round")! > areas.get("square")!, "a round notch of the same size takes less than a square one");
      assert(areas.get("tear")! < areas.get("round")!, "a tear's circle reaches past a round notch of the same radius");
    }
  },
  {
    name: "A tear relief stops the flanges 2 x radius x cos(half-angle) from the corner and falls back to round at a wide corner",
    run: () => {
      const quarter = Math.PI / 4;
      near(cornerReliefStopMm("tear", 4, quarter), 2 * 4 * Math.cos(quarter), 1e-12, "a right-angled corner stops at radius x sqrt(2) x ... as the formula says");
      near(cornerReliefStopMm("tear", 4, quarter), 5.6568, 1e-4, "which is 5.657 mm for a 4 mm tear");
      near(cornerReliefStopMm("square", 4, quarter), 4, 1e-12, "a square notch stops the flange its own size short");
      near(cornerReliefStopMm("straight", 4, quarter), 2, 1e-12, "a straight gap is shared half and half");
      equal(effectiveReliefShape("tear", quarter), "tear", "a right-angled corner takes the tear");
      equal(effectiveReliefShape("tear", 80 * Math.PI / 180), "round", "a very wide corner takes a round relief instead");
      equal(effectiveReliefShape("round", 80 * Math.PI / 180), "round", "a round relief is unaffected by the angle");
      // The blank and the solid must agree on where the flanges stop, so both read it from the same helper.
      const plate = rectanglePlate(200, 120, 2);
      const frame = sheetFrameOf(plate, [0, 0, 1])!;
      const first = frame.edges[0]!;
      const second = frame.edges.find((edge) => edge.index !== first.index && Math.hypot(edge.startMm[0] - first.endMm[0], edge.startMm[1] - first.endMm[1], edge.startMm[2] - first.endMm[2]) < 1e-6)!;
      const flanges = [{ edgeIndex: first.index, reliefMm: 4, shape: "tear" as const }, { edgeIndex: second.index, reliefMm: 4, shape: "tear" as const }];
      const stops = flangeReliefs(frame, first.index, flanges);
      near(stops.endMm, 2 * 4 * Math.cos(quarter), 1e-9, "the first flange stops at the tear's own run-out");
      const corners = reliefCorners(frame, flanges);
      assert(corners.length >= 1, `the shared corner is found (${corners.length})`);
      const corner = corners[0]!;
      equal(corner.shape, "tear", "and is cut as a tear");
      near(corner.halfAngleRad, quarter, 1e-9, "with a right-angled corner's half-angle");
    }
  },
  {
    name: "An annotated blank writes its bend notes and grain on their own DXF layers",
    run: () => {
      const flat = unfoldChain({
        thicknessMm: 2, firstLengthMm: 40,
        bends: [{ angleDeg: 90, innerRadiusMm: 2, direction: "up", afterLengthMm: 30 }, { angleDeg: 135, innerRadiusMm: 3, direction: "down", afterLengthMm: 20 }]
      }, 0.44);
      assert(flat.ok, "the chain unfolds");
      if (!flat.ok) return;
      const layout = annotatedLayoutOfDevelopment(flat.value, 80, ["Flange A", "Flange B"]);
      equal(layout.bends.length, 2, "both bends are annotated");
      equal(bendNoteText(layout.bends[0]!), "90\u00b0 UP R2.00", "the first note reads as a brake programme does");
      equal(bendNoteText(layout.bends[1]!), "135\u00b0 DOWN R3.00", "and the second says which way it folds");
      const dxf = annotatedFlatDxf({ ...layout, grain: { angleDeg: 0, advisory: "Bend across the rolling direction." }, materialName: "Mild steel, cold rolled" });
      for (const layer of ["OUTLINE", "BEND", "BEND_NOTE", "GRAIN"]) {
        assert(dxf.includes(`\n${layer}\n`), `the DXF declares and uses the ${layer} layer`);
      }
      assert(dxf.includes("90\u00b0 UP R2.00") || dxf.includes("Flange A: 90\u00b0 UP R2.00"), "the bend note is written as text");
      assert(dxf.includes("GRAIN 0\u00b0 - Bend across the rolling direction."), "the grain note carries the material's advisory");
      assert(dxf.includes("Mild steel, cold rolled - 2 mm"), "and the blank says what it is cut from");
      assert(dxf.startsWith("0\nSECTION") && dxf.trimEnd().endsWith("EOF"), "the file is a whole DXF");
      const withoutGrain = annotatedFlatDxf(layout);
      assert(!withoutGrain.includes("GRAIN 0"), "a blank with no grain direction carries no grain note");
      const svg = annotatedFlatSvg({ ...layout, grain: { angleDeg: 90 } });
      assert(svg.includes("class=\"bend-note\"") && svg.includes("class=\"grain\""), "the SVG carries the same notes as classes");
      assert(svg.includes("2 bends"), "and says how many bends the blank has");
    }
  }
];
