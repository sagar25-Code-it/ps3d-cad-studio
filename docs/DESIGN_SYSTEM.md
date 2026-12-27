# PS3D design system

This is the written-down half of the shell's appearance. The other half is
`apps/studio-web/src/styles/design-system.css`, which declares every token named
here as a CSS custom property. If the two disagree, the stylesheet is what ships
and this file is the bug.

The rules in `tests/design-system.test.ts` read both, so a token that is renamed,
removed, or dropped below its contrast ratio fails the suite rather than the
release review.

## What this is not

It is not a new look. Every value below was already somewhere in the app; the
system gives it a name so the same decision is not re-made in thirty places. Four
colours did move, and only because the old value did not reach the contrast ratio
that its role requires. They are listed under **Colour roles**.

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

**Nothing a user has to read is smaller than `--ui-text-xs`.** Before this the
shell set text as small as 0.41rem — 6.6px — in the browser's glyph tiles, 7.2px
on the ribbon's panel names and the project facts, 8px on the body-size fields,
and 9px on the named-face rows.

The floor is enforced in two places, because CSS has no "minimum font size":

1. The shell's own sheets (`base.css`, `design-system.css`, `shell.css`,
   `chrome.css`, `timeline.css`, `cad-light.css`, `theme-upgrade.css`,
   `command-panel.css`, `responsive.css`) declare no font size below 12px at all.
   Every one was mapped onto the scale above.
2. `responsive.css` ends with a list of shell selectors pinned to
   `var(--ui-text-xs)` with `!important`, which catches anything a workspace sheet
   sets later.

Because the floor is an exact size and not a minimum, a selector only belongs in
list 2 if its text was *below* 12px. Adding a heading to that list shrinks it.

Raising the floor made two rows taller, and both were resized in the same change:
the ribbon button went from 70px to 76px (26px icon, 26px label, 16px hint), and
the Drawing ribbon's two short rows went from 33px to 36px each.

## Spacing

A 4px base, six steps. Every gap, padding and inset in the shell is one of them.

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

Twenty-one further `color:` declarations in `cad-light.css` used a grey between
`#858c92` and `#747c83` — 3.1:1 to 3.9:1 on white — for small labels. They now read
`var(--ui-text-muted)`. Three exemptions were left alone and are correct: white on
the red accent, the disabled selection-priority icon (WCAG exempts disabled
controls), and the view-cube label, which is white with a text shadow over the 3D
view rather than over a surface.

The old aliases (`--ink-0`…`--ink-4`, `--line`, `--muted`, `--text`, `--cyan`,
`--amber`, `--green`, `--red`) still exist, because hundreds of rules read them.
They are now *defined as* the roles, so changing `--ui-text-muted` once changes
every `var(--muted)` in the app.

## Focus

One ring, drawn the same way on everything a keyboard can reach:
`--ui-focus-width` (2px) solid `--ui-focus-color`, offset by `--ui-focus-offset`
(2px). The colour is the amber in the dark theme and `#a91926` in the studio, each
of which reads against its own chrome.

`base.css` only covered `button`, `input`, `select` and `textarea`, so a link, a
disclosure triangle, a menu item or anything carrying `tabindex` was focused
invisibly. `design-system.css` adds the rest, and gives a focused row inside a
scrolling panel an inward offset plus a `--ui-focus-halo` shadow, because the
panel's edge clips an outward ring.

## Hit targets

`--ui-hit-min` is 32px and is the floor for every control in the shell:
header buttons, menu-bar items, menu items, workspace tabs, ribbon panel and
overflow summaries, the panel rails, the navigator tabs, timeline controls and
chips, status-bar buttons, palette results.

`--ui-hit-touch` is 44px and replaces it under `@media (pointer: coarse)` — the
question the app asks is whether the pointer is coarse, not how wide the window is,
because a 1920px touch display is still touched with a finger.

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

`--ui-ribbon-height` is **not** a density token. It is declared once on `:root` at
112px and lowered inside the ribbon's own steps, because the ribbon follows its
button and the compact density comes on earlier than the button's first step — at
1366x768 a compact ribbon row would clip a two-line label. The three steps:

| Window | Ribbon row | Button | Shows |
| --- | --- | --- | --- |
| taller than 820px | 112px | 76px | icon, two label lines, hint |
| 701–820px tall | 102px | 66px | icon, two label lines, hint |
| 700px or shorter, or 700px or narrower | 86px | 52px | icon, two label lines |

At the last step the hint line is dropped: at the 12px floor it cannot be set at
all without taking the label's second line. It is still on the button's tooltip and
in the panel's drop-down. **No command is removed at any step.**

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
  32px strip the panel reserves at its top, so it covers nothing. Each rail is
  rendered next to its panel, so tabbing runs browser rail → browser → canvas →
  inspector → inspector rail.
- **The ribbon overflows into a menu.** A "More" control is sticky at the right end
  of the ribbon and appears only when the ribbon's `scrollWidth` really does exceed
  its `clientWidth`. Its menu lists every group in the ribbon, marks the ones the
  window is cutting off right now, and scrolls the chosen one into view and focuses
  its first command. The ribbon never wraps into a second row, and no group is
  dropped.
- **Nothing floating leaves the window.** Each popover, menu and dialog sets its
  own `max-height` against `100dvh` and scrolls inside. `responsive.css` ends with
  a zero-specificity fence — `:where(.studio-app) :where(…)` — that bounds any
  floating surface which forgets to; because it carries no specificity, every
  surface with its own tighter limit keeps it.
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
list at each one is the pass condition.

## Motion

`prefers-reduced-motion: reduce` collapses every animation and transition to
0.01ms in `responsive.css`. Anything new that moves inherits that; nothing in the
shell depends on an animation to be usable.
