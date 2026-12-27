/**
 * The weldment profile library: the structural sections a frame is built from, and the cross-section of each.
 *
 * The sizes are the generic metric sections in everyday use. Their dimensions are nominal — they carry no corner radii, root
 * fillets or rolling tolerances, and they are not transcribed from any national standard's tables — so a frame built from them is
 * right for layout, cut lists and clash checking, and must be checked against the supplier's own data before it is ordered or
 * taken as a structural model.
 */

type Point2 = readonly [number, number];

export type WeldmentProfileKind = "shs" | "rhs" | "round-tube" | "angle" | "channel" | "i-beam";

export interface WeldmentProfile {
  readonly id: string;
  readonly kind: WeldmentProfileKind;
  /** How the size reads on a cut list, as a fabricator would write it. */
  readonly label: string;
  /** Overall depth of the section, across the profile's own y axis. */
  readonly heightMm: number;
  /** Overall width of the section, across the profile's own x axis. A round tube uses its outside diameter for both. */
  readonly widthMm: number;
  /** Wall or web thickness. */
  readonly thicknessMm: number;
  /** Flange thickness where it differs from the web: channels and I-beams. */
  readonly flangeThicknessMm?: number;
}

/** How many chords a round tube's wall is drawn with; 32 keeps a 100 mm tube inside 0.1 mm of the true circle. */
export const TUBE_SEGMENTS = 32;

/** Density of structural steel, in kilograms per cubic metre, for mass per metre where the caller names none. */
export const STEEL_DENSITY_KG_M3 = 7850;

const squareTube = (side: number, wall: number): WeldmentProfile => ({
  id: `shs-${side}x${side}x${wall}`, kind: "shs", label: `SHS ${side} × ${side} × ${wall}`, heightMm: side, widthMm: side, thicknessMm: wall
});

const rectangularTube = (height: number, width: number, wall: number): WeldmentProfile => ({
  id: `rhs-${height}x${width}x${wall}`, kind: "rhs", label: `RHS ${height} × ${width} × ${wall}`, heightMm: height, widthMm: width, thicknessMm: wall
});

const roundTube = (diameter: number, wall: number): WeldmentProfile => ({
  id: `chs-${diameter}x${wall}`, kind: "round-tube", label: `CHS ${diameter} × ${wall}`, heightMm: diameter, widthMm: diameter, thicknessMm: wall
});

const equalAngle = (leg: number, thickness: number): WeldmentProfile => ({
  id: `angle-${leg}x${leg}x${thickness}`, kind: "angle", label: `Angle ${leg} × ${leg} × ${thickness}`, heightMm: leg, widthMm: leg, thicknessMm: thickness
});

const channel = (height: number, width: number, web: number, flange: number): WeldmentProfile => ({
  id: `channel-${height}x${width}x${web}`, kind: "channel", label: `Channel ${height} × ${width} × ${web}`, heightMm: height, widthMm: width, thicknessMm: web, flangeThicknessMm: flange
});

const iBeam = (height: number, width: number, web: number, flange: number): WeldmentProfile => ({
  id: `ibeam-${height}x${width}x${web}`, kind: "i-beam", label: `I-beam ${height} × ${width} × ${web}/${flange}`, heightMm: height, widthMm: width, thicknessMm: web, flangeThicknessMm: flange
});

export const WELDMENT_PROFILES: readonly WeldmentProfile[] = [
  squareTube(20, 2), squareTube(25, 2), squareTube(30, 2.5), squareTube(40, 2.5), squareTube(40, 3), squareTube(50, 3),
  squareTube(60, 3), squareTube(80, 4), squareTube(100, 4), squareTube(100, 5), squareTube(150, 6),
  rectangularTube(40, 20, 2), rectangularTube(50, 25, 2.5), rectangularTube(60, 40, 3), rectangularTube(80, 40, 3),
  rectangularTube(100, 50, 3), rectangularTube(100, 50, 4), rectangularTube(120, 60, 4), rectangularTube(150, 100, 5), rectangularTube(200, 100, 6),
  roundTube(21.3, 2.6), roundTube(26.9, 2.6), roundTube(33.7, 3.2), roundTube(42.4, 3.2), roundTube(48.3, 3.2),
  roundTube(60.3, 3.6), roundTube(76.1, 3.6), roundTube(88.9, 4), roundTube(114.3, 4.5),
  equalAngle(25, 3), equalAngle(30, 3), equalAngle(40, 4), equalAngle(50, 5), equalAngle(60, 6), equalAngle(75, 6), equalAngle(100, 8),
  channel(75, 40, 5, 7), channel(100, 50, 5, 8.5), channel(125, 65, 6, 9), channel(150, 75, 6.5, 10), channel(200, 75, 7.5, 11),
  iBeam(100, 55, 4.1, 5.7), iBeam(120, 64, 4.4, 6.3), iBeam(150, 75, 5, 7.2), iBeam(200, 100, 5.6, 8.5), iBeam(250, 125, 6, 10)
];

export const weldmentProfileById = (id: string): WeldmentProfile | undefined => WELDMENT_PROFILES.find((profile) => profile.id === id);

export const weldmentProfilesOfKind = (kind: WeldmentProfileKind): readonly WeldmentProfile[] => WELDMENT_PROFILES.filter((profile) => profile.kind === kind);

/** Checks a profile a caller built by hand, naming the field and the limit. */
export function weldmentProfileProblem(profile: WeldmentProfile): string | undefined {
  if (profile.id.trim().length === 0 || profile.id.length > 80) return "A profile needs an id of 1 to 80 characters.";
  if (profile.label.trim().length === 0 || profile.label.length > 120) return "A profile needs a label of 1 to 120 characters.";
  for (const [name, value] of [["height", profile.heightMm], ["width", profile.widthMm], ["thickness", profile.thicknessMm]] as const) {
    if (!Number.isFinite(value) || value <= 0 || value > 2000) return `The profile's ${name} must be above 0 mm and at most 2000 mm.`;
  }
  const flange = profile.flangeThicknessMm;
  if (flange !== undefined && (!Number.isFinite(flange) || flange <= 0 || flange > 2000)) return "The flange thickness must be above 0 mm and at most 2000 mm.";
  const hollow = profile.kind === "shs" || profile.kind === "rhs" || profile.kind === "round-tube";
  if (hollow && profile.thicknessMm * 2 >= Math.min(profile.heightMm, profile.widthMm)) {
    return `A ${profile.thicknessMm} mm wall leaves no bore in a ${profile.heightMm} × ${profile.widthMm} mm hollow section.`;
  }
  if (profile.kind === "i-beam" && (flange ?? profile.thicknessMm) * 2 >= profile.heightMm) return "An I-beam's two flanges fill its whole depth; give it a thinner flange or a deeper section.";
  if (profile.kind === "channel" && (flange ?? profile.thicknessMm) * 2 >= profile.heightMm) return "A channel's two flanges fill its whole depth; give it a thinner flange or a deeper section.";
  if (profile.kind === "angle" && (profile.thicknessMm >= profile.heightMm || profile.thicknessMm >= profile.widthMm)) return "An angle's thickness fills its whole leg; give it a thinner wall or longer legs.";
  return undefined;
}

/**
 * The closed loops of a profile's cross-section, in the profile's own frame with x across the width, y up the depth and the origin
 * at the centre of the bounding box. A hollow section returns its bore as a second loop with the same number of points in the same
 * order, which is what lets the member builder close its ends with a ring of triangles instead of triangulating a face with a hole.
 */
export interface WeldmentSection {
  readonly outerMm: readonly Point2[];
  /** The bore, for hollow sections only, with one point per outer point. */
  readonly innerMm?: readonly Point2[];
}

export type WeldmentSectionResult =
  | { readonly ok: true; readonly section: WeldmentSection }
  | { readonly ok: false; readonly message: string };

function rectangleLoop(halfWidth: number, halfHeight: number): readonly Point2[] {
  return [[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]];
}

function circleLoop(radius: number, segments: number): readonly Point2[] {
  return Array.from({ length: segments }, (_unused, step): Point2 => {
    const angle = (Math.PI * 2 * step) / segments;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  });
}

export function weldmentSection(profile: WeldmentProfile, tubeSegments = TUBE_SEGMENTS): WeldmentSectionResult {
  const problem = weldmentProfileProblem(profile);
  if (problem !== undefined) return { ok: false, message: problem };
  const halfWidth = profile.widthMm / 2;
  const halfHeight = profile.heightMm / 2;
  const wall = profile.thicknessMm;
  const flange = profile.flangeThicknessMm ?? wall;
  if (profile.kind === "round-tube") {
    return { ok: true, section: { outerMm: circleLoop(halfHeight, tubeSegments), innerMm: circleLoop(halfHeight - wall, tubeSegments) } };
  }
  if (profile.kind === "shs" || profile.kind === "rhs") {
    return { ok: true, section: { outerMm: rectangleLoop(halfWidth, halfHeight), innerMm: rectangleLoop(halfWidth - wall, halfHeight - wall) } };
  }
  if (profile.kind === "angle") {
    // An L with its heel at the bottom left of the bounding box, so the two legs lie on the box's own edges.
    return {
      ok: true,
      section: {
        outerMm: [
          [-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, -halfHeight + wall],
          [-halfWidth + wall, -halfHeight + wall], [-halfWidth + wall, halfHeight], [-halfWidth, halfHeight]
        ]
      }
    };
  }
  if (profile.kind === "channel") {
    // A U opening towards +x: the web runs up the left-hand side and the two flanges reach out from it.
    return {
      ok: true,
      section: {
        outerMm: [
          [-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, -halfHeight + flange],
          [-halfWidth + wall, -halfHeight + flange], [-halfWidth + wall, halfHeight - flange], [halfWidth, halfHeight - flange],
          [halfWidth, halfHeight], [-halfWidth, halfHeight]
        ]
      }
    };
  }
  // An I: both flanges across the full width with the web between them.
  return {
    ok: true,
    section: {
      outerMm: [
        [-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, -halfHeight + flange],
        [wall / 2, -halfHeight + flange], [wall / 2, halfHeight - flange], [halfWidth, halfHeight - flange],
        [halfWidth, halfHeight], [-halfWidth, halfHeight], [-halfWidth, halfHeight - flange],
        [-wall / 2, halfHeight - flange], [-wall / 2, -halfHeight + flange], [-halfWidth, -halfHeight + flange]
      ]
    }
  };
}

const loopArea = (loop: readonly Point2[]): number => {
  let twice = 0;
  for (let index = 0; index < loop.length; index += 1) {
    const a = loop[index]!;
    const b = loop[(index + 1) % loop.length]!;
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(twice) / 2;
};

/** The metal area of a profile's section, in square millimetres: the outer loop less the bore. */
export function weldmentSectionAreaMm2(section: WeldmentSection): number {
  return loopArea(section.outerMm) - (section.innerMm === undefined ? 0 : loopArea(section.innerMm));
}

/** Mass per metre of a profile, in kilograms, from its section area and the material's density. */
export function weldmentMassPerMetreKg(profile: WeldmentProfile, densityKgM3 = STEEL_DENSITY_KG_M3, tubeSegments = TUBE_SEGMENTS): number | undefined {
  const section = weldmentSection(profile, tubeSegments);
  if (!section.ok) return undefined;
  return weldmentSectionAreaMm2(section.section) * 1e-6 * densityKgM3;
}

/** Where the profile's section sits relative to the path the member follows. */
export type WeldmentAlignment = "centre" | "top" | "bottom" | "left" | "right" | "top-left" | "top-right" | "bottom-left" | "bottom-right";

/** The offset that moves a section so the named point of its bounding box, not its centre, sits on the member's path. */
export function alignmentOffsetMm(profile: WeldmentProfile, alignment: WeldmentAlignment): Point2 {
  const x = alignment.includes("left") ? profile.widthMm / 2 : alignment.includes("right") ? -profile.widthMm / 2 : 0;
  const y = alignment.includes("bottom") ? profile.heightMm / 2 : alignment.includes("top") ? -profile.heightMm / 2 : 0;
  return [x, y];
}
