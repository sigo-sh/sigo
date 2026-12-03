// 终端模式跟踪：镜像按键栏和受保护粘贴需要的模式，不替代原生 surface 自己的解析。
//
// - DECCKM（应用光标键，`ESC [ ? 1 h` / `l`）：普通方向键从 CSI（`ESC [ A`）变成 SS3（`ESC O A`）。
// - kitty 键盘协议（`ESC [ > flags u` 等）：开了协议后 Ctrl / Alt + Tab、Enter、Esc、退格用
//   CSI-u 编码，不再发旧的 ESC 前缀 / 控制字符。
//
// 终端的输出是分块的，转义序列可能被切开，所以保留最后一段未完成的 CSI 再和下一块拼接。

export interface TerminalModes {
  /** DECCKM：应用光标键模式。 */
  readonly applicationCursorKeys: boolean;
  /** kitty 键盘协议当前 flags；0 表示没开。 */
  readonly kittyKeyboardFlags: number;
}

export const DEFAULT_TERMINAL_MODES: TerminalModes = {
  applicationCursorKeys: false,
  kittyKeyboardFlags: 0,
};

const MAX_PENDING = 64;

function isCsiFinal(code: number): boolean {
  return code >= 0x40 && code <= 0x7e;
}

export interface TerminalModeTracker {
  readonly state: TerminalModes;
  readonly bracketedPaste: boolean;
  reset(): void;
  consume(data: string): boolean;
}

class ModeTracker implements TerminalModeTracker {
  private applicationCursorKeys = false;
  bracketedPaste = false;
  private kittyStack: number[] = [0];
  private pending = "";

  get state(): TerminalModes {
    return {
      applicationCursorKeys: this.applicationCursorKeys,
      kittyKeyboardFlags: this.kittyStack[this.kittyStack.length - 1] ?? 0,
    };
  }

  reset(): void {
    this.applicationCursorKeys = false;
    this.bracketedPaste = false;
    this.kittyStack = [0];
    this.pending = "";
  }

  /** 消费一块输出；模式有变化时返回 true。`data` 是原始字节按 Latin-1 解出的字符串。 */
  consume(data: string): boolean {
    const before = this.state;
    const text = this.pending + data;
    this.pending = "";
    let offset = 0;
    while (offset < text.length) {
      const start = text.indexOf(`\x1b[`, offset);
      if (start === -1) {
        if (text.endsWith("\x1b")) this.pending = "\x1b";
        break;
      }
      let end = start + 2;
      while (end < text.length && !isCsiFinal(text.charCodeAt(end))) end += 1;
      if (end >= text.length) {
        // 序列还没收完，留到下一块；限制长度，防止异常输出一直攒着。
        this.pending = text.slice(start, start + MAX_PENDING);
        break;
      }
      this.applyCsi(text.slice(start + 2, end), text.charCodeAt(end));
      offset = end + 1;
    }
    const after = this.state;
    return (
      before.applicationCursorKeys !== after.applicationCursorKeys ||
      before.kittyKeyboardFlags !== after.kittyKeyboardFlags
    );
  }

  private applyCsi(parameters: string, final: number): void {
    if (final === 0x68 || final === 0x6c) {
      // h / l：DEC 私有模式。只跟踪 DECCKM 和 bracketed paste，支持组合参数。
      if (!parameters.startsWith("?")) return;
      for (const mode of parameters.slice(1).split(";")) {
        if (mode === "1") this.applicationCursorKeys = final === 0x68;
        if (mode === "2004") this.bracketedPaste = final === 0x68;
      }
      return;
    }
    if (final !== 0x75) return; // u：kitty 键盘协议
    if (parameters.startsWith(">")) {
      const flags = Number.parseInt(parameters.slice(1).split(";")[0] ?? "", 10);
      if (Number.isFinite(flags)) this.kittyStack.push(flags);
      return;
    }
    if (parameters.startsWith("<")) {
      const count = Number.parseInt(parameters.slice(1).split(";")[0] ?? "1", 10);
      const pops = Number.isFinite(count) && count > 0 ? count : 1;
      for (let index = 0; index < pops; index += 1) {
        if (this.kittyStack.length > 1) this.kittyStack.pop();
      }
      return;
    }
    if (parameters.startsWith("=")) {
      const [flagsText, modeText] = parameters.slice(1).split(";");
      const flags = Number.parseInt(flagsText ?? "", 10);
      const mode = Number.parseInt(modeText ?? "1", 10);
      if (!Number.isFinite(flags)) return;
      const current = this.kittyStack[this.kittyStack.length - 1] ?? 0;
      const next = mode === 2 ? current | flags : mode === 3 ? current & ~flags : flags;
      this.kittyStack[this.kittyStack.length - 1] = next;
    }
  }
}

/** 终端模式跟踪器：每个观察连接一份，不要跨连接复用。 */
export function createTerminalModeTracker(): TerminalModeTracker {
  return new ModeTracker();
}
