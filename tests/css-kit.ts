import { readFileSync } from "node:fs";

/** What the style-sheet tests share: reading a block, the custom properties in it, and the WCAG 2.1 contrast arithmetic. */
export function read(path: string): string {
  return readFileSync(path, "utf8");
}

/** The body of the first block whose selector is exactly `selector`, at the top level of the sheet. */
export function block(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}

/**
 * The body of the `@media` block whose query is exactly `query`, found by counting braces rather than by matching to the first closing one,
 * because a media block holds rules that each close with a brace of their own.
 */
export function mediaBlock(css: string, query: string): string {
  const start = css.indexOf(`${query} {`);
  if (start < 0) return "";
  let depth = 0;
  for (let index = start + query.length + 1; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    else if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start + query.length + 2, index);
    }
  }
  return "";
}

/** The custom properties declared in one block, as name to value. */
export function tokensOf(body: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) found.set(name, value.trim());
  }
  return found;
}

/** WCAG 2.1 relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((pair) => {
    const value = Number.parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = channels;
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** WCAG 2.1 contrast ratio between two #rrggbb colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
