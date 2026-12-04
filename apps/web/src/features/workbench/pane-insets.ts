// Viewport insets inside a pane card (SIGO-286 single canvas): panes that can be measured use their
// own; background panes that have never been shown cannot be measured (unlaid-out while hidden), so
// they borrow from a pane with the same chrome (SIGO-296). Chrome is identified by `data-pane-chrome`
// on the card: whether a bottom status bar is present and which kind changes the inset by one bar's
// height. Borrowing the wrong one makes background terminals presize with the wrong row count, causing
// an immediate resize/reflow and an intermediate frame on first open. React-free.

export interface PaneInsets {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly originX: number;
  readonly originY: number;
}

/** Measured insets for a pane along with the card's chrome attribute at measurement time. */
export interface MeasuredInsets {
  readonly chrome: string;
  readonly insets: PaneInsets;
}

/** Card chrome marker attribute written by the pane component. */
export const PANE_CHROME_ATTRIBUTE = "data-pane-chrome";

/** Reads a pane card's chrome attribute; empty string when unmarked (no status bar). */
export function paneChrome(leaf: Element | null): string {
  return (
    leaf?.querySelector(`[${PANE_CHROME_ATTRIBUTE}]`)?.getAttribute(PANE_CHROME_ATTRIBUTE) ?? ""
  );
}

export class PaneInsetsMemory {
  readonly #typical = new Map<string, PaneInsets>();
  #latest: PaneInsets | undefined;

  /** Records measured insets for a given card chrome. */
  measured(chrome: string, insets: PaneInsets): void {
    this.#typical.set(chrome, insets);
    this.#latest = insets;
  }

  /**
   * Insets to use for layout: use own measured insets if chrome has not changed; otherwise borrow from
   * matching chrome, or fall back to the most recent measurement (off by at most one bar, corrected
   * once measured on first display).
   */
  insetsFor(own: MeasuredInsets | undefined, chrome: string): PaneInsets | undefined {
    if (own && own.chrome === chrome) return own.insets;
    return this.#typical.get(chrome) ?? own?.insets ?? this.#latest;
  }
}
