/**
 * The ribbon's overflow. The ribbon is one row and stays one row: when a workspace has more commands than the window is wide (Sketch has
 * eleven groups), the ones that do not fit leave the ribbon and are listed in a "More" menu at its right end. Nothing is cut off at the
 * edge and nothing has to be found with a sideways scrollbar.
 *
 * It works from the ribbon's own DOM, not from a second list of commands, so a group or a whole toolbar panel added to
 * WorkbenchRibbon.tsx takes part without being registered anywhere. A plain group (`.ribbon-group`) can be split between two of its
 * buttons. A toolbar panel (`.ribbon-panel`) moves as one piece, with everything in its drop-down. Choosing a command in the menu clicks the
 * real ribbon button, so there is one handler per command and the two places cannot behave differently.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** One group of the ribbon as it lies with nothing hidden. Every edge is in pixels from the ribbon's left edge. */
export interface RibbonGroupBox {
  /** A toolbar panel, which is never split. */
  readonly atomic: boolean;
  readonly right: number;
  /** The right edge of each item in the group's row of buttons, in order. */
  readonly buttonRights: readonly number[];
}

export interface RibbonFit {
  /** How many leading groups stay whole. Every group after the next one is hidden. */
  readonly whole: number;
  /** How many leading items of the next group stay on the ribbon. 0 hides that group as well. */
  readonly split: number;
}

/**
 * Decides what stays on the ribbon, or null when everything fits and no menu is needed. `width` is the room the groups have, `moreWidth` what
 * the More control takes from it once it is shown, and `groupTrail` the padding and border a split group keeps after its last button.
 */
export function planRibbonFit(groups: readonly RibbonGroupBox[], width: number, moreWidth: number, groupTrail: number): RibbonFit | null {
  // One pixel of slack: a fractional layout width must not read as overflow.
  if (groups.every((group) => group.right <= width + 1)) return null;
  const limit = width - moreWidth;
  let whole = 0;
  while (whole < groups.length && (groups[whole]?.right ?? Infinity) <= limit) whole += 1;
  const next = groups[whole];
  let split = 0;
  if (next !== undefined && !next.atomic) {
    for (const right of next.buttonRights) {
      if (right + groupTrail > limit) break;
      split += 1;
    }
  }
  return { whole, split };
}

interface OverflowCommand {
  readonly label: string;
  readonly hint: string;
  readonly disabled: boolean;
  /** undefined for a command that is not a toggle. */
  readonly pressed: boolean | undefined;
  readonly button: HTMLButtonElement;
}

interface OverflowGroup {
  readonly label: string;
  readonly commands: readonly OverflowCommand[];
}

const GROUPS = ":scope > .ribbon-group";
/** Everything in a group's row: buttons, and the information tiles and chips that sit among them. */
const ITEMS = ":scope > div > *";

/** Lays the ribbon out: first with everything on it, to measure it, then with what does not fit marked as hidden (see responsive.css). */
function fitRibbon(ribbon: HTMLElement, more: HTMLElement): void {
  ribbon.removeAttribute("data-ribbon-overflowing");
  ribbon.removeAttribute("data-ribbon-facts");
  for (const node of ribbon.querySelectorAll("[data-overflowed], [data-ribbon-split]")) {
    node.removeAttribute("data-overflowed");
    node.removeAttribute("data-ribbon-split");
  }
  ribbon.scrollLeft = 0;

  const left = ribbon.getBoundingClientRect().left;
  const width = ribbon.clientWidth - (Number.parseFloat(getComputedStyle(ribbon).paddingRight) || 0);
  const groups = [...ribbon.querySelectorAll<HTMLElement>(GROUPS)];
  const boxes = groups.map((group): RibbonGroupBox => ({
    atomic: group.classList.contains("ribbon-panel"),
    right: group.getBoundingClientRect().right - left,
    buttonRights: [...group.querySelectorAll<HTMLElement>(ITEMS)].map((item) => item.getBoundingClientRect().right - left)
  }));

  if (planRibbonFit(boxes, width, 0, 0) === null) {
    // Every group fits. The revision and selection read-out is the one thing that may still not, and it is information, not a command.
    if (ribbon.scrollWidth > ribbon.clientWidth + 1) ribbon.setAttribute("data-ribbon-facts", "hidden");
    return;
  }

  ribbon.setAttribute("data-ribbon-overflowing", "");
  const style = groups[0] === undefined ? undefined : getComputedStyle(groups[0]);
  const trail = style === undefined ? 0 : (Number.parseFloat(style.paddingRight) || 0) + (Number.parseFloat(style.borderRightWidth) || 0);
  const fit = planRibbonFit(boxes, width, more.getBoundingClientRect().width, trail);
  if (fit === null) return;
  groups.forEach((group, index) => {
    if (index < fit.whole) return;
    if (index === fit.whole && fit.split > 0) {
      group.setAttribute("data-ribbon-split", "");
      for (const item of [...group.querySelectorAll<HTMLElement>(ITEMS)].slice(fit.split)) item.setAttribute("data-overflowed", "");
      return;
    }
    group.setAttribute("data-overflowed", "");
  });
}

/** The commands that are off the ribbon right now, by group. A hidden toolbar panel brings everything in its drop-down with it. */
function hiddenCommands(ribbon: HTMLElement): readonly OverflowGroup[] {
  return [...ribbon.querySelectorAll<HTMLElement>(GROUPS)].flatMap((group) => {
    const buttons = group.hasAttribute("data-overflowed")
      ? [...group.querySelectorAll<HTMLButtonElement>("button")]
      : [...group.querySelectorAll<HTMLButtonElement>(":scope > div > button[data-overflowed]")];
    if (buttons.length === 0) return [];
    const commands = buttons.map((button): OverflowCommand => {
      const name = button.getAttribute("aria-label");
      const pressed = button.getAttribute("aria-pressed");
      return {
        label: name ?? button.querySelector("strong")?.textContent ?? button.textContent ?? "",
        hint: name === null ? button.querySelector(":scope > small")?.textContent ?? "" : "",
        disabled: button.disabled,
        pressed: pressed === null ? undefined : pressed === "true",
        button
      };
    });
    return [{ label: group.getAttribute("aria-label") ?? "", commands }];
  });
}

/** What the layout depends on. While it is unchanged the ribbon is not measured again, so an ordinary re-render costs no extra layout. */
function ribbonSignature(ribbon: HTMLElement, host: HTMLElement): string {
  const content = [...ribbon.children].filter((child) => child !== host && !child.classList.contains("ribbon-project-facts")).map((child) => `${child.getAttribute("aria-label") ?? ""}=${child.textContent ?? ""}`);
  return `${ribbon.clientWidth}x${ribbon.clientHeight};${content.join(";")}`;
}

export function RibbonOverflow(): React.JSX.Element {
  const hostRef = useRef<HTMLDetailsElement>(null);
  const fitted = useRef("");
  const [menu, setMenu] = useState<{ readonly groups: readonly OverflowGroup[]; readonly right: number; readonly top: number; readonly maxHeight: number } | undefined>(undefined);

  const refit = (): void => {
    const host = hostRef.current;
    const ribbon = host?.closest<HTMLElement>(".command-ribbon");
    if (host === null || ribbon === null || ribbon === undefined) return;
    const signature = ribbonSignature(ribbon, host);
    if (signature !== fitted.current) {
      fitRibbon(ribbon, host);
      fitted.current = signature;
    }
    // A tool can be on while its button is in the menu; the More control says so.
    host.toggleAttribute("data-active", ribbon.querySelector('[data-overflowed] button[aria-pressed="true"], button[data-overflowed][aria-pressed="true"]') !== null);
  };

  // After every render: the ribbon changes with the workspace, the selection and the document, and this component renders with it.
  useLayoutEffect(refit);

  useEffect(() => {
    const host = hostRef.current;
    const ribbon = host?.closest<HTMLElement>(".command-ribbon");
    if (host === null || ribbon === null || ribbon === undefined) return undefined;
    const close = (): void => { host.open = false; };
    const resized = (): void => { close(); refit(); };
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => refit());
    observer?.observe(ribbon);
    const outside = (event: PointerEvent): void => { if (!host.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || !host.open) return;
      event.stopPropagation();
      close();
      host.querySelector("summary")?.focus();
    };
    window.addEventListener("resize", resized);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resized);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, []);

  /** Reads the list and places the menu when it opens. It is fixed to the window, because the ribbon clips whatever sticks out of it. */
  const toggled = (host: HTMLDetailsElement): void => {
    const ribbon = host.closest<HTMLElement>(".command-ribbon");
    if (!host.open || ribbon === null) {
      setMenu(undefined);
      return;
    }
    const view = ribbon.getBoundingClientRect();
    const top = Math.round(view.bottom) + 2;
    setMenu({ groups: hiddenCommands(ribbon), right: Math.max(8, Math.round(window.innerWidth - view.right) + 8), top, maxHeight: Math.max(160, window.innerHeight - top - 12) });
  };

  const run = (command: OverflowCommand): void => {
    const host = hostRef.current;
    if (host !== null) {
      host.open = false;
      // Focus goes back to the control first, so a dialog the command opens has somewhere sensible to return it to.
      host.querySelector("summary")?.focus();
    }
    command.button.click();
  };

  /** Arrow keys, Home and End move through the menu, as they do in the menu bar's menus. */
  const moveFocus = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const to = event.key === "ArrowDown" ? (at + 1) % items.length : event.key === "ArrowUp" ? (at <= 0 ? items.length - 1 : at - 1) : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : undefined;
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    items[to]?.focus();
  };

  return <details ref={hostRef} className="ribbon-overflow-menu" onToggle={(event) => toggled(event.currentTarget)}>
    <summary aria-label="More commands that do not fit the ribbon" title="Commands that do not fit the ribbon at this window width">More ▾</summary>
    <div className="ribbon-overflow-drop" role="menu" aria-label="Commands that do not fit the ribbon" onKeyDown={moveFocus} style={menu === undefined ? undefined : { right: menu.right, top: menu.top, maxHeight: menu.maxHeight }}>
      {menu?.groups.map((group) => <div key={group.label} className="ribbon-overflow-group" role="group" aria-label={group.label}>
        <span aria-hidden="true">{group.label}</span>
        {group.commands.map((command, index) => <button key={`${command.label}:${index}`} role={command.pressed === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={command.pressed} disabled={command.disabled} onClick={() => run(command)}>
          <strong>{command.label}</strong>
          {command.hint !== "" && <small>{command.hint}</small>}
        </button>)}
      </div>)}
    </div>
  </details>;
}
