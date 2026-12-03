// 屏幕 SAB info 数组的模式位解码（ADR-0028）：主线程屏幕模型与测试模型共用，按键与鼠标编码都从这里取终端此刻的模式。
// React-free，只读 layout 的槽位格式。
import type { KeyModes } from "./input.ts";
import { INFO, KEY_FLAGS, modeBit, type TrackedMode } from "./layout.ts";
import type { MouseModes } from "./mouse.ts";

type Info = ArrayLike<number>;

/** info 里某个 DEC 私有模式是否打开。 */
export function frameMode(info: Info, mode: TrackedMode): boolean {
  return ((info[INFO.modes] ?? 0) & modeBit(mode)) !== 0;
}

/** 按键编码要的终端模式。 */
export function keyModesFromInfo(info: Info): KeyModes {
  return {
    cursorKeys: frameMode(info, 1),
    keypad: frameMode(info, 66),
    kittyFlags: info[INFO.kitty] ?? 0,
    modifyOtherKeys2: ((info[INFO.keyFlags] ?? 0) & KEY_FLAGS.modifyOtherKeys2) !== 0,
    altEscPrefix: frameMode(info, 1036),
    backarrow: frameMode(info, 67),
    ignoreKeypadWithNumlock: frameMode(info, 1035),
  };
}

/**
 * 鼠标上报的模式与格式。格式在 Ghostty 里是一个字段（最后开的那个算）；SAB 只有各模式的开关，
 * 同时开着时按 1016 > 1006 > 1015 > 1005 取（程序实际只会开一个）。
 */
export function mouseModesFromInfo(info: Info, cols: number, rows: number): MouseModes {
  const on = (mode: TrackedMode) => frameMode(info, mode);
  const tracking = on(1003)
    ? "any"
    : on(1002)
      ? "button"
      : on(1000)
        ? "normal"
        : on(9)
          ? "x10"
          : "none";
  const format = on(1016)
    ? "sgrPixels"
    : on(1006)
      ? "sgr"
      : on(1015)
        ? "urxvt"
        : on(1005)
          ? "utf8"
          : "x10";
  return { tracking, format, cols, rows };
}
