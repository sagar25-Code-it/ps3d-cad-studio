import * as THREE from "three";

/**
 * Draggable point handles for a 3D path being drawn. Each handle is a point in space and the plane it may move in (a plane through the
 * point with the given normal: the face it was picked on, or the grid plane). The hit test and the drag arithmetic are pure functions
 * of "where is this point on screen" and "which ray is under the pointer", so they are exercised without a canvas; the viewport adapter
 * only supplies those two and draws the markers.
 */

export type Mm3 = readonly [number, number, number];

export interface ViewportPointHandle {
  /** The caller's index for the handle (the row of the path). */
  readonly id: number;
  readonly pointMm: Mm3;
  /** The plane the point moves in: through the point, perpendicular to this (need not be unit length). */
  readonly planeNormalMm: Mm3;
}

export interface ViewportPointDrag {
  readonly phase: "start" | "move" | "end" | "cancel";
  readonly id: number;
  /** Where the handle is now (its start position for "start" and "cancel"). */
  readonly pointMm: Mm3;
  readonly shiftKey: boolean;
}

export interface ScreenRay {
  readonly originMm: Mm3;
  readonly directionMm: Mm3;
}

/** The pick radius in screen pixels: a marker is small, the target around it is not. */
export const POINT_HANDLE_PICK_RADIUS_PX = 11;

/** The handle nearest to the pointer within the pick radius (a tie goes to the later one, which is drawn on top), or undefined. */
export function hitPointHandle(handles: readonly ViewportPointHandle[], toScreen: (pointMm: Mm3) => readonly [number, number] | undefined, client: readonly [number, number], radiusPx = POINT_HANDLE_PICK_RADIUS_PX): ViewportPointHandle | undefined {
  let best: ViewportPointHandle | undefined;
  let bestDistance = radiusPx;
  for (const handle of handles) {
    const at = toScreen(handle.pointMm);
    if (at === undefined) continue;
    const distance = Math.hypot(at[0] - client[0], at[1] - client[1]);
    if (distance <= bestDistance) { bestDistance = distance; best = handle; }
  }
  return best;
}

/** Where a ray meets the plane through `planePointMm` with normal `normalMm`; undefined when it runs parallel to it or the plane is behind the ray. */
export function rayPlanePoint(ray: ScreenRay, planePointMm: Mm3, normalMm: Mm3): Mm3 | undefined {
  const size = Math.hypot(normalMm[0], normalMm[1], normalMm[2]);
  if (size < 1e-12) return undefined;
  const n: Mm3 = [normalMm[0] / size, normalMm[1] / size, normalMm[2] / size];
  const denominator = ray.directionMm[0] * n[0] + ray.directionMm[1] * n[1] + ray.directionMm[2] * n[2];
  if (Math.abs(denominator) < 1e-9) return undefined;
  const t = ((planePointMm[0] - ray.originMm[0]) * n[0] + (planePointMm[1] - ray.originMm[1]) * n[1] + (planePointMm[2] - ray.originMm[2]) * n[2]) / denominator;
  if (t < 0) return undefined;
  return [ray.originMm[0] + ray.directionMm[0] * t, ray.originMm[1] + ray.directionMm[1] * t, ray.originMm[2] + ray.directionMm[2] * t];
}

/**
 * The axis plane most nearly facing a camera at this azimuth and elevation (degrees): the plane a free point is placed in when the
 * pointer is over empty space (looking down gives the XY plane, from the front the XZ plane, from the side the YZ plane). The result is a
 * unit normal along a world axis, pointing towards the camera.
 */
export function principalPlaneNormal(azimuthDeg: number, elevationDeg: number): Mm3 {
  const az = azimuthDeg * Math.PI / 180;
  const el = elevationDeg * Math.PI / 180;
  const toCamera: Mm3 = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
  const index = Math.abs(toCamera[0]) >= Math.abs(toCamera[1]) && Math.abs(toCamera[0]) >= Math.abs(toCamera[2]) ? 0 : Math.abs(toCamera[1]) >= Math.abs(toCamera[2]) ? 1 : 2;
  const sign = toCamera[index]! < 0 ? -1 : 1;
  return [index === 0 ? sign : 0, index === 1 ? sign : 0, index === 2 ? sign : 0];
}

/** A coordinate rounded to the nearest multiple of a grid step (a step of zero or less leaves it as it is). */
export function snapToStep(value: number, stepMm: number): number {
  if (!(stepMm > 0) || !Number.isFinite(value)) return value;
  const snapped = Math.round(value / stepMm) * stepMm;
  return Object.is(snapped, -0) ? 0 : Number(snapped.toFixed(9));
}

const COLOR = "#ffd166";
const HOT_COLOR = "#ffffff";

/** The markers: one small sphere per handle, drawn over the model. */
export class PointHandleLayer {
  readonly group = new THREE.Group();
  #handles: readonly ViewportPointHandle[] = [];
  #hot: number | undefined;

  constructor() {
    this.group.visible = false;
    this.group.userData["ps3dExchangeHelper"] = true;
  }

  get handles(): readonly ViewportPointHandle[] {
    return this.#handles;
  }

  get hot(): number | undefined {
    return this.#hot;
  }

  /** Replaces the handles. The markers are only rebuilt when the set of ids changes; a handle that merely moved is placed again by `layout`. */
  set(handles: readonly ViewportPointHandle[]): void {
    const same = handles.length === this.#handles.length && handles.every((handle, index) => handle.id === this.#handles[index]?.id);
    this.#handles = handles;
    if (!same) this.#rebuild();
  }

  setHot(id: number | undefined): void {
    if (id === this.#hot) return;
    this.#hot = id;
    this.group.children.forEach((child, index) => {
      const mesh = child as THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
      mesh.material.color.set(this.#handles[index]?.id === id ? HOT_COLOR : COLOR);
    });
  }

  /** Places the markers; `unitScale` is the size of a marker in scene units (about the same picture size at every zoom). */
  layout(unitScale: number): void {
    this.group.visible = this.#handles.length > 0;
    this.group.children.forEach((child, index) => {
      const handle = this.#handles[index];
      if (handle === undefined) return;
      child.position.set(handle.pointMm[0] / 1000, handle.pointMm[1] / 1000, handle.pointMm[2] / 1000);
      child.scale.setScalar(unitScale);
    });
  }

  dispose(): void {
    this.#clear();
  }

  #clear(): void {
    for (const child of [...this.group.children]) {
      const mesh = child as THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
      mesh.geometry.dispose();
      mesh.material.dispose();
      this.group.remove(child);
    }
  }

  #rebuild(): void {
    this.#clear();
    for (const handle of this.#handles) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({ color: handle.id === this.#hot ? HOT_COLOR : COLOR, depthTest: false, transparent: true, opacity: 0.95 }));
      mesh.renderOrder = 23;
      mesh.userData["ps3dExchangeHelper"] = true;
      this.group.add(mesh);
    }
  }
}
