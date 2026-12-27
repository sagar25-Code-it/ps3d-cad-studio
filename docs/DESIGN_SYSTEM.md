# PS3D design system

This is the written-down half of the shell's appearance. The other half is
`apps/studio-web/src/styles/design-system.css`, which declares every token named
here as a CSS custom property. If the two disagree, the stylesheet is what ships
and this file is the bug.

`tests/layout-window-size.test.ts` computes the contrast ratios, the type floor,
the focus ring and the window bounds from the sheets, so a colour dropped below its
ratio or a new 11px label fails the suite rather than the release review.
`tests/design-system.test.ts` covers the hit targets, the ribbon and its overflow
menu, the panel rails and motion. Both are static checks; neither draws a window.

## What this is not

It is not a new look. Nearly every value below was already somewhere in the app;
the system gives it a name so the same decision is not re-made in thirty places.
Five colour values did move, and only because the old value did not reach the
contrast ratio that its role requires. They are listed under **Colour roles**.

Nor is every old value gone. The six shell sheets read tokens for their font sizes,
most of their corner radii and the pixel spacing that was already one of the six
steps. Spacing set in `rem` or off the scale, many colours and the shadows are still
literal, and the workspace sheets use the tokens only for the type floor. New rules
use the tokens; old ones move when they are next touched.

## Themes

Two token sets, both complete.

| Set | Selector | Where it shows |
| --- | --- | --- |
| Dark | `:root` | the public pages, sign-in, the learning centre, the command audit page |
| Studio light | `.studio-app` | the CAD studio: the neutral chrome with the restrained red accent |

The studio is the light one. `cad-light.css` already switched `.studio-app` over;
the roles are declared on the same selector, so the two cannot drift apart.

## Type scale

Pixels, not `rem`. The dense CAD chrome is laid out against fixed row heights, and
a drifting root font size used to split a ribbon label from its key chip. Browser
zoom still scales all of it.

| Token | Size | Used for |
| --- | --- | --- |
| `--ui-text-xs` | 12px | the floor: ribbon labels and hints, browser rows, the status bar, badges, keys, menu items |
| `--ui-text-sm` | 13px | the active-workspace name, the disclosure chevron |
| `--ui-text-md` | 14px | the product name, overlay headings |
| `--ui-text-lg` | 16px | panel headings, dialog titles, the command palette's search field |
| `--ui-text-xl` | 20px | reserved for the public pages |
| `--ui-text-2xl` | 26px | reserved for the public pages |

Leading comes from `--ui-leading-tight` (1.25) and `--ui-leading-normal` (1.45);
the small upper-case eyebrow labels get `--ui-tracking-caps` (0.08em), without
which they are unreadable.

### The 12 px floor

**No HTML text a user has to read is smaller than `--ui-text-xs`.** Before this the
app set text as small as 0.31rem (5px) in the vehicle workspace and 6.6px in the
model browser's glyph tiles. CSS has no "minimum font size", so the floor is kept in
three places:

1. No style sheet declares an HTML font size below 12px, shell and workspaces alike.
   The test reads every sheet named in its `FLOORED_SHEETS` list; a new sheet has to
   be added to that list.
2. `design-system.css` gives a `small`, `sub` or `sup` with no size of its own the
   floor, because the browser's default is "smaller" than the parent.
3. `responsive.css` pins a list of shell selectors to `var(--ui-text-xs)` with
   `!important`. Because it is an exact size and not a minimum, a selector only
   belongs there if its text was below 12px: adding a heading would shrink it.

**The exception is text inside SVG drawings**: the vehicle's side sketch and
orthographic view, the ViewCube's faces and the axis indicator. Those sizes are in
the drawing's own `viewBox` units and scale with the drawing, so several of them
render below 12px.

## Spacing

A 4px base, six steps, for new and reworked rules.

`--ui-space-1` 4px · `--ui-space-2` 8px · `--ui-space-3` 12px ·
`--ui-space-4` 16px · `--ui-space-5` 24px · `--ui-space-6` 32px

## Radii and elevation

`--ui-radius-1` 3px (chips, glyph tiles) · `--ui-radius-2` 5px (controls) ·
`--ui-radius-3` 8px (panels, dialogs) · `--ui-radius-pill` 999px (capability badges)

`--ui-elevation-1` lifts a chip off its panel, `--ui-elevation-2` a popover off the
page, `--ui-elevation-3` a modal off everything. Each theme declares its own three,
because a shadow that reads on #f4f5f6 is invisible on #07111c.

## Colour roles

Ten roles, each with the contrast ratio it reaches against the three surfaces.
Text roles are held to WCAG AA for normal text (4.5:1); `border-strong` and
`accent` are held to the 3:1 that WCAG 1.4.11 asks of a control boundary.
`--ui-border` is a hairline between two surfaces of the same panel, carries no
information, and is deliberately not held to a ratio.

### Studio light

| Role | Value | On surface | On raised | On sunken |
| --- | --- | --- | --- | --- |
| `--ui-surface` | `#f4f5f6` | — | — | — |
| `--ui-surface-raised` | `#ffffff` | — | — | — |
| `--ui-surface-sunken` | `#dfe2e5` | — | — | — |
| `--ui-border` | `#c6cbd0` | hairline | hairline | hairline |
| `--ui-border-strong` | `#747b82` | 3.93 | 4.29 | 3.30 |
| `--ui-text` | `#20252a` | 14.15 | 15.45 | 11.88 |
| `--ui-text-muted` | `#5a6268` | 5.69 | 6.21 | 4.77 |
| `--ui-accent` | `#c62836` | 5.12 | 5.59 | 4.30 |
| `--ui-accent-text` | `#a91926` | 6.74 | 7.36 | 5.66 |
| `--ui-warning` | `#8a5a0d` | 5.42 | 5.92 | 4.55 |
| `--ui-danger` | `#b81f2c` | 5.88 | 6.42 | 4.94 |
| `--ui-success` | `#186a4b` | 6.01 | 6.56 | 5.04 |

`--ui-on-accent`, `--ui-on-danger` and `--ui-on-success` are `#ffffff`, which
reaches 5.59, 6.42 and 6.56 against the fill it sits on.

`--ui-accent` is the fill and border value; `--ui-accent-text` is the darker one
used when the accent carries words, because the brighter red is 4.30 on the sunken
surface and that is short of AA.

### Dark

| Role | Value | On surface | On raised | On sunken |
| --- | --- | --- | --- | --- |
| `--ui-surface` | `#07111c` | — | — | — |
| `--ui-surface-raised` | `#0a1725` | — | — | — |
| `--ui-surface-sunken` | `#050a12` | — | — | — |
| `--ui-border` | `#263d54` | hairline | hairline | hairline |
| `--ui-border-strong` | `#4a7194` | 3.69 | 3.51 | 3.85 |
| `--ui-text` | `#edf5fb` | 17.23 | 16.40 | 18.00 |
| `--ui-text-muted` | `#7f94a8` | 6.06 | 5.77 | 6.33 |
| `--ui-accent` | `#42d7ff` | 11.21 | 10.67 | 11.71 |
| `--ui-warning` | `#f7c35f` | 11.69 | 11.12 | 12.21 |
| `--ui-danger` | `#ff6f7d` | 7.07 | 6.73 | 7.39 |
| `--ui-success` | `#5ee6b4` | 12.16 | 11.58 | 12.71 |

### What moved, and why

| Role | Was | Now | Was failing |
| --- | --- | --- | --- |
| studio `--muted` | `#6b737b` | `#5a6268` | 4.41:1 on the panel surface |
| studio `--amber` | `#b47716` | `#8a5a0d` | 3.44:1 — warning text was the worst in the app |
| studio `--green` | `#21865f` | `#186a4b` | 4.15:1 |
| studio `--line-strong` | `#979ea5` | `#747b82` | 2.48:1 for a control edge that needs 3:1 |
| dark `--line-strong` | `#3e607e` | `#4a7194` | 2.87:1 for the same reason |

The pale greys that small labels used in `cad-light.css` (3.1:1 to 3.9:1 on white)
now read `var(--ui-text-muted)`. Three exemptions were left alone and are correct:
white on the red accent, the disabled selection-priority icon (WCAG exempts disabled
controls), and the view-cube label, which is white with a text shadow over the 3D
view rather than over a surface.

The old aliases (`--ink-0`…`--ink-4`, `--line`, `--muted`, `--text`, `--cyan`,
`--amber`, `--green`, `--red`) still exist, because hundreds of rules read them.
Those with a matching role are now *defined as* it, so changing `--ui-text-muted`
once changes every `var(--muted)` in the app.

### Dark surfaces inside the light studio

The sketch canvas, the Automate stage, the command palette, Design Health, the
Exchange centre, the engineering review and shortcuts overlays, Smart Brain, the
camera gesture panel, Render Studio's side panels, the diagnostic toast and the
status bar's health chip are still drawn dark. One rule in `design-system.css` gives
them the dark text, warning, success, danger and focus roles back. A new dark surface
in the studio has to be added to that rule, or it gets dark ink on a dark ground.

The ratios above are for the roles. Literal colours that rules still set by hand,
mostly inside the workspaces, are not all checked.

## Focus

One ring, drawn the same way on everything a keyboard can reach:
`--ui-focus-width` (2px) solid `--ui-focus-color`, offset by `--ui-focus-offset`
(2px). The colour is amber in the dark theme and on the studio's dark surfaces, and
`#a91926` on the studio's light chrome; each reads against what it is drawn on.

`base.css` only covered `button`, `input`, `select` and `textarea`, so a link, a
disclosure triangle, a menu item or anything carrying `tabindex` was focused
invisibly. `design-system.css` adds the rest, and gives a focused row inside a
scrolling panel an inward offset plus a `--ui-focus-halo` shadow, because the
panel's edge clips an outward ring.

## Hit targets

`--ui-hit-min` is 32px and is the floor for the shell's controls: header buttons,
menu-bar and menu items, workspace tabs, ribbon buttons, panel names and the More
menu, the panel rails, the navigator tabs, timeline controls and chips, status-bar
buttons, palette results, the ViewCube's Home and named views, and buttons, lists
and text fields in the side panels, dialogs and overlays.

Three rules in `responsive.css` do it, weakest first: a list of shell controls; one
for the controls inside panels and overlays that never lowers a taller minimum a
sheet asks for; and a short list, by name, of controls whose own sheet asked for
less than 32px. Checkboxes, radio buttons and sliders keep their native size; the
label beside them is part of the target.

`--ui-hit-touch` is 44px and replaces it under `@media (pointer: coarse)` for the
menu bar, tabs, viewport controls, rails, timeline controls, header buttons and the
More menu. The question the app asks is whether the pointer is coarse, not how
wide the window is, because a 1920px touch display is still touched with a finger.

`--ui-menubar-height` is 34px in both densities, because a 32px target has to fit
inside the row.

## Density

| Token | Comfortable | Compact |
| --- | --- | --- |
| `--ui-row-height` | 32px | 28px |
| `--ui-control-height` | 32px | 28px |
| `--ui-panel-pad` | 12px | 8px |
| `--ui-gap` | 8px | 4px |

Compact comes on at `(max-height: 820px)` or `(max-width: 1366px)`, and can be
pinned with `data-density="compact"` or `="comfortable"` on any element, which is
how a probe sets it without resizing the window.

What the four tokens drive: the side panels' padding, the browser row height
(44px comfortable, 40px compact, both above the 32px floor), the parameter field
height, and the gap between inspector cards. Nothing is hidden between the two
densities.

`--ui-ribbon-height` and `--ui-ribbon-button` are **not** density tokens. They are
declared on `:root` and lowered in the ribbon's own steps, because the compact
density comes on earlier than the button's first step: at 1366x768 a compact ribbon
row would clip a two-line label. Every group is one button over one 32px name row
(a toolbar panel's name is itself a button, which opens the panel).

| Window | Ribbon row | Button | Shows |
| --- | --- | --- | --- |
| taller than 820px | 116px | 76px | icon, two label lines, hint |
| 701 to 820px tall | 110px | 70px | icon, two label lines, hint |
| 700px or shorter, or 700px or narrower | 92px | 52px | icon, two label lines |

At the last step the hint line is dropped: at the 12px floor it cannot be set at
all without taking the label's second line. It is still on the button's tooltip and
in the More menu. The Drawing ribbon keeps both lines and becomes one row of
buttons instead of two. **No command is removed at any step.**

## Layout contract

Window sizes the shell must hold, from `docs/RELEASE_CHECKLIST.md`:
1024x640, 1280x650, 1366x768, 1536x730, 1920x1080, 2560x1300, and sensibly
narrower.

- **Three columns, one template.** `.workbench-grid` is
  `var(--ui-browser-w) minmax(0, 1fr) var(--ui-inspector-w)`, where the two widths
  are `clamp(200px, 19vw, 238px)` and `clamp(285px, 26vw, 310px)`. The canvas
  column is `minmax(0, 1fr)`, never `minmax(520px, …)`, so a narrow window cannot
  push the page sideways.
- **Collapsing a panel swaps one variable** for `--ui-rail-size` (36px). The panel
  keeps its cell and is hidden with `visibility`, which also takes its contents out
  of the tab order; a rail is drawn over the cell it left behind, carrying the
  button that brings it back. While the panel is open the same button sits in a
  32px strip above it, so it covers nothing. Tabbing runs browser rail, browser,
  canvas, inspector, inspector rail. Below 981px of width the panels are rows of a
  scrolling page and there are no rails.
- **The ribbon overflows into a menu** (`ui/RibbonOverflow.tsx`). It measures the
  ribbon; what does not fit leaves it and is listed, by group, in a "More" menu at
  the right end, where choosing a command clicks the real ribbon button. A plain
  group splits between two buttons; a toolbar panel moves whole, with everything in
  its drop-down. It works from the ribbon's own markup, so a new group or panel
  needs no registration. The menu shows a command's on and disabled state, and the
  More control is marked while a command in it is on.
- **Nothing floating is larger than the window.** Each popover, menu and dialog
  sets its own `max-height` against `100dvh` and scrolls inside. `responsive.css`
  has a zero-specificity fence, `:where(.studio-app) :where(…)`, that bounds the
  size of any floating surface which forgets to; because it carries no specificity,
  every surface with its own tighter limit keeps it. It bounds size, not position.
- **The bottom edge.** A diagnostic is raised above the timeline strip. At 701px of
  width and up, the strip keeps room at its right end for the Smart Brain launcher.
- **The stacking ladder** is chrome 15, timeline strip 30, ribbon drop-down and
  overflow menu 170, dialog backdrop 200, timeline step menu 240. The ribbon is its
  own stacking context at 9, so it is lifted to 170 while either kind of menu is
  open, or the timeline strip paints over the menu's lower rows.
- **The status bar truncates its message, never its facts.** The message is a whole
  sentence and the facts are short and fixed, so the message is the part that gives
  way. The facts themselves drop from the right at 1500px, 1320px and 1180px, in
  the order workspace, selection filter, selection count — each of which is also
  shown in the tabs, the viewport controller or the browser.

Static checks of all of this live in `tests/layout-window-size.test.ts` and
`tests/design-system.test.ts`. The behaviour itself is checked in a real browser
with `scripts/layout-probe.js` at the six window sizes above; an empty `problems`
list at each one is the pass condition. The static tests do not replace that run.

## Motion

`prefers-reduced-motion: reduce` collapses every animation and transition to
0.01ms in `responsive.css`. A scroll asked for by script is not reached by CSS, so
it takes its behaviour from `scrollMotion()` in `apps/studio-web/src/motion.ts`.
Nothing in the shell depends on an animation to be usable.
