import { useEffect, useId, useState } from "react";
import { conicLengthMm, conicShoulderPoint, isValidConicRho, CONIC_RHO_MAX, CONIC_RHO_MIN, type SketchEntity } from "../../../../../packages/workbench-core/src/index.js";
import { describeConicRho } from "../../../../../packages/workbench-sketch/src/conic-tool.js";
import { CommandIcon } from "../../ui/CommandIcon.js";
import { DerivedLength } from "./EntityDimensionFields.js";

type Conic = Extract<SketchEntity, { readonly kind: "conic" }>;

/** Reads the text of the rho field: a plain number from 0.01 to 0.99. */
export function readRhoText(text: string): { readonly ok: true; readonly rho: number } | { readonly ok: false; readonly message: string } {
  const cleaned = text.trim().replace(",", ".");
  if (cleaned === "") return { ok: false, message: "Type a number from 0.01 to 0.99." };
  const value = Number(cleaned);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/u.test(cleaned) || !Number.isFinite(value)) return { ok: false, message: `${text.trim()} is not a number. Type rho as a plain number such as 0.5.` };
  if (!isValidConicRho(value)) return { ok: false, message: `Rho must be between ${CONIC_RHO_MIN} and ${CONIC_RHO_MAX}: below 0.5 an ellipse arc, 0.5 a parabola, above 0.5 a hyperbola arc.` };
  return { ok: true, rho: Math.round(value * 10000) / 10000 };
}

/**
 * The inspector for a selected conic: its rho (editable; the shoulder handle on the canvas edits the same number), what kind of arc that makes,
 * its length and where its shoulder is. Rho is a property of the curve and not a solver dimension, so it is edited here and by its handle rather than driven by a constraint.
 */
export function ConicInspector({ entity, onSetRho, onMessage }: { readonly entity: Conic; readonly onSetRho: (rho: number) => void; readonly onMessage: (message: string) => void }): React.JSX.Element {
  const shown = String(Number(entity.rho.toFixed(4)));
  const [draft, setDraft] = useState(shown);
  useEffect(() => { setDraft(shown); }, [shown, entity.id]);
  const hintId = useId();
  const shoulder = conicShoulderPoint(entity);
  return <div className="dimension-stack">
    <form className="dimension-field" onSubmit={(event) => {
      event.preventDefault();
      const read = readRhoText(draft);
      if (!read.ok) { onMessage(`Rho: ${read.message}`); return; }
      if (read.rho === entity.rho) { onMessage(`Rho is already ${read.rho}.`); return; }
      onSetRho(read.rho);
    }}>
      <label><span>Rho</span><div>
        <input aria-label="Rho of the conic, a number from 0.01 to 0.99" aria-describedby={hintId} inputMode="decimal" autoComplete="off" spellCheck={false} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" title="Set rho: below 0.5 an ellipse arc, 0.5 a parabola, above 0.5 a hyperbola arc"><CommandIcon name="conic" />Apply</button>
      </div></label>
      <span className="sketch-sr-only" id={hintId}>A number from 0.01 to 0.99. Below 0.5 the curve is an ellipse arc, 0.5 a parabola, above 0.5 a hyperbola arc. You can also drag the handle on the curve's middle.</span>
    </form>
    <div className="derived-dimension"><span>Kind</span><strong>{describeConicRho(entity.rho)}</strong></div>
    <DerivedLength label="Arc length" valueMm={conicLengthMm(entity)} />
    <div className="derived-dimension"><span>Shoulder</span><strong>{`${Number(shoulder[0].toFixed(3))}, ${Number(shoulder[1].toFixed(3))}`}</strong></div>
  </div>;
}
