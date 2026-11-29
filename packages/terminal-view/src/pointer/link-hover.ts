// 链接的悬停高亮与打开：记录写入流里的 OSC 8 位置，悬停时画下划线、指针变手形，⌘ / Ctrl + 点击时打开。
import type { CanvasRenderer } from "ghostty-web";

import type { TerminalModel } from "../model.ts";
import type { CellPoint } from "./cells.ts";
import { HyperlinkTracker, linkAt } from "./links.ts";
import type { Link } from "./links.ts";

export interface LinkHoverHost {
  readonly root: HTMLElement;
  readonly renderer: CanvasRenderer;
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

export class LinkHover {
  readonly #host: LinkHoverHost;
  readonly #tracker = new HyperlinkTracker();
  #hovered: Link | null = null;

  constructor(host: LinkHoverHost) {
    this.#host = host;
  }

  /** 写入终端输出；顺带记下 OSC 8 链接的位置。 */
  write(data: Uint8Array | string): void {
    this.#tracker.write(this.#host.terminal(), data);
  }

  /** 终端状态被重建或改尺寸：旧位置不再可信。 */
  reset(): void {
    this.#tracker.reset();
    this.hover(null);
  }

  hoverAt(point: CellPoint): void {
    this.hover(linkAt(this.#host.terminal(), this.#tracker, point));
  }

  /** 打开该格上的链接；没有链接时返回 false。 */
  open(point: CellPoint): boolean {
    const link = linkAt(this.#host.terminal(), this.#tracker, point);
    if (!link) return false;
    // 同整包 Terminal：在新窗口打开，不带 opener。
    window.open(link.uri, "_blank", "noopener,noreferrer");
    return true;
  }

  hover(link: Link | null): void {
    if (sameLink(this.#hovered, link)) return;
    this.#hovered = link;
    const host = this.#host;
    host.root.style.cursor = link ? "pointer" : "";
    if (link) {
      const row = link.row - host.terminal().getScrollbackLength() + host.offset();
      host.renderer.setHoveredLinkRange({
        startX: link.startCol,
        startY: row,
        endX: link.endCol,
        endY: row,
      });
    } else {
      host.renderer.setHoveredLinkRange(null);
    }
    host.requestRender();
  }
}
