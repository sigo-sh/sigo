// 输入层后端接口（ADR-0013）。视图只认这个接口：唯一焦点元素、按键、粘贴、（SIGO-151 起）组合输入。
// 当前只有隐藏 textarea 后端；EditContext 等跨浏览器稳定后作为另一个实现接进来。

/** 光标格在视图根元素内的矩形（CSS 像素）。 */
export interface CaretRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 后端把浏览器事件归一后交给视图。返回 true 表示视图已处理（后端据此 preventDefault）。 */
export interface InputSink {
  /** 非组合状态下的按键。组合中的按键不进这里。 */
  key(event: KeyboardEvent): boolean;
  /** 剪贴板文本（已取 text/plain）。 */
  paste(text: string): void;
}

export interface InputBackend {
  /** 唯一可聚焦元素；视图所有聚焦请求都落到它。 */
  readonly element: HTMLElement;
  focus(): void;
  blur(): void;
  hasFocus(): boolean;
  /** 光标格移动、写入、滚动、改尺寸或字号后调用，后端据此摆放自己（候选框锚点）。 */
  placeCaret(rect: CaretRect): void;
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
