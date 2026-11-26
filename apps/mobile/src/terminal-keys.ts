// iPad 硬件键盘直接打进终端（expo-libghostty 原生收键）时的字节修正。
//
// UIKit 交给 ghostty 的 ctrl 组合键字符已经是控制字符（ctrl-c 的 characters 是 U+0003），ghostty 再按
// 「带 ctrl 的未知键」编码成 CSI-u：ctrl-c 发出 `ESC [ 3 ; 5 u`，ctrl-a 发出 `ESC [ 1 ; 5 u`。远端程序
// 没有开 kitty 键盘协议时读不懂，要还原成传统的单字节控制字符（0x03、0x01）。只改「码位 < 0x20、修饰
// 只有 ctrl（5）」这一种，且排除 Tab（9）、Enter（13）、Escape（27）：kitty 协议里它们本身就是这几个
// 键码，ghostty 只在远端开了 kitty 键盘协议时才对 ctrl+Tab / ctrl+Enter / ctrl+Esc 发 CSI-u，还原会丢掉
// ctrl。其他序列原样保留。

const ESC = 0x1b;
const LEFT_BRACKET = 0x5b; // [
const SEMICOLON = 0x3b; // ;
const CTRL = 0x35; // 5
const U = 0x75; // u
const DIGIT_0 = 0x30;
const DIGIT_9 = 0x39;
/** kitty 协议里 Tab、Enter、Escape 的键码与控制字符同值，这三种 CSI-u 是真正的功能键组合。 */
const FUNCTIONAL_KEYS: ReadonlySet<number> = new Set([0x09, 0x0d, 0x1b]);

/** 在 `offset` 处读 `ESC [ n ; 5 u`（n 一到两位、0 < n < 32，不含 9、13、27）：命中时返回控制字符与序列长度。 */
function ctrlChord(
  bytes: readonly number[],
  offset: number,
): { byte: number; length: number } | undefined {
  if (bytes[offset] !== ESC || bytes[offset + 1] !== LEFT_BRACKET) return;
  let cursor = offset + 2;
  let value = 0;
  while (cursor < offset + 4) {
    const digit = bytes[cursor];
    if (digit === undefined || digit < DIGIT_0 || digit > DIGIT_9) break;
    value = value * 10 + digit - DIGIT_0;
    cursor += 1;
  }
  if (cursor === offset + 2) return;
  if (bytes[cursor] !== SEMICOLON || bytes[cursor + 1] !== CTRL || bytes[cursor + 2] !== U) return;
  if (value <= 0 || value >= 0x20 || FUNCTIONAL_KEYS.has(value)) return;
  return { byte: value, length: cursor + 3 - offset };
}

/** 把 ghostty 误编码的 ctrl 组合键（`ESC [ n ; 5 u`，n < 32，Tab/Enter/Esc 除外）还原成单字节控制字符。 */
export function legacyControlKeys(bytes: readonly number[]): number[] {
  const out: number[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const chord = ctrlChord(bytes, offset);
    if (chord) {
      out.push(chord.byte);
      offset += chord.length;
    } else {
      out.push(bytes[offset] ?? 0);
      offset += 1;
    }
  }
  return out;
}
