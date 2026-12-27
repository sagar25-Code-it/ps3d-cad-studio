import { useEffect, useState } from "react";
import type {
  DrawingDatumScheme,
  DrawingDisplayStyle,
  DrawingDraftingStandard,
  DrawingSettings,
  DrawingViewPreset,
  ProductionDrawing
} from "../../../../packages/workbench-core/src/index.js";
import type { DrawingArtifact, DrawingGdtFrameRecord } from "../../../../packages/workbench-drawing/src/index.js";
import { CapabilityBadge } from "../ui/CapabilityBadge.js";
import { CommandIcon } from "../ui/CommandIcon.js";
import { PLATE_SHEET_VALUE, type BuiltDrawing, type DrawingExportKind, type DrawingSourceOption } from "../drawing-production.js";
import { ProductionDrawingWorkspace } from "./ProductionDrawingWorkspace.js";

export interface DrawingWorkspaceProps {
  readonly settings: DrawingSettings;
  readonly artifact: DrawingArtifact;
  readonly onSheet: (sheet: DrawingSettings["sheet"]) => void;
  readonly onProjection: (projection: DrawingSettings["projection"]) => void;
  readonly onScale: (scale: DrawingSettings["scale"]) => void;
  readonly onDimensions: (show: boolean) => void;
  readonly onViewPreset: (preset: DrawingViewPreset) => void;
  readonly onDisplayStyle: (style: DrawingDisplayStyle) => void;
  readonly onSectionView: (show: boolean) => void;
  readonly onDraftingStandard: (standard: DrawingDraftingStandard) => void;
  readonly onGdt: (show: boolean) => void;
  readonly onDatumScheme: (scheme: DrawingDatumScheme) => void;
  readonly onGdtSpecification: (positionMm: number, flatnessMm: number, perpendicularityMm: number) => void;
  readonly onGeneralTolerance: (linearMm: number, angularDeg: number) => void;
  readonly onNotes: (notes: string) => void;
  readonly onTitleBlock: (fields: TitleBlockFields) => void;
  /** Everything the open project can be drawn from. */
  readonly sources?: readonly DrawingSourceOption[];
  readonly onSource?: (value: string) => void;
  /** Present when the sheet is a production drawing of the model and not the built-in plate sheet. */
  readonly production?: ProductionSheet;
}

export interface TitleBlockFields {
  readonly drawingNumber: string;
  readonly revisionTag: string;
  readonly drawnBy: string;
  readonly checkedBy: string;
  readonly approvedBy: string;
  readonly organization: string;
}

/** The production drawing on screen and the ways to change it. */
export interface ProductionSheet {
  readonly drawing: ProductionDrawing;
  readonly built: BuiltDrawing;
  readonly sheetIndex: number;
  readonly onSheetIndex: (index: number) => void;
  /** Saves a changed drawing; false when the project refused it. */
  readonly onChange: (drawing: ProductionDrawing, label: string) => boolean;
  readonly onExport: (kind: DrawingExportKind) => void;
}

export function DrawingWorkspace(props: DrawingWorkspaceProps): React.JSX.Element {
  return props.production === undefined
    ? <PlateDrawingWorkspace {...props} />
    : <ProductionDrawingWorkspace {...props} production={props.production} />;
}

/** The sheet the centred-bore generator draws from the built-in plate's feature intent. */
function PlateDrawingWorkspace(props: DrawingWorkspaceProps): React.JSX.Element {
  const [positionTolerance, setPositionTolerance] = useState(String(props.settings.gdtPositionToleranceMm ?? 0.2));
  const [flatnessTolerance, setFlatnessTolerance] = useState(String(props.settings.gdtFlatnessToleranceMm ?? 0.1));
  const [perpendicularityTolerance, setPerpendicularityTolerance] = useState(String(props.settings.gdtPerpendicularityToleranceMm ?? 0.1));
  useEffect(() => setPositionTolerance(String(props.settings.gdtPositionToleranceMm ?? 0.2)), [props.settings.gdtPositionToleranceMm]);
  useEffect(() => setFlatnessTolerance(String(props.settings.gdtFlatnessToleranceMm ?? 0.1)), [props.settings.gdtFlatnessToleranceMm]);
  useEffect(() => setPerpendicularityTolerance(String(props.settings.gdtPerpendicularityToleranceMm ?? 0.1)), [props.settings.gdtPerpendicularityToleranceMm]);
  const applyGdt = (): void => {
    const position = Number(positionTolerance);
    const flatness = Number(flatnessTolerance);
    const perpendicularity = Number(perpendicularityTolerance);
    if ([positionTolerance, flatnessTolerance, perpendicularityTolerance].every((value) => value.trim() !== "") && [position, flatness, perpendicularity].every(Number.isFinite)) props.onGdtSpecification(position, flatness, perpendicularity);
  };
  return <>
    <section className="workspace-canvas drawing-stage" aria-label="Standards-aware technical drawing preview">
      <div className="drawing-sheet" dangerouslySetInnerHTML={{ __html: props.artifact.svg }} />
      <div className="canvas-hud drawing-hud">
        <span>{props.settings.sheet}</span>
        <span>{props.artifact.fitAdjusted ? `FIT 1:${formatScale(props.artifact.effectiveScale)}` : `1:${props.settings.scale}`}</span>
        <span>{props.settings.projection}</span>
        <span>{props.artifact.draftingStandard}</span>
        <span>{props.artifact.dimensionCount} DIM</span>
        <span>{props.artifact.gdtFrameCount} FCF</span>
        <strong>{props.artifact.viewCount} linked views</strong>
      </div>
    </section>
    <aside className="inspector-panel drawing-inspector" aria-label="Drawing inspector">
      <div className="inspector-title"><div><p>Engineering drawing</p><h2>{props.settings.title}</h2></div><CapabilityBadge level="preview" /></div>

      {props.sources !== undefined && <section className="inspector-section"><header><strong>Draw</strong><span>PLATE SHEET</span></header>
        <label className="field-row"><span>Source</span><select aria-label="What to draw" value={PLATE_SHEET_VALUE} onChange={(event) => props.onSource?.(event.target.value)}>{props.sources.map((source) => <option key={source.value} value={source.value}>{source.label}</option>)}</select></label>
        <p className="tolerance-copy">This sheet draws the built-in centred-bore plate. Choose the part, a body or the assembly to make a drawing of your own model.</p>
      </section>}

      <section className="drawing-generation-card" aria-label="Associative generation summary">
        <div className="drawing-generation-icon"><CommandIcon name="auto-view" /></div>
        <div><span>ASSOCIATIVE VIEW CHAIN</span><strong>Base → projected → section</strong><small>{props.artifact.viewCount} views · {props.artifact.dimensionCount} selected dimensions · {props.artifact.datumCount} authored datums</small></div>
        <b aria-label="Generation ready">✓</b>
      </section>

      <section className="inspector-section"><header><strong>Drawing method</strong><span>MODEL LINKED</span></header>
        <label className="field-row"><span>Drafting basis</span><select aria-label="Drafting standard" value={props.artifact.draftingStandard} onChange={(event) => props.onDraftingStandard(event.target.value as DrawingDraftingStandard)}><option value="ASME">ASME basis</option><option value="ISO">ISO basis</option></select></label>
        <label className="field-row"><span>View layout</span><select aria-label="Automatic view layout" value={props.artifact.viewPreset} onChange={(event) => props.onViewPreset(event.target.value as DrawingViewPreset)}><option value="automatic-4-view">Base + 2 projected + iso</option><option value="orthographic-3-view">Base + 2 projected</option><option value="front-only">Base front only</option></select></label>
        <label className="field-row"><span>Projection</span><select value={props.settings.projection} onChange={(event) => props.onProjection(event.target.value as DrawingSettings["projection"])}><option value="third-angle">Third angle</option><option value="first-angle">First angle</option></select></label>
        <label className="field-row"><span>Edge display</span><select aria-label="Drawing edge display" value={props.artifact.displayStyle} onChange={(event) => props.onDisplayStyle(event.target.value as DrawingDisplayStyle)}><option value="visible-hidden-edges">Visible + hidden edges</option><option value="visible-edges">Visible edges only</option></select></label>
        <label className="field-row"><span>Sheet</span><select value={props.settings.sheet} onChange={(event) => props.onSheet(event.target.value as DrawingSettings["sheet"])}><option>A4</option><option>A3</option></select></label>
        <label className="field-row"><span>Preferred scale</span><select value={props.settings.scale} onChange={(event) => props.onScale(Number(event.target.value) as DrawingSettings["scale"])}><option value="1">1:1</option><option value="2">1:2</option><option value="5">1:5</option></select></label>
        <label className="check-row"><input type="checkbox" checked={props.settings.showSectionView ?? false} disabled={props.artifact.viewPreset === "front-only"} onChange={(event) => props.onSectionView(event.target.checked)} /><span><strong>Full section A–A</strong><small>Cut from the base view through the centered bore</small></span></label>
        <label className="check-row"><input type="checkbox" checked={props.settings.showDimensions} onChange={(event) => props.onDimensions(event.target.checked)} /><span><strong>Selected model dimensions</strong><small>Overall size, thickness, hole callout, and basic location only when position is specified</small></span></label>
      </section>

      <GeneralToleranceSection linearMm={props.artifact.generalTolerance.linearMm} angularDeg={props.artifact.generalTolerance.angularDeg} onGeneralTolerance={props.onGeneralTolerance} />

      <section className="inspector-section gdt-controller"><header><strong>GD&amp;T specification</strong><span>EXPLICIT INPUT</span></header>
        <p className="tolerance-copy">This seeded plate scheme is a reviewable drafting template, not automatic design intent. Confirm datums and values before release.</p>
        <label className="check-row"><input type="checkbox" checked={props.settings.showGdt ?? false} onChange={(event) => props.onGdt(event.target.checked)} /><span><strong>Show authored feature-control frames</strong><small>Flatness is datum-independent; orientation and position require a datum frame</small></span></label>
        <label className="field-row"><span>Datum frame</span><select aria-label="Datum scheme" value={props.settings.datumScheme ?? "none"} onChange={(event) => props.onDatumScheme(event.target.value as DrawingDatumScheme)}><option value="none">None</option><option value="plate-3-2-1">Plate 3-2-1 draft</option></select></label>
        {(props.settings.datumScheme ?? "none") === "plate-3-2-1" && props.artifact.datumScheme === "none" && <p className="tolerance-copy" role="status">Plate 3-2-1 datums are selected but not drawn: {(props.settings.showGdt ?? false) ? "the front-only layout has no top view — switch to the 3-view or 4-view preset to place datums A/B/C." : "enable “Show authored feature-control frames” above."}</p>}
        <div className="gdt-spec-grid">
          <label><span>Position ⌀</span><div><input aria-label="Position tolerance in millimeters" type="number" min="0.001" max="10" step="0.01" value={positionTolerance} onChange={(event) => setPositionTolerance(event.target.value)} /><small>mm</small></div></label>
          <label><span>Flatness</span><div><input aria-label="Flatness tolerance in millimeters" type="number" min="0.001" max="10" step="0.01" value={flatnessTolerance} onChange={(event) => setFlatnessTolerance(event.target.value)} /><small>mm</small></div></label>
          <label><span>Perpendicularity</span><div><input aria-label="Perpendicularity tolerance in millimeters" type="number" min="0.001" max="10" step="0.01" value={perpendicularityTolerance} onChange={(event) => setPerpendicularityTolerance(event.target.value)} /><small>mm</small></div></label>
        </div>
        <button onClick={applyGdt}>Apply explicit GD&amp;T values</button>
      </section>

      {props.artifact.gdtFrames.length > 0 && <section className="view-list gdt-list"><header><strong>Feature-control frames</strong><span>{props.artifact.gdtFrameCount} EXPLICIT</span></header>{props.artifact.gdtFrames.map((frame) => <GdtRow key={frame.id} frame={frame} />)}</section>}

      <section className="view-list"><header><strong>Generated view chain</strong><span>{props.artifact.displayStyle.replaceAll("-", " ")}</span></header>{props.artifact.views.map((view) => <div key={view.id}><span className={`view-icon ${view.id}`} aria-hidden="true" /><strong>{view.label}</strong><small>{view.role}{view.parentId === undefined ? "" : ` from ${view.parentId}`} · {view.alignment} alignment</small></div>)}</section>

      <TitleBlockSections settings={props.settings} drawingNumber="PS3D-CBP-001" drawnBy="PS3D" onNotes={props.onNotes} onTitleBlock={props.onTitleBlock} />
      <div className="scope-note"><strong>Release boundary</strong><p>The sheet is a deterministic drafting preview. A responsible engineer must approve view sufficiency, datum strategy, tolerance values, material, process, inspection method, checker identity, and release status.</p></div>
    </aside>
  </>;
}

function GdtRow({ frame }: { readonly frame: DrawingGdtFrameRecord }): React.JSX.Element {
  const datums = frame.datumReferences.length === 0 ? "NO DATUM" : frame.datumReferences.join(" | ");
  return <div className="gdt-row"><span className={`gdt-characteristic ${frame.characteristic}`} aria-hidden="true"><CommandIcon name={frame.characteristic === "position" ? "gdt-position" : frame.characteristic === "perpendicularity" ? "perpendicular" : frame.characteristic} /></span><strong>{titleCase(frame.characteristic)}</strong><small>{frame.diameterZone ? "⌀" : ""}{formatTolerance(frame.toleranceMm)} · {datums} · explicit</small></div>;
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

function formatTolerance(value: number): string {
  return value < 0.1 ? value.toFixed(3) : value.toFixed(2);
}

function formatScale(value: number): string {
  return value.toFixed(2).replace(/0+$/u, "").replace(/\.$/u, "");
}

export function GeneralToleranceSection(props: { readonly linearMm: number; readonly angularDeg: number; readonly onGeneralTolerance: (linearMm: number, angularDeg: number) => void }): React.JSX.Element {
  const [linearTolerance, setLinearTolerance] = useState(String(props.linearMm));
  const [angularTolerance, setAngularTolerance] = useState(String(props.angularDeg));
  useEffect(() => setLinearTolerance(String(props.linearMm)), [props.linearMm]);
  useEffect(() => setAngularTolerance(String(props.angularDeg)), [props.angularDeg]);
  const applyTolerance = (): void => {
    const linear = Number(linearTolerance);
    const angular = Number(angularTolerance);
    if (linearTolerance.trim() !== "" && angularTolerance.trim() !== "" && Number.isFinite(linear) && Number.isFinite(angular)) props.onGeneralTolerance(linear, angular);
  };
  return <section className="inspector-section tolerance-controller"><header><strong>General tolerance</strong><span>NON-GD&amp;T</span></header>
    <p className="tolerance-copy">Applies only to dimensions without an individual tolerance. It never creates datums and never calculates feature-control-frame values.</p>
    <div className="tolerance-grid">
      <label><span>Linear ±</span><div><input aria-label="General linear tolerance in millimeters" type="number" min="0.001" max="10" step="0.01" value={linearTolerance} onChange={(event) => setLinearTolerance(event.target.value)} /><small>mm</small></div></label>
      <label><span>Angular ±</span><div><input aria-label="General angular tolerance in degrees" type="number" min="0.01" max="10" step="0.1" value={angularTolerance} onChange={(event) => setAngularTolerance(event.target.value)} /><small>deg</small></div></label>
    </div>
    <button onClick={applyTolerance}>Apply general tolerance</button>
    <div className="tolerance-note"><CommandIcon name="tolerance" /><span><strong>Unless otherwise specified</strong><small>LINEAR ±{formatTolerance(props.linearMm)} mm · ANGULAR ±{formatTolerance(props.angularDeg)}°</small></span></div>
  </section>;
}

export function TitleBlockSections(props: {
  readonly settings: DrawingSettings;
  /** What the sheet shows while the project has not set its own. */
  readonly drawingNumber: string;
  readonly drawnBy: string;
  readonly onNotes: (notes: string) => void;
  readonly onTitleBlock: (fields: TitleBlockFields) => void;
}): React.JSX.Element {
  const saved = (): TitleBlockFields => ({
    drawingNumber: props.settings.drawingNumber ?? props.drawingNumber,
    revisionTag: props.settings.revisionTag ?? "A",
    drawnBy: props.settings.drawnBy ?? props.drawnBy,
    checkedBy: props.settings.checkedBy ?? "",
    approvedBy: props.settings.approvedBy ?? "",
    organization: props.settings.organization ?? ""
  });
  const [notes, setNotes] = useState(props.settings.notes);
  const [titleBlock, setTitleBlock] = useState(saved);
  useEffect(() => setNotes(props.settings.notes), [props.settings.notes]);
  useEffect(() => setTitleBlock(saved()), [props.settings.drawingNumber, props.settings.revisionTag, props.settings.drawnBy, props.settings.checkedBy, props.settings.approvedBy, props.settings.organization]);
  return <>
    <section className="inspector-section title-block-controller"><header><strong>Title block</strong><span>IDENTITY &amp; SIGN-OFF</span></header>
      <label className="field-row"><span>Drawing no.</span><input maxLength={40} value={titleBlock.drawingNumber} onChange={(event) => setTitleBlock((current) => ({ ...current, drawingNumber: event.target.value }))} /></label>
      <label className="field-row"><span>Revision</span><input maxLength={12} value={titleBlock.revisionTag} onChange={(event) => setTitleBlock((current) => ({ ...current, revisionTag: event.target.value }))} /></label>
      <label className="field-row"><span>Organization</span><input maxLength={60} value={titleBlock.organization} onChange={(event) => setTitleBlock((current) => ({ ...current, organization: event.target.value }))} /></label>
      <label className="field-row"><span>Drawn by</span><input maxLength={40} value={titleBlock.drawnBy} onChange={(event) => setTitleBlock((current) => ({ ...current, drawnBy: event.target.value }))} /></label>
      <label className="field-row"><span>Checked by</span><input maxLength={40} value={titleBlock.checkedBy} onChange={(event) => setTitleBlock((current) => ({ ...current, checkedBy: event.target.value }))} /></label>
      <label className="field-row"><span>Approved by</span><input maxLength={40} value={titleBlock.approvedBy} onChange={(event) => setTitleBlock((current) => ({ ...current, approvedBy: event.target.value }))} /></label>
      <button disabled={titleBlock.drawingNumber.trim().length === 0 || titleBlock.revisionTag.trim().length === 0} onClick={() => props.onTitleBlock({ drawingNumber: titleBlock.drawingNumber.trim(), revisionTag: titleBlock.revisionTag.trim(), drawnBy: titleBlock.drawnBy.trim(), checkedBy: titleBlock.checkedBy.trim(), approvedBy: titleBlock.approvedBy.trim(), organization: titleBlock.organization.trim() })}>Apply title block</button>
    </section>
    <section className="inspector-section"><header><strong>Sheet note</strong><span>{notes.length}/240</span></header><textarea aria-label="Sheet note" maxLength={240} value={notes} onChange={(event) => setNotes(event.target.value)} /><button onClick={() => props.onNotes(notes)}>Apply note</button></section>
  </>;
}
