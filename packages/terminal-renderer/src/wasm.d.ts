// `#wasm`：wasm-bindgen 生成的胶水（scripts/build.ts，`--target web --no-typescript`）。
// 手写声明与 crates/renderer/src/web.rs 的导出一一对应；改 Rust 导出时同步这里（浏览器测试会跑到每个方法）。

/** 加载并实例化 wasm；默认按胶水旁边的 `_bg.wasm` 地址取。 */
export default function init(input?: { module_or_path?: string | URL }): Promise<unknown>;

/** 一个 Worker 的 WebGPU 设备：全部窗格共用设备、队列与管线（SIGO-187）。 */
export class WebDevice {
  private constructor();
  /** 建 WebGPU 设备与管线；没有适配器时拒绝（调用方回退 WebGL2）。 */
  static create(): Promise<WebDevice>;
  /** 在这个设备上给一块画布建窗格渲染器。 */
  pane(canvas: OffscreenCanvas): WebRenderer;
  /** 单画布（SIGO-286）：在这个设备上给一块画布建共用画面（窗格之外透明）。 */
  surface(canvas: OffscreenCanvas | HTMLCanvasElement): WebSurface;
  /** 取走设备报上来的错误（校验错误、设备丢失），归全部窗格。 */
  takeError(): string | undefined;
  gpuIdle(): Promise<unknown>;
  free(): void;
}

/** 一个本机字体文件，Worker 里建一次，各窗格共用字节（style：1 粗体、2 斜体）。 */
export class LocalFont {
  constructor(bytes: Uint8Array, family: string, style: number);
  free(): void;
}

export class WebRenderer {
  private constructor();
  /** WebGL2 回退：在这块画布上建自己的 GL 设备与管线。 */
  static createWebgl2(canvas: OffscreenCanvas): Promise<WebRenderer>;
  /** `webgpu` 或 `webgl2`。 */
  backend(): string;
  setMetrics(
    cellWidth: number,
    cellHeight: number,
    baseline: number,
    dpr: number,
    fontSize: number,
    fontFamily: string,
  ): boolean;
  setTheme(foreground: number, background: number, cursor: number, palette: Uint32Array): void;
  resetGlyphs(): void;
  /** 登记一个本机字体；不是可用字体时抛错。 */
  addFont(font: LocalFont): void;
  /** 去掉全部本机字体。 */
  clearFonts(): void;
  /** 换一块按新尺寸建好的画布（WebGPU）。 */
  setCanvas(canvas: OffscreenCanvas): void;
  /** 改画布像素尺寸（WebGL2）。 */
  resize(width: number, height: number): void;
  /** 0 实心块、1 竖线、2 下划线。 */
  setCursor(style: number, focused: boolean): void;
  setSelectionColors(background: number, foreground: number): void;
  /** 光标闪烁的亮暗相：只重建光标实例。 */
  setCursorBlink(on: boolean): void;
  /** 交互图层（SIGO-185）；空数组表示没有这一项，不合规时抛错。 */
  setOverlay(
    historyRows: number,
    history: Uint32Array,
    historyText: string,
    selection: Uint32Array,
    link: Uint32Array,
    scrollbar: Float32Array,
    preedit: Uint32Array,
    preeditText: string,
  ): void;
  /** 亚行滚动（SIGO-192）：在 setOverlay 之后调，CSS 像素。 */
  setScroll(pixels: number): void;
  /** 搜索匹配（SIGO-192）：每个 `[起行, 起列, 止行, 止列]`，`active` 是当前项下标（-1 = 没有）。 */
  setMatches(spans: Uint32Array, active: number): void;
  /** 预测回显（SIGO-191）：格子编码同预编辑，`cursor` 为 `[列, 行]` 或空；不合规时抛错。 */
  setPrediction(cells: Uint32Array, text: string, cursor: Uint32Array): void;
  /** 返回帧类型：1 快照、2 增量、3 尺寸；坏帧抛错。 */
  applyFrame(bytes: Uint8Array): number;
  /** 屏幕 SAB 的头部（SIGO-285）：网格尺寸、光标（flags：2 可见；style：0 竖线、1 块、2 下划线、3 空心）与模式位。 */
  setScreen(
    cols: number,
    rows: number,
    cursorX: number,
    cursorY: number,
    cursorFlags: number,
    cursorStyle: number,
    modes: number,
  ): void;
  /** 屏幕 SAB 的一行打包格子（cols × 4 个 u32）与这一行的附加区；不合规时抛错。 */
  applyRow(y: number, cells: Uint32Array, extras: Uint32Array): void;
  cols(): number;
  /** 视口上画的文字（回看时顶部是历史行；每行去尾空白、去末尾空行）。 */
  text(): string;
  rows(): number;
  render(): boolean;
  /** 建这一帧的场景并上传（不画）；单画布上的窗格先全部 prepare，再由画面统一画。 */
  prepare(): void;
  /** 建场景之后共用图集又被清空过：要再 prepare 一次。 */
  glyphsStale(): boolean;
  /** 取走这个窗格所在设备报上来的错误（WebGL2 窗格各自一个设备）。 */
  takeError(): string | undefined;
  gpuIdle(): Promise<unknown>;
  free(): void;
}

/** 单画布（SIGO-286）：主区全部窗格画在同一块画布、同一个 GPU 上下文上，同一字形度量的窗格共用图集。 */
export class WebSurface {
  private constructor();
  /** WebGL2 回退：这块画布上建一个 GL 设备，全部窗格共用。 */
  static createWebgl2(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<WebSurface>;
  backend(): string;
  /** 在这块画面上开一个窗格。 */
  pane(): WebRenderer;
  /** 换一块按新尺寸建好的画布（WebGPU）。 */
  setCanvas(canvas: OffscreenCanvas | HTMLCanvasElement): void;
  /** 改画布像素尺寸（WebGL2）。 */
  resize(width: number, height: number): void;
  /** 开始一帧（清成透明）；WebGL2 画布过期时 false。 */
  begin(): boolean;
  /** 把窗格画进裁剪区（设备像素），格子原点在裁剪区里的 originX / originY。 */
  drawPane(
    pane: WebRenderer,
    x: number,
    y: number,
    width: number,
    height: number,
    originX: number,
    originY: number,
  ): void;
  /** 提交这一帧。 */
  finish(): void;
  takeError(): string | undefined;
  gpuIdle(): Promise<unknown>;
  free(): void;
}
