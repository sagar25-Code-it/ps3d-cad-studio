import { CommandIcon } from "./CommandIcon.js";

/** Which side panel a rail belongs to. */
export type PanelRailSide = "browser" | "inspector";

interface PanelRailProps {
  readonly side: PanelRailSide;
  /** The panel is collapsed to its rail. */
  readonly collapsed: boolean;
  readonly onToggle: () => void;
}

const RAIL = {
  browser: { icon: "layers", name: "Browser", show: "Show the model browser", hide: "Hide the model browser", controls: "model-browser-panel" },
  inspector: { icon: "inspect", name: "Properties", show: "Show the properties panel", hide: "Hide the properties panel", controls: undefined }
} as const;

/**
 * The handle that collapses one side panel and brings it back.
 *
 * At 1024 x 640 the browser and the inspector take about 500 px of a 1024 px window, which leaves under half the width for the model.
 * Collapsing one gives the canvas its width back; the panel leaves a 36 px rail behind carrying this button, so there is always something
 * visible to press to get it back. While the panel is open the same button sits in a strip the panel reserves at its top, so it covers none
 * of the panel's own content — one control, in one place, for both directions.
 *
 * Each rail is positioned against the workbench grid's own column lines (see .panel-rail in responsive.css), so it does not take a cell of
 * its own and the three panels keep their places. A rail is rendered next to the panel it belongs to, so tabbing runs browser rail, browser,
 * canvas, inspector, inspector rail. Below 981 px the panels stack into rows and are reached by scrolling the page, and the rails are
 * hidden, because there is nothing there to collapse.
 */
export function PanelRail(props: PanelRailProps): React.JSX.Element {
  const rail = RAIL[props.side];
  const label = props.collapsed ? rail.show : rail.hide;
  return <div className={`panel-rail panel-rail-${props.side}`}>
    <button
      type="button"
      className="panel-rail-button"
      aria-expanded={!props.collapsed}
      {...(rail.controls === undefined ? {} : { "aria-controls": rail.controls })}
      aria-label={label}
      title={label}
      onClick={props.onToggle}
    >
      <CommandIcon name={rail.icon} />
      <span className="panel-rail-name">{rail.name}</span>
    </button>
  </div>;
}
