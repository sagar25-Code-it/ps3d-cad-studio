import type { DesignSketchFeature, DesignSolidFeature, GeneralSolidBody, WorkbenchProject } from "../../../packages/workbench-core/src/index.js";
import { designOf, validSolidFeaturePayload } from "../../../packages/workbench-core/src/index.js";
import {
  cutListCsv, cutListSummary, weldmentMassPerMetreKg, weldmentProfileById, WELDMENT_PROFILES,
  type WeldmentProfile
} from "../../../packages/workbench-geometry/src/index.js";
import { weldmentBodyOfStep, weldmentCutListOfStep } from "./weldment-features.js";
import { buildPlaneOf } from "./design-regeneration.js";
import { exportFileName } from "./file-names.js";

/**
 * The Weldments ribbon commands. A frame is laid along a path the user already has — the straight curves of a finished sketch, or
 * a 3D path — and committed as one timeline step holding the profile, the path and the corner treatment, so editing any of them
 * re-cuts the whole frame. The cut list is read back off that step, which is why the list and the model cannot disagree.
 */

type Vec3 = readonly [number, number, number];

export type WeldmentCommand = "frame-from-sketch" | "frame-from-curve" | "cut-list-csv" | "profile-library";

/** What the weldment commands need from the app: asking, committing a step, reporting and downloading. */
export interface WeldmentCommandContext {
  readonly project: WorkbenchProject;
  readonly selectedId: string | null;
  readonly ask: (label: string, defaultValue: string) => string | null;
  readonly commit: (feature: DesignSolidFeature, body: GeneralSolidBody) => Promise<boolean>;
  readonly say: (text: string, tone?: "ready" | "error") => void;
  readonly download: (text: string, fileName: string, mime: string) => void;
}

const MAX_PATH_POINTS = 257;

/** The straight runs of a finished sketch, chained end to end into a path in world millimetres. */
export function sketchPathPoints(sketchFeature: DesignSketchFeature): { readonly pointsMm: readonly Vec3[]; readonly closed: boolean } | { readonly error: string } {
  const sketch = sketchFeature.sketch;
  const lines = sketch.entities.filter((entity): entity is Extract<typeof entity, { readonly kind: "line" }> => entity.kind === "line" && entity.construction !== true);
  if (lines.length === 0) return { error: `${sketchFeature.name} has no plain straight lines. A weldment follows straight runs, so draw the frame's centre lines with the Line tool (construction lines are left out).` };
  const tolerance = Math.max(0.05, sketch.snapToleranceMm);
  const same = (a: readonly [number, number], b: readonly [number, number]): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tolerance;
  const remaining = [...lines];
  const first = remaining.shift()!;
  const chain: (readonly [number, number])[] = [first.start, first.end];
  let moved = true;
  while (moved && remaining.length > 0) {
    moved = false;
    for (let index = 0; index < remaining.length; index += 1) {
      const line = remaining[index]!;
      const tail = chain[chain.length - 1]!;
      const head = chain[0]!;
      if (same(line.start, tail)) { chain.push(line.end); }
      else if (same(line.end, tail)) { chain.push(line.start); }
      else if (same(line.end, head)) { chain.unshift(line.start); }
      else if (same(line.start, head)) { chain.unshift(line.end); }
      else continue;
      remaining.splice(index, 1);
      moved = true;
      break;
    }
  }
  if (remaining.length > 0) return { error: `${sketchFeature.name}: ${remaining.length} of its ${lines.length} lines do not join the run that starts at the first line. A weldment follows one chain, so join the lines end to end.` };
  const closed = chain.length > 3 && same(chain[0]!, chain[chain.length - 1]!);
  const open = closed ? chain.slice(0, -1) : chain;
  if (open.length < 2) return { error: `${sketchFeature.name} has no run of two or more points to lay members along.` };
  if (open.length > MAX_PATH_POINTS) return { error: `${sketchFeature.name} chains ${open.length} points, past the ${MAX_PATH_POINTS} a weldment holds.` };
  const plane = buildPlaneOf(sketch);
  const offset = sketch.planeOffsetMm ?? 0;
  // The sketch planes map the way the tessellators place them: XY faces +Z, XZ faces -Y, YZ faces +X, and a Z-up Right sketch
  // runs its own X along world +Y. The plane's offset moves the whole path along that plane's normal.
  const toWorld = (point: readonly [number, number]): Vec3 => {
    if (plane === "xz") return [point[0], -offset, point[1]];
    if (plane === "yz") return [offset, point[1], -point[0]];
    if (plane === "yz-zup") return [offset, point[0], point[1]];
    return [point[0], point[1], offset];
  };
  return { pointsMm: open.map(toWorld), closed };
}

export type WeldmentStepBuild = { readonly ok: true; readonly feature: DesignSolidFeature } | { readonly ok: false; readonly message: string };

export interface WeldmentStepRequest {
  readonly id: string;
  readonly bodyId: string;
  readonly sketchFeatureId: string;
  readonly profile: WeldmentProfile;
  readonly pointsMm: readonly Vec3[];
  readonly closed: boolean;
  readonly cornerTreatment: "mitre" | "butt" | "cope" | "square";
  readonly rotationDeg: number;
  readonly endCapThicknessMm?: number;
  readonly gussetLegMm?: number;
  readonly gussetThicknessMm?: number;
}

/** The timeline step for a frame, checked by the same validator the saved project uses. */
export function buildWeldmentStep(request: WeldmentStepRequest): WeldmentStepBuild {
  if (request.pointsMm.length < 2) return { ok: false, message: "A weldment needs a path of at least two points." };
  if (request.closed && request.pointsMm.length < 3) return { ok: false, message: "A closed frame needs at least three path points." };
  if (!Number.isFinite(request.rotationDeg) || Math.abs(request.rotationDeg) > 360) return { ok: false, message: "The profile rotation must be between -360° and 360°." };
  const members = request.closed ? request.pointsMm.length : request.pointsMm.length - 1;
  const feature: DesignSolidFeature = {
    id: request.id,
    name: `Weldment ${request.profile.label} ×${members}`,
    kind: "weldment", suppressed: false,
    sketchFeatureId: request.sketchFeatureId, profileIds: [],
    valueMm: Math.max(0.01, request.profile.heightMm), bodyId: request.bodyId, operation: "new-body",
    weldmentProfileId: request.profile.id,
    weldmentPathMm: request.pointsMm,
    weldmentPathClosed: request.closed,
    weldmentCorner: request.cornerTreatment,
    weldmentRotationDeg: request.rotationDeg,
    ...(request.endCapThicknessMm === undefined ? {} : { weldmentEndCapThicknessMm: request.endCapThicknessMm }),
    ...(request.gussetLegMm === undefined || request.gussetThicknessMm === undefined
      ? {}
      : { weldmentGussetLegMm: request.gussetLegMm, weldmentGussetThicknessMm: request.gussetThicknessMm })
  };
  return validSolidFeaturePayload(feature) ? { ok: true, feature } : { ok: false, message: "Those values are outside what a weldment step supports." };
}

/** The structural library as the lines a panel or a status message shows: one per kind, with every size it holds. */
export function profileLibrarySummary(): readonly string[] {
  const kinds = [...new Set(WELDMENT_PROFILES.map((profile) => profile.kind))];
  return kinds.map((kind) => {
    const sizes = WELDMENT_PROFILES.filter((profile) => profile.kind === kind);
    return `${kind} (${sizes.length}): ${sizes.map((profile) => profile.label.replace(/^[A-Za-z-]+ /u, "")).join(", ")}`;
  });
}

/** The library as CSV, so the sizes and the mass per metre each one works out to can be checked against a supplier's own data. */
export function profileLibraryCsv(): string {
  const lines = ["id,kind,label,height_mm,width_mm,thickness_mm,flange_thickness_mm,mass_per_metre_kg_steel"];
  for (const profile of WELDMENT_PROFILES) {
    const mass = weldmentMassPerMetreKg(profile);
    lines.push([
      profile.id, profile.kind, profile.label.replaceAll(",", ";"),
      String(profile.heightMm), String(profile.widthMm), String(profile.thicknessMm),
      profile.flangeThicknessMm === undefined ? "" : String(profile.flangeThicknessMm),
      mass === undefined ? "" : String(Number(mass.toFixed(3)))
    ].join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

const askNumber = (context: WeldmentCommandContext, question: string, fallback: string): number => Number.parseFloat(context.ask(question, fallback) ?? "");

/** Runs one of the Weldments ribbon commands. */
export async function runWeldmentCommand(command: WeldmentCommand, context: WeldmentCommandContext): Promise<void> {
  const { project } = context;
  if (command === "profile-library") {
    context.download(profileLibraryCsv(), exportFileName(project.name, "structural-profiles", "csv"), "text/csv");
    context.say(`Exported the structural library: ${WELDMENT_PROFILES.length} sizes with their nominal dimensions and the mass per metre each works out to in steel. The sizes are generic and nominal; check them against your supplier's data before ordering.`, "ready");
    return;
  }
  if (command === "cut-list-csv") {
    const history = designOf(project);
    const step = history.features.find((candidate): candidate is DesignSolidFeature => candidate.kind === "weldment" && (candidate.bodyId === context.selectedId || candidate.id === context.selectedId))
      ?? history.features.find((candidate): candidate is DesignSolidFeature => candidate.kind === "weldment");
    if (step === undefined) { context.say("Cut list: make a weldment frame first, then select it.", "ready"); return; }
    const list = weldmentCutListOfStep(step);
    if (!list.ok) { context.say(`Cut list: ${list.message}`, "error"); return; }
    context.download(cutListCsv(list.list), exportFileName(project.name, `${step.name}-cut-list`, "csv"), "text/csv");
    context.say(`Exported the cut list of ${step.name}. ${cutListSummary(list.list).join(" ")}${list.notes.length === 0 ? "" : ` Note: ${list.notes.join(" ")}`}`, "ready");
    return;
  }
  const history = designOf(project);
  let pointsMm: readonly Vec3[];
  let closed: boolean;
  let sketchFeatureId: string;
  if (command === "frame-from-curve") {
    const curves = (project.part.curves3d ?? []).filter((curve) => curve.definition.kind === "path");
    const curve = curves.find((candidate) => candidate.id === context.selectedId) ?? curves[0];
    if (curve === undefined || curve.definition.kind !== "path") { context.say("Weldment: make a 3D path first (Construct ▸ 3D Path), then run this with it selected.", "ready"); return; }
    if (curve.definition.type === "spline") { context.say(`Weldment: ${curve.name} is a smooth spline. A member is a straight run, so lay the frame on a 3D path of straight segments.`, "ready"); return; }
    pointsMm = curve.definition.points;
    closed = curve.definition.closed;
    sketchFeatureId = curve.id;
  } else {
    const sketches = history.features.filter((candidate): candidate is DesignSketchFeature => candidate.kind === "sketch");
    const sketch = sketches.find((candidate) => candidate.id === context.selectedId) ?? sketches[sketches.length - 1];
    if (sketch === undefined) { context.say("Weldment: draw the frame's centre lines in a sketch first.", "ready"); return; }
    const path = sketchPathPoints(sketch);
    if ("error" in path) { context.say(`Weldment: ${path.error}`, "ready"); return; }
    pointsMm = path.pointsMm;
    closed = path.closed;
    sketchFeatureId = sketch.id;
  }
  const sizes = WELDMENT_PROFILES.map((profile) => profile.id).join(", ");
  const answer = (context.ask(`Structural size (one of: ${sizes}):`, "shs-40x40x3") ?? "").trim();
  const profile = weldmentProfileById(answer);
  if (profile === undefined) { context.say(`Weldment: the library has no profile "${answer}". Export the library as CSV to see every size.`, "ready"); return; }
  const cornerAnswer = (context.ask("Corner treatment (mitre, butt, cope, square):", "mitre") ?? "").trim().toLowerCase();
  if (!["mitre", "butt", "cope", "square"].includes(cornerAnswer)) { context.say("Weldment: enter mitre, butt, cope or square for the corners.", "ready"); return; }
  const rotationDeg = askNumber(context, "Profile rotation about each member (degrees):", "0");
  const capAnswer = (context.ask("End cap thickness in mm (blank for open ends):", "") ?? "").trim();
  const gussetAnswer = (context.ask("Gusset leg in mm at every corner (blank for none):", "") ?? "").trim();
  const endCapThicknessMm = capAnswer === "" ? undefined : Number.parseFloat(capAnswer);
  const gussetLegMm = gussetAnswer === "" ? undefined : Number.parseFloat(gussetAnswer);
  const gussetThicknessMm = gussetLegMm === undefined ? undefined : askNumber(context, "Gusset thickness (mm):", String(profile.thicknessMm));
  if (endCapThicknessMm !== undefined && !(Number.isFinite(endCapThicknessMm) && endCapThicknessMm > 0)) { context.say("Weldment: the end cap thickness must be a number above 0, or blank for open ends.", "ready"); return; }
  if (gussetLegMm !== undefined && !(Number.isFinite(gussetLegMm) && gussetLegMm > 0)) { context.say("Weldment: the gusset leg must be a number above 0, or blank for no gussets.", "ready"); return; }
  if (gussetThicknessMm !== undefined && !(Number.isFinite(gussetThicknessMm) && gussetThicknessMm > 0)) { context.say("Weldment: the gusset thickness must be a number above 0.", "ready"); return; }
  const built = buildWeldmentStep({
    id: `feature:weldment-${crypto.randomUUID()}`,
    bodyId: `general-body:${crypto.randomUUID()}`,
    sketchFeatureId, profile, pointsMm, closed,
    cornerTreatment: cornerAnswer as "mitre" | "butt" | "cope" | "square",
    rotationDeg,
    ...(endCapThicknessMm === undefined ? {} : { endCapThicknessMm }),
    ...(gussetLegMm === undefined || gussetThicknessMm === undefined ? {} : { gussetLegMm, gussetThicknessMm })
  });
  if (!built.ok) { context.say(`Weldment: ${built.message}`, "ready"); return; }
  const body = weldmentBodyOfStep(built.feature);
  if (!body.ok) { context.say(`Weldment: ${body.message}`, "error"); return; }
  const list = weldmentCutListOfStep(built.feature);
  await context.commit(built.feature, body.body);
  const summary = list.ok ? cutListSummary(list.list).join(" ") : "";
  context.say(`${built.feature.name}: ${summary}${body.notes.length === 0 ? "" : ` Note: ${body.notes.join(" ")}`} The sizes are generic and nominal, with no corner radii or root fillets.`, "ready");
}
