// 组合期间锁住页面与祖先滚动容器的滚动位置。
// 浏览器在输入框内容变化时会把插入点滚进可见区；光标格在窄窗格或页面外时，打拼音会让页面或窗格跳走。
// 组合开始时记下 window 与各祖先的滚动位置，组合期间它们一旦滚动就立刻还原（scroll 事件在绘制前派发，不会闪）。

interface Saved {
  readonly target: Element | Window;
  readonly left: number;
  readonly top: number;
}

function snapshot(element: Element): Saved[] {
  const saved: Saved[] = [];
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (
      node.scrollLeft !== 0 ||
      node.scrollTop !== 0 ||
      node.scrollWidth > node.clientWidth ||
      node.scrollHeight > node.clientHeight
    ) {
      saved.push({ target: node, left: node.scrollLeft, top: node.scrollTop });
    }
  }
  const view = element.ownerDocument.defaultView;
  if (view) saved.push({ target: view, left: view.scrollX, top: view.scrollY });
  return saved;
}

function restore(saved: readonly Saved[]) {
  for (const { target, left, top } of saved) {
    if ("scrollX" in target) {
      if (target.scrollX !== left || target.scrollY !== top) target.scrollTo(left, top);
    } else if (target.scrollLeft !== left || target.scrollTop !== top) {
      target.scrollLeft = left;
      target.scrollTop = top;
    }
  }
}

export class ScrollGuard {
  readonly #element: Element;
  #saved: Saved[] | null = null;

  constructor(element: Element) {
    this.#element = element;
  }

  /** 组合开始：记下滚动位置并开始守住。 */
  lock(): void {
    if (this.#saved) return;
    this.#saved = snapshot(this.#element);
    this.#element.ownerDocument.defaultView?.addEventListener("scroll", this.#onScroll, {
      capture: true,
      passive: true,
    });
  }

  /** 立即还原（输入框内容刚变化时调用）。 */
  restore(): void {
    if (this.#saved) restore(this.#saved);
  }

  /** 组合结束：停止守住。 */
  unlock(): void {
    if (!this.#saved) return;
    this.#saved = null;
    this.#element.ownerDocument.defaultView?.removeEventListener("scroll", this.#onScroll, {
      capture: true,
    });
  }

  #onScroll = () => {
    this.restore();
  };
}
