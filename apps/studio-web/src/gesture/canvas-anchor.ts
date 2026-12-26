import { useCallback, useLayoutEffect, useState } from "react";
import type { Rect } from "./dispatch.js";

/**
 * Where the camera panel and its launcher sit: at the bottom left of the working canvas, above the timeline strip, inside the window.
 * They are fixed-position (so no ancestor can clip them) and placed from the canvas's measured rectangle, so they cover neither the
 * project tree nor the timeline.
 */

export interface PanelAnchor {
  /** Pixels from the window's left edge. */
  readonly left: number;
  /** Pixels from the window's bottom edge. */
  readonly bottom: number;
}

export interface AnchorInput {
  readonly canvas: Rect | undefined;
  /** The top edge of the timeline strip, when it is showing. */
  readonly timelineTop: number | undefined;
  readonly windowWidth: number;
  readonly windowHeight: number;
  readonly panelWidth: number;
}

const GAP = 12;

export function anchorFor(input: AnchorInput): PanelAnchor {
  const maxLeft = Math.max(GAP, input.windowWidth - input.panelWidth - GAP);
  const left = Math.min(maxLeft, Math.max(GAP, (input.canvas?.left ?? 0) + GAP));
  const canvasBottom = input.canvas === undefined ? input.windowHeight : input.canvas.top + input.canvas.height;
  const edge = Math.min(input.windowHeight, canvasBottom, input.timelineTop ?? input.windowHeight);
  return { left: Math.round(left), bottom: Math.round(Math.max(GAP, input.windowHeight - edge + GAP)) };
}

function rectOf(element: Element | null): Rect | undefined {
  if (element === null) return undefined;
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, width: box.width, height: box.height };
}

export function measureAnchor(panelWidth: number): PanelAnchor {
  const canvas = rectOf(document.querySelector("canvas.model-canvas") ?? document.querySelector("svg[data-sketch-canvas]"));
  const timeline = document.querySelector(".timeline-bar");
  return anchorFor({ canvas, timelineTop: timeline === null ? undefined : timeline.getBoundingClientRect().top, windowWidth: window.innerWidth, windowHeight: window.innerHeight, panelWidth });
}

/** The anchor, measured after every render of the workspace it follows and whenever the window changes size. */
export function useCanvasAnchor(panelWidth: number, key: string): PanelAnchor {
  const [anchor, setAnchor] = useState<PanelAnchor>({ left: 12, bottom: 96 });
  const measure = useCallback((): void => {
    const next = measureAnchor(panelWidth);
    setAnchor((current) => (current.left === next.left && current.bottom === next.bottom ? current : next));
  }, [panelWidth]);
  useLayoutEffect(() => {
    measure();
    const frame = window.requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
    };
  }, [measure, key]);
  return anchor;
}
