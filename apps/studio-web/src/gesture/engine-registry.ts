import type { GestureEngine, GestureSettings } from "./contract.js";

/**
 * Where the pure gesture engine plugs in. The engine (createGestureEngine) is built against contract.ts by a separate package; the
 * app code only ever asks this registry for an engine, so the engine can arrive after the packages are merged with one line:
 *
 *   registerGestureEngineFactory((settings) => createGestureEngine(settings));
 *
 * Until a factory is registered, work mode says so and stays off (the Work tab is disabled) rather than looking live and doing
 * nothing. Tests register a stub engine here.
 */

export type GestureEngineFactory = (settings: Partial<GestureSettings>) => GestureEngine;

let factory: GestureEngineFactory | undefined;
const listeners = new Set<() => void>();

export function registerGestureEngineFactory(next: GestureEngineFactory | undefined): void {
  factory = next;
  for (const listener of [...listeners]) listener();
}

export function gestureEngineAvailable(): boolean {
  return factory !== undefined;
}

/** A new engine, or undefined while none is registered. Each camera session gets its own, so state never leaks between sessions. */
export function createRegisteredGestureEngine(settings: Partial<GestureSettings> = {}): GestureEngine | undefined {
  return factory?.(settings);
}

export function subscribeGestureEngineRegistry(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
