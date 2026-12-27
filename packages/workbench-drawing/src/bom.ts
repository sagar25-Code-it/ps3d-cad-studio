import type { Vec2 } from "../../workbench-core/src/index.js";

/**
 * Parts lists and balloons for an assembly drawing.
 *
 * A parts list counts INSTANCES, not part records: four screws of the same part number are one row with a quantity of
 * four, and the row keeps every instance id so a balloon, a highlight in the model tree and a later change can all find
 * their way back. Where two instances share a part number but disagree about the description or the material, the row
 * takes the first value and the result carries a note saying so, because silently picking one of two materials is how a
 * wrong part gets ordered.
 *
 * Item numbers are assigned in a stated order, not in whatever order a hash map happened to produce, so the same assembly
 * always numbers the same way and a balloon in sheet 2 still points at the row it did yesterday.
 */

export interface DrawingComponent {
  readonly instanceId: string;
  readonly partNumber: string;
  readonly description: string;
  readonly material?: string;
  /** What this instance contributes to the count. 1 for a part, or a length or mass for a bulk item. Default 1. */
  readonly quantityEach?: number;
  /** The unit the quantity is counted in, such as "off", "mm" or "g". Default "off". */
  readonly unit?: string;
  readonly vendor?: string;
  /** False for a reference component shown for context, which is ballooned but not counted. Default true. */
  readonly counted?: boolean;
}

export interface PartsListRow {
  readonly itemNumber: number;
  readonly partNumber: string;
  readonly description: string;
  readonly material: string;
  readonly quantity: number;
  readonly unit: string;
  readonly vendor: string;
  readonly instanceIds: readonly string[];
}

export type PartsListOrder = "first-appearance" | "part-number" | "quantity-descending";

export interface PartsListOptions {
  readonly order?: PartsListOrder;
  /** Text put in the material column when a component does not name one. Default "NOT SPECIFIED". */
  readonly unknownMaterial?: string;
}

export interface PartsListResult {
  readonly rows: readonly PartsListRow[];
  /** Total of every counted instance, which is what the sheet prints as the item total. */
  readonly totalInstances: number;
  readonly notes: readonly string[];
}

export function buildPartsList(components: readonly DrawingComponent[], options: PartsListOptions = {}): PartsListResult {
  const unknownMaterial = options.unknownMaterial ?? "NOT SPECIFIED";
  const notes: string[] = [];
  interface Bucket {
    readonly partNumber: string;
    description: string;
    material: string;
    unit: string;
    vendor: string;
    quantity: number;
    readonly instanceIds: string[];
    readonly firstAt: number;
  }
  const buckets = new Map<string, Bucket>();
  const unnamed: string[] = [];
  components.forEach((component, index) => {
    const partNumber = component.partNumber.trim();
    if (partNumber.length === 0) { unnamed.push(component.instanceId); return; }
    const key = partNumber.toUpperCase();
    const each = component.quantityEach === undefined ? 1 : component.quantityEach;
    const counted = component.counted !== false;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        partNumber,
        description: component.description.trim(),
        material: (component.material ?? "").trim().length === 0 ? unknownMaterial : (component.material ?? "").trim(),
        unit: component.unit ?? "off",
        vendor: component.vendor ?? "",
        quantity: 0,
        instanceIds: [],
        firstAt: index
      };
      buckets.set(key, bucket);
    } else {
      const description = component.description.trim();
      if (description.length > 0 && description !== bucket.description) {
        notes.push(`Part ${bucket.partNumber} is described as "${bucket.description}" on one instance and "${description}" on another. The list shows the first; correct the model before release.`);
      }
      const material = (component.material ?? "").trim();
      if (material.length > 0 && bucket.material !== unknownMaterial && material !== bucket.material) {
        notes.push(`Part ${bucket.partNumber} is ${bucket.material} on one instance and ${material} on another. The list shows the first; correct the model before release.`);
      }
      if (bucket.material === unknownMaterial && material.length > 0) bucket.material = material;
    }
    bucket.instanceIds.push(component.instanceId);
    if (counted && Number.isFinite(each)) bucket.quantity += each;
  });
  if (unnamed.length > 0) notes.push(`${unnamed.length} component${unnamed.length === 1 ? " has" : "s have"} no part number and cannot be listed: ${unnamed.slice(0, 5).join(", ")}${unnamed.length > 5 ? ", ..." : ""}.`);

  const order = options.order ?? "first-appearance";
  const sorted = [...buckets.values()].sort((left, right) => {
    if (order === "part-number") return left.partNumber.localeCompare(right.partNumber) || (left.firstAt - right.firstAt);
    if (order === "quantity-descending") return (right.quantity - left.quantity) || (left.firstAt - right.firstAt);
    return left.firstAt - right.firstAt;
  });
  const rows = sorted.map((bucket, index): PartsListRow => ({
    itemNumber: index + 1,
    partNumber: bucket.partNumber,
    description: bucket.description,
    material: bucket.material,
    quantity: bucket.quantity,
    unit: bucket.unit,
    vendor: bucket.vendor,
    instanceIds: bucket.instanceIds
  }));
  let totalInstances = 0;
  for (const row of rows) totalInstances += row.quantity;
  return { rows, totalInstances, notes };
}

/** The item number a given component instance belongs to, or undefined when it is not in the list. */
export function itemNumberOf(rows: readonly PartsListRow[], instanceId: string): number | undefined {
  return rows.find((row) => row.instanceIds.includes(instanceId))?.itemNumber;
}

// ---------------------------------------------------------------------------------------------------------------------
// Balloons
// ---------------------------------------------------------------------------------------------------------------------

export type BalloonShape = "circle" | "hexagon" | "square" | "triangle";

export interface BalloonTarget {
  readonly instanceId: string;
  /** Where on the view the leader lands, in view coordinates. */
  readonly atMm: Vec2;
}

export interface Balloon {
  readonly itemNumber: number;
  readonly instanceId: string;
  /** Centre of the balloon on the sheet, in the view's coordinates. */
  readonly centreMm: Vec2;
  /** Where the leader lands on the component. */
  readonly leaderToMm: Vec2;
  readonly diameterMm: number;
  readonly shape: BalloonShape;
}

export interface BalloonOptions {
  /** Balloon diameter on the sheet. Default 7 mm, the usual size for a 3.5 mm character. */
  readonly diameterMm?: number;
  /** How far outside the view bounds the balloon ring sits. Default 12 mm. */
  readonly standoffMm?: number;
  readonly shape?: BalloonShape;
}

/**
 * Balloons laid out on a ring around the view.
 *
 * Each balloon is pushed straight out from the centre of the view through its target, so the leader never crosses the part,
 * and then slid along the ring until it clears the balloon before it. Working in a fixed order around the ring is what
 * keeps the layout the same from one regeneration to the next.
 */
export function placeBalloons(rows: readonly PartsListRow[], targets: readonly BalloonTarget[], viewBounds: { readonly min: Vec2; readonly max: Vec2 }, options: BalloonOptions = {}): readonly Balloon[] {
  const diameterMm = options.diameterMm ?? 7;
  const standoffMm = options.standoffMm ?? 12;
  const shape = options.shape ?? "circle";
  const centre: Vec2 = [(viewBounds.min[0] + viewBounds.max[0]) / 2, (viewBounds.min[1] + viewBounds.max[1]) / 2];
  const radius = Math.max(
    Math.hypot(viewBounds.max[0] - centre[0], viewBounds.max[1] - centre[1]) + standoffMm,
    diameterMm * 2
  );
  interface Placed { readonly target: BalloonTarget; readonly itemNumber: number; angle: number }
  const placed: Placed[] = [];
  for (const target of targets) {
    const itemNumber = itemNumberOf(rows, target.instanceId);
    if (itemNumber === undefined) continue;
    const dx = target.atMm[0] - centre[0];
    const dy = target.atMm[1] - centre[1];
    const angle = Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12 ? 0 : Math.atan2(dy, dx);
    placed.push({ target, itemNumber, angle });
  }
  placed.sort((left, right) => (left.angle - right.angle) || (left.itemNumber - right.itemNumber) || left.target.instanceId.localeCompare(right.target.instanceId));
  // The angle one balloon takes up on the ring, with a quarter of a diameter of air between neighbours.
  const step = (diameterMm * 1.25) / radius;
  for (let index = 1; index < placed.length; index += 1) {
    const previous = placed[index - 1];
    const current = placed[index];
    if (previous === undefined || current === undefined) continue;
    if (current.angle - previous.angle < step) current.angle = previous.angle + step;
  }
  return placed.map((entry): Balloon => ({
    itemNumber: entry.itemNumber,
    instanceId: entry.target.instanceId,
    centreMm: [centre[0] + Math.cos(entry.angle) * radius, centre[1] + Math.sin(entry.angle) * radius],
    leaderToMm: entry.target.atMm,
    diameterMm,
    shape
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Table layout
// ---------------------------------------------------------------------------------------------------------------------

export type PartsListColumnKey = "item" | "quantity" | "part-number" | "description" | "material" | "vendor";

export interface TableColumn {
  readonly key: PartsListColumnKey;
  readonly heading: string;
  readonly widthMm: number;
  readonly align: "left" | "centre" | "right";
}

export interface TableLayout {
  readonly columns: readonly TableColumn[];
  /** One array of cell text per row, in column order. The header is not included. */
  readonly rows: readonly (readonly string[])[];
  readonly rowHeightMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
  /** Rows that did not fit the height given and belong on a continuation sheet. */
  readonly overflow: readonly PartsListRow[];
}

const DEFAULT_COLUMNS: Readonly<Record<PartsListColumnKey, { readonly heading: string; readonly widthMm: number; readonly align: "left" | "centre" | "right" }>> = {
  item: { heading: "ITEM", widthMm: 12, align: "centre" },
  quantity: { heading: "QTY", widthMm: 12, align: "centre" },
  "part-number": { heading: "PART NUMBER", widthMm: 38, align: "left" },
  description: { heading: "DESCRIPTION", widthMm: 52, align: "left" },
  material: { heading: "MATERIAL", widthMm: 32, align: "left" },
  vendor: { heading: "VENDOR", widthMm: 26, align: "left" }
};

export interface TableOptions {
  readonly columns?: readonly PartsListColumnKey[];
  readonly rowHeightMm?: number;
  /** Most height the table may take, including its header row. Rows past that go to `overflow`. */
  readonly maxHeightMm?: number;
}

/** A parts list as a table a sheet writer can draw: column widths, header text and one text array per row. */
export function partsListTable(rows: readonly PartsListRow[], options: TableOptions = {}): TableLayout {
  const keys = options.columns ?? ["item", "quantity", "part-number", "description", "material"];
  const columns = keys.map((key): TableColumn => ({ key, ...DEFAULT_COLUMNS[key] }));
  const rowHeightMm = options.rowHeightMm ?? 6;
  const widthMm = columns.reduce((total, column) => total + column.widthMm, 0);
  const capacity = options.maxHeightMm === undefined
    ? rows.length
    : Math.max(0, Math.floor(options.maxHeightMm / rowHeightMm) - 1);
  const shown = rows.slice(0, capacity);
  const cells = shown.map((row) => columns.map((column) => cellText(row, column.key)));
  return {
    columns,
    rows: cells,
    rowHeightMm,
    widthMm,
    heightMm: rowHeightMm * (shown.length + 1),
    overflow: rows.slice(capacity)
  };
}

function cellText(row: PartsListRow, key: PartsListColumnKey): string {
  switch (key) {
    case "item": return String(row.itemNumber);
    case "quantity": return row.unit === "off" ? String(row.quantity) : `${row.quantity} ${row.unit}`;
    case "part-number": return row.partNumber;
    case "description": return row.description;
    case "material": return row.material;
    case "vendor": return row.vendor;
  }
}
