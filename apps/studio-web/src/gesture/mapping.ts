/** Mapping from camera-frame coordinates to work-area fractions: the centred active zone is stretched over the whole work area and x is mirrored. */

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export interface Point2 {
  readonly x: number;
  readonly y: number;
}

/** Not clamped: callers filter first and clamp last, so a hand at the edge of the zone does not distort the filter. */
export function mapToWorkArea(x: number, y: number, activeZone: number, mirrorX: boolean): Point2 {
  const zone = clamp(Number.isFinite(activeZone) ? activeZone : 1, 0.4, 1);
  const mappedX = (x - 0.5) / zone + 0.5;
  const mappedY = (y - 0.5) / zone + 0.5;
  return { x: mirrorX ? 1 - mappedX : mappedX, y: mappedY };
}
