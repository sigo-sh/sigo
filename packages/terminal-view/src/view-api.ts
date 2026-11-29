import type { TerminalAppearanceUpdate } from "./appearance.ts";
import type { TerminalEngine } from "./engine.ts";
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
 * - `key`：非组合按键经 Ghostty 编码后的字节（含可打印字符、方向键、Ctrl 组合）。
 * - `paste`：粘贴；终端开了 bracketed paste 时已带括号。
 * - `text`：确认的文字：输入法选字确认（每段只发一次），或表情面板、听写等不经按键到达的文本。
 *   组合中的预编辑串不发出，组合本身不算输入。
 * - `mouse`：程序开启鼠标上报后，点击、拖动与滚轮编码成的字节（SIGO-152）。
 * - `wheel`：全屏程序（alt screen）里没有鼠标上报时，滚轮换成的方向键。
 *
 * `mouse` 与 `wheel` 来自指针，不是用户有意的键盘输入；工作台据此决定只在已持有输入权时送出、不隐式接管。
 */
export interface TerminalInput {
  readonly kind: "key" | "paste" | "text" | "mouse" | "wheel";
  /**
   * 要写给程序的字节。打开 {@link TerminalViewOptions.inputEvents} 时视图不编码：`key` 的 `data` 只是这次按键
   * 打出的字（功能键、Ctrl 组合与松开为空串，供提示用），`mouse` 为空串，真正的字节由 Host 按 `key` / `mouse` 编码。
   */
  readonly data: string;
  /** 语义化按键（只在 `inputEvents` 打开时、`kind` 为 `key` 时带）。 */
  readonly key?: TerminalKeyEvent;
  /** 语义化鼠标事件（只在 `inputEvents` 打开时、`kind` 为 `mouse` 时带）。 */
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
  /** 终端对查询序列（DSR 等）的自动回复；不是用户输入，不触发接管。 */
  reply: string;
  scroll: TerminalScroll;
  title: string;
  /** 选区变化（拖选结束、双击选词、清除）；内容为选中文本，清除时为空串。 */
  selection: string;
}

export interface TerminalViewOptions {
  engine: TerminalEngine;
  cols: number;
  rows: number;
  appearance?: TerminalAppearanceUpdate;
  /** 回看历史上限（行）。 */
  scrollback?: number;
  /** 输入框的读屏名称。 */
  label?: string;
  /**
   * 宿主先看按键：返回 false 时视图不处理这次按键，事件照常冒泡给宿主
   * （例如工作台的 Shift+Esc 退回视口）。
   */
  shouldHandleKey?: (event: KeyboardEvent) => boolean;
  /**
   * 外部持有的屏幕镜像（终端 Host 路径，SIGO-179）：给了就不建 wasm 终端、不解析 VT，画面只来自镜像；
   * 镜像内容变了由调用方调 {@link TerminalView.refresh}。
   */
  model?: ExternalTerminalModel;
  /**
   * 语义化输入（SIGO-186，终端 Host 路径）：按键与鼠标不在视图里编码，输入事件带 `key` / `mouse`，
   * 由 Host 按终端此刻的模式（应用光标、kitty 键盘协议、鼠标上报格式）编码；松开已送出的按键也发一次
   * （`action: "release"`）。粘贴、输入法提交、全屏程序里滚轮换的方向键仍按文本送出。
   */
  inputEvents?: boolean;
  /**
   * 外部渲染器（SIGO-182）：给了就把可见画布交给它，视图自己不再绘制，只推外观；与 `model` 一起用
   * （选区、光标位置、终端模式仍读镜像）。选区高亮、链接下划线、滚动条、光标闪烁暂不画（SIGO-185）。
   */
  renderer?: ExternalTerminalRenderer;
}

export interface TerminalView {
  readonly cols: number;
  readonly rows: number;
  /** 当前格子尺寸（CSS 像素），随字体与字号变化。 */
  readonly cellSize: { readonly width: number; readonly height: number };
  /** 写入一段 VT 输出（本地解析）。用外部屏幕镜像时不可用。 */
  write(data: Uint8Array | string): void;
  /** 外部屏幕镜像内容变了：排一次重画（下一帧）。 */
  refresh(): void;
  resize(cols: number, rows: number): void;
  /** 以用户粘贴的方式送出文本（右键菜单等入口），按终端模式决定是否加 bracketed paste。 */
  paste(text: string): void;
  focus(): void;
  blur(): void;
  hasFocus(): boolean;
  /** 隐藏时保留仿真状态，暂停绘制并退出输入；恢复时用最新状态刷新画面。 */
  setVisible(visible: boolean): void;
  /**
   * 隐藏时是否保留画布像素（默认保留）。不保留时隐藏即释放画布内存、也不预画，
   * 只留仿真状态；显示时重新分配画布并整屏重画。
   */
  setRetainCanvas(retain: boolean): void;
  /** 部分更新外观，输入先校验。改主题会重建终端引擎状态，画面清空，由调用方重放输出。 */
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
