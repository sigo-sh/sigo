import type { TerminalAppearanceUpdate } from "./appearance.ts";
import type {
  ExternalTerminalModel,
  ExternalTerminalRenderer,
  TerminalPrediction,
} from "./model.ts";

// 终端视图的公开接口形状；实现在 view.ts。

/**
 * 一次按键（语义化，SIGO-186）：只说按了什么，不编码。与终端 Host 端口上的 `TerminalKeyEvent` 同形。
 * - `code`：W3C `KeyboardEvent.code`（物理键）。
 * - `mods`：按位或，shift 1、ctrl 2、alt 4、super 8、capsLock 16、numLock 32。
 * - `text`：这次按键产生的文字（可打印字符；Ctrl 组合给不按 Shift 的小写 ASCII）；功能键与松开省略。
 * - `unshifted`：不按 Shift 时这个键的码点；视图看不出时省略（Host 按美式布局补）。
 */
export interface TerminalKeyEvent {
  readonly action: "press" | "repeat" | "release";
  readonly code: string;
  readonly mods: number;
  readonly text?: string;
  readonly unshifted?: number;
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
 * - `wheel`：全屏程序（alt screen）里没有鼠标上报时，滚轮换成的方向键。
 *
 * `mouse` 与 `wheel` 来自指针，不是用户有意的键盘输入；工作台据此决定只在已持有输入权时送出、不隐式接管。
 */
export interface TerminalInput {
  readonly kind: "key" | "paste" | "text" | "mouse" | "wheel";
  /**
   * 粘贴、文字与滚轮方向键是要写给程序的字节；`key` 的 `data` 只是这次按键打出的字（功能键、Ctrl 组合与
   * 松开为空串，供提示用），`mouse` 为空串，真正的字节由终端 Host 按 `key` / `mouse` 编码（SIGO-186）。
   */
  readonly data: string;
  /** 语义化按键（`kind` 为 `key` 时带）。 */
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

export interface TerminalViewEvents {
  input: TerminalInput;
  scroll: TerminalScroll;
  /** 选区变化（拖选结束、双击选词、清除）；内容为选中文本，清除时为空串。 */
  selection: string;
  /**
   * 终端得到 / 失去焦点（SIGO-193）：输入框聚焦且窗口在前台算得到。宿主据此给程序报焦点（DEC 1004）。
   */
  focus: boolean;
}

export interface TerminalViewOptions {
  cols: number;
  rows: number;
  appearance?: TerminalAppearanceUpdate;
  /** 输入框的读屏名称。 */
  label?: string;
  /**
   * 宿主先看按键：返回 false 时视图不处理这次按键，事件照常冒泡给宿主
   * （例如工作台的 Shift+Esc 退回视口）。
   */
  shouldHandleKey?: (event: KeyboardEvent) => boolean;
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
}

export interface TerminalView {
  readonly cols: number;
  readonly rows: number;
  /** 当前格子尺寸（CSS 像素），随字体与字号变化。 */
  readonly cellSize: { readonly width: number; readonly height: number };
  /** 屏幕镜像内容变了：输入框与交互图层跟上，排一次重画（下一帧）。 */
  refresh(): void;
  resize(cols: number, rows: number): void;
  /** 以用户粘贴的方式送出文本（右键菜单等入口），按终端模式决定是否加 bracketed paste。 */
  paste(text: string): void;
  focus(): void;
  blur(): void;
  hasFocus(): boolean;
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
  on<K extends keyof TerminalViewEvents>(
    type: K,
    listener: (payload: TerminalViewEvents[K]) => void,
  ): () => void;
  dispose(): void;
}
