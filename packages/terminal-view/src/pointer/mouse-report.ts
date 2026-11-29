// 程序请求的鼠标上报（DECSET 9 / 1000 / 1002 / 1003），编码按 1006（SGR）、1015（urxvt）、1005（UTF-8）
// 或默认的 X10 字节。按钮号与修饰位按 xterm 的 ctlseqs：左 0、中 1、右 2、松开 3、滚轮 64/65，
// 移动 +32，Shift +4、Alt +8、Ctrl +16。Shift 留给本地选区（按住 Shift 绕过上报），所以不会出现在上报里。
import type { TerminalModel } from "../model.ts";

export type MouseTracking = "off" | "x10" | "press" | "drag" | "any";

export interface MouseModes {
  readonly tracking: MouseTracking;
  readonly encoding: "x10" | "utf8" | "sgr" | "urxvt";
}

export function mouseModes(terminal: TerminalModel): MouseModes {
  const tracking: MouseTracking = terminal.getMode(1003)
    ? "any"
    : terminal.getMode(1002)
      ? "drag"
      : terminal.getMode(1000)
        ? "press"
        : terminal.getMode(9)
          ? "x10"
          : "off";
  const encoding = terminal.getMode(1006)
    ? "sgr"
    : terminal.getMode(1015)
      ? "urxvt"
      : terminal.getMode(1005)
        ? "utf8"
        : "x10";
  return { tracking, encoding };
}

export interface MouseReport {
  readonly action: "press" | "release" | "move";
  /** 0 左、1 中、2 右、64 滚轮上、65 滚轮下；移动时为按住的键，没按为 3。 */
  readonly button: number;
  /** 视口内的列与行，0 起。 */
  readonly col: number;
  readonly row: number;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
}

/** 当前上报模式报不报这类事件（按下 / 松开 / 移动，移动时 `button` 3 表示没按键）。 */
export function reportsMouse(
  { tracking }: MouseModes,
  action: MouseReport["action"],
  button: number,
): boolean {
  if (tracking === "off") return false;
  if (action === "move" && tracking !== "any" && !(tracking === "drag" && button !== 3))
    return false;
  return tracking !== "x10" || action === "press";
}

/** 按当前模式编码一次上报；该模式不报这类事件或坐标超出编码范围时返回 null。 */
export function encodeMouse(modes: MouseModes, report: MouseReport): string | null {
  const { tracking, encoding } = modes;
  if (!reportsMouse(modes, report.action, report.button)) return null;

  let code = report.button;
  if (tracking !== "x10") {
    if (report.altKey) code += 8;
    if (report.ctrlKey) code += 16;
  }
  if (report.action === "move") code += 32;
  const x = report.col + 1;
  const y = report.row + 1;

  if (encoding === "sgr") {
    return `\x1b[<${code};${x};${y}${report.action === "release" ? "m" : "M"}`;
  }
  // 其余编码不区分松开的是哪个键。
  if (report.action === "release") code = (code & ~0b11) | 3;
  if (encoding === "urxvt") return `\x1b[${code + 32};${x};${y}M`;
  // 视图输出的是字符串，送出时按 UTF-8 编码：默认编码只能用 ASCII 范围，
  // 1005 用码点表示（上限 2015，同 xterm）。
  const limit = encoding === "utf8" ? 2015 : 94;
  if (x > limit || y > limit) return null;
  return `\x1b[M${String.fromCodePoint(code + 32, x + 32, y + 32)}`;
}
