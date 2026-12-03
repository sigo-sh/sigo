// 视口在窗格卡片里的留边（SIGO-286 单画布）：量得到的窗格按自己的；从没显示过的后台窗格量不到（隐藏时不排版），
// 借同一种外观的窗格量到的（SIGO-296）。外观由卡片标的 `data-pane-chrome` 区分：底部有没有状态条、是哪种条，
// 留边差一行条的高度；借错了，后台终端按错的行数预定尺寸，首次点开当场改尺寸、重排，主区出中间帧。React-free。

export interface PaneInsets {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly originX: number;
  readonly originY: number;
}

/** 窗格自己量到的留边，连同量的时候卡片的外观。 */
export interface MeasuredInsets {
  readonly chrome: string;
  readonly insets: PaneInsets;
}

/** 卡片外观标记（窗格组件写在卡片上）。 */
export const PANE_CHROME_ATTRIBUTE = "data-pane-chrome";

/** 读窗格卡片的外观；没有标记时是空串（没有状态条）。 */
export function paneChrome(leaf: Element | null): string {
  return (
    leaf?.querySelector(`[${PANE_CHROME_ATTRIBUTE}]`)?.getAttribute(PANE_CHROME_ATTRIBUTE) ?? ""
  );
}

export class PaneInsetsMemory {
  readonly #typical = new Map<string, PaneInsets>();
  #latest: PaneInsets | undefined;

  /** 某种外观的窗格量到一次留边。 */
  measured(chrome: string, insets: PaneInsets): void {
    this.#typical.set(chrome, insets);
    this.#latest = insets;
  }

  /**
   * 排版用的留边：自己量过且外观没变用自己的；否则借同外观的；还没有同外观的量到时退回最近量到的（只差一行条，
   * 首次显示时量到真值再纠正）。
   */
  insetsFor(own: MeasuredInsets | undefined, chrome: string): PaneInsets | undefined {
    if (own && own.chrome === chrome) return own.insets;
    return this.#typical.get(chrome) ?? own?.insets ?? this.#latest;
  }
}
