// Link hover highlighting and opening: underline and pointer cursor on hover, open on Cmd / Ctrl + click.
import type { TerminalModel } from "../model.ts";
import type { CellPoint } from "./cells.ts";
import { linkAt } from "./links.ts";
import type { Link } from "./links.ts";
import type { PointerPaint } from "./paint.ts";

export interface LinkHoverHost {
  readonly root: HTMLElement;
  readonly paint: PointerPaint;
  terminal(): TerminalModel;
  offset(): number;
  requestRender(): void;
}

function sameLink(left: Link | null, right: Link | null): boolean {
  if (left === right) return true;
  return (
    left !== null &&
    right !== null &&
    left.uri === right.uri &&
    left.row === right.row &&
    left.startCol === right.startCol &&
    left.endCol === right.endCol
  );
}

/** Span of a hovered link in the viewport (row and cols are viewport coordinates; cols are a closed interval). */
export interface ViewportLink {
  readonly row: number;
  readonly startCol: number;
  readonly endCol: number;
}

export class LinkHover {
  readonly #host: LinkHoverHost;
  #hovered: Link | null = null;

  constructor(host: LinkHoverHost) {
    this.#host = host;
  }

  /** Terminal state was rebuilt or resized: old coordinates are no longer valid. */
  reset(): void {
    this.hover(null);
  }

  hoverAt(point: CellPoint): void {
    this.hover(linkAt(this.#host.terminal(), point));
  }

  /** Open the link at this cell; returns false if there is no link. */
  open(point: CellPoint): boolean {
    const link = linkAt(this.#host.terminal(), point);
    if (!link) return false;
    // Matches the Terminal package: open in a new window without an opener.
    window.open(link.uri, "_blank", "noopener,noreferrer");
    return true;
  }

  /** Hovered link position in viewport coordinates (for external renderer underlining, SIGO-185); null when none. */
  get hovered(): ViewportLink | null {
    const link = this.#hovered;
    if (!link) return null;
    const host = this.#host;
    const row = link.row - host.terminal().getScrollbackLength() + host.offset();
    return { row, startCol: link.startCol, endCol: link.endCol };
  }

  hover(link: Link | null): void {
    if (sameLink(this.#hovered, link)) return;
    this.#hovered = link;
    const host = this.#host;
    host.root.style.cursor = link ? "pointer" : "";
    if (link) {
      const row = link.row - host.terminal().getScrollbackLength() + host.offset();
      host.paint.setHoveredLinkRange({
        startX: link.startCol,
        startY: row,
        endX: link.endCol,
        endY: row,
      });
    } else {
      host.paint.setHoveredLinkRange(null);
    }
    host.requestRender();
  }
}
