// 输入层后端接口（ADR-0013）。视图只认这个接口：唯一焦点元素、按键、粘贴、（SIGO-151 起）组合输入。
// 当前只有隐藏 textarea 后端；EditContext 等跨浏览器稳定后作为另一个实现接进来。

/** 光标格在视图根元素内的矩形（CSS 像素）。 */
export interface CaretRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 输入法的预编辑串。selection 是输入法选中的分节（预编辑串内的 UTF-16 下标，start === end 表示只有插入点）。 */
export interface Preedit {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

/** 后端把浏览器事件归一后交给视图。返回 true 表示视图已处理（后端据此 preventDefault）。 */
export interface InputSink {
  /** 非组合状态下的按键。组合中的按键不进这里。 */
  key(event: KeyboardEvent): boolean;
  /** 已转发按下的松开也可能在组字中送达（kitty 事件类型用）。 */
  keyUp?(event: KeyboardEvent): void;
  /** 剪贴板文本（已取 text/plain）。 */
  paste(text: string): void;
  /** 输入法开始组合。之后的按键属于组合，不进 key。 */
  compositionStart(): void;
  /** 预编辑串变化（含分节选中范围）。 */
  compositionUpdate(preedit: Preedit): void;
  /** 组合结束（确认或取消）；确认时紧接着同步调用一次 text。 */
  compositionEnd(): void;
  /** 确认的文字：输入法提交，或不经按键编码到达的文本（表情面板、听写）。每段只调用一次。 */
  text(data: string): void;
}

export interface InputBackend {
  /** 唯一可聚焦元素；视图所有聚焦请求都落到它。 */
  readonly element: HTMLElement;
  focus(): void;
  blur(): void;
  cancelComposition?(): void;
  hasFocus(): boolean;
  /** 由组合事件维护的输入法状态，不依赖键盘事件上可缺失的标志。 */
  isComposing(): boolean;
  /** 光标格移动、写入、滚动、改尺寸或字号后调用，后端据此摆放自己（候选框锚点）。 */
  placeCaret(rect: CaretRect): void;
  /** 终端字体变化时调用；输入框字号与终端一致，系统候选框按同样的行高排布。 */
  setFont(fontFamily: string, fontSize: number): void;
  dispose(): void;
}

export interface InputBackendOptions {
  /** 后端元素挂到这里（视图根元素，position: relative）。 */
  parent: HTMLElement;
  /** 读屏名称。 */
  label: string;
  sink: InputSink;
}

export type CreateInputBackend = (options: InputBackendOptions) => InputBackend;
