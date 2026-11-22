/**
 * How the gesture dock runs a real command without importing the app shell. The shell registers its context-command runner (the one
 * the marking menu and the context menu use, so a dock button and a menu entry are the same command) and the dock calls it by id.
 */

export type GestureCommandRunner = (commandId: string) => void;

let runner: GestureCommandRunner | undefined;

export function setGestureCommandRunner(next: GestureCommandRunner | undefined): void {
  runner = next;
}

/** Runs a command by its context-command id. False when the shell has not registered a runner (nothing was run). */
export function runGestureCommand(commandId: string): boolean {
  if (runner === undefined) return false;
  runner(commandId);
  return true;
}
