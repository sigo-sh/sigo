// 滚轮：把各种 deltaMode 换算成整行，并在全屏程序里换成方向键。

// 每格滚动的像素数没有统一标准：DOM_DELTA_PIXEL 按格高换算，LINE 直接是行，PAGE 按一屏。
const WHEEL_LINE_PIXELS = 33;
// 一次滚动最多换成几下方向键。
const MAX_WHEEL_ARROWS = 5;

/** 累计不足一行的滚动量，每次返回本次凑满的整行数；负数向上。 */
export class WheelLines {
  #remainder = 0;

  lines(event: WheelEvent, cellHeight: number, rows: number): number {
    let lines: number;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) lines = event.deltaY;
    else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) lines = event.deltaY * rows;
    else lines = event.deltaY / (cellHeight || WHEEL_LINE_PIXELS);
    lines += this.#remainder;
    const whole = Math.trunc(lines);
    this.#remainder = lines - whole;
    return whole;
  }
}

/** 整行滚动换成的方向键；应用光标模式（DECCKM）下用 SS3 形式。 */
export function wheelArrows(lines: number, applicationCursor: boolean): string {
  const up = lines < 0;
  const arrow = applicationCursor ? (up ? "\x1bOA" : "\x1bOB") : up ? "\x1b[A" : "\x1b[B";
  return arrow.repeat(Math.min(Math.abs(lines), MAX_WHEEL_ARROWS));
}
