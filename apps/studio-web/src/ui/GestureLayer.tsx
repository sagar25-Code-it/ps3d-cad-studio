import { useEffect } from "react";
import { setGestureCommandRunner } from "../gesture/command-bridge.js";
import { gestureUi, type GestureWorkspace } from "../gesture/gesture-store.js";
import { GestureDock } from "./GestureDock.js";
import { GestureGuide } from "./GestureGuide.js";
import { GestureHud } from "./GestureHud.js";

interface GestureLayerProps {
  readonly workspace: GestureWorkspace;
  /** The app's context-command runner: what the marking menu and the dock both run, by id. */
  readonly runCommand: (commandId: string) => void;
}

/**
 * Everything hand control draws outside the camera panel: the dock, the HUD and the guide. It shows nothing until work mode is on.
 * It also hands the shell's command runner to the dock and tells the store which workspace is open.
 */
export function GestureLayer({ workspace, runCommand }: GestureLayerProps): React.JSX.Element {
  useEffect(() => {
    setGestureCommandRunner(runCommand);
    return () => setGestureCommandRunner(undefined);
  }, [runCommand]);
  useEffect(() => {
    gestureUi.set({ workspace });
  }, [workspace]);
  return <>
    <GestureDock />
    <GestureHud />
    <GestureGuide />
  </>;
}
