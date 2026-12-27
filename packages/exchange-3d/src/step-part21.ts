/**
 * The ISO 10303-21 exchange structure: the plain-text form every STEP file uses, whatever application protocol it
 * carries. This module only reads the syntax; what the entities mean is `step-read.ts`.
 *
 * It handles what real files contain: comments, strings with doubled quotes and \X2\ escapes, enumerations, references,
 * omitted (`$`) and derived (`*`) attributes, nested lists, typed values such as LENGTH_MEASURE(1.0), and complex
 * instances that list several simple entities in one instance.
 */

export type StepValue =
  | { readonly kind: "ref"; readonly id: number }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "enum"; readonly value: string }
  | { readonly kind: "list"; readonly items: readonly StepValue[] }
  | { readonly kind: "omitted" }
  | { readonly kind: "derived" }
  | { readonly kind: "typed"; readonly name: string; readonly items: readonly StepValue[] };

/** One simple entity: its keyword and its attributes in declaration order. */
export interface StepEntityPart {
  readonly name: string;
  readonly args: readonly StepValue[];
}

export interface StepEntity {
  readonly id: number;
  /** One part for a simple instance; several, in alphabetical order, for a complex instance. */
  readonly parts: readonly StepEntityPart[];
}

export interface StepParseSuccess {
  readonly ok: true;
  /** The strings of FILE_DESCRIPTION, which is where this writer puts what a person needs to know about the file. */
  readonly description: readonly string[];
  readonly fileName: string;
  readonly schema: readonly string[];
  readonly entities: ReadonlyMap<number, StepEntity>;
  /** Entity ids grouped by keyword, so a reader can find every MANIFOLD_SOLID_BREP without walking the file. */
  readonly byName: ReadonlyMap<string, readonly number[]>;
}

export type StepParseResult = StepParseSuccess | { readonly ok: false; readonly message: string };

/** Reads a value out of an entity's attribute list, or undefined when the attribute is missing or omitted. */
export function argOf(part: StepEntityPart, index: number): StepValue | undefined {
  const value = part.args[index];
  return value === undefined || value.kind === "omitted" || value.kind === "derived" ? undefined : value;
}

export function numberOf(value: StepValue | undefined, fallback = 0): number {
  if (value === undefined) return fallback;
  if (value.kind === "number") return value.value;
  if (value.kind === "typed" && value.items.length > 0) return numberOf(value.items[0], fallback);
  return fallback;
}

export function stringOf(value: StepValue | undefined, fallback = ""): string {
  return value !== undefined && value.kind === "string" ? value.value : fallback;
}

export function refOf(value: StepValue | undefined): number | undefined {
  return value !== undefined && value.kind === "ref" ? value.id : undefined;
}

export function listOf(value: StepValue | undefined): readonly StepValue[] {
  if (value === undefined) return [];
  if (value.kind === "list") return value.items;
  if (value.kind === "typed") return value.items;
  return [value];
}

export function numbersOf(value: StepValue | undefined): readonly number[] {
  return listOf(value).map((entry) => numberOf(entry));
}

export function refsOf(value: StepValue | undefined): readonly number[] {
  return listOf(value).flatMap((entry) => (entry.kind === "ref" ? [entry.id] : []));
}

/** True for an enumeration written as .T.; false for .F. and for anything else. */
export function flagOf(value: StepValue | undefined, fallback = true): boolean {
  if (value === undefined || value.kind !== "enum") return fallback;
  return value.value === "T" || value.value === "TRUE";
}

/** The part of an instance with this keyword; a simple instance has exactly one part. */
export function partNamed(entity: StepEntity | undefined, name: string): StepEntityPart | undefined {
  return entity?.parts.find((part) => part.name === name);
}

interface Scanner {
  readonly source: string;
  position: number;
}

function skipBlanks(scanner: Scanner): void {
  for (;;) {
    while (scanner.position < scanner.source.length && /\s/u.test(scanner.source[scanner.position]!)) scanner.position += 1;
    if (scanner.source.startsWith("/*", scanner.position)) {
      const end = scanner.source.indexOf("*/", scanner.position + 2);
      scanner.position = end < 0 ? scanner.source.length : end + 2;
      continue;
    }
    return;
  }
}

/** Decodes a Part 21 string literal body: doubled quotes, \X2\...\X0\ and \X\hh escapes. */
function decodeString(body: string): string {
  let out = "";
  let index = 0;
  while (index < body.length) {
    if (body[index] === "'" && body[index + 1] === "'") { out += "'"; index += 2; continue; }
    if (body.startsWith("\\X2\\", index)) {
      const end = body.indexOf("\\X0\\", index + 4);
      const digits = body.slice(index + 4, end < 0 ? body.length : end);
      for (let offset = 0; offset + 3 < digits.length; offset += 4) out += String.fromCharCode(Number.parseInt(digits.slice(offset, offset + 4), 16));
      index = end < 0 ? body.length : end + 4;
      continue;
    }
    if (body.startsWith("\\X\\", index)) {
      out += String.fromCharCode(Number.parseInt(body.slice(index + 3, index + 5), 16));
      index += 5;
      continue;
    }
    if (body.startsWith("\\S\\", index)) {
      out += String.fromCharCode((body.charCodeAt(index + 3) || 32) + 128);
      index += 4;
      continue;
    }
    out += body[index];
    index += 1;
  }
  return out;
}

function parseValue(scanner: Scanner): StepValue | string {
  skipBlanks(scanner);
  const character = scanner.source[scanner.position];
  if (character === undefined) return "The file ends in the middle of an attribute.";
  if (character === "$") { scanner.position += 1; return { kind: "omitted" }; }
  if (character === "*") { scanner.position += 1; return { kind: "derived" }; }
  if (character === "#") {
    scanner.position += 1;
    const start = scanner.position;
    while (scanner.position < scanner.source.length && /\d/u.test(scanner.source[scanner.position]!)) scanner.position += 1;
    if (scanner.position === start) return `An entity reference at character ${start} has no number.`;
    return { kind: "ref", id: Number(scanner.source.slice(start, scanner.position)) };
  }
  if (character === "'") {
    scanner.position += 1;
    const start = scanner.position;
    for (;;) {
      const quote = scanner.source.indexOf("'", scanner.position);
      if (quote < 0) return "A text value is never closed.";
      if (scanner.source[quote + 1] === "'") { scanner.position = quote + 2; continue; }
      const body = scanner.source.slice(start, quote);
      scanner.position = quote + 1;
      return { kind: "string", value: decodeString(body) };
    }
  }
  if (character === ".") {
    const end = scanner.source.indexOf(".", scanner.position + 1);
    if (end < 0) return "An enumeration value is never closed.";
    const value = scanner.source.slice(scanner.position + 1, end);
    scanner.position = end + 1;
    return { kind: "enum", value };
  }
  if (character === "(") {
    scanner.position += 1;
    const items: StepValue[] = [];
    for (;;) {
      skipBlanks(scanner);
      if (scanner.source[scanner.position] === ")") { scanner.position += 1; return { kind: "list", items }; }
      if (items.length > 0) {
        if (scanner.source[scanner.position] !== ",") return `A list at character ${scanner.position} is missing a comma.`;
        scanner.position += 1;
      }
      skipBlanks(scanner);
      if (scanner.source[scanner.position] === ")") { scanner.position += 1; return { kind: "list", items }; }
      const item = parseValue(scanner);
      if (typeof item === "string") return item;
      items.push(item);
    }
  }
  if (character === "\"") {
    // A binary value; it is never geometry in the files this reader opens, so it is kept as text.
    const end = scanner.source.indexOf("\"", scanner.position + 1);
    const value = scanner.source.slice(scanner.position + 1, end < 0 ? scanner.source.length : end);
    scanner.position = end < 0 ? scanner.source.length : end + 1;
    return { kind: "string", value };
  }
  if (/[-+0-9]/u.test(character)) {
    const match = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/u.exec(scanner.source.slice(scanner.position));
    if (match === null) return `A number at character ${scanner.position} cannot be read.`;
    scanner.position += match[0].length;
    return { kind: "number", value: Number(match[0]) };
  }
  if (/[A-Za-z_!]/u.test(character)) {
    const start = scanner.position;
    while (scanner.position < scanner.source.length && /[A-Za-z0-9_!]/u.test(scanner.source[scanner.position]!)) scanner.position += 1;
    const name = scanner.source.slice(start, scanner.position).toUpperCase();
    skipBlanks(scanner);
    if (scanner.source[scanner.position] !== "(") return { kind: "enum", value: name };
    const list = parseValue(scanner);
    if (typeof list === "string") return list;
    return { kind: "typed", name, items: list.kind === "list" ? list.items : [list] };
  }
  return `An attribute at character ${scanner.position} starts with the unexpected character "${character}".`;
}

function parseInstanceBody(scanner: Scanner): readonly StepEntityPart[] | string {
  skipBlanks(scanner);
  if (scanner.source[scanner.position] === "(") {
    // A complex instance: several simple entities inside one pair of brackets.
    scanner.position += 1;
    const parts: StepEntityPart[] = [];
    for (;;) {
      skipBlanks(scanner);
      if (scanner.source[scanner.position] === ")") { scanner.position += 1; return parts; }
      const part = parseValue(scanner);
      if (typeof part === "string") return part;
      if (part.kind !== "typed") return "A complex instance holds something that is not a simple entity.";
      parts.push({ name: part.name, args: part.items });
    }
  }
  const single = parseValue(scanner);
  if (typeof single === "string") return single;
  if (single.kind !== "typed") return "An instance does not start with an entity keyword.";
  return [{ name: single.name, args: single.items }];
}

/** Reads the whole exchange file. The message of a failure names what went wrong and where. */
export function parseStepText(source: string): StepParseResult {
  const body = source.replace(/^\u{FEFF}/u, "");
  if (!/ISO-10303-21\s*;/u.test(body.slice(0, 200))) {
    return { ok: false, message: "This is not a STEP exchange file: it does not start with ISO-10303-21. Export the model as STEP (AP203, AP214 or AP242) and open that." };
  }
  const dataIndex = body.search(/\bDATA\s*;/u);
  if (dataIndex < 0) return { ok: false, message: "The STEP file has no DATA section, so it carries no geometry." };
  const headerText = body.slice(0, dataIndex);
  const entities = new Map<number, StepEntity>();
  const byName = new Map<string, number[]>();

  const scanner: Scanner = { source: body, position: body.indexOf(";", dataIndex) + 1 };
  for (;;) {
    skipBlanks(scanner);
    if (scanner.position >= scanner.source.length) break;
    if (/^ENDSEC\s*;/u.test(scanner.source.slice(scanner.position))) break;
    if (scanner.source[scanner.position] !== "#") {
      return { ok: false, message: `The DATA section has something other than an entity at character ${scanner.position}.` };
    }
    scanner.position += 1;
    const start = scanner.position;
    while (scanner.position < scanner.source.length && /\d/u.test(scanner.source[scanner.position]!)) scanner.position += 1;
    const id = Number(scanner.source.slice(start, scanner.position));
    skipBlanks(scanner);
    if (scanner.source[scanner.position] !== "=") return { ok: false, message: `Entity #${id} has no "=" after its number.` };
    scanner.position += 1;
    const parts = parseInstanceBody(scanner);
    if (typeof parts === "string") return { ok: false, message: `Entity #${id}: ${parts}` };
    skipBlanks(scanner);
    if (scanner.source[scanner.position] !== ";") return { ok: false, message: `Entity #${id} is not closed with a semicolon.` };
    scanner.position += 1;
    entities.set(id, { id, parts });
    for (const part of parts) {
      const list = byName.get(part.name);
      if (list === undefined) byName.set(part.name, [id]);
      else list.push(id);
    }
  }
  if (entities.size === 0) return { ok: false, message: "The STEP file's DATA section is empty, so it carries no geometry." };

  return {
    ok: true,
    description: headerStrings(headerText, "FILE_DESCRIPTION"),
    fileName: headerStrings(headerText, "FILE_NAME")[0] ?? "",
    schema: headerStrings(headerText, "FILE_SCHEMA"),
    entities,
    byName
  };
}

/** Every text value inside one header entity, in order; the header is small enough to scan directly. */
function headerStrings(headerText: string, name: string): readonly string[] {
  const start = headerText.indexOf(name);
  if (start < 0) return [];
  const scanner: Scanner = { source: headerText, position: start + name.length };
  const value = parseValue(scanner);
  if (typeof value === "string") return [];
  const strings: string[] = [];
  const walk = (entry: StepValue): void => {
    if (entry.kind === "string") { strings.push(entry.value); return; }
    if (entry.kind === "list" || entry.kind === "typed") for (const item of entry.items) walk(item);
  };
  walk(value);
  return strings;
}

/** Every entity reference in the file that names an entity the file does not hold. */
export function danglingReferences(parsed: StepParseSuccess): readonly string[] {
  const missing: string[] = [];
  const walk = (value: StepValue, from: number): void => {
    if (value.kind === "ref") {
      if (!parsed.entities.has(value.id)) missing.push(`#${from} refers to #${value.id}, which the file does not hold.`);
      return;
    }
    if (value.kind === "list" || value.kind === "typed") for (const item of value.items) walk(item, from);
  };
  for (const entity of parsed.entities.values()) for (const part of entity.parts) for (const arg of part.args) walk(arg, entity.id);
  return missing;
}
