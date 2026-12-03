/**
 * 一格：颜色是已解析的 RGB，默认底色为 0,0,0（渲染器不画底）；`width` 0 是宽字符尾格；`grapheme_len > 0`
 * 时完整文字经 `getGraphemeString` 取。`flags` 是样式位（与 @sigo/terminal-vt 打包格子的低 8 位同值：粗 1、斜 2、下划线 4、删除线 8、
 * 反显 16、隐藏 32、暗淡 128）。
 */
export interface TerminalCell {
  codepoint: number;
  fg_r: number;
  fg_g: number;
  fg_b: number;
  bg_r: number;
  bg_g: number;
  bg_b: number;
  flags: number;
  width: number;
  hyperlink_id: number;
  grapheme_len: number;
}

/**
 * 视图读的终端状态：屏幕模型（本地呈现路径读 @sigo/terminal-vt 的屏幕 SAB，ADR-0028）。只列视图、指针层与读屏层实际用到的成员。
 */
export interface TerminalModel {
  readonly cols: number;
  /** 活动屏 kitty 键盘标志；尚未收到可信值时为 undefined。 */
  readonly kittyKeyboardFlags?: number | undefined;
  /** 订阅恢复时，活动屏模式等新快照重新确认。 */
  readonly screenModesPending?: boolean;
  getViewport(): TerminalCell[];
  getLine(y: number): TerminalCell[] | null;
  getCursor(): { x: number; y: number; visible: boolean };
  getDimensions(): { cols: number; rows: number };
  isRowDirty(y: number): boolean;
  needsFullRedraw(): boolean;
  clearDirty(): void;
  getGraphemeString(row: number, col: number): string;
  getScrollbackLength(): number;
  getScrollbackLine(offset: number): TerminalCell[] | null;
  getScrollbackGraphemeString(offset: number, col: number): string;
  isAlternateScreen(): boolean;
  hasBracketedPaste(): boolean;
  getMode(mode: number, isAnsi?: boolean): boolean;
  /** 格子 `hyperlink_id` 对应的 OSC 8 链接目标（SIGO-193）；没有这个能力的模型只认文本里的 URL。 */
  hyperlinkUri?(id: number): string | undefined;
  /** 当前屏幕的 kitty 图片放置（SIGO-193）；没有这个能力的模型不画图片。 */
  images?(): TerminalImages;
}

/**
 * 一张 kitty 图片的像素（RGBA）。`sourceWidth`/`sourceHeight` 是原图尺寸：像素可能被模型抽样缩小过，
 * 放置的源矩形按原图给。
 */
export interface TerminalImage {
  readonly id: number;
  readonly width: number;
  readonly height: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
}

/**
 * 当前屏幕的图片放置（SIGO-193）：位置是屏幕格（行可为负 = 顶部滚出），偏移与尺寸按模型的格子像素
 * （`cellWidth`×`cellHeight`），视图按自己的格子等比换算。`version` 变了才需要重摆。
 */
export interface TerminalImages {
  /** 这一代完整放置和所有被引用的像素均已到达。 */
  readonly complete?: boolean;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly version: number;
  readonly placements: readonly {
    readonly image: TerminalImage;
    readonly col: number;
    readonly row: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly sourceX: number;
    readonly sourceY: number;
    readonly sourceWidth: number;
    readonly sourceHeight: number;
    readonly z: number;
  }[];
}

/** 主题色（0xRRGGBB）：默认前景与 16 色调色板，按 ANSI 槽位顺序。 */
export interface TerminalModelColors {
  readonly foreground?: number;
  readonly palette?: readonly number[];
}

/**
 * 外部持有的终端状态（屏幕模型）：视图不解析 VT、不重建它，换主题时只把主题色交给它；内容变化后由
 * 持有方调 `TerminalView.refresh()` 请求重画。
 */
export interface ExternalTerminalModel extends TerminalModel {
  setColors(colors: TerminalModelColors): void;
}

/**
 * 交给外部渲染器的外观（SIGO-182）：格子度量是 CSS 像素（视图自己量，与 `cellSize` 同源，另带基线），颜色是 0xRRGGBB，
 * 调色板按 ANSI 槽位顺序；`background` 是实际要铺的默认底色（窗格表面优先于主题底色）。
 */
export interface ExternalRendererLook {
  readonly cols: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly baseline: number;
  readonly dpr: number;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly foreground: number;
  readonly background: number;
  readonly cursor: number;
  readonly palette: readonly number[];
  readonly cursorStyle: "block" | "bar" | "underline";
  readonly focused: boolean;
  /** 光标闪烁（SIGO-185）：渲染器自己按 530ms 的节拍切亮暗，只重画光标。 */
  readonly cursorBlink: boolean;
  /** 选区底色与字色（0xRRGGBB；主题没给时取 #d4d4d4 / #1e1e1e）。 */
  readonly selectionBackground: number;
  readonly selectionForeground: number;
}

/**
 * 交给外部渲染器的交互图层（SIGO-185）：状态都归视图（指针层、输入层、滚动位置），每次变化整份推过去。
 * 坐标一律是视口格坐标（0 起）或视口内 CSS 像素；没有某一项时为 null。
 *
 * - `history`：回看时视口顶部 `rows` 行的历史（主线程从屏幕模型取，颜色已按主题解析）。每格 3 个字
 *   `[前景 0xRRGGBB, 底色 0xRRGGBB, 样式位 | 宽度 << 8 | 字数 << 16]`，各格文字按码点依次拼在 `text` 里。
 *   屏幕行随之下移 `rows` 行；有历史时不画光标（与 CanvasRenderer 一致）。
 * - `selection`：选区（闭区间，起点在前）。`link`：悬停链接所在行与列段（闭区间）。
 * - `scrollbar`：竖条左边、轨道与滑块的纵向位置（CSS 像素，与指针层命中检测同一套几何）与不透明度。
 * - `preedit`：预编辑串按格排好的字素，每个 3 个字 `[列, 行, 宽度 | 输入法选中 << 8 | 字数 << 16]`。
 * - `scroll`（SIGO-192）：亚行滚动，视口在 `history` 之上再往上滚的 CSS 像素（不足一行）。大于 0 时 `history` 的第一行是
 *   视口第 0 行之上那一行（渲染器把它画在视口之上，格子与字形整体下移 `scroll`，滚动条不动）。可省略（等同 0）。
 * - `matches`（SIGO-192）：回看搜索的匹配，`spans` 每个 4 个字 `[起行, 起列, 止行, 止列]`（视口坐标，闭区间），`active`
 *   是当前项在其中的下标（-1 = 当前项不在视口里）。可省略（等同 null）。
 * - `selection.rectangle`（SIGO-192）：矩形选区（两端是左上与右下两角）。
 * - `prediction`（SIGO-191）：本地预测回显的字，每个 3 个字 `[列, 行, 宽度 | 字数 << 16]`（屏幕格坐标）与预测光标；
 *   渲染器按预测样式画（字 + 底部细线），光标改画在 `cursor`。回看中不推。可省略（等同 null）。
 */
export interface ExternalRendererOverlay {
  readonly history: {
    readonly rows: number;
    readonly cells: Uint32Array;
    readonly text: string;
  } | null;
  readonly selection: {
    readonly startRow: number;
    readonly startCol: number;
    readonly endRow: number;
    readonly endCol: number;
    readonly rectangle?: boolean;
  } | null;
  readonly link: {
    readonly row: number;
    readonly startCol: number;
    readonly endCol: number;
  } | null;
  readonly scrollbar: {
    readonly left: number;
    readonly trackTop: number;
    readonly trackHeight: number;
    readonly thumbTop: number;
    readonly thumbHeight: number;
    readonly opacity: number;
    readonly scrolled: boolean;
  } | null;
  readonly preedit: { readonly cells: Uint32Array; readonly text: string } | null;
  readonly prediction?: {
    readonly cells: Uint32Array;
    readonly text: string;
    readonly cursor: { readonly col: number; readonly row: number } | null;
  } | null;
  readonly scroll?: number;
  readonly matches?: { readonly spans: Uint32Array; readonly active: number } | null;
}

/**
 * 本地预测回显（SIGO-191）：高延迟时按键先以预测样式画在光标处，等程序真正回显后撤下。坐标是屏幕格坐标（0 起，
 * 贴底时即视口坐标）；`cursor` 是光标该显示的位置（最后一个预测字之后），没有预测时整份为 null。
 */
export interface TerminalPrediction {
  readonly cells: readonly { readonly col: number; readonly row: number; readonly text: string }[];
  readonly cursor: { readonly col: number; readonly row: number } | null;
}

/**
 * 渲染器（Rust + wgpu 渲染器，在 Worker 里画，ADR-0018）：视图给它一个按网格尺寸铺好的容器，画布由它在
 * 容器里自己建（尺寸变化时可能换画布），视图不绘制，只在外观、尺寸、焦点变化时推一次外观。画面内容由持有方
 * 直接交给渲染器（与模型读同一块屏幕 SAB）。渲染器归调用方所有：视图销毁时不释放它。
 */
export interface ExternalTerminalRenderer {
  attach(container: HTMLElement): void;
  configure(look: ExternalRendererLook): void;
  /** 交互图层变了（SIGO-185）：与画面内容走同一条通道，按发送顺序生效。 */
  overlay(state: ExternalRendererOverlay): void;
  /**
   * 视图隐藏且不保留画布时调用（SIGO-187）：释放画布像素，网格状态留着。视图显示时会再推一次外观，渲染器据此
   * 按尺寸建回画布、整屏重画。
   */
  release(): void;
}
