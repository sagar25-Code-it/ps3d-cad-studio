import type { DesignSolidFeature, GeneralSolidBody } from "../../../packages/workbench-core/src/index.js";
import { MAX_BODY_MESH_NUMBERS, MAX_BODY_VERTICES } from "../../../packages/workbench-core/src/index.js";
import {
  buildWeldmentEndCap, buildWeldmentGusset, weldSharedFaces, weldmentCutList, weldmentMembersAlongPath, weldmentProfileById,
  type CutList, type CutListMember, type WeldmentAlignment, type WeldmentCornerTreatment, type WeldmentFrameMember, type WeldmentProfile
} from "../../../packages/workbench-geometry/src/index.js";

/**
 * A weldment step rebuilt into its solid. The frame is laid along the step's own path every time, so an edit to the path, the
 * profile or the corner treatment re-cuts every member, and the cut list is read back off the members that were actually built
 * rather than off anything stored beside them.
 */

type Vec3 = readonly [number, number, number];

/**
 * How far an end cap stands off the end it closes. Laid exactly on it, the two share edges and neither is a closed piece any
 * more; a hundredth of a millimetre is a weld's root gap, far under anything a frame is made to.
 */
const END_CAP_STANDOFF_MM = 0.01;

const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit3 = (vector: Vec3): Vec3 => {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  return length < 1e-12 ? [0, 0, 0] : [vector[0] / length, vector[1] / length, vector[2] / length];
};
const scale3 = (a: Vec3, factor: number): Vec3 => [a[0] * factor, a[1] * factor, a[2] * factor];

export interface WeldmentFrameBuild {
  readonly profile: WeldmentProfile;
  readonly members: readonly WeldmentFrameMember[];
  readonly pathMm: readonly Vec3[];
  readonly closed: boolean;
  readonly notes: readonly string[];
}

export type WeldmentFrameOutcome =
  | { readonly ok: true; readonly frame: WeldmentFrameBuild }
  | { readonly ok: false; readonly message: string };

/** Lays the frame a weldment step describes. Everything else about the step is read from this one result. */
export function weldmentFrameOfStep(feature: DesignSolidFeature): WeldmentFrameOutcome {
  const profileId = feature.weldmentProfileId;
  if (profileId === undefined) return { ok: false, message: "This weldment step names no structural profile." };
  const profile = weldmentProfileById(profileId);
  if (profile === undefined) return { ok: false, message: `The structural library has no profile "${profileId}". Pick a size from the library again.` };
  const pathMm = feature.weldmentPathMm ?? [];
  if (pathMm.length < 2) return { ok: false, message: "A weldment needs a path of at least two points to lay its members along." };
  const closed = feature.weldmentPathClosed === true;
  const laid = weldmentMembersAlongPath(pathMm, {
    profile, closed,
    rotationDeg: feature.weldmentRotationDeg ?? 0,
    alignment: (feature.weldmentAlignment ?? "centre") as WeldmentAlignment,
    cornerTreatment: (feature.weldmentCorner ?? "mitre") as WeldmentCornerTreatment
  });
  if (!laid.ok) return { ok: false, message: laid.message };
  return { ok: true, frame: { profile, members: laid.members, pathMm, closed, notes: laid.notes } };
}

export type WeldmentBodyOutcome =
  | { readonly ok: true; readonly body: GeneralSolidBody; readonly notes: readonly string[] }
  | { readonly ok: false; readonly message: string };

/**
 * The weldment's body: every member, then an end cap on each open end of the path and a gusset at each corner where the step asks
 * for them. The pieces are kept in one body because they are one fabrication: a frame is welded up, not assembled.
 */
export function weldmentBodyOfStep(feature: DesignSolidFeature, color = "#b9c2c8"): WeldmentBodyOutcome {
  const laid = weldmentFrameOfStep(feature);
  if (!laid.ok) return laid;
  const { profile, members, closed } = laid.frame;
  const notes = [...laid.frame.notes];
  const positionsMm: number[] = [];
  const indices: number[] = [];
  const addMesh = (mesh: { readonly positionsMm: readonly number[]; readonly indices: readonly number[] }): void => {
    const base = positionsMm.length / 3;
    positionsMm.push(...mesh.positionsMm);
    for (const index of mesh.indices) indices.push(index + base);
  };
  for (const member of members) addMesh(member.mesh);
  const capThickness = feature.weldmentEndCapThicknessMm;
  if (capThickness !== undefined && !closed) {
    // An open path has two loose ends; a closed one has none, so a cap there would sit inside the frame.
    const first = members[0];
    const last = members[members.length - 1];
    const ends: readonly { readonly atMm: Vec3; readonly axisMm: Vec3 }[] = first === undefined || last === undefined ? [] : [
      { atMm: first.spec.startMm, axisMm: scale3(first.mesh.frame.axisMm, -1) },
      { atMm: last.spec.endMm, axisMm: last.mesh.frame.axisMm }
    ];
    for (const end of ends) {
      const [x, y, z] = scale3(end.axisMm, END_CAP_STANDOFF_MM);
      const atMm: Vec3 = [end.atMm[0] + x, end.atMm[1] + y, end.atMm[2] + z];
      const cap = buildWeldmentEndCap({ profile, atMm, axisMm: end.axisMm, thicknessMm: capThickness, rotationDeg: feature.weldmentRotationDeg ?? 0 });
      if (!cap.ok) return { ok: false, message: `End cap: ${cap.message}` };
      addMesh(cap);
    }
  }
  const gussetLeg = feature.weldmentGussetLegMm;
  const gussetThickness = feature.weldmentGussetThicknessMm;
  if (gussetLeg !== undefined && gussetThickness !== undefined) {
    const corners = closed ? members.length : members.length - 1;
    for (let index = 0; index < corners; index += 1) {
      const arriving = members[index]!;
      const leaving = members[(index + 1) % members.length]!;
      const cornerMm = arriving.spec.endMm;
      const first = unit3(sub3(arriving.spec.startMm, cornerMm));
      const second = unit3(sub3(leaving.spec.endMm, cornerMm));
      // The plate lands on the face of the two members rather than running through them, which is half the profile's depth out.
      const gusset = buildWeldmentGusset({
        cornerMm, firstDirectionMm: first, secondDirectionMm: second,
        firstLegMm: gussetLeg, secondLegMm: gussetLeg, thicknessMm: gussetThickness, offsetMm: profile.heightMm / 2
      });
      if (!gusset.ok) {
        notes.push(`Corner ${index + 1}: no gusset was added (${gusset.message})`);
        continue;
      }
      addMesh(gusset);
    }
  }
  // Where two pieces meet face to face, as at every mitre, the face between them is inside the frame and is taken out.
  const welded = weldSharedFaces(positionsMm, indices);
  if (welded.positionsMm.length / 3 > MAX_BODY_VERTICES || welded.indices.length > MAX_BODY_MESH_NUMBERS) {
    return { ok: false, message: `This frame comes to ${Math.round(welded.positionsMm.length / 3)} points and ${welded.indices.length} mesh numbers, past the ${MAX_BODY_VERTICES} and ${MAX_BODY_MESH_NUMBERS} a body holds. Use fewer members or a simpler profile.` };
  }
  if (indices.length < 3) return { ok: false, message: "This weldment built nothing: check the path has two points that are not in the same place." };
  return { ok: true, body: { id: feature.bodyId, name: feature.name, visible: true, color, positionsMm: welded.positionsMm, indices: welded.indices }, notes };
}

export type WeldmentCutListOutcome =
  | { readonly ok: true; readonly list: CutList; readonly profile: WeldmentProfile; readonly notes: readonly string[] }
  | { readonly ok: false; readonly message: string };

/** The cut list of a weldment step, measured off the members the step builds. */
export function weldmentCutListOfStep(feature: DesignSolidFeature): WeldmentCutListOutcome {
  const laid = weldmentFrameOfStep(feature);
  if (!laid.ok) return laid;
  const rows: CutListMember[] = laid.frame.members.map((member) => ({ name: member.name, profile: laid.frame.profile, mesh: member.mesh }));
  return { ok: true, list: weldmentCutList(rows), profile: laid.frame.profile, notes: laid.frame.notes };
}
