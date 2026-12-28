import { useEffect, useState, useSyncExternalStore } from "react";
import { modelRebuild } from "../rebuild/rebuild-client.js";

/** A rebuild shorter than this shows nothing, so ordinary edits do not flash a notice. */
const SHOW_AFTER_MS = 400;

/** Says that a solid is being built, for how long, and offers to stop it. The page stays usable underneath. */
export function RebuildNotice(): React.JSX.Element | null {
  const { pending, since } = useSyncExternalStore(modelRebuild.subscribe, modelRebuild.state);
  const [elapsedMs, setElapsedMs] = useState(0);
  useEffect(() => {
    setElapsedMs(0);
    if (since === undefined) return undefined;
    const timer = window.setInterval(() => setElapsedMs(Date.now() - since), 200);
    return () => window.clearInterval(timer);
  }, [since]);
  if (pending === 0 || elapsedMs < SHOW_AFTER_MS) return null;
  return (
    <div className="rebuild-notice">
      <span className="rebuild-notice-spinner" aria-hidden="true" />
      <span role="status">Rebuilding the model</span>
      <span className="rebuild-notice-time" aria-hidden="true">{Math.floor(elapsedMs / 1000)} s</span>
      <button type="button" onClick={() => modelRebuild.cancel()}>Cancel</button>
    </div>
  );
}
