/**
 * 一格（与 ghostty-web `GhosttyCell` 同构，公开接口不暴露 ghostty-web 类型）：颜色是已解析的 RGB，
 * 默认底色为 0,0,0（渲染器不画底）；`width` 0 是宽字符尾格；`grapheme_len > 0` 时完整文字经
 * `getGraphemeString` 取。`flags` 同 ghostty-web `CellFlags`。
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
 * 视图读写的终端状态：ghostty-web 的 wasm `GhosttyTerminal`（本地解析 VT），或外部给的屏幕镜像
 * （终端 Host 的差分帧驱动，SIGO-179）。只列视图、指针层与渲染器实际用到的成员，两者结构上都满足。
 */
export interface TerminalModel {
  readonly cols: number;
  write(data: string | Uint8Array): void;
  resize(cols: number, rows: number): void;
  free(): void;
  /** 渲染前把终端状态同步到渲染快照（wasm 需要，镜像无事可做）。 */
  update(): unknown;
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
  readResponse(): string | null;
}

/** 主题色（0xRRGGBB）：默认前景与 16 色调色板，按 ANSI 槽位顺序。 */
export interface TerminalModelColors {
  readonly foreground?: number;
  readonly palette?: readonly number[];
}

/**
 * 外部持有的终端状态（屏幕镜像）：视图不解析 VT、不重建它，换主题时只把主题色交给它；内容变化后由
 * 持有方调 `TerminalView.refresh()` 请求重画。
 */
export interface ExternalTerminalModel extends TerminalModel {
  setColors(colors: TerminalModelColors): void;
}

/**
 * 交给外部渲染器的外观（SIGO-182）：格子度量是 CSS 像素（与视图 `cellSize` 同源，另带基线），颜色是 0xRRGGBB，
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
}

/**
 * 外部渲染器（Rust + wgpu 渲染器，在 Worker 里画，ADR-0018）：视图给它一个按网格尺寸铺好的容器，画布由它在
 * 容器里自己建（尺寸变化时可能换画布），视图不再绘制，只在外观、尺寸、焦点变化时推一次外观。画面内容由持有方
 * 直接喂给渲染器（与外部镜像同一份差分帧）。渲染器归调用方所有：视图销毁时不释放它。
 */
export interface ExternalTerminalRenderer {
  attach(container: HTMLElement): void;
  configure(look: ExternalRendererLook): void;
}
