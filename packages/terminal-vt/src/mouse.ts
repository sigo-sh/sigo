// 主线程鼠标上报编码（ADR-0028，SIGO-288）：与按键编码共用主线程那份 wasm 实例，用 libghostty-vt 的
// mouse encoder。终端此刻的上报模式与格式从屏幕 SAB 的模式位读（调用方换算成 `MouseModes`），不跨线程等待。
// 像素换算沿用原终端 Host 的规则（SIGO-295 已删除）：格子尺寸取整，位置按「第几格 + 格内比例」换算。
// React-free，只用 WebAssembly。

/** 一次鼠标事件（语义化）：位置是相对网格左上角的 CSS 像素，连同渲染端当时的格子尺寸。 */
export interface MouseInput {
  readonly action: "press" | "release" | "motion";
  /** 没按任何键的移动不带。 */
  readonly button?: "left" | "middle" | "right" | "wheelUp" | "wheelDown" | undefined;
  /** 修饰键位（Shift 1、Ctrl 2、Alt 4、Super 8），与按键同一套。 */
  readonly mods: number;
  readonly x: number;
  readonly y: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
}

/** 编码要看的终端状态（从屏幕 SAB 读）。 */
export interface MouseModes {
  /** 9 → x10、1000 → normal、1002 → button、1003 → any。 */
  readonly tracking: "none" | "x10" | "normal" | "button" | "any";
  /** 1005 → utf8、1006 → sgr、1015 → urxvt、1016 → sgrPixels，都没开为 x10。 */
  readonly format: "x10" | "utf8" | "sgr" | "urxvt" | "sgrPixels";
  readonly cols: number;
  readonly rows: number;
}

export interface MouseEncoder {
  /** 按 `modes` 编码一次鼠标事件；程序没开上报或这类事件不报时返回空数组。 */
  encode(input: MouseInput, modes: MouseModes): Uint8Array;
}

/** 鼠标编码用到的 wasm 导出（与按键编码同一个实例）。 */
export interface MouseExports {
  readonly memory: WebAssembly.Memory;
  ghostty_wasm_alloc(len: number): number;
  ghostty_mouse_encoder_new(allocator: number, out: number): number;
  ghostty_mouse_encoder_setopt(encoder: number, option: number, value: number): void;
  ghostty_mouse_encoder_encode(
    encoder: number,
    event: number,
    buf: number,
    len: number,
    written: number,
  ): number;
  ghostty_mouse_event_new(allocator: number, out: number): number;
  ghostty_mouse_event_set_action(event: number, action: number): void;
  ghostty_mouse_event_set_button(event: number, button: number): void;
  ghostty_mouse_event_clear_button(event: number): void;
  ghostty_mouse_event_set_mods(event: number, mods: number): void;
  /** 结构体按值传参在 wasm32 C ABI 里是指针。 */
  ghostty_mouse_event_set_position(event: number, position: number): void;
}

export const MOUSE_FUNCTIONS = [
  "ghostty_mouse_encoder_new",
  "ghostty_mouse_encoder_setopt",
  "ghostty_mouse_encoder_encode",
  "ghostty_mouse_event_new",
  "ghostty_mouse_event_set_action",
  "ghostty_mouse_event_set_button",
  "ghostty_mouse_event_clear_button",
  "ghostty_mouse_event_set_mods",
  "ghostty_mouse_event_set_position",
] as const;

// include/ghostty/vt/mouse/encoder.h 与 mouse/event.h 的枚举值（锁定提交）。
const OPT = { event: 0, format: 1, size: 2, anyButtonPressed: 3 } as const;
const TRACKING = { none: 0, x10: 1, normal: 2, button: 3, any: 4 } as const;
const FORMAT = { x10: 0, utf8: 1, sgr: 2, urxvt: 3, sgrPixels: 4 } as const;
const ACTIONS = { press: 0, release: 1, motion: 2 } as const;
const BUTTONS = { left: 1, right: 2, middle: 3, wheelUp: 4, wheelDown: 5 } as const;
const MODS_MASK = 0x0f;
/** GhosttyMouseEncoderSize：wasm32 上 size_t 4 字节，加 8 个 u32。 */
const SIZE_BYTES = 36;
const OUT_BYTES = 128;

function roundCell(size: number): number {
  return Number.isFinite(size) && size >= 1 ? Math.min(Math.round(size), 0xffff) : 1;
}

function scale(position: number, cell: number, rounded: number): number {
  if (!Number.isFinite(position) || !Number.isFinite(cell) || cell <= 0) return 0;
  return (position / cell) * rounded;
}

function handle(wasm: MouseExports, slot: number, create: (out: number) => number): number {
  if (create(slot) !== 0) throw new Error("Failed to create mouse encoder.");
  return new DataView(wasm.memory.buffer).getUint32(slot, true);
}

/** 在已实例化的 wasm 上建一个鼠标编码器（`slot` 是 4 字节暂存，建好后可复用）。 */
export function mouseEncoderFor(wasm: MouseExports, slot: number): MouseEncoder {
  const encoder = handle(wasm, slot, (out) => wasm.ghostty_mouse_encoder_new(0, out));
  const event = handle(wasm, slot, (out) => wasm.ghostty_mouse_event_new(0, out));
  const option = wasm.ghostty_wasm_alloc(SIZE_BYTES);
  const position = wasm.ghostty_wasm_alloc(8);
  const written = wasm.ghostty_wasm_alloc(4);
  const out = wasm.ghostty_wasm_alloc(OUT_BYTES);

  const setInt = (name: number, value: number) => {
    new DataView(wasm.memory.buffer).setInt32(option, value, true);
    wasm.ghostty_mouse_encoder_setopt(encoder, name, option);
  };

  return {
    encode(input, modes) {
      if (modes.tracking === "none") return new Uint8Array(0);
      const cellWidth = roundCell(input.cellWidth);
      const cellHeight = roundCell(input.cellHeight);
      setInt(OPT.event, TRACKING[modes.tracking]);
      setInt(OPT.format, FORMAT[modes.format]);
      let view = new DataView(wasm.memory.buffer);
      const size = [
        SIZE_BYTES,
        cellWidth * Math.max(1, modes.cols),
        cellHeight * Math.max(1, modes.rows),
        cellWidth,
        cellHeight,
        0,
        0,
        0,
        0,
      ];
      size.forEach((value, index) => view.setUint32(option + index * 4, value, true));
      wasm.ghostty_mouse_encoder_setopt(encoder, OPT.size, option);
      view.setUint8(option, input.button !== undefined && input.action !== "release" ? 1 : 0);
      wasm.ghostty_mouse_encoder_setopt(encoder, OPT.anyButtonPressed, option);
      wasm.ghostty_mouse_event_set_action(event, ACTIONS[input.action]);
      if (input.button) wasm.ghostty_mouse_event_set_button(event, BUTTONS[input.button]);
      else wasm.ghostty_mouse_event_clear_button(event);
      wasm.ghostty_mouse_event_set_mods(event, input.mods & MODS_MASK);
      view = new DataView(wasm.memory.buffer);
      view.setFloat32(position, scale(input.x, input.cellWidth, cellWidth), true);
      view.setFloat32(position + 4, scale(input.y, input.cellHeight, cellHeight), true);
      wasm.ghostty_mouse_event_set_position(event, position);
      const result = wasm.ghostty_mouse_encoder_encode(encoder, event, out, OUT_BYTES, written);
      // 鼠标序列最长几十字节，128 字节放得下；编不出来就当没有输出。
      if (result !== 0) return new Uint8Array(0);
      const length = new DataView(wasm.memory.buffer).getUint32(written, true);
      return new Uint8Array(wasm.memory.buffer, out, length).slice();
    },
  };
}
