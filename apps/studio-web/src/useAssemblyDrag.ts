import { useEffect, useRef, type RefObject } from "react";
import type { ThreeViewportAdapter } from "../../../packages/viewport-three/src/index.js";
import type { AssemblyIntent, AssemblyJoint } from "../../../packages/workbench-core/src/index.js";
import { draggableJoint, draggedMotion, jointDragHandle } from "./assembly-drag.js";

interface AssemblyDragOptions {
  readonly viewportRef: RefObject<ThreeViewportAdapter | undefined>;
  /** False outside the assembly workspace and while the view is exploded, when an arrow would sit in the wrong place. */
  readonly enabled: boolean;
  /** The assembly as it is drawn, a drag preview included, so the arrow follows the part it is moving. */
  readonly assembly: AssemblyIntent;
  readonly selectedId: string | null;
  readonly freedomIndex: number;
  /**
   * The values the live part preview redraws on. It takes the arrow down when they change, so the arrow is put back
   * then too. Always three entries, because a hook's dependency list may not change length.
   */
  readonly resetOn: readonly [unknown, unknown, unknown];
  readonly onPreview: (jointId: string, motion: readonly number[]) => void;
  readonly onCommit: (jointId: string, motion: readonly number[]) => void;
  readonly onCancel: () => void;
}

/** Shows the drag arrow of the joint in hand and turns pulls on it into previews and, on release, one edit. */
export function useAssemblyDrag(options: AssemblyDragOptions): void {
  const { viewportRef, enabled, assembly, selectedId, freedomIndex, resetOn } = options;
  const latest = useRef(options);
  latest.current = options;
  const drag = useRef<{ readonly joint: AssemblyJoint; readonly freedomIndex: number; readonly motionPerMm: number } | undefined>(undefined);
  const shown = useRef(false);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === undefined) return;
    const joint = enabled ? draggableJoint(assembly, selectedId) : undefined;
    const index = joint === undefined ? 0 : Math.min(freedomIndex, joint.motion.length - 1);
    const handle = joint === undefined ? undefined : jointDragHandle(assembly, joint, index);
    if (joint === undefined || handle === undefined) {
      // Another command may be using the arrow, so it is only taken down if this hook put it up.
      if (shown.current) { shown.current = false; viewport.setPreviewHandle(null); }
      return;
    }
    shown.current = true;
    viewport.setPreviewHandle({
      anchorMm: handle.anchorMm,
      directionMm: handle.directionMm,
      tipDistanceMm: handle.tipDistanceMm,
      onDrag: (event) => {
        // The values of the press are kept for the whole drag: the arrow itself moves as the part does.
        if (event.phase === "start") { drag.current = { joint, freedomIndex: index, motionPerMm: handle.motionPerMm }; return; }
        const held = drag.current;
        if (held === undefined) return;
        if (event.phase === "cancel") { drag.current = undefined; latest.current.onCancel(); return; }
        const motion = draggedMotion(held.joint, held.freedomIndex, held.joint.motion, held.motionPerMm, event.deltaMm, event.shiftKey);
        if (event.phase === "move") { latest.current.onPreview(held.joint.id, motion); return; }
        drag.current = undefined;
        latest.current.onCommit(held.joint.id, motion);
      }
    });
  }, [viewportRef, enabled, assembly, selectedId, freedomIndex, ...resetOn]);
}
