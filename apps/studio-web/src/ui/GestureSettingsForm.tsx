import { DEFAULT_GESTURE_APP_SETTINGS, GESTURE_SETTING_LIMITS, normalizeGestureSettings, type GestureAppSettings } from "../gesture/gesture-settings.js";

interface GestureSettingsFormProps {
  readonly settings: GestureAppSettings;
  readonly onChange: (settings: GestureAppSettings) => void;
}

/** The settings of hand control (dominant hand, active zone, magnetism, swipe undo and redo, sensitivity), saved in this browser. */
export function GestureSettingsForm({ settings, onChange }: GestureSettingsFormProps): React.JSX.Element {
  const set = (patch: Partial<GestureAppSettings>): void => onChange(normalizeGestureSettings({ ...settings, ...patch }));
  const zone = GESTURE_SETTING_LIMITS.activeZone;
  const magnet = GESTURE_SETTING_LIMITS.magnetismPx;
  const sensitivity = GESTURE_SETTING_LIMITS.sensitivity;
  return <fieldset className="gesture-settings">
    <legend>Hand control settings</legend>
    <div className="gesture-settings-row" role="group" aria-label="Dominant hand">
      <span>Pointer hand</span>
      <div className="gesture-settings-choice">
        <button type="button" aria-pressed={settings.dominantHand === "right"} onClick={() => set({ dominantHand: "right" })}>Right</button>
        <button type="button" aria-pressed={settings.dominantHand === "left"} onClick={() => set({ dominantHand: "left" })}>Left</button>
      </div>
    </div>
    <label className="gesture-settings-row">
      <span>Active zone <output>{Math.round(settings.activeZone * 100)}%</output></span>
      <input type="range" min={zone.min} max={zone.max} step={zone.step} value={settings.activeZone} onChange={(event) => set({ activeZone: Number(event.target.value) })} />
      <small>Share of the camera picture that reaches the whole screen. Smaller means less arm travel.</small>
    </label>
    <label className="gesture-settings-row">
      <span>Magnetism <output>{settings.magnetismPx} px</output></span>
      <input type="range" min={magnet.min} max={magnet.max} step={magnet.step} value={settings.magnetismPx} onChange={(event) => set({ magnetismPx: Number(event.target.value) })} />
      <small>How far the sketch reaches for points and curves while hand control is on (mouse: 9 px).</small>
    </label>
    <label className="gesture-settings-row">
      <span>Sensitivity <output>{settings.sensitivity.toFixed(1)}x</output></span>
      <input type="range" min={sensitivity.min} max={sensitivity.max} step={sensitivity.step} value={settings.sensitivity} onChange={(event) => set({ sensitivity: Number(event.target.value) })} />
      <small>Camera speed and how closely the cursor follows the fingertip.</small>
    </label>
    <label className="gesture-settings-check">
      <input type="checkbox" checked={settings.swipeUndoRedo} onChange={(event) => set({ swipeUndoRedo: event.target.checked })} />
      <span>Palm swipe left / right = Undo / Redo</span>
    </label>
    <button type="button" className="gesture-settings-reset" onClick={() => onChange(DEFAULT_GESTURE_APP_SETTINGS)}>Reset to defaults</button>
  </fieldset>;
}
