// 程序请求的鼠标上报（DECSET 9 / 1000 / 1002 / 1003）：本地只判断报不报（按镜像的模式位），字节由终端 Host
// 按 1006 / 1015 / 1005 / X10 编码（SIGO-186）。按钮号按 xterm：左 0、中 1、右 2、移动时没按键 3、滚轮 64/65。
// Shift 留给本地选区（按住 Shift 绕过上报）。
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
