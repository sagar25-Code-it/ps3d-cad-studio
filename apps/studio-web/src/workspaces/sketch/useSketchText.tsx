import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SketchTextEntity, Vec2, WorkbenchSketch } from "../../../../../packages/workbench-core/src/index.js";
import type { SketchEditPlan } from "../../../../../packages/workbench-sketch/src/edit-tools.js";
import type { SketchLengthUnit } from "../../../../../packages/workbench-sketch/src/sketch-units.js";
import {
  convertTextFields,
  defaultTextFields,
  describeTextEntity,
  findTextEntity,
  planEditText,
  planExplodeText,
  planPlaceText,
  readTextFields,
  textEntityFrom,
  textFieldsOf,
  type TextFields
} from "../../../../../packages/workbench-sketch/src/text-plans.js";
import { menuHost } from "../../ui/TimelineBar.js";
import { SketchTextPanel } from "./SketchTextPanel.js";
import { placeTextPanel, type TextPanelBox } from "./text-panel-placement.js";

/**
 * The state behind the sketch Text tool and its panel, kept out of SketchWorkspace.tsx. Placing a text (a click with the Text tool),
 * editing it (the panel, a double-click, the Edit text button), exploding it and the ghost that shows what the panel's values would
 * draw all live here. Every change to the sketch is one `apply-sketch-edit` through `applyEdit`, so each is one Undo step.
 */
export interface SketchTextBridge {
  readonly sketch: WorkbenchSketch;
  readonly unit: SketchLengthUnit;
  /** The Text tool is the active tool. */
  readonly toolActive: boolean;
  /** An older text (curves with a text record) is being edited in the palette: the new panel keeps out of its way. */
  readonly legacyEditing: boolean;
  /** "Draw as construction" is on: new text is construction geometry. */
  readonly construction: boolean;
  readonly selectionIds: readonly string[];
  /** The pointer's place in the sketch while it is over the canvas, for the ghost of the text about to be placed. */
  readonly pointerAt: Vec2 | undefined;
  readonly stageRef: React.RefObject<HTMLElement | null>;
  readonly newId: (prefix: "entity" | "constraint") => string;
  readonly applyEdit: (plan: SketchEditPlan) => boolean | void;
  readonly message: (text: string) => void;
  readonly select: (ids: readonly string[]) => void;
  /** Leaves the Text tool (back to Select). */
  readonly leaveTool: () => void;
}

export interface SketchTextController {
  /** The panel, to render anywhere in the workspace (it is placed in the app root by itself); null when it is closed. */
  readonly panel: React.ReactNode;
  /** The text the panel's values would draw, for a preview on the canvas. */
  readonly ghost: SketchTextEntity | undefined;
  /** The id of the text being edited. */
  readonly editingId: string | null;
  /** A click with the Text tool: places a text at `anchor` with the panel's values. */
  readonly place: (anchor: Vec2) => void;
  /** Opens the panel on a placed text. */
  readonly edit: (entity: SketchTextEntity) => void;
  /** Opens the panel on the text with this id; false when there is no such text. */
  readonly editById: (id: string) => boolean;
}

export function useSketchText(bridge: SketchTextBridge): SketchTextController {
  const { sketch, unit } = bridge;
  const [fields, setFields] = useState<TextFields>(() => defaultTextFields(unit));
  const [editId, setEditId] = useState<string | null>(null);
  const [box, setBox] = useState<TextPanelBox | undefined>(undefined);
  const entity = findTextEntity(sketch, editId);
  const seen = useRef<string | null>(null);
  const previousUnit = useRef(unit);

  // The length fields follow the document's unit.
  useEffect(() => {
    if (previousUnit.current === unit) return;
    const from = previousUnit.current;
    previousUnit.current = unit;
    setFields((current) => convertTextFields(current, from, unit));
  }, [unit]);
  // A text that is gone (Undo took it back, it was deleted) closes edit mode; one that was only just placed is waited for.
  useEffect(() => {
    if (editId === null) { seen.current = null; return; }
    if (entity !== undefined) { seen.current = editId; return; }
    if (seen.current === editId) { seen.current = null; setEditId(null); }
  }, [editId, entity]);
  // Choosing something else in the sketch ends the edit.
  const only = bridge.selectionIds.length === 1 ? bridge.selectionIds[0] : undefined;
  useEffect(() => {
    if (editId !== null && only !== editId && seen.current === editId) setEditId(null);
  }, [only, editId]);

  const visible = entity !== undefined || (bridge.toolActive && !bridge.legacyEditing);
  const editing = entity !== undefined;

  // The panel is fixed to the window and placed from the canvas; it follows a resized window.
  useLayoutEffect(() => {
    if (!visible) { setBox(undefined); return undefined; }
    const measure = (): void => {
      const stage = bridge.stageRef.current;
      if (stage === null) return;
      setBox(placeTextPanel({ stage: stage.getBoundingClientRect(), viewport: { width: window.innerWidth, height: window.innerHeight } }));
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [visible, bridge.stageRef]);

  const settings = useMemo(() => readTextFields(fields, unit), [fields, unit]);

  const ghost = useMemo((): SketchTextEntity | undefined => {
    if (!visible || !settings.ok) return undefined;
    if (entity !== undefined) {
      const drawn = textEntityFrom(entity.id, entity.position, settings.value, entity.construction, entity.visible);
      // Nothing to preview while the values are the text's own.
      return JSON.stringify(drawn) === JSON.stringify(entity) ? undefined : { ...drawn, id: `${entity.id}~ghost` };
    }
    return bridge.pointerAt === undefined ? undefined : textEntityFrom("entity:text-ghost", bridge.pointerAt, settings.value, bridge.construction);
  }, [visible, settings, entity, bridge.pointerAt, bridge.construction]);

  const edit = (target: SketchTextEntity): void => {
    setFields(textFieldsOf(target, unit));
    seen.current = null;
    setEditId(target.id);
    bridge.select([target.id]);
    bridge.message(`Editing ${describeTextEntity(target, unit)}: change it in the Text panel and press Apply.`);
  };
  const editById = (id: string): boolean => {
    const target = findTextEntity(sketch, id);
    if (target === undefined) return false;
    edit(target);
    return true;
  };

  const place = (anchor: Vec2): void => {
    if (!settings.ok) { bridge.message(settings.diagnostics[0]?.message ?? "Check the text settings."); return; }
    const planned = planPlaceText({ sketch, newId: bridge.newId }, anchor, settings.value, bridge.construction);
    if (!planned.ok) { bridge.message(planned.diagnostics[0]?.message ?? "The text was rejected."); return; }
    if (bridge.applyEdit(planned.value.plan) === false) return;
    seen.current = null;
    setEditId(planned.value.entityId);
    bridge.select([planned.value.entityId]);
    bridge.message(`Placed the text "${settings.value.text.replace(/\s*\n\s*/gu, " ").slice(0, 30)}". Change it in the Text panel, drag its anchor to move it, or click again to place another.`);
  };

  const apply = (): void => {
    if (entity === undefined) return;
    if (!settings.ok) { bridge.message(settings.diagnostics[0]?.message ?? "Check the text settings."); return; }
    const planned = planEditText(sketch, entity.id, settings.value);
    if (!planned.ok) { bridge.message(planned.diagnostics[0]?.message ?? "The text was not changed."); return; }
    if (bridge.applyEdit(planned.value) !== false) bridge.message("Updated the text.");
  };

  const explode = (): void => {
    if (entity === undefined) return;
    const planned = planExplodeText({ sketch, newId: bridge.newId }, entity.id);
    if (!planned.ok) { bridge.message(planned.diagnostics[0]?.message ?? "The text could not be exploded."); return; }
    if (bridge.applyEdit(planned.value) === false) return;
    seen.current = null;
    setEditId(null);
    bridge.select([]);
    bridge.message(`Exploded the text into ${planned.value.addEntities.length} curves. Undo brings the text back.`);
  };

  const close = (): void => {
    setEditId(null);
    if (bridge.toolActive) bridge.leaveTool();
  };

  // In the browser the panel is mounted at the app root (no ancestor can clip it); a server render has no window, so it stays in place.
  const element = visible
    ? <SketchTextPanel mode={editing ? "edit" : "new"} fields={fields} unit={unit} entity={entity} box={box} toolActive={bridge.toolActive} onChange={setFields} onApply={apply} onExplode={explode} onClose={close} />
    : null;
  const panel = element === null || globalThis.document === undefined ? element : createPortal(element, menuHost(bridge.stageRef.current));

  return { panel, ghost, editingId: entity === undefined ? null : entity.id, place, edit, editById };
}
