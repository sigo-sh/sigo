// `#wasm`：wasm-bindgen 生成的胶水（scripts/build.ts，`--target web --no-typescript`）。
// 手写声明与 crates/renderer/src/web.rs 的导出一一对应；改 Rust 导出时同步这里（浏览器测试会跑到每个方法）。

/** 加载并实例化 wasm；默认按胶水旁边的 `_bg.wasm` 地址取。 */
export default function init(input?: { module_or_path?: string | URL }): Promise<unknown>;

export class WebRenderer {
  private constructor();
  /** 在 OffscreenCanvas 上建 WebGPU 设备与管线；没有适配器时拒绝。 */
  static create(canvas: OffscreenCanvas): Promise<WebRenderer>;
  setMetrics(
    cellWidth: number,
    cellHeight: number,
    baseline: number,
    dpr: number,
    fontSize: number,
    fontFamily: string,
  ): void;
  setTheme(foreground: number, background: number, cursor: number, palette: Uint32Array): void;
  resetGlyphs(): void;
  /** 登记一个本机字体文件（style：1 粗体、2 斜体）；不是可用字体时抛错。 */
  addFont(bytes: Uint8Array, family: string, style: number): void;
  /** 去掉全部本机字体。 */
  clearFonts(): void;
  /** 换一块按新尺寸建好的画布。 */
  setCanvas(canvas: OffscreenCanvas): void;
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
  /** 返回帧类型：1 快照、2 增量、3 尺寸；坏帧抛错。 */
  applyFrame(bytes: Uint8Array): number;
  cols(): number;
  rows(): number;
  render(): void;
  /** 取走 GPU 设备报上来的错误（校验错误、设备丢失）。 */
  takeError(): string | undefined;
  gpuIdle(): Promise<unknown>;
  free(): void;
}
