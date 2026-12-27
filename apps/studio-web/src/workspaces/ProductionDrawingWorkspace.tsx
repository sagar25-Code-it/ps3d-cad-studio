import { useEffect, useMemo, useState } from "react";
import {
  DRAWING_LETTERS,
  DRAWING_LIMITS,
  DRAWING_PROJECTED_SIDES,
  DRAWING_SHEET_SIZES,
  DRAWING_SIDES,
  nextDrawingLetter,
  productionDrawingGdtProblem,
  type DrawingDisplayStyle,
  type DrawingDraftingStandard,
  type DrawingProjectedSide,
  type DrawingSettings,
  type ProductionDrawing
} from "../../../../packages/workbench-core/src/index.js";
import { characteristicRule, GDT_CHARACTERISTICS, type FeatureControlFrame, type GdtCharacteristic, type MaterialCondition } from "../../../../packages/workbench-drawing/src/gdt.js";
import { scaleText } from "../../../../packages/workbench-drawing/src/sheet.js";
import { drawingSheetSvg, drawingSourceValue, sheetPointFromClient, viewPositionAt } from "../drawing-production.js";
import { CapabilityBadge } from "../ui/CapabilityBadge.js";
import { GeneralToleranceSection, TitleBlockSections, type DrawingWorkspaceProps, type ProductionSheet } from "./DrawingWorkspace.js";

const SCALES: readonly number[] = [10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
const SIDE_NAMES: Readonly<Record<string, string>> = { front: "Front", rear: "Rear", top: "Top", bottom: "Bottom", left: "Left", right: "Right" };

/** What the length boxes start with, in the project's display unit. */
const LENGTH_DEFAULTS = { mm: { radius: "8", zone: "0.1" }, in: { radius: "0.3", zone: "0.004" } } as const;

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);
const numberOf = (text: string): number | undefined => text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : undefined;

/** A production drawing of the model: what is drawn and how on the right, the sheet itself in the middle. */
export function ProductionDrawingWorkspace(props: DrawingWorkspaceProps & { readonly production: ProductionSheet }): React.JSX.Element {
  const { drawing, built, sheetIndex, onSheetIndex, onChange, onExport } = props.production;
  const settings = props.settings;
  const standard = settings.draftingStandard ?? "ASME";
  const unit = built.unit;
  const index = Math.min(Math.max(sheetIndex, 0), built.sheets.length - 1);
  const sheet = built.sheets[index]!;
  const svg = useMemo(() => drawingSheetSvg(built, index), [built, index]);
  /** Why the last change was not made, in a sentence. */
  const [refusal, setRefusal] = useState<string>();

  const [sectionCut, setSectionCut] = useState<"vertical" | "horizontal">("vertical");
  const [sectionDepth, setSectionDepth] = useState<"full" | "half">("full");
  const [sectionAt, setSectionAt] = useState("0");
  const [detailX, setDetailX] = useState("0");
  const [detailY, setDetailY] = useState("0");
  const [detailRadius, setDetailRadius] = useState<string>(LENGTH_DEFAULTS[unit].radius);
  const [detailEnlargement, setDetailEnlargement] = useState("2");
  const [picking, setPicking] = useState(false);
  const [faceIndex, setFaceIndex] = useState(0);
  const [datumFeature, setDatumFeature] = useState("");
  const [characteristic, setCharacteristic] = useState<GdtCharacteristic>("flatness");
  const [frameFeature, setFrameFeature] = useState("");
  const [zoneWidth, setZoneWidth] = useState<string>(LENGTH_DEFAULTS[unit].zone);
  const [diametral, setDiametral] = useState(false);
  const [material, setMaterial] = useState<"none" | MaterialCondition>("none");
  const [references, setReferences] = useState<readonly [string, string, string]>(["", "", ""]);
  // A number left in a box would mean something else after the display unit changes, so the boxes start again.
  useEffect(() => {
    setDetailRadius(LENGTH_DEFAULTS[unit].radius);
    setZoneWidth(LENGTH_DEFAULTS[unit].zone);
    setSectionAt("0");
    setDetailX("0");
    setDetailY("0");
  }, [unit]);

  const change = (patch: Partial<ProductionDrawing>, label: string): void => {
    const next: ProductionDrawing = { ...drawing, ...patch };
    const problem = productionDrawingGdtProblem(next, standard === "ISO" ? "iso" : "asme");
    if (problem !== undefined && (patch.datums !== undefined || patch.frames !== undefined)) {
      setRefusal(`${problem.message} ${problem.recovery}`);
      return;
    }
    setRefusal(onChange(next, label) ? undefined : "The project did not accept that change. The status bar says why.");
  };

  const viewLetter = nextDrawingLetter(drawing);
  const addSection = (): void => {
    const atMm = numberOf(sectionAt);
    if (atMm === undefined) { setRefusal("Enter where the cutting line lies, in millimetres from the middle of the base view."); return; }
    change({ sections: [...drawing.sections, { label: viewLetter, cut: sectionCut, atMm: unit === "in" ? atMm * 25.4 : atMm, depth: sectionDepth }] }, `Section ${viewLetter}-${viewLetter} added.`);
  };

  const addDetail = (centre: readonly [number, number]): void => {
    const radius = numberOf(detailRadius);
    const enlargement = numberOf(detailEnlargement);
    if (radius === undefined || radius <= 0 || enlargement === undefined || enlargement < 1) { setRefusal("A detail needs a radius above zero and an enlargement of 1 or more."); return; }
    change({ details: [...drawing.details, { label: viewLetter, centreMm: centre, radiusMm: unit === "in" ? radius * 25.4 : radius, enlargement }] }, `Detail ${viewLetter} added.`);
  };
  const addTypedDetail = (): void => {
    const x = numberOf(detailX);
    const y = numberOf(detailY);
    if (x === undefined || y === undefined) { setRefusal("Enter the centre of the detail circle, measured from the middle of the base view."); return; }
    addDetail(unit === "in" ? [x * 25.4, y * 25.4] : [x, y]);
  };
  const pick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!picking || index !== 0) return;
    const picture = event.currentTarget.querySelector("svg");
    const base = built.views.find((view) => view.id === "view:base");
    if (picture === null || base === undefined) return;
    const point = sheetPointFromClient(picture.getBoundingClientRect(), event.clientX, event.clientY, sheet.widthMm, sheet.heightMm);
    if (point[0] < base.boundsMm.min[0] || point[0] > base.boundsMm.max[0] || point[1] < base.boundsMm.min[1] || point[1] > base.boundsMm.max[1]) {
      setRefusal("Click inside the base view to place the detail circle.");
      return;
    }
    setPicking(false);
    addDetail(viewPositionAt(base, point));
  };

  const datumLetter = DRAWING_LETTERS.find((letter) => !drawing.datums.some((datum) => datum.label === letter)) ?? "Z";
  const featureLabel = (featureId: string): string => built.features.find((feature) => feature.featureId === featureId)?.label ?? `${featureId} (no longer in the model)`;
  const chosenDatumFeature = built.features.find((feature) => feature.featureId === datumFeature) ?? built.features[0];
  const chosenFrameFeature = built.features.find((feature) => feature.featureId === frameFeature) ?? built.features[0];
  const addDatum = (): void => {
    if (chosenDatumFeature === undefined) return;
    change({ datums: [...drawing.datums, { label: datumLetter, featureId: chosenDatumFeature.featureId, description: chosenDatumFeature.description.slice(0, 80), featureOfSize: chosenDatumFeature.featureOfSize }] }, `Datum ${datumLetter} added.`);
  };
  const addFrame = (): void => {
    if (chosenFrameFeature === undefined) return;
    const width = numberOf(zoneWidth);
    if (width === undefined) { setRefusal("Enter the width of the tolerance zone."); return; }
    let serial = 1;
    while (drawing.frames.some((frame) => frame.id === `frame:${serial}`)) serial += 1;
    const frame: FeatureControlFrame = {
      id: `frame:${serial}`,
      characteristic,
      toleranceMm: Number((unit === "in" ? width * 25.4 : width).toFixed(6)),
      zone: diametral ? "diametral" : "linear",
      ...(material === "none" ? {} : { materialCondition: material }),
      datumReferences: references.filter((label) => label !== "").map((label) => ({ label })),
      featureId: chosenFrameFeature.featureId
    };
    change({ frames: [...drawing.frames, frame] }, `${capitalize(characteristicRule(characteristic).label)} control added.`);
  };

  const face = built.auxiliaryFaces[Math.min(faceIndex, built.auxiliaryFaces.length - 1)];
  const removeFrom = <Key extends "sections" | "details" | "auxiliaries" | "datums" | "frames">(key: Key, position: number, label: string): void => {
    change({ [key]: drawing[key].filter((_, at) => at !== position) } as Partial<ProductionDrawing>, label);
  };

  return <>
    <section className="workspace-canvas drawing-stage drawing-production-stage" aria-label="Production drawing preview">
      <div className="drawing-toolbar">
        <div role="group" aria-label="Sheets">
          <button type="button" aria-label="Previous sheet" disabled={index === 0} onClick={() => onSheetIndex(index - 1)}>‹</button>
          <span>Sheet {index + 1} of {built.sheets.length}</span>
          <button type="button" aria-label="Next sheet" disabled={index >= built.sheets.length - 1} onClick={() => onSheetIndex(index + 1)}>›</button>
        </div>
        <span className="drawing-facts">{drawing.sheetSize} · {scaleText(built.scale)}{drawing.scale === "fit" ? " (fit)" : ""} · {settings.projection} · {standard}</span>
        <div role="group" aria-label="Save the drawing">
          <button type="button" disabled={built.empty} onClick={() => onExport("svg")}>Save SVG (this sheet)</button>
          <button type="button" disabled={built.empty} onClick={() => onExport("pdf")}>Save PDF (all sheets)</button>
          <button type="button" disabled={built.empty} onClick={() => onExport("dxf")}>Save DXF (all sheets)</button>
        </div>
      </div>
      <div className={picking ? "drawing-page picking" : "drawing-page"} onClick={pick}>
        <div className="drawing-sheet" dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
      {(picking || built.notes.length > 0) && <ul className="drawing-notes" role="status">
        {picking && <li>Click a point inside the base view to centre detail {viewLetter} there.</li>}
        {built.notes.map((note) => <li key={note}>{note}</li>)}
      </ul>}
    </section>

    <aside className="inspector-panel drawing-inspector drawing-production-inspector" aria-label="Drawing inspector">
      <div className="inspector-title"><div><p>Engineering drawing</p><h2>{built.title}</h2></div><CapabilityBadge level="preview" /></div>
      {refusal !== undefined && <p className="drawing-refusal" role="alert">{refusal}</p>}

      <section className="inspector-section"><header><strong>Draw</strong><span>FOLLOWS THE MODEL</span></header>
        <label className="field-row"><span>Source</span><select aria-label="What to draw" value={drawingSourceValue(drawing.source)} onChange={(event) => props.onSource?.(event.target.value)}>
          {(props.sources ?? []).map((source) => <option key={source.value} value={source.value}>{source.label}</option>)}
          {props.sources?.some((source) => source.value === drawingSourceValue(drawing.source)) !== true && <option value={drawingSourceValue(drawing.source)}>{built.sourceName}</option>}
        </select></label>
      </section>

      <section className="inspector-section"><header><strong>Sheet and views</strong><span>{built.views.length} ON SHEET 1</span></header>
        <label className="field-row"><span>Sheet size</span><select aria-label="Sheet size" value={drawing.sheetSize} onChange={(event) => change({ sheetSize: event.target.value as ProductionDrawing["sheetSize"] }, `Sheet set to ${event.target.value}.`)}>{DRAWING_SHEET_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
        <label className="field-row"><span>Scale</span><select aria-label="Drawing scale" value={String(drawing.scale)} onChange={(event) => change({ scale: event.target.value === "fit" ? "fit" : Number(event.target.value) }, "Drawing scale changed.")}>
          <option value="fit">Fit to sheet</option>
          {SCALES.map((value) => <option key={value} value={String(value)}>{scaleText(value)}</option>)}
          {drawing.scale !== "fit" && !SCALES.includes(drawing.scale) && <option value={String(drawing.scale)}>{scaleText(drawing.scale)}</option>}
        </select></label>
        <label className="field-row"><span>Base view</span><select aria-label="Base view side" value={drawing.baseSide} onChange={(event) => change({ baseSide: event.target.value as ProductionDrawing["baseSide"] }, "Base view turned.")}>{DRAWING_SIDES.map((side) => <option key={side} value={side}>{SIDE_NAMES[side]}</option>)}</select></label>
        <fieldset className="drawing-choices"><legend>Projected from the base view</legend>
          {DRAWING_PROJECTED_SIDES.map((side: DrawingProjectedSide) => <label key={side}><input type="checkbox" checked={drawing.projected.includes(side)} onChange={(event) => change({ projected: event.target.checked ? [...drawing.projected, side] : drawing.projected.filter((other) => other !== side) }, `${SIDE_NAMES[side]} view ${event.target.checked ? "added" : "removed"}.`)} />{SIDE_NAMES[side]}</label>)}
          <label><input type="checkbox" checked={drawing.isometric} onChange={(event) => change({ isometric: event.target.checked }, `Isometric view ${event.target.checked ? "added" : "removed"}.`)} />Isometric</label>
        </fieldset>
        <label className="field-row"><span>Projection</span><select aria-label="Projection angle" value={settings.projection} onChange={(event) => props.onProjection(event.target.value as DrawingSettings["projection"])}><option value="third-angle">Third angle</option><option value="first-angle">First angle</option></select></label>
        <label className="field-row"><span>Drafting basis</span><select aria-label="Drafting standard" value={standard} onChange={(event) => props.onDraftingStandard(event.target.value as DrawingDraftingStandard)}><option value="ASME">ASME basis</option><option value="ISO">ISO basis</option></select></label>
        <label className="field-row"><span>Edges</span><select aria-label="Drawing edge display" value={settings.displayStyle ?? "visible-hidden-edges"} onChange={(event) => props.onDisplayStyle(event.target.value as DrawingDisplayStyle)}><option value="visible-hidden-edges">Visible + hidden edges</option><option value="visible-edges">Visible edges only</option></select></label>
        <label className="check-row"><input type="checkbox" checked={settings.showDimensions} onChange={(event) => props.onDimensions(event.target.checked)} /><span><strong>Dimensions</strong><small>Overall sizes, and hole and boss diameters with their counts</small></span></label>
      </section>

      <section className="inspector-section"><header><strong>Section views</strong><span>{drawing.sections.length} OF {DRAWING_LIMITS.sections}</span></header>
        <ul className="drawing-list">{drawing.sections.map((section, position) => <li key={section.label}><span>Section {section.label}-{section.label}: {section.cut === "vertical" ? "upright" : "level"} line, {section.depth} depth</span><button type="button" aria-label={`Remove section ${section.label}`} onClick={() => removeFrom("sections", position, `Section ${section.label} removed.`)}>Remove</button></li>)}</ul>
        <label className="field-row"><span>Cutting line</span><select aria-label="Section cutting line" value={sectionCut} onChange={(event) => setSectionCut(event.target.value as "vertical" | "horizontal")}><option value="vertical">Upright, across the base view</option><option value="horizontal">Level, along the base view</option></select></label>
        <label className="field-row"><span>From middle ({unit})</span><input aria-label="Section offset from the middle of the base view" type="number" step="0.5" value={sectionAt} onChange={(event) => setSectionAt(event.target.value)} /></label>
        <label className="field-row"><span>Depth</span><select aria-label="Section depth" value={sectionDepth} onChange={(event) => setSectionDepth(event.target.value as "full" | "half")}><option value="full">Full section</option><option value="half">Half section</option></select></label>
        <button type="button" disabled={drawing.sections.length >= DRAWING_LIMITS.sections || built.empty} onClick={addSection}>Add section view</button>
      </section>

      <section className="inspector-section"><header><strong>Detail views</strong><span>{drawing.details.length} OF {DRAWING_LIMITS.details}</span></header>
        <ul className="drawing-list">{drawing.details.map((detail, position) => <li key={detail.label}><span>Detail {detail.label}: {detail.enlargement} times</span><button type="button" aria-label={`Remove detail ${detail.label}`} onClick={() => removeFrom("details", position, `Detail ${detail.label} removed.`)}>Remove</button></li>)}</ul>
        <div className="drawing-add">
          <label><span>Centre X ({unit})</span><input aria-label="Detail centre X" type="number" step="0.5" value={detailX} onChange={(event) => setDetailX(event.target.value)} /></label>
          <label><span>Centre Y ({unit})</span><input aria-label="Detail centre Y" type="number" step="0.5" value={detailY} onChange={(event) => setDetailY(event.target.value)} /></label>
          <label><span>Radius ({unit})</span><input aria-label="Detail radius" type="number" min="0.1" step="0.5" value={detailRadius} onChange={(event) => setDetailRadius(event.target.value)} /></label>
          <label><span>Enlarge</span><input aria-label="Detail enlargement" type="number" min="1" max="50" step="0.5" value={detailEnlargement} onChange={(event) => setDetailEnlargement(event.target.value)} /></label>
        </div>
        <button type="button" disabled={drawing.details.length >= DRAWING_LIMITS.details || built.empty} onClick={addTypedDetail}>Add detail view</button>
        <button type="button" aria-pressed={picking} disabled={drawing.details.length >= DRAWING_LIMITS.details || built.empty || index !== 0} onClick={() => setPicking((current) => !current)}>{picking ? "Cancel picking" : "Pick the centre on the sheet"}</button>
      </section>

      <section className="inspector-section"><header><strong>Auxiliary views</strong><span>{drawing.auxiliaries.length} OF {DRAWING_LIMITS.auxiliaries}</span></header>
        <ul className="drawing-list">{drawing.auxiliaries.map((auxiliary, position) => <li key={auxiliary.label}><span>View {auxiliary.label}, true shape</span><button type="button" aria-label={`Remove view ${auxiliary.label}`} onClick={() => removeFrom("auxiliaries", position, `View ${auxiliary.label} removed.`)}>Remove</button></li>)}</ul>
        {face === undefined
          ? <p className="tolerance-copy">This model has no inclined flat face, so the orthographic views already show every face in true shape.</p>
          : <>
            <label className="field-row"><span>Face</span><select aria-label="Inclined face" value={Math.min(faceIndex, built.auxiliaryFaces.length - 1)} onChange={(event) => setFaceIndex(Number(event.target.value))}>{built.auxiliaryFaces.map((option, position) => <option key={option.label} value={position}>{option.label}</option>)}</select></label>
            <button type="button" disabled={drawing.auxiliaries.length >= DRAWING_LIMITS.auxiliaries} onClick={() => change({ auxiliaries: [...drawing.auxiliaries, { label: viewLetter, normal: face.normal }] }, `Auxiliary view ${viewLetter} added.`)}>Add auxiliary view</button>
          </>}
      </section>

      <section className="inspector-section"><header><strong>Datums and tolerances</strong><span>{drawing.datums.length} DATUMS · {drawing.frames.length} CONTROLS</span></header>
        <p className="tolerance-copy">Nothing here is chosen for you. Name the datum features and write each control; one that breaks a rule of the standard is refused with the reason.</p>
        <label className="check-row"><input type="checkbox" checked={settings.showGdt !== false} onChange={(event) => props.onGdt(event.target.checked)} /><span><strong>Show datums and controls</strong><small>Hidden ones stay saved</small></span></label>
        <ul className="drawing-list">{drawing.datums.map((datum, position) => <li key={datum.label}><span>Datum {datum.label}: {featureLabel(datum.featureId)}</span><button type="button" aria-label={`Remove datum ${datum.label}`} onClick={() => removeFrom("datums", position, `Datum ${datum.label} removed.`)}>Remove</button></li>)}</ul>
        <label className="field-row"><span>Datum {datumLetter}</span><select aria-label="Datum feature" value={chosenDatumFeature?.featureId ?? ""} onChange={(event) => setDatumFeature(event.target.value)}>{built.features.map((feature) => <option key={feature.featureId} value={feature.featureId}>{feature.label}</option>)}</select></label>
        <button type="button" disabled={chosenDatumFeature === undefined || drawing.datums.length >= DRAWING_LIMITS.datums} onClick={addDatum}>Add datum {datumLetter}</button>

        <ul className="drawing-list">{drawing.frames.map((frame, position) => <li key={frame.id}><span>{capitalize(characteristicRule(frame.characteristic).label)} {frame.zone === "diametral" ? "⌀" : ""}{Number((unit === "in" ? frame.toleranceMm / 25.4 : frame.toleranceMm).toFixed(4))} {unit}{frame.datumReferences.length > 0 ? ` to ${frame.datumReferences.map((reference) => reference.label).join(" | ")}` : ""} on {featureLabel(frame.featureId)}</span><button type="button" aria-label={`Remove control ${position + 1}`} onClick={() => removeFrom("frames", position, "Control removed.")}>Remove</button></li>)}</ul>
        <label className="field-row"><span>Control</span><select aria-label="Geometric characteristic" value={characteristic} onChange={(event) => setCharacteristic(event.target.value as GdtCharacteristic)}>{GDT_CHARACTERISTICS.map((value) => <option key={value} value={value}>{capitalize(characteristicRule(value).label)}</option>)}</select></label>
        <label className="field-row"><span>Feature</span><select aria-label="Controlled feature" value={chosenFrameFeature?.featureId ?? ""} onChange={(event) => setFrameFeature(event.target.value)}>{built.features.map((feature) => <option key={feature.featureId} value={feature.featureId}>{feature.label}</option>)}</select></label>
        <label className="field-row"><span>Zone width ({unit})</span><input aria-label="Tolerance zone width" type="number" min="0" step={unit === "in" ? "0.001" : "0.01"} value={zoneWidth} onChange={(event) => setZoneWidth(event.target.value)} /></label>
        <label className="check-row"><input type="checkbox" checked={diametral} onChange={(event) => setDiametral(event.target.checked)} /><span><strong>Cylindrical zone (⌀)</strong><small>For the axis of a hole or boss</small></span></label>
        <label className="field-row"><span>Material</span><select aria-label="Material condition" value={material} onChange={(event) => setMaterial(event.target.value as "none" | MaterialCondition)}><option value="none">Regardless of size</option><option value="mmc">Maximum material (MMC)</option><option value="lmc">Least material (LMC)</option></select></label>
        <div className="drawing-add">
          {(["Primary", "Secondary", "Tertiary"] as const).map((rank, position) => <label key={rank}><span>{rank}</span><select aria-label={`${rank} datum`} value={references[position]} onChange={(event) => setReferences((current) => current.map((value, at) => at === position ? event.target.value : value) as unknown as [string, string, string])}>
            <option value="">None</option>
            {drawing.datums.map((datum) => <option key={datum.label} value={datum.label}>{datum.label}</option>)}
          </select></label>)}
        </div>
        <button type="button" disabled={chosenFrameFeature === undefined || drawing.frames.length >= DRAWING_LIMITS.frames} onClick={addFrame}>Add feature control frame</button>
      </section>

      <GeneralToleranceSection linearMm={settings.generalToleranceLinearMm ?? 0.2} angularDeg={settings.generalToleranceAngularDeg ?? 0.5} onGeneralTolerance={props.onGeneralTolerance} />
      <TitleBlockSections settings={settings} drawingNumber={built.drawingNumber} drawnBy="" onNotes={props.onNotes} onTitleBlock={props.onTitleBlock} />
      <div className="scope-note"><strong>Release boundary</strong><p>A preview drafting aid. Views and dimensions are computed from triangle meshes, curved edges are drawn as short straight lines, and no standard is certified. A responsible engineer must check the sheet before anything is made from it.</p></div>
    </aside>
  </>;
}
