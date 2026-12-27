import {
  WELDMENT_PROFILES, weldmentMassPerMetreKg, weldmentProfileById, weldmentProfileProblem, weldmentProfilesOfKind,
  weldmentSection, weldmentSectionAreaMm2, alignmentOffsetMm
} from "../packages/workbench-geometry/src/weldment-profile.js";
import { buildWeldmentMember, mitrePlaneNormal, sectionReachMm, weldmentMemberFrame } from "../packages/workbench-geometry/src/weldment-member.js";
import { buildWeldmentEndCap, buildWeldmentGusset, weldmentMembersAlongPath } from "../packages/workbench-geometry/src/weldment-frame.js";
import { cutListCsv, cutListSummary, weldmentCutList, type CutListMember } from "../packages/workbench-geometry/src/weldment-cutlist.js";
import { buildWeldmentStep, profileLibraryCsv, profileLibrarySummary, sketchPathPoints } from "../apps/studio-web/src/weldment-commands.js";
import { weldmentBodyOfStep, weldmentCutListOfStep, weldmentFrameOfStep } from "../apps/studio-web/src/weldment-features.js";
import { validSolidFeaturePayload } from "../packages/workbench-core/src/index.js";
import { checkMesh } from "../packages/workbench-geometry/src/mesh-check.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

type Vec3 = readonly [number, number, number];

const SHS40 = weldmentProfileById("shs-40x40x3")!;
const TUBE48 = weldmentProfileById("chs-48.3x3.2")!;

/** A closed rectangular frame 1000 mm by 500 mm on the centre lines, laid flat on the XY plane. */
const RECTANGLE: readonly Vec3[] = [[0, 0, 0], [1000, 0, 0], [1000, 500, 0], [0, 500, 0]];

const lengthOf = (a: Vec3, b: Vec3): number => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

/** The closed-mesh check every solid in this project has to pass: every edge is shared by exactly two triangles. */
function openEdges(indices: readonly number[]): number {
  const counts = new Map<string, number>();
  for (let index = 0; index + 2 < indices.length; index += 3) {
    const tri = [indices[index]!, indices[index + 1]!, indices[index + 2]!];
    for (let corner = 0; corner < 3; corner += 1) {
      const a = tri[corner]!;
      const b = tri[(corner + 1) % 3]!;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts.values()].filter((count) => count !== 2).length;
}

/** The volume a closed triangle mesh encloses, by the divergence of the position field over its faces. */
function meshVolumeMm3(positionsMm: readonly number[], indices: readonly number[]): number {
  let six = 0;
  for (let index = 0; index + 2 < indices.length; index += 3) {
    const at = (corner: number): Vec3 => {
      const base = indices[index + corner]! * 3;
      return [positionsMm[base]!, positionsMm[base + 1]!, positionsMm[base + 2]!];
    };
    const [a, b, c] = [at(0), at(1), at(2)];
    six += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return Math.abs(six) / 6;
}

export const weldmentTests: readonly TestCase[] = [
  {
    name: "The structural library holds every kind at sizes that are each valid and work out to a sensible mass per metre",
    run: () => {
      assert(WELDMENT_PROFILES.length >= 40, `the library holds at least 40 sizes (${WELDMENT_PROFILES.length})`);
      for (const kind of ["shs", "rhs", "round-tube", "angle", "channel", "i-beam"] as const) {
        assert(weldmentProfilesOfKind(kind).length >= 5, `${kind} has at least five sizes (${weldmentProfilesOfKind(kind).length})`);
      }
      const ids = new Set<string>();
      for (const profile of WELDMENT_PROFILES) {
        equal(weldmentProfileProblem(profile), undefined, `${profile.label} is a valid profile`);
        assert(!ids.has(profile.id), `${profile.id} appears once`);
        ids.add(profile.id);
        const mass = weldmentMassPerMetreKg(profile);
        assert(mass !== undefined && mass > 0.1 && mass < 200, `${profile.label} works out to a sensible ${mass?.toFixed(2)} kg/m`);
        const section = weldmentSection(profile);
        assert(section.ok, `${profile.label} has a section: ${section.ok ? "" : section.message}`);
        if (!section.ok) return;
        assert(section.section.outerMm.length >= 4, `${profile.label} has an outline`);
        near(mass!, weldmentSectionAreaMm2(section.section) * 7850 / 1e9 * 1000, 1e-6, `${profile.label}'s mass follows from its section area`);
      }
      // 40 x 40 x 3 SHS is 3.49 kg/m with square corners; a real one is a little lighter because its corners are rounded.
      near(weldmentMassPerMetreKg(SHS40)!, (40 * 40 - 34 * 34) * 7850e-6, 1e-6, "40x40x3 SHS is its wall area times the density of steel");
      equal(weldmentProfileById("no-such-size"), undefined, "an unknown id is not found");
    }
  },
  {
    name: "Hollow sections carry a bore with one point per outer point, and open sections are a single outline",
    run: () => {
      const hollow = weldmentSection(SHS40);
      assert(hollow.ok && hollow.section.innerMm !== undefined, "an SHS has a bore");
      if (!hollow.ok || hollow.section.innerMm === undefined) return;
      equal(hollow.section.innerMm.length, hollow.section.outerMm.length, "the bore follows the outer loop point for point");
      near(weldmentSectionAreaMm2(hollow.section), 40 * 40 - 34 * 34, 1e-9, "its area is the wall only");
      const angle = weldmentSection(weldmentProfileById("angle-50x50x5")!);
      assert(angle.ok && angle.section.innerMm === undefined, "an angle is one solid outline with no bore");
      if (!angle.ok) return;
      near(weldmentSectionAreaMm2(angle.section), 50 * 5 + 45 * 5, 1e-9, "and its area is its two legs");
      const tube = weldmentSection(TUBE48);
      assert(tube.ok && tube.section.innerMm !== undefined, "round tube has a bore");
      if (!tube.ok) return;
      for (const point of tube.section.outerMm) near(Math.hypot(point[0], point[1]), 48.3 / 2, 1e-9, "every point of a round tube is on its radius");
      const channel = weldmentSection(weldmentProfileById("channel-100x50x5")!);
      assert(channel.ok && channel.section.innerMm === undefined, "a channel is one open outline");
      if (!channel.ok) return;
      near(weldmentSectionAreaMm2(channel.section), 100 * 5 + 2 * (50 - 5) * 8.5, 1e-9, "its area is its web plus its two flanges");
    }
  },
  {
    name: "An alignment moves the profile off the path by half its own size",
    run: () => {
      near(alignmentOffsetMm(SHS40, "centre")[0], 0, 1e-12, "centred sits on the path");
      near(alignmentOffsetMm(SHS40, "centre")[1], 0, 1e-12, "in both directions");
      near(alignmentOffsetMm(SHS40, "top")[1], -20, 1e-12, "top on the path drops the section half its depth");
      near(alignmentOffsetMm(SHS40, "bottom")[1], 20, 1e-12, "bottom on the path lifts it");
      near(alignmentOffsetMm(SHS40, "left")[0], 20, 1e-12, "left on the path moves it right");
      const corner = alignmentOffsetMm(SHS40, "bottom-right");
      near(corner[0], -20, 1e-12, "a corner alignment moves in both directions at once");
      near(corner[1], 20, 1e-12, "both by half the size");
      // An aligned member really sits beside the path, not on it: its solid moves with the offset.
      const centred = buildWeldmentMember({ profile: SHS40, startMm: [0, 0, 0], endMm: [0, 0, 300], alignment: "centre" });
      const lifted = buildWeldmentMember({ profile: SHS40, startMm: [0, 0, 0], endMm: [0, 0, 300], alignment: "bottom" });
      assert(centred.ok && lifted.ok, "both members build");
      if (!centred.ok || !lifted.ok) return;
      const lowest = (positions: readonly number[], axis: number): number => {
        let least = Infinity;
        for (let index = axis; index < positions.length; index += 3) least = Math.min(least, positions[index]!);
        return least;
      };
      near(lowest(centred.member.positionsMm, 1) + 20, lowest(lifted.member.positionsMm, 1), 1e-9, "the bottom-aligned member sits 20 mm higher than the centred one");
    }
  },
  {
    name: "A mitred rectangular frame has four members with 45 degree cuts and the lengths its corners imply",
    run: () => {
      const frame = weldmentMembersAlongPath(RECTANGLE, { profile: SHS40, closed: true, cornerTreatment: "mitre" });
      assert(frame.ok, `the frame builds: ${frame.ok ? "" : frame.message}`);
      if (!frame.ok) return;
      equal(frame.members.length, 4, "a closed four-point path makes four members");
      equal(frame.notes.length, 0, "with nothing to report about its corners");
      const centreLines = [1000, 500, 1000, 500];
      frame.members.forEach((member, index) => {
        near(member.mesh.startAngleDeg, 45, 1e-9, `member ${index + 1} is cut at 45 degrees at its start`);
        near(member.mesh.endAngleDeg, 45, 1e-9, `member ${index + 1} is cut at 45 degrees at its end`);
        equal(member.mesh.startTreatment, "mitre", `member ${index + 1} starts on a mitre`);
        equal(member.mesh.endTreatment, "mitre", `member ${index + 1} ends on a mitre`);
        near(member.mesh.lengthMm, centreLines[index]!, 1e-9, `member ${index + 1} is ${centreLines[index]} mm on its own run line`);
        // A 45 degree mitre on a 40 mm section reaches 20 mm past the centre line at each end, and 20 mm short of it at each short point.
        near(member.mesh.longPointMm, centreLines[index]! + 40, 1e-6, `member ${index + 1}'s long point is 40 mm over its run line`);
        near(member.mesh.shortPointMm, centreLines[index]! - 40, 1e-6, `member ${index + 1}'s short point is 40 mm under it`);
        equal(openEdges(member.mesh.indices), 0, `member ${index + 1} is a closed mesh`);
        // The cut takes material away: a mitred member holds less steel than the same run cut square.
        const square = buildWeldmentMember({ profile: SHS40, startMm: member.spec.startMm, endMm: member.spec.endMm });
        assert(square.ok, `the same run cut square builds`);
        if (!square.ok) return;
        const mitred = meshVolumeMm3(member.mesh.positionsMm, member.mesh.indices);
        near(mitred, meshVolumeMm3(square.member.positionsMm, square.member.indices), 1, `member ${index + 1} keeps the steel the two 45 degree cuts trade between its ends`);
      });
      const total = frame.members.reduce((sum, member) => sum + member.mesh.lengthMm, 0);
      near(total, 3000, 1e-9, "the four run lines come to the 3000 mm perimeter");
      let perimeter = 0;
      for (let index = 0; index < RECTANGLE.length; index += 1) perimeter += lengthOf(RECTANGLE[index]!, RECTANGLE[(index + 1) % RECTANGLE.length]!);
      near(total, perimeter, 1e-9, "and that is the path measured point to point");
    }
  },
  {
    name: "A butt corner cuts the arriving member square against the next member's face",
    run: () => {
      const frame = weldmentMembersAlongPath(RECTANGLE, { profile: SHS40, closed: true, cornerTreatment: "butt" });
      assert(frame.ok, `a butted frame builds: ${frame.ok ? "" : frame.message}`);
      if (!frame.ok) return;
      equal(frame.members.length, 4, "still four members");
      frame.members.forEach((member, index) => {
        near(member.mesh.startAngleDeg, 0, 1e-9, `member ${index + 1} is cut square at its start`);
        near(member.mesh.endAngleDeg, 0, 1e-9, `member ${index + 1} is cut square at its end`);
        equal(member.mesh.endTreatment, "square", `member ${index + 1} reports the square cut the saw makes, not a mitre of 0 degrees`);
        near(member.mesh.longPointMm, member.mesh.shortPointMm, 1e-9, `member ${index + 1} has no long or short point: a square cut is one length`);
        equal(openEdges(member.mesh.indices), 0, `member ${index + 1} is a closed mesh`);
      });
      // Each member arrives at one corner and leaves another, so each loses half a section once.
      const total = frame.members.reduce((sum, member) => sum + member.mesh.lengthMm, 0);
      near(total, 3000 - 4 * 20, 1e-6, "butting takes half a section off each of the four corners");
      const lengths = frame.members.map((member) => member.mesh.lengthMm).sort((a, b) => a - b);
      near(lengths[0]!, 480, 1e-6, "a 500 mm run butted at one end is 480 mm");
      near(lengths[3]!, 980, 1e-6, "and a 1000 mm run is 980 mm");
    }
  },
  {
    name: "A mitre plane bisects the corner, so an L is cut at half its turn at both members",
    run: () => {
      const right = mitrePlaneNormal([1, 0, 0], [0, 1, 0]);
      assert(right !== undefined, "a right-angled corner has a mitre plane");
      if (right === undefined) return;
      near(right[0], Math.SQRT1_2, 1e-9, "it bisects at 45 degrees in x");
      near(right[1], Math.SQRT1_2, 1e-9, "and at 45 in y, leaning towards the outside of the corner");
      const inline = mitrePlaneNormal([1, 0, 0], [1, 0, 0]);
      assert(inline !== undefined, "two members in line have a plane between them");
      if (inline === undefined) return;
      near(inline[0], 1, 1e-9, "square to the run, which is a square cut and no mitre at all");
      equal(mitrePlaneNormal([1, 0, 0], [-1, 0, 0]), undefined, "a corner that doubles back on itself has no bisector");
      const open = weldmentMembersAlongPath([[0, 0, 0], [600, 0, 0], [600, 400, 0]], { profile: SHS40, cornerTreatment: "mitre" });
      assert(open.ok, `an open L builds: ${open.ok ? "" : open.message}`);
      if (!open.ok) return;
      equal(open.members.length, 2, "two runs make two members");
      const first = open.members[0]!.mesh;
      const second = open.members[1]!.mesh;
      near(first.startAngleDeg, 0, 1e-9, "the open start of an L is square");
      near(first.endAngleDeg, 45, 1e-9, "the corner is mitred at 45 degrees");
      near(second.startAngleDeg, 45, 1e-9, "on both members");
      near(second.endAngleDeg, 0, 1e-9, "and the far end is square");
      equal(first.startTreatment, "square", "the open end is reported as square");
      near(first.lengthMm, 600, 1e-9, "the first member runs its own leg");
      near(second.lengthMm, 400, 1e-9, "and the second runs its own");
      near(first.longPointMm, 620, 1e-6, "with a long point 20 mm past the corner");
      near(first.shortPointMm, 580, 1e-6, "and a short point 20 mm before it");
      // A mitre is only a mitre if the long point is on the OUTSIDE of the corner: cut the other way the two members cross instead of meeting.
      const outside = (positions: readonly number[]): number => {
        let furthest = -Infinity;
        for (let index = 0; index + 2 < positions.length; index += 3) {
          // The L turns left, so the outside of this corner is the side of the first member away from the turn: negative y.
          if (positions[index + 1]! < -19.9) furthest = Math.max(furthest, positions[index]!);
        }
        return furthest;
      };
      const inside = (positions: readonly number[]): number => {
        let furthest = -Infinity;
        for (let index = 0; index + 2 < positions.length; index += 3) {
          if (positions[index + 1]! > 19.9) furthest = Math.max(furthest, positions[index]!);
        }
        return furthest;
      };
      near(outside(first.positionsMm), 620, 1e-6, "the outside face of the first member reaches 620 mm");
      near(inside(first.positionsMm), 580, 1e-6, "and its inside face stops at 580 mm");
      // A 60 degree turn is mitred at 30 degrees on each member: half the turn, as a bisected corner always is.
      const soft = weldmentMembersAlongPath([[0, 0, 0], [500, 0, 0], [500 + 500 * Math.cos(Math.PI / 3), 500 * Math.sin(Math.PI / 3), 0]], { profile: SHS40, cornerTreatment: "mitre" });
      assert(soft.ok, "a 60 degree corner builds");
      if (!soft.ok) return;
      near(soft.members[0]!.mesh.endAngleDeg, 30, 1e-6, "and is cut at 30 degrees");
    }
  },
  {
    name: "A cope cuts a saddle into a round member and falls back to a butt with a note on a square one",
    run: () => {
      const coped = weldmentMembersAlongPath([[0, 0, 0], [500, 0, 0], [500, 400, 0]], { profile: TUBE48, cornerTreatment: "cope" });
      assert(coped.ok, `a coped tube frame builds: ${coped.ok ? "" : coped.message}`);
      if (!coped.ok) return;
      const first = coped.members[0]!.mesh;
      equal(first.endTreatment, "cope", "the member that runs into the next one is coped");
      equal(openEdges(first.indices), 0, "and is still a closed mesh");
      // A fish mouth is a curved cut, so the length varies round the section: the long point reaches well past the short one.
      assert(first.longPointMm > first.shortPointMm + 1, `the saddle is a real curve (${first.longPointMm.toFixed(1)} mm against ${first.shortPointMm.toFixed(1)} mm)`);
      assert(first.longPointMm <= 500 + 1e-6, "and no part of it runs past the corner it saddles into");
      // The deepest part of the fish mouth is the through tube's own radius back from the corner.
      near(first.shortPointMm, 500 - TUBE48.heightMm / 2, 0.5, "the throat of the cope is one radius back from the corner");
      equal(coped.members[1]!.mesh.startTreatment, "square", "the member it saddles into is not cut at all");
      const square = weldmentMembersAlongPath([[0, 0, 0], [500, 0, 0], [500, 400, 0]], { profile: SHS40, cornerTreatment: "cope" });
      assert(square.ok, "a square section asked for a cope still builds");
      if (!square.ok) return;
      assert(square.notes.some((note) => /cannot be coped/u.test(note) && /butted instead/u.test(note)), `and says it was butted instead: ${square.notes.join(" | ")}`);
      equal(square.members[0]!.mesh.endTreatment, "square", "its end is the square butt cut it really is");
      near(square.members[0]!.mesh.lengthMm, 480, 1e-6, "cut back half a section from the corner");
    }
  },
  {
    name: "Gussets and end caps are closed plates at the corners and open ends of a frame",
    run: () => {
      const gusset = buildWeldmentGusset({
        cornerMm: [1000, 0, 0], firstDirectionMm: [-1, 0, 0], secondDirectionMm: [0, 1, 0],
        firstLegMm: 120, secondLegMm: 120, thicknessMm: 6
      });
      assert(gusset.ok, `a corner gusset builds: ${gusset.ok ? "" : gusset.message}`);
      if (!gusset.ok) return;
      equal(openEdges(gusset.indices), 0, "the gusset is a closed plate");
      near(gusset.areaMm2, 120 * 120 / 2, 1e-6, "its face is the triangle its two legs cut off");
      near(meshVolumeMm3(gusset.positionsMm, gusset.indices), 120 * 120 / 2 * 6, 1e-6, "and its volume is that face times its thickness");
      const cap = buildWeldmentEndCap({ profile: SHS40, atMm: [0, 0, 0], axisMm: [1, 0, 0], thicknessMm: 5 });
      assert(cap.ok, `an end cap builds: ${cap.ok ? "" : cap.message}`);
      if (!cap.ok) return;
      equal(openEdges(cap.indices), 0, "the cap is a closed plate");
      near(cap.areaMm2, 40 * 40, 1e-6, "a cap covers the whole outside of the section, bore and all");
      near(meshVolumeMm3(cap.positionsMm, cap.indices), 40 * 40 * 5, 1e-6, "and is as thick as it was asked to be");
      const round = buildWeldmentEndCap({ profile: TUBE48, atMm: [0, 0, 0], axisMm: [0, 0, 1], thicknessMm: 4 });
      assert(round.ok, "a round tube takes a round cap");
      if (!round.ok) return;
      assert(Math.abs(round.areaMm2 - Math.PI * (48.3 / 2) ** 2) < Math.PI * (48.3 / 2) ** 2 * 0.02, `whose area is within 2% of the circle it stands in (${round.areaMm2.toFixed(1)} mm2)`);
      const straight = buildWeldmentGusset({
        cornerMm: [0, 0, 0], firstDirectionMm: [1, 0, 0], secondDirectionMm: [1, 0, 0],
        firstLegMm: 100, secondLegMm: 100, thicknessMm: 6
      });
      assert(!straight.ok, `a gusset on a straight run is refused: ${straight.ok ? "built" : straight.message}`);
    }
  },
  {
    name: "The cut list is measured off the members' own solids and its totals match the geometry",
    run: () => {
      const frame = weldmentMembersAlongPath(RECTANGLE, { profile: SHS40, closed: true, cornerTreatment: "mitre" });
      assert(frame.ok, "the frame builds");
      if (!frame.ok) return;
      const members: readonly CutListMember[] = frame.members.map((member) => ({ name: member.name, profile: SHS40, mesh: member.mesh }));
      const list = weldmentCutList(members);
      equal(list.rows.length, 4, "one row per member");
      equal(list.totals.length, 1, "one total, as every member is the same size");
      const total = list.totals[0]!;
      equal(total.profileId, SHS40.id, "the total is for the size the frame is cut from");
      equal(total.count, 4, "it counts all four");
      near(total.totalLengthMm, 3000, 1e-9, "and adds their run lines to the perimeter");
      near(total.totalLengthMm, list.rows.reduce((sum, row) => sum + row.lengthMm, 0), 1e-12, "the total is exactly the sum of the rows");
      near(total.totalLongPointMm, 3000 + 4 * 40, 1e-6, "the long points add the 40 mm each mitre reaches past its run line");
      near(total.totalMassKg!, weldmentMassPerMetreKg(SHS40)! * 3, 1e-9, "the mass follows from three metres of this size");
      near(list.totalLengthMm, 3000, 1e-9, "the weldment's own total is the same 3000 mm");
      near(list.totalMassKg!, total.totalMassKg!, 1e-12, "and its mass is the one total it has");
      list.rows.forEach((row) => {
        near(row.startAngleDeg, 45, 1e-9, "each row carries its start angle");
        near(row.endAngleDeg, 45, 1e-9, "and its end angle");
        equal(row.sizeLabel, SHS40.label, "and names the size it is cut from");
        near(row.massKg!, weldmentMassPerMetreKg(SHS40)! * row.lengthMm / 1000, 1e-12, "and its own mass follows from its own length");
      });
      const csv = cutListCsv(list);
      const lines = csv.trimEnd().split("\r\n");
      equal(lines.length, 1 + 4 + 1 + 1, "the CSV is a header, four members, one size total and the weldment's total");
      assert(lines[0]!.includes("length_mm") && lines[0]!.includes("start_angle_deg"), `the header names the columns: ${lines[0]}`);
      assert(lines[1]!.startsWith("member,Member 1,") && lines[1]!.includes("1000") && lines[1]!.includes("45"), `the first row carries its length and angle: ${lines[1]}`);
      assert(lines[5]!.startsWith("total,") && lines[5]!.includes("3000"), `the size total is written as a total: ${lines[5]}`);
      assert(lines[6]!.startsWith("weldment,All members,") && lines[6]!.includes("3000"), `and the last line is the whole weldment: ${lines[6]}`);
      const summary = cutListSummary(list);
      assert(summary[0]!.includes("4 \u00d7 ") && summary[0]!.includes("3.000 m"), `the summary says what to order: ${summary.join(" | ")}`);
      assert(summary[1]!.includes("4 members in all"), `and counts the members: ${summary[1]}`);
      // Two sizes in one weldment must total separately.
      const post = weldmentMembersAlongPath([[0, 0, 0], [0, 0, 800]], { profile: weldmentProfileById("shs-50x50x3")! });
      assert(post.ok, "a single upright builds");
      if (!post.ok) return;
      const mixed = weldmentCutList([...members, ...post.members.map((member) => ({ name: member.name, profile: weldmentProfileById("shs-50x50x3")!, mesh: member.mesh }))]);
      equal(mixed.totals.length, 2, "two sizes make two totals");
      near(mixed.totals.find((row) => row.profileId === "shs-50x50x3")!.totalLengthMm, 800, 1e-9, "each size totals its own members");
      near(mixed.totalLengthMm, 3800, 1e-9, "and the weldment totals them both");
    }
  },
  {
    name: "A member's own frame places it along the path, and a zero-length run is refused",
    run: () => {
      const frame = weldmentMemberFrame([0, 0, 0], [0, 0, 300]);
      assert(frame !== undefined, "a vertical run has a frame");
      if (frame === undefined) return;
      near(frame.runLengthMm, 300, 1e-12, "the frame knows the run's length");
      near(Math.hypot(frame.axisMm[0], frame.axisMm[1], frame.axisMm[2]), 1, 1e-12, "its run axis is a unit vector");
      // The three axes must be a right-handed set or the section would be mirrored on the member.
      const cross: Vec3 = [
        frame.widthAxisMm[1] * frame.depthAxisMm[2] - frame.widthAxisMm[2] * frame.depthAxisMm[1],
        frame.widthAxisMm[2] * frame.depthAxisMm[0] - frame.widthAxisMm[0] * frame.depthAxisMm[2],
        frame.widthAxisMm[0] * frame.depthAxisMm[1] - frame.widthAxisMm[1] * frame.depthAxisMm[0]
      ];
      near(cross[0] * frame.axisMm[0] + cross[1] * frame.axisMm[1] + cross[2] * frame.axisMm[2], 1, 1e-9, "width x depth points along the run");
      equal(weldmentMemberFrame([5, 5, 5], [5, 5, 5]), undefined, "a run of no length has no frame");
      // Rotating the profile turns its two section axes about the run and leaves the run itself alone.
      const turned = weldmentMemberFrame([0, 0, 0], [0, 0, 300], 90);
      assert(turned !== undefined, "a turned member has a frame too");
      if (turned === undefined) return;
      near(turned.axisMm[2], frame.axisMm[2], 1e-12, "the run is unchanged");
      near(turned.widthAxisMm[0] * frame.widthAxisMm[0] + turned.widthAxisMm[1] * frame.widthAxisMm[1] + turned.widthAxisMm[2] * frame.widthAxisMm[2], 0, 1e-9, "and a quarter turn puts the width axis square to where it was");
      near(sectionReachMm(SHS40, frame, "centre", frame.widthAxisMm)!, 20, 1e-9, "the reach of a 40 square across its own width is 20 mm");
      near(sectionReachMm(SHS40, frame, "bottom", frame.depthAxisMm)!, 40, 1e-9, "and 40 mm when the section sits with its bottom on the path");
      const member = buildWeldmentMember({ profile: SHS40, startMm: [0, 0, 0], endMm: [0, 0, 300] });
      assert(member.ok, `a plain member builds: ${member.ok ? "" : member.message}`);
      if (!member.ok) return;
      equal(openEdges(member.member.indices), 0, "it is a closed mesh");
      near(member.member.lengthMm, 300, 1e-9, "as long as the run");
      near(meshVolumeMm3(member.member.positionsMm, member.member.indices), (40 * 40 - 34 * 34) * 300, 1e-6, "and holds the steel its wall section implies");
      const zero = buildWeldmentMember({ profile: SHS40, startMm: [0, 0, 0], endMm: [0, 0, 0] });
      assert(!zero.ok && /two different end points/u.test(zero.message), `a member of no length is refused with the reason: ${zero.ok ? "built" : zero.message}`);
    }
  },
  {
    name: "Every profile in the library welds into a frame that passes the geometry check, mitred or butted, with its caps and gussets",
    run: () => {
      // A member that is closed on its own says nothing about the frame: mitred members meet face to face, and that face has
      // to go, or every edge round it is shared by four triangles. Square and coped corners overlap, so they are not held here.
      const paths: readonly { readonly name: string; readonly pointsMm: readonly Vec3[]; readonly closed: boolean }[] = [
        { name: "closed rectangle", pointsMm: [[0, 0, 0], [3000, 0, 0], [3000, 2000, 0], [0, 2000, 0]], closed: true },
        { name: "open L", pointsMm: [[0, 0, 0], [3000, 0, 0], [3000, 2000, 0]], closed: false }
      ];
      for (const profile of WELDMENT_PROFILES) {
        for (const cornerTreatment of ["mitre", "butt"] as const) {
          for (const path of paths) {
            const where = `${profile.id} ${cornerTreatment} ${path.name}`;
            const built = buildWeldmentStep({ id: "feature:weldment-test", bodyId: "general-body:weldment-test", sketchFeatureId: "feature:sketch-test", profile, pointsMm: path.pointsMm, closed: path.closed, cornerTreatment, rotationDeg: 0, endCapThicknessMm: 5, gussetLegMm: 400, gussetThicknessMm: 6 });
            assert(built.ok, `${where} makes a step: ${built.ok ? "" : built.message}`);
            if (!built.ok) continue;
            const body = weldmentBodyOfStep(built.feature);
            assert(body.ok, `${where} makes a body: ${body.ok ? "" : body.message}`);
            if (!body.ok) continue;
            const { counts } = checkMesh(body.body.positionsMm, body.body.indices);
            equal(`${counts.openEdges}/${counts.nonManifoldEdges}/${counts.inconsistentWindingEdges}/${counts.selfIntersectingPairs}`, "0/0/0/0", `${where}: open, non-manifold, miswound and self-intersecting`);
          }
        }
      }
    }
  },
  {
    name: "A weldment step is valid, rebuilds to one closed body and reads back the same cut list",
    run: () => {
      const built = buildWeldmentStep({
        id: "feature:weldment-test", bodyId: "general-body:weldment-test", sketchFeatureId: "feature:sketch-test",
        profile: SHS40, pointsMm: RECTANGLE, closed: true, cornerTreatment: "mitre", rotationDeg: 0,
        endCapThicknessMm: 5, gussetLegMm: 100, gussetThicknessMm: 6
      });
      assert(built.ok, `the step builds: ${built.ok ? "" : built.message}`);
      if (!built.ok) return;
      assert(validSolidFeaturePayload(built.feature), "and passes the validator the saved project uses");
      equal(built.feature.kind, "weldment", "it is a weldment step");
      assert(built.feature.name.includes("\u00d74"), `named for the count of members: ${built.feature.name}`);
      assert(built.feature.name.includes(SHS40.label), `and for the size: ${built.feature.name}`);
      const frame = weldmentFrameOfStep(built.feature);
      assert(frame.ok, `the step rebuilds its members: ${frame.ok ? "" : frame.message}`);
      if (!frame.ok) return;
      equal(frame.frame.members.length, 4, "four of them");
      equal(frame.frame.closed, true, "and the frame is closed");
      const body = weldmentBodyOfStep(built.feature, "#8899aa");
      assert(body.ok, `and one body: ${body.ok ? "" : body.message}`);
      if (!body.ok) return;
      equal(openEdges([...body.body.indices]), 0, "the whole frame with its gussets is a closed mesh");
      equal(body.body.color, "#8899aa", "the body takes the colour it was given");
      // Four members and four gussets, so the body holds the steel of both.
      const members = 3000 * (40 * 40 - 34 * 34);
      near(meshVolumeMm3([...body.body.positionsMm], [...body.body.indices]), members + 4 * (100 * 100 / 2 * 6), 1, "its volume is the four members plus the four gussets");
      const list = weldmentCutListOfStep(built.feature);
      assert(list.ok, "the cut list reads off the same step");
      if (!list.ok) return;
      near(list.list.totals[0]!.totalLengthMm, 3000, 1e-9, "and totals what the geometry measures");
      equal(list.profile.id, SHS40.id, "naming the size the step holds");
      // An open run takes a cap on each end; the same run without caps holds less steel.
      const base = { bodyId: "general-body:weldment-open", sketchFeatureId: "feature:sketch-test", profile: SHS40, pointsMm: [[0, 0, 0], [800, 0, 0]] as readonly Vec3[], closed: false, cornerTreatment: "mitre" as const, rotationDeg: 0 };
      const capped = buildWeldmentStep({ ...base, id: "feature:weldment-capped", endCapThicknessMm: 5 });
      const bare = buildWeldmentStep({ ...base, id: "feature:weldment-bare" });
      assert(capped.ok && bare.ok, "both open runs build steps");
      if (!capped.ok || !bare.ok) return;
      const cappedBody = weldmentBodyOfStep(capped.feature);
      const bareBody = weldmentBodyOfStep(bare.feature);
      assert(cappedBody.ok && bareBody.ok, "and both build bodies");
      if (!cappedBody.ok || !bareBody.ok) return;
      equal(openEdges([...cappedBody.body.indices]), 0, "the capped run is closed");
      equal(openEdges([...bareBody.body.indices]), 0, "and so is the bare one");
      near(
        meshVolumeMm3([...cappedBody.body.positionsMm], [...cappedBody.body.indices]) - meshVolumeMm3([...bareBody.body.positionsMm], [...bareBody.body.indices]),
        2 * 40 * 40 * 5, 1e-6, "the two caps are the only difference between them"
      );
    }
  },
  {
    name: "A weldment step refuses a path it cannot lay members along, naming what was wrong",
    run: () => {
      const short = buildWeldmentStep({ id: "feature:weldment-short", bodyId: "general-body:x", sketchFeatureId: "feature:sketch", profile: SHS40, pointsMm: [[0, 0, 0]], closed: false, cornerTreatment: "mitre", rotationDeg: 0 });
      assert(!short.ok && /at least two points/u.test(short.message), `a single point is refused: ${short.ok ? "built" : short.message}`);
      const closedPair = buildWeldmentStep({ id: "feature:weldment-pair", bodyId: "general-body:x", sketchFeatureId: "feature:sketch", profile: SHS40, pointsMm: [[0, 0, 0], [100, 0, 0]], closed: true, cornerTreatment: "mitre", rotationDeg: 0 });
      assert(!closedPair.ok && /at least three/u.test(closedPair.message), `a closed frame of two points is refused: ${closedPair.ok ? "built" : closedPair.message}`);
      const spun = buildWeldmentStep({ id: "feature:weldment-spun", bodyId: "general-body:x", sketchFeatureId: "feature:sketch", profile: SHS40, pointsMm: RECTANGLE, closed: true, cornerTreatment: "mitre", rotationDeg: 900 });
      assert(!spun.ok && /between -360\u00b0 and 360\u00b0/u.test(spun.message), `a rotation past a full turn is refused with the limit: ${spun.ok ? "built" : spun.message}`);
      const repeated = weldmentMembersAlongPath([[0, 0, 0], [0, 0, 0], [500, 0, 0]], { profile: SHS40 });
      assert(!repeated.ok, `a repeated path point is refused: ${repeated.ok ? "built" : repeated.message}`);
      const faraway = weldmentMembersAlongPath([[0, 0, 0], [2_000_000, 0, 0]], { profile: SHS40 });
      assert(!faraway.ok && /within 1 km/u.test(faraway.message), `a point beyond the envelope is refused with the limit: ${faraway.ok ? "built" : faraway.message}`);
    }
  },
  {
    name: "A sketch of joined lines chains into a path, and one that does not join says so",
    run: () => {
      const lineAt = (id: string, start: readonly [number, number], end: readonly [number, number]) => ({ id, kind: "line" as const, start, end });
      const sketchOf = (entities: readonly ReturnType<typeof lineAt>[]) => ({
        id: "feature:sketch-frame", name: "Frame centre lines", kind: "sketch" as const, suppressed: false,
        sketch: { id: "sketch:frame", name: "Frame", plane: "datum:xy" as const, entities, constraints: [], dimensions: [], snapToleranceMm: 0.1, gridSpacingMm: 10, planeOffsetMm: 0 }
      });
      const path = sketchPathPoints(sketchOf([
        lineAt("line:1", [0, 0], [1000, 0]), lineAt("line:2", [1000, 0], [1000, 500]),
        lineAt("line:3", [1000, 500], [0, 500]), lineAt("line:4", [0, 500], [0, 0])
      ]) as never);
      assert(!("error" in path), `a closed rectangle chains: ${"error" in path ? path.error : ""}`);
      if ("error" in path) return;
      equal(path.closed, true, "and is seen to close");
      equal(path.pointsMm.length, 4, "with four points, the repeated closing point dropped");
      for (const point of path.pointsMm) near(point[2], 0, 1e-12, "an XY sketch lays the path flat on z = 0");
      // The path has to be usable: a frame laid along it must come out as the rectangle that was drawn.
      const frame = weldmentMembersAlongPath(path.pointsMm, { profile: SHS40, closed: path.closed, cornerTreatment: "mitre" });
      assert(frame.ok, "and a frame lays along it");
      if (!frame.ok) return;
      near(frame.members.reduce((sum, member) => sum + member.mesh.lengthMm, 0), 3000, 1e-9, "measuring the 3000 mm that was drawn");
      const broken = sketchPathPoints(sketchOf([lineAt("line:1", [0, 0], [100, 0]), lineAt("line:2", [500, 500], [600, 500])]) as never);
      assert("error" in broken && /do not join/u.test(broken.error), `two unjoined lines are refused: ${"error" in broken ? broken.error : "chained"}`);
      const empty = sketchPathPoints(sketchOf([]) as never);
      assert("error" in empty && /no plain straight lines/u.test(empty.error), `a sketch with no lines says what to draw: ${"error" in empty ? empty.error : "chained"}`);
      // The chain must survive lines drawn in any order and any direction, which is how people really draw them.
      const scrambled = sketchPathPoints(sketchOf([
        lineAt("line:3", [0, 500], [1000, 500]), lineAt("line:1", [0, 0], [1000, 0]),
        lineAt("line:4", [0, 0], [0, 500]), lineAt("line:2", [1000, 500], [1000, 0])
      ]) as never);
      assert(!("error" in scrambled), `lines drawn out of order still chain: ${"error" in scrambled ? scrambled.error : ""}`);
      if ("error" in scrambled) return;
      equal(scrambled.pointsMm.length, 4, "into the same four points");
      equal(scrambled.closed, true, "and still close");
    }
  },
  {
    name: "The profile library is reported honestly as nominal sizes with their mass per metre",
    run: () => {
      const lines = profileLibrarySummary();
      assert(lines.length >= 6, `every kind is listed (${lines.length})`);
      assert(lines.some((line) => /^shs \(\d+\)/u.test(line)), `the summary counts each kind: ${lines[0]}`);
      const csv = profileLibraryCsv();
      const rows = csv.trimEnd().split("\r\n");
      equal(rows.length, WELDMENT_PROFILES.length + 1, "the CSV carries a header and every size");
      assert(rows[0]!.includes("mass_per_metre_kg_steel"), "and names the mass column for what it is");
      const shs = rows.find((row) => row.startsWith("shs-40x40x3,"));
      assert(shs !== undefined && shs.includes(",40,40,3,"), `the 40 square is written with its own dimensions: ${shs}`);
      assert(shs !== undefined && shs.endsWith(String(Number(weldmentMassPerMetreKg(SHS40)!.toFixed(3)))), `and the mass the section works out to: ${shs}`);
    }
  }
];
