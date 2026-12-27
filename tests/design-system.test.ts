import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { scrollMotion } from "../apps/studio-web/src/motion.js";
import { PanelRail } from "../apps/studio-web/src/ui/PanelRails.js";
import { planRibbonFit, RibbonOverflow } from "../apps/studio-web/src/ui/RibbonOverflow.js";
import { assert, type TestCase } from "./test-kit.js";

/**
 * The design system the shell is built from: docs/DESIGN_SYSTEM.md states the rules, apps/studio-web/src/styles/design-system.css declares
 * them, and this file checks that the two still agree and that the shell obeys them.
 *
 * Four of these are arithmetic, not opinion. The contrast ratios are computed here from the hex values in the sheet with the WCAG 2.1
 * relative-luminance formula, so a colour that is edited to a prettier value and drops below its role's ratio fails the suite instead of the
 * release review. The 12 px floor, the hit-target floor and the density pair are read the same way.
 *
 * These are static checks of the style sheets plus a server render of the two shell components this package added. How the shell behaves in
 * a running window is checked in a real browser with scripts/layout-probe.js at the window sizes in docs/RELEASE_CHECKLIST.md.
 */
const STYLES = "apps/studio-web/src/styles";
const TOKENS = `${STYLES}/design-system.css`;
const RESPONSIVE = `${STYLES}/responsive.css`;
const RIBBON = "apps/studio-web/src/ui/WorkbenchRibbon.tsx";
const OVERFLOW = "apps/studio-web/src/ui/RibbonOverflow.tsx";

/** Every sheet the studio shell is drawn from. A workspace's own sheet is not the shell and is not held to these rules. */
const SHELL_SHEETS = [
  "base.css", "design-system.css", "shell.css", "chrome.css", "timeline.css", "command-panel.css", "theme-upgrade.css", "cad-light.css", "responsive.css"
] as const;

function read(path: string): string {
  return readFileSync(path, "utf8");
}

/** The body of the first block whose selector is exactly `selector`, at the top level of the sheet. */
function block(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}

/**
 * The body of the `@media` block whose query is exactly `query`, found by counting braces rather than by matching to the first closing one,
 * because a media block holds rules that each close with a brace of their own.
 */
function mediaBlock(css: string, query: string): string {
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
function tokensOf(body: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) found.set(name, value.trim());
  }
  return found;
}

/** WCAG 2.1 relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((pair) => {
    const value = Number.parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = channels;
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** WCAG 2.1 contrast ratio between two #rrggbb colours, 1 to 21. */
function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/**
 * The ratio each role must reach against every surface it is drawn on. 4.5 is WCAG AA for normal text (1.4.3); 3 is what WCAG 1.4.11 asks
 * of a control boundary and of a fill that carries meaning. `--ui-border` is a hairline between two parts of the same panel, carries no
 * information of its own, and is deliberately not in this list.
 */
const ROLE_RATIOS: readonly (readonly [string, number])[] = [
  ["--ui-text", 4.5],
  ["--ui-text-muted", 4.5],
  ["--ui-accent-text", 4.5],
  ["--ui-warning", 4.5],
  ["--ui-danger", 4.5],
  ["--ui-success", 4.5],
  ["--ui-accent", 3],
  ["--ui-border-strong", 3]
];

const SURFACES = ["--ui-surface", "--ui-surface-raised", "--ui-surface-sunken"] as const;

function themeRoles(selector: string): ReadonlyMap<string, string> {
  return tokensOf(block(read(TOKENS), selector));
}

export const designSystemTests: readonly TestCase[] = [
  {
    name: "Both themes declare the whole set of colour roles, and every role is a plain hex colour the contrast check can read",
    run: () => {
      const dark = themeRoles(":root");
      const light = themeRoles(".studio-app");
      const roles = [...SURFACES, ...ROLE_RATIOS.map(([name]) => name), "--ui-border", "--ui-on-accent", "--ui-focus-color"];
      for (const [theme, set] of [["dark (:root)", dark], ["studio light (.studio-app)", light]] as const) {
        for (const role of roles) {
          const value = set.get(role);
          assert(value !== undefined, `${theme} declares ${role}`);
          assert(/^#[0-9a-f]{6}$/.test(value ?? ""), `${theme} ${role} is a six-digit hex colour the test can compute with, not ${value ?? "(missing)"}`);
        }
      }
    }
  },
  {
    name: "Every colour role reaches the WCAG ratio its role requires, against all three surfaces of its own theme",
    run: () => {
      for (const [theme, selector] of [["dark", ":root"], ["studio light", ".studio-app"]] as const) {
        const set = themeRoles(selector);
        for (const [role, needed] of ROLE_RATIOS) {
          const colour = set.get(role);
          assert(colour !== undefined, `${theme} declares ${role}`);
          for (const surface of SURFACES) {
            const background = set.get(surface);
            assert(background !== undefined, `${theme} declares ${surface}`);
            const ratio = contrast(colour ?? "#000000", background ?? "#ffffff");
            assert(ratio >= needed, `${theme} ${role} (${colour ?? "?"}) on ${surface} (${background ?? "?"}) is ${ratio.toFixed(2)}:1, under the ${needed}:1 its role needs`);
          }
        }
        // Text drawn on an accent, danger or success fill is checked against that fill, not against the page.
        for (const [ink, fill] of [["--ui-on-accent", "--ui-accent"], ["--ui-on-danger", "--ui-danger"], ["--ui-on-success", "--ui-success"]] as const) {
          const ratio = contrast(set.get(ink) ?? "#000000", set.get(fill) ?? "#ffffff");
          assert(ratio >= 4.5, `${theme} ${ink} on ${fill} is ${ratio.toFixed(2)}:1, under AA for the words it carries`);
        }
      }
    }
  },
  {
    name: "Surfaces drawn dark inside the light studio get the dark roles back, and those still reach AA on them",
    run: () => {
      const css = read(TOKENS);
      const island = /\.studio-app :where\((svg\[data-sketch-canvas\][^{]*)\) \{([^}]*)\}/.exec(css);
      assert(island !== null, "the dark surfaces are named in one rule");
      for (const surface of ["svg[data-sketch-canvas]", ".palette-backdrop", ".design-health-backdrop", ".exchange-backdrop", ".engineering-confirmation-backdrop", ".shortcuts-overlay", ".status-health"]) {
        assert((island?.[1] ?? "").includes(surface), `${surface} is one of them`);
      }
      const roles = tokensOf(island?.[2] ?? "");
      const dark = themeRoles(":root");
      for (const name of ["--ui-text", "--ui-text-muted", "--ui-warning", "--ui-danger", "--ui-success", "--ui-focus-color"]) {
        assert(roles.get(name) === dark.get(name), `${name} on a dark surface is the dark theme's value: ${roles.get(name) ?? "(missing)"}`);
      }
      // The aliases older rules read are resolved where they are declared, so they have to be declared again beside the roles.
      for (const [alias, role] of [["--text", "--ui-text"], ["--muted", "--ui-text-muted"], ["--amber", "--ui-warning"], ["--green", "--ui-success"], ["--red", "--ui-danger"]] as const) {
        assert(roles.get(alias) === `var(${role})`, `${alias} follows ${role} on a dark surface`);
      }
      // The darkest and the lightest of the dark surfaces these words sit on.
      for (const surface of ["#07101b", "#0d211e", "#102536"]) {
        for (const name of ["--ui-text", "--ui-text-muted", "--ui-warning", "--ui-danger", "--ui-success"]) {
          const ratio = contrast(roles.get(name) ?? "#000000", surface);
          assert(ratio >= 4.5, `${name} on ${surface} is ${ratio.toFixed(2)}:1`);
        }
      }
    }
  },
  {
    name: "The type scale is declared in pixels, rises step by step, and starts at the 12 px floor",
    run: () => {
      const scale = themeRoles(":root");
      const sizes = ["--ui-text-xs", "--ui-text-sm", "--ui-text-md", "--ui-text-lg", "--ui-text-xl", "--ui-text-2xl"]
        .map((name) => ({ name, px: Number(/^(\d+)px$/.exec(scale.get(name) ?? "")?.[1] ?? NaN) }));
      for (const step of sizes) assert(Number.isFinite(step.px), `${step.name} is a pixel size: ${scale.get(step.name) ?? "(missing)"}`);
      assert(sizes[0]?.px === 12, `the smallest step is the 12 px floor, not ${String(sizes[0]?.px)}`);
      for (let index = 1; index < sizes.length; index += 1) {
        const previous = sizes[index - 1];
        const current = sizes[index];
        assert((current?.px ?? 0) > (previous?.px ?? 0), `${current?.name ?? "?"} is larger than ${previous?.name ?? "?"}`);
      }
    }
  },
  {
    name: "No sheet of the shell sets text below 12 px",
    run: () => {
      const offenders: string[] = [];
      for (const sheet of SHELL_SHEETS) {
        const css = read(`${STYLES}/${sheet}`);
        css.split("\n").forEach((line, index) => {
          for (const match of line.matchAll(/font-size:\s*([\d.]+)(px|rem)/g)) {
            const size = Number(match[1]);
            const pixels = match[2] === "rem" ? size * 16 : size;
            if (pixels < 12) offenders.push(`${sheet}:${index + 1} ${match[0]}`);
          }
        });
      }
      assert(offenders.length === 0, `the shell sets no text under 12 px (--ui-text-xs): ${offenders.join(", ")}`);
    }
  },
  {
    name: "A floor catches anything a later sheet sets smaller, and it is set to the token rather than to a number of its own",
    run: () => {
      const css = read(RESPONSIVE);
      const floor = /([^{}]*)\{\s*font-size:\s*var\(--ui-text-xs\)\s*!important;\s*\}/.exec(css)?.[1] ?? "";
      assert(floor !== "", "the shell's small-text selectors are pinned to the floor token");
      for (const surface of [".cad-menu-popover > button", ".app-status :where(a, button, span, small)", ".panel-rail :where(button, span)", ".capability-badge", ".ribbon-panel-drop :where(button, strong, small)"]) {
        assert(floor.includes(surface), `the floor covers ${surface}`);
      }
      /*
       * The floor is an exact size, not a minimum, so a selector belongs on it only if its text really was under 12 px. These four would be
       * pulled *down* by it: every h2 in the shell is 16 px, the palette's search field is 16 px, and the two panel titles are 16 px with a
       * 12 px line of detail under them (which is on the list as `.panel-title p`).
       */
      for (const guard of ["\\bh2\\b", "\\.command-palette :where\\([^)]*\\binput\\b", "\\.panel-title :where\\(", "\\.inspector-title :where\\("]) {
        assert(!new RegExp(guard).test(floor), `the 12 px floor does not pull a heading or a 16 px field down to 12 px (${guard})`);
      }
    }
  },
  {
    name: "One focus ring covers everything a keyboard can reach, not only the four elements base.css knew about",
    run: () => {
      const css = read(TOKENS);
      const rule = /:where\(([^)]*)\):focus-visible \{([^}]*)\}/.exec(css);
      assert(rule !== null, "the shared :focus-visible rule exists in the token sheet");
      const reached = rule?.[1] ?? "";
      for (const kind of ["a", "button", "summary", "select", "input", "textarea", "[tabindex]", '[role="button"]', '[role="menuitem"]', '[role="tab"]', '[role="option"]']) {
        assert(reached.split(",").map((part) => part.trim()).includes(kind), `the focus ring reaches ${kind}`);
      }
      const declarations = rule?.[2] ?? "";
      assert(/outline: var\(--ui-focus-width\) solid var\(--ui-focus-color\)/.test(declarations), "the ring is drawn from the focus tokens");
      assert(/outline-offset: var\(--ui-focus-offset\)/.test(declarations), "the ring is offset so it is not lost against the control's own border");
      // A ring drawn outside a row inside a scrolling panel is clipped away by the panel's edge, so those get an inward ring and a halo.
      assert(/outline-offset: calc\(var\(--ui-focus-offset\) \* -1\)/.test(css) && /var\(--ui-focus-halo\)/.test(css), "a focused row inside a scrolling panel still reads as focused");
      assert(/summary:focus-visible/.test(css), "a disclosure row, whose marker this app hides, gets a ring of its own");
    }
  },
  {
    name: "Every control in the shell is at least 32 px, and 44 px wherever a finger is plausible",
    run: () => {
      const css = read(RESPONSIVE);
      const floor = /\.studio-app :where\(([\s\S]*?)\) \{\s*min-height: var\(--ui-hit-min\);/.exec(css)?.[1] ?? "";
      assert(floor !== "", "the shell's hit-target floor rule exists");
      for (const control of [
        ".header-icon-button", ".cad-menu > button", ".cad-menu-popover > button", ".quick-command-strip > button", ".workspace-tabs > button",
        ".ribbon-panel-menu > summary", ".ribbon-overflow-menu > summary", ".panel-rail-button", ".sketch-navigator-tab", ".timeline-controls button",
        ".timeline-chip", ".app-status button", ".command-results > button"
      ]) {
        assert(floor.includes(control), `${control} is held to the 32 px floor`);
      }
      // A 44 px target is asked for by the pointer, not by the window width: a 1920 px touch display is still touched with a finger.
      const coarse = /@media \(pointer: coarse\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
      assert(coarse !== "", "the coarse-pointer block exists");
      assert(/min-height: var\(--ui-hit-touch\)/.test(coarse), "a coarse pointer raises the floor to the touch token");
      assert(!/min-height: 40px/.test(coarse), "the old 40 px touch floor is gone (44 px is the target a finger needs)");
      const hits = tokensOf(block(read(TOKENS), ":root"));
      assert(hits.get("--ui-hit-min") === "32px", `the mouse floor is 32 px: ${hits.get("--ui-hit-min") ?? "(missing)"}`);
      assert(hits.get("--ui-hit-touch") === "44px", `the touch floor is 44 px: ${hits.get("--ui-hit-touch") ?? "(missing)"}`);
    }
  },
  {
    name: "Two densities, both above the hit floor, and the ribbon row is not one of them",
    run: () => {
      const css = read(TOKENS);
      const comfortable = tokensOf(block(css, '[data-density="comfortable"]'));
      const compact = tokensOf(block(css, '[data-density="compact"]'));
      for (const token of ["--ui-density", "--ui-row-height", "--ui-control-height", "--ui-panel-pad", "--ui-gap"]) {
        assert(comfortable.has(token), `the comfortable density sets ${token}`);
        assert(compact.has(token), `the compact density sets ${token}`);
      }
      assert(comfortable.get("--ui-density") === "comfortable" && compact.get("--ui-density") === "compact", "each set names itself, so a probe can read which one is in force");
      for (const [name, set] of [["comfortable", comfortable], ["compact", compact]] as const) {
        for (const token of ["--ui-row-height", "--ui-control-height"]) {
          const height = Number(/^(\d+)px$/.exec(set.get(token) ?? "")?.[1] ?? NaN);
          assert(Number.isFinite(height), `${name} ${token} is a pixel height`);
          // A browser row is this plus 12 px of its own; a control is held to the 32 px floor by the rule above. Below 28 px neither holds.
          assert(height >= 28, `${name} ${token} is ${height}px, which leaves no room for a 32 px target`);
        }
      }
      // The compact media query must agree with the pinned set, or resizing a window and pinning a density would do different things.
      const query = /@media \(max-height: 820px\), \(max-width: 1366px\) \{\s*:root \{([^}]*)\}/.exec(css)?.[1] ?? "";
      assert(query !== "", "the compact density also comes on at a short or narrow window");
      const queried = tokensOf(query);
      for (const [token, value] of compact) assert(queried.get(token) === value, `the window-driven compact set matches the pinned one for ${token}: ${queried.get(token) ?? "(missing)"} against ${value}`);
      // The ribbon row follows the ribbon button, which only loses its hint line where the window is genuinely short or narrow.
      assert(!comfortable.has("--ui-ribbon-height") && !compact.has("--ui-ribbon-height") && !queried.has("--ui-ribbon-height"), "the ribbon row is not a density token (at 1366 x 768 a compact row would clip a two-line ribbon)");
      assert(/--ui-ribbon-height: 116px;/.test(block(css, ":root")), "the tall ribbon row is declared once, on :root");
    }
  },
  {
    name: "The ribbon row and its button shrink together, in steps, and every step holds the button, a 32 px name row and the padding",
    run: () => {
      const css = read(RESPONSIVE);
      const tokens = tokensOf(block(read(TOKENS), ":root"));
      const px = (value: string | undefined): number => Number(/^(\d+)px$/.exec(value ?? "")?.[1] ?? NaN);
      const hit = px(tokens.get("--ui-hit-min"));
      // 4 px above, 2 px below and the 1 px bottom border: the ribbon's own share of its row.
      assert(/\.studio-app \.command-ribbon \{ padding-block: 4px 2px; \}/.test(css), "the ribbon's vertical padding is the one the rows are budgeted with");
      assert(/grid-template-rows: var\(--ui-ribbon-button\) var\(--ui-hit-min\); row-gap: 0;/.test(css), "a group is one button over one 32 px name row");
      const steps = [
        { where: "a tall window", row: px(tokens.get("--ui-ribbon-height")), button: px(tokens.get("--ui-ribbon-button")), rows: /\.studio-app \.ribbon-button \{[^}]*grid-template-rows: ([^;]+);/.exec(read(`${STYLES}/cad-light.css`))?.[1] ?? "" },
        ...["@media (max-height: 820px)", "@media (max-height: 700px), (max-width: 700px)"].map((query) => {
          const body = mediaBlock(css, query);
          const set = /\.studio-app \{ --ui-ribbon-height: (\d+)px; --ui-ribbon-button: (\d+)px; \}/.exec(body);
          assert(set !== null, `the ribbon step for ${query} sets the row and the button together`);
          return { where: query, row: Number(set?.[1]), button: Number(set?.[2]), rows: /\.studio-app \.ribbon-button \{ grid-template-rows: ([^;]+);/.exec(body)?.[1] ?? "" };
        })
      ];
      let previous = Number.POSITIVE_INFINITY;
      for (const step of steps) {
        assert(step.row >= step.button + hit + 7, `${step.where}: ${step.row} px holds a ${step.button} px button, the ${hit} px name row and 7 px of padding and border`);
        // The button has 2 px of padding and a 1 px border above and below its three lines; lines taller than that are clipped.
        const lines = step.rows.split(" ").reduce((total, value) => total + px(value), 0);
        assert(lines > 0 && lines <= step.button - 6, `${step.where}: the button's own lines (${step.rows}) fit inside ${step.button} px`);
        assert(step.button >= hit && step.row < previous, `${step.where}: each step is shorter than the one before and still a full target`);
        previous = step.row;
      }
      // Every shell row is laid out from the tokens, so the three ribbon steps cannot drift apart from the grid that has to hold them.
      const rows = [...css.matchAll(/grid-template-rows: auto var\(--ui-menubar-height\) \d+px var\(--ui-ribbon-height\)/g)];
      assert(rows.length === 3, `the stacked, the narrow and the short layouts all read the row tokens: ${rows.length} of 3`);
      assert(!/grid-template-rows: auto \d+px \d+px \d+px/.test(css), "no shell layout still carries its row heights as literal numbers");
      const base = /grid-template-rows: 56px ([^;]+);/.exec(read(`${STYLES}/cad-light.css`))?.[1] ?? "";
      assert(base.startsWith("var(--ui-menubar-height) 40px var(--ui-ribbon-height)"), `the studio's own six rows read the same two tokens: ${base}`);
      assert(base.endsWith("minmax(0, 1fr) 34px"), `the workbench takes what is left and the status bar is the last row: ${base}`);
      assert(!/\.ribbon-group \{ display: none/.test(css) && !/\.ribbon-button \{ display: none/.test(css), "no window size hides a command group or a command by itself");
      // The Drawing ribbon's two rows are still full buttons of text, and become one row where two cannot be 32 px each.
      assert(/repeat\(2, 33px\)/.test(mediaBlock(css, "@media (max-height: 820px)")), "two Drawing rows of 33 px fit the 70 px step");
      assert(/grid-template-rows: var\(--ui-ribbon-button\); \}/.test(mediaBlock(css, "@media (max-height: 700px), (max-width: 700px)")), "the shortest step gives Drawing one row of full buttons");
    }
  },
  {
    name: "Collapsing a side panel swaps one column variable, and the panel it hides holds no focus stop",
    run: () => {
      const css = mediaBlock(read(RESPONSIVE), "@media (min-width: 981px)");
      assert(css !== "", "the three-column layout has a block of its own");
      const grid = /\.studio-app \.workbench-grid,\s*\.studio-app\[data-workspace\] \.workbench-grid \{([^}]*)\}/.exec(css)?.[1] ?? "";
      assert(grid !== "", "the three-column template is declared once");
      assert(/grid-template-columns: var\(--ui-browser-w\) minmax\(0, 1fr\) var\(--ui-inspector-w\)/.test(grid), "the template reads the two panel widths from variables");
      assert(/minmax\(0, 1fr\)/.test(grid) && !/minmax\(5\d\dpx/.test(grid), "the canvas column has no minimum of its own, so a narrow window cannot push the page sideways");
      assert(/position: relative/.test(grid), "the grid is the containing block its rails are positioned against");
      assert(/\[data-browser="rail"\] \.workbench-grid \{ --ui-browser-w: var\(--ui-rail-size\); \}/.test(css), "collapsing the browser swaps its width for the rail width");
      assert(/\[data-inspector="rail"\] \.workbench-grid \{ --ui-inspector-w: var\(--ui-rail-size\); \}/.test(css), "collapsing the inspector swaps its width for the rail width");
      const hidden = /\.studio-app\[data-browser="rail"\] \.project-tree,\s*\.studio-app\[data-inspector="rail"\] \.inspector-panel \{([^}]*)\}/.exec(css)?.[1] ?? "";
      assert(/visibility: hidden/.test(hidden), "a collapsed panel is hidden with visibility, which also takes its contents out of the tab order");
      assert(/padding: 0/.test(hidden) && /overflow: hidden/.test(hidden), "a collapsed panel paints nothing inside the rail's 36 px");
      // The rails only exist where there are three columns. Narrower than that the panels are rows, reached by scrolling the page.
      assert(read(RESPONSIVE).includes("@media (max-width: 980px) {\n  .studio-app .panel-rail { display: none; }\n}"), "below the three-column layout the rails are hidden");
      // While a panel is open its handle sits in a strip above the panel, so neither the panel's content nor its focus ring goes under it.
      assert(/\[data-browser="open"\] \.project-tree,\s*\.studio-app\[data-inspector="open"\] \.inspector-panel \{ margin-top: var\(--ui-hit-min\); \}/.test(css), "an open panel starts below the strip its handle sits in");
    }
  },
  {
    name: "A rail says which panel it controls, which way it goes, and what pressing it does",
    run: () => {
      for (const side of ["browser", "inspector"] as const) {
        for (const collapsed of [false, true]) {
          const markup = renderToStaticMarkup(createElement(PanelRail, { side, collapsed, onToggle: () => undefined }));
          assert(markup.includes(`panel-rail panel-rail-${side}`), `the ${side} rail carries its own class`);
          assert(markup.includes(`aria-expanded="${collapsed ? "false" : "true"}"`), `the ${side} rail reports whether its panel is open (collapsed: ${String(collapsed)})`);
          const label = /aria-label="([^"]*)"/.exec(markup)?.[1] ?? "";
          assert(label.startsWith(collapsed ? "Show the" : "Hide the"), `the ${side} rail's label says what the press will do, not what the panel is: "${label}"`);
          assert(markup.includes(`title="${label}"`), `the ${side} rail says the same thing on hover as to a screen reader`);
          assert(/<svg/.test(markup), `the ${side} rail draws an icon`);
          assert(/panel-rail-name/.test(markup), `the ${side} rail carries the panel's name for the collapsed strip`);
        }
      }
      // Only the browser has one element to point at; the inspector is rendered by nine different workspace components.
      const browser = renderToStaticMarkup(createElement(PanelRail, { side: "browser", collapsed: false, onToggle: () => undefined }));
      assert(browser.includes('aria-controls="model-browser-panel"'), "the browser rail points at the panel it opens and closes");
      assert(read("apps/studio-web/src/ui/ProjectTree.tsx").includes('id="model-browser-panel"'), "the model browser carries the id the rail points at");
      const inspector = renderToStaticMarkup(createElement(PanelRail, { side: "inspector", collapsed: false, onToggle: () => undefined }));
      assert(!inspector.includes("aria-controls"), "the inspector rail claims no element id, because the inspector is rendered by whichever workspace is open");
    }
  },
  {
    name: "Ribbon overflow keeps whole what fits, splits a plain group between buttons, and never splits a toolbar panel",
    run: () => {
      const group = (right: number, buttonRights: readonly number[] = []): { readonly atomic: boolean; readonly right: number; readonly buttonRights: readonly number[] } => ({ atomic: false, right, buttonRights });
      const panel = (right: number): { readonly atomic: boolean; readonly right: number; readonly buttonRights: readonly number[] } => ({ atomic: true, right, buttonRights: [right - 90, right - 8] });
      assert(planRibbonFit([group(400), group(800)], 800, 60, 8) === null, "everything fits: no menu, and no room is taken for one");
      assert(planRibbonFit([group(400), group(800.6)], 800, 60, 8) === null, "a fraction of a pixel is not overflow");
      // 900 px of room, 60 px for More: 840 px for commands. The second group keeps the buttons that end, with 8 px of trail, inside that (the third ends at 835, which is 843 with its trail).
      const split = planRibbonFit([group(300), group(1000, [500, 700, 835, 990]), group(1300, [1100])], 900, 60, 8);
      assert(split?.whole === 1 && split.split === 2, `the first group stays, the second keeps two buttons: ${JSON.stringify(split)}`);
      const panels = planRibbonFit([panel(300), panel(600), panel(900), panel(1200)], 900, 60, 8);
      assert(panels?.whole === 2 && panels.split === 0, `a panel that does not fit beside the More control leaves whole: ${JSON.stringify(panels)}`);
      const none = planRibbonFit([group(500, [480])], 200, 60, 8);
      assert(none?.whole === 0 && none.split === 0, "a window too narrow for one button lists everything in the menu");
      // Any number of groups: another package adds a Weldments panel, and nothing here counts them.
      const many = planRibbonFit(Array.from({ length: 40 }, (_, index) => panel((index + 1) * 200)), 1366, 60, 8);
      assert(many?.whole === 6 && many.split === 0, `40 panels at 1366 px keep six: ${JSON.stringify(many)}`);
    }
  },
  {
    name: "The ribbon overflows into a menu it measures for itself, bounded by the window and above the timeline strip",
    run: () => {
      const markup = renderToStaticMarkup(createElement(RibbonOverflow));
      assert(/<summary aria-label="More commands that do not fit the ribbon"/.test(markup), "the control says what it holds");
      assert(/role="menu" aria-label="Commands that do not fit the ribbon"/.test(markup), "the drop-down is a named menu");
      assert(read(RIBBON).includes("<RibbonOverflow />"), "the ribbon carries the control, once, after every group");
      const tsx = read(OVERFLOW);
      assert(/:scope > \.ribbon-group/.test(tsx) && /classList\.contains\("ribbon-panel"\)/.test(tsx), "it works from the ribbon's own groups and panels, not from a list of names");
      assert(/command\.button\.click\(\)/.test(tsx), "a command in the menu runs the ribbon button's own handler");
      assert(/disabled=\{command\.disabled\}/.test(tsx) && /menuitemcheckbox/.test(tsx), "it keeps the disabled and the on state of the button");
      assert(/typeof ResizeObserver === "undefined"/.test(tsx), "it re-measures as the window changes, and survives an environment with no ResizeObserver");
      assert(/key !== "Escape"/.test(tsx) && /ArrowDown/.test(tsx) && /\.focus\(\)/.test(tsx), "Escape closes it and returns focus, and the arrow keys move through it");
      assert(!/eval\(|new Function|console\./.test(tsx), "no evaluation and no console output");
      const css = read(RESPONSIVE);
      assert(/\.command-ribbon \[data-overflowed\],[\s\S]{0,260}display: none; \}/.test(css), "what is marked as not fitting is really off the ribbon, so nothing is cut at the edge");
      assert(block(css, ".studio-app .ribbon-overflow-menu").includes("display: none"), "the control is not there while everything fits");
      const control = block(css, ".studio-app .command-ribbon[data-ribbon-overflowing] > .ribbon-overflow-menu");
      assert(/position: sticky/.test(control) && /right: 0/.test(control) && /margin-left: auto/.test(control), "the control sits at the right end of the ribbon");
      const drop = block(css, ".studio-app .ribbon-overflow-drop");
      assert(/position: fixed/.test(drop), "the menu is fixed to the window, because the ribbon clips whatever sticks out of it");
      assert(/max-height: calc\(100dvh/.test(drop) && /overflow-y: auto/.test(drop), "the menu ends inside the window and scrolls");
      assert(/width: min\(/.test(drop), "the menu is no wider than the window either");
      const lift = /\.command-ribbon:has\(\.ribbon-overflow-menu\[open\]\) \{ z-index: (\d+); \}/.exec(css)?.[1];
      assert(lift !== undefined, "the ribbon is lifted while the menu is open");
      assert(Number(lift) > 30, `the lifted ribbon is above the timeline strip at 30, or the strip paints over the menu: ${lift ?? "?"}`);
      assert(Number(lift) < 200, `the lifted ribbon stays under the dialog backdrop at 200: ${lift ?? "?"}`);
    }
  },
  {
    name: "A scroll asked for by script is not animated for someone who asked their system for less motion",
    run: () => {
      const before = globalThis.window as unknown;
      const set = (value: unknown): void => { Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value }); };
      try {
        set({ matchMedia: (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }) });
        assert(scrollMotion() === "auto", "reduced motion scrolls at once");
        set({ matchMedia: () => ({ matches: false }) });
        assert(scrollMotion() === "smooth", "otherwise the scroll is animated");
        set(undefined);
        assert(scrollMotion() === "smooth", "with no window there is nothing to ask");
      } finally {
        set(before);
      }
      for (const file of ["App.tsx", "workspaces/AutomateWorkspace.tsx", "workspaces/SketchWorkspace.tsx"]) {
        const text = read(`apps/studio-web/src/${file}`);
        assert(!/behavior: "smooth"/.test(text) && /behavior: scrollMotion\(\)/.test(text), `${file} asks before it animates a scroll`);
      }
    }
  },
  {
    name: "Nothing that floats can leave the window, and a surface with its own tighter limit keeps it",
    run: () => {
      const css = read(RESPONSIVE);
      const fence = /:where\(\.studio-app\) :where\(((?:[^()]|\([^()]*\))*\[role="dialog"\](?:[^()]|\([^()]*\))*)\) \{([^}]*)\}/.exec(css);
      assert(fence !== null, "the shell has a last fence for floating surfaces");
      assert(/max-height: calc\(100dvh/.test(fence?.[2] ?? "") && /max-width: calc\(100vw/.test(fence?.[2] ?? ""), "the fence bounds both directions by the window");
      // Written with :where() on both sides the fence carries no specificity, so it never overrides a surface's own, better limit.
      assert((fence?.[0] ?? "").startsWith(":where(.studio-app) :where("), "the fence carries no specificity of its own");
      const names = (fence?.[1] ?? "").split(",").map((part) => part.trim());
      for (const surface of [".cad-menu-popover", ".ribbon-panel-drop", ".ribbon-overflow-drop", ".display-popover", ".timeline-menu", '[role="dialog"]:not(.shortcuts-overlay)', '[role="menu"]']) {
        assert(names.includes(surface), `the fence covers ${surface}`);
      }
      // The shortcuts overlay is itself a dialog, but it is the full-window backdrop: fencing it would leave a strip of live app around it.
      assert(!names.includes('[role="dialog"]'), "the full-window shortcuts backdrop is left out of the fence");
      // The display popover used to be the one unbounded surface: on a short window its lower half was off screen.
      const popover = block(read(`${STYLES}/cad-light.css`), ".studio-app .display-popover");
      assert(/max-height: min\(/.test(popover) && /100dvh/.test(popover), "the display popover is bounded by the window, not only by its parent");
      assert(/overflow-y: auto/.test(popover), "a display popover longer than that scrolls inside itself");
    }
  },
  {
    name: "The status bar gives way from the message and the right-hand facts, never from the part that cannot be read elsewhere",
    run: () => {
      const shell = read(`${STYLES}/shell.css`);
      const message = block(shell, ".status-copy .status-message");
      assert(/text-overflow: ellipsis/.test(message) && /white-space: nowrap/.test(message), "the message is the part that truncates, because it is a whole sentence");
      assert(/min-width: 0/.test(message), "it can actually shrink inside the flex row");
      // The status dot and the message are now two spans; a dot rule that still matched both would shrink the message to 6 px.
      for (const sheet of ["shell.css", "cad-light.css", "theme-upgrade.css"]) {
        const css = read(`${STYLES}/${sheet}`);
        assert(!/\.status-copy > span \{/.test(css), `${sheet} no longer sizes every child of the status copy as the dot`);
      }
      const responsive = read(RESPONSIVE);
      for (const [width, index] of [[1500, 4], [1320, 3], [1180, 2]] as const) {
        const pattern = new RegExp(`@media \\(max-width: ${width}px\\) \\{ \\.studio-app \\.status-facts > span:nth-of-type\\(${index}\\)`);
        assert(pattern.test(responsive), `at ${width}px the status facts drop fact ${index} from the right`);
      }
      assert(!/\.status-facts span:nth-child\(2\) \{ display: none/.test(responsive), "the old rule that aimed at a button instead of a fact is gone");
    }
  },
  {
    name: "The written design system and the sheet agree on the values a reader would check",
    run: () => {
      const doc = read("docs/DESIGN_SYSTEM.md");
      const documented = [...SURFACES, ...ROLE_RATIOS.map(([role]) => role), "--ui-border"];
      for (const [theme, selector] of [["dark", ":root"], ["studio light", ".studio-app"]] as const) {
        const set = themeRoles(selector);
        for (const role of documented) {
          const value = set.get(role) ?? "";
          assert(doc.includes(`\`${value}\``), `the document lists the ${theme} ${role} value ${value}`);
        }
      }
      for (const token of ["--ui-hit-min", "--ui-hit-touch", "--ui-rail-size", "--ui-ribbon-height", "--ui-menubar-height"]) {
        assert(doc.includes(token), `the document explains ${token}`);
      }
      assert(doc.includes("1024x640") && doc.includes("2560x1300"), "the document names the window sizes the shell must hold");
      assert(/prefers-reduced-motion/.test(doc) && /prefers-reduced-motion/.test(read(RESPONSIVE)), "reduced motion is both promised and implemented");
    }
  },
  {
    name: "The token sheet loads before the shell's sheets and after the base, so every sheet below can read a token",
    run: () => {
      const entry = read("apps/studio-web/src/styles.css");
      const order = [...entry.matchAll(/@import "\.\/styles\/([a-z-]+)\.css";/g)].map((match) => match[1] ?? "");
      const tokens = order.indexOf("design-system");
      assert(tokens > 0, "the token sheet is imported");
      assert(order.indexOf("base") < tokens, "the base sheet, whose element defaults the tokens restyle, comes first");
      for (const sheet of ["shell", "panels", "workspaces", "theme-upgrade", "cad-light", "responsive"]) {
        assert(order.indexOf(sheet) > tokens, `${sheet}.css is loaded after the tokens it reads`);
      }
      assert(order[order.length - 1] === "responsive", "responsive.css still has the last word");
    }
  }
];
