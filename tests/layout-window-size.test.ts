import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { read, block, tokensOf, contrast } from "./css-kit.js";
import { assert, type TestCase } from "./test-kit.js";

/**
 * Layout rules that must hold at every window size. They guard two defects found on the live site at 1280 x 650 (same build, different
 * window): the workbench row grew to the side panels' full content height, so the canvas was 2,326 px tall and Fit centred the sketch
 * below the fold; and the New Sketch dialog was taller than the window with its primary button out of reach.
 *
 * The second half holds the design system to its own rules (docs/DESIGN_SYSTEM.md). The contrast ratios are computed here from the hex
 * values in the token sheet with the WCAG 2.1 formula, so a colour edited below its role's ratio fails the suite.
 *
 * These are static checks of the style sheets. The behaviour itself is checked in a real browser with `scripts/layout-probe.js` at the
 * window sizes listed in docs/RELEASE_CHECKLIST.md.
 */
const RESPONSIVE = "apps/studio-web/src/styles/responsive.css";
const FILE_STUDIO = "apps/studio-web/src/styles/file-studio.css";
const STYLES = "apps/studio-web/src/styles";
const TOKENS = `${STYLES}/design-system.css`;

/**
 * Every sheet whose text sizes are held to the floor. A list rather than a directory scan: a sheet added by other work has to be raised to
 * the floor first and then named here, instead of failing this suite the moment the two are merged.
 */
const FLOORED_SHEETS = [
  "analysis.css", "base.css", "brand-alignment.css", "cad-light.css", "chrome.css", "command-audit.css", "command-panel.css", "constraint-extras.css",
  "curve3d.css", "design-health.css", "design-system.css", "edge-pick.css", "evidence.css", "exchange.css", "file-studio.css", "gesture.css",
  "master-cart.css", "panels.css", "parameters.css", "part-preview.css", "public-pages.css", "responsive.css", "shell.css", "sketch-canvas-ux.css",
  "sketch-dimension-fields.css", "sketch-text.css", "sketch.css", "theme-upgrade.css", "timeline.css", "vehicle.css", "workspaces.css"
] as const;

/** Text inside these SVG drawings is sized in the drawing's own viewBox units, which are not pixels. */
const SVG_TEXT = new Set([".vehicle-side-sketch text", ".drawing-dimension-label", ".drawing-axis-label", ".drawing-state-label", ".viewcube-face text", ".wcs-axis text"]);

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

function sourceFiles(directory: string, extension: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(path, extension));
    else if (entry.name.endsWith(extension)) found.push(path);
  }
  return found;
}

/** The declarations of the first rule whose selector is exactly `selector`. */
function declarations(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  return match?.[1] ?? "";
}

export const layoutWindowSizeTests: readonly TestCase[] = [
  {
    name: "Short window, three columns: the workbench row has a definite height, so the canvas cannot grow to the side panels' content height",
    run: () => {
      const css = readFileSync(RESPONSIVE, "utf8");
      const block = /@media \(max-height: 700px\) and \(min-width: 981px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
      assert(block !== "", "the short-window three-column block exists");
      const height = /\.studio-app \.workbench-grid \{[^}]*\bheight: (\d+)px;/.exec(block)?.[1];
      assert(height !== undefined, "the workbench grid gets a height in pixels there (not auto)");
      assert(Number(height) >= 466 && Number(height) <= 640, `the height leaves room for the 420 px canvas and its timeline strip and stays near one screen: ${height}`);
      // The general short-window block still lets the page scroll and still sets the minimum the fixed height matches.
      const general = /@media \(max-height: 700px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
      assert(/\.studio-app \.workbench-grid \{ height: auto; min-height: 520px; \}/.test(general), "the general short-window rule is unchanged for the stacked narrow layouts");
    }
  },
  {
    name: "Dialogs are never taller than the window: the frame is bounded, the content scrolls and its rows cannot collapse",
    run: () => {
      const css = readFileSync(FILE_STUDIO, "utf8");
      const backdrop = declarations(css, ".dialog-backdrop");
      assert(/position: fixed/.test(backdrop) && /inset: 0/.test(backdrop), "the backdrop covers the window");
      const padding = /padding: ([\d.]+)rem/.exec(backdrop)?.[1];
      assert(padding !== undefined, "the backdrop has a padding in rem");
      const dialog = declarations(css, ".save-project-dialog");
      assert(/display: flex/.test(dialog) && /flex-direction: column/.test(dialog), "the dialog is a column: header, content, footer");
      const limit = /max-height: calc\(100dvh - ([\d.]+)rem\)/.exec(dialog)?.[1];
      assert(limit !== undefined, "the dialog height is limited by the window height");
      assert(Number(limit) >= 2 * Number(padding), `the limit leaves the backdrop padding free at the top and the bottom: ${limit} against ${padding}`);
      const fixedParts = declarations(css, ".save-project-dialog > header, .save-project-dialog > footer");
      assert(/flex: 0 0 auto/.test(fixedParts), "the header and the footer (with the primary button) never shrink or scroll away");
      const content = declarations(css, ".save-project-dialog > .save-project-content");
      assert(/overflow-y: auto/.test(content) && /min-height: 0/.test(content), "the content is the part that scrolls");
      assert(/grid-auto-rows: max-content/.test(content), "content rows keep their full height (auto rows let a clipped child collapse and the next row draw over it)");
    }
  },
  {
    name: "The command palette is bounded by the window below its top offset, and its list gives way instead of its footer",
    run: () => {
      const css = readFileSync(RESPONSIVE, "utf8");
      const offset = /\.palette-backdrop \{ padding-top: ([^;]+);/.exec(readFileSync("apps/studio-web/src/styles/theme-upgrade.css", "utf8"))?.[1];
      assert(offset !== undefined, "the palette's top offset is declared in the theme sheet");
      const palette = declarations(css, ".palette-backdrop > .command-palette");
      assert(/display: flex/.test(palette) && /flex-direction: column/.test(palette), "the palette is a column");
      assert(palette.includes(`max-height: calc(100dvh - ${offset} - `), `its height limit subtracts the same top offset the backdrop uses (${offset})`);
      assert(/flex: 0 0 auto/.test(declarations(css, ".palette-backdrop > .command-palette > *")), "header, filters and footer keep their height");
      const list = declarations(css, ".palette-backdrop > .command-palette > .command-browser-main");
      assert(/flex: 1 1 auto/.test(list) && /min-height: 0/.test(list), "the list area shrinks (its 440 px minimum no longer applies) and scrolls inside");
    }
  },
  {
    name: "Menu-bar menus end above the bottom of the window and scroll (the Modify menu is taller than a laptop screen)",
    run: () => {
      const menu = declarations(readFileSync(RESPONSIVE, "utf8"), ".studio-app .cad-menu-popover");
      const reserved = /max-height: calc\(100dvh - (\d+)px\)/.exec(menu)?.[1];
      assert(reserved !== undefined, "the menu height is limited by the window height");
      assert(Number(reserved) >= 100, `the limit leaves room for the header and the menu bar above the menu (58 + 42 px at most): ${reserved}`);
      assert(/overflow-y: auto/.test(menu), "a menu longer than that scrolls inside itself");
      assert(/grid-auto-rows: max-content/.test(menu), "menu rows keep their height when the menu is limited");
    }
  },
  {
    name: "Every modal dialog uses the bounded dialog frame",
    run: () => {
      const offenders: string[] = [];
      let dialogs = 0;
      for (const file of sourceFiles("apps/studio-web/src", ".tsx")) {
        const lines = readFileSync(file, "utf8").split("\n");
        lines.forEach((line, index) => {
          if (!/className="[^"]*\bdialog-backdrop\b/.test(line)) return;
          // A docked panel (Edit Feature) is not a modal: it has no dialog role and bounds its own height from the measured canvas row.
          if (/\bfeature-edit-dock\b/.test(line)) return;
          dialogs += 1;
          const frame = lines.slice(index + 1, index + 4).find((candidate) => /role="dialog"/.test(candidate)) ?? "";
          if (!/className="[^"]*\bsave-project-dialog\b/.test(frame)) offenders.push(`${file.replace(/\\/g, "/")}:${index + 1}`);
        });
      }
      assert(dialogs >= 8, `the scan found the app's dialogs: ${dialogs}`);
      assert(offenders.length === 0, `a dialog inside .dialog-backdrop must use .save-project-dialog so it is bounded by the window: ${offenders.join(", ")}`);
    }
  },
  {
    name: "The three columns always fit the window: the canvas has no width of its own and each side panel scrolls inside itself",
    run: () => {
      const shell = readFileSync("apps/studio-web/src/styles/shell.css", "utf8");
      const panels = declarations(shell, ".project-tree,\n.inspector-panel");
      assert(/overflow: auto/.test(panels) && /min-height: 0/.test(panels), "a side panel scrolls inside itself rather than growing the row");
      const css = readFileSync(RESPONSIVE, "utf8");
      const template = /@media \(min-width: 981px\) \{[\s\S]*?\.workbench-grid \{([\s\S]*?)\}/.exec(css)?.[1] ?? "";
      assert(/grid-template-columns: var\(--ui-browser-w\) minmax\(0, 1fr\) var\(--ui-inspector-w\);/.test(template), `the canvas column may shrink to nothing before the page scrolls sideways: ${template}`);
      // 1024 px is the narrowest window on the release list. The two clamps' lower bounds are what is left for the canvas there.
      const lower = [...template.matchAll(/--ui-\w+-w: clamp\((\d+)px/g)].map((match) => Number(match[1]));
      assert(lower.length === 2, `both panel widths are clamped: ${template}`);
      const canvas = 1024 - lower.reduce((total, width) => total + width, 0);
      assert(canvas >= 480, `at a 1024 px window the canvas column still has ${canvas} px, which the layout probe needs to be at least 480`);
      // Collapsing a panel has to give that width to the canvas and leave something to press to get the panel back.
      assert(/--ui-browser-w: var\(--ui-rail-size\)/.test(css) && /--ui-inspector-w: var\(--ui-rail-size\)/.test(css), "collapsing a panel narrows its column to the rail width");
      assert(/\.studio-app \.panel-rail \{/.test(css), "the rail that brings the panel back is styled");
      assert(readFileSync("apps/studio-web/src/ui/PanelRails.tsx", "utf8").includes("aria-expanded"), "the rail button reports whether its panel is open");
    }
  },
  {
    name: "The timeline strip stays reachable: it sits above the status bar and the workbench reserves its height",
    run: () => {
      const css = readFileSync("apps/studio-web/src/styles/timeline.css", "utf8");
      const bar = declarations(css, ".timeline-bar");
      const bottom = Number(/bottom: (\d+)px/.exec(bar)?.[1] ?? NaN);
      const height = Number(/height: (\d+)px/.exec(bar)?.[1] ?? NaN);
      assert(Number.isFinite(bottom) && Number.isFinite(height), "the strip has a definite offset and height");
      assert(/position: fixed/.test(bar), "the strip is fixed to the window, because the app grid has a different row template at every breakpoint");
      const reserved = Number(/\.studio-app\[data-timeline="on"\] \.workbench-grid \{ padding-bottom: (\d+)px/.exec(css)?.[1] ?? NaN);
      assert(reserved >= height, `the workbench reserves at least the strip's height so the strip covers no content: ${reserved} against ${height}`);
      // The strip has to hold the taller controls the hit-target floor gives it.
      const floor = Number(/--ui-hit-min: (\d+)px/.exec(readFileSync("apps/studio-web/src/styles/design-system.css", "utf8"))?.[1] ?? NaN);
      assert(height >= floor, `the strip is tall enough for a ${floor} px control: ${height}`);
      const responsive = readFileSync(RESPONSIVE, "utf8");
      assert(/\.timeline-controls button/.test(responsive) && /\.timeline-chip/.test(responsive), "the strip's controls are on the hit-target floor");
      // The status bar sits below the strip; raising either would hide a row of the other.
      const status = /\.studio-app \{[^}]*grid-template-rows:[^;]*\s(\d+)px;/.exec(readFileSync("apps/studio-web/src/styles/cad-light.css", "utf8"))?.[1];
      assert(status !== undefined, "the status bar row has a definite height");
      assert(bottom >= Number(status), `the strip clears the status bar: it sits ${bottom} px up and the bar is ${status ?? "?"} px`);
    }
  },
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
    name: "No sheet, shell or workspace, sets HTML text below 12 px",
    run: () => {
      const offenders: string[] = [];
      for (const sheet of FLOORED_SHEETS) {
        const css = read(`${STYLES}/${sheet}`).replace(/\/\*[\s\S]*?\*\//g, "");
        for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          const selector = (rule[1] ?? "").trim();
          if (SVG_TEXT.has(selector)) continue;
          // `font-size` and the `font` shorthand, where the size is what stands before the line height.
          for (const declaration of (rule[2] ?? "").matchAll(/(?:^|;)\s*(font(?:-size)?)\s*:\s*([^;]+)/g)) {
            const value = declaration[1] === "font" ? (declaration[2] ?? "").split("/")[0] ?? "" : declaration[2] ?? "";
            // `max(0.48rem, 12px)` floors itself: what is drawn is never under its fixed pixel size.
            if (value.includes("max(") && [...value.matchAll(/(\d*\.?\d+)px/g)].some((match) => Number(match[1]) >= 12)) continue;
            const size = /(?<![\w.-])(\d*\.?\d+)(px|rem|pt)\b/.exec(value);
            if (size === null) continue;
            const pixels = Number(size[1]) * (size[2] === "rem" ? 16 : size[2] === "pt" ? 4 / 3 : 1);
            if (pixels < 12) offenders.push(`${sheet}: ${selector} ${declaration[0].replace(/^;/, "").trim()}`);
          }
        }
      }
      assert(offenders.length === 0, `text below the 12 px floor: ${offenders.slice(0, 8).join(" | ")}${offenders.length > 8 ? ` and ${offenders.length - 8} more` : ""}`);
      assert(/:where\(small, sub, sup\) \{ font-size: var\(--ui-text-xs\); \}/.test(read(TOKENS)), "a small with no size of its own is not left at the browser's 'smaller'");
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
      // A sheet may take a field's outline away; the last sheet gives it back with a selector that outranks `.class input`.
      assert(
        /\.studio-app :where\(input, select, textarea\):focus-visible \{\s*outline: var\(--ui-focus-width\) solid var\(--ui-focus-color\);/.test(read(RESPONSIVE)),
        "a field whose sheet removes its outline still shows the ring"
      );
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
  }
];
