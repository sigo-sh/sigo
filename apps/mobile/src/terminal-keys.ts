// iPad 硬件键盘直接打进终端（expo-libghostty 原生收键）时的字节修正。
//
// UIKit 交给 ghostty 的 ctrl 组合键字符已经是控制字符（ctrl-c 的 characters 是 U+0003），ghostty 再按
// 「带 ctrl 的未知键」编码成 CSI-u：ctrl-c 发出 `ESC [ 3 ; 5 u`，ctrl-a 发出 `ESC [ 1 ; 5 u`。远端程序
// 没有开 kitty 键盘协议时读不懂，要还原成传统的单字节控制字符（0x03、0x01）。只改「码位 < 0x20、修饰
// 只有 ctrl（5）」这一种：真正的 CSI-u 键码不会落在控制字符区间，其他序列原样保留。

const ESC = 0x1b;
const CSI_CTRL = /\x1b\[(\d{1,2});5u/g;

/** 把 ghostty 误编码的 ctrl 组合键（`ESC [ n ; 5 u`，n < 32）还原成单字节控制字符。 */
export function legacyControlKeys(bytes: readonly number[]): number[] {
  if (!bytes.includes(ESC)) return [...bytes];
  const text = String.fromCharCode(...bytes);
  const fixed = text.replace(CSI_CTRL, (sequence, code: string) => {
    const value = Number(code);
    return value > 0 && value < 0x20 ? String.fromCharCode(value) : sequence;
  });
  return Array.from(fixed, (char) => char.charCodeAt(0));
}
