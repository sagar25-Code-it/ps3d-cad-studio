import type { WorkbenchProject } from "../../../../packages/workbench-core/src/index.js";

/**
 * Whether two states hold the same design. Which workspace is open is where the user is looking, not part of the design,
 * so switching tabs while a solid builds does not throw the result away. Every other field is compared by identity,
 * because the project is never changed in place: an edit, an undo or a redo replaces the field it touches.
 */
export function sameDesign(first: WorkbenchProject, second: WorkbenchProject): boolean {
  if (first === second) return true;
  const a = first as unknown as Record<string, unknown>;
  const b = second as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (key !== "activeWorkspace" && a[key] !== b[key]) return false;
  return true;
}

/** A result worked out from `started`, moved to the workspace the user is in now if they moved while it was built. */
export function onCurrentView(result: WorkbenchProject, started: WorkbenchProject, current: WorkbenchProject): WorkbenchProject {
  return current.activeWorkspace === started.activeWorkspace ? result : { ...result, activeWorkspace: current.activeWorkspace };
}
