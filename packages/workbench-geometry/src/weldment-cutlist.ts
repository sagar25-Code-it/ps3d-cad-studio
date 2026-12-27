import { STEEL_DENSITY_KG_M3, weldmentMassPerMetreKg, type WeldmentProfile } from "./weldment-profile.js";
import type { WeldmentMemberMesh } from "./weldment-member.js";

/**
 * The cut list: what a fabricator takes to the saw. Every length and angle here is read off the member's own trimmed solid, so the
 * list and the model cannot drift apart — a mitre that was refused or a cope that did not reach shows up as the length and angle
 * the member actually has.
 */

export interface CutListMember {
  readonly name: string;
  readonly profile: WeldmentProfile;
  readonly mesh: WeldmentMemberMesh;
}

export interface CutListRow {
  readonly name: string;
  readonly profileId: string;
  readonly sizeLabel: string;
  /** Length on the member's own run line, between the two cut faces. */
  readonly lengthMm: number;
  readonly longPointMm: number;
  readonly shortPointMm: number;
  readonly startAngleDeg: number;
  readonly endAngleDeg: number;
  readonly startTreatment: string;
  readonly endTreatment: string;
  readonly massKg: number | undefined;
}

export interface CutListTotal {
  readonly profileId: string;
  readonly sizeLabel: string;
  readonly count: number;
  /** The sum of the members' own run lengths for this size. */
  readonly totalLengthMm: number;
  /** The sum of their long points: what has to be cut from stock once the mitres are allowed for. */
  readonly totalLongPointMm: number;
  readonly totalMassKg: number | undefined;
  readonly massPerMetreKg: number | undefined;
}

export interface CutList {
  readonly rows: readonly CutListRow[];
  readonly totals: readonly CutListTotal[];
  readonly totalLengthMm: number;
  readonly totalMassKg: number | undefined;
}

/** The cut list of a set of members, grouped by profile with a total per size and for the whole weldment. */
export function weldmentCutList(members: readonly CutListMember[], densityKgM3 = STEEL_DENSITY_KG_M3): CutList {
  const perMetre = new Map<string, number | undefined>();
  const rows: CutListRow[] = members.map((member) => {
    if (!perMetre.has(member.profile.id)) perMetre.set(member.profile.id, weldmentMassPerMetreKg(member.profile, densityKgM3));
    const mass = perMetre.get(member.profile.id);
    return {
      name: member.name, profileId: member.profile.id, sizeLabel: member.profile.label,
      lengthMm: member.mesh.lengthMm, longPointMm: member.mesh.longPointMm, shortPointMm: member.mesh.shortPointMm,
      startAngleDeg: member.mesh.startAngleDeg, endAngleDeg: member.mesh.endAngleDeg,
      startTreatment: member.mesh.startTreatment, endTreatment: member.mesh.endTreatment,
      massKg: mass === undefined ? undefined : mass * member.mesh.lengthMm / 1000
    };
  });
  const groups = new Map<string, CutListRow[]>();
  for (const row of rows) {
    const existing = groups.get(row.profileId);
    if (existing === undefined) groups.set(row.profileId, [row]);
    else existing.push(row);
  }
  const totals: CutListTotal[] = [];
  for (const [profileId, group] of groups) {
    const mass = perMetre.get(profileId);
    const totalLengthMm = group.reduce((sum, row) => sum + row.lengthMm, 0);
    totals.push({
      profileId, sizeLabel: group[0]!.sizeLabel, count: group.length, totalLengthMm,
      totalLongPointMm: group.reduce((sum, row) => sum + row.longPointMm, 0),
      totalMassKg: mass === undefined ? undefined : mass * totalLengthMm / 1000,
      massPerMetreKg: mass
    });
  }
  const totalLengthMm = rows.reduce((sum, row) => sum + row.lengthMm, 0);
  const totalMassKg = totals.every((total) => total.totalMassKg !== undefined)
    ? totals.reduce((sum, total) => sum + (total.totalMassKg ?? 0), 0)
    : undefined;
  return { rows, totals, totalLengthMm, totalMassKg };
}

const num = (value: number): string => String(Number(value.toFixed(3)));
const cell = (value: number | undefined): string => (value === undefined ? "" : num(value));

/** The cut list as CSV: one line per member, then one per size, then the weldment's own total. */
export function cutListCsv(list: CutList): string {
  const lines = ["section,name,size,length_mm,long_point_mm,short_point_mm,start_angle_deg,end_angle_deg,start_treatment,end_treatment,quantity,mass_kg"];
  for (const row of list.rows) {
    lines.push([
      "member", row.name, row.sizeLabel, num(row.lengthMm), num(row.longPointMm), num(row.shortPointMm),
      num(row.startAngleDeg), num(row.endAngleDeg), row.startTreatment, row.endTreatment, "1", cell(row.massKg)
    ].join(","));
  }
  for (const total of list.totals) {
    lines.push(["total", total.sizeLabel, total.sizeLabel, num(total.totalLengthMm), num(total.totalLongPointMm), "", "", "", "", "", String(total.count), cell(total.totalMassKg)].join(","));
  }
  lines.push(["weldment", "All members", "", num(list.totalLengthMm), "", "", "", "", "", "", String(list.rows.length), cell(list.totalMassKg)].join(","));
  return `${lines.join("\r\n")}\r\n`;
}

/** The cut list as the lines a status panel or a drawing note shows, one per size and one for the whole weldment. */
export function cutListSummary(list: CutList): readonly string[] {
  const lines = list.totals.map((total) => {
    const mass = total.totalMassKg === undefined ? "" : `, ${total.totalMassKg.toFixed(1)} kg`;
    return `${total.count} × ${total.sizeLabel}: ${(total.totalLengthMm / 1000).toFixed(3)} m${mass}`;
  });
  const mass = list.totalMassKg === undefined ? "" : `, ${list.totalMassKg.toFixed(1)} kg`;
  lines.push(`${list.rows.length} member${list.rows.length === 1 ? "" : "s"} in all: ${(list.totalLengthMm / 1000).toFixed(3)} m${mass}`);
  return lines;
}
