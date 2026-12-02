import type { TerminalAppearanceUpdate } from "./appearance.ts";
import type {
  ExternalRendererOverlay,
  ExternalTerminalModel,
  ExternalTerminalRenderer,
  TerminalPrediction,
} from "./model.ts";

// 终端视图的公开接口形状；实现在 view.ts。

/**
 * 一次按键（语义化，SIGO-186）：只说按了什么，不编码。与终端 Host 端口上的 `TerminalKeyEvent` 同形。
 * - `code`：W3C `KeyboardEvent.code`（物理键）。
 * - `mods`：按位或，shift 1、ctrl 2、alt 4、super 8、capsLock 16、numLock 32。
 * - `text`：这次按键产生的文字，保留 Shift 后的字形；功能键与松开省略。
 * - `unshifted`：不按 Shift 时这个键的码点；视图看不出时省略（Host 按美式布局补）。
 */
export interface TerminalKeyEvent {
  readonly action: "press" | "repeat" | "release";
  readonly code: string;
  readonly mods: number;
  readonly text?: string;
  readonly unshifted?: number;
  /** 仅在 Host 最终写入时仍处于传统模式才应用。 */
  readonly legacyEdit?: TerminalLegacyEdit;
}

export type TerminalLegacyEdit =
  | "word-left"
  | "word-right"
  | "delete-word"
  | "line-start"
  | "line-end"
  | "delete-line";

export type TerminalOptionMode = "native" | "leftAlt" | "rightAlt" | "bothAlt";

export interface TerminalOptionKey {
  readonly text: string;
  readonly unshifted: number;
}

/**
 * 一次鼠标事件（语义化，SIGO-186）：位置是相对网格左上角的 CSS 像素，带当时的格子尺寸。
 * 不按键的移动省略 `button`；滚轮是 `wheelUp` / `wheelDown` 的按下。
 */
export interface TerminalMouseEvent {
  readonly action: "press" | "release" | "motion";
  readonly button?: "left" | "middle" | "right" | "wheelUp" | "wheelDown";
  readonly mods: number;
  readonly x: number;
  readonly y: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
}

/**
 * 用户输入。`kind` 区分来源，供工作台判断接管：
 * - `key`：非组合按键（语义化，见 `key`；字节由终端 Host 编码）。
 * - `paste`：粘贴；终端开了 bracketed paste 时已带括号。
 * - `text`：确认的文字：输入法选字确认（每段只发一次），或表情面板、听写等不经按键到达的文本。
 *   组合中的预编辑串不发出，组合本身不算输入。
 * - `mouse`：程序开启鼠标上报后的点击、拖动与滚轮（语义化，见 `mouse`；SIGO-152）。
 * - `wheel`：程序处理滚动但没有鼠标上报时，滚轮换成的语义化方向键。
 *
 * `mouse` 与 `wheel` 来自指针，不是用户有意的键盘输入；工作台据此决定只在已持有输入权时送出、不隐式接管。
 */
export interface TerminalInput {
  readonly kind: "key" | "paste" | "text" | "mouse" | "wheel";
  /**
   * 粘贴与文字是要写给程序的字节；`key` 的 `data` 只是这次按键打出的字（功能键、Ctrl 组合与松开为空串，
   * 供提示用），指针输入为空串。按键和指针输入由 Host 按 `key` / `mouse` 编码。
   */
  readonly data: string;
  /** 粘贴使用的 DEC 2004 状态。排队后发送前需核对当前活动屏。 */
  readonly pasteMode?: TerminalPasteMode;
  /** 语义化按键（`kind` 为 `key` 或 `wheel` 时带）。 */
  readonly key?: TerminalKeyEvent;
  /** 语义化鼠标事件（`kind` 为 `mouse` 时带）。 */
  readonly mouse?: TerminalMouseEvent;
  /** 产生这次输入的 DOM 事件时间戳（`performance.now()` 时基）；目前只有 `key` 带，供按键延迟追踪用作起点。 */
  readonly at?: number;
}

/** 视口滚动位置。`offset` 是视口顶离底部回看了多少行（0 = 跟随最新输出）。 */
export interface TerminalScroll {
  readonly offset: number;
  readonly scrollbackLength: number;
}

/** 视口当前不能回看本地历史的原因。 */
export type TerminalHistoryScrollBlock =
  | "mode-sync"
  | "unknown-keyboard"
  | "enhanced-keyboard"
  | "alternate-screen";

export type TerminalPasteBlock = "inactive" | "composing" | "mode-sync";
export type TerminalPasteFailure = TerminalPasteBlock | "empty" | "unsafe-paste";
export type TerminalPasteMode = "plain" | "bracketed";

export interface TerminalViewEvents {
  input: TerminalInput;
  /** 一次粘贴在提交输入前被拒绝，无需查询写入回执。 */
  pasteRejected: TerminalPasteFailure;
  /** Host 的粘贴模式开始等待快照，或已经恢复。 */
  pasteModePending: boolean;
  scroll: TerminalScroll;
  /** 选区变化（拖选结束、双击选词、清除）；内容为选中文本，清除时为空串。 */
  selection: string;
  /** 回看搜索的状态变了（SIGO-192）：结果到了、换了当前项、结束。 */
  search: TerminalSearchState;
  /** 订阅更换或 Host 重新通告搜索能力。 */
  searchAvailability: boolean;
  /**
   * 终端得到 / 失去焦点（SIGO-193）：输入框聚焦且窗口在前台算得到。宿主据此给程序报焦点（DEC 1004）。
   */
  focus: boolean;
}

/**
 * 一次选区手势（SIGO-192），交给终端 Host 按 Ghostty 的规则算。`row` 是视图行号（镜像行号：历史 0..长度-1 之后接
 * 屏幕行），`col` 是列；`x` / `y` 是视口里按格算的位置（带格内小数）；`rows` 是视口行数；`time` 是事件时间戳（毫秒，
 * 连击判断）；`rectangle` 拖成矩形；`output` 三击选命令输出。
 */
export interface TerminalSelectGesture {
  readonly action: "press" | "drag" | "release";
  readonly row: number;
  readonly col: number;
  readonly x: number;
  readonly y: number;
  readonly rows: number;
  readonly time?: number;
  readonly rectangle?: boolean;
  readonly output?: boolean;
}

/** Host 给的一段选区或一个搜索匹配（视图行号，两端都含、起点在前）。 */
export interface TerminalRange {
  readonly start: { readonly row: number; readonly col: number };
  readonly end: { readonly row: number; readonly col: number };
  readonly rectangle: boolean;
}

/** 选区手势的结果：此刻的选区、连击数；松开时带复制文字（Ghostty 的写法：软换行接回）。 */
export interface TerminalSelectOutcome {
  readonly selection: TerminalRange | null;
  readonly clicks: number;
  readonly text?: string | undefined;
}

/** 回看搜索的结果：总数与当前页（最新在前）。 */
export interface TerminalSearchOutcome {
  readonly total: number;
  readonly matches: readonly TerminalRange[];
  readonly range?: { readonly start: number; readonly end: number } | undefined;
  readonly snapshot?: string | undefined;
  readonly status?: "unavailable" | "error" | "stale" | "pending" | undefined;
  /** 同一订阅和画面已确认；应用结果前再次核对。旧 Host 不提供。 */
  readonly isCurrent?: () => boolean;
}

export interface TerminalViewSearchPage {
  readonly index: number;
  readonly snapshot: string;
}

export interface TerminalViewSearchOptions {
  readonly caseSensitive?: boolean | undefined;
}

/**
 * 终端 Host 的只读能力（SIGO-192）：选区手势与回看搜索用 libghostty-vt 算，与 Ghostty 一致。宿主负责在视图行号与
 * Host 的历史序号之间换算（镜像的 `sequenceOfRow` / `rowOfSequence`）。不给时视图退回本地按格 / 按词选区，没有搜索。
 */
export interface TerminalViewHost {
  select(gesture: TerminalSelectGesture): Promise<TerminalSelectOutcome | null>;
  search(
    query: string,
    options?: TerminalViewSearchOptions,
    signal?: AbortSignal,
    page?: TerminalViewSearchPage,
  ): Promise<TerminalSearchOutcome | null>;
  searchAvailable?(): boolean;
}

/** 回看搜索的状态：关键词、总数（Host 搜到的全部）、当前项（最新为 0，往旧数；没有为 null）。 */
export interface TerminalSearchState {
  readonly query: string;
  readonly total: number;
  readonly index: number | null;
  readonly status:
    | "idle"
    | "loading"
    | "ready"
    | "unavailable"
    | "error"
    | "page-loading"
    | "page-error"
    | "refresh-error";
  /** 当前页的半开范围。旧 Host 只返回一页。 */
  readonly range: { readonly start: number; readonly end: number };
  readonly paged?: true;
  readonly targetIndex?: number | undefined;
  readonly waitingForScreen?: true | undefined;
  readonly refreshed?: true | undefined;
}

export interface TerminalViewOptions {
  cols: number;
  rows: number;
  appearance?: TerminalAppearanceUpdate;
  /** 输入框的读屏名称。 */
  label?: string;
  /** 宿主管理输入入口时，从外层显式聚焦输入框。 */
  inputTabIndex?: -1 | 0;
  /** 宿主提供统一的原生滚动区域时，关闭引擎滚动条和普通历史滚轮；程序鼠标上报仍保留。 */
  externalScroll?: boolean;
  /** 新图片图层一次占用的 backing 像素；预算不足时保留当前完整图层。 */
  allowImagePixels?: (pixels: number) => boolean;
  /**
   * 宿主先看按键：返回 false 时视图不处理这次按键，事件照常冒泡给宿主
   * （例如工作台的 Shift+Esc 退回视口）。
   */
  shouldHandleKey?: (event: KeyboardEvent) => boolean;
  /** 宿主明确交给终端的单次按下。连发和松开仍以视图持有的按键为准。 */
  allowHostKey?: (event: KeyboardEvent) => boolean;
  /** 已由应用绑定解析确认的终端编辑动作。视图按当前镜像模式决定是否附给原始键。 */
  legacyEdit?: (event: KeyboardEvent) => TerminalLegacyEdit | undefined;
  optionMode?: () => TerminalOptionMode;
  /** 宿主能够确认的当前布局字符；未知时保留浏览器产字。 */
  optionKey?: (event: KeyboardEvent) => TerminalOptionKey | undefined;
  /** 来自同一输入焦点内的真实修饰键按下、松开。 */
  optionSideObserved?: (side: "left" | "right") => void;
  /**
   * 屏幕镜像（终端 Host 的差分帧驱动，SIGO-179）：视图不解析 VT，终端状态只读镜像；镜像内容变了由调用方调
   * {@link TerminalView.refresh}。按键与鼠标发语义化事件，由 Host 按终端此刻的模式编码（SIGO-186）。
   */
  model: ExternalTerminalModel;
  /**
   * 渲染器（Worker 里的 Rust 渲染器，ADR-0018）：视图把容器交给它，自己不绘制，只推外观与交互图层。
   * 画面内容由持有方直接喂给渲染器（与镜像同一份差分帧）。
   */
  renderer: ExternalTerminalRenderer;
  /** 终端 Host 的选区手势与回看搜索（SIGO-192）。 */
  host?: TerminalViewHost;
}

export interface TerminalView {
  readonly cols: number;
  readonly rows: number;
  /** 全屏程序使用独立屏幕，没有可回看的主屏历史。 */
  readonly alternateScreen: boolean;
  readonly historyScrollBlocked: TerminalHistoryScrollBlock | undefined;
  /** 全组图片已应用的放置版本；未收完整、待分配或绘制失败时为空。 */
  readonly imageVersion: number | undefined;
  /** 可见屏幕内这一组图片及逻辑放置的标识，和本地缩放、回看位置无关。 */
  readonly imageSet: string;
  /** 当前格子尺寸（CSS 像素），随字体与字号变化。 */
  readonly cellSize: { readonly width: number; readonly height: number };
  /** 镜像变化后同步交互图层。完整快照可建立读屏基线，纯光标或标题更新可跳过搜索。 */
  refresh(options?: "snapshot" | { readonly frame?: "snapshot"; readonly search?: boolean }): void;
  resize(cols: number, rows: number): void;
  /** 在可见网格不变时，按新快照坐标准备回看行与输入法图层。 */
  overlayForGrid(
    cols: number,
    rows: number,
    cursor: { x: number; y: number },
    alternate: boolean,
  ): ExternalRendererOverlay;
  readonly pasteBlocked: TerminalPasteBlock | undefined;
  readonly pasteModePending: boolean;
  readonly pasteMode: TerminalPasteMode | undefined;
  /** 按终端模式构造一次粘贴输入，submitted 表示交给订阅者处理。 */
  paste(text: string): "submitted" | TerminalPasteFailure;
  /** 异步剪贴板读取结束后补发一次按下与松开，由 Host 按当前模式编码。 */
  tapKey(event: KeyboardEvent): void;
  /** 关闭时禁止聚焦和提交键盘、组字与粘贴，输出、选区和滚动仍可用。 */
  setInputEnabled(enabled: boolean): void;
  focus(): void;
  blur(): void;
  cancelComposition(): void;
  hasFocus(): boolean;
  /** 当前输入后端正在处理组合，宿主应将这段按键留给输入法。 */
  isComposing(): boolean;
  /** 当前写入通道已失效，清除旧按键归属并保留输入焦点。 */
  resetKeyOwnership(): void;
  /** 隐藏时暂停推图层并退出输入；恢复时用最新状态刷新画面。 */
  setVisible(visible: boolean): void;
  /**
   * 隐藏时是否保留画布像素（默认保留）。不保留时隐藏即请渲染器释放画布内存，网格状态留在渲染器里；
   * 显示时重新分配画布并整屏重画。
   */
  setRetainCanvas(retain: boolean): void;
  /** 部分更新外观，输入先校验。换主题只换镜像解析颜色用的主题色，画面内容不动。 */
  setAppearance(update: TerminalAppearanceUpdate): void;
  /**
   * 只换默认底色（没有显式底色的格子），不重建终端状态、不清屏。
   * 窗格卡片按焦点换表面时用（决策 0023）；颜色须 `#rgb` / `#rrggbb`。
   */
  setSurface(color: string): void;
  /**
   * 本地预测回显（SIGO-191）：高延迟时由宿主算好要叠画的预测字，交给外部渲染器按预测样式画；null 撤空。
   * 只在有外部渲染器时生效（现有 Canvas 渲染器不画预测）。
   */
  setPrediction(prediction: TerminalPrediction | null): void;
  getScroll(): TerminalScroll;
  /** 设置视口离底部的行数，超出范围时夹到 [0, scrollbackLength]。 */
  scrollTo(offset: number): void;
  /** 当前选中的文本；没有选区时为空串。 */
  getSelection(): string;
  clearSelection(): void;
  /**
   * 回看搜索（SIGO-192）：在 Host 里搜历史与屏幕（ASCII 不分大小写），高亮视口里的匹配，当前项是最新的那个并滚到可见。
   * 输出继续时结果跟着刷新。空串等同 {@link clearSearch}。
   */
  search(query: string, options?: TerminalViewSearchOptions): Promise<TerminalSearchState>;
  searchAvailable(): boolean;
  updateSearchAvailability(): void;
  /** 换到下一个（`1`，更旧）或上一个（`-1`，更新）匹配并滚到可见，首尾循环。 */
  searchStep(direction: 1 | -1): TerminalSearchState;
  retrySearchPage(): void;
  /** 结束搜索：撤掉高亮。 */
  clearSearch(): void;
  on<K extends keyof TerminalViewEvents>(
    type: K,
    listener: (payload: TerminalViewEvents[K]) => void,
  ): () => void;
  dispose(): void;
}

/** 终端行列须为正整数（视图构造与 resize 的入参校验）。 */
export function assertTerminalGrid(cols: number, rows: number): void {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
    throw new RangeError(`终端行列须为正整数：${cols}×${rows}`);
  }
}
